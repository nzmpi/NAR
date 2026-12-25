import { useEffect, useRef, useState } from "react";
import { ApiError } from "../lib/api";
import type { Asset } from "../lib/types";
import { explorerUrl } from "../lib/explorer";
import type {
    ButtonHTMLAttributes,
    InputHTMLAttributes,
    ReactNode,
    SelectHTMLAttributes,
} from "react";

export const Card = ({
    children,
    className = "",
}: {
    children: ReactNode;
    className?: string;
}) => (
    <div
        className={`rounded-[18px] border border-[var(--line)] bg-[var(--card)] p-4 ${className}`}
    >
        {children}
    </div>
);

export const Hint = ({ children }: { children: ReactNode }) => (
    <p className="text-sm text-[var(--hint)]">{children}</p>
);

// Gradient header that opens every screen. Bleeds to the screen edges.
export const Header = ({
    title,
    children,
}: {
    title?: ReactNode;
    children?: ReactNode;
}) => (
    <header className="hero -mx-4 -mt-4 mb-1 flex flex-col gap-2 rounded-b-[28px] px-5 pt-[22px] pb-5 text-white">
        {title && <h1 className="display text-[26px] font-bold">{title}</h1>}
        {children}
    </header>
);

const BUTTON =
    "inline-flex cursor-pointer items-center justify-center gap-2 rounded-full active:opacity-80 disabled:cursor-not-allowed";
const LOOK = {
    primary:
        "hero text-white font-bold shadow-[0_8px_20px_rgb(47_91_234/0.25)] disabled:bg-none disabled:bg-[var(--muted-soft)] disabled:text-[var(--hint)] disabled:shadow-none",
    ghost: "border border-[color-mix(in_srgb,var(--hint)_50%,transparent)] bg-[var(--card)] font-semibold disabled:opacity-60",
    danger: "border border-[var(--bad)] text-[var(--bad)] font-semibold disabled:opacity-60",
};
const MD = "h-11 px-5 text-sm";

