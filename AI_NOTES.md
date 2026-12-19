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

## Milestone 4: Web UI & Extended Integration Tests
- **Accepted**:
  - Extended `api.integration.test.ts` to cover all 20 invalid `(status, action)` pairs (`409 INVALID_TRANSITION`), all disallowed role combinations (`403 FORBIDDEN_ROLE`), stale versions across transitions and line edits (`409 STALE_VERSION`), blank/missing reject comments (`400 COMMENT_REQUIRED`), separation of duties (`403 APPROVER_CANNOT_PAY`), cross-client scoping (`404 NOT_FOUND`), and `periodMonth` filtering.
  - Tailwind v4 `@theme` design tokens using warm-gray neutrals, single deep teal accent (`#0F5C58`), WCAG AA status badges, `Inter Tight` + `JetBrains Mono` tabular figures, `16px` Lucide icons, max `6px` radius, and hidden (not disabled) unauthorized transition actions.
- **Deviations / Deferred**:
  - Run Detail includes the Draft CSV import panel with a working CSV template download and file selector preview, while actual server-side transactional CSV upload and row-level error display are intentionally wired in Milestone 5 (no fake client-side import).
  - Top bar includes an interactive Demo Role Switcher dropdown alongside the "Demo login" badge for fast reviewer testing across Admin, Ops, and Client Approver accounts.

## Milestone 5: All-or-Nothing Transactional CSV Import
- **Accepted**:
  - Dependency-free RFC-4180 CSV parser (`apps/api/src/domain/csvImport.ts`) handling UTF-8 BOM, CRLF/LF, quoted commas and escaped quotes, blank line skipping, and original 1-based spreadsheet row numbers.
  - All-or-nothing `POST /api/runs/:id/import-csv` endpoint inside a single DB transaction: validates every row first (returning `400 CSV_VALIDATION_ERROR` with `{ row, field, message }[]` and writing nothing on any error), checks `draft` status and optimistic `version`, replaces all lines, and records one `csv_imported` audit entry with before/after line counts.
  - Row-level validation error table rendered directly in the Run Detail CSV import panel alongside file upload, optional paste box, and template download.

## Milestone 6: Audit Log Completeness & Timeline UI Polish
- **Accepted**:
  - Audited all 10 run-mutating routes (`run_created`, `line_added`, `line_updated`, `line_deleted`, `csv_imported`, `run_submitted`, `run_approved`, `run_rejected`, `run_reopened`, `run_paid`) inside their DB transactions and enriched `line_updated` / `line_deleted` with `employeeName` and `currency`.
  - Expanded seeded audit histories so the demo `paid` run shows its full 4-step lifecycle and the `submitted` run shows creation + submission.
  - Extracted `AuditTimeline.tsx` with `16px` action icons, event count, Newest/Oldest toggle, currency-formatted monetary diffs, employee subject tags, and collapsible raw JSON state inspection.

## Milestone 7: Idempotent "Mark as Paid"
- **Accepted**:
  - Canonicalized JSON SHA-256 request hashing (`apps/api/src/domain/idempotency.ts`) paired with composite `(payroll_run_id, key)` rows in `idempotency_keys`.
  - Row-level lock (`SELECT ... FOR UPDATE`) inside `POST /api/runs/:id/pay` serializes concurrent double-clicks so the second request replays the stored JSON response (`Idempotency-Replayed: true`) instead of racing on `version` or writing a duplicate `run_paid` audit row.
  - Reusing an existing `Idempotency-Key` with a different body returns `422 IDEMPOTENCY_KEY_CONFLICT`; missing/blank key returns `400 IDEMPOTENCY_KEY_REQUIRED`.
  - Web UI generates a stable `crypto.randomUUID()` idempotency key per `(run.id, run.version)` attempt so retries safely reuse the same key.

## Milestone 8: Production Guard, CI, Deploy Guide & Final README
- **Accepted**:
  - `parseConfig` refuses to start in `production` when `JWT_SECRET` is missing, blank, or still equals the dev default, covered by unit tests in `config.test.ts` and a direct compiled `dist/index.js` check.
  - Added single-origin SPA static serving (`trust proxy`, `apps/web/dist` fallback on non-`/api` routes in production) so `httpOnly; SameSite=Lax; Secure` cookies work cleanly on Render without cross-subdomain cookie blocking, plus separate Static Site rewrite instructions as an alternative in `DEPLOY.md`.
  - GitHub Actions workflow (`.github/workflows/ci.yml`) runs lint, typecheck, build, and all unit + Postgres integration tests against `postgres:16-alpine`.

## Personal Notes
- *(Add your own interview talking points and observations here.)*
