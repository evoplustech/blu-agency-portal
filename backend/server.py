import asyncio
import logging
import os
import secrets
from contextlib import suppress
from datetime import timedelta
from pathlib import Path
from typing import Optional

from fastapi import APIRouter, Depends, FastAPI, File, Form, HTTPException, Request, Response, UploadFile
from pydantic import BaseModel, Field
from pymongo import ASCENDING, DESCENDING, IndexModel
from starlette.concurrency import run_in_threadpool
from starlette.middleware.cors import CORSMiddleware
from starlette.responses import FileResponse
from starlette.staticfiles import StaticFiles

from clerk_auth import clerk_router
from core import (ENV, IN_ENV, PERMS, agency_side, audit, base_url, brand_side, campaign_ids, clerk_has_password,
                  clerk_profile, clerk_revoke_sessions, clerk_verify_password, client, db, get_one, need,
                  new_id, notify, now, now_iso, outbox_worker, principal, scope, sha, to_utc)
from storage import APP_NAME, get_object, put_object
from workflow import router as workflow_router

app = FastAPI()
api = APIRouter(prefix="/api")

INDEXES: dict[str, list[IndexModel]] = {
    "users": [IndexModel([("user_id", ASCENDING)], name="user_id", unique=True),
              IndexModel([("org_id", ASCENDING), ("role", ASCENDING)], name="org_role")],
    "orgs": [IndexModel([("id", ASCENDING)], name="id", unique=True)],
    "invitations": [IndexModel([("token_hash", ASCENDING)], name="token", unique=True),
                    IndexModel([("brand_id", ASCENDING), ("created_at", DESCENDING)], name="brand_created")],
    "campaigns": [IndexModel([("id", ASCENDING)], name="id", unique=True),
                  IndexModel([("brand_id", ASCENDING), ("created_at", DESCENDING)], name="brand_created")],
    "assignments": [IndexModel([("campaign_id", ASCENDING), ("agency_id", ASCENDING)], name="camp_agency", unique=True),
                    IndexModel([("brand_id", ASCENDING), ("agency_id", ASCENDING)], name="brand_agency")],
    "slots": [IndexModel([("id", ASCENDING)], name="id", unique=True),
              IndexModel([("code", ASCENDING)], name="code", unique=True),
              IndexModel([("brand_id", ASCENDING), ("campaign_id", ASCENDING), ("agency_id", ASCENDING), ("status", ASCENDING)], name="scope_status")],
    "source_updates": [IndexModel([("id", ASCENDING)], name="id", unique=True),
                       IndexModel([("brand_id", ASCENDING), ("campaign_id", ASCENDING), ("seq", ASCENDING)], name="camp_seq")],
    "accounts": [IndexModel([("id", ASCENDING)], name="id", unique=True),
                 IndexModel([("brand_id", ASCENDING), ("campaign_id", ASCENDING), ("agency_id", ASCENDING), ("status", ASCENDING)], name="scope_status"),
                 IndexModel([("brand_id", ASCENDING), ("dup_key", ASCENDING)], name="dup_key")],
    "drafts": [IndexModel([("id", ASCENDING)], name="id", unique=True),
               IndexModel([("slot_id", ASCENDING), ("version", DESCENDING)], name="slot_version", unique=True),
               IndexModel([("account_id", ASCENDING)], name="account")],
    "publications": [IndexModel([("id", ASCENDING)], name="id", unique=True),
                     IndexModel([("slot_id", ASCENDING)], name="slot"),
                     IndexModel([("brand_id", ASCENDING), ("url_key", ASCENDING)], name="url_key")],
    "messages": [IndexModel([("brand_id", ASCENDING), ("campaign_id", ASCENDING), ("agency_id", ASCENDING), ("created_at", ASCENDING)], name="thread")],
    "alerts": [IndexModel([("user_id", ASCENDING), ("created_at", DESCENDING)], name="user_created"),
               IndexModel([("email_status", ASCENDING), ("next_attempt_at", ASCENDING)], name="outbox")],
    "audit": [IndexModel([("brand_id", ASCENDING), ("at", DESCENDING)], name="brand_at")],
    "files": [IndexModel([("id", ASCENDING)], name="id", unique=True)],
}


async def ensure_indexes() -> None:
    for collection, models in INDEXES.items():
        for model in models:
            try:
                await db[collection].create_indexes([model])
            except Exception as exc:
                logging.getLogger(__name__).error("ensure_indexes(%s.%s): %s", collection, model.document["name"], exc)


@app.middleware("http")
async def remember_base_url(request: Request, call_next):
    host = (request.headers.get("x-forwarded-host") or request.headers.get("host", "")).split(",")[0].strip()
    base_url.set(request.headers.get("origin") or (f"https://{host}" if host else ""))
    return await call_next(request)


# ---------- identity ----------
@api.get("/me")
async def me(p: dict = Depends(principal)):
    org = await db.orgs.find_one({"id": p.get("org_id")}, {"_id": 0}) if p.get("org_id") else None
    brand = await db.orgs.find_one({"id": p.get("brand_id")}, {"_id": 0}) if p.get("brand_id") else None
    return {"user_id": p["user_id"], "email": p.get("email"), "name": p.get("name"), "role": p["role"],
            "org": org and {"id": org["id"], "name": org["name"], "type": org["type"]},
            "brand": brand and {"id": brand["id"], "name": brand["name"]},
            "permissions": sorted(PERMS.get(p["role"], ()))}