export function Button({
    variant = "primary",
    size = "md",
    className = "",
    ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & {
    variant?: "primary" | "ghost" | "danger";
    size?: "md" | "lg";
}) {
    const v = LOOK[variant];
    const s = size === "lg" ? "h-14 px-5 text-base" : MD;
    return <button {...p} className={`${BUTTON} ${s} ${v} ${className}`} />;
}

const field =
    "h-12 rounded-[12px] border border-[var(--line)] bg-[var(--field)] px-4 text-base";
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => (
    <input {...p} className={`w-full ${field} ${p.className ?? ""}`} />
);
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => (
    <select
        {...p}
        className={`sel w-full cursor-pointer !rounded-full pr-11 font-medium ${field} ${p.className ?? ""}`}
    />
);
export const Field = ({
    label,
    children,
}: {
    label: ReactNode;
    children: ReactNode;
}) => (
    <label className="flex flex-col gap-1.5">
        <span className="text-[13px] text-[var(--hint)]">{label}</span>
        {children}
    </label>
);

// Shows focus on the box around an input that has no outline of its own.
export const FOCUS_BOX =
    "focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-[var(--accent)]";

// Chain first, then a token on that chain. A new chain picks its first token.
export function AssetPicker({
    assets,
    value,
    onChange,
}: {
    assets: Asset[];
    value: string; // assetId
    onChange: (assetId: string) => void;
}) {
    const asset = assets.find((a) => a.assetId === value);
    const chains = assets.filter(
        (a, i) => assets.findIndex((b) => b.chainUuid === a.chainUuid) === i,
    );
    return (
        <>
            <Field label="Chain">
                <Select
                    value={asset?.chainUuid ?? ""}
                    onChange={(e) =>
                        onChange(
                            assets.find((a) => a.chainUuid === e.target.value)!
                                .assetId,
                        )
                    }
                >
                    {chains.map((a) => (
                        <option key={a.chainUuid} value={a.chainUuid}>
                            {a.chainName}
                        </option>
                    ))}
                </Select>
            </Field>
            <Field label="Token">
                <Select
                    value={value}
                    onChange={(e) => onChange(e.target.value)}
                >
                    {assets
                        .filter((a) => a.chainUuid === asset?.chainUuid)
                        .map((a) => (
                            // The contract's last digits tell two same-name tokens apart.
                            <option key={a.assetId} value={a.assetId}>
                                {`${a.symbol} · …${a.tokenAddress.slice(-4)}`}
                            </option>
                        ))}
                </Select>
            </Field>
        </>
    );
}

// Small pill button for quick picks (25%, Max, …).
export const Chip = ({
    on,
    className = "",
    ...p
}: ButtonHTMLAttributes<HTMLButtonElement> & { on?: boolean }) => (
    <button
        {...p}
        aria-pressed={on}
        // The ::after stretches the tap area to 44px without changing the look.
        className={`relative h-8 cursor-pointer after:absolute after:inset-x-0 after:-inset-y-[7px] after:content-['']  rounded-full border px-3 text-xs font-semibold ${on ? "border-[var(--accent)] bg-[var(--accent-soft)] text-[var(--accent-ink)]" : "border-[var(--line)] bg-[var(--card)] text-[var(--soft)]"} ${className}`}
    />
);

// Pill tab group. `onHero` styles it for the gradient header.
export function Segmented<T extends string>({
    options,
    value,
    onChange,
    label,
    onHero = false,
    className = "",
}: {
    options: readonly { id: T; label: string }[];
    value: T;
    onChange: (v: T) => void;
    label: string;
    onHero?: boolean;
    className?: string;
}) {
    return (
        <div
            role="group"
            aria-label={label}
            className={`flex gap-0.5 rounded-full p-[3px] ${onHero ? "bg-white/15" : "bg-[var(--seg)]"} ${className}`}
        >
            {options.map((o) => {
                const on = o.id === value;
                return (
                    <button
                        key={o.id}
                        aria-pressed={on}
                        onClick={() => onChange(o.id)}
                        className={`relative h-[30px] flex-1 cursor-pointer rounded-full px-2 text-xs after:absolute after:inset-x-0 after:-inset-y-[7px] after:content-[''] ${
                            onHero
                                ? on
                                    ? "bg-white/30 font-bold text-white"
                                    : "font-medium text-white/85"
                                : on
                                  ? "bg-[var(--seg-on)] font-bold text-[var(--fg)] shadow-sm"
                                  : "font-medium text-[var(--soft)]"
                        }`}
                    >
                        {o.label}
                    </button>
                );
            })}
        </div>
    );
}

// Placeholder shapes shown while a screen's data loads.
const Bar = ({ className }: { className: string }) => (
    <span className={`block rounded-full bg-[var(--track)] ${className}`} />
);
export const Skeleton = ({ header = true }: { header?: boolean }) => (
    <div
        role="status"
        aria-label="Loading"
        className="flex animate-pulse flex-col gap-3"
    >
        {header && (
            <div className="hero -mx-4 -mt-4 mb-1 flex flex-col gap-3 rounded-b-[28px] px-5 pt-6 pb-5">
                <span className="block h-3 w-24 rounded-full bg-white/30" />
                <span className="block h-10 w-48 rounded-full bg-white/30" />
                <span className="block h-[30px] rounded-full bg-white/20" />
            </div>
        )}
        {[0, 1, 2].map((i) => (
            <Card key={i} className="flex flex-col gap-2.5">
                <Bar className="h-3.5 w-1/3" />
                <Bar className="h-6 w-1/2" />
                <Bar className="h-3 w-2/3" />
            </Card>
        ))}
    </div>
);

export function ErrorText({ error }: { error: unknown }) {
    // The demo note is a hint, not a failure: muted, and gone after 5 s.
    const isDemo = error instanceof ApiError && error.code === "demo";
    const [gone, setGone] = useState<unknown>(null);
    useEffect(() => {
        if (!isDemo) return;
        const t = setTimeout(() => setGone(error), 5000);
        return () => clearTimeout(t);
    }, [error, isDemo]);
    if (!error || gone === error) return null;
    return (
        <p
            role="alert"
            className={`text-sm ${isDemo ? "text-[var(--hint)]" : "text-[var(--bad)]"}`}
        >
            {error instanceof Error ? error.message : "Error"}
        </p>
    );
}

type Tone = "good" | "bad" | "warn" | "muted";
const STATUS: Record<string, [string, Tone]> = {
    intent: ["Waiting for transfer", "muted"],
    transfer_detected: ["Transfer detected", "warn"],
    awaiting_user_approval: ["Needs your approval", "warn"],
    ready_to_activate: ["Confirmed, activating", "warn"],
    swept_and_confirmed: ["Active", "good"],
    rejected: ["Rejected", "bad"],
    expired: ["Expired", "muted"],
    cancelled: ["Cancelled", "muted"],
    pending: ["Pending review", "warn"],
    awaiting_user: ["Needs your OK", "warn"],
    paid: ["Paid", "good"],
    applied: ["Applied", "good"],
    failed: ["Failed", "bad"],
    none: ["Not requested", "muted"],
    blocked: ["Blocked", "bad"],
};
const TONE: Record<Tone, string> = {
    good: "bg-[var(--good-soft)] text-[var(--good)]",
    bad: "bg-[var(--bad-soft)] text-[var(--bad)]",
    warn: "bg-[var(--warn-soft)] text-[var(--warn)]",
    muted: "bg-[var(--muted-soft)] text-[var(--soft)]",
};
export const statusOf = (status: string) =>
    STATUS[status] ?? [status, "muted" as Tone];
export const StatusBadge = ({ status }: { status: string }) => {
    const [label, tone] = statusOf(status);
    return (
        <span
            className={`inline-block rounded-full px-2.5 py-0.5 text-xs font-semibold whitespace-nowrap ${TONE[tone]}`}
        >
            {label}
        </span>
    );
};

// Tier colors (CSS variables) shared by every screen.
export const TIER_COLOR: Record<string, string> = {
    liquid: "var(--t0)",
    lock_1m: "var(--t1)",
    lock_2m: "var(--t2)",
    lock_3m: "var(--t3)",
    manager: "var(--mgr)",
};
export const TIER_SHORT: Record<string, string> = {
    liquid: "LQ",
    lock_1m: "1M",
    lock_2m: "2M",
    lock_3m: "3M",
};

export const Chevron = ({ open }: { open: boolean }) => (
    <svg
        width="18"
        height="18"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className={`shrink-0 text-[var(--hint)] ${open ? "" : "-rotate-90"}`}
    >
        <path d="M6 9l6 6 6-6" />
    </svg>
);

// A label on the left, its value on the right.
export const Row = ({
    k,
    v,
    bad,
}: {
    k: ReactNode;
    v: ReactNode;
    bad?: boolean;
}) => (
    <div className="flex justify-between gap-4 text-sm">
        <span className="text-[var(--hint)]">{k}</span>
        <span
            className={`text-right font-semibold whitespace-nowrap ${bad ? "text-[var(--bad)]" : ""}`}
        >
            {v}
        </span>
    </div>
);

export const Details = ({
    rows,
}: {
    rows: (readonly [string, ReactNode])[];
}) => (
    <dl className="flex flex-col">
        {rows.map(([k, v], n) => (
            <div
                key={n}
                className="flex justify-between gap-4 border-t border-[var(--row)] py-2.5 text-sm first:border-t-0"
            >
                <dt className="shrink-0 text-[var(--hint)]">{k}</dt>
                <dd className="min-w-0 text-right">{v}</dd>
            </div>
        ))}
    </dl>
);

// Bottom sheet. Native <dialog> gives Esc, focus trap and a backdrop.
export function Sheet({
    label,
    onClose,
    children,
}: {
    label: string;
    onClose: () => void;
    children: (close: () => void) => ReactNode;
}) {
    const ref = useRef<HTMLDialogElement>(null);
    useEffect(() => ref.current?.showModal(), []);
    // Telegram's Back button closes the sheet (see App), also on Home.
    useEffect(() => {
        const tg = window.Telegram?.WebApp;
        const back = tg?.isVersionAtLeast?.("6.1") ? tg.BackButton : undefined;
        if (!back || back.isVisible) return;
        back.show();
        return () => back.hide();
    }, []);
    const close = () => ref.current?.close();
    return (
        <dialog
            ref={ref}
            onClose={onClose}
            onClick={(e) => e.target === ref.current && close()}
            aria-label={label}
            className="mx-auto mt-auto mb-0 max-h-[85vh] w-full max-w-[520px] rounded-t-[24px] bg-[var(--card)] text-[var(--fg)] backdrop:bg-black/45"
        >
            <div className="flex flex-col gap-4 p-5 pb-7">
                {children(close)}
            </div>
        </dialog>
    );
}

// What did not load, and a retry of only those requests.
export function LoadError({
    queries,
}: {
    queries: [
        string,
        {
            data: unknown;
            error: unknown;
            isFetching: boolean;
            refetch: () => unknown;
        },
    ][];
}) {
    const failed = queries.filter(([, q]) => q.error && !q.data);
    const names = failed.map(([name]) => name).join(" and ");
    const error = failed[0]?.[1].error;
    return (
        <Card className="flex flex-col gap-3">
            <div role="alert">
                <p className="font-semibold">
                    {names.charAt(0).toUpperCase() + names.slice(1)} did not
                    load
                </p>
                {error instanceof Error && <Hint>{error.message}</Hint>}
            </div>
            <Button
                size="lg"
                disabled={failed.some(([, q]) => q.isFetching)}
                onClick={() => failed.forEach(([, q]) => q.refetch())}
            >
                Try again
            </Button>
        </Card>
    );
}

// A destructive action asks once, in place of its button.
export function Confirm({
    label,
    question,
    keep,
    pending,
    onConfirm,
}: {
    label: string;
    question: string;
    keep: string;
    pending: boolean;
    onConfirm: () => void;
}) {
    // Unset until first asked, so only a return takes focus.
    const [asking, setAsking] = useState<boolean>();
    const action = pending ? "Cancelling…" : label;
    // The height below is not enough: a sheet grows upwards and focus can
    // scroll the page, either of which can put the action under a second tap.
    const askedAt = useRef(0);
    if (!asking)
        return (
            <Button
                variant="danger"
                autoFocus={asking === false}
                disabled={pending}
                onClick={(e) => {
                    askedAt.current = e.timeStamp;
                    setAsking(true);
                }}
            >
                {action}
            </Button>
        );
    return (
        <div role="group" aria-label={question} className="flex flex-col gap-2">
            {/* As tall as the button it replaces, so the action moves past it. */}
            <p className="min-h-11 content-center text-center text-sm font-medium">
                {question}
            </p>
            <Button
                variant="danger"
                disabled={pending}
                onClick={(e) =>
                    e.timeStamp - askedAt.current > 500 && onConfirm()
                }
            >
                {action}
            </Button>
            {/* Focus starts on the safe answer. */}
            <Button
                variant="ghost"
                autoFocus
                disabled={pending}
                onClick={() => setAsking(false)}
            >
                {keep}
            </Button>
        </div>
    );
}

const Icon = ({ d }: { d: string }) => (
    <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
    >
        <path d={d} />
    </svg>
);

// An address or tx hash: the text opens the explorer, the icon copies it.
export function Onchain({
    value,
    chainId,
    what,
}: {
    value: string;
    chainId?: number;
    what: "address" | "transaction";
}) {
    const [state, setState] = useState<"" | "Copied" | "Not copied">("");
    useEffect(() => {
        if (!state) return;
        const t = setTimeout(() => setState(""), 2000);
        return () => clearTimeout(t);
    }, [state]);
    const url = explorerUrl(value, chainId);
    const text = "font-mono text-xs break-all";
    return (
        <span className="flex items-center justify-end gap-0.5">
            {url ? (
                <a
                    href={url}
                    target="_blank"
                    rel="noreferrer"
                    className={`${text} text-[var(--link)]`}
                    onClick={(e) => {
                        const tg = window.Telegram?.WebApp;
                        // Outside the app, so the Mini App stays open.
                        if (tg?.initData && tg.openLink) {
                            e.preventDefault();
                            tg.openLink(url);
                        }
                    }}
                >
                    {value}
                </a>
            ) : (
                <span className={text}>{value}</span>
            )}
            {/* The status sits beside the button: a button's children are not announced. */}
            <span className="relative -my-3 -mr-3.5 shrink-0">
                <button
                    aria-label={`Copy ${what}`}
                    onClick={async () => {
                        try {
                            await navigator.clipboard.writeText(value);
                            setState("Copied");
                        } catch {
                            setState("Not copied");
                        }
                    }}
                    className={`flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full ${state === "Copied" ? "text-[var(--good)]" : "text-[var(--hint)]"}`}
                >
                    <Icon
                        d={
                            state === "Copied"
                                ? "M5 13l4 4L19 7"
                                : "M9 9h11v11H9zM5 15H4V4h11v1"
                        }
                    />
                </button>
                <span
                    role="status"
                    className={`pointer-events-none absolute top-8 right-2 text-[11px] whitespace-nowrap ${state === "Copied" ? "text-[var(--good)]" : "text-[var(--hint)]"}`}
                >
                    {state}
                </span>
            </span>
        </span>
    );
}
