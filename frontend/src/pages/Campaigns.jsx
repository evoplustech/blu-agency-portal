import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { Plus, Megaphone, Send as SendIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useGet, useApi, useAct, useMe, fmt, isoToLocal, zonedToIso, tzLabel } from "@/lib/api";
import { Page, Card, Table, td, Modal, Field, Sel, inputCls, Empty, StatusBadge, Mono, FilePicker, FileLinks, Loader, NotFound } from "@/components/bits";
import Conversation from "@/components/Conversation";

const TZS = ["Asia/Kolkata", "UTC", "America/New_York", "Europe/London", "Asia/Singapore"];
const SLOT_ACTION = {
  awaiting_submission: "Submit draft",
  changes_requested: "Revise draft",
  in_review: "View draft",
  approved: "Report publication",
  issue_raised: "Resolve issue",
};
const CHANNELS = ["X", "LinkedIn", "Reddit", "YouTube", "Newsletter", "Private channel"];

const emptyCampaign = {
  title: "", audience: "", channel_mix: [], timezone: "Asia/Kolkata", release_start: "", release_end: "",
  draft_deadline: "", publish_deadline: "", proof_requirements: "", reviewer_ids: [],
};

function CampaignForm({ initial, agencies, team, onSave, testid }) {
  const [f, setF] = useState(initial);
  const [custom, setCustom] = useState("");
  const [assign, setAssign] = useState({ agency_id: "", promised_posts: 3 });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const time = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const toggle = (list, v) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);
  const save = () => {
    const payload = { ...f };
    ["release_start", "release_end", "draft_deadline", "publish_deadline"].forEach((k) => {
      payload[k] = f[k] ? zonedToIso(f[k], f.timezone) : null;
    });
    onSave(payload, assign.agency_id ? [{ agency_id: assign.agency_id, promised_posts: Number(assign.promised_posts) }] : []);
  };
  return (
    <div data-testid={testid} className="space-y-4">
      <Field label="Campaign title"><input data-testid="campaign-title-input" className={inputCls} value={f.title} onChange={set("title")} /></Field>
      <Field label="Audience and intent"><textarea data-testid="campaign-audience-input" rows={2} className={inputCls} value={f.audience} onChange={set("audience")} /></Field>
      <Field label="Channel mix" hint="Any platform or custom channel can be used; this is guidance for agencies.">
        <div className="flex flex-wrap gap-2">
          {[...CHANNELS, ...f.channel_mix.filter((c) => !CHANNELS.includes(c))].map((c) => (
            <button key={c} type="button" data-testid={`campaign-channel-${c.toLowerCase().replace(/ /g, "-")}`} onClick={() => setF({ ...f, channel_mix: toggle(f.channel_mix, c) })}
              className={`rounded-full border px-3 py-1 text-xs font-medium transition-colors ${f.channel_mix.includes(c) ? "border-[#0B1B3C] bg-[#0B1B3C] text-[#FFFDF7]" : "border-[#CFC8B9] bg-[#FFFDF7] text-slate-600 hover:border-[#0B1B3C]"}`}>{c}</button>
          ))}
        </div>
        <div className="mt-2 flex gap-2">
          <input data-testid="campaign-custom-channel-input" className={inputCls} placeholder="Add another channel" value={custom} onChange={(e) => setCustom(e.target.value)} />
          <Button type="button" size="sm" variant="outline" data-testid="campaign-custom-channel-add" disabled={!custom.trim()}
            onClick={() => { setF({ ...f, channel_mix: [...f.channel_mix, custom.trim()] }); setCustom(""); }}>Add</Button>
        </div>
      </Field>
      <Field label="Timezone"><Sel testid="campaign-timezone-select" value={f.timezone} onChange={(v) => setF({ ...f, timezone: v })} options={TZS} /></Field>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={`Release window opens (${tzLabel(f.timezone)})`}><input data-testid="campaign-release-start-input" type="datetime-local" className={inputCls} value={f.release_start} onChange={time("release_start")} /></Field>
        <Field label={`Release window closes (${tzLabel(f.timezone)})`}><input data-testid="campaign-release-end-input" type="datetime-local" className={inputCls} value={f.release_end} onChange={time("release_end")} /></Field>
        <Field label="Draft deadline"><input data-testid="campaign-draft-deadline-input" type="datetime-local" className={inputCls} value={f.draft_deadline} onChange={time("draft_deadline")} /></Field>
        <Field label="Publish deadline"><input data-testid="campaign-publish-deadline-input" type="datetime-local" className={inputCls} value={f.publish_deadline} onChange={time("publish_deadline")} /></Field>
      </div>
      <Field label="Proof requirements" hint="What the agency must supply as evidence of publication."><textarea data-testid="campaign-proof-input" rows={2} className={inputCls} value={f.proof_requirements} onChange={set("proof_requirements")} /></Field>
      {!!team?.length && (
        <Field label="Reviewers with access" hint="Reviewers see only the campaigns assigned to them.">
          <div className="flex flex-wrap gap-2">
            {team.filter((t) => t.role === "reviewer").map((t) => (
              <button key={t.user_id} type="button" data-testid={`campaign-reviewer-${t.user_id}`} onClick={() => setF({ ...f, reviewer_ids: toggle(f.reviewer_ids, t.user_id) })}
                className={`rounded-full border px-3 py-1 text-xs transition-colors ${f.reviewer_ids.includes(t.user_id) ? "border-[#0B1B3C] bg-[#0B1B3C] text-[#FFFDF7]" : "border-[#CFC8B9] bg-[#FFFDF7] text-slate-600"}`}>{t.name || t.email}</button>
            ))}
          </div>
        </Field>
      )}
      {agencies && (
        <div className="grid gap-4 border-t border-[#E6E1D6] pt-4 sm:grid-cols-[2fr_1fr]">
          <Field label="Assign an agency now (optional)"><Sel testid="campaign-agency-select" value={assign.agency_id} onChange={(v) => setAssign({ ...assign, agency_id: v })} placeholder="No agency yet" options={agencies.map((a) => [a.id, a.name])} /></Field>
          <Field label="Promised posts"><input data-testid="campaign-promised-input" type="number" min="1" className={inputCls} value={assign.promised_posts} onChange={(e) => setAssign({ ...assign, promised_posts: e.target.value })} /></Field>
        </div>
      )}
      <Button data-testid="campaign-save-button" className="bg-[#0B1B3C] hover:bg-[#15295A]" disabled={f.title.trim().length < 2} onClick={save}>Save campaign</Button>
    </div>
  );
}

