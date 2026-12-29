import { useEffect, useState } from "react";
import { useParams, Link } from "react-router-dom";
import { CheckCircle2, MessageSquareWarning, Upload, BadgeCheck, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useGet, useApi, useAct, useMe, fmt, isoToLocal, zonedToIso, tzLabel } from "@/lib/api";
import { Page, Card, Field, Sel, inputCls, Empty, StatusBadge, Mono, Flag, FilePicker, FileLinks, Modal, Loader, NotFound } from "@/components/bits";
import Conversation from "@/components/Conversation";

const PART_SEP = "\n---\n";
const REVIEW_FLAGS = [["wrong_account", "Wrong account"], ["changed_content", "Content changed after approval"], ["missing_disclosure", "Disclosure missing"]];

const Row = ({ k, children }) => (
  <div className="flex flex-wrap justify-between gap-2 border-b border-[#E6E1D6] py-2 last:border-0">
    <dt className="text-xs uppercase tracking-wide text-slate-500">{k}</dt>
    <dd className="text-right text-sm text-slate-900">{children}</dd>
  </div>
);

function DraftCard({ d, files, tz, current }) {
  return (
    <div data-testid={`draft-version-${d.version}`} className={`rounded-lg border p-4 ${current ? "border-[#0B1B3C]/40 bg-[#0B1B3C]/[0.04]" : "border-[#DED8CC] bg-[#FFFDF7]"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <Mono>v{d.version}</Mono>
        <StatusBadge status={d.status} />
        <Mono>{d.source_label}</Mono>
        <span className="text-xs text-slate-500">{d.account_snapshot?.public_name} · {d.account_snapshot?.platform} (identity v{d.account_snapshot?.identity_version})</span>
      </div>
      {d.parts.map((p, i) => <p key={i} className="mt-3 whitespace-pre-wrap rounded-md bg-[#FFFDF7] p-3 text-sm text-slate-800 shadow-sm">{p}</p>)}
      {!!d.links.length && <ul className="mt-2 space-y-1 text-xs">{d.links.map((l) => <li key={l}><a href={l} target="_blank" rel="noreferrer" className="text-[#13306B] hover:underline">{l}</a></li>)}</ul>}
      <div className="mt-2"><FileLinks ids={d.attachment_ids} files={files} /></div>
      <p className="mt-3 text-xs text-slate-600"><span className="font-medium">Disclosure:</span> {d.disclosure}</p>
      <p className="mt-1 text-xs text-slate-600"><span className="font-medium">Planned for:</span> {fmt(d.scheduled_at, tz)} · <span className="font-medium">Destination:</span> {d.destination || "Main feed"}</p>
      <p className="mt-1 font-mono text-[11px] text-slate-400">Submitted by {d.submitted_by_name} · {fmt(d.created_at, tz)}</p>
      {d.decision && (
        <div data-testid={`draft-decision-${d.version}`} className="mt-3 rounded-md border border-[#DED8CC] bg-[#FFFDF7] p-3 text-xs">
          <p className="font-semibold capitalize text-slate-800">{d.decision.decision.replace(/_/g, " ")} by {d.decision.by} · {fmt(d.decision.at, tz)}</p>
          {d.decision.reason && <p className="mt-1 text-slate-600">{d.decision.reason}</p>}
          <p className="mt-1 text-slate-500">Bound to {d.decision.bound_to.account.platform} {d.decision.bound_to.account.handle || d.decision.bound_to.account.identifier}, source {d.decision.bound_to.source}, {fmt(d.decision.bound_to.scheduled_at, tz)}</p>
        </div>
      )}
      {!!d.history?.length && (
        <ol className="mt-2 space-y-1 text-[11px] text-slate-500">
          {d.history.map((h, i) => <li key={i}><Mono>{h.event}</Mono> {h.reason || ""} {fmt(h.at, tz)}</li>)}
        </ol>
      )}
    </div>
  );
}

export default function SlotDetail() {
  const { id } = useParams();
  const me = useMe();
  const api = useApi();
  const act = useAct();
  const { data, error, isLoading } = useGet(`/slots/${id}`);
  const { data: accounts } = useGet(data?.slot ? `/accounts?campaign_id=${data.slot.campaign_id}` : null);
  const { data: campaignData } = useGet(data?.slot ? `/campaigns/${data.slot.campaign_id}` : null);
  const [draft, setDraft] = useState({ account_id: "", source_update_id: "", destination: "", format: "post", text: "", links: "", disclosure: "", scheduled_at: "" });
  const [dFiles, setDFiles] = useState([]);
  const [compose, setCompose] = useState(false);
  const [decision, setDecision] = useState({ open: false, decision: "approve", reason: "", approve_account: true });
  const [report, setReport] = useState({ open: false, live_url: "", published_at: "", evidence_note: "" });
  const [eFiles, setEFiles] = useState([]);
  const [verify, setVerify] = useState({ open: false, decision: "verify", reason: "", flags: [] });

  const slot = data?.slot;
  const tz = data?.campaign?.timezone;
  const current = data?.drafts?.find((d) => d.id === slot?.current_draft_id);
  const pub = data?.publications?.[0];

  useEffect(() => {
    if (!compose || !data) return;
    setDraft((d) => ({
      ...d,
      account_id: d.account_id || current?.account_id || "",
      source_update_id: d.source_update_id || (campaignData?.sources || []).find((s) => s.released && !s.superseded)?.id || "",
      text: d.text || (current ? current.parts.join(PART_SEP) : ""),
      links: d.links || (current ? current.links.join("\n") : ""),
      disclosure: d.disclosure || current?.disclosure || "Paid partnership with BluBridge",
      destination: d.destination || current?.destination || "",
      scheduled_at: d.scheduled_at || isoToLocal(current?.scheduled_at, tz),
    }));
    if (current && !dFiles.length) setDFiles(current.attachment_ids.map((fid) => data.files[fid] || { id: fid, name: "attachment" }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compose, data]);

  if (error) return <NotFound testid="slot-not-found" message="This post does not exist, or it is not assigned to you." />;
  if (isLoading || !data) return <Loader testid="slot-loading" />;
  const canSubmit = me.permissions.includes("draft:submit");
  const canDecide = me.permissions.includes("draft:decide");
  const canReport = me.permissions.includes("publication:report");
  const canVerify = me.permissions.includes("publication:decide");
  const sources = data.sources;
  // Every released update of the campaign can start a draft, not only the ones already cited.
  const releasedSources = (campaignData?.sources || []).filter((s) => s.released !== false && !s.superseded);

  const submitDraft = async () => {
    const body = {
      account_id: draft.account_id,
      source_update_id: draft.source_update_id || null, destination: draft.destination,
      format: draft.format, parts: draft.text.split(PART_SEP).map((x) => x.trim()).filter(Boolean),
      links: draft.links.split("\n").map((x) => x.trim()).filter(Boolean), attachment_ids: dFiles.map((f) => f.id),
      disclosure: draft.disclosure, scheduled_at: draft.scheduled_at ? zonedToIso(draft.scheduled_at, tz) : null,
    };
    if (await act(() => api.post(`/slots/${id}/drafts`, body), "Draft submitted for approval")) {
      setCompose(false); setDraft({ account_id: "", source_update_id: "", destination: "", format: "post", text: "", links: "", disclosure: "", scheduled_at: "" }); setDFiles([]);
    }
  };
  const sendDecision = async () => {
    const body = { decision: decision.decision, reason: decision.reason, approve_account: decision.decision === "approve" && decision.approve_account, account_identity_version: data.account?.identity_version };
    if (await act(() => api.post(`/drafts/${decision.draft_id}/decision`, body), "Decision recorded")) setDecision({ open: false, decision: "approve", reason: "", approve_account: true });
  };
  const sendReport = async () => {
    const body = { approved_version: current.version, live_url: report.live_url, published_at: zonedToIso(report.published_at, tz), evidence_file_ids: eFiles.map((f) => f.id), evidence_note: report.evidence_note };
    if (await act(() => api.post(`/slots/${id}/publication`, body), "Publication evidence submitted")) {
      setReport({ open: false, live_url: "", published_at: "", evidence_note: "" }); setEFiles([]);
    }
  };
  const sendVerify = async () => {
    if (await act(() => api.post(`/publications/${pub.id}/decision`, { decision: verify.decision, reason: verify.reason, flags: verify.flags }), "Recorded")) {
      setVerify({ open: false, decision: "verify", reason: "", flags: [] });
    }
  };

  return (
    <Page testid="view-slot-detail" eyebrow={<Link to={`/campaigns/${slot.campaign_id}`} className="hover:underline">{data.campaign?.title}</Link>}
      title={<span className="flex flex-wrap items-center gap-3">{slot.code}<StatusBadge status={slot.status} testid="slot-status" /></span>}
      sub="Account approval and content approval are recorded separately; both must match the current version before publishing."
      actions={
        <>
          {canSubmit && ["awaiting_submission", "changes_requested", "approved", "issue_raised"].includes(slot.status) &&
            <Button data-testid="draft-compose-button" className="bg-[#0B1B3C] hover:bg-[#15295A]" onClick={() => setCompose(true)}>{current ? "Submit new version" : "Submit draft"}</Button>}
          {canDecide && slot.status === "in_review" && current &&
            <Button data-testid="draft-decide-button" className="bg-[#0B1B3C] hover:bg-[#15295A]" onClick={() => setDecision({ open: true, draft_id: current.id, version: current.version, decision: "approve", reason: "", approve_account: data.account?.status !== "approved" })}><ShieldCheck className="mr-1.5 h-4 w-4" />Review content</Button>}
          {canReport && ["approved", "published_awaiting_verification", "issue_raised"].includes(slot.status) &&
            <Button data-testid="publication-report-button" className="bg-[#0B1B3C] hover:bg-[#15295A]" onClick={() => setReport({ open: true, live_url: pub?.live_url || "", published_at: isoToLocal(pub?.published_at, tz) || isoToLocal(new Date().toISOString(), tz), evidence_note: "" })}><Upload className="mr-1.5 h-4 w-4" />Report publication</Button>}
          {canVerify && pub && slot.status !== "verified" &&
            <Button data-testid="publication-verify-button" className="bg-emerald-700 hover:bg-emerald-800" onClick={() => setVerify({ open: true, decision: "verify", reason: "", flags: [] })}><BadgeCheck className="mr-1.5 h-4 w-4" />Check evidence</Button>}
        </>
      }>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card title="Content versions" testid="slot-drafts">
            {!data.drafts.length ? <Empty>No draft has been submitted for this slot yet.</Empty> : (
              <div className="space-y-4">{data.drafts.map((d) => <DraftCard key={d.id} d={d} files={data.files} tz={tz} current={d.id === slot.current_draft_id} />)}</div>
            )}
          </Card>

          <Card title="Publication evidence" testid="slot-publications">
            {!data.publications.length ? <Empty>Nothing reported yet. Publishing instructions are released only when both approvals are current.</Empty> : data.publications.map((x) => (
              <div key={x.id} data-testid={`publication-${x.id}`} className="space-y-3 border-b border-[#E6E1D6] pb-4 last:border-0">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={x.status} />
                  <Mono>approved v{x.approved_version}</Mono>
                  {(x.flags || []).map((f) => <Flag key={f} testid={`publication-flag-${f}`}>{f.replace(/_/g, " ")}</Flag>)}
                  {(x.reviewer_flags || []).map((f) => <Flag key={f} testid={`publication-reviewer-flag-${f}`}>{f.replace(/_/g, " ")}</Flag>)}
                </div>
                {x.reports.map((r, i) => (
                  <div key={i} className="rounded-md border border-[#DED8CC] p-3 text-sm">
                    {r.live_url ? <a href={r.live_url} target="_blank" rel="noreferrer" className="break-all font-medium text-[#13306B] hover:underline">{r.live_url}</a> : <span className="text-slate-700">Private channel evidence</span>}
                    <p className="mt-1 text-xs text-slate-600">Published {fmt(r.published_at, tz)} · reported by {r.by} on {fmt(r.at, tz)}</p>
                    {r.evidence_note && <p className="mt-1 text-xs text-slate-600">{r.evidence_note}</p>}
                    <div className="mt-2"><FileLinks ids={r.evidence_file_ids} files={data.files} /></div>
                  </div>
                ))}
                <ol className="space-y-1 text-[11px] text-slate-500">
                  {x.history.map((h, i) => <li key={i}><Mono>{h.event}</Mono> {h.by} {fmt(h.at, tz)} {h.reason || ""}</li>)}
                </ol>
              </div>
            ))}
          </Card>
        </div>

        <div className="space-y-6">
          <Card title="Publishing account" right={data.account && <StatusBadge status={data.account.status} testid="slot-account-status" />} testid="slot-account">
            {!data.account ? <p className="text-sm text-slate-500">No account is attached yet.</p> : (
              <dl>
                <Row k="Name">{data.account.public_name}</Row>
                <Row k="Platform">{data.account.platform}</Row>
                <Row k="Handle">{data.account.handle || data.account.identifier}</Row>
                <Row k="Identity">v{data.account.identity_version}</Row>
                <Row k="Proof">{data.account.private_channel ? data.account.agreed_proof : "Public live link"}</Row>
              </dl>
            )}
            {data.account && current && data.account.identity_version !== current.account_identity_version &&
              <p data-testid="slot-identity-mismatch" className="mt-3 rounded-md border border-orange-300 bg-orange-50 p-2 text-xs text-orange-900">The account identity changed after this version was decided. A fresh account and content decision is required.</p>}
          </Card>

          <Card title="Source used" testid="slot-sources">
            {!sources.length ? <p className="text-sm text-slate-500">No research update linked yet.</p> : sources.map((s) => (
              <div key={s.id} className="border-b border-[#E6E1D6] py-2 last:border-0">
                <p className="flex items-center gap-2 text-sm font-medium text-slate-900"><Mono>{s.label}</Mono>{s.title}{s.superseded && <StatusBadge status="superseded" />}</p>
                {s.approved_wording && <p className="mt-1 text-xs text-slate-600">{s.approved_wording}</p>}
                {s.earliest_publish_at && <p className="mt-1 font-mono text-[11px] text-slate-500">Not before {fmt(s.earliest_publish_at, tz)}</p>}
              </div>
            ))}
          </Card>

          <Card title="Timing" testid="slot-timing">
            <dl>
              <Row k="Timezone">{tzLabel(tz)}</Row>
              <Row k="Draft deadline">{fmt(data.campaign?.draft_deadline, tz)}</Row>
              <Row k="Publish deadline">{fmt(data.campaign?.publish_deadline, tz)}</Row>
              <Row k="Release window">{fmt(data.campaign?.release_start, tz)} → {fmt(data.campaign?.release_end, tz)}</Row>
              <Row k="Proof required">{data.campaign?.proof_requirements || "Live link or agreed evidence"}</Row>
            </dl>
          </Card>

          <Card title="Conversation on this post" testid="slot-conversation">
            <Conversation campaignId={slot.campaign_id} agencyId={slot.agency_id} slotId={slot.id} tz={tz} />
          </Card>
        </div>
      </div>

      <Modal open={compose} onClose={() => setCompose(false)} wide title={current ? `Submit version ${current.version + 1}` : "Submit the exact post"}
        desc="A new version replaces the one in review and needs a fresh decision." testid="draft-modal">
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Publishing account" hint={(accounts || []).length ? undefined : "No account yet — propose one under Creator accounts first."}><Sel testid="draft-account-select" value={draft.account_id} onChange={(v) => setDraft({ ...draft, account_id: v })} placeholder="Select an account"
              options={(accounts || []).filter((a) => !["rejected", "replacement_requested"].includes(a.status)).map((a) => [a.id, `${a.public_name} · ${a.platform} (${a.status})`])} /></Field>
            <Field label="Research update used" hint="Optional. Leave empty if this post does not cite a BluBridge number."><Sel testid="draft-source-select" value={draft.source_update_id} onChange={(v) => setDraft({ ...draft, source_update_id: v })} placeholder="No research update used"
              options={releasedSources.map((s) => [s.id, `${s.label} ${s.title}`])} /></Field>
            <Field label="Destination" hint="Feed, subreddit, newsletter issue, community."><input data-testid="draft-destination-input" className={inputCls} value={draft.destination} onChange={(e) => setDraft({ ...draft, destination: e.target.value })} /></Field>
            <Field label="Format"><Sel testid="draft-format-select" value={draft.format} onChange={(v) => setDraft({ ...draft, format: v })} options={["post", "thread", "article", "video", "newsletter"]} /></Field>
          </div>
          <Field label="Exact copy" hint={`Separate thread parts with a line containing ---. Leave empty if you are only sharing the link.`}><textarea data-testid="draft-text-input" rows={8} className={inputCls} value={draft.text} onChange={(e) => setDraft({ ...draft, text: e.target.value })} /></Field>
          <Field label="Links" hint="One per line."><textarea data-testid="draft-links-input" rows={2} className={inputCls} value={draft.links} onChange={(e) => setDraft({ ...draft, links: e.target.value })} /></Field>
          <Field label="Attachments"><FilePicker testid="draft-file" campaignId={slot.campaign_id} value={dFiles} onChange={setDFiles} /></Field>
          <Field label="Disclosure wording"><input data-testid="draft-disclosure-input" className={inputCls} value={draft.disclosure} onChange={(e) => setDraft({ ...draft, disclosure: e.target.value })} /></Field>
          <Field label={`Planned publication time (${tzLabel(tz)})`}><input data-testid="draft-schedule-input" type="datetime-local" className={inputCls} value={draft.scheduled_at} onChange={(e) => setDraft({ ...draft, scheduled_at: e.target.value })} /></Field>
          <Button data-testid="draft-submit-button" className="bg-[#0B1B3C] hover:bg-[#15295A]" disabled={!draft.account_id || (!draft.text.trim() && !draft.links.trim()) || !draft.disclosure.trim()} onClick={submitDraft}>Submit for approval</Button>
        </div>
      </Modal>

      <Modal open={decision.open} onClose={() => setDecision({ ...decision, open: false })} title={`Content decision on v${decision.version || ""}`}
        desc="The decision binds to this exact version, account, source and timing." testid="draft-decision-modal">
        <div className="space-y-4">
          <Field label="Decision"><Sel testid="draft-decision-select" value={decision.decision} onChange={(v) => setDecision({ ...decision, decision: v })}
            options={[["approve", "Approve this version"], ["request_edits", "Request edits"], ["reject", "Reject"]]} /></Field>
          {decision.decision === "approve" && data.account?.status !== "approved" && (
            <label className="flex items-start gap-2 text-sm"><input data-testid="draft-approve-account-checkbox" type="checkbox" checked={decision.approve_account} onChange={(e) => setDecision({ ...decision, approve_account: e.target.checked })} />
              <span>Also approve the publishing account {data.account?.public_name} (identity v{data.account?.identity_version}). Without it, publishing instructions stay closed.</span></label>
          )}
          <Field label="Reason or notes" hint="Required for edits and rejections."><textarea data-testid="draft-decision-reason" rows={3} className={inputCls} value={decision.reason} onChange={(e) => setDecision({ ...decision, reason: e.target.value })} /></Field>
          <Button data-testid="draft-decision-submit" className="bg-[#0B1B3C] hover:bg-[#15295A]" onClick={sendDecision}><CheckCircle2 className="mr-1.5 h-4 w-4" />Record decision</Button>
        </div>
      </Modal>

      <Modal open={report.open} onClose={() => setReport({ ...report, open: false })} title="Report the published post"
        desc="Reporting a link is not verification. BluBridge checks the evidence against the approved version." testid="publication-modal">
        <div className="space-y-4">
          <Field label="Live URL" hint="Leave blank for a private channel and attach the agreed evidence."><input data-testid="publication-url-input" className={inputCls} placeholder="https://" value={report.live_url} onChange={(e) => setReport({ ...report, live_url: e.target.value })} /></Field>
          <Field label={`Published at (${tzLabel(tz)})`}><input data-testid="publication-time-input" type="datetime-local" className={inputCls} value={report.published_at} onChange={(e) => setReport({ ...report, published_at: e.target.value })} /></Field>
          <Field label="Evidence files" hint="Screenshots or exports for private channels."><FilePicker testid="publication-file" campaignId={slot.campaign_id} value={eFiles} onChange={setEFiles} /></Field>
          <Field label="Note"><textarea data-testid="publication-note-input" rows={2} className={inputCls} value={report.evidence_note} onChange={(e) => setReport({ ...report, evidence_note: e.target.value })} /></Field>
          <Button data-testid="publication-submit-button" className="bg-[#0B1B3C] hover:bg-[#15295A]" disabled={!report.published_at} onClick={sendReport}>Submit evidence</Button>
        </div>
      </Modal>

      <Modal open={verify.open} onClose={() => setVerify({ ...verify, open: false })} title="Check publication evidence"
        desc="Verify only after comparing the live post with the approved version." testid="verify-modal">
        <div className="space-y-4">
          <Field label="Outcome"><Sel testid="verify-decision-select" value={verify.decision} onChange={(v) => setVerify({ ...verify, decision: v })}
            options={[["verify", "Verified — matches the approved version"], ["request_proof", "Request more proof"], ["issue", "Raise an issue"]]} /></Field>
          {verify.decision === "issue" && (
            <Field label="What is wrong">
              <div className="flex flex-wrap gap-2">
                {REVIEW_FLAGS.map(([v, l]) => (
                  <button key={v} type="button" data-testid={`verify-flag-${v}`} onClick={() => setVerify({ ...verify, flags: verify.flags.includes(v) ? verify.flags.filter((x) => x !== v) : [...verify.flags, v] })}
                    className={`rounded-full border px-3 py-1 text-xs transition-colors ${verify.flags.includes(v) ? "border-rose-600 bg-rose-50 text-rose-700" : "border-[#CFC8B9] bg-[#FFFDF7] text-slate-600"}`}>{l}</button>
                ))}
              </div>
            </Field>
          )}
          <Field label="Reason" hint="Required unless you verify."><textarea data-testid="verify-reason-input" rows={3} className={inputCls} value={verify.reason} onChange={(e) => setVerify({ ...verify, reason: e.target.value })} /></Field>
          <Button data-testid="verify-submit-button" className="bg-emerald-700 hover:bg-emerald-800" onClick={sendVerify}><MessageSquareWarning className="mr-1.5 h-4 w-4" />Record outcome</Button>
        </div>
      </Modal>
    </Page>
  );
}
