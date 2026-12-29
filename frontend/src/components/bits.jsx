import { useRef, useState } from "react";
import { Paperclip, X, Download, Loader2 } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useApi } from "@/lib/api";
import { toast } from "sonner";

export const STATUS = {
  awaiting_submission: ["Awaiting submission", "bg-slate-100 text-slate-700 border-slate-300", "bg-slate-400"],
  in_review: ["In review", "bg-amber-50 text-amber-800 border-amber-300", "bg-amber-500"],
  changes_requested: ["Changes requested", "bg-orange-50 text-orange-800 border-orange-300", "bg-orange-500"],
  approved: ["Approved", "bg-blue-50 text-blue-800 border-blue-300", "bg-blue-600"],
  published_awaiting_verification: ["Published • Awaiting verification", "bg-indigo-50 text-indigo-800 border-indigo-300", "bg-indigo-500"],
  issue_raised: ["Issue raised", "bg-rose-50 text-rose-800 border-rose-300", "bg-rose-600"],
  verified: ["Verified", "bg-emerald-50 text-emerald-800 border-emerald-300", "bg-emerald-600"],
  pending: ["Pending review", "bg-amber-50 text-amber-800 border-amber-300", "bg-amber-500"],
  replacement_requested: ["Replacement requested", "bg-orange-50 text-orange-800 border-orange-300", "bg-orange-500"],
  rejected: ["Rejected", "bg-rose-50 text-rose-800 border-rose-300", "bg-rose-600"],
  superseded: ["Superseded", "bg-slate-100 text-slate-600 border-slate-300", "bg-slate-400"],
  accepted: ["Accepted", "bg-emerald-50 text-emerald-800 border-emerald-300", "bg-emerald-600"],
  expired: ["Expired", "bg-slate-100 text-slate-600 border-slate-300", "bg-slate-400"],
  revoked: ["Revoked", "bg-rose-50 text-rose-800 border-rose-300", "bg-rose-600"],
  reported: ["Evidence submitted", "bg-indigo-50 text-indigo-800 border-indigo-300", "bg-indigo-500"],
  more_proof_requested: ["More proof requested", "bg-orange-50 text-orange-800 border-orange-300", "bg-orange-500"],
  issue: ["Issue raised", "bg-rose-50 text-rose-800 border-rose-300", "bg-rose-600"],
  active: ["Active", "bg-blue-50 text-blue-800 border-blue-300", "bg-blue-600"],
  closed: ["Closed", "bg-emerald-50 text-emerald-800 border-emerald-300", "bg-emerald-600"],
  removed: ["Removed from scope", "bg-slate-100 text-slate-600 border-slate-300", "bg-slate-400"],
  paused: ["Paused • source corrected", "bg-orange-50 text-orange-800 border-orange-300", "bg-orange-500"],
};
export const label = (s) => STATUS[s]?.[0] || s;

export const StatusBadge = ({ status, testid }) => {
  const [text, cls, dot] = STATUS[status] || [status, "bg-slate-100 text-slate-700 border-slate-300", "bg-slate-400"];
  return (
    <span data-testid={testid || `status-${status}`} className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-medium ${cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} />
      {text}
    </span>
  );
};

export const Flag = ({ children, testid }) => (
  <span data-testid={testid} className="inline-flex items-center rounded border border-rose-300 bg-rose-50 px-1.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-wide text-rose-700">{children}</span>
);

export const Mono = ({ children, className = "" }) => (
  <span className={`rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-slate-700 ${className}`}>{children}</span>
);

