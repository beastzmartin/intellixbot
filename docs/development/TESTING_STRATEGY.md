# Quality Assurance & Testing Strategy

## 1. The Testing Pyramid

```
           /\
          /  \         E2E Tests (Playwright / Cypress)
         /----\        Critical user journeys (Login -> Task Create -> Complete)
        /      \
       /--------\      Integration & API Tests (Supertest / Vitest)
      /          \     HTTP endpoints, DB transactions, RBAC guards
     /------------\
    /              \   Unit Tests (Vitest / Jest)
   /----------------\  Pure functions, state reducers, domain invariants
```

---

## 2. Testing Methodologies & Targets

| Tier | Scope | Framework | Coverage Target |
| :--- | :--- | :--- | :--- |
| **Unit Tests** | Domain business rules, date calculations, utility filters | Vitest | > 85% line coverage |
| **Integration Tests** | Controller + Service + PostgreSQL test container | Vitest + Testcontainers | > 80% route coverage |
| **Contract Tests** | Client SDK verification against `contracts/api/` | Prism / Dredd | 100% of defined routes |
| **E2E Tests** | Core journeys across Web Frontend & API | Playwright | 100% of P0 critical flows |
| **Load Testing** | 10,000 concurrent Virtual Users (VUs) | K6 | P95 latency < 200ms |
| **Accessibility** | WCAG 2.1 AA automated auditing | axe-core | Zero critical violations |

---

## 3. Actual Implemented Verification Suites (IntellixBot)

1. **Backend Static & Build (`backend/`)**: `npx prisma validate && npx prisma generate && npm run typecheck && npm run build && npm run openapi:export` (`contracts/api/openapi.json`).
2. **Backend Unit & Integration (`backend/`)**: `npm run test:unit -- --maxWorkers=2` (`Jest`, 34 suites) and `npm run test:integration -- --maxWorkers=2` (`Jest`, 7 suites).
3. **Backend PostgreSQL E2E (`backend/`)**: `npx jest --config ./test/jest-e2e.json --runInBand` across 19 Supertest + PostgreSQL 16 E2E suites (including `report-center`, `report-insights`, `report-audit-branding`, `report-worker-reliability`, `saas-platform`, `notification-management`, `ideas`, `approvals`, `custom-fields-due-time`, `team-access`, `cross-tenant-security`, `auth`, `multi-login-http`, `onboarding`, `people-accounts`, `tasks-postgres`, `part08a-http`, `part08b-http`). Note `app.e2e-spec.ts` line 73 carries pre-existing `QA-001` (`"Phase 1"` string assertion).
4. **Web Frontend (`web-frontend/`)**: `npm run typecheck` (`tsc --noEmit`), `npm test` (`node --experimental-strip-types --test tests/unit/*.test.ts`, 30 suites), offline-proxied (`HTTP_PROXY=http://127.0.0.1:1 HTTPS_PROXY=http://127.0.0.1:1`) `npm run build`, and headless Chrome CDP UI + viewport regression sweeps.
5. **Export Integrity & Production Smoke**: Strict RFC-4180 CSV parse, ExcelJS workbook reload, PDF 0–5,000-row scaling + CoreGraphics rasterization across 22+ Unicode scripts & PNG logos, fail-closed `NODE_ENV=production` startup checks, dual `SIGTERM` shutdown, and isolated PostgreSQL backup-and-restore FK checks (`docs/operations/PRODUCTION_DEPLOYMENT_RUNBOOK.md`).
