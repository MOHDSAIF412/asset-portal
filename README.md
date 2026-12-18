# Asset Lifecycle Portal

Enterprise asset management and asset lifecycle portal for Facilities Management operations.
Next.js 16 + TypeScript, PostgreSQL 16, Drizzle ORM with versioned SQL migrations.

**Status: Phases 1–3 complete (foundation, lifecycle engine, maintenance).** See [docs/PHASES.md](docs/PHASES.md) for the plan and
[docs/PHASE1-ACCEPTANCE.md](docs/PHASE1-ACCEPTANCE.md), [docs/PHASE2-ACCEPTANCE.md](docs/PHASE2-ACCEPTANCE.md) and
[docs/PHASE3-ACCEPTANCE.md](docs/PHASE3-ACCEPTANCE.md) for the acceptance criteria and how they're tested.

## Run it with Docker Compose

```bash
cp .env.example .env
# Set at least POSTGRES_PASSWORD and SEED_ADMIN_PASSWORD (10+ chars, a letter and a number).
# SEED_DEMO_DATA=true loads 11 obviously fictitious "DEMO" assets for a first look.
docker compose up -d --build
open http://localhost:3000        # sign in as SEED_ADMIN_USER_ID (default: admin)
```

The `migrate` service applies migrations and seeds the organisation, the default 7-level location
hierarchy, the 10 starter roles and the first super administrator, then exits. The admin must change
their password at first sign-in. The database is not published to the host.

### Troubleshooting first start

Run `docker compose logs migrate` to see why the app did not start. The `migrate` step checks
your `.env` first and explains the usual problems in plain words:

| Message | Cause | Fix |
|---|---|---|
| `SEED_ADMIN_PASSWORD in .env is not accepted` | Shorter than 10 characters, or no letter or no number | Fix `.env`, then `docker compose up -d --build`. Nothing was created, no reset needed |
| `SEED_ADMIN_PASSWORD is empty and there are no users yet` | No first admin would exist, so nobody could sign in | Set it, then `docker compose up -d --build` |
| `The database rejected the password (28P01)` | `POSTGRES_PASSWORD` was changed after the first start. PostgreSQL keeps the password from when its volume was created | Put the original value back, **or** start over with an empty database: `docker compose down -v` (deletes all portal data) then `docker compose up -d --build` |
| Sign-in says the password is wrong | The admin is created only once. Changing `SEED_ADMIN_PASSWORD` later has no effect | Use the password from the first start. If it is lost and there is no other admin, `docker compose down -v` and start again (only before real data is loaded) |

Avoid `$` in `.env` values: Docker Compose reads it as a variable unless written as `$$`.

## Local development

```bash
npm ci
cp .env.example .env              # point DATABASE_URL at a local PostgreSQL 16
npm run db:migrate && npm run db:seed
npm run dev
```

| Command | What it does |
|---|---|
| `npm run db:generate` | Generate a new SQL migration from `src/db/schema.ts` changes (commit the file in `drizzle/`) |
| `npm run db:migrate` | Apply pending migrations |
| `npm run db:seed` | Idempotent bootstrap (org, levels, roles, first admin, optional demo data) |
| `npm run typecheck` | TypeScript strict check |
| `npm test` | Unit + integration tests. Integration tests **wipe** `TEST_DATABASE_URL` (must contain "test") |
| `npm run test:smoke` | 20-step browser test against a running server seeded fresh with `SEED_DEMO_DATA=true` (`BASE_URL`, `ADMIN_PASSWORD`, `CHROME_PATH`) |

## Environment variables

All server-side; nothing is exposed to the browser. See `.env.example`.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `TEST_DATABASE_URL` | Disposable database for integration tests |
| `APP_URL` | Public base URL, used in invitation and reset links |
| `COOKIE_SECURE` | `true` in any deployed environment (HTTPS) |
| `SEED_ORG_NAME`, `SEED_ORG_CODE` | Organisation created on first seed |
| `SEED_ADMIN_USER_ID`, `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | First super administrator (only created when no users exist) |
| `SEED_DEMO_DATA` | `true` to load demo data into an empty register |
| `STORAGE_DRIVER` | `local` (default) or `s3`: where documents and photos are kept |
| `STORAGE_DIR` | Folder for `local` storage (Docker Compose: the `uploads` volume) |
| `S3_ENDPOINT`, `S3_REGION`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY`, `S3_FORCE_PATH_STYLE` | `s3` storage. Leave `S3_ENDPOINT` empty for AWS S3 |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `APP_PORT` | Docker Compose only |

## Architecture

```
src/db/schema.ts            Tables, enums, constraints (single source for migrations)
drizzle/                    Versioned SQL migrations, incl. append-only triggers
src/lib/                    Pure, framework-free rules: dates/age, permissions catalogue, labels, diff
src/server/services/        Business logic. Every function takes (db|tx, actor, input) and checks
                            permission + location scope itself; UI and API both call these.
src/server/auth/            Password hashing (scrypt), sessions, lockout, invite/reset tokens
src/app/(app)/              Pages (server components)
src/app/actions/            Server actions: thin wrappers that run services in one transaction
src/app/api/v1/             JSON API over the same services
tests/unit, tests/integration, tests/smoke
```

