import { settings, reddit, redis, WikiPage } from "@devvit/web/server";
import pluralize from "pluralize";
import { logger } from "../utils/logger";
import { POINTS_STORE_KEY } from "../utils/redisKeys";
import { getSubredditName, SafeWikiClient } from "../utils/utility";
import { Context } from "hono";
import { specialCharRegex } from "./constants";
import { getEnabledStatus } from "../utils/common-utilities";

export function capitalize(word: string): string {
    return word.charAt(0).toUpperCase() + word.slice(1);
}

/**
 * Escapes text that will be inserted into Reddit/CommonMark markdown.
 *
 * This deliberately includes backslash itself in the same single pass as the
 * punctuation Reddit's markdown can use. That is important for strings such as
 * `\\[` or `\\*`: both the existing backslash and the following markdown
 * character must be escaped independently. Other characters are left alone,
 * because Reddit shows the backslash in `\\?` instead of removing it.
 *
 * Newlines/tabs are collapsed so user-controlled text cannot create a new wiki
 * table row/cell or otherwise change the surrounding markdown structure.
 */
export function escapeMarkdownText(input: string): string {
    return String(input)
        .replace(/[\r\n\t]+/g, " ")
        .replace(/[\\\`\*\_\{\}\[\]\(\)\#\+\-\.\!\:\|\&\<\>\^\~\"\']/g, "\\$&");
}

/**
 * Escapes a URL used as a markdown link destination. Reddit permalinks are
 * normally already safe, but encoding the destination also protects against
 * parentheses, whitespace, backslashes, and other characters that can terminate
 * or corrupt markdown link syntax.
 */
export function escapeMarkdownUrl(input: string): string {
    return encodeURI(String(input)).replace(/\(/g, "%28").replace(/\)/g, "%29");
}

export function markdownEscape(input: string): string {
    return escapeMarkdownText(input);
}

/**
 * Tracks the one-time migration that makes an already-existing leaderboard wiki
 * page authoritative over Redis. Without this guard, every scheduled leaderboard
 * refresh could restore an older wiki snapshot and erase points that were added to
 * Redis since the previous wiki update.
 */
export function leaderboardWikiImportKey(
    subredditName: string,
    wikiPageName: string
): string {
    return `leaderboard:wikiImport:v1:${subredditName.toLowerCase()}:${wikiPageName.toLowerCase()}`;
}

type LeaderboardWikiEntry = {
    member: string;
    score: number;
};

/**
 * Parses the leaderboard table that this file renders to the wiki.
 *
 * Returns undefined when the page does not look like a leaderboard at all. An
 * empty array is different: it means the page has a valid leaderboard table but
 * contains no users, so Redis should be cleared during migration.
 */
export function parseLeaderboardWikiEntries(
    content: string
): LeaderboardWikiEntry[] | undefined {
    const lines = content.replace(/\r\n/g, "\n").split("\n");
    const headerIndex = lines.findIndex((line) =>
        /^\s*\|?\s*User\s*\|\s*.+?\s+Earned\s*\|?\s*$/i.test(line)
    );

    if (headerIndex < 0) return;

    const entries = new Map<string, LeaderboardWikiEntry>();

    // Skip the header and its alignment row. Stop at the first blank line after
    // the table, which is how updateLeaderboard separates the table from prose.
    for (let index = headerIndex + 2; index < lines.length; index += 1) {
        const line = lines[index]?.trim() ?? "";
        if (!line) break;
        if (/^No users have been awarded yet\.?$/i.test(line)) break;

        const scoreMatch = line.match(
            /\|\s*([0-9][0-9,]*(?:\.[0-9]+)?)\s*\|?\s*$/
        );
        if (!scoreMatch?.[1]) continue;

        const score = Number(scoreMatch[1].replace(/,/g, ""));
        if (!Number.isFinite(score) || score < 0) continue;

        let member: string | undefined;

        // Prefer the wiki/user URL because markdown labels may contain escaped
        // punctuation (for example an underscore in a username).
        const wikiUserMatch = line.match(
            /https?:\/\/(?:old\.)?reddit\.com\/r\/[^/\s)]+\/wiki\/user\/([^/\s)#?]+)(?:\/\d+)?/i
        );
        if (wikiUserMatch?.[1]) {
            try {
                member = decodeURIComponent(wikiUserMatch[1]);
            } catch {
                member = wikiUserMatch[1];
            }
        }

        // Compatibility fallback for older/custom leaderboard rows that retained
        // a normal markdown link but did not use the canonical wiki/user URL.
        if (!member) {
            const labelMatch = line.match(/^\s*\|?\s*\[([^\]]+)\]\(/);
            if (labelMatch?.[1]) {
                member = labelMatch[1].replace(/\\(.)/g, "$1");
            }
        }

        // Final fallback for a plain `username | score` table row.
        if (!member) {
            const plainMatch = line.match(
                /^\s*\|?\s*(?:\/?u\/)?([A-Za-z0-9_-]+)\s*\|/i
            );
            member = plainMatch?.[1];
        }

        if (!member) continue;
        const normalizedMember = normalizeLeaderboardUsernameForLookup(member);
        if (!normalizedMember) continue;

        // Deduplicate case-insensitively while preserving the best available
        // spelling. updateLeaderboard() later asks Reddit for the canonical casing.
        entries.set(normalizedMember.toLowerCase(), {
            member: normalizedMember,
            score,
        });
    }

    return [...entries.values()];
}

/**
 * Brings the scores on an already-existing leaderboard wiki page into
 * POINTS_STORE_KEY once. Scores are merged, keeping each user's higher total,
 * so pointing the setting at a shorter page can never remove anyone's points.
 */
export async function replaceLeaderboardRedisFromExistingWikiOnce(
    _: unknown,
    subredditName: string,
    wikiPageName: string,
    wikiPage: WikiPage
): Promise<void> {
    const importKey = leaderboardWikiImportKey(subredditName, wikiPageName);
    if (await redis.get(importKey)) return;

    const entries = parseLeaderboardWikiEntries(getWikiMarkdown(wikiPage));
    if (entries === undefined) {
        logger.warn(
            "⚠️ Existing leaderboard wiki could not be parsed; Redis was left unchanged",
            { subredditName, wikiPageName }
        );
        return;
    }

    const currentScores = new Map(
        (await getAllSortedSetEntries(POINTS_STORE_KEY)).map((entry) => [
            entry.member.toLowerCase(),
            entry.score,
        ])
    );

    await zAddInBatches(
        POINTS_STORE_KEY,
        entries.filter(
            (entry) =>
                entry.score >
                (currentScores.get(entry.member.toLowerCase()) ?? -1)
        )
    );

    await redis.set(importKey, new Date().toISOString());

    logger.info("📥 Merged scores from existing leaderboard wiki", {
        subredditName,
        wikiPageName,
        importedUsers: entries.length,
    });
}

/**
 * Recover POINTS_STORE_KEY when an older installation left it with a non-ZSET
 * Redis type. Current code writes this key only with ZADD; this migration is
 * specifically for pre-existing data written by an older version or manually.
 *
 * The old value is renamed to a backup key and is never deleted. Scores are
 * restored from a legacy hash/JSON value when its shape is recognizable, and
 * merged with the configured leaderboard wiki page when available.
 */
const POINTS_STORE_MIGRATION_BACKUP_POINTER = `${POINTS_STORE_KEY}:migration:backup`;

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === "object" && value !== null && !Array.isArray(value);
}

function toValidScore(value: unknown): number | undefined {
    const score =
        typeof value === "number"
            ? value
            : typeof value === "string" && value.trim() !== ""
            ? Number(value)
            : Number.NaN;

    return Number.isFinite(score) && score >= 0 ? score : undefined;
}

function normalizeLegacyScoreEntries(
    entries: Array<{ member: unknown; score: unknown }>
): LeaderboardWikiEntry[] {
    const normalized = new Map<string, LeaderboardWikiEntry>();

    for (const entry of entries) {
        if (typeof entry.member !== "string" || !entry.member.trim()) continue;

        const member = normalizeLeaderboardUsernameForLookup(entry.member);
        const score = toValidScore(entry.score);

        if (!member || score === undefined) continue;

        const indexKey = member.toLowerCase();
        const existing = normalized.get(indexKey);

        if (!existing || score > existing.score) {
            normalized.set(indexKey, { member, score });
        }
    }

    return [...normalized.values()];
}

/**
 * Accepts only recognizable formats:
 *   - [{ member|username, score|points }]
 *   - { username: numericScore }
 *   - { scores: { username: numericScore } }
 *   - { entries: [...] }
 *
 * Unknown string formats are not guessed or discarded.
 */
function parseLegacyPointsJson(
    raw: string
): LeaderboardWikiEntry[] | undefined {
    let parsed: unknown;

    try {
        parsed = JSON.parse(raw) as unknown;
    } catch {
        return undefined;
    }

    if (Array.isArray(parsed)) {
        const entries = parsed.flatMap((item) => {
            if (!isRecord(item)) return [];

            const member =
                item.member ?? item.username ?? item.user ?? item.name;
            const score =
                item.score ?? item.points ?? item.total ?? item.reputation;

            return [{ member, score }];
        });

        const normalized = normalizeLegacyScoreEntries(entries);

        return entries.length === 0 || normalized.length > 0
            ? normalized
            : undefined;
    }

    if (!isRecord(parsed)) return undefined;

    const nestedEntries = Array.isArray(parsed.entries)
        ? parsed.entries
        : Array.isArray(parsed.users)
        ? parsed.users
        : undefined;

    if (nestedEntries) {
        return parseLegacyPointsJson(JSON.stringify(nestedEntries));
    }

    const scoreMap = isRecord(parsed.scores)
        ? parsed.scores
        : isRecord(parsed.points)
        ? parsed.points
        : parsed;

    const entries = Object.entries(scoreMap).flatMap(([member, value]) => {
        if (["version", "updatedAt", "timestamp"].includes(member)) return [];

        if (isRecord(value)) {
            const score =
                value.score ?? value.points ?? value.total ?? value.reputation;

            return [{ member: value.username ?? member, score }];
        }

        return [{ member, score: value }];
    });

    const normalized = normalizeLegacyScoreEntries(entries);

    return entries.length === 0 || normalized.length > 0
        ? normalized
        : undefined;
}

async function readLegacyPointsEntries(
    key: string,
    keyType: string
): Promise<LeaderboardWikiEntry[] | undefined> {
    if (keyType === "hash") {
        const values = (await redis.hGetAll(key)) ?? {};
        const entries = normalizeLegacyScoreEntries(
            Object.entries(values).map(([member, score]) => ({
                member,
                score,
            }))
        );

        // Do not mistake a non-empty but unrecognized hash for an empty
        // leaderboard; leave it untouched unless another source can recover it.
        return Object.keys(values).length === 0 || entries.length > 0
            ? entries
            : undefined;
    }

    if (keyType === "string") {
        const raw = await redis.get(key);
        return raw === undefined || raw === null
            ? undefined
            : parseLegacyPointsJson(raw);
    }

    return undefined;
}

function mergePointsEntries(
    ...groups: Array<LeaderboardWikiEntry[] | undefined>
): LeaderboardWikiEntry[] {
    const merged = new Map<string, LeaderboardWikiEntry>();

    for (const group of groups) {
        if (!group) continue;

        for (const entry of group) {
            const key = entry.member.toLowerCase();
            const existing = merged.get(key);

            if (!existing || entry.score > existing.score) {
                merged.set(key, entry);
            }
        }
    }

    return [...merged.values()];
}

async function getConfiguredWikiLeaderboardEntries(): Promise<
    LeaderboardWikiEntry[] | undefined
> {
    try {
        const subredditName = await getSubredditName();
        const wikiPageName =
            (await settings.get<string>("leaderboardName"))?.trim() ||
            "leaderboard";

        const wikiPage = await new SafeWikiClient(reddit).getWikiPage(
            subredditName,
            wikiPageName
        );

        if (!wikiPage) return undefined;

        return parseLeaderboardWikiEntries(getWikiMarkdown(wikiPage));
    } catch (error) {
        logger.warn("Could not read leaderboard wiki during points migration", {
            error: error instanceof Error ? error.message : String(error),
        });

        return undefined;
    }
}

/**
 * Ensures that POINTS_STORE_KEY is either a sorted set or absent (Redis does
 * not retain empty sorted sets). An absent key is safe for ZRANGE/ZADD and the
 * first subsequent ZADD will create it as a ZSET.
 */
export async function ensurePointsStoreIsSortedSet(): Promise<void> {
    const currentType = await redis.type(POINTS_STORE_KEY);

    if (currentType === "zset") {
        // A previous migration may have completed but failed to clear its marker.
        if (await redis.exists(POINTS_STORE_MIGRATION_BACKUP_POINTER)) {
            await redis.del(POINTS_STORE_MIGRATION_BACKUP_POINTER);
        }
        return;
    }

    if (currentType === "none") {
        const pendingBackup = await redis.get(
            POINTS_STORE_MIGRATION_BACKUP_POINTER
        );

        if (!pendingBackup) return;
        // Continue below and recover from the archived value.
    }

    let backupKey = await redis.get(POINTS_STORE_MIGRATION_BACKUP_POINTER);
    let preloadedLegacyEntries: LeaderboardWikiEntry[] | undefined;
    let preloadedWikiEntries: LeaderboardWikiEntry[] | undefined;
    let wikiWasLoaded = false;

    if (!backupKey) {
        const timestamp = Date.now();
        const backupPrefix = `${POINTS_STORE_KEY}:wrongtype-backup:${timestamp}`;
        backupKey = backupPrefix;

        let suffix = 0;
        while ((await redis.type(backupKey)) !== "none") {
            backupKey = `${backupPrefix}:${++suffix}`;
        }

        // Read the legacy value before moving it. If it is not recognizable and
        // no valid wiki source exists, fail without touching the live key.
        preloadedLegacyEntries =
            currentType === "none"
                ? undefined
                : await readLegacyPointsEntries(POINTS_STORE_KEY, currentType);

        preloadedWikiEntries = await getConfiguredWikiLeaderboardEntries();
        wikiWasLoaded = true;

        if (
            preloadedLegacyEntries === undefined &&
            preloadedWikiEntries === undefined
        ) {
            throw new Error(
                `Cannot safely convert ${POINTS_STORE_KEY} from Redis type ` +
                    `"${currentType}" to zset: its legacy format is unknown and ` +
                    "the configured leaderboard wiki could not be read. " +
                    "The original Redis key was left untouched."
            );
        }

        await redis.set(POINTS_STORE_MIGRATION_BACKUP_POINTER, backupKey);

        try {
            await redis.rename(POINTS_STORE_KEY, backupKey);
        } catch (error) {
            // If another invocation already moved the key, continue from the
            // pointer. Otherwise preserve the original failure.
            const actualType = await redis.type(POINTS_STORE_KEY);
            const backupType = await redis.type(backupKey);

            if (backupType === "none" && actualType !== "none") {
                await redis.del(POINTS_STORE_MIGRATION_BACKUP_POINTER);
                throw error;
            }
        }
    }

    // A pending backup pointer also handles retries after a failure between
    // RENAME and ZADD.
    let backupType = await redis.type(backupKey);

    if (backupType === "none" && currentType !== "none") {
        const liveType = await redis.type(POINTS_STORE_KEY);

        if (liveType !== "none" && liveType !== "zset") {
            await redis.rename(POINTS_STORE_KEY, backupKey);
            backupType = await redis.type(backupKey);
        }
    }

    const archivedLegacyEntries =
        backupType === "none"
            ? undefined
            : await readLegacyPointsEntries(backupKey, backupType);

    const legacyEntries = archivedLegacyEntries ?? preloadedLegacyEntries;

    const wikiEntries = wikiWasLoaded
        ? preloadedWikiEntries
        : await getConfiguredWikiLeaderboardEntries();

    if (legacyEntries === undefined && wikiEntries === undefined) {
        throw new Error(
            `Could not recover the archived ${POINTS_STORE_KEY} data from ` +
                `"${backupKey}". The original value remains preserved.`
        );
    }

    const restoredEntries = mergePointsEntries(legacyEntries, wikiEntries);

    await zAddInBatches(POINTS_STORE_KEY, restoredEntries);

    const restoredType = await redis.type(POINTS_STORE_KEY);

    if (restoredEntries.length > 0 && restoredType !== "zset") {
        throw new Error(
            `POINTS_STORE_KEY migration verification failed: expected zset, ` +
                `found "${restoredType}". Backup: "${backupKey}".`
        );
    }

    // The wiki data has now been imported during recovery. Prevent the regular
    // one-time import from unnecessarily processing the same page again.
    if (wikiEntries !== undefined) {
        const subredditName = await getSubredditName();
        const wikiPageName =
            (await settings.get<string>("leaderboardName"))?.trim() ||
            "leaderboard";

        await redis.set(
            leaderboardWikiImportKey(subredditName, wikiPageName),
            new Date().toISOString()
        );
    }

    await redis.del(POINTS_STORE_MIGRATION_BACKUP_POINTER);

    logger.info("POINTS_STORE_KEY migration completed", {
        previousType: currentType,
        backupKey,
        restoredEntries: restoredEntries.length,
        restoredType,
        wikiUsed: wikiEntries !== undefined,
    });
}

export function formatDate(dateValue: string | number | Date): string {
    const d = new Date(dateValue);
    return `${d.getMonth() + 1}/${d.getDate()}/${d.getFullYear()}`;
}

export function escapeTitle(title: string): string {
    // A post title must never be allowed to create a second markdown/table line.
    return escapeMarkdownText(title);
}

export function escapeRegExp(input: string): string {
    return input.replace(/[\.\*\+\?\^\$\{\}\(\)\|\[\]\\]/g, "\\$&");
}

export function wikiUsername(username: string): string {
    return String(username)
        .replace(/^\/?u\//i, "")
        .replace(/[\r\n\t]+/g, "")
        .trim()
        .toLowerCase();
}

/**
 * A user mention containing a backslash is malformed for these bot-managed
 * pages. Remove the entire source line instead of trying to guess what the
 * original username was.
 */
export function lineHasBackslashedUserMention(line: string): boolean {
    const mentions = line.match(/(?:^|[\s|[(])\/?u(?:\\?\/)[^\s|)\]]+/gi) ?? [];
    return mentions.some((mention) => mention.includes("\\"));
}

export function removeMalformedUserMentionLines(content: string): string {
    return content
        .split("\n")
        .filter((line) => !lineHasBackslashedUserMention(line))
        .join("\n");
}

const USER_WIKI_MAX_LENGTH = 520_000;
const LATEST_PAGE_NOTICE_PREFIX = "> **Most recent history page:**";

export function getWikiMarkdown(page: WikiPage | undefined): string {
    if (!page) return "";

    // Devvit 0.14+ exposes WikiPage.content. Keep contentMd as a compatibility
    // fallback for projects pinned to older generated/proto shapes.
    const compatiblePage = page as WikiPage & { contentMd?: string };
    return compatiblePage.content ?? compatiblePage.contentMd ?? "";
}

export function userWikiLatestPageKey(username: string): string {
    return `userWiki:latestPage:${username.toLowerCase()}`;
}

export function userWikiManualTotalKey(
    username: string,
    kind: "received" | "given"
): string {
    return `userWiki:manualTotal:${kind}:${wikiUsername(username)}`;
}

export async function getManualUserWikiTotal(
    username: string,
    kind: "received" | "given"
): Promise<number | undefined> {
    const raw = await redis.get(userWikiManualTotalKey(username, kind));
    if (raw === undefined || raw === null || raw === "") return;

    const parsed = Number.parseInt(raw, 10);
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

export async function persistManualUserWikiTotalIfPresent(
    username: string,
    kind: "received" | "given",
    value: number
): Promise<void> {
    const key = userWikiManualTotalKey(username, kind);
    if (await redis.exists(key)) {
        await redis.set(key, String(value));
    }
}

export function getNumberedUserWikiPath(
    username: string,
    pageNumber: number
): string {
    return `user/${username.toLowerCase()}/${pageNumber}`;
}

export function getLegacyUserWikiPath(username: string): string {
    return `user/${username.toLowerCase()}`;
}

export function buildLatestPageNotice(
    subredditName: string,
    username: string,
    latestPage: number
): string {
    const user = encodeURIComponent(username.toLowerCase());
    const subreddit = encodeURIComponent(subredditName);
    const url = `https://old.reddit.com/r/${subreddit}/wiki/user/${user}/${latestPage}`;
    return `${LATEST_PAGE_NOTICE_PREFIX} [Go to page ${latestPage}](${url}).`;
}

export function stripLatestPageNotice(content: string): string {
    const lines = content.replace(/^\uFEFF/, "").split(/\r?\n/);
    if (lines[0]?.startsWith(LATEST_PAGE_NOTICE_PREFIX)) {
        lines.shift();
        while (lines[0] === "") lines.shift();
    }
    return lines.join("\n");
}

/**
 * Repairs the failure modes this bot can create in wiki markdown without
 * reformatting unrelated moderator-authored content.
 */
export function normalizeWikiContent(content: string): string {
    let normalized = stripLatestPageNotice(content).replace(/\r\n/g, "\n");

    // Older versions escaped literal spaces even though CommonMark does not
    // support backslash-escaping spaces. Repair that bot-generated formatting.
    normalized = normalized.replace(/\\ /g, " ");

    // Keep markdown link labels (including submission titles) on one source line.
    normalized = normalized.replace(
        /\[([^\]]*?[\r\n][^\]]*?)\]\(([^\r\n)]+)\)/g,
        (_match, label: string, url: string) =>
            `[${label
                .replace(/[\r\n\t]+/g, " ")
                .replace(/ {2,}/g, " ")}](${url.trim()})`
    );

    // Existing bot/user-history links that still target the old unnumbered page
    // should land on page 1 after pagination is introduced.
    normalized = normalized.replace(
        /(https?:\/\/(?:old\.)?reddit\.com\/r\/[^/\s)]+\/wiki\/user\/[^/\s)#?]+)(?=[)#?\s]|$)/gi,
        "$1/1"
    );

    // Do not preserve malformed escaped user mentions. This intentionally drops
    // the entire affected row/line so it cannot be copied into a numbered page.
    normalized = removeMalformedUserMentionLines(normalized);

    return normalized.trim();
}

