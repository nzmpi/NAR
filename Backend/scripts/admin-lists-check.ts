// Admin lists: transfers name the vault's user, audit rows name the admin.
import { adminListAudit, adminListTransfers } from "../src/services/queries.js";
import { U, ok, recordTransfer, setup } from "./lib/harness.js";

const h = await setup();
const t = await recordTransfer(h.db, {
    vaultId: h.vaults.mgr.id,
    assetId: h.usdc.id,
    txHash: h.hash(),
    logIndex: 0,
    amount: 5n * U,
});
const [row, ...rest] = await adminListTransfers(h.db, true);
ok(rest.length === 0 && row.id === t.id, "transfer keeps its own id");
ok(
    row.chainId === h.chain.id && row.amount === t.amount,
    "transfer keeps its own fields",
);
ok(
    row.userId === h.mgr.id &&
        row.telegramId === "1" &&
        row.username === "mgr" &&
        row.vaultAddress === "0xm",
    "transfer has its user and vault",
);

const [noUser] = await h.db
    .insert(h.s.admins)
    .values({ telegramId: "999" })
    .returning();
for (const adminId of [h.admin.id, noUser.id])
    await h.db
        .insert(h.s.auditLogs)
        .values({ adminId, action: "chain.created", entityType: "chain" });
const names = new Map(
    (await adminListAudit(h.db)).map((r) => [
        r.adminTelegramId,
        r.adminUsername,
    ]),
);
ok(names.get("1") === "mgr", "audit row has the admin's username");
ok(
    names.has("999") && names.get("999") === null,
    "audit keeps rows of an admin with no users row",
);
console.log("admin lists ok");
process.exit(0);