export const Page = ({ eyebrow, title, sub, actions, children, testid }) => (
  <div data-testid={testid} className="mx-auto w-full max-w-7xl px-4 py-8 sm:px-8 sm:py-10">
    <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
      <div>
        {eyebrow && <p className="mb-2 font-mono text-xs font-semibold uppercase tracking-[0.2em] text-blue-700">{eyebrow}</p>}
        <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">{title}</h1>
        {sub && <p className="mt-2 max-w-2xl text-sm text-slate-600">{sub}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-2">{actions}</div>
    </div>
    {children}
  </div>
);

export const Card = ({ title, right, children, className = "", testid }) => (
  <section data-testid={testid} className={`rounded-lg border border-slate-200 bg-white ${className}`}>
    {(title || right) && (
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 px-5 py-3">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        {right}
      </header>
    )}
    <div className="p-5">{children}</div>
  </section>
);

export const Empty = ({ children }) => (
  <div data-testid="empty-state" className="rounded-lg border border-dashed border-slate-300 bg-white px-6 py-12 text-center text-sm text-slate-500">{children}</div>
);

export const Field = ({ label: l, hint, children, className = "" }) => (
  <label className={`block text-sm ${className}`}>
    <span className="mb-1 block font-medium text-slate-700">{l}</span>
    {children}
    {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
  </label>
);

export const inputCls = "w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 outline-none transition-colors focus:border-blue-600 focus:ring-1 focus:ring-blue-600";

export const Sel = ({ value, onChange, options, placeholder, testid, className = "" }) => (
  <select data-testid={testid} value={value || ""} onChange={(e) => onChange(e.target.value)} className={`${inputCls} ${className}`}>
    {placeholder !== undefined && <option value="">{placeholder}</option>}
    {options.map((o) => (Array.isArray(o) ? <option key={o[0]} value={o[0]}>{o[1]}</option> : <option key={o} value={o}>{o}</option>))}
  </select>
);

export const Modal = ({ open, onClose, title, desc, children, wide, testid }) => (
  <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
    <DialogContent data-testid={testid} className={`max-h-[90vh] overflow-y-auto ${wide ? "sm:max-w-3xl" : "sm:max-w-lg"}`}>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{desc || ""}</DialogDescription>
      </DialogHeader>
      {children}
    </DialogContent>
  </Dialog>
);

export const Table = ({ head, children, testid }) => (
  <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
    <table data-testid={testid} className="w-full min-w-[640px] text-left text-sm">
      <thead className="border-b border-slate-200 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
        <tr>{head.map((h) => <th key={h} className="px-4 py-3 font-semibold">{h}</th>)}</tr>
      </thead>
      <tbody className="divide-y divide-slate-100">{children}</tbody>
    </table>
  </div>
);
export const td = "px-4 py-3 align-top";

export const FileLinks = ({ ids = [], files = {} }) => {
  const api = useApi();
  if (!ids.length) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {ids.map((id) => {
        const f = files[id] || { id, name: "attachment" };
        return (
          <button key={id} type="button" data-testid={`file-download-${id}`} onClick={() => api.download(f).catch((e) => toast.error(e.message))}
            className="inline-flex items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs text-slate-700 transition-colors hover:border-blue-400 hover:text-blue-700">
            <Download className="h-3 w-3" />{f.name}
          </button>
        );
      })}
    </div>
  );
};

export const FilePicker = ({ campaignId, value, onChange, testid = "file-input" }) => {
  const api = useApi();
  const ref = useRef(null);
  const [busy, setBusy] = useState(false);
  const pick = async (e) => {
    setBusy(true);
    try {
      const added = [];
      for (const file of e.target.files) added.push(await api.upload(file, campaignId));
      onChange([...value, ...added]);
    } catch (err) {
      toast.error(err.message);
    }
    setBusy(false);
    ref.current.value = "";
  };
  return (
    <div>
      <input ref={ref} data-testid={testid} type="file" multiple className="hidden" onChange={pick} />
      <Button type="button" variant="outline" size="sm" disabled={busy || !campaignId} data-testid={`${testid}-button`} onClick={() => ref.current.click()}>
        {busy ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Paperclip className="mr-1.5 h-3.5 w-3.5" />}Attach file
      </Button>
      <div className="mt-2 flex flex-wrap gap-2">
        {value.map((f) => (
          <span key={f.id} className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-xs">
            {f.name}
            <button type="button" aria-label="Remove file" onClick={() => onChange(value.filter((x) => x.id !== f.id))}><X className="h-3 w-3" /></button>
          </span>
        ))}
      </div>
    </div>
  );
};
