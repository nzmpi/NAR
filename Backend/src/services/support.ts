import { and, asc, desc, eq, gt, isNull, or, sql, type SQL } from "drizzle-orm";
import type { PgColumn, PgTable } from "drizzle-orm/pg-core";
import {
    accessRequests,
    adminDigestState,
    admins,
    auditLogs,
    depositIntents,
    depositTransfers,
    supportMessages,
    users,
    withdrawals,
} from "../db/schema.js";
import { AppError } from "../errors.js";
import { enqueueChatNotification, enqueueNotification } from "./outbox.js";
import type { Database } from "./types.js";

// Antispam for user messages (the per-IP and per-user HTTP limits apply too).
export const MAX_USER_TEXT = 500;
export const MAX_PER_HOUR = 3;
export const MAX_PER_DAY = 10;
const HOUR_MS = 3_600_000;

export function listThread(database: Database, userId: string, limit = 200) {
    return database
        .select({
            id: supportMessages.id,
            fromAdmin: sql<boolean>`${supportMessages.adminId} is not null`,
            text: supportMessages.text,
            createdAt: supportMessages.createdAt,
        })
        .from(supportMessages)
        .where(eq(supportMessages.userId, userId))
        .orderBy(desc(supportMessages.createdAt))
        .limit(limit)
        .then((r) => r.reverse());
}

export async function sendUserMessage(
    database: Database,
    i: { userId: string; text: string; now?: Date },
) {
    const text = i.text.trim();
    if (!text) throw new AppError("Message is empty", 400, "empty_message");
    if (text.length > MAX_USER_TEXT)
        throw new AppError(
            `Message is longer than ${MAX_USER_TEXT} characters`,
            400,
            "message_too_long",
        );
    const now = i.now ?? new Date();
    return database.transaction(async (tx) => {
        // Serializes this user's sends so parallel requests can't beat the count.
        await tx
            .select({ id: users.id })
            .from(users)
            .where(eq(users.id, i.userId))
            .for("update");
        const since = (ms: number) =>
            tx
                .select({ n: sql<number>`count(*)::int` })
                .from(supportMessages)
                .where(
                    and(
                        eq(supportMessages.userId, i.userId),
                        isNull(supportMessages.adminId),
                        gt(
                            supportMessages.createdAt,
                            new Date(now.getTime() - ms),
                        ),
                    ),
                )
                .then((r) => r[0].n);
        if (
            (await since(HOUR_MS)) >= MAX_PER_HOUR ||
            (await since(24 * HOUR_MS)) >= MAX_PER_DAY
        )
            throw new AppError(
                "Too many messages; please try again later",
                429,
                "too_many_messages",
            );
        const [m] = await tx
            .insert(supportMessages)
            .values({ userId: i.userId, text, createdAt: now })
            .returning({ id: supportMessages.id });
        return m;
    });
}

// One row per user: the latest message; unanswered when it came from the user.
export async function listThreads(database: Database, limit = 100) {
    const last = await database
        .selectDistinctOn([supportMessages.userId], {
            userId: supportMessages.userId,
            telegramId: users.telegramId,
            username: users.username,
            lastText: supportMessages.text,
            lastAt: supportMessages.createdAt,
            unanswered: sql<boolean>`${supportMessages.adminId} is null and ${supportMessages.handledAt} is null`,
        })
        .from(supportMessages)
        .innerJoin(users, eq(users.id, supportMessages.userId))
        .orderBy(supportMessages.userId, desc(supportMessages.createdAt));
    return last
        .sort((a, b) => b.lastAt.getTime() - a.lastAt.getTime())
        .slice(0, limit);
}

export async function sendAdminReply(
    database: Database,
    i: { userId: string; adminId: string; text: string; now?: Date },
) {
    const text = i.text.trim();
    if (!text) throw new AppError("Message is empty", 400, "empty_message");
    return database.transaction(async (tx) => {
        const [u] = await tx
            .select({ id: users.id })
            .from(users)
            .where(eq(users.id, i.userId));
        if (!u) throw new AppError("User not found", 404, "not_found");
        const [m] = await tx
            .insert(supportMessages)
            .values({
                userId: i.userId,
                adminId: i.adminId,
                text,
                createdAt: i.now ?? new Date(),
            })
            .returning({ id: supportMessages.id });
        await tx.insert(auditLogs).values({
            adminId: i.adminId,
            action: "support.reply",
            entityType: "user",
            entityId: i.userId,
            details: { messageId: m.id },
        });
        await enqueueNotification(
            tx,
            i.userId,
            `Reply from NAR support:\n\n${text}\n\nOpen the app to answer.`,
        );
        return m;
    });
}

