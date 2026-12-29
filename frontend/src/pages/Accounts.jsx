import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Plus, ShieldCheck, AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useGet, useApi, useAct, useMe, fmt, qs } from "@/lib/api";
import { Page, Table, td, Modal, Field, Sel, inputCls, Empty, StatusBadge, Mono, Flag, FilePicker, Card } from "@/components/bits";

const PLATFORMS = ["X", "LinkedIn", "Reddit", "YouTube", "Newsletter", "Instagram", "Threads", "Other"];
const STATUSES = [["", "Any status"], ["pending", "Pending review"], ["approved", "Approved"], ["replacement_requested", "Replacement requested"], ["rejected", "Rejected"]];

const empty = {
  campaign_id: "", platform: "X", public_name: "", handle: "", profile_url: "", identifier: "", private_channel: false,
  agreed_proof: "", niche: "", language: "", audience_country: "", followers: "", average_impressions: "",
  measurement_date: "", prior_posts: "", authority_declared: false, authority_note: "",
};

export default function Accounts() {
  const me = useMe();
  const api = useApi();
  const act = useAct();
  const [params, setParams] = useSearchParams();
  const canPropose = me.permissions.includes("account:write");
  const canDecide = me.permissions.includes("account:decide");
  const filters = { campaign_id: params.get("campaign_id") || "", agency_id: params.get("agency_id") || "", platform: params.get("platform") || "", status: params.get("status") || "", niche: params.get("niche") || "" };
  const { data: rows } = useGet(`/accounts${qs(filters)}`);
  const { data: campaigns } = useGet("/campaigns");
  const { data: agencies } = useGet(canDecide ? "/agencies" : null);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(empty);
  const [files, setFiles] = useState([]);
  const [editing, setEditing] = useState(null);
  const [decide, setDecide] = useState(null);
  const [reason, setReason] = useState("");
  const [decision, setDecision] = useState("approve");
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });
  const setFilter = (k, v) => setParams({ ...filters, [k]: v });

  const openNew = () => { setEditing(null); setForm({ ...empty, campaign_id: filters.campaign_id || campaigns?.[0]?.id || "" }); setFiles([]); setOpen(true); };
  const openEdit = (a) => {
    setEditing(a);
    setForm({ ...empty, ...a, followers: a.followers ?? "", average_impressions: a.average_impressions ?? "", prior_posts: (a.prior_posts || []).join("\n") });
    setFiles([]);
    setOpen(true);
  };
  const save = async () => {
    const body = {
      ...form,
      followers: form.followers === "" ? null : Number(form.followers),
      average_impressions: form.average_impressions === "" ? null : Number(form.average_impressions),
      measurement_date: form.measurement_date || null,
      prior_posts: String(form.prior_posts || "").split("\n").map((x) => x.trim()).filter(Boolean),
      authority_file_id: files[0]?.id || form.authority_file_id || null,
    };
    const r = editing ? await act(() => api.patch(`/accounts/${editing.id}`, body), "Account updated")
      : await act(() => api.post("/accounts", body), "Account proposed for review");
    if (r) {
      setOpen(false);
      if (r.identity_changed) act(() => Promise.resolve(), "Platform or handle changed — fresh account and content approvals are needed");
    }
  };
  const sendDecision = async () => {
    if (await act(() => api.post(`/accounts/${decide.id}/decision`, { decision, identity_version: decide.identity_version, reason }), "Decision recorded")) {
      setDecide(null); setReason("");
    }
  };

  return (
    <Page testid="view-accounts" eyebrow="Publishing accounts" title="Creator accounts"
      sub="Agencies manage public accounts on behalf of creators. No creator logs in and no social password is stored."
      actions={canPropose && <Button data-testid="account-new-button" className="bg-[#0B1B3C] hover:bg-[#15295A]" onClick={openNew}><Plus className="mr-1.5 h-4 w-4" />Propose account</Button>}>
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Sel testid="accounts-filter-campaign" value={filters.campaign_id} onChange={(v) => setFilter("campaign_id", v)} placeholder="All campaigns" options={(campaigns || []).map((c) => [c.id, c.title])} />
        {canDecide && <Sel testid="accounts-filter-agency" value={filters.agency_id} onChange={(v) => setFilter("agency_id", v)} placeholder="All agencies" options={(agencies || []).map((a) => [a.id, a.name])} />}
        <Sel testid="accounts-filter-platform" value={filters.platform} onChange={(v) => setFilter("platform", v)} placeholder="All platforms" options={PLATFORMS} />
        <Sel testid="accounts-filter-status" value={filters.status} onChange={(v) => setFilter("status", v)} options={STATUSES} />
      </div>
      {!rows?.length ? <Empty>No accounts match these filters.</Empty> : (
        <Table testid="accounts-table" head={["Account", "Platform", "Campaign", canDecide ? "Agency" : "Reach", "Status", ""]}>
          {rows.map((a) => (
            <tr key={a.id} data-testid={`account-row-${a.id}`}>
              <td className={td}>
                <p className="font-medium text-slate-900">{a.public_name}</p>
                <p className="font-mono text-xs text-slate-500">{a.handle || a.identifier}</p>
                {a.private_channel && <span className="mt-1 inline-block rounded border border-[#CFC8B9] bg-[#F3EFE7] px-1.5 text-[11px] text-slate-600">Private channel</span>}
                {a.repeated_across_agencies && <Flag testid={`account-duplicate-${a.id}`}><AlertTriangle className="mr-1 inline h-3 w-3" />Also proposed by another agency</Flag>}
              </td>
              <td className={td}>{a.platform}{a.profile_url && <a href={a.profile_url} target="_blank" rel="noreferrer" className="ml-1 text-xs text-[#13306B] hover:underline">profile</a>}</td>
              <td className={`${td} text-xs text-slate-600`}>{a.campaign_title}</td>
              <td className={`${td} text-xs text-slate-600`}>{canDecide ? a.agency_name : `${a.followers ?? "—"} followers`}</td>
              <td className={td}><StatusBadge status={a.status} /><p className="mt-1 font-mono text-[11px] text-slate-400">identity v{a.identity_version}</p></td>
              <td className={td}>
                <div className="flex flex-wrap gap-2">
                  {canDecide && <Button size="sm" variant="outline" data-testid={`account-review-${a.id}`} onClick={() => { setDecide(a); setDecision("approve"); setReason(""); }}>Review</Button>}
                  {canPropose && <Button size="sm" variant="outline" data-testid={`account-edit-${a.id}`} onClick={() => openEdit(a)}>Edit</Button>}
                </div>
              </td>
            </tr>
          ))}
        </Table>
      )}

      <Modal open={open} onClose={() => setOpen(false)} wide title={editing ? "Edit account" : "Propose a publishing account"}
        desc="Changing the platform, handle, profile link or identifier needs fresh account and content approvals." testid="account-modal">
        <div className="space-y-4">
          <Field label="Campaign"><Sel testid="account-campaign-select" value={form.campaign_id} onChange={(v) => setForm({ ...form, campaign_id: v })} placeholder="Select a brief" options={(campaigns || []).map((c) => [c.id, c.title])} /></Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Platform or channel"><Sel testid="account-platform-select" value={PLATFORMS.includes(form.platform) ? form.platform : "Other"} onChange={(v) => setForm({ ...form, platform: v === "Other" ? "" : v })} options={PLATFORMS} /></Field>
            {!PLATFORMS.slice(0, -1).includes(form.platform) && (
              <Field label="Custom channel name" hint="Any platform or private community can be named here."><input data-testid="account-custom-platform-input" className={inputCls} value={form.platform === "Other" ? "" : form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })} /></Field>
            )}
            <Field label="Public display name"><input data-testid="account-name-input" className={inputCls} value={form.public_name} onChange={set("public_name")} /></Field>
            <Field label="Handle"><input data-testid="account-handle-input" className={inputCls} value={form.handle} onChange={set("handle")} /></Field>
            <Field label="Public profile link" hint="Required for a public account."><input data-testid="account-url-input" className={inputCls} placeholder="https://" value={form.profile_url} onChange={set("profile_url")} /></Field>
          </div>
          <label className="flex items-center gap-2 text-sm"><input data-testid="account-private-checkbox" type="checkbox" checked={form.private_channel} onChange={(e) => setForm({ ...form, private_channel: e.target.checked })} />This is a private or closed channel</label>
          {form.private_channel && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Stable identifier" hint="Group ID, list name or other stable reference."><input data-testid="account-identifier-input" className={inputCls} value={form.identifier} onChange={set("identifier")} /></Field>
              <Field label="Agreed proof" hint="What evidence will be supplied after publication."><input data-testid="account-proof-input" className={inputCls} value={form.agreed_proof} onChange={set("agreed_proof")} /></Field>
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Niche"><input data-testid="account-niche-input" className={inputCls} value={form.niche} onChange={set("niche")} /></Field>
            <Field label="Language"><input data-testid="account-language-input" className={inputCls} value={form.language} onChange={set("language")} /></Field>
            <Field label="Main audience country"><input data-testid="account-country-input" className={inputCls} value={form.audience_country} onChange={set("audience_country")} /></Field>
            <Field label="Followers"><input data-testid="account-followers-input" type="number" min="0" className={inputCls} value={form.followers} onChange={set("followers")} /></Field>
            <Field label="Average impressions"><input data-testid="account-impressions-input" type="number" min="0" className={inputCls} value={form.average_impressions} onChange={set("average_impressions")} /></Field>
            <Field label="Measured on"><input data-testid="account-measured-input" type="date" className={inputCls} value={form.measurement_date || ""} onChange={set("measurement_date")} /></Field>
          </div>
          <Field label="Examples of prior posts" hint="One link per line."><textarea data-testid="account-prior-input" rows={2} className={inputCls} value={form.prior_posts} onChange={set("prior_posts")} /></Field>
          <Field label="Authority evidence (optional)"><FilePicker testid="account-authority-file" campaignId={form.campaign_id} value={files} onChange={setFiles} /></Field>
          <Field label="Authority note"><input data-testid="account-authority-note-input" className={inputCls} value={form.authority_note} onChange={set("authority_note")} /></Field>
          <label className="flex items-start gap-2 text-sm"><input data-testid="account-authority-checkbox" type="checkbox" checked={form.authority_declared} onChange={(e) => setForm({ ...form, authority_declared: e.target.checked })} />
            <span>I confirm this agency is authorised to publish on this profile. BluBridge approval is a separate decision.</span></label>
          <Button data-testid="account-save-button" className="bg-[#0B1B3C] hover:bg-[#15295A]" disabled={!form.campaign_id || !form.public_name.trim() || !form.platform.trim()} onClick={save}>{editing ? "Save changes" : "Submit for review"}</Button>
        </div>
      </Modal>

      <Modal open={!!decide} onClose={() => setDecide(null)} wide title="Review publishing account" desc="This decision is separate from approving any post." testid="account-decision-modal">
        {decide && (
          <div className="space-y-4">
            <Card testid="account-decision-summary">
              <dl className="grid grid-cols-2 gap-2 text-sm">
                {[["Account", decide.public_name], ["Platform", decide.platform], ["Handle", decide.handle || decide.identifier],
                  ["Profile", decide.profile_url || "Private channel"], ["Agreed proof", decide.agreed_proof || "Public link"],
                  ["Niche", decide.niche], ["Followers", decide.followers], ["Measured", decide.measurement_date],
                  ["Authority", decide.authority_declared ? "Declared by agency" : "Not declared"], ["Identity version", `v${decide.identity_version}`]].map(([k, v]) => (
                  <div key={k}><dt className="text-xs text-slate-500">{k}</dt><dd className="text-slate-900">{v || "—"}</dd></div>
                ))}
              </dl>
              {!!decide.prior_posts?.length && <ul className="mt-3 space-y-1 text-xs">{decide.prior_posts.map((l) => <li key={l}><a href={l} target="_blank" rel="noreferrer" className="text-[#13306B] hover:underline">{l}</a></li>)}</ul>}
              {!!decide.history?.length && (
                <ol data-testid="account-history" className="mt-4 space-y-1 border-t border-[#E6E1D6] pt-3 text-xs text-slate-600">
                  {decide.history.map((h, i) => <li key={i}><Mono>{h.event}</Mono> {h.by} · {fmt(h.at)} {h.reason}</li>)}
                </ol>
              )}
            </Card>
            <Field label="Decision"><Sel testid="account-decision-select" value={decision} onChange={setDecision}
              options={[["approve", "Approve this account"], ["request_replacement", "Request a replacement account"], ["reject", "Reject"]]} /></Field>
            <Field label="Reason" hint="Required unless you approve."><textarea data-testid="account-decision-reason" rows={2} className={inputCls} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
            <Button data-testid="account-decision-submit" className="bg-[#0B1B3C] hover:bg-[#15295A]" onClick={sendDecision}><ShieldCheck className="mr-1.5 h-4 w-4" />Record decision</Button>
          </div>
        )}
      </Modal>
    </Page>
  );
}
