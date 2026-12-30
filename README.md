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

**To put it on the internet** (HTTPS, own address, phones), follow [docs/GO-ONLINE.md](docs/GO-ONLINE.md). Don't just
open port 3000 to the outside: that sends passwords unencrypted.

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
| `APP_SECRET` | 32+ random characters. Encrypts two-factor and webhook secrets; both features stay off without it. Keep a copy outside the server |
| `MFA_ISSUER` | Name shown in authenticator apps (default "Asset Portal") |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD`, `SMTP_FROM`, `SMTP_TLS_REJECT_UNAUTHORIZED` | Outgoing email. Nothing is sent until `SMTP_HOST` and `SMTP_FROM` are set |
| `WEBHOOK_ALLOW_HTTP`, `WEBHOOK_ALLOW_PRIVATE` | `true` to allow plain http or internal addresses for webhooks (testing, on-site CAFM) |
| `JOBS_INLINE`, `JOBS_INTERVAL_SECONDS` | The web server sends queued webhooks and emails every 15 s; `JOBS_INLINE=false` if cron runs `npm run jobs:dispatch` instead |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB`, `APP_PORT` | Docker Compose only |
| `BACKUP_INTERVAL_HOURS`, `BACKUP_KEEP_DAYS`, `BACKUP_HOST_DIR` | Docker Compose `backup` service |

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

Look and layout live in a few files, so a change there reaches every screen:

- `src/app/globals.css`: colours, type, radii and shadows as Tailwind tokens.
- `src/components/ui.tsx`: buttons, cards, `StatStrip`, badges, tables, inputs.
- `src/lib/navigation.ts` and `src/app/(app)/layout.tsx`: the menu, the Users and roles tabs and the Settings tabs.
- `src/components/filter-bar.tsx`: the filter row above every list. On a phone it folds to search plus a
  Filters button.
- `<Table stack>` in `ui.tsx`: below 768 px each row becomes a card, and a cell shows its `data-label` as
  the heading. `Place` and `AssetCell` keep locations and assets looking the same in every table.
- `src/components/life-line.tsx`, `condition-matrix.tsx` and `lifecycle-charts.tsx`: the lifecycle pictures.

Two rules keep it consistent. Petrol is the interface (links, primary buttons, focus); red, orange, amber
and violet appear only where an asset or a job needs someone to act. Routine states stay grey with a
coloured dot, and criticality is a level meter because it describes the asset rather than raising an alarm.

### Yearly planner

`/planner` puts one year on one page: a calendar of maintenance visits and warranty end dates, a list for the
chosen month, and the replacements for that year. It stores nothing of its own.

- Visits that already have a work order come from the work order. Later ones are worked out from each active
  PPM schedule with the rule the schedule itself moves on by (`visitDates` in `src/lib/planner.ts`).
- Replacements are planned by year, so they are listed for the year and never given a day. Open plans from
  earlier years, and assets past the engine's replacement year, count in the current year.
- Each part follows the permission of its own page (`ppm:view`, `warranty:view`, `replacement:view`).

### Insights and forecasts

`/insights` and the Forecast tab on each asset use only the portal's own records. No outside service is
called and no key is needed.

- `src/lib/deterioration.ts`: wear rate from an asset's own condition grades, blended with its design life.
- `src/lib/forecast.ts`: chance of a breakdown (gamma-Poisson model: peers' rate, corrected by the asset's own
  record over three years), a check of last year's forecast against what happened, and health for ten years
  if the asset is kept, overhauled or replaced. Forecasts start once five breakdowns are on record.
- `src/lib/ask.ts`: turns a plain-English question into filters. Words it did not use are always shown.
- `src/server/services/insights.ts`: patterns (weak models, repeat failures, doubtful grades, fast wear).
- API: `GET /api/v1/insights`, `GET /api/v1/insights?q=…`, `GET /api/v1/assets/{id}/forecast`.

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

Phase 2 pages: Lifecycle, Inspections, Warranties, Lifecycle rules (under Settings), and the
Condition / Inspections / Documents / Warranty tabs on each asset. The engine lives in
`src/lib/engine.ts` (pure function) and results are stored in `asset_evaluations`.

