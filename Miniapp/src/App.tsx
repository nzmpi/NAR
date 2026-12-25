import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { api, getInitData, isRefused, setDemo } from "./lib/api";
import type { AccessStatus } from "./lib/types";
import { ErrorText, Hint, LoadError, Skeleton } from "./components/ui";
import { Home } from "./screens/Home";
import { Deposit } from "./screens/Deposit";
import { Withdraw } from "./screens/Withdraw";
import { Relock } from "./screens/Relock";
import { History } from "./screens/History";
import { Support } from "./screens/Support";

const TABS = [
    { id: "home", label: "Home", icon: "M4 11l8-7 8 7v9h-5v-6H9v6H4z" },
    { id: "deposit", label: "Deposit", icon: "M12 4v12M6 10l6 6 6-6M4 20h16" },
    {
        id: "withdraw",
        label: "Withdraw",
        icon: "M12 20V8M6 14l6-6 6 6M4 4h16",
    },
    {
        id: "relock",
        label: "Relock",
        icon: "M4 12a8 8 0 0114-5.3M20 12a8 8 0 01-14 5.3M18 3v4h-4M6 21v-4h4",
    },
    {
        id: "history",
        label: "History",
        icon: "M12 7v5l3 2M3.5 12a8.5 8.5 0 1 0 2.5-6M3 4v4h4",
    },
    { id: "support", label: "Support", icon: "M4 5h16v11H9l-5 4z" },
] as const;
export type Tab = (typeof TABS)[number]["id"];
const TAB_KEY = "tab";

// Follow Telegram's theme; outside Telegram (no initData), follow the OS.
function useDarkTheme() {
    useEffect(() => {
        const tg = window.Telegram?.WebApp;
        const mq = window.matchMedia("(prefers-color-scheme: dark)");
        const apply = () =>
            document.documentElement.classList.toggle(
                "dark",
                tg?.initData ? tg.colorScheme === "dark" : mq.matches,
            );
        apply();
        tg?.onEvent?.("themeChanged", apply);
        mq.addEventListener("change", apply);
        return () => {
            tg?.offEvent?.("themeChanged", apply);
            mq.removeEventListener("change", apply);
        };
    }, []);
}

