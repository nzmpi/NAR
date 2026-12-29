import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, useAction } from "../lib/api";
import { downloadJson } from "../lib/download";
import { useHashTab } from "../lib/hash";
import {
    checkTotal,
    fmtUsd,
    formatExact,
    formatUnits,
    parseUnits,
} from "../lib/money";
import type { AdminDeposit, AdminPools, SweepBatch } from "../lib/types";
import {
    Badge,
    Button,
    Card,
    ErrorText,
    FindUser,
    Hint,
    InTransit,
    Input,
    Segmented,
    Warn,
    Onchain,
    PAGE,
    ShowMore,
    StaleTotal,
    TotalField,
    UserLink,
    matchesUser,
    useCopy,
    useFundTotal,
} from "../components/ui";

export const NEEDS_ACTION = ["transfer_detected", "ready_to_activate"];
const GROUPS = {
    "needs action": NEEDS_ACTION,
    waiting: ["intent", "awaiting_user_approval"],
    done: ["swept_and_confirmed"],
    closed: ["rejected", "expired", "cancelled"],
    all: [],
} as const;
type Group = keyof typeof GROUPS;
const TABS = Object.keys(GROUPS) as Group[];
const tabName = (g: Group) => g[0].toUpperCase() + g.slice(1);
const HASH = /^0x[a-fA-F0-9]{64}$/;
const ADDR = /^0x[a-fA-F0-9]{40}$/;

const lsGet = (k: string) => {
    try {
        return localStorage.getItem(k) ?? "";
    } catch {
        return "";
    }
};
const lsSet = (k: string, v: string) => {
    try {
        localStorage.setItem(k, v);
    } catch {
        /* ignore */
    }
};

export function Deposits() {
    const [group, setGroup] = useHashTab(TABS);
    const [search, setSearch] = useState("");
    const [limit, setLimit] = useState(PAGE);
    const q = useQuery({
        queryKey: ["admin-deposits", limit],
        queryFn: () => api<AdminDeposit[]>(`/admin/deposits?limit=${limit}`),
        refetchInterval: 30_000,
    });
    const pools = useQuery({
        queryKey: ["admin-pools"],
        queryFn: () => api<AdminPools>("/admin/pools"),
    });

    const all = q.data ?? [];
    const inGroup = (d: AdminDeposit, g: Group) =>
        g === "all" ||
        (GROUPS[g] as readonly string[]).includes(d.intent.status);
    const rows = all.filter((d) => inGroup(d, group));
    // Rows the search leaves out are hidden, not removed: an open panel keeps its input.
    const found = rows.filter((d) => matchesUser(search, d));

    return (
        <div className="space-y-4">
            {all.some((d) => d.chainId === undefined) && (
                <Warn>
                    The API is an older version without chain IDs, so vault and
                    transaction links are off. Redeploy the backend.
                </Warn>
            )}
            <div className="flex flex-wrap items-start justify-between gap-3">
                <Segmented
                    label="Deposit status"
                    value={group}
                    onChange={setGroup}
                    options={TABS.map((g) => ({
                        id: g,
                        label: tabName(g),
                        count:
                            g === "all"
                                ? undefined
                                : all.filter((d) => inGroup(d, g)).length,
                    }))}
                />
                <div className="flex items-start gap-2">
                    <FindUser value={search} onChange={setSearch} />
                    <CheckVaults />
                </div>
            </div>
            {q.isLoading && <Hint>Loading…</Hint>}
            <ErrorText error={q.error} />
            {!q.isLoading && found.length === 0 && (
                <Hint>
                    {!search.trim()
                        ? "Nothing here."
                        : group === "all"
                          ? "No deposits for this user."
                          : `No deposits for this user in "${tabName(group)}".`}
                </Hint>
            )}
            <div className="flex flex-col gap-3">
                {rows.map((d) => (
                    <div key={d.intent.id} hidden={!found.includes(d)}>
                        <DepositRow d={d} pools={pools.data} />
                    </div>
                ))}
            </div>
            <ShowMore
                count={q.data?.length ?? 0}
                limit={limit}
                onMore={() => setLimit(limit + PAGE)}
            />
        </div>
    );
}

type ScanResult = {
    chains: {
        chain: string;
        funded?: number;
        found?: number;
        error?: string;
    }[];
};

