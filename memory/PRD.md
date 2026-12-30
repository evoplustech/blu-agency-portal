# BluBridge — Agency Publishing and Approval Portal (PRD)

## Problem statement (user's brief, condensed)
A private, responsive portal where BluBridge invites an agency lead, shares a research/model update,
reviews the proposed public creator accounts and the exact posts, then verifies publication on the
creators' external channels — without any individual creator logging in.

Standing rules from the user:
- Account approval and content approval are separate; both must be current before publishing instructions release.
- Any change to approved content, or to an account's identity, triggers reapproval; versions and history are preserved.
- Agencies manage many publishing accounts with no creator logins and no social passwords.
- Any platform and custom channels, with no mandatory third-party API.
- Only the brand approves content and verifies proof; a reported URL is never auto-verified.
- Pricing optional and disabled by default; agency margins and creator rates never exposed.
- Strict brand/agency isolation enforced in the backend; persistent storage; every button, form, filter and count functional.

## Decisions
- Sign-in: Emergent-managed Clerk, email + password and Google.
- Alerts: in-app bell plus Emergent-managed email (outbox worker with independent retries).
- Files: Emergent Object Storage, every download permission-checked server-side.
- First owner: `ADMIN_EMAIL` in `backend/.env` (vijayank@evoplus.in), not hardcoded in code.
- Default timezone IST (Asia/Kolkata); all stored times are UTC.
- Brand look: navy #04123A, sand #E8E4DC, ivory #FFFDF7 surfaces, 'DM Sans' globally, official BluBridge SVG logo.

## Standing rules (must survive every future change)
- `backend/server.py` MUST always keep this route, registered before the SPA catch-all:
  `@app.api_route("/health", methods=["GET", "HEAD"])` returning `Response(status_code=200)`.
  It is the deployment health check; never remove or rename it.

## Architecture
- Backend `/app/backend`: `server.py` (identity, invitations, campaigns, sources, files, messages, alerts, audit),
  `workflow.py` (accounts, slots, drafts, decisions, publications, dashboard), `core.py` (db, principal, PERMS,
  scope/isolation, get_one, audit, notify, outbox), `clerk_auth.py`, `storage.py`, `emailer.py`, `email_guard.py`.
- Roles: owner (everything), reviewer (read + decide on assigned campaigns), coordinator (agency: propose accounts,
  submit drafts, report publications). Every query is filtered by `scope()`.
- Frontend `/app/frontend/src`: `App.js` (routes, login page, invite accept), `components/Shell.jsx`, `bits.jsx`,
  `Conversation.jsx`, pages `Dashboard`, `Agencies`, `Campaigns` (+ CampaignDetail), `Accounts`, `SlotsPage`
  (Approvals + Publications), `SlotDetail`, `Workspace`, `Settings`.
- Database: MongoDB Atlas cluster0.fjxsqfa.mongodb.net, database `agency_db` (from MONGO_URL/DB_NAME, switched 30 Dec 2026;
  the earlier local `test_database` still holds the phase-1 working records and is no longer read by the app).
- Collections: users, orgs, invitations, campaigns, assignments, slots, source_updates, accounts, drafts,
  publications, messages, alerts, audit, files.
- Slot statuses: awaiting_submission, in_review, changes_requested, approved,
  published_awaiting_verification, issue_raised, verified.

## Implemented
### 29 Dec 2026 — phase 1, core approval loop
- Clerk sign-in, invitation-only access, agency and reviewer invitations (link/email, expiry, revoke).
- Campaigns with channel mix and custom channels, IST deadlines, release window, proof requirements,
  reviewer and agency assignment creating promised-post slots.
- Research/model updates with approved wording, model/run/checkpoint, metric/value/units, baseline, conditions,
  hardware, reference link, chart attachments, earliest publication time, private notes, release to agencies.
- Creator accounts with authority declaration, private channels, duplicate detection, brand decisions and
  identity-version reapproval.
- Drafts bound to one account snapshot and one source version, versioning with history, content decisions.
- Publishing instructions released only when account and content approvals are both current.
- Publication evidence with duplicate-link and out-of-window flags; manual verification only.
- Private conversations, in-app + email alerts, full audit trail, dashboard tiles that open filtered lists.

### 29 Dec 2026 — branding
- Login page rebuilt (navy panel, logo, network illustration, ivory card), DM Sans globally, brand palette
  applied across sidebar, pages, tables, chips and buttons; full-width page layout.

### 29 Dec 2026 — bug fixes from review iterations 1 and 2
- Research update is now OPTIONAL on a draft (a campaign without one previously blocked all submission).
- Explicit per-row actions: "Submit draft" / "Revise draft" / "Report publication" on campaign detail and workspace.
- Draft may be submitted with the link only (no copy), or copy only.
- Agency workspace now shows an "With BluBridge for review" group, so submitted posts stay visible.
- A second draft can no longer replace a version already in review (409 + button hidden).
- `get_one()` no longer lets a scoped id filter override the requested id — a wrong or unauthorised
  campaign/slot URL returned another record; it now 404s and the UI shows "Not available".
- Approval dialog bound to the version opened; react-query cache cleared when the signed-in user changes.

### Tests
- `/app/tests/e2e_core_loop.py` — full backend loop with three Clerk test users: PASS.
- testing_agent iterations 1 and 2 (`/app/.emergent/testing/reports/iteration_*/run-report.json`).

## Backlog
P0 (phase 2, agreed)
- CSV templates, import preview with row-level errors and duplicate checks (accounts, drafts, evidence).
- Benchmark correction workflow: supersede a source version, pause affected slots, require reconfirmation.
- Campaign closure and removing a promised post from scope.
P1 (from review, not yet done)
- Bind a slot to its approved account so a draft cannot be submitted against a pending/unrelated account.
- Keep an unresolved published issue when a corrected draft is submitted; block verifying a duplicate live link.
- Reviewer-visible publish-deadline flag; keep video query params in the duplicate-link key.
- Allow coordinators to attach a released research chart; custom channel names that start with a built-in platform.
- Toast + close for campaign create/edit, research release and conversation send.
P2
- Second brand workspace, richer audit diffs, invitation delivery status.
