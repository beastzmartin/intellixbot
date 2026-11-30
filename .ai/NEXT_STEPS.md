# Prioritized Next Development Steps

## 1. Immediate Next Step: Await User Sign-Off on Phase 0

- Complete Phase 0 validation and deliver initialization report.
- Halt development and await user review, tech stack approval, and the subsequent prompt.

---

## 2. Upcoming Phase 1 Roadmap (Backend Foundation)

Once the user approves Phase 0 and issues the Phase 1 prompt:
1. **Initialize `backend/` Codebase**:
   - Initialize package manager (`package.json`, `tsconfig.json`).
   - Configure Fastify / NestJS modular structure.
   - Set up Docker Compose for local PostgreSQL 16 and Redis 7.2.
2. **Database Engine & ORM Setup**:
   - Configure connection pooling and migration runner (Prisma or Kysely).
   - Author initial core migrations: `users`, `organizations`, `workspaces`, `workspace_members`.
3. **Core Infrastructure & Logging**:
   - Implement structured Pino logging with request correlation IDs.
   - Implement global RFC 7807 Problem Details exception filter.
   - Configure `/healthz/liveness` and `/healthz/readiness` endpoints.

---

## 3. Planned Module (not scheduled)
- Ideas & Innovation Management: specification in `docs/product/IDEAS_MODULE.md`; resolve its open questions before scheduling after Phases 4–5.

## 4. Prerequisite Dependencies for Phase 2
- User provides OTP Provider Documentation to unblock `FT-AUTH-02` and `FT-AUTH-03`.
