import { useState, type ReactNode } from "react";
import { useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { ApiError, api, useAction } from "../lib/api";
import { useHashTab } from "../lib/hash";
import { checkTotal, fmtUsd, formatExact } from "../lib/money";
import type { AdminChain, AdminPools, AdminWithdrawal } from "../lib/types";
import {
    Badge,
    Button,
    Card,
    CopyButton,
    ErrorText,
    Field,
    FindUser,
    Hint,
    Icon,
    InTransit,
    Input,
    PAGE,
    Segmented,
    ShowMore,
    StaleTotal,
    Onchain,
    TotalField,
    UserLink,
    matchesUser,
    useFundTotal,
    Warn,
} from "../components/ui";

const FILTERS = ["pending", "paid", "rejected", "cancelled", "all"] as const;
const COUNTED = ["pending", "paid", "rejected", "cancelled"] as const;
type Filter = (typeof FILTERS)[number];

const listQuery = (filter: Filter, limit: number) => ({
    queryKey: ["admin-withdrawals", filter, limit],
    queryFn: () =>
        api<AdminWithdrawal[]>(
            `/admin/withdrawals?limit=${limit}${filter === "all" ? "" : `&status=${filter}`}`,
        ),
    refetchInterval: 30_000,
});

// What a pending withdrawal needs next.
const GROUPS: [string, (w: AdminWithdrawal["withdrawal"]) => boolean][] = [
    ["Ready to pay", (w) => !!w.lockedAt && !w.awaitingUserAt],
    ["Lock before paying", (w) => !w.lockedAt],
    ["Waiting for the user", (w) => !!w.lockedAt && !!w.awaitingUserAt],
];

export function Withdrawals() {
    const [filter, setFilter] = useHashTab(FILTERS);
    const [limit, setLimit] = useState(PAGE);
    const [search, setSearch] = useState("");
    // Kept here: a refused reject moves its row to another group, which resets it.
    const [refused, setRefused] = useState<{ id: string; error: unknown }>();
    const q = useQuery(listQuery(filter, limit));
    const counts = useQueries({
        queries: COUNTED.map((f) => ({
            ...listQuery(f, PAGE),
            // Closed lists rarely change; the selected tab polls through q.
            refetchInterval: f === "pending" && 30_000,
        })),
    });
    const pools = useQuery({
        queryKey: ["admin-pools"],
        queryFn: () => api<AdminPools>("/admin/pools"),
    });
    const chains = useQuery({
        queryKey: ["admin-chains"],
        queryFn: () => api<AdminChain[]>("/admin/chains"),
    });

    const countOf = (f: Filter) => {
        const c = counts[COUNTED.findIndex((x) => x === f)];
        if (!c?.data || c.error) return undefined;
        return c.data.length >= PAGE ? `${PAGE}+` : c.data.length;
    };
    const rows = q.data ?? [];
    const found = rows.filter((r) => matchesUser(search, r));
    // Rows the search leaves out are hidden, not removed: an open panel keeps its input.
    const row = (r: AdminWithdrawal) => (
        <div key={r.withdrawal.id} hidden={!found.includes(r)}>
            <Row
                r={r}
                pools={pools.data}
                chain={
                    chains.data?.find((c) => c.chainId === r.chainId)?.name ??
                    `chain ${r.chainId}`
                }
                badge={filter !== "pending"}
                refused={
                    refused?.id === r.withdrawal.id ? refused.error : undefined
                }
                onRefused={(error) =>
                    setRefused({ id: r.withdrawal.id, error })
                }
            />
        </div>
    );

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <Segmented
                    label="Withdrawal status"
                    value={filter}
                    onChange={setFilter}
                    options={FILTERS.map((f) => ({
                        id: f,
                        label: f[0].toUpperCase() + f.slice(1),
                        count: countOf(f),
                    }))}
                />
                <FindUser value={search} onChange={setSearch} />
            </div>
            {q.isLoading && (
                <div
                    role="status"
                    aria-label="Loading withdrawals"
                    className="space-y-4"
                >
                    {[0, 1, 2].map((k) => (
                        <Card
                            key={k}
                            className="flex h-[124px] items-center justify-between !p-4"
                        >
                            <span className="h-4 w-40 rounded-full bg-[var(--track)]" />
                            <span className="h-10 w-[200px] rounded-full bg-[var(--track)]" />
                        </Card>
                    ))}
                </div>
            )}
            {q.error && (
                <div className="flex items-center gap-3">
                    <p role="alert" className="text-sm text-[var(--bad)]">
                        Withdrawals did not load.
                    </p>
                    <Button
                        variant="ghost"
                        disabled={q.isFetching}
                        onClick={() => q.refetch()}
                    >
                        Try again
                    </Button>
                </div>
            )}
            {q.data && found.length === 0 && (
                <Hint>
                    No {filter === "all" ? "" : `${filter} `}withdrawals
                    {search.trim() ? " for this user" : ""}.
                </Hint>
            )}
            {filter === "pending" ? (
                GROUPS.map(([title, has]) => {
                    const mine = (r: AdminWithdrawal) => has(r.withdrawal);
                    return (
                        <Group
                            key={title}
                            title={title}
                            count={found.filter(mine).length}
                        >
                            {rows.filter(mine).map(row)}
                        </Group>
                    );
                })
            ) : (
                <div className="flex flex-col gap-3">{rows.map(row)}</div>
            )}
            <ShowMore
                count={q.data?.length ?? 0}
                limit={limit}
                onMore={() => setLimit(limit + PAGE)}
            />
        </div>
    );
}

