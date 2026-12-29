"""Accounts, slots, drafts, approvals, publications and the dashboard."""
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from core import (agency_side, audit, brand_side, db, get_one, need, new_id, notify, now_iso, scope, to_utc)

router = APIRouter(prefix="/api")
IDENTITY = ("platform", "handle", "profile_url", "identifier")
OPEN_FOR_DRAFT = ("awaiting_submission", "changes_requested", "approved", "issue_raised")


def dup_key(platform: str, handle: str, identifier: str) -> str:
    return f'{platform.strip().lower()}|{(handle or identifier).strip().lower().lstrip("@")}'


async def in_scope(p: dict, extra: dict) -> dict:
    """Scope filter with extra conditions that can only narrow it, never widen it."""
    return {"$and": [await scope(p), extra]}


# ---------- slot state ----------
async def recompute_slot(slot_id: str) -> dict:
    s = await db.slots.find_one({"id": slot_id}, {"_id": 0})
    d = await db.drafts.find_one({"id": s["current_draft_id"]}, {"_id": 0}) if s.get("current_draft_id") else None
    pub = await db.publications.find_one({"id": s["publication_id"]}, {"_id": 0}) if s.get("publication_id") else None
    acc = await db.accounts.find_one({"id": d["account_id"]}, {"_id": 0}) if d else None
    account_ok = bool(acc and acc["status"] == "approved" and acc["identity_version"] == d["account_identity_version"])
    if not d or d["status"] == "rejected":
        st = "awaiting_submission"
    elif pub and pub["status"] == "verified":
        st = "verified"
    elif pub and pub["status"] == "issue":
        st = "issue_raised"
    elif pub:
        st = "published_awaiting_verification"
    elif d["status"] == "changes_requested":
        st = "changes_requested"
    elif d["status"] == "approved" and account_ok and not s.get("paused"):
        st = "approved"
    else:
        st = "in_review"
    upd = {"status": st, "updated_at": now_iso(), "account_id": d["account_id"] if d else None,
           "content_status": d["status"] if d else None, "account_status": acc["status"] if acc else None,
           "current_version": d["version"] if d else None}
    await db.slots.update_one({"id": slot_id}, {"$set": upd})
    return {**s, **upd}


async def enrich_slots(slots: list[dict]) -> list[dict]:
    def ids(key):
        return list({s[key] for s in slots if s.get(key)})
    camps = {c["id"]: c for c in await db.campaigns.find({"id": {"$in": ids("campaign_id")}}, {"_id": 0}).to_list(1000)}
    orgs = {o["id"]: o["name"] for o in await db.orgs.find({"id": {"$in": ids("agency_id")}}, {"_id": 0}).to_list(1000)}
    accs = {a["id"]: a for a in await db.accounts.find({"id": {"$in": ids("account_id")}}, {"_id": 0}).to_list(5000)}
    pubs = {x["id"]: x for x in await db.publications.find({"id": {"$in": ids("publication_id")}}, {"_id": 0}).to_list(5000)}
    now = now_iso()
    for s in slots:
        c, a, pub = camps.get(s["campaign_id"], {}), accs.get(s.get("account_id")), pubs.get(s.get("publication_id"))
        s["campaign_title"], s["timezone"] = c.get("title"), c.get("timezone")
        s["agency_name"] = orgs.get(s["agency_id"])
        s["account"] = a and {k: a.get(k) for k in ("id", "public_name", "platform", "handle", "status")}
        s["publication"] = pub and {k: pub.get(k) for k in ("id", "status", "live_url", "published_at", "flags", "reviewer_flags", "evidence_ref")}
        due = c.get("publish_deadline") if s["status"] == "approved" else c.get("draft_deadline") \
            if s["status"] in ("awaiting_submission", "in_review", "changes_requested") else None
        s["due_at"] = due
        s["overdue"] = bool(s.get("in_scope") and due and due < now)
    return slots