export function Campaigns() {
  const me = useMe();
  const api = useApi();
  const act = useAct();
  const owner = me.permissions.includes("campaign:write");
  const { data: campaigns } = useGet("/campaigns");
  const { data: agencies } = useGet(owner ? "/agencies" : null);
  const { data: team } = useGet(owner ? "/team" : null);
  const [open, setOpen] = useState(false);
  const create = async (payload, assignments) => {
    if (await act(() => api.post("/campaigns", { ...payload, assignments }), "Campaign created")) setOpen(false);
  };
  return (
    <Page testid="view-campaigns" eyebrow="Briefs" title={owner ? "Campaigns" : "Briefs assigned to you"}
      sub="A campaign holds its own agencies, promised posts, deadlines, research updates and private conversation."
      actions={owner && <Button data-testid="campaign-new-button" className="bg-[#0B1B3C] hover:bg-[#15295A]" onClick={() => setOpen(true)}><Plus className="mr-1.5 h-4 w-4" />New campaign</Button>}>
      {!campaigns?.length ? <Empty>No campaigns yet.</Empty> : (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {campaigns.map((c) => (
            <Link key={c.id} to={`/campaigns/${c.id}`} data-testid={`campaign-card-${c.id}`} className="rounded-lg border border-[#DED8CC] bg-[#FFFDF7] p-5 transition-colors hover:border-[#0B1B3C]">
              <div className="flex items-center justify-between gap-2">
                <Mono>{c.code}</Mono>
                <StatusBadge status={c.status} />
              </div>
              <p className="mt-3 text-base font-semibold text-slate-900">{c.title}</p>
              <p className="mt-1 line-clamp-2 text-sm text-slate-600">{c.audience}</p>
              <p className="mt-3 font-mono text-xs text-slate-500">{c.verified}/{c.slots} verified · {c.source_updates} source update(s)</p>
              <p className="mt-1 font-mono text-[11px] text-slate-400">Publish by {fmt(c.publish_deadline, c.timezone)}</p>
            </Link>
          ))}
        </div>
      )}
      <Modal open={open} onClose={() => setOpen(false)} wide title="New campaign" desc="Deadlines are entered in the campaign timezone." testid="campaign-modal">
        <CampaignForm testid="campaign-form" initial={emptyCampaign} agencies={agencies} team={team} onSave={create} />
      </Modal>
    </Page>
  );
}

