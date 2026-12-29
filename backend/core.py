"""Shared foundation: database, principal, permissions, scoping, audit and alerts."""
import asyncio
import contextvars
import hashlib
import logging
import os
import uuid
from datetime import datetime, timedelta, timezone
from html import escape
from pathlib import Path

import requests
from dotenv import load_dotenv
from fastapi import Depends, HTTPException
from motor.motor_asyncio import AsyncIOMotorClient
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError
from starlette.concurrency import run_in_threadpool

load_dotenv(Path(__file__).parent / ".env")

from clerk_auth import require_user  # noqa: E402
from emailer import EMAIL_FROM_NAME, send_email  # noqa: E402

logger = logging.getLogger("blubridge")
client = AsyncIOMotorClient(os.environ["MONGO_URL"])
db = client[os.environ["DB_NAME"]]

ENV = "live" if os.environ.get("CLERK_PUBLISHABLE_KEY", "").startswith("pk_live_") else "preview"
IN_ENV = {"env": {"$in": [ENV, None]}}
base_url = contextvars.ContextVar("base_url", default="")

ROLES = ["owner", "reviewer", "coordinator"]
_BRAND_REVIEW = {"read", "message", "file", "account:decide", "draft:decide", "publication:decide", "export"}
PERMS = {
    "owner": _BRAND_REVIEW | {"invite", "team", "campaign:write", "source:write", "scope", "audit"},
    "reviewer": _BRAND_REVIEW,
    "coordinator": {"read", "message", "file", "account:write", "draft:submit", "publication:report", "export"},
}
SLOT_STATUSES = ["awaiting_submission", "in_review", "changes_requested", "approved",
                 "published_awaiting_verification", "issue_raised", "verified"]


def now() -> datetime:
    return datetime.now(timezone.utc)


def now_iso() -> str:
    return now().isoformat()


def new_id() -> str:
    return str(uuid.uuid4())


def to_utc(value: str | None, field: str = "time") -> str | None:
    """Normalise an ISO time that carries an offset to UTC; reject naive times."""
    if not value:
        return None
    try:
        dt = datetime.fromisoformat(value.strip().replace("Z", "+00:00"))
    except ValueError:
        raise HTTPException(422, f"{field}: not a valid ISO date-time")
    if dt.tzinfo is None:
        raise HTTPException(422, f"{field}: include a UTC offset, e.g. +05:30")
    return dt.astimezone(timezone.utc).isoformat()


