# Phase 3 acceptance criteria

Automated: `tests/integration/phase3.test.ts` (19 tests, real PostgreSQL) and the Phase 3 steps of
`tests/smoke/smoke.ts` (real browser, desktop and phone-sized). Full run before hand-over: 119 tests
passed (1 opt-in S3 test skipped), 37/37 smoke steps passed, `next build` clean.

| # | Criterion | Evidence |
|---|---|---|
| A21 | Contractors and service providers: code unique per organisation, trades, contact, trade licence and insurance expiry, sites they cover (none = all). Users with the Contractor role must belong to a company. Cannot be deleted; deactivation is blocked while they have open work | integration A21 |
| A22 | Work orders for every work type (planned, preventive, corrective, reactive, breakdown, condition-based, statutory, inspection visit, emergency, refurbishment, component replacement), numbered WO-000001…, with priority-based due dates and the flow open → in progress ⇄ on hold → completed → closed, or cancelled with a reason. The service record holds attendance/completion dates, technician, work performed, root cause (required for breakdown and emergency), action taken, parts, materials, labour hours, labour/parts/contractor cost (total computed by the database), downtime, recommendations, next service date, and before/after photos and reports. Closed work orders can't be edited or deleted (database triggers); corrections are notes by an approver. The person who completed a job can't verify it unless self-verification is switched on | integration A22; smoke "breakdown work" |
| A23 | PPM schedules only on maintainable assets (service and database), and an asset can't become non-maintainable while it has active schedules. Work orders are raised `lead days` before due, one per visit even if generation runs twice; a long-overdue schedule makes one work order, not a backlog; closing or cancelling moves the schedule on; pausing needs a reason and raises nothing | integration A23; smoke "PPM page", "non-maintainable" |
| A24 | Contractor staff see only work orders given to their company or to them, on sites the company covers, in pages and in the API; another company's job returns "not found"; they cannot raise, cancel or verify | integration A24; smoke "contractor … mobile", "contractor API" |
| A25 | In-app notifications: assignees hear about new work, approvers in scope hear about completed work, plus closed / sent back / cancelled; unread count in the header; a user can only read and mark their own | integration A25; smoke "approvals … notifications" |
| A26 | Approvals inbox lists work awaiting verification and lifecycle events awaiting approval, within the user's scope; send back returns the job to in progress with a reason | integration A26; smoke "approvals inbox" |
| A27 | Closing a work order writes the asset's lifecycle event and re-scores it; verified repair spend above half the replacement cost in 12 months makes the engine recommend replacement | integration A27 |
| A28 | Past service records (paper or another CAFM) go into the asset's history as closed, marked as past records, and count for PPM compliance | integration A28 |
| A29 | Existing installations get the new maintenance permissions for technician, helpdesk and contractor roles once | integration A29 |
| A30 | `npm run typecheck`, `npm test`, `next build` and the browser smoke test pass; JSON API `GET/POST /api/v1/work-orders`, `GET /api/v1/work-orders/:id`, `GET /api/v1/ppm-schedules` | smoke "API"; run before hand-over |

## Fixed along the way
- Every form in the app (Phase 1 and 2 included) cleared what had been typed when the server came back
  with a validation error. React 19 resets forms after each server action; the portal now keeps the
  form as it was whenever it shows an error. Smoke test checks this on the asset form and work order form.

## Known limits (by design, not defects)
- Notifications are in-app only. Email (SMTP) comes in Phase 5.
- PPM generation runs on first maintenance page view each day, or from cron (`npm run jobs:ppm`).
  Nothing runs inside the container on a timer.
- Costs are stored in the work order's currency (default AED). No currency conversion.
- Spare-parts stock and purchase orders are not part of this phase; parts are recorded as text with a cost.