const SourceRow = ({ s, canRelease, onRelease }) => (
  <div data-testid={`source-row-${s.id}`} className="border-b border-[#E6E1D6] py-4 last:border-0">
    <div className="flex flex-wrap items-center gap-2">
      <Mono>{s.label}</Mono>
      <p className="text-sm font-semibold text-slate-900">{s.title}</p>
      {s.superseded && <StatusBadge status="superseded" />}
      {!s.released && <span className="rounded-full border border-[#CFC8B9] bg-[#F3EFE7] px-2 py-0.5 text-xs text-slate-600">Not released</span>}
      {canRelease && !s.released && <Button size="sm" variant="outline" data-testid={`source-release-${s.id}`} onClick={() => onRelease(s.id)}><SendIcon className="mr-1.5 h-3.5 w-3.5" />Release to agencies</Button>}
    </div>
    {s.approved_wording && <p className="mt-2 whitespace-pre-wrap rounded-md bg-[#F3EFE7] p-3 text-sm text-slate-800">{s.approved_wording}</p>}
    <dl className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 text-xs text-slate-600 sm:grid-cols-4">
      {[["Model", s.model], ["Run ID", s.run_id], ["Checkpoint", s.checkpoint], ["Metric", s.metric],
        ["Value", [s.value, s.units].filter(Boolean).join(" ")], ["Baseline", s.baseline], ["Hardware", s.hardware],
        ["Earliest publication", s.earliest_publish_at ? fmt(s.earliest_publish_at) : ""]].filter(([, v]) => v).map(([k, v]) => (
        <div key={k}><dt className="font-medium text-slate-500">{k}</dt><dd className="font-mono text-slate-800">{v}</dd></div>
      ))}
    </dl>
    {s.test_conditions && <p className="mt-2 text-xs text-slate-600"><span className="font-medium">Test conditions:</span> {s.test_conditions}</p>}
    {s.reference_link && <a href={s.reference_link} target="_blank" rel="noreferrer" className="mt-1 inline-block text-xs text-[#13306B] hover:underline">Benchmark reference</a>}
    {!!s.attachments?.length && <div className="mt-2"><FileLinks ids={s.attachments.map((f) => f.id)} files={Object.fromEntries(s.attachments.map((f) => [f.id, f]))} /></div>}
    {s.private_notes && <p data-testid={`source-private-${s.id}`} className="mt-3 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-900"><span className="font-semibold">Private working notes (BluBridge only):</span> {s.private_notes}</p>}
  </div>
);

const emptySource = {
  title: "", approved_wording: "", model: "", run_id: "", checkpoint: "", metric: "", value: "", units: "",
  baseline: "", test_conditions: "", hardware: "", reference_link: "", earliest_publish_at: "", private_notes: "", released: true,
};

