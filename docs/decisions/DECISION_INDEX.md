# Architecture Decision Records (ADR) Index

| ADR ID | Title | Status | Date | Core Decision Summary |
| :--- | :--- | :--- | :--- | :--- |
| **ADR-001** | Modular Monolith Backend Architecture | `APPROVED` | 2026-11-26 | Adopt a modular monolith backend initially; reject premature microservices. |
| **ADR-002** | Independent Frontend Codebases | `APPROVED` | 2026-11-26 | Decouple Web and Mobile frontends completely from backend implementation. |
| **ADR-003** | Mobile Number & OTP Authentication | `APPROVED` | 2026-11-26 | Primary auth is Mobile OTP; provider integration blocked pending docs. |
| **ADR-004** | PostgreSQL as Primary Authoritative Store | `PROPOSED` | 2026-11-26 | Use PostgreSQL 16+ for relational integrity, CTEs, and JSONB custom fields. |
| **ADR-005** | Redis for Caching, Pub/Sub & Queues | `PROPOSED` | 2026-11-26 | Use Redis for sessions, rate limiting, BullMQ, and WebSocket fan-out. |
| **ADR-006** | Contract-First API Development | `APPROVED` | 2026-11-26 | OpenAPI 3.1 contracts in `contracts/` serve as single source of truth. |
| **ADR-007** | Persistent Repository-Based AI Memory | `APPROVED` | 2026-11-26 | Employ `.ai/` directory for multi-session AI agent state persistence. |
