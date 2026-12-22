// The onchain checks that guard deposits, sweeps and payouts, against a small
// fake RPC node that serves transaction receipts.
import http from "node:http";
import type { AddressInfo } from "node:net";
import { encodeAbiParameters, encodeEventTopics } from "viem";

const VAULT = "0x" + "a1".repeat(20);
const TOKEN = "0x" + "c1".repeat(20);
const OTHER_TOKEN = "0x" + "c2".repeat(20);
const TREASURY = "0x" + "d1".repeat(20);
const USER = "0x" + "e1".repeat(20);

const receipts = new Map<string, object>();
const rpc = http.createServer((req, res) => {
    let body = "";
    req.on("data", (d) => (body += d));
    req.on("end", () => {
        const m = JSON.parse(body);
        const result =
            m.method === "eth_getTransactionReceipt"
                ? (receipts.get(m.params[0]) ?? null)
                : null;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ jsonrpc: "2.0", id: m.id, result }));
    });
});
await new Promise<void>((done) => rpc.listen(0, "127.0.0.1", done));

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
    TREASURY_ADDRESSES: TREASURY,
    RPC_URL_137: `http://127.0.0.1:${(rpc.address() as AddressInfo).port}`,
});
const { eq } = await import("drizzle-orm");
const { ok, setup, U, day } = await import("./lib/harness.js");
const { TRANSFER_EVENT } = await import("../src/chain/transfers.js");
const { activateDeposit, createIntent, expireStaleIntents, recordSweep } =
    await import("../src/services/depositIntents.js");
const { requestWithdrawal } = await import("../src/services/withdrawals.js");
const { adminPools } = await import("../src/services/queries.js");
const {
    attachTxToIntent,
    reverifyIntentTransfers,
    verifyPayoutTx,
    verifySweepTx,
} = await import("../src/services/transferScanner.js");

type Log = { from: string; to: string; amount: bigint; token?: string };
// Puts a transaction in a block; its logs get consecutive indexes from `first`.
const mine = (
    hash: string,
    block: number,
    logs: Log[],
    first = 0,
    status = "0x1",
) => {
    const at = {
        transactionHash: hash,
        blockHash: "0x" + block.toString(16).padStart(64, "0"),
        blockNumber: "0x" + block.toString(16),
        transactionIndex: "0x0",
    };
    receipts.set(hash, {
        ...at,
        status,
        type: "0x2",
        cumulativeGasUsed: "0x1",
        gasUsed: "0x1",
        effectiveGasPrice: "0x1",
        contractAddress: null,
        from: USER,
        to: TOKEN,
        logsBloom: "0x" + "0".repeat(512),
        logs: logs.map((l, i) => ({
            ...at,
            address: l.token ?? TOKEN,
            topics: encodeEventTopics({
                abi: [TRANSFER_EVENT],
                args: { from: l.from, to: l.to } as any,
            }),
            data: encodeAbiParameters([{ type: "uint256" }], [l.amount]),
            logIndex: "0x" + (first + i).toString(16),
            removed: false,
        })),
    });
};

const fails = async (p: Promise<unknown>, code: string, m: string) => {
    const got = await p.then(
        () => "(no error)",
        (e) => e.code ?? String(e),
    );
    ok(got === code, `${m} (${got})`);
};

const h = await setup();
const { db, s } = h;
await h.deposit(
    "mgr",
    1_000n * U,
    [{ poolKey: "manager", bps: 10_000 }],
    0n,
    day(0),
);
await db
    .update(s.vaults)
    .set({ address: VAULT })
    .where(eq(s.vaults.id, h.vaults.alice.id));
await db
    .update(s.assets)
    .set({ tokenAddress: TOKEN })
    .where(eq(s.assets.id, h.usdc.id));

const intent = async () =>
    (
        await createIntent(db, {
            userId: h.alice.id,
            vaultId: h.vaults.alice.id,
            assetId: h.usdc.id,
            intendedAmount: 100n * U,
            allocations: [{ poolKey: "liquid", bps: 10_000 }],
        })
    ).id;
const attach = (intentId: string, txHash: string) =>
    attachTxToIntent(db, { intentId, userId: h.alice.id, txHash });
const status = async (id: string) =>
    (
        await db
            .select()
            .from(s.depositIntents)
            .where(eq(s.depositIntents.id, id))
    )[0].status;
const rows = (id: string) =>
    db
        .select()
        .from(s.depositTransfers)
        .where(eq(s.depositTransfers.intentId, id));
const paid: Log = { from: USER, to: VAULT, amount: 100n * U };

// A reorg moves the transaction: the row follows it to its new place.
{
    const id = await intent();
    const tx = h.hash();
    mine(tx, 16, [paid], 3);
    await attach(id, tx);
    await reverifyIntentTransfers(db, id);
    ok((await rows(id)).length === 1, "unchanged transfer passes");

    mine(tx, 17, [paid], 3);
    await reverifyIntentTransfers(db, id);
    mine(tx, 18, [paid], 7);
    await reverifyIntentTransfers(db, id);
    const [row] = await rows(id);
    ok(
        row.logIndex === 7 && row.blockNumber === "18",
        "moved transfer: block and log index follow",
    );
    ok(row.status === "pending_review", "moved transfer: still usable");
}