export default function App() {
    useDarkTheme();
    const [tab, setTab] = useState<Tab>(() => {
        // Storage can be blocked, and then any access throws.
        try {
            const saved = sessionStorage.getItem(TAB_KEY);
            return TABS.find((t) => t.id === saved)?.id ?? "home";
        } catch {
            return "home";
        }
    });
    useEffect(() => {
        try {
            sessionStorage.setItem(TAB_KEY, tab);
        } catch {
            // Not remembered.
        }
    }, [tab]);
    const access = useQuery({
        queryKey: ["access"],
        queryFn: () => api<AccessStatus>("/me/access"),
        enabled: !!getInitData(),
        retry: false,
        // Notice an approval while the app is open.
        refetchInterval: (q) =>
            q.state.data?.status === "pending" ? 10 * 60_000 : false,
    });
    const demo = access.data ? access.data.status !== "approved" : undefined;
    // Set before any screen mounts, so every request sees the right mode.
    if (demo !== undefined) setDemo(demo);
    // Demo data is cached under the real query keys: start clean once approved.
    const wasDemo = useRef(demo);
    useEffect(() => {
        if (wasDemo.current && demo === false) window.location.reload();
        wasDemo.current = demo;
    }, [demo]);
    const me = useQuery({
        queryKey: ["me"],
        queryFn: () => api<{ id: string; isAdmin?: boolean }>("/me"),
        enabled: demo !== undefined,
        retry: false,
    });
    const go = (t: Tab) => {
        setTab(t);
        window.scrollTo(0, 0);
    };

    // Telegram's Back button: closes an open sheet first, else returns to Home.
    const tg = window.Telegram?.WebApp;
    const back = tg?.isVersionAtLeast?.("6.1") ? tg.BackButton : undefined;
    useEffect(() => {
        if (!back) return;
        const onBack = () => {
            const sheet = document.querySelector("dialog[open]");
            if (sheet) (sheet as HTMLDialogElement).close();
            else go("home");
        };
        back.onClick(onBack);
        return () => back.offClick(onBack);
    }, [back]);
    useEffect(() => {
        if (tab === "home") back?.hide();
        else back?.show();
    }, [back, tab]);

    if (!getInitData())
        return (
            <div className="p-6">
                <Hint>Open this app from Telegram.</Hint>
            </div>
        );
    if ([access, me].some((q) => q.error && !q.data))
        return (
            <div className="p-6">
                <LoadError
                    queries={[
                        ["your access", access],
                        ["your account", me],
                    ]}
                />
            </div>
        );
    // A refused login shows even over older data.
    const refused = [access.error, me.error].find(isRefused);
    if (refused)
        return (
            <div className="p-6">
                <ErrorText error={refused} />
            </div>
        );
    if (access.isPending || me.isPending)
        return (
            <div className="mx-auto max-w-xl px-4 pt-4">
                <Skeleton />
            </div>
        );

    return (
        <div className="tnum mx-auto max-w-xl px-4 pt-4 pb-28">
            {tab === "home" && (
                <Home go={go} access={demo ? access.data : undefined} />
            )}
            {tab === "deposit" && <Deposit />}
            {tab === "withdraw" && <Withdraw go={go} />}
            {tab === "relock" && <Relock />}
            {tab === "history" && <History />}
            {tab === "support" && <Support />}
            <nav
                aria-label="Main"
                className="fixed inset-x-0 bottom-0 border-t border-[var(--line)] bg-[var(--nav)] pb-[env(safe-area-inset-bottom)]"
            >
                <div className="mx-auto flex max-w-xl px-1.5 pt-1.5 pb-3">
                    {TABS.map((t) => {
                        const on = tab === t.id;
                        return (
                            <button
                                key={t.id}
                                aria-current={on ? "page" : undefined}
                                onClick={() => go(t.id)}
                                className={`flex min-h-[52px] flex-1 cursor-pointer flex-col items-center justify-center gap-0.5 text-[11px] ${on ? "font-semibold" : "font-medium text-[var(--hint)]"}`}
                            >
                                <span className="flex h-7 w-[52px] items-center justify-center">
                                    <svg
                                        width="22"
                                        height="22"
                                        viewBox="0 0 24 24"
                                        fill="none"
                                        stroke={
                                            on
                                                ? "url(#nav-gradient)"
                                                : "currentColor"
                                        }
                                        strokeWidth="2"
                                        strokeLinecap="round"
                                        strokeLinejoin="round"
                                        aria-hidden="true"
                                    >
                                        {on && (
                                            // In user space: a straight stroke has no box to fill.
                                            <linearGradient
                                                id="nav-gradient"
                                                gradientUnits="userSpaceOnUse"
                                                x1="2"
                                                x2="22"
                                                y1="0"
                                                y2="0"
                                            >
                                                <stop
                                                    offset="0"
                                                    style={{
                                                        stopColor:
                                                            "var(--nav-a)",
                                                    }}
                                                />
                                                <stop
                                                    offset="1"
                                                    style={{
                                                        stopColor:
                                                            "var(--nav-b)",
                                                    }}
                                                />
                                            </linearGradient>
                                        )}
                                        <path d={t.icon} />
                                    </svg>
                                </span>
                                <span
                                    className={
                                        on
                                            ? "bg-linear-to-r from-[var(--nav-a)] to-[var(--nav-b)] bg-clip-text text-transparent forced-colors:bg-none forced-colors:text-[CanvasText]"
                                            : undefined
                                    }
                                >
                                    {t.label}
                                </span>
                            </button>
                        );
                    })}
                </div>
            </nav>
        </div>
    );
}
