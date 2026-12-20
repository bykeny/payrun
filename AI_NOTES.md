# How I used AI tools

I built PayRun with an AI coding agent, working milestone by milestone. For each milestone the agent proposed a plan, I reviewed and changed it, the agent implemented it, and I reviewed the result, ran the checks and made every commit myself.

## What I changed or rejected

- **Idempotency key scope:** the agent made the key a global primary key. I changed it to `(payroll_run_id, key)` and added a request hash, so a reused key with a different request returns `422`.
- **Separation of duties:** I made sure approve and pay belong to different roles, and added a defensive check that the approver of a run can't pay it in case roles are ever widened.
- **Dates:** the plan stored the period as a `YYYY-MM` string. I changed it to a `DATE` and made `pay_date` a snapshot taken when the run is created, so later client changes don't rewrite history.
- **CSV import:** I chose replace-all in one transaction with a single audit entry, instead of updating rows one by one.
- **Demo login:** I required the email-only login to be clearly labelled as demo-only.
- **Test coverage:** the first integration suite had 8 tests. I listed every case I wanted covered (each invalid transition, stale version, wrong role, approver can't pay, cross-client access) and it grew to 115 tests in total.
- **Production safety:** I asked for the server to refuse to start in production with a default `JWT_SECRET`.
- **UI:** I wrote a design brief (one accent colour, tabular numbers for money, no decorative effects) instead of accepting a default look.

## Problems found while running it

- A local PostgreSQL on Windows was already using port 5432, so the Docker database moved to 5433.
- The first Render build failed because `NODE_ENV=production` made `npm ci` skip dev dependencies. Fixed with `npm ci --include=dev`.

## How I check AI output

I read every diff before committing, run lint, typecheck and tests after each milestone, and test the main flow by hand in the browser. I write or closely review the parts where mistakes cost money: the state machine, the pay endpoint and the locking.
