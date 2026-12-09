import { reddit, redis, settings } from "@devvit/web/server";
import { logger } from "./logger";
import {
    OnCommentCreateRequest,
    OnCommentUpdateRequest,
    OnPostSubmitRequest,
    T1,
} from "@devvit/web/shared";
import { POINTS_STORE_KEY } from "./redisKeys";
import { specialCharRegex } from "../clientCore/constants";

/**
 * Returns true for only the first configuration-conflict log within a rolling hour.
 * The NX write is atomic, and Redis expires the key after 3600 seconds.
 */
export async function shouldLogConfigurationConflict(): Promise<boolean> {
    const lockResult = await redis.set(
        "configurationConflictError:lastSent",
        "1",
        {
            nx: true,
            expiration: new Date(Date.now() + 60 * 60 * 1000),
        }
    );

    return lockResult !== "OK";
}

export function formatMessageOnComment(
    event: OnCommentCreateRequest | OnCommentUpdateRequest,
    template: string,
    placeholders: Record<string, string>
): string {
    if (!event.subreddit) return "";
    let result = template;
    for (const [key, value] of Object.entries(placeholders)) {
        const singleRegex = new RegExp(`{${key}}`, "gi");
        const doubleRegex = new RegExp(`{{${key}}}`, "gi");
        if (doubleRegex.test(result)) {
            logger.debug(`Replacing {{${key}}} with ${value}`);
            result = result.replaceAll(doubleRegex, value);
        } else if (singleRegex.test(result)) {
            logger.debug(`Replacing {${key}} with ${value}`);
            result = result.replaceAll(singleRegex, value);
        }
    }

    const footer = `\n\n---\n\n^(I am a bot — [contact the mods of r/${event.subreddit.name}](https://reddit.com/message/compose?to=r/${event.subreddit.name}) with any questions or [r/TheRepBot](https://www.reddit.com/message/compose?to=r/TheRepBot) to talk directly with my developer.)`;
    if (!result.trim().endsWith(footer)) {
        result = result.trim() + footer;
    }

    return result;
}

