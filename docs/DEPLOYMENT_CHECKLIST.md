# RoktoDan Backend — Deployment Checklist

Gate checklist for every production backend release (Vercel Option A or
Render/Railway Option B). Work top to bottom; **no production deploy until the
Blockers section is fully checked**. Companion runbook:
[`DEPLOYMENT.md`](DEPLOYMENT.md).

## 1. Prerequisites

- [ ] Node.js 20 LTS locally; `npm install --legacy-peer-deps` succeeds.
- [ ] PostgreSQL 16 reachable; pooled app URL + direct migration URL ready —
      [`PRODUCTION_DATABASE.md`](PRODUCTION_DATABASE.md).
- [ ] Correct host chosen (Option B recommended):
      [`RENDER_RAILWAY_DEPLOYMENT.md`](RENDER_RAILWAY_DEPLOYMENT.md) /
      [`VERCEL_DEPLOYMENT.md`](VERCEL_DEPLOYMENT.md).

## 2. Platform account setup

- [ ] Production project/service exists in the same region as the database.
- [ ] Plan limits confirmed (duration/memory/instances) and recorded.

## 3. GitHub connection

- [ ] Repo connected to the platform; correct branch (`main`) deploys Production.
- [ ] `git ls-files .env` prints nothing (`.env` untracked).

## 4. Launch blockers (B1–B7) — all must pass

From [`DEPLOYMENT.md`](DEPLOYMENT.md) §1.3:

- [ ] **B1 SMS:** real production SMS provider wired in `AuthService` (today
      `DevSmsProvider` silently drops OTPs in production). Test OTP received on
      a real number against production config.
- [ ] **B2 Prisma client:** `@prisma/client` moved to `dependencies`;
      production-only install boots (no `MODULE_NOT_FOUND`).
- [ ] **B3 Env names:** compose/platform sets `JWT_ACCESS_SECRET` (not
      `JWT_SECRET`); `ROKTODAN_REDIS_URL` set (not `REDIS_URL`).
- [ ] **B4 Migrations:** `prisma generate` in build + `migrate deploy` release
      step exist in the chosen deploy path; `prisma migrate status` = up to date.
- [ ] **B5 Leaked credential:** previously exposed DB credential rotated;
      `.env` verified untracked.
- [ ] **B6 Secrets:** no placeholder secrets (`replace_with_strong_secret`)
      anywhere in production config.
- [ ] **B7 Hardening:** strict CORS allowlist (web origin in
      [`ENVIRONMENT_VARIABLES.md`](ENVIRONMENT_VARIABLES.md) `WEB_ORIGIN`);
      per-route OTP rate limits (shared store if >1 instance/serverless);
      `trust proxy` set behind TLS terminator.

## 5. Exact configuration steps

- [ ] Entry point correct for the option: `src/server.ts` unchanged (Option B),
      or single `api/index.ts` adapter added (Option A, only if required).
- [ ] Routing/function config in place (Vercel) or build/start/health-path set
      (Render/Railway).

## 6. Build commands

- [ ] `npm install --legacy-peer-deps`
- [ ] `npx prisma generate`
- [ ] `npm run build` — succeeds; `dist` output verified (rootDir quirk §5 of
      runbook).

## 7. Environment variables

- [ ] Production scope only: pooled `DATABASE_URL`, `JWT_ACCESS_SECRET`,
      `JWT_REFRESH_SECRET`, `ROKTODAN_REDIS_URL`, `NODE_ENV=production`.
- [ ] Separate dev/prod credentials; nothing secret committed or logged.

## 8. Database migration steps

- [ ] Backup taken (`pg_dump -Fc`) and restore-tested on scratch DB.
- [ ] `DATABASE_URL=<direct> npx prisma migrate deploy` run as release step.
- [ ] Migration is additive/backward-compatible (rollback stays safe).
- [ ] **Never** `migrate dev`, `db push`, or `migrate reset` in production.

## 9. Domain and HTTPS setup

- [ ] `https://<API_DOMAIN>` resolves with valid TLS; rejecting plain HTTP
      client flows (mobile) verified.
- [ ] DB not publicly exposed; DB network restricted to the app platform.

## 10. Deployment steps

- [ ] Order followed: backup → migrate deploy → deploy app → smoke test.
- [ ] Logs watched 15 min; no OTP/token/`DATABASE_URL` values in logs.

## 11. Verification steps

- [ ] `GET /api/v1/health` → 200.
- [ ] `POST /api/v1/auth/otp/request` → OTP arrives (test number).
- [ ] `POST /api/v1/auth/otp/verify` → tokens; `GET /api/v1/auth/me` → user.
- [ ] `POST /api/v1/auth/refresh` rotation + reuse detection behave;
      logout works.
- [ ] Intended commit SHA live in Production.

## 12. Troubleshooting / Rollback procedure

- [ ] Rollback target identified (previous deployment/image) **before** deploy.
- [ ] Know the path: Vercel promote / Render rollback / Railway redeploy
      previous commit; fix bad env vars first (rollback does not revert them);
      schema incidents → [`PRODUCTION_DATABASE.md`](PRODUCTION_DATABASE.md) §12.
- [ ] Re-run §11 after any rollback.

**Related:** [`DEPLOYMENT.md`](DEPLOYMENT.md) §1.3/§15 ·
[`VERCEL_DEPLOYMENT.md`](VERCEL_DEPLOYMENT.md) ·
[`RENDER_RAILWAY_DEPLOYMENT.md`](RENDER_RAILWAY_DEPLOYMENT.md) ·
[`PRODUCTION_DATABASE.md`](PRODUCTION_DATABASE.md) ·
[`ENVIRONMENT_VARIABLES.md`](ENVIRONMENT_VARIABLES.md)
