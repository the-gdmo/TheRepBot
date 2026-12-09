import { OnCommentCreateRequest, TriggerResponse } from "@devvit/web/shared";
import { Context } from "hono";
import { commentOnModSuperAwarderLegendOrGuardianReply } from "./legend";
import { handleClientCommentCreate } from "./handlePostOrComment";
import { logger } from "../../utils/logger";
import { getEnabledStatus } from "../../utils/common-utilities";

export const onCommentCreate = async (c: Context): Promise<Response> => {
    const enabledSetting = await getEnabledStatus("enableBot");
    const botIsEnabled = enabledSetting === "enabled";
    const redisStatisticsEnabled = await getEnabledStatus(
        "enableRedisStatistics"
    );
    const enableRedisStatistics = redisStatisticsEnabled === "enabled";

    if (!botIsEnabled && !enableRedisStatistics) {
        logger.info(
            "Bot and Redis statistics are disabled, skipping comment creation handling."
        );
        return c.json(
            {
                message: "CommentCreate event skipped because bot is disabled.",
            },
            200
        );
    }

    const event = await c.req.json<OnCommentCreateRequest>();

    if (!event.comment?.id) {
        return c.json<TriggerResponse>(
            { message: "CommentCreate event missing comment ID" },
            400
        );
    }

    await handleClientCommentCreate(event);

    if (enableRedisStatistics) {
        return c.json<TriggerResponse>(
            { message: "CommentCreate event recorded for Redis statistics" },
            200
        );
    }

    await commentOnModSuperAwarderLegendOrGuardianReply(event);

    return c.json<TriggerResponse>(
        { message: "CommentCreate event handled successfully" },
        200
    );
};
