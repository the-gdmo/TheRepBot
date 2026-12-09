import { Hono } from "hono";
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
import { createServer, getServerPort } from "@devvit/web/server";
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
import { getEnabledStatus } from "./core/utils/common-utilities";

const application = new Hono();

export async function shouldMethodOccur(
    funcName: string
): Promise<boolean> {
    const enabledSetting = await getEnabledStatus("enableBot");
    const botIsEnabled = enabledSetting === "enabled";
    const redisStatisticsEnabled = await getEnabledStatus(
        "enableRedisStatistics"
    );
    const botIsDisabled = enabledSetting === "disabled";
    const redisStatsEnabled = redisStatisticsEnabled === "enabled";
    const redisStatsDisabled = redisStatisticsEnabled === "disabled";

    if (botIsEnabled && redisStatsDisabled) {
        logger.info(
            `Bot is enabled and Redis statistics are disabled, proceeding with logic`,
            { funcName }
        );
        return true;
    } else if (botIsEnabled && redisStatsEnabled) {
        logger.info(`Can't run logic as both bot and redis statistics are enabled`, {
            funcName,
        });
        return false;
    } else if (botIsDisabled && redisStatsEnabled) {
        logger.info(`Running redis stats`, {
            funcName,
        });
        return false;
    } else if (botIsDisabled && redisStatsDisabled) {
        logger.info(`Cannot run any code as bot and redis statistics are disabled`, {
            funcName,
        });
        return false;
    }
    return false;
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
