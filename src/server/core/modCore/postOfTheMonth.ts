import { Post, reddit, settings } from "@devvit/web/server";
import { logger } from "../utils/logger";
import { Context } from "hono";
import { getEnabledStatus } from "../utils/common-utilities";

export async function addPostOfTheMonthFlair(
    c: Context
): Promise<Response | undefined> {
    const redisStatisticsSetting = await getEnabledStatus(
        "enableRedisStatistics"
    );
    const redisStatisticsEnabled = redisStatisticsSetting === "enabled";

    if (redisStatisticsEnabled) {
        return c.json(
            {
                message:
                    "Update leaderboard job skipped because redis statistics are enabled",
            },
            200
        );
    }

    const settingEnablePostOfTheMonth = await settings.get(
        "enablePostOfTheMonth"
    );
    const settingPostOfTheMonthFlairText = await settings.get(
        "postOfTheMonthFlairText"
    );
    const settingPostOfTheMonthFlairCSSClass = await settings.get(
        "postOfTheMonthFlairCSSClass"
    );
    const settingPostOfTheMonthFlairTemplate = await settings.get(
        "postOfTheMonthFlairTemplate"
    );

    const enablePostOfTheMonth =
        (settingEnablePostOfTheMonth as boolean) ?? false;

    if (!enablePostOfTheMonth) {
        logger.error(`Post Of The Month is not enabled`);
        return c.json(
            {
                message: "Post Of The Month is not enabled",
            },
            200
        );
    }

    // const trackingPage =
    //     (settingPostOfTheMonthPage as string) ??
    //     "therepbot/postqualitytracker";

    const postOfTheMonthFlairText =
        (settingPostOfTheMonthFlairText as string) ?? "";

    let postOfTheMonthCSSClass =
        (settingPostOfTheMonthFlairCSSClass as string) ?? "";
    const postOfTheMonthFlairTemplate =
        (settingPostOfTheMonthFlairTemplate as string) ?? "";

    if (postOfTheMonthFlairTemplate) postOfTheMonthCSSClass = "";

    if (!postOfTheMonthFlairText) {
        logger.warn("❌ No Post of the Month flair configuration set");
        return;
    }

    const subreddit = await reddit.getCurrentSubreddit();
    const subredditName = subreddit.name;

    // const safeWiki = new SafeWikiClient(reddit);

    // let existingPage;
    // try {
    //     existingPage = await safeWiki.getWikiPage(subredditName, trackingPage);
    // } catch {
    //     existingPage = undefined;
    // }

    // const initialContent = `# `;
    // if (!existingPage) {
    //     await safeWiki.createWikiPage({
    //         subredditName,
    //         page: trackingPage,
    //         content: initialContent,
    //         reason: "Creating initial wiki page for Post Of The Month",
    //     });
    //     logger.info(`Created initial tracking page`, { trackingPage });
    // }

    // let content = existingPage?.contentMd?.trim() ?? "#";
    // if (!content || content === "# ") {
    //     logger.info("ℹ️ Post of the Month tracker is empty");
    //     content = "| Date | Post | Author |\n|--------|------|------|\n";
    // }

    // ──────────────── FETCH TOP POSTS THIS MONTH ────────────────
    const topPostsListing = reddit.getTopPosts({
        timeframe: "month",
        subredditName,
        limit: 50,
    });

    if (!topPostsListing) {
        logger.info("ℹ️ No posts found in the top monthly filter");
        return;
    }

    // Get all posts from the Listing
    const allPosts: Post[] = await topPostsListing.all();

    if (!allPosts || allPosts.length === 0) {
        logger.info("ℹ️ No posts available in top monthly listing");
        return;
    }

    // ──────────────── LOG NEW POSTS ────────────────
    // for (const post of allPosts) {
    //     const seenKey = `potm:seen-posts:${post.id}`;
    //     const alreadySeen = await redis.exists(seenKey);
    //     if (!alreadySeen) {
    //         await redis.set(seenKey, "1");
    //         logger.info("🆕 New Post of the Month entry detected", {
    //             postId: post.id,
    //             score: post.score,
    //             author: post.authorName,
    //         });
    //     }
    // }

    // if (allPosts.length === 0) {
    //     logger.info("ℹ️ No new posts to add to the Post of the Month table");
    // }

    // ──────────────── PICK WINNER BY HIGHEST SCORE ────────────────
    const winnerPost = allPosts.reduce((prev, curr) =>
        curr.score > prev.score ? curr : prev
    );

    logger.info("🏆 Post of the Month selected based on upvotes", {
        postId: winnerPost.id,
        permalink: winnerPost.permalink,
        score: winnerPost.score,
    });

    // Apply flair
    await reddit.setPostFlair({
        subredditName,
        postId: winnerPost.id,
        text: postOfTheMonthFlairText,
        cssClass: postOfTheMonthCSSClass,
        flairTemplateId: postOfTheMonthFlairTemplate,
    });

    logger.info("🏷️ Post of the Month flair applied", {
        postId: winnerPost.id,
        postOfTheMonthFlairText,
        postOfTheMonthFlairTemplate,
        cssClass: postOfTheMonthCSSClass,
    });

    // TODO: FIX THIS IF IT SEEMS NECESSARY TO DO SO
    // // ──────────────── APPEND NEW POSTS TO WIKI TABLE ────────────────
    // for (const post of allPosts) {
    //     const now = new Date();
    //     const month = String(now.getUTCMonth() + 1).padStart(2, "0");
    //     const day = String(now.getUTCDate()).padStart(2, "0");
    //     const year = now.getUTCFullYear();
    //     const date = `${month}-${day}-${year}`; // MM-DD-YYYY

    //     const postLink = `https://reddit.com${post.permalink}`;
    //     const authorName = post.authorName;

    //     // content += `| ${date} | [${post.title}](${postLink}) | /u/${authorName} |\n`;
    //     content += `| 02-05-2026 | test2 | /u/${authorName} |\n`;
    // }

    // // ──────────────── CREATE OR UPDATE WIKI PAGE ────────────────
    // try {
    //     if (!existingPage) {
    //         await safeWiki.createWikiPage({
    //             subredditName,
    //             page: trackingPage,
    //             content,
    //             reason: "Initial Post of the Month wiki page setup",
    //         });
    //         logger.info("✅ Created Post of the Month wiki page", {
    //             trackingPage,
    //         });
    //     } else {
    //         await reddit.updateWikiPage({
    //             subredditName,
    //             page: trackingPage,
    //             content,
    //             reason: `Append new Post of the Month entry`,
    //         });
    //         logger.info("✅ Post of the Month wiki page updated", {
    //             trackingPage,
    //             newPosts: allPosts.map(p => p.id),
    //         });
    //     }
    // } catch (err) {
    //     logger.error("❌ Failed to create/update Post of the Month wiki page", {
    //         trackingPage,
    //         error: String(err),
    //     });
    // }
}
