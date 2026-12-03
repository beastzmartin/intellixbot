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
- **Authentication**: One global account with several login methods (WhatsApp OTP via IntellixAPI, email OTP, password, optional Google). See `docs/security/MULTI_LOGIN_AUTHENTICATION.md`. Only verified identities count.
  - `STATUS: IMPLEMENTED & VERIFIED`
  - `GATEWAY: IntellixAPI (Meta WhatsApp Cloud API v19.0)`
  - `TEMPLATE: authentication_template`
- **Mobile Development**: Blocked pending dedicated Phase 8 Mobile Master Prompt.
- **Web Development**: Initiates in Phase 3.
- **Persistent AI Memory**: Repository-based `.ai/` directory is the permanent multi-session state store for all AI agents.

---

## 3. Technology Stack (`CONFIRMED & IMPLEMENTED`)
- **Backend**: NestJS 10 + TypeScript 5.4 + Express + Prisma ORM 5.14 + PostgreSQL 16+ + Redis 7.2+ (`ioredis`) + Pino + Helmet + Throttler + `@nestjs/jwt`.
- **Authentication**: IntellixAPI WhatsApp OTP + Keyed HMAC-SHA256 + 15m JWT Access Tokens + 30d SHA-256 Hashed Refresh Tokens with Token Family Rotation.
- **Multi-Tenancy & Authorization**: Dual-scoped RBAC (`ORGANIZATION`, `WORKSPACE`), 38 granular permissions catalog, idempotent system role seeding (`OWNER`, `ADMIN`, `MANAGER`, `MEMBER`, `VIEWER`, `GUEST`), delegation ceiling enforcement, personal workspaces uncoupled from organizations, and mobile number-based invitations with verified phone identity matching.
- **AI Engine**: OpenRouter via the global `AiModule` (`backend/src/modules/ai/`, `docs/product/AI_ENGINE.md`). All AI features must go through `AiEngineService`/`AiTextService`: no direct provider calls, no hard-coded prices.
- **AI in modules**: Tasks (AI Task Creator), Ideas and Reports (`docs/product/AI_IDEAS_REPORTS.md`). AI results are drafts the person confirms; report figures are always computed by the Report Center and AI must cite them (fact sheet F1…); features can be switched off or limited per feature (`disabledFeatures`, `featureDailyLimits`).
- **API Contracts**: OpenAPI 3.1 specifications in `contracts/api/openapi.json` (68KB, 46 endpoints).
- **Web Frontend (Upcoming)**: Next.js 14+ (App Router, TypeScript) + Tailwind CSS + Radix UI + TanStack Query + Zustand.
- **Mobile Frontend (Upcoming)**: Independent codebase (Awaiting Phase 8 prompt).

---

## 4. Non-Negotiable Invariants & Development Rules
- **IntellixAPI Exclusivity**: All WhatsApp OTPs must be dispatched via IntellixAPI. No Twilio, Firebase, or MSG91.
- **Zero-Trust Input**: All client input is untrusted and must be schema-validated and authorization-scoped.
- **Multi-Tenant Isolation**: Every database query on workspace-scoped entities must strictly enforce `workspaceId` or `organizationId` scoping.
- **Delegation Ceiling Rule**: An actor cannot assign or create a role containing permissions they do not possess.
- **Last Owner Rule**: A supreme owner cannot leave an organization or workspace without transferring ownership first.
- **RFC 7807 Error Responses**: Standard problem details format for all HTTP errors.
- **No Secret Leaks**: Zero credentials, tokens, or plaintext OTPs in git or documentation.