@router.get("/slots")
async def list_slots(status: Optional[str] = None, campaign_id: Optional[str] = None, agency_id: Optional[str] = None,
                     overdue: bool = False, p: dict = Depends(need("read"))):
    extra = {"in_scope": True}
    if status:
        extra["status"] = {"$in": status.split(",")}
    if campaign_id:
        extra["campaign_id"] = campaign_id
    if agency_id:
        extra["agency_id"] = agency_id
    rows = await db.slots.find(await in_scope(p, extra), {"_id": 0}).sort([("campaign_id", 1), ("number", 1)]).to_list(5000)
    rows = await enrich_slots(rows)
    return [r for r in rows if r["overdue"]] if overdue else rows


@router.get("/dashboard")
async def dashboard(p: dict = Depends(need("read"))):
    slots = await enrich_slots(await db.slots.find(await in_scope(p, {"in_scope": True}), {"_id": 0}).to_list(5000))
    count = lambda st: sum(s["status"] == st for s in slots)  # noqa: E731
    flt = await scope(p)
    accounts = await db.accounts.find(flt, {"dup_key": 1, "status": 1}).to_list(10000)
    src = {k: v for k, v in flt.items() if k != "agency_id"} | {"superseded": False}
    if p["role"] == "coordinator":
        src["released"] = True
    return {"pending_accounts": sum(a["status"] == "pending" for a in accounts),
            "drafts_in_review": count("in_review"), "changes_requested": count("changes_requested"),
            "awaiting_publication": count("approved"), "awaiting_verification": count("published_awaiting_verification"),
            "issues": count("issue_raised"), "verified": count("verified"), "overdue": sum(s["overdue"] for s in slots),
            "promised_posts": len(slots), "awaiting_submission": count("awaiting_submission"),
            "unique_accounts": len({a["dup_key"] for a in accounts}),
            "source_updates": await db.source_updates.count_documents(src)}


# ---------- creator accounts ----------
class AccountIn(BaseModel):
    campaign_id: str
    platform: str = Field(min_length=1, max_length=60)
    public_name: str = Field(min_length=1, max_length=160)
    handle: str = ""
    profile_url: str = ""
    identifier: str = ""
    private_channel: bool = False
    agreed_proof: str = ""
    niche: str = ""
    language: str = ""
    audience_country: str = ""
    followers: Optional[int] = Field(default=None, ge=0)
    average_impressions: Optional[int] = Field(default=None, ge=0)
    measurement_date: Optional[str] = None
    prior_posts: list[str] = []
    authority_declared: bool = False
    authority_note: str = ""
    authority_file_id: Optional[str] = None


def _check_account(body: AccountIn):
    if not (body.handle.strip() or body.identifier.strip()):
        raise HTTPException(422, "Give a handle, or another stable identifier for a private channel")
    if not body.private_channel and not body.profile_url.strip().lower().startswith("https://"):
        raise HTTPException(422, "A public profile needs a direct https profile link")
    if body.private_channel and not body.agreed_proof.strip():
        raise HTTPException(422, "Describe the agreed proof for a private channel")
    if not body.authority_declared:
        raise HTTPException(422, "Confirm the agency's authority to represent this profile")


@router.get("/accounts")
async def list_accounts(campaign_id: Optional[str] = None, agency_id: Optional[str] = None, platform: Optional[str] = None,
                        niche: Optional[str] = None, status: Optional[str] = None, p: dict = Depends(need("read"))):
    extra = {k: v for k, v in {"campaign_id": campaign_id, "agency_id": agency_id, "platform": platform,
                               "niche": niche, "status": status}.items() if v}
    rows = await db.accounts.find(await in_scope(p, extra), {"_id": 0}).sort("created_at", -1).to_list(5000)
    orgs = {o["id"]: o["name"] for o in await db.orgs.find({"brand_id": p["brand_id"], "type": "agency"}, {"_id": 0}).to_list(1000)}
    camps = {c["id"]: c["title"] for c in await db.campaigns.find({"brand_id": p["brand_id"]}, {"_id": 0, "id": 1, "title": 1}).to_list(1000)}
    dups = {}
    if p["role"] != "coordinator":  # cross-agency repeats are brand-side knowledge only
        for r in await db.accounts.aggregate([{"$match": {"brand_id": p["brand_id"]}},
                                              {"$group": {"_id": "$dup_key", "agencies": {"$addToSet": "$agency_id"}}}]).to_list(10000):
            dups[r["_id"]] = len(r["agencies"])
    for a in rows:
        a["agency_name"], a["campaign_title"] = orgs.get(a["agency_id"]), camps.get(a["campaign_id"])
        if p["role"] != "coordinator":
            a["repeated_across_agencies"] = dups.get(a["dup_key"], 1) > 1
        a.pop("dup_key", None)
    return rows


