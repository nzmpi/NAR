// #67: the payout is fixed at lock (after a settlement), so what the admin
// sends always matches the record. One fresh database per scenario.
import { eq } from "drizzle-orm";
import { lockWithdrawalLot } from "../src/accounting/withdraw.js";
import { SHARES_PER_MICRO } from "../src/accounting/fixed.js";
import { adminPools, getPortfolio } from "../src/services/queries.js";
import { settleManual } from "../src/services/settlement.js";
import {
    cancelWithdrawal,
    confirmWithdrawal,
    lockWithdrawal,
    markWithdrawalPaid,
    rejectWithdrawal,
    requestWithdrawal,
} from "../src/services/withdrawals.js";
import { U, day, ok, rejects, setup } from "./lib/harness.js";

const DEST = "0x" + "ab".repeat(20);
const near = (a: bigint, b: bigint, tol = 2n) => a - b <= tol && b - a <= tol;

// Manager 10,000; Alice 1,000 liquid. NAV 11,000.
async function fresh() {
    const h = await setup();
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
        [{ poolKey: "liquid", bps: 10_000 }],
        10_000n * U,
        day(0),
    );
    const request = (amountUsd: bigint, withdrawAll = false) =>
        requestWithdrawal(h.db, {
            userId: h.alice.id,
            assetId: h.usdc.id,
            destinationAddress: DEST,
            amountUsd,
            withdrawAll,
            now: day(1),
        });
    const lock = (id: string, reportedTotalUsd: bigint) =>
        lockWithdrawal(h.db, {
            withdrawalId: id,
            adminId: h.admin.id,
            reportedTotalUsd,
            now: day(2),
        });
    const paid = (id: string) =>
        markWithdrawalPaid(h.db, {
            withdrawalId: id,
            adminId: h.admin.id,
            txHash: h.hash(),
        });
    const row = async (id: string) =>
        (
            await h.db
                .select()
                .from(h.s.withdrawals)
                .where(eq(h.s.withdrawals.id, id))
        )[0];
    const aliceValue = async () =>
        (await getPortfolio(h.db, h.alice.id)).totalBalanceUsd;
    return { h, request, lock, paid, row, aliceValue };
}

// Loss of 0.5%: more shares taken, same net, no confirmation.
{
    const t = await fresh();
    const w = await t.request(500n * U);
    const r = await t.lock(w.withdrawalId, 10_945n * U);
    ok(!r.awaitingUser, "loss <= 1%: no confirmation needed");
    ok(r.netUsd === 500n * U, "loss <= 1%: asked net still paid");
    ok(near(await t.aliceValue(), 495n * U), "loss <= 1%: extra shares taken");
    ok(
        (await t.h.totalNav()) === 10_945n * U - 500n * U,
        "loss <= 1%: NAV drops by the net at lock",
    );
    await t.paid(w.withdrawalId);
    await t.h.checkInvariants("loss <= 1%");
}

// Loss of 2% covered by free shares: same net, no confirmation.
{
    const t = await fresh();
    const w = await t.request(500n * U);
    const r = await t.lock(w.withdrawalId, 10_780n * U);
    ok(!r.awaitingUser, "covered 2% loss: no confirmation");
    ok(r.netUsd === 500n * U, "covered 2% loss: asked net paid");
    ok(r.usedMoreShares, "covered 2% loss: user told more shares were used");
    await t.paid(w.withdrawalId);
    await t.h.checkInvariants("covered loss");
}

// Payout 2% short (no free shares): waits; confirm lets the admin pay.
{
    const t = await fresh();
    const w = await t.request(1_000n * U);
    const r = await t.lock(w.withdrawalId, 10_780n * U);
    ok(r.awaitingUser, "payout > 1% short: waits for the user");
    ok(near(r.netUsd, 980n * U), "payout > 1% short: new net 980");
    ok(
        (await t.row(w.withdrawalId)).requestedNetUsd ===
            (1_000n * U).toString(),
        "payout > 1% short: the asked net is kept for the user to compare",
    );
    await rejects(
        t.paid(w.withdrawalId),
        "cannot mark paid before the user confirms",
    );
    await confirmWithdrawal(t.h.db, {
        withdrawalId: w.withdrawalId,
        userId: t.h.alice.id,
    });
    await t.paid(w.withdrawalId);
    ok((await t.row(w.withdrawalId)).status === "paid", "confirmed then paid");
    await t.h.checkInvariants("short confirm");
}

