# Architecture Decision Records (ADR) Index

| ADR ID | Title | Status | Date | Core Decision Summary |
| :--- | :--- | :--- | :--- | :--- |
| **ADR-001** | Modular Monolith Backend Architecture | `APPROVED` | 2026-11-26 | Adopt a modular monolith backend initially; reject premature microservices. |
| **ADR-002** | Independent Frontend Codebases | `APPROVED` | 2026-11-26 | Decouple Web and Mobile frontends completely from backend implementation. |
| **ADR-003** | Mobile Number & OTP Authentication | `APPROVED` | 2026-11-26 | Primary auth is Mobile OTP; provider integration unblocked with IntellixAPI. |
| **ADR-004** | PostgreSQL as Primary Authoritative Store | `APPROVED` | 2026-11-26 | Use PostgreSQL 16+ via Prisma 5 for relational integrity, CTEs, and JSONB custom fields. |
| **ADR-005** | Redis for Caching, Pub/Sub & Queues | `APPROVED` | 2026-11-26 | Use Redis 7.2+ via `ioredis` for sessions, rate limiting, BullMQ, and WebSocket fan-out. |
| **ADR-006** | Contract-First API Development | `APPROVED` | 2026-11-26 | OpenAPI 3.1 contracts in `contracts/api/` serve as single source of truth. |
| **ADR-007** | Persistent Repository-Based AI Memory | `APPROVED` | 2026-11-26 | Employ `.ai/` directory for multi-session AI agent state persistence. |
| **ADR-008** | NestJS 10 Foundation, Helmet & Throttler | `APPROVED` | 2026-11-26 | Establish NestJS 10 with TypeScript 5.4, Helmet security headers, and rate limiting. |
| **ADR-009** | IntellixAPI WhatsApp OTP & Session Rotation | `APPROVED` | 2026-11-26 | Exclusively adopt IntellixAPI WhatsApp OTP delivery with HMAC-SHA256 and token rotation. |
| **ADR-010** | Multi-Tenant Organizations, Workspaces, Teams & RBAC | `APPROVED` | 2026-11-26 | Implement dual-scoped RBAC, personal workspaces, delegation ceilings, and mobile invitations. |
| **ADR-011** | Enterprise Project & Task Management Engine | `APPROVED` | 2026-11-26 | Implement hierarchical projects, folders, task lists, subtasks, optimistic locking, graph dependencies, and time tracking. |
