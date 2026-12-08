import { Context, Hono } from "hono";
import { onAppInstall, onAppUpgrade } from "./core/installEvents";
import { onCommentCreate } from "./core/clientCore/triggers/onCommentCreate";
import { onCommentUpdate } from "./core/clientCore/triggers/onCommentUpdate";
import { modInfoJob, updateLeaderboard } from "./core/clientCore/leaderboard";
import { cleanupDeletedAccounts } from "./core/utils/cleanupTasks";
import { onPostCreate } from "./core/clientCore/triggers/onPostCreate";
import { modDigestJob } from "./core/modCore/modDigest";
import { addPostOfTheMonthFlair } from "./core/modCore/postOfTheMonth";
import { menu } from "./routes/menu";
import { forms } from "./routes/forms";
import { getRequestListener } from "@hono/node-server";
import { api } from "./routes/api";
import {
    context,
    createServer,
    getServerPort,
    settings,
    redis,
} from "@devvit/web/server";
import {
    handleNumberFieldHasValidOption,
    handleSelectFieldHasOptionChosen,
    handleStringOrParagraphFieldContainsText,
    handleValidateFlairTemplateId,
    handleValidateLeaderboardName,
    handleValidateLeaderboardSize,
    handleValidateModTriggerCommand,
    handleValidateTriggerWords,
} from "./routes/validators";
import { runUpdateCheckJob } from "./core/clientCore/triggers/handleUpdateCheck";
import { logger } from "./core/utils/logger";

const application = new Hono();
export async function checkIfMethodShouldOccur(c: Context): Promise<Response> {
    const botIsEnabled = (await settings.get<boolean>("enableBot")) ?? true;
    const enableRedisStatistics =
        (await settings.get<boolean>("enableRedisStatistics")) ?? false;

    if (!botIsEnabled && !enableRedisStatistics) {
        logger.info(
            "Bot and Redis statistics are disabled, skipping application posting logic."
        );
        return c.json(
            {
                message:
                    "Application posting logic skipped because bot and Redis statistics are disabled.",
            },
            500
        );
    } else if (botIsEnabled && enableRedisStatistics) {
        const errorNotificationKey = "configurationConflictError:lastSent";

        // Atomically set the key only if it doesn't already exist.
        const lockResult = await redis.set(errorNotificationKey, "1", {
            nx: true,
            expiration: new Date(Date.now() + 60 * 60 * 1000),
        });

        // Only log the error if this request successfully created the key.
        if (lockResult === "OK") {
            logger.error(
                "Bot cannot be enabled and have Redis statistics enabled at the same time.",
                {},
                context
            );
        }

        return c.json(
            {
                message:
                    "Invalid configuration: Bot and Redis statistics cannot be enabled simultaneously.",
            },
            400
        );
    } else if (enableRedisStatistics) {
        logger.info(
            "Redis statistics are enabled, skipping all application posting logic."
        );
        return c.json(
            {
                message:
                    "Application posting logic skipped because Redis statistics are enabled.",
            },
            500
        );
    }

    logger.info(
        "Bot is enabled and Redis statistics are disabled, proceeding with application posting logic."
    );
    return c.json(
        {
            message:
                "Application posting logic will proceed because bot is enabled and Redis statistics are disabled.",
        },
        200
    );
}

application.route("/internal/menu", menu);
application.route("/internal/form", forms);
application.route("/api", api);

// Triggers
application.post("/internal/triggers/on-app-install", onAppInstall);
application.post("/internal/triggers/on-app-upgrade", onAppUpgrade);
application.post("/internal/triggers/on-comment-create", onCommentCreate);
application.post("/internal/triggers/on-comment-update", onCommentUpdate);
application.post("/internal/triggers/on-post-create", onPostCreate);

// Jobs
application.post("/internal/scheduler/upgrade-notifier", runUpdateCheckJob);
application.post("/internal/scheduler/mod-digest", modDigestJob);
application.post("/internal/scheduler/update-modinfo", modInfoJob);

application.post("/internal/scheduler/update-leaderboard", updateLeaderboard);
application.post("/internal/scheduler/cleanup", cleanupDeletedAccounts);
application.post("/internal/scheduler/cleanup-adhoc", cleanupDeletedAccounts);
application.post(
    "/internal/scheduler/post-of-the-month",
    addPostOfTheMonthFlair
);

application.post(
    "/internal/validators/select-field-has-option-chosen",
    handleSelectFieldHasOptionChosen
);
application.post(
    "/internal/validators/number-field-has-valid-option",
    handleNumberFieldHasValidOption
);
application.post(
    "/internal/validators/string-or-paragraph-field-contains-text",
    handleStringOrParagraphFieldContainsText
);
application.post(
    "/internal/validators/validate-trigger-words",
    handleValidateTriggerWords
);
application.post(
    "/internal/validators/validate-mod-trigger-command",
    handleValidateModTriggerCommand
);
application.post(
    "/internal/validators/validate-flair-template-id",
    handleValidateFlairTemplateId
);
application.post(
    "/internal/validators/validate-leaderboard-size",
    handleValidateLeaderboardSize
);
application.post(
    "/internal/validators/validate-leaderboard-name",
    handleValidateLeaderboardName
);

const server = createServer(getRequestListener(application.fetch));
server.on("error", (err) => {
    console.error(`server error; ${err.stack}`);
});

const port = getServerPort();
server.listen(port);
