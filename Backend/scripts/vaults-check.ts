// loadVaults refuses a vault whose stored address no longer matches its
// derivation, for calldata and onchain checks alike.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// config.ts validates env on import: a fixed test env with a Factory and a
// stand-in Vault artifact, then load the modules.
const artifact = path.join(
    fs.mkdtempSync(path.join(os.tmpdir(), "nar-")),
    "Vault.json",
);
fs.writeFileSync(
    artifact,
    JSON.stringify({ bytecode: { object: "0x" + "60".repeat(64) } }),
);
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
    FACTORY_ADDRESS: "0x" + "fa".repeat(20),
    VAULT_ARTIFACT_PATH: artifact,
    VAULT_CREATION_CODE_HASH: "",
});
const { eq } = await import("drizzle-orm");
const { ok, setup } = await import("./lib/harness.js");
const { vaultAddressFor } = await import("../src/chain/vaultAddress.js");
const { loadVaults } = await import("../src/services/vaults.js");
const { buildDeployBatch } = await import("../src/services/safeCalldata.js");

// Fails unless the promise rejects with this AppError code.
const rejectsWith = async (p: Promise<unknown>, code: string, m: string) => {
    let got = "(no error)";
    try {
        await p;
    } catch (e) {
        got = (e as { code?: string }).code ?? String(e);
    }
    ok(got === code, `${m} (${got})`);
};

const h = await setup();
// Bob's vault gets its real derived address; Alice's keeps a wrong one.
const { address } = vaultAddressFor(h.bob.id, 0);
await h.db
    .update(h.s.vaults)
    .set({ address, isDeployed: false })
    .where(eq(h.s.vaults.id, h.vaults.bob.id));

const [bob] = await loadVaults(h.db, [h.vaults.bob.id]);
ok(bob.salt.length === 66, "matching address: loaded with its salt");
const batch = await buildDeployBatch(h.db, [h.vaults.bob.id]);
ok(batch.transactions.length === 1, "matching address: deploy calldata built");
await rejectsWith(
    loadVaults(h.db, [h.vaults.alice.id]),
    "derivation_mismatch",
    "wrong stored address: refused",
);
await rejectsWith(
    buildDeployBatch(h.db, [h.vaults.bob.id, h.vaults.alice.id]),
    "derivation_mismatch",
    "one wrong address refuses the whole batch",
);
await rejectsWith(
    loadVaults(h.db, [h.vaults.bob.id, crypto.randomUUID()]),
    "not_found",
    "unknown vault id: refused",
);

console.log("vaults ok");
process.exit(0);