@router.post("/accounts")
async def create_account(body: AccountIn, p: dict = Depends(need("account:write"))):
    _check_account(body)
    if not await db.assignments.find_one({"brand_id": p["brand_id"], "campaign_id": body.campaign_id, "agency_id": p["org_id"]}):
        raise HTTPException(404, "Campaign not found")
    key = dup_key(body.platform, body.handle, body.identifier)
    if await db.accounts.find_one({"campaign_id": body.campaign_id, "agency_id": p["org_id"], "dup_key": key}):
        raise HTTPException(409, "This profile is already proposed for this campaign")
    a = {"id": new_id(), "brand_id": p["brand_id"], "agency_id": p["org_id"], **body.model_dump(), "dup_key": key,
         "identity_version": 1, "status": "pending", "created_by": p["user_id"], "created_at": now_iso(),
         "history": [{"event": "proposed", "by": p.get("name"), "at": now_iso(), "identity_version": 1}]}
    await db.accounts.insert_one(a.copy())
    await audit(p, "account.proposed", "account", a["id"], f'{a["platform"]} {a["public_name"]}', a["campaign_id"], a["agency_id"])
    await notify(await brand_side(p["brand_id"], a["campaign_id"]), "Account proposed for review",
                 f'{a["public_name"]} on {a["platform"]}.', "/accounts?status=pending", brand_id=p["brand_id"])
    return {"id": a["id"]}


@router.patch("/accounts/{aid}")
async def update_account(aid: str, body: AccountIn, p: dict = Depends(need("account:write"))):
    a = await get_one("accounts", aid, await scope(p))
    _check_account(body)
    data = body.model_dump(exclude={"campaign_id"})
    changed = [k for k in IDENTITY if (data[k] or "").strip() != (a.get(k) or "").strip()]
    upd = {**data, "dup_key": dup_key(body.platform, body.handle, body.identifier)}
    event = {"event": "details_updated", "by": p.get("name"), "at": now_iso(), "identity_version": a["identity_version"]}
    if changed:
        upd.update(identity_version=a["identity_version"] + 1, status="pending")
        event = {"event": "identity_changed", "by": p.get("name"), "at": now_iso(), "identity_version": upd["identity_version"],
                 "previous": {k: a.get(k) for k in IDENTITY}, "previous_status": a["status"], "fields": changed}
    await db.accounts.update_one({"id": aid}, {"$set": upd, "$push": {"history": event}})
    await audit(p, "account.identity_changed" if changed else "account.updated", "account", aid, ", ".join(changed), a["campaign_id"], a["agency_id"])
    if changed:  # a changed identity needs fresh account and draft decisions
        fresh = {**a, **upd}
        for s in await db.slots.find({"account_id": aid, "status": {"$in": ["in_review", "changes_requested", "approved"]}}, {"_id": 0}).to_list(1000):
            d = await db.drafts.find_one({"id": s["current_draft_id"]}, {"_id": 0})
            await db.drafts.update_one({"id": d["id"]}, {
                "$set": {"status": "in_review", "account_identity_version": upd["identity_version"], "account_snapshot": snapshot(fresh)},
                "$push": {"history": {"event": "approval_invalidated", "reason": "account identity changed", "at": now_iso(),
                                      "previous_status": d["status"], "previous_decision": d.get("decision"),
                                      "previous_account_snapshot": d["account_snapshot"]}}})
            await recompute_slot(s["id"])
        await notify(await brand_side(p["brand_id"], a["campaign_id"]), "Account identity changed",
                     f'{body.public_name}: {", ".join(changed)} changed. Fresh account and draft decisions are needed.',
                     "/accounts?status=pending", brand_id=p["brand_id"])
    return {"ok": True, "identity_changed": bool(changed)}


class AccountDecisionIn(BaseModel):
    decision: str = Field(pattern="^(approve|request_replacement|reject)$")
    identity_version: int
    reason: str = ""


