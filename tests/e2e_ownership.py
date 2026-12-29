"""Ownership management and transfer — isolated test accounts only.
Uses a throwaway owner (bbownertest) who transfers to bbnewowner, so the real
BluBridge owner and the main test owner are untouched.
"""
import json, os, sys, urllib.parse, urllib.request

sys.path.insert(0, "/app/tests")
exec(open("/app/tests/e2e_core_loop.py").read().split("# 1 invite agency")[0])

PASS = FAILED = 0
def check(label, cond, extra=""):
    global PASS, FAILED
    print(("PASS " if cond else "FAIL ") + label, extra if not cond else "")
    if cond: PASS += 1
    else: FAILED += 1

brand = org["id"]
a_u, A = token_for("bbownertest")      # temporary owner who will step down
b_u, B = token_for("bbnewowner")       # the incoming owner
c_u, C = token_for("bbintruder")       # must never be able to transfer
for t in (A, B, C):
    call(t, "GET", "/me")

db.invitations.delete_many({"kind": "owner", "email": {"$in": ["bbnewowner+clerk_test@example.com", "bbintruder+clerk_test@example.com"]}})
db.users.update_one({"user_id": a_u["id"]}, {"$set": {"role": "owner", "org_id": brand, "org_type": "brand", "brand_id": brand}})
db.users.update_one({"user_id": b_u["id"]}, {"$set": {"role": None, "org_id": None, "org_type": None, "brand_id": None}})
db.users.update_one({"user_id": c_u["id"]}, {"$set": {"role": None, "org_id": None, "org_type": None, "brand_id": None}})
before = {c: db[c].count_documents({}) for c in ("campaigns", "slots", "drafts", "publications", "accounts", "audit", "messages")}

print("\n-- only owners may initiate --")
check("stranger blocked", call(C, "POST", "/ownership/invitations", {"name": "X", "email": "x@example.com", "password": "Test-pass-12345!"}, expect=403) is not None)
check("coordinator blocked", call(CO, "POST", "/ownership/invitations", {"name": "X", "email": "x@example.com", "password": "Test-pass-12345!"}, expect=403) is not None)
check("reviewer blocked", call(REV, "POST", "/ownership/invitations", {"name": "X", "email": "x@example.com", "password": "Test-pass-12345!"}, expect=403) is not None)
check("owner list visible", call(A, "GET", "/ownership/invitations") is not None)

print("\n-- re-authentication is required --")
call(A, "POST", "/ownership/invitations", {"name": "Wrong", "email": "bbnewowner+clerk_test@example.com", "password": "not-my-password"}, expect=403)
call(A, "POST", "/ownership/invitations", {"name": "Wrong", "email": "bbnewowner+clerk_test@example.com"}, expect=403)
check("self-transfer refused", call(A, "POST", "/ownership/invitations", {"name": "Me", "email": "bbownertest+clerk_test@example.com", "password": "Test-pass-12345!"}, expect=422) is not None)

print("\n-- create the transfer invitation --")
inv = call(A, "POST", "/ownership/invitations", {"name": "New Owner", "email": "bbnewowner+clerk_test@example.com",
                                                 "password": "Test-pass-12345!", "expires_in_days": 7, "transfer": True})
tok = inv["link"].split("/invite/")[-1]
check("status pending", inv["status"] == "pending", inv)
check("marked as transfer", inv["transfer"] is True)
check("previous owner still owner", call(A, "GET", "/me")["role"] == "owner")
check("invitee has no access yet", call(B, "GET", "/me")["role"] is None)
check("invitee cannot read the team", call(B, "GET", "/team", expect=403) is not None)

print("\n-- wrong account cannot accept --")
check("intruder refused", call(C, "POST", "/ownership/accept", {"token": tok}, expect=403) is not None)
check("intruder still roleless", call(C, "GET", "/me")["role"] is None)
pend = call(B, "GET", "/ownership/pending-for-me")
check("invitee sees the pending invitation", pend and pend["id"] == inv["id"], pend)
check("intruder sees nothing pending", call(C, "GET", "/ownership/pending-for-me") in (None, "null", ""))

