# Phase 1 acceptance criteria

Automated: `tests/unit` (25), `tests/integration/phase1.test.ts` (40, real PostgreSQL), `tests/smoke/smoke.ts` (20 browser steps, desktop and mobile).

| # | Criterion | Evidence |
|---|---|---|
| A1 | Migrations create the schema; seed creates org, 7 default levels, 10 starter roles, first admin | integration A1; `docker compose up` |
| A2 | Login by User ID, employee ID or email; generic failure message; lockout after 5 failures for 15 min; deactivated users blocked and signed out; invitation and reset links work once; first admin must change password | integration A2; smoke "Authentication", "deactivating…" |
| A3 | Every permission checked on the server; location scope applied to list, profile, edit, create, export and the location tree; no privilege escalation; role changes apply on the next request | integration A3; smoke "contractor…" (UI and API) |
| A4 | Hierarchy levels renamed/added without code; parent/child level order; sibling code uniqueness; assets only at levels that allow them; occupied locations can't be deactivated | integration A4 |
| A5 | System-generated unique asset code (concurrency-safe); five separate status fields; useful life defaults from category; non-maintainable assets can't get PPM (app and DB); category custom fields validated; duplicate detection with explicit override; optimistic locking; parent loops blocked; age "Unknown" without dates; replacement date calculated; archive/restore, no hard delete (DB enforced) | integration A5; smoke "Create, edit, archive" |
| A6 | Lifecycle events for create, move, ownership, status, condition, disposal; history immutable (DB enforced); disposal/replacement/decommissioning need a second person's approval | integration A6; smoke "edit records…" |
| A7 | Audit row per change with actor, time, IP and field-level diff; immutable | integration A7; smoke "audit log…" |
| A8 | CSV/XLSX import: preview writes nothing, per-row errors, in-file and in-register duplicates, error report download, commit valid rows in one transaction, exported file round-trips for corrections | integration A8; smoke "Import" |
| A9 | Dashboard figures come from real data, respect scope, and every figure drills down to the same register rows | integration A9; smoke "dashboard…" |
| A10 | `npm run typecheck`, `npm test`, `next build`, Docker image build and `docker compose up` succeed | CI-equivalent run before hand-over |

## Not in Phase 1 (by design)
- Self-service "forgot password" by email and MFA: need SMTP (Phase 5). Admins issue one-time reset links now.
- API keys for external systems (Phase 5). The JSON API currently serves signed-in sessions.
- PPM due/overdue, maintenance cost, downtime, replacement forecast KPIs: need Phases 2–4 data.
- Notifications bell: not shown until notifications exist (Phase 3), to avoid a dead button.
