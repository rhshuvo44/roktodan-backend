# RoktoDan Backend — Render / Railway Deployment (Option B: Persistent Node)

How to deploy the Express 4 + TypeScript backend on **Render** or **Railway** as
a traditional long-lived Node.js server (`src/server.ts` `listen()` unchanged).
This is the **recommended production default** for this backend — see
[`DEPLOYMENT.md`](DEPLOYMENT.md) §9.2 for trade-offs vs the Vercel serverless
option ([`VERCEL_DEPLOYMENT.md`](VERCEL_DEPLOYMENT.md)).

> Status: **not yet configured in this repo** — there is no `render.yaml` or
> `railway.toml` today (verified by file inventory). All snippets below are the
> exact settings to enter in the dashboards. Launch blockers B1–B7 in
> [`DEPLOYMENT.md`](DEPLOYMENT.md) §1.3 still apply — in particular B2
> (`@prisma/client` must move from `devDependencies` to `dependencies`, §4.2).

## 1. Prerequisites

- Node.js 20 LTS (Dockerfile uses `node:20-alpine`); `npm install --legacy-peer-deps`.
- PostgreSQL 16 in the **same region** as the service —
  [`PRODUCTION_DATABASE.md`](PRODUCTION_DATABASE.md).
- GitHub repository pushed so the platform can build from it.
- Production secrets ready: `DATABASE_URL`, `JWT_ACCESS_SECRET`,
  `JWT_REFRESH_SECRET`, `ROKTODAN_REDIS_URL` —
  [`ENVIRONMENT_VARIABLES.md`](ENVIRONMENT_VARIABLES.md).

## 2. Platform account setup

1. Create the account (Render or Railway) signed in with the GitHub account/org
   owning the repo.
2. Create/select the **same region** for app + database to avoid cross-region
   latency.
3. Confirm plan limits (instance size, always-on behavior) before go-live.

## 3. GitHub connection

- **Render:** New → Web Service → connect GitHub repo `roktodan-backend`.
- **Railway:** New Project → Deploy from GitHub repo `roktodan-backend`.

Do not deploy yet — configure §4–§6 first.

## 4. Exact configuration steps

### 4.1 Shared build/start commands

| Setting | Value |
|---|---|
| Install | `npm install --legacy-peer-deps` |
| Build | `npx prisma generate && npm run build` |
| Start | `node dist/server.js` |
| Node version | 20.x (pin in settings / `.nvmrc`) |

`npm run build` is `tsc` (`package.json`). Note the known `rootDir: "."` quirk
(`dist/src/**`) in [`DEPLOYMENT.md`](DEPLOYMENT.md) §5 — confirm the first
deployment actually starts before promoting it.

### 4.2 Prerequisite fix (blocker B2)

Move `@prisma/client` from `devDependencies` to `dependencies` in
`package.json` **before** any production-only install — otherwise the runner
crashes with `MODULE_NOT_FOUND` at boot.

### 4.3 Render specifics

- Web Service → Build Command: `npm install --legacy-peer-deps && npx prisma generate && npm run build`
- Start Command: `node dist/server.js`
- Health Check Path: `/api/v1/health`
- Database: use the **internal** `DATABASE_URL` for the app; use the
  **external/direct** URL only for the migration release step (§8).
- Run **one instance** until the rate limiter moves to a shared store (B7) —
  `express-rate-limit` is per-process in-memory.

### 4.4 Railway specifics

- Service variables: same build/start commands as §4.1.
- `DATABASE_URL`: reference the Postgres service's internal URL for the app.
- Healthcheck Path: `/api/v1/health`
- Migrations from your workstation/CI with the public direct URL:
  `railway run npx prisma migrate deploy` (or set `DATABASE_URL` to the direct
  URL for that one command).
- One replica until B7 lands (same in-memory limiter caveat).

### 4.5 Health check

`GET /api/v1/health` → 200. It is liveness-only (does not probe the database),
so also smoke-test OTP + `/me` after first deploy (§10).

## 5. Build commands summary