def sha(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def clerk_profile(user_id: str) -> dict:
    return _clerk_profile(user_id)


def _clerk_profile(user_id: str) -> dict:
    r = requests.get(f"https://api.clerk.com/v1/users/{user_id}", timeout=10,
                     headers={"Authorization": f"Bearer {os.environ['CLERK_SECRET_KEY']}", "User-Agent": "emergent-app"})
    r.raise_for_status()
    u = r.json()
    verified = [e["email_address"].lower() for e in u.get("email_addresses", [])
                if (e.get("verification") or {}).get("status") == "verified"]
    primary = next((e["email_address"].lower() for e in u.get("email_addresses", [])
                    if e["id"] == u.get("primary_email_address_id")), None)
    email = primary if primary in verified else (verified[0] if verified else None)
    name = " ".join(x for x in [u.get("first_name"), u.get("last_name")] if x) or (email or "User").split("@")[0]
    return {"email": email, "verified": verified, "name": name}


def _clerk_headers() -> dict:
    return {"Authorization": f"Bearer {os.environ['CLERK_SECRET_KEY']}", "User-Agent": "emergent-app"}


def clerk_has_password(user_id: str) -> bool:
    r = requests.get(f"https://api.clerk.com/v1/users/{user_id}", timeout=10, headers=_clerk_headers())
    r.raise_for_status()
    return bool(r.json().get("password_enabled"))


def clerk_verify_password(user_id: str, password: str) -> bool:
    r = requests.post(f"https://api.clerk.com/v1/users/{user_id}/verify_password", timeout=10,
                      headers=_clerk_headers(), json={"password": password})
    if r.status_code in (400, 401, 404, 422):
        return False
    r.raise_for_status()
    return True


def clerk_revoke_sessions(user_id: str) -> int:
    """Sign a user out everywhere, so no older session keeps elevated access."""
    r = requests.get("https://api.clerk.com/v1/sessions", timeout=10, headers=_clerk_headers(),
                     params={"user_id": user_id, "status": "active", "limit": 100})
    r.raise_for_status()
    rows = r.json()
    rows = rows.get("data", rows) if isinstance(rows, dict) else rows
    revoked = 0
    for s in rows:
        rr = requests.post(f'https://api.clerk.com/v1/sessions/{s["id"]}/revoke', timeout=10, headers=_clerk_headers())
        revoked += 1 if rr.ok else 0
    return revoked


async def brand_org() -> dict:
    return await db.orgs.find_one_and_update(
        {"type": "brand", "slug": "blubridge"},
        {"$setOnInsert": {"id": new_id(), "type": "brand", "slug": "blubridge", "name": "BluBridge", "created_at": now_iso()}},
        upsert=True, projection={"_id": 0}, return_document=ReturnDocument.AFTER)


async def principal(user: dict = Depends(require_user)) -> dict:
    """The caller, re-read from the database on every request."""
    uid = user["user_id"]
    m = await db.users.find_one({"user_id": uid}, {"_id": 0})
    if m is None or not m.get("email"):
        prof = await run_in_threadpool(_clerk_profile, uid)
        doc = {"user_id": uid, "email": prof["email"], "name": prof["name"], "role": None, "org_id": None,
               "org_type": None, "brand_id": None, "env": ENV, "created_at": now_iso()}
        admins = {e.strip().lower() for e in os.environ.get("ADMIN_EMAIL", "").split(",") if e.strip()}
        if admins & set(prof["verified"]):
            org = await brand_org()
            doc.update(role="owner", org_id=org["id"], org_type="brand", brand_id=org["id"])
        try:
            if m is None:
                await db.users.insert_one(doc.copy())
            else:
                await db.users.update_one({"user_id": uid}, {"$set": {"email": prof["email"], "name": prof["name"]}})
        except DuplicateKeyError:
            pass
        m = await db.users.find_one({"user_id": uid}, {"_id": 0})
    if m.get("env") != ENV:
        await db.users.update_one({"user_id": uid}, {"$set": {"env": ENV}})
    if m.get("role") not in ROLES:
        m["role"] = None
    return m


def need(action: str):
    async def check(p: dict = Depends(principal)) -> dict:
        if action not in PERMS.get(p.get("role"), ()):
            raise HTTPException(403, "Not allowed")
        return p
    return check


async def campaign_ids(p: dict) -> list[str] | None:
    """Campaigns the caller may see; None means every campaign of their brand."""
    if p["role"] == "owner":
        return None
    if p["role"] == "reviewer":
        rows = await db.campaigns.find({"brand_id": p["brand_id"], "reviewer_ids": p["user_id"]}, {"id": 1}).to_list(2000)
        return [r["id"] for r in rows]
    rows = await db.assignments.find({"brand_id": p["brand_id"], "agency_id": p["org_id"]}, {"campaign_id": 1}).to_list(2000)
    return [r["campaign_id"] for r in rows]


async def scope(p: dict, field: str = "campaign_id") -> dict:
    """Mandatory filter for every collection that carries brand_id / agency_id / campaign_id."""
    f = {"brand_id": p["brand_id"]}
    if p["role"] == "coordinator" and field == "campaign_id":
        f["agency_id"] = p["org_id"]
    cids = await campaign_ids(p)
    if cids is not None:
        f[field] = {"$in": cids}
    return f


async def get_one(coll: str, _id: str, flt: dict) -> dict:
    # The filter may itself carry an "id" restriction (scoped campaign ids): keep both.
    q = {**flt, "id": _id}
    if isinstance(flt.get("id"), dict):
        q = {k: v for k, v in flt.items() if k != "id"} | {"$and": [{"id": _id}, {"id": flt["id"]}]}
    doc = await db[coll].find_one(q, {"_id": 0})
    if not doc:
        raise HTTPException(404, "Not found")
    return doc


async def audit(p: dict, action: str, entity: str, entity_id: str, detail: str = "", campaign_id=None, agency_id=None):
    await db.audit.insert_one({"id": new_id(), "brand_id": p["brand_id"], "campaign_id": campaign_id, "agency_id": agency_id,
                               "actor_id": p["user_id"], "actor_name": p.get("name"), "actor_role": p["role"],
                               "action": action, "entity": entity, "entity_id": entity_id, "detail": detail, "at": now_iso()})


async def notify(user_ids, title: str, body: str, link: str = "/", email_to: str | None = None, brand_id=None):
    """Alerts are stored after the state change; the outbox worker emails them separately."""
    rows = [{"id": new_id(), "user_id": uid, "email_to": None, "brand_id": brand_id, "title": title, "body": body,
             "link": link, "base_url": base_url.get(), "read": False, "created_at": now_iso(),
             "email_status": "pending", "email_attempts": 0, "next_attempt_at": now_iso()} for uid in set(user_ids)]
    if email_to:
        rows.append({
            "id": new_id(), "user_id": None, "email_to": email_to, "brand_id": brand_id, "title": title, "body": body,
            "link": link, "base_url": base_url.get(), "read": True, "created_at": now_iso(),
            "email_status": "pending", "email_attempts": 0, "next_attempt_at": now_iso()})
    if rows:
        await db.alerts.insert_many(rows)


async def brand_side(brand_id: str, campaign_id: str | None = None) -> list[str]:
    q = {"brand_id": brand_id, "org_type": "brand", "role": "owner", **IN_ENV}
    ids = [u["user_id"] for u in await db.users.find(q, {"user_id": 1}).to_list(200)]
    if campaign_id:
        c = await db.campaigns.find_one({"id": campaign_id}, {"reviewer_ids": 1}) or {}
        ids += c.get("reviewer_ids", [])
    return ids


async def agency_side(agency_id: str) -> list[str]:
    rows = await db.users.find({"org_id": agency_id, "role": "coordinator", **IN_ENV}, {"user_id": 1}).to_list(200)
    return [u["user_id"] for u in rows]


def _email_html(a: dict) -> str:
    link = f'{a["base_url"]}{a["link"]}' if a.get("base_url", "").startswith("https://") else ""
    button = (f'<p><a href="{escape(link, quote=True)}" style="display:inline-block;padding:10px 18px;background:#1E40AF;'
              f'color:#ffffff;text-decoration:none;border-radius:6px">Open in {escape(EMAIL_FROM_NAME)}</a></p>') if link else ""
    return ('<table role="presentation" width="100%"><tr><td style="padding:24px;font-family:Arial,sans-serif;color:#0F172A">'
            f'<h2 style="margin:0 0 12px">{escape(a["title"])}</h2><p style="line-height:1.5">{escape(a["body"])}</p>{button}'
            f'<p style="font-size:12px;color:#64748B">Sent by {escape(EMAIL_FROM_NAME)} Agency Portal. '
            'We never ask for passwords or social account credentials by email.</p></td></tr></table>')


async def outbox_worker():
    """Email delivery with independent retries; a failed email never undoes a saved change."""
    while True:
        try:
            due = await db.alerts.find({"email_status": {"$in": ["pending", "failed"]}, "email_attempts": {"$lt": 6},
                                        "next_attempt_at": {"$lte": now_iso()}}, {"_id": 0}).sort("created_at", 1).to_list(2)
            for a in due:
                to = a.get("email_to")
                if not to:
                    u = await db.users.find_one({"user_id": a["user_id"]}, {"email": 1}) or {}
                    to = u.get("email")
                upd = {"email_attempts": a["email_attempts"] + 1}
                try:
                    if not to:
                        upd["email_status"] = "skipped"
                    else:
                        await send_email(to=[to], subject=f'{EMAIL_FROM_NAME}: {a["title"]}', html=_email_html(a),
                                         idempotency_key=f'alert-{a["id"]}')
                        upd["email_status"] = "sent"
                        if a.get("email_to"):
                            upd["link"] = "/"  # drop the private invite link once delivered
                except Exception as exc:
                    upd.update(email_status="failed", email_error=str(getattr(exc, "detail", exc))[:200],
                               next_attempt_at=(now() + timedelta(minutes=2 * 2 ** a["email_attempts"])).isoformat())
                await db.alerts.update_one({"id": a["id"]}, {"$set": upd})
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.error("outbox: %s", exc)
        await asyncio.sleep(30)