export function getSectionBody(
    content: string,
    verb: "received" | "given"
): string {
    const headingPattern =
        verb === "received"
            ? /^##\s+[^\n]*\bReceived\s*$/im
            : /^##\s+[^\n]*\bGiven\s*$/im;
    const headingMatch = headingPattern.exec(content);
    if (!headingMatch) return "";

    const sectionStart = headingMatch.index + headingMatch[0].length;
    const nextDivider = content.indexOf("\n---", sectionStart);
    const nextHeading = content.indexOf("\n## ", sectionStart);
    const ends = [nextDivider, nextHeading].filter((value) => value >= 0);
    const sectionEnd = ends.length > 0 ? Math.min(...ends) : content.length;
    return content.slice(sectionStart, sectionEnd);
}

export function extractSectionRows(
    content: string,
    verb: "received" | "given"
): string[] {
    const section = getSectionBody(content, verb);

    return section
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.startsWith("|") && line.endsWith("|"))
        .filter((line) => {
            // Treat the current wiki table as authoritative. Only ignore rows
            // that are clearly a table header or alignment separator; do not
            // rebuild/reformat valid data rows just because their presentation
            // differs from the bot's default template.
            const cells = line
                .slice(1, -1)
                .split("|")
                .map((cell) =>
                    cell
                        .trim()
                        .replace(/^\*\*(.*?)\*\*$/, "$1")
                        .trim()
                );

            if (cells.length === 0) return false;

            const isAlignmentRow = cells.every((cell) => /^:?-+:?$/.test(cell));
            if (isAlignmentRow) return false;

            const first = (cells[0] ?? "").toLowerCase();
            const second = (cells[1] ?? "").toLowerCase();
            if (first === "date" && second === "submission") return false;

            return true;
        })
        .filter((line) => !lineHasBackslashedUserMention(line));
}