function CheckVaults() {
    const qc = useQueryClient();
    const scan = useAction({
        mutationFn: (_, key) =>
            api<ScanResult>("/admin/scan", { method: "POST", key }),
        onSuccess: () => {
            for (const k of ["admin-deposits", "admin-transfers"])
                qc.invalidateQueries({ queryKey: [k] });
        },
    });
    return (
        <div className="flex flex-col items-end gap-1">
            <Button
                title="Reads every vault's balance. Vaults that hold tokens are scanned for new deposits."
                disabled={scan.isPending}
                onClick={() => scan.mutate()}
            >
                {scan.isPending ? "Checking…" : "Check vaults"}
            </Button>
            {scan.data?.chains.map((c) => (
                <p key={c.chain} className="text-right text-xs">
                    {c.chain}:{" "}
                    {c.error ? (
                        <span className="text-[var(--bad)]">{c.error}</span>
                    ) : (
                        `${c.funded} funded vault(s), ${c.found} new transfer(s)`
                    )}
                </p>
            ))}
            <ErrorText error={scan.error} />
        </div>
    );
}

function DepositRow({ d, pools }: { d: AdminDeposit; pools?: AdminPools }) {
    const qc = useQueryClient();
    const i = d.intent;
    const [panel, setPanel] = useState<
        "" | "batch" | "sweep" | "activate" | "reject"
    >("");
    const refresh = () => {
        setPanel("");
        for (const k of ["admin-deposits", "admin-pools", "admin-transfers"])
            qc.invalidateQueries({ queryKey: [k] });
    };

    const who = d.username ? `@${d.username}` : d.telegramId;
    const intended = `${formatUnits(i.intendedAmount, d.decimals, 2)} ${d.symbol}`;
    const canReject = [
        "transfer_detected",
        "awaiting_user_approval",
        "ready_to_activate",
    ].includes(i.status);

    return (
        <Card className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <UserLink id={i.userId}>{who}</UserLink>
                    <div className="text-xs text-[var(--hint)]">
                        {new Date(i.createdAt).toLocaleString()}
                    </div>
                </div>
                <Badge status={i.status} />
            </div>
            <Steps status={i.status} />
            <dl className="grid grid-cols-2 gap-3 text-sm tnum sm:grid-cols-4">
                <div>
                    <dt className="text-xs text-[var(--hint)]">Intended</dt>
                    <dd>{intended}</dd>
                </div>
                <div>
                    <dt className="text-xs text-[var(--hint)]">Confirmed</dt>
                    <dd>
                        {i.confirmedAmount
                            ? `${formatUnits(i.confirmedAmount, d.decimals, 2)} ${d.symbol}`
                            : "–"}
                        {i.confirmedAmountUsd &&
                            ` ($${fmtUsd(i.confirmedAmountUsd)})`}
                    </dd>
                </div>
                <div>
                    <dt className="text-xs text-[var(--hint)]">Vault</dt>
                    <dd>{d.vaultDeployed ? "deployed" : "not deployed"}</dd>
                </div>
                <div>
                    <dt className="text-xs text-[var(--hint)]">Expires</dt>
                    <dd>{new Date(i.expiresAt).toLocaleString()}</dd>
                </div>
            </dl>
            <div className="text-sm">
                <span className="text-[var(--hint)]">Vault address: </span>
                <Onchain value={d.vaultAddress} chainId={d.chainId} />
            </div>
            {i.sweepTxHash && (
                <div className="text-sm">
                    <span className="text-[var(--hint)]">Sweep tx: </span>
                    <Onchain value={i.sweepTxHash} chainId={d.chainId} />
                </div>
            )}
            {i.rejectionReason && (
                <div className="text-sm text-[var(--bad)]">
                    {i.rejectionReason}
                </div>
            )}
            {i.status === "awaiting_user_approval" && (
                <Hint>
                    Waiting for the user to approve the different amount.
                </Hint>
            )}

            <div className="flex flex-wrap gap-2">
                {i.status === "transfer_detected" && (
                    <>
                        <Button
                            onClick={() =>
                                setPanel(panel === "batch" ? "" : "batch")
                            }
                        >
                            1. Safe batch
                        </Button>
                        <Button
                            variant="ghost"
                            onClick={() =>
                                setPanel(panel === "sweep" ? "" : "sweep")
                            }
                        >
                            2. Record sweep
                        </Button>
                    </>
                )}
                {i.status === "ready_to_activate" && (
                    <Button
                        onClick={() =>
                            setPanel(panel === "activate" ? "" : "activate")
                        }
                    >
                        Activate…
                    </Button>
                )}
                {canReject && (
                    <Button
                        variant="danger"
                        onClick={() =>
                            setPanel(panel === "reject" ? "" : "reject")
                        }
                    >
                        Reject…
                    </Button>
                )}
            </div>

            {panel === "batch" && <BatchPanel d={d} />}
            {panel === "sweep" && <SweepPanel d={d} onDone={refresh} />}
            {panel === "activate" && (
                <ActivatePanel
                    d={d}
                    pools={pools}
                    onDone={refresh}
                    onCancel={() => setPanel("")}
                />
            )}
            {panel === "reject" && <RejectPanel d={d} onDone={refresh} />}
        </Card>
    );
}