ACCOUNT_STATUS = {"approve": "approved", "request_replacement": "replacement_requested", "reject": "rejected"}


async def decide_account(a: dict, decision: str, identity_version: int, reason: str, p: dict):
    if a["identity_version"] != identity_version:
        raise HTTPException(409, "This account changed since you opened it. Reload and review the current identity.")
    if decision != "approve" and not reason.strip():
        raise HTTPException(422, "Give a reason")
    await db.accounts.update_one({"id": a["id"]}, {"$set": {"status": ACCOUNT_STATUS[decision]}, "$push": {"history": {
        "event": decision, "by": p.get("name"), "by_id": p["user_id"], "at": now_iso(), "reason": reason.strip(),
        "identity_version": identity_version, "identity": {k: a.get(k) for k in IDENTITY}}}})
    await audit(p, f"account.{decision}", "account", a["id"], reason.strip(), a["campaign_id"], a["agency_id"])
    for s in await db.slots.find({"account_id": a["id"]}, {"id": 1}).to_list(1000):
        await recompute_slot(s["id"])
    await notify(await agency_side(a["agency_id"]), f'Account {ACCOUNT_STATUS[decision].replace("_", " ")}',
                 f'{a["public_name"]} on {a["platform"]}. {reason.strip()}', "/accounts", brand_id=p["brand_id"])


@router.post("/accounts/{aid}/decision")
async def account_decision(aid: str, body: AccountDecisionIn, p: dict = Depends(need("account:decide"))):
    a = await get_one("accounts", aid, await scope(p))
    await decide_account(a, body.decision, body.identity_version, body.reason, p)
    return {"ok": True}


def snapshot(a: dict) -> dict:
    return {k: a.get(k) for k in ("public_name", "platform", "handle", "profile_url", "identifier", "private_channel", "identity_version")}


# ---------- slot detail and drafts ----------
@router.get("/slots/{sid}")
async def slot_detail(sid: str, p: dict = Depends(need("read"))):
    s = (await enrich_slots([await get_one("slots", sid, await scope(p))]))[0]
    drafts = await db.drafts.find({"slot_id": sid}, {"_id": 0}).sort("version", -1).to_list(500)
    file_ids = [f for d in drafts for f in d.get("attachment_ids", [])]
    pubs = await db.publications.find({"slot_id": sid}, {"_id": 0, "url_key": 0}).sort("created_at", -1).to_list(100)
    for x in pubs:
        file_ids += [f for r in x["reports"] for f in r.get("evidence_file_ids", [])]
    src_ids = [x for x in {d.get("source_update_id") for d in drafts} if x]
    sources = await db.source_updates.find({"id": {"$in": src_ids}}, {"_id": 0}).to_list(100)
    for x in sources:
        file_ids += x.get("attachment_ids", [])
        if p["role"] == "coordinator":
            x.pop("private_notes", None)
        x["label"] = f'U{x["seq"]}.v{x["version"]}'
    c = await db.campaigns.find_one({"id": s["campaign_id"]}, {"_id": 0, "reviewer_ids": 0, "created_by": 0, "slot_counter": 0})
    acc = await db.accounts.find_one({"id": s.get("account_id")}, {"_id": 0, "dup_key": 0}) if s.get("account_id") else None
    files = await db.files.find({"id": {"$in": file_ids}}, {"_id": 0, "id": 1, "name": 1, "size": 1, "content_type": 1}).to_list(1000)
    comments = await db.messages.find({"slot_id": sid}, {"_id": 0}).sort("created_at", 1).to_list(1000)
    return {"slot": s, "campaign": c, "account": acc, "drafts": drafts, "sources": sources, "publications": pubs,
            "files": {f["id"]: f for f in files}, "comments": comments}


class DraftIn(BaseModel):
    account_id: str
    source_update_id: Optional[str] = None
    destination: str = ""
    format: str = "post"
    parts: list[str] = []
    links: list[str] = []
    attachment_ids: list[str] = []
    disclosure: str = Field(min_length=1)
    scheduled_at: Optional[str] = None


