# Deployment

The live demo runs as one Render web service (API + built web app) with a PostgreSQL database on Neon. Both are on free plans.

## Database (Neon)

1. Create a Neon project.
2. Copy the **direct** connection string (not the pooled one). It ends with `?sslmode=require`.

## Web service (Render)

| Setting | Value |
|---|---|
| Runtime | Node |
| Build command | `npm ci --include=dev && npm run build` |
| Start command | `npm run start:prod` |
| Health check path | `/api/health` |

`--include=dev` is needed because `NODE_ENV=production` otherwise makes `npm ci` skip TypeScript and Vite.

`start:prod` applies migrations, runs the seed (safe to repeat; with `DEMO_RESET_ON_BOOT=true` it resets the demo data instead), then starts the server.

Environment variables:

| Key | Value |
|---|---|
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Neon connection string |
| `JWT_SECRET` | a long random value (the server refuses to start without one in production) |
| `CORS_ORIGIN` | the service URL, e.g. `https://payrun.onrender.com` |
| `NODE_VERSION` | `22` |
| `DEMO_RESET_ON_BOOT` | `true` for the public demo: every start (including a cold start after the free service sleeps) wipes and reseeds the database. Leave unset anywhere else. |

## Check after deploy

- `/api/health` returns `{"status":"ok"}`.
- Log in as Ops, submit a run, approve it as the client approver, mark it paid as Ops, and confirm one `run_paid` entry in the audit timeline.