export async function buildPinnedCommentTextOnComment(
    subredditName: string
): Promise<string> {
    const [
        pointNameSetting,
        moderators,
        scoreEntries,
        guardianThresholdSetting,
        legendThresholdSetting,
        configuredSuperUsersSetting,
        autoSuperuserThresholdSetting,
    ] = await Promise.all([
        settings.get<string>("pointName"),
        reddit.getModerators({ subredditName }).all(),
        redis.zRange(POINTS_STORE_KEY, 0, -1, {
            by: "rank",
            reverse: true,
        }),
        settings.get<number>("guardianThreshold"),
        settings.get<number>("legendThreshold"),
        settings.get<string>("superUsers"),
        settings.get<number>("autoSuperuserThreshold"),
    ]);

    // Find the existing stickied post and the RepBot message on it.
    const stickiedPosts = await reddit
        .getHotPosts({
            subredditName,
            limit: 100,
        })
        .all();
    const pinnedPost = stickiedPosts.find((post) => post.stickied);

    let mainMessage = "";

    if (pinnedPost) {
        const existingComments = await reddit
            .getComments({
                postId: pinnedPost.id,
                limit: 1000,
                pageSize: 1000,
            })
            .all();

        const pointName = pointNameSetting ?? "point";
        const commands = await userCommandValues();
        const formatCommands = (joiner: "and" | "or"): string => {
            const boldCommands = commands.map((command) => `**${command}**`);
            if (boldCommands.length <= 2) {
                return boldCommands.join(` ${joiner} `);
            }
            return `${boldCommands
                .slice(0, -1)
                .join(", ")}, ${joiner} ${boldCommands.at(-1)}`;
        };

        let lastValidPostTitle = "";
        let lastValidPostPermalink = "";
        if (pinnedPost.authorName) {
            lastValidPostTitle =
                (await redis.get(
                    `lastValidPostTitle:${pinnedPost.authorName}`
                )) ?? "";
            lastValidPostPermalink =
                (await redis.get(`lastValidPost:${pinnedPost.authorName}`)) ??
                "";
        }

        const [awardsRequiredSetting, helpPageSetting, discordLinkSetting] =
            await Promise.all([
                settings.get<number>("awardsRequiredToCreateNewPosts"),
                settings.get<string>("pointSystemHelpPage"),
                settings.get<string>("discordServerLink"),
            ]);

        const awardsRequired = String(awardsRequiredSetting ?? 0);
        const helpPage = helpPageSetting ?? "";
        const discordLink = discordLinkSetting ?? "";
        const markdownGuide = "https://www.reddit.com/wiki/markdown";

        // Match the same placeholder values used when each post message is submitted.
        const messageTypes: Array<{
            template: string;
            placeholders: Record<string, string>;
        }> = [
            {
                template:
                    (await settings.get<string>(
                        "UnrestrictedPostingMessage"
                    )) ?? "",
                placeholders: {
                    name: pointName,
                    commandsWithAnd: formatCommands("and"),
                    commandsWithOr: formatCommands("or"),
                    markdownGuide,
                },
            },
            {
                template:
                    (await settings.get<string>(
                        "initialMessageToRestrictedUsers"
                    )) ??
                    (await settings.get<string>("messageToRestrictedUsers")) ??
                    "",
                placeholders: {
                    discordLink,
                    discord: discordLink,
                    helpPage,
                    requirement: awardsRequired,
                    subreddit: subredditName,
                    name: pointName,
                    commandsWithOr: formatCommands("or"),
                    commandsWithAnd: formatCommands("and"),
                    markdownGuide,
                },
            },
            {
                template:
                    (await settings.get<string>(
                        "subsequentPostRestrictionMessage"
                    )) ?? "",
                placeholders: {
                    discord: discordLink,
                    helpPage,
                    title: lastValidPostTitle,
                    permalink: lastValidPostPermalink,
                    requirement: awardsRequired,
                    subreddit: subredditName,
                    name: pointName,
                    commandsWithOr: formatCommands("or"),
                    commandsWithAnd: formatCommands("and"),
                },
            },
        ];

        const replacePlaceholders = (
            template: string,
            placeholders: Record<string, string>
        ): string => {
            let formatted = template;
            for (const [key, value] of Object.entries(placeholders)) {
                const escapedKey = key.replace(specialCharRegex, "\\$&");
                formatted = formatted
                    .replaceAll(
                        new RegExp(`\\{\\{${escapedKey}\\}\\}`, "gi"),
                        value
                    )
                    .replaceAll(new RegExp(`\\{${escapedKey}\\}`, "gi"), value);
            }
            return formatted.trim().replace(/\r\n/g, "\n");
        };

        const postFooter = `\n\n---\n\n^(I am a bot — [contact the mods of r/${subredditName}](https://reddit.com/message/compose?to=r/${subredditName}) with any questions or [r/TheRepBot](https://www.reddit.com/message/compose?to=r/TheRepBot) to talk directly with my developer)`;

        for (const comment of existingComments) {
            const existingText = (comment.body ?? "")
                .replace(/\r\n/g, "\n")
                .trim();
            const textWithoutFooter = existingText.endsWith(postFooter.trim())
                ? existingText.slice(0, -postFooter.trim().length).trim()
                : existingText;

            const matchingMessage = messageTypes.find(
                ({ template, placeholders }) =>
                    template.trim() !== "" &&
                    replacePlaceholders(template, placeholders) ===
                        textWithoutFooter
            );

            if (matchingMessage) {
                mainMessage = replacePlaceholders(
                    matchingMessage.template,
                    matchingMessage.placeholders
                );
                break;
            }
        }
    }

    // Remove duplicate usernames and sort alphabetically.
    const uniqueUsernames = (usernames: string[]): string[] => {
        const unique = new Map<string, string>();

        for (const username of usernames) {
            const trimmed = username.trim();

            if (trimmed) {
                unique.set(trimmed.toLowerCase(), trimmed);
            }
        }

        return [...unique.values()].sort((a, b) =>
            a.localeCompare(b, undefined, { sensitivity: "base" })
        );
    };

    // Get users who have received at least the specified number of points.
    const usersAtThreshold = (threshold: number): string[] => {
        if (threshold <= 0) return [];

        return scoreEntries
            .filter((entry) => entry.score >= threshold)
            .map((entry) => entry.member);
    };

    // Mods.
    const mods = uniqueUsernames(
        moderators.map((moderator) => moderator.username)
    );

    // Guardians.
    const guardians = uniqueUsernames(
        usersAtThreshold(guardianThresholdSetting ?? 0)
    );

    // Legends.
    const legends = uniqueUsernames(
        usersAtThreshold(legendThresholdSetting ?? 0)
    );

    // Superusers (configured users and users who reached the automatic threshold).
    const configuredSuperUsers = (configuredSuperUsersSetting ?? "")
        .split(/[\r\n,]+/)
        .map((username) => username.trim())
        .filter(Boolean);

    const automaticSuperUsers = usersAtThreshold(
        autoSuperuserThresholdSetting ?? 0
    );

    const superUsers = uniqueUsernames([
        ...configuredSuperUsers,
        ...automaticSuperUsers,
    ]);

    // Format each footer section.
    const formatSection = (title: string, usernames: string[]): string => {
        const userList =
            usernames.length > 0
                ? usernames.map((username) => `- u/${username}`).join("\n")
                : "_None currently._";

        return `### ${title}\n${userList}`;
    };

    // Build the footer in the requested order.
    const footer = [
        "**Ranked Users who have responded to this post:**",
        formatSection("Mods", mods),
        formatSection("Guardians", guardians),
        formatSection("Legends", legends),
        formatSection("Superuser", superUsers),
    ].join("\n\n");

    // Modmail suggestion message.
    const suggestionBody =
        "Suggestion(s): \n\n" + "What this/these should do: ";

    const modmailUrl =
        "https://www.reddit.com/message/compose/?" +
        `to=${encodeURIComponent("r/TheRepBot")}` +
        `&subject=${encodeURIComponent("RepBot Suggestion(s)")}` +
        `&message=${encodeURIComponent(suggestionBody)}`;

    const suggestionMessage = `If you have any suggestions for RepBot, feel free to [send a message to my developer](${modmailUrl})`;

    // Combine everything, with a divider between the main message and footer.
    return [mainMessage, "---", footer, suggestionMessage].join("\n\n");
}

