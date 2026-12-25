import { fmtDate } from "../lib/dates";
import { useEffect, useRef, useState } from "react";
import {
    keepPreviousData,
    useMutation,
    useQuery,
    useQueryClient,
} from "@tanstack/react-query";
import { api } from "../lib/api";
import { bpsPct, fmtUsd, pct } from "../lib/money";
import {
    POOL_APY_BPS,
    POOL_LABEL,
    USER_POOLS,
    type AccessStatus,
    type Lot,
    type Performance,
    type PoolKey,
} from "../lib/types";
import { usePortfolio, useRelocks, useWithdrawals } from "../lib/queries";
import {
    Button,
    Card,
    Chevron,
    Details,
    ErrorText,
    Hint,
    LoadError,
    Segmented,
    Sheet,
    Skeleton,
    StatusBadge,
    TIER_COLOR,
} from "../components/ui";
import { Sparkline } from "../components/Sparkline";
import type { Tab } from "../App";

const RANGES = [
    { id: "1w", label: "1W", when: "this week" },
    { id: "1m", label: "1M", when: "this month" },
    { id: "3m", label: "3M", when: "in 3 months" },
    { id: "1y", label: "1Y", when: "this year" },
    { id: "all", label: "All", when: "all time" },
] as const;
type Range = (typeof RANGES)[number]["id"];
const PENDING_TEXT: Record<string, string> = {
    intent: "Waiting for your transfer",
    awaiting_user_approval: "Needs your approval",
};

// One card per tier the user holds money in.
function tierCards(lots: Lot[]) {
    const now = Date.now();
    return USER_POOLS.map((pool) => {
        const ls = lots.filter((l) => l.pool === pool);
        const value = ls.reduce((s, l) => s + BigInt(l.valueUsd), 0n);
        const reserved = ls.reduce((s, l) => s + BigInt(l.reservedUsd), 0n);
        const next = ls
            .filter((l) => l.maturesAt && new Date(l.maturesAt).getTime() > now)
            .sort((a, b) => a.maturesAt!.localeCompare(b.maturesAt!))[0];
        // Progress toward the soonest unlock; liquid and matured tiers are full.
        const progress = next
            ? Math.min(
                  100,
                  Math.max(
                      0,
                      ((now - new Date(next.openedAt).getTime()) /
                          (new Date(next.maturesAt!).getTime() -
                              new Date(next.openedAt).getTime())) *
                          100,
                  ),
              )
            : 100;
        // Liquid shows one line; a locked tier keeps its date next to a reservation.
        const note =
            pool === "liquid"
                ? reserved > 0n
                    ? null
                    : "Withdraw any time"
                : next
                  ? `Unlocks ${fmtDate(next.maturesAt!)}`
                  : "Unlocked";
        return {
            pool,
            value,
            reserved,
            progress,
            note,
            unlocks: next?.maturesAt,
        };
    }).filter((t) => t.value > 0n);
}