type RedisGivenHistoryEntry = {
    date: string;
    postTitle: string;
    postUrl: string;
    recipient: string;
    commentUrl: string;
};

type RedisReceivedHistoryEntry = {
    date: string;
    postTitle: string;
    postUrl: string;
    awarder: string;
    commentUrl: string;
};

type ParsedGivenWikiEntry = {
    recipient: string;
    score: number;
    givenMember: string;
    receivedMember: string;
};

export function userHistoryGivenKey(username: string): string {
    return `userHistory:given:${wikiUsername(username)}`;
}

export function userHistoryReceivedKey(username: string): string {
    return `userHistory:received:${wikiUsername(username)}`;
}

/**
 * Tracks which received-history keys were populated from a specific awarder's
 * Given wiki rows. This lets a later wiki -> Redis rebuild remove stale rows
 * when moderators delete or correct an existing wiki entry.
 */
export function userHistoryRecipientIndexKey(awarder: string): string {
    return `userHistory:wikiRecipients:${wikiUsername(awarder)}`;
}

export function unescapeMarkdownText(input: string): string {
    return input.replace(/\\([\x20-\x2F\x3A-\x40\x5B-\x60\x7B-\x7E])/g, "$1");
}

export function decodeMarkdownUrl(input: string): string {
    try {
        return decodeURI(input);
    } catch {
        return input;
    }
}

/**
 * Wiki history only renders a calendar date, not the original timestamp. Add a
 * tiny deterministic offset so multiple otherwise-identical rows from the same
 * day remain distinct Redis sorted-set members and retain their wiki order.
 */
export function parseWikiHistoryDate(
    input: string,
    sequence: number
): { date: string; score: number } | undefined {
    const match = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(input.trim());
    if (!match) return;

    const month = Number.parseInt(match[1]!, 10);
    const day = Number.parseInt(match[2]!, 10);
    const year = Number.parseInt(match[3]!, 10);
    const base = Date.UTC(year, month - 1, day);
    const parsed = new Date(base);

    if (
        parsed.getUTCFullYear() !== year ||
        parsed.getUTCMonth() !== month - 1 ||
        parsed.getUTCDate() !== day
    ) {
        return;
    }

    // sequence is only used as a stable tie-breaker within wiki-derived data.
    const score = base + sequence;
    return { date: new Date(score).toISOString(), score };
}

/**
 * Parses one canonical Given-table row:
 * | Date | [Submission](url) | [Link](comment) | /u/recipient |
 *
 * A Given row contains enough information to rebuild BOTH Redis directions.
 * The Received wiki table alone cannot do that because it omits awarder and
 * commentUrl, so the awarder's Given history is the authoritative Redis source.
 */
export function parseGivenWikiRow(
    row: string,
    awarder: string,
    sequence: number
): ParsedGivenWikiEntry | undefined {
    const match = row.match(
        /^\|\s*([^|]+?)\s*\|\s*\[((?:\\.|[^\]])*)\]\(([^)\s]+)\)\s*\|\s*\[((?:\\.|[^\]])*)\]\(([^)\s]+)\)\s*\|\s*(?:\/?u\/)?([A-Za-z0-9_-]+)\s*\|$/i
    );
    if (!match) return;

    const parsedDate = parseWikiHistoryDate(match[1]!, sequence);
    if (!parsedDate) return;

    const recipient = wikiUsername(match[6]!);
    if (!recipient) return;

    const postTitle = unescapeMarkdownText(match[2]!);
    const postUrl = decodeMarkdownUrl(match[3]!);
    const commentUrl = decodeMarkdownUrl(match[5]!);
    const normalizedAwarder = wikiUsername(awarder);

    const given: RedisGivenHistoryEntry = {
        date: parsedDate.date,
        postTitle,
        postUrl,
        recipient,
        commentUrl,
    };
    const received: RedisReceivedHistoryEntry = {
        date: parsedDate.date,
        postTitle,
        postUrl,
        awarder: normalizedAwarder,
        commentUrl,
    };

    return {
        recipient,
        score: parsedDate.score,
        givenMember: JSON.stringify(given),
        receivedMember: JSON.stringify(received),
    };
}

export async function getAllSortedSetEntries(
    key: string
): Promise<Array<{ member: string; score: number }>> {
    const count = await redis.zCard(key);
    if (count <= 0) return [];
    return redis.zRange(key, 0, count - 1, { by: "rank" });
}

export async function zAddInBatches(
    key: string,
    entries: Array<{ member: string; score: number }>,
    batchSize = 100
): Promise<void> {
    for (let index = 0; index < entries.length; index += batchSize) {
        await redis.zAdd(key, ...entries.slice(index, index + batchSize));
    }
}

export function getRecipientFromGivenRedisMember(
    member: string
): string | undefined {
    try {
        const parsed = JSON.parse(member) as Partial<RedisGivenHistoryEntry>;
        return typeof parsed.recipient === "string"
            ? wikiUsername(parsed.recipient)
            : undefined;
    } catch {
        return;
    }
}

export function isReceivedRedisMemberFromAwarder(
    member: string,
    awarder: string
): boolean {
    try {
        const parsed = JSON.parse(member) as Partial<RedisReceivedHistoryEntry>;
        return (
            typeof parsed.awarder === "string" &&
            wikiUsername(parsed.awarder) === wikiUsername(awarder)
        );
    } catch {
        return false;
    }
}

/**
 * Rebuilds userHistory Redis from the awarder's numbered wiki pages.
 *
 * This is intentionally a replacement, not an append:
 * - userHistory:given:<awarder> becomes exactly the parseable Given wiki rows.
 * - matching rows contributed by this awarder are removed from each affected
 *   userHistory:received:<recipient> set, then rebuilt from those same wiki rows.
 *
 * Therefore moderator edits/migrations in the wiki become authoritative instead
 * of leaving stale Redis history behind.
 */
export async function replaceUserHistoryRedisFromWiki(
    subredditName: string,
    awarder: string
): Promise<number> {
    awarder = wikiUsername(awarder);
    const safeWiki = new SafeWikiClient(reddit);
    const latestPage = await discoverLatestPage(
        subredditName,
        awarder,
        safeWiki
    );

    const parsedEntries: ParsedGivenWikiEntry[] = [];
    let sequence = 0;

    for (let pageNumber = 1; pageNumber <= latestPage; pageNumber += 1) {
        const page = await safeWiki.getWikiPage(
            subredditName,
            getNumberedUserWikiPath(awarder, pageNumber)
        );
        if (!page) continue;

        const rows = extractSectionRows(
            normalizeWikiContent(getWikiMarkdown(page)),
            "given"
        );
        for (const row of rows) {
            const parsed = parseGivenWikiRow(row, awarder, sequence);
            sequence += 1;
            if (parsed) parsedEntries.push(parsed);
        }
    }

    const givenKey = userHistoryGivenKey(awarder);
    const previousGiven = await getAllSortedSetEntries(givenKey);

    // Recipients from old Redis, current wiki, and our previous sync index are
    // all candidates for stale received rows that need to be removed.
    const affectedRecipients = new Set<string>();
    for (const entry of previousGiven) {
        const recipient = getRecipientFromGivenRedisMember(entry.member);
        if (recipient) affectedRecipients.add(recipient);
    }
    for (const entry of parsedEntries) {
        affectedRecipients.add(entry.recipient);
    }

    const recipientIndexKey = userHistoryRecipientIndexKey(awarder);
    const indexedRecipients = await redis.get(recipientIndexKey);
    if (indexedRecipients) {
        try {
            const parsed = JSON.parse(indexedRecipients);
            if (Array.isArray(parsed)) {
                for (const recipient of parsed) {
                    if (typeof recipient === "string") {
                        affectedRecipients.add(wikiUsername(recipient));
                    }
                }
            }
        } catch {
            logger.warn("⚠️ Invalid user-history recipient index; rebuilding", {
                awarder,
            });
        }
    }

    // Remove this awarder's old contribution from every received-history set we
    // know about before rebuilding it from the wiki.
    for (const recipient of affectedRecipients) {
        if (!recipient) continue;
        const receivedKey = userHistoryReceivedKey(recipient);
        const existing = await getAllSortedSetEntries(receivedKey);
        const staleMembers = existing
            .filter((entry) =>
                isReceivedRedisMemberFromAwarder(entry.member, awarder)
            )
            .map((entry) => entry.member);

        if (staleMembers.length > 0) {
            await redis.zRem(receivedKey, staleMembers);
        }
    }

    // Replace the awarder's Given set completely.
    await redis.del(givenKey);
    await zAddInBatches(
        givenKey,
        parsedEntries.map((entry) => ({
            member: entry.givenMember,
            score: entry.score,
        }))
    );

    // Rebuild Received entries grouped by recipient.
    const receivedByRecipient = new Map<
        string,
        Array<{ member: string; score: number }>
    >();
    for (const entry of parsedEntries) {
        const list = receivedByRecipient.get(entry.recipient) ?? [];
        list.push({ member: entry.receivedMember, score: entry.score });
        receivedByRecipient.set(entry.recipient, list);
    }

    for (const [recipient, entries] of receivedByRecipient) {
        await zAddInBatches(userHistoryReceivedKey(recipient), entries);
    }

    await redis.set(
        recipientIndexKey,
        JSON.stringify([...receivedByRecipient.keys()])
    );

    // Verify that the replacement actually persisted instead of silently
    // continuing with a partially-written Given history.
    const savedGivenCount = await redis.zCard(givenKey);
    if (savedGivenCount !== parsedEntries.length) {
        throw new Error(
            `Redis user history verification failed for ${awarder}: expected ${parsedEntries.length} Given entries, found ${savedGivenCount}`
        );
    }

    logger.info("💾 Rebuilt Redis user history from wiki", {
        awarder,
        latestPage,
        givenEntries: parsedEntries.length,
        recipients: receivedByRecipient.size,
    });

    return parsedEntries.length;
}