# ---------- invitations ----------
class InviteIn(BaseModel):
    kind: str = Field(pattern="^(agency|reviewer)$")
    email: Optional[str] = None
    agency_name: Optional[str] = None
    expires_in_days: int = Field(default=7, ge=1, le=60)


def invite_view(i: dict) -> dict:
    status = i["status"]
    if status == "pending" and i["expires_at"] < now_iso():
        status = "expired"
    return {k: i.get(k) for k in ("id", "kind", "email", "agency_name", "agency_id", "created_at", "expires_at",
                                  "accepted_at", "accepted_by_name", "revoked_at", "created_by_name")} | {"status": status}


@api.get("/invitations")
async def list_invitations(p: dict = Depends(need("invite"))):
    rows = await db.invitations.find({"brand_id": p["brand_id"], "kind": {"$in": ["agency", "reviewer"]}},
                                     {"_id": 0}).sort("created_at", -1).to_list(1000)
    return [invite_view(i) for i in rows]


@api.post("/invitations")
async def create_invitation(body: InviteIn, p: dict = Depends(need("invite"))):
    email = (body.email or "").strip().lower() or None
    if email and "@" not in email:
        raise HTTPException(422, "Enter a valid email address")
    if body.kind == "agency" and not (body.agency_name or "").strip():
        raise HTTPException(422, "Agency name is required")
    if body.kind == "reviewer" and not email:
        raise HTTPException(422, "A reviewer invitation needs an email address")
    token = secrets.token_urlsafe(32)
    inv = {"id": new_id(), "brand_id": p["brand_id"], "kind": body.kind, "email": email,
           "agency_name": (body.agency_name or "").strip() or None, "agency_id": None, "token_hash": sha(token),
           "status": "pending", "created_at": now_iso(), "expires_at": (now() + timedelta(days=body.expires_in_days)).isoformat(),
           "created_by": p["user_id"], "created_by_name": p.get("name")}
    await db.invitations.insert_one(inv.copy())
    await audit(p, "invitation.created", "invitation", inv["id"], f'{body.kind} {email or "private link"}')
    path = f"/invite/{token}"
    if email:
        what = f'coordinate {inv["agency_name"]} on' if body.kind == "agency" else "review campaigns on"
        await notify([], "You have been invited", f'{p.get("name")} invited you to {what} the BluBridge Agency Portal. '
                     f'The invitation expires in {body.expires_in_days} days.', path, email_to=email, brand_id=p["brand_id"])
    return {**invite_view(inv), "link": f"{base_url.get()}{path}"}


@api.post("/invitations/{inv_id}/revoke")
async def revoke_invitation(inv_id: str, p: dict = Depends(need("invite"))):
    res = await db.invitations.update_one({"id": inv_id, "brand_id": p["brand_id"], "status": "pending"},
                                          {"$set": {"status": "revoked", "revoked_at": now_iso()}})
    if not res.matched_count:
        raise HTTPException(404, "No pending invitation found")
    await audit(p, "invitation.revoked", "invitation", inv_id)
    return {"ok": True}


@api.get("/invitations/lookup/{token}")
async def lookup_invitation(token: str):
    inv = await db.invitations.find_one({"token_hash": sha(token)}, {"_id": 0})
    if not inv:
        raise HTTPException(404, "Invitation not found")
    v = invite_view(inv)
    return {"kind": v["kind"], "status": v["status"], "agency_name": v["agency_name"], "expires_at": v["expires_at"],
            "email_hint": (inv["email"][:2] + "***@" + inv["email"].split("@")[1]) if inv.get("email") else None}


class AcceptIn(BaseModel):
    token: str


class ClaimIn(BaseModel):
    invitation_id: str


async def _accept_invitation(inv: dict, p: dict) -> dict:
    if invite_view(inv)["status"] != "pending":
        raise HTTPException(410, f'This invitation is {invite_view(inv)["status"]}')
    if inv.get("email") and inv["email"] != (p.get("email") or "").lower():
        raise HTTPException(403, "This invitation was sent to a different email address")
    if p["role"]:
        raise HTTPException(409, "This account already belongs to an organisation")
    if inv["kind"] == "owner":
        raise HTTPException(409, "Accept ownership invitations from Settings")
    won = await db.invitations.update_one({"id": inv["id"], "status": "pending"},
                                          {"$set": {"status": "accepted", "accepted_at": now_iso(),
                                                    "accepted_by": p["user_id"], "accepted_by_name": p.get("name")}})
    if not won.modified_count:
        raise HTTPException(410, "This invitation was already used")
    if inv["kind"] == "agency":
        org = {"id": new_id(), "type": "agency", "name": inv["agency_name"], "brand_id": inv["brand_id"],
               "contact_user_id": p["user_id"], "created_at": now_iso()}
        await db.orgs.insert_one(org.copy())
        await db.invitations.update_one({"id": inv["id"]}, {"$set": {"agency_id": org["id"]}})
        member = {"role": "coordinator", "org_id": org["id"], "org_type": "agency", "brand_id": inv["brand_id"]}
    else:
        member = {"role": "reviewer", "org_id": inv["brand_id"], "org_type": "brand", "brand_id": inv["brand_id"]}
    await db.users.update_one({"user_id": p["user_id"]}, {"$set": member})
    actor = {**p, **member}
    await audit(actor, "invitation.accepted", "invitation", inv["id"], inv["kind"], agency_id=member["org_id"] if inv["kind"] == "agency" else None)
    await notify(await brand_side(inv["brand_id"]), "Invitation accepted",
                 f'{p.get("name")} accepted the {inv["kind"]} invitation.', "/agencies", brand_id=inv["brand_id"])
    return {"ok": True, "role": member["role"]}


