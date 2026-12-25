export type PoolKey = "liquid" | "lock_1m" | "lock_2m" | "lock_3m";
export const USER_POOLS: PoolKey[] = [
    "liquid",
    "lock_1m",
    "lock_2m",
    "lock_3m",
];
export const POOL_LABEL: Record<PoolKey, string> = {
    liquid: "Liquid",
    lock_1m: "1 month",
    lock_2m: "2 months",
    lock_3m: "3 months",
};
// Projected APY (display only), basis points. Matches the backend tiers.
export const POOL_APY_BPS: Record<PoolKey, number> = {
    liquid: 600,
    lock_1m: 800,
    lock_2m: 900,
    lock_3m: 1000,
};

// GET /me/access: anything but "approved" gets the demo app.
export type AccessStatus =
    | { status: "approved" | "blocked" | "pending" }
    | { status: "none"; canRequest: true }
    | { status: "rejected"; canRequest: boolean; retryAt: string };

export interface Asset {
    assetId: string;
    symbol: string;
    name: string;
    tokenAddress: string;
    decimals: number;
    chainUuid: string;
    chainName: string;
    chainId: number;
}
export interface Vault {
    id: string;
    nonce: number;
    address: string;
    isDeployed: boolean;
    chainUuid: string;
    chainName: string;
    chainId: number;
}
export interface Lot {
    lotId: string;
    pool: PoolKey;
    valueUsd: string;
    principalUsd: string;
    reservedUsd: string;
    projectedApyBps: number;
    openedAt: string;
    maturesAt: string | null;
    source: string;
}
export interface PendingDeposit {
    id: string;
    status: string;
    intendedAmount: string;
    confirmedAmount: string | null;
    confirmedAmountUsd: string | null;
    assetId: string;
    expiresAt: string;
}
export interface Portfolio {
    totalBalanceUsd: string;
    liquidPrincipalUsd: string;
    lockedPrincipalUsd: string;
    accruedYieldUsd: string;
    projectedApyBps: number | null;
    historicalApy: number | null;
    managerAvailableUsd: string;
    lots: Lot[];
    pendingDeposits: PendingDeposit[];
}
export interface Performance {
    range: string;
    cumulativeReturn: number | null;
    apy: number | null;
    gainUsd: string; // micro-USD, flow-adjusted
    points: { t: string; balanceUsd: string; index: number }[];
}
export interface Intent {
    id: string;
    status: string;
    vaultId: string;
    assetId: string;
    intendedAmount: string;
    confirmedAmount: string | null;
    confirmedAmountUsd: string | null;
    expiresAt: string;
    createdAt: string;
    allocations: { pool: PoolKey; bps: number }[];
    rejectionReason: string | null;
}
export interface PayoutAddress {
    address: string;
    lastUsedAt: string;
}
export interface WithdrawalQuote {
    grossUsd: string;
    feeUsd: string;
    netUsd: string;
    payoutAmount: string;
    lots: {
        lotId: string;
        poolKey: PoolKey | "manager";
        grossUsd: string;
        feeUsd: string;
        netUsd: string;
        early: boolean;
    }[];
}
export interface WithdrawalRow {
    id: string;
    assetId: string;
    destinationAddress: string;
    grossAmountUsd: string;
    earlyFeeUsd: string;
    netPayoutUsd: string;
    // Net quoted at request; null on withdrawals made before it was kept.
    requestedNetUsd: string | null;
    payoutAmount: string;
    status: string;
    rejectionReason: string | null;
    txHash: string | null;
    lockedAt: string | null;
    // Set when prices fell over 1% before payout: the user must accept or cancel.
    awaitingUserAt: string | null;
    withdrawAll: boolean;
    processedAt: string | null;
    createdAt: string;
}
export interface RelockRow {
    id: string;
    status: string;
    createdAt: string;
    appliedAt: string | null;
    items: {
        id: string;
        targetPool: PoolKey | undefined;
        status: string;
        failureReason: string | null;
        amountUsd: string | null;
        isMax: boolean;
        appliedUsd: string | null;
    }[];
}
