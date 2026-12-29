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

## Architecture
- Backend `/app/backend`: `server.py` (identity, invitations, campaigns, sources, files, messages, alerts, audit),
  `workflow.py` (accounts, slots, drafts, decisions, publications, dashboard), `core.py` (db, principal, PERMS,
  scope/isolation, audit, notify, outbox), `clerk_auth.py`, `storage.py`, `emailer.py`, `email_guard.py`.
- Roles / permissions: owner (everything), reviewer (read + decide on assigned campaigns), coordinator (agency: propose
  accounts, submit drafts, report publications). Every query is filtered by `scope()`; coordinators are pinned to
  their own `agency_id` and assigned campaigns.
- Frontend `/app/frontend/src`: `App.js` (routes, invite accept), `components/Shell.jsx`, `components/bits.jsx`,
  `components/Conversation.jsx`, pages `Dashboard`, `Agencies`, `Campaigns` (+ CampaignDetail), `Accounts`,
  `SlotsPage` (Approvals + Publications), `SlotDetail`, `Workspace`, `Settings`.
- Collections: users, orgs, invitations, campaigns, assignments, slots, source_updates, accounts, drafts,
  publications, messages, alerts, audit, files.
- Slot statuses: awaiting_submission, in_review, changes_requested, approved,
  published_awaiting_verification, issue_raised, verified.

## Implemented (29 Dec 2026) — phase 1, core approval loop
- Clerk sign-in, invitation-only access, agency and reviewer invitations (email or private link, expiry, revoke).
- Campaigns with channel mix (including custom channels), IST deadlines, release window, proof requirements,
  reviewer assignment, agency assignment creating promised-post slots.
- Research/model updates with approved wording, model/run/checkpoint, metric/value/units, baseline, test conditions,
  hardware, reference link, chart attachments, earliest publication time, private notes (never sent to agencies),
  release to agencies.
- Creator accounts: proposal, authority declaration, private channels with agreed proof, duplicate detection within a
  campaign and a brand-only cross-agency repeat flag, brand decisions (approve / request replacement / reject),
  identity changes bumping identity_version and returning the account and affected drafts to review.
- Drafts: exact copy with thread parts, links, attachments, disclosure, planned time, bound to one account snapshot
  and one source version; versioning with full history; content decisions bound to the exact version.
- Publishing instructions release only when account and content approvals are both current.
- Publication evidence (live URL or private evidence files), duplicate-link and out-of-window flags, manual
  verification / more-proof / issue with reviewer flags. Verified counted once per slot.
- Private conversation per campaign/agency and per slot, in-app alerts and emailed alerts, full audit trail.
- Dashboard tiles that all open their filtered lists; responsive down to 390px.

### Tests run
- `/app/tests/e2e_core_loop.py` — full backend loop with three Clerk test users: all PASS
  (invite → accept → campaign → source release → account → draft v1 edits → v2 approve + account approve →
  publish → verify, plus duplicate_link / out_of_window flags, identity-change reapproval, and role 403s).
- Frontend review by the testing agent (iteration_1) + browser smoke of dashboard, approvals, slot detail,
  campaign form and mobile width.

## Backlog
P0 (phase 2, agreed with the user)
- CSV templates, import preview with row-level errors and duplicate checks (accounts, drafts, evidence).
- Permission-controlled CSV export of publications/reporting fields.
- Benchmark correction workflow: supersede a source version, pause affected slots, require reconfirmation.
- Owner management and ownership transfer in Settings (invite owner, email verification + acceptance,
  always at least one active owner).
- Campaign closure and removing a promised post from scope (recorded, not silent).
P1
- Post performance metrics on publications; search by creator/handle; niche filter; bulk decisions on approvals.
- Publication request-more-proof shown as its own workspace group; overdue for reported/issue slots.
- Restrict `GET /api/agencies` for reviewers to their assigned campaigns; tighten credentialed CORS origins.
P2
- Second brand workspace, richer audit diffs (old → new values), invitation email delivery status for owners.
