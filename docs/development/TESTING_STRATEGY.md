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
