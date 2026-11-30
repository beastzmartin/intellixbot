# REST API Design Standards & Conventions

## 1. API Architecture Principles

- **Resource-Oriented RESTful URLs**: Nouns, pluralized, lowercase, with kebab-case multi-word paths.
- **Strict Semantic Versioning**: Prefix `/api/v1/` for all production endpoints.
- **JSON Serialization**: Standard UTF-8 `application/json` payload format with camelCase keys.
- **Idempotency Support**: Support for `Idempotency-Key: <UUID>` header on state-mutating requests (`POST`, `PATCH`).
- **Response Envelope**: Every non-streaming response returns a structured envelope:
  ```json
  {
    "success": true,
    "data": { ... },
    "meta": {
      "requestId": "uuid-v4",
      "timestamp": "2026-11-26T16:59:18.593Z"
    }
  }
  ```
- **Error Format (RFC 7807)**:
  ```json
  {
    "type": "https://api.atmp.com/errors/RESOURCE_NOT_FOUND",
    "title": "Resource Not Found",
    "status": 404,
    "detail": "Requested task was not found.",
    "instance": "/api/v1/tasks/1234",
    "code": "RESOURCE_NOT_FOUND",
    "requestId": "uuid-v4",
    "timestamp": "2026-11-26T16:59:18.593Z"
  }
  ```

---

## 2. Standard Endpoint Taxonomy