export async function buildPinnedCommentTextOnLeaderboardPost(
    subredditName: string
): Promise<string> {
    const [
        pointName,
        moderators,
        scoreEntries,
        guardianThresholdSetting,
        legendThresholdSetting,
        configuredSuperUsersSetting,
        autoSuperuserThresholdSetting,
    ] = await Promise.all([
        settings.get<string>("pointName") ?? "point",
        reddit.getModerators({ subredditName }).all(),
        redis.zRange(POINTS_STORE_KEY, 0, -1, {
            by: "rank",
            reverse: true,
        }),
        settings.get<number>("guardianThreshold"),
        settings.get<number>("legendThreshold"),
        settings.get<string>("superUsers"),
        settings.get<number>("autoSuperuserThreshold"),
    ]);

    // Remove duplicate usernames and sort alphabetically.
    const uniqueUsernames = (usernames: string[]): string[] => {
        const unique = new Map<string, string>();

        for (const username of usernames) {
            const trimmed = username.trim();

            if (trimmed) {
                unique.set(trimmed.toLowerCase(), trimmed);
            }
        }

        return [...unique.values()].sort((a, b) =>
            a.localeCompare(b, undefined, { sensitivity: "base" })
        );
    };

    // Get users who have received at least the specified number of points.
    const usersAtThreshold = (threshold: number): string[] => {
        if (threshold <= 0) return [];

        return scoreEntries
            .filter((entry) => entry.score >= threshold)
            .map((entry) => entry.member);
    };

    // Mods.
    const mods = uniqueUsernames(
        moderators.map((moderator) => moderator.username)
    );

    // Guardians.
    const guardians = uniqueUsernames(
        usersAtThreshold(guardianThresholdSetting ?? 0)
    );

    // Legends.
    const legends = uniqueUsernames(
        usersAtThreshold(legendThresholdSetting ?? 0)
    );

    // Superusers (configured users and users who reached the automatic threshold).
    const configuredSuperUsers = (configuredSuperUsersSetting ?? "")
        .split(/[\r\n,]+/)
        .map((username) => username.trim())
        .filter(Boolean);

    const automaticSuperUsers = usersAtThreshold(
        autoSuperuserThresholdSetting ?? 0
    );

    const superUsers = uniqueUsernames([
        ...configuredSuperUsers,
        ...automaticSuperUsers,
    ]);

    // Format each footer section.
    const formatSection = (title: string, usernames: string[]): string => {
        const userList =
            usernames.length > 0
                ? usernames.map((username) => `- u/${username}`).join("\n")
                : "_None currently._";

        return `### ${title}\n${userList}`;
    };

    // Build the footer in the requested order.
    const footer = [
        "**Ranked Users who have responded to this post:**",
        formatSection("Mods", mods),
        formatSection("Guardians", guardians),
        formatSection("Legends", legends),
        formatSection("Superuser", superUsers),
    ].join("\n\n");

    // Main leaderboard message.
    const mainMessage =
        `This leaderboard displays all users ranked by their total ${pointName}s in this subreddit, from highest to lowest.\n\n` +
        "It is updated periodically, but you can also refresh it manually by clicking the refresh button at the top of the leaderboard.\n\n" +
        `[Mod info regarding the leaderboard](https://reddit.com/r/${subredditName}/wiki/therepbot/modinfo)`;

    // Modmail suggestion message.
    const suggestionBody =
        "Suggestion: [REPLACE THIS WITH YOUR SUGGESTION]\n\n" +
        "What this should do (if unclear from the Suggestion itself): ";

    const modmailUrl =
        "https://www.reddit.com/message/compose/?" +
        `to=${encodeURIComponent("r/TheRepBot")}` +
        `&subject=${encodeURIComponent("RepBot Suggestion(s)")}` +
        `&message=${encodeURIComponent(suggestionBody)}`;

    const suggestionMessage = `If you have any suggestions for RepBot, feel free to [send a message to my developer](${modmailUrl})`;

    // Combine everything, with a divider between the main message and footer.
    return [mainMessage, "---", footer, suggestionMessage].join("\n\n");
}

