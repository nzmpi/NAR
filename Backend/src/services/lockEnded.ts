import { and, eq, inArray, isNotNull, sql } from "drizzle-orm";
import {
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

// What the lot earned since this lock started. A relocked lot's principal goes
// back to the first deposit, so its start value comes from the relock instead.
async function earnedInLock(tx: Tx, lot: Lot, valueUsd: bigint) {
    if (lot.sourceType !== "relock") return valueUsd - BigInt(lot.principalUsd);
    const [start] = await tx
        .select({ usd: relockItems.appliedUsd })
        .from(relockItems)
        .where(eq(relockItems.id, lot.sourceId!));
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
        BigInt(start.usd!)
    );
}

// Queues the message in the settlement's transaction, so it is sent exactly
// when the lock really moved to Liquid (a preview rolls it back).
export async function notifyLockEnded(
    tx: Tx,
    lot: Lot,
    pool: PoolKey,
    valueUsd: bigint,
) {
    const earned = await earnedInLock(tx, lot, valueUsd);
    const cents = earned / 10_000n;
    const result =
        cents > 0n
            ? ` and earned ${fmtUsd(earned)} USD`
            : cents < 0n
              ? ` and lost ${fmtUsd(-earned)} USD`
              : "";
    await tx.insert(notificationOutbox).values({
        userId: lot.userId,
        text:
            `Your ${LOCK_MONTHS[pool]}-month lock has ended. ${fmtUsd(valueUsd)} USD is now in Liquid.\n\n` +
            `It was locked from ${fmtDay(lot.openedAt)} to ${fmtDay(lot.maturesAt!)}${result}.\n\n` +
            "You can relock it in the app.",
    });
}