export function CampaignDetail() {
  const { id } = useParams();
  const me = useMe();
  const api = useApi();
  const act = useAct();
  const [params, setParams] = useSearchParams();
  const canWrite = me.permissions.includes("source:write");
  const { data, error, isLoading } = useGet(`/campaigns/${id}`);
  const { data: slots } = useGet(`/slots?campaign_id=${id}`);
  const { data: agencies } = useGet(canWrite ? "/agencies" : null);
  const { data: team } = useGet(canWrite ? "/team" : null);
  const [srcOpen, setSrcOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [assign, setAssign] = useState({ agency_id: "", promised_posts: 3 });
  const [src, setSrc] = useState(emptySource);
  const [files, setFiles] = useState([]);
  if (error) return <NotFound testid="campaign-not-found" message="This campaign does not exist, or it is not assigned to you." />;
  if (isLoading || !data) return <Loader testid="campaign-loading" />;
  const c = data.campaign;
  const tz = c.timezone;
  const chat = params.get("chat") || data.assignments[0]?.agency_id;
  const saveSource = async () => {
    const body = { ...src, attachment_ids: files.map((f) => f.id), earliest_publish_at: src.earliest_publish_at ? zonedToIso(src.earliest_publish_at, tz) : null };
    if (await act(() => api.post(`/campaigns/${id}/sources`, body), "Research update saved")) {
      setSrcOpen(false); setSrc(emptySource); setFiles([]);
    }
  };
  const saveCampaign = async (payload) => {
    if (await act(() => api.patch(`/campaigns/${id}`, payload), "Campaign updated")) setEditOpen(false);
  };
  const s = (k) => (e) => setSrc({ ...src, [k]: e.target.value });
  return (
    <Page testid="view-campaign-detail" eyebrow={<span>{c.code}</span>} title={c.title} sub={c.audience}
      actions={canWrite && (
        <>
          <Button variant="outline" data-testid="campaign-edit-button" onClick={() => setEditOpen(true)}>Edit campaign</Button>
          <Button variant="outline" data-testid="assignment-open-button" onClick={() => setAssignOpen(true)}>Assign agency</Button>
          <Button data-testid="source-new-button" className="bg-[#0B1B3C] hover:bg-[#15295A]" onClick={() => setSrcOpen(true)}><Plus className="mr-1.5 h-4 w-4" />Research update</Button>
        </>
      )}>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Research and model updates" testid="campaign-sources">
            {!data.sources.length ? <Empty>No research update yet. Add one whenever there is news; it does not need a new campaign.</Empty>
              : data.sources.map((x) => <SourceRow key={x.id} s={x} canRelease={canWrite} onRelease={(sid) => act(() => api.post(`/sources/${sid}/release`), "Released to agencies")} />)}
          </Card>
          <Card title="Promised posts" testid="campaign-slots">
            {!slots?.length ? <Empty>No promised posts yet.</Empty> : (
              <Table testid="campaign-slots-table" head={["Slot", "Agency", "Account", "Status", "Due", ""]}>
                {slots.map((x) => (
                  <tr key={x.id} data-testid={`slot-row-${x.id}`}>
                    <td className={td}><Link to={`/slots/${x.id}`} className="font-mono text-xs font-semibold text-[#0B1B3C] hover:underline">{x.code}</Link></td>
                    <td className={td}>{x.agency_name}</td>
                    <td className={td}>{x.account ? `${x.account.public_name} · ${x.account.platform}` : "—"}</td>
                    <td className={td}><StatusBadge status={x.status} /></td>
                    <td className={`${td} font-mono text-xs ${x.overdue ? "text-rose-700" : "text-slate-500"}`}>{fmt(x.due_at, tz)}</td>
                    <td className={td}>
                      <Button asChild size="sm" className={canWrite ? "" : "bg-[#0B1B3C] hover:bg-[#15295A]"} variant={canWrite ? "outline" : "default"} data-testid={`slot-action-${x.id}`}>
                        <Link to={`/slots/${x.id}`}>{canWrite ? "Open" : SLOT_ACTION[x.status] || "Open"}</Link>
                      </Button>
                    </td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>
        <div className="space-y-6">
          <Card title="Brief" testid="campaign-brief">
            <dl className="space-y-2 text-sm">
              {[["Timezone", tzLabel(tz)], ["Channel mix", c.channel_mix?.join(", ") || "Any"], ["Release opens", fmt(c.release_start, tz)],
                ["Release closes", fmt(c.release_end, tz)], ["Draft deadline", fmt(c.draft_deadline, tz)], ["Publish deadline", fmt(c.publish_deadline, tz)],
                ["Proof required", c.proof_requirements || "Live link or agreed private evidence"]].map(([k, v]) => (
                <div key={k} className="flex flex-wrap justify-between gap-2 border-b border-[#E6E1D6] pb-2 last:border-0">
                  <dt className="text-slate-500">{k}</dt><dd className="text-right font-medium text-slate-900">{v}</dd>
                </div>
              ))}
            </dl>
          </Card>
          {!!data.assignments.length && (
            <Card title="Agencies on this campaign" testid="campaign-assignments">
              <ul className="space-y-2 text-sm">
                {data.assignments.map((a) => (
                  <li key={a.id} data-testid={`assignment-row-${a.id}`} className="flex items-center justify-between gap-2">
                    <button className={`text-left font-medium ${chat === a.agency_id ? "text-[#0B1B3C]" : "text-slate-800"}`} data-testid={`assignment-chat-${a.agency_id}`} onClick={() => setParams({ chat: a.agency_id })}>{a.agency_name || "Your agency"}</button>
                    <Mono>{a.promised_posts} posts</Mono>
                  </li>
                ))}
              </ul>
            </Card>
          )}
          <Card title="Private conversation" testid="campaign-conversation">
            {chat ? <Conversation campaignId={id} agencyId={chat} tz={tz} /> : <p className="text-sm text-slate-500">Assign an agency to start the conversation.</p>}
          </Card>
        </div>
      </div>

      <Modal open={srcOpen} onClose={() => setSrcOpen(false)} wide title="New research or model update" desc="Approved wording and evidence that agencies may use in drafts." testid="source-modal">
        <div className="space-y-4">
          <Field label="Title"><input data-testid="source-title-input" className={inputCls} value={src.title} onChange={s("title")} /></Field>
          <Field label="Approved wording" hint="Exactly what may be said publicly."><textarea data-testid="source-wording-input" rows={3} className={inputCls} value={src.approved_wording} onChange={s("approved_wording")} /></Field>
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Model"><input data-testid="source-model-input" className={inputCls} value={src.model} onChange={s("model")} /></Field>
            <Field label="Run ID"><input data-testid="source-run-input" className={inputCls} value={src.run_id} onChange={s("run_id")} /></Field>
            <Field label="Checkpoint / training day"><input data-testid="source-checkpoint-input" className={inputCls} value={src.checkpoint} onChange={s("checkpoint")} /></Field>
            <Field label="Metric"><input data-testid="source-metric-input" className={inputCls} value={src.metric} onChange={s("metric")} /></Field>
            <Field label="Value"><input data-testid="source-value-input" className={inputCls} value={src.value} onChange={s("value")} /></Field>
            <Field label="Units"><input data-testid="source-units-input" className={inputCls} value={src.units} onChange={s("units")} /></Field>
            <Field label="Baseline"><input data-testid="source-baseline-input" className={inputCls} value={src.baseline} onChange={s("baseline")} /></Field>
            <Field label="Hardware"><input data-testid="source-hardware-input" className={inputCls} value={src.hardware} onChange={s("hardware")} /></Field>
            <Field label={`Earliest publication (${tzLabel(tz)})`}><input data-testid="source-earliest-input" type="datetime-local" className={inputCls} value={src.earliest_publish_at} onChange={s("earliest_publish_at")} /></Field>
          </div>
          <Field label="Test conditions"><textarea data-testid="source-conditions-input" rows={2} className={inputCls} value={src.test_conditions} onChange={s("test_conditions")} /></Field>
          <Field label="Benchmark or reference link"><input data-testid="source-reference-input" className={inputCls} value={src.reference_link} onChange={s("reference_link")} /></Field>
          <Field label="Chart attachments"><FilePicker testid="source-file" campaignId={id} value={files} onChange={setFiles} /></Field>
          <Field label="Private working notes" hint="Never shown to agencies."><textarea data-testid="source-private-input" rows={2} className={inputCls} value={src.private_notes} onChange={s("private_notes")} /></Field>
          <label className="flex items-center gap-2 text-sm"><input data-testid="source-release-checkbox" type="checkbox" checked={src.released} onChange={(e) => setSrc({ ...src, released: e.target.checked })} />Release to assigned agencies now</label>
          <Button data-testid="source-save-button" className="bg-[#0B1B3C] hover:bg-[#15295A]" disabled={src.title.trim().length < 2} onClick={saveSource}>Save update</Button>
        </div>
      </Modal>

      <Modal open={editOpen} onClose={() => setEditOpen(false)} wide title="Edit campaign" testid="campaign-edit-modal">
        <CampaignForm testid="campaign-edit-form" team={team}
          initial={{ ...emptyCampaign, ...Object.fromEntries(Object.entries(c).filter(([k]) => k in emptyCampaign)),
            release_start: isoToLocal(c.release_start, tz), release_end: isoToLocal(c.release_end, tz),
            draft_deadline: isoToLocal(c.draft_deadline, tz), publish_deadline: isoToLocal(c.publish_deadline, tz),
            reviewer_ids: c.reviewer_ids || [] }}
          onSave={saveCampaign} />
      </Modal>

      <Modal open={assignOpen} onClose={() => setAssignOpen(false)} title="Assign an agency" desc="Promised posts create the slots this agency must fill." testid="assignment-modal">
        <div className="space-y-4">
          <Field label="Agency"><Sel testid="assignment-agency-select" value={assign.agency_id} onChange={(v) => setAssign({ ...assign, agency_id: v })} placeholder="Select an agency" options={(agencies || []).map((a) => [a.id, a.name])} /></Field>
          <Field label="Promised posts" hint="Increasing this adds slots. Scope is only reduced by removing individual slots."><input data-testid="assignment-promised-input" type="number" min="1" className={inputCls} value={assign.promised_posts} onChange={(e) => setAssign({ ...assign, promised_posts: e.target.value })} /></Field>
          <Button data-testid="assignment-save-button" className="bg-[#0B1B3C] hover:bg-[#15295A]" disabled={!assign.agency_id}
            onClick={async () => { if (await act(() => api.post(`/campaigns/${id}/assignments`, { agency_id: assign.agency_id, promised_posts: Number(assign.promised_posts) }), "Agency assigned")) setAssignOpen(false); }}>
            <Megaphone className="mr-1.5 h-4 w-4" />Save assignment
          </Button>
        </div>
      </Modal>
    </Page>
  );
}