export function buildCanonicalUserWikiBody(
    content: string,
    username: string,
    capPoint: string,
    capPlural: string,
    escapedPlural: string
): string {
    // Existing wiki markdown is the source of truth for what the page should
    // display. normalizeWikiContent() only applies the bot's targeted repairs
    // (latest-page notice removal, malformed mention cleanup, legacy escaping,
    // etc.); it no longer causes the page to be reconstructed from a template.
    const normalized = normalizeWikiContent(content);
    if (normalized) {
        return normalized;
    }

    // Only an actually empty/new page gets the default structure.
    const displayUsername = wikiUsername(username);
    return `
# ${capPoint} History for u/${displayUsername}

## ${capPlural} Received
u/${displayUsername} has received a total of 0 ${escapedPlural}.

| Date | Submission |
| :-: | :-- |

---

## ${capPlural} Given
u/${displayUsername} has given a total of 0 ${escapedPlural}.

| Date | Submission | ${capPoint} Comment | Awarded To |
| :-: | :-- | :-: | :-: |
    `.trim();
}

export function withLatestPageNotice(
    content: string,
    subredditName: string,
    username: string,
    latestPage: number
): string {
    const body = normalizeWikiContent(content);
    const notice = buildLatestPageNotice(subredditName, username, latestPage);
    return body ? `${notice}\n\n${body}` : notice;
}

export function countRowsInSection(content: string, heading: string): number {
    const sectionStart = content.indexOf(heading);
    if (sectionStart < 0) return 0;

    const nextDivider = content.indexOf("\n---", sectionStart + heading.length);
    const nextHeading = content.indexOf("\n## ", sectionStart + heading.length);
    const ends = [nextDivider, nextHeading].filter((n) => n >= 0);
    const sectionEnd = ends.length > 0 ? Math.min(...ends) : content.length;
    const section = content.slice(sectionStart, sectionEnd);

    return section
        .split("\n")
        .map((line) => line.trim())
        .filter((line) => line.startsWith("|") && line.endsWith("|"))
        .filter((line) => !/^\|\s*Date\s*\|/i.test(line))
        .filter((line) => !/^\|\s*:?-+:?\s*\|/.test(line)).length;
}

export function appendRowToSection(
    content: string,
    heading: string,
    tableHeader: string,
    alignmentRow: string,
    row: string
): string {
    const sectionStart = content.indexOf(heading);

    // Preserve the existing page as the display source. If the requested
    // section does not exist at all, add only that missing section.
    if (sectionStart < 0) {
        return `${content.trimEnd()}\n\n---\n\n${heading}\n\n${tableHeader}\n${alignmentRow}\n${row}`;
    }

    const nextDivider = content.indexOf("\n---", sectionStart + heading.length);
    const nextHeading = content.indexOf("\n## ", sectionStart + heading.length);
    const ends = [nextDivider, nextHeading].filter((n) => n >= 0);
    const sectionEnd = ends.length > 0 ? Math.min(...ends) : content.length;

    let section = content.slice(sectionStart, sectionEnd);
    section = section.replace(/\nNo history yet\.?\s*$/i, "");

    const sectionLines = section.split("\n");
    const existingHeaderIndex = sectionLines.findIndex((line) =>
        /^\|\s*(?:\*\*)?Date(?:\*\*)?\s*\|\s*(?:\*\*)?Submission(?:\*\*)?\s*\|/i.test(
            line.trim()
        )
    );

    if (existingHeaderIndex >= 0) {
        // Keep the existing wiki header/layout intact. Only add an alignment row
        // when the table truly does not have one.
        let alignmentIndex = existingHeaderIndex + 1;
        const nextLine = sectionLines[alignmentIndex]?.trim() ?? "";
        const isAlignmentRow =
            nextLine.startsWith("|") &&
            nextLine.endsWith("|") &&
            nextLine
                .slice(1, -1)
                .split("|")
                .map((cell) => cell.trim())
                .filter(Boolean)
                .every((cell) => /^:?-+:?$/.test(cell));

        if (!isAlignmentRow) {
            sectionLines.splice(alignmentIndex, 0, alignmentRow);
        }

        // Walk only through the contiguous markdown table. This puts the new
        // Received/Given data directly after the last existing table row rather
        // than at the end of the entire section, preserving custom text below it.
        let insertIndex = alignmentIndex + 1;
        while (insertIndex < sectionLines.length) {
            const candidate = sectionLines[insertIndex]?.trim() ?? "";
            if (!candidate.startsWith("|") || !candidate.endsWith("|")) {
                break;
            }
            insertIndex += 1;
        }

        sectionLines.splice(insertIndex, 0, row);
        section = sectionLines.join("\n");
    } else {
        // The section exists but has no history table yet. Add the table at the
        // bottom of that section and put the new data row into it immediately.
        section = `${section.trimEnd()}\n\n${tableHeader}\n${alignmentRow}\n${row}`;
    }

    const sectionSpacer = sectionEnd < content.length ? "\n" : "";
    return `${content.slice(
        0,
        sectionStart
    )}${section}${sectionSpacer}${content.slice(sectionEnd)}`;
}

export function readSectionCount(
    content: string,
    username: string,
    verb: "received" | "given"
): number | undefined {
    const renderedUser = wikiUsername(username);
    const safeUser = escapeRegExp(renderedUser);
    const match = content.match(
        new RegExp(
            `u\\/${safeUser}\\s+has\\s+${verb}\\s+(?:a\\s+total\\s+of\\s+)?(\\d+)`,
            "i"
        )
    );
    if (!match || !match[1]) return;

    const parsed = Number.parseInt(match[1], 10);
    return Number.isFinite(parsed) ? parsed : undefined;
}

export function updateSectionCount(
    content: string,
    username: string,
    verb: "received" | "given",
    count: number,
    escapedPlural: string
): string {
    const renderedUser = wikiUsername(username);
    const safeUser = escapeRegExp(renderedUser);
    const pattern = new RegExp(
        `(u\\/${safeUser}\\s+has\\s+${verb}\\s+)(?:a\\s+total\\s+of\\s+)?\\d+(?:\\s+[^\\n.]*)?\\.?`,
        "i"
    );
    const replacement = `$1a total of ${count} ${escapedPlural}.`;

    if (pattern.test(content)) {
        return content.replace(pattern, replacement);
    }

    // A custom/migrated wiki may not have had a count sentence at all. Insert
    // the lifetime total immediately below the matching section heading instead
    // of silently leaving that numbered page without a total.
    const settingsHeading = verb === "received" ? "Received" : "Given";
    const headingPattern = new RegExp(
        `(^##\\s+[^\\n]*${settingsHeading}[^\\n]*$)`,
        "im"
    );
    const countLine = `u/${renderedUser} has ${verb} a total of ${count} ${escapedPlural}.`;

    return headingPattern.test(content)
        ? content.replace(headingPattern, `$1\n${countLine}`)
        : content;
}

export type UserWikiLifetimeTotals = {
    received: number;
    given: number;
};

/**
 * Derive lifetime totals from the numbered wiki pages themselves. The wiki is
 * intentionally authoritative here so migrated history that predates Redis is
 * still included. Explicit total lines are considered alongside actual table
 * rows, which also repairs totals created by older page-local implementations.
 */
export async function getUserWikiLifetimeTotals(
    subredditName: string,
    username: string,
    latestPage: number,
    safeWiki: SafeWikiClient,
    latestPageBody?: string
): Promise<UserWikiLifetimeTotals> {
    let receivedRows = 0;
    let givenRows = 0;
    let highestReceivedCount = 0;
    let highestGivenCount = 0;

    const settingPointName = await settings.get("pointName");
    const pointName = (settingPointName as string) ?? "point";
    const capPlural = escapeMarkdownText(capitalize(pluralize(pointName)));
    const receivedHeading = `## ${capPlural} Received`;
    const givenHeading = `## ${capPlural} Given`;

    for (let pageNumber = 1; pageNumber <= latestPage; pageNumber += 1) {
        let body: string;

        if (pageNumber === latestPage && latestPageBody !== undefined) {
            body = buildCanonicalUserWikiBody(
                latestPageBody,
                username,
                escapeMarkdownText(capitalize(pointName)),
                capPlural,
                escapeMarkdownText(pluralize(pointName))
            );
        } else {
            const page = await safeWiki.getWikiPage(
                subredditName,
                getNumberedUserWikiPath(username, pageNumber)
            );
            if (!page) continue;
            body = buildCanonicalUserWikiBody(
                getWikiMarkdown(page),
                username,
                escapeMarkdownText(capitalize(pointName)),
                capPlural,
                escapeMarkdownText(pluralize(pointName))
            );
        }

        receivedRows += countRowsInSection(body, receivedHeading);
        givenRows += countRowsInSection(body, givenHeading);

        const receivedCount = readSectionCount(body, username, "received");
        const givenCount = readSectionCount(body, username, "given");

        if (receivedCount !== undefined) {
            highestReceivedCount = Math.max(
                highestReceivedCount,
                receivedCount
            );
        }
        if (givenCount !== undefined) {
            highestGivenCount = Math.max(highestGivenCount, givenCount);
        }
    }

    const [manualReceived, manualGiven] = await Promise.all([
        getManualUserWikiTotal(username, "received"),
        getManualUserWikiTotal(username, "given"),
    ]);

    return {
        received:
            manualReceived ?? Math.max(receivedRows, highestReceivedCount),
        given: manualGiven ?? Math.max(givenRows, highestGivenCount),
    };
}