export function formatMessageOnPost(
    event: OnPostSubmitRequest,
    template: string,
    placeholders: Record<string, string>
): string {
    if (!event.subreddit) return "";
    let result = template;
    for (const [key, value] of Object.entries(placeholders)) {
        const singleRegex = new RegExp(`{${key}}`, "gi");
        const doubleRegex = new RegExp(`{{${key}}}`, "gi");
        if (doubleRegex.test(result)) {
            logger.debug(`Replacing {{${key}}} with ${value}`);
            result = result.replaceAll(doubleRegex, value);
        } else if (singleRegex.test(result)) {
            logger.debug(`Replacing {${key}} with ${value}`);
            result = result.replaceAll(singleRegex, value);
        }
    }

    const footer = `\n\n---\n\n^(I am a bot — [contact the mods of r/${event.subreddit.name}](https://reddit.com/message/compose?to=r/${event.subreddit.name}) with any questions or [r/TheRepBot](https://www.reddit.com/message/compose?to=r/TheRepBot) to talk directly with my developer)`;
    if (!result.trim().endsWith(footer)) {
        result = result.trim() + footer;
    }

    return result;
}

export async function triggerUsed(commentBody: string) {
    const allTriggers = await getTriggers();

    const triggerUsed = allTriggers.find((t) => commentBody.includes(t));

    if (!triggerUsed || !triggerUsed[1]) {
        logger.debug("❌ No valid award command found.");
        return;
    }
    // typed (preserve case)
    const usedCommandRaw = triggerUsed[1];
    // normalized (lowercase) for logic checks
    const usedCommand = usedCommandRaw.toLowerCase();

    return usedCommand;
}

