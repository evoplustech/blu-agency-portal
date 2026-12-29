import { useState } from "react";
import { toast } from "sonner";
import { Copy, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useGet, useApi, useAct, useMe, fmt } from "@/lib/api";
import { Page, Card, Table, td, Empty, Mono, Modal, Field, inputCls, StatusBadge } from "@/components/bits";

const emptyTransfer = { name: "", email: "", expires_in_days: 7, transfer: true, password: "", confirm_phrase: "" };

function OwnershipCard() {
  const api = useApi();
  const act = useAct();
  const { data: invites, refetch } = useGet("/ownership/invitations");
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState("form");
  const [form, setForm] = useState(emptyTransfer);
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const copy = (value) => navigator.clipboard?.writeText(value).then(() => toast.success("Link copied"), () => toast.error("Copy the link manually"));
  const start = () => { setForm(emptyTransfer); setLink(""); setError(""); setStep("form"); setOpen(true); };
  const submit = async () => {
    setError("");
    try {
      const r = await api.post("/ownership/invitations", {
        name: form.name.trim(), email: form.email.trim(), expires_in_days: Number(form.expires_in_days),
        transfer: form.transfer, password: form.password || null, confirm_phrase: form.confirm_phrase || null,
      });
      toast.success(form.transfer ? "Ownership invitation sent" : "Owner invitation sent");
      setLink(r.link);
      setStep("sent");
      refetch();
    } catch (e) {
      setError(e.message);
      toast.error(e.message);
    }
  };
  const resend = async (id) => {
    const r = await act(() => api.post(`/ownership/invitations/${id}/resend`), "Invitation resent with a new link");
    if (r) { refetch(); setForm({ ...emptyTransfer, email: "" }); setLink(r.link); setStep("sent"); setOpen(true); }
  };
  return (
    <Card title="Ownership" testid="settings-ownership"
      right={<Button data-testid="ownership-transfer-button" className="bg-[#0B1B3C] hover:bg-[#15295A]" onClick={start}><ShieldCheck className="mr-1.5 h-4 w-4" />Transfer ownership</Button>}>
      <p className="text-sm text-slate-600">
        Invite someone to take BluBridge owner access. Your access stays active until they sign in with the invited email,
        verify it and accept. BluBridge is never left without an owner.
      </p>
      {!invites?.length ? <Empty>No ownership invitation has been sent.</Empty> : (
        <Table testid="ownership-table" head={["Invitee", "Type", "Status", "Expires", ""]}>
          {invites.map((i) => (
            <tr key={i.id} data-testid={`ownership-row-${i.id}`}>
              <td className={td}><p className="font-medium">{i.invitee_name || "—"}</p><p className="text-xs text-slate-500">{i.email}</p></td>
              <td className={`${td} text-xs`}>{i.transfer ? `Transfer from ${i.transfer_from_name || "owner"}` : "Additional owner"}</td>
              <td className={td}><StatusBadge status={i.status} testid={`ownership-status-${i.id}`} />
                {i.accepted_at && <p className="mt-1 text-xs text-slate-500">by {i.accepted_by_name} · {fmt(i.accepted_at)}</p>}</td>
              <td className={`${td} font-mono text-xs`}>{fmt(i.expires_at)}</td>
              <td className={td}>
                <div className="flex flex-wrap gap-2">
                  {["pending", "expired"].includes(i.status) && <Button size="sm" variant="outline" data-testid={`ownership-resend-${i.id}`} onClick={() => resend(i.id)}>Resend</Button>}
                  {i.status === "pending" && <Button size="sm" variant="outline" data-testid={`ownership-cancel-${i.id}`}
                    onClick={() => act(() => api.post(`/ownership/invitations/${i.id}/cancel`), "Invitation cancelled").then(refetch)}>Cancel</Button>}
                </div>
              </td>
            </tr>
          ))}
        </Table>
      )}
      <Modal open={open} onClose={() => setOpen(false)} title="Transfer BluBridge ownership"
        desc="The invitation is single-use and expires. Nothing changes until the new owner accepts." testid="ownership-modal">
        {step === "form" && (
          <div className="space-y-4">
            <Field label="New owner's name"><input data-testid="ownership-name-input" className={inputCls} value={form.name} onChange={set("name")} /></Field>
            <Field label="New owner's email" hint="They may already have an account, or create one with this address."><input data-testid="ownership-email-input" type="email" className={inputCls} value={form.email} onChange={set("email")} /></Field>
            <Field label="Invitation expires after (days)"><input data-testid="ownership-expiry-input" type="number" min="1" max="60" className={inputCls} value={form.expires_in_days} onChange={set("expires_in_days")} /></Field>
            <label className="flex items-start gap-2 text-sm text-slate-700">
              <input type="checkbox" data-testid="ownership-transfer-checkbox" className="mt-1" checked={form.transfer} onChange={(e) => setForm({ ...form, transfer: e.target.checked })} />
              <span>Step down when they accept. Leave unticked to add them as an additional owner alongside you.</span>
            </label>
            <Button data-testid="ownership-review-button" className="bg-[#0B1B3C] hover:bg-[#15295A]"
              disabled={!form.name.trim() || !form.email.trim()} onClick={() => setStep("confirm")}>Continue</Button>
          </div>
        )}
        {step === "confirm" && (
          <div className="space-y-4" data-testid="ownership-confirm-step">
            <div className="rounded-lg border border-[#DED8CC] bg-[#F3EFE7] p-4 text-sm text-slate-700">
              <p><span className="font-semibold">{form.name}</span> ({form.email}) will be invited as a BluBridge owner.</p>
              <p className="mt-2">{form.transfer
                ? "When they sign in with that verified address and accept, they receive full owner access and your account moves to reviewer level. Until then nothing changes."
                : "When they accept, they receive full owner access. Your owner access stays unchanged."}</p>
            </div>
            <Field label="Confirm it is you" hint="Enter your account password, or type TRANSFER if you sign in with Google.">
              <input data-testid="ownership-password-input" type="password" autoComplete="current-password" className={inputCls} placeholder="Your password" value={form.password} onChange={set("password")} />
            </Field>
            <input data-testid="ownership-phrase-input" className={inputCls} placeholder="or type TRANSFER" value={form.confirm_phrase} onChange={set("confirm_phrase")} />
            {error && <p data-testid="ownership-error" className="text-sm font-medium text-rose-700">{error}</p>}
            <div className="flex gap-2">
              <Button data-testid="ownership-confirm-button" className="bg-[#0B1B3C] hover:bg-[#15295A]" disabled={!form.password && !form.confirm_phrase} onClick={submit}>Send ownership invitation</Button>
              <Button variant="outline" data-testid="ownership-back-button" onClick={() => setStep("form")}>Back</Button>
            </div>
          </div>
        )}
        {step === "sent" && (
          <div className="space-y-3" data-testid="ownership-sent-step">
            <p className="text-sm text-slate-600">{form.email ? `The invitation email is on its way. This private link is shown once — share it only with ${form.email}.` : "This private link replaces the previous one and is shown once. Share it only with the invited person."}</p>
            <div className="flex gap-2">
              <input readOnly data-testid="ownership-link-output" className={`${inputCls} font-mono text-xs`} value={link} />
              <Button variant="outline" data-testid="ownership-copy-button" onClick={() => copy(link)}><Copy className="h-4 w-4" /></Button>
            </div>
            <Button data-testid="ownership-done-button" onClick={() => setOpen(false)}>Done</Button>
          </div>
        )}
      </Modal>
    </Card>
  );
}