export function Home({
    go,
    access,
}: {
    go: (t: Tab) => void;
    access?: AccessStatus; // set only in the demo app
}) {
    const [range, setRange] = useState<Range>("1m");
    const [tip, setTip] = useState(false);
    // Tapping the gain pill switches it between percent and dollars.
    const [inUsd, setInUsd] = useState(false);
    const [openTier, setOpenTier] = useState<PoolKey | null>(null);
    const tipRef = useRef<HTMLDivElement>(null);
    // Any tap outside the APY pill or its tip closes the tip.
    useEffect(() => {
        if (!tip) return;
        const close = (e: PointerEvent) => {
            if (!tipRef.current?.contains(e.target as Node)) setTip(false);
        };
        document.addEventListener("pointerdown", close);
        return () => document.removeEventListener("pointerdown", close);
    }, [tip]);
    const pf = usePortfolio();
    const wd = useWithdrawals();
    const rl = useRelocks();
    const perf = useQuery({
        queryKey: ["performance", range],
        queryFn: () => api<Performance>(`/me/performance?range=${range}`),
        placeholderData: keepPreviousData,
    });

    if (pf.isPending) return <Skeleton />;
    if (pf.error && !pf.data)
        return (
            <div className="flex flex-col gap-4">
                <header className="hero -mx-4 -mt-4 flex flex-col gap-3.5 rounded-b-[28px] px-5 pt-6 pb-5 text-white">
                    <span className="text-[13px] leading-7 opacity-85">
                        Total balance
                    </span>
                    <div className="display text-[46px] leading-none font-bold">
                        –
                    </div>
                </header>
                <LoadError queries={[["your balance", pf]]} />
            </div>
        );
    const p = pf.data!;
    const ret = perf.data?.cumulativeReturn;
    const gain = BigInt(perf.data?.gainUsd ?? 0);
    const when = RANGES.find((r) => r.id === range)!.when;
    const manager = BigInt(p.managerAvailableUsd);
    const pending = p.pendingDeposits;
    const wdOpen = (wd.data ?? []).filter((w) => w.status === "pending");
    const rlOpen = (rl.data ?? []).filter((r) => r.status === "pending");
    const cards = tierCards(p.lots);
    const opened = cards.find((c) => c.pool === openTier);

    return (
        <div className="flex flex-col gap-4">
            <header className="hero -mx-4 -mt-4 flex flex-col gap-3.5 rounded-b-[28px] px-5 pt-6 pb-5 text-white">
                <div className="relative flex items-center justify-between">
                    <span className="text-[13px] opacity-85">
                        Total balance
                    </span>
                    <div ref={tipRef}>
                        <button
                            onClick={() => setTip(!tip)}
                            aria-expanded={tip}
                            aria-label="What is projected APY?"
                            className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full bg-white/20 pr-2.5 pl-3 text-xs font-semibold"
                        >
                            {p.projectedApyBps === null
                                ? "APY"
                                : `${bpsPct(p.projectedApyBps)} APY`}
                            <span
                                aria-hidden="true"
                                className="flex h-4 w-4 items-center justify-center rounded-full bg-white text-[11px] font-extrabold text-[#3A3FA8]"
                            >
                                i
                            </span>
                        </button>
                        {tip && (
                            <div
                                role="tooltip"
                                className="absolute top-9 right-0 z-10 w-60 rounded-[14px] bg-[var(--card)] px-3.5 py-3 text-[13px] leading-snug text-[var(--fg)] shadow-xl"
                            >
                                <b>Projected APY</b> is the target rate of your
                                tiers. Returns are not guaranteed and can be
                                negative.
                                {p.historicalApy !== null && (
                                    <> Actual so far: {pct(p.historicalApy)}.</>
                                )}
                            </div>
                        )}
                    </div>
                </div>
                <div className="display text-[46px] leading-none font-bold tracking-tight">
                    ${fmtUsd(p.totalBalanceUsd)}
                </div>
                {ret !== null && ret !== undefined && (
                    <div>
                        <button
                            onClick={() => setInUsd(!inUsd)}
                            className={`inline-block cursor-pointer rounded-full px-3 py-1 text-sm font-bold ${(inUsd ? gain < 0n : ret < 0) ? "bg-[#FDE7E4] text-[#B42318]" : "bg-[#E3F4EA] text-[#0F7B4D]"}`}
                        >
                            {signed(ret, inUsd ? gain : null)} {when}
                        </button>
                    </div>
                )}
                <Sparkline
                    values={perf.data?.points.map((x) => x.index) ?? []}
                    stroke="#FFFFFF"
                />
                <Segmented
                    label="Range"
                    options={RANGES}
                    value={range}
                    onChange={setRange}
                    onHero
                />
            </header>

            {access && <AccessCard access={access} />}
            {pending.length > 0 && (
                <InProgress
                    title={count(pending.length, "deposit")}
                    note={
                        PENDING_TEXT[
                            (
                                pending.find(
                                    (p) =>
                                        p.status === "awaiting_user_approval",
                                ) ?? pending[0]
                            ).status
                        ] ?? "Being confirmed"
                    }
                    onClick={() => go("deposit")}
                />
            )}
            {wdOpen.length > 0 && (
                <InProgress
                    title={count(wdOpen.length, "withdrawal")}
                    note={
                        wdOpen.some((w) => w.awaitingUserAt)
                            ? "Needs your OK"
                            : wdOpen.every((w) => w.lockedAt)
                              ? "Being paid"
                              : "Waiting for review"
                    }
                    onClick={() => go("history")}
                />
            )}
            {rlOpen.length > 0 && (
                <InProgress
                    title={count(rlOpen.length, "relock")}
                    note="Applies at the next settlement"
                    onClick={() => go("history")}
                />
            )}

            {cards.length === 0 ? (
                <>
                    <Button
                        size="lg"
                        className="w-full"
                        onClick={() => go("deposit")}
                    >
                        Make your first deposit
                    </Button>
                    <h2 className="display text-xl font-bold">Tiers</h2>
                    <div className="grid grid-cols-2 gap-2.5">
                        {USER_POOLS.map((pool) => (
                            <div
                                key={pool}
                                className={TIER_CARD}
                                style={{ color: TIER_COLOR[pool] }}
                            >
                                <TierName pool={pool} />
                                <span className="display text-xl font-bold text-[var(--fg)]">
                                    {bpsPct(POOL_APY_BPS[pool])}
                                </span>
                                <span className="text-xs text-[var(--hint)]">
                                    target APY
                                </span>
                                <span className="text-xs text-[var(--hint)]">
                                    {pool === "liquid"
                                        ? "Withdraw any time"
                                        : `Locked ${POOL_LABEL[pool]}`}
                                </span>
                            </div>
                        ))}
                    </div>
                </>
            ) : (
                <>
                    <h2 className="display text-xl font-bold">Your tiers</h2>
                    <div className="grid grid-cols-2 gap-2.5">
                        {cards.map((c) => (
                            <button
                                key={c.pool}
                                onClick={() => setOpenTier(c.pool)}
                                aria-haspopup="dialog"
                                className={`relative cursor-pointer text-left ${TIER_CARD}`}
                                style={{ color: TIER_COLOR[c.pool] }}
                            >
                                <span className="absolute top-4 right-3 flex -rotate-90">
                                    <Chevron open />
                                </span>
                                <TierName pool={c.pool} />
                                <span className="display text-xl font-bold text-[var(--fg)]">
                                    ${fmtUsd(c.value)}
                                </span>
                                <span className="text-xs text-[var(--hint)]">
                                    {bpsPct(POOL_APY_BPS[c.pool])} target APY
                                </span>
                                <span className="h-1.5 w-full rounded-full bg-[var(--track)]">
                                    <span
                                        className="block h-1.5 rounded-full bg-current"
                                        style={{ width: `${c.progress}%` }}
                                    />
                                </span>
                                {c.note && (
                                    <span className="text-xs text-[var(--hint)]">
                                        {c.note}
                                    </span>
                                )}
                                {c.reserved > 0n && (
                                    <span className="text-xs text-[var(--warn)]">
                                        ${fmtUsd(c.reserved)} reserved
                                    </span>
                                )}
                            </button>
                        ))}
                    </div>
                </>
            )}
            {opened && (
                <Sheet
                    label={`${POOL_LABEL[opened.pool]} details`}
                    onClose={() => setOpenTier(null)}
                >
                    {(close) => (
                        <>
                            <div className="flex items-start justify-between gap-3">
                                <h2 className="text-lg font-bold">
                                    {POOL_LABEL[opened.pool]}
                                </h2>
                                <span className="text-xl font-bold">
                                    ${fmtUsd(opened.value)}
                                </span>
                            </div>
                            <Details
                                rows={[
                                    [
                                        "Target APY",
                                        bpsPct(POOL_APY_BPS[opened.pool]),
                                    ],
                                    ...(opened.unlocks
                                        ? [
                                              [
                                                  "Unlocks",
                                                  fmtDate(opened.unlocks),
                                              ] as const,
                                          ]
                                        : []),
                                    ...(opened.reserved > 0n
                                        ? [
                                              [
                                                  "Reserved",
                                                  `$${fmtUsd(opened.reserved)}`,
                                              ] as const,
                                          ]
                                        : []),
                                    // Only an active lock has an unlock date ahead.
                                    ...(opened.unlocks
                                        ? [
                                              [
                                                  "Early withdrawal fee",
                                                  "10%",
                                              ] as const,
                                          ]
                                        : []),
                                ]}
                            />
                            <div className="flex flex-col gap-2.5">
                                {opened.pool !== "lock_3m" && (
                                    <Button
                                        size="lg"
                                        onClick={() => go("relock")}
                                    >
                                        Relock
                                    </Button>
                                )}
                                <Button
                                    size={
                                        opened.pool === "lock_3m" ? "lg" : "md"
                                    }
                                    variant={
                                        opened.pool === "lock_3m"
                                            ? "primary"
                                            : "ghost"
                                    }
                                    onClick={() => go("withdraw")}
                                >
                                    Withdraw
                                </Button>
                                <Button variant="ghost" onClick={close}>
                                    Close
                                </Button>
                            </div>
                        </>
                    )}
                </Sheet>
            )}

            {manager > 0n && (
                <button
                    onClick={() => go("withdraw")}
                    className="flex cursor-pointer flex-col gap-2 rounded-[18px] border-[1.5px] border-dashed border-[var(--mgr)] bg-[var(--mgr-soft)] p-4 text-left"
                >
                    <span className="flex items-center justify-between">
                        <span className="font-bold">Manager funds</span>
                        <span className="rounded-full bg-[var(--mgr)] px-2.5 py-0.5 text-[11px] font-bold tracking-wide text-[var(--mgr-soft)]">
                            ADMIN
                        </span>
                    </span>
                    <span className="display text-[26px] font-bold">
                        ${fmtUsd(manager)}
                    </span>
                    <span className="text-xs text-[var(--hint)]">
                        Not counted in your total balance. Withdraw it any time,
                        no fee →
                    </span>
                </button>
            )}
        </div>
    );
}