function Group({
    title,
    count,
    children,
}: {
    title: string;
    count: number;
    children: ReactNode;
}) {
    const [open, setOpen] = useState(true);
    return (
        <section hidden={!count}>
            <h2>
                <button
                    aria-expanded={open}
                    onClick={() => setOpen(!open)}
                    className="flex min-h-10 w-full cursor-pointer items-center gap-2 text-left font-semibold"
                >
                    <span
                        className={`text-[var(--hint)] transition-transform ${open ? "" : "-rotate-90"}`}
                    >
                        <Icon d="M6 9l6 6 6-6" />
                    </span>
                    {title}
                    <span className="rounded-full bg-[var(--warn-soft)] px-[7px] py-px text-xs font-semibold text-[var(--warn)] tnum">
                        {count}
                    </span>
                </button>
            </h2>
            {/* Hidden, not removed: a half-typed tx hash survives a collapse. */}
            <div hidden={!open} className="flex flex-col gap-3 pt-3">
                {children}
            </div>
        </section>
    );
}

const Fact = ({ label, children }: { label: string; children: ReactNode }) => (
    <div>
        <dt className="text-xs text-[var(--hint)]">{label}</dt>
        <dd>{children}</dd>
    </div>
);
// One line of the block an operator copies a payment from.
const PayLine = ({
    label,
    children,
}: {
    label: string;
    children: ReactNode;
}) => (
    <div className="flex min-h-11 items-center gap-4 border-t border-[var(--line)] py-2.5 first:border-t-0">
        <dt className="w-16 text-[var(--hint)]">{label}</dt>
        <dd className="min-w-0 flex-1">{children}</dd>
    </div>
);

