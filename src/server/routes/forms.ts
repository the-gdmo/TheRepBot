import { Hono } from "hono";
import type { Context as HonoContext } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { DevvitRouteType } from "devvit-routes-helper";
import type { FormRoute } from "./route-types";
import type { JsonObject, T3, UiResponse } from "@devvit/web/shared";
import { reddit, redis } from "@devvit/web/server";
import { POINTS_STORE_KEY } from "../core/utils/redisKeys";
import {
    createRequestContext,
    toUiResponse,
    type UiCapture,
} from "../core/request-context";
import { logger } from "../core/utils/logger";
import { manualSetPointsFormHandler } from "../core/utils/mod-utilities";
import type { FormOnSubmitEvent } from "../core/moderation";
import {
    manualSetFlairManagementFormHandler,
    manualSetFlairManagementForUserFormHandler,
    transferWikiFormHandler,
} from "../core/moderation";
import {
    manualSetUserWikiTotalsFormHandler,
    manualPostRestrictionRemovalHandler,
} from "../core/utils/mod-utilities";
import { buildPinnedCommentTextOnLeaderboardPost } from "../core/utils/common-utilities";

type CreatePostFormValues = {
    postTitle?: string;
    stickyPost?: boolean;
    removeExisting?: boolean;
    lockBotComment?: boolean;
};

export interface CustomPostData {
    postId: T3;
}

export interface LeaderboardEntry {
    rank: number;
    username: string;
    points: number;
}

export const forms = new Hono();

const REDIS_KEY = "customPostData";

/**
 * Returns users ordered from highest points to lowest points.
 */
export async function getFullLeaderboard(): Promise<LeaderboardEntry[]> {
    const entries = await redis.zRange(POINTS_STORE_KEY, 0, -1, {
        by: "rank",
        reverse: true,
    });

    return entries.map((entry, index) => ({
        rank: index + 1,
        username: entry.member,
        points: entry.score,
    }));
}

/**
 * Create or replace the custom leaderboard post.
 */
forms.post("/create-post", async (c) => {
    try {
        const submission = await c.req.json<{
            values?: CreatePostFormValues;
        } & CreatePostFormValues>();
        const values = submission.values ?? submission;

        const subredditName = (await reddit.getCurrentSubreddit())?.name;

        if (!subredditName) {
            throw new Error("Subreddit name could not be determined");
        }

        // Remove the previous leaderboard post if requested.
        if (values.removeExisting) {
            const existing = await redis.get(REDIS_KEY);

            if (existing) {
                try {
                    const data = JSON.parse(existing) as CustomPostData;
                    const oldPost = await reddit.getPostById(data.postId);

                    await oldPost.remove();
                    console.log("Removed existing leaderboard post");
                } catch (error) {
                    console.warn("Failed to remove old post:", error);
                }
            }
        }

        const postTitle = values.postTitle?.trim() || "RepBot High Scores";

        // Create the leaderboard post.
        const post = await reddit.submitCustomPost({
            subredditName,
            title: postTitle,
        });

        const newData: CustomPostData = {
            postId: post.id as T3,
        };

        // Store the new leaderboard post ID.
        await redis.set(REDIS_KEY, JSON.stringify(newData));

        // Apply the requested sticky setting.
        if (values.stickyPost) {
            await post.sticky();
        }

        const commentText = await buildPinnedCommentTextOnLeaderboardPost(subredditName);

        // Add and distinguish the explanatory bot comment.
        const botComment = await reddit.submitComment({
            id: post.id,
            text: commentText,
        });

        await botComment.distinguish(true);

        if (values.lockBotComment) {
            await botComment.lock();
        }

        const response: UiResponse = {
            showToast: {
                text: "Leaderboard post has been created successfully",
                appearance: "success",
            },
            navigateTo: `https://reddit.com/r/${subredditName}/comments/${post.id}`,
        };

        return c.json<UiResponse>(response, 200);
    } catch (error) {
        console.error("Create leaderboard post error:", error);

        const response: UiResponse = {
            showToast: {
                text: "Failed to create leaderboard post. Check the server logs for details.",
                appearance: "neutral",
            },
        };

        return c.json<UiResponse>(response, 500);
    }
});