function PendingOwnership({ invite, onAccepted }) {
  const api = useApi();
  const act = useAct();
  return (
    <Card title="Ownership invitation" className="mt-6 border-[#0B1B3C]/30" testid="ownership-pending-card">
      <p className="text-sm text-slate-700">
        {invite.created_by_name || "A BluBridge owner"} invited <span className="font-semibold">{invite.email}</span> to
        {invite.transfer ? " take over BluBridge ownership" : " join as a BluBridge owner"}. Valid until {fmt(invite.expires_at)}.
      </p>
      <Button data-testid="ownership-accept-button" className="mt-4 bg-[#0B1B3C] hover:bg-[#15295A]"
        onClick={() => act(() => api.post("/ownership/accept", { invitation_id: invite.id }), "You are now a BluBridge owner").then((r) => r && onAccepted())}>
        Accept owner access
      </Button>
    </Card>
  );
}

export default function Settings() {
  const me = useMe();
  const owner = me.role === "owner";
  const { data: team } = useGet(owner ? "/team" : null);
  const { data: audit } = useGet(owner ? "/audit?limit=100" : null);
  const { data: pending, refetch: refetchPending } = useGet("/ownership/pending-for-me");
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
                    <td className={`${td} capitalize`}>{t.role}{t.user_id === me.user_id ? " (you)" : ""}</td>
                  </tr>
                ))}
              </Table>
            )}
            <p className="mt-3 text-xs text-slate-500">Invite reviewers from the Agencies view.</p>
          </Card>
        )}
      </div>
      {pending && <PendingOwnership invite={pending} onAccepted={() => { refetchPending(); window.location.reload(); }} />}
      {owner && <div className="mt-6"><OwnershipCard /></div>}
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