@api.get("/invitations/waiting-for-me")
async def invitations_waiting_for_me(p: dict = Depends(principal)):
    """An invitation already addressed to this verified email: no link to paste."""
    email = (p.get("email") or "").lower()
    if p["role"] or not email:
        return []
    rows = await db.invitations.find({"email": email, "status": "pending", "kind": {"$in": ["agency", "reviewer"]}},
                                     {"_id": 0}).sort("created_at", -1).to_list(20)
    return [invite_view(i) for i in rows if invite_view(i)["status"] == "pending"]


@api.post("/invitations/claim")
async def claim_invitation(body: ClaimIn, p: dict = Depends(principal)):
    email = (p.get("email") or "").lower()
    inv = await db.invitations.find_one({"id": body.invitation_id, "email": email}, {"_id": 0}) if email else None
    if not inv:
        raise HTTPException(404, "No invitation for this account")
    return await _accept_invitation(inv, p)


@api.post("/invitations/accept")
async def accept_invitation(body: AcceptIn, p: dict = Depends(principal)):
    inv = await db.invitations.find_one({"token_hash": sha(body.token)}, {"_id": 0})
    if not inv:
        raise HTTPException(404, "Invitation not found")
    return await _accept_invitation(inv, p)


# ---------- ownership ----------
class OwnerInviteIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: str
    expires_in_days: int = Field(default=7, ge=1, le=60)
    transfer: bool = True
    password: Optional[str] = None
    confirm_phrase: Optional[str] = None


class OwnerAcceptIn(BaseModel):
    token: Optional[str] = None
    invitation_id: Optional[str] = None


def owner_view(i: dict) -> dict:
    v = invite_view(i)
    if v["status"] == "revoked":
        v["status"] = "cancelled"
    return v | {"invitee_name": i.get("invitee_name"), "transfer": bool(i.get("transfer_from")),
                "transfer_from_name": i.get("transfer_from_name"), "completed_at": i.get("completed_at")}


async def _reauthenticate(p: dict, password: Optional[str], phrase: Optional[str]) -> None:
    """The current owner proves it is really them before an ownership change."""
    has_password = await run_in_threadpool(clerk_has_password, p["user_id"])
    if has_password:
        if not password or not await run_in_threadpool(clerk_verify_password, p["user_id"], password):
            raise HTTPException(403, "That password does not match your account")
    elif (phrase or "").strip().upper() != "TRANSFER":
        raise HTTPException(403, 'Type TRANSFER to confirm (your account signs in with Google, so there is no password to check)')


@api.get("/ownership/invitations")
async def list_owner_invitations(p: dict = Depends(need("team"))):
    rows = await db.invitations.find({"brand_id": p["brand_id"], "kind": "owner"}, {"_id": 0}).sort("created_at", -1).to_list(500)
    return [owner_view(i) for i in rows]


@api.post("/ownership/invitations")
async def create_owner_invitation(body: OwnerInviteIn, p: dict = Depends(need("team"))):
    email = body.email.strip().lower()
    if "@" not in email:
        raise HTTPException(422, "Enter a valid email address")
    if email == (p.get("email") or "").lower():
        raise HTTPException(422, "You already own this workspace")
    existing = await db.users.find_one({"email": email, "brand_id": p["brand_id"], "role": "owner", **IN_ENV}, {"_id": 0})
    if existing:
        raise HTTPException(409, "That person is already a BluBridge owner")
    await _reauthenticate(p, body.password, body.confirm_phrase)
    token = secrets.token_urlsafe(32)
    inv = {"id": new_id(), "brand_id": p["brand_id"], "kind": "owner", "email": email, "invitee_name": body.name.strip(),
           "agency_name": None, "agency_id": None, "token_hash": sha(token), "status": "pending",
           "created_at": now_iso(), "expires_at": (now() + timedelta(days=body.expires_in_days)).isoformat(),
           "created_by": p["user_id"], "created_by_name": p.get("name"),
           "transfer_from": p["user_id"] if body.transfer else None,
           "transfer_from_name": p.get("name") if body.transfer else None}
    await db.invitations.insert_one(inv.copy())
    await audit(p, "ownership.transfer_initiated" if body.transfer else "ownership.invited", "invitation", inv["id"],
                f'{email} invited as owner' + (f' — {p.get("name")} steps down on acceptance' if body.transfer else ""))
    path = f"/invite/{token}"
    await notify([], "You have been invited to own the BluBridge portal",
                 f'{p.get("name")} invited you to take BluBridge owner access. Sign in with {email}, verify your email '
                 f'and accept from Settings. This single-use invitation expires in {body.expires_in_days} days.',
                 path, email_to=email, brand_id=p["brand_id"])
    return {**owner_view(inv), "link": f"{base_url.get()}{path}"}


