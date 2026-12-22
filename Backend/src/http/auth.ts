import "fastify";
import type { FastifyReply, FastifyRequest } from "fastify";
import { and, eq } from "drizzle-orm";
import { config } from "../config.js";
import { db } from "../db/index.js";
import { admins, users } from "../db/schema.js";
import { validateInitData } from "../auth/initData.js";
import { verifyToken } from "../auth/session.js";
import {
    ADMIN_COOKIE,
    REFRESH_AFTER_MS,
    adminClientIp,
    issueAdminSession,
    userAgentHash,
} from "../auth/adminSession.js";
import { AppError } from "../errors.js";
import { hasAccess } from "../services/allowlist.js";

export const accessEnv = {
    appEnv: config.APP_ENV,
    ownerTelegramId: config.OWNER_TELEGRAM_ID,
};

declare module "fastify" {
    interface FastifyRequest {
        user?: { id: string; telegramId: string; username: string | null };
        // Verified Telegram identity, set before any access check.
        tg?: {
            telegramId: string;
            username: string | null;
            firstName: string | null;
        };
        admin?: { id: string; telegramId: string };
    }
}

export { ADMIN_COOKIE } from "../auth/adminSession.js";

// Mini App identity only: `Authorization: tma <initData>`. Used by the
// access-request routes, which people without access must reach.
export async function requireTelegram(req: FastifyRequest) {
    const header = req.headers.authorization;
    if (!header?.startsWith("tma "))
        throw new AppError("Unauthorized", 401, "unauthorized");
    const { user: tg } = validateInitData(
        header.slice(4),
        config.BOT_TOKEN,
        config.INIT_DATA_MAX_AGE_SECONDS,
    );
    req.tg = {
        telegramId: String(tg.id),
        username: tg.username ?? null,
        firstName: tg.first_name ?? null,
    };
}

// Mini App user with access: `Authorization: tma <initData>`. No separate login.
export async function requireUser(req: FastifyRequest) {
    await requireTelegram(req);
    const { telegramId } = req.tg!;

    // Test environment: owner only. Prod: new sign-ups need the allowlist.
    if (!(await hasAccess(db, accessEnv, telegramId)))
        throw config.APP_ENV === "test"
            ? new AppError(
                  "This environment is restricted",
                  403,
                  "test_env_restricted",
              )
            : new AppError("Not invited", 403, "not_allowlisted");

    const username = req.tg!.username;
    const find = async () =>
        (
            await db
                .select()
                .from(users)
                .where(eq(users.telegramId, telegramId))
                .limit(1)
        )[0];
    let u = await find();
    if (!u) {
        await db
            .insert(users)
            .values({ telegramId, username })
            .onConflictDoNothing({ target: users.telegramId });
        u = await find();
    }
    if (!u) throw new AppError("Unauthorized", 401, "unauthorized");
    if (u.isBlocked) throw new AppError("Account blocked", 403, "blocked");
    if (u.username !== username)
        await db
            .update(users)
            .set({ username, updatedAt: new Date() })
            .where(eq(users.id, u.id));

    req.user = { id: u.id, telegramId, username };
}

// Dashboard admin: signed httpOnly session cookie from Telegram Login (OIDC).
// State-changing requests also need the custom header and exact Origin (CSRF).
// Sessions slide: 3 days idle, 10 days max (see adminSession.ts), and only
// work from the IP and browser they were issued to.
export async function requireAdmin(req: FastifyRequest, reply: FastifyReply) {
    const token = req.cookies[ADMIN_COOKIE];
    if (!token) throw new AppError("Unauthorized", 401, "unauthorized");

    let adminId: string, issuedMs: number, iatMs: number;
    try {
        const payload = await verifyToken(token, "admin-session");
        if (
            typeof payload.t !== "number" ||
            payload.ip !== adminClientIp(req) ||
            payload.ua !== userAgentHash(req)
        )
            throw new Error("session bound elsewhere");
        adminId = String(payload.adm);
        issuedMs = payload.t;
        iatMs = (payload.iat ?? 0) * 1000;
    } catch {
        throw new AppError("Unauthorized", 401, "unauthorized");
    }

    if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
        if (
            req.headers["x-requested-with"] !== "nar-admin" ||
            req.headers.origin !== config.ADMIN_ORIGIN
        )
            throw new AppError("CSRF check failed", 403, "csrf");
    }

    const [a] = await db
        .select()
        .from(admins)
        .where(and(eq(admins.id, adminId), eq(admins.isActive, true)))
        .limit(1);
    if (
        !a ||
        (a.sessionsValidAfter && issuedMs <= a.sessionsValidAfter.getTime())
    )
        throw new AppError("Unauthorized", 401, "unauthorized");
    req.admin = { id: a.id, telegramId: a.telegramId };
    if (Date.now() - iatMs > REFRESH_AFTER_MS)
        await issueAdminSession(req, reply, a.id, issuedMs);
}