@router.post("/slots/{sid}/drafts")
async def submit_draft(sid: str, body: DraftIn, p: dict = Depends(need("draft:submit"))):
    s = await get_one("slots", sid, await scope(p))
    if not s["in_scope"] or s["status"] not in OPEN_FOR_DRAFT:
        raise HTTPException(409, "This slot is not open for a new draft. A version is already in review." if s["status"] == "in_review" else "This slot is not open for a new draft")
    acc = await get_one("accounts", body.account_id, {"campaign_id": s["campaign_id"], "agency_id": p["org_id"]})
    if acc["status"] in ("rejected", "replacement_requested"):
        raise HTTPException(409, "This account was not accepted. Propose a replacement account first.")
    src = None
    if body.source_update_id:
        src = await get_one("source_updates", body.source_update_id, {"campaign_id": s["campaign_id"], "released": True})
        if src["superseded"]:
            raise HTTPException(409, "This source version was corrected. Use the current version.")
    parts = [x.strip() for x in body.parts if x.strip()]
    links = [x.strip() for x in body.links if x.strip()]
    if not parts and not links:
        raise HTTPException(422, "Add the exact copy, or at least the link you will publish")
    ok = await db.files.count_documents({"id": {"$in": body.attachment_ids}, "agency_id": p["org_id"], "campaign_id": s["campaign_id"]})
    if ok != len(set(body.attachment_ids)):
        raise HTTPException(422, "Unknown attachment")
    prev = await db.drafts.find_one({"id": s["current_draft_id"]}, {"_id": 0}) if s["current_draft_id"] else None
    version = (prev["version"] if prev else 0) + 1
    d = {"id": new_id(), "slot_id": sid, "slot_code": s["code"], "brand_id": p["brand_id"], "campaign_id": s["campaign_id"],
         "agency_id": p["org_id"], "version": version, "account_id": acc["id"], "account_identity_version": acc["identity_version"],
         "account_snapshot": snapshot(acc), "platform": acc["platform"], "destination": body.destination.strip(),
         "format": body.format, "parts": parts, "links": links,
         "attachment_ids": body.attachment_ids, "disclosure": body.disclosure.strip(),
         "scheduled_at": to_utc(body.scheduled_at, "scheduled_at"), "source_update_id": src["id"] if src else None,
         "source_label": f'U{src["seq"]}.v{src["version"]}' if src else "No research update", "status": "in_review", "decision": None, "history": [],
         "submitted_by": p["user_id"], "submitted_by_name": p.get("name"), "created_at": now_iso()}
    await db.drafts.insert_one(d.copy())
    if prev and prev["status"] != "rejected":
        await db.drafts.update_one({"id": prev["id"]}, {"$set": {"status": "superseded"}, "$push": {"history": {
            "event": "superseded", "by_version": version, "previous_status": prev["status"], "at": now_iso()}}})
    await db.slots.update_one({"id": sid}, {"$set": {"current_draft_id": d["id"], "publication_id": None}})
    await recompute_slot(sid)
    await audit(p, "draft.submitted", "slot", sid, f'{s["code"]} v{version} using {d["source_label"]}', s["campaign_id"], s["agency_id"])
    await notify(await brand_side(p["brand_id"], s["campaign_id"]), "Draft ready for review",
                 f'{s["code"]} v{version} for {acc["public_name"]} ({acc["platform"]}).', f"/slots/{sid}", brand_id=p["brand_id"])
    return {"id": d["id"], "version": version}


class DraftDecisionIn(BaseModel):
    decision: str = Field(pattern="^(approve|request_edits|reject)$")
    reason: str = ""
    approve_account: bool = False
    account_identity_version: Optional[int] = None


DRAFT_STATUS = {"approve": "approved", "request_edits": "changes_requested", "reject": "rejected"}