@api.post("/ownership/invitations/{inv_id}/resend")
async def resend_owner_invitation(inv_id: str, p: dict = Depends(need("team"))):
    inv = await get_one("invitations", inv_id, {"brand_id": p["brand_id"], "kind": "owner"})
    if owner_view(inv)["status"] not in ("pending", "expired"):
        raise HTTPException(409, f'This invitation is {owner_view(inv)["status"]}')
    token = secrets.token_urlsafe(32)
    await db.invitations.update_one({"id": inv_id}, {"$set": {
        "token_hash": sha(token), "status": "pending",
        "expires_at": (now() + timedelta(days=7)).isoformat(), "resent_at": now_iso()}})
    await audit(p, "ownership.invitation_resent", "invitation", inv_id, inv["email"])
    path = f"/invite/{token}"
    await notify([], "Your BluBridge ownership invitation",
                 f'{p.get("name")} resent your invitation to take BluBridge owner access. The previous link no longer '
                 f'works. Sign in with {inv["email"]}, verify your email and accept from Settings.',
                 path, email_to=inv["email"], brand_id=p["brand_id"])
    return {"ok": True, "link": f"{base_url.get()}{path}"}


@api.post("/ownership/invitations/{inv_id}/cancel")
async def cancel_owner_invitation(inv_id: str, p: dict = Depends(need("team"))):
    res = await db.invitations.update_one({"id": inv_id, "brand_id": p["brand_id"], "kind": "owner", "status": "pending"},
                                          {"$set": {"status": "revoked", "revoked_at": now_iso()}})
    if not res.matched_count:
        raise HTTPException(404, "No pending ownership invitation found")
    await audit(p, "ownership.invitation_cancelled", "invitation", inv_id)
    return {"ok": True}


@api.get("/ownership/pending-for-me")
async def my_owner_invitation(p: dict = Depends(principal)):
    email = (p.get("email") or "").lower()
    if not email:
        return None
    rows = await db.invitations.find({"kind": "owner", "email": email, "status": "pending"}, {"_id": 0}).sort("created_at", -1).to_list(5)
    live = [i for i in rows if owner_view(i)["status"] == "pending"]
    if not live:
        return None
    i = live[0]
    return {"id": i["id"], "email": i["email"], "expires_at": i["expires_at"], "created_by_name": i.get("created_by_name"),
            "transfer": bool(i.get("transfer_from")), "transfer_from_name": i.get("transfer_from_name")}


@api.post("/ownership/accept")
async def accept_ownership(body: OwnerAcceptIn, p: dict = Depends(principal)):
    q = {"kind": "owner"}
    if body.token:
        q["token_hash"] = sha(body.token)
    elif body.invitation_id:
        q["id"] = body.invitation_id
    else:
        raise HTTPException(422, "No invitation given")
    inv = await db.invitations.find_one(q, {"_id": 0})
    if not inv:
        raise HTTPException(404, "Invitation not found")
    if owner_view(inv)["status"] != "pending":
        raise HTTPException(410, f'This invitation is {owner_view(inv)["status"]}')
    prof = await run_in_threadpool(clerk_profile, p["user_id"])
    if inv["email"] not in prof["verified"]:
        raise HTTPException(403, f'Sign in with {inv["email"]} and verify that address before accepting')
    if p.get("org_type") == "agency":
        raise HTTPException(409, "An agency coordinator cannot also own BluBridge. Accept with a separate BluBridge account.")
    claim = {"id": inv["id"], "status": "pending", "token_hash": inv["token_hash"], "expires_at": {"$gt": now_iso()}}
    won = await db.invitations.update_one(claim,
                                          {"$set": {"status": "accepted", "accepted_at": now_iso(),
                                                    "accepted_by": p["user_id"], "accepted_by_name": p.get("name")}})
    if not won.modified_count:
        raise HTTPException(410, "This invitation is no longer valid")
    brand_id = inv["brand_id"]
    await db.users.update_one({"user_id": p["user_id"]}, {"$set": {
        "role": "owner", "org_id": brand_id, "org_type": "brand", "brand_id": brand_id,
        "name": p.get("name") or inv.get("invitee_name"), "env": ENV}})
    fresh = await db.users.find_one({"user_id": p["user_id"]}, {"_id": 0}) or {}
    if fresh.get("role") != "owner" or fresh.get("brand_id") != brand_id:
        await db.invitations.update_one({"id": inv["id"]}, {"$set": {"status": "pending"}, "$unset": {"accepted_at": "", "accepted_by": "", "accepted_by_name": ""}})
        raise HTTPException(500, "Ownership could not be granted; nothing was changed")
    actor = {**p, "role": "owner", "org_id": brand_id, "org_type": "brand", "brand_id": brand_id}
    await audit(actor, "ownership.accepted", "user", p["user_id"], f'{inv["email"]} now has BluBridge owner access')
    prev_id = inv.get("transfer_from")
    stepped_down = None
    if prev_id and prev_id != p["user_id"]:
        remaining = await db.users.count_documents({"brand_id": brand_id, "org_type": "brand", "role": "owner",
                                                   "user_id": {"$ne": prev_id}, **IN_ENV})
        prev = await db.users.find_one({"user_id": prev_id}, {"_id": 0}) or {}
        if remaining >= 1 and prev.get("role") == "owner":
            await db.users.update_one({"user_id": prev_id}, {"$set": {"role": "reviewer", "org_type": "brand",
                                                                     "org_id": brand_id, "brand_id": brand_id}})
            with suppress(Exception):
                await run_in_threadpool(clerk_revoke_sessions, prev_id)
            stepped_down = prev.get("email")
            await audit(actor, "ownership.transferred", "user", prev_id,
                        f'{prev.get("email")} stepped down to reviewer; {inv["email"]} is the owner')
            await notify([prev_id], "Ownership transferred",
                         f'{p.get("name")} accepted BluBridge ownership. Your access is now reviewer level.',
                         "/settings", brand_id=brand_id)
    await db.invitations.update_one({"id": inv["id"]}, {"$set": {"completed_at": now_iso()}})
    await notify(await brand_side(brand_id), "New BluBridge owner",
                 f'{p.get("name") or inv["email"]} accepted owner access.', "/settings", brand_id=brand_id)
    return {"ok": True, "role": "owner", "stepped_down": stepped_down}


