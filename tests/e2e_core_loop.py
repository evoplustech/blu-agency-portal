import json, os, sys, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone

BASE = "https://blu-agency-portal--5e77ur81.preview.emergentagent.com/api"

def _dev_secret(name="CLERK_SECRET_KEY"):
    if os.environ.get(name): return os.environ[name]
    for line in open("/app/backend/.env"):
        if line.startswith(name + "="): return line.split("=", 1)[1].strip().strip('"')
    raise SystemExit("no key")
SK = _dev_secret()

def bapi(path, body=None):
    req = urllib.request.Request("https://api.clerk.com/v1" + path, None if body is None else json.dumps(body).encode(),
        headers={"Authorization": "Bearer " + SK, "Content-Type": "application/json", "User-Agent": "emergent-test"})
    return json.load(urllib.request.urlopen(req))

def test_user(name):
    email = f"{name}+clerk_test@example.com"
    found = bapi("/users?" + urllib.parse.urlencode({"email_address": email}))
    return found[0] if found else bapi("/users", {"email_address": [email], "password": "Test-pass-12345!", "skip_password_checks": True})

def token_for(name):
    u = test_user(name)
    s = bapi("/sessions", {"user_id": u["id"]})
    return u, bapi(f"/sessions/{s['id']}/tokens", {"expires_in_seconds": 1800})["jwt"]

def call(tok, method, path, body=None, expect=200):
    req = urllib.request.Request(BASE + path, None if body is None else json.dumps(body).encode(), method=method,
        headers={"Authorization": "Bearer " + tok, "Content-Type": "application/json", "User-Agent": "emergent-test"})
    try:
        r = urllib.request.urlopen(req)
        data = json.load(r) if r.status != 204 else None
        code = r.status
    except urllib.error.HTTPError as e:
        code, data = e.code, e.read().decode()[:300]
    ok = "PASS" if code == expect else "FAIL"
    print(f"{ok} {method} {path} -> {code} (expected {expect})")
    if ok == "FAIL": print("   ", data)
    return data if code == expect else None

iso = lambda d: d.astimezone(timezone.utc).isoformat()
now = datetime.now(timezone.utc)

owner_u, OWNER = token_for("bbowner")
rev_u, REV = token_for("bbreviewer")
co_u, CO = token_for("bbcoord")
print("users ready")

# bootstrap owner role in db
import pymongo
envv = lambda k: [l.split("=",1)[1].strip().strip('"') for l in open("/app/backend/.env") if l.startswith(k + "=")][0]
cli = pymongo.MongoClient(envv("MONGO_URL"))
dbn = envv("DB_NAME")
db = cli[dbn]
call(OWNER, "GET", "/me")  # creates user docs
call(REV, "GET", "/me")
call(CO, "GET", "/me")
org = db.orgs.find_one({"type": "brand", "slug": "blubridge"})
if not org:
    import uuid
    org = {"id": str(uuid.uuid4()), "type": "brand", "slug": "blubridge", "name": "BluBridge", "created_at": iso(now)}
    db.orgs.insert_one(dict(org))
db.users.update_one({"user_id": owner_u["id"]}, {"$set": {"role": "owner", "org_id": org["id"], "org_type": "brand", "brand_id": org["id"]}})
me = call(OWNER, "GET", "/me")
print("owner role:", me["role"])

# 1 invite agency
inv = call(OWNER, "POST", "/invitations", {"kind": "agency", "agency_name": "Northlight Media", "email": "bbcoord+clerk_test@example.com"})
token = inv["link"].split("/invite/")[-1]
call(CO, "POST", "/invitations/accept", {"token": token})
print("coordinator:", call(CO, "GET", "/me")["role"])

# reviewer invite
inv2 = call(OWNER, "POST", "/invitations", {"kind": "reviewer", "email": "bbreviewer+clerk_test@example.com"})
call(REV, "POST", "/invitations/accept", {"token": inv2["link"].split("/invite/")[-1]})

agencies = call(OWNER, "GET", "/agencies")
aid = agencies[0]["id"]

# 2 campaign + assignment
camp = call(OWNER, "POST", "/campaigns", {
    "title": "Checkpoint 42 benchmark story", "audience": "AI builders in India",
    "channel_mix": ["X", "LinkedIn"], "timezone": "Asia/Kolkata",
    "release_start": iso(now - timedelta(hours=1)), "release_end": iso(now + timedelta(days=10)),
    "draft_deadline": iso(now + timedelta(days=2)), "publish_deadline": iso(now + timedelta(days=5)),
    "proof_requirements": "Live link, or screenshot for private channels",
    "reviewer_ids": [rev_u["id"]], "assignments": [{"agency_id": aid, "promised_posts": 2}]})
cid = camp["id"]

