# Granular Authorization & Access Control Architecture

## 1. Dual-Tier Authorization Model (RBAC + ABAC)

The platform evaluates authorization using a dual-tier approach:
1. **Tier 1: Role-Based Access Control (RBAC)**: Coarse-grained roles determining base capabilities within an Organization or Workspace.
2. **Tier 2: Attribute-Based Access Control (ABAC)**: Fine-grained contextual evaluation (e.g., *Is the user an assignee of this private task? Is this task in a confidential project?*).

```mermaid
flowchart TD
    REQ["Incoming API Request\n(e.g., PATCH /tasks/9021)"] --> AUTH["JwtAuthGuard\n(Validates JWT, Session & Active Account)"]
    AUTH --> TENANT["Tenant Guard\n(Matches workspace_id of task to user's active session)"]
    TENANT --> RBAC["RBAC Evaluator\n(Does user role permit task editing?)"]
    RBAC --> ABAC["ABAC Evaluator\n(Is task restricted? Is user assignee / creator?)"]
    ABAC --> PERMIT["Allow Execution"]
    
    AUTH -- "Invalid Token / Revoked Session" --> REJECT_401["HTTP 401 Unauthorized"]
    AUTH -- "Account Inactive / Suspended" --> REJECT_403["HTTP 403 Forbidden"]
    TENANT -- "Cross-tenant leak detected" --> REJECT_403
    RBAC -- "Insufficient Role" --> REJECT_403
    ABAC -- "Attribute Mismatch" --> REJECT_403
```

---

## 2. Authentication Guards & Request Context Decorators

Implemented in Phase 2 under `src/modules/auth/`:

### 2.1 `JwtAuthGuard`
- Inspects both `Authorization: Bearer <token>` header and `access_token` cookie.
- Verifies JWT cryptographic signature via `JwtService`.
- Resolves session from PostgreSQL database to ensure session is not revoked (`revokedAt IS NULL`) and not expired.
- Verifies user status is `ACTIVE`. Rejects suspended, deactivated, or deleted accounts with `403 Forbidden`.
- Injects fully typed `User` and `Session` entities into Express `Request` object.

### 2.2 Decorators
- `@CurrentUser()`: Extracts the authenticated `User` entity or a specific property (e.g., `@CurrentUser('id') userId: string`).
- `@CurrentSession()`: Extracts the active `Session` entity.

---

## 3. Resource-Level Ownership Rules

- **User Profiles**: Users can read and update only their own profile (`PATCH /api/v1/users/me`, `POST /api/v1/users/me/onboarding`).
- **Sessions**: Users can view and revoke only their own active sessions (`GET /api/v1/auth/sessions`, `DELETE /api/v1/auth/sessions/:id`).
- **Projects**: Can be designated `PUBLIC` (visible to all workspace members) or `PRIVATE` (visible strictly to invited team members).
- **Tasks**: Inherit project permissions. Direct assignees and task creators retain edit access to their specific tasks regardless of global project viewer status.
- **Audit Logging**: Any authorization denial or session revocation triggers an immutable audit log entry in `audit_logs`.

## Team access policy

`rbac/constants/team-access.constant.ts` lists the sections and the permissions each one grants or controls. Order of
decision: plan and module, sign-in policy, owner, individual override, team-access policy, role permission,
organization role. Owner and Administrator are never limited; guests and collaborators never receive a section;
custom roles rely on their own permissions. `ProjectAccessService` applies the same policy to public projects.
