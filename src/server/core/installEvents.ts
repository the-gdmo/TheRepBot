import type { Context } from "hono";
import type { TriggerResponse } from "@devvit/web/shared";
import { redis, /*scheduler*/ } from "@devvit/web/server";
import { logger } from "./utils/logger";
import { populateCleanupLogAndScheduleCleanup } from "./utils/cleanupTasks";
import { ensurePointsStoreIsSortedSet } from "./clientCore/leaderboard";
// import {
//     CLEANUP_CRON,
//     CLEANUP_JOB,
//     LEADERBOARD_CRON,
//     MOD_DIGEST_CRON,
//     MOD_DIGEST_JOB,
//     MODINFO_CRON,
//     POST_OF_THE_MONTH_CRON,
//     POST_OF_THE_MONTH_JOB,
//     UPDATE_LEADERBOARD_JOB,
//     UPDATE_MODINFO_JOB,
//     UPGRADE_NOTIFIER_CRON,
//     UPGRADE_NOTIFIER_JOB,
// } from "./clientCore/constants";

// Hono's c.json() returns the typed response expected by Devvit trigger routes.
export const onAppInstall = async (c: Context) => {
    logger.info("App install triggered");

    try {
        await ensurePointsStoreIsSortedSet();

        const existing = await redis.get("InstallDate");

        if (!existing) {
            await redis.set("InstallDate", Date.now().toString());
            logger.info("Install date saved");
        }

        const response: TriggerResponse = {
            message: "app installed",
        };

        return c.json(response, 200);
    } catch (error) {
        logger.error("App install failed", { error });

        const response: TriggerResponse = {
            message: "app install failed",
        };

        return c.json(response, 500);
    }
};

export const onAppUpgrade = async (c: Context) => {
    logger.info("App upgrade triggered");

    let totalJobs = 0;
    let canceledJobs = 0;
    let failedJobs = 0;

    try {
        // Repair the reputation store before canceling existing jobs.
        await ensurePointsStoreIsSortedSet();

        const existing = await redis.get("InstallDate");

        if (!existing) {
            await redis.set("InstallDate", Date.now().toString());
            logger.info("Install date saved");
        }

        // const allJobs = await scheduler.listJobs();
        // totalJobs = allJobs.length;

        // logger.info("Starting app-upgrade job cleanup", { totalJobs });

        // const results = await Promise.allSettled(
        //     allJobs.map((job) => scheduler.cancelJob(job.id))
        // );

        // const failures: Array<{ jobId: string; error: string }> = [];

        // results.forEach((result, index) => {
        //     if (result.status === "fulfilled") {
        //         canceledJobs++;
        //     } else {
        //         failedJobs++;
        //         failures.push({
        //             jobId: String(allJobs[index]?.id ?? "unknown"),
        //             error: String(result.reason),
        //         });
        //     }
        // });

        // logger.info("App-upgrade job cancellation completed", {
        //     totalJobs,
        //     canceledJobs,
        //     failedJobs,
        // });

        // if (failures.length > 0) {
        //     logger.error("Some scheduled jobs could not be canceled", {
        //         failures,
        //     });
        // }

        await populateCleanupLogAndScheduleCleanup();

        logger.info("App-upgrade cleanup scheduling completed");

        // The upgrade cleanup above cancels every existing scheduled job.
        // Re-register all recurring jobs declared in devvit.json afterwards.
        // const recurringJobs = [
        //     { name: UPGRADE_NOTIFIER_JOB, cron: UPGRADE_NOTIFIER_CRON },
        //     { name: MOD_DIGEST_JOB, cron: MOD_DIGEST_CRON },
        //     { name: UPDATE_MODINFO_JOB, cron: MODINFO_CRON },
        //     { name: UPDATE_LEADERBOARD_JOB, cron: LEADERBOARD_CRON },
        //     { name: CLEANUP_JOB, cron: CLEANUP_CRON },
        //     { name: POST_OF_THE_MONTH_JOB, cron: POST_OF_THE_MONTH_CRON },
        // ];

        // const scheduleResults = await Promise.allSettled(
        //     recurringJobs.map((job) => scheduler.runJob(job))
        // );
        // const schedulingFailures = scheduleResults.flatMap((result, index) =>
        //     result.status === "rejected"
        //         ? [{
        //             jobName: recurringJobs[index]?.name ?? "unknown",
        //             error: String(result.reason),
        //         }]
        //         : []
        // );

        // if (schedulingFailures.length > 0) {
        //     logger.error("Some recurring jobs could not be re-registered", {
        //         schedulingFailures,
        //     });
        // } else {
        //     logger.info("All recurring jobs were re-registered", {
        //         jobs: recurringJobs.map((job) => job.name),
        //     });
        // }

        const response: TriggerResponse = {
            message: "app upgraded",
        };

        return c.json(response, 200);
    } catch (error) {
        logger.error("App upgrade failed", {
            error:
                error instanceof Error
                    ? { message: error.message, stack: error.stack }
                    : String(error),
            totalJobs,
            canceledJobs,
            failedJobs,
        });

        const response: TriggerResponse = {
            message: "app upgrade failed",
        };

        return c.json(response, 500);
    }
};
