import { and, desc, eq, inArray, isNull, lte, sql } from "drizzle-orm";
import {
    auditLogs,
    positionBonuses,
    positionLots,
    settlementAllocations,
    settlements,
} from "../db/schema.js";
import {
    capAllowanceUsd,
    settle,
    type BonusRequest,
    type PoolBonusRequest,
    type LotInput,
    type SettleResult,
} from "../accounting/settle.js";
import { applyMaturity } from "../accounting/actions.js";
import {
    APY_BPS,
    LOCK_KEYS,
    clonePools,
    totalAssets,
    valueOfShares,
    type PoolKey,
    type Pools,
} from "../accounting/pools.js";
import { AppError } from "../errors.js";
import { postLedger, type LedgerLine } from "./ledger.js";
import { loadPoolsForUpdate, savePools, type PoolIds } from "./poolStore.js";
import { fromSeconds, toSeconds } from "./time.js";
import type { Database, Tx } from "./types.js";
import { notifyLocksEnded, type EndedLock } from "./lockEnded.js";
import { applyPendingRelocks } from "./relocks.js";
import { snapshotBalances } from "./history.js";

export interface SettleOptions {
    adminId: string | null;
    // Operator-entered current total USD value of ALL managed funds
    // (all five pools incl. manager and accumulated fees), in micro-USD.
    reportedTotalUsd: bigint;
    bonuses?: { lotId: string; amountUsd: bigint }[];
    // One-time bonus to every position in a user pool (raises its price).
    poolBonuses?: PoolBonusRequest[];
    note?: string;
    kind?: "manual" | "pre_action";
    // Required when the reported total moves NAV by more than LARGE_MOVE_BPS.
    confirmLargeMove?: boolean;
    // The recorded total the admin saw when entering theirs. If another action
    // changed it since, the entered one would book a false profit or loss.
    lastTotalUsd?: bigint;
    now?: Date; // server time; injectable for tests only
}

// A typo in the reported total cannot be undone: a too-low total takes a loss
// from user pools, and the recovery above fixed APY goes to the manager pool.
export const LARGE_MOVE_BPS = 1_000n; // 10%, same as the dashboard warning
const YEAR_MS = 365 * 86_400_000;

export interface SettleOutcome {
    settlementId: string;
    pnlUsd: bigint;
    pools: Pools; // final state (after maturity conversions), already saved
    ids: PoolIds;
    now: Date;
    convertedLots: string[];
    // What the review screen shows (see previewSettlement).
    before: Pools;
    intervalStart: Date;
    settled: SettleResult; // P&L split, before maturities and relocks
    cappedLots: number; // lots whose yield was cut by their yearly cap
    lotsCredited: number;
    relocks: { applied: number; failed: number };
}

