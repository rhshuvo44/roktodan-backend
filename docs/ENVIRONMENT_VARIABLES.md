# RoktoDan Backend — Environment Variables

Canonical environment variable reference for `roktodan-backend`. Source of truth
is `src/config/env.ts` (Zod fail-fast validation at boot) cross-checked against
`.env.example`. This file replaces the scattered tables in
[`DEPLOYMENT.md`](DEPLOYMENT.md) §4; code wins where they disagree.

> **Security rules (all environments):** never commit `.env` files; never log
> variable values (`DATABASE_URL`, JWT secrets, SMS keys); use **separate**
> development/staging/production credentials. See
> [`DEPLOYMENT_CHECKLIST.md`](DEPLOYMENT_CHECKLIST.md) for the gate checks.

## 1. Prerequisites

- Node.js 20 LTS; install with `npm install --legacy-peer-deps`.
- A PostgreSQL 16 database (pooled URL for the app, direct URL for migrations —
  [`PRODUCTION_DATABASE.md`](PRODUCTION_DATABASE.md)).
- No production deployment yet: backend is **NOT YET PRODUCTION-READY**
  (blockers B1–B7 in [`DEPLOYMENT.md`](DEPLOYMENT.md) §1.3).

## 2. Platform account setup

Create the account/project on the chosen host first (Vercel, Render, or Railway),
then set variables in that platform's dashboard — never in the repo. Production
values must differ from development values (separate databases, separate JWT
secrets, separate SMS credentials).

## 3. GitHub connection

Not applicable to variable values themselves. Ensure `.env` is git-ignored and
untracked before pushing: `git ls-files .env` must print nothing (blocker B5 —
a live credential was previously present in the working-tree `.env`; rotate it).

## 4. Exact configuration steps

### 4.1 Required variables (app will not boot without these)

| Variable | Used by | Notes |
|---|---|---|
| `DATABASE_URL` | `src/infrastructure/database/prisma.ts` (`@prisma/adapter-pg`); `prisma.config.ts` (CLI) | Pooled URL for the running app; direct URL for `npx prisma migrate deploy`. Always set explicitly — code fallback `postgresql://localhost:5432/roktodan` uses DB name `roktodan` while compose/`.env.example` use `roktodan_db`. Never print or log this value. |
| `JWT_ACCESS_SECRET` | Access tokens (15m default) | Required. ⚠️ Not `JWT_SECRET` — compose sets the wrong name today (blocker B3). Generate a long random secret (see §4.5). |
| `JWT_REFRESH_SECRET` | Rotating refresh tokens (30d default), DB-backed sessions | Required. Must differ from the access secret. |
| `ROKTODAN_REDIS_URL` | Declared in `src/config/env.ts:16` (`z.string()`, no default) — **required at boot**, currently unused downstream | ⚠️ `.env.example` ships `REDIS_URL`, which the app ignores. Set `ROKTODAN_REDIS_URL` in every environment until the mismatch is fixed in code/example. |

### 4.2 Optional variables (have defaults)

| Variable | Default (`.env.example` / `env.ts`) | Notes |
|---|---|---|
| `PORT` | `5000` | Read directly in `src/server.ts` (`process.env.PORT || 5000`), bypassing the Zod schema. Platforms inject their own `PORT` — do not hardcode a different listen port. |
| `NODE_ENV` | `development` | Set `production` in production. ⚠️ With `NODE_ENV=production` + `DevSmsProvider`, OTP codes are silently dropped (blocker B1). |
| `ACCESS_TOKEN_TTL` | `15m` | Parsed by schema. |
| `REFRESH_TOKEN_TTL` | `30d` | Parsed by schema. |
| `WEB_ORIGIN` | `http://localhost:3000` | Declared but **unused** (CORS is currently open `cors()`). This is the future strict-CORS allowlist value — set it to the production web origin when B7 lands. |
| `MOBILE_APP_SCHEME` | `roktodan` | Declared but **unused**. Aligns with mobile `EXPO_PUBLIC_APP_SCHEME`. |

### 4.3 Declared but effectively unused — do not rely on these

| Variable | Reality |
|---|---|
| `OTP_TTL`, `OTP_MAX_ATTEMPTS`, `OTP_RESEND_COOLDOWN` | Parsed by `env.ts`, but OTP behavior is **hard-coded** in `auth.service.ts` (5-min expiry, 5 attempts, 60s cooldown). Changing these vars changes nothing today. |
| `SMS_PROVIDER`, `SMS_API_KEY` | Parsed (provider defaults to `dev`) but **ignored** — `AuthService` always constructs `DevSmsProvider`. A real provider is blocker B1 (§5). |
| `REDIS_URL` | Used by compose/example only. The app requires `ROKTODAN_REDIS_URL`. |

### 4.4 `.env.example` (reproduced — note the bug)