const STEPS = ["Intent", "Transfer detected", "Swept", "Active"];
const STEP_OF: Record<string, number> = {
    intent: 0,
    transfer_detected: 1,
    awaiting_user_approval: 1,
    ready_to_activate: 2,
    swept_and_confirmed: 3,
};

// Where a deposit is in its life: intent -> transfer -> sweep -> active.
function Steps({ status }: { status: string }) {
    const at = STEP_OF[status];
    if (at === undefined) return null; // closed deposits have no progress
    return (
        <ol className="grid grid-cols-4 gap-2" aria-label="Progress">
            {STEPS.map((label, k) => (
                <li
                    key={label}
                    aria-current={k === at ? "step" : undefined}
                    className="flex flex-col gap-1.5"
                >
                    <div
                        className="h-1.5 rounded-full"
                        style={{
                            background: k <= at ? "var(--btn)" : "var(--track)",
                        }}
                    />
                    <span
                        className={`text-xs ${k === at ? "font-semibold text-[var(--fg)]" : "text-[var(--hint)]"}`}
                    >
                        {label}
                    </span>
                </li>
            ))}
        </ol>
    );
}

function BatchPanel({ d }: { d: AdminDeposit }) {
    const [to, setTo] = useState(lsGet("nar.treasury"));
    const [native, setNative] = useState(false);
    const [copied, copy] = useCopy();
    const build = useMutation({
        mutationFn: () =>
            api<SweepBatch>(
                `/admin/vaults/${d.intent.vaultId}/sweep-calldata`,
                {
                    method: "POST",
                    body: {
                        to: to.trim(),
                        items: [{ assetId: d.intent.assetId, amount: "max" }],
                        includeNative: native,
                    },
                },
            ),
        onSuccess: () => lsSet("nar.treasury", to.trim()),
    });
    const b = build.data;
    const json = b ? JSON.stringify(b.safeBatch, null, 2) : "";
    const download = () =>
        downloadJson(`sweep-${d.vaultAddress.slice(0, 8)}.json`, b!.safeBatch);
    return (
        <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4">
            <label className="block text-sm">
                Destination (treasury) address
                <Input
                    value={to}
                    onChange={(e) => setTo(e.target.value)}
                    placeholder="0x…"
                    className="mt-1 font-mono"
                />
            </label>
            <label className="flex items-center gap-2 text-sm">
                <input
                    type="checkbox"
                    checked={native}
                    onChange={(e) => setNative(e.target.checked)}
                />{" "}
                Also sweep native coin
            </label>
            <ErrorText error={build.error} />
            <Button
                disabled={!ADDR.test(to.trim()) || build.isPending}
                onClick={() => build.mutate()}
            >
                {build.isPending ? "Building…" : "Build batch"}
            </Button>
            {b && (
                <div className="space-y-2 text-sm">
                    <div>
                        Chain <b>{b.chainId}</b> · to{" "}
                        <Onchain value={b.destination} chainId={b.chainId} />
                    </div>
                    {b.tokens.map((t, k) => (
                        <div key={t}>
                            Token <Onchain value={t} chainId={b.chainId} />{" "}
                            <b className="tnum">
                                {formatUnits(b.amounts[k], d.decimals, 6)}
                            </b>{" "}
                            {d.symbol}
                        </div>
                    ))}
                    <ul className="list-disc pl-5 text-[var(--hint)]">
                        {b.transactions.map((t, k) => (
                            <li key={k}>{t.description}</li>
                        ))}
                    </ul>
                    <div className="flex gap-2">
                        <Button onClick={download}>Download JSON</Button>
                        <Button
                            variant="ghost"
                            className="w-28"
                            onClick={() => copy(json)}
                        >
                            {copied || "Copy JSON"}
                        </Button>
                        <span role="status" className="sr-only">
                            {copied}
                        </span>
                    </div>
                </div>
            )}
        </div>
    );
}