// Runs inside the caller's transaction. Locks all pool rows, settles at
// server time, converts matured lots to liquid, saves pools, posts ledger.
export async function settleInTx(
    tx: Tx,
    o: SettleOptions,
): Promise<SettleOutcome> {
    const now = o.now ?? new Date();
    const { pools: before, ids } = await loadPoolsForUpdate(tx);
    const keyById = new Map(
        Object.entries(ids).map(([k, id]) => [id, k as PoolKey]),
    );

    // Interval start: last settlement, else earliest lot, else now.
    const [last] = await tx
        .select({ settledAt: settlements.settledAt })
        .from(settlements)
        .orderBy(desc(settlements.settledAt))
        .limit(1);
    let intervalStart = now;
    if (last) {
        intervalStart = last.settledAt;
    } else {
        const [first] = await tx
            .select({ openedAt: positionLots.openedAt })
            .from(positionLots)
            .orderBy(positionLots.openedAt)
            .limit(1);
        if (first) intervalStart = first.openedAt;
    }
    if (now.getTime() < intervalStart.getTime())
        throw new AppError("Settlement cannot be backdated", 409, "backdated");

    const prevTotal = totalAssets(before);
    if (o.lastTotalUsd !== undefined && o.lastTotalUsd !== prevTotal)
        throw new AppError(
            "The recorded total has changed since you entered yours. Check your number, then try again.",
            409,
            "stale_total",
        );
    const move = o.reportedTotalUsd - prevTotal;
    if (
        !o.confirmLargeMove &&
        prevTotal > 0n &&
        (move < 0n ? -move : move) * 10_000n > prevTotal * LARGE_MOVE_BPS
    )
        throw new AppError(
            "The reported total changes managed funds by more than 10%. Check it, then run a manual settlement with the large-change confirmation first.",
            409,
            "large_move",
        );

    // Lots that have matured but are still in lock pools. Lots with a pending
    // withdrawal reservation stay put until it is resolved; they are treated
    // as liquid (matured) from the interval start once released.
    const lockPoolIds = LOCK_KEYS.map((k) => ids[k]);
    const maturedAll = await tx
        .select()
        .from(positionLots)
        .where(
            and(
                inArray(positionLots.poolId, lockPoolIds),
                isNull(positionLots.closedAt),
                lte(positionLots.maturesAt, now),
            ),
        )
        .orderBy(positionLots.id);
    const matured = maturedAll.filter((l) => BigInt(l.reservedShares) === 0n);
    const t0 = toSeconds(intervalStart);
    const t1 = toSeconds(now);

    // Every open user lot with its cap state. A lot-year starts at openedAt
    // (maturity and relock lots inherit it from their parent); at each
    // anniversary the base resets to the lot's value. The cap opens daily
    // within the year, with unused cap carried over (capAllowanceUsd).
    // shortcut: the anniversary is applied at the first settlement after it,
    // fine while settlements are frequent.
    const userLots = await tx
        .select()
        .from(positionLots)
        .where(
            and(
                inArray(
                    positionLots.poolId,
                    (["liquid", ...LOCK_KEYS] as const).map((k) => ids[k]),
                ),
                isNull(positionLots.closedAt),
            ),
        )
        .orderBy(positionLots.id)
        .for("update");
    const capState = new Map<
        string,
        { yearStart: Date; base: bigint; used: bigint }
    >();
    const lotInputs: LotInput[] = [];
    for (const l of userLots) {
        const key = keyById.get(l.poolId) as LotInput["poolKey"];
        const value = valueOfShares(before[key], BigInt(l.shares));
        let yearStart = l.capYearStart ?? l.openedAt;
        let base = l.capBaseUsd === null ? value : BigInt(l.capBaseUsd);
        let used = BigInt(l.capUsedUsd);
        while (now.getTime() >= yearStart.getTime() + YEAR_MS) {
            yearStart = new Date(yearStart.getTime() + YEAR_MS);
            base = value;
            used = 0n;
        }
        capState.set(l.id, { yearStart, base, used });
        // A lock that matured inside the interval earns its tier rate until
        // maturity and the liquid rate after it.
        let apyBps = APY_BPS[key];
        if (key !== "liquid" && l.maturesAt && t1 > t0) {
            let m = toSeconds(l.maturesAt);
            if (m < t0) m = t0;
            if (m < t1)
                apyBps = Number(
                    (BigInt(APY_BPS[key]) * (m - t0) +
                        BigInt(APY_BPS.liquid) * (t1 - m)) /
                        (t1 - t0),
                );
        }
        lotInputs.push({
            lotId: l.id,
            poolKey: key,
            shares: BigInt(l.shares),
            apyBps,
            capLeftUsd:
                capAllowanceUsd(base, APY_BPS[key], t1 - toSeconds(yearStart)) -
                used,
        });
    }

    // Bonus requests -> pool keys from the lots.
    const bonusReqs: BonusRequest[] = [];
    const bonusLots = o.bonuses?.length
        ? await tx
              .select()
              .from(positionLots)
              .where(
                  inArray(
                      positionLots.id,
                      o.bonuses.map((b) => b.lotId),
                  ),
              )
        : [];
    if ((o.bonuses?.length || o.poolBonuses?.length) && !o.adminId)
        throw new AppError(
            "Bonuses require an administrator",
            403,
            "forbidden",
        );
    for (const b of o.bonuses ?? []) {
        const lot = bonusLots.find((l) => l.id === b.lotId);
        if (!lot || lot.closedAt)
            throw new AppError(
                "Bonus lot not found or closed",
                404,
                "lot_not_found",
            );
        const key = keyById.get(lot.poolId)!;
        if (key === "manager")
            throw new AppError(
                "Bonus lot cannot be in the manager pool",
                400,
                "bad_bonus",
            );
        bonusReqs.push({
            lotId: b.lotId,
            poolKey: key,
            amountUsd: b.amountUsd,
        });
    }

    let result;
    try {
        result = settle({
            pools: before,
            reportedTotalUsd: o.reportedTotalUsd,
            intervalStart: toSeconds(intervalStart),
            settledAt: toSeconds(now),
            lots: lotInputs,
            bonuses: bonusReqs,
            poolBonuses: o.poolBonuses,
        });
    } catch (e) {
        throw new AppError((e as Error).message, 400, "settlement_rejected");
    }

    const [s] = await tx
        .insert(settlements)
        .values({
            kind: o.kind ?? "manual",
            previousTotalAssetsUsd: totalAssets(before).toString(),
            reportedTotalAssetsUsd: o.reportedTotalUsd.toString(),
            pnlUsd: result.pnlUsd.toString(),
            intervalStart: fromSeconds(toSeconds(intervalStart)),
            settledAt: now,
            adminId: o.adminId,
            note: o.note ?? null,
        })
        .returning({ id: settlements.id });

    if (result.allocations.length) {
        await tx.insert(settlementAllocations).values(
            result.allocations.map((a) => ({
                settlementId: s.id,
                poolId: ids[a.poolKey],
                kind: a.kind,
                amountUsd: a.amountUsd.toString(),
                navBeforeUsd: before[a.poolKey].assets.toString(),
                navAfterUsd: result.pools[a.poolKey].assets.toString(),
                sharesAfter: result.pools[a.poolKey].shares.toString(),
            })),
        );
    }

    // Settlement ledger: pool_equity moves by each allocation; managed_funds
    // carries the net P&L.
    const lines: LedgerLine[] = result.allocations.map((a) => ({
        account: "pool_equity",
        poolId: ids[a.poolKey],
        direction: a.amountUsd >= 0n ? "credit" : "debit",
        amountUsd: a.amountUsd >= 0n ? a.amountUsd : -a.amountUsd,
    }));
    if (result.pnlUsd !== 0n)
        lines.push({
            account: "managed_funds",
            direction: result.pnlUsd > 0n ? "debit" : "credit",
            amountUsd: result.pnlUsd > 0n ? result.pnlUsd : -result.pnlUsd,
        });
    await postLedger(tx, {
        type: "settlement",
        referenceType: "settlement",
        referenceId: s.id,
        adminId: o.adminId,
        lines,
    });

    const cappedLots = lotInputs.filter((l) => {
        const c = result.lotCredits.find((x) => x.lotId === l.lotId);
        return !!c && c.amountUsd > (l.capLeftUsd > 0n ? l.capLeftUsd : 0n);
    }).length;

    // Yield shares go to each lot; cap state is saved for every lot.
    // Cap use is net for the lot-year: a loss lowers it (it can go below 0),
    // so the lot earns in full again until it is back at base + cap.
    const creditByLot = new Map(result.lotCredits.map((c) => [c.lotId, c]));
    for (const l of userLots) {
        const c = creditByLot.get(l.id);
        const st = capState.get(l.id)!;
        const key = keyById.get(l.poolId)!;
        const lossUsd =
            result.pnlUsd < 0n
                ? valueOfShares(before[key], BigInt(l.shares)) -
                  valueOfShares(result.pools[key], BigInt(l.shares))
                : 0n;
        await tx
            .update(positionLots)
            .set({
                shares: sql`${positionLots.shares} + ${(c?.sharesMinted ?? 0n).toString()}::numeric`,
                capYearStart: st.yearStart,
                capBaseUsd: st.base.toString(),
                capUsedUsd: (
                    st.used +
                    (c?.amountUsd ?? 0n) -
                    lossUsd
                ).toString(),
                updatedAt: now,
            })
            .where(eq(positionLots.id, l.id));
    }

    // Bonus shares go to the chosen lot.
    for (const bm of result.bonusMints) {
        const lot = bonusLots.find((l) => l.id === bm.lotId)!;
        await tx
            .update(positionLots)
            .set({
                shares: sql`${positionLots.shares} + ${bm.sharesMinted.toString()}::numeric`,
                updatedAt: now,
            })
            .where(eq(positionLots.id, lot.id));
        await tx.insert(positionBonuses).values({
            settlementId: s.id,
            positionLotId: lot.id,
            amountUsd: bm.amountUsd.toString(),
            mintedShares: bm.sharesMinted.toString(),
            grantedByAdminId: o.adminId!,
        });
    }

    // Convert matured lots to liquid at current value (reload bonus-updated shares).
    let state = clonePools(result.pools);
    const converted: string[] = [];
    const ended: EndedLock[] = [];
    if (matured.length) {
        const fresh = await tx
            .select()
            .from(positionLots)
            .where(
                inArray(
                    positionLots.id,
                    matured.map((l) => l.id),
                ),
            )
            .orderBy(positionLots.id);
        for (const lot of fresh) {
            const key = keyById.get(lot.poolId)!;
            const r = applyMaturity(state, key, BigInt(lot.shares));
            state = r.pools;
            await tx
                .update(positionLots)
                .set({
                    shares: "0",
                    // It moves to the new lot. Left here, it would count twice
                    // if a rejected withdrawal reopens this one.
                    principalUsd: "0",
                    closedAt: now,
                    updatedAt: now,
                })
                .where(eq(positionLots.id, lot.id));
            await tx.insert(positionLots).values({
                userId: lot.userId,
                poolId: ids.liquid,
                shares: r.liquidShares.toString(),
                principalUsd: lot.principalUsd,
                openedAt: now,
                maturesAt: null,
                sourceType: "maturity",
                sourceId: lot.id,
                parentLotId: lot.id,
                // Same lot-year and cap use; only the rate changes to liquid.
                capYearStart: lot.capYearStart,
                capBaseUsd: lot.capBaseUsd,
                capUsedUsd: lot.capUsedUsd,
            });
            await postLedger(tx, {
                type: "maturity",
                referenceType: "position_lot",
                referenceId: lot.id,
                adminId: o.adminId,
                lines: [
                    {
                        account: "pool_equity",
                        poolId: ids[key],
                        direction: "debit",
                        amountUsd: r.usd,
                        userId: lot.userId,
                    },
                    {
                        account: "pool_equity",
                        poolId: ids.liquid,
                        direction: "credit",
                        amountUsd: r.usd,
                        userId: lot.userId,
                    },
                ],
            });
            ended.push({ lot, pool: key, valueUsd: r.usd });
            converted.push(lot.id);
        }
        await notifyLocksEnded(tx, ended);
    }

    // Queued relocks are applied at this settlement's prices.
    const relocks = await applyPendingRelocks(tx, {
        state,
        ids,
        now,
        settlementId: s.id,
        adminId: o.adminId,
    });
    state = relocks.state;
    await snapshotBalances(tx, { state, ids, settlementId: s.id, now });

    await savePools(tx, ids, state);
    if (totalAssets(state) !== o.reportedTotalUsd)
        throw new Error(
            "invariant: pool NAVs != reported total after conversion",
        );

    if (o.adminId)
        await tx.insert(auditLogs).values({
            adminId: o.adminId,
            action: "settlement.recorded",
            entityType: "settlement",
            entityId: s.id,
            details: {
                reportedTotalUsd: o.reportedTotalUsd.toString(),
                pnlUsd: result.pnlUsd.toString(),
                bonuses: result.bonusMints.map((b) => ({
                    ...b,
                    amountUsd: b.amountUsd.toString(),
                    sharesMinted: b.sharesMinted.toString(),
                })),
                poolBonuses: result.poolBonuses.map((b) => ({
                    pool: b.poolKey,
                    amountUsd: b.amountUsd.toString(),
                })),
                convertedLots: converted,
                note: o.note ?? null,
            },
        });

    return {
        settlementId: s.id,
        pnlUsd: result.pnlUsd,
        pools: state,
        ids,
        now,
        convertedLots: converted,
        before,
        intervalStart,
        settled: result,
        cappedLots,
        lotsCredited: result.lotCredits.length,
        relocks: { applied: relocks.applied, failed: relocks.failed },
    };
}

