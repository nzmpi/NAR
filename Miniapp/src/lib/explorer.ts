// Block explorers by EVM chain id (same list as Admin). Unknown chains show plain text.
const EXPLORERS: Record<number, string> = {
    1: "https://etherscan.io",
    11155111: "https://sepolia.etherscan.io",
    56: "https://bscscan.com",
    97: "https://testnet.bscscan.com",
    8453: "https://basescan.org",
    84532: "https://sepolia.basescan.org",
    42161: "https://arbiscan.io",
    421614: "https://sepolia.arbiscan.io",
    10: "https://optimistic.etherscan.io",
    137: "https://polygonscan.com",
};

export function explorerUrl(value: string, chainId?: number) {
    const base = chainId === undefined ? undefined : EXPLORERS[chainId];
    if (!base) return null;
    const kind = /^0x[0-9a-fA-F]{64}$/.test(value) ? "tx" : "address";
    return `${base}/${kind}/${value}`;
}
