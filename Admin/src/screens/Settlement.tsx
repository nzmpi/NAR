import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, useAction } from "../lib/api";
import { useHashParam } from "../lib/hash";
import { checkTotal, fmtUsd, parseUnits, signedPct } from "../lib/money";
import type { Tab } from "../App";
import type {
    AdminPools,
    AdminSettlement,
    AdminUser,
    AdminUserPortfolio,
    SettlementPreview,
    SettlementResult,
} from "../lib/types";
import { POOL_NAME } from "../lib/types";
import {
    Button,
    Card,
    ErrorText,
    Hint,
    InTransit,
    Input,
    Select,
    StaleTotal,
    signedUsd,
    toneOf,
    useFundTotal,
} from "../components/ui";

interface Bonus {
    lotId: string;
    // Set instead of lotId for a bonus to a whole user pool.
    pool?: string;
    label: string;
    amount: string;
}
const USER_POOLS = ["liquid", "lock_1m", "lock_2m", "lock_3m"];
export function Settlement({ go }: { go: (t: Tab) => void }) {
    const qc = useQueryClient();
    const pools = useQuery({
        queryKey: ["admin-pools"],
        queryFn: () => api<AdminPools>("/admin/pools"),
    });
    const [preset, setPreset] = useHashParam("total");
    const nav = pools.data?.totalAssetsUsd;
    const fund = useFundTotal(
        nav,
        preset && parseUnits(preset, 6) !== null ? preset : "",
    );
    const value = fund.total;
    const [note, setNote] = useState("");
    const [checked, setChecked] = useState(false);
    const [confirm, setConfirm] = useState(false);
    const [bonuses, setBonuses] = useState<Bonus[]>([]);
    const last = useQuery({
        queryKey: ["admin-settlements", false],
        queryFn: () => api<AdminSettlement[]>("/admin/settlements"),
    });

    const body = (reportedTotalUsd: string) => ({
        reportedTotalUsd,
        confirmLargeMove: checked || undefined,
        lastTotalUsd: fund.base,
        note: note || undefined,
        bonuses: bonuses.some((b) => !b.pool)
            ? bonuses
                  .filter((b) => !b.pool)
                  .map((b) => ({
                      lotId: b.lotId,
                      amountUsd: parseUnits(b.amount, 6)!.toString(),
                  }))
            : undefined,
        poolBonuses: bonuses.some((b) => b.pool)
            ? bonuses
                  .filter((b) => b.pool)
                  .map((b) => ({
                      poolKey: b.pool!,
                      amountUsd: parseUnits(b.amount, 6)!.toString(),
                  }))
            : undefined,
    });
    // Review runs the settlement on the server and rolls it back.
    const preview = useMutation({
        mutationFn: (reportedTotalUsd: string) =>
            api<SettlementPreview>("/admin/settlements/preview", {
                method: "POST",
                body: body(reportedTotalUsd),
            }),
        onSuccess: () => setConfirm(true),
    });
    const run = useAction({
        mutationFn: (reportedTotalUsd: string, key) =>
            api<SettlementResult>("/admin/settlements", {
                method: "POST",
                key,
                body: body(reportedTotalUsd),
            }),
        onSuccess: () => {
            fund.type("");
            setPreset(null);
            setNote("");
            setChecked(false);
            setConfirm(false);
            setBonuses([]);
            for (const k of [
                "admin-pools",
                "admin-perf",
                "admin-user-pf",
                "admin-settlements",
            ])
                qc.invalidateQueries({ queryKey: [k] });
        },
    });

    if (pools.isLoading) return <Hint>Loading…</Hint>;
    if (pools.error) return <ErrorText error={pools.error} />;
    const {
        value: next,
        prev: current,
        diff,
        changePct,
        big,
    } = checkTotal(value, pools.data!.totalAssetsUsd);
    const bonusTotal = bonuses.reduce(
        (s, b) => s + (parseUnits(b.amount, 6) ?? 0n),
        0n,
    );
    const bonusOk =
        bonuses.length === 0 ||
        (diff !== null &&
            diff > 0n &&
            bonuses.every((b) => (parseUnits(b.amount, 6) ?? 0n) > 0n));
    const ok =
        next !== null &&
        next > 0n &&
        (!big || checked) &&
        bonusOk &&
        fund.ready;

    const color = diff === null ? "var(--hint)" : (toneOf(diff) ?? "var(--fg)");
    const prev = last.data?.[0];

    return (
        <div className="flex flex-wrap items-start gap-4">
            <Card className="min-w-0 flex-[3_1_440px] space-y-5 p-6">
                <label className="flex flex-col gap-2">
                    <span className="font-semibold">New total (USD)</span>
                    <span className="flex h-[60px] items-center rounded-[14px] border-2 border-[var(--btn)] bg-[var(--field)] px-4 focus-within:ring-4 focus-within:ring-[var(--accent-soft)]">
                        <span className="display text-[26px] text-[var(--hint)]">
                            $
                        </span>
                        <input
                            inputMode="decimal"
                            value={value}
                            onChange={(e) => {
                                fund.type(e.target.value);
                                setConfirm(false);
                                setChecked(false);
                                if (run.data) run.reset();
                                if (preset) setPreset(null);
                            }}
                            placeholder="e.g. 12500.00"
                            className="display min-w-0 flex-1 bg-transparent pl-1.5 text-[26px] font-semibold outline-none tnum"
                        />
                    </span>
                </label>
                {fund.changed && (
                    <StaleTotal
                        nav={nav!}
                        typed={fund.typed}
                        onConfirm={() => {
                            fund.confirm();
                            // The body changes, so a retry needs a new key.
                            run.rekey();
                            run.reset();
                            preview.reset();
                            setConfirm(false);
                            setChecked(false);
                        }}
                    />
                )}
                <InTransit pools={pools.data} />
                <div className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-px overflow-hidden rounded-[14px] border border-[var(--line)] bg-[var(--line)] tnum">
                    <div className="bg-[var(--card)] px-4 py-3.5">
                        <div className="text-xs text-[var(--hint)]">
                            Last recorded
                        </div>
                        <div className="mt-1 font-semibold">
                            ${fmtUsd(current)}
                        </div>
                    </div>
                    <div className="bg-[var(--card)] px-4 py-3.5">
                        <div className="text-xs text-[var(--hint)]">
                            {diff === null
                                ? "Profit / loss"
                                : diff >= 0n
                                  ? "Profit"
                                  : "Loss"}
                        </div>
                        <div className="mt-1 font-semibold" style={{ color }}>
                            {diff === null ? "–" : signedUsd(diff, fmtUsd)}
                        </div>
                    </div>
                    <div className="bg-[var(--card)] px-4 py-3.5">
                        <div className="text-xs text-[var(--hint)]">Change</div>
                        <div className="mt-1 font-semibold" style={{ color }}>
                            {changePct === null ? "–" : signedPct(changePct)}
                        </div>
                    </div>
                </div>
                {big && (
                    <label className="flex items-center gap-2.5 rounded-xl bg-[var(--warn-soft)] px-3.5 py-3 font-medium text-[var(--warn)]">
                        <input
                            type="checkbox"
                            className="h-[18px] w-[18px]"
                            checked={checked}
                            onChange={(e) => setChecked(e.target.checked)}
                        />
                        Change is over 10%. I have double-checked the number.
                    </label>
                )}

                <div className="space-y-2.5 border-t border-[var(--line)] pt-4">
                    <div className="font-semibold">
                        Bonuses{" "}
                        <span className="font-normal text-[var(--hint)]">
                            · optional
                        </span>
                    </div>
                    {bonuses.map((b, k) => (
                        <div
                            key={k}
                            className="flex items-center gap-2 text-sm"
                        >
                            <span className="flex-1">{b.label}</span>
                            <Input
                                inputMode="decimal"
                                value={b.amount}
                                className="!w-28 tnum"
                                onChange={(e) => {
                                    setBonuses(
                                        bonuses.map((x, j) =>
                                            j === k
                                                ? {
                                                      ...x,
                                                      amount: e.target.value,
                                                  }
                                                : x,
                                        ),
                                    );
                                    setConfirm(false);
                                }}
                            />
                            <Button
                                variant="ghost"
                                onClick={() => {
                                    setBonuses(
                                        bonuses.filter((_, j) => j !== k),
                                    );
                                    setConfirm(false);
                                }}
                            >
                                Remove
                            </Button>
                        </div>
                    ))}
                    {bonuses.length > 0 && (
                        <div className="text-sm tnum">
                            Total bonuses: ${fmtUsd(bonusTotal)}
                        </div>
                    )}
                    {bonuses.length > 0 && !bonusOk && (
                        <p className="text-sm text-[var(--bad)]">
                            Bonuses need a profit and positive amounts.
                        </p>
                    )}
                    <AddBonus
                        onAdd={(b) => {
                            setBonuses([...bonuses, b]);
                            setConfirm(false);
                        }}
                        taken={bonuses.map((b) => b.lotId)}
                    />
                    <AddPoolBonus
                        onAdd={(b) => {
                            setBonuses([...bonuses, b]);
                            setConfirm(false);
                        }}
                        taken={bonuses.map((b) => b.pool ?? "")}
                    />
                </div>

                <label className="flex flex-col gap-1.5 text-sm">
                    <span className="text-[13px] text-[var(--hint)]">
                        Note (optional)
                    </span>
                    <Input
                        value={note}
                        onChange={(e) => setNote(e.target.value)}
                        maxLength={500}
                    />
                </label>
                {confirm && preview.data && <Review p={preview.data} />}
                <ErrorText error={preview.error || run.error} />
                <div className="flex flex-wrap justify-end gap-2">
                    {!confirm ? (
                        <Button
                            className="!h-11 px-6"
                            disabled={!ok || preview.isPending}
                            onClick={() => preview.mutate(next!.toString())}
                        >
                            {preview.isPending ? "Calculating…" : "Review"}
                        </Button>
                    ) : (
                        <>
                            <Button
                                variant="ghost"
                                className="!h-11 px-5"
                                onClick={() => setConfirm(false)}
                            >
                                Back
                            </Button>
                            <Button
                                className="!h-11 px-6"
                                disabled={run.isPending || !fund.ready}
                                onClick={() => run.mutate(next!.toString())}
                            >
                                {run.isPending
                                    ? "Recording…"
                                    : `Confirm $${fmtUsd(next!)}`}
                            </Button>
                        </>
                    )}
                </div>
                {run.data && (
                    <div
                        role="status"
                        className="flex flex-wrap gap-x-6 gap-y-1 rounded-xl bg-[var(--good-soft)] px-3.5 py-3 text-sm"
                    >
                        <span className="font-semibold text-[var(--good)]">
                            Settlement recorded
                        </span>
                        <span>
                            Result{" "}
                            <b className="tnum">
                                {signedUsd(BigInt(run.data.pnlUsd), fmtUsd)}
                            </b>
                        </span>
                        {run.data.convertedLots.length > 0 && (
                            <span>
                                {run.data.convertedLots.length} matured position
                                {run.data.convertedLots.length === 1
                                    ? ""
                                    : "s"}{" "}
                                moved to Liquid
                            </span>
                        )}
                    </div>
                )}
            </Card>
            <aside className="flex min-w-0 flex-[2_1_300px] flex-col gap-3">
                {prev && (
                    <Card className="space-y-3 text-sm tnum">
                        <h2 className="display text-[17px] font-semibold">
                            Last settlement
                        </h2>
                        <div className="flex justify-between gap-3">
                            <span className="text-[var(--hint)]">When</span>
                            <span>
                                {new Date(prev.settledAt).toLocaleString()}
                            </span>
                        </div>
                        <div className="flex justify-between gap-3">
                            <span className="text-[var(--hint)]">Kind</span>
                            <span>{prev.kind}</span>
                        </div>
                        <div className="flex justify-between gap-3">
                            <span className="text-[var(--hint)]">Result</span>
                            <span
                                className="font-semibold"
                                style={{ color: toneOf(BigInt(prev.pnlUsd)) }}
                            >
                                {signedUsd(BigInt(prev.pnlUsd), fmtUsd)}
                            </span>
                        </div>
                        <button
                            onClick={() => go("settlements")}
                            className="cursor-pointer font-semibold text-[var(--link)]"
                        >
                            See history →
                        </button>
                    </Card>
                )}
            </aside>
        </div>
    );
}

