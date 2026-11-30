# Durable Project Knowledge & Long-Term Memory

## 1. Project Identity & Purpose
- **Project Name**: Advanced Task Management Platform (ATMP)
- **Domain**: Enterprise-grade, multi-client, collaborative work and task management platform.
- **Architectural Tenet**: Decoupled Modular Monolith Backend serving an independent Web Frontend and future Mobile Frontends (Android & iOS).
- **Single Source of Truth**: Centralized API-first backend (`backend/`) maintains authoritative state, security, tenancy, and persistence.
- **Authoritative Reference Standards**: Linear (speed/keyboard UX), ClickUp/Asana (modularity/hierarchy), Notion (rich content).

---

## 2. Confirmed Architectural Requirements
- **Decoupled Codebases**: `backend/`, `web-frontend/`, and `mobile-frontend/` are isolated directories capable of separate git repos.
- **Authentication**: Primary authentication is Mobile Number + OTP.
  - `STATUS: BLOCKED`
  - `DEPENDENCY: OTP Provider Documentation`
  - `IMPLEMENTATION: NOT STARTED`
- **Mobile Development**: Blocked pending dedicated Phase 8 Mobile Master Prompt.
- **Persistent AI Memory**: Repository-based `.ai/` directory is the permanent multi-session state store for all AI agents.
- **Phase 0 Mandate**: Zero application code, zero fake mock implementations, zero deployment in Phase 0.

---

## 3. Technology Recommendations (`PROPOSED`)
- **Backend**: Node.js (TypeScript) + Fastify (via NestJS or Clean Architecture) + PostgreSQL 16+ + Redis 7.2+ + BullMQ.
- **Web Frontend**: Next.js 14+ (App Router, TypeScript) + Tailwind CSS + Radix UI + TanStack Query + Zustand.
- **Mobile**: React Native + Expo (Evaluated; awaiting Phase 8 confirmation).
- **API Contracts**: OpenAPI 3.1 specifications in `contracts/api/`.

---

## 4. Non-Negotiable Invariants & Development Rules
- **Zero-Trust Input**: All client input is untrusted and must be schema-validated and authorization-scoped.
- **Multi-Tenant Isolation**: Every database query on workspace-scoped entities must strictly enforce `workspace_id = :active_workspace_id`.
- **RFC 7807 Error Responses**: Standard problem details format for all HTTP errors.
- **No Secret Leaks**: Zero credentials, tokens, or plaintext OTPs in git or documentation.
