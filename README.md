# PayRun

PayRun is an internal tool for an Employer-of-Record operations team that runs monthly payroll for client companies with employees in several countries. Ops prepares a payroll run, the client's approver approves or rejects it, and Ops marks it as paid. Every step is checked on the server and recorded in an audit trail.

**Live demo:** https://payrun.onrender.com
*Hosted on a free plan: the first load can take about a minute while the server wakes up.*

![PayRun main flow: Ops imports a CSV and submits, the client approves, Ops marks the run as paid, and the audit timeline records each step](docs/demo.gif)

*Main flow: Ops imports a CSV and submits, the client approver approves, Ops marks the run as paid, and each step appears in the audit timeline.*

## Demo logins

Login is email-only for demo purposes (no passwords). Use the role switcher in the top bar to move between users.

| Role | Email | Can do |
|---|---|---|
| Ops | `ops@payrun.demo` | Create runs, edit draft lines, import CSV, submit, mark as paid |
| Client approver (Acme Nordic OÜ) | `approver.acme@payrun.demo` | Approve or reject Acme's submitted runs |
| Client approver (Globex Asia) | `approver.globex@payrun.demo` | Approve or reject Globex's submitted runs |
| Admin | `admin@payrun.demo` | Manage clients, employees and countries, mark approved runs as paid, reset the demo data |

**Try this flow:** as Ops, open the draft run and import a CSV (download the template first) → submit → switch to the client's approver and approve → switch back to Ops and mark as paid → check the audit timeline.

## What it shows

- **Server-enforced workflow:** `Draft → Submitted → Approved → Paid`, and `Submitted → Rejected → Draft`. Invalid steps return `409`, the wrong role gets `403`, and an approver can't see other clients' runs (`404`).
- **Separation of duties:** only the client's approver can approve a run, and only Ops or Admin can mark it as paid, so the person who approves can't also pay. The pay endpoint also rejects the approving user as a second, defensive check.
- **No lost updates:** each run has a `version`, and every write (line edits, CSV import, each status change) must send the version it was based on. A stale version returns `409` and the UI asks the user to reload.
- **All-or-nothing CSV import:** every row is validated first; one bad row means nothing is saved and errors are shown per row and field.
- **Safe payment retries:** "Mark as paid" needs an `Idempotency-Key`. A retry returns the original result instead of paying twice; reusing a key with a different request returns `422`.
- **Audit trail:** every change is written in the same database transaction as the change itself. The app only ever inserts audit rows; nothing in the database stops a direct `UPDATE` or `DELETE` (see [DECISIONS.md](DECISIONS.md#6-append-only-audit-log-design)).
- **Money as integers:** amounts are stored in minor units (cents), and only currencies with two decimal places are accepted. An employee is always paid in their country's currency. Employer-cost rates per country are illustrative only, not tax advice.
- **Public demo reset:** the live demo resets to the seeded data whenever it starts, and an admin can reset it from the Admin page.

The reasoning behind each choice is in [DECISIONS.md](DECISIONS.md). How I used AI tools while building it is in [AI_NOTES.md](AI_NOTES.md).

## Architecture

```mermaid
flowchart LR
  Web["React + Vite (TypeScript)"] -->|"/api, httpOnly cookie"| API["Node.js + Express + Zod"]
  API --> SM["State machine + role checks"]
  API --> DB[("PostgreSQL\nDrizzle ORM + migrations")]
  SM --> DB
```

In production one Node service serves both the API and the built web app, so the auth cookie stays on one origin.

**Stack:** TypeScript, React, Vite, Tailwind, TanStack Query, Node.js, Express, Zod, PostgreSQL, Drizzle, Vitest, GitHub Actions.

## Run locally

Requires Node.js 22.12 or later and Docker. PostgreSQL runs on host port **5433** to avoid clashing with a local install on 5432.

```bash
npm install
cp .env.example .env
npm run db:up
npm run db:migrate
npm run db:seed
npm run dev:api   # http://localhost:3001
npm run dev:web   # http://localhost:5173
```

## Tests

```bash
npm test          # unit + integration tests (needs the database from db:up)
npm run lint
npm run typecheck
npm run build && npm run test:e2e  # browser smoke test of the main flow (see below)
```

Integration tests run against a real PostgreSQL test database. The smoke test drives the built app in Chromium with Playwright: Ops creates a run, imports a CSV and submits it, the approver approves, Ops marks it paid, and the audit timeline is checked. The first time, install the browser with `npx playwright install chromium`.

CI (GitHub Actions) runs lint, typecheck, build, all tests and the smoke test on every push to `main` and on every pull request.

Deployment notes: [DEPLOY.md](DEPLOY.md).