// A one-time bonus to every position in a pool, split by value. Paid from the
// manager pool's gain, like position bonuses.
function AddPoolBonus({
    onAdd,
    taken,
}: {
    onAdd: (b: Bonus) => void;
    taken: string[];
}) {
    const [pool, setPool] = useState("");
    const [amount, setAmount] = useState("");
    const amt = parseUnits(amount, 6);
    return (
        <div className="flex flex-wrap gap-2 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4">
            <Select
                aria-label="Pool"
                value={pool}
                onChange={(e) => setPool(e.target.value)}
            >
                <option value="">Whole pool…</option>
                {USER_POOLS.filter((k) => !taken.includes(k)).map((k) => (
                    <option key={k} value={k}>
                        {POOL_NAME[k]}
                    </option>
                ))}
            </Select>
            <Input
                placeholder="Bonus USD"
                aria-label="Pool bonus USD"
                inputMode="decimal"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                className="!w-32 tnum"
            />
            <Button
                variant="ghost"
                disabled={!pool || !amt || amt <= 0n}
                onClick={() => {
                    onAdd({
                        lotId: "",
                        pool,
                        amount,
                        label: `${POOL_NAME[pool]} · whole pool`,
                    });
                    setPool("");
                    setAmount("");
                }}
            >
                Add pool bonus
            </Button>
        </div>
    );
}

