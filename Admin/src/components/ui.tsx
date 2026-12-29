import { Component, useEffect, useState } from "react";
import type {
    ButtonHTMLAttributes,
    InputHTMLAttributes,
    ReactNode,
    SelectHTMLAttributes,
} from "react";
import { checkTotal, fmtUsd, formatExact, signedPct } from "../lib/money";
import type { AdminPools } from "../lib/types";

export const Card = ({
    children,
    className = "",
}: {
    children: ReactNode;
    className?: string;
}) => (
    <div
        className={`rounded-2xl border border-[var(--line)] bg-[var(--card)] p-5 ${className}`}
    >
        {children}
    </div>
);
// Card with a header row and edge-to-edge body (tables, lists).
export const Panel = ({
    title,
    right,
    children,
    className = "",
}: {
    title?: ReactNode;
    right?: ReactNode;
    children: ReactNode;
    className?: string;
}) => (
    <section
        className={`overflow-hidden rounded-2xl border border-[var(--line)] bg-[var(--card)] ${className}`}
    >
        {(title || right) && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--line)] px-5 py-4">
                {title && (
                    <h2 className="display text-[17px] font-semibold">
                        {title}
                    </h2>
                )}
                {right}
            </div>
        )}
        {children}
    </section>
);
// Inline form area inside a card.
export const Sub = ({
    children,
    className = "",
}: {
    children: ReactNode;
    className?: string;
}) => (
    <div
        className={`space-y-3 rounded-xl border border-[var(--line)] bg-[var(--bg)] p-4 ${className}`}
    >
        {children}
    </div>
);
export const Hint = ({ children }: { children: ReactNode }) => (
    <p className="text-sm text-[var(--hint)]">{children}</p>
);
export const Warn = ({ children }: { children: ReactNode }) => (
    <p className="rounded-xl bg-[var(--warn-soft)] px-3 py-2.5 text-sm font-medium text-[var(--warn)]">
        {children}
    </p>
);

// Shown wherever the admin types the fund total: money that may still be in
// the treasury but is not managed funds, and would be recorded as profit.
export function InTransit({ pools }: { pools?: AdminPools }) {
    const out = BigInt(pools?.unpaidPayoutsUsd ?? 0);
    const incoming = BigInt(pools?.inactiveDepositsUsd ?? 0);
    const parts = [
        out > 0n && `$${fmtUsd(out)} locked payouts`,
        incoming > 0n && `$${fmtUsd(incoming)} swept deposits`,
    ].filter(Boolean);
    if (!parts.length) return null;
    return <Warn>Leave out if still in the treasury: {parts.join(", ")}.</Warn>;
}

// The fund total in a form and the recorded total (nav) it was based on. If the
// recorded one changes meanwhile, `ready` is false until the admin confirms.
// Starts with nav filled in, unless `typed` gives a number the admin entered.
export function useFundTotal(nav: string | undefined, typed?: string) {
    const filled = {
        total: nav ? formatExact(nav, 6) : "",
        base: nav,
        typed: false,
    };
    const [s, set] = useState(
        typed === undefined ? filled : { total: typed, base: nav, typed: true },
    );
    return {
        ...s,
        ready: nav !== undefined && s.base === nav,
        changed: s.total !== "" && nav !== undefined && s.base !== nav,
        // Typing keeps the old base, or the warning would vanish mid-number.
        type: (total: string) =>
            set({ total, base: s.total === "" ? nav : s.base, typed: true }),
        prefill: () => set(filled),
        // Never replaces a number the admin typed.
        confirm: () => set(s.typed ? { ...s, base: nav } : filled),
    };
}

export function StaleTotal({
    nav,
    typed,
    onConfirm,
}: {
    nav: string;
    typed: boolean;
    onConfirm: () => void;
}) {
    return (
        <div role="alert" className="flex flex-wrap items-center gap-3">
            <Warn>
                The last recorded total is now ${fmtUsd(nav)}. Check your
                number.
            </Warn>
            <Button variant="ghost" onClick={onConfirm}>
                {typed ? "My number is correct" : `Use $${fmtUsd(nav)}`}
            </Button>
        </div>
    );
}

