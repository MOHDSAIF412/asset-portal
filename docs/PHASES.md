# Delivery phases

Each phase must pass its acceptance tests before the next one starts.

| Phase | Scope | Status |
|---|---|---|
| 1. Foundation | Scaffold, Docker, migrations; configurable hierarchy; asset master record with separate status fields; categories/types with custom fields; auth (User ID / employee ID / email), lockout, invitations, admin resets, deactivation; RBAC by module × action with location scoping; lifecycle timeline; audit log; Asset Register CRUD/archive; Excel/CSV import with preview, error report, duplicate detection, re-import; export; Phase 1 dashboard; JSON API | **Done** |
| 2. Lifecycle intelligence | Server-side lifecycle engine (CIBSE Guide M / ASHRAE lives, health score 40/25/20/15, recommendations) from the prototype; condition assessments; inspections; documents and photos (local volume or any S3-compatible store); warranty management; bulk location import | **Done** |
| 3. Maintenance | Work orders and service records (all work types), PPM schedules for maintainable assets only, reactive/breakdown, contractors and service providers (contractors limited to assigned sites and work orders), approvals and notifications | **Done** |
| 4. Money and end of life | Financial records and cost of ownership, straight-line book value, replacement planning with four-eyes approval, 10-year capex forecast, disposal workflow with approval (the only way an asset becomes Disposed) | **Done** |
| 5. Reporting and integration | Full dashboard and reports with filters, date ranges and drill-down; API keys and webhooks (CAFM, Power BI); email (SMTP) incl. self-service password reset; optional MFA (TOTP); automated backups and restore runbook | **Done** |
