# AI Collaboration Notes

This log tracks how AI suggestions were evaluated, modified, or overridden while building **PayRun**.

## Milestone 1: Monorepo Setup & Initial Plan Review
- **Accepted**:
  - npm workspaces monorepo (`apps/api`, `apps/web`) with Express, Zod, Drizzle ORM, PostgreSQL, React, Vite, Tailwind CSS, and Vitest.
  - Integer minor units (`cents`) for monetary values and an isolated `payrun_test` database alongside `payrun` in Docker Compose.
- **Changed by User**:
  - **Paid role & separation of duties**: AI suggested `ops` or `admin` could mark a run paid; tightened so the user who approved a run can never mark that same run paid.
  - **Idempotency key scoping**: AI proposed `key` as a standalone PK; changed to composite `(payroll_run_id, key)` with a stored `request_hash` returning `422` if reused with a different body.
  - **Date representation**: AI proposed `period_month` as a `YYYY-MM` string; changed to `DATE` (first of month) and clarified that `pay_date` is computed from client `pay_day` and snapshotted at run creation.
  - **CSV import audit granularity**: Clarified that replacing all lines writes a single audit log entry capturing before/after line counts rather than per-line noise.
  - **Auth labeling**: Required explicit "demo-only" labeling on the email-only login in both the UI and README.

## Personal Notes
- *(Add your own interview talking points and observations here.)*