function Row({
    r,
    pools,
    chain,
    badge,
    refused,
    onRefused,
}: {
    r: AdminWithdrawal;
    pools?: AdminPools;
    chain: string;
    badge: boolean;
    refused: unknown;
    onRefused: (error: unknown) => void;
}) {
    const nav = pools?.totalAssetsUsd;
    const qc = useQueryClient();
    const w = r.withdrawal;
    const [mode, setMode] = useState<"" | "lock" | "pay" | "reject">("");
    const [hash, setHash] = useState("");
    const fund = useFundTotal(nav);
    const { total } = fund;
    const [checked, setChecked] = useState(false);
    const [reason, setReason] = useState("");
    const [unpaid, setUnpaid] = useState(false);

    const done = () => {
        setMode("");
        for (const k of ["admin-withdrawals", "admin-pools"])
            qc.invalidateQueries({ queryKey: [k] });
    };
    const { value: total6, big } = checkTotal(total, nav ?? 0n);
    const pay = useAction({
        mutationFn: (_, key) =>
            api("/admin/withdrawals/" + w.id + "/paid", {
                method: "POST",
                key,
                body: { txHash: hash.trim() },
            }),
        onSuccess: done,
    });
    const lock = useAction({
        mutationFn: (_, key) =>
            api("/admin/withdrawals/" + w.id + "/lock", {
                method: "POST",
                key,
                body: {
                    reportedTotalUsd: total6!.toString(),
                    confirmLargeMove: checked || undefined,
                    lastTotalUsd: fund.base,
                },
            }),
        onSuccess: done,
    });
    const reject = useAction({
        mutationFn: (_, key) =>
            api("/admin/withdrawals/" + w.id + "/reject", {
                method: "POST",
                key,
                body: { reason: reason.trim(), locked: !!w.lockedAt },
            }).catch((e) => {
                if (e instanceof ApiError && e.code === "locked") onRefused(e);
                throw e;
            }),
        onSuccess: done,
    });

    const who = r.username ? `@${r.username}` : r.telegramId;
    // Exact: the server rejects a payment below the full amount.
    const exact =
        r.decimals !== undefined && formatExact(w.payoutAmount, r.decimals);
    const payout = exact ? `${exact} ${r.symbol}` : `${r.symbol} (see net USD)`;
    const pending = w.status === "pending";

    return (
        <Card className="space-y-3 !p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <UserLink id={w.userId}>{who}</UserLink>
                    <div className="text-xs text-[var(--hint)]">
                        {new Date(w.createdAt).toLocaleString()}
                    </div>
                </div>
                <div className="flex min-h-10 items-center gap-2">
                    {badge && (
                        <Badge
                            status={
                                pending && w.awaitingUserAt
                                    ? "awaiting_user_approval"
                                    : w.status
                            }
                        />
                    )}
                    {pending && !w.lockedAt && mode !== "lock" && (
                        <Button
                            variant="ghost"
                            onClick={() => {
                                // Prefill from the total now, not from when the card first rendered (#69).
                                fund.prefill();
                                lock.reset();
                                setChecked(false);
                                setMode("lock");
                            }}
                        >
                            Lock for payout…
                        </Button>
                    )}
                    {pending &&
                        w.lockedAt &&
                        !w.awaitingUserAt &&
                        mode !== "pay" && (
                            <Button onClick={() => setMode("pay")}>
                                Mark paid…
                            </Button>
                        )}
                    {pending && mode !== "reject" && (
                        <Button
                            variant="danger"
                            onClick={() => {
                                setUnpaid(false);
                                reject.reset();
                                onRefused(undefined);
                                setMode("reject");
                            }}
                        >
                            Reject…
                        </Button>
                    )}
                </div>
            </div>
            <dl className="flex flex-wrap gap-x-10 gap-y-2 text-sm tnum">
                {pending && w.awaitingUserAt && w.requestedNetUsd && (
                    <Fact label="Asked for">
                        {fmtUsd(w.requestedNetUsd)} {r.symbol}
                    </Fact>
                )}
                <Fact label="Gross">${fmtUsd(w.grossAmountUsd)}</Fact>
                <Fact label="Early fee">${fmtUsd(w.earlyFeeUsd)}</Fact>
                <Fact label={w.lockedAt ? "Net (fixed)" : "Net (quoted)"}>
                    <b className="font-semibold">${fmtUsd(w.netPayoutUsd)}</b>
                </Fact>
                {/* The pay panel shows these two. */}
                {mode !== "pay" && (
                    <>
                        <Fact label="Send">{payout}</Fact>
                        <Fact label={`To (${chain})`}>
                            <Onchain
                                value={w.destinationAddress}
                                chainId={r.chainId}
                            />
                        </Fact>
                    </>
                )}
            </dl>
            {w.txHash && (
                <div className="text-sm">
                    <span className="text-[var(--hint)]">Tx: </span>
                    <Onchain value={w.txHash} chainId={r.chainId} />
                </div>
            )}
            {w.rejectionReason && (
                <div className="text-sm text-[var(--bad)]">
                    {w.rejectionReason}
                </div>
            )}

            {pending && mode !== "reject" && <ErrorText error={refused} />}
            {mode === "lock" && (
                <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4">
                    <TotalField
                        label="Total managed funds, including this payout (USD)"
                        total={total}
                        onChange={(v) => {
                            fund.type(v);
                            setChecked(false);
                        }}
                        pools={pools}
                    />
                    {fund.changed && (
                        <StaleTotal
                            nav={nav!}
                            typed={fund.typed}
                            onConfirm={() => {
                                fund.confirm();
                                lock.reset();
                                setChecked(false);
                            }}
                        />
                    )}
                    <InTransit pools={pools} />
                    {big && (
                        <label className="flex items-center gap-2.5 rounded-xl bg-[var(--warn-soft)] px-3.5 py-3 text-sm font-medium text-[var(--warn)]">
                            <input
                                type="checkbox"
                                className="h-[18px] w-[18px]"
                                checked={checked}
                                onChange={(e) => setChecked(e.target.checked)}
                            />
                            Change is over 10%. I have double-checked the
                            number.
                        </label>
                    )}
                    <Hint>
                        Locking settles the fund and fixes the payout. The user
                        can no longer cancel.
                    </Hint>
                    <ErrorText error={lock.error} />
                    <div className="flex gap-2">
                        <Button
                            disabled={
                                total6 === null ||
                                total6 <= 0n ||
                                (big && !checked) ||
                                !fund.ready ||
                                lock.isPending
                            }
                            onClick={() => lock.mutate()}
                        >
                            {lock.isPending ? "Locking…" : "Lock"}
                        </Button>
                        <Button variant="ghost" onClick={() => setMode("")}>
                            Cancel
                        </Button>
                    </div>
                </div>
            )}
            {mode === "pay" && (
                <div className="space-y-3">
                    <dl className="rounded-xl border border-[var(--line)] bg-[var(--bg)] px-4 text-sm">
                        <PayLine label="Send">
                            <span className="display text-xl font-semibold tnum">
                                {payout}
                            </span>
                            {exact && (
                                <CopyButton value={exact} label="Copy amount" />
                            )}
                        </PayLine>
                        <PayLine label="Chain">
                            <b className="font-semibold">{chain}</b>
                        </PayLine>
                        <PayLine label="To">
                            <Onchain
                                value={w.destinationAddress}
                                chainId={r.chainId}
                            />
                        </PayLine>
                    </dl>
                    <Field label="Payment tx hash">
                        <Input
                            placeholder="0x…"
                            value={hash}
                            onChange={(e) => setHash(e.target.value)}
                            className="font-mono"
                        />
                    </Field>
                    <ErrorText error={pay.error} />
                    <div className="flex gap-2">
                        <Button
                            disabled={
                                !/^0x[a-fA-F0-9]{64}$/.test(hash.trim()) ||
                                pay.isPending
                            }
                            onClick={() => pay.mutate()}
                        >
                            {pay.isPending ? "Saving…" : "Confirm paid"}
                        </Button>
                        <Button variant="ghost" onClick={() => setMode("")}>
                            Cancel
                        </Button>
                    </div>
                </div>
            )}
            {mode === "reject" && (
                <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4">
                    <Field label="Reason shown to the user">
                        <Input
                            value={reason}
                            maxLength={500}
                            onChange={(e) => setReason(e.target.value)}
                        />
                    </Field>
                    {w.lockedAt && (
                        <>
                            <Warn>
                                Rejecting returns the money to the user's
                                balance. If the payment was already sent, they
                                are paid twice.
                            </Warn>
                            <label className="flex items-center gap-2.5 text-sm font-medium">
                                <input
                                    type="checkbox"
                                    className="h-[18px] w-[18px]"
                                    checked={unpaid}
                                    onChange={(e) =>
                                        setUnpaid(e.target.checked)
                                    }
                                />
                                No payment was sent for this withdrawal.
                            </label>
                        </>
                    )}
                    <ErrorText error={reject.error} />
                    <div className="flex gap-2">
                        <Button
                            variant="danger"
                            disabled={
                                !reason.trim() ||
                                (!!w.lockedAt && !unpaid) ||
                                reject.isPending
                            }
                            onClick={() => reject.mutate()}
                        >
                            Reject
                        </Button>
                        <Button variant="ghost" onClick={() => setMode("")}>
                            Cancel
                        </Button>
                    </div>
                </div>
            )}
        </Card>
    );
}