// Payout 2% short: the user declines; the locked funds go back to the lot.
{
    const t = await fresh();
    const w = await t.request(1_000n * U);
    await t.lock(w.withdrawalId, 10_780n * U);
    await cancelWithdrawal(t.h.db, {
        withdrawalId: w.withdrawalId,
        userId: t.h.alice.id,
    });
    ok(
        (await t.row(w.withdrawalId)).status === "cancelled",
        "user declines -> cancelled",
    );
    ok(near(await t.aliceValue(), 980n * U), "decline returns the value");
    ok(
        (await t.h.totalNav()) === 10_780n * U,
        "decline restores the fund total",
    );
    await t.h.checkInvariants("short decline");
}

// Loss with no free shares left: the payout shrinks.
{
    const t = await fresh();
    const w = await t.request(1_000n * U);
    const r = await t.lock(w.withdrawalId, 10_945n * U);
    ok(!r.awaitingUser, "shrink 0.5%: no confirmation");
    ok(near(r.netUsd, 995n * U), "too few free shares: payout shrinks");
    ok(near(await t.aliceValue(), 0n), "everything was taken");
    await t.h.checkInvariants("shrink");
}

// Gain: the asked amount is paid; unused shares stay in the lot. Mark paid
// never changes the amounts fixed at lock.
{
    const t = await fresh();
    const w = await t.request(500n * U);
    const r = await t.lock(w.withdrawalId, 11_110n * U);
    ok(r.netUsd === 500n * U, "gain: asked amount paid");
    ok(
        (await t.aliceValue()) > 500n * U,
        "gain: unused shares stay in the lot",
    );
    const before = await t.row(w.withdrawalId);
    await t.paid(w.withdrawalId);
    const after = await t.row(w.withdrawalId);
    ok(
        before.grossAmountUsd === after.grossAmountUsd &&
            before.netPayoutUsd === after.netPayoutUsd &&
            before.payoutAmount === after.payoutAmount &&
            before.earlyFeeUsd === after.earlyFeeUsd,
        "mark paid never changes the recorded amounts",
    );
    await t.h.checkInvariants("gain");
}

// Gain with withdraw-all: the payout grows by the gain.
{
    const t = await fresh();
    const w = await t.request(1_000n * U, true);
    const r = await t.lock(w.withdrawalId, 11_110n * U);
    ok(r.netUsd > 1_000n * U, "withdraw-all: payout grows by the gain");
    ok(
        r.netUsd !== r.quotedNetUsd,
        "withdraw-all: user is told (terms changed)",
    );
    ok(near(await t.aliceValue(), 0n), "withdraw-all: nothing left");
    await t.h.checkInvariants("withdraw-all");
}

// Admin rejects after lock: the funds go back; no double lock.
{
    const t = await fresh();
    const w = await t.request(500n * U);
    await t.lock(w.withdrawalId, 10_945n * U);
    await rejects(t.lock(w.withdrawalId, 10_945n * U), "cannot lock twice");
    await rejects(
        cancelWithdrawal(t.h.db, {
            withdrawalId: w.withdrawalId,
            userId: t.h.alice.id,
        }),
        "locked (no new terms): user cannot cancel",
    );
    // The admin's list was from before the lock: no paid-twice warning was shown.
    const reject = (locked?: boolean) =>
        rejectWithdrawal(t.h.db, {
            withdrawalId: w.withdrawalId,
            adminId: t.h.admin.id,
            reason: "test",
            locked,
        });
    const e = await reject(false).catch((x) => x);
    ok(e?.code === "locked", "reject seen as unlocked: refused after a lock");
    ok(
        (await t.row(w.withdrawalId)).status === "pending",
        "refused reject changes nothing",
    );
    await reject(true);
    ok(near(await t.aliceValue(), 995n * U), "reject after lock returns value");
    ok(
        (await t.h.totalNav()) === 10_945n * U,
        "reject after lock restores the fund total",
    );
    await t.h.checkInvariants("reject after lock");
}

