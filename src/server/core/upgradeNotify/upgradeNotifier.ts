import {
    context,
    Context,
    reddit,
    redis,
    settings,
    WikiPage,
} from "@devvit/web/server";
import { lt } from "semver";
import json2md from "json2md";
import { logger } from "../utils/logger";

interface AppUpdate {
    appname: string;
    version: string;
    whatsNewBullets: string[];
}

const UPDATE_SUBREDDIT = "TheRepBot";
const UPDATE_WIKI_PAGE = "upgrade-notifier";

export async function getNewVersionInfo(
    context: Context
): Promise<AppUpdate | undefined> {
    let wikiPage: WikiPage;

    try {
        wikiPage = await reddit.getWikiPage(UPDATE_SUBREDDIT, UPDATE_WIKI_PAGE);

        if (!wikiPage) {
            await reddit.createWikiPage({
                subredditName: UPDATE_SUBREDDIT,
                page: UPDATE_WIKI_PAGE,
                content: JSON.stringify([
                    {
                        appname: context.appSlug,
                        version: context.appVersion,
                        whatsNewBullets: [],
                    },
                ]),
                reason: "Create update notifier wiki page",
            });

            wikiPage = await reddit.getWikiPage(
                UPDATE_SUBREDDIT,
                UPDATE_WIKI_PAGE
            );
        }
    } catch (err) {
        logger.error("Update Checker: Error getting wiki page", {
            subreddit: UPDATE_SUBREDDIT,
            wikiPage: UPDATE_WIKI_PAGE,
            error: String(err),
        });
        return;
    }

    let parsedUpdates: unknown;

    try {
        parsedUpdates = JSON.parse(wikiPage.content);
    } catch (err) {
        logger.error("Update Checker: Invalid JSON in wiki page", {
            error: String(err),
        });
        return;
    }

    // Support both a single update object and an array of updates.
    const updates: AppUpdate[] = Array.isArray(parsedUpdates)
        ? parsedUpdates
        : parsedUpdates &&
          typeof parsedUpdates === "object" &&
          "appname" in parsedUpdates
        ? [parsedUpdates as AppUpdate]
        : [];

    if (updates.length === 0) {
        logger.info("Update Checker: No valid updates found");
        return;
    }

    const updatesForThisApp = updates.filter(
        (update) => update.appname === context.appSlug
    );

    if (updatesForThisApp.length === 0) {
        logger.info("Update Checker: No updates found for app", {
            appSlug: context.appSlug,
        });
        return;
    }

    if (updatesForThisApp.length > 1) {
        logger.error("Update Checker: Multiple updates found for app", {
            appSlug: context.appSlug,
            matches: updatesForThisApp.length,
            updatesForThisApp,
        });
        return;
    }

    const update = updatesForThisApp[0];

    if (!update) {
        logger.error("Update Checker: Failed to find update after filtering", {
            appSlug: context.appSlug,
        });
        return;
    }

    if (!update.version || !Array.isArray(update.whatsNewBullets)) {
        logger.error("Update Checker: Invalid update format", { update });
        return;
    }

    if (!lt(context.appVersion, update.version)) {
        logger.info("Update Checker: Current version is up to date", {
            currentVersion: context.appVersion,
            latestVersion: update.version,
        });
        return;
    }

    return update;
}

export async function checkForUpdates(): Promise<void> {
    try {
        const notificationsEnabled = await settings.get("upgradeNotifier");

        if (!notificationsEnabled) {
            logger.info("Update Checker: Notifications are disabled");
            return;
        }

        const subredditName = context.subredditName;
        const update = await getNewVersionInfo(context);

        if (!update) {
            logger.info("Update Checker: No update available");
            return;
        }

        if (!update.version) {
            logger.error("Update Checker: Update has no version", {
                update,
            });
            return;
        }

        if (!update.whatsNewBullets) {
            logger.error(
                "Update Checker: Update has no whatsNewBullets option",
                { update }
            );
            return;
        }

        const notificationKey = "update-notification-sent";
        const notificationSent = await redis.get(notificationKey);

        if (notificationSent === update.version) {
            logger.info("Update Checker: Notification already sent", {
                version: update.version,
            });
            return;
        }

        const message: json2md.DataObject[] = [
            { p: "A new version of RepBot is available to install" },
        ];

        if (update.whatsNewBullets.length > 0) {
            message.push({ p: "Here's what's new:" });
            message.push({ ul: update.whatsNewBullets });
        }

        message.push({
            p: `To install this update, or to disable these notifications, visit the [**RepBot Configuration Page**](https://developers.reddit.com/r/${subredditName}/apps/${context.appSlug}) for /r/${subredditName}.`,
        });

        await reddit.modMail.createModNotification({
            subredditId: context.subredditId as `t5_${string}`,
            subject: `New RepBot Update Available: v${update.version}`,
            bodyMarkdown: json2md(message),
        });

        await redis.set(notificationKey, update.version);

        logger.info("Update Checker: Notification sent", {
            version: update.version,
            subreddit: subredditName,
        });
    } catch (error) {
        if (
            error instanceof TypeError &&
            error.message.includes("Invalid Version")
        ) {
            logger.info(
                "Update Checker: Invalid version encountered while checking for updates"
            );
            return;
        }

        logger.error("Update Checker: Error checking for updates", {
            error: String(error),
        });

        await reddit.modMail.createModNotification({
            subredditId: context.subredditId as `t5_${string}`,
            subject: "RepBot Update Checker Error",
            bodyMarkdown: `An error occurred while checking for RepBot updates: ${error}`,
        });
    }
}