@router.post("/drafts/{did}/decision")
async def draft_decision(did: str, body: DraftDecisionIn, p: dict = Depends(need("draft:decide"))):
    d = await get_one("drafts", did, await scope(p))
    s = await db.slots.find_one({"id": d["slot_id"]}, {"_id": 0})
    if s["current_draft_id"] != did or d["status"] != "in_review" or s.get("publication_id"):
        raise HTTPException(409, "This version is no longer the one in review. Reload to see the current draft.")
    if body.decision != "approve" and not body.reason.strip():
        raise HTTPException(422, "Give a reason")
    if body.decision == "approve" and s.get("paused"):
        raise HTTPException(409, "This slot is paused for a source correction")
    acc = await db.accounts.find_one({"id": d["account_id"]}, {"_id": 0})
    if body.approve_account:
        if body.decision != "approve":
            raise HTTPException(422, "Approve account and content saves two approvals")
        if acc["identity_version"] != body.account_identity_version or acc["identity_version"] != d["account_identity_version"]:
            raise HTTPException(409, "This account changed since you opened it. Reload and review the current identity.")
    decision = {"decision": body.decision, "reason": body.reason.strip(), "by": p.get("name"), "by_id": p["user_id"], "at": now_iso(),
                "bound_to": {"slot": s["code"], "version": d["version"], "account": d["account_snapshot"], "destination": d["destination"],
                             "source": d["source_label"], "disclosure": d["disclosure"], "scheduled_at": d["scheduled_at"],
                             "attachment_ids": d["attachment_ids"], "links": d["links"]}}
    won = await db.drafts.update_one({"id": did, "status": "in_review"}, {"$set": {"status": DRAFT_STATUS[body.decision], "decision": decision}})
    if not won.modified_count:
        raise HTTPException(409, "This version was already decided")
    await audit(p, f"draft.{body.decision}", "slot", s["id"], f'{s["code"]} v{d["version"]} {body.reason.strip()}', s["campaign_id"], s["agency_id"])
    if body.approve_account and acc["status"] != "approved":
        await decide_account(acc, "approve", body.account_identity_version, "", p)
    s = await recompute_slot(s["id"])
    await notify(await agency_side(s["agency_id"]), f'Draft {DRAFT_STATUS[body.decision].replace("_", " ")}',
                 f'{s["code"]} v{d["version"]}. {body.reason.strip()}' + (" Publishing instructions are released." if s["status"] == "approved" else ""),
                 f'/slots/{s["id"]}', brand_id=p["brand_id"])
    return {"ok": True, "slot_status": s["status"]}


# ---------- publication evidence ----------
class ReportIn(BaseModel):
    approved_version: int
    live_url: str = ""
    published_at: str
    evidence_file_ids: list[str] = []
    evidence_note: str = ""


def url_key(url: str) -> str:
    u = url.strip().lower().split("#")[0].split("?")[0].rstrip("/")
    return u.replace("https://", "").replace("http://", "").removeprefix("www.").removeprefix("m.")


