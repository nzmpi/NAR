import React from "react";
import ReactDOM from "react-dom/client";
import {
    QueryCache,
    QueryClient,
    QueryClientProvider,
} from "@tanstack/react-query";
import App from "./App";
import { isRefused } from "./lib/api";
import "./index.css";

window.Telegram?.WebApp?.ready();
window.Telegram?.WebApp?.expand();

const qc: QueryClient = new QueryClient({
    queryCache: new QueryCache({
        // Screens keep their data on errors, so ask the login queries App
        // watches: they fail too and App shows why.
        onError: (error, query) => {
            const [name] = query.queryKey;
            if (!isRefused(error) || name === "access" || name === "me") return;
            qc.invalidateQueries({ queryKey: ["access"] });
            qc.invalidateQueries({ queryKey: ["me"] });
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