Phase 3 pages: Work Orders (raise, assign, start, hold, complete with costs and photos, verify, send
back, cancel), PPM Schedules, Approvals, Contractors, Notifications (bell in the header), Maintenance
rules (under Settings), and a Maintenance tab on each asset (schedules, work orders, "Record past service" for history
from another CAFM). Closing a work order writes the asset's lifecycle event, advances its PPM schedule
and feeds the engine (PPM compliance, breakdowns, repair cost).

- **PPM generation**: work orders are raised `lead days` before each due date. This runs the first time
  anyone opens a maintenance page each day, or from cron with `npm run jobs:ppm` (safe to repeat).
- **Contractor staff**: give the user the Contractor role *and* pick their company under "Works for
  contractor". They then see only work orders given to their company or to them, on sites the company
  covers, and cannot raise, cancel or verify work.
- **Verification**: whoever completed a job cannot verify it (four-eyes) unless "Allow self-verification"
  is switched on in Maintenance rules.

Phase 4 pages: a Finance tab on each asset (cost of ownership, book value, costs by year,
financial records, replacement plan, disposal), Replacement (10-year forecast, plans,
assets the engine says to replace with no plan, Excel export), Disposals (request, approve, complete,
certificates), Financial rules under Settings (residual value, cost escalation), and plans and disposals in the
Approvals inbox.

- **Replacement**: anyone with `replacement:create` proposes; someone else with `replacement:approve`
  approves. Approved and ordered plans are committed spend in the forecast.
- **Disposal**: request (Facilities Manager and up) → approve by someone else (the asset is decommissioned
  and its PPM schedules archived) → complete once it has physically left (the asset becomes Disposed,
  proceeds and costs go to its financial records). Open work orders block completion.

### 3D parts

The **3D parts** tab of an asset draws the equipment as a hologram or a blueprint and marks each part against its
standard life. *Play the tour* flies from part to part, worst first.

- `src/lib/part-catalogue.ts` lists 17 equipment types, their parts, each part's standard life and the source of that
  figure. Figures marked `estimate` are trade rules of thumb with no published table behind them, and the screen says so.
- `src/lib/part-components.ts` lists the components inside each part, with what to look for on each. Clicking a part
  opens it into its components. A component is recorded under `part.component`, for example `starter.contactors`.
- A component has its own life only where that is known to differ from the part's. Without one, and without a record of
  its own, it shows what the whole part shows. Replacing a part makes everything inside it new. A component that a person
  found bad colours its part; one that is only old does not.
- `src/lib/part-shapes.ts` holds the drawings as data. They show a typical layout, not a maker's drawing of the unit.
- `src/lib/parts.ts` holds the rules. **Age never says a part is broken**: past its life a part is "past standard life",
  striped and see-through. Only a recorded check makes a part "poor" or "not usable", drawn solid.
- A part is as old as the asset until a replacement is recorded. Filters and belts are the exception: they are changed
  at PPM, so without a record their age is unknown. The engine's environment factor shortens part life,
  except for test intervals set by a code. A "good" or "worn" check that has gone stale gives way to age.
- The drawing is chosen from the type, subcategory, name and category, in that order (`MODEL_RULES`). With no match the
  tab says so instead of showing a wrong drawing.
- Checks and replacements are append-only (`part_records`) and also appear on the timeline. They do not change the
  asset's condition grade or health score.
- *Spares in stock* lists spares whose name contains the part or component, kept for the asset's category or for none. It
  needs `stock:view`. *Raise a job* opens a new work order with the title and problem filled in (`maintenance:create`).
- Seeing the tab needs `condition:view`, recording `condition:create`, voiding `condition:edit`.

### QR labels

*QR labels* in the asset register prints a label for every asset the filters show, place by place; *QR label* on an
asset prints one. Stock: A4 sheets L7160, L7163 and L7165, and 50 × 30 or 100 × 50 mm label printers (`src/lib/labels.ts`).

- A label holds `APP_URL/q/<asset code>`. **Set `APP_URL` to the permanent address before printing**: a printed label
  can't be changed. Never change the `/q/` route either; it only forwards, so the page behind it is free to move.
- Scanning needs a sign-in, which then continues to the asset. `scanReturn` lets sign-in continue to a scanned asset and
  nowhere else. An asset on a site the person isn't assigned to looks the same as an unknown code.
