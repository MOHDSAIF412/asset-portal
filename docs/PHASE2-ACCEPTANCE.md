# Phase 2 acceptance criteria

Automated: `tests/unit/engine.test.ts` (14), `tests/integration/phase2.test.ts` (real PostgreSQL),
`tests/integration/s3-storage.test.ts` (runs when `S3_TEST_ENDPOINT` is set), `tests/smoke/smoke.ts`
(Phase 2 steps added at the end).

| # | Criterion | Evidence |
|---|---|---|
| A11 | The lifecycle engine runs on the server, never in the browser. Every asset has a stored evaluation (health 0–100, life stage, recommendation, risk, replacement year, reasons, flags), refreshed in the same transaction as any change to the asset, its condition, inspections, warranty or events, and re-scored in bulk once a day on first view. Archived and disposed assets are "retired": no score, not in the replacement plan. Register filters and sorts by health, recommendation, stage and replacement year | integration A11; unit engine |
| A12 | Thresholds, weights, environment and criticality factors are editable only with `settings:manage`; saving re-scores every asset and writes an audit row; "Restore defaults" works | integration A12; smoke "lifecycle settings" |
| A13 | Condition assessments (grade 1–5, method, notes) set the asset's condition and re-score it. Assessments are append-only in the database; a wrong one is voided with a reason (5+ characters), which restores the previous grade | integration A13; smoke "condition" |
| A14 | Inspections (statutory, third-party, insurance, routine, warranty, commissioning) with result, certificate, company, findings and next due date. A fail needs findings. Inspections Due lists overdue and due-in-60-days, within the user's location scope. Append-only with void | integration A14; smoke "inspection" |
| A15 | Documents and photos: file type checked from the file's content, not its name (a renamed HTML file is refused); 25 MB per file, 10 files / 50 MB per upload; SHA-256 stored; download only through `/api/documents/{id}` after permission and site-scope checks, sent with `nosniff` and a sandbox CSP; archive hides but never deletes (DB enforced). Phone camera capture on the Photos card | integration A15; smoke "documents" |
| A16 | Warranties (provider, dates, terms, contact) drive the asset's warranty dates; the asset form can't overwrite them while records exist. Claims must fall inside the warranty period and need an outcome to close. Warranties page lists expiring-in-90-days and expired | integration A16; smoke "warranty" |
| A17 | Lifecycle & Replacement page: counts by recommendation and stage, average health, 10-year replacement horizon with recorded replacement cost, highest-risk assets first; all within the user's scope | integration A17; smoke "lifecycle page" |
| A18 | Existing installations get the new default permissions for system roles once; an administrator's later removal of a permission is not undone | integration A18 |
| A19 | Location hierarchy import from one Excel sheet: all-or-nothing, every bad row listed, existing locations reused so the same file can be re-run | integration A19 |
| A20 | `npm run typecheck`, `npm test`, `next build`, Docker image build and `docker compose up` succeed; documents survive a container rebuild (uploads volume) | run before hand-over |

## Known limits (by design, not defects)
- Repair-cost rules (replace at ≥50% of replacement cost in 12 months, plan at ≥30% in 36 months) are in
  the engine but have no input until Phase 3 records service costs.
- An asset with PPM required but no PPM completion ever recorded shows "No PPM completion recorded yet";
  PPM is left out of its health score instead of scoring it 0. Phase 3 brings PPM schedules and records.
- Design lives are indicative (CIBSE Guide M / ASHRAE style). The environment factors (1.0 / 0.9 / 0.8)
  are an assumption, editable in Lifecycle Settings.
- Docker Compose stores files on a local volume by default. S3-compatible storage is supported
  (`STORAGE_DRIVER=s3`), but no S3 server is bundled: the MinIO community edition stopped being
  maintained upstream in 2025, so pointing at AWS S3, Cloudflare R2, Wasabi or a self-hosted server
  you choose is safer than shipping an unpatched image.
