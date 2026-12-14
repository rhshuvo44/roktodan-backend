# RoktoDan Backend — Production Database (Prisma PostgreSQL)

Production database runbook: connection configuration, pooling, Prisma Client
generation, migration deployment, backup and rollback precautions. Schema of
record: `prisma/schema.prisma` (provider-only datasource, Prisma 7); runtime
connection via `@prisma/adapter-pg` in `src/infrastructure/database/prisma.ts`;
CLI connection via `prisma.config.ts`. Deep dive stays in
[`DEPLOYMENT.md`](DEPLOYMENT.md) §6/§13 — this file is the production
procedure.

> **Hard rule:** in production use **only** `npx prisma migrate deploy` for
> schema changes. **Never** `prisma migrate dev`, `prisma db push`, or
> `prisma migrate reset` as deployment steps — they can rewrite/drop
> production data. `migrate dev`/`db push` are local-development tools only.

## 1. Prerequisites

- PostgreSQL 16 (matches `docker-compose.yml` `postgres:16-alpine`; hosted
  Postgres on Render/Railway/Vercel-integrations or any managed PG16).
- `prisma` CLI available where migrations run (`prisma` is a
  `devDependency` today — if the production image omits devDependencies, run
  migrations from CI/a workstation with the direct URL, or move the CLI per
  blocker B4 in [`DEPLOYMENT.md`](DEPLOYMENT.md) §1.3).
- One existing migration: `prisma/migrations/20261214133324_init/`
  (`migration_lock.toml` present). Models: `User`, `UserProfile`,
  `OtpChallenge`, `RefreshSession`, `AuthAuditEvent`.

## 2. Platform account setup

Create the database provisioned **in the same region** as the app
(Vercel Functions region near the DB, or the Render/Railway region) to avoid
cross-region latency. Owner-only access; no shared credentials across
development/staging/production.

## 3. GitHub connection

Not applicable to the database itself — the app deployment connects to it
(`VERCEL_DEPLOYMENT.md` / `RENDER_RAILWAY_DEPLOYMENT.md`). Migrations run from
CI or an operator workstation (§7), never from the app's request path.

## 4. Exact configuration steps — production connection

### 4.1 Two URLs, two jobs

| URL | Used by | Pooling | When |
|---|---|---|---|
| **Pooled `DATABASE_URL`** | Running app (`prisma.ts` adapter) | Host-provided pooler (PgBouncer/Supavisor-style) with a small per-instance pool | Always on persistent hosts (Render/Railway/Docker); **mandatory on Vercel serverless** |
| **Direct `DATABASE_URL`** | `prisma migrate deploy` only | Single direct session, no pooler | Release step only |

Why: a persistent Node process opens few long-lived connections (direct URL
also works there). Serverless spawns many short-lived instances — direct
connections exhaust Postgres `max_connections` (classic
`too many clients` failure). Keep pooled connections per instance small and
total instances × pool ≤ database capacity.

URL shape (no trailing slash needed; `?schema=public` optional):

```
postgresql://<user>:<password>@<host>:<port>/<db>?schema=public
```

The code fallback `postgresql://localhost:5432/roktodan` and `.env.example`
`…/roktodan_db` disagree on DB name — always set `DATABASE_URL` explicitly;
never rely on the fallback in production.

### 4.2 Prisma Client generation

```bash
npx prisma generate   # emits @prisma/client into node_modules
npm run build         # tsc — app code
```

- Run `generate` **after install, before build**, in every environment whose
  install omits or prunes generated output (Docker builder, Vercel build,
  Render/Railway build command).
- ⚠️ **Blocker B2:** `@prisma/client` is currently a `devDependency` but is
  required at runtime — a production-only install (`--omit=dev`) crashes with
  `MODULE_NOT_FOUND`. Move it to `dependencies` (one-line `package.json`
  fix) before any production-only install. Documented only here; the repo
  file is unchanged until confirmed.

## 5. Build commands (database-related)

```bash
npm install --legacy-peer-deps
npx prisma generate
npm run build
```

## 6. Environment variables

