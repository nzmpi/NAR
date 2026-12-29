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
        // Another admin changed the total: load it, so StaleTotal can show it.
        onError: (e) => {
            if (e instanceof ApiError && e.code === "stale_total")
                qc.invalidateQueries({ queryKey: ["admin-pools"] });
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
