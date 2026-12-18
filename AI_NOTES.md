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

## Milestone 2: Data Layer & Domain Logic
- **Accepted**:
  - Drizzle ORM schema with Postgres `CHECK` constraints (`pay_day` 1..28, `period_month` first-of-month, `client_approver` client scope, non-negative minor-unit money columns) and composite primary key `(payroll_run_id, key)` on `idempotency_keys`.
  - Pure `evaluateTransition` state machine module isolated from HTTP/DB concerns, with exhaustive unit tests across all status/action/role combinations and separation-of-duties (`approvedBy !== actor.id` on `pay`).
  - Illustrative `countryRules.ts` module using basis-point rates (`bps`) and integer rounding (`Math.round`) to keep all monetary math in minor units (`cents`).
- **Adjusted**:
  - Made `seedDatabase` fully idempotent via `onConflictDoNothing` and line/audit insertion guarded on newly created runs so re-running `db:seed` is safe.

## Milestone 3: Core API & Postgres Integration Tests
- **Accepted**:
  - Structured JSON error middleware returning `{ error: { code, message, details? } }` across custom `AppError`, Zod validation errors, and Drizzle-wrapped Postgres constraints (`err.cause.code`).
  - SQL optimistic locking (`UPDATE ... WHERE id = $1 AND version = $2 RETURNING *`) on transitions and line mutations, returning `409 STALE_VERSION` on 0 updated rows.
  - Single-transaction guarantees tying every run creation, line edit, and transition to its `audit_logs` row.
- **Clarified**:
  - Cross-client access by a `client_approver` returns `404 NOT_FOUND` (rather than `403`) on run detail, audit, transition, and client-filtered employee endpoints to avoid leaking existence of other clients' runs.
  - Mapped Docker Compose Postgres to host port `5433` (`5433:5432`) after discovering a pre-existing local Windows Postgres instance listening on `5432`.

## Personal Notes
- *(Add your own interview talking points and observations here.)*
