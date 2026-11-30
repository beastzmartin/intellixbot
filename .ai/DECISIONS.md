# Architectural Decisions Log

| Decision ID | Date | Context | Decision | Status | Impact |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **DEC-001** | 2026-11-26 | Backend architecture pattern evaluation | Adopt a Modular Monolith backend architecture in `backend/` | `APPROVED` | High cohesion, zero distributed network tax, straightforward extraction to microservices if needed |
| **DEC-002** | 2026-11-26 | Multi-client decoupled architecture | Maintain three independent application codebases (`backend/`, `web-frontend/`, `mobile-frontend/`) | `APPROVED` | Clean lifecycle separation; clients consume shared OpenAPI contracts |
| **DEC-003** | 2026-11-26 | Primary user authentication strategy | Enforce Mobile Number + OTP as primary authentication | `APPROVED` (Provider Blocked) | Zero passwords; provider integration blocked pending documentation |
| **DEC-004** | 2026-11-26 | Relational data persistence engine | Propose PostgreSQL 16+ as authoritative relational store | `PROPOSED` | Strong ACID guarantees, native CTEs for subtasks, JSONB for custom fields |
| **DEC-005** | 2026-11-26 | Caching & asynchronous event layer | Propose Redis 7.2+ for sessions, rate limits, BullMQ, and WebSocket fan-out | `PROPOSED` | Low-latency state, distributed event bus |
| **DEC-006** | 2026-11-26 | API contract governance | Adopt OpenAPI 3.1 contracts in `contracts/` as single source of truth | `APPROVED` | Automated TypeScript, Kotlin, and Swift client SDK generation |
| **DEC-007** | 2026-11-26 | Multi-session AI memory | Establish repository-based `.ai/` directory for portable agent memory | `APPROVED` | Cross-model, cross-session continuity |
