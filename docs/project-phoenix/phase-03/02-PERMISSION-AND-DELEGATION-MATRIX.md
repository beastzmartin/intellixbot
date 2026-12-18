# Phase 03 · 02 — Permission and delegation matrix

Sources: `backend/src/modules/rbac/constants/permissions.constant.ts` (keys, default role grants, `OWNER_ONLY_PERMISSIONS`),
`authorization.service.ts` (`assertWithinCeiling`, `canDelegatePermissionScope`, `validateDelegationCeiling`,
`lockActorAuthority`), `roles.service.ts`, `people/member-types.ts`.

## Kinds of authority (kept separate)

| Authority | Decided by |
|---|---|
| Do an action | `assertPermission(actor, key, ctx)` on the effective matrix (role + overrides + inherited org keys + plan + module switch) |
| Manage roles | `workspace.roles.create/update/delete`, `organization.roles.*` |
| Assign a role to a member | `workspace.members.manage_roles` **and** `validateDelegationCeiling` on every permission of the target role |
| Change a member's personal rights | `permissions.manage` **and** the ceiling for every ALLOW and every lifted DENY |
| Delegate a permission | Actor must hold the key granted (not denied, not `NO_ACCESS`) at a scope that contains the requested scope |
| Owner-only keys | Never leave the OWNER role (`OWNER_ONLY_PERMISSION_PROTECTED`), never cloned |
| Manage a target member | `assertCanManageMember`: owner untouchable; only the owner manages ADMIN; no self-management |

## Scopes

`OWN`, `TEAM`, `DEPARTMENT`, `PROJECT`, `ALL`, plus `NO_ACCESS`. Containment comes from `canDelegatePermissionScope`
(an explicit table, not string or numeric order). `NO_ACCESS` and a denied entry give no delegation authority; a request
without a scope is treated as `ALL` and refused unless the actor holds `ALL`. Section 05 test
`create and clone: permission, scope, missing scope, denied entries and system keys` covers each branch.

## Rank

The current code does not use role rank to decide delegation; it compares the concrete permission and scope sets
(PHX-013 original "actorRank === 0 skip" path was removed in section 05). There is therefore no rank-zero versus
missing-rank distinction left to test. Recorded as NOT_APPLICABLE, with the permission-set rule as the replacement.

## Actor × operation (tested)

| Actor | Operation | Requested scope | Expected | Actual | Evidence |
|---|---|---|---|---|---|
| Delegated admin (holds TASK_READ TEAM) | create role TASK_READ | TEAM | allow | allow | S05 `create and clone…` |
| same | create role TASK_READ | ALL | deny | `SCOPE_DELEGATION_DENIED` | S05 |
| same | create role TASK_READ | none | deny | `SCOPE_DELEGATION_DENIED` | S05 |
| same | create role TASK_DELETE (not held) | OWN | deny | `PERMISSION_DELEGATION_DENIED` | S05 |
| same | create role WORKSPACE_DELETE | ALL | deny | `OWNER_ONLY_PERMISSION_PROTECTED` | S05 |
| same | role key `ADMIN` | — | deny | `ROLE_KEY_RESERVED` | S05 |
| same | clone role with an explicit deny | — | copy deny as deny | deny kept | S05 |
| Delegated admin with TASK_UPDATE `NO_ACCESS` | assign role with TASK_UPDATE | any | deny | refused | S05 `assignment…` |
| Admin | reset ADMIN when defaults exceed actor | — | deny | refused | S05 `reset…` |
| Owner | reset ADMIN | — | allow | allow | S05 `reset…` |
| Anyone | reset / edit OWNER | — | deny | `OWNER_ROLE_PROTECTED` | S05 |
| Org custom-role admin | create/edit org role beyond own | ALL | deny | refused | S05 `organization roles follow the same rule` |
| Admin | edit invitation / lift a personal DENY | — | ceiling applies | applied | S05 `editing an invitation…` |
| Delegated admin, **demoted while the grant waits** | create role | TEAM | deny | `PERMISSION_DENIED`, no row | P03 C05 |
| Delegated admin, **own role edited while the grant waits** | create role | TEAM | deny | `PERMISSION_DENIED`, no row | P03 C05 |
| Delegated admin, demotion **rolled back** | create role | TEAM | allow | allow | P03 C05 |
| Delegated admin, **suspended while assigning** | bulk assign | — | deny | refused, target unchanged | P03 C05 |
| Guest / collaborator | receive internal role by assignment | — | deny | refused (needs conversion) | S05 PHX-014 |
| External client | receive staff role | — | deny | refused | S05 `cannot be turned into staff…` |

S05 = `backend/test/e2e/auth-membership-permissions-postgres.e2e-spec.ts`; P03 =
`backend/test/e2e/phoenix-phase03-concurrency-postgres.e2e-spec.ts`.

## Before and after (this phase)

| Path | Before (HEAD `091cdaf`) | After |
|---|---|---|
| create / edit / clone / reset workspace role, create / edit org role, bulk assign, member overrides | Checks ran before the write transaction with no lock; a demotion or role edit committed in between could not stop the grant (P03 C05 failed 4/4 on HEAD: the grant never waited) | Grant re-checked inside its transaction while the actor's membership, organization membership, workspace, organization and role rows are held `FOR SHARE` |
| reset to default | Did not touch the role row, so it never conflicted with someone relying on that role | Touches `roles.updated_at` inside the transaction |
| member overrides | Did not touch the membership row | Touches `workspace_memberships.updated_at`, so an override change and a grant by that member serialize |
| bulk assign | Single `updateMany`, no transaction | Transaction with lock + re-check |