export async function refreshLifetimeTotalsOnPages(
    subredditName: string,
    username: string,
    latestPage: number,
    lifetimeTotals: UserWikiLifetimeTotals,
    capPoint: string,
    capPlural: string,
    escapedPlural: string,
    safeWiki: SafeWikiClient
) {
    for (let pageNumber = 1; pageNumber <= latestPage; pageNumber += 1) {
        const pagePath = getNumberedUserWikiPath(username, pageNumber);
        const page = await safeWiki.getWikiPage(subredditName, pagePath);
        if (!page) continue;

        const current = getWikiMarkdown(page);
        let updated = buildCanonicalUserWikiBody(
            current,
            username,
            capPoint,
            capPlural,
            escapedPlural
        );
        updated = updateSectionCount(
            updated,
            username,
            "received",
            lifetimeTotals.received,
            escapedPlural
        );
        updated = updateSectionCount(
            updated,
            username,
            "given",
            lifetimeTotals.given,
            escapedPlural
        );
        updated = withLatestPageNotice(
            updated,
            subredditName,
            username,
            latestPage
        );

        if (updated !== current) {
            await updateOlderUserWikiPage(
                subredditName,
                pagePath,
                updated,
                `Updated lifetime wiki totals for ${username}`
            );
        }
    }
}

/**
 * Totals and newest-page links on a user's pages are only a convenience, so a
 * page Reddit refuses to save doesn't stop the award being recorded. An old
 * page that is already near Reddit's size limit is refused once these
 * sentences make it slightly longer.
 */
async function updateOlderUserWikiPage(
    subredditName: string,
    page: string,
    content: string,
    reason: string
) {
    try {
        await reddit.updateWikiPage({ subredditName, page, content, reason });
    } catch (error) {
        logger.warn("⚠️ Couldn't update a user wiki page; left as it was", {
            page,
            error: error instanceof Error ? error.message : String(error),
        });
    }
}

export async function getStoredLatestPage(
    username: string
): Promise<number | undefined> {
    const raw = await redis.get(userWikiLatestPageKey(username));
    const parsed = raw ? Number.parseInt(raw, 10) : Number.NaN;
    return Number.isFinite(parsed) && parsed > 0 ? parsed : undefined;
}

export async function discoverLatestPage(
    subredditName: string,
    username: string,
    safeWiki: SafeWikiClient
): Promise<number> {
    const stored = await getStoredLatestPage(username);
    if (stored) {
        const storedPage = await safeWiki.getWikiPage(
            subredditName,
            getNumberedUserWikiPath(username, stored)
        );
        if (storedPage) {
            // Recover cleanly if a page was created but the Redis pointer was not
            // advanced (for example, an interrupted deployment between writes).
            let latest = stored;
            while (
                await safeWiki.getWikiPage(
                    subredditName,
                    getNumberedUserWikiPath(username, latest + 1)
                )
            ) {
                latest += 1;
            }
            return latest;
        }
    }

    let pageNumber = 1;
    while (true) {
        const page = await safeWiki.getWikiPage(
            subredditName,
            getNumberedUserWikiPath(username, pageNumber)
        );
        if (!page) break;
        pageNumber += 1;
    }

    return Math.max(1, pageNumber - 1);
}

export async function refreshLatestPageLinks(
    subredditName: string,
    username: string,
    latestPage: number,
    safeWiki: SafeWikiClient
) {
    const settingPointName = await settings.get("pointName");
    const pointName = (settingPointName as string) ?? "point";
    const plural = pluralize(pointName);
    const capPoint = escapeMarkdownText(capitalize(pointName));
    const capPlural = escapeMarkdownText(capitalize(plural));
    const escapedPlural = escapeMarkdownText(plural);
    for (let pageNumber = 1; pageNumber <= latestPage; pageNumber += 1) {
        const pagePath = getNumberedUserWikiPath(username, pageNumber);
        const page = await safeWiki.getWikiPage(subredditName, pagePath);
        if (!page) continue;

        const current = getWikiMarkdown(page);
        const canonical = buildCanonicalUserWikiBody(
            current,
            username,
            capPoint,
            capPlural,
            escapedPlural
        );
        const updated = withLatestPageNotice(
            canonical,
            subredditName,
            username,
            latestPage
        );

        if (updated !== current) {
            await updateOlderUserWikiPage(
                subredditName,
                pagePath,
                updated,
                `Updated newest-page link for ${username}`
            );
        }
    }
}

export async function ensureUserWikiInitialized(
    subredditName: string,
    username: string,
    safeWiki: SafeWikiClient
): Promise<number> {
    username = wikiUsername(username);
    const settingPointName = await settings.get("pointName");
    const pointName = (settingPointName as string) ?? "point";
    const plural = pluralize(pointName);
    const capPoint = escapeMarkdownText(capitalize(pointName));
    const capPlural = escapeMarkdownText(capitalize(plural));
    const escapedPlural = escapeMarkdownText(plural);
    const pageOnePath = getNumberedUserWikiPath(username, 1);
    const pageOne = await safeWiki.getWikiPage(subredditName, pageOnePath);

    if (!pageOne) {
        // The existing unnumbered page is the authoritative migration source.
        // Copy its markdown first; only use a fresh page when no legacy page exists.
        const legacyPage = await safeWiki.getWikiPage(
            subredditName,
            getLegacyUserWikiPath(username)
        );
        const sourceContent =
            getWikiMarkdown(legacyPage).trim() ||
            (await buildInitialUserWiki(username));
        const canonicalSource = buildCanonicalUserWikiBody(
            sourceContent,
            username,
            capPoint,
            capPlural,
            escapedPlural
        );
        const migratedContent = withLatestPageNotice(
            canonicalSource,
            subredditName,
            username,
            1
        );

        const created = await safeWiki.createWikiPage({
            subredditName,
            page: pageOnePath,
            content: migratedContent,
            reason: legacyPage
                ? `Migrated existing user wiki history for ${username} to page 1`
                : `Created initial user wiki history page 1 for ${username}`,
        });
        if (!created) {
            throw new Error(`Failed to create ${pageOnePath}`);
        }

        await redis.set(userWikiLatestPageKey(username), "1");
        return 1;
    }

    const latestPage = await discoverLatestPage(
        subredditName,
        username,
        safeWiki
    );
    await redis.set(userWikiLatestPageKey(username), String(latestPage));
    return latestPage;
}

export async function appendUserWikiEntry(
    subredditName: string,
    username: string,
    kind: "received" | "given",
    data: {
        date: string;
        postTitle: string;
        postUrl: string;
        otherUser: string;
        commentUrl: string;
    },
    capPoint: string,
    capPlural: string,
    escapedPlural: string
) {
    username = wikiUsername(username);
    const safeWiki = new SafeWikiClient(reddit);
    let latestPage = await ensureUserWikiInitialized(
        subredditName,
        username,
        safeWiki
    );

    const heading = `## ${capPlural} ${
        kind === "received" ? "Received" : "Given"
    }`;
    const tableHeader =
        kind === "received"
            ? "| Date | Submission |"
            : `| Date | Submission | ${capPoint} Comment | Awarded To |`;
    const alignmentRow =
        kind === "received" ? "| :-: | :-- |" : "| :-: | :-- | :-: | :-: |";
    const row =
        kind === "received"
            ? `| ${formatDate(data.date)} | [${escapeTitle(
                  data.postTitle
              )}](${escapeMarkdownUrl(data.postUrl)}) |`
            : `| ${formatDate(data.date)} | [${escapeTitle(
                  data.postTitle
              )}](${escapeMarkdownUrl(
                  data.postUrl
              )}) | [Link](${escapeMarkdownUrl(
                  data.commentUrl
              )}) | /u/${wikiUsername(data.otherUser)} |`;

    const currentPath = getNumberedUserWikiPath(username, latestPage);
    const currentPage = await safeWiki.getWikiPage(subredditName, currentPath);
    const currentBody = buildCanonicalUserWikiBody(
        getWikiMarkdown(currentPage) || (await buildInitialUserWiki(username)),
        username,
        capPoint,
        capPlural,
        escapedPlural
    );
    const lifetimeTotals = await getUserWikiLifetimeTotals(
        subredditName,
        username,
        latestPage,
        safeWiki,
        currentBody
    );

    if (kind === "received") {
        lifetimeTotals.received += 1;
    } else {
        lifetimeTotals.given += 1;
    }

    let candidate = appendRowToSection(
        currentBody,
        heading,
        tableHeader,
        alignmentRow,
        row
    );
    candidate = updateSectionCount(
        candidate,
        username,
        "received",
        lifetimeTotals.received,
        escapedPlural
    );
    candidate = updateSectionCount(
        candidate,
        username,
        "given",
        lifetimeTotals.given,
        escapedPlural
    );
    candidate = withLatestPageNotice(
        candidate,
        subredditName,
        username,
        latestPage
    );

    // Rotate before writing if the new entry would push the page over the
    // requested safety threshold. A migrated legacy page may already exceed the
    // threshold; in that case it is frozen and the new entry begins page 2.
    if (candidate.length > USER_WIKI_MAX_LENGTH) {
        latestPage += 1;
        const newPagePath = getNumberedUserWikiPath(username, latestPage);
        let newPageBody = await buildInitialUserWiki(username, lifetimeTotals);
        newPageBody = appendRowToSection(
            newPageBody,
            heading,
            tableHeader,
            alignmentRow,
            row
        );
        const newPageContent = withLatestPageNotice(
            newPageBody,
            subredditName,
            username,
            latestPage
        );

        const created = await safeWiki.createWikiPage({
            subredditName,
            page: newPagePath,
            content: newPageContent,
            reason: `Started user wiki history page ${latestPage} for ${username}`,
        });
        if (!created) {
            throw new Error(`Failed to create ${newPagePath}`);
        }
        await redis.set(userWikiLatestPageKey(username), String(latestPage));

        // Only rotation requires touching older pages: update their top notice so
        // every numbered page links directly to the true newest page.
        await refreshLatestPageLinks(
            subredditName,
            username,
            latestPage,
            safeWiki
        );
        await refreshLifetimeTotalsOnPages(
            subredditName,
            username,
            latestPage,
            lifetimeTotals,
            capPoint,
            capPlural,
            escapedPlural,
            safeWiki
        );
        await persistManualUserWikiTotalIfPresent(
            username,
            kind,
            lifetimeTotals[kind]
        );
        return;
    }

    await reddit.updateWikiPage({
        subredditName,
        page: currentPath,
        content: candidate,
        reason: `Updated wiki history for ${username}`,
    });
    await redis.set(userWikiLatestPageKey(username), String(latestPage));
    await refreshLifetimeTotalsOnPages(
        subredditName,
        username,
        latestPage,
        lifetimeTotals,
        capPoint,
        capPlural,
        escapedPlural,
        safeWiki
    );
    await persistManualUserWikiTotalIfPresent(
        username,
        kind,
        lifetimeTotals[kind]
    );
}

/**
 * Returns the user's lifetime wiki totals. Numbered wiki history remains the
 * default source of truth, but a moderator-set override wins for that specific
 * direction so corrections can intentionally be lower than the number of rows.
 */
export async function getUserWikiLifetimeTotalsForUser(
    username: string
): Promise<UserWikiLifetimeTotals> {
    username = wikiUsername(username);
    const subredditName = (await reddit.getCurrentSubreddit()).name;
    const safeWiki = new SafeWikiClient(reddit);
    const latestPage = await ensureUserWikiInitialized(
        subredditName,
        username,
        safeWiki
    );

    return getUserWikiLifetimeTotals(
        subredditName,
        username,
        latestPage,
        safeWiki
    );
}