function AddBonus({
    onAdd,
    taken,
}: {
    onAdd: (b: Bonus) => void;
    taken: string[];
}) {
    const [search, setSearch] = useState("");
    const [userId, setUserId] = useState("");
    const [lotId, setLotId] = useState("");
    const [amount, setAmount] = useState("");
    const users = useQuery({
        queryKey: ["admin-users"],
        queryFn: () => api<AdminUser[]>("/admin/users"),
    });
    const pf = useQuery({
        queryKey: ["admin-user-pf", userId],
        queryFn: () =>
            api<AdminUserPortfolio>(`/admin/users/${userId}/portfolio`),
        enabled: !!userId,
    });

    const s = search.trim().toLowerCase().replace(/^@/, "");
    const matches = s
        ? (users.data ?? [])
              .filter(
                  (u) =>
                      u.telegramId.includes(s) ||
                      (u.username ?? "").toLowerCase().includes(s),
              )
              .slice(0, 8)
        : [];
    const user = users.data?.find((u) => u.id === userId);
    const lot = pf.data?.lots.find((l) => l.lotId === lotId);
    const amt = parseUnits(amount, 6);

    return (
        <div className="space-y-3 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4">
            <Input
                placeholder="Find user (@username or Telegram ID)"
                aria-label="Find user by @username or Telegram ID"
                value={search}
                onChange={(e) => {
                    setSearch(e.target.value);
                    setUserId("");
                    setLotId("");
                }}
            />
            {!userId && matches.length > 0 && (
                <div className="flex flex-wrap gap-2">
                    {matches.map((u) => (
                        <Button
                            key={u.id}
                            size="sm"
                            variant="ghost"
                            onClick={() => {
                                setUserId(u.id);
                                setSearch(
                                    u.username
                                        ? `@${u.username}`
                                        : u.telegramId,
                                );
                            }}
                        >
                            {u.username ? `@${u.username}` : u.telegramId}
                        </Button>
                    ))}
                </div>
            )}
            {userId && (
                <div className="flex flex-wrap gap-2">
                    <Select
                        aria-label="Position"
                        value={lotId}
                        onChange={(e) => setLotId(e.target.value)}
                    >
                        <option value="">Position…</option>
                        {pf.data?.lots
                            .filter((l) => !taken.includes(l.lotId))
                            .map((l) => (
                                <option key={l.lotId} value={l.lotId}>
                                    {POOL_NAME[l.pool] ?? l.pool} · $
                                    {fmtUsd(l.valueUsd)}
                                </option>
                            ))}
                    </Select>
                    <Input
                        placeholder="Bonus USD"
                        inputMode="decimal"
                        value={amount}
                        onChange={(e) => setAmount(e.target.value)}
                        className="!w-32 tnum"
                    />
                    <Button
                        disabled={!lot || !amt || amt <= 0n}
                        onClick={() => {
                            onAdd({
                                lotId,
                                amount,
                                label: `${user?.username ? "@" + user.username : user?.telegramId} · ${POOL_NAME[lot!.pool] ?? lot!.pool}`,
                            });
                            setAmount("");
                            setLotId("");
                        }}
                    >
                        Add bonus
                    </Button>
                </div>
            )}
        </div>
    );
}

