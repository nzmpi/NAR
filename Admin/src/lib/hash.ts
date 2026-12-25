import { useSyncExternalStore } from "react";

const subscribe = (f: () => void) => {
    window.addEventListener("hashchange", f);
    return () => window.removeEventListener("hashchange", f);
};

// One parameter of the page's hash, e.g. #withdrawals?status=paid.
// Setting it replaces the history entry, so Back still leaves the page.
export function useHashParam(name: string) {
    const hash = useSyncExternalStore(subscribe, () => location.hash);
    const set = (v: string | null) => {
        // Read again: the page may have changed since the last render.
        const [page, query] = location.hash.split("?");
        const params = new URLSearchParams(query);
        if (v === null) params.delete(name);
        else params.set(name, v);
        location.replace(`${page}${params.size ? `?${params}` : ""}`);
    };
    return [new URLSearchParams(hash.split("?")[1]).get(name), set] as const;
}

// The selected tab of a screen, kept in the hash so a refresh keeps it.
export function useHashTab<T extends string>(tabs: readonly T[]) {
    const [v, set] = useHashParam("status");
    return [
        tabs.find((t) => t === v) ?? tabs[0],
        set as (t: T) => void,
    ] as const;
}
