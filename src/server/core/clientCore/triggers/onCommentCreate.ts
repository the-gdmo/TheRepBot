import { OnCommentCreateRequest, TriggerResponse } from "@devvit/web/shared";
import { Context } from "hono";
import { commentOnModSuperAwarderLegendOrGuardianReply } from "./legend";
import { handleClientCommentCreate } from "./handlePostOrComment";
import { logger } from "../../utils/logger";
import { getEnabledStatus } from "../../utils/common-utilities";

export const onCommentCreate = async (c: Context): Promise<Response> => {
    const event = await c.req.json<OnCommentCreateRequest>();

    if (!event.comment?.id) {
        return c.json<TriggerResponse>(
            { message: "CommentCreate event missing comment ID" },
            400
        );
    }

    await handleClientCommentCreate(event);

    const redisStatisticsSetting = await getEnabledStatus(
        "enableRedisStatistics"
    );
    const redisStatisticsEnabled = redisStatisticsSetting === "enabled";

    if (redisStatisticsEnabled) {
        logger.info("CommentCreate event processed for Redis statistics", {
            commentId: event.comment.id,
            permalink: event.comment.permalink,
        });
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
