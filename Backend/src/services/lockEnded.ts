import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
    ledgerEntries,
    ledgerTransactions,
    notificationOutbox,
    positionLots,
    relockItems,
    withdrawalAllocations,
    withdrawals,
} from "../db/schema.js";
import { LOCK_MONTHS, type PoolKey } from "../accounting/pools.js";
import type { Tx } from "./types.js";

// micro-USD -> "1234.50"
export function fmtUsd(micro: bigint): string {
    const whole = micro / 1_000_000n;
    const cents = (micro % 1_000_000n) / 10_000n;
    return `${whole.toString()}.${cents.toString().padStart(2, "0")}`;
}

const fmtDay = (d: Date) =>
    d.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
    });

type Lot = typeof positionLots.$inferSelect;

export interface EndedLock {
    lot: Lot;
    pool: PoolKey;
    valueUsd: bigint;
}

// What the lot earned since this lock started. The start value is what the
// ledger credited for it: principal shrinks with withdrawals, and a relocked
// lot's goes back to the first deposit.
async function earnedInLock(tx: Tx, { lot, valueUsd }: EndedLock) {
    const [start] = await tx
        .select({ usd: ledgerEntries.amountUsd })
        .from(ledgerEntries)
        .innerJoin(
            ledgerTransactions,
            eq(ledgerTransactions.id, ledgerEntries.transactionId),
        )
        .where(
            and(
                eq(ledgerEntries.poolId, lot.poolId),
                eq(ledgerEntries.direction, "credit"),
                lot.sourceType === "relock"
                    ? and(
                          eq(ledgerTransactions.type, "relock"),
                          eq(ledgerTransactions.referenceId, lot.id),
                      )
                    : and(
                          eq(ledgerTransactions.type, "deposit"),
                          eq(ledgerTransactions.referenceId, lot.sourceId!),
                      ),
            ),
        );
    // Value that left the lock early still counts. A rejected or cancelled
    // withdrawal gave its value back, so it is already in valueUsd.
    const [withdrawn] = await tx
        .select({
            usd: sql<string>`coalesce(sum(${withdrawalAllocations.grossAmountUsd}), 0)::text`,
        })
        .from(withdrawalAllocations)
        .innerJoin(
            withdrawals,
            eq(withdrawals.id, withdrawalAllocations.withdrawalId),
        )
        .where(
            and(
                eq(withdrawalAllocations.positionLotId, lot.id),
                isNotNull(withdrawals.lockedAt),
                inArray(withdrawals.status, ["pending", "paid"]),
            ),
        );
    const [extended] = await tx
        .select({
            usd: sql<string>`coalesce(sum(${relockItems.appliedUsd}), 0)::text`,
        })
        .from(relockItems)
        .where(
            and(
                eq(relockItems.sourceLotId, lot.id),
                eq(relockItems.status, "applied"),
            ),
        );
    return (
        valueUsd +
        BigInt(withdrawn.usd) +
        BigInt(extended.usd) -
        BigInt(start.usd)
    );
}

// Money returned by a rejected withdrawal reopens an ended lock, which then
// moves to Liquid again. The user was already told about that lock.
async function movedBefore(tx: Tx, lot: Lot) {
    const moves = await tx
        .select({ id: positionLots.id })
        .from(positionLots)
        .where(
            and(
                eq(positionLots.sourceType, "maturity"),
                eq(positionLots.sourceId, lot.id),
            ),
        );
    return moves.length > 1;
}

// One message per user for all their locks that this settlement moved to
// Liquid. Queued in the settlement's transaction, so it is sent exactly when
// they really moved (a preview rolls it back).
export async function notifyLocksEnded(tx: Tx, ended: EndedLock[]) {
    const byUser = new Map<string, (EndedLock & { result: string })[]>();
    for (const e of ended) {
        if (await movedBefore(tx, e.lot)) continue;
        const earned = await earnedInLock(tx, e);
        const result =
            earned <= -10_000n // a loss under a cent shows as 0.00
                ? `lost ${fmtUsd(-earned)} USD`
                : `earned ${fmtUsd(earned > 0n ? earned : 0n)} USD`;
        const list = byUser.get(e.lot.userId) ?? [];
        list.push({ ...e, result });
        byUser.set(e.lot.userId, list);
    }
    for (const [userId, locks] of byUser) {
        const total = locks.reduce((t, l) => t + l.valueUsd, 0n);
        locks.sort((a, b) => +a.lot.maturesAt! - +b.lot.maturesAt!);
        const from = (l: EndedLock) => fmtDay(l.lot.openedAt);
        const to = (l: EndedLock) => fmtDay(l.lot.maturesAt!);
        const [l] = locks;
        const text =
            locks.length === 1
                ? `Your ${LOCK_MONTHS[l.pool]}-month lock has ended. ${fmtUsd(total)} USD is now in Liquid.\n\n` +
                  `It was locked from ${from(l)} to ${to(l)} and ${l.result}.\n\n` +
                  "You can relock it in the app."
                : `${locks.length} of your locks have ended. ${fmtUsd(total)} USD is now in Liquid. You can relock it in the app.\n\n` +
                  locks
                      .map(
                          (l) =>
                              `• ${LOCK_MONTHS[l.pool]}-month lock, ${from(l)} to ${to(l)}: ${fmtUsd(l.valueUsd)} USD, ${l.result}`,
                      )
                      .join("\n");
        // Telegram refuses more than 4096 characters.
        await tx
            .insert(notificationOutbox)
            .values({ userId, text: text.slice(0, 4000) });
    }
}
