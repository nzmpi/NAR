import { useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, newKey } from "../lib/api";
import {
    Button,
    Card,
    ErrorText,
    Header,
    Hint,
    Skeleton,
} from "../components/ui";

interface Message {
    id: string;
    fromAdmin: boolean;
    text: string;
    createdAt: string;
}

// Server limit (MAX_USER_TEXT); it also allows 3 per hour and 10 per day.
const MAX = 500;

export function Support() {
    const qc = useQueryClient();
    const thread = useQuery({
        queryKey: ["support"],
        queryFn: () => api<Message[]>("/me/support"),
        refetchInterval: 60_000,
    });
    const [text, setText] = useState("");
    const key = useRef(newKey());
    const end = useRef<HTMLDivElement>(null);
    const send = useMutation({
        mutationFn: () =>
            api("/me/support", {
                method: "POST",
                idempotencyKey: key.current,
                body: { text: text.trim() },
            }),
        onSuccess: () => {
            key.current = newKey();
            setText("");
            qc.invalidateQueries({ queryKey: ["support"] });
        },
    });
    useEffect(() => {
        end.current?.scrollIntoView({ block: "end" });
    }, [thread.data?.length]);

    return (
        <div className="flex flex-col gap-4">
            <Header title="Support">
                <p className="text-sm text-white/85">
                    Write to the admin. The reply comes here and in Telegram.
                </p>
            </Header>
            {thread.isPending ? (
                <Skeleton header={false} />
            ) : thread.error ? (
                <ErrorText error={thread.error} />
            ) : thread.data.length === 0 ? (
                <Hint>No messages yet.</Hint>
            ) : (
                <ul aria-label="Messages" className="flex flex-col gap-2">
                    {thread.data.map((m) => (
                        <li
                            key={m.id}
                            className={`max-w-[85%] rounded-[16px] px-3.5 py-2.5 ${m.fromAdmin ? "self-start border border-[var(--line)] bg-[var(--card)]" : "self-end bg-[var(--accent-soft)]"}`}
                        >
                            <span className="sr-only">
                                {m.fromAdmin ? "Admin: " : "You: "}
                            </span>
                            <p className="text-[15px] break-words whitespace-pre-wrap">
                                {m.text}
                            </p>
                            <p className="mt-1 text-[11px] text-[var(--hint)]">
                                {m.fromAdmin ? "Admin · " : ""}
                                {new Date(m.createdAt).toLocaleString([], {
                                    dateStyle: "short",
                                    timeStyle: "short",
                                })}
                            </p>
                        </li>
                    ))}
                </ul>
            )}
            <div ref={end} />
            <Card className="flex flex-col gap-3">
                <label className="flex flex-col gap-1.5">
                    <span className="text-[13px] text-[var(--hint)]">
                        Message
                    </span>
                    <textarea
                        value={text}
                        maxLength={MAX}
                        rows={3}
                        onChange={(e) => {
                            setText(e.target.value);
                            send.reset();
                            // Edited text is a new request; reusing the key would get 422.
                            key.current = newKey();
                        }}
                        className="rounded-[12px] border border-[var(--line)] bg-[var(--field)] px-4 py-3 text-[15px]"
                    />
                </label>
                <div className="flex items-center justify-between gap-3">
                    <Hint>
                        {text.length}/{MAX} · up to 3 messages an hour
                    </Hint>
                    <Button
                        disabled={!text.trim() || send.isPending}
                        onClick={() => send.mutate()}
                    >
                        {send.isPending ? "Sending…" : "Send"}
                    </Button>
                </div>
                {send.error && <ErrorText error={send.error} />}
            </Card>
        </div>
    );
}
