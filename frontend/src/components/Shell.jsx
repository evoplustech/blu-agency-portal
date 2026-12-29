import { useEffect, useState } from "react";
import { NavLink, Link, useNavigate } from "react-router-dom";
import { UserButton } from "@clerk/react";
import { Bell, LayoutDashboard, Building2, Megaphone, Users, CheckSquare, Send, Briefcase, Settings as Cog, Menu, X } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useMe, useGet, useApi, useAct, fmt } from "@/lib/api";

const ROLE = { owner: "BluBridge owner", reviewer: "BluBridge reviewer", coordinator: "Agency coordinator" };

const Clock = () => {
  const [t, setT] = useState(new Date());
  useEffect(() => {
    const i = setInterval(() => setT(new Date()), 30000);
    return () => clearInterval(i);
  }, []);
  return (
    <span data-testid="ist-clock" className="hidden items-center gap-2 rounded-full border border-slate-200 bg-white px-3 py-1 font-mono text-xs text-slate-600 md:inline-flex">
      <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
      IST {t.toLocaleTimeString("en-GB", { timeZone: "Asia/Kolkata", hour: "2-digit", minute: "2-digit" })} (UTC+5:30)
    </span>
  );
};

const Alerts = () => {
  const api = useApi();
  const act = useAct();
  const navigate = useNavigate();
  const { data } = useGet("/alerts", { refetchInterval: 30000 });
  return (
    <Popover onOpenChange={(o) => o && data?.unread > 0 && act(() => api.post("/alerts/read"))}>
      <PopoverTrigger asChild>
        <button data-testid="alerts-button" aria-label="Alerts" className="relative rounded-md border border-slate-200 bg-white p-2 text-slate-600 transition-colors hover:text-blue-700">
          <Bell className="h-4 w-4" />
          {data?.unread > 0 && <span data-testid="alerts-unread-count" className="absolute -right-1.5 -top-1.5 rounded-full bg-rose-600 px-1.5 text-[10px] font-bold text-white">{data.unread}</span>}
        </button>
      </PopoverTrigger>
      <PopoverContent data-testid="popover-alerts" align="end" className="max-h-[70vh] w-80 overflow-y-auto p-0">
        <p className="border-b border-slate-100 px-4 py-3 text-sm font-semibold">Alerts</p>
        {!data?.alerts.length && <p className="px-4 py-6 text-sm text-slate-500">Nothing yet.</p>}
        {data?.alerts.map((a) => (
          <button key={a.id} data-testid="alert-item" onClick={() => navigate(a.link)} className="block w-full border-b border-slate-100 px-4 py-3 text-left transition-colors hover:bg-slate-50">
            <p className="text-sm font-medium text-slate-900">{a.title}</p>
            <p className="mt-0.5 line-clamp-2 text-xs text-slate-600">{a.body}</p>
            <p className="mt-1 font-mono text-[10px] text-slate-400">{fmt(a.created_at)} · email {a.email_status}</p>
          </button>
        ))}
      </PopoverContent>
    </Popover>
  );
};

export default function Shell({ children }) {
  const me = useMe();
  const [open, setOpen] = useState(false);
  const agency = me.role === "coordinator";
  const nav = [
    ["/", "Dashboard", LayoutDashboard],
    agency && ["/workspace", "Agency workspace", Briefcase],
    !agency && ["/agencies", "Agencies", Building2],
    ["/campaigns", agency ? "Briefs" : "Campaigns", Megaphone],
    ["/accounts", "Creator accounts", Users],
    ["/approvals", "Approvals", CheckSquare],
    ["/publications", "Publications", Send],
    ["/settings", "Settings", Cog],
  ].filter(Boolean);
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 lg:grid lg:grid-cols-[240px_1fr]">
      <aside className={`${open ? "fixed inset-0 z-40 flex" : "hidden"} flex-col bg-[#0F172A] text-slate-300 lg:sticky lg:top-0 lg:flex lg:h-screen`}>
        <div className="flex items-center justify-between px-6 py-6">
          <Link to="/" data-testid="brand-home-link" className="text-lg font-bold tracking-tight text-white">Blu<span className="text-blue-400">Bridge</span></Link>
          <button className="lg:hidden" aria-label="Close menu" data-testid="nav-close" onClick={() => setOpen(false)}><X className="h-5 w-5" /></button>
        </div>
        <nav className="flex-1 space-y-1 px-3">
          {nav.map(([to, text, Icon]) => (
            <NavLink key={to} to={to} end={to === "/"} onClick={() => setOpen(false)} data-testid={`nav-${text.toLowerCase().replace(/ /g, "-")}`}
              className={({ isActive }) => `flex items-center gap-3 rounded-md border-l-2 px-3 py-2 text-sm transition-colors ${isActive ? "border-blue-400 bg-white/10 font-medium text-white" : "border-transparent hover:bg-white/5 hover:text-white"}`}>
              <Icon className="h-4 w-4" />{text}
            </NavLink>
          ))}
        </nav>
        <div className="border-t border-white/10 px-6 py-4 text-xs">
          <p data-testid="org-name" className="font-medium text-white">{me.org?.name}</p>
          <p data-testid="role-label" className="mt-0.5 text-slate-400">{ROLE[me.role]}</p>
        </div>
      </aside>
      <div className="min-w-0">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-3 border-b border-slate-200 bg-white/80 px-4 py-3 backdrop-blur-md sm:px-8">
          <button className="rounded-md border border-slate-200 p-2 lg:hidden" aria-label="Open menu" data-testid="nav-open" onClick={() => setOpen(true)}><Menu className="h-4 w-4" /></button>
          <p className="hidden text-sm text-slate-500 lg:block">{agency ? `Working with ${me.brand?.name}` : "Private workspace"}</p>
          <div className="flex items-center gap-3">
            <Clock />
            <Alerts />
            <UserButton />
          </div>
        </header>
        {children}
      </div>
    </div>
  );
}
