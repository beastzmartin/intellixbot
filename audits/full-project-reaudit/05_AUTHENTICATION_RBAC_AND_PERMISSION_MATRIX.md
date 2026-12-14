# 05 — Authentication, RBAC and Permission Matrix

> **Audit**: Intellix.Bot — Project Phoenix  
> **Scope**: Authentication flows, rate limiting, environment secret guards, RBAC delegation hierarchy, restricted member types (`GUEST`, `PROJECT_COLLABORATOR`, `EXTERNAL_CLIENT`), cache invalidation, and Role × Action Authorization Matrix.

---

## 1. Authentication & Security Infrastructure Findings

### `PHX-012` — Global Rate-Limit Window Defaults to 60 Milliseconds (`AUD-04`)
- **Severity**: **P0 — Critical** | **Evidence Confidence**: High (Confirmed in source + `AUD-04` runtime throttler probe)
- **Location**: `backend/src/config/app.config.ts:17`, `backend/src/app.module.ts:79`, `backend/src/config/env.validation.ts:60`, `backend/.env.example:18`
- **Root Cause**: `THROTTLE_TTL` defaults to `60` (intended as seconds), while `@nestjs/throttler` v5 interprets `ttl` in **milliseconds** (`60_000` is one minute).
- **Business & Security Impact**: Every endpoint without an explicit `@Throttle({ default: { ttl: 60_000, ... } })` override enforces 120 requests per 60 ms (~2,000 req/s per IP), leaving public, webhook-adjacent, search, export, and operational APIs practically unthrottled against brute-force or DoS floods. (Auth login/OTP endpoints have explicit `60_000` ms overrides.)

### `PHX-017` — Non-Atomic OTP Resend Race & Optional OAuth Nonce
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/modules/auth/services/challenge.service.ts:260-276` (`resend`); `backend/src/modules/auth/services/google-oauth.service.ts:267-269` (`nativeLogin`)
- **Root Cause**:
  1. `ChallengeService.resend()` reads `old.status === 'CONSUMED'`, updates non-atomically (`updateChallenge` without `updateMany` conditional status check), then issues a new OTP with `enforceCooldown: false`. Parallel requests to `/resend` bypass the cooldown and trigger multiple paid WhatsApp/Email OTP dispatches.
  2. `GoogleOAuthService.nativeLogin` passes `allowMissingNonce: !input.nonce`, relaxing replay protection if mobile clients omit a nonce.

### `PHX-018` — `NODE_ENV` Defaults to `Development`, Weakening Fail-Closed Security Switches
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/config/env.validation.ts:25, 428-470`; consumers in `secret-box.service.ts:11-16`, `net-guard.ts:18-20`, `platform-admin.guard.ts:36-37`, `rate-limiter.service.ts`
- **Root Cause**: `EnvironmentVariables.NODE_ENV` defaults to `Environment.Development` if `NODE_ENV` is unset. Production secret checks (`SECRET_BOX` fallback key check, `PLATFORM_ADMIN_MFA_OPTIONAL`, `INTEGRATIONS_ALLOW_PRIVATE_NETWORK`) only harden strictly when `NODE_ENV === 'production'` or `'staging'`.
- **Expected Behavior**: Fail startup when `NODE_ENV` is omitted in containerized/non-local runs, and never fall back to hardcoded dev secrets (`dev_test_otp_hash_secret_strictly_32_characters_long`) in `SecretBoxService`.

---

## 2. RBAC, Role Cloning & Membership Lifecycle Findings

### `PHX-013` — Delegation Ceiling, Role Reset & Org Role Privilege Escalation Gaps
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/modules/rbac/services/roles.service.ts:116-128, 202-216, 669-702`; `backend/src/modules/rbac/services/authorization.service.ts:1388-1420`
- **Root Cause**:
  1. `RolesService.resetWorkspaceRoleToDefault` checks only `WORKSPACE_ROLES_UPDATE` — it omits the `OWNER` target protection guard and omits `assertCanDelegatePermissions`, permitting a subordinate role manager to reset an admin/restricted role cleanly outside their own permission ceiling.
  2. `AuthorizationService.validateDelegationCeiling` skips the workspace delegation check when `actorRank === 0` (`actorRank > 0` check ignores `0`!), and in the organization role branch ignores permission `scope` (`OWN` -> `ALL` escalation within a granted key!), `granted = false` entries, and `OWNER_ONLY_PERMISSIONS`.
  3. Org custom role create/update (`roles.service.ts:116-128, 202-216`) does not call `invalidateOrganizationCache`.

### `PHX-014` — `EXTERNAL_CLIENT` Omitted From Restricted Member Controls
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/modules/auth/services/restricted-scope.service.ts:4, 29-42`; `roles.service.ts:744-756` (`assignRoleToMembers`)
- **Root Cause**: `RESTRICTED_MEMBER_TYPES` is hardcoded to `['GUEST', 'PROJECT_COLLABORATOR']`, excluding `EXTERNAL_CLIENT`. In addition, `RestrictedScopeService.taskOf()` resolves parent tasks only from `checklistId` and `itemId`, ignoring direct attachment, comment, dependency, or time-entry IDs when evaluated by restricted-scope middleware/helpers.

