// Support chat antispam, admin replies and the hourly admin digest.
// Imports load config.ts: set a fixed test env first (CI has no .env).
Object.assign(process.env, {
    APP_ENV: "test",
    DATABASE_URL: "postgres://x:x@127.0.0.1:1/x",
    OWNER_TELEGRAM_ID: "1",
    BOT_TOKEN: "1:test",
    TELEGRAM_CLIENT_SECRET: "test",
    ADMIN_ORIGIN: "https://admin.test",
    ADMIN_CALLBACK_URL: "https://admin.test/admin/auth/callback",
    SESSION_SECRET: "s".repeat(32),
    ADMIN_PROXY_SECRET: "p".repeat(32),
    BOT_MODE: "off",
    FACTORY_ADDRESS: "",
    VAULT_ARTIFACT_PATH: "",
    VAULT_CREATION_CODE_HASH: "",
});
const fs = await import("node:fs");
const { PGlite } = await import("@electric-sql/pglite");
const { drizzle } = await import("drizzle-orm/pglite");
const { eq, isNotNull, sql } = await import("drizzle-orm");
const s = await import("../src/db/schema.js");
const sup = await import("../src/services/support.js");
const { pool } = await import("../src/db/index.js");

const ok = (c: unknown, m: string) => {
    if (!c) throw new Error("FAIL " + m);
    console.log("ok  " + m);
};
const rejects = async (p: Promise<unknown>, code: string, m: string) => {
    try {
        await p;
    } catch (e) {
        return ok((e as { code?: string }).code === code, m);
    }
    ok(false, m);
};

const client = new PGlite();
const db = drizzle(client);
for (const f of fs
    .readdirSync("drizzle")
    .filter((x: string) => x.endsWith(".sql"))
    .sort())
    for (const st of fs
        .readFileSync("drizzle/" + f, "utf8")
        .split("--> statement-breakpoint"))
        if (st.trim()) await client.exec(st);

const [admin] = await db
    .insert(s.admins)
    .values({ telegramId: "1" })
    .returning();
await db.insert(s.admins).values({ telegramId: "9", isActive: false });
const [alice] = await db
    .insert(s.users)
    .values({ telegramId: "2", username: "alice" })
    .returning();
const t0 = new Date("2026-01-01T00:00:00Z");
const min = (m: number) => new Date(t0.getTime() + m * 60_000);
const send = (text: string, now: Date) =>
    sup.sendUserMessage(db, { userId: alice.id, text, now });
const toAdmins = () =>
    db
        .select()
        .from(s.notificationOutbox)
        .where(isNotNull(s.notificationOutbox.chatId))
        .orderBy(s.notificationOutbox.createdAt);

// Antispam
await rejects(send("   ", t0), "empty_message", "empty message refused");
await rejects(
    send("x".repeat(sup.MAX_USER_TEXT + 1), t0),
    "message_too_long",
    "long message refused",
);
for (let i = 0; i < 3; i++) await send("hi " + i, min(i));
await rejects(
    send("4th", min(10)),
    "too_many_messages",
    "4th in an hour refused",
);
await send("next hour", min(61));
// 4 sent so far; fill the day to 10, spread so the hourly limit allows it.
for (let i = 0; i < 6; i++) await send("d" + i, min(130 + i * 61));
await rejects(
    send("11th", min(130 + 6 * 61)),
    "too_many_messages",
    "11th in a day refused",
);
ok((await send("tomorrow", min(24 * 60 + 2))).id, "next day allowed again");

// Threads and reply
let [th] = await sup.listThreads(db);
ok(th.unanswered && th.lastText === "tomorrow", "thread is unanswered");
await sup.sendAdminReply(db, {
    userId: alice.id,
    adminId: admin.id,
    text: "Hello",
    now: min(24 * 60 + 3),
});
[th] = await sup.listThreads(db);
ok(!th.unanswered, "reply answers the thread");
const thread = await sup.listThread(db, alice.id);
ok(
    thread.length === 12 && thread.at(-1)!.fromAdmin && !thread[0].fromAdmin,
    "thread lists both sides oldest first",
);
const toUser = await db
    .select()
    .from(s.notificationOutbox)
    .where(eq(s.notificationOutbox.userId, alice.id));
ok(
    toUser.length === 1 && toUser[0].text.includes("Hello"),
    "user gets the reply via the bot",
);

