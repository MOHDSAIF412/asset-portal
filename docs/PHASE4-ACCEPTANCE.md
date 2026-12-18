# Phase 4 acceptance criteria

Automated: `tests/integration/phase4.test.ts` (12 tests, real PostgreSQL), `tests/unit/finance.test.ts`,
and the Phase 4 steps of `tests/smoke/smoke.ts` (real browser, a second user for four-eyes approvals).
Full run before hand-over: 135 tests passed (1 opt-in S3 test skipped), 48/48 smoke steps passed,
`next build` clean.

| # | Criterion | Evidence |
|---|---|---|
| A31 | Asset financial records: capital improvements, repairs outside a work order, maintenance contracts, insurance, energy and other costs, each with date (not in the future), amount above zero, description, invoice/PO and supplier, in the asset's currency. Entries can't be edited or deleted (database trigger); a wrong entry is voided with a reason and stays visible, struck through | integration A31; smoke "Finance tab" |
| A32 | Financial summary per asset: capital cost (purchase + installation + commissioning), capital improvements, maintenance cost from verified work orders (lifetime and last 12 months), other costs, disposal income, total cost of ownership, repair spend against replacement cost, costs by year. Unknown inputs are shown as unknown, never as zero | integration A32; smoke "Finance tab" |
| A33 | Book value: straight line from capital cost over the useful life to a configurable residual value (Financial Settings, 0–50%), never below the residual; no book value when cost, start date or life is missing | unit `finance.test.ts`; smoke "financial settings" |
| A34 | Replacement plans: one open plan per asset (database index); proposed → approved → ordered → replaced, or deferred (new year and reason, needs approving again) or cancelled (reason). The proposer can't approve their own plan. Recording the replacement marks the old asset Replaced, links the new asset and writes both lifecycle events. Finished plans can't be changed (database trigger) | integration A34; smoke "FM proposes", "admin approves the plan" |
| A35 | Ten-year capex forecast: committed (approved/ordered), pending (proposed/deferred) and the engine's estimate for assets with no plan, escalated by the yearly rate in Financial Settings; overdue years fold into this year; assets with no cost are counted, not hidden; respects location scope; Excel export with forecast and plans | integration A35; smoke "replacement planning page … exports" |
| A36 | Disposal: requested with reason, method and justification → approved by someone else (asset decommissioned, PPM schedules archived) → completed with date, recipient, certificate and proceeds/costs (asset Disposed, ledger entries written, lifecycle event recorded). Open work orders block completion. Rejection and cancellation need a reason. "Disposed" can't be set by editing the asset, by a hand-recorded event or directly in SQL; a disposed asset can't be brought back. Certificates upload to the disposal | integration A36; smoke "FM requests disposal", "admin approves … completes", "a disposed asset cannot be edited back" |
| A37 | Approvals inbox lists replacement plans and disposals awaiting approval within scope; approvers are notified of new requests, requesters of decisions | integration A37; smoke "admin approves the plan from the approvals inbox" |
| A38 | Existing installations: Facilities Managers get permission to propose replacements and request disposals, applied once | integration A38 |
| A39 | Dashboard: assets approaching end of life and beyond design life (engine stage), capex this year, approved capex over 10 years, unapproved capex, disposals awaiting approval; each figure drills down to the filtered list | smoke "dashboard card" |
| A40 | `npm run typecheck`, `npm test`, `next build` and the browser smoke test pass; JSON API `GET/POST /api/v1/assets/:id/financials`, `GET /api/v1/replacement-plans` (`?forecast=1` adds the forecast), `GET /api/v1/disposals`; a user without `financials:create` gets 403 | smoke "Phase 4 API"; run before hand-over |

## Changed from earlier phases
- An asset can no longer be marked Disposed from the edit form or by recording a "Disposed" event by hand.
  It happens only when an approved disposal is completed. Two Phase 1 tests were updated to match.
- "Lifecycle & Replacement" in the menu is now "Lifecycle Overview"; replacement planning has its own page.
- Filter bars on list pages were stretching every input to full width; they now size to their content.

## Known limits (by design, not defects)
- One currency per asset, no conversion. Totals that would mix currencies say so instead of adding them up.
- Capital improvements count towards cost of ownership but are not depreciated separately.
- Book value is straight-line only. No declining-balance or tax depreciation; this is not an accounting system.
- Purchase orders and budgets are references (text), not linked to a finance system.