// Two equal transfers in one transaction keep one row each when they move.
{
    const id = await intent();
    const tx = h.hash();
    mine(tx, 16, [paid, paid], 5);
    await attach(id, tx);
    mine(tx, 17, [paid, paid], 6);
    await reverifyIntentTransfers(db, id);
    const idx = (await rows(id)).map((r) => r.logIndex).sort();
    ok(idx.join() === "6,7", "equal transfers never share a log index");
}

// A different transfer at the same place is not the same deposit.
{
    const id = await intent();
    const tx = h.hash();
    mine(tx, 16, [paid]);
    await attach(id, tx);
    mine(tx, 17, [{ ...paid, amount: 1n }]);
    await fails(
        reverifyIntentTransfers(db, id),
        "reorged",
        "changed amount is refused",
    );
}

// Gone before the sweep: refused, and it can be recorded again if it returns.
{
    const id = await intent();
    const tx = h.hash();
    mine(tx, 16, [paid]);
    await attach(id, tx);
    receipts.delete(tx);
    await fails(reverifyIntentTransfers(db, id), "reorged", "gone: refused");
    ok((await status(id)) === "intent", "gone: the intent waits again");
    await fails(reverifyIntentTransfers(db, id), "reorged", "refused again");
    mine(tx, 20, [paid]);
    const r = await attach(id, tx);
    ok(r.attached === 1, "back onchain: attached again");
    await reverifyIntentTransfers(db, id);
}

// The same for a request past its 24 hours: it gets a new day, so the
// transaction can still be added again and the cleanup leaves it alone.
{
    const id = await intent();
    const tx = h.hash();
    mine(tx, 16, [paid]);
    await attach(id, tx);
    await db
        .update(s.depositIntents)
        .set({ expiresAt: new Date(Date.now() - 1000) })
        .where(eq(s.depositIntents.id, id));
    receipts.delete(tx);
    await fails(reverifyIntentTransfers(db, id), "reorged", "old: refused");
    await expireStaleIntents(db);
    ok((await status(id)) === "intent", "old: not expired by the cleanup");
    mine(tx, 20, [paid]);
    ok((await attach(id, tx)).attached === 1, "old: attached again");
}

// Gone after the sweep was recorded: every retry is refused.
{
    const id = await intent();
    const tx = h.hash();
    const sweep = h.hash();
    mine(tx, 16, [paid]);
    await attach(id, tx);
    mine(sweep, 17, [{ from: VAULT, to: TREASURY, amount: 100n * U }]);
    const sweptAmount = await verifySweepTx(db, id, sweep);
    ok(sweptAmount === 100n * U, "sweep: swept amount is read from the logs");
    await recordSweep(db, {
        intentId: id,
        adminId: h.admin.id,
        sweepTxHash: sweep,
        sweptAmount,
    });
    ok(
        (await adminPools(db)).inactiveDepositsUsd === (100n * U).toString(),
        "a swept deposit is in transit until it is active",
    );
    receipts.delete(tx);
    for (const n of [1, 2])
        await fails(
            reverifyIntentTransfers(db, id),
            "reorged",
            `gone after sweep: activation refused, try ${n}`,
        );
    mine(tx, 18, [paid]);
    await reverifyIntentTransfers(db, id);
    await activateDeposit(db, {
        intentId: id,
        adminId: h.admin.id,
        reportedTotalUsd: 1_000n * U,
    });
    ok(
        (await status(id)) === "swept_and_confirmed",
        "back onchain: activation works",
    );
}

// Sweep: the right token, out of this vault, to a treasury, successful.
{
    const id = await intent();
    const check = (logs: Log[], state = "0x1") => {
        const tx = h.hash();
        mine(tx, 16, logs, 0, state);
        return verifySweepTx(db, id, tx);
    };
    const out: Log = { from: VAULT, to: TREASURY, amount: 5n };
    ok((await check([out, out])) === 10n, "sweep: several transfers add up");
    await fails(check([out], "0x0"), "tx_failed", "sweep: failed tx");
    await fails(
        check([{ ...out, to: USER }]),
        "not_treasury",
        "sweep: to a stranger",
    );
    await fails(
        check([{ ...out, token: OTHER_TOKEN }]),
        "not_a_sweep",
        "sweep: another token",
    );
    await fails(
        check([{ ...out, from: USER }]),
        "not_a_sweep",
        "sweep: not from the vault",
    );
    await fails(
        verifySweepTx(db, id, h.hash()),
        "tx_not_found",
        "sweep: unknown tx",
    );
}

// Payout: the right token to the withdrawal's address, successful.
{
    const w = await requestWithdrawal(db, {
        userId: h.alice.id,
        assetId: h.usdc.id,
        destinationAddress: USER,
        amountUsd: 50n * U,
    });
    const check = (logs: Log[], state = "0x1") => {
        const tx = h.hash();
        mine(tx, 16, logs, 0, state);
        return verifyPayoutTx(db, w.withdrawalId, tx);
    };
    const out: Log = { from: TREASURY, to: USER, amount: 50n * U };
    ok((await check([out])) === 50n * U, "payout: sent amount is read");
    await fails(check([out], "0x0"), "tx_failed", "payout: failed tx");
    await fails(
        check([{ ...out, to: VAULT }]),
        "not_a_payout",
        "payout: to another address",
    );
    await fails(
        check([{ ...out, token: OTHER_TOKEN }]),
        "not_a_payout",
        "payout: another token",
    );
}

console.log("onchain ok");
process.exit(0);