// Marks the user's open messages up to `before` (the newest the admin saw) as
// needing no reply (audit-logged). A newer message keeps the chat open.
export async function markThreadDone(
    database: Database,
    i: { userId: string; adminId: string; before: Date; now?: Date },
) {
    return database.transaction(async (tx) => {
        const r = await tx
            .update(supportMessages)
            .set({ handledAt: i.now ?? new Date() })
            .where(
                and(
                    eq(supportMessages.userId, i.userId),
                    isNull(supportMessages.adminId),
                    isNull(supportMessages.handledAt),
                    // Only what the admin has seen; `before` comes back in ms, Postgres keeps µs.
                    sql`date_trunc('milliseconds', ${supportMessages.createdAt}) <= ${i.before.toISOString()}::timestamptz`,
                ),
            )
            .returning({ id: supportMessages.id });
        if (!r.length) return;
        await tx.insert(auditLogs).values({
            adminId: i.adminId,
            action: "support.done",
            entityType: "user",
            entityId: i.userId,
            details: { messages: r.length },
        });
    });
}

/* ------------------------------------------------------------------ */
/* Admin digest                                                        */
/* ------------------------------------------------------------------ */

// Margin: the hourly timer may fire a little early or late.
const DIGEST_GAP_MS = HOUR_MS - 5 * 60_000;

// About once per hour at most (55 min gap), and only when something needing the admin appeared
// since the last digest, every active admin gets one summary message.
// Returns whether one was queued.
export function runAdminDigest(database: Database, now = new Date()) {
    return database.transaction(async (tx) => {
        const [st] = await tx
            .select()
            .from(adminDigestState)
            .where(eq(adminDigestState.id, 1))
            .for("update");
        const last = st?.lastSentAt ?? new Date(0);
        if (now.getTime() - last.getTime() < DIGEST_GAP_MS) return false;

        // [all pending, new since the last digest] per kind.
        const count = async (
            from: PgTable,
            pending: SQL | undefined,
            changedAt: PgColumn,
        ) => {
            const [r] = await tx
                .select({
                    all: sql<number>`count(*)::int`,
                    fresh: sql<number>`count(*) filter (where ${gt(changedAt, last)})::int`,
                })
                .from(from)
                .where(pending);
            return r;
        };
        // Withdrawals need the admin unless they wait for the user.
        const w = await count(
            withdrawals,
            and(
                eq(withdrawals.status, "pending"),
                or(
                    isNull(withdrawals.lockedAt),
                    isNull(withdrawals.awaitingUserAt),
                ),
            ),
            withdrawals.updatedAt,
        );
        const d = await count(
            depositIntents,
            sql`${depositIntents.status} in ('transfer_detected','ready_to_activate')`,
            depositIntents.updatedAt,
        );
        const t = await count(
            depositTransfers,
            and(
                isNull(depositTransfers.intentId),
                eq(depositTransfers.status, "detected"),
            ),
            depositTransfers.createdAt,
        );
        const a = await count(
            accessRequests,
            eq(accessRequests.status, "pending"),
            accessRequests.requestedAt,
        );
        const threads = (await listThreads(tx, 1000)).filter(
            (x) => x.unanswered,
        );
        const fresh = await tx
            .select({
                username: users.username,
                text: supportMessages.text,
            })
            .from(supportMessages)
            .innerJoin(users, eq(users.id, supportMessages.userId))
            .where(
                and(
                    isNull(supportMessages.adminId),
                    gt(supportMessages.createdAt, last),
                    // Still open: not marked "no reply needed", no admin reply after it.
                    isNull(supportMessages.handledAt),
                    sql`not exists (select 1 from support_messages r where r.user_id = ${supportMessages.userId} and r.admin_id is not null and r.created_at > ${supportMessages.createdAt})`,
                ),
            )
            .orderBy(asc(supportMessages.createdAt));

        if (w.fresh + d.fresh + t.fresh + a.fresh + fresh.length === 0)
            return false;

        const line = (n: number, one: string, many: string) =>
            n ? [`• ${n} ${n === 1 ? one : many}`] : [];
        const preview = (s: string) =>
            s.length > 80 ? s.slice(0, 80) + "…" : s;
        const text = [
            "NAR: action needed",
            ...line(w.all, "withdrawal", "withdrawals"),
            ...line(d.all, "deposit", "deposits"),
            ...line(t.all, "unmatched transfer", "unmatched transfers"),
            ...line(a.all, "access request", "access requests"),
            ...line(threads.length, "unanswered chat", "unanswered chats"),
            ...(fresh.length
                ? [
                      "",
                      `New messages (${fresh.length}):`,
                      ...fresh
                          .slice(-5)
                          .map(
                              (m) =>
                                  `${m.username ? "@" + m.username : "user"}: ${preview(m.text)}`,
                          ),
                  ]
                : []),
            "",
            "Open the Admin page to act.",
        ].join("\n");

        const to = await tx
            .select({ telegramId: admins.telegramId })
            .from(admins)
            .where(eq(admins.isActive, true));
        for (const x of to)
            await enqueueChatNotification(tx, x.telegramId, text);
        await tx
            .insert(adminDigestState)
            .values({ id: 1, lastSentAt: now })
            .onConflictDoUpdate({
                target: adminDigestState.id,
                set: { lastSentAt: now },
            });
        return true;
    });
}
