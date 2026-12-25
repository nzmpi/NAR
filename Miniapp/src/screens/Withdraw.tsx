import { useEffect, useRef, useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api, ApiError, newKey } from "../lib/api";
import { fmtDate } from "../lib/dates";
import { fmtUsd, formatUnits, parseUnits } from "../lib/money";
import {
    POOL_LABEL,
    USER_POOLS,
    type Lot,
    type WithdrawalQuote,
} from "../lib/types";
import { useAssets, usePayoutAddresses, usePortfolio } from "../lib/queries";
import {
    AssetPicker,
    Button,
    Card,
    Chip,
    ErrorText,
    Field,
    FOCUS_BOX,
    Header,
    LoadError,
    Row,
    Skeleton,
    TIER_COLOR,
} from "../components/ui";
import type { Tab } from "../App";

const MIN_MICRO = 5_000_000n;
const ADDRESS = /^0x[a-fA-F0-9]{40}$/;
const avail = (l: Lot) => BigInt(l.valueUsd) - BigInt(l.reservedUsd);
const isActiveLock = (l: Lot) =>
    l.pool !== "liquid" && !!l.maturesAt && new Date(l.maturesAt) > new Date();

export function Withdraw({ go }: { go: (t: Tab) => void }) {
    const qc = useQueryClient();
    const pf = usePortfolio();
    const assets = useAssets();
    const saved = usePayoutAddresses();
    const key = useRef(newKey());

    const [assetId, setAssetId] = useState("");
    const [dest, setDest] = useState("");
    const [amount, setAmount] = useState("");
    // Locked picks are automatic until the user edits one.
    const [manual, setManual] = useState(false);
    const [sel, setSel] = useState<Record<string, string>>({}); // lotId -> usd text
    const [max, setMax] = useState<Record<string, boolean>>({});
    // The quote with the exact request it priced: Confirm sends what was reviewed.
    const [review, setReview] = useState<{
        quote: WithdrawalQuote;
        body: Body;
    } | null>(null);
    const [done, setDone] = useState<Body & { payoutAmount: string }>();
    // The quick pick (25% ... Max) that filled the amount.
    const [part, setPart] = useState(0);
    const [pasteError, setPasteError] = useState(false);
    // The review card sits at the top; bring it into view when it opens.
    const reviewRef = useRef<HTMLDivElement>(null);
    const reviewHeading = useRef<HTMLHeadingElement>(null);
    useEffect(() => {
        if (!review) return;
        reviewRef.current?.scrollIntoView({
            behavior: "smooth",
            block: "start",
        });
        reviewHeading.current?.focus({ preventScroll: true });
    }, [review]);
    const doneRef = useRef<HTMLHeadingElement>(null);
    useEffect(() => {
        if (!done) return;
        window.scrollTo(0, 0);
        doneRef.current?.focus({ preventScroll: true });
    }, [done]);

    // Hooks stay above the loading return so their count never changes.
    const preview = useMutation({
        mutationFn: (b: Body) =>
            api<WithdrawalQuote>("/me/withdrawals/preview", {
                method: "POST",
                body: b,
            }),
        // A new quote starts clean: an earlier Confirm error belongs to the old one.
        onSuccess: (quote, body) => {
            submit.reset();
            setReview({ quote, body });
        },
    });
    const submit = useMutation({
        mutationFn: (b: Body) =>
            api<{ withdrawalId: string }>("/me/withdrawals", {
                method: "POST",
                body: b,
                idempotencyKey: key.current,
            }),
        onError: (e) => {
            if (balanceMoved(e))
                qc.invalidateQueries({ queryKey: ["portfolio"] });
        },
        onSuccess: (_, body) => {
            key.current = newKey();
            setDone({ ...body, payoutAmount: review!.quote.payoutAmount });
            setReview(null);
            setPart(0);
            setAmount("");
            setSel({});
            setMax({});
            setManual(false);
            for (const k of ["portfolio", "withdrawals"])
                qc.invalidateQueries({ queryKey: [k] });
        },
    });

    if (pf.isLoading || assets.isLoading) return <Skeleton />;
    if ([pf, assets].some((q) => q.error && !q.data))
        return (
            <div className="flex flex-col gap-3">
                <Header title="Withdraw" />
                <LoadError
                    queries={[
                        ["your balance", pf],
                        ["tokens", assets],
                    ]}
                />
            </div>
        );

    const lots = pf.data!.lots;
    const manager = BigInt(pf.data!.managerAvailableUsd);
    // A matured lock stays in its pool until the next settlement, but the
    // server already treats it as free, like liquid.
    const liquidOnly = lots
        .filter((l) => !isActiveLock(l))
        .reduce((s, l) => s + avail(l), 0n);
    // Fee-free now: liquid plus manager funds (admins only).
    const liquid = liquidOnly + manager;
    const lockLots = lots
        .filter((l) => isActiveLock(l) && avail(l) > 0n)
        .sort((a, b) => a.maturesAt!.localeCompare(b.maturesAt!));
    const lockedTotal = lockLots.reduce((s, l) => s + avail(l), 0n);
    const assetList = assets.data!;
    const asset = assetList.find(
        (a) => a.assetId === (assetId || assetList[0]?.assetId),
    );

    const findAsset = (id: string) => assetList.find((a) => a.assetId === id);
    const receive = (id: string, units: string): ReactNode => {
        const a = findAsset(id);
        return `${formatUnits(units, a?.decimals ?? 6, 2)} ${a?.symbol ?? ""}`;
    };
    const amountMicro = parseUnits(amount, 6);
    const remainder =
        amountMicro !== null && amountMicro > liquid
            ? amountMicro - liquid
            : 0n;

    // Soonest-unlocking positions first, each taken in full before the next.
    const auto: Record<string, bigint> = {};
    let left = remainder;
    for (const l of lockLots) {
        if (left <= 0n) break;
        auto[l.lotId] = left < avail(l) ? left : avail(l);
        left -= auto[l.lotId];
    }
    const isMax = (l: Lot) =>
        manual ? !!max[l.lotId] : auto[l.lotId] === avail(l);
    const selMicro = (l: Lot) =>
        manual
            ? max[l.lotId]
                ? avail(l)
                : (parseUnits(sel[l.lotId] ?? "", 6) ?? 0n)
            : (auto[l.lotId] ?? 0n);
    const lockSum = lockLots.reduce((s, l) => s + selMicro(l), 0n);
    const exceeds = lockLots.some((l) => selMicro(l) > avail(l));
    const addrOk = ADDRESS.test(dest.trim());
    // What still blocks the button, shown as its label.
    const need = !asset
        ? "Choose a chain"
        : !dest.trim()
          ? "Enter your wallet address"
          : !addrOk
            ? "Enter a valid wallet address"
            : !amountMicro
              ? "Enter amount to withdraw"
              : amountMicro < MIN_MICRO
                ? "Minimum withdrawal is $5"
                : amountMicro > liquid + lockedTotal
                  ? "More than you have"
                  : exceeds
                    ? "A position is over its limit"
                    : lockSum < remainder
                      ? `Pick $${fmtUsd(remainder - lockSum)} more from locked`
                      : lockSum > remainder
                        ? `Picked $${fmtUsd(lockSum - remainder)} too much`
                        : null;

    const edit = (fn: () => void) => {
        fn();
        setReview(null);
        setPasteError(false);
    };
    // First manual edit starts from the automatic picks.
    const editLot = (l: Lot, text: string | null) =>
        edit(() => {
            const s: Record<string, string> = manual ? { ...sel } : {};
            const m: Record<string, boolean> = manual ? { ...max } : {};
            if (!manual)
                for (const x of lockLots) {
                    if (auto[x.lotId] === avail(x)) m[x.lotId] = true;
                    else if (auto[x.lotId])
                        s[x.lotId] = formatUnits(auto[x.lotId], 6, 6);
                }
            if (text === null) m[l.lotId] = true;
            else {
                m[l.lotId] = false;
                s[l.lotId] = text;
            }
            setSel(s);
            setMax(m);
            setManual(true);
        });

    // Share of everything, rounded down to whole cents.
    const pick = (quarters: number) =>
        edit(() => {
            const v = ((liquid + lockedTotal) * BigInt(quarters)) / 4n;
            setAmount(formatUnits(v - (v % 10_000n), 6, 2));
            setPart(quarters);
            setManual(false);
        });

    const body = () => ({
        assetId: asset!.assetId,
        destinationAddress: dest.trim(),
        amountUsd: amountMicro!.toString(),
        // Max (within the cent Max rounds off): the payout follows the price at lock.
        withdrawAll: amountMicro! + 10_000n > liquid + lockedTotal || undefined,
        lockSelections: lockLots
            .filter((l) => selMicro(l) > 0n && remainder > 0n)
            .map((l) =>
                isMax(l)
                    ? { lotId: l.lotId, max: true }
                    : { lotId: l.lotId, grossUsd: selMicro(l).toString() },
            ),
    });

    return (
        <div className="flex flex-col gap-3">
            <Header title="Withdraw">
                <span className="text-[13px] opacity-85">
                    Available now, no fee
                </span>
                <span className="display text-4xl leading-none font-bold">
                    ${fmtUsd(liquid)}
                </span>
                {manager > 0n && (
                    <span className="flex flex-wrap gap-1.5">
                        <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold">
                            Liquid ${fmtUsd(liquidOnly)}
                        </span>
                        <span className="rounded-full bg-white/20 px-2.5 py-0.5 text-xs font-semibold">
                            Manager ${fmtUsd(manager)} · admin
                        </span>
                    </span>
                )}
                {lockedTotal > 0n && (
                    <span className="opacity-90">
                        + ${fmtUsd(lockedTotal)} in locked positions
                    </span>
                )}
            </Header>
            {done ? (
                <>
                    <Card className="flex flex-col gap-3">
                        <span className="flex h-16 w-16 items-center justify-center self-center rounded-full bg-[var(--good-soft)] text-[var(--good)]">
                            <svg
                                width="32"
                                height="32"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="2.6"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                            >
                                <path d="M5 13l4 4L19 7" />
                            </svg>
                        </span>
                        <h2
                            ref={doneRef}
                            role="status"
                            tabIndex={-1}
                            className="display text-center text-xl font-bold"
                        >
                            Withdrawal requested
                        </h2>
                        <Row
                            k="You receive"
                            v={receive(done.assetId, done.payoutAmount)}
                        />
                        <Row k="Chain" v={findAsset(done.assetId)?.chainName} />
                        <Row
                            k="To"
                            v={
                                <span className="font-mono text-[13px]">
                                    {short(done.destinationAddress)}
                                </span>
                            }
                        />
                        <p className="text-sm text-[var(--hint)]">
                            You'll get a message when it is paid. You can cancel
                            it in History.
                        </p>
                    </Card>
                    <Button size="lg" onClick={() => go("history")}>
                        View in History
                    </Button>
                    <Button variant="ghost" onClick={() => setDone(undefined)}>
                        New withdrawal
                    </Button>
                </>
            ) : review ? (
                <div
                    ref={reviewRef}
                    className="flex scroll-mt-4 flex-col gap-3"
                >
                    <Card className="flex flex-col gap-3">
                        <h2
                            ref={reviewHeading}
                            tabIndex={-1}
                            className="text-[15px] font-semibold"
                        >
                            Review
                        </h2>
                        <div className="flex flex-col">
                            <span className="text-[13px] text-[var(--hint)]">
                                You receive
                            </span>
                            <span className="display text-[32px] leading-tight font-bold break-all">
                                {receive(
                                    review.body.assetId,
                                    review.quote.payoutAmount,
                                )}
                            </span>
                        </div>
                        <div className="flex flex-col gap-1.5 rounded-xl bg-[var(--bg)] px-3.5 py-3">
                            <span className="text-[13px] text-[var(--hint)]">
                                To this address on{" "}
                                {findAsset(review.body.assetId)?.chainName}
                            </span>
                            <span className="font-mono text-sm break-all">
                                <b>
                                    {review.body.destinationAddress.slice(0, 6)}
                                </b>
                                {review.body.destinationAddress.slice(6, -4)}
                                <b>
                                    {review.body.destinationAddress.slice(-4)}
                                </b>
                            </span>
                        </div>
                        <Row
                            k="Amount"
                            v={`$${fmtUsd(review.quote.grossUsd)}`}
                        />
                        {BigInt(review.quote.feeUsd) > 0n && (
                            <Row
                                k="Early withdrawal fee (10%)"
                                v={`−$${fmtUsd(review.quote.feeUsd)}`}
                                bad
                            />
                        )}
                        <div className="flex flex-col gap-2 border-t border-[var(--row)] pt-3">
                            {sources(review.quote).map(([from, usd]) => (
                                <Row
                                    key={from}
                                    k={`From ${from}`}
                                    v={`$${fmtUsd(usd)}`}
                                />
                            ))}
                        </div>
                        <details className="text-[13px] text-[var(--hint)]">
                            <summary className="min-h-7 cursor-pointer font-semibold text-[var(--link)]">
                                Can this amount change?
                            </summary>
                            {review.body.withdrawAll
                                ? "You are withdrawing everything, so the amount is set at the pool price when an admin locks the payout and can be higher or lower."
                                : "If prices fall before an admin locks the payout, a little more of your balance is used so you still get this amount. If that is not enough, it can be up to 1% lower without asking you; anything lower, we ask you first."}
                        </details>
                    </Card>
                    <Button
                        size="lg"
                        className="w-full"
                        disabled={submit.isPending}
                        onClick={() => submit.mutate(review.body)}
                    >
                        {submit.isPending
                            ? "Submitting…"
                            : "Confirm withdrawal"}
                    </Button>
                    <Button
                        variant="danger"
                        disabled={submit.isPending}
                        onClick={() => setReview(null)}
                    >
                        Cancel
                    </Button>
                    <ErrorText
                        error={
                            balanceMoved(submit.error)
                                ? new Error(
                                      "Your balance changed. Cancel and review again.",
                                  )
                                : submit.error
                        }
                    />
                </div>
            ) : (
                <>
                    <Card className="flex flex-col gap-3.5">
                        <AssetPicker
                            assets={assetList}
                            value={asset?.assetId ?? ""}
                            onChange={(id) => edit(() => setAssetId(id))}
                        />
                        <Field label="Your wallet address on that chain">
                            <span
                                className={`flex h-12 items-center rounded-[12px] border border-[var(--line)] bg-[var(--field)] pr-2 ${FOCUS_BOX}`}
                            >
                                <input
                                    value={dest}
                                    onChange={(e) =>
                                        edit(() => setDest(e.target.value))
                                    }
                                    placeholder="0x…"
                                    aria-label="Your wallet address on that chain"
                                    className="h-full min-w-0 flex-1 bg-transparent pr-2 pl-4 font-mono text-base outline-none"
                                />
                                {!!navigator.clipboard?.readText && (
                                    <Chip
                                        onClick={() =>
                                            navigator.clipboard
                                                .readText()
                                                .then((t) =>
                                                    edit(() =>
                                                        setDest(t.trim()),
                                                    ),
                                                )
                                                .catch(() =>
                                                    setPasteError(true),
                                                )
                                        }
                                        className="shrink-0"
                                    >
                                        Paste
                                    </Chip>
                                )}
                            </span>
                        </Field>
                        {pasteError && (
                            <p
                                role="alert"
                                className="-mt-1.5 text-sm text-[var(--bad)]"
                            >
                                Could not paste. Press and hold the field to
                                paste.
                            </p>
                        )}
                        {(saved.data?.length ?? 0) > 0 && (
                            <div className="-mt-1.5 flex flex-wrap gap-x-1.5 gap-y-3">
                                {saved.data!.slice(0, 3).map((a) => (
                                    <Chip
                                        key={a.address}
                                        onClick={() =>
                                            edit(() => setDest(a.address))
                                        }
                                        className="font-mono"
                                    >
                                        {short(a.address)}
                                    </Chip>
                                ))}
                            </div>
                        )}
                        {dest && !addrOk && (
                            <p className="text-sm text-[var(--bad)]">
                                Not a valid address.
                            </p>
                        )}
                        <div className="flex flex-col gap-1.5">
                            <label className="flex flex-col gap-1.5">
                                <span className="flex justify-between text-[13px] text-[var(--hint)]">
                                    <span>Amount</span>
                                    <span>Minimum $5</span>
                                </span>
                                <span
                                    className={`flex h-14 items-center rounded-[14px] border-2 border-[var(--accent)] bg-[var(--field)] px-4 ${FOCUS_BOX}`}
                                >
                                    <span className="display text-2xl text-[var(--hint)]">
                                        $
                                    </span>
                                    <input
                                        inputMode="decimal"
                                        value={amount}
                                        onChange={(e) =>
                                            edit(() => {
                                                setAmount(e.target.value);
                                                setPart(0);
                                                setManual(false);
                                            })
                                        }
                                        placeholder="100"
                                        aria-label="Amount"
                                        className="display min-w-0 flex-1 bg-transparent pl-1 text-2xl font-semibold outline-none"
                                    />
                                </span>
                            </label>
                            <div className="mt-1 grid grid-cols-4 gap-1.5">
                                {["25%", "50%", "75%", "Max"].map(
                                    (label, i) => (
                                        <Chip
                                            key={label}
                                            on={part === i + 1}
                                            onClick={() => pick(i + 1)}
                                            className="!h-9 text-[13px]"
                                        >
                                            {label}
                                        </Chip>
                                    ),
                                )}
                            </div>
                        </div>
                    </Card>

                    {remainder > 0n && (
                        <Card className="flex flex-col gap-3">
                            <p className="rounded-xl bg-[var(--warn-soft)] px-3 py-2.5 font-medium text-[var(--warn)]">
                                ${fmtUsd(remainder)} must come from locked
                                positions. Early withdrawal from an active lock
                                costs 10%.
                            </p>
                            {lockLots.map((l) => (
                                <div
                                    key={l.lotId}
                                    className="flex items-center gap-3 rounded-[14px] border border-[var(--line)] p-3 max-[359px]:flex-wrap"
                                >
                                    <span
                                        className="h-2.5 w-2.5 shrink-0 rounded-full"
                                        style={{
                                            background: TIER_COLOR[l.pool],
                                        }}
                                    />
                                    <span className="min-w-0 flex-1 max-[359px]:basis-[calc(100%-22px)]">
                                        <span className="block font-semibold">
                                            {POOL_LABEL[l.pool]} · locked
                                        </span>
                                        <span className="block text-xs text-[var(--hint)]">
                                            up to ${fmtUsd(avail(l))}
                                            {` · unlocks ${fmtDate(l.maturesAt!)}`}
                                        </span>
                                    </span>
                                    <input
                                        inputMode="decimal"
                                        value={
                                            isMax(l)
                                                ? formatUnits(avail(l), 6, 2)
                                                : manual
                                                  ? (sel[l.lotId] ?? "")
                                                  : auto[l.lotId]
                                                    ? formatUnits(
                                                          auto[l.lotId],
                                                          6,
                                                          2,
                                                      )
                                                    : ""
                                        }
                                        onChange={(e) =>
                                            editLot(l, e.target.value)
                                        }
                                        placeholder="0"
                                        aria-label={`Amount from ${POOL_LABEL[l.pool]}`}
                                        className="h-9 w-20 rounded-[10px] border border-[var(--line)] bg-[var(--field)] px-2 text-right text-base font-semibold max-[359px]:h-11 max-[359px]:w-0 max-[359px]:flex-1"
                                    />
                                    <Chip
                                        on={isMax(l)}
                                        onClick={() => editLot(l, null)}
                                        className="max-[359px]:!h-11 max-[359px]:min-w-16"
                                    >
                                        Max
                                    </Chip>
                                </div>
                            ))}
                            <div
                                className="text-[13px] font-semibold"
                                style={{
                                    color:
                                        lockSum === remainder
                                            ? "var(--good)"
                                            : "var(--warn)",
                                }}
                            >
                                {manual
                                    ? `Selected $${fmtUsd(lockSum)} of $${fmtUsd(remainder)}`
                                    : "Picked automatically, soonest unlock first."}
                            </div>
                        </Card>
                    )}

                    <ErrorText error={preview.error} />
                    <Button
                        size="lg"
                        className="w-full"
                        disabled={!!need || preview.isPending}
                        onClick={() => preview.mutate(body())}
                    >
                        {preview.isPending
                            ? "Calculating…"
                            : (need ?? "Review withdrawal")}
                    </Button>
                </>
            )}
        </div>
    );
}