`DATABASE_URL` (pooled for the app, direct for migrations) — see
[`ENVIRONMENT_VARIABLES.md`](ENVIRONMENT_VARIABLES.md) §4.1. Never print or
log the URL; it contains credentials.

## 7. Deployment steps — migration release sequence

```bash
# 1. Backup first (§9), then apply pending migrations with the DIRECT url:
DATABASE_URL=<direct-url> npx prisma migrate deploy

# 2. Verify state:
DATABASE_URL=<direct-url> npx prisma migrate status

# 3. Deploy the app build that matches this schema, then smoke-test (§10).
```

- `migrate deploy` applies committed migrations in order, safely on a
  production database; it never generates migrations and never resets.
- New migrations are authored locally with `migrate dev` and committed —
  production only *applies* them.
- Order matters: **backup → migrate deploy → deploy app → smoke test**.
  Deploy migrations before/with the app version that expects them.
- Rollback precaution: Prisma has **no automatic down-migrations**. Schema
  rollback = restore the pre-release backup or ship a compensating
  migration. Prefer additive, backward-compatible migrations (expand →
  migrate data → contract in a later release) so the previous app version
  still runs against the new schema during a rollback window.

## 8. Domain and HTTPS setup

Not applicable — Postgres is never publicly exposed; only the app (behind
TLS, `https://<API_DOMAIN>`) talks to it. Restrict DB network access to the
app platform; require SSL/TLS on the DB connection if the host offers it.

## 9. Backup, migration and rollback precautions

```bash
pg_dump -Fc "<direct-url>" > backup-$(date +%F).dump   # custom format
# Restore (drill regularly, on a scratch DB first):
pg_restore --clean --if-exists -d "<direct-url>" backup-<date>.dump
```

- Take a backup **before every production migration**; keep app version +
  migration list + backup file together per release.
- Test restores on staging/a scratch database — an untested backup is not a
  backup (see [`DEPLOYMENT.md`](DEPLOYMENT.md) §13).
- Never run destructive commands against production to "fix" drift; use
  `migrate status` to inspect, then a reviewed compensating migration.
- Prefer managed automated backups/point-in-time recovery when the host
  offers them, in addition to manual dumps.

## 10. Verification steps

- [ ] `npx prisma migrate status` — "Database schema is up to date".
- [ ] App boots; `GET /api/v1/health` 200 (liveness only — it does not probe
      the DB, so also exercise `POST /api/v1/auth/otp/request` +
      `GET /api/v1/auth/me` against a test number on staging).
- [ ] No `DATABASE_URL` or credentials in logs.

## 11. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `too many clients already` | Serverless instances using direct URL | Switch app to pooled URL; shrink per-instance pool (§4.1) |
| `MODULE_NOT_FOUND @prisma/client` in prod | B2: client in `devDependencies`, pruned install | Move to `dependencies`; re-run `prisma generate` in build |
| `P1001`/`P1002` can't reach database | Wrong host/port/SSL, DB in another region down | Verify direct URL from migration host; check host status |
| Drift warnings on `migrate status` | Schema edited by hand/`db push` somewhere | Stop; reconcile with a committed migration — never `db push` prod |
| App 500s after release, DB fine | App/schema version mismatch | Roll back app (§12), then decide schema action |

## 12. Rollback procedure

1. **App rollback first** (promote previous deployment / redeploy previous
   image) — safe when migrations were additive/backward-compatible.
2. If the incident is schema-caused: halt traffic writes if needed, restore
   the pre-release backup to the production DB (accepting the data window
   since backup), or apply a compensating migration.
3. Re-run §10 verification. Never `migrate reset` production.

**Related:** [`DEPLOYMENT.md`](DEPLOYMENT.md) §6/§13/§14 ·
[`ENVIRONMENT_VARIABLES.md`](ENVIRONMENT_VARIABLES.md) ·
[`VERCEL_DEPLOYMENT.md`](VERCEL_DEPLOYMENT.md) ·
[`RENDER_RAILWAY_DEPLOYMENT.md`](RENDER_RAILWAY_DEPLOYMENT.md)