const TIER_CARD =
    "flex min-w-0 flex-col items-start gap-1.5 rounded-[18px] border border-[var(--line)] bg-[var(--card)] p-3.5";

const TierName = ({ pool }: { pool: PoolKey }) => (
    <span className="rounded-full bg-current/15 px-2.5 py-0.5 text-xs font-semibold">
        {POOL_LABEL[pool]}
    </span>
);

// "+0.71%" or, given dollars, "+$85.20"; each keeps its own sign.
const signed = (ret: number, usd: bigint | null) => {
    const n = usd === null ? ret : Number(usd);
    const sign = n > 0 ? "+" : n < 0 ? "−" : "";
    return usd === null
        ? `${sign}${pct(Math.abs(ret))}`
        : `${sign}$${fmtUsd(usd < 0n ? -usd : usd)}`;
};

const count = (n: number, what: string) =>
    `${n} ${what}${n === 1 ? "" : "s"} in progress`;

const InProgress = ({
    title,
    note,
    onClick,
}: {
    title: string;
    note: string;
    onClick: () => void;
}) => (
    <button
        onClick={onClick}
        className="flex cursor-pointer items-center gap-2.5 rounded-2xl border border-[var(--line)] bg-[var(--card)] px-4 py-3.5 text-left"
    >
        <span className="h-2.5 w-2.5 rounded-full bg-[var(--warn)]" />
        <span className="flex-1">
            <span className="block font-semibold">{title}</span>
            <span className="block text-xs text-[var(--hint)]">{note}</span>
        </span>
        <span className="text-[var(--hint)]">→</span>
    </button>
);