@api.get("/agencies")
async def list_agencies(p: dict = Depends(need("read"))):
    if p["role"] == "coordinator":
        raise HTTPException(403, "Not allowed")
    orgs = await db.orgs.find({"type": "agency", "brand_id": p["brand_id"]}, {"_id": 0}).sort("name", 1).to_list(1000)
    flt = await scope(p)
    out = []
    for o in orgs:
        contact = await db.users.find_one({"user_id": o.get("contact_user_id")}, {"_id": 0, "name": 1, "email": 1}) or {}
        out.append({"id": o["id"], "name": o["name"], "created_at": o["created_at"], "contact": contact,
                    "campaigns": await db.assignments.count_documents({**flt, "agency_id": o["id"]}),
                    "accounts": await db.accounts.count_documents({**flt, "agency_id": o["id"]})})
    return out


@api.get("/team")
async def team(p: dict = Depends(need("team"))):
    rows = await db.users.find({"brand_id": p["brand_id"], "org_type": "brand", "role": {"$in": ["owner", "reviewer"]}, **IN_ENV},
                               {"_id": 0, "user_id": 1, "name": 1, "email": 1, "role": 1}).to_list(500)
    return rows


# ---------- campaigns ----------
class AssignIn(BaseModel):
    agency_id: str
    promised_posts: int = Field(ge=1, le=500)


class CampaignIn(BaseModel):
    title: str = Field(min_length=2, max_length=160)
    audience: str = ""
    channel_mix: list[str] = []
    timezone: str = "Asia/Kolkata"
    release_start: Optional[str] = None
    release_end: Optional[str] = None
    draft_deadline: Optional[str] = None
    publish_deadline: Optional[str] = None
    proof_requirements: str = ""
    reviewer_ids: list[str] = []
    assignments: list[AssignIn] = []


TIME_FIELDS = ("release_start", "release_end", "draft_deadline", "publish_deadline")


async def _clean_campaign(body: CampaignIn, p: dict) -> dict:
    data = body.model_dump(exclude={"assignments"})
    for f in TIME_FIELDS:
        data[f] = to_utc(data[f], f)
    if data["release_start"] and data["release_end"] and data["release_start"] > data["release_end"]:
        raise HTTPException(422, "The release window ends before it starts")
    ok = await db.users.count_documents({"user_id": {"$in": data["reviewer_ids"]}, "brand_id": p["brand_id"], "role": "reviewer"})
    if ok != len(set(data["reviewer_ids"])):
        raise HTTPException(422, "Unknown reviewer")
    return data


async def _assign(c: dict, agency_id: str, promised: int, p: dict):
    agency = await get_one("orgs", agency_id, {"type": "agency", "brand_id": p["brand_id"]})
    a = await db.assignments.find_one({"campaign_id": c["id"], "agency_id": agency_id}, {"_id": 0})
    have = a["promised_posts"] if a else 0
    if promised < have:
        raise HTTPException(409, "Reduce scope by removing individual slots, so the change is recorded")
    if not a:
        a = {"id": new_id(), "brand_id": p["brand_id"], "campaign_id": c["id"], "agency_id": agency_id,
             "contact_user_id": agency.get("contact_user_id"), "promised_posts": 0, "created_at": now_iso()}
        await db.assignments.insert_one(a.copy())
        await notify(await agency_side(agency_id), "New brief assigned", f'{c["title"]} was assigned to {agency["name"]}.',
                     f'/campaigns/{c["id"]}', brand_id=p["brand_id"])
    for _ in range(promised - have):
        cc = await db.campaigns.find_one_and_update({"id": c["id"]}, {"$inc": {"slot_counter": 1}}, projection={"slot_counter": 1}, return_document=True)
        n = cc["slot_counter"]
        await db.slots.insert_one({"id": new_id(), "code": f'{c["code"]}-S{n:02d}', "number": n, "brand_id": p["brand_id"],
                                   "campaign_id": c["id"], "agency_id": agency_id, "assignment_id": a["id"],
                                   "status": "awaiting_submission", "in_scope": True, "paused": False,
                                   "current_draft_id": None, "publication_id": None, "created_at": now_iso(), "updated_at": now_iso()})
    await db.assignments.update_one({"id": a["id"]}, {"$set": {"promised_posts": promised}})
    await audit(p, "assignment.set", "campaign", c["id"], f'{agency["name"]}: {promised} promised posts', c["id"], agency_id)