export async function modCommandValue() {
    const settingModAwardCommand = await settings.get("modAwardCommand");
    const modCommand = ((settingModAwardCommand as string) ?? "")
        .toLowerCase()
        .trim();
    return modCommand;
}

export async function userCommandValues() {
    const settingPointTriggerWords = await settings.get("pointTriggerWords");
    const userCommands = (
        (settingPointTriggerWords as string) ?? "!award\n.award"
    )
        .split("\n")
        .map((c) => c.trim())
        .filter(Boolean)
        .map((c) => c.toLowerCase());
    return userCommands;
}

export function escapeForRegex(string: string) {
    // String being replaced represents all symbols that
    // appear on the standard computer keyboard
    const regex =
        /[\`\~\!\@\#\$\%\^\&\*\(\)\_\+\-\=\{\}\[\]\:\"\;\'\<\>\?\,\.\/\|\\a-z0-9\s]+/gi;
    return string.replace(regex, (match) => `${match}`);
}

export async function getTriggers() {
    const settingModAwardCommand = await settings.get("modAwardCommand");
    const settingPointTriggerWords = await settings.get("pointTriggerWords");
    const userCommands = (
        (settingPointTriggerWords as string) ?? "!award\n.award"
    )
        .split(/\r?\n/)
        .map((w) => w.trim())
        .filter(Boolean);

    // Legend/Mod award command
    const modCommand = ((settingModAwardCommand as string) ?? "!modaward")
        .toLowerCase()
        .trim();

    const allTriggers = Array.from(
        new Set([...userCommands, modCommand].filter((t) => t && t.length > 0))
    );
    return allTriggers;
}

export interface ScoreResult {
    score: number;
    place?: number;
    userHasFlair: boolean;
    flairIsNumber: boolean;
    flairShouldBeManaged: boolean;
}

export function commandUsedInIgnoredContext(
    commentBody: string,
    command: string
): boolean {
    const quoteBlock = `>.*${command}.*`;
    const altText = `\`.*${command}.*\``;
    const spoilerText = `>!.*${command}.*!<`;

    const patterns = [
        // Quote block: > anything with command
        new RegExp(`${quoteBlock}`, "i"),

        // Alt text: [anything including command using `grave accent`]
        new RegExp(`${altText}`, "i"),

        // Spoiler block: >! anything with command !<
        new RegExp(`${spoilerText}`, "i"),
    ];

    return patterns.some((p) => p.test(commentBody));
}

export function getIgnoredContextType(
    commentBody: string,
    command: string
): "quote" | "alt" | "spoiler" | "code_block" | undefined {
    const quoteBlock = `> .*${command}.*`;
    const altText = `\`.*${command}.*\``;
    const spoilerText = `>!.*${command}.*!<`;

    const patterns: { type: "quote" | "alt" | "spoiler"; regex: RegExp }[] = [
        { type: "quote", regex: new RegExp(`${quoteBlock}`, "i") },
        { type: "alt", regex: new RegExp(`${altText}`, "i") },
        { type: "spoiler", regex: new RegExp(`${spoilerText}`, "i") },
    ];

    for (const { type, regex } of patterns) {
        if (regex.test(commentBody)) return type;
    }
    return undefined;
}

export async function checkIgnoredContext(
    event: OnCommentCreateRequest | OnCommentUpdateRequest,
    comment: string
) {
    // Check ignored contexts for each trigger in comment
    for (const trigger of await getTriggers()) {
        if (!new RegExp(`${trigger}`, "i").test(comment)) continue;

        if (!event.author) return;
        if (!event.comment) return;
        if (!event.subreddit) return;
        if (commandUsedInIgnoredContext(comment, trigger)) {
            const ignoredText = getIgnoredContextType(comment, trigger);
            if (ignoredText) {
                const ignoreKey = `ignoreDM:${event.author.name.toLowerCase()}:${ignoredText}`;
                const alreadyConfirmed = await redis.exists(ignoreKey);

                if (!alreadyConfirmed) {
                    const contextLabel =
                        ignoredText === "quote"
                            ? "a quote block (`> text`)"
                            : ignoredText === "alt"
                            ? "alt text (`text`)"
                            : ignoredText === "spoiler"
                            ? "a spoiler block (`>!text!<`)"
                            : ignoredText === "code_block"
                            ? "a code block (```text```)"
                            : undefined;

                    const dmText = `Hey u/${event.author.name}, I noticed you used the command **${trigger}** inside ${contextLabel}.

                    If this was intentional, edit [the comment that triggered this](${event.comment.permalink}) with **CONFIRM** (in all caps) and you will not receive this message again for ${ignoredText} text.

                    ---

                    ^(I am a bot — contact the mods of [r/${event.subreddit.name}](https://reddit.com/r/${event.subreddit.name}) with any questions or [r/TheRepBot](https://www.reddit.com/message/compose?to=r/TheRepBot) to talk directly with my developer)

                    ---`;

                    await reddit.sendPrivateMessage({
                        to: event.author.name,
                        subject: `Your ${trigger} command was ignored`,
                        text: dmText,
                    });

                    await redis.set(
                        `pendingConfirm:${event.author.name.toLowerCase()}`,
                        ignoredText
                    );

                    logger.info(
                        "⚠️ Ignored command in special context; DM sent.",
                        { user: event.author.name, trigger, ignoredText }
                    );
                } else {
                    logger.info(
                        "ℹ️ Ignored command in special context; user pre-confirmed no DMs.",
                        { user: event.author.name, trigger, ignoredText }
                    );
                }

                return; // stop here — do NOT award points
            }
        }
    }
}

/**
 * Reads a select setting. Devvit can hand these back as a one-item list or as
 * plain text, so every select setting should be read through here.
 */
export async function getSelectSetting(
    name: string,
    fallback: string
): Promise<string> {
    const value = await settings.get<string | string[]>(name);
    const selected = Array.isArray(value) ? value[0] : value;
    return selected || fallback;
}

export type NotifyMode = "none" | "replybypm" | "replybycomment";
export type BotStatus = "enabled" | "disabled";

export async function getNotifyMode(name: string): Promise<NotifyMode> {
    const mode = await getSelectSetting(name, "none");
    return mode === "replybypm" || mode === "replybycomment" ? mode : "none";
}

export async function getEnabledStatus(name: string): Promise<BotStatus> {
    const status = await getSelectSetting(name, "disabled");
    return status === "enabled" ? "enabled" : "disabled";
}

/**
 * Delivers a message using a moderator's chosen notify mode. A failed reply is
 * logged rather than thrown so it can't stop an award from being completed.
 */
export async function notifyUser(options: {
    mode: NotifyMode;
    to: string;
    subject: string;
    text: string;
    commentId: string;
}): Promise<void> {
    const { mode, to, subject, text, commentId } = options;

    try {
        if (mode === "replybypm") {
            await reddit.sendPrivateMessage({
                to,
                subject: subject.slice(0, 100),
                text,
            });
        } else if (mode === "replybycomment") {
            const reply = await reddit.submitComment({
                id: commentId as T1,
                text,
            });
            await reply.distinguish();
        }
    } catch (error) {
        logger.error("Could not send notification", {
            mode,
            to,
            commentId,
            error: String(error),
        });
    }
}

/**
 * Finds the command used in a comment. A command must stand on its own, so
 * "!modsnipe" isn't read as ".snipe", and a link like "site.snipe.com" or a
 * word like "!sniped" isn't read as a command at all.
 */
export function findCommandInBody(
    body: string,
    commands: string[]
): string | undefined {
    return [...commands]
        .sort((a, b) => b.length - a.length)
        .find((command) =>
            new RegExp(
                `(?:^|[\\s>\`(*_~!])${escapeForRegex(
                    command
                )}(?=$|[\\s.,!?;:)*_~\`<])`,
                "i"
            ).test(body)
        );
}
