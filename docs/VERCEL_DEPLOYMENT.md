# RoktoDan Backend — Vercel Deployment (Option A: Serverless)

How to deploy the Express 4 + TypeScript backend on **Vercel** as serverless
functions. This is the documented alternative hosting option; the primary
recommendation for this backend is persistent Node hosting
([`RENDER_RAILWAY_DEPLOYMENT.md`](RENDER_RAILWAY_DEPLOYMENT.md)) because the
app was written as a long-lived `listen()` server — see trade-offs in
[`DEPLOYMENT.md`](DEPLOYMENT.md) §2/§9. **Do not assume the persistent server
works unchanged on Vercel** — adapt only what §4 requires.

> Status: **not yet configured in this repo** — there is no `vercel.json` or
> `api/` entry in `roktodan-backend` today (verified by file inventory). All
> snippets below are the exact files to add when this option is chosen.
> Launch blockers B1–B7 in [`DEPLOYMENT.md`](DEPLOYMENT.md) §1.3 still apply.

## 1. Prerequisites

- Node.js 20 LTS locally; `npm install --legacy-peer-deps` (repo requirement).
- PostgreSQL 16 reachable over TLS with a **pooled** connection URL for the
  app and a **direct** URL for migrations — [`PRODUCTION_DATABASE.md`](PRODUCTION_DATABASE.md).
- GitHub repository pushed (this repo) so Vercel can import it.

## 2. Platform account setup

1. Sign in at vercel.com with the GitHub account/org owning the repo.
2. Confirm plan limits relevant to functions (duration, memory, invocation)
   before go-live — record chosen values in §12.

## 3. GitHub connection

**Add New → Project → Import Git Repository → `roktodan-backend`**, framework
preset **Other** (not Next.js). Root Directory `.`. Do not deploy yet —
configure §4–§6 first. CLI alternative: `npx vercel link` in the repo root.

## 4. Exact configuration steps

### 4.1 Entry point — adapt only if required

`src/server.ts` calls `app.listen()` — correct for persistent hosts, wrong
for serverless. Vercel needs a function that receives `(req, res)`. Add
**one** adapter file and export the existing app unchanged:

```ts
// api/index.ts  (NEW — the only entry-point adaptation)
import app from "../src/app";
export default app;
```

`src/app.ts` already builds and exports the Express app (`export default
app`, mounts `/api/v1/auth` + `/api/v1/health`) — do not modify
`src/server.ts`; it stays the entry point for Option B/Docker.

### 4.2 Routing + function config (`vercel.json`, NEW)

```json
{
  "rewrites": [{ "source": "/api/(.*)", "destination": "/api/index" }],
  "functions": {
    "api/index.ts": { "maxDuration": 30, "memory": 1024 }
  },
  "regions": ["<region-near-database>"]
}
```

Replace `<region-near-database>` with the region closest to Postgres —
cross-region function↔DB calls dominate latency. Verify current
duration/memory ceilings on your plan at deploy time (plan-dependent).

### 4.3 Prisma in serverless

- Move `@prisma/client` from `devDependencies` to `dependencies` (**B2** —
  required at runtime; a dev-only install breaks the function).
- Keep a **singleton** `PrismaClient` cached on `globalThis` so warm
  invocations reuse one client/pool instead of leaking a client per cold
  start. Current `prisma.ts` creates a module-level client — adapt it only
  for this option, in the same change.
- Verify after first deploy that `.prisma` output is bundled; a missing
  generator output surfaces as a runtime import error (§11).

## 5. Build commands

| Setting | Value |
|---|---|
| Install Command | `npm install --legacy-peer-deps` |
| Build Command | `npx prisma generate && npm run build` |
| Output Directory | default (do not override) |
| Node.js Version | 20.x (pin in project settings) |

`npm run build` is `tsc` (see `package.json`). Note the known `rootDir: "."`
output quirk (`dist/src/**`) documented in [`DEPLOYMENT.md`](DEPLOYMENT.md)
§5 — the function imports source via the adapter, so confirm the first
deployment actually bundles the compiled app before promoting it.