// Demo app only: where the user's access request stands, and the one button
// in the demo that reaches the server.
function AccessCard({ access }: { access: AccessStatus }) {
    const qc = useQueryClient();
    const ask = useMutation({
        mutationFn: () =>
            api<AccessStatus>("/me/access-request", { method: "POST" }),
        onSuccess: (r) => qc.setQueryData(["access"], r),
    });
    const canRequest = "canRequest" in access && access.canRequest;
    const text =
        access.status === "pending"
            ? "Request sent. We'll message you in Telegram once it's reviewed."
            : access.status === "blocked"
              ? "Your account is blocked."
              : access.status === "rejected"
                ? canRequest
                    ? "Your last request was declined. You can ask again."
                    : `Your request was declined. You can ask again on ${new Date(access.retryAt).toLocaleDateString(undefined, { day: "numeric", month: "long" })}.`
                : "NAR is invite-only. Ask for access and we'll message you in Telegram once it's reviewed.";
    return (
        <Card className="flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
                <h2 className="font-bold">Access</h2>
                <StatusBadge status={access.status} />
            </div>
            <p
                className={`text-sm ${access.status === "blocked" ? "text-[var(--bad)]" : ""}`}
            >
                {text}
            </p>
            <Hint>
                You're looking at a demo. The numbers are examples and nothing
                you do here is sent.
            </Hint>
            {canRequest && (
                <Button disabled={ask.isPending} onClick={() => ask.mutate()}>
                    {ask.isPending
                        ? "Sending…"
                        : access.status === "rejected"
                          ? "Request again"
                          : "Request access"}
                </Button>
            )}
            <ErrorText error={ask.error} />
        </Card>
    );
}
