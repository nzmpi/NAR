// Behind Caddy (and Vercel for /admin) each visitor has their own rate limit.
const SECRET = "p".repeat(32);
Object.assign(process.env, {
    APP_ENV: "test",
    DATABASE_URL: "postgres://x:x@127.0.0.1:1/x",
    OWNER_TELEGRAM_ID: "1",
    BOT_TOKEN: "1:test",
    TELEGRAM_CLIENT_SECRET: "test",
    ADMIN_ORIGIN: "https://admin.test",
    ADMIN_CALLBACK_URL: "https://admin.test/admin/auth/callback",
    SESSION_SECRET: "s".repeat(32),
    BOT_MODE: "off",
    ADMIN_PROXY_SECRET: SECRET,
    TRUST_PROXY_HOPS: "1",
    RATE_LIMIT_PER_MINUTE: "3",
});
const { ok } = await import("./lib/harness.js");
const { buildApp } = await import("../src/app.js");
const app = await buildApp();
app.log.level = "silent";

const CADDY = "172.18.0.3";
const get = async (
    url: string,
    headers: Record<string, string>,
    remoteAddress = CADDY,
) => (await app.inject({ url, headers, remoteAddress })).statusCode;
// Last status of `n` calls to a route that answers 401 without the database.
const user = async (n: number, xff: string, from?: string) => {
    let code = 0;
    for (let i = 0; i < n; i++)
        code = await get("/me/access", { "x-forwarded-for": xff }, from);
    return code;
};

ok((await user(3, "203.0.113.1")) === 401, "first visitor: under the limit");
ok((await user(1, "203.0.113.1")) === 429, "first visitor: over the limit");
ok((await user(1, "203.0.113.2")) === 401, "second visitor is not affected");

await user(3, "203.0.113.10", "198.51.100.9");
ok(
    (await user(1, "203.0.113.11", "198.51.100.9")) === 429,
    "a public address cannot pick its own IP",
);

const admin = async (n: number, ip: string, secret = SECRET) => {
    let code = 0;
    for (let i = 0; i < n; i++)
        code = await get("/admin/auth/login", {
            "x-forwarded-for": "198.51.100.1", // Vercel
            "x-nar-proxy-secret": secret,
            "x-nar-client-ip": ip,
        });
    return code;
};
ok((await admin(10, "203.0.113.1")) === 302, "admin login: under the limit");
ok((await admin(1, "203.0.113.1")) === 429, "admin login: over the limit");
ok((await admin(1, "203.0.113.2")) === 302, "another admin can still log in");

console.log("rate limit ok");
process.exit(0);