print("\n-- cancel and resend --")
cancelme = call(A, "POST", "/ownership/invitations", {"name": "Temp", "email": "bbintruder+clerk_test@example.com", "password": "Test-pass-12345!"})
call(A, "POST", f'/ownership/invitations/{cancelme["id"]}/cancel')
rows = {r["id"]: r for r in call(A, "GET", "/ownership/invitations")}
check("cancelled status shown", rows[cancelme["id"]]["status"] == "cancelled", rows[cancelme["id"]])
check("cancelled link cannot be used", call(C, "POST", "/ownership/accept", {"token": cancelme["link"].split("/invite/")[-1]}, expect=410) is not None)
re = call(A, "POST", f'/ownership/invitations/{inv["id"]}/resend')
newtok = re["link"].split("/invite/")[-1]
check("resend issues a different link", newtok != tok)
check("old link is dead after resend", call(B, "POST", "/ownership/accept", {"token": tok}, expect=404) is not None)

print("\n-- expiry cannot be used --")
expired = call(A, "POST", "/ownership/invitations", {"name": "Late", "email": "bbintruder+clerk_test@example.com", "password": "Test-pass-12345!"})
db.invitations.update_one({"id": expired["id"]}, {"$set": {"expires_at": "2020-01-01T00:00:00+00:00"}})
check("expired link refused", call(C, "POST", "/ownership/accept", {"token": expired["link"].split("/invite/")[-1]}, expect=410) is not None)
check("expired status shown", [r for r in call(A, "GET", "/ownership/invitations") if r["id"] == expired["id"]][0]["status"] == "expired")

print("\n-- accept the transfer --")
res = call(B, "POST", "/ownership/accept", {"token": newtok})
check("accepted", res and res["role"] == "owner", res)
newme = call(B, "GET", "/me")
check("new owner has owner role", newme["role"] == "owner", newme)
for perm in ("team", "audit", "invite", "campaign:write", "source:write", "account:decide", "draft:decide", "publication:decide", "export", "scope"):
    check(f"new owner can {perm}", perm in newme["permissions"])
check("new owner reads the team", call(B, "GET", "/team") is not None)
check("new owner reads the audit trail", call(B, "GET", "/audit?limit=5") is not None)
check("new owner reads agencies", call(B, "GET", "/agencies") is not None)
check("new owner reads campaigns", call(B, "GET", "/campaigns") is not None)
check("new owner reads accounts", call(B, "GET", "/accounts") is not None)
check("new owner reads approvals", call(B, "GET", "/slots") is not None)
check("new owner reads the dashboard", call(B, "GET", "/dashboard") is not None)
check("new owner sees ownership settings", call(B, "GET", "/ownership/invitations") is not None)

print("\n-- previous owner stepped down, nobody is locked out --")
a_me = call(A, "GET", "/me")
check("previous owner is now reviewer", a_me["role"] == "reviewer", a_me)
check("previous owner cannot transfer", call(A, "POST", "/ownership/invitations", {"name": "X", "email": "x@example.com", "password": "Test-pass-12345!"}, expect=403) is not None)
check("previous owner cannot read the team", call(A, "GET", "/team", expect=403) is not None)
check("previous owner keeps portal access", call(A, "GET", "/slots") is not None)
check("brand still has owners", db.users.count_documents({"brand_id": brand, "org_type": "brand", "role": "owner"}) >= 1)
check("original owner untouched", call(OWNER, "GET", "/me")["role"] == "owner")
check("reviewer untouched", call(REV, "GET", "/me")["role"] == "reviewer")
check("coordinator untouched", call(CO, "GET", "/me")["role"] == "coordinator")

print("\n-- single use and audit --")
check("accepted link cannot be reused", call(B, "POST", "/ownership/accept", {"token": newtok}, expect=410) is not None)
acts = {a["action"] for a in call(B, "GET", "/audit?limit=200")}
for a in ("ownership.transfer_initiated", "ownership.accepted", "ownership.transferred", "ownership.invitation_cancelled", "ownership.invitation_resent"):
    check(f"audit has {a}", a in acts)

print("\n-- nothing else was disturbed --")
after = {c: db[c].count_documents({}) for c in before}
for c in ("campaigns", "slots", "drafts", "publications", "accounts", "messages"):
    check(f"{c} unchanged", before[c] == after[c], f"{before[c]} -> {after[c]}")
check("audit only grew", after["audit"] >= before["audit"])

print("\n-- future transfers need no code change: hand it back --")
back = call(B, "POST", "/ownership/invitations", {"name": "Temp Owner", "email": "bbownertest+clerk_test@example.com", "password": "Test-pass-12345!", "transfer": True})
r2 = call(A, "POST", "/ownership/accept", {"token": back["link"].split("/invite/")[-1]})
check("second transfer works", r2 and r2["role"] == "owner", r2)
check("first transferee stepped down", call(B, "GET", "/me")["role"] == "reviewer")

print(f"\n{PASS} passed, {FAILED} failed")
sys.exit(1 if FAILED else 0)