```bash
npm install --legacy-peer-deps
npx prisma generate
npm run build
node dist/server.js
```

## 6. Environment variables

Set in the service dashboard (Production values only; separate from dev):

Required: `DATABASE_URL` (internal/pooled), `JWT_ACCESS_SECRET`,
`JWT_REFRESH_SECRET`, `ROKTODAN_REDIS_URL`. Recommended: `NODE_ENV=production`.
Full catalogue and traps (`JWT_SECRET` ≠ `JWT_ACCESS_SECRET`, `REDIS_URL` ≠
`ROKTODAN_REDIS_URL`): [`ENVIRONMENT_VARIABLES.md`](ENVIRONMENT_VARIABLES.md).

## 7. Deployment steps

1. Backup, then apply migrations (§8).
2. Push to `main` (auto-deploy) or trigger manually → Production deployment.
3. Run §10 verification; watch service logs 15 min.

## 8. Database migration steps

Separate release step with the **direct** URL — never inside the request path,
never `migrate dev`/`db push`/`migrate reset` in production:

```bash
DATABASE_URL=<direct-url> npx prisma migrate deploy
DATABASE_URL=<direct-url> npx prisma migrate status
```

Order: **backup → migrate deploy → deploy app → smoke test** —
[`PRODUCTION_DATABASE.md`](PRODUCTION_DATABASE.md) §7.

## 9. Domain and HTTPS setup

- **Render:** custom domain in service settings; HTTPS is automatic once DNS
  records from the dashboard are placed at the registrar.
- **Railway:** Settings → Networking → custom domain; HTTPS automatic.
- Assign to Production only. Clients use `https://<API_DOMAIN>`; the origin
  must enter the backend CORS allowlist once B7 lands (today CORS is open
  `cors()`).

## 10. Verification steps

- [ ] `GET https://<API_DOMAIN>/api/v1/health` → 200.
- [ ] `POST /api/v1/auth/otp/request` (test number) → OTP arrives (**blocked
      until B1 real SMS provider**).
- [ ] `POST /api/v1/auth/otp/verify` → tokens; `GET /api/v1/auth/me` → user.
- [ ] `POST /api/v1/auth/refresh` rotation + reuse detection still behave.
- [ ] No OTP/token/`DATABASE_URL` values in logs (JSON logs to stdout required
      in production — today the logger always uses `pino-pretty`).
- [ ] Intended commit SHA / image showing as the live deployment.

## 11. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Boot crash `MODULE_NOT_FOUND @prisma/client` | B2: client in `devDependencies`, pruned install | Move to `dependencies`; re-run `prisma generate` in build |
| ZodError on boot | Missing required var (`ROKTODAN_REDIS_URL` trap) | Set all required vars (§6) |
| Health check failing but app up locally | Wrong health path, or app binding wrong port | Path `/api/v1/health`; listen on platform-provided `PORT` (`server.ts` already reads `process.env.PORT`) |
| `too many clients already` | Direct DB URL / too many instances | Internal/pooled URL; keep one instance |
| Pretty-printed logs, missing fields | `pino-pretty` transport in production | Emit JSON to stdout in prod; redact secrets/PII |
| OTP never arrives | B1 `DevSmsProvider` in production | Ship real SMS provider (see `DEPLOYMENT.md` §1.3) |

## 12. Rollback procedure

- **Render:** Deployments → rollback to previous deploy.
- **Railway:** redeploy previous commit/image.
- Dashboard env edits are **not** reverted by rollback — fix a bad variable
  first. Schema-caused incidents: follow
  [`PRODUCTION_DATABASE.md`](PRODUCTION_DATABASE.md) §12. Re-run §10 after any
  rollback.

**Related:** [`DEPLOYMENT.md`](DEPLOYMENT.md) §9.2 ·
[`VERCEL_DEPLOYMENT.md`](VERCEL_DEPLOYMENT.md) ·
[`PRODUCTION_DATABASE.md`](PRODUCTION_DATABASE.md) ·
[`ENVIRONMENT_VARIABLES.md`](ENVIRONMENT_VARIABLES.md)