@router.post("/slots/{sid}/publication")
async def report_published(sid: str, body: ReportIn, p: dict = Depends(need("publication:report"))):
    s = await get_one("slots", sid, await scope(p))
    pub = await db.publications.find_one({"id": s["publication_id"]}, {"_id": 0}) if s.get("publication_id") else None
    if s["status"] not in ("approved", "published_awaiting_verification", "issue_raised") or (s["status"] != "approved" and not pub):
        raise HTTPException(409, "Only an approved post can be reported as published")
    d = await db.drafts.find_one({"id": s["current_draft_id"]}, {"_id": 0})
    if body.approved_version != d["version"]:
        raise HTTPException(409, f'The approved version is v{d["version"]}. Reload before reporting.')
    url = body.live_url.strip()
    if url and not url.lower().startswith("https://"):
        raise HTTPException(422, "The live link must start with https://")
    if not url and not body.evidence_file_ids:
        raise HTTPException(422, "Supply a live URL, or upload the agreed private evidence")
    ok = await db.files.count_documents({"id": {"$in": body.evidence_file_ids}, "agency_id": p["org_id"], "campaign_id": s["campaign_id"]})
    if ok != len(set(body.evidence_file_ids)):
        raise HTTPException(422, "Unknown evidence file")
    published_at = to_utc(body.published_at, "published_at")
    c = await db.campaigns.find_one({"id": s["campaign_id"]}, {"_id": 0})
    src = await db.source_updates.find_one({"id": d["source_update_id"]}, {"_id": 0}) if d.get("source_update_id") else {}
    flags = []
    key = url_key(url) if url else None
    if key and await db.publications.find_one({"brand_id": p["brand_id"], "url_key": key, "slot_id": {"$ne": sid}}):
        flags.append("duplicate_link")
    if (c.get("release_start") and published_at < c["release_start"]) or (c.get("release_end") and published_at > c["release_end"]) \
            or (src.get("earliest_publish_at") and published_at < src["earliest_publish_at"]):
        flags.append("out_of_window")
    report = {"live_url": url, "published_at": published_at, "evidence_file_ids": body.evidence_file_ids,
              "evidence_note": body.evidence_note.strip(), "by": p.get("name"), "at": now_iso(), "flags": flags}
    top = {"live_url": url, "url_key": key, "published_at": published_at, "flags": flags, "status": "reported",
           "evidence_ref": url or f'{len(body.evidence_file_ids)} private evidence file(s)', "updated_at": now_iso()}
    if pub:
        await db.publications.update_one({"id": pub["id"]}, {"$set": top, "$push": {
            "reports": report, "history": {"event": "evidence_resubmitted", "by": p.get("name"), "at": now_iso()}}})
        pid = pub["id"]
    else:
        pid = new_id()
        await db.publications.insert_one({"id": pid, "slot_id": sid, "brand_id": p["brand_id"], "campaign_id": s["campaign_id"],
                                          "agency_id": s["agency_id"], "draft_id": d["id"], "approved_version": d["version"],
                                          "account_snapshot": d["account_snapshot"], **top, "reports": [report], "reviewer_flags": [],
                                          "history": [{"event": "reported", "by": p.get("name"), "at": now_iso()}], "created_at": now_iso()})
        await db.slots.update_one({"id": sid}, {"$set": {"publication_id": pid}})
    await recompute_slot(sid)
    await audit(p, "publication.reported", "slot", sid, f'{s["code"]} v{d["version"]} {top["evidence_ref"]} {" ".join(flags)}', s["campaign_id"], s["agency_id"])
    await notify(await brand_side(p["brand_id"], s["campaign_id"]), "Published • Awaiting verification",
                 f'{s["code"]} was reported published. Compare the evidence with the approved version.', f"/slots/{sid}", brand_id=p["brand_id"])
    return {"id": pid, "flags": flags}


class PubDecisionIn(BaseModel):
    decision: str = Field(pattern="^(verify|request_proof|issue)$")
    reason: str = ""
    flags: list[str] = []


PUB_STATUS = {"verify": "verified", "request_proof": "more_proof_requested", "issue": "issue"}
REVIEW_FLAGS = {"wrong_account", "changed_content", "missing_disclosure"}


@router.post("/publications/{pid}/decision")
async def publication_decision(pid: str, body: PubDecisionIn, p: dict = Depends(need("publication:decide"))):
    pub = await get_one("publications", pid, await scope(p))
    s = await db.slots.find_one({"id": pub["slot_id"]}, {"_id": 0})
    if s.get("publication_id") != pid or pub["status"] == "verified":
        raise HTTPException(409, "This evidence is no longer current")
    if body.decision == "verify" and pub["status"] != "reported":
        raise HTTPException(409, "Wait for the agency's evidence before verifying")
    if body.decision != "verify" and not body.reason.strip():
        raise HTTPException(422, "Give a reason")
    flags = sorted(set(body.flags) & REVIEW_FLAGS) if body.decision == "issue" else []
    event = {"event": body.decision, "reason": body.reason.strip(), "flags": flags, "by": p.get("name"), "by_id": p["user_id"], "at": now_iso()}
    won = await db.publications.update_one({"id": pid, "status": pub["status"]}, {
        "$set": {"status": PUB_STATUS[body.decision], "reviewer_flags": flags, "updated_at": now_iso()}, "$push": {"history": event}})
    if not won.modified_count:
        raise HTTPException(409, "This evidence was just updated. Reload.")
    s = await recompute_slot(s["id"])
    await audit(p, f"publication.{body.decision}", "slot", s["id"], f'{s["code"]} {body.reason.strip()} {" ".join(flags)}', s["campaign_id"], s["agency_id"])
    title = {"verify": "Delivery verified", "request_proof": "More proof requested", "issue": "Issue reported on a publication"}[body.decision]
    await notify(await agency_side(s["agency_id"]), title, f'{s["code"]}. {body.reason.strip()}', f'/slots/{s["id"]}', brand_id=p["brand_id"])
    return {"ok": True, "slot_status": s["status"]}
