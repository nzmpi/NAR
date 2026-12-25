import { fmtDateTime as full } from "../lib/dates";
import { useState, type ReactNode } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import { fmtUsd, formatUnits } from "../lib/money";
import { POOL_LABEL, type Intent, type RelockRow } from "../lib/types";
import { useAssets, useRelocks, useWithdrawals } from "../lib/queries";
import {
    Button,
    Confirm,
    Details,
    ErrorText,
    Header,
    LoadError,
    Onchain,
    Sheet,
    Segmented,
    Skeleton,
    statusOf,
} from "../components/ui";

type Kind = "deposit" | "withdrawal" | "relock";
interface Item {
    key: string;
    t: string;
    kind: Kind;
    title: string;
    amount: string;
    gain?: boolean;
    dim?: boolean; // nothing moved
    status: string;
    note?: string;
    problem?: string; // rejection or failure reason
    details: (readonly [string, ReactNode])[]; // shown in the popup
    cancel?: {
        label: string;
        question: string;
        run: (done: () => void) => void;
    };
    // A question for the user, with a button that answers yes.
    ask?: { text: string; label: string; run: (done: () => void) => void };
}

const FILTERS = [
    { id: "all", label: "All" },
    { id: "deposit", label: "Deposits" },
    { id: "withdrawal", label: "Withdrawals" },
    { id: "relock", label: "Relocks" },
] as const;
type Filter = (typeof FILTERS)[number]["id"];

const ICON: Record<Kind, string> = {
    deposit: "M12 5v14M6 13l6 6 6-6",
    withdrawal: "M12 19V5M6 11l6-6 6 6",
    relock: "M4 12a8 8 0 0114-5.3M20 12a8 8 0 01-14 5.3M18 3v4h-4M6 21v-4h4",
};
const ICON_TONE = {
    good: "bg-[var(--good-soft)] text-[var(--good)]",
    warn: "bg-[var(--warn-soft)] text-[var(--warn)]",
    bad: "bg-[var(--bad-soft)] text-[var(--bad)]",
    muted: "bg-[var(--muted-soft)] text-[var(--soft)]",
};

const DAY = 86_400_000;
function bucket(t: string) {
    const d = new Date(t);
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    if (d >= start) return "Today";
    if (d.getTime() >= start.getTime() - 6 * DAY) return "This week";
    return d.toLocaleDateString(undefined, { month: "long", year: "numeric" });
}
const when = (t: string) =>
    bucket(t) === "Today"
        ? new Date(t).toLocaleTimeString(undefined, {
              hour: "2-digit",
              minute: "2-digit",
          })
        : new Date(t).toLocaleDateString(undefined, {
              day: "numeric",
              month: "short",
          });

// The sheet's heading already shows one item's amount and status, so only say
// what moved when the heading says "all" or a different figure.
const oneRelock = (i: RelockRow["items"][number]): [string, ReactNode][] => [
    [
        `Into ${i.targetPool ? POOL_LABEL[i.targetPool] : "—"}`,
        i.appliedUsd && (i.isMax || i.appliedUsd !== i.amountUsd)
            ? `Moved $${fmtUsd(i.appliedUsd)}`
            : "",
    ],
];

