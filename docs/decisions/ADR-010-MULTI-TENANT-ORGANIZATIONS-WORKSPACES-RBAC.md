# ADR-010: Multi-Tenant Organizations, Workspaces, Teams, Advanced RBAC & Delegation Ceilings

## Status
`APPROVED` (2026-11-26)

## Context
Phase 3 of the Advanced Task Management Platform requires an enterprise-ready organizational and multi-tenant authorization foundation capable of supporting personal productivity, small teams, and large enterprise environments. The system must establish strict tenant isolation, dynamic user context switching, and role-based access control with granular permissions.

## Decision

### 1. Hierarchy & Resource Boundaries
- The foundational data container for projects and tasks is the **Workspace**.
- Workspaces can be:
  - `PERSONAL`: Strictly uncoupled from organizations, private to the owner, provisioned idempotently upon onboarding, and non-archivable/non-transferable.
  - `TEAM` (Standalone): Uncoupled from organizations, owned by a user, collaborative.
  - `ORGANIZATION`: Belonging to an enterprise organization container.
- An **Organization** acts as an administrative and billing umbrella, containing multiple workspaces, functional teams, and organizational memberships.

### 2. Dual-Scoped RBAC & Granular Permissions
- Permissions and Roles are strictly partitioned into `ORGANIZATION` and `WORKSPACE` scopes.
- A catalog of 38 stable granular permission keys is seeded idempotently at application startup.
- Six protected system roles are established for both scopes: `OWNER`, `ADMIN`, `MANAGER`, `MEMBER`, `VIEWER`, `GUEST`.
- Custom roles can be created within organizations and workspaces.
- **Delegation Ceiling Rule**: An actor cannot create or assign a role with permissions they do not possess themselves.
- **Last Owner Rule**: A supreme owner cannot leave or be removed without an explicit ownership transfer.

### 3. Mobile Number Invitations & Identity Matching
- Invitations are issued to canonical E.164 phone numbers.
- Cryptographic 32-byte tokens are hashed using SHA-256 for database storage.
- Invitations expire after 7 days and are single-use.
- Recipient identity verification strictly enforces that the accepting user's verified phone matches the invitation's recipient phone number (`403 Forbidden` on mismatch).
- Automated WhatsApp invitation messaging is marked `BLOCKED` awaiting official IntellixAPI template documentation.

## Consequences

### Positive
- Strict tenant isolation prevents cross-tenant data leaks (proven by automated E2E negative tests).
- Personal productivity is guaranteed: every user has a permanent personal workspace.
- Complete auditability: all lifecycle and role changes are recorded in `AuditLog`.
- Zero trust / deny-by-default execution in `PermissionGuard`.

### Negative / Trade-offs
- Two-level hierarchy requires client-side tenant context awareness (`x-tenant-id`, `x-workspace-id`).
- Automated WhatsApp invitation delivery remains pending official template documentation.