function SweepPanel({ d, onDone }: { d: AdminDeposit; onDone: () => void }) {
    const [hash, setHash] = useState("");
    const [amt, setAmt] = useState("");
    const parsed = amt ? parseUnits(amt, d.decimals) : undefined;
    const go = useAction({
        mutationFn: (_, key) =>
            api(`/admin/deposits/${d.intent.id}/sweep`, {
                method: "POST",
                key,
                body: {
                    sweepTxHash: hash.trim(),
                    ...(parsed ? { confirmedAmount: parsed.toString() } : {}),
                },
            }),
        onSuccess: onDone,
    });
    return (
        <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4">
            <label className="block text-sm">
                Sweep tx hash
                <Input
                    placeholder="0x…"
                    value={hash}
                    onChange={(e) => setHash(e.target.value)}
                    className="mt-1 font-mono"
                />
            </label>
            <label className="block text-sm">
                Confirmed amount in {d.symbol}
                <Input
                    placeholder={
                        d.intent.confirmedAmount
                            ? `${formatExact(d.intent.confirmedAmount, d.decimals)} if empty`
                            : "Optional"
                    }
                    inputMode="decimal"
                    value={amt}
                    onChange={(e) => setAmt(e.target.value)}
                    className="mt-1 tnum"
                />
            </label>
            {amt && parsed === null && (
                <p role="alert" className="text-sm text-[var(--bad)]">
                    Invalid amount.
                </p>
            )}
            <ErrorText error={go.error} />
            <Button
                disabled={
                    !HASH.test(hash.trim()) || parsed === null || go.isPending
                }
                onClick={() => go.mutate()}
            >
                {go.isPending ? "Verifying…" : "Record sweep"}
            </Button>
        </div>
    );
}

function ActivatePanel({
    d,
    pools,
    onDone,
    onCancel,
}: {
    d: AdminDeposit;
    pools?: AdminPools;
    onDone: () => void;
    onCancel: () => void;
}) {
    const nav = pools?.totalAssetsUsd;
    const fund = useFundTotal(nav);
    const { total } = fund;
    const { value: t6, big } = checkTotal(total, nav ?? 0n);
    const go = useAction({
        mutationFn: (_, key) =>
            api(`/admin/deposits/${d.intent.id}/activate`, {
                method: "POST",
                key,
                body: {
                    reportedTotalUsd: t6!.toString(),
                    lastTotalUsd: fund.base,
                },
            }),
        onSuccess: onDone,
    });
    return (
        <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4">
            <TotalField
                label="Total managed funds, excluding this deposit (USD)"
                total={total}
                onChange={fund.type}
                pools={pools}
            />
            {fund.changed && (
                <StaleTotal
                    nav={nav!}
                    typed={fund.typed}
                    onConfirm={() => {
                        fund.confirm();
                        go.reset();
                    }}
                />
            )}
            {big && (
                <div role="alert">
                    <Warn>
                        Over 10% change. Check the number, then run a settlement
                        before activating.
                    </Warn>
                </div>
            )}
            <InTransit pools={pools} />
            <ErrorText error={go.error} />
            <div className="flex flex-wrap gap-2">
                {big && (
                    <Button
                        disabled={!fund.ready}
                        onClick={() => {
                            location.hash = `settlement?total=${formatExact(t6!, 6)}`;
                        }}
                    >
                        Run settlement at ${fmtUsd(t6!)}
                    </Button>
                )}
                <Button
                    variant={big ? "ghost" : "primary"}
                    disabled={t6 === null || big || !fund.ready || go.isPending}
                    onClick={() => go.mutate()}
                >
                    {go.isPending ? "Activating…" : "Activate deposit"}
                </Button>
                <Button variant="ghost" onClick={onCancel}>
                    Cancel
                </Button>
            </div>
        </div>
    );
}

function RejectPanel({ d, onDone }: { d: AdminDeposit; onDone: () => void }) {
    const [reason, setReason] = useState("");
    const go = useAction({
        mutationFn: (_, key) =>
            api(`/admin/deposits/${d.intent.id}/reject`, {
                method: "POST",
                key,
                body: { reason: reason.trim() },
            }),
        onSuccess: onDone,
    });
    return (
        <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4">
            <label className="block text-sm">
                Reason
                <Input
                    value={reason}
                    maxLength={500}
                    onChange={(e) => setReason(e.target.value)}
                    className="mt-1"
                />
            </label>
            <ErrorText error={go.error} />
            <Button
                variant="danger"
                disabled={!reason.trim() || go.isPending}
                onClick={() => go.mutate()}
            >
                Reject deposit
            </Button>
        </div>
    );
}
