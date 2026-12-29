// The Telegram message a user gets when a settlement moves an ended lock to
// Liquid: one per user and settlement, right dates, and what each
// lock earned.
import { asc, eq } from "drizzle-orm";
import { previewSettlement, settleManual } from "../src/services/settlement.js";
import { requestRelock } from "../src/services/relocks.js";
import {
    lockWithdrawal,
    rejectWithdrawal,
    requestWithdrawal,
} from "../src/services/withdrawals.js";
import { U, day, ok, setup } from "./lib/harness.js";

const h = await setup();
const { db, s, alice, bob, admin } = h;

await h.deposit(
    "mgr",
    10_000n * U,
    [{ poolKey: "manager", bps: 10_000 }],
    0n,
    day(0),
);
await h.deposit(
    "alice",
    1_000n * U,
    [{ poolKey: "lock_1m", bps: 10_000 }],
    10_000n * U,
    day(0),
);

const texts = async (userId: string) =>
    (
        await db
            .select({ text: s.notificationOutbox.text })
            .from(s.notificationOutbox)
            .where(eq(s.notificationOutbox.userId, userId))
            .orderBy(asc(s.notificationOutbox.createdAt))
    ).map((x) => x.text);
const settle = async (change: bigint, d: number) =>
    settleManual(db, {
        adminId: admin.id,
        reportedTotalUsd: (await h.totalNav()) + change,
        confirmLargeMove: true,
        now: day(d),
    });
const usd = (micro: bigint) => {
    const c = (micro / 10_000n).toString().padStart(3, "0");
    return `${c.slice(0, -2)}.${c.slice(-2)}`;
};
const valueOf = async (lotId: string) => {
    // The pool holds only this lot, so its value is the pool's.
    const lot = (await h.openLots(alice.id)).find((l) => l.id === lotId)!;
    const [p] = await db
        .select({ a: s.poolStates.totalAssetsUsd })
        .from(s.poolStates)
        .innerJoin(s.pools, eq(s.pools.id, s.poolStates.poolId))
        .where(eq(s.pools.key, lot.key));
    return BigInt(p.a);
};

await settle(100n * U, 20);
ok((await texts(alice.id)).length === 0, "no message while the lock runs");

await previewSettlement(db, {
    adminId: admin.id,
    reportedTotalUsd: await h.totalNav(),
    now: day(31),
});
ok((await texts(alice.id)).length === 0, "a preview sends no message");

await settle(50n * U, 31);
const first = await texts(alice.id);
const liquid = (await h.openLots(alice.id))[0];
const v1 = await valueOf(liquid.id);
ok(liquid.key === "liquid" && v1 > 1_000n * U, "lock moved to Liquid");
ok(
    first.length === 1 &&
        first[0] ===
            `Your 1-month lock has ended. ${usd(v1)} USD is now in Liquid.\n\n` +
                `It was locked from 1 Jan 2026 to 1 Feb 2026 and earned ${usd(v1 - 1_000n * U)} USD.\n\n` +
                "You can relock it in the app.",
    "message has the value, dates and earnings",
);
await settle(0n, 32);
ok((await texts(alice.id)).length === 1, "the next settlement does not repeat");

// Relocked: only this lock's earnings, not the first one's too.
await requestRelock(db, {
    userId: alice.id,
    items: [{ lotId: liquid.id, targetPoolKey: "lock_2m", max: true }],
    now: day(33),
});
await settle(0n, 34);
const lock2 = (await h.openLots(alice.id))[0];
const v2 = await valueOf(lock2.id);
ok(lock2.key === "lock_2m" && v2 > lock2.principal, "relocked with its gain");
// Part of it moves on to 3 months early; its value still counts for this lock.
await requestRelock(db, {
    userId: alice.id,
    items: [{ lotId: lock2.id, targetPoolKey: "lock_3m", amountUsd: 400n * U }],
    now: day(35),
});
await settle(0n, 36);
await settle(100n * U, 95);
const second = await texts(alice.id);
const back = (await h.openLots(alice.id)).find((l) => l.key === "liquid")!;
const v3 = await valueOf(back.id);
const [moved] = await db
    .select({ usd: s.relockItems.appliedUsd })
    .from(s.relockItems)
    .where(eq(s.relockItems.sourceLotId, lock2.id));
ok(
    second.length === 2 &&
        second[1].includes("Your 2-month lock") &&
        second[1].includes(
            `from 4 Feb 2026 to 4 Apr 2026 and earned ${usd(v3 + BigInt(moved.usd!) - v2)} USD`,
        ),
    "a relocked lot reports only this lock's earnings",
);

// A loss is said plainly.
await h.deposit(
    "bob",
    1_000n * U,
    [{ poolKey: "lock_1m", bps: 10_000 }],
    await h.totalNav(),
    day(96),
);
await settle(-12_000n * U, 130);
const [loss] = await texts(bob.id);
ok(/ and lost \d+\.\d\d USD\./.test(loss), "a loss is reported as a loss");

