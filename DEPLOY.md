# Deploying PayRun on Render

This guide deploys **PayRun** (PostgreSQL + Express API + React/Vite Web UI) on Render with automatic database migrations and idempotent demo seeding on every deploy.

> **Important:** The demo authentication in PayRun is email-only and passwordless for portfolio evaluation. Do **not** use real employee or customer data.

---

## Step 1: Create the PostgreSQL Database

1. In the Render Dashboard, click **New → PostgreSQL**.
2. Name: `payrun-db` (Database: `payrun`, User: `payrun`, Plan: **Free**).
3. Click **Create Database** and wait for it to become **Available**.
4. Copy the **Internal Database URL** (used by the API service below).

---

## Step 2 (Recommended): Single Web Service (API + Built Web SPA)

Serving the built Vite SPA (`apps/web/dist`) from the Express API on a single origin ensures `httpOnly; SameSite=Lax; Secure` JWT cookies work cleanly without cross-site cookie issues across `onrender.com` subdomains.

1. Click **New → Web Service** and connect your GitHub repository.
2. Configure:
   - **Name**: `payrun`
   - **Runtime**: `Node`
   - **Branch**: `main`
   - **Build Command**: `npm ci && npm run build`
   - **Start Command**: `npm run start:prod`
     - `start:prod` runs `db:migrate:prod`, then idempotent `db:seed:prod`, then starts `apps/api/dist/index.js`.
     - Re-deploying never duplicates seeded rows or audit logs.
   - **Health Check Path**: `/api/health`
3. Add **Environment Variables**:

   | Key | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `DATABASE_URL` | *(Internal Database URL from Step 1)* |
   | `JWT_SECRET` | *(Click "Generate" — the server refuses to start in production if missing or still set to the dev default)* |
   | `CORS_ORIGIN` | `https://<your-service>.onrender.com` |

4. Click **Create Web Service**.

---

## Step 2B (Alternative): Separate Static Site (Web) + Web Service (API)

If you prefer hosting `apps/web` as a dedicated Render Static Site:

1. Create the **API Web Service** as above, using:
   - **Build Command**: `npm ci && npm --workspace=apps/api run build`
   - **Start Command**: `npm run start:prod`
   - Set `CORS_ORIGIN` to `https://<your-web-service>.onrender.com`.
2. Create a **Static Site** for the web frontend:
   - **Build Command**: `npm ci && npm --workspace=apps/web run build`
   - **Publish Directory**: `apps/web/dist`
3. Under **Redirects / Rewrites**, add these two rules (in this order):
   - Source `/api/*` → Destination `https://<your-api-service>.onrender.com/api/*` → Action **Rewrite**
   - Source `/*` → Destination `/index.html` → Action **Rewrite**

The `/api/*` rewrite keeps browser API requests and cookies same-origin.

---

## Step 3: Post-Deploy Verification

1. Open `https://<your-service>.onrender.com/api/health` and confirm `{ "status": "ok", "service": "payrun-api" }`.
2. Open `https://<your-service>.onrender.com/login` and verify all 4 seeded demo accounts load.
3. Sign in as **Rasmus Tamm (`ops@payrun.demo`)**, open the Draft run, edit a line, and confirm the Audit timeline updates.
4. Switch via the top-bar role switcher to **Katri Kask (`approver.acme@payrun.demo`)**, approve the Submitted run, then switch back to **Rasmus Tamm** and click **Mark as paid**.
5. Confirm that refreshing after marking paid keeps the run in **Paid** with a single `run_paid` audit entry.
6. Update the live demo URL placeholder in [README.md](README.md).
