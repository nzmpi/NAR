// An admin's total entered against an outdated recorded total is refused, in
// every action that settles. Without lastTotalUsd (older Admin) nothing changes.
import { eq } from "drizzle-orm";
import { AppError } from "../src/errors.js";
import { activateDeposit } from "../src/services/depositIntents.js";
import { previewSettlement, settleManual } from "../src/services/settlement.js";
import {
    lockWithdrawal,
    requestWithdrawal,
} from "../src/services/withdrawals.js";
import { U, day, ok, setup } from "./lib/harness.js";

const h = await setup();
const { db, s, alice, admin } = h;
const all = (poolKey: string) => [{ poolKey, bps: 10_000 }];
await h.deposit("mgr", 10_000n * U, all("manager"), 0n, day(0));

// The admin saw 10,000; this deposit makes the recorded total 11,000.
const seen = 10_000n * U;
await h.deposit("alice", 1_000n * U, all("liquid"), seen, day(0));
const now = 11_000n * U;

const base = { adminId: admin.id, reportedTotalUsd: seen, now: day(1) };
const settlements = async () => (await db.select().from(s.settlements)).length;
const stale = async (p: Promise<unknown>, m: string) => {
    const before = await settlements();
    const e = await p.then(
        () => null,
        (x) => x,
    );
    ok(e instanceof AppError && e.code === "stale_total", m);
    ok((await settlements()) === before, `${m}: nothing recorded`);
};

await stale(
    previewSettlement(db, { ...base, lastTotalUsd: seen }),
    "stale preview refused",
);
await stale(
    settleManual(db, { ...base, lastTotalUsd: seen, confirmLargeMove: true }),
    "stale settlement refused, even with the large-change confirmation",
);

const { withdrawalId } = await requestWithdrawal(db, {
    userId: alice.id,
    assetId: h.usdc.id,
    destinationAddress: "0x" + "ab".repeat(20),
    amountUsd: 100n * U,
    now: day(1),
});
await stale(
    lockWithdrawal(db, { ...base, withdrawalId, lastTotalUsd: seen }),
    "stale lock refused",
);
await lockWithdrawal(db, {
    ...base,
    withdrawalId,
    reportedTotalUsd: now,
    lastTotalUsd: now,
});
ok((await h.totalNav()) === now - 100n * U, "current total locks");

// The lock lowered the recorded total, so a total from before it is stale too.
const intentId = await h.deposit(
    "bob",
    500n * U,
    all("liquid"),
    now - 100n * U,
    day(2),
);
await db
    .update(s.depositIntents)
    .set({ status: "ready_to_activate" })
    .where(eq(s.depositIntents.id, intentId));
await stale(
    activateDeposit(db, {
        ...base,
        intentId,
        lastTotalUsd: now,
        now: day(3),
    }),
    "stale activation refused",
);

await settleManual(db, { ...base, reportedTotalUsd: now, now: day(3) });
ok((await h.totalNav()) === now, "no lastTotalUsd: settles as before");
await h.checkInvariants("stale total");
console.log("stale total checks passed");
