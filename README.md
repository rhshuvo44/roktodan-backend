# RoktoDan Backend (রক্তদান)

Bangladesh-focused blood donation and donor connection platform.

**Brand:** RoktoDan (রক্তদান)  
**Bangla tagline:** রক্তে বাঁচুক জীবন।  
**English tagline:** Give Blood. Give Life.

## Tech Stack

- Node.js LTS + Express.js + TypeScript (strict mode)
- PostgreSQL + Prisma ORM
- JWT access tokens + rotating refresh tokens
- Phone OTP authentication
- Zod validation
- Helmet, CORS, rate limiting
- Pino structured logging
- Redis (prepared for future use)
- Vitest + Supertest

## Quick Start

```bash
cd src
npm install --legacy-peer-deps
npm run dev
```

## Docker

```bash
docker compose up --build
```

Backend runs on port 5000.

## Deployment

See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for the complete deployment documentation (environment variables, local and Docker deployment, database migrations, live API reference, and production hardening checklist).

## Tests

```bash
npm test
```

## Structure

```
src/
  app.ts
  server.ts
  config/
  common/
    middleware/
    errors/
    utils/
    types/
  modules/
    auth/
    users/
    health/
  infrastructure/
    database/
    sms/
    logging/
  docs/
prisma/
  schema.prisma
  migrations/
```

## Brand

See `docs/BRAND_RULES.md`. Never use "Blood Bond" in product UI, metadata, or documentation. Use official brand assets only. No emoji as icons. Support Bangla (BN) and English (EN). Fonts: Inter (EN), Hind Siliguri (BN). Palette: Blood Red #B42332, Health Green #0F5132, Care Cream #F8F8F8, Charcoal #1F1F1F, White #FFFFFF.

## License

ISC
