import React from "react";
import ReactDOM from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { toast } from "sonner";
import "@/index.css";
import App from "@/App";

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 60_000,
      refetchOnWindowFocus: false,
    },
  },
});

const root = ReactDOM.createRoot(document.getElementById("root"));

// A dropped request (server restart, flaky connection) should not surface as a crash report.
const offline = /failed to fetch|network error|load failed|err_network|aborted/i;
window.addEventListener("unhandledrejection", (event) => {
  const text = String(event.reason?.message || event.reason || "");
  if (offline.test(text)) {
    event.preventDefault();
    toast.error("Connection lost for a moment. Please try that again.", { id: "network" });
  }
});

root.render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </React.StrictMode>,
);