forms.post("/set-points", async (c) => {
    const data = await c.req.json().catch(() => ({}));
    const capture: UiCapture = {};

    try {
        const context = await createRequestContext(data, capture);

        await manualSetPointsFormHandler(
            data as FormOnSubmitEvent<JsonObject>,
            context
        );

        return c.json<UiResponse>(toUiResponse(capture), 200);
    } catch (error) {
        logger.error(`Manual points form submission failed: ${error}`);

        return c.json<UiResponse>(
            {
                showToast: {
                    text: "Failed to update the user's score",
                    appearance: "neutral",
                },
            },
            500
        );
    }
});

// Additional configured form-submit handlers. These complete the form map in
// devvit.json and reuse the existing moderation/business logic.
async function runFormHandler(
    c: HonoContext,
    handler: (event: any, context: any) => Promise<void>
) {
    const event = await c.req.json().catch(() => ({}));
    const capture: UiCapture = {};

    try {
        const context = await createRequestContext(event, capture);
        await handler(event, context);
        return c.json<UiResponse>(toUiResponse(capture), 200);
    } catch (error) {
        logger.error("Form submission failed", { error: String(error) });
        return c.json<UiResponse>(
            {
                showToast: {
                    text: "The form could not be submitted. Check the server logs for details.",
                    appearance: "neutral",
                },
            },
            500
        );
    }
}

forms.post("/set-user-wiki-totals", (c) =>
    runFormHandler(c, manualSetUserWikiTotalsFormHandler)
);

forms.post("/check-flair-toggle", (c) =>
    runFormHandler(c, manualSetFlairManagementFormHandler)
);

forms.post("/check-flair-toggle-for-user", (c) =>
    runFormHandler(c, manualSetFlairManagementForUserFormHandler)
);

forms.post("/remove-post-restriction", (c) =>
    runFormHandler(c, manualPostRestrictionRemovalHandler)
);

forms.post("/transfer-wiki", (c) =>
    runFormHandler(c, transferWikiFormHandler)
);

function forwardFormRoute(localPath: string) {
    return async (c: HonoContext) => {
        const url = new URL(c.req.url);
        url.pathname = localPath;
        const response = await forms.fetch(
            new Request(url, c.req.raw.clone())
        );
        const payload = await response.json().catch(() => ({}));
        return c.json<UiResponse>(
            payload as UiResponse,
            response.status as ContentfulStatusCode
        );
    };
}

export const formRoutes: FormRoute[] = [
    {
        type: DevvitRouteType.Form,
        path: "/internal/form/create-post",
        formName: "post-create-form",
        handler: forwardFormRoute("/create-post"),
    },
    {
        type: DevvitRouteType.Form,
        path: "/internal/form/set-points",
        formName: "manualSetPointsForm",
        handler: forwardFormRoute("/set-points"),
    },
    {
        type: DevvitRouteType.Form,
        path: "/internal/form/set-user-wiki-totals",
        formName: "manualSetUserWikiTotalsForm",
        handler: forwardFormRoute("/set-user-wiki-totals"),
    },
    {
        type: DevvitRouteType.Form,
        path: "/internal/form/check-flair-toggle",
        formName: "manualSetFlairManagementForm",
        handler: forwardFormRoute("/check-flair-toggle"),
    },
    {
        type: DevvitRouteType.Form,
        path: "/internal/form/check-flair-toggle-for-user",
        formName: "manualSetFlairManagementForUserForm",
        handler: forwardFormRoute("/check-flair-toggle-for-user"),
    },
    {
        type: DevvitRouteType.Form,
        path: "/internal/form/remove-post-restriction",
        formName: "manualPostRestrictionRemovalForm",
        handler: forwardFormRoute("/remove-post-restriction"),
    },
    {
        type: DevvitRouteType.Form,
        path: "/internal/form/transfer-wiki",
        formName: "transferWikiForm",
        handler: forwardFormRoute("/transfer-wiki"),
    },
];
