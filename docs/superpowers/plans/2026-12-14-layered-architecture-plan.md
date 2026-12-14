# Layered Modular Architecture Plan: RoktoDan Backend

**Goal:** Transform the current monolithic Express structure into a secure, scalable, layered modular architecture.

**Architecture Approach:**
1. **Controller Layer:** Handle HTTP requests, validation (Zod), and response formatting.
2. **Service Layer:** Contain business logic, interaction with Prisma, and Redis cache management.
3. **Data Access Layer:** Prisma ORM models.
4. **Middleware:** Security (Helmet, CORS), Logging (Pino), Rate limiting.
5. **Configuration:** Environment-based setup, Zod schema-driven env validation.

---

## Task 1: Project Restructuring

- [ ] Create `src/config` (env validation with Zod)
- [ ] Create `src/middleware` (security, logging)
- [ ] Create `src/modules` (domain-driven folders: `auth`, `donors`, `requests`)
- [ ] Create `src/utils` (Redis client, logger setup)

## Task 2: Infrastructure Setup

- [ ] Configure `pino` logger in `src/utils/logger.ts`
- [ ] Implement `helmet` and `cors` security middleware in `src/middleware/security.ts`
- [ ] Implement `rate-limiter` middleware
- [ ] Initialize `ioredis` client in `src/utils/redis.ts`

## Task 3: Domain Module Migration (Repeatable Pattern)

- [ ] Refactor `auth` module to `src/modules/auth` (controller, service, schema, routes)
- [ ] Implement Zod schema validation in controllers
- [ ] Implement Refresh Token rotation logic
- [ ] Implement Phone OTP placeholder (for later integration)

## Task 4: Documentation & Testing

- [ ] Initialize `swagger-jsdoc` for OpenAPI documentation
- [ ] Migrate `jest` tests to `vitest`

---

**Execution Handoff:**
Plan complete and saved to `docs/superpowers/plans/2026-12-14-layered-architecture-plan.md`. Please review the plan. Since this is a significant refactoring of the structure while maintaining existing behavior, I recommend the **Native** approach for efficient, iterative implementation and verification.

Does this plan capture the requirement for layered modularity, and shall I begin implementation?