// Operator records current total NAV (optionally with one-time bonuses).
export function settleManual(
    database: Database,
    o: Omit<SettleOptions, "kind">,
) {
    return database.transaction((tx) =>
        settleInTx(tx, { ...o, kind: "manual" }),
    );
}

// Runs the real settlement and rolls it back, so the review screen shows
// exactly what Confirm would record. Nothing is saved.
class DryRun extends Error {
    constructor(public outcome: SettleOutcome) {
        super("dry run");
    }
}
export async function previewSettlement(
    database: Database,
    o: Omit<SettleOptions, "kind">,
) {
    let r: SettleOutcome;
    try {
        await database.transaction(async (tx) => {
            throw new DryRun(await settleInTx(tx, { ...o, kind: "manual" }));
        });
        throw new Error("unreachable");
    } catch (e) {
        if (!(e instanceof DryRun)) throw e;
        r = e.outcome;
    }
    const s = r.settled;
    const sum = (k: PoolKey, kinds: string[]) =>
        s.allocations
            .filter((a) => a.poolKey === k && kinds.includes(a.kind))
            .reduce((t, a) => t + a.amountUsd, 0n)
            .toString();
    return {
        intervalStart: r.intervalStart,
        settledAt: r.now,
        previousTotalUsd: totalAssets(r.before).toString(),
        reportedTotalUsd: o.reportedTotalUsd.toString(),
        pnlUsd: s.pnlUsd.toString(),
        pools: (Object.keys(r.ids) as PoolKey[]).map((k) => ({
            pool: k,
            beforeUsd: r.before[k].assets.toString(),
            // Final state: after matured locks move to Liquid and relocks apply.
            afterUsd: r.pools[k].assets.toString(),
            // Yield or loss from the P&L split; bonuses are shown apart.
            changeUsd: sum(k, ["participant_yield", "manager_excess", "loss"]),
            bonusUsd: sum(k, ["bonus_in", "bonus_out"]),
        })),
        bonuses: s.bonusMints.map((b) => ({
            lotId: b.lotId,
            pool: b.poolKey,
            amountUsd: b.amountUsd.toString(),
        })),
        poolBonuses: s.poolBonuses.map((b) => ({
            pool: b.poolKey,
            amountUsd: b.amountUsd.toString(),
        })),
        lotsCredited: r.lotsCredited,
        cappedLots: r.cappedLots,
        maturedLots: r.convertedLots.length,
        relocksApplied: r.relocks.applied,
        relocksFailed: r.relocks.failed,
    };
}