@api.post("/campaigns")
async def create_campaign(body: CampaignIn, p: dict = Depends(need("campaign:write"))):
    data = await _clean_campaign(body, p)
    c = {"id": new_id(), "code": "BB-" + secrets.token_hex(2).upper(), "brand_id": p["brand_id"], **data,
         "status": "active", "slot_counter": 0, "created_by": p["user_id"], "created_at": now_iso()}
    await db.campaigns.insert_one(c.copy())
    await audit(p, "campaign.created", "campaign", c["id"], c["title"], c["id"])
    for a in body.assignments:
        await _assign(c, a.agency_id, a.promised_posts, p)
    return {"id": c["id"]}


@api.patch("/campaigns/{cid}")
async def update_campaign(cid: str, body: CampaignIn, p: dict = Depends(need("campaign:write"))):
    c = await get_one("campaigns", cid, {"brand_id": p["brand_id"]})
    data = await _clean_campaign(body, p)
    await db.campaigns.update_one({"id": cid}, {"$set": data})
    changed = ", ".join(k for k in data if data[k] != c.get(k)) or "no field"
    await audit(p, "campaign.updated", "campaign", cid, f"changed: {changed}", cid)
    return {"ok": True}


@api.post("/campaigns/{cid}/assignments")
async def set_assignment(cid: str, body: AssignIn, p: dict = Depends(need("campaign:write"))):
    c = await get_one("campaigns", cid, {"brand_id": p["brand_id"]})
    await _assign(c, body.agency_id, body.promised_posts, p)
    return {"ok": True}


async def _campaign_filter(p: dict) -> dict:
    f = {"brand_id": p["brand_id"]}
    cids = await campaign_ids(p)
    if cids is not None:
        f["id"] = {"$in": cids}
    return f


def source_view(s: dict, p: dict) -> dict:
    if p["role"] == "coordinator":
        s = {k: v for k, v in s.items() if k not in ("private_notes", "created_by")}
    return {**s, "label": f'U{s["seq"]}.v{s["version"]}'}


async def files_meta(ids: list[str]) -> list[dict]:
    rows = await db.files.find({"id": {"$in": ids or []}}, {"_id": 0, "id": 1, "name": 1, "size": 1, "content_type": 1}).to_list(200)
    return rows


@api.get("/campaigns")
async def list_campaigns(p: dict = Depends(need("read"))):
    rows = await db.campaigns.find(await _campaign_filter(p), {"_id": 0}).sort("created_at", -1).to_list(500)
    flt = await scope(p)
    out = []
    for c in rows:
        slots = await db.slots.find({**flt, "campaign_id": c["id"], "in_scope": True}, {"status": 1}).to_list(5000)
        src = {"brand_id": p["brand_id"], "campaign_id": c["id"], "superseded": False}
        if p["role"] == "coordinator":
            src["released"] = True
        out.append({k: c.get(k) for k in ("id", "code", "title", "audience", "channel_mix", "timezone", "status",
                                          "release_start", "release_end", "draft_deadline", "publish_deadline")} |
                   {"slots": len(slots), "verified": sum(s["status"] == "verified" for s in slots),
                    "source_updates": await db.source_updates.count_documents(src)})
    return out


@api.get("/campaigns/{cid}")
async def get_campaign(cid: str, p: dict = Depends(need("read"))):
    c = await get_one("campaigns", cid, await _campaign_filter(p))
    flt = {**await scope(p), "campaign_id": cid}
    assigns = await db.assignments.find(flt, {"_id": 0}).to_list(200)
    names = {o["id"]: o["name"] for o in await db.orgs.find({"id": {"$in": [a["agency_id"] for a in assigns]}}, {"_id": 0}).to_list(200)}
    for a in assigns:
        a["agency_name"] = names.get(a["agency_id"])
    sq = {"brand_id": p["brand_id"], "campaign_id": cid}
    if p["role"] == "coordinator":
        sq["released"] = True
    sources = await db.source_updates.find(sq, {"_id": 0}).sort([("seq", -1), ("version", -1)]).to_list(1000)
    for s in sources:
        s["attachments"] = await files_meta(s.get("attachment_ids"))
    if p["role"] == "coordinator":
        c = {k: v for k, v in c.items() if k not in ("reviewer_ids", "created_by", "slot_counter")}
    return {"campaign": c, "assignments": assigns, "sources": [source_view(s, p) for s in sources]}