## 6. Environment variables

Set in Project Settings → Environment Variables (Production scope; Preview
only with a **staging** database/backend — never production OTP data):

Required: pooled `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`,
`ROKTODAN_REDIS_URL`. Optional: `NODE_ENV=production`, TTLs. Full catalogue,
trap warnings (`JWT_SECRET` ≠ `JWT_ACCESS_SECRET`), and secret generation:
[`ENVIRONMENT_VARIABLES.md`](ENVIRONMENT_VARIABLES.md).

## 7. Deployment steps

1. Apply migrations as a **separate release step** with the direct URL:
   `DATABASE_URL=<direct> npx prisma migrate deploy`
   ([`PRODUCTION_DATABASE.md`](PRODUCTION_DATABASE.md) — never
   `migrate dev`/`db push`/`migrate reset` in production).
2. Push to `main` (or `npx vercel --prod`) → Production deployment.
3. Smoke-test before announcing (§10). Watch function logs 15 min.

## 8. Database migration steps

As §7 step 1. Migrations must **not** run inside the function at request
time. Keep them additive/backward-compatible so rollback (§12) stays safe.

## 9. Domain and HTTPS setup

Project Settings → Domains → add `<API_DOMAIN>`; copy the exact DNS records
Vercel shows into the registrar; HTTPS is automatic once DNS resolves.
Assign to Production only. Web/mobile clients then use
`https://<API_DOMAIN>` — the same origin must be in the backend CORS
allowlist once B7 lands (today CORS is open `cors()`).

## 10. Verification steps

- [ ] `GET https://<API_DOMAIN>/api/v1/health` → 200.
- [ ] `POST /api/v1/auth/otp/request` (test number) → OTP arrives (**blocked
      until B1 real SMS provider** — `DevSmsProvider` drops codes in prod).
- [ ] `POST /api/v1/auth/otp/verify` → tokens; `GET /api/v1/auth/me` → user.
- [ ] `POST /api/v1/auth/refresh` rotation + reuse detection still behave.
- [ ] No OTP/token/`DATABASE_URL` values in function logs (JSON logs to
      stdout required — see §11).
- [ ] Intended commit SHA showing on the Production deployment.

## 11. Troubleshooting (serverless limitations)

| Symptom | Cause | Fix |
|---|---|---|
| `too many clients already` (Prisma/PG) | Direct DB URL from many instances | Pooled URL + singleton client (§4.3) |
| Function import error `.prisma` | Generator output not bundled | Re-run build with `prisma generate`; check bundling (§5) |
| Rate limits inconsistent | `express-rate-limit` is per-instance in-memory | B7: move limiter to shared store (e.g. Redis) before relying on it |
| Pretty-printed/HTML logs, missing fields | `pino-pretty` transport in production | Emit JSON to stdout in prod; redact secrets/PII |
| Cold-start latency / timeouts | Function limits, cross-region DB | Region near DB (§4.2); raise `maxDuration` within plan limits |

Other limits to plan around: no graceful-shutdown/background jobs in
functions; request payload/timeouts capped by plan; **no persistent
in-memory state** across invocations (sessions live in Postgres — already
true for refresh sessions).

## 12. Rollback procedure

Deployments tab → `…` on last known-good production deployment →
**Promote to Production** (CLI: `vercel rollback`). This restores code +
build-time settings, **not** dashboard env edits and **not** the schema —
fix a bad env var first, and follow
[`PRODUCTION_DATABASE.md`](PRODUCTION_DATABASE.md) §12 for schema-caused
incidents. Re-run §10 after any rollback.

**Related:** [`DEPLOYMENT.md`](DEPLOYMENT.md) §9.1 (source of this guide) ·
[`ENVIRONMENT_VARIABLES.md`](ENVIRONMENT_VARIABLES.md) ·
[`PRODUCTION_DATABASE.md`](PRODUCTION_DATABASE.md) ·
[`RENDER_RAILWAY_DEPLOYMENT.md`](RENDER_RAILWAY_DEPLOYMENT.md)
