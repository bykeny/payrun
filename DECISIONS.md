# Architecture & Design Decisions

## 1. Server-Enforced Payroll State Machine
- **Problem**: Payroll runs move through regulated states (`draft → submitted → approved → paid`, and `submitted → rejected → draft`); client-side checks alone can be bypassed or go out of sync.
- **Options considered**: Enforce transitions in UI + ad-hoc route checks, or centralize transitions in a pure server-side state machine module backed by role checks.
- **Choice**: Centralize transition rules and role authorization in a dedicated domain module on the API server, returning `409 Conflict` for invalid state transitions and `403 Forbidden` for unauthorized roles.
- **Trade-off**: Slightly more boilerplate per transition endpoint, but every rule is unit-testable without HTTP or DB setup and cannot be bypassed by API callers.

## 2. Separation of Duties on `Approved → Paid`
- **Problem**: Allowing the same user who approved a payroll run to also mark it as paid creates a single-person fraud/error risk in financial workflows.
- **Options considered**: Allow any `ops` or `admin` user unconditionally, or forbid the user recorded as `approved_by` on the run from executing `markAsPaid`.
- **Choice**: Permit `ops` or `admin` to mark an `approved` run as `paid`, while explicitly rejecting (`403 Forbidden`) if `actor.id === run.approved_by`.
- **Trade-off**: Requires at least two distinct seeded users (`client_approver` and `ops`/`admin`) to complete a full lifecycle in demos, which accurately reflects real EOR controls.

## 3. Optimistic Concurrency via `version` Column
- **Problem**: Two approvers (or an approver and an ops user) viewing the same run could act on stale state and overwrite each other's decision.
- **Options considered**: Pessimistic row locking across HTTP requests (fragile), last-write-wins (unsafe), or optimistic locking with an integer `version` column.
- **Choice**: Require clients to send the current `version` on `approve` and `reject`, updating `WHERE id = $1 AND version = $2` and incrementing `version` atomically; a 0-row update returns `409 Conflict`.
- **Trade-off**: Callers must pass `version` and refresh on conflict, which is minimal complexity for strong concurrency safety without holding DB locks.

## 4. Idempotency Key on `Mark as Paid`
- **Problem**: Network retries or double-clicks on "Mark as Paid" must never disburse or mark a payroll run paid twice, nor silently succeed if a key is reused with a different payload.
- **Options considered**: Rely only on the `approved → paid` transition check (returns `409` on retry, forcing client recovery), or store idempotency records per run.
- **Choice**: Require an `Idempotency-Key` header keyed as a composite `(payroll_run_id, key)` alongside a SHA-256 `request_hash` (canonicalized JSON body). Inside a single DB transaction, lock the run row with `SELECT ... FOR UPDATE` so concurrent double-clicks serialize; matching retries replay the stored response (`Idempotency-Replayed: true`), while reusing a key with a different request body returns `422 Unprocessable Entity`.
- **Trade-off**: Adds an `idempotency_keys` table and payload hashing, but makes payment retries safe, deterministic, and resistant to key misuse.

## 5. All-or-Nothing Transactional CSV Import
- **Problem**: Partial CSV imports leave payroll runs in an inconsistent state where Ops cannot easily tell which rows applied.
- **Options considered**: Skip invalid rows and import valid ones, upsert matching employees, or validate the whole file and replace all draft lines in one DB transaction.
- **Choice**: Validate every CSV row first; if any error exists, return `400` with row-level `{ row, field, message }` errors and write nothing. When valid, replace all lines on the draft run inside one transaction and record one audit entry with before/after line counts.
- **Trade-off**: Ops must re-upload the full corrected CSV on errors, which avoids partial state and matches how monthly payroll sheets are typically exported.

## 6. Append-Only Audit Log Design
- **Problem**: Payroll operations need a tamper-evident history of who changed what, when, and what the state was before and after.
- **Options considered**: Application text logs, overwriting a `last_updated_by` column, or an append-only `audit_logs` table written inside the same transaction as each mutation.
- **Choice**: Insert an immutable `audit_logs` row (`actor_id`, `action`, `before_state` JSONB, `after_state` JSONB, `comment`, `created_at`) within the same database transaction as every run/line change.
- **Trade-off**: Slightly larger write transactions and storage growth over time, in exchange for a guaranteed, queryable timeline that never drifts from actual DB state.

