import { OnCommentCreateRequest, TriggerResponse } from "@devvit/web/shared";
import { Context } from "hono";
import { commentOnModSuperAwarderLegendOrGuardianReply } from "./legend";
import { handleClientCommentCreate } from "./handlePostOrComment";
import { checkIfMethodShouldOccur } from "../../..";

export const onCommentCreate = async (c: Context): Promise<Response> => {
    if (!(await checkIfMethodShouldOccur())) {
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
    await commentOnModSuperAwarderLegendOrGuardianReply(event);

    return c.json<TriggerResponse>(
        { message: "CommentCreate event handled successfully" },
        200
    );
};
