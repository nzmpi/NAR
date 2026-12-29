import React from "react";
import ReactDOM from "react-dom/client";
import {
    MutationCache,
    QueryClient,
    QueryClientProvider,
} from "@tanstack/react-query";
import App from "./App";
import { ApiError } from "./lib/api";
import "./index.css";

const qc = new QueryClient({
    mutationCache: new MutationCache({
        // Another admin got there first: load what they changed.
        onError: (e) => {
            if (!(e instanceof ApiError)) return;
            if (e.code === "stale_total")
                qc.invalidateQueries({ queryKey: ["admin-pools"] });
            if (e.code === "locked")
                qc.invalidateQueries({ queryKey: ["admin-withdrawals"] });
        },
    }),
    defaultOptions: {
        queries: { staleTime: 15_000, retry: 1, refetchOnWindowFocus: true },
    },
});

ReactDOM.createRoot(document.getElementById("root")!).render(
    <React.StrictMode>
        <QueryClientProvider client={qc}>
            <App />
        </QueryClientProvider>
    </React.StrictMode>,
);