## 7. Integer Minor Units & Snapshotted Period/Pay Dates
- **Problem**: Floating-point currency math introduces rounding drift, and changing a client's `pay_day` later should not retroactively alter historical payroll runs.
- **Options considered**: `NUMERIC`/`DECIMAL` strings or float math, and computing `pay_date` dynamically on read vs. snapshotting it on creation.
- **Choice**: Store all monetary amounts as integer minor units (`BIGINT` cents), store `period_month` as a `DATE` normalized to the first of the month (e.g. `2026-12-01`), and compute and snapshot `pay_date` from the client's `pay_day` when the run is created.
- **Trade-off**: Formatting and minor-unit conversion are required at API/UI boundaries, but arithmetic stays exact and historical runs remain immune to future client config edits.

## 8. Demo-Only Email Login (JWT in `httpOnly` Cookie)
- **Problem**: Portfolio reviewers need to switch quickly between Admin, Ops, and Client Approver roles without registering passwords or setting up an external IdP.
- **Options considered**: Full password auth with signup/reset flows, bearer tokens in `localStorage`, or email-only login for seeded demo accounts stored in an `httpOnly` JWT cookie.
- **Choice**: Provide a minimal email-only login endpoint for seeded demo users issuing a signed JWT in an `httpOnly` cookie, explicitly labeled **Demo Only** in the UI and README.
- **Trade-off**: Not suitable for production authentication as-is, but keeps Auth simple, CSRF/XSS-conscious (`httpOnly`, `SameSite=Lax`), and effortless to test across roles.

## 9. UI Visual System
- **Problem**: An operations tool needs dense, readable data and obvious status, without decorative noise.
- **Choice**: Custom Tailwind theme tokens: warm-gray neutrals, one teal accent used only for primary actions and focus, one colour per run status, monospace tabular numbers for money and dates, small radius, Lucide icons only. Tokens live in `apps/web/src/index.css`.
- **Trade-off**: New components must follow the same rules, but the interface stays calm and consistent.

## 10. Public Demo Reset
- **Problem**: The live demo is public and passwordless, so any visitor can pay the seeded runs or add clients, and the next visitor sees what they left behind.
- **Options considered**: A scheduled job (not available on the free hosting plan), a reset on every boot, or an admin action.
- **Choice**: Both of the cheap ones. With `DEMO_RESET_ON_BOOT=true`, `start:prod` wipes and reseeds the database before the server starts; on a free Render service that sleeps when idle, that means every cold start shows clean data. Admins also get a **Reset demo data** button (`POST /api/admin/demo-reset`). Both run `TRUNCATE` and the seed in one transaction, and the demo users have fixed ids, so a login cookie stays valid across a reset.
- **Trade-off**: Any admin can wipe data that another visitor is using at that moment. That is acceptable for a demo and the flag is off by default; a real deployment would not have it.

## 11. Known `npm audit` Findings
- **Problem**: `npm audit` reports findings that a reviewer will see.
- **Choice**: `vitest` and `drizzle-orm`/`drizzle-kit` are upgraded to fixed releases. Two findings remain on purpose:
  - **zod < 4.6.6 (high, GHSA-mrhx-c7xc-m3w5).** The advisory is memory exhaustion when validating oversized *collections* (arrays, sets, records) with size constraints. No request schema in this API validates a collection: every body is a flat object of strings, numbers and booleans, and CSV arrives as one string parsed by our own code. `express.json` also caps bodies at 1 MB. So the vulnerable code path is not reachable. The fix is zod 4, a major upgrade with API changes across every schema; it is worth doing, but separately from a security patch that changes nothing in practice.
  - **esbuild ≤ 0.24.2 via `drizzle-kit` (moderate, dev only).** Every current `drizzle-kit` release still depends on it through `@esbuild-kit/*`. It affects the esbuild *dev server*, which this project never starts, and `drizzle-kit` is only used to generate migrations.
- **Trade-off**: `npm audit` is not empty, but each remaining finding is documented with why it does not apply.
