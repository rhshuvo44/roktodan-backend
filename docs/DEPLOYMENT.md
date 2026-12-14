# RoktoDan Backend — Production Deployment Runbook

**Project:** RoktoDan (রক্তদান) — Bangladesh blood-donation and donor-connection platform
**Scope:** the backend API only (`roktodan-backend/`). There is no frontend in this repo; `WEB_ORIGIN` in §4 is where a future web app will live. Web/mobile deployment documentation is deferred until those repositories exist.
**Stack:** Node.js 20 · Express 4 · TypeScript (strict) · PostgreSQL 16 + Prisma 7 (`@prisma/adapter-pg`) · Zod · Helmet/CORS/express-rate-limit · Pino · Jest + Supertest (existing suites currently target the retired mock API — see §11).

> Last audited against source: 2026-12-14. Where this document and the code disagree, the code wins — open an issue.

> **Status: NOT YET PRODUCTION-READY.** §1.3 lists seven launch blockers that must be closed before real users connect. Everything after that is the verified runbook for deploying once they are.

---

## Contents

1. [Reality check: live vs. dead code, launch blockers](#1-reality-check-what-is-live-what-is-dead-and-what-blocks-launch)
2. [Architecture](#2-architecture)
3. [Prerequisites](#3-prerequisites)
4. [Environment variables](#4-environment-variables)
5. [Local deployment](#5-local-deployment-bare-metal--dev-server)
6. [Database](#6-database)
7. [Docker deployment (corrected)](#7-docker-deployment-corrected-config)
8. [Reverse proxy & TLS](#8-reverse-proxy--tls)
9. [Backend — Vercel + Alternative Hosting](#9-backend--vercel--alternative-hosting)
   - [Option A: Vercel (serverless)](#option-a-vercel-serverless)
   - [Option B: Render / Railway](#option-b-render--railway)
10. [API reference (live endpoints)](#10-api-reference-live-endpoints-only)
11. [Tests & verification](#11-tests--verification)
12. [CI/CD](#12-cicd)
13. [Backup & restore](#13-backup--restore-runbook)
14. [Operations](#14-operations-runbook)
15. [Go-live checklist](#15-go-live-checklist)
16. [File manifest](#16-file-manifest-deployment-relevant)

---

## 1. Reality check: what is live, what is dead, and what blocks launch

The repo contains **two generations** of API. Only the first is wired up.

### 1.1 Live API (mounted in `src/app.ts`)

`src/app.ts:10-11` mounts exactly two routers. Everything else in `src/` is unreachable from HTTP.

| Base path | Router | File |
|---|---|---|
| `/api/v1/auth` | OTP auth (6 endpoints) | `src/modules/auth/auth.routes.ts` |
| `/api/v1/health` | Health check (1 endpoint) | `src/modules/health/health.routes.ts` |

### 1.2 Dead code — not mounted, do not deploy against these

These files exist and compile, but **`src/app.ts` never imports them**. A request to their paths returns 404.

| File | Would-be purpose | Why it's dead |
|---|---|---|
| `src/routes/auth.ts` | Email/password register + login, in-memory `users[]`, `JWT_SECRET` fallback `roktodan_super_secret_key` | Never mounted; superseded by `src/modules/auth/` |
| `src/routes/donors.ts` | `GET /` donor search over in-memory `donorsStore` | Never mounted; no Prisma `Donor` model exists |
| `src/routes/requests.ts` | `GET/POST /` blood requests over in-memory `requestsStore` | Never mounted; no Prisma `BloodRequest` model exists |
| `tests/auth.test.ts`, `tests/requests.test.ts` | Supertest suites for `/api/auth/*`, `/api/requests` | Exercise the dead routers; they fail against the current `app.ts` (see §11) |

**Consequence:** donor search and blood-request creation are **not part of this release**. Do not write client code, docs, or load tests against `/api/donors` or `/api/requests` until these modules are ported into `src/modules/` with Prisma models and mounted. See the layered-architecture plan (`docs/superpowers/plans/2026-12-14-layered-architecture-plan.md`, Tasks 3–4, still unchecked).

> The dead `src/routes/auth.ts` reads `process.env.JWT_SECRET` with a hard-coded fallback and stores passwords in a process-local array. It must never be mounted in production: users vanish on restart, and there is no revocation.

### 1.3 Launch blockers (must close before production users)

| # | Blocker | Evidence | Fix (detail in sections noted) |
|---|---|---|---|
| B1 | **No production SMS delivery.** OTP login cannot work in production. | `src/infrastructure/sms/provider.ts` — `DevSmsProvider` only `console.log`s when `NODE_ENV !== 'production'` and silently drops the message in production; `src/modules/auth/auth.service.ts:8` always constructs `DevSmsProvider`, ignoring `SMS_PROVIDER`/`SMS_API_KEY` | Implement a real provider behind the `SmsProvider` interface, select it in `AuthService`, fail loudly on misconfiguration (§4, §15) |
| B2 | **Docker image cannot boot.** `@prisma/client` is a **devDependency**, but the runner stage installs production deps only → `MODULE_NOT_FOUND` at startup. The generated client is also never produced/copied into the runner. | `package.json` (devDependencies), `Dockerfile` runner stage | Move `@prisma/client` to `dependencies`; run `prisma generate` in the builder and copy the generated client (or `node_modules`) into the runner (§7.1) |
| B3 | **Compose env bug.** Compose sets `JWT_SECRET`; the code requires `JWT_ACCESS_SECRET` → Zod crash-loop on boot. | `docker-compose.yml`, `src/config/env.ts` | Apply the corrected compose env in §7.1 (use `${JWT_ACCESS_SECRET:?…}` guards) |
| B4 | **No migration step in the image/deploy path.** Neither Dockerfile nor compose runs `prisma generate`/`migrate deploy`; the `prisma` CLI is also a devDependency, so it is absent from the runner. | `Dockerfile`, `docker-compose.yml`, `package.json` | Run `prisma migrate deploy` as an explicit release step (§6.3, §7.3, §12) |
| B5 | **Leaked DB credential in the working tree.** `.env` contains a live Prisma Postgres connection string with an embedded token (prefix `sk_Q076vs…`). | `.env` (gitignored, but tracking unverified) | Rotate the credential now; run `git ls-files .env`; purge history if it was ever committed (§4.1) |
| B6 | **Placeholder secrets everywhere.** `.env.example` and compose use `replace_with_strong_secret`, `roktodan_super_secret_key`, `roktodan_refresh_secret_key`. | `.env.example`, `docker-compose.yml` | Generate distinct 32+ char secrets for `JWT_ACCESS_SECRET` and `JWT_REFRESH_SECRET` via a secrets manager (§4.3) |
| B7 | **CORS is open to all origins, and there are no per-route OTP rate limits.** Any website can call the OTP endpoints; the global 100/15min/IP limit does not stop OTP bombing across IPs. | `src/common/middleware/security.ts` (`cors()`, single global limiter) | CORS allow-list from `WEB_ORIGIN`; add per-route limits on `/otp/request` + `/otp/verify` (§15) |

Secondary auth-service defects to fix before scale (documented in Appendix A, §10.5): the `replacedBySessionId` self-reference bug, `refresh()` not re-checking user status, `logout(sessionId)` lacking an ownership check, and no code writing to the `AuthAuditEvent` table.

---

## 2. Architecture

```
HTTP client ──▶ [TLS reverse proxy, §8] ──▶ Express (src/app.ts, plain HTTP :5000)
                  │  setupSecurity(): helmet() → cors() (open) → rateLimit(100 / 15 min / IP)
                  │  express.json()
                  ├─▶ /api/v1/health ─▶ HealthController.check
                  └─▶ /api/v1/auth ───▶ AuthController ─▶ AuthService ─┬─▶ Prisma (PostgreSQL)
                                                                       ├─▶ DevSmsProvider (console.log, non-prod only)
                                                                       └─▶ JWT utils (jsonwebtoken)
```

| Layer | Files | Responsibility |
|---|---|---|
| Entry | `src/server.ts` | `app.listen(PORT)`; no graceful shutdown, no `try/catch`, no DB health gating |
| App wiring | `src/app.ts` | Security middleware, JSON parsing, router mounts |
| Config | `src/config/env.ts` | Zod-validated env; **importing it throws if `DATABASE_URL`, `JWT_ACCESS_SECRET`, or `JWT_REFRESH_SECRET` is missing** |
| Controllers | `src/modules/*/*.controller.ts` | Zod-parse body, call service, format `{ success, message, data }` / `{ success:false, message, error:{code} }` |
| Services | `src/modules/auth/auth.service.ts` | All business logic: OTP lifecycle, user provisioning, token rotation |
| Middleware | `src/common/middleware/auth.ts` (`requireAuth`, `requireRole`), `security.ts` | Bearer-token verification + DB user re-check; Helmet/CORS/rate-limit |
| Utils | `src/common/utils/{jwt,otp,phone}.ts` | Token sign/verify, OTP generate/hash, BD phone normalization |
| Infrastructure | `src/infrastructure/database/prisma.ts`, `sms/provider.ts`, `logging/logger.ts` | PrismaClient via `@prisma/adapter-pg`; SMS provider interface; Pino logger |
| Schema | `prisma/schema.prisma`, `prisma/migrations/20261214133324_init/` | 5 models, 1 migration (auth only) |
| Prisma config | `prisma.config.ts` | Prisma 7 `defineConfig`; schema path + `DATABASE_URL` datasource |

---

## 3. Prerequisites

| Requirement | Version / notes |
|---|---|
| Node.js | **20 LTS** (Dockerfile pins `node:20-alpine`; no `engines` field or `.nvmrc` in the repo — set 20 yourself) |
| npm | Bundled with Node 20. All installs in this project use `--legacy-peer-deps` (see `Dockerfile`, `README.md`) |
| PostgreSQL | 16 (`postgres:16-alpine` in compose). Any reachable PG ≥ 14 works; the schema uses only standard types |
| Redis | **Declared but unused** — `ioredis`/`redis` are dependencies and compose runs `redis:7-alpine`, but no source file imports either. You may omit Redis entirely at launch; keep `REDIS_URL` set if you want future-proofing |
| Docker (alternative path) | Docker Engine + Compose v2, for §7 |
| TLS / reverse proxy | **Not included in the repo.** Terminate HTTPS with Caddy/Nginx/an ALB in front of port 5000 (§8); the app itself speaks plain HTTP on `PORT`. Mobile clients will reject cleartext traffic |

---

## 4. Environment variables

Validated at boot by `src/config/env.ts` (Zod). Missing a **required** var = the process exits immediately with a Zod error. Copy `.env.example` → `.env` and replace every secret. **Never commit `.env`.**

### 4.1 Required

| Variable | Purpose | Example |
|---|---|---|
| `DATABASE_URL` | Postgres connection string (also read directly by `prisma.config.ts` and `src/infrastructure/database/prisma.ts`). **Note the DB-name mismatch:** the code fallback is `…/roktodan`, while compose creates `roktodan_db`. Always set this explicitly | `postgresql://roktodan:***@host:5432/roktodan_db?schema=public` |
| `JWT_ACCESS_SECRET` | Signs short-lived access tokens (15m) | 32+ random chars — **not** `replace_with_strong_secret` |
| `JWT_REFRESH_SECRET` | Signs rotating refresh tokens (30d). Must differ from the access secret | 32+ random chars |

> **Security incident to action before any deploy (B5):** the local `.env` in the checkout contains a live Prisma Postgres connection string with an embedded token (`sk_Q076vs…`). `.gitignore` lists `.env`, but verify with `git ls-files .env` that it was never committed; if it was, **rotate that credential immediately** and purge it from history. Rotating also means updating every environment that uses it.

### 4.2 Optional (defaults baked into `src/config/env.ts`)

| Variable | Default | Effect |
|---|---|---|
| `PORT` | `5000` | Listen port. Note: `src/server.ts` reads `process.env.PORT` directly, not the validated `env` object |
| `NODE_ENV` | `development` | `production` silences the dev SMS console log (and OTPs are then dropped — B1) |
| `ACCESS_TOKEN_TTL` | `15m` | `jsonwebtoken` `expiresIn` for access tokens |
| `REFRESH_TOKEN_TTL` | `30d` | `jsonwebtoken` `expiresIn` for refresh tokens; the DB session expiry is separately hard-coded to 30 days in `auth.service.ts` — keep them in sync |
| `OTP_TTL` | `5m` | **Declared but effectively unused** — the service hard-codes 5 min (`auth.service.ts:10`). Changing this var alone will not change OTP lifetime |
| `OTP_MAX_ATTEMPTS` | `5` | **Declared but effectively unused** — the service hard-codes 5 (`auth.service.ts:57`). Same caveat |
| `OTP_RESEND_COOLDOWN` | `60s` | **Declared but effectively unused** — the service hard-codes 60s (`auth.service.ts:11`). Same caveat |
| `SMS_PROVIDER` | `dev` | **Unused at runtime today.** `AuthService` always constructs `DevSmsProvider`. Setting this to anything else changes nothing until B1 is fixed |
| `SMS_API_KEY` | _(empty)_ | **Unused** — no real SMS provider exists yet |
| `REDIS_URL` | `redis://localhost:6379` | **Unused** — no Redis client is instantiated anywhere in `src/` |
| `WEB_ORIGIN` | `http://localhost:3000` | **Unused** — CORS is `cors()` with no origin allow-list (B7) |
| `MOBILE_APP_SCHEME` | `roktodan` | **Unused** in current source |

> The three `OTP_*` vars and `SMS_*`/`REDIS_URL`/`WEB_ORIGIN` give a false impression of configurability. They are parsed and validated, then ignored. Treat OTP lifetime (5m), attempts (5), and cooldown (60s) as constants of `src/modules/auth/auth.service.ts:10-11,57` until someone wires `env` through.

### 4.3 Variable-name trap, and generating secrets

`docker-compose.yml` injects **`JWT_SECRET`** (old name), while the code requires **`JWT_ACCESS_SECRET`** (B3). Apply the same care to any platform env you copy from compose.

Generate strong, distinct secrets (never reuse across environments):

```bash
# Node.js (any platform with node/openssl)
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
# or: openssl rand -hex 48
```

Store them in your platform's secrets manager (Render/Railway/Fly env, Docker secrets, `~/.env` with `chmod 600` on a VM). Rotating `JWT_*_SECRET` invalidates **all** issued tokens — users must log in again via OTP. Rotating them is a deliberate, communicated action, not a routine one.

---

## 5. Local deployment (bare metal / dev server)

```bash
cd roktodan-backend

# 1. Install (legacy peer deps are required by this dependency set;
#    a full install includes devDeps, so the local path works today)
npm install --legacy-peer-deps

# 2. Configure
cp .env.example .env        # then edit: real DATABASE_URL + two strong JWT secrets (§4.3)

# 3. Start PostgreSQL (either Docker for just the DB, or any local PG16)
docker compose up -d postgres

# 4. Apply schema + generate client
npx prisma migrate deploy   # applies prisma/migrations/20261214133324_init
#    (fresh DB with no migration history: npx prisma db push — dev only, never production)

# 5. Run
npm run dev                 # ts-node src/server.ts  → http://localhost:5000
# production-style local run:
npm run build && npm start  # tsc → node dist/server.js
```

Verify:

```bash
curl http://localhost:5000/api/v1/health
# {"status":"OK","message":"RoktoDan Backend API is operational","timestamp":"…"}
```

> `npm run dev` uses `ts-node` (devDependency). In production images use `npm start` (`node dist/server.js`) — see §7.
>
> **Build-output warning:** `tsconfig.json` sets `rootDir: "."` with `include: ["**/*.ts"]`, so `tsc` currently emits **both** `dist/server.js` (correct entry) **and** a stale duplicate tree under `dist/src/…`, plus compiled tests and the dead routers. Deploys work via `dist/server.js`, but the image also ships dead code. Tighten `rootDir` to `"src"` and exclude `tests/` before a hardened release (go-live checklist, §15).

---

## 6. Database

- **Engine:** PostgreSQL; ORM Prisma 7 with the `pg` driver adapter (`@prisma/adapter-pg`). Prisma 7 removed the `url` field from `schema.prisma`'s datasource — the URL now comes from `prisma.config.ts` (`DATABASE_URL`) for CLI/migrate and from `src/infrastructure/database/prisma.ts` (`process.env.DATABASE_URL`, fallback `postgresql://localhost:5432/roktodan`) at runtime.
- **Connection pooling:** direct connection per process today. Behind a pooled host (the `.env` comments reference Prisma Postgres pooled URLs), use the pooled `DATABASE_URL` for the app; migrations must use the direct (non-pooled) URL.

### 6.1 Schema reference (`prisma/schema.prisma`)

| Model | Key fields | Purpose / rules |
|---|---|---|
| `User` | `id` uuid PK · `phone` **unique** (E.164 `+8801…`) · `phoneVerifiedAt?` · `role` USER/ADMIN/SUPER_ADMIN (default USER) · `status` ACTIVE/SUSPENDED/DELETED · `preferredLanguage` BN/EN (default BN) · `deletedAt?` soft-delete | Identity is phone-only; no email/password columns exist in the live schema |
| `UserProfile` | `userId` PK/FK→User (Cascade) · `fullName` · `profilePhotoUrl?` · `dateOfBirth?` · `gender?` MALE/FEMALE/OTHER/PREFER_NOT_TO_SAY | 1:1 profile; created separately from User (no endpoint yet) |
| `OtpChallenge` | `phone` · `codeHash` (SHA-256 hex, never plaintext) · `purpose` REGISTRATION/LOGIN · `expiresAt` · `attempts` · `verifiedAt?` · `consumedAt?` | One active challenge per phone+purpose; new request consumes the old |
| `RefreshSession` | `id` (= JWT `sid`) · `userId` FK Cascade · `tokenHash` unique (SHA-256 of refresh JWT) · `expiresAt` · `revokedAt?` · `replacedBySessionId?` | Backs rotation + reuse detection (§10.4) |
| `AuthAuditEvent` | `userId?` FK SetNull · `eventType` · `ipAddress?` · `userAgent?` | **Table exists; no code writes to it yet** — audit emission is not implemented |

Indexes: `User(phone)` unique, `(status)`, `(role)`, `(deletedAt)`; `OtpChallenge(phone,createdAt)`, `(phone,purpose)`, `(expiresAt)`; `RefreshSession(userId)`, `(expiresAt)`, `(revokedAt)`; `AuthAuditEvent(userId)`, `(eventType)`, `(createdAt)`; `UserProfile(fullName)`.

**Not in schema (do not promise clients):** donors, blood groups, requests, donations, admin CRUD. All require new models + migrations.

### 6.2 Migration lifecycle

| Command | When |
|---|---|
| `npx prisma migrate deploy` | **Production/staging:** applies committed migrations, no drift generation |
| `npx prisma migrate dev --name <change>` | Authoring a new migration locally; commit the generated `prisma/migrations/<ts>_<name>/` |
| `npx prisma db push` | Throwaway dev DBs only — **never production** (no migration history) |
| `npx prisma studio` | Inspect data (dev/admin workstation only) |

One migration exists: `20261214133324_init`. Prisma has no automatic down-migrations — rollback of a schema change means restoring a backup or authoring a reverse migration (§13, §14).

### 6.3 Release sequence (run in this order)

1. **Back up the database** (§13) and verify the dump is readable (`pg_restore -l`).
2. Run **`npx prisma migrate deploy`** against the target DB with the **direct** (non-pooled) `DATABASE_URL`. In Docker this is a one-off command from a host/CI that has the `prisma` CLI (§7.3) — it is **not** in the image today (B4).
3. Deploy the new backend image/commit.
4. Smoke-test (§11): health → OTP request → verify → `/me` → refresh/reuse.

---

## 7. Docker deployment (corrected config)

> **Read first (B2 + B3):** as committed, the image cannot serve traffic. The runner installs `--production` deps only, which excludes the devDependency `@prisma/client` → the process dies with `Cannot find module '@prisma/client'`. Compose also injects the wrong JWT var name. Apply the two fixes below to your deploy copy of `Dockerfile`/`docker-compose.yml` (they are documented here, not yet applied to the repo files).

### 7.1 Required fixes

**Fix 1 — dependency placement (do once, in `package.json`):** move `@prisma/client` from `devDependencies` to `dependencies`:

```bash
npm uninstall @prisma/client
npm install @prisma/client@^7.10.1
```

**Fix 2 — corrected `Dockerfile`** (generates the client in the builder, ships it + `dist/` + the Prisma schema/migrations to the runner, runs as non-root):

```dockerfile
# syntax=docker/dockerfile:1
FROM node:20-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm install --legacy-peer-deps
COPY . .
RUN npx prisma generate
RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN apk add --no-cache wget
COPY package.json package-lock.json ./
RUN npm install --omit=dev --legacy-peer-deps
COPY --from=builder /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=builder /app/dist ./dist
COPY prisma ./prisma
COPY prisma.config.ts ./
USER node
EXPOSE 5000
CMD ["node", "dist/server.js"]
```

Notes: `@prisma/client` must be a runtime dependency for the `.prisma` copy to exist in the runner's `node_modules` step (Fix 1). If you prefer a single source of truth, the alternative is copying the builder's whole `node_modules` — simpler but larger and it can leak dev tooling; the selective copy above keeps the runner lean. Runtime `prisma generate` in the runner is *not* used because the `prisma` CLI is a devDependency (B4) — migrations run as a release step (§7.3), not inside the app container.

**Fix 3 — corrected `docker-compose.yml` backend section** (secret guards fail fast instead of crash-looping on Zod; backend binds to localhost because TLS terminates at the proxy, §8):

```yaml
    environment:
      DATABASE_URL: "postgresql://${POSTGRES_USER:-roktodan}:${POSTGRES_PASSWORD:?set a DB password}@postgres:5432/${POSTGRES_DB:-roktodan_db}?schema=public"
      JWT_ACCESS_SECRET: "${JWT_ACCESS_SECRET:?set JWT_ACCESS_SECRET (32+ random chars)}"
      JWT_REFRESH_SECRET: "${JWT_REFRESH_SECRET:?set JWT_REFRESH_SECRET (32+ random chars)}"
      NODE_ENV: "production"
      PORT: "5000"
    ports:
      - "127.0.0.1:5000:5000"   # localhost only; Caddy/Nginx (§8) is the public entrypoint
    healthcheck:
      test: ["CMD-SHELL", "wget -qO- http://127.0.0.1:5000/api/v1/health >/dev/null 2>&1 || exit 1"]
      interval: 30s
      timeout: 5s
      retries: 3
```

Also harden the other services in production compose: bind Postgres (`"127.0.0.1:5432:5432"`) or drop its `ports:` mapping entirely (only the backend talks to it on the compose network), and do the same for Redis — or remove the Redis service until the app uses it. Parameterize `POSTGRES_PASSWORD`; never ship `roktodan_password`.

### 7.2 Run (after §7.1 fixes)

```bash
docker compose up --build -d
docker compose ps            # postgres must be (healthy) before backend starts
docker compose logs -f roktodan-backend
curl http://localhost:5000/api/v1/health
```

| Service | Image / build | Port | Notes |
|---|---|---|---|
| `postgres` | `postgres:16-alpine` | `5432` | Volume `roktodan_db_data`; healthcheck `pg_isready`; credentials must match `DATABASE_URL` |
| `roktodan-backend` | `Dockerfile` (multi-stage, `node:20-alpine`) | `5000` | Builder: install → `prisma generate` → `npm run build`. Runner: prod deps + generated client + `dist/`. `restart: unless-stopped` |
| `redis` | `redis:7-alpine` | `6379` | **Unused by the app** — safe to delete the service and `REDIS_URL` at launch |

Pin image tags in production (`roktodan-backend:<git-sha>`) so rollback is redeploying the previous tag (§14).

### 7.3 Migrations with Docker

The app container has no `prisma` CLI by design (devDependency). Run migrations as a release step **before** starting the new backend version, from CI or an operator workstation that has Node + the repo checked out and network access to the DB:

```bash
# Direct (non-pooled) DATABASE_URL, e.g. via the compose network or a tunnel:
DATABASE_URL="postgresql://roktodan:***@<db-host>:5432/roktodan_db?schema=public" \
  npx prisma migrate deploy
```

(Equivalently, one-off from a builder-stage container on the same Docker network.) Then bring the backend up. **Never** `prisma db push` in production.

### 7.4 Standalone image (any container platform)

```bash
docker build -t roktodan-backend .
docker run --rm -p 5000:5000 \
  -e DATABASE_URL="postgresql://…" \
  -e JWT_ACCESS_SECRET="…" -e JWT_REFRESH_SECRET="…" \
  -e NODE_ENV="production" \
  roktodan-backend
```

Platform mappings: **Render/Railway/Fly.io** — set the three required vars + `NODE_ENV=production` in the platform's secret store, expose port `5000` (or set `PORT` to the platform's injected port), run `prisma migrate deploy` as a release command (§6.3), and put the platform's TLS in front (§8). **VPS** — compose (§7.2) behind Caddy/Nginx with TLS (§8).

---

## 8. Reverse proxy & TLS

The app speaks **plain HTTP** and must not be exposed directly: refresh tokens and OTPs cross this wire. Terminate TLS at a reverse proxy, and bind the app to localhost (compose) or a private network.

### 8.1 Caddy (recommended for a single VPS — automatic HTTPS)

```
api.example.com {
    reverse_proxy 127.0.0.1:5000
    encode gzip
    log {
        output file /var/log/caddy/roktodan.log
    }
}
```

Caddy obtains and renews Let's Encrypt certificates automatically (DNS for `api.example.com` must point at the host first). Reload with `systemctl reload caddy` or `caddy reload --config Caddyfile`.

### 8.2 Nginx + Certbot

```nginx
server {
    listen 80;
    server_name api.example.com;
    location / { return 301 https://$host$request_uri; }
}

server {
    listen 443 ssl http2;
    server_name api.example.com;

    ssl_certificate     /etc/letsencrypt/live/api.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/api.example.com/privkey.pem;

    client_max_body_size 1m;

    location / {
        proxy_pass http://127.0.0.1:5000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Enable with `sudo certbot --nginx -d api.example.com` (issues the cert and can install the redirect), then `sudo nginx -t && sudo systemctl reload nginx`. Renewal is automated by the `certbot` systemd timer — verify with `sudo certbot renew --dry-run`.

### 8.3 Proxy caveats (code-level follow-ups)

- **Rate-limit IPs:** the app never sets `trust proxy`, so behind a proxy `req.ip` is the proxy's address and the 100/15min limit becomes shared across all users. Add `app.set('trust proxy', 1)` in `src/app.ts` (single trusted proxy hop) as part of the hardening pass (§15), and only then rely on per-IP limits.
- **Health checks:** point the proxy/load balancer at `/api/v1/health`. Note it is app-only (no DB probe) — see §15 for the DB-aware readiness follow-up.

---

## 9. Backend — Vercel + Alternative Hosting

Two deployment approaches are documented: **Option A — Vercel** (serverless
functions wrapping the existing Express app) and **Option B — Render /
Railway** (traditional long-running Node.js servers, §9.2). Both keep the same
architecture (§2), environment contract (§4), and database (§6) — only the
hosting/runtime layer differs.

> **Reality check before choosing Option A:** this codebase was written for a
> long-running server (`src/server.ts` calls `app.listen()`), and a traditional
> persistent Express server does **not** work unchanged on Vercel. The good
> news is that `src/app.ts` already exports the configured app without binding
> a port, so adaptation is minimal — an `api/index.ts` re-export adapter is
> added **only if required** by the chosen Vercel runtime (§9.1.1); the existing
> entry point is not modified. Meaningful work is on the database side
> (§9.1.3–§9.1.5: Prisma generate, pooled connections, per-instance caveats),
> which does not exist in the repo today. Option A becomes viable only after
> those are implemented and the pooled-`DATABASE_URL` prerequisite is met; the
> previous "serverless not recommended" caution is now expressed as concrete
> prerequisites (§9.1.5) rather than a blanket verdict. Where the two options
> conflict on operational detail, follow the option you actually deploy.

### Option A: Vercel (serverless)

**How it works:** Vercel runs code as serverless **Functions** — one invocation
per request, scaling to zero when idle. Express is not run with `listen()`
serverlessly; the existing Express app (`src/app.ts` default export) is
exported from an entry file under `api/` and Vercel invokes it per request. A
`vercel.json` **rewrite** routes every `/api/*` path to that single function,
so the mounted routers in `src/app.ts` (`/api/v1/auth`, `/api/v1/health`)
handle the request exactly as they do under Docker — no route code changes.
**Do not assume the `src/server.ts` listening bootstrap works unchanged on
Vercel:** it stays reserved for local/Docker/Option B, and the Express entry
point is adapted only if the chosen Vercel runtime requires an exported
handler (§9.1.1) — which it does, but as a thin adapter, not a rewrite.

#### 9.1.1 Entry point (serverless function)

**Adapt the Express entry point only if required.** `src/app.ts` already
exports the fully configured Express app (`export default app`) without
binding a port, and `src/server.ts` (the `app.listen()` bootstrap) remains
unchanged for local/Docker/Option B. Vercel's Node.js runtime only needs an
exported `(req, res)` handler at a discoverable location, so the minimal
adaptation — only if/when you choose Option A — is a thin new adapter file
that re-exports the existing app. Nothing in `src/app.ts`, `src/server.ts`,
or the routes changes:

```ts
// api/index.ts — Vercel serverless entry point (new file; add only for Option A)
import app from '../src/app';
export default app;
```

- **Only if required:** if a future Vercel runtime/build mode ever invokes
  `src/app.ts` directly, drop this file — the adapter exists solely to satisfy
  Vercel's file-based function discovery. Do not instrument or fork the app
  for serverless; the adapter is a re-export, not a wrapper.
- **Never call `app.listen()` here.** Importing the app runs
  `src/config/env.ts` validation and `setupSecurity()` (`helmet` + `cors()`
  + in-memory rate limiter) at module load — that is expected, and it is the
  cost counted in the cold-start caveat (§9.1.5).

#### 9.1.2 Routing and function configuration (`vercel.json`)

Create `vercel.json` at the repository root:

```json
{
  "rewrites": [
    { "source": "/api/(.*)", "destination": "/api/index" }
  ],
  "functions": {
    "api/index.ts": {
      "maxDuration": 30,
      "memory": 1024
    }
  },
  "regions": ["<region-near-database>"]
}
```

- **Rewrites:** every `/api/*` request is rewritten to the single
  `api/index.ts` function; Express then does its normal versioned routing.
  The destination must match the entry file (`/api/index` for `api/index.ts`).
  Current Vercel configuration replaces the legacy `builds`/`routes` style —
  do not copy old blog-post configs that use them.
- **`functions`:** sets the function's max execution duration and memory.
  `maxDuration: 30` comfortably covers OTP/JWT request handling; raise it
  only with a plan reason (platform ceilings and plan limits apply — verify
  against current Vercel docs at deploy time). Explicit values beat silent
  defaults.
- **`regions`:** pin the function region **close to the PostgreSQL instance**
  (the default `iad1` adds latency to every query if the database is
  elsewhere). Put DB and functions in the same region.
- File-based routing in `/api` also exists, but the single-entry + rewrite
  pattern above is preferred here: one function, zero duplicated route
  definitions, and the existing Express routers stay the single source of
  truth.

#### 9.1.3 Build (Prisma client generation)

A serverless function needs the generated Prisma client bundled with the code.
The repo's `build` script (`tsc`) does **not** generate it, and the
`@prisma/client` devDependency problem (blocker B2, §1.3) would break the
function bundle. Before the first Vercel deploy:

1. Move `@prisma/client` to `dependencies` (same fix as §7.1 Fix 1).
2. Override the build command (Project Settings → Build, or `buildCommand` in
   `vercel.json`) to:

   ```bash
   npx prisma generate && npm run build
   ```

   `npm run build` still emits `dist/` (used by Option B); the function entry
   `api/index.ts` is compiled by Vercel's own TypeScript handling. If the
   build fails on `api/index.ts`, check that `tsconfig.json` includes it
   (its current `include: ["**/*.ts"]` already does).

#### 9.1.4 Environment variables and database

Set the §4 variables in **Project Settings → Environment Variables**
(Production **and** Preview scopes; never commit them):

| Variable | Vercel value |
|---|---|
| `DATABASE_URL` | **Pooled** connection URL for the function runtime (§9.1.5) — transaction-mode pooling (PgBouncer-style) for serverless. The direct URL is used only by the migration step (§9.1.6) |
| `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET` | Same strong secrets as §4.3 — copy values, don't regenerate per platform (rotation invalidates every session) |
| `NODE_ENV` | `production` |
| `PORT` | Not used — serverless functions don't bind ports (leave unset) |

The database itself is **not** hosted by Vercel: use a managed PostgreSQL
reachable from the function region (the pooled/direct URL pair in §6.3
applies unchanged).

#### 9.1.5 Serverless limitations, connection pooling & database considerations

> **Do not assume a traditional persistent Express server works unchanged on
> Vercel.** Option A is a request/response function model: no long-lived
> process, no `listen()` socket of your own, no guaranteed warm state between
> invocations. The adapters above make the *code* run; the items below are the
> runtime/database consequences you must accept or fix first. **Ensure OTP,
> JWT, Prisma, and the API routes are verified on the serverless deployment
> (§9.1.6 smoke step) before sending real traffic.**

1. **Connection pooling — required.** The current
   `src/infrastructure/database/prisma.ts` constructs one `PrismaClient`
   (via `@prisma/adapter-pg` + `pg`) with a **direct** per-process connection
   string. Under serverless concurrency each instance opens its own pool and
   the database's `max_connections` is exhausted quickly. Two fixes, both
   expected before go-live, beyond the adapter: (a) point `DATABASE_URL` at
   a transaction-mode **pooler** (PgBouncer-style, §9.1.4), and (b) cache one
   `PrismaClient` on `globalThis` in `prisma.ts` so warm invocations reuse
   it instead of constructing new clients per invocation. Migrations never
   use the pooled URL — §9.1.6 keeps them on the direct URL (§6.3).
2. **Prisma in serverless specifically.** `prisma generate` must run at build
   (§9.1.3) and `@prisma/client` must move to `dependencies` (B2), because
   the generated client is bundled into the function. Prisma's engine/binary
   footprint is the usual cold-start and bundle-size risk here: keep
   deployment payload lean, avoid importing the whole client graph into
   paths that don't need it, and verify the first deployed bundle actually
   bundles the generated client (a missing `.prisma` output surfaces as a
   runtime import error, not a build error).
3. **In-memory rate limiting is per-instance, not global.**
   `setupSecurity()` (`helmet` + open `cors()` + `express-rate-limit`,
   100 req/15 min/IP) keeps counts in process memory. With many concurrent
   function instances an attacker effectively gets that budget **per
   instance**, and OTP endpoints have no per-route limits (B7). Expected
   before public traffic: a shared-store limiter (Redis/Upstash) behind the
   existing limiter slot, plus per-route OTP limits — a prerequisite for
   Option A, not an optional extra.
4. **Pino pretty transport is wrong for serverless logs.** `logger.ts` always
   uses `pino-pretty` (dev-oriented, writes ANSI/pretty lines). In
   production mode emit JSON to stdout so Vercel's log stream captures
   structured lines (§8.3/§15 already track this; mandatory under Option A).
   Never log OTP codes, tokens, or `DATABASE_URL` in any mode.
5. **Cold starts & lifetime.** First invocation after idle pays module load:
   env validation, middleware setup, Prisma client init, and TLS+auth to the
   database. Expect noticeably slower first responses and no state carried
   between invocations beyond what you store in the database/pooler. Keep the
   DB in-region (§9.1.2) to bound this.
6. **No graceful shutdown / no persistent background work.** There are no
   servers to drain, no cron/workers, and no in-process queues in this
   codebase today; nothing in the live API needs long-lived connections, so
   stateless OTP/JWT/Prisma request handling fits — provided items 1–3 are
   done. Response-scoped `waitUntil`-style work is out of scope unless a
   future feature truly needs it.
7. **Function limits.** Requests are bounded by `maxDuration`, payload size,
   memory, and plan execution limits (§9.1.2 sets 30s/1024MB). Current
   endpoints are small JSON calls, so this is a non-issue at current scope;
   re-check before adding uploads, large exports, or report generation.

#### 9.1.6 Deploy, migrations, and rollback (Option A)

1. **Connect / import:** Vercel dashboard → **Add New → Project → Import**
   this repository; Root Directory `.`; framework **Other/Node.js** (the
   `api/` entry + `vercel.json` above are detected automatically). Apply
   §9.1.3 build command and §9.1.4 variables before the first deploy.
2. **Attach the domain:** Project Settings → Domains (§8 covers TLS for
   Option B; on Vercel HTTPS is automatic once DNS points at the project).
   Record the resulting API hostname consistent with the web app's
   `NEXT_PUBLIC_API_URL` (web runbook §1.6).
3. **Migrations are a separate release step — never a build step.** Run
   `npx prisma migrate deploy` with the **direct** (non-pooled)
   `DATABASE_URL` per the §6.3 sequence (backup → migrate → deploy → smoke),
   mirroring §7.3. The `prisma` CLI is a devDependency and is not bundled
   into the function.
4. **Rollback:** promote the previous production deployment in the Vercel
   dashboard (same pattern as the web runbook §1.9) or redeploy the previous
   commit. As always, code rollback does not roll back schema — follow §14.
5. **Smoke-test OTP, JWT, Prisma, and the API routes on the serverless
   deployment before real traffic** (mirror §11, against the Vercel URL):
   `GET /api/v1/health` → request OTP → OTP SMS arrives (backend B1 must be
   fixed — `DevSmsProvider` drops codes in production) → verify → protected
   `GET /api/v1/auth/me` with the access token → refresh rotation → logout.
   If OTP cannot be delivered in the serverless environment, Option A is not
   live-capable regardless of build success.

### Option B: Render / Railway

Traditional Node.js hosting: the codebase's native shape — one (or more)
long-running processes running `app.listen()` from `src/server.ts`. This is
the **recommended default** for this API: no adapter, no entry-point change,
predictable latency (no cold starts), and in-memory limits behave as written
at the default single instance. Render and Railway are documented in detail
below; the same commands apply to any host that gives you a build step,
environment variables, and a start command (Fly.io, a plain VPS, bare metal —
§9.2.4).

#### 9.2.1 The traditional Node.js server model (shared by all Option B hosts)

**No adaptation required.** Unlike Option A, nothing about the Express entry
point changes: `src/server.ts` binds `process.env.PORT` (fallback `5000`) and
serves indefinitely. You only supply config through environment variables
(§4) and keep PostgreSQL reachable.

| Purpose | Command | Why / caveats |
|---|---|---|
| Install + generate (build) | `npm install --legacy-peer-deps && npx prisma generate` | `--legacy-peer-deps` works around the `@types/express ^5` vs Express 4 peer skew. `prisma generate` is **mandatory** (blocker B4) — `tsc` alone ships no client. Until B2 is fixed this must be a **full** install (incl. devDependencies, where `@prisma/client` currently lives) |
| Build | `npm run build` | `tsc` → `dist/`. Note the known duplicate output (`dist/src/**`, §15); verify `dist/server.js` exists after build |
| Start | `node dist/server.js` | Identical to `npm start`. Binds the platform-injected `PORT` — never hardcode 5000 when the platform sets `PORT` |
| Migrations (release step) | `npx prisma migrate deploy` | Run **before** the new process serves traffic, with the **direct** `DATABASE_URL`, per §6.3. Never put it in the start command |

- **Environment variables:** set the §4 contract in the platform's env UI —
  `DATABASE_URL`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`,
  `NODE_ENV=production` minimum; copy the same JWT secrets as production
  (§4.3 — regenerating per platform invalidates every session). `PORT` is
  injected by Render/Railway; leave it to the platform.
- **Health checks:** point the platform's health-check setting at
  `GET /api/v1/health`. Caveat: the endpoint is app-only (no DB probe, §10) —
  adequate as a **liveness** check; do not treat a green check as proof the
  database path works (smoke per §11 after deploy).
- **TLS:** Render/Railway terminate HTTPS on assigned/custom domains
  automatically; no certificates to manage. Self-hosted/Docker stays §8.

#### 9.2.2 Render

1. **New Web Service** from the GitHub repo (Root Directory `.`, Runtime
   **Node**). Alternatively use **Docker** and the corrected Dockerfile
   (§7.1) if you prefer image-based deploys — the rest of this section is
   unchanged.
2. **Build Command:** `npm install --legacy-peer-deps && npx prisma generate && npm run build`
   **Start Command:** `node dist/server.js`
   Pin Node 20+ (via `engines`/`.nvmrc` or `NODE_VERSION`) so local and
   build versions match.
3. **Environment variables:** add the §4 variables as secrets
   (`DATABASE_URL`, both JWT secrets, `NODE_ENV=production`). Do not set
   `PORT` — Render injects it and the app honors it.
4. **PostgreSQL:** add a Render PostgreSQL database (or point at external
   PG16). Use its **internal** connection string for the app and the
   **external/direct** string for migrations run from your machine (§6.3).
5. **Health check:** Settings → **Health Check Path** = `/api/v1/health`.
6. **Migrations:** use the plan's pre-deploy/release command if available —
   `npx prisma migrate deploy` with the direct URL (§6.3 sequence: backup →
   migrate → deploy → smoke §11). Requires the `prisma` CLI present at that
   stage (full install, §9.2.1).
7. **Caveats:** keep **one instance** until the shared-store rate limiter
   exists (B7 — replicas multiply the in-memory budget just like serverless
   instances, §9.1.5); avoid free/ephemeral tiers for production (spin-down
   causes cold starts and can drop in-flight OTP flows mid-verify).

#### 9.2.3 Railway

1. **New Project → Deploy from GitHub repo** (or `railway link` for an
   existing checkout). Railway detects Node/Nixpacks; override explicitly:
2. **Build Command:** `npm install --legacy-peer-deps && npx prisma generate && npm run build`
   **Start Command:** `node dist/server.js`
   (Equivalent to the repo's `npm start`; explicit values survive detection
   changes.) Pin Node 20+ via `engines`/`.nvmrc` or the service's Node
   version setting.
3. **Environment variables:** set the §4 contract as project/service
   variables (`DATABASE_URL`, both JWT secrets, `NODE_ENV=production`).
   Railway injects `PORT` — leave it unset in your variables.
4. **PostgreSQL:** add a Railway PostgreSQL service. The app uses the
   **internal** `DATABASE_URL` reference; run migrations (§6.3) with the
   **public/direct** URL (e.g. `railway run npx prisma migrate deploy`
   from a linked checkout, or a release command) — never against the pooled
   or start-command path.
5. **Healthcheck:** service Settings → **Healthcheck Path** = `/api/v1/health`.
   HTTPS is automatic on the assigned `*.up.railway.app` domain or your
   custom domain.
6. **Caveats:** same as Render — **one replica** until B7's shared limiter
   lands; the filesystem is ephemeral (fine: this app stores nothing on
   disk); keep the app service and PostgreSQL in the same region/location
   to bound query latency.

#### 9.2.4 Docker + VPS and bare metal (self-hosted Option B)

Unchanged from the established self-host path:

- **Docker + VPS (recommended self-host):** §7 compose + §8 Caddy/Nginx on
  one host — simplest ops story for this API's size. Bind the app to
  `127.0.0.1:5000`; PostgreSQL/Redis reachable only on the compose network.
- **Render / Railway / Fly.io via Docker image:** build the corrected
  Dockerfile (§7.1) instead of the native commands above; §4 env as
  platform secrets (honor the injected `PORT`); `prisma migrate deploy` as
  the release/pre-deploy command (§6.3); platform Postgres (direct URL for
  migrations, pooled URL for the app if offered) and platform TLS.
- **Bare-metal Node (no Docker):** Node 20 + local/managed PG16 →
  `npm ci --legacy-peer-deps` (full install, incl. devDeps for `prisma`),
  `npx prisma generate && npx prisma migrate deploy`, `npm run build`, run
  `node dist/server.js` under systemd or PM2 with `NODE_ENV=production` and
  the §4 env in an `EnvironmentFile` (`chmod 600`). Put §8 in front.

Shared rules for every Option B target: env per §4, migrations per §6.3
(backup → `migrate deploy` with direct URL → deploy image/process → smoke per
§11), TLS per §8 or platform TLS, secrets via the platform store — never
committed. Choose Option A (§9.1) only when the §9.1.5 prerequisites (pooled
DB, global rate limiting, JSON logging) are implemented.

---

## 10. API reference (live endpoints only)

Base URL: `https://<host>` (TLS, §8) → app port `5000` · All bodies JSON · Auth header: `Authorization: Bearer <accessToken>` where marked 🔒.

**Envelope:** success → `{ success:true, message, data }`; failure → `{ success:false, message, error:{ code } }`. Note the inconsistency: auth errors put the machine code in **both** `message` and `error.code` (e.g. `INVALID_PHONE`), while the auth middleware uses human messages (`Unauthorized`, `INVALID_TOKEN`). **Clients must branch on `error.code`, never on `message`.**

**Global middleware (`src/common/middleware/security.ts`):** Helmet headers · CORS **open to all origins** (B7) · rate limit **100 requests / 15 min / IP** (applies to health too) → `429` with a plain-text body.

| # | Method & path | Auth | Success | Errors (HTTP · code) |
|---|---|---|---|---|
| 1 | `GET /api/v1/health` | — | `200` `{status:"OK", message, timestamp}` | — (in-process only; does **not** check DB/Redis) |
| 2 | `POST /api/v1/auth/otp/request` | — | `200` `{challengeId}` | `400` · `INVALID_PHONE`, `RESEND_COOLDOWN` (60s), Zod errors |
| 3 | `POST /api/v1/auth/otp/verify` | — | `200` `{user, accessToken, refreshToken}` | `400` · `INVALID_PHONE`, `INVALID_OTP`, `OTP_EXPIRED`, `OTP_ATTEMPTS_EXCEEDED`, `USER_SUSPENDED` |
| 4 | `POST /api/v1/auth/refresh` | refresh token in body | `200` `{accessToken, refreshToken}` | `401` · `INVALID_REFRESH`, `REFRESH_REUSE_DETECTED`, JWT errors |
| 5 | `POST /api/v1/auth/logout` 🔒 | Bearer | `200` `{}` — revokes `body.sessionId` if given (see §10.5 caveat) | `400` on service error |
| 6 | `POST /api/v1/auth/logout-all` 🔒 | Bearer | `200` `{}` — revokes every session of the user | `400` on service error |
| 7 | `GET /api/v1/auth/me` 🔒 | Bearer | `200` `{user}` (includes `profile` if present) | `400` on service error |

### 10.1 OTP flow

```
POST /otp/request {phone, purpose}  ─▶ normalize BD phone (+8801…) ─▶ cooldown check ─▶ consume prior codes
                                    ─▶ create OtpChallenge (SHA-256 hash, 5m expiry) ─▶ SMS
POST /otp/verify  {phone, code(6), purpose} ─▶ latest unconsumed challenge ─▶ attempts/expiry checks
                                    ─▶ hash compare ─▶ mark verified+consumed ─▶ find-or-create User
                                    ─▶ issue access(15m) + refresh(30d, stored hashed w/ sid)
```

- **Phone formats accepted** (`src/common/utils/phone.ts`): `01XXXXXXXXX`, `8801XXXXXXXXX`, `+8801XXXXXXXXX` (spaces/hyphens stripped) → stored as `+8801…`. Anything else → `INVALID_PHONE`.
- **Purpose** is `REGISTRATION` or `LOGIN` (Zod enum). Both purposes currently behave identically in `verifyOtp` — first successful verify creates the user regardless of purpose. The distinction only scopes cooldown/consumption.
- **SMS delivery:** `DevSmsProvider` prints `[DEV SMS] OTP for <phone>: <code>` to stdout **only when `NODE_ENV !== 'production'`** and silently drops the message in production. **Production cannot log users in until a real provider is implemented** behind the `SmsProvider` interface (`sendOtp(phone, code)`) and selected in `AuthService` — blocker B1.
- **OTP generation** uses `Math.random()` (not `crypto.randomInt`) in `src/common/utils/otp.ts` — acceptable for a 6-digit code with 5 attempts/5m + rate limiting, but upgrade to CSPRNG before scale.

### 10.2 Token model

| Token | Signing secret | TTL | Claims | Storage |
|---|---|---|---|---|
| Access | `JWT_ACCESS_SECRET` | 15m | `sub`=userId, `role` | Client-held; verified statelessly, **but** `requireAuth` re-fetches the user and rejects SUSPENDED/deleted accounts on every request |
| Refresh | `JWT_REFRESH_SECRET` | 30d | `sub`, `role`, `sid`=sessionId | SHA-256 hash in `RefreshSession`; raw token only ever held by client |

Refresh tokens travel in JSON **request/response bodies** (not cookies) today. Acceptable for mobile clients; for a future web app prefer `httpOnly`, `Secure`, `SameSite` cookies and document the client contract either way (§15).

### 10.3 Refresh rotation & reuse detection

Each `/refresh` revokes the presented session, mints a new `sid` + refresh token, and links them via `replacedBySessionId`. Presenting an already-rotated (hash-mismatched) refresh token revokes **all** of the user's sessions and returns `REFRESH_REUSE_DETECTED` — treat any occurrence as a compromised-token signal and force re-authentication client-side.

### 10.4 Client contract notes

- Store the refresh token securely (mobile keychain/keystore; web: see §10.2). Send it **only** to `POST /api/v1/auth/refresh` (and never in `Authorization`).
- On `401 INVALID_REFRESH` or `REFRESH_REUSE_DETECTED`: clear tokens and return the user to OTP login.
- `logout` accepts an optional `sessionId` in the body; if omitted it revokes nothing (still returns `200`). Clients that want a real logout should pass the current `sid` (from the refresh token) or call `logout-all`. See the ownership caveat in §10.5.
- Unknown paths currently return Express's default HTML 404 (no JSON catch-all yet) — clients must not parse error bodies from 404s.

### 10.5 Known auth-service defects (fix before scale)

Verified in `src/modules/auth/auth.service.ts` during the 2026-12-14 audit:

1. **Self-referential rotation link (line 90):** on refresh, the old session's `replacedBySessionId` is set to `payload.sid` — its *own* id — instead of the new session's id. Rotation/reuse detection still works, but the audit chain is wrong. Fix: set it to the new session id.
2. **`refresh()` does not re-check user status:** unlike `requireAuth`, the refresh path never loads the user, so a SUSPENDED user's refresh still mints fresh tokens (access calls then fail at `requireAuth`, but sessions keep rotating). Fix: load the user and reject non-`ACTIVE` in `refresh()` too.
3. **`logout(sessionId)` has no ownership check:** any authenticated caller who learns a session id could revoke it. Session ids are unguessable UUIDs, so risk is low today, but fix by scoping the revoke to the caller's `userId`.
4. **`requestOtp` ignores its `ip` argument**, and **nothing writes to `AuthAuditEvent`**: there is currently no audit trail of OTP requests/verifies/logins. Fix by emitting audit events in the service (the table and indexes already exist).

### 10.6 Worked example

```bash
# 1) request OTP (dev: read the code from server stdout)
curl -s -X POST localhost:5000/api/v1/auth/otp/request \
  -H 'Content-Type: application/json' \
  -d '{"phone":"01711111111","purpose":"LOGIN"}'
# → {"success":true,"message":"OTP sent","data":{"challengeId":"…"}}

# 2) verify
curl -s -X POST localhost:5000/api/v1/auth/otp/verify \
  -H 'Content-Type: application/json' \
  -d '{"phone":"01711111111","code":"123456","purpose":"LOGIN"}'
# → {"success":true,"message":"Authentication successful",
#    "data":{"user":{…},"accessToken":"…","refreshToken":"…"}}

# 3) authenticated call
curl -s localhost:5000/api/v1/auth/me -H "Authorization: Bearer <accessToken>"
```

---

## 11. Tests & verification

```bash
npm test          # jest + ts-jest, testMatch **/tests/**/*.test.ts
npm run typecheck # tsc --noEmit (also aliased as `npm run lint` — there is no ESLint)
npm run build     # tsc → dist/
```

⚠️ **The existing suites do not pass against the live app and must not be used as a deploy gate.** `tests/auth.test.ts` expects `POST /api/auth/register|login` and `tests/requests.test.ts` expects `POST/GET /api/requests` (the unmounted mock routers of §1.2, with `{token,user}` / `{count,requests}` shapes). The live app serves `/api/v1/auth/otp/*` with the `{success,data}` envelope. Before release: rewrite suites against `/api/v1/auth/*` (OTP request/verify against a disposable Postgres, refresh rotation, reuse detection, `requireAuth` suspension checks) or port the mock modules and mount them. `package.json` also carries Vitest deps (`vitest`, `@vitest/coverage-v8`) with no config or tests — Jest is the only configured runner. Do not fabricate passing-test claims for a release until the suites are rewritten and green.

**Pre-deploy smoke checklist (run against staging, then again after production deploy):**

1. `GET /api/v1/health` → `200 OK`.
2. `POST /api/v1/auth/otp/request` with a valid BD number → `200`, code delivered (dev logs / SMS provider dashboard).
3. `POST /api/v1/auth/otp/verify` → tokens issued; `GET /api/v1/auth/me` with access token → `200`.
4. `POST /api/v1/auth/refresh` → new pair issued; replaying the old refresh token → `401 REFRESH_REUSE_DETECTED`.
5. Suspend a test user in DB (`status='SUSPENDED'`) → previously issued access token now rejected by `/me`.
6. `docker compose ps` → postgres `(healthy)`, backend `(healthy)`; `docker compose logs` shows no Zod/env errors and no `MODULE_NOT_FOUND`.

---

## 12. CI/CD

No pipeline exists in the repo today. The following is the intended **GitHub Actions** shape — adapt names/secrets to your host. Key principles: typecheck + build always gate; tests gate **once rewritten** (§11); migrations run as an explicit release step before the new backend goes live (§6.3); images are immutable and tagged by commit SHA for rollback (§14).

### 12.1 CI workflow (`.github/workflows/ci.yml`)

```yaml
name: CI
on: [push, pull_request]

jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20, cache: npm }
      - run: npm install --legacy-peer-deps
      - run: npm run typecheck
      # - run: npm test   # enable only after suites are rewritten green (§11)
      - run: npm run build
      - name: Build image (smoke: catches the B2 class of failure)
        run: docker build -t roktodan-backend:ci .
```

### 12.2 Release workflow (`.github/workflows/release.yml`, on tag or manual dispatch)

```yaml
name: Release
on:
  workflow_dispatch:
  push: { tags: ["v*"] }

jobs:
  release:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20, cache: npm }
      - run: npm install --legacy-peer-deps
      - run: npm run typecheck && npm run build
      # 1) Back up prod DB (§13) — managed snapshot or pg_dump artifact. REQUIRED.
      - name: Build & push image
        run: |
          docker build -t ghcr.io/<owner>/roktodan-backend:${{ github.sha }} .
          echo "${{ secrets.GHCR_TOKEN }}" | docker login ghcr.io -u ${{ github.actor }} --password-stdin
          docker push ghcr.io/<owner>/roktodan-backend:${{ github.sha }}
      # 2) Migrate (direct DATABASE_URL secret) BEFORE switching the backend:
      - name: Migrate
        env: { DATABASE_URL: "${{ secrets.DATABASE_URL_DIRECT }}" }
        run: npx prisma migrate deploy
      # 3) Deploy: update the host (SSH/compose pull, platform CLI, …) to the new
      #    image tag, then smoke-test GET /api/v1/health (§11). Rollback = previous tag (§14).
```

Notes: keep `DATABASE_URL_DIRECT` (migrations, non-pooled) and the app's pooled `DATABASE_URL` as separate secrets where the host offers both (§6). Image tags are the git SHA — never `:latest` in production compose. If deploying by SSH + compose, the host step is `docker compose pull` + `docker compose up -d` with the pinned tag, followed by the §11 smoke curl through the §8 proxy.

---

## 13. Backup & restore runbook

Backups are **part of every deploy** (§6.3 step 1), not an afterthought. There is one stateful component: PostgreSQL (Redis is unused; the app is stateless given env + image).

### 13.1 Taking a backup

Compose-hosted Postgres (preferred — creates a custom-format dump):

```bash
mkdir -p ~/roktodan-backups
docker compose exec -T postgres pg_dump -U roktodan -d roktodan_db -Fc \
  > ~/roktodan-backups/roktodan_db-$(date +%Y%m%d-%H%M%S).dump
```

Verify the dump is readable before relying on it:

```bash
docker compose exec -T postgres pg_restore -l < ~/roktodan-backups/roktodan_db-<stamp>.dump | head
```

Managed Postgres: take a provider snapshot **and** confirm it completed. Copy dumps **off-host** (object storage / another machine) — a backup on the same disk as the database does not survive disk/host loss. Suggested retention: daily dumps kept 14 days, weekly kept 8 weeks (adjust to your compliance needs; document the actual schedule you set).

### 13.2 Restoring

> **Restore overwrites data.** Stop the backend first, and be certain you are restoring the intended dump into the intended database.

```bash
# 1) Stop writers
docker compose stop roktodan-backend

# 2) Restore (clean = drop existing objects first)
docker compose exec -T postgres pg_restore -U roktodan -d roktodan_db --clean --if-exists \
  < ~/roktodan-backups/roktodan_db-<stamp>.dump

# 3) Sanity-check row counts
docker compose exec -T postgres psql -U roktodan -d roktodan_db \
  -c 'SELECT count(*) FROM "User";'

# 4) Start the backend, re-run the §11 smoke checklist
docker compose up -d roktodan-backend
```

### 13.3 Restore drills

Before go-live, restore the latest backup into a **scratch database on a scratch host** and run the §11 smoke checklist against it. An untested backup is a hope, not a backup. Re-drill quarterly.

---

## 14. Operations runbook

| Task | Command / action |
|---|---|
| Dev run | `npm run dev` (ts-node) |
| Prod build + run | `npm run build && npm start` (or Docker, §7) |
| Type-check | `npm run typecheck` |
| Tests | `npm test` (see §11 warning — not a deploy gate until rewritten) |
| Apply migrations | `npx prisma migrate deploy` (§6.3 sequence) |
| Author migration | `npx prisma migrate dev --name <change>` → commit `prisma/migrations/<ts>_<name>/` |
| Inspect DB | `npx prisma studio` (workstation) or `psql "$DATABASE_URL"` |
| Logs | `docker compose logs -f roktodan-backend` / journald. Pino is pretty-printed in all environments today — switch to JSON stdout for production aggregation (§15). OTP codes appear in logs **only** outside production |
| Health probe | `GET /api/v1/health` (app-only; for DB-aware readiness see §15) |
| Make a user ADMIN | `UPDATE "User" SET role='ADMIN' WHERE phone='+8801…';` (no admin endpoints exist yet; `requireRole('ADMIN')` guards future routes) |
| Suspend / restore user | Set `status='SUSPENDED'` / `'ACTIVE'` — takes effect on the very next authenticated request (`requireAuth` re-checks DB). Note: refresh (§10.5 #2) does not re-check yet |
| Force global logout | `POST /api/v1/auth/logout-all` as the user, or `UPDATE "RefreshSession" SET "revokedAt"=now() WHERE "userId"='…';` |
| **Rollback (app)** | Redeploy the previous image tag (§12 tags by SHA): `docker compose pull` + `up -d` with the old tag, or re-point the platform release. Auth tokens issued by the rolled-back version remain valid only if JWT secrets are unchanged — do not rotate secrets as part of a rollback unless compromise is suspected |
| **Rollback (schema)** | If the deploy included a migration and the app rollback is insufficient: restore the pre-deploy backup (§13.2), then redeploy the previous image. Prisma has no auto down-migrations |
| **Suspected token compromise** | Revoke all of the user's sessions (§ above "Force global logout") and watch for `REFRESH_REUSE_DETECTED` (400→401 family, §10.3). If JWT secrets may have leaked, rotate both `JWT_*_SECRET` (§4.3) — this logs out **every** user |
| **Suspected credential leak** | Rotate the DB credential everywhere (§4.1), then `git ls-files .env` + history purge if it was ever committed. For JWT secrets, see the row above |

**Deploy order, always:** backup (§13.1) → `migrate deploy` (§6.3) → new image → smoke (§11) → watch logs/health for 15 minutes.

---

## 15. Go-live checklist

### Blockers (release is not production-ready until all are done)

- [ ] **B1 — Real SMS provider** implemented behind `SmsProvider`, selected via `SMS_PROVIDER`, misconfiguration fails loudly; test OTP delivery to a real BD number end-to-end
- [ ] **B2 — `@prisma/client` moved to `dependencies`**; corrected Dockerfile (§7.1) builds and the container passes the §11 smoke on a clean `--no-cache` build
- [ ] **B3 — Compose env fixed**: `JWT_ACCESS_SECRET` (not `JWT_SECRET`) with `${…:?}` guards (§7.1)
- [ ] **B4 — Migration step in the release path** (§6.3/§12): `prisma migrate deploy` runs before the new backend version, with the direct DB URL
- [ ] **B5 — Leaked DB credential rotated**; `git ls-files .env` confirmed empty (history purged if ever tracked)
- [ ] **B6 — Strong, distinct JWT secrets** (32+ chars) in the platform secret store for every environment; placeholders nowhere in prod config
- [ ] **B7 — CORS allow-list** (`WEB_ORIGIN`, plus mobile/app origins as needed) replacing open `cors()`; per-route OTP rate limits on `/otp/request` + `/otp/verify`

### Security hardening

- [ ] `app.set('trust proxy', 1)` behind the §8 proxy so per-IP limits see real client IPs
- [ ] Backend, Postgres, and Redis ports bound to localhost/private network only (§7.1); only the proxy is public
- [ ] TLS valid and auto-renewing (`certbot renew --dry-run` / Caddy); HTTP→HTTPS redirect on
- [ ] CSPRNG OTP codes (`crypto.randomInt`) in `src/common/utils/otp.ts`
- [ ] Auth-service defects fixed: `replacedBySessionId` (§10.5 #1), status re-check in `refresh()` (#2), ownership check in `logout()` (#3)
- [ ] `AuthAuditEvent` writes implemented for OTP request/verify/login/refresh-reuse (#4)
- [ ] Decide token transport (§10.2): JSON body (mobile) vs `httpOnly` cookies (web); document the client contract
- [ ] JSON catch-all 404 + central error middleware in `src/app.ts` (today: Express HTML 404)

### Infrastructure & data

- [ ] Reverse proxy (§8) in front; app binds `127.0.0.1:5000` or a private network
- [ ] Postgres not publicly reachable; credentials parameterized, not the compose defaults
- [ ] Backup job scheduled + **restore drill passed** (§13.3); pre-deploy backup step in the release sequence
- [ ] DB-aware readiness: extend `/health` (or add `/ready`) to probe Postgres so the proxy/LB does not route to a DB-less instance
- [ ] JSON structured logs to stdout in production (replace always-on `pino-pretty`); log aggregation/retention in place
- [ ] Graceful shutdown on `SIGTERM` in `src/server.ts` (close server, disconnect Prisma) — deploys currently drop in-flight requests
- [ ] `tsconfig.json`: `rootDir: "src"`, exclude `tests/` — stops shipping `dist/src/**` duplicates + compiled dead routers
- [ ] OTP env vars wired from `env` (`OTP_TTL`/`OTP_MAX_ATTEMPTS`/`OTP_RESEND_COOLDOWN`) or removed from `.env.example` to kill the false-configurability trap (§4.2)
- [ ] Redis service removed from prod compose until the app uses it (smaller attack/port surface)
- [ ] Image tags pinned by SHA; previous tag confirmed deployable (rollback rehearsed)

### Verification before announcing launch

- [ ] `npm run typecheck` clean; image builds from clean cache
- [ ] §11 smoke checklist passes on staging **and** production (incl. reuse-detection and suspension checks)
- [ ] Restore drill (§13.3) completed against a scratch DB
- [ ] Rollback (§14) rehearsed once on staging

---

## 16. File manifest (deployment-relevant)

```
roktodan-backend/
├── Dockerfile                 # multi-stage node:20-alpine — replace with corrected version (§7.1, blocker B2)
├── docker-compose.yml         # postgres + backend + (unused) redis — apply §7.1 env/port fixes (B3)
├── .env.example               # template — REPLACE all secrets; see §4.3 variable-name trap
├── package.json               # scripts: build/start/dev/test/typecheck (=lint alias); @prisma/client must move to dependencies (B2)
├── tsconfig.json              # strict; rootDir "." quirk (§5) — emits dist/server.js + dist/src/**
├── prisma.config.ts           # Prisma 7 config: schema path + DATABASE_URL
├── prisma/
│   ├── schema.prisma          # 5 auth models (§6.1)
│   └── migrations/20261214133324_init/migration.sql
├── src/
│   ├── server.ts  app.ts      # entry + wiring (only /api/v1/auth, /api/v1/health mounted)
│   ├── config/env.ts          # Zod env validation (required: DATABASE_URL, JWT_ACCESS_SECRET, JWT_REFRESH_SECRET)
│   ├── common/middleware/     # security.ts (helmet/cors/rate-limit), auth.ts (requireAuth/requireRole)
│   ├── common/utils/          # jwt.ts, otp.ts, phone.ts
│   ├── infrastructure/        # database/prisma.ts, sms/provider.ts (dev-only), logging/logger.ts
│   ├── modules/auth/          # routes.ts controller.ts service.ts — LIVE
│   ├── modules/health/        # routes.ts controller.ts — LIVE
│   └── routes/                # auth.ts donors.ts requests.ts — DEAD mock routers, NOT mounted (§1.2)
├── tests/                     # STALE suites for dead routers (§11) — do not gate deploys on these
└── dist/                      # build output (gitignored; present locally, incl. stale dist/src/**)
```

**Dependencies that matter at runtime:** `express`, `jsonwebtoken`, `zod`, `helmet`, `cors`, `express-rate-limit`, `pino` (+`pino-pretty`), `@prisma/adapter-pg` + `pg`, `dotenv`. **`@prisma/client` is required at runtime but is currently in `devDependencies` — blocker B2.** `bcryptjs` is dead-router only. Declared-but-unused: `ioredis`, `redis`. Dev-only: `prisma` (CLI), `typescript`, `ts-node`, `jest`/`ts-jest`/`supertest`, `@types/*`, stray `vitest` stack.

---

*End of runbook. Companion docs: `docs/BRAND_RULES.md` (brand constraints), `docs/SUMMARY.md` (documentation index), `README.md` (quick start). Web (`roktodan-web`) and mobile (`roktodan-mobile`) deployment docs are deferred until those repositories exist.*