/**
 * Sets moderator-corrected lifetime received/given totals without deleting
 * history rows. The corrected values are written to every numbered wiki page
 * and persisted as overrides so future awards increment from the correction.
 */
export async function setUserWikiLifetimeTotalsForUser(
    username: string,
    totals: UserWikiLifetimeTotals
): Promise<UserWikiLifetimeTotals> {
    username = wikiUsername(username);

    if (
        !Number.isInteger(totals.received) ||
        totals.received < 0 ||
        !Number.isInteger(totals.given) ||
        totals.given < 0
    ) {
        throw new Error(
            "Wiki lifetime totals must be whole numbers of 0 or higher"
        );
    }

    const subredditName = (await reddit.getCurrentSubreddit()).name;
    const settingPointName = await settings.get("pointName");
    const pointName = (settingPointName as string) ?? "point";
    const plural = pluralize(pointName);
    const capPoint = escapeMarkdownText(capitalize(pointName));
    const capPlural = escapeMarkdownText(capitalize(plural));
    const escapedPlural = escapeMarkdownText(plural);
    const safeWiki = new SafeWikiClient(reddit);
    const latestPage = await ensureUserWikiInitialized(
        subredditName,
        username,
        safeWiki
    );

    await refreshLifetimeTotalsOnPages(
        subredditName,
        username,
        latestPage,
        totals,
        capPoint,
        capPlural,
        escapedPlural,
        safeWiki
    );

    await Promise.all([
        redis.set(
            userWikiManualTotalKey(username, "received"),
            String(totals.received)
        ),
        redis.set(
            userWikiManualTotalKey(username, "given"),
            String(totals.given)
        ),
    ]);

    logger.info("📄 Moderator set user wiki lifetime totals", {
        username,
        received: totals.received,
        given: totals.given,
    });

    return totals;
}

export async function updateUserWiki(
    awarder: string,
    recipient: string,
    data: {
        postTitle: string;
        postUrl: string;
        commentUrl: string;
    }
) {
    awarder = wikiUsername(awarder);
    recipient = wikiUsername(recipient);

    const settingPointName = await settings.get("pointName");
    const pointName = (settingPointName as string) ?? "point";
    const subredditName = (await reddit.getCurrentSubreddit()).name;

    const plural = pluralize(pointName);
    const capPoint = escapeMarkdownText(capitalize(pointName));
    const escapedPlural = escapeMarkdownText(plural);
    const capPlural = escapeMarkdownText(capitalize(plural));
    const now = new Date().toISOString();

    // Write the wiki first. The wiki is the authoritative history, so Redis is
    // rebuilt from the actual persisted Given rows after both pages are updated.
    await appendUserWikiEntry(
        subredditName,
        awarder,
        "given",
        {
            date: now,
            postTitle: data.postTitle,
            postUrl: data.postUrl,
            otherUser: recipient,
            commentUrl: data.commentUrl,
        },
        capPoint,
        capPlural,
        escapedPlural
    );

    await appendUserWikiEntry(
        subredditName,
        recipient,
        "received",
        {
            date: now,
            postTitle: data.postTitle,
            postUrl: data.postUrl,
            otherUser: awarder,
            commentUrl: data.commentUrl,
        },
        capPoint,
        capPlural,
        escapedPlural
    );

    // Replace Redis from the awarder's complete Given wiki history. Given rows
    // contain recipient + comment URL, so they can reconstruct both Redis keys.
    // This also imports legacy/migrated wiki rows instead of only saving the new
    // award that happened during this invocation.
    const redisHistoryCount = await replaceUserHistoryRedisFromWiki(
        subredditName,
        awarder
    );

    logger.info("📄 User wiki and Redis history updated", {
        awarder,
        recipient,
        redisHistoryCount,
    });
}

export async function buildInitialUserWiki(
    username: string,
    lifetimeTotals: UserWikiLifetimeTotals = { received: 0, given: 0 }
) {
    const settingPointName = await settings.get("pointName");
    const pointName = (settingPointName as string) ?? "point";
    const plural = pluralize(pointName);
    const capPoint = escapeMarkdownText(capitalize(pointName));
    const escapedPlural = escapeMarkdownText(plural);
    const capPlural = escapeMarkdownText(capitalize(plural));
    const displayUsername = wikiUsername(username);

    return `
# ${capPoint} History for u/${displayUsername}

## ${capPlural} Received
u/${displayUsername} has received a total of ${lifetimeTotals.received} ${escapedPlural}.

| Date | Submission |
| :-: | :-- |

---

## ${capPlural} Given
u/${displayUsername} has given a total of ${lifetimeTotals.given} ${escapedPlural}.

| Date | Submission | ${capPoint} Comment | Awarded To |
| :-: | :-- | :-: | :-: |
`.trim();
}

export async function InitialUserWikiOptions(username: string) {
    const subredditName = (await reddit.getCurrentSubreddit()).name;
    const safeWiki = new SafeWikiClient(reddit);

    // This no longer resets an existing user's history. It migrates the current
    // unnumbered page into /1 when needed, or ensures the numbered pages exist.
    const latestPage = await ensureUserWikiInitialized(
        subredditName,
        username.toLowerCase(),
        safeWiki
    );

    await refreshLatestPageLinks(
        subredditName,
        username.toLowerCase(),
        latestPage,
        safeWiki
    );
}

type CanonicalLeaderboardEntry = {
    member: string;
    score: number;
};

type NormalizedLeaderboardEntry = CanonicalLeaderboardEntry & {
    lookupUsername: string;
};

/**
 * Safely decodes URL-encoded username data without throwing on malformed input.
 * A second pass handles values that were accidentally encoded twice.
 */
export function safeDecodeLeaderboardUsername(value: string): string {
    let result = value;

    for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
            const decoded = decodeURIComponent(result);
            if (decoded === result) break;
            result = decoded;
        } catch {
            break;
        }
    }

    return result;
}

/**
 * Converts stored/migrated representations into the raw username expected by
 * Reddit's getUserByUsername(). Legitimate username punctuation such as `_`
 * and `-` is preserved wherever it appears.
 *
 * Examples:
 *   Photon_Chaser                         -> Photon_Chaser
 *   Photon\\_Chaser                      -> Photon_Chaser
 *   Some\\-User                          -> Some-User
 *   Photon%5FChaser                      -> Photon_Chaser
 *   Some%2DUser                          -> Some-User
 *   u/Photon_Chaser                     -> Photon_Chaser
 *   /u/Photon_Chaser                    -> Photon_Chaser
 *   https://reddit.com/u/Photon_Chaser  -> Photon_Chaser
 */
export function normalizeLeaderboardUsernameForLookup(
    username: string
): string {
    let userName = String(username).trim();

    // Handle a full Markdown link accidentally stored as the member.
    const markdownLinkMatch = userName.match(/^\[([^\]]+)\]\([^)]+\)$/);
    if (markdownLinkMatch?.[1]) {
        userName = markdownLinkMatch[1];
    }

    // Handle full Reddit user/profile URLs before stripping shorter prefixes.
    const redditProfileMatch = userName.match(
        /^https:\/\/(www\.|old\.)?reddit.com\/(u|user)\/[a-z0-9\_\-]{3,21}/i
    );
    if (redditProfileMatch?.[1]) {
        userName = redditProfileMatch[1];
    }

    userName = safeDecodeLeaderboardUsername(userName);

    // getUserByUsername() expects the username itself, not u/<name>.
    userName = userName.replace(/^\/?(?:u|user)\//i, "");

    // A slash/query/hash cannot be part of a Reddit username, but may be left by
    // an old URL-like representation such as /u/name/ or /u/name?context=3.
    userName = userName.replace(/[\/?#].*$/, "");

    // Undo Markdown backslash escaping while preserving the actual punctuation.
    // This fixes values such as Photon\\_Chaser and Some\\-User.
    userName = userName.replace(specialCharRegex, "$1");

    userName = safeDecodeLeaderboardUsername(userName);

    return userName.normalize("NFC").trim();
}

/**
 * Resolves leaderboard members through Reddit, restores canonical username
 * casing, removes differently-cased/escaped/encoded duplicates from Redis, and
 * returns a clean top-N leaderboard.
 */
export async function getCanonicalLeaderboardScores(
    _: unknown,
    leaderboardSize: number
): Promise<CanonicalLeaderboardEntry[]> {
    // Fetch extra rows because multiple Redis members can represent one account.
    // Continue until there are enough unique normalized users to fill the board.
    const batchSize = Math.max(leaderboardSize * 2, 100);
    const groups = new Map<string, NormalizedLeaderboardEntry[]>();
    let offset = 0;

    while (groups.size < leaderboardSize) {
        const batch = await redis.zRange(
            POINTS_STORE_KEY,
            offset,
            offset + batchSize - 1,
            {
                by: "rank",
                reverse: true,
            }
        );

        if (batch.length === 0) break;

        for (const entry of batch) {
            const lookupUsername = normalizeLeaderboardUsernameForLookup(
                entry.member
            );

            if (!lookupUsername) {
                logger.warn("⚠️ Empty username encountered in leaderboard", {
                    storedMember: entry.member,
                });
                continue;
            }

            const groupKey = lookupUsername.toLowerCase();
            const normalizedEntry: NormalizedLeaderboardEntry = {
                member: entry.member,
                score: entry.score,
                lookupUsername,
            };

            const existing = groups.get(groupKey);
            if (existing) {
                existing.push(normalizedEntry);
            } else {
                groups.set(groupKey, [normalizedEntry]);
            }
        }

        offset += batch.length;
        if (batch.length < batchSize) break;
    }

    const normalizedEntries: CanonicalLeaderboardEntry[] = [];

    for (const variants of groups.values()) {
        const firstEntry = variants[0];
        if (!firstEntry) continue;

        // A single clean entry has nothing to repair, so it needs no lookup.
        // This keeps the job light on subreddits with a large leaderboard.
        if (
            variants.length === 1 &&
            firstEntry.member === firstEntry.lookupUsername
        ) {
            normalizedEntries.push({
                member: firstEntry.member,
                score: firstEntry.score,
            });
            continue;
        }

        const highestScoringEntry = variants.reduce(
            (highest, current) =>
                current.score > highest.score ? current : highest,
            firstEntry
        );

        // Usually all variants normalize to the same candidate. Keeping the list
        // makes migrated/legacy data more resilient when representations differ.
        const lookupCandidates = [
            ...new Set(
                variants
                    .map((entry) =>
                        normalizeLeaderboardUsernameForLookup(entry.member)
                    )
                    .filter((username) => username.length > 0)
            ),
        ];

        let canonicalUsername: string | undefined;
        let lookupHadApiError = false;

        for (const candidate of lookupCandidates) {
            try {
                // Pass the raw username here. URL encoding belongs only in links.
                const redditUser = await reddit.getUserByUsername(candidate);

                if (redditUser?.username) {
                    canonicalUsername = redditUser.username;
                    break;
                }
            } catch (error) {
                lookupHadApiError = true;
                logger.warn("⚠️ Failed to resolve Reddit username candidate", {
                    storedUsername: highestScoringEntry.member,
                    candidate,
                    error,
                });
            }
        }

        if (!canonicalUsername) {
            // Do not destructively remove data when Reddit cannot currently resolve
            // an account. Keep the best normalized representation and retry later.
            logger.debug(
                lookupHadApiError
                    ? "🏁 Reddit username lookup failed; keeping existing leaderboard entry"
                    : "🏁 Reddit username could not be resolved; keeping existing leaderboard entry",
                {
                    storedUsername: highestScoringEntry.member,
                    lookupCandidates,
                }
            );

            normalizedEntries.push({
                member:
                    highestScoringEntry.lookupUsername ||
                    highestScoringEntry.member,
                score: highestScoringEntry.score,
            });
            continue;
        }

        // If Redis already contains the exact spelling Reddit returned, that
        // canonical entry wins. Scores from aliases are deliberately not summed.
        const canonicalEntry = variants.find(
            (entry) => entry.member === canonicalUsername
        );

        const finalScore = canonicalEntry
            ? canonicalEntry.score
            : highestScoringEntry.score;

        // Create/rename the canonical member before deleting aliases so the score
        // is never temporarily lost during a casing/escaping repair.
        if (!canonicalEntry) {
            await redis.zAdd(POINTS_STORE_KEY, {
                member: canonicalUsername,
                score: finalScore,
            });

            logger.info("🏁 Corrected leaderboard Reddit username", {
                from: highestScoringEntry.member,
                normalizedFrom: highestScoringEntry.lookupUsername,
                to: canonicalUsername,
                score: finalScore,
            });
        }

        const incorrectVariants = variants
            .filter((entry) => entry.member !== canonicalUsername)
            .map((entry) => entry.member);

        if (incorrectVariants.length > 0) {
            await redis.zRem(POINTS_STORE_KEY, incorrectVariants);

            logger.info("🧹 Removed invalid leaderboard username aliases", {
                canonicalUsername,
                removed: incorrectVariants,
            });
        }

        normalizedEntries.push({
            member: canonicalUsername,
            score: finalScore,
        });
    }

    normalizedEntries.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;

        return a.member.localeCompare(b.member, "en", {
            sensitivity: "base",
        });
    });

    return normalizedEntries.slice(0, leaderboardSize);
}