await h.checkInvariants("lock ended");

// Half of a lock is withdrawn early. Its gain still counts, and money returned
// by a rejection after the lock ended sends no second message.
for (const relocked of [false, true]) {
    const h = await setup();
    const { db, s, alice, admin } = h;
    const label = relocked ? "relocked" : "deposited";
    const settle = async (change: bigint, d: number) =>
        settleManual(db, {
            adminId: admin.id,
            reportedTotalUsd: (await h.totalNav()) + change,
            confirmLargeMove: true,
            now: day(d),
        });
    await h.deposit(
        "mgr",
        10_000n * U,
        [{ poolKey: "manager", bps: 10_000 }],
        0n,
        day(0),
    );
    await h.deposit(
        "alice",
        1_000n * U,
        [{ poolKey: relocked ? "liquid" : "lock_1m", bps: 10_000 }],
        10_000n * U,
        day(0),
    );
    if (relocked) {
        await requestRelock(db, {
            userId: alice.id,
            items: [
                {
                    lotId: (await h.openLots(alice.id))[0].id,
                    targetPoolKey: "lock_1m",
                    max: true,
                },
            ],
            now: day(0),
        });
        await settle(0n, 0);
    }
    await settle(100n * U, 28);
    const [lot] = await h.openLots(alice.id);
    const w = await requestWithdrawal(db, {
        userId: alice.id,
        assetId: h.usdc.id,
        destinationAddress: "0x" + "1".repeat(40),
        amountUsd: 500n * U,
        lockSelections: [{ lotId: lot.id, grossUsd: 500n * U }],
        now: day(28),
    });
    await lockWithdrawal(db, {
        withdrawalId: w.withdrawalId,
        adminId: admin.id,
        reportedTotalUsd: await h.totalNav(),
        now: day(28),
    });
    await settle(0n, 32);
    const messages = async () =>
        (
            await db
                .select({ text: s.notificationOutbox.text })
                .from(s.notificationOutbox)
                .where(eq(s.notificationOutbox.userId, alice.id))
        ).map((x) => x.text);
    const [m] = await messages();
    const left = BigInt(
        m.match(/ended\. (\d+\.\d\d) USD/)![1].replace(".", ""),
    );
    const earned = BigInt(
        m.match(/earned (\d+\.\d\d) USD/)![1].replace(".", ""),
    );
    const diff = left + 50_000n - 100_000n - earned;
    ok(
        earned > 0n && diff >= -1n && diff <= 1n,
        `${label}: gain on the withdrawn half counts`,
    );
    await rejectWithdrawal(db, {
        withdrawalId: w.withdrawalId,
        adminId: admin.id,
        reason: "x",
        now: day(33),
    });
    await settle(0n, 34);
    const open = await h.openLots(alice.id);
    ok(
        open.every((l) => l.key === "liquid") &&
            (await messages()).length === 1,
        `${label}: returned money moves without a second message`,
    );
    const principal = open.reduce((t, l) => t + l.principal, 0n);
    ok(
        principal <= 1_010n * U,
        `${label}: returned money does not count principal twice`,
    );
    await h.checkInvariants(label);
}

// Several locks of one user in one settlement: one message, other users apart.
// Bob's lock earned nothing.
{
    const h = await setup();
    const { db, s, alice, bob, admin } = h;
    await h.deposit(
        "mgr",
        10_000n * U,
        [{ poolKey: "manager", bps: 10_000 }],
        0n,
        day(0),
    );
    const lock = async (who: "alice" | "bob", d: number) =>
        h.deposit(
            who,
            1_000n * U,
            [{ poolKey: "lock_1m", bps: 10_000 }],
            await h.totalNav(),
            day(d),
        );
    await lock("alice", 0);
    await lock("alice", 1);
    await lock("bob", 2);
    await settleManual(db, {
        adminId: admin.id,
        reportedTotalUsd: await h.totalNav(),
        now: day(40),
    });
    const all = await db.select().from(s.notificationOutbox);
    const of = (id: string) =>
        all.filter((x) => x.userId === id).map((x) => x.text);
    ok(
        all.length === 2 && of(alice.id).length === 1,
        "two locks of one user give one message",
    );
    const lines = of(alice.id)[0].split("\n");
    ok(
        lines[0].startsWith("2 of your locks have ended. ") &&
            lines[2].startsWith("• 1-month lock, 1 Jan 2026 to 1 Feb 2026: ") &&
            lines[3].startsWith("• 1-month lock, 2 Jan 2026 to 2 Feb 2026: "),
        "the message lists both locks, oldest first",
    );
    ok(
        of(bob.id)[0].includes(" and earned 0.00 USD."),
        "a lock without earnings says 0.00",
    );
}
console.log("lock ended ok");
process.exit(0);
