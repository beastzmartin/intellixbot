# Open Questions & Pending Decisions Log

## 1. Active Blockers & Pending External Inputs

| Issue ID | Domain | Description | Current Status | Blocker Impact |
| :--- | :--- | :--- | :--- | :--- |
| **OQ-001** | Authentication | Official documentation and credentials for the SMS/OTP Service Provider. | `STATUS: BLOCKED` | Phase 2 implementation cannot proceed without provider API specifications. |
| **OQ-002** | Mobile Frontend | Dedicated Phase 8 Mobile Application Master Prompt. | `STATUS: BLOCKED` | Mobile frontend development is deferred until prompt delivery. |

---

## 2. Architectural Decisions Requiring Formal Owner Sign-off

1. **Backend Framework Approval (`ADR-001`, `ADR-004`)**:
   - Proposed: Node.js (TypeScript) + Fastify (via NestJS or Clean Architecture) + PostgreSQL + Redis.
   - Status: `PROPOSED` (Awaiting user confirmation).
2. **Web Frontend Stack Confirmation (`ADR-002`)**:
   - Proposed: Next.js 14+ (App Router, TypeScript) + Tailwind CSS + Radix UI + TanStack Query.
   - Status: `PROPOSED` (Awaiting user confirmation).
3. **Commercial Subscription & Monetization Model**:
   - Question: Will organizations be gated by paid tiers (e.g., seat limits, storage quotas, custom fields limits) in MVP, or will full features be open initially?
   - Status: `PENDING_DECISION`.