// Figure out how to make this properly update page permissions
export async function updateLeaderboard(c: Context): Promise<Response> {
    const readSetting = async <T>(key: string): Promise<T | undefined> => {
        startStep(`loading setting: ${key}`, { key });

        logger.info("⚙️ Reading leaderboard setting", {
            key,
        });

        try {
            const value = await settings.get<T>(key);

            logger.info("✅ Leaderboard setting retrieved", {
                key,
                configured: value !== undefined && value !== null,
                valueType: typeof value,
                durationMs: Date.now() - stepStartedAt,
            });

            completeStep({
                key,
                configured: value !== undefined && value !== null,
            });

            return value;
        } catch (error) {
            logger.error("❌ Failed to retrieve leaderboard setting", {
                key,
                durationMs: Date.now() - stepStartedAt,
                error:
                    error instanceof Error
                        ? {
                              name: error.name,
                              message: error.message,
                              stack: error.stack,
                          }
                        : String(error),
            });

            throw error;
        }
    };

    const redisStatisticsSetting = await getEnabledStatus(
        "enableRedisStatistics"
    );
    const redisStatisticsEnabled = redisStatisticsSetting === "enabled";
    const settingLeaderboardName = await readSetting<string>("leaderboardName");
    const currentSubreddit = await reddit.getCurrentSubreddit();
    const subredditName = currentSubreddit?.name;
    const wikiPageName = settingLeaderboardName || "leaderboard";

    if (redisStatisticsEnabled) {
        await redis.set(
            leaderboardWikiImportKey(subredditName, wikiPageName),
            new Date().toISOString()
        );
        return c.json(
            {
                message: "Logging update leaderboard redis stats",
            },
            200
        );
    }
    //implement early return if
    const startedAt = Date.now();
    let step = "initialization";
    let stepStartedAt = Date.now();

    const startStep = (
        name: string,
        details: Record<string, unknown> = {}
    ): void => {
        step = name;
        stepStartedAt = Date.now();

        logger.info(`🏁 Leaderboard: START - ${name}`, {
            ...details,
        });
    };

    const completeStep = (details: Record<string, unknown> = {}): void => {
        logger.info(`✅ Leaderboard: COMPLETE - ${step}`, {
            durationMs: Date.now() - stepStartedAt,
            ...details,
        });
    };

    try {
        logger.info("🏆 Starting leaderboard update", {
            timestamp: new Date().toISOString(),
        });

        // ---------------------------------------------------------
        // Validate Redis points store
        // ---------------------------------------------------------

        startStep("validating points Redis store");

        await ensurePointsStoreIsSortedSet();

        completeStep();

        // ---------------------------------------------------------
        // Read settings
        // ---------------------------------------------------------

        startStep("loading leaderboard settings");

        // ---------------------------------------------------------
        // Read settings individually for precise error tracking
        // ---------------------------------------------------------

        const settingPointName = await readSetting<string>("pointName");

        const leaderboardMode = await readSetting<string>("leaderboardMode");

        const settingLeaderboardSize = await readSetting<number>(
            "leaderboardSize"
        );

        const settingPointSystemHelpPage = await readSetting<string>(
            "pointSystemHelpPage"
        );

        // ---------------------------------------------------------
        // Resolve subreddit separately
        // ---------------------------------------------------------

        startStep("resolving subreddit name");

        logger.info("🔍 Retrieving current subreddit name");

        const currentSubreddit = await reddit.getCurrentSubreddit();
        const subredditName = currentSubreddit?.name;

        if (!subredditName || typeof subredditName !== "string") {
            throw new Error(
                `getSubredditName() returned an invalid subreddit name: ${String(
                    subredditName
                )}`
            );
        }

        logger.info("✅ Subreddit name retrieved", {
            subredditName,
        });

        completeStep({
            subredditName,
        });

        // ---------------------------------------------------------
        // Normalize settings
        // ---------------------------------------------------------

        const pointName = settingPointName || "point";

        const leaderboardSize =
            typeof settingLeaderboardSize === "number" &&
            Number.isFinite(settingLeaderboardSize) &&
            settingLeaderboardSize > 0
                ? Math.floor(settingLeaderboardSize)
                : 50;

        const helpPage = settingPointSystemHelpPage;

        logger.info("📋 Final leaderboard configuration", {
            subredditName,
            pointName,
            leaderboardMode,
            wikiPageName,
            leaderboardSize,
            hasHelpPage: Boolean(helpPage),
        });

        completeStep();

        // ---------------------------------------------------------
        // Check leaderboard mode
        // ---------------------------------------------------------

        const mode = leaderboardMode;

        if (!mode || mode === "off") {
            logger.info("⏭️ Leaderboard mode is off. Update skipped.", {
                leaderboardMode,
                durationMs: Date.now() - startedAt,
            });

            return c.json("Leaderboard mode is off — skipping update.", 200);
        }

        // ---------------------------------------------------------
        // Retrieve existing wiki page
        // ---------------------------------------------------------

        startStep("retrieving existing leaderboard wiki page", {
            subredditName,
            wikiPageName,
        });

        const safeWiki = new SafeWikiClient(reddit);

        let currentWikiPage = await safeWiki.getWikiPage(
            subredditName,
            wikiPageName
        );

        logger.info("📖 Leaderboard wiki lookup completed", {
            exists: Boolean(currentWikiPage),
            wikiPageName,
            wikiVersion: currentWikiPage?.wikiVersion ?? null,
        });

        completeStep({
            exists: Boolean(currentWikiPage),
        });

        // ---------------------------------------------------------
        // Existing wiki -> Redis migration
        // ---------------------------------------------------------

        if (currentWikiPage) {
            startStep("checking existing wiki leaderboard migration");

            logger.info(
                "🔄 Checking whether existing wiki scores need importing",
                {
                    wikiPageName,
                }
            );

            await replaceLeaderboardRedisFromExistingWikiOnce(
                undefined,
                subredditName,
                wikiPageName,
                currentWikiPage
            );

            completeStep();
        } else {
            logger.info("ℹ️ No existing leaderboard wiki page found", {
                wikiPageName,
            });
        }

        // ---------------------------------------------------------
        // Fetch canonical leaderboard scores
        // ---------------------------------------------------------

        startStep("fetching canonical leaderboard scores", {
            leaderboardSize,
        });

        const highScores = await getCanonicalLeaderboardScores(
            undefined,
            leaderboardSize
        );

        logger.info("📊 Leaderboard scores retrieved", {
            totalEntries: highScores.length,
            leaderboardSize,
            hasEntries: highScores.length > 0,
        });

        completeStep({
            totalEntries: highScores.length,
        });

        // ---------------------------------------------------------
        // Build markdown
        // ---------------------------------------------------------

        startStep("generating leaderboard markdown");

        let wikiContents = `# ${capitalize(
            pointName
        )}board for ${subredditName}\n\n`;

        if (helpPage) {
            wikiContents += `[How to award ${pointName}s on /r/${subredditName}](https://reddit.com/r/${subredditName}/wiki/${helpPage})\n\n`;
        }

        wikiContents += `User | ${capitalize(pointName)}s Earned\n-|-\n`;

        if (highScores.length > 0) {
            wikiContents += highScores
                .map((entry) => {
                    const displayUsername = markdownEscape(entry.member);
                    const urlUsername = encodeURIComponent(entry.member);

                    return `[${displayUsername}](https://old.reddit.com/r/${subredditName}/wiki/user/${urlUsername}/1)|${entry.score.toLocaleString(
                        "en"
                    )}`;
                })
                .join("\n");
        } else {
            wikiContents += "No users have been awarded yet.";
        }

        wikiContents += `\n\nThe leaderboard shows the top ${leaderboardSize.toLocaleString(
            "en"
        )} ${pluralize("user", leaderboardSize)} who ${pluralize(
            "has",
            leaderboardSize
        )} been awarded at least one ${pointName}`;

        const installDateTimestamp = await redis.get("InstallDate");

        if (installDateTimestamp) {
            const installDate = new Date(parseInt(installDateTimestamp, 10));

            if (!Number.isNaN(installDate.getTime())) {
                wikiContents += ` since ${installDate.toUTCString()}`;
            } else {
                logger.warn("⚠️ Invalid InstallDate value found", {
                    installDateTimestamp,
                });
            }
        }

        wikiContents += ".";

        logger.info("📝 Leaderboard markdown generated", {
            characters: wikiContents.length,
            entries: highScores.length,
            hasHelpPage: Boolean(helpPage),
        });

        completeStep();

        // ---------------------------------------------------------
        // Create or update wiki page
        // ---------------------------------------------------------

        const wikiPageOptions = {
            subredditName,
            page: wikiPageName,
            content: wikiContents,
            reason: "Updated leaderboard",
        };

        if (currentWikiPage) {
            startStep("checking whether leaderboard wiki needs updating");

            const existingContents = getWikiMarkdown(currentWikiPage);

            const needsContentUpdate = existingContents !== wikiContents;

            logger.info("🔍 Comparing leaderboard wiki contents", {
                needsUpdate: needsContentUpdate,
                existingCharacters: existingContents.length,
                newCharacters: wikiContents.length,
                wikiVersion: currentWikiPage.wikiVersion,
            });

            completeStep();

            if (needsContentUpdate) {
                startStep("updating leaderboard wiki content", {
                    wikiPageName,
                    wikiVersion: currentWikiPage.wikiVersion,
                });

                await reddit.updateWikiPage(wikiPageOptions);

                logger.info("🏆 Leaderboard wiki content updated");

                completeStep();

                // Retrieve the latest wiki version before updating settings.
                startStep("refreshing wiki page after content update");

                const refreshedWikiPage = await safeWiki.getWikiPage(
                    subredditName,
                    wikiPageName
                );

                if (!refreshedWikiPage) {
                    throw new Error(
                        `Wiki page "${wikiPageName}" could not be retrieved after updating its content.`
                    );
                }

                currentWikiPage = refreshedWikiPage;

                logger.info("🔄 Retrieved latest leaderboard wiki version", {
                    wikiPageName,
                    wikiVersion: currentWikiPage.wikiVersion,
                });

                completeStep({
                    wikiVersion: currentWikiPage.wikiVersion,
                });
            } else {
                logger.info("ℹ️ Leaderboard wiki content already up to date");
            }
        } else {
            startStep("creating leaderboard wiki page", {
                wikiPageName,
            });

            currentWikiPage = await reddit.createWikiPage(wikiPageOptions);

            logger.info("🏆 Leaderboard wiki page created", {
                wikiPageName,
                wikiVersion: currentWikiPage.wikiVersion,
            });

            completeStep();

            // Mark the page as created by this bot.
            startStep("saving wiki migration marker");

            await redis.set(
                leaderboardWikiImportKey(subredditName, wikiPageName),
                new Date().toISOString()
            );

            completeStep();
        }

        // // ---------------------------------------------------------
        // // Determine wiki permissions
        // // ---------------------------------------------------------

        // startStep("determining wiki permission level", {
        //     mode,
        // });

        // let correctPermissionLevel: number;

        // switch (mode) {
        //     case "subredditpermissions":
        //         correctPermissionLevel = 0;
        //         break;

        //     case "approvedcontributorsonly":
        //         correctPermissionLevel = 1;
        //         break;

        //     case "modonly":
        //         correctPermissionLevel = 2;
        //         break;

        //     default:
        //         logger.warn(
        //             "⚠️ Unknown leaderboard mode. Defaulting to mod only.",
        //             {
        //                 mode,
        //             }
        //         );

        //         correctPermissionLevel = 2;
        //         break;
        // }

        // logger.info("🔐 Target wiki permissions determined", {
        //     mode,
        //     correctPermissionLevel,
        //     wikiPageName,
        // });

        // completeStep();

        // // ---------------------------------------------------------
        // // Validate current wiki page
        // // ---------------------------------------------------------

        // if (!currentWikiPage) {
        //     throw new Error(
        //         `Failed to create or retrieve wiki page "${wikiPageName}".`
        //     );
        // }

        // // ---------------------------------------------------------
        // // Retrieve current wiki permissions
        // // ---------------------------------------------------------

        // startStep("retrieving current wiki page permissions", {
        //     wikiPageName,
        //     wikiVersion: currentWikiPage.wikiVersion,
        // });

        // const wikiPageSettings = await currentWikiPage.getSettings();

        // const currentPermLevel = wikiPageSettings.permLevel;
        // const currentListed = wikiPageSettings.listed;

        // logger.info("🔐 Current leaderboard wiki settings retrieved", {
        //     wikiPageName,
        //     currentPermLevel,
        //     currentListed,
        //     correctPermissionLevel,
        // });

        // completeStep();

        // // ---------------------------------------------------------
        // // Compare permissions
        // // ---------------------------------------------------------

        // startStep("comparing wiki page permissions");

        // const needsSettingsUpdate =
        //     currentPermLevel !== correctPermissionLevel || !currentListed;

        // logger.info("🔍 Wiki permission comparison", {
        //     needsUpdate: needsSettingsUpdate,
        //     currentPermLevel,
        //     requiredPermLevel: correctPermissionLevel,
        //     currentListed,
        //     requiredListed: true,
        //     permissionMatches: currentPermLevel === correctPermissionLevel,
        //     listedMatches: currentListed === true,
        // });

        // completeStep({
        //     needsSettingsUpdate,
        // });

        // // ---------------------------------------------------------
        // // Update wiki permissions
        // // ---------------------------------------------------------

        // if (needsSettingsUpdate) {
        //     startStep("updating leaderboard wiki page permissions", {
        //         wikiPageName,
        //         mode,
        //         currentPermLevel,
        //         correctPermissionLevel,
        //         currentListed,
        //         wikiVersion: currentWikiPage.wikiVersion,
        //     });

        //     logger.info("🔐 Sending wiki page settings update request", {
        //         subredditName,
        //         wikiPageName,
        //         listed: true,
        //         permLevel: correctPermissionLevel,
        //         wikiVersion: currentWikiPage.wikiVersion,
        //     });

        //     await reddit.updateWikiPageSettings({
        //         subredditName,
        //         page: wikiPageName,
        //         listed: true,
        //         permLevel: correctPermissionLevel,
        //         wikiVersion: currentWikiPage.wikiVersion,
        //     });

        //     logger.info("✅ Wiki page settings update request completed", {
        //         wikiPageName,
        //         correctPermissionLevel,
        //     });

        //     completeStep();

        //     // -----------------------------------------------------
        //     // Verify updated settings
        //     // -----------------------------------------------------

        //     startStep("verifying updated wiki page permissions");

        //     const verifiedSettings = await currentWikiPage.getSettings();

        //     logger.info("🔎 Wiki permission verification result", {
        //         wikiPageName,
        //         expectedPermLevel: correctPermissionLevel,
        //         actualPermLevel: verifiedSettings.permLevel,
        //         expectedListed: true,
        //         actualListed: verifiedSettings.listed,
        //     });

        //     const permissionsCorrect =
        //         verifiedSettings.permLevel === correctPermissionLevel &&
        //         verifiedSettings.listed === true;

        //     if (!permissionsCorrect) {
        //         logger.error(
        //             `Wiki permission verification failed. ` +
        //                 `Expected permLevel=${correctPermissionLevel}, listed=true. ` +
        //                 `Received permLevel=${verifiedSettings.permLevel}, listed=${verifiedSettings.listed}.`
        //         );
        //         return c.json(
        //             {
        //                 message:
        //                     "Failed to verify updated leaderboard wiki permissions",
        //                 expectedPermLevel: correctPermissionLevel,
        //                 actualPermLevel: verifiedSettings.permLevel,
        //                 expectedListed: true,
        //                 actualListed: verifiedSettings.listed,
        //             },
        //             500
        //         );
        //     }

        //     logger.info(
        //         "✅ Leaderboard wiki permissions successfully verified"
        //     );

        //     completeStep();
        // } else {
        //     logger.info(
        //         "🔐 Leaderboard wiki permissions already correct. No update required.",
        //         {
        //             wikiPageName,
        //             currentPermLevel,
        //             correctPermissionLevel,
        //             currentListed,
        //         }
        //     );
        // }

        // ---------------------------------------------------------
        // Finished
        // ---------------------------------------------------------

        await reddit.updateWikiPage({
            subredditName,
            page: wikiPageName,
            content: wikiContents,
            reason: "Updated leaderboard",
        });

        logger.info("🎉 Leaderboard update completed successfully", {
            subredditName,
            wikiPageName,
            mode,
            leaderboardEntries: highScores.length,
            durationMs: Date.now() - startedAt,
        });

        return c.json(
            {
                message: "Leaderboard updated successfully",
            },
            200
        );
    } catch (err) {
        const errorDetails =
            err instanceof Error
                ? {
                      name: err.name,
                      message: err.message,
                      stack: err.stack,
                  }
                : {
                      message: String(err),
                  };

        logger.error("❌ LEADERBOARD UPDATE FAILED", {
            step,
            stepDurationMs: Date.now() - stepStartedAt,
            totalDurationMs: Date.now() - startedAt,
            timestamp: new Date().toISOString(),
            error: errorDetails,
        });

        return c.json(
            {
                message: "Failed to update leaderboard",
                step,
            },
            500
        );
    }
}