# ---------- source updates ----------
class SourceIn(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    approved_wording: str = ""
    model: str = ""
    run_id: str = ""
    checkpoint: str = ""
    metric: str = ""
    value: str = ""
    units: str = ""
    baseline: str = ""
    test_conditions: str = ""
    hardware: str = ""
    reference_link: str = ""
    attachment_ids: list[str] = []
    earliest_publish_at: Optional[str] = None
    private_notes: str = ""
    released: bool = False


async def _source_doc(body: SourceIn, cid: str, p: dict) -> dict:
    data = body.model_dump()
    data["earliest_publish_at"] = to_utc(data["earliest_publish_at"], "earliest_publish_at")
    ok = await db.files.count_documents({"id": {"$in": data["attachment_ids"]}, "brand_id": p["brand_id"], "agency_id": None, "campaign_id": cid})
    if ok != len(set(data["attachment_ids"])):
        raise HTTPException(422, "Unknown attachment")
    return data


@api.post("/campaigns/{cid}/sources")
async def add_source(cid: str, body: SourceIn, p: dict = Depends(need("source:write"))):
    c = await get_one("campaigns", cid, {"brand_id": p["brand_id"]})
    data = await _source_doc(body, cid, p)
    last = await db.source_updates.find_one({"campaign_id": cid}, {"seq": 1}, sort=[("seq", -1)])
    s = {"id": new_id(), "brand_id": p["brand_id"], "campaign_id": cid, "seq": (last["seq"] if last else 0) + 1, "version": 1,
         "superseded": False, "supersedes_id": None, **data, "released_at": now_iso() if data["released"] else None,
         "created_by": p["user_id"], "created_at": now_iso()}
    await db.source_updates.insert_one(s.copy())
    await audit(p, "source.created", "source_update", s["id"], f'U{s["seq"]}.v1 {s["title"]}', cid)
    if s["released"]:
        await _announce_source(c, s, p)
    return source_view(s, p)


async def _announce_source(c: dict, s: dict, p: dict):
    for a in await db.assignments.find({"campaign_id": c["id"]}, {"agency_id": 1}).to_list(200):
        await notify(await agency_side(a["agency_id"]), "New research update released",
                     f'{c["title"]}: U{s["seq"]}.v{s["version"]} {s["title"]} is available for drafts.', f'/campaigns/{c["id"]}', brand_id=p["brand_id"])


@api.post("/sources/{sid}/release")
async def release_source(sid: str, p: dict = Depends(need("source:write"))):
    s = await get_one("source_updates", sid, {"brand_id": p["brand_id"]})
    if s["released"]:
        raise HTTPException(409, "Already released")
    await db.source_updates.update_one({"id": sid}, {"$set": {"released": True, "released_at": now_iso()}})
    await audit(p, "source.released", "source_update", sid, f'U{s["seq"]}.v{s["version"]}', s["campaign_id"])
    await _announce_source(await db.campaigns.find_one({"id": s["campaign_id"]}, {"_id": 0}), s, p)
    return {"ok": True}


# ---------- private files ----------
MIME_TYPES = {"jpg": "image/jpeg", "jpeg": "image/jpeg", "png": "image/png", "gif": "image/gif", "webp": "image/webp",
              "pdf": "application/pdf", "csv": "text/csv", "txt": "text/plain", "mp4": "video/mp4",
              "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"}
MAX_BYTES = 15 * 1024 * 1024


@api.post("/files")
async def upload_file(campaign_id: str = Form(...), file: UploadFile = File(...), p: dict = Depends(need("file"))):
    await get_one("campaigns", campaign_id, await _campaign_filter(p))
    data = await file.read()
    if len(data) > MAX_BYTES:
        raise HTTPException(413, "File is too large (15 MB limit)")
    ext = file.filename.rsplit(".", 1)[-1].lower() if "." in (file.filename or "") else ""
    if ext not in MIME_TYPES:
        raise HTTPException(415, "Allowed types: " + ", ".join(sorted(MIME_TYPES)))
    path = f"{APP_NAME}/{ENV}/{p['brand_id']}/{campaign_id}/{new_id()}.{ext}"
    try:
        result = await run_in_threadpool(put_object, path, data, MIME_TYPES[ext])
    except Exception as exc:
        logging.getLogger(__name__).error("upload failed: %s", exc)
        raise HTTPException(502, "File storage is unavailable right now, try again")
    rec = {"id": new_id(), "brand_id": p["brand_id"], "campaign_id": campaign_id,
           "agency_id": p["org_id"] if p["role"] == "coordinator" else None, "uploaded_by": p["user_id"],
           "storage_path": result["path"], "name": file.filename, "content_type": MIME_TYPES[ext],
           "size": len(data), "is_deleted": False, "created_at": now_iso()}
    await db.files.insert_one(rec.copy())
    return {k: rec[k] for k in ("id", "name", "size", "content_type")}


@api.get("/files/{fid}")
async def download_file(fid: str, p: dict = Depends(need("file"))):
    f = await get_one("files", fid, {**await scope(p), "is_deleted": False} if p["role"] != "coordinator"
                      else {"brand_id": p["brand_id"], "campaign_id": {"$in": await campaign_ids(p)}, "is_deleted": False})
    if p["role"] == "coordinator" and f["agency_id"] != p["org_id"]:
        shared = f["agency_id"] is None and await db.source_updates.find_one(
            {"campaign_id": f["campaign_id"], "released": True, "attachment_ids": fid}, {"id": 1})
        if not shared:
            raise HTTPException(404, "Not found")
    data, _ = await run_in_threadpool(get_object, f["storage_path"])
    return Response(content=data, media_type=f["content_type"],
                    headers={"Content-Disposition": f'attachment; filename="{f["name"].replace(chr(34), "")}"', "Cache-Control": "private, no-store"})


# ---------- conversation, alerts, audit ----------
class MessageIn(BaseModel):
    campaign_id: str
    agency_id: Optional[str] = None
    slot_id: Optional[str] = None
    body: str = Field(min_length=1, max_length=4000)


async def _thread(p: dict, campaign_id: str, agency_id: Optional[str]) -> dict:
    agency_id = p["org_id"] if p["role"] == "coordinator" else agency_id
    await get_one("campaigns", campaign_id, await _campaign_filter(p))
    a = await db.assignments.find_one({"brand_id": p["brand_id"], "campaign_id": campaign_id, "agency_id": agency_id}, {"_id": 0})
    if not a:
        raise HTTPException(404, "Conversation not found")
    return a


@api.get("/messages")
async def list_messages(campaign_id: str, agency_id: Optional[str] = None, slot_id: Optional[str] = None, p: dict = Depends(need("message"))):
    a = await _thread(p, campaign_id, agency_id)
    q = {"brand_id": p["brand_id"], "campaign_id": campaign_id, "agency_id": a["agency_id"]}
    if slot_id:
        q["slot_id"] = slot_id
    return await db.messages.find(q, {"_id": 0}).sort("created_at", 1).to_list(2000)


@api.post("/messages")
async def post_message(body: MessageIn, p: dict = Depends(need("message"))):
    a = await _thread(p, body.campaign_id, body.agency_id)
    slot = None
    if body.slot_id:
        slot = await get_one("slots", body.slot_id, {"campaign_id": body.campaign_id, "agency_id": a["agency_id"]})
    m = {"id": new_id(), "brand_id": p["brand_id"], "campaign_id": body.campaign_id, "agency_id": a["agency_id"],
         "slot_id": body.slot_id, "author_id": p["user_id"], "author_name": p.get("name"), "author_role": p["role"],
         "body": body.body.strip(), "created_at": now_iso()}
    await db.messages.insert_one(m.copy())
    to = await brand_side(p["brand_id"], body.campaign_id) if p["role"] == "coordinator" else await agency_side(a["agency_id"])
    link = f'/slots/{slot["id"]}' if slot else f'/campaigns/{body.campaign_id}?chat={a["agency_id"]}'
    await notify([u for u in to if u != p["user_id"]], f'New message from {p.get("name")}', m["body"][:240], link, brand_id=p["brand_id"])
    return m


@api.get("/alerts")
async def list_alerts(p: dict = Depends(principal)):
    rows = await db.alerts.find({"user_id": p["user_id"]}, {"_id": 0, "base_url": 0, "email_to": 0}).sort("created_at", -1).to_list(60)
    return {"unread": await db.alerts.count_documents({"user_id": p["user_id"], "read": False}), "alerts": rows}


@api.post("/alerts/read")
async def read_alerts(p: dict = Depends(principal)):
    await db.alerts.update_many({"user_id": p["user_id"], "read": False}, {"$set": {"read": True}})
    return {"ok": True}


@api.get("/audit")
async def list_audit(campaign_id: Optional[str] = None, entity_id: Optional[str] = None, limit: int = 200, p: dict = Depends(need("audit"))):
    q = {"brand_id": p["brand_id"]}
    if campaign_id:
        q["campaign_id"] = campaign_id
    if entity_id:
        q["entity_id"] = entity_id
    return await db.audit.find(q, {"_id": 0}).sort("at", -1).to_list(min(limit, 1000))


app.include_router(api)
app.include_router(workflow_router)
app.include_router(clerk_router)


@app.api_route("/health", methods=["GET", "HEAD"])
async def health():
    return Response(status_code=200)


# Single-service hosting: serve the built frontend from this app when the build is present.
BUILD_DIR = Path(os.environ.get("FRONTEND_BUILD_DIR") or (Path(__file__).resolve().parent.parent / "frontend" / "build"))
if (BUILD_DIR / "index.html").is_file():
    if (BUILD_DIR / "static").is_dir():
        app.mount("/static", StaticFiles(directory=BUILD_DIR / "static"), name="static")

    @app.get("/{spa_path:path}", include_in_schema=False)
    async def serve_frontend(spa_path: str):
        if spa_path.startswith("api/"):
            raise HTTPException(404, "Not found")
        asset = (BUILD_DIR / spa_path).resolve()
        if spa_path and BUILD_DIR.resolve() in asset.parents and asset.is_file():
            return FileResponse(asset)
        return FileResponse(BUILD_DIR / "index.html")

app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=os.environ.get('CORS_ORIGINS', '*').split(','),
    allow_methods=["*"],
    allow_headers=["*"],
)

logging.basicConfig(level=logging.INFO, format='%(asctime)s - %(name)s - %(levelname)s - %(message)s')


@app.on_event("startup")
async def start_background():
    app.state.tasks = [asyncio.create_task(ensure_indexes()), asyncio.create_task(outbox_worker())]


@app.on_event("shutdown")
async def shutdown_db_client():
    for t in app.state.tasks:
        t.cancel()
        with suppress(asyncio.CancelledError):
            await t
    client.close()