// Digest: every message so far was answered, so nothing to send.
const d0 = min(2 * 24 * 60);
const at = (m: number) => new Date(d0.getTime() + m * 60_000);
ok(!(await sup.runAdminDigest(db, d0)), "answered messages: no digest");
await send("help", at(5));
ok(await sup.runAdminDigest(db, at(6)), "open message: digest sent");
let out = await toAdmins();
ok(out.length === 1 && out[0].chatId === "1", "only active admins get it");
ok(
    out[0].text.includes("1 unanswered chat") &&
        out[0].text.includes("New messages (1)") &&
        out[0].text.includes("@alice: help"),
    "digest summarises the new message",
);
await send("help again", at(10));
ok(!(await sup.runAdminDigest(db, at(6 + 54))), "not within the hour");
ok(
    await sup.runAdminDigest(db, at(6 + 56)),
    "56 min later: sent (timer margin)",
);
out = await toAdmins();
ok(
    out.length === 2 &&
        out[1].text.includes("New messages (1)") &&
        out[1].text.includes("help again"),
    "next digest has only what is new",
);
ok(
    !(await sup.runAdminDigest(db, min(5 * 24 * 60))),
    "nothing new: no digest even when items are still pending",
);
await db.insert(s.accessRequests).values({
    telegramId: "7",
    requestedAt: min(5 * 24 * 60 + 1),
});
ok(
    await sup.runAdminDigest(db, min(5 * 24 * 60 + 2)),
    "new access request: sent",
);
out = await toAdmins();
ok(
    out[2].text.includes("1 access request") &&
        out[2].text.includes("1 unanswered chat") &&
        !out[2].text.includes("New messages"),
    "digest lists all pending items",
);

// Mark done: no longer unanswered, until the user writes again.
[th] = await sup.listThreads(db);
ok(th.userId === alice.id && th.unanswered, "alice's chat is unanswered");
const seen = th.lastAt;
// A message the admin hasn't seen yet (with µs, as Postgres's now() stores).
await sup.sendUserMessage(db, {
    userId: alice.id,
    text: "are you there?",
    now: min(8 * 24 * 60),
});
await db.execute(
    sql`update support_messages set created_at = created_at + interval '0.4 milliseconds' where text = 'are you there?'`,
);
await sup.markThreadDone(db, {
    userId: alice.id,
    adminId: admin.id,
    before: seen,
});
[th] = await sup.listThreads(db);
ok(th.unanswered, "done keeps a newer message open");
await sup.markThreadDone(db, {
    userId: alice.id,
    adminId: admin.id,
    before: th.lastAt,
});
[th] = await sup.listThreads(db);
ok(!th.unanswered, "done clears unanswered (µs created_at)");
ok(
    (await db.select().from(s.auditLogs)).some(
        (x) => x.action === "support.done",
    ),
    "done is audit-logged",
);
await sup.sendUserMessage(db, {
    userId: alice.id,
    text: "one more",
    now: min(9 * 24 * 60),
});
[th] = await sup.listThreads(db);
ok(th.unanswered, "a new message reopens the chat");

// Digest skips handled messages: "are you there?" was marked done.
ok(await sup.runAdminDigest(db, min(9 * 24 * 60 + 1)), "open message: sent");
out = await toAdmins();
ok(
    out.at(-1)!.text.includes("New messages (1)") &&
        out.at(-1)!.text.includes("one more") &&
        !out.at(-1)!.text.includes("are you there?"),
    "digest leaves out messages marked done",
);
// A message the admin already replied to triggers nothing.
await send("thanks", min(10 * 24 * 60));
await sup.sendAdminReply(db, {
    userId: alice.id,
    adminId: admin.id,
    text: "You're welcome",
    now: min(10 * 24 * 60 + 1),
});
ok(
    !(await sup.runAdminDigest(db, min(10 * 24 * 60 + 2))),
    "answered message: no digest",
);
await send("bye", min(11 * 24 * 60));
await sup.markThreadDone(db, {
    userId: alice.id,
    adminId: admin.id,
    before: min(11 * 24 * 60),
});
ok(
    !(await sup.runAdminDigest(db, min(11 * 24 * 60 + 2))),
    "message marked done: no digest",
);

await pool.end();
console.log("support ok");