// Early fee is 10% of the gross actually taken when the payout shrinks.
{
    const shares = 1_000n * U * SHARES_PER_MICRO;
    const f = lockWithdrawalLot(
        { assets: 990n * U, shares },
        shares,
        0n,
        1_000n * U,
        true,
        false,
    );
    ok(
        f.grossUsd === 990n * U &&
            f.feeUsd === 99n * U &&
            f.netUsd === 891n * U,
        "shrunk early withdrawal: fee is 10% of the new gross",
    );
}

// One payout transaction pays one withdrawal.
{
    const t = await fresh();
    const a = await t.request(100n * U);
    const b = await t.request(100n * U);
    await t.lock(a.withdrawalId, 11_000n * U);
    await t.lock(b.withdrawalId, 10_900n * U);
    const hash = t.h.hash();
    const pay = (id: string, txHash: string) =>
        markWithdrawalPaid(t.h.db, {
            withdrawalId: id,
            adminId: t.h.admin.id,
            txHash,
        });
    await pay(a.withdrawalId, hash);
    await rejects(
        pay(b.withdrawalId, hash),
        "a payout tx hash cannot be reused",
    );
    await rejects(
        pay(b.withdrawalId, hash.toUpperCase().replace("0X", "0x")),
        "reuse is caught in any letter case",
    );
    ok(
        (await t.row(b.withdrawalId)).status === "pending",
        "second stays pending",
    );
}

// A partial withdrawal takes its part of the lot's yearly cap when it is
// locked; a rejected lock gives the shares and their cap back.
{
    const cap = async (t: Awaited<ReturnType<typeof fresh>>) => {
        const [lot] = await t.h.db
            .select()
            .from(t.h.s.positionLots)
            .where(eq(t.h.s.positionLots.userId, t.h.alice.id));
        return [BigInt(lot.capBaseUsd!), BigInt(lot.capUsedUsd)];
    };
    const locked = async (amount: bigint) => {
        const t = await fresh();
        const w = await t.request(amount);
        await t.lock(w.withdrawalId, 11_010n * U); // some cap is used
        return { t, id: w.withdrawalId };
    };
    const reject = ({ t, id }: Awaited<ReturnType<typeof locked>>) =>
        rejectWithdrawal(t.h.db, {
            withdrawalId: id,
            adminId: t.h.admin.id,
            reason: "test",
        });

    const a = await locked(500n * U);
    const [base, used] = await cap(a.t);
    ok(near(base, 500n * U, U), "locked: cap base shrinks with the shares");
    ok(used > 0n, "locked: the used cap is split too");
    await a.t.paid(a.id);
    ok((await cap(a.t))[0] === base, "paid: the cap does not change again");

    const b = await locked(500n * U);
    await reject(b);
    const [base2, used2] = await cap(b.t);
    ok(base2 === 1_000n * U, "rejected after lock: whole cap base is back");
    ok(near(used2, 2n * used, 10_000n), "rejected: the used cap is back too");

    const c = await locked(1_000n * U);
    await reject(c);
    ok(
        (await cap(c.t))[0] === 1_000n * U,
        "rejected full withdrawal: whole cap base is back",
    );
}

// A settlement between lock and paid must not give the remainder the whole
// lot's cap: the order of "mark paid" and a settlement makes no difference.
{
    const run = async (paidFirst: boolean) => {
        const t = await fresh();
        const w = await t.request(900n * U);
        await t.lock(w.withdrawalId, 11_000n * U);
        const settle = () =>
            settleManual(t.h.db, {
                adminId: t.h.admin.id,
                reportedTotalUsd: 10_600n * U,
                now: day(3),
            });
        if (paidFirst) await t.paid(w.withdrawalId);
        await settle();
        if (!paidFirst) await t.paid(w.withdrawalId);
        return t.aliceValue();
    };
    ok(
        (await run(true)) === (await run(false)),
        "yield is the same whether paid before or after a settlement",
    );
}