export function modInfoTemplate(subredditName: string): string {
    return (
        `# RepBot Mod Info for r/${subredditName}\n\n` +
        `***This page is automatically managed by RepBot. Any edits will be overwritten.***\n\n` +
        `---\n\n` +
        `## Leaderboard Configuration\n\n` +
        `* If no help page is set, the leaderboard post will not include a link to a help page.\n\n` +
        `* If you want to change the name of the help page, you must update the "Point System Help Page" setting.\n\n` +
        `* **Note:** If you change the leaderboard name in settings, the wiki page link will be updated in the leaderboard post but the old page's contents` +
        ` will not be pulled and you will have to edit the new one manually or transfer it via the "Transfer wiki page" button in the subreddit-level modmenu.`
    );
}

export async function modInfoJob(c: Context): Promise<Response> {
    const subreddit = await reddit.getCurrentSubreddit();
    const subredditName = subreddit.name;
    const safeWiki = new SafeWikiClient(reddit);
    const wikiPath = "RepBot/modinfo";

    const template = modInfoTemplate(subredditName);

    try {
        const existingPage = await safeWiki.getWikiPage(
            subredditName,
            wikiPath
        );

        if (!existingPage) {
            await safeWiki.createWikiPage({
                subredditName,
                page: wikiPath,
                content: template,
                reason: "Mod info wiki page setup",
            });

            logger.info(`📘 No existing wiki page found — created ${wikiPath}`);
        } else {
            logger.info("ℹ️ Existing mod info wiki page found");
        }

        if (getWikiMarkdown(existingPage) === template) {
            logger.info(
                `📘 Mod info wiki page ${wikiPath} already matches template content`
            );
            return c.json(
                { message: "Mod info wiki page already up to date" },
                200
            );
        }

        await reddit.updateWikiPage({
            subredditName,
            page: wikiPath,
            content: template,
            reason: "Set page to template content",
        });

        logger.info(
            `📘 Updated mod info wiki page ${wikiPath} to template content`
        );
        return c.json({ message: "Mod info wiki page updated" }, 200);
    } catch (err) {
        logger.error("❌ Error updating mod info wiki page", {
            error: String(err),
        });

        return c.json({ message: "Failed to update mod info wiki page" }, 200);
    }
}
