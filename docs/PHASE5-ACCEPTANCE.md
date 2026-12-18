# Phase 5 acceptance criteria

Automated: `tests/integration/phase5.test.ts` (reports, 7 tests), `tests/integration/phase5-integrations.test.ts`
(API keys, webhooks, email, two-factor: 18 tests, real PostgreSQL and a real SMTP server), `tests/unit/totp.test.ts`
(RFC 6238 test vectors), and the Phase 5 steps of `tests/smoke/smoke.ts` (real browser, real SMTP and webhook
receivers, the app's own background sender). Backups: see `docs/BACKUP-RESTORE.md` > How this was tested.
Full run before hand-over: 163 tests passed (1 opt-in S3 test skipped), 54/54 smoke steps passed, `next build` clean.

| # | Criterion | Evidence |
|---|---|---|
| A41 | Reports: maintenance cost and downtime, work orders, PPM compliance, asset condition, end of life, warranty expiry, cost of ownership, disposals, missing information. Each has the filters that apply to it (date range, location, category, work type, status, condition, criticality, class, search), sortable columns, totals (only when one currency), Excel and CSV export with the filters listed, and a link from every row to the asset (on the right tab) or work order. Location scope and permissions apply; exports are audited | integration A41; smoke "reports index … Excel export" |
| A42 | API keys: created by users with `integrations:create`, shown once, stored as SHA-256 only; act as their creator with that person's current permissions and sites; read-only by default (writes get 403); optional expiry; revoked, expired or deactivated-owner keys get 401; the database refuses deleting a key, changing its hash/owner/access, or un-revoking it; create and revoke are audited | integration A42; smoke "read-only API key" |
| A43 | Webhooks (`integrations:manage`): chosen events from asset, work order, replacement and disposal changes are queued in the same transaction as the change (a rolled-back change sends nothing); POSTed with `x-portal-signature: t=…,v1=HMAC-SHA256(secret, t.body)`; retried after 1 min, 5 min, 30 min, 2 h, 12 h, 24 h then given up, with manual retry; paused after 50 failures in a row; https only and no private, loopback or link-local addresses (incl. IPv4-mapped IPv6) unless explicitly allowed; secret encrypted with `APP_SECRET`, shown once, rotatable; delivery log per webhook | integration A43; smoke "webhook receives a signed test event and an asset change" |
| A44 | Email over SMTP: invitations and admin reset links are emailed when the user has an address; in-app notifications are copied by email unless the user turns that off; self-service "Forgot your password?" gives the same answer whether or not the account exists, sends at most 3 links per account per hour, and the link works once for 2 hours. Sending is queued and retried (1, 5, 30, 120 min); nothing is queued without SMTP settings | integration A44; smoke "forgotten password" |
| A45 | Optional two-factor sign-in (any authenticator app): QR code and manual key, turned on only after a correct code, 10 one-time recovery codes; the password alone gives a 5-minute challenge, not a session; codes can't be replayed; wrong codes count towards the normal lockout; recovery codes work once; users can make new recovery codes or turn it off (password + code); an administrator can switch it off for someone else, which signs them out. Secrets encrypted with `APP_SECRET`; without it the feature is off and says so | integration A45; smoke "FM turns on two-factor", "admin … switches it off" |
| A46 | Background sender: the web server sends queued webhooks and emails every 15 s (`JOBS_INLINE`), or `npm run jobs:dispatch` from cron; safe to run both (rows claimed with SKIP LOCKED) | smoke webhook and email steps run through it |
| A47 | Automated backups: Compose `backup` service, database + documents, verified before kept, retention with a floor of three; restore in one transaction after a safety dump; runbook | `docs/BACKUP-RESTORE.md` |
| A48 | `npm run typecheck`, `npm test`, `next build` and the browser smoke test pass; JSON API `GET /api/v1/reports` and `GET /api/v1/reports/:key` (same filters as the page) | run before hand-over |

## Changed from earlier phases
- Login has a second step when two-factor is on (`/login/mfa`). The login page links to "Forgot your password?"
  only when SMTP is configured; otherwise it says to ask an administrator.
- New menu entries: Reports (Operations) and API & Integrations (Administration). New account page:
  Security and notifications (user menu).
- Inviting a user or issuing a reset link still shows the link on screen; it is also emailed when possible.

## Known limits (by design, not defects)
- The dashboard is the Phase 1 to 4 dashboard (with drill-downs). Phase 5 added the Reports section rather than
  more dashboard cards.
- No charts in reports yet; they are tables with totals, built for export to Excel or Power BI.
- API keys inherit their creator's permissions. For a narrower key, create a user with a narrower role and
  have them create it.
- The webhook address check resolves the host name before sending; a host that changes its DNS answer between
  the check and the request (DNS rebinding) is not fully blocked. Use https and a host you control.
- Email is plain text. There is no bounce handling; failed sends show in the database (`email_outbox`).
- Backups cover documents only for local storage. For S3 storage, use the bucket's own versioning.
