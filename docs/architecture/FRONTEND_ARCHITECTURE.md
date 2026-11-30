# Web Frontend Architecture & Integration Specification

## 1. Principles & Separation of Concerns
1. **Decoupled Client**: The web frontend (`web-frontend/`) is an independent application communicating via HTTP REST APIs against `http://localhost:4000/api/v1`.
2. **Server-Authoritative Security**: Client-side checks and route guards provide UI feedback; the centralized backend enforces all tenant verification, RBAC permissions, and state mutations.
3. **Optimistic Zero-Latency UI**: Fast local updates with error rollback.
4. **Resilient Offline Fallbacks**: Graceful error handling using RFC 7807 problem details.

## 2. API Integration Layer
Located in `src/lib/api/`:
- `client.ts`: Typed fetch client with Bearer authorization and timeout abort controllers.
- `errors.ts`: `ApiError` class with structured problem details (`status`, `code`, `detail`, `errors`).
- Domain API clients:
  - `auth.api.ts`: WhatsApp OTP login, challenge verification, session rotation, device logout.
  - `users.api.ts`: Profile retrieval and onboarding finalization.
  - `workspaces.api.ts`: Multi-tenant workspace listing, dashboard statistics, context switching.
  - `projects.api.ts`: Projects and initiatives querying and creation.
  - `tasks.api.ts`: Task querying, personal task views (`/me/tasks`), creation, and updates.
  - `departments.api.ts`: Complete departments module endpoints.