### `PHX-015` — Member Reactivation Seat Bypass & Guest Conversion Escalation Risk
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/modules/workspaces/services/workspaces.service.ts:2532-2540` (`reactivateMember`), `:3049-3163` (`convertGuestToMember`)
- **Root Cause**:
  1. `reactivateMember` only runs `checkSubscriptionSeatAvailability` if `membership.status !== 'SUSPENDED'` (`:2532`), allowing unlimited suspended accounts to be reactivated above paid seat caps!
  2. `convertGuestToMember` checks `MEMBERS_UPDATE` without owner protection or `assertCanManageMember`, skips seat check if already `ACTIVE`, and fails to clear prior `memberPermissionOverride` rows from guest status.

### `PHX-016` — Organization & Invitation Cache Invalidation / Suspension Gaps
- **Severity**: **P1 — High** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `organizations.service.ts:543-860`; `invitations.service.ts:1788-1808, 1849, 1913-1956`
- **Root Cause**: `OrganizationsService.suspendMember`/`reactivateMember`/`removeMember` and `InvitationsService.acceptInvitation` (org branch) omit `authz.invalidateOrganizationCache`. Org invite acceptance fails to check if the organization is suspended and omits org-owner protection; reusable workspace invite links overwrite an active member's role while retaining old overrides.

### `PHX-019` — `RESTRICTED` Project Access Asymmetry & Persistent Creator Override
- **Severity**: **P2 — Medium** | **Evidence Confidence**: High (Confirmed in source)
- **Location**: `backend/src/modules/projects/services/project-access.service.ts:622-634, 724-753`
- **Root Cause**: A user with `PROJECT_UPDATE: ALL` (without `PROJECT_MANAGE_MEMBERS`) is denied listing a `RESTRICTED` project in `getAccessibleProjectIds`, yet can read its details directly by ID (`:622-629`). Separately, `project.createdBy === userId` (`:634, 753`) bypasses `ProjectMember` removal forever.

---

## 3. Discovered Role & Permission Registry Summary

- **Permission Keys**: **320 keys** synced cleanly across `backend/src/modules/rbac/constants/permissions.constant.ts` and `mobile-frontend/src/access/permissionKeys.generated.ts` (verified via `check:permissions-drift`).
- **Scopes Confirmed in Codebase (`PermissionScope`)**: `ALL`, `DEPARTMENT`, `TEAM`, `SELECTED_PROJECTS`, `ASSIGNED`, `OWN`, `NO_ACCESS`.
- **Roles Discovered**:
  - Workspace system roles: `OWNER`, `ADMIN`, `MANAGER`, `DEPARTMENT_HEAD`, `PROJECT_MANAGER`, `HR_ADMIN`, `HR_MANAGER`, `HR_EXECUTIVE`, `PAYROLL_MANAGER`, `REPORTING_MANAGER`, `MEMBER`, `VIEWER`, `GUEST`, `PROJECT_COLLABORATOR`, `EXTERNAL_CLIENT`, `TEAM_LEADER` (partially mapped via custom/team-access rules — see Open Decision `FND-008`), plus custom cloned workspace & organization roles.
  - Platform Super Admin roles (`PlatformRole`): completely isolated via `PlatformAdminGuard` requiring active `PlatformAdmin`, IP/network check, and TOTP MFA step-up (except when `PLATFORM_ADMIN_MFA_OPTIONAL=true` in local dev).

---

## 4. Complete Role × Capability Matrix (Backend Enforced vs Frontend Gated vs Gaps)

> Legend: `ALL` = Full workspace | `DEPT` = Managed/own department(s) | `TEAM` = Direct/transitive reports & teams | `SEL_PROJ` = Assigned/managed projects | `ASSIGN` = Assigned/created/watched | `OWN` = Self only | `NO` = Denied | `GAP` = Security defect observed in backend

| Role / Capability | View Tasks | Create / Update Tasks | Delete Tasks | Manage Approvals | View / Manage Projects | Attendance Ops & Approve | HRMS Directory / Docs | Payroll Prepare & Approve | Billing & Wallet | Workspaces & Roles |
|---|---|---|---|---|---|---|---|---|---|---|
| **OWNER** | `ALL` | `ALL` | `ALL` | `ALL` (except maker-checker) | `ALL` | `ALL` (no self-approve) | `ALL` | `ALL` (`PHX-024/025` bugs) | `ALL` + owner-only | `ALL` + ownership transfer |
| **ADMIN** | `ALL` | `ALL` | `ALL` | `ALL` (no self-approve) | `ALL` | `ALL` (no self-approve) | `ALL` | Role-gated | View/Manage if granted | Cannot touch `OWNER`; `PHX-013` reset gap |
| **DEPARTMENT_HEAD / MANAGER** | `DEPT`/`TEAM` (`GAP` via `PHX-003/004`!) | `DEPT`/`TEAM` | `DEPT`/`OWN` | `TEAM`/`DEPT` | `SEL_PROJ`/`DEPT` | `TEAM`/`DEPT` | `DEPT` (`GAP`: `PHX-005` hr docs) | `NO` | `NO` | `NO` |
| **PROJECT_MANAGER** | `SEL_PROJ` | `SEL_PROJ` | `OWN`/Proj | `SEL_PROJ` | `SEL_PROJ` (Manage) | `OWN` | `NO` (Self-Service only) | `NO` | `NO` | `NO` |
| **HR_ADMIN / HR_MANAGER** | `NO`/`OWN` | `NO`/`OWN` | `NO` | HR workflows (`PHX-026/027` gaps) | `NO` | `ALL` (`no self-approve`) | `ALL` (`PHX-005`) | `NO` (unless Payroll role) | `NO` | Invited users only |
| **PAYROLL_MANAGER** | `NO`/`OWN` | `NO` | `NO` | Payroll approvals (`PHX-025` SoD gap!) | `NO` | View / Reconcile | View basic dir | Prepare & Approve (`PHX-024/025`) | `NO` | `NO` |
| **REPORTING_MANAGER** | `TEAM` (`GAP` `PHX-002/003/004`) | `TEAM` | `OWN` | `TEAM` | `SEL_PROJ` | `TEAM` | `TEAM` (`My Workplace` + team hub) | `NO` | `NO` | `NO` |
| **MEMBER** | `ASSIGN`/`TEAM` (`GAP`: `PHX-002/003/004/007`) | `OWN`/`ASSIGN` (`GAP`: `PHX-021` turn off proof) | `OWN` | Request only | Open/Assigned (`GAP`: `PHX-019`) | Self check-in (`My Workplace`) | Self-Service only (`/my-workplace`) | Self Payslips only (`My Workplace`) | Personal WS only (`NO` in org) | `NO` |
| **VIEWER** | `ASSIGN`/`ALL` read (`GAP`: `PHX-003/004`) | `NO` | `NO` | `NO` | Read | Self check-in if enabled | Self-Service only | Self Payslips | `NO` | `NO` |
| **GUEST / PROJECT_COLLABORATOR** | `SEL_PROJ` / `ASSIGN` | If proj-granted | `NO` | `NO` | `SEL_PROJ` | `NO` | `NO` | `NO` | `NO` | `NO` (`PHX-015` convert gap) |
| **EXTERNAL_CLIENT** | Visible client deliverables only | Client comment | `NO` | Client sign-off (`PHX-022` replay) | Client Portal (`/client-portal`) | `NO` | `NO` | `NO` | `NO` | `PHX-014` omitted from restricted list |

*Note on Custom Roles*: Custom roles cloned from system templates inherit `delegationCeiling` constraints, except `resetWorkspaceRoleToDefault` and `actorRank === 0` (`PHX-013`). Web (`route-access.ts`) and Mobile (`capabilities.ts` + `TenantNavigator.tsx`) align cleanly on route visibility (verified in source), except where backend APIs expose unauthorized project data via `Departments`/`Workload`/`Subtask` bypasses.