// What Confirm will record, from a dry run of the same settlement.
function Review({ p }: { p: SettlementPreview }) {
    const pnl = BigInt(p.pnlUsd);
    const days =
        (new Date(p.settledAt).getTime() -
            new Date(p.intervalStart).getTime()) /
        86_400_000;
    const notes = [
        pnl > 0n &&
            `${p.lotsCredited} position${p.lotsCredited === 1 ? "" : "s"} earn yield` +
                (p.cappedLots
                    ? `; ${p.cappedLots} reached ${p.cappedLots === 1 ? "its" : "their"} yearly cap and keep 1/10 of the part above it`
                    : ""),
        ...(p.poolBonuses ?? []).map(
            (b) =>
                `${POOL_NAME[b.pool] ?? b.pool} gets a $${fmtUsd(b.amountUsd)} bonus from the manager pool, split across its positions by value`,
        ),
        p.maturedLots > 0 &&
            `${p.maturedLots} matured lock${p.maturedLots === 1 ? "" : "s"} move${p.maturedLots === 1 ? "s" : ""} to Liquid`,
        p.relocksApplied + p.relocksFailed > 0 &&
            `${p.relocksApplied} queued relock${p.relocksApplied === 1 ? "" : "s"} applied` +
                (p.relocksFailed ? `, ${p.relocksFailed} fail` : ""),
    ].filter((x): x is string => !!x);
    return (
        <div className="space-y-3 rounded-[14px] border border-[var(--line)] p-4 text-sm tnum">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="font-semibold">Review</h3>
                <span className="text-xs text-[var(--hint)]">
                    {days < 1 ? "<1" : Math.round(days)} day
                    {Math.round(days) === 1 ? "" : "s"} since{" "}
                    {new Date(p.intervalStart).toLocaleString()}
                </span>
            </div>
            <div className="overflow-x-auto">
                <table className="w-full min-w-[420px]">
                    <thead className="text-xs text-[var(--hint)]">
                        <tr>
                            <th className="py-1.5 text-left font-medium">
                                Pool
                            </th>
                            <th className="py-1.5 text-right font-medium">
                                Now
                            </th>
                            <th className="py-1.5 text-right font-medium">
                                {pnl < 0n ? "Loss" : "Yield"}
                            </th>
                            <th className="py-1.5 text-right font-medium">
                                Bonus
                            </th>
                            <th className="py-1.5 text-right font-medium">
                                After
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {p.pools.map((x) => {
                            const ch = BigInt(x.changeUsd);
                            const bo = BigInt(x.bonusUsd);
                            return (
                                <tr
                                    key={x.pool}
                                    className="border-t border-[var(--line)]"
                                >
                                    <td className="py-1.5">
                                        {POOL_NAME[x.pool] ?? x.pool}
                                    </td>
                                    <td className="py-1.5 text-right">
                                        ${fmtUsd(x.beforeUsd)}
                                    </td>
                                    <td
                                        className="py-1.5 text-right"
                                        style={{ color: toneOf(ch) }}
                                    >
                                        {ch ? signedUsd(ch, fmtUsd) : "–"}
                                    </td>
                                    <td
                                        className="py-1.5 text-right"
                                        style={{ color: toneOf(bo) }}
                                    >
                                        {bo ? signedUsd(bo, fmtUsd) : "–"}
                                    </td>
                                    <td className="py-1.5 text-right font-semibold">
                                        ${fmtUsd(x.afterUsd)}
                                    </td>
                                </tr>
                            );
                        })}
                        <tr className="border-t border-[var(--line)] font-semibold">
                            <td className="py-1.5">Total</td>
                            <td className="py-1.5 text-right">
                                ${fmtUsd(p.previousTotalUsd)}
                            </td>
                            <td
                                className="py-1.5 text-right"
                                style={{ color: toneOf(pnl) }}
                            >
                                {signedUsd(pnl, fmtUsd)}
                            </td>
                            <td />
                            <td className="py-1.5 text-right">
                                ${fmtUsd(p.reportedTotalUsd)}
                            </td>
                        </tr>
                    </tbody>
                </table>
            </div>
            {notes.length > 0 && (
                <ul className="list-disc space-y-1 pl-5 text-[var(--hint)]">
                    {notes.map((n) => (
                        <li key={n}>{n}</li>
                    ))}
                </ul>
            )}
            <p className="text-xs text-[var(--hint)]">
                Confirm recalculates at that moment, so the recorded amounts can
                differ by a few cents from this review.
            </p>
        </div>
    );
}