export function TotalField({
    label,
    total,
    onChange,
    pools,
}: {
    label: string;
    total: string;
    onChange: (v: string) => void;
    pools?: AdminPools;
}) {
    const { prev, diff, changePct, big } = checkTotal(
        total,
        pools?.totalAssetsUsd ?? 0n,
    );
    const color = big
        ? "var(--warn)"
        : diff !== null
          ? toneOf(diff)
          : undefined;
    return (
        <>
            <label className="flex flex-col gap-2 text-sm">
                {label}
                <span className="flex h-[52px] max-w-[560px] items-center rounded-[14px] border-2 border-[var(--btn)] bg-[var(--field)] px-4 focus-within:ring-4 focus-within:ring-[var(--accent-soft)]">
                    <span className="display text-xl text-[var(--hint)]">
                        $
                    </span>
                    <input
                        inputMode="decimal"
                        value={total}
                        onChange={(e) => onChange(e.target.value)}
                        className="display min-w-0 flex-1 bg-transparent pl-1.5 text-xl font-semibold outline-none tnum"
                    />
                </span>
            </label>
            <dl className="flex flex-wrap gap-x-10 gap-y-3 text-sm tnum">
                <div>
                    <dt className="text-xs text-[var(--hint)]">
                        Last recorded
                    </dt>
                    <dd className="font-semibold">
                        {pools ? `$${fmtUsd(prev)}` : "–"}
                    </dd>
                </div>
                <div>
                    <dt className="text-xs text-[var(--hint)]">Change</dt>
                    <dd className="font-semibold" style={{ color }}>
                        {pools && diff !== null
                            ? `${signedUsd(diff, fmtUsd)}${changePct === null ? "" : ` (${signedPct(changePct)})`}`
                            : "–"}
                    </dd>
                </div>
            </dl>
        </>
    );
}

export function Button({
    variant = "primary",
    size = "md",
    className = "",
    ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: "primary" | "ghost" | "danger";
    size?: "sm" | "md";
}) {
    const v = {
        primary: "bg-[var(--btn)] text-[var(--btn-fg)] font-semibold",
        ghost: "border border-[var(--line)] bg-[var(--card)] font-medium hover:bg-[var(--hover)]",
        danger: "border border-[var(--bad)] text-[var(--bad)] font-semibold hover:bg-[var(--bad-soft)]",
    }[variant];
    const s =
        size === "sm" ? "h-8 px-3.5 text-[13px]" : "h-10 px-4 text-[13px]";
    return (
        <button
            {...p}
            className={`inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-full disabled:cursor-not-allowed disabled:opacity-50 ${s} ${v} ${className}`}
        />
    );
}
const field =
    "h-10 rounded-[10px] border border-[var(--line)] bg-[var(--field)] px-3 text-sm";
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => (
    <input {...p} className={`w-full ${field} ${p.className ?? ""}`} />
);
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => (
    <select
        {...p}
        className={`sel h-10 cursor-pointer rounded-full border border-[var(--line)] bg-[var(--field)] pr-9 pl-4 text-sm ${p.className ?? ""}`}
    />
);
export const Field = ({
    label,
    children,
    className = "",
}: {
    label: ReactNode;
    children: ReactNode;
    className?: string;
}) => (
    <label className={`flex flex-col gap-1.5 text-sm ${className}`}>
        <span className="text-xs text-[var(--hint)]">{label}</span>
        {children}
    </label>
);
export const ErrorText = ({ error }: { error: unknown }) =>
    error ? (
        <p role="alert" className="text-sm text-[var(--bad)]">
            {error instanceof Error ? error.message : "Error"}
        </p>
    ) : null;