# 3 source update
src = call(OWNER, "POST", f"/campaigns/{cid}/sources", {
    "title": "Checkpoint 42 throughput", "approved_wording": "Our model reached 42 tokens/s on the internal suite.",
    "model": "blu-1", "run_id": "r-42", "checkpoint": "day 42", "metric": "throughput", "value": "42", "units": "tokens/s",
    "baseline": "31 tokens/s", "test_conditions": "batch 8, fp16", "hardware": "8xH100",
    "earliest_publish_at": iso(now - timedelta(minutes=30)), "private_notes": "day 60 run is far better", "released": True})
sid = src["id"]

# coordinator must not see private notes
cc = call(CO, "GET", f"/campaigns/{cid}")
print("PASS private notes hidden" if "private_notes" not in cc["sources"][0] else "FAIL private notes leaked")

# 4 account proposal
acc = call(CO, "POST", "/accounts", {"campaign_id": cid, "platform": "X", "public_name": "Asha Rao",
    "handle": "@asharao", "profile_url": "https://x.com/asharao", "niche": "AI", "language": "English",
    "audience_country": "IN", "followers": 42000, "authority_declared": True, "authority_note": "Managed since 2024"})
accid = acc["id"]
call(CO, "POST", f"/accounts/{accid}/decision", {"decision": "approve", "identity_version": 1}, expect=403)

slots = call(CO, "GET", f"/slots?campaign_id={cid}")
slot = slots[0]["id"]

# 5 draft submit
d = call(CO, "POST", f"/slots/{slot}/drafts", {"account_id": accid, "source_update_id": sid, "destination": "Main feed",
    "format": "post", "parts": ["Checkpoint 42 hit 42 tokens/s, up from 31."], "links": ["https://blubridge.ai/bench"],
    "disclosure": "Paid partnership with BluBridge", "scheduled_at": iso(now + timedelta(days=1))})

# coordinator cannot decide own draft
call(CO, "POST", f"/drafts/{d['id']}/decision", {"decision": "approve"}, expect=403)
# publishing before approval
call(CO, "POST", f"/slots/{slot}/publication", {"approved_version": 1, "live_url": "https://x.com/asharao/status/1",
    "published_at": iso(now)}, expect=409)

# 6 request edits, then approve v2
call(REV, "POST", f"/drafts/{d['id']}/decision", {"decision": "request_edits", "reason": "Add the baseline number."})
d2 = call(CO, "POST", f"/slots/{slot}/drafts", {"account_id": accid, "source_update_id": sid, "destination": "Main feed",
    "format": "post", "parts": ["Checkpoint 42 hit 42 tokens/s, up from a 31 tokens/s baseline."],
    "links": [], "disclosure": "Paid partnership with BluBridge", "scheduled_at": iso(now + timedelta(days=1))})
call(REV, "POST", f"/drafts/{d2['id']}/decision", {"decision": "approve", "approve_account": True, "account_identity_version": 1})
s1 = call(CO, "GET", f"/slots/{slot}")
print("slot status after both approvals:", s1["slot"]["status"])

# 7 publish + duplicate link check
pub = call(CO, "POST", f"/slots/{slot}/publication", {"approved_version": 2,
    "live_url": "https://x.com/asharao/status/1234", "published_at": iso(now), "evidence_note": "Posted on schedule"})
print("flags:", pub["flags"])
# coordinator cannot verify
call(CO, "POST", f"/publications/{pub['id']}/decision", {"decision": "verify"}, expect=403)
call(REV, "POST", f"/publications/{pub['id']}/decision", {"decision": "verify"})
s2 = call(OWNER, "GET", f"/slots/{slot}")
print("final slot status:", s2["slot"]["status"])

# 8 duplicate link on second slot
slot2 = slots[1]["id"]
d3 = call(CO, "POST", f"/slots/{slot2}/drafts", {"account_id": accid, "source_update_id": sid, "destination": "Main feed",
    "format": "post", "parts": ["Second angle on checkpoint 42."], "disclosure": "Ad", "scheduled_at": iso(now + timedelta(days=1))})
call(REV, "POST", f"/drafts/{d3['id']}/decision", {"decision": "approve"})
pub2 = call(CO, "POST", f"/slots/{slot2}/publication", {"approved_version": 1,
    "live_url": "https://x.com/asharao/status/1234", "published_at": iso(now - timedelta(days=40))})
print("duplicate/out-of-window flags:", pub2["flags"])

# 9 identity change invalidates approval
call(CO, "PATCH", f"/accounts/{accid}", {"campaign_id": cid, "platform": "X", "public_name": "Asha Rao",
    "handle": "@asha_rao_ai", "profile_url": "https://x.com/asha_rao_ai", "authority_declared": True})
s3 = call(OWNER, "GET", f"/slots/{slot2}")
print("slot2 after identity change:", s3["slot"]["status"], "account:", s3["account"]["status"])

# 10 dashboard counts
print("dashboard:", json.dumps(call(OWNER, "GET", "/dashboard")))
print("coordinator dashboard:", json.dumps(call(CO, "GET", "/dashboard")))
call(CO, "GET", "/agencies", expect=403)
call(CO, "GET", "/audit", expect=403)
call(REV, "GET", "/invitations", expect=403)