```dotenv
DATABASE_URL=postgresql://roktodan:roktodan_password@localhost:5432/roktodan_db?schema=public
JWT_ACCESS_SECRET=replace_with_strong_secret
JWT_REFRESH_SECRET=replace_with_strong_secret
ACCESS_TOKEN_TTL=15m
REFRESH_TOKEN_TTL=30d
OTP_TTL=5m
OTP_MAX_ATTEMPTS=5
OTP_RESEND_COOLDOWN=60s
SMS_PROVIDER=dev
SMS_API_KEY=
REDIS_URL=redis://localhost:6379
# BUG: code requires ROKTODAN_REDIS_URL, not REDIS_URL (src/config/env.ts:16)
WEB_ORIGIN=http://localhost:3000
MOBILE_APP_SCHEME=roktodan
NODE_ENV=development
PORT=5000
```

Copy to `.env` for local development only; replace every placeholder. Never
commit the filled-in file.

### 4.5 Secret generation and rotation

```bash
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
# or: openssl rand -hex 48
```

- Generate **different** secrets for access vs refresh tokens and per environment.
- Rotating `JWT_ACCESS_SECRET`/`JWT_REFRESH_SECRET` invalidates all outstanding
  tokens (users must re-authenticate via OTP) — schedule with the rollback plan.
- Rotate immediately if a secret ever reaches git, logs, or chat (blocker B5).

## 5. Build commands

Variables are read at process start, not build time (except Prisma generation,
which needs `DATABASE_URL` only for the CLI config, not a live connection):

```bash
npm install --legacy-peer-deps
npx prisma generate
npm run build
npm start            # node dist/server.js — Zod-validates env and fails fast
```

## 6. Environment variables per platform

| Platform | Where to set production values |
|---|---|
| Vercel (Option A) | Project Settings → Environment Variables (Production scope) — [`VERCEL_DEPLOYMENT.md`](VERCEL_DEPLOYMENT.md) §6 |
| Render / Railway (Option B) | Service → Environment — [`RENDER_RAILWAY_DEPLOYMENT.md`](RENDER_RAILWAY_DEPLOYMENT.md) |
| Docker | `env_file` / `--env-file` (never bake into the image); [`DEPLOYMENT.md`](DEPLOYMENT.md) §7 |

Production minimum: pooled `DATABASE_URL`, `JWT_ACCESS_SECRET`,
`JWT_REFRESH_SECRET`, `ROKTODAN_REDIS_URL`, `NODE_ENV=production`.

## 7. Deployment steps (variable-related)

1. Set all variables in the platform dashboard **before** first deploy.
2. Deploy; watch boot logs — a Zod validation error names the missing variable.
3. Never paste production values into git, tickets, or chat. Redact from logs.

## 8. Database migration steps

Migrations use the **direct** `DATABASE_URL` as a separate release step:
`DATABASE_URL=<direct> npx prisma migrate deploy` —
[`PRODUCTION_DATABASE.md`](PRODUCTION_DATABASE.md) §7. Never run
`migrate dev`/`db push`/`migrate reset` in production.

## 9. Domain and HTTPS setup

Variables do not configure TLS. The app speaks plain HTTP on `PORT`; terminate
TLS at the platform/reverse proxy and serve clients via
`https://<API_DOMAIN>` — [`DEPLOYMENT.md`](DEPLOYMENT.md) §8,
[`VERCEL_DEPLOYMENT.md`](VERCEL_DEPLOYMENT.md) §9.

## 10. Verification steps

- [ ] App boots with production variables set (no Zod error).
- [ ] `GET https://<API_DOMAIN>/api/v1/health` → 200.
- [ ] `git ls-files .env` prints nothing; no secret values in logs.
- [ ] OTP request/verify works end-to-end (**blocked until B1** — real SMS).

## 11. Troubleshooting

| Symptom | Cause | Fix |
|---|---|---|
| Boot crash: ZodError / invalid_type undefined | Required var missing (incl. `ROKTODAN_REDIS_URL`) | Set all §4.1 variables in the target environment |
| App ignores `REDIS_URL` | Name mismatch with `env.ts:16` | Set `ROKTODAN_REDIS_URL` |
| Crash-loop under compose | Compose sets `JWT_SECRET` instead of `JWT_ACCESS_SECRET` (B3) | Rename to `JWT_ACCESS_SECRET` |
| OTP never arrives in production | `DevSmsProvider` drops codes when `NODE_ENV=production` (B1) | Ship a real SMS provider (§12 of `DEPLOYMENT.md` §1.3); no env-var workaround exists |
| Everyone logged out (401s) after deploy | JWT secret rotated/changed | Expected on rotation; communicate re-authentication |

## 12. Rollback procedure

Platform rollback restores code, **not** dashboard env edits
([`VERCEL_DEPLOYMENT.md`](VERCEL_DEPLOYMENT.md) §12,
[`RENDER_RAILWAY_DEPLOYMENT.md`](RENDER_RAILWAY_DEPLOYMENT.md)). If the incident
is a bad variable: fix the value first, then redeploy/rollback, then re-run §10.
Secret rotation is one-way — keep the previous secret available until rollback
window closes, stored outside git.

**Related:** [`DEPLOYMENT.md`](DEPLOYMENT.md) §4/§1.3 ·
[`PRODUCTION_DATABASE.md`](PRODUCTION_DATABASE.md) ·
[`VERCEL_DEPLOYMENT.md`](VERCEL_DEPLOYMENT.md) ·
[`RENDER_RAILWAY_DEPLOYMENT.md`](RENDER_RAILWAY_DEPLOYMENT.md)
