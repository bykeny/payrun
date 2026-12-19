# PayRun

**PayRun** is an internal operations tool for an Employer-of-Record (EOR) team running monthly multi-country payroll approvals for client companies. It models the real handoff between Ops specialists preparing employee lines, Client approvers signing off (or rejecting with feedback), and Admins maintaining clients, employees, and country settings—backed by a server-enforced state machine, separation of duties, SQL optimistic locking, all-or-nothing transactional CSV imports, an append-only audit timeline, and idempotent payment execution.

---

## Live Demo & Demo Logins

- **Live demo:** `https://<your-payrun-demo>.onrender.com` *(replace after deploying via [DEPLOY.md](DEPLOY.md))*

> **Demo-only authentication:** Login uses passwordless, email-only demo accounts issuing a signed JWT in an `httpOnly` cookie so reviewers can test all roles immediately. This is strictly for local/portfolio evaluation and not intended for production authentication.

| Role | Name | Email | Scope |
|---|---|---|---|
| Admin | Maya Lind | `admin@payrun.demo` | Manages clients, employees, and countries; can mark runs paid (if not approver) |
| Ops specialist | Rasmus Tamm | `ops@payrun.demo` | Creates runs, edits draft lines, imports CSV, submits/reopens, marks runs paid |
| Client approver | Katri Kask | `approver.acme@payrun.demo` | **Acme Nordic OÜ** only — reviews, approves, or rejects submitted runs |
| Client approver | Wei Lin Tan | `approver.globex@payrun.demo` | **Globex Asia Pte Ltd** only — reviews, approves, or rejects submitted runs |

---

## Walkthrough

> **[GIF Placeholder]** Add a short screen recording (`docs/demo.gif`) showing: Login → Dashboard deadlines → Draft CSV import with validation error → Submit → Client Approve → Idempotent Mark as Paid → Audit timeline.

---

## Architecture

```mermaid
flowchart LR
  subgraph Web["apps/web (React + Vite + TypeScript)"]
    UI["Dashboard · Runs · Run Detail · Admin"]
  end

  subgraph API["apps/api (Node.js + Express + Zod)"]
    Auth["Auth (httpOnly JWT cookie)"]
    SM["State Machine & Roles"]
    CR["Country Rules (illustrative bps)"]
    CSV["RFC-4180 CSV Validator"]
    Idem["Idempotency (SHA-256 hash)"]
  end

  subgraph DB["PostgreSQL 16 (Drizzle ORM + SQL migrations)"]
    Tables["countries · clients · users · employees"]
    RunTables["payroll_runs · payroll_lines"]
    ControlTables["audit_logs · idempotency_keys"]
  end

  UI -->|"JSON / cookies (/api/*)"| Auth
  Auth --> SM
  SM --> CR
  SM --> CSV
  SM --> Idem
  SM -->|"Transactions + FOR UPDATE"| RunTables
  SM --> ControlTables
  Auth --> Tables
```

### Core Guarantees
- **Server-enforced state machine**: `Draft → Submitted → Approved → Paid` and `Submitted → Rejected → Draft`. Invalid transitions return `409`; unauthorized roles return `403`; cross-client approver access returns `404`.
- **Separation of duties**: `ops` or `admin` can mark a run as paid, but the user stored in `approved_by` can never mark that same run paid (`403 APPROVER_CANNOT_PAY`).
- **Optimistic concurrency**: `UPDATE payroll_runs ... WHERE id = $1 AND version = $2` bumps `version` on every edit/transition and returns `409 STALE_VERSION` on 0 rows.
- **All-or-nothing CSV import**: Validates every row first (returning `{ row, field, message }[]` on `400`); replaces all draft lines inside one DB transaction with a single `csv_imported` audit entry capturing before/after line counts.
- **Append-only audit trail**: Every run creation, line mutation, CSV import, and state transition writes an `audit_logs` record inside the same DB transaction.
- **Idempotent pay**: `POST /api/runs/:id/pay` requires an `Idempotency-Key` scoped as `(payroll_run_id, key)` with a SHA-256 `request_hash`, serialized by `SELECT ... FOR UPDATE`. Matching retries replay the stored response (`Idempotency-Replayed: true`); reusing a key with a different body returns `422`.
- **Illustrative country rules**: `apps/api/src/domain/countryRules.ts` stores integer basis-point employer-cost estimates (EE, SG, PH, US + default fallback) with an explicit disclaimer that they are **not** real tax advice. All money is stored as `BIGINT` minor units (cents).

---

## Run Locally

> **Port note:** Docker Compose maps PostgreSQL to host **port `5433`** (`5433:5432`) so it does not collide with any pre-existing local PostgreSQL installation listening on `5432`.

1. **Install dependencies:**
   ```powershell
   npm install
   ```
2. **Create `.env` from the example:**
   ```powershell
   Copy-Item .env.example .env
   ```
   Defaults already point to `postgres://payrun:payrun@localhost:5433/payrun` and `payrun_test`.
3. **Start PostgreSQL (Docker Compose):**
   ```powershell
   npm run db:up
   ```
4. **Apply migrations and seed demo data:**
   ```powershell
   npm run db:migrate
   npm run db:seed
   ```
   *(Seeding is idempotent—safe to run multiple times.)*
5. **Start API and Web dev servers (in two terminals):**
   ```powershell
   npm run dev:api   # http://localhost:3001
   npm run dev:web   # http://localhost:5173
   ```

*(In production, the API refuses to start if `JWT_SECRET` is missing, blank, or still set to the dev default.)*

---

## Tests & Quality Checks

Integration tests run against the real `payrun_test` PostgreSQL database (reset and re-seeded per test). Make sure Postgres is running (`npm run db:up`).

```powershell
npm test              # all unit + integration tests
npm run test:unit     # pure domain & health tests only
npm run test:integration
npm run lint          # ESLint
npm run typecheck     # TypeScript across both workspaces
npm run build         # compile API (dist/) and build Web (dist/)
```

GitHub Actions CI (`.github/workflows/ci.yml`) runs lint, typecheck, build, and all tests against a `postgres:16-alpine` service container on every push to `main` and pull request.

---

## Documentation

- [DECISIONS.md](DECISIONS.md) — Architecture, concurrency, idempotency, security, and UI design token decisions (problem, options, choice, trade-off).
- [AI_NOTES.md](AI_NOTES.md) — Log of where AI suggestions were accepted, revised, or overridden.
- [DEPLOY.md](DEPLOY.md) — Step-by-step Render deployment guide (Postgres + API + Web with migrate & seed on deploy).

---

## Optional Future Extras (Outside MVP)
- Real password/SSO authentication (e.g., Argon2 or OIDC) with CSRF tokens and role management UI.
- Export approved/paid runs to CSV or bank-ready payment files (SEPA/ACH).
- Multi-currency FX conversion snapshots for reporting totals in a single client base currency.
- Email/Slack notifications on run submission, rejection, and upcoming pay-date deadlines.
- End-to-end Playwright tests covering the full UI approval flow and 409 conflict banner.