// With part of a lot reserved and a loss since, the amounts the app shows as
// available are still exactly what a new withdrawal accepts.
{
    const h = await setup();
    await h.deposit(
        "mgr",
        1_000n * U,
        [{ poolKey: "manager", bps: 10_000 }],
        0n,
        day(0),
    );
    await h.deposit(
        "alice",
        1_000n * U,
        [
            { poolKey: "liquid", bps: 5_000 },
            { poolKey: "lock_2m", bps: 5_000 },
        ],
        1_000n * U,
        day(1),
    );
    const ask = (amountUsd: bigint, lockSelections?: any[]) =>
        requestWithdrawal(h.db, {
            userId: h.alice.id,
            assetId: h.usdc.id,
            destinationAddress: DEST,
            amountUsd,
            lockSelections,
            now: day(4),
        });
    await ask(123n * U);
    await settleManual(h.db, {
        adminId: h.admin.id,
        reportedTotalUsd: 1_998_666_667n,
        now: day(3),
    });
    const { lots } = await getPortfolio(h.db, h.alice.id);
    const of = (pool: string) => lots.find((l) => l.pool === pool)!;
    const liquid = of("liquid").valueUsd - of("liquid").reservedUsd;
    await ask(600n * U, [
        { lotId: of("lock_2m").lotId, grossUsd: 600n * U - liquid },
    ]);
    ok(true, "available amounts add up after a loss with shares reserved");
}

// Manager funds stay out of the owner's own performance, also when a locked
// withdrawal that used them is rejected.
{
    const t = await fresh();
    const w = await requestWithdrawal(t.h.db, {
        userId: t.h.mgr.id,
        assetId: t.h.usdc.id,
        destinationAddress: DEST,
        amountUsd: 600n * U,
        now: day(1),
    });
    await t.lock(w.withdrawalId, 11_000n * U);
    const pools = await adminPools(t.h.db);
    ok(
        pools.unpaidPayoutsUsd === (600n * U).toString(),
        "a locked, unpaid payout is reported as in transit",
    );
    await rejectWithdrawal(t.h.db, {
        withdrawalId: w.withdrawalId,
        adminId: t.h.admin.id,
        reason: "test",
    });
    const flows = await t.h.db
        .select()
        .from(t.h.s.userFlows)
        .where(eq(t.h.s.userFlows.userId, t.h.mgr.id));
    ok(flows.length === 0, "manager funds are never a user flow");
    ok(
        (await adminPools(t.h.db)).unpaidPayoutsUsd === "0",
        "a rejected payout is no longer in transit",
    );
}

// A lock that matured between request and lock pays no early fee.
{
    const h = await setup();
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
    const [lot] = await h.db
        .select()
        .from(h.s.positionLots)
        .where(eq(h.s.positionLots.userId, h.alice.id));
    const w = await requestWithdrawal(h.db, {
        userId: h.alice.id,
        assetId: h.usdc.id,
        destinationAddress: DEST,
        amountUsd: 500n * U,
        lockSelections: [{ lotId: lot.id, grossUsd: 500n * U }],
        now: day(29),
    });
    ok(w.feeUsd === 50n * U, "active lock at request: fee quoted");
    const r = await lockWithdrawal(h.db, {
        withdrawalId: w.withdrawalId,
        adminId: h.admin.id,
        reportedTotalUsd: 11_000n * U,
        now: day(40),
    });
    ok(
        r.feeUsd === 0n && r.netUsd === 500n * U,
        "matured before lock: no early fee",
    );
    await h.checkInvariants("matured before lock");
}

console.log("withdrawal lock ok");
process.exit(0);
