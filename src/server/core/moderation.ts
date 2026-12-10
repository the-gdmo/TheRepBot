import { SafeWikiClient } from "./utils/utility";
import { showToast, showForm } from "./request-context";
import { logger } from "./utils/logger";
import { reddit, redis } from "@devvit/web/server";
import type { Context, User } from "@devvit/web/server";
import type { JsonObject, MenuItemRequest, T1, T3 } from "@devvit/web/shared";
import { getEnabledStatus } from "./utils/common-utilities";

type JSONObject = Record<string, any>;

export type FormOnSubmitEvent<
    T extends Record<string, any> = Record<string, any>
> = {
    values: T;
    data?: Record<string, unknown>;
};

export const manualSetPointsForm = {
    name: "manualSetPointsForm",
    title: "Set user score manually",
};

export const manualSetUserWikiTotalsForm = {
    name: "manualSetUserWikiTotalsForm",
    title: "Set user given/received totals",
};

export const manualSetFlairManagementForm = {
    name: "manualSetFlairManagementForm",
    title: "Set flair management",
};

export const manualSetFlairManagementForUserForm = {
    name: "manualSetFlairManagementForUserForm",
    title: "Set flair management for user",
};

export const manualPostRestrictionRemovalForm = {
    name: "manualPostRestrictionRemovalForm",
    title: "Remove post restriction",
};

export const transferWikiForm = {
    name: "transferWikiForm",
    title: "Transfer wiki page",
    fields: [
        {
            type: "string",
            name: "sourcePage",
            label: "Source wiki page",
            placeholder: "example/source",
            required: true,
        },
        {
            type: "string",
            name: "destinationPage",
            label: "Destination wiki page",
            placeholder: "example/destination",
            required: true,
        },
    ],
};

export async function handleCommentPin(
    event: MenuItemRequest,
    context: Context
): Promise<void> {
    if (event.location !== "comment" || !event.targetId) {
        showToast(context, "Invalid comment target");
        return;
    }

    try {
        const comment = await reddit.getCommentById(event.targetId as T1);

        if (!comment) {
            showToast(context, "Comment not found");
            return;
        }

        const appUser = await reddit.getAppUser();

        if (comment.authorName !== appUser?.username) {
            showToast(
                context,
                "Only comments created by u/therepbot can be pinned"
            );

            logger.warn("Attempted to pin non-bot comment", {
                commentAuthor: comment.authorName,
                botUsername: appUser?.username,
            });

            return;
        }

        if (!comment.parentId?.startsWith("t3_")) {
            showToast(context, "Only top-level comments can be pinned");
            await logger.error(
                "Attempted to pin a comment that is not top-level"
            );
            return;
        }

        if (comment.isStickied()) {
            showToast(context, "This comment is already pinned");
            await logger.error(
                "Attempted to pin a comment that is already stickied"
            );
            return;
        }

        await comment.distinguish(true);
        await comment.lock();

        showToast(context, "Comment pinned successfully");

        logger.info("Comment pinned", {
            commentId: comment.id,
        });
    } catch (error) {
        await logger.error("Failed to pin comment", {
            commentId: event.targetId,
            error: String(error),
        });

        showToast(context, "Failed to pin comment");
    }
}

export async function checkFlairToggle(
    event: MenuItemRequest,
    context: Context
): Promise<void> {
    if (!event.targetId) {
        showToast(context, "Invalid target");
        return;
    }

    const username = await getAuthorFromTarget(context, event.targetId);

    if (!username) {
        showToast(context, "Could not resolve user");
        return;
    }

    const key = `flairToggle:${username}`;
    const isDisabled = await redis.exists(key);

    showToast(
        context,
        isDisabled
            ? `Flair management is currently DISABLED for u/${username}`
            : `Flair management is currently ENABLED for u/${username}`
    );
}

export async function getAuthorFromTarget(
    _context: Context,
    targetId: string
): Promise<string | null> {
    if (!targetId) {
        return null;
    }

    try {
        const comment = await reddit.getCommentById(targetId as T1);
        return comment?.authorName ?? null;
    } catch {
        // It may be a post ID instead.
    }

    try {
        const post = await reddit.getPostById(targetId as T3);
        return post?.authorName ?? null;
    } catch {
        // Neither a comment nor a post could be resolved.
    }

    return null;
}