const TONE = {
    good: "bg-[var(--good-soft)] text-[var(--good)]",
    bad: "bg-[var(--bad-soft)] text-[var(--bad)]",
    warn: "bg-[var(--warn-soft)] text-[var(--warn)]",
    accent: "bg-[var(--accent-soft)] text-[var(--accent-ink)]",
    muted: "bg-[var(--muted-soft)] text-[var(--soft)]",
};
export type Tone = keyof typeof TONE;
const STATUS_TONE: Record<string, Tone> = {
    pending: "warn",
    approved: "good",
    intent: "muted",
    transfer_detected: "warn",
    awaiting_user_approval: "accent",
    ready_to_activate: "warn",
    swept_and_confirmed: "good",
    paid: "good",
    active: "good",
    deployed: "good",
    applied: "good",
    rejected: "bad",
    failed: "bad",
    blocked: "bad",
};
export const Pill = ({
    tone,
    children,
}: {
    tone: Tone;
    children: ReactNode;
}) => (
    <span
        className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONE[tone]}`}
    >
        {children}
    </span>
);
export const Badge = ({ status }: { status: string }) => {
    const label = status.replaceAll("_", " ");
    return (
        <Pill tone={STATUS_TONE[status] ?? "muted"}>
            {label[0].toUpperCase() + label.slice(1)}
        </Pill>
    );
};
export const Mono = ({ children }: { children: ReactNode }) => (
    <span className="font-mono text-xs break-all">{children}</span>
);

// Pill-shaped tab group. Counts show next to the label.
export function Segmented<T extends string>({
    options,
    value,
    onChange,
    label,
}: {
    options: readonly { id: T; label: string; count?: number | string }[];
    value: T;
    onChange: (v: T) => void;
    label: string;
}) {
    return (
        <div
            role="group"
            aria-label={label}
            className="inline-flex flex-wrap gap-0.5 rounded-full bg-[var(--seg)] p-[3px]"
        >
            {options.map((o) => {
                const on = o.id === value;
                return (
                    <button
                        key={o.id}
                        aria-pressed={on}
                        onClick={() => onChange(o.id)}
                        className={`h-8 cursor-pointer rounded-full px-3.5 text-[13px] ${on ? "bg-[var(--seg-on)] font-semibold text-[var(--fg)] shadow-sm" : "font-medium text-[var(--soft)]"}`}
                    >
                        {o.label}
                        {o.count !== undefined && (
                            <span className="ml-1.5 tnum text-[var(--hint)]">
                                {o.count}
                            </span>
                        )}
                    </button>
                );
            })}
        </div>
    );
}

export const TH =
    "px-3 py-2.5 text-left text-xs font-semibold uppercase tracking-wider text-[var(--hint)] first:pl-5 last:pr-5";
export const TD = "px-3 py-3 first:pl-5 last:pr-5";

export const signedUsd = (v: bigint, fmt: (x: bigint) => string) =>
    `${v > 0n ? "+" : v < 0n ? "−" : ""}$${fmt(v < 0n ? -v : v)}`;
export const toneOf = (v: bigint) =>
    v > 0n ? "var(--good)" : v < 0n ? "var(--bad)" : undefined;

// Shows the error instead of a blank page when a screen crashes.
export class ErrorBoundary extends Component<
    { children: ReactNode },
    { error: Error | null }
> {
    state = { error: null as Error | null };
    static getDerivedStateFromError(error: Error) {
        return { error };
    }
    render() {
        if (!this.state.error) return this.props.children;
        return (
            <div
                role="alert"
                className="space-y-2 rounded-2xl border border-[var(--line)] bg-[var(--bad-soft)] p-5 text-[var(--bad)]"
            >
                <p className="font-semibold">This page failed to load.</p>
                <p className="text-sm">{this.state.error.message}</p>
                <Button variant="ghost" onClick={() => location.reload()}>
                    Reload
                </Button>
            </div>
        );
    }
}

// Block explorers by EVM chain id. Unknown chains show plain text.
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

// "Copied" or "Not copied" for 2 seconds after copy().
export function useCopy() {
    const [state, setState] = useState<"" | "Copied" | "Not copied">("");
    useEffect(() => {
        if (!state) return;
        const t = setTimeout(() => setState(""), 2000);
        return () => clearTimeout(t);
    }, [state]);
    const copy = async (text: string) => {
        try {
            await navigator.clipboard.writeText(text);
            setState("Copied");
        } catch {
            setState("Not copied"); // no clipboard, or not allowed
        }
    };
    return [state, copy] as const;
}

export function CopyButton({ value, label }: { value: string; label: string }) {
    const [state, copy] = useCopy();
    return (
        // The margin keeps the 36 px button from making its row taller.
        <span className="relative -my-2.5 ml-0.5 inline-flex align-middle">
            <button
                type="button"
                aria-label={label}
                title={label}
                onClick={(e) => {
                    e.stopPropagation(); // the row under it may be clickable
                    copy(value);
                }}
                className={`flex h-9 w-9 cursor-pointer items-center justify-center rounded-full ${state === "Copied" ? "text-[var(--good)]" : "text-[var(--hint)] hover:text-[var(--fg)]"}`}
            >
                <Icon
                    size={16}
                    d={
                        state === "Copied"
                            ? "M5 12l5 5L20 7"
                            : "M9 9h11v11H9zM5 15H4V4h11v1"
                    }
                />
            </button>
            <span
                role="status"
                className={
                    state &&
                    "absolute top-[7px] left-[34px] z-10 rounded-lg bg-[var(--fg)] px-2 py-[3px] font-sans text-xs font-semibold whitespace-nowrap text-[var(--bg)]"
                }
            >
                {state}
            </span>
        </span>
    );
}

export const Icon = ({ d, size = 18 }: { d: string; size?: number }) => (
    <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="shrink-0"
    >
        <path d={d} />
    </svg>
);

// A user's name, linked to their details on the Users screen.
export const UserLink = ({
    id,
    children,
}: {
    id: string;
    children: ReactNode;
}) => (
    <a
        href={`#users?open=${id}`}
        title="Open user"
        className="font-semibold text-[var(--link)] hover:underline"
    >
        {children}
    </a>
);

