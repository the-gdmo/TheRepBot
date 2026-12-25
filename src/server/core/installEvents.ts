import type { Context } from "hono";
import type { TriggerResponse } from "@devvit/web/shared";
import { redis, scheduler, ScheduledActionManager } from "@devvit/web/server";
import { logger } from "./utils/logger";
import { populateCleanupLogAndScheduleCleanup } from "./utils/cleanupTasks";
import { ensurePointsStoreIsSortedSet } from "./clientCore/leaderboard";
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

    try {
        // Repair the reputation store before canceling existing jobs.
        await ensurePointsStoreIsSortedSet();

        const existing = await redis.get("InstallDate");

        if (!existing) {
            await redis.set("InstallDate", Date.now().toString());
            logger.info("Install date saved");
        }

        // Older releases created recurring jobs with scheduler.runJob(). Those
        // USER-managed jobs survive deployments. The current app declares its
        // recurring schedules in devvit.json, which Devvit manages separately.
        // Remove only legacy USER-managed cron jobs so they do not duplicate the
        // config-managed schedules or consume the recurring-action quota. Keep
        // one-off jobs (including pending cleanup work) intact.
        const userManagedJobs = await scheduler.listJobs([
            ScheduledActionManager.USER,
        ]);
        const legacyRecurringJobs = userManagedJobs.filter(
            (job) => "cron" in job
        );

        const cancellationResults = await Promise.allSettled(
            legacyRecurringJobs.map((job) => scheduler.cancelJob(job.id))
        );
        const cancellationFailures = cancellationResults.flatMap(
            (result, index) =>
                result.status === "rejected"
                    ? [
                          {
                              jobName:
                                  legacyRecurringJobs[index]?.name ?? "unknown",
                              jobId:
                                  legacyRecurringJobs[index]?.id ?? "unknown",
                              error: String(result.reason),
                          },
                      ]
                    : []
        );

        logger.info("Legacy recurring scheduler cleanup completed", {
            userManagedJobs: userManagedJobs.length,
            legacyRecurringJobs: legacyRecurringJobs.length,
            canceledJobs:
                cancellationResults.length - cancellationFailures.length,
            failedJobs: cancellationFailures.length,
        });

        if (cancellationFailures.length > 0) {
            logger.error("Some legacy recurring jobs could not be canceled", {
                cancellationFailures,
            });
            throw new Error(
                `Could not cancel ${cancellationFailures.length} legacy recurring scheduler job(s)`
            );
        }

        await populateCleanupLogAndScheduleCleanup();

        logger.info("App-upgrade cleanup scheduling completed");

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
        });

        const response: TriggerResponse = {
            message: "app upgrade failed",
        };

        return c.json(response, 500);
    }
};
