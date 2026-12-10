import type { Context } from "hono";
import {
    TaskResponse,
    ScheduledJob,
    scheduler,
    redis,
} from "@devvit/web/server";
import { checkForUpdates } from "../../upgradeNotify/upgradeNotifier";
import { UPGRADE_NOTIFIER_JOB } from "../constants";
import { getEnabledStatus } from "../../utils/common-utilities";

type ScheduleUpdateCheckRequest = {
    delayMinutes: number;
};

type ScheduleUpdateCheckResponse = {
    jobId: string;
    message: string;
};

export const handleUpdateCheckJob = async (c: Context): Promise<Response> => {
    const redisStatisticsSetting = await getEnabledStatus(
        "enableRedisStatistics"
    );
    const redisStatisticsEnabled = redisStatisticsSetting === "enabled";

    if (redisStatisticsEnabled) {
        const jobs = await scheduler.listJobs();
        const upgradeNotifierJob = jobs.filter(
            (job) => job.name === UPGRADE_NOTIFIER_JOB
        );
        upgradeNotifierJob.map(
            async (job) => await redis.set("update-check-job", job.id)
        );
        return c.json(
            {
                message: "Update check job skipped because redis statistics are enabled",
            },
            200
        );
    }

    const { delayMinutes } = await c.req.json<ScheduleUpdateCheckRequest>();

    const runAt = new Date(Date.now() + delayMinutes * 60 * 1000);

    const scheduledJob: ScheduledJob = {
        id: `update-check-${Date.now()}`,
        name: "update-check",
        data: {},
        runAt,
    };

    const jobId = await scheduler.runJob(scheduledJob);

    await redis.set("update-check-job", jobId);

    return c.json<ScheduleUpdateCheckResponse>(
        {
            jobId,
            message: "Update check scheduled successfully",
        },
        200
    );
};

export const runUpdateCheckJob = async (c: Context): Promise<Response> => {
    const redisStatisticsSetting = await getEnabledStatus(
        "enableRedisStatistics"
    );
    const redisStatisticsEnabled = redisStatisticsSetting === "enabled";
    if (redisStatisticsEnabled) {
        return c.json(
            {
                message:
                    "Update check job skipped because redis stats are enabled",
            },
            200
        );
    }

    await checkForUpdates();

    return c.json<TaskResponse>({ success: true }, 200);
};