- The scan page (`/scan/<asset code>`) shows open jobs, reports a fault (`maintenance:create`) and adds photos
  (`documents:create`). A fault is an ordinary work order: *it stopped* makes it a breakdown and sets the asset out of
  service, anything else is reactive work.

### Spare parts

**Spare parts** in the menu is the stock list: what is kept, where, how many, and the minimum to hold. On a work order,
*Take a part* books parts out for that job and *Return* puts leftovers back.

- One row is one part in one store. The same part in two stores is two rows, each with its own count and minimum.
- A part with no location is in the central store: everyone with stock access can see and use it, but only people with
  access to all locations can change it. Other parts follow the user's locations.
- A count changes only through a `stock_movements` row (opening, received, used, returned, counted), written under a row
  lock together with the new balance. The history is append-only; a mistake is put right with a new count and a reason.
- Below minimum means fewer than the minimum. When a part drops through it, people with `stock:edit` for that location
  get a notification, and the dashboard lists it.
- Parts can be taken while a job is open and returned until it is closed. On closing, what was used is written into the
  asset's history, and the 3D parts tab asks whether that part was replaced. Taking a part never sets a part's
  condition by itself: `part_records` stays something a person records.
- Taking a part needs `maintenance:edit` and `stock:view`. Contractors have no stock access by default. There are no
  prices in stock on purpose.

## Security model

- Login by assigned User ID, employee ID or email (case-insensitive) + password.
- scrypt password hashing (Node `crypto`, N=32768, r=8, p=3), parameters stored per hash.
- Server-side sessions: random 256-bit token in an httpOnly, SameSite=Lax cookie; only its SHA-256 is
  stored. 12 h idle timeout, 7 day absolute limit. Deactivation and password resets kill sessions.
- 30 failed sign-ins from one network address within 15 minutes block sign-in from that address until the window ends.
- 5 failed attempts lock the account for 15 minutes. Unknown users and wrong passwords get the same answer.
- Permissions are (module × action) per role, stored in the database, loaded on every request.
  Users can be limited to any set of locations (and everything beneath them). Out-of-scope records
  return "not found".
- No privilege escalation: you can only grant roles and permissions you hold yourself; you can't change
  your own roles, scope or active status.
- API writes require a same-origin `Origin` header (CSRF). Server actions get Next.js's built-in check.
- Optional two-factor sign-in (TOTP, any authenticator app) with one-time recovery codes; wrong codes count
  towards the lockout. Administrators can switch it off for a user who lost their phone (audited).
- API keys (`Authorization: Bearer ap_…`) act as the user who made them, never more; read-only by default;
  stored as SHA-256 only. Webhooks are HMAC-signed and refused for private network addresses.
- Every important change writes an audit row with actor, time, IP and a field-level before/after diff.

## Integrations

**API.** Administration > API & Integrations > Create key. Send it as `Authorization: Bearer ap_…`:

```bash
curl -H "Authorization: Bearer ap_…" "https://portal.example.com/api/v1/reports/maintenance-cost?from=2026-01-01&to=2026-12-31"
```

`GET /api/v1/reports` lists the reports; `GET /api/v1/reports/:key` takes the same filters as the page.
Power BI: Get data > Web > Advanced, add the `Authorization` header.

**Webhooks.** Each POST carries `x-portal-event`, `x-portal-delivery` and
`x-portal-signature: t=<unix time>,v1=<hex>`. Check it before trusting the body:

```js
const [, t, v1] = /^t=(\d+),v1=([0-9a-f]+)$/.exec(req.headers["x-portal-signature"]);
const ok = crypto.timingSafeEqual(Buffer.from(v1, "hex"), crypto.createHmac("sha256", SECRET).update(`${t}.${rawBody}`).digest())
  && Math.abs(Date.now() / 1000 - Number(t)) < 300;
```

Answer with any 2xx within 10 seconds. The same delivery can arrive twice; use `x-portal-delivery` to ignore repeats.

## Reactive calls from the CAFM

The portal can read reactive calls from the CAFM (read only) and put them in the history of the equipment they were
about. Off until configured: [docs/CAFM-CALLS.md](docs/CAFM-CALLS.md).

## Backup and restore

Docker Compose runs a `backup` service: database and documents every 24 hours into `./backups`, kept 14
days. Copy that folder off the server. Restore, testing and the non-Docker setup: [docs/BACKUP-RESTORE.md](docs/BACKUP-RESTORE.md).
