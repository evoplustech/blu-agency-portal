"""Membership claim check: an invited account reaches its dashboard with no link to paste."""
import json
import os
import urllib.error
import urllib.parse
import urllib.request

SK = os.environ["CLERK_SECRET_KEY"]
BASE = [l.split("=", 1)[1].strip().strip('"') for l in open("/app/frontend/.env") if l.startswith("REACT_APP_BACKEND_URL=")][0]
UA = {"User-Agent": "blubridge-tests", "Content-Type": "application/json"}
passed = failed = 0


def clerk(path, body=None, method=None):
    r = urllib.request.Request("https://api.clerk.com/v1" + path, None if body is None else json.dumps(body).encode(),
                               headers={"Authorization": "Bearer " + SK, **UA}, method=method)
    return json.load(urllib.request.urlopen(r))


def token_for(email):
    user = clerk("/users?" + urllib.parse.urlencode({"email_address": email}))[0]
    ses = clerk("/sessions", {"user_id": user["id"]})
    return clerk(f'/sessions/{ses["id"]}/tokens', {})["jwt"]


def call(tok, method, path, body=None, expect=200):
    global passed, failed
    r = urllib.request.Request(f"{BASE}/api{path}", None if body is None else json.dumps(body).encode(),
                               headers={"Authorization": "Bearer " + tok, **UA}, method=method)
    try:
        with urllib.request.urlopen(r) as res:
            code, data = res.status, json.load(res)
    except urllib.error.HTTPError as e:
        code, data = e.code, e.read().decode()[:160]
    ok = code == expect
    passed, failed = passed + ok, failed + (not ok)
    print(f'{"PASS" if ok else "FAIL"} {method} {path} -> {code} (expected {expect})', "" if ok else data)
    return data if isinstance(data, (dict, list)) else None


TARGET = "sceneshanky@gmail.com"
owner = token_for("flow5owner+clerk_test@example.com")
member = token_for(TARGET)

print("-- before: the account has no membership, so the portal blocks it")
me = call(member, "GET", "/me")
assert me["role"] is None, me
call(member, "GET", "/dashboard", expect=403)
assert call(member, "GET", "/invitations/waiting-for-me") == []

print("-- an administrator invites the account as a BluBridge reviewer")
inv = call(owner, "POST", "/invitations", {"kind": "reviewer", "email": TARGET})

print("-- the invited account sees it without any link, and claims it")
waiting = call(member, "GET", "/invitations/waiting-for-me")
assert [w["id"] for w in waiting] == [inv["id"]], waiting
call(member, "POST", "/invitations/claim", {"invitation_id": inv["id"]})

print("-- it now reaches its dashboard directly, on any browser or device")
me = call(member, "GET", "/me")
assert me["role"] == "reviewer", me
call(member, "GET", "/dashboard")
call(member, "GET", "/campaigns")
fresh = token_for(TARGET)  # a different browser / incognito window
assert call(fresh, "GET", "/me")["role"] == "reviewer"
call(fresh, "GET", "/dashboard")
assert call(member, "GET", "/invitations/waiting-for-me") == [], "no second invitation is ever asked for"

print("-- reviewer scope is unchanged, and nobody can claim someone else's invitation")
call(member, "GET", "/agencies")  # reviewers may read the agency list by design
inv2 = call(owner, "POST", "/invitations", {"kind": "reviewer", "email": "someone-else@example.com"})
stranger = token_for("bbintruder+clerk_test@example.com")
call(stranger, "POST", "/invitations/claim", {"invitation_id": inv2["id"]}, expect=404)
call(stranger, "GET", "/dashboard", expect=403)
call(owner, "POST", f'/invitations/{inv2["id"]}/revoke')

print(f"\n{passed} passed, {failed} failed")
