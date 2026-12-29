import { Link, useSearchParams } from "react-router-dom";
import { useGet, useMe, fmt, qs } from "@/lib/api";
import { Page, Table, td, Empty, StatusBadge, Mono, Flag, Sel } from "@/components/bits";

// Shared filtered list of promised posts, used by Approvals and Publications.
export default function SlotsPage({ testid, eyebrow, title, sub, defaults, statuses }) {
  const me = useMe();
  const [params, setParams] = useSearchParams();
  const status = params.get("status") || defaults;
  const campaign_id = params.get("campaign_id") || "";
  const agency_id = params.get("agency_id") || "";
  const overdue = params.get("overdue") === "true";
  const { data: campaigns } = useGet("/campaigns");
  const { data: agencies } = useGet(me.role === "coordinator" ? null : "/agencies");
  const { data: rows } = useGet(`/slots${qs({ status: status === "all" ? "" : status, campaign_id, agency_id, overdue: overdue ? "true" : "" })}`);
  const update = (patch) => setParams({ status, campaign_id, agency_id, overdue: String(overdue), ...patch });
  const chips = [["all", "Everything"], ...statuses.map((s) => [s, s.replace(/_/g, " ")])];
  return (
    <Page testid={testid} eyebrow={eyebrow} title={title} sub={sub}>
      <div className="mb-4 flex flex-wrap gap-1">
        {chips.map(([v, labelText]) => (
          <button key={v} data-testid={`slot-filter-${v}`} onClick={() => update({ status: v })}
            className={`rounded-full px-3 py-1 text-xs font-medium capitalize transition-colors ${status === v ? "bg-slate-900 text-white" : "bg-[#FFFDF7] text-slate-600 hover:bg-slate-100"}`}>{labelText}</button>
        ))}
        <button data-testid="slot-filter-overdue" onClick={() => update({ overdue: String(!overdue) })}
          className={`rounded-full px-3 py-1 text-xs font-medium transition-colors ${overdue ? "bg-rose-700 text-white" : "bg-[#FFFDF7] text-slate-600 hover:bg-slate-100"}`}>Overdue only</button>
      </div>
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <Sel testid="slots-filter-campaign" value={campaign_id} onChange={(v) => update({ campaign_id: v })} placeholder="All campaigns" options={(campaigns || []).map((c) => [c.id, c.title])} />
        {agencies && <Sel testid="slots-filter-agency" value={agency_id} onChange={(v) => update({ agency_id: v })} placeholder="All agencies" options={agencies.map((a) => [a.id, a.name])} />}
      </div>
      {!rows?.length ? <Empty>Nothing here right now.</Empty> : (
        <Table testid="slots-table" head={["Slot", "Campaign", "Account", "Status", "Evidence", "Due", ""]}>
          {rows.map((s) => (
            <tr key={s.id} data-testid={`slot-row-${s.id}`}>
              <td className={td}><Mono>{s.code}</Mono>{s.current_version && <p className="mt-1 font-mono text-[11px] text-slate-400">v{s.current_version}</p>}</td>
              <td className={td}><p className="text-sm text-slate-900">{s.campaign_title}</p><p className="text-xs text-slate-500">{s.agency_name}</p></td>
              <td className={td}>{s.account ? <><p className="text-sm">{s.account.public_name}</p><p className="text-xs text-slate-500">{s.account.platform}</p></> : "—"}</td>
              <td className={td}>
                <StatusBadge status={s.status} />
                {s.account_status && s.account_status !== "approved" && <p className="mt-1 text-[11px] text-amber-700">account {s.account_status.replace(/_/g, " ")}</p>}
              </td>
              <td className={td}>
                {s.publication ? (
                  <>
                    {s.publication.live_url ? <a href={s.publication.live_url} target="_blank" rel="noreferrer" className="text-xs text-[#13306B] hover:underline">live link</a> : <span className="text-xs text-slate-600">{s.publication.evidence_ref}</span>}
                    <div className="mt-1 flex flex-wrap gap-1">
                      {(s.publication.flags || []).map((f) => <Flag key={f} testid={`slot-flag-${f}`}>{f.replace(/_/g, " ")}</Flag>)}
                      {(s.publication.reviewer_flags || []).map((f) => <Flag key={f}>{f.replace(/_/g, " ")}</Flag>)}
                    </div>
                  </>
                ) : <span className="text-xs text-slate-400">—</span>}
              </td>
              <td className={`${td} font-mono text-xs ${s.overdue ? "text-rose-700" : "text-slate-500"}`}>{fmt(s.due_at, s.timezone)}</td>
              <td className={td}><Link data-testid={`slot-open-${s.id}`} to={`/slots/${s.id}`} className="text-sm font-medium text-[#0B1B3C] hover:underline">Open</Link></td>
            </tr>
          ))}
        </Table>
      )}
    </Page>
  );
}
