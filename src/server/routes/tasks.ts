import { DevvitRouteType } from "devvit-routes-helper";
import type { TaskRoute } from "./route-types";
import type { TaskResponse } from "@devvit/web/server";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { runUpdateCheckJob } from "../core/clientCore/triggers/handleUpdateCheck";
import { modInfoJob, updateLeaderboard } from "../core/clientCore/leaderboard";
import { modDigestJob } from "../core/modCore/modDigest";
import { addPostOfTheMonthFlair } from "../core/modCore/postOfTheMonth";
import { cleanupDeletedAccounts } from "../core/utils/cleanupTasks";

type TaskHandler = (c: Context) => Promise<Response | void>;

/**
 * Adapt existing task functions to the typed TaskResponse required by
 * devvit-routes-helper. The helper's TaskResponse is currently an empty
 * object; preserve the original handler's HTTP status and JSON payload.
 */
function taskHandler(handler: TaskHandler) {
    return async (c: Context) => {
        try {
            const result = await handler(c);

            if (result instanceof Response) {
                const payload = await result
                    .clone()
                    .json()
                    .catch(() => ({}));
                return c.json<TaskResponse>(
                    payload as TaskResponse,
                    result.status as ContentfulStatusCode
                );
            }

            return c.json<TaskResponse>({}, 200);
        } catch (error) {
            console.error("Scheduled task handler failed", { error });
            return c.json<TaskResponse>({}, 500);
        }
    };
}

export const taskRoutes: TaskRoute[] = [
    {
        type: DevvitRouteType.Task,
        jobName: "upgradeNotifier",
        path: "/internal/scheduler/upgrade-notifier",
        handler: taskHandler(runUpdateCheckJob),
    },
    {
        type: DevvitRouteType.Task,
        jobName: "modDigest",
        path: "/internal/scheduler/mod-digest",
        handler: taskHandler(modDigestJob),
    },
    {
        type: DevvitRouteType.Task,
        jobName: "updateModInfo",
        path: "/internal/scheduler/update-modinfo",
        handler: taskHandler(modInfoJob),
    },
    {
        type: DevvitRouteType.Task,
        jobName: "updateLeaderboard",
        path: "/internal/scheduler/update-leaderboard",
        handler: taskHandler(updateLeaderboard),
    },
    {
        type: DevvitRouteType.Task,
        jobName: "cleanupDeletedAccounts",
        path: "/internal/scheduler/cleanup",
        handler: taskHandler(cleanupDeletedAccounts),
    },
    {
        type: DevvitRouteType.Task,
        jobName: "updatePostOfTheMonth",
        path: "/internal/scheduler/post-of-the-month",
        handler: taskHandler(addPostOfTheMonthFlair),
    },
];