// Second step of an action: takes the place of its button.
export const Confirm = ({
    question,
    action,
    pending,
    onConfirm,
    onCancel,
}: {
    question: string;
    action: string;
    pending: boolean;
    onConfirm: () => void;
    onCancel: () => void;
}) => (
    <div className="space-y-2 text-left text-sm">
        <p>{question}</p>
        <div className="flex gap-2">
            <Button
                size="sm"
                variant="danger"
                disabled={pending}
                onClick={onConfirm}
            >
                {action}
            </Button>
            <Button size="sm" variant="ghost" autoFocus onClick={onCancel}>
                Cancel
            </Button>
        </div>
    </div>
);

// Searches the rows already loaded, by @username or Telegram ID.
export const FindUser = ({
    value,
    onChange,
}: {
    value: string;
    onChange: (v: string) => void;
}) => (
    <Input
        aria-label="Find user"
        placeholder="Find user (@username or Telegram ID)"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="!w-[300px]"
    />
);
export function matchesUser(
    search: string,
    u: { telegramId: string; username: string | null },
) {
    const s = search.trim().toLowerCase().replace(/^@/, "");
    return (
        u.telegramId.includes(s) || (u.username ?? "").toLowerCase().includes(s)
    );
}

// An address or tx hash, linked to its explorer page when the chain is known.
export function Onchain({
    value,
    chainId,
    short = false,
}: {
    value: string;
    chainId?: number;
    short?: boolean;
}) {
    const url = explorerUrl(value, chainId);
    const text = short ? `${value.slice(0, 6)}…${value.slice(-4)}` : value;
    return (
        <>
            {url ? (
                <a
                    href={url}
                    target="_blank"
                    rel="noopener noreferrer"
                    title={`Open on explorer: ${value}`}
                    className="font-mono text-xs break-all text-[var(--link)] hover:underline"
                >
                    {text}
                </a>
            ) : (
                <span className="font-mono text-xs break-all" title={value}>
                    {text}
                </span>
            )}
            <CopyButton
                value={value}
                label={
                    value.length === 66 ? "Copy transaction" : "Copy address"
                }
            />
        </>
    );
}

// Lists are newest-first and capped by the server; "Show more" asks for a larger page.
export const PAGE = 200;
export const MAX_ROWS = 1000; // the server refuses a larger limit
export function ShowMore({
    count,
    limit,
    onMore,
}: {
    count: number;
    limit: number;
    onMore: () => void;
}) {
    if (count < limit || limit >= MAX_ROWS) return null;
    return (
        <div className="flex justify-center">
            <Button variant="ghost" onClick={onMore}>
                Show more
            </Button>
        </div>
    );
}
