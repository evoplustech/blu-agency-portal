import { Link } from "react-router-dom";
import { useGet, useMe, fmt } from "@/lib/api";
import { Page, Card, StatusBadge, Mono } from "@/components/bits";

const Tile = ({ to, n, text, tone, testid }) => (
  <Link to={to} data-testid={testid} className="group rounded-lg border border-[#DED8CC] bg-[#FFFDF7] p-5 transition-colors hover:border-[#0B1B3C]">
    <p className={`font-mono text-3xl font-bold tracking-tight ${tone || "text-slate-900"}`}>{n ?? "–"}</p>
    <p className="mt-2 text-sm text-slate-600 group-hover:text-[#0B1B3C]">{text}</p>
  </Link>
);

export default function Dashboard() {
  const me = useMe();
  const { data: d } = useGet("/dashboard");
  const { data: overdue } = useGet("/slots?overdue=true");
  const { data: audit } = useGet(me.role === "owner" ? "/audit?limit=8" : null);
  return (
    <Page testid="view-dashboard" eyebrow={me.org?.name} title="Dashboard" sub="Every number opens its filtered list. Verified posts are counted once per slot.">
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
        <Tile testid="dashboard-stat-pending-accounts" to="/accounts?status=pending" n={d?.pending_accounts} text="Accounts pending review" />
        <Tile testid="dashboard-stat-drafts-in-review" to="/approvals?status=in_review" n={d?.drafts_in_review} text="Drafts in review" />
        <Tile testid="dashboard-stat-awaiting-publication" to="/publications?status=approved" n={d?.awaiting_publication} text="Approved, awaiting publication" />
        <Tile testid="dashboard-stat-awaiting-verification" to="/publications?status=published_awaiting_verification" n={d?.awaiting_verification} text="Reported, awaiting verification" />
        <Tile testid="dashboard-stat-verified" to="/publications?status=verified" n={d?.verified} text="Verified" tone="text-emerald-700" />
        <Tile testid="dashboard-stat-overdue" to="/approvals?status=all&overdue=true" n={d?.overdue} text="Overdue work" tone={d?.overdue ? "text-rose-700" : ""} />
      </div>
      <div className="mt-4 grid grid-cols-2 gap-4 lg:grid-cols-6">
        <Tile testid="dashboard-stat-promised-posts" to="/approvals?status=all" n={d?.promised_posts} text="Promised posts in scope" />
        <Tile testid="dashboard-stat-unique-accounts" to="/accounts" n={d?.unique_accounts} text="Unique publishing accounts" />
        <Tile testid="dashboard-stat-source-updates" to="/campaigns" n={d?.source_updates} text="Source updates" />
        <Tile testid="dashboard-stat-awaiting-submission" to="/approvals?status=awaiting_submission" n={d?.awaiting_submission} text="Awaiting submission" />
        <Tile testid="dashboard-stat-changes-requested" to="/approvals?status=changes_requested" n={d?.changes_requested} text="Changes requested" />
        <Tile testid="dashboard-stat-issues" to="/publications?status=issue_raised" n={d?.issues} text="Issues raised" tone={d?.issues ? "text-rose-700" : ""} />
      </div>
      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <Card title="Overdue work" testid="dashboard-overdue-list">
          {!overdue?.length && <p className="text-sm text-slate-500">Nothing is overdue.</p>}
          <ul className="divide-y divide-[#E6E1D6]">
            {overdue?.slice(0, 8).map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <Link to={`/slots/${s.id}`} className="text-sm font-medium text-[#0B1B3C] hover:underline"><Mono>{s.code}</Mono> {s.campaign_title}</Link>
                <span className="flex items-center gap-2 text-xs text-rose-700"><StatusBadge status={s.status} />due {fmt(s.due_at, s.timezone)}</span>
              </li>
            ))}
          </ul>
        </Card>
        {me.role === "owner" && (
          <Card title="Recent audit trail" right={<Link to="/settings" className="text-xs text-[#13306B] hover:underline">View all</Link>} testid="dashboard-audit">
            {!audit?.length && <p className="text-sm text-slate-500">No activity yet.</p>}
            <ul className="space-y-3">
              {audit?.map((a) => (
                <li key={a.id} className="text-sm">
                  <span className="font-medium text-slate-900">{a.actor_name}</span> <Mono>{a.action}</Mono> <span className="text-slate-600">{a.detail}</span>
                  <p className="font-mono text-[11px] text-slate-400">{fmt(a.at)}</p>
                </li>
              ))}
            </ul>
          </Card>
        )}
      </div>
    </Page>
  );
}