type Body = {
    assetId: string;
    destinationAddress: string;
    amountUsd: string;
    withdrawAll?: boolean;
    lockSelections: { lotId: string; max?: boolean; grossUsd?: string }[];
};
// The reviewed locked picks no longer match what is liquid.
const balanceMoved = (e: unknown) =>
    e instanceof ApiError &&
    (e.code === "bad_selection" || e.code === "need_locked");
const short = (a: string) => `${a.slice(0, 6)}…${a.slice(-4)}`;

// Where the money comes from, as rows of [name, micro-USD]. Liquid is what is
// left after the locked and manager parts.
function sources(q: WithdrawalQuote): [string, bigint][] {
    const sum = (ls: WithdrawalQuote["lots"]) =>
        ls.reduce((s, l) => s + BigInt(l.grossUsd), 0n);
    const locked = q.lots.filter((l) => l.early);
    const manager = sum(q.lots.filter((l) => l.poolKey === "manager"));
    const rows: [string, bigint][] = [
        ["Liquid", BigInt(q.grossUsd) - sum(locked) - manager],
        ["Manager", manager],
        ...USER_POOLS.map((p): [string, bigint] => [
            POOL_LABEL[p],
            sum(locked.filter((l) => l.poolKey === p)),
        ]),
    ];
    return rows.filter(([, v]) => v > 0n);
}