Key rules enforced in the **database**, not just the app:
- `lifecycle_events` and `audit_logs` are append-only (UPDATE/DELETE raise an error). The only allowed
  update is the one-time approval stamp on an event that needs approval.
- `assets` rows cannot be deleted (archive instead).
- A non-maintainable asset cannot have `ppm_required = true` or a PPM/statutory/condition-based strategy.
- Asset codes are unique per organisation and allocated under a row lock (no duplicates under load).
- Location codes are unique among siblings.
- Condition assessments and inspections are append-only; the only allowed change is a one-time void stamp.
- Documents, warranties and warranty claims cannot be deleted (archive instead).
- Work orders cannot be deleted, and cannot be changed at all once closed or cancelled (corrections are
  added as notes). The work-order update log is append-only.
- A PPM schedule can only exist on a maintainable asset, and schedules and contractors cannot be deleted.
- A PPM visit can only raise one work order (unique schedule + due date), so generation is safe to repeat.
- Financial entries are append-only (one-time void stamp only). Replacement plans and disposals cannot be
  deleted, and cannot be changed once replaced, cancelled, rejected or completed. One open plan and one
  open disposal per asset.
- An asset's status or stage can only become `disposed` when it has a completed disposal, and cannot leave
  `disposed` afterwards.

Phase 2 pages: Lifecycle Overview, Inspections Due, Warranties, Lifecycle Settings, and the
Condition / Inspections / Documents & photos / Warranty tabs on each asset. The engine lives in
`src/lib/engine.ts` (pure function) and results are stored in `asset_evaluations`.

Phase 3 pages: Work Orders (raise, assign, start, hold, complete with costs and photos, verify, send
back, cancel), PPM Schedules, Approvals, Contractors, Notifications (bell in the header), Maintenance
Settings, and a Maintenance tab on each asset (schedules, work orders, "Record past service" for history
from another CAFM). Closing a work order writes the asset's lifecycle event, advances its PPM schedule
and feeds the engine (PPM compliance, breakdowns, repair cost).

- **PPM generation**: work orders are raised `lead days` before each due date. This runs the first time
  anyone opens a maintenance page each day, or from cron with `npm run jobs:ppm` (safe to repeat).
- **Contractor staff**: give the user the Contractor role *and* pick their company under "Works for
  contractor". They then see only work orders given to their company or to them, on sites the company
  covers, and cannot raise, cancel or verify work.
- **Verification**: whoever completed a job cannot verify it (four-eyes) unless "Allow self-verification"
  is switched on in Maintenance Settings.

Phase 4 pages: a Finance & replacement tab on each asset (cost of ownership, book value, costs by year,
financial records, replacement plan, disposal), Replacement Planning (10-year capex forecast, plans,
assets the engine says to replace with no plan, Excel export), Disposals (request, approve, complete,
certificates), Financial Settings (residual value, cost escalation), and plans and disposals in the
Approvals inbox.

- **Replacement**: anyone with `replacement:create` proposes; someone else with `replacement:approve`
  approves. Approved and ordered plans are committed spend in the forecast.
- **Disposal**: request (Facilities Manager and up) → approve by someone else (the asset is decommissioned
  and its PPM schedules archived) → complete once it has physically left (the asset becomes Disposed,
  proceeds and costs go to its financial records). Open work orders block completion.

## Security model

- Login by assigned User ID, employee ID or email (case-insensitive) + password.
- scrypt password hashing (Node `crypto`, N=32768, r=8, p=3), parameters stored per hash.
- Server-side sessions: random 256-bit token in an httpOnly, SameSite=Lax cookie; only its SHA-256 is
  stored. 12 h idle timeout, 7 day absolute limit. Deactivation and password resets kill sessions.
- 5 failed attempts lock the account for 15 minutes. Unknown users and wrong passwords get the same answer.
- Permissions are (module × action) per role, stored in the database, loaded on every request.
  Users can be limited to any set of locations (and everything beneath them). Out-of-scope records
  return "not found".
- No privilege escalation: you can only grant roles and permissions you hold yourself; you can't change
  your own roles, scope or active status.
- API writes require a same-origin `Origin` header (CSRF). Server actions get Next.js's built-in check.
- Every important change writes an audit row with actor, time, IP and a field-level before/after diff.

## Backup and restore

```bash
# Backup (daily cron recommended; keep copies off the server)
docker compose exec -T db pg_dump -U portal -Fc portal > backup-$(date +%F).dump
# Restore into an empty database
docker compose exec -T db pg_restore -U portal -d portal --clean --if-exists < backup-YYYY-MM-DD.dump
# Documents and photos (local storage): back up the uploads volume with the database
docker compose run --rm --user root -v "$PWD":/backup --entrypoint tar app czf /backup/uploads-$(date +%F).tgz -C /app/data uploads
```
Test a restore at least quarterly. Automated backups and a tested runbook are part of Phase 5.
