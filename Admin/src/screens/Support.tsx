import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { api, useAction } from "../lib/api";
import type { SupportMessage, SupportThread } from "../lib/types";
import { Button, Card, ErrorText, Hint, UserLink } from "../components/ui";

// Server limit for a reply; the bot adds a header and footer around it.
const MAX = 3900;

// One thread per user. A reply is stored here and sent to the user by the bot.
export function Support() {
    const [userId, setUserId] = useState<string>();
    const q = useQuery({
        queryKey: ["admin-support"],
        queryFn: () => api<SupportThread[]>("/admin/support"),
        refetchInterval: 30_000,
    });
    const open = q.data?.find((t) => t.userId === userId);

    return (
        <div className="grid items-start gap-4 md:grid-cols-[minmax(260px,1fr)_2fr]">
            <div className="space-y-2">
                {q.isLoading && <Hint>Loading…</Hint>}
                <ErrorText error={q.error} />
                {q.data?.length === 0 && <Hint>No messages yet.</Hint>}
                {q.data?.map((t) => (
                    <button
                        key={t.userId}
                        aria-current={t.userId === userId ? "true" : undefined}
                        onClick={() => setUserId(t.userId)}
                        className={`block w-full cursor-pointer rounded-[14px] border p-3 text-left hover:bg-[var(--hover)] ${t.userId === userId ? "border-[var(--accent-ink)] bg-[var(--accent-soft)]" : "border-[var(--line)] bg-[var(--card)]"}`}
                    >
                        <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold">{who(t)}</span>
                            {t.unanswered && (
                                <span className="rounded-full bg-[var(--warn-soft)] px-2 py-0.5 text-xs font-semibold text-[var(--warn)]">
                                    Unanswered
                                </span>
                            )}
                        </div>
                        <div className="truncate text-sm text-[var(--hint)]">
                            {t.lastText}
                        </div>
                        <div className="text-xs text-[var(--hint)]">
                            {new Date(t.lastAt).toLocaleString()}
                        </div>
                    </button>
                ))}
            </div>
            {open ? (
                <Thread key={open.userId} t={open} />
            ) : (
                q.data?.length !== 0 && <Hint>Pick a chat.</Hint>
            )}
        </div>
    );
}

const who = (t: SupportThread) =>
    t.username ? `@${t.username}` : `tg ${t.telegramId}`;

function Thread({ t }: { t: SupportThread }) {
    const qc = useQueryClient();
    const [text, setText] = useState("");
    const q = useQuery({
        queryKey: ["admin-support", t.userId],
        queryFn: () => api<SupportMessage[]>(`/admin/support/${t.userId}`),
        refetchInterval: 30_000,
    });
    // Opens at the newest message. Follows new ones only from the end of the
    // list, so reading older messages is not interrupted.
    const list = useRef<HTMLUListElement>(null);
    const newest = q.data?.at(-1)?.id;
    const atEnd = useRef(true);
    const toEnd = () => {
        atEnd.current = true;
        list.current?.scrollTo(0, list.current.scrollHeight);
    };
    useEffect(() => {
        if (atEnd.current) toEnd();
    }, [newest]);
    const reply = useAction({
        mutationFn: (_: void, key) =>
            api(`/admin/support/${t.userId}`, {
                method: "POST",
                key,
                body: { text: text.trim() },
            }),
        onSuccess: () => {
            setText("");
            toEnd();
            qc.invalidateQueries({ queryKey: ["admin-support"] });
        },
    });

    const canSend = !!text.trim() && !reply.isPending;

    // Clears Unanswered without a reply; the next user message sets it again.
    const done = useAction({
        mutationFn: (_: void, key) =>
            api(`/admin/support/${t.userId}/done`, {
                method: "POST",
                key,
                // The newest message shown; anything newer stays unanswered.
                body: { before: t.lastAt },
            }),
        onSuccess: () => qc.invalidateQueries({ queryKey: ["admin-support"] }),
    });

    return (
        // The height leaves room for the page header, so Send stays in view unscrolled.
        <Card className="sticky top-4 max-h-[calc(100vh-6.5rem)] flex flex-col gap-3 !p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <UserLink id={t.userId}>{who(t)}</UserLink>
                {t.unanswered && (
                    <Button
                        variant="ghost"
                        disabled={done.isPending}
                        onClick={() => done.mutate()}
                    >
                        No reply needed
                    </Button>
                )}
            </div>
            {q.isLoading && <Hint>Loading…</Hint>}
            <ErrorText error={q.error} />
            <ul
                ref={list}
                onScroll={(e) => {
                    const l = e.currentTarget;
                    atEnd.current =
                        l.scrollHeight - l.scrollTop - l.clientHeight < 20;
                }}
                aria-label="Messages"
                className="flex min-h-0 flex-col gap-2 overflow-y-auto"
            >
                {q.data?.map((m) => (
                    <li
                        key={m.id}
                        className={`max-w-[85%] rounded-[14px] px-3 py-2 ${m.fromAdmin ? "self-end bg-[var(--accent-soft)]" : "self-start border border-[var(--line)]"}`}
                    >
                        <p className="break-words whitespace-pre-wrap">
                            {m.text}
                        </p>
                        <p className="mt-1 text-xs text-[var(--hint)]">
                            {m.fromAdmin ? "Admin" : who(t)} ·{" "}
                            {new Date(m.createdAt).toLocaleString()}
                        </p>
                    </li>
                ))}
            </ul>
            <textarea
                aria-label="Reply"
                placeholder="Reply"
                value={text}
                maxLength={MAX}
                rows={3}
                onChange={(e) => {
                    setText(e.target.value);
                    reply.rekey();
                }}
                onKeyDown={(e) => {
                    if (
                        e.key === "Enter" &&
                        (e.ctrlKey || e.metaKey) &&
                        canSend
                    )
                        reply.mutate();
                }}
                className="w-full shrink-0 rounded-[12px] border border-[var(--line)] bg-[var(--field)] px-3 py-2"
            />
            <div className="flex items-center justify-between gap-3">
                <Hint>The user gets the reply in Telegram.</Hint>
                <Button disabled={!canSend} onClick={() => reply.mutate()}>
                    Send reply
                </Button>
            </div>
            <ErrorText error={reply.error ?? done.error} />
        </Card>
    );
}
