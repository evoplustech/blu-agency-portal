import { useState } from "react";
import { Link } from "react-router-dom";
import { Copy, Plus } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useGet, useApi, useAct, useMe, fmt } from "@/lib/api";
import { Page, Card, StatusBadge, Table, td, Modal, Field, Sel, inputCls, Empty } from "@/components/bits";

const TABS = ["all", "pending", "accepted", "expired", "revoked"];

export default function Agencies() {
  const me = useMe();
  const api = useApi();
  const act = useAct();
  const owner = me.role === "owner";
  const { data: agencies } = useGet("/agencies");
  const { data: invites } = useGet(owner ? "/invitations" : null);
  const [tab, setTab] = useState("all");
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ kind: "agency", email: "", agency_name: "", expires_in_days: 7 });
  const [link, setLink] = useState("");
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const submit = async () => {
    const r = await act(() => api.post("/invitations", { ...form, expires_in_days: Number(form.expires_in_days) }), "Invitation created");
    if (r) setLink(r.link);
  };
  const copy = () => navigator.clipboard?.writeText(link).then(() => toast.success("Link copied"), () => toast.error("Copy the link manually"));
  const shown = (invites || []).filter((i) => tab === "all" || i.status === tab);
  return (
    <Page testid="view-agencies" eyebrow="Network" title="Agencies" sub="Invite one coordinator per agency by email or private link. Invitations expire and can be revoked."
      actions={owner && <Button data-testid="invite-open-button" className="bg-[#0B1B3C] hover:bg-[#15295A]" onClick={() => { setLink(""); setOpen(true); }}><Plus className="mr-1.5 h-4 w-4" />Invite</Button>}>
      <h2 className="mb-3 text-base font-semibold">Agencies on the portal</h2>
      {!agencies?.length ? <Empty>No agency has accepted an invitation yet.</Empty> : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {agencies.map((a) => (
            <Card key={a.id} testid={`agency-card-${a.id}`}>
              <p className="text-base font-semibold text-slate-900">{a.name}</p>
              <p className="mt-1 text-sm text-slate-600">{a.contact?.name} · {a.contact?.email}</p>
              <p className="mt-3 font-mono text-xs text-slate-500">{a.campaigns} campaign(s) · {a.accounts} proposed account(s)</p>
              <Link to={`/accounts?agency_id=${a.id}`} data-testid={`agency-accounts-link-${a.id}`} className="mt-3 inline-block text-xs font-medium text-[#13306B] hover:underline">View proposed accounts</Link>
            </Card>
          ))}
        </div>
      )}
      {owner && (
        <>
          <div className="mb-3 mt-10 flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold">Invitations</h2>
            <div className="flex flex-wrap gap-1">
              {TABS.map((t) => (
                <button key={t} data-testid={`invite-tab-${t}`} onClick={() => setTab(t)}
                  className={`rounded-full px-3 py-1 text-xs font-medium capitalize transition-colors ${tab === t ? "bg-slate-900 text-white" : "bg-[#FFFDF7] text-slate-600 hover:bg-slate-100"}`}>{t}</button>
              ))}
            </div>
          </div>
          {!shown.length ? <Empty>No invitations here.</Empty> : (
            <Table testid="invitations-table" head={["Invitee", "Type", "Status", "Sent", "Expires", ""]}>
              {shown.map((i) => (
                <tr key={i.id} data-testid={`invitation-row-${i.id}`}>
                  <td className={td}><p className="font-medium">{i.agency_name || "Reviewer"}</p><p className="text-xs text-slate-500">{i.email || "Private link only"}</p></td>
                  <td className={`${td} capitalize`}>{i.kind}</td>
                  <td className={td}><StatusBadge status={i.status} />{i.accepted_by_name && <p className="mt-1 text-xs text-slate-500">by {i.accepted_by_name}</p>}</td>
                  <td className={`${td} font-mono text-xs`}>{fmt(i.created_at)}</td>
                  <td className={`${td} font-mono text-xs`}>{fmt(i.expires_at)}</td>
                  <td className={td}>{i.status === "pending" && <Button size="sm" variant="outline" data-testid={`invite-revoke-${i.id}`} onClick={() => act(() => api.post(`/invitations/${i.id}/revoke`), "Invitation revoked")}>Revoke</Button>}</td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Invite to BluBridge" desc="The private link is shown once. Anyone signing in with it must match the email, when one is given." testid="invite-modal">
        {link ? (
          <div className="space-y-3">
            <p className="text-sm text-slate-600">Share this private link. It will not be shown again.</p>
            <div className="flex gap-2">
              <input readOnly data-testid="invite-link-output" className={`${inputCls} font-mono text-xs`} value={link} />
              <Button variant="outline" data-testid="invite-copy-button" onClick={copy}><Copy className="h-4 w-4" /></Button>
            </div>
            <Button data-testid="invite-done-button" onClick={() => setOpen(false)}>Done</Button>
          </div>
        ) : (
          <div className="space-y-4">
            <Field label="Invite as"><Sel testid="invite-kind-select" value={form.kind} onChange={(v) => setForm({ ...form, kind: v })} options={[["agency", "Agency coordinator"], ["reviewer", "BluBridge reviewer"]]} /></Field>
            {form.kind === "agency" && <Field label="Agency name"><input data-testid="invite-agency-name-input" className={inputCls} value={form.agency_name} onChange={set("agency_name")} /></Field>}
            <Field label="Email" hint={form.kind === "agency" ? "Leave blank to invite by private link only." : "Required for reviewers."}><input data-testid="invite-email-input" type="email" className={inputCls} value={form.email} onChange={set("email")} /></Field>
            <Field label="Expires after (days)"><input data-testid="invite-expiry-input" type="number" min="1" max="60" className={inputCls} value={form.expires_in_days} onChange={set("expires_in_days")} /></Field>
            <Button data-testid="invite-submit-button" className="bg-[#0B1B3C] hover:bg-[#15295A]" onClick={submit}>Create invitation</Button>
          </div>
        )}
      </Modal>
    </Page>
  );
}