export async function manualSetFlairManagementFormHandler(
    event: FormOnSubmitEvent<JSONObject>,
    context: Context
): Promise<void> {
    const value = event.values.isEnabled as string | undefined;

    if (!value) {
        showToast(context, "Your entry must contain a value");
        return;
    }

    const targetId = context.commentId ?? context.postId;

    if (!targetId) {
        return;
    }

    const username = await getAuthorFromTarget(context, targetId);

    if (!username) return;

    let user: User | undefined;

    try {
        user = await reddit.getUserByUsername(username);
    } catch {
        // The target user may no longer be available.
    }

    if (!user) {
        showToast(context, "Cannot resolve the target user");
        return;
    }

    const enabled = /^enabled$/i;
    const disabled = /^disabled$/i;
    const key = `flairToggle:${user.username}`;

    const isCurrentlyDisabled = await redis.exists(key);
    const wantsEnabled = enabled.test(value);
    const wantsDisabled = disabled.test(value);

    const redisStatisticsSetting = await getEnabledStatus(
        "enableRedisStatistics"
    );
    const redisStatisticsEnabled = redisStatisticsSetting === "enabled";

    if (redisStatisticsEnabled) {
        if (wantsEnabled) {
            await redis.del(key);
        } else {
            await redis.set(key, "disabled");
        }
        return;
    }

    if (!disabled.test(value) && !enabled.test(value)) {
        showToast(context, 'You must enter "enabled" or "disabled"');
        return;
    }

    if (!username) {
        showToast(context, "Cannot toggle flair. User may be shadowbanned");
        return;
    }

    // Check whether the user is already in the requested state.
    if (wantsEnabled && !isCurrentlyDisabled) {
        showToast(
            context,
            `Flair management for u/${user.username} is already enabled`
        );
        return;
    }

    if (wantsDisabled && isCurrentlyDisabled) {
        showToast(
            context,
            `Flair management for u/${user.username} is already disabled`
        );
        return;
    }

    // Apply the requested state.
    if (wantsEnabled) {
        await redis.del(key);
    } else {
        await redis.set(key, "disabled");
    }

    showToast(
        context,
        `Flair management for u/${user.username} is now ${
            wantsEnabled ? "enabled" : "disabled"
        }`
    );
}

export async function handleFlairToggleForUser(
    _: MenuItemRequest,
    context: Context
): Promise<void> {
    const fields = [
        {
            name: "target",
            type: "string",
            label: "Target Username (no u/)",
            defaultValue: "",
            helpText:
                "Case insensitive. The username of the user you want to toggle flair management for",
            required: true,
        },
        {
            name: "isEnabled",
            type: "string",
            label: "Set Flair Management Status",
            defaultValue: "",
            helpText:
                "Case insensitive. 'enabled' = bot manages flair, 'disabled' = bot will not manage flair",
            required: true,
        },
    ];

    showForm(context, manualSetFlairManagementForUserForm, { fields });
}

export async function manualSetFlairManagementForUserFormHandler(
    event: FormOnSubmitEvent<JsonObject>,
    context: Context
): Promise<void> {
    const isEnabled = event.values.isEnabled as string | undefined;
    const target = (event.values.target as string | undefined)?.trim();

    if (!target) {
        showToast(context, "Target user is required");
        return;
    }

    if (!isEnabled) {
        showToast(context, "Enablement status is required");
        return;
    }

    const enabled = /^enabled$/i;
    const disabled = /^disabled$/i;

    if (!disabled.test(isEnabled) && !enabled.test(isEnabled)) {
        showToast(context, 'You must enter "enabled" or "disabled"');
        return;
    }

    const userRegex = /^[a-z0-9_-]{3,21}$/i;

    if (!userRegex.test(target)) {
        showToast(
            context,
            "Username must be between 3 and 21 characters long and contain only letters, numbers, underscores, or hyphens"
        );
        return;
    }

    const key = `flairToggle:${target}`;

    if (enabled.test(isEnabled)) {
        await redis.del(key);
    } else {
        await redis.set(key, "disabled");
    }

    showToast(context, `Flair management for u/${target} is now ${isEnabled}`);
}

export function normalizeWikiPath(input: string): string {
    let path = input.trim();

    // Accept foo/bar, wiki/foo/bar, or /wiki/foo/bar.
    path = path.replace(/^\/?wiki\//i, "");

    // Remove leading and trailing slashes.
    path = path.replace(/^\/+$/g, "");

    return path;
}

export async function transferWikiFormHandler(
    event: FormOnSubmitEvent<JSONObject>,
    context: Context
): Promise<void> {
    const sourcePage = normalizeWikiPath(String(event.values.sourcePage ?? ""));

    const destinationPage = normalizeWikiPath(
        String(event.values.destinationPage ?? "")
    );

    if (!sourcePage || !destinationPage) {
        showToast(context, "Source and destination pages are required.");
        return;
    }

    if (sourcePage === destinationPage) {
        showToast(context, "Source and destination cannot be the same page.");
        return;
    }

    try {
        const subreddit = await reddit.getCurrentSubreddit();
        const safeWiki = new SafeWikiClient(reddit);

        const result = await safeWiki.copyWikiPage(
            subreddit.name,
            sourcePage,
            destinationPage
        );

        showToast(
            context,
            result === "created"
                ? `Created wiki/${destinationPage} from wiki/${sourcePage}.`
                : `Updated wiki/${destinationPage} from wiki/${sourcePage}.`
        );
    } catch (error) {
        console.error("Wiki transfer failed:", error);

        showToast(
            context,
            error instanceof Error
                ? error.message
                : "Unknown wiki transfer error."
        );
    }
}
