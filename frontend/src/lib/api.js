import { createContext, useContext, useMemo } from "react";
import axios from "axios";
import { useAuth } from "@clerk/react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { API_BASE } from "@/lib/backend";

const API = API_BASE;

export const MeContext = createContext(null);
export const useMe = () => useContext(MeContext);

const message = (e) => {
  const d = e.response?.data?.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d)) return d.map((x) => `${x.loc?.slice(-1)[0]}: ${x.msg}`).join("; ");
  return e.message;
};

export function useApi() {
  const { getToken } = useAuth();
  return useMemo(() => {
    const call = async (method, url, data, opts = {}) => {
      const token = await getToken();
      try {
        return (await axios({ method, url: API + url, data, headers: { Authorization: `Bearer ${token}` }, ...opts })).data;
      } catch (e) {
        throw new Error(message(e));
      }
    };
    return {
      get: (u) => call("get", u),
      post: (u, d) => call("post", u, d ?? {}),
      patch: (u, d) => call("patch", u, d),
      upload: (file, campaignId) => {
        const fd = new FormData();
        fd.append("file", file);
        fd.append("campaign_id", campaignId);
        return call("post", "/files", fd);
      },
      download: async (f) => {
        const blob = await call("get", `/files/${f.id}`, undefined, { responseType: "blob" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = f.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 2000);
      },
      text: (u) => call("get", u, undefined, { responseType: "text", transformResponse: (x) => x }),
    };
  }, [getToken]);
}

const dropped = (e) => /failed to fetch|network error|load failed|timeout/i.test(String(e?.message || ""));

export function useGet(url, opts = {}) {
  const api = useApi();
  return useQuery({
    queryKey: [url],
    queryFn: () => api.get(url),
    enabled: !!url,
    staleTime: 0,
    // Retry a dropped connection, but never a real refusal (403/404): those must surface at once.
    retry: (count, e) => count < 2 && dropped(e),
    retryDelay: 800,
    ...opts,
  });
}

// Runs a change, toasts the outcome and refreshes every list so counts never go stale.
export function useAct() {
  const qc = useQueryClient();
  return async (fn, ok) => {
    try {
      const r = await fn();
      if (ok) toast.success(ok);
      await qc.invalidateQueries();
      return r ?? true;
    } catch (e) {
      toast.error(e.message);
      await qc.invalidateQueries();
      return null;
    }
  };
}

export const tzLabel = (tz) => (tz === "Asia/Kolkata" || !tz ? "IST" : tz);

export const fmt = (iso, tz = "Asia/Kolkata") =>
  iso
    ? `${new Intl.DateTimeFormat("en-IN", { timeZone: tz || "Asia/Kolkata", dateStyle: "medium", timeStyle: "short" }).format(new Date(iso))} ${tzLabel(tz)}`
    : "—";

// A datetime-local value is read as wall-clock time in the campaign's zone.
export function zonedToIso(local, tz = "Asia/Kolkata") {
  if (!local) return null;
  const guess = new Date(`${local}:00Z`);
  const inTz = new Date(guess.toLocaleString("en-US", { timeZone: tz }));
  const inUtc = new Date(guess.toLocaleString("en-US", { timeZone: "UTC" }));
  return new Date(guess.getTime() - (inTz - inUtc)).toISOString();
}

export const isoToLocal = (iso, tz = "Asia/Kolkata") =>
  iso ? new Date(iso).toLocaleString("sv-SE", { timeZone: tz }).slice(0, 16).replace(" ", "T") : "";

export const qs = (obj) => {
  const p = new URLSearchParams();
  Object.entries(obj).forEach(([k, v]) => v && p.set(k, v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
