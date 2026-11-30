# Advanced RBAC & Authorization Architecture

## 1. Principles of Authorization

The Advanced Task Management Platform (ATMP) enforces a **deny-by-default, server-authoritative, zero-trust** authorization model:
1. **Deny-by-Default**: Every endpoint denies access unless an explicit permission or ownership grant evaluates to `true`.
2. **Hierarchical Inheritance**: Organization owners and administrators inherit management privileges over workspaces created within their organization.
3. **Scope Containment**: Roles and permissions are strictly partitioned between `ORGANIZATION` and `WORKSPACE` scopes. An organization role cannot be assigned to a workspace membership, and vice versa.
4. **Delegation Ceiling (No Privilege Escalation)**: No user may assign, create, or modify a role with permissions that exceed their own active permissions.
5. **Protected System Roles**: System-defined roles (`OWNER`, `ADMIN`, `MANAGER`, `MEMBER`, `VIEWER`, `GUEST`) cannot be deleted or arbitrarily modified. The `OWNER` role cannot be directly assigned; it requires an explicit ownership transfer transaction.

---

## 2. Granular Permissions Catalog (38 Keys)

### Organization Permissions
| Permission Key | Description | Built-In Roles Granted |
| :--- | :--- | :--- |
| `organization.read` | View organization details and overview | `OWNER`, `ADMIN`, `MANAGER`, `MEMBER`, `VIEWER` |
| `organization.update` | Update organization profile and settings | `OWNER`, `ADMIN` |
| `organization.archive` | Archive organization and freeze operations | `OWNER` |
| `organization.restore` | Restore archived organization | `OWNER` |
| `organization.delete` | Permanently delete organization | `OWNER` |
| `organization.transfer_ownership` | Transfer supreme organization ownership | `OWNER` |
| `organization.members.read` | View organization members list | `OWNER`, `ADMIN`, `MANAGER`, `MEMBER`, `VIEWER` |
| `organization.members.invite` | Issue mobile number invitations | `OWNER`, `ADMIN`, `MANAGER` |
| `organization.members.remove` | Remove organization member | `OWNER`, `ADMIN` |
| `organization.members.suspend` | Suspend or reactivate member | `OWNER`, `ADMIN` |
| `organization.members.manage_roles` | Assign and update member roles | `OWNER`, `ADMIN` |
| `organization.roles.read` | View role catalog and permissions | `OWNER`, `ADMIN`, `MANAGER`, `MEMBER` |
| `organization.roles.create` | Create custom organization roles | `OWNER`, `ADMIN` |
| `organization.roles.update` | Modify custom organization roles | `OWNER`, `ADMIN` |
| `organization.roles.delete` | Delete custom organization roles | `OWNER`, `ADMIN` |

### Workspace Permissions
| Permission Key | Description | Built-In Roles Granted |
| :--- | :--- | :--- |
| `workspace.create` | Create workspaces (within organization) | `OWNER`, `ADMIN`, `MANAGER`, `MEMBER` |
| `workspace.read` | View workspace details and metadata | `OWNER`, `ADMIN`, `MANAGER`, `MEMBER`, `VIEWER`, `GUEST` |
| `workspace.update` | Update workspace settings and icon | `OWNER`, `ADMIN`, `MANAGER` |
| `workspace.archive` | Archive workspace | `OWNER`, `ADMIN` |
| `workspace.restore` | Restore archived workspace | `OWNER`, `ADMIN` |
| `workspace.delete` | Permanently delete workspace | `OWNER` |
| `workspace.transfer_ownership` | Transfer supreme workspace ownership | `OWNER` |
| `workspace.members.read` | List workspace members | `OWNER`, `ADMIN`, `MANAGER`, `MEMBER`, `VIEWER` |
| `workspace.members.invite` | Issue workspace invitations | `OWNER`, `ADMIN`, `MANAGER` |
| `workspace.members.remove` | Remove workspace member | `OWNER`, `ADMIN` |
| `workspace.members.suspend` | Suspend or reactivate workspace member | `OWNER`, `ADMIN` |
| `workspace.members.manage_roles` | Assign workspace roles | `OWNER`, `ADMIN` |
| `workspace.roles.read` | View workspace roles | `OWNER`, `ADMIN`, `MANAGER`, `MEMBER` |
| `workspace.roles.create` | Create custom workspace roles | `OWNER`, `ADMIN` |
| `workspace.roles.update` | Modify custom workspace roles | `OWNER`, `ADMIN` |
| `workspace.roles.delete` | Delete custom workspace roles | `OWNER`, `ADMIN` |

### Team, Invitation, and Audit Permissions
| Permission Key | Scope | Description | Built-In Roles Granted |
| :--- | :--- | :--- | :--- |
| `team.create` | `ORGANIZATION` | Create functional teams | `OWNER`, `ADMIN`, `MANAGER` |
| `team.read` | `ORGANIZATION` | View team rosters | `OWNER`, `ADMIN`, `MANAGER`, `MEMBER`, `VIEWER` |
| `team.update` | `ORGANIZATION` | Update team details and leaders | `OWNER`, `ADMIN`, `MANAGER` |
| `team.archive` | `ORGANIZATION` | Archive functional team | `OWNER`, `ADMIN` |
| `team.restore` | `ORGANIZATION` | Restore archived team | `OWNER`, `ADMIN` |
| `team.delete` | `ORGANIZATION` | Delete functional team | `OWNER`, `ADMIN` |
| `team.members.manage` | `ORGANIZATION` | Add or remove team members | `OWNER`, `ADMIN`, `MANAGER` |
| `invitation.create` | Both | Issue pending invitations | `OWNER`, `ADMIN`, `MANAGER` |
| `invitation.read` | Both | List pending invitations | `OWNER`, `ADMIN`, `MANAGER` |
| `invitation.revoke` | Both | Revoke pending invitations | `OWNER`, `ADMIN`, `MANAGER` |
| `audit.read` | Both | Read audit event history | `OWNER`, `ADMIN` |

---

## 3. Enforcement Mechanisms

### `@RequirePermissions(...)` & `PermissionGuard`
Controllers declare granular access requirements declaratively:
```typescript
@Patch(':organizationId')
@RequirePermissions(PermissionKey.ORGANIZATION_UPDATE)
async updateOrganization(...)
```
`PermissionGuard` extracts tenant parameters (`organizationId`, `workspaceId`) dynamically from URL route parameters, request headers (`x-tenant-id`, `x-workspace-id`), query strings, or JSON bodies, and delegates resolution to `AuthorizationService`.

### `AuthorizationService.can()` Execution Flow
1. **Context Validation**: Deny if neither `organizationId` nor `workspaceId` is supplied.
2. **Supreme Ownership Check**: If caller matches `workspace.ownerId` or `organization.ownerId`, immediately grant access.
3. **Active Membership Resolution**: Look up caller's membership (`status: 'ACTIVE'`). Suspended or removed memberships return `false`.
4. **Role Permission Match**: Check if the member's assigned role includes the required permission key.
5. **Organizational Inheritance**: For workspace queries within an organization, check if caller is Organization Owner or Admin with inherited authority.

### Delegation Ceiling Validation
```typescript
await this.authz.validateDelegationCeiling(actorId, targetRoleId, { organizationId });
```
Prevents an admin or manager from assigning or creating a role that grants permissions they themselves do not possess.