```
Authentication & Sessions:
POST   /api/v1/auth/send-otp               # Initiate WhatsApp OTP challenge
POST   /api/v1/auth/verify-otp             # Verify 6-digit OTP & create session (sets cookies)
POST   /api/v1/auth/resend-otp             # Resend OTP challenge (60s cooldown enforced)
POST   /api/v1/auth/refresh                # Rotate access & refresh token pair
POST   /api/v1/auth/logout                 # Revoke current active session
POST   /api/v1/auth/logout-all             # Revoke all active sessions across all devices
GET    /api/v1/auth/me                     # Get authenticated user & active session
GET    /api/v1/auth/sessions               # List active multi-device sessions
DELETE /api/v1/auth/sessions/:id           # Revoke specific device session

User Profile & Onboarding:
PATCH  /api/v1/users/me                    # Update profile details (display name, avatar, timezone, locale)
POST   /api/v1/users/me/onboarding         # Complete first-time user profile onboarding

Health & System Information:
GET    /api/v1/health                      # Aggregate health status
GET    /api/v1/health/live                 # Kubernetes liveness probe (200 if process alive)
GET    /api/v1/health/ready                # Kubernetes readiness probe (PostgreSQL + Redis checks)
GET    /api/v1/system/info                 # Service version and platform metadata

Organizations (Phase 3):
GET    /api/v1/organizations               # List accessible organizations
POST   /api/v1/organizations               # Create organization (caller becomes OWNER)
GET    /api/v1/organizations/:id           # Get organization details
PATCH  /api/v1/organizations/:id           # Update organization settings
POST   /api/v1/organizations/:id/archive   # Archive organization
POST   /api/v1/organizations/:id/restore   # Restore archived organization
POST   /api/v1/organizations/:id/transfer-ownership # Transfer supreme ownership
GET    /api/v1/organizations/:id/members   # List organization members
PATCH  /api/v1/organizations/:id/members/:memberId/role # Update member role
POST   /api/v1/organizations/:id/members/:memberId/suspend # Suspend member
POST   /api/v1/organizations/:id/members/:memberId/reactivate # Reactivate member
DELETE /api/v1/organizations/:id/members/:memberId # Remove member from organization
GET    /api/v1/organizations/:id/workspaces # List workspaces in organization
POST   /api/v1/organizations/:id/workspaces # Create workspace in organization

Workspaces (Phase 3):
GET    /api/v1/workspaces                  # List accessible workspaces
POST   /api/v1/workspaces                  # Create workspace (standalone or org-scoped)
GET    /api/v1/workspaces/:id              # Get workspace details
PATCH  /api/v1/workspaces/:id              # Update workspace details
POST   /api/v1/workspaces/:id/archive      # Archive workspace
POST   /api/v1/workspaces/:id/restore      # Restore workspace
POST   /api/v1/workspaces/:id/transfer-ownership # Transfer workspace ownership
POST   /api/v1/workspaces/:id/leave        # Leave workspace (last-owner protected)
GET    /api/v1/workspaces/:id/members      # List workspace members
PATCH  /api/v1/workspaces/:id/members/:memberId/role # Update member role
POST   /api/v1/workspaces/:id/members/:memberId/suspend # Suspend member
POST   /api/v1/workspaces/:id/members/:memberId/reactivate # Reactivate member
DELETE /api/v1/workspaces/:id/members/:memberId # Remove member from workspace
GET    /api/v1/workspaces/:id/permissions  # Get caller's effective permissions

Teams (Phase 3):
GET    /api/v1/organizations/:orgId/teams  # List functional teams
POST   /api/v1/organizations/:orgId/teams  # Create functional team
GET    /api/v1/teams/:id                   # Get team details
PATCH  /api/v1/teams/:id                   # Update team
POST   /api/v1/teams/:id/archive           # Archive team
POST   /api/v1/teams/:id/restore           # Restore team
DELETE /api/v1/teams/:id                   # Delete team
POST   /api/v1/teams/:id/members           # Add team member
DELETE /api/v1/teams/:id/members/:userId   # Remove team member

Invitations (Phase 3):
POST   /api/v1/organizations/:orgId/invitations # Invite user to organization via mobile number
GET    /api/v1/organizations/:orgId/invitations # List organization pending invitations
POST   /api/v1/workspaces/:wsId/invitations     # Invite user to workspace via mobile number
GET    /api/v1/workspaces/:wsId/invitations     # List workspace pending invitations
POST   /api/v1/invitations/:id/accept           # Accept invitation (phone identity verified)
POST   /api/v1/invitations/:id/decline          # Decline invitation
DELETE /api/v1/invitations/:id                  # Revoke invitation

Roles & Permissions (RBAC) (Phase 3):
GET    /api/v1/rbac/permissions           # List granular platform permissions catalog
GET    /api/v1/organizations/:orgId/roles # List roles in organization
POST   /api/v1/organizations/:orgId/roles # Create custom organization role
PATCH  /api/v1/organizations/:orgId/roles/:roleId # Update custom role
DELETE /api/v1/organizations/:orgId/roles/:roleId # Delete custom role
GET    /api/v1/workspaces/:wsId/roles      # List roles in workspace
POST   /api/v1/workspaces/:wsId/roles      # Create custom workspace role
PATCH  /api/v1/workspaces/:wsId/roles/:roleId # Update custom role
DELETE /api/v1/workspaces/:wsId/roles/:roleId # Delete custom role

User Context & Switching (Phase 3):
GET    /api/v1/me/context                  # Complete active tenant context
GET    /api/v1/me/organizations            # Current user's accessible organizations
GET    /api/v1/me/workspaces               # Current user's accessible workspaces
GET    /api/v1/me/invitations              # Current user's pending invitations

Projects & Tasks (Deferred to Phase 4):
GET    /api/v1/workspaces/:wsId/projects   # List projects in workspace
POST   /api/v1/workspaces/:wsId/projects   # Create project in workspace
GET    /api/v1/workspaces/:wsId/tasks      # Filtered & paginated task query
POST   /api/v1/workspaces/:wsId/tasks      # Create task
GET    /api/v1/tasks/:taskId               # Retrieve single task with subtasks
PATCH  /api/v1/tasks/:taskId               # Update task fields (status, priority)
DELETE /api/v1/tasks/:taskId               # Soft delete task
```

---

## 3. Query Parameters: Pagination, Filtering & Sorting

1. **Cursor-Based Pagination** (Preferred for infinite virtual scrolling):
   - `?cursor=eyJpZCI6OTAyMX0&limit=50`
2. **Filtering Conventions**:
   - `?status=IN_PROGRESS,TODO&priority=HIGH&assigneeId=uuid`
3. **Sorting Conventions**:
   - `?sortBy=dueDate&sortOrder=asc`

---

## 4. Security & Header Standards

- **Header Authentication**: `Authorization: Bearer <jwt_access_token>`.
- **Cookie Authentication**: Supports `access_token` and `refresh_token` (`HttpOnly`, `SameSite=Lax`, `Secure`).
- **Request Tracing**: `x-request-id` generated and echoed on all responses.
