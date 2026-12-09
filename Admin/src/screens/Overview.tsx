import { Fragment, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { bpsPct, fmtUsd, pct } from "../lib/money";
import {
    POOL_NAME,
    type AdminPerformance,
    type AdminPoolUser,
    type AdminPools,
} from "../lib/types";
import type { Tab, useCounts } from "../App";
import {
    Button,
    ErrorText,
    Hint,
    Panel,
    Segmented,
    TD,
    TH,
    toneOf,
} from "../components/ui";

const RANGES = [
    { id: "1w", label: "1W" },
    { id: "1m", label: "1M" },
    { id: "3m", label: "3M" },
    { id: "1y", label: "1Y" },
    { id: "all", label: "All" },
] as const;
type Range = (typeof RANGES)[number]["id"];

const Stat = ({
    label,
    value,
    color,
    stale,
}: {
    label: string;
    value: string;
    color?: string;
    stale?: boolean;
}) => (
    <div
        aria-busy={stale}
        className={`flex flex-col gap-1.5 rounded-2xl border border-[var(--line)] bg-[var(--card)] p-[18px] transition-opacity ${stale ? "opacity-50" : ""}`}
    >
        <div className="text-[13px] text-[var(--hint)]">{label}</div>
        <div className="display text-2xl font-semibold" style={{ color }}>
            {value}
        </div>
    </div>
);

export function Overview({
    counts,
    go,
}: {
    counts: ReturnType<typeof useCounts>;
    go: (t: Tab) => void;
}) {
    const [range, setRange] = useState<Range>("1m");
    // One pool's user list open at a time.
    const [open, setOpen] = useState<string | null>(null);
    const pools = useQuery({
        queryKey: ["admin-pools"],
        queryFn: () => api<AdminPools>("/admin/pools"),
        refetchInterval: 60_000,
    });
    const perf = useQuery({
        queryKey: ["admin-perf", range],
        // Keep the last range's numbers while the next one loads, so the
        // cards never vanish and the total card never fills the row.
        placeholderData: keepPreviousData,
        queryFn: () =>
            api<AdminPerformance>(`/admin/performance?range=${range}`),
    });

    if (pools.isLoading) return <Hint>Loading…</Hint>;
    if (pools.error) return <ErrorText error={pools.error} />;
    const p = pools.data!;
    const perfBy = new Map(perf.data?.pools.map((x) => [x.pool, x]));
    const total = BigInt(p.totalAssetsUsd);
    const rangeLabel =
        range === "all"
            ? "all time"
            : RANGES.find((r) => r.id === range)!.label;
    // Net P&L: loss is stored negative; bonuses move value between pools and net to zero.
    const delta = perf.data
        ? BigInt(perf.data.participantYieldUsd) +
          BigInt(perf.data.managerExcessUsd) +
          BigInt(perf.data.lossUsd)
        : 0n;
    const todo = [
        counts.support > 0 && {
            text: `${counts.support} unanswered chat${counts.support === 1 ? "" : "s"}`,
            tab: "support" as const,
        },
        counts.access > 0 && {
            text: `${counts.access} access request${counts.access === 1 ? "" : "s"}`,
            tab: "access" as const,
        },
        counts.withdrawals > 0 && {
            text: `${counts.withdrawals} withdrawal${counts.withdrawals === 1 ? "" : "s"} pending`,
            tab: "withdrawals" as const,
        },
        counts.deposits > 0 && {
            text: `${counts.deposits} deposit${counts.deposits === 1 ? "" : "s"} need action`,
            tab: "deposits" as const,
        },
        counts.transfers > 0 && {
            text: `${counts.transfers} unmatched transfer${counts.transfers === 1 ? "" : "s"}`,
            tab: "transfers" as const,
        },
    ].filter((x) => !!x);

    return (
        <div className="flex flex-col gap-5">
            {todo.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 rounded-[14px] border border-[var(--warn-line)] bg-[var(--warn-soft)] px-[18px] py-3.5">
                    <span className="font-semibold text-[var(--warn)]">
                        Needs attention
                    </span>
                    {todo.map((t) => (
                        <button
                            key={t.tab}
                            onClick={() => go(t.tab)}
                            className="cursor-pointer underline-offset-2 hover:underline"
                        >
                            {t.text}
                        </button>
                    ))}
                </div>
            )}

            <div className="flex justify-end">
                <Segmented
                    label="Range"
                    options={RANGES}
                    value={range}
                    onChange={setRange}
                />
            </div>

            <section
                aria-label="Key figures"
                // Fixed columns so the three stats never leave one card alone on a row.
                className="grid grid-cols-1 gap-3 sm:grid-cols-3 xl:grid-cols-5"
            >
                <div className="flex min-w-0 flex-col gap-1.5 rounded-2xl border border-[var(--hero-line)] bg-[var(--hero)] p-5 sm:col-span-3 xl:col-span-2">
                    <div className="text-[13px] font-medium text-[var(--hero-label)]">
                        Total managed
                    </div>
                    <div className="display text-[40px] leading-tight font-semibold tracking-tight">
                        ${fmtUsd(total)}
                    </div>
                </div>
                <Stat
                    label={`Participant yield · ${rangeLabel}`}
                    value={
                        perf.data
                            ? `$${fmtUsd(perf.data.participantYieldUsd)}`
                            : "–"
                    }
                    stale={perf.isPlaceholderData}
                />
                <Stat
                    label={`Manager excess · ${rangeLabel}`}
                    value={
                        perf.data
                            ? `$${fmtUsd(perf.data.managerExcessUsd)}`
                            : "–"
                    }
                    stale={perf.isPlaceholderData}
                />
                <Stat
                    label={`Delta · ${rangeLabel}`}
                    value={
                        perf.data
                            ? `${delta < 0n ? "−" : delta > 0n ? "+" : ""}$${fmtUsd(delta < 0n ? -delta : delta)}`
                            : "–"
                    }
                    color={toneOf(delta)}
                    stale={perf.isPlaceholderData}
                />
            </section>
            <ErrorText error={perf.error} />

            <Panel
                title="Pools"
                right={
                    <span className="text-[13px] text-[var(--hint)]">
                        Return and realized APY over {rangeLabel}
                    </span>
                }
            >
                <div className="overflow-x-auto">
                    <table className="w-full min-w-[680px] border-collapse">
                        <thead>
                            <tr>
                                <th className={TH}>Pool</th>
                                <th className={`${TH} text-right`}>NAV</th>
                                <th className={`${TH} w-[22%]`}>Share</th>
                                <th className={`${TH} text-right`}>
                                    Target APY
                                </th>
                                <th className={`${TH} text-right`}>Return</th>
                                <th className={`${TH} text-right`}>
                                    Realized APY
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {p.pools.map((x) => {
                                const r = perfBy.get(x.pool)?.cumulativeReturn;
                                const share =
                                    total > 0n
                                        ? Number(
                                              (BigInt(x.assetsUsd) * 1000n) /
                                                  total,
                                          ) / 10
                                        : 0;
                                const canOpen = x.pool !== "manager";
                                const isOpen = open === x.pool;
                                return (
                                    <Fragment key={x.pool}>
                                        <tr
                                            onClick={
                                                canOpen
                                                    ? () =>
                                                          setOpen(
                                                              isOpen
                                                                  ? null
                                                                  : x.pool,
                                                          )
                                                    : undefined
                                            }
                                            className={`border-t border-[var(--row)] ${canOpen ? "cursor-pointer hover:bg-[var(--hover)]" : ""}`}
                                        >
                                            <td
                                                className={`${TD} font-semibold`}
                                            >
                                                {canOpen ? (
                                                    <button
                                                        aria-expanded={isOpen}
                                                        className="flex cursor-pointer items-center gap-1.5"
                                                    >
                                                        <span
                                                            aria-hidden="true"
                                                            className={`text-[var(--hint)] transition-transform ${isOpen ? "rotate-90" : ""}`}
                                                        >
                                                            ›
                                                        </span>
                                                        {POOL_NAME[x.pool] ??
                                                            x.pool}
                                                    </button>
                                                ) : (
                                                    <span className="pl-[18px]">
                                                        {POOL_NAME[x.pool] ??
                                                            x.pool}
                                                    </span>
                                                )}
                                            </td>
                                            <td className={`${TD} text-right`}>
                                                ${fmtUsd(x.assetsUsd)}
                                            </td>
                                            <td className={TD}>
                                                <div
                                                    className="h-1.5 rounded-full bg-[var(--track)]"
                                                    title={`${share}%`}
                                                >
                                                    <div
                                                        className="h-1.5 rounded-full bg-[var(--btn)]"
                                                        style={{
                                                            width: `${Math.max(0, Math.min(100, share))}%`,
                                                        }}
                                                    />
                                                </div>
                                            </td>
                                            <td className={`${TD} text-right`}>
                                                {x.apyBps === null
                                                    ? "–"
                                                    : bpsPct(x.apyBps)}
                                            </td>
                                            <td
                                                className={`${TD} text-right font-medium`}
                                                style={{
                                                    color:
                                                        r == null || r === 0
                                                            ? undefined
                                                            : r > 0
                                                              ? "var(--good)"
                                                              : "var(--bad)",
                                                }}
                                            >
                                                {r != null && r > 0 ? "+" : ""}
                                                {pct(r)}
                                            </td>
                                            <td className={`${TD} text-right`}>
                                                {pct(perfBy.get(x.pool)?.apy)}
                                            </td>
                                        </tr>
                                        {isOpen && (
                                            <tr>
                                                <td
                                                    colSpan={6}
                                                    className="bg-[var(--seg)] px-4 py-3"
                                                >
                                                    <PoolUsers pool={x.pool} />
                                                </td>
                                            </tr>
                                        )}
                                    </Fragment>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </Panel>
        </div>
    );
}

const PAGE_USERS = 5;
const day = (d: string) => new Date(d).toLocaleDateString();

// Users holding open lots in a pool, 5 at a time.
function PoolUsers({ pool }: { pool: string }) {
    const [page, setPage] = useState(0);
    const q = useQuery({
        queryKey: ["admin-pool-lots", pool],
        queryFn: () => api<AdminPoolUser[]>(`/admin/pools/${pool}/lots`),
    });
    if (q.isLoading) return <Hint>Loading…</Hint>;
    if (q.error) return <ErrorText error={q.error} />;
    const all = q.data!;
    if (!all.length) return <Hint>No open positions.</Hint>;
    const from = page * PAGE_USERS;
    const shown = all.slice(from, from + PAGE_USERS);
    return (
        <div className="space-y-3">
            <ul className="space-y-2">
                {shown.map((u) => (
                    <li
                        key={u.userId}
                        className="rounded-xl border border-[var(--line)] bg-[var(--card)] px-3.5 py-2.5"
                    >
                        <div className="flex items-baseline justify-between gap-3">
                            <span className="font-semibold">
                                {u.username
                                    ? `@${u.username}`
                                    : `tg ${u.telegramId}`}
                            </span>
                            <span className="font-semibold">
                                ${fmtUsd(u.totalUsd)}
                            </span>
                        </div>
                        <ul className="mt-1 space-y-0.5 text-[13px] text-[var(--hint)]">
                            {u.lots.map((l) => (
                                <li
                                    key={l.lotId}
                                    className="flex justify-between gap-3"
                                >
                                    <span>
                                        Opened {day(l.openedAt)}
                                        {l.maturesAt &&
                                            ` · matures ${day(l.maturesAt)}`}
                                    </span>
                                    <span>
                                        ${fmtUsd(l.valueUsd)} · deposited $
                                        {fmtUsd(l.principalUsd)}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </li>
                ))}
            </ul>
            {all.length > PAGE_USERS && (
                <div className="flex items-center justify-between gap-3 text-[13px]">
                    <span className="text-[var(--hint)]">
                        {from + 1}–{from + shown.length} of {all.length} users
                    </span>
                    <div className="flex gap-2">
                        <Button
                            variant="ghost"
                            disabled={page === 0}
                            onClick={() => setPage(page - 1)}
                        >
                            Previous
                        </Button>
                        <Button
                            variant="ghost"
                            disabled={from + PAGE_USERS >= all.length}
                            onClick={() => setPage(page + 1)}
                        >
                            Next
                        </Button>
                    </div>
                </div>
            )}
        </div>
    );
}