export function History() {
    const qc = useQueryClient();
    const [filter, setFilter] = useState<Filter>("all");
    const [openKey, setOpenKey] = useState<string | null>(null);
    const assets = useAssets();
    const deposits = useQuery({
        queryKey: ["deposits"],
        queryFn: () => api<Intent[]>("/me/deposits"),
    });
    const wd = useWithdrawals();
    const rl = useRelocks();
    const refresh = () => {
        for (const k of ["portfolio", "withdrawals", "relocks"])
            qc.invalidateQueries({ queryKey: [k] });
    };
    const cancelW = useMutation({
        mutationFn: (id: string) =>
            api(`/me/withdrawals/${id}/cancel`, { method: "POST" }),
        onSuccess: refresh,
    });
    const confirmW = useMutation({
        mutationFn: (id: string) =>
            api(`/me/withdrawals/${id}/confirm`, { method: "POST" }),
        onSuccess: refresh,
    });
    const cancelR = useMutation({
        mutationFn: (id: string) =>
            api(`/me/relocks/${id}/cancel`, { method: "POST" }),
        onSuccess: refresh,
    });

    const header = (
        <Header title="History">
            <Segmented
                label="Show"
                options={FILTERS}
                value={filter}
                onChange={setFilter}
                onHero
                className="mt-1.5"
            />
        </Header>
    );
    if (assets.isLoading || deposits.isLoading || wd.isLoading || rl.isLoading)
        return (
            <div className="flex flex-col gap-3">
                {header}
                <Skeleton header={false} />
            </div>
        );
    if (assets.error || deposits.error || wd.error || rl.error)
        return (
            <div className="flex flex-col gap-3">
                {header}
                <LoadError
                    queries={[
                        ["tokens", assets],
                        ["deposits", deposits],
                        ["withdrawals", wd],
                        ["relocks", rl],
                    ]}
                />
            </div>
        );

    const busy = cancelW.isPending || cancelR.isPending || confirmW.isPending;
    const items: Item[] = [
        ...deposits.data!.map((d): Item => {
            const a = assets.data!.find((x) => x.assetId === d.assetId);
            const amount = (v: string) => formatUnits(v, a?.decimals ?? 6, 2);
            const units = (v: string) => `${amount(v)} ${a?.symbol ?? ""}`;
            const split = d.allocations
                .map(
                    (x) => `${POOL_LABEL[x.pool] ?? "Manager"} ${x.bps / 100}%`,
                )
                .join(", ");
            const got = d.confirmedAmount;
            return {
                key: "d" + d.id,
                t: d.createdAt,
                kind: "deposit",
                title: "Deposit",
                status: d.status,
                amount: d.confirmedAmountUsd
                    ? `+$${fmtUsd(d.confirmedAmountUsd)}`
                    : units(d.intendedAmount),
                gain: !!d.confirmedAmountUsd,
                dim: d.status === "cancelled" || d.status === "expired",
                note: split,
                problem: d.rejectionReason ?? undefined,
                details: [
                    ["Created", full(d.createdAt)],
                    ...(got
                        ? [
                              ...(amount(got) !== amount(d.intendedAmount)
                                  ? [
                                        [
                                            "You planned",
                                            units(d.intendedAmount),
                                        ] as const,
                                    ]
                                  : []),
                              [
                                  "You sent",
                                  `${units(got)} on ${a?.chainName ?? "—"}`,
                              ] as const,
                              ["Split", split] as const,
                          ]
                        : [
                              ["Chain", a?.chainName ?? "—"] as const,
                              ["Split", split] as const,
                              ...(d.status === "intent"
                                  ? [
                                        [
                                            "Valid until",
                                            full(d.expiresAt),
                                        ] as const,
                                    ]
                                  : []),
                          ]),
                ],
            };
        }),
        ...wd.data!.map((w): Item => {
            const a = assets.data!.find((x) => x.assetId === w.assetId);
            return {
                key: "w" + w.id,
                t: w.createdAt,
                kind: "withdrawal",
                title: "Withdrawal",
                status:
                    w.status === "pending" && w.awaitingUserAt
                        ? "awaiting_user"
                        : w.status,
                amount: `−$${fmtUsd(w.grossAmountUsd)}`,
                note:
                    BigInt(w.earlyFeeUsd) > 0n
                        ? `fee $${fmtUsd(w.earlyFeeUsd)}`
                        : w.status === "pending" &&
                            w.lockedAt &&
                            !w.awaitingUserAt
                          ? "payout in progress"
                          : undefined,
                problem:
                    w.status === "rejected"
                        ? (w.rejectionReason ?? undefined)
                        : undefined,
                details: [
                    ["Requested", full(w.createdAt)],
                    ...(BigInt(w.earlyFeeUsd) > 0n
                        ? [["Early fee", `−$${fmtUsd(w.earlyFeeUsd)}`] as const]
                        : []),
                    ...(w.requestedNetUsd &&
                    w.requestedNetUsd !== w.netPayoutUsd
                        ? [
                              [
                                  "You asked for",
                                  `$${fmtUsd(w.requestedNetUsd)}`,
                              ] as const,
                          ]
                        : []),
                    [
                        "You receive",
                        `${formatUnits(w.payoutAmount, a?.decimals ?? 6, 2)} ${a?.symbol ?? ""} on ${a?.chainName ?? "—"}`,
                    ],
                    [
                        "To",
                        <Onchain
                            value={w.destinationAddress}
                            chainId={a?.chainId}
                            what="address"
                        />,
                    ],
                    ...(w.processedAt
                        ? [["Paid", full(w.processedAt)] as const]
                        : []),
                    ...(w.txHash
                        ? [
                              [
                                  "Transaction",
                                  <Onchain
                                      value={w.txHash}
                                      chainId={a?.chainId}
                                      what="transaction"
                                  />,
                              ] as const,
                          ]
                        : []),
                ],
                ask:
                    w.status === "pending" && w.awaitingUserAt
                        ? {
                              text: `Prices fell since your request and your balance doesn't cover the full amount, so you would now receive $${fmtUsd(w.netPayoutUsd)}${w.requestedNetUsd ? ` instead of $${fmtUsd(w.requestedNetUsd)}` : ""}. Accept the new amount, or cancel and your funds go back to your positions.`,
                              label: `Accept $${fmtUsd(w.netPayoutUsd)}`,
                              run: (done) =>
                                  confirmW.mutate(w.id, { onSuccess: done }),
                          }
                        : undefined,
                // Once the payout is locked it can no longer be cancelled,
                // unless the user is being asked to accept new terms.
                cancel:
                    w.status === "pending" &&
                    (!w.lockedAt || !!w.awaitingUserAt)
                        ? {
                              label: "Cancel withdrawal",
                              question: "Cancel this withdrawal?",
                              run: (done) =>
                                  cancelW.mutate(w.id, { onSuccess: done }),
                          }
                        : undefined,
            };
        }),
        ...rl.data!.map((r): Item => ({
            key: "r" + r.id,
            t: r.createdAt,
            kind: "relock",
            title: "Relock",
            status: r.status,
            amount: r.items.some((i) => i.isMax)
                ? "all"
                : r.items.some((i) => i.amountUsd)
                  ? `$${fmtUsd(r.items.reduce((s, i) => s + BigInt(i.amountUsd ?? 0), 0n))}`
                  : "",
            note:
                "into " +
                r.items
                    .map((i) => (i.targetPool ? POOL_LABEL[i.targetPool] : ""))
                    .join(", "),
            problem:
                r.items.find((i) => i.failureReason)?.failureReason ??
                undefined,
            details: [
                ["Requested", full(r.createdAt)],
                ...(r.appliedAt
                    ? [["Applied", full(r.appliedAt)] as const]
                    : []),
                ...(r.items.length === 1
                    ? oneRelock(r.items[0])
                    : r.items.map((i): [string, ReactNode] => [
                          `Into ${i.targetPool ? POOL_LABEL[i.targetPool] : "—"}`,
                          <span className="flex flex-col items-end">
                              <span>
                                  {i.appliedUsd
                                      ? `$${fmtUsd(i.appliedUsd)}`
                                      : i.isMax
                                        ? "All"
                                        : `$${fmtUsd(i.amountUsd ?? "0")}`}{" "}
                                  · {statusOf(i.status)[0]}
                              </span>
                              {i.failureReason && (
                                  <span className="text-xs text-[var(--bad)]">
                                      {i.failureReason}
                                  </span>
                              )}
                          </span>,
                      ])),
            ],
            cancel:
                r.status === "pending"
                    ? {
                          label: "Cancel relock",
                          question: "Cancel this relock?",
                          run: (done) =>
                              cancelR.mutate(r.id, { onSuccess: done }),
                      }
                    : undefined,
        })),
    ]
        .filter((x) => filter === "all" || x.kind === filter)
        .sort((a, b) => b.t.localeCompare(a.t));

    const groups: { label: string; items: Item[] }[] = [];
    for (const it of items) {
        const label = bucket(it.t);
        const g = groups.at(-1);
        if (g?.label === label) g.items.push(it);
        else groups.push({ label, items: [it] });
    }

    const open = items.find((x) => x.key === openKey);
    return (
        <div className="flex flex-col gap-2.5">
            {header}
            {open && (
                <ItemSheet
                    item={open}
                    busy={busy}
                    error={cancelW.error || cancelR.error || confirmW.error}
                    onClose={() => setOpenKey(null)}
                />
            )}
            {!items.length && (
                <p className="my-5 text-center text-[var(--hint)]">
                    Nothing here yet.
                </p>
            )}
            {groups.map((g) => (
                <section key={g.label} className="flex flex-col gap-2">
                    <h2 className="mx-1 mt-2 text-xs font-semibold tracking-wider text-[var(--hint)] uppercase">
                        {g.label}
                    </h2>
                    <div className="overflow-hidden rounded-[18px] border border-[var(--line)] bg-[var(--card)]">
                        {g.items.map((it, k) => {
                            const [label, tone] = statusOf(it.status);
                            return (
                                <button
                                    key={it.key}
                                    onClick={() => {
                                        // Cancel errors belong to the sheet they happened in.
                                        cancelW.reset();
                                        cancelR.reset();
                                        confirmW.reset();
                                        setOpenKey(it.key);
                                    }}
                                    className={`flex w-full cursor-pointer items-center gap-3 px-4 py-3.5 text-left active:bg-[var(--row)] ${k ? "border-t border-[var(--row)]" : ""}`}
                                >
                                    <span
                                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${it.kind === "relock" ? "bg-[color-mix(in_srgb,var(--t3)_14%,transparent)] text-[var(--t3)]" : ICON_TONE[tone]}`}
                                    >
                                        <svg
                                            width="18"
                                            height="18"
                                            viewBox="0 0 24 24"
                                            fill="none"
                                            stroke="currentColor"
                                            strokeWidth="2.2"
                                            strokeLinecap="round"
                                            strokeLinejoin="round"
                                            aria-hidden="true"
                                        >
                                            <path d={ICON[it.kind]} />
                                        </svg>
                                    </span>
                                    <span className="min-w-0 flex-1">
                                        <span className="block font-semibold">
                                            {it.title}
                                        </span>
                                        <span className="block truncate text-xs text-[var(--hint)]">
                                            {when(it.t)}
                                            {it.note && ` · ${it.note}`}
                                        </span>
                                        {it.problem && (
                                            <span className="block text-xs text-[var(--bad)]">
                                                {it.problem}
                                            </span>
                                        )}
                                    </span>
                                    <span className="flex flex-col items-end gap-0.5 text-right">
                                        <span
                                            className={`font-semibold ${it.gain ? "text-[var(--good)]" : it.dim ? "text-[var(--hint)]" : ""}`}
                                        >
                                            {it.amount}
                                        </span>
                                        <span
                                            className={`text-xs font-medium ${tone === "warn" ? "text-[var(--warn)]" : tone === "bad" ? "text-[var(--bad)]" : "text-[var(--hint)]"}`}
                                        >
                                            {label}
                                        </span>
                                        {it.cancel && !it.ask && (
                                            <span className="text-xs text-[var(--hint)]">
                                                Can be cancelled
                                            </span>
                                        )}
                                    </span>
                                </button>
                            );
                        })}
                    </div>
                </section>
            ))}
        </div>
    );
}

// Bottom sheet with everything we know about one action.
function ItemSheet({
    item,
    busy,
    error,
    onClose,
}: {
    item: Item;
    busy: boolean;
    error: unknown;
    onClose: () => void;
}) {
    const [label, tone] = statusOf(item.status);
    return (
        <Sheet label={`${item.title} details`} onClose={onClose}>
            {(close) => (
                <>
                    <div className="flex items-start justify-between gap-3">
                        <div>
                            <h2 className="text-lg font-bold">{item.title}</h2>
                            <p
                                className={`text-sm font-medium ${tone === "warn" ? "text-[var(--warn)]" : tone === "bad" ? "text-[var(--bad)]" : tone === "good" ? "text-[var(--good)]" : "text-[var(--hint)]"}`}
                            >
                                {label}
                            </p>
                        </div>
                        <span
                            className={`text-xl font-bold ${item.gain ? "text-[var(--good)]" : item.dim ? "text-[var(--hint)]" : ""}`}
                        >
                            {item.amount}
                        </span>
                    </div>
                    {item.problem && (
                        <p className="rounded-xl bg-[var(--bad-soft)] px-3 py-2 text-sm text-[var(--bad)]">
                            {item.problem}
                        </p>
                    )}
                    <Details rows={item.details} />
                    {item.ask && (
                        <p className="rounded-xl bg-[var(--warn-soft)] px-3 py-2 text-sm font-medium text-[var(--warn)]">
                            {item.ask.text}
                        </p>
                    )}
                    <ErrorText error={error} />
                    {item.ask && (
                        <Button
                            disabled={busy}
                            onClick={() => item.ask!.run(onClose)}
                        >
                            {item.ask.label}
                        </Button>
                    )}
                    {item.cancel && (
                        <Confirm
                            label={item.cancel.label}
                            question={item.cancel.question}
                            keep="Keep it"
                            pending={busy}
                            onConfirm={() => item.cancel!.run(onClose)}
                        />
                    )}
                    <Button variant="ghost" onClick={close}>
                        Close
                    </Button>
                </>
            )}
        </Sheet>
    );
}
