import { useGet, useMe, fmt } from "@/lib/api";
import { Page, Card, Table, td, Empty, Mono } from "@/components/bits";

export default function Settings() {
  const me = useMe();
  const owner = me.role === "owner";
  const { data: team } = useGet(owner ? "/team" : null);
  const { data: audit } = useGet(owner ? "/audit?limit=100" : null);
  return (
    <Page testid="view-settings" eyebrow="Account" title="Settings" sub="Your access, the BluBridge team and the full audit trail.">
      <div className="grid gap-6 lg:grid-cols-3">
        <Card title="Your access" testid="settings-profile">
          <dl className="space-y-2 text-sm">
            {[["Name", me.name], ["Email", me.email], ["Role", me.role], ["Organisation", me.org?.name], ["Brand", me.brand?.name]].map(([k, v]) => (
              <div key={k} className="flex justify-between gap-2 border-b border-[#E6E1D6] pb-2 last:border-0"><dt className="text-slate-500">{k}</dt><dd className="font-medium text-slate-900">{v || "—"}</dd></div>
            ))}
          </dl>
          <p className="mt-4 text-xs text-slate-500">Permissions: {me.permissions.join(", ")}</p>
        </Card>
        {owner && (
          <Card title="BluBridge team" className="lg:col-span-2" testid="settings-team">
            {!team?.length ? <Empty>No team members yet.</Empty> : (
              <Table testid="settings-team-table" head={["Name", "Email", "Role"]}>
                {team.map((t) => (
                  <tr key={t.user_id} data-testid={`team-row-${t.user_id}`}>
                    <td className={td}>{t.name}</td>
                    <td className={`${td} text-slate-600`}>{t.email}</td>
                    <td className={`${td} capitalize`}>{t.role}</td>
                  </tr>
                ))}
              </Table>
            )}
            <p className="mt-3 text-xs text-slate-500">Invite reviewers from the Agencies view. Owner management and ownership transfer arrive in the next release.</p>
          </Card>
        )}
      </div>
      {owner && (
        <Card title="Audit trail" className="mt-6" testid="settings-audit">
          {!audit?.length ? <Empty>No activity recorded yet.</Empty> : (
            <Table testid="settings-audit-table" head={["When", "Actor", "Action", "Detail"]}>
              {audit.map((a) => (
                <tr key={a.id} data-testid={`audit-row-${a.id}`}>
                  <td className={`${td} whitespace-nowrap font-mono text-xs text-slate-500`}>{fmt(a.at)}</td>
                  <td className={td}>{a.actor_name}<p className="text-xs capitalize text-slate-500">{a.actor_role}</p></td>
                  <td className={td}><Mono>{a.action}</Mono></td>
                  <td className={`${td} text-xs text-slate-600`}>{a.detail}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      )}
    </Page>
  );
}
