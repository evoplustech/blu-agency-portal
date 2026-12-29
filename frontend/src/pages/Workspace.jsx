import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useGet, useMe, fmt } from "@/lib/api";
import { Page, Card, Empty, StatusBadge, Mono, Table, td } from "@/components/bits";

const GROUPS = [
  ["awaiting_submission", "Drafts to write"],
  ["changes_requested", "Changes requested by BluBridge"],
  ["in_review", "With BluBridge for review"],
  ["approved", "Approved — publish and report"],
  ["issue_raised", "Issues to resolve"],
  ["published_awaiting_verification", "Waiting for BluBridge verification"],
  ["verified", "Verified"],
];

const WORK_ACTION = {
  awaiting_submission: "Submit draft",
  changes_requested: "Revise draft",
  approved: "Report publication",
  issue_raised: "Resolve issue",
  in_review: "View draft",
  published_awaiting_verification: "View evidence",
  verified: "View post",
};

export default function Workspace() {
  const me = useMe();
  const { data: slots } = useGet("/slots");
  const { data: campaigns } = useGet("/campaigns");
  const { data: accounts } = useGet("/accounts");
  const byStatus = (s) => (slots || []).filter((x) => x.status === s);
  return (
    <Page testid="view-workspace" eyebrow={me.org?.name} title="Agency workspace"
      sub="Everything assigned to your agency. You can submit and report, but only BluBridge approves and verifies.">
      <div className="grid gap-4 sm:grid-cols-3">
        {[["Briefs assigned", campaigns?.length, "/campaigns"], ["Accounts proposed", accounts?.length, "/accounts"], ["Posts to deliver", slots?.length, "/approvals?status=all"]].map(([t, n, to]) => (
          <Link key={t} to={to} data-testid={`workspace-stat-${t.toLowerCase().replace(/ /g, "-")}`} className="rounded-lg border border-[#DED8CC] bg-[#FFFDF7] p-5 transition-colors hover:border-[#0B1B3C]">
            <p className="font-mono text-3xl font-bold text-slate-900">{n ?? "–"}</p>
            <p className="mt-2 text-sm text-slate-600">{t}</p>
          </Link>
        ))}
      </div>
      <div className="mt-8 space-y-6">
        {GROUPS.map(([status, title]) => {
          const rows = byStatus(status);
          if (!rows.length) return null;
          return (
            <Card key={status} title={title} right={<StatusBadge status={status} />} testid={`workspace-group-${status}`}>
              <Table testid={`workspace-table-${status}`} head={["Slot", "Brief", "Account", "Due", ""]}>
                {rows.map((s) => (
                  <tr key={s.id} data-testid={`workspace-row-${s.id}`}>
                    <td className={td}><Mono>{s.code}</Mono></td>
                    <td className={td}>{s.campaign_title}</td>
                    <td className={td}>{s.account ? `${s.account.public_name} · ${s.account.platform}` : "—"}</td>
                    <td className={`${td} font-mono text-xs ${s.overdue ? "text-rose-700" : "text-slate-500"}`}>{fmt(s.due_at, s.timezone)}</td>
                    <td className={td}>
                      <Button asChild size="sm" className="bg-[#0B1B3C] hover:bg-[#15295A]" data-testid={`workspace-open-${s.id}`}>
                        <Link to={`/slots/${s.id}`}>{WORK_ACTION[s.status] || "Open"}</Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </Table>
            </Card>
          );
        })}
        {!slots?.length && <Empty>No briefs have been assigned to your agency yet.</Empty>}
      </div>
    </Page>
  );
}
