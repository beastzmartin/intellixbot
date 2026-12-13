# Complete Member Flow Audit, Bug Register & Master Upgradation Prompt

- **Date**: 2026-12-11
- **Status**: Audited across `backend/`, `web-frontend/`, and `mobile-frontend/` (no application source mutated)
- **Scope**: End-to-End Member Lifecycle Flow (Provisioning, Invitation, Activation, Onboarding, Workspace Switching, Role/Module/Seat Management, Suspension, Leave, Removal, Ownership Transfer) + Daily Member Runtime Experience (Auth/Phone Gate, `/me/context`, `MY_WORK` Dashboard, `/my-tasks`, Notifications/Deep Links, Self-Service post-`DEC-337`)

---

## Executive Summary

The platform models a **User** as a global identity (`users`) that holds one or more scoped **WorkspaceMemberships** and/or **OrganizationMemberships**, with server-authoritative RBAC, module access arrays (`moduleAccess`), modular paid seats (`ModuleSeatAssignment`), and real-time socket invalidation (`user:{id}`, workspace epochs).

While core RBAC tenant isolation and `DEC-337` HRMS admin separation are solid in the happy path, cross-stack inspection reveals **14 confirmed bugs** (`4 P0`, `7 P1`, `3 P2`) spanning dual overlapping provisioning pipelines (`InvitationsService` vs `AccountProvisioningService`), seat-limit leaks and bypasses, activation dead-ends for email-only users, consentless `DIRECT` workspace additions, missing Leave Workspace controls for plain `MEMBER`s on Web and Mobile, broken invitation modal links on Web, missing `/activate` and `/invitations` deep links on Mobile, stale HRMS notification routing post-`DEC-337`, and task/seat cleanup gaps on member departure.

---

## Part I — How the Complete Member Flow Works Today

### 1. End-to-End Lifecycle & Runtime Map

```text
Admin Action (/people or /invitations)
  ├── Pipeline A: InvitationsService (/invitations, kind = 'INVITATION')
  │     └── Token/Link or Pending Invite ──> /invitations/accept OR /account?tab=invitations
  │
  └── Pipeline B: AccountProvisioningService (/people/accounts, kind = 'ACTIVATION')
        ├── New User ──> status: PENDING_ACTIVATION + INVITED/DRAFT membership ──> /activate?token=...
        ├── Existing User (INVITE) ──> kind = 'INVITATION'
        └── Existing User (DIRECT) ──> auto-extracts token & calls acceptInvitation server-side
                                              │
                                              ▼
Auth & Activation Verification (LoginService + AccountProvisioning)
  ├── Web: /activate (handles MFA & setupPassword; FAILS on Phone Gate)
  └── Mobile: AccountFlowCoordinator (previewActivation -> OTP -> acceptActivatedInvitation -> login)
                                              │
                                              ▼
Context Bootstrap & Daily Runtime (GET /me/context -> UserContextService)
  ├── Web: WorkspaceContext + route-access.ts + navigation-registry.constant.ts + RealtimeProvider
  ├── Mobile: contextStore + ShellSurfaces + capabilities.ts + notificationCenter
  └── Member Views: MY_WORK Dashboard | /my-tasks | Projects | Approvals | Attendance/Leave | Inbox | /account
                                              │
                                              ▼
Membership Mutation / Exit (WorkspacesService & OrganizationsService)
  ├── Role / moduleAccess / Seat edit (PersonActions, MemberDetailDrawer, Mobile PersonAdminPanel)
  ├── Suspend / Remove / Leave / Transfer Ownership
  └── cleanupWorkspaceOperationalStateTx (depts, projects, reporting, approval delegations)
```

### 2. Stage-by-Stage Mechanics

1. **Stage 1 — Dual Provisioning & Invitation Pipelines**
   - **Standard Invitations** ([invitations.controller.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/invitations/controllers/invitations.controller.ts), [invitations.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/invitations/services/invitations.service.ts)): Supports email, phone, and reusable link invitations (`kind: 'INVITATION'`). Checks active workspace seat usage (`ACTIVE` + `INVITED` vs `entitlements.limits.seats ?? sub.memberLimit`, `invitations.service.ts:701-708`) and org phone duplicates (`invitations.service.ts:518-525`). Acceptance (`invitations.service.ts:1632-2204`) creates a membership or reactivates a `REMOVED` membership (`1881-1907`).
   - **Account Provisioning** ([people.controller.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/people/controllers/people.controller.ts), [account-provisioning.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/people/services/account-provisioning.service.ts)): Lets admins pre-provision a person (`/people/accounts`). For unknown identities, creates a `PENDING_ACTIVATION` user (`account-provisioning.service.ts:696-702`) without storing unverified contacts directly on the `User` row, creates an `INVITED` or `DRAFT` `WorkspaceMembership`, and issues a `kind: 'ACTIVATION'` invitation. For existing users, branches on `dto.activationMethod` (`'DIRECT'` vs `'INVITE'`, `225-229`).

2. **Stage 2 — Activation & Acceptance UX**
   - **Web `/activate`** ([web-frontend/src/app/activate/page.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/activate/page.tsx#L83-L93)): Signs the user in, handles MFA, sets password if `preview?.setupPassword && !r.accountAlreadyExisted`, and completes acceptance.
   - **Web `/invitations/accept` & `/account?tab=invitations`**: Token-based links land on [invitations/accept/page.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/invitations/accept/page.tsx#L29-L32). Authenticated users can accept or decline any pending invite in [AccessTabs.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/account/AccessTabs.tsx#L205-L246), linked from [WorkspaceSwitcher.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/layout/WorkspaceSwitcher.tsx#L552).
   - **Mobile Activation & Invitations**: [AccountFlowCoordinator](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/auth/accountFlows/coordinator.ts#L366-L410) runs `previewActivation -> startActivation -> verifyActivation -> acceptActivatedInvitation` and hands off to sign-in (`MOB15-001`). Signed-in users view pending invites on [InvitationsScreen.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/invitations/screens/InvitationsScreen.tsx).

3. **Stage 3 — Context Bootstrap, RBAC & Workspace Switching**
   - **`GET /me/context`** ([user-context.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/user-context/services/user-context.service.ts)): Returns active memberships, pending invitations, resolved effective permissions ([authorization.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/rbac/services/authorization.service.ts)), workspace-filtered navigation from [navigation-registry.constant.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/user-context/constants/navigation-registry.constant.ts), `enabledModules`, `moduleAccess`, `dashboardPerspective` (`MY_WORK` for `MEMBER`), and `clientPortalAccess`.
   - **Web** ([WorkspaceContext.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/workspace/WorkspaceContext.tsx), [route-access.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/workspace/route-access.ts)) and **Mobile** ([contextStore.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/workspaces/contextStore.ts), [ShellSurfaces.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/workspaces/screens/ShellSurfaces.tsx)) switch active workspaces cleanly without re-authentication unless workspace sign-in requirements demand step-up auth.

4. **Stage 4 — Daily Member Runtime (Post-`DEC-337`)**
   - **Dashboards**: Plain `MEMBER`s land on `MY_WORK` ([dashboard-statistics.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/dashboards/services/dashboard-statistics.service.ts#L555-L558), [1080-1160](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/dashboards/services/dashboard-statistics.service.ts#L1080-L1160)); personal workspace owners land on `PERSONAL_OVERVIEW` (`1644-1665`, `2578-2625`).
   - **Tasks**: `/my-tasks` ([my-tasks/page.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/my-tasks/page.tsx#L1-L14)) sets `initialScope="MINE"`, where backend [tasks.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/tasks/services/tasks.service.ts#L6773-L6809) returns `isAssigned || isOwner || isCreatedByMe || isFollowing` (with narrowed sub-modes `ASSIGNED_TO_ME`, `ASSIGNED_BY_ME`, `CREATED_BY_ME`, `FOLLOWING`).
   - **Attendance & Leave vs HRMS (`DEC-337`)**: `SYSTEM` `MEMBER` retains attendance & leave self-service ([leave/page.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/leave/page.tsx#L29-L36), [attendance/page.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/attendance/page.tsx)) while 18 `hrms.*` permissions were stripped from `SYSTEM` `MEMBER`.
   - **Notifications**: Web [notifications/page.tsx](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/notifications/page.tsx#L169-L191) calls `openNotification` ([notifications.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notifications.service.ts#L315-L343)) to verify server access before navigating via [inbox.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/notifications/inbox.ts#L47-L92). Mobile [notificationCenter.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/notifications/notificationCenter.ts) syncs unread counts over WebSocket and resolves destinations via [notifications/logic.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/notifications/logic.ts#L174-L250).

5. **Stage 5 — Member Lifecycle & Exit**
   - Admins update roles, `moduleAccess`, suspend, remove, or transfer ownership via [workspaces.controller.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/workspaces/controllers/workspaces.controller.ts) / [workspaces.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/workspaces/services/workspaces.service.ts) and [organizations.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/organizations/services/organizations.service.ts).
   - Removals and voluntary `leaveWorkspace` invoke `cleanupWorkspaceOperationalStateTx` in [membership-lifecycle.helper.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/workspaces/services/membership-lifecycle.helper.ts#L44).

---

## Part II — Verified Bug Audit Register

### P0 — Critical Security, Consent, Data & Billing Bugs

| ID | Bug | Exact Location(s) | Root Cause & Impact |
|---|---|---|---|
| **P0-1** | **Email-only member activation dead-ends on Phone Verification Gate** | [account-provisioning.service.ts#L696-L702](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/people/services/account-provisioning.service.ts#L696-L702), [login.service.ts#L117-L122](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/auth/services/login.service.ts#L117-L122), [login.service.ts#L196-L198](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/auth/services/login.service.ts#L196-L198), [web-frontend/src/app/activate/page.tsx#L83-L93](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/activate/page.tsx#L83-L93) | Provisioning creates email-only users with `phoneVerifiedAt = null`. `LoginService.shouldRequirePhoneVerification` returns `true` for all non-external users when `auth.security.requirePhoneVerification !== false`, issuing a phone-gate outcome. Web `/activate` only accepts `isMfa(r)` or `isSuccess(r)` and throws `'Could not complete the sign-in.'` on phone-gate outcomes, permanently blocking email-only invited members from activating. |
| **P0-2** | **`DIRECT` provisioning forces existing users into workspaces without consent** | [account-provisioning.service.ts#L225-L229](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/people/services/account-provisioning.service.ts#L225-L229), [account-provisioning.service.ts#L843-L851](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/people/services/account-provisioning.service.ts#L843-L851) | When `activationMethod === 'DIRECT'` matches an existing `User`, `addExisting` calls `inviteExisting`, scrapes the raw token from `invited.activationUrl`, and invokes `invitations.acceptInvitation(user.id, contact.phone, inv.id, token, contact.email)` server-side on behalf of the target user. An external workspace admin can forcibly add any user to a workspace without consent or confirmation, binding admin-entered unverified contact info. |
| **P0-3** | **Removing or leaving a workspace leaks paid `ModuleSeatAssignment` seats** | [membership-lifecycle.helper.ts#L44](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/workspaces/services/membership-lifecycle.helper.ts#L44), [entitlements.service.ts#L391-L405](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/core/entitlements.service.ts#L391-L405), [modular-subscription.service.ts#L250](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/modular/modular-subscription.service.ts#L250), [modular-subscription.service.ts#L285-L296](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/modular/modular-subscription.service.ts#L285-L296), [modular-subscription.service.ts#L310-L315](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/modular/modular-subscription.service.ts#L310-L315), [modular-admin.service.ts#L438-L439](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/modular/modular-admin.service.ts#L438-L439), [modular-billing.service.ts#L581](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/saas/modular/modular-billing.service.ts#L581) | `cleanupWorkspaceOperationalStateTx` does not delete `ModuleSeatAssignment` rows. While `EntitlementsService.loadSeats` ignores removed users at runtime, `seatOwner`, `assign` (`SEAT_LIMIT_REACHED`), `setSeats` (`SEATS_IN_USE`), and billing summaries count **all** `moduleSeatAssignment` rows regardless of membership status. `releaseInactive()` exists only as an uncalled utility. Departed members permanently occupy paid seats. |
| **P0-4** | **Seat limit bypasses on invite acceptance, `DRAFT` activation & org email invites** | [invitations.service.ts#L518-L525](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/invitations/services/invitations.service.ts#L518-L525), [invitations.service.ts#L701-L708](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/invitations/services/invitations.service.ts#L701-L708), [invitations.service.ts#L1632-L2204](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/invitations/services/invitations.service.ts#L1632-L2204), [account-provisioning.service.ts#L873-L905](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/people/services/account-provisioning.service.ts#L873-L905), [account-provisioning.service.ts#L1201-L1254](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/people/services/account-provisioning.service.ts#L1201-L1254), [workspaces.service.ts#L1780](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/workspaces/services/workspaces.service.ts#L1780) | (1) `createInvitation` checks `ACTIVE + INVITED` seats, but `acceptInvitation` does not re-check seat capacity inside its transaction — allowing reusable links or concurrent pending invitations to exceed `limits.seats`. (2) `DRAFT` accounts are excluded from `ACTIVE`/`INVITED` seat counts (`workspaces.service.ts:1780`), yet `activateNow` and `resendActivation` promote `DRAFT` accounts without calling `assertSeat(workspaceId)`. (3) Org invite duplicate detection filters only by `phoneNumber` when `canonicalPhone` is provided, leaving an email-only duplicate invitation gap. |

### P1 — Broken Flows, Lockouts & Cross-Platform Drift

| ID | Bug | Exact Location(s) | Root Cause & Impact |
|---|---|---|---|
| **P1-1** | **`AccountCenterModal` invitation links always fail** | [AccountCenterModal.tsx#L542](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/layout/AccountCenterModal.tsx#L542), [invitations/accept/page.tsx#L29-L32](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/invitations/accept/page.tsx#L29-L32) | `<Link href="/invitations/accept">` omits query parameters (`token` / `invitationId`), causing the target page to immediately abort with `'Missing invitation token in link.'` (unlike [WorkspaceSwitcher.tsx#L552](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/layout/WorkspaceSwitcher.tsx#L552), which correctly links to `/account?tab=invitations`). |
| **P1-2** | **Plain `MEMBER`s cannot leave a workspace on Web or Mobile** | [permissions.constant.ts#L1954-L2009](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/rbac/constants/permissions.constant.ts#L1954-L2009), [route-access.ts#L91](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/workspace/route-access.ts#L91), [workspaces/page.tsx#L522-L532](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/workspaces/page.tsx#L522-L532), [AccessTabs.tsx#L166-L203](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/components/account/AccessTabs.tsx#L166-L203), [openapi.ts#L1231](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/api/generated/openapi.ts#L1231) | Backend `SYSTEM` `MEMBER` lacks `workspaces.view`, which [route-access.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/workspace/route-access.ts#L91) requires to open `/workspaces` — the **only** Web page containing a `Leave` button. Web `/account?tab=workspaces` (`WorkspacesTab`) only renders `Open`. On Mobile, `leaveWorkspace` exists only in generated OpenAPI bindings and has zero UI entry points. |
| **P1-3** | **Mobile deep links ignore `/activate` and `/invitations/accept`** | [deepLinkParser.ts#L65-L86](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/infrastructure/deep-linking/deepLinkParser.ts#L65-L86), [deepLinkParser.ts#L88-L243](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/infrastructure/deep-linking/deepLinkParser.ts#L88-L243), [accountFlows/coordinator.ts#L366-L410](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/auth/accountFlows/coordinator.ts#L366-L410) | `AccountFlowCoordinator` implements native activation and invitation previews, but `deepLinkParser.ts` does not parse `activate` or `invitations` URL paths. Email/WhatsApp invite or activation links opened on mobile fail to route into the native flow. |
| **P1-4** | **Re-invited `REMOVED` members inherit stale task scopes & guest restrictions** | [invitations.service.ts#L1881-L1907](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/invitations/services/invitations.service.ts#L1881-L1907) | When reactivating a `REMOVED` membership, `acceptInvitation` updates `roleId`, `memberType`, `moduleAccess`, `scopedProjectIds`, etc., **but omits `scopedTaskIds`, `guestPermissions`, and `taskAssignmentEligible`**, preserving stale access/assignment flags from the member's prior membership. |
| **P1-5** | **Post-`DEC-337` member self-service gap & broken HRMS/Invitation notification links (`RBAC-HRMS-004`)** | [inbox.ts#L70-L92](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/notifications/inbox.ts#L70-L92), [notifications/logic.ts#L174-L239](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/notifications/logic.ts#L174-L239), [notifications.service.ts#L329-L334](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notifications.service.ts#L329-L334) | `DEC-337` stripped `hrms.*` permissions from `SYSTEM` `MEMBER`, leaving no non-HRMS-admin UI for member payslips, expense claims, HR helpdesk, or policies. Meanwhile Web `HR_RESOURCE_PATHS` and Mobile `notificationTarget` still map `HRMS_PAYSLIP`, `HRMS_EXPENSE`, `HRMS_POLICY`, `HRMS_HELPDESK_TICKET`, etc. to `/hrms/*` / `hrms_home`, hitting `403 NOTIFICATION_TARGET_ACCESS_DENIED` or blocked client routes. Additionally, Mobile `notificationTarget` lacks `case 'invitation':` and returns `null`. |
| **P1-6** | **Mobile `PersonAdminPanel` `ModuleSheet` cannot toggle `hrms` or enterprise modules** | [PersonAdminPanel.tsx#L54](file:///Users/muzammil/Documents/Task%20Management%20System%20/mobile-frontend/src/features/people/screens/PersonAdminPanel.tsx#L54), [permissions.constant.ts#L2181-L2201](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/rbac/constants/permissions.constant.ts#L2181-L2201) | Mobile hardcodes a 15-item `WORKSPACE_MODULES` list that omits `'hrms'`, `'automation'`, `'integrations'`, and `'billing'` present in backend `ALL_WORKSPACE_MODULES`, preventing mobile admins from granting/revoking those module permissions per member. |
| **P1-7** | **Web `WorkspaceContext` module check defaults permissive when `activeWorkspace` is unset** | [WorkspaceContext.tsx#L481](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/lib/workspace/WorkspaceContext.tsx#L481) | `if (!activeWorkspace) return !ORGANIZATIONAL_ONLY_MODULES.has(moduleKey);` grants tentative client-side module visibility before workspace hydration completes or when a user has zero active memberships, instead of failing closed (`false`) until confirmed. |

### P2 — Operational, Permissions & Consistency Bugs

| ID | Bug | Exact Location(s) | Root Cause & Impact |
|---|---|---|---|
| **P2-1** | **Web `/workspaces` renders `Create Workspace` and admin links without permission checks** | [workspaces/page.tsx#L211-L214](file:///Users/muzammil/Documents/Task%20Management%20System%20/web-frontend/src/app/workspaces/page.tsx#L211-L214) | Displays creation/management triggers regardless of user role capabilities, causing avoidable permission errors if accessed by custom-role users who only hold `workspaces.view`. |
| **P2-2** | **`MY_WORK` vs `/my-tasks` count/scope divergence (`UIX-024`)** | [dashboard-statistics.service.ts#L1134-L1160](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/dashboards/services/dashboard-statistics.service.ts#L1134-L1160), [dashboard-statistics.service.ts#L2371](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/dashboards/services/dashboard-statistics.service.ts#L2371), [tasks.service.ts#L6773-L6809](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/tasks/services/tasks.service.ts#L6773-L6809) | `MY_WORK` aggregates assigned OR owned tasks (`OR: [{ assignments: { some: { userId } } }, { ownerId: userId }]`), whereas `/my-tasks` defaults to `MINE` (`isAssigned || isOwner || isCreatedByMe || isFollowing`) or `ASSIGNED_TO_ME`, producing mismatched counts between Home badges/cards and `/my-tasks`. |
| **P2-3** | **Partial cleanup & stale active workspace pointer on member exit** | [membership-lifecycle.helper.ts#L44](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/workspaces/services/membership-lifecycle.helper.ts#L44), [workspaces.service.ts#L1136](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/workspaces/services/workspaces.service.ts#L1136), [workspaces.service.ts#L2673](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/workspaces/services/workspaces.service.ts#L2673), [schema.prisma#L752](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/schema.prisma#L752), [schema.prisma#L1491](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/schema.prisma#L1491), [schema.prisma#L3376](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/prisma/schema.prisma#L3376) | Departure cleanup removes department/project/reporting/delegation links, but leaves `TaskAssignment`, `TaskWatcher`, `TeamMember`, and `UserWorkspacePreference.lastActiveWorkspaceId` untouched. Open tasks remain assigned to departed accounts (without an automated unassign/handoff rule or deleted-assignee badge), and returning users briefly target a workspace they no longer belong to. |

---

## Part III — How the Member Flow Can Be Improved

1. **Unify Provisioning & Preserve Member Consent**
   - Deprecate silent server-side token auto-acceptance (`DIRECT` for existing users). Replace with either:
     - **Explicit Invite-to-Accept** for external existing users (instant push/in-app/bell prompt in `/account?tab=invitations` and Mobile `InvitationsScreen`), OR
     - Workspace/Org pre-verified domain SSO rules where organization ownership explicitly governs membership.
   - Make `AccountProvisioningService` an orchestration facade over one canonical `MembershipStateMachine` (`DRAFT -> INVITED -> ACTIVE | DECLINED -> SUSPENDED -> REMOVED`) so seat locks, reset fields on reactivation, and audit events live in one transaction helper.
   - Support seamless in-flow Phone Verification inside Web `/activate` (matching Mobile's multi-step `AccountFlowCoordinator`) or allow deferred phone binding inside onboarding after initial token-verified activation.

2. **Transactional Seat Integrity & Departure Hygiene**
   - Add `tx.moduleSeatAssignment.deleteMany({ where: { workspaceId, userId } })` and team/watcher cleanup directly inside `cleanupWorkspaceOperationalStateTx`, plus update `UserWorkspacePreference` fallback to the user's next active workspace (or `null`).
   - Re-verify `assertSeat(workspaceId)` inside `InvitationsService.acceptInvitation` (for reusable links / race conditions) and inside `activateNow` / `resendActivation` when promoting `DRAFT` memberships.
   - Add an explicit offboarding option (`unassignOpenTasks` / `reassignToUserId`) during `removeMember` and `leaveWorkspace`.

3. **First-Class Member Leave & Workspace Management UX**
   - Add a **Leave Workspace** action directly in Web `/account?tab=workspaces` (`AccessTabs.tsx` `WorkspacesTab`) and in Mobile `AccountHomeScreen` / `WorkspaceSwitcherSheet` / `WorkspaceList` — completely decoupled from `workspaces.view` admin permission.
   - Fix `AccountCenterModal.tsx:542` to route to `/account?tab=invitations` (or include the specific `?token=` when previewing a single invite).

4. **Complete Member Self-Service Post-`DEC-337` (`RBAC-HRMS-004`)**
   - Separate **Employee Self-Service (`MY_HR` / `attendance_leave` + personal payslips, expenses, policies, HR helpdesk)** from HR Administration (`hrms.*`).
   - Update Web `HR_RESOURCE_PATHS` and Mobile `notificationTarget` so member-facing HR notifications route to self-service routes when `!hasPermission('hrms.view')`, and add `case 'invitation':` to Mobile `notificationTarget`.

5. **Single Source of Truth Across Web, Mobile & Dashboards**
   - Drive Mobile `PersonAdminPanel` `ModuleSheet` from workspace `enabledModules` / backend `ALL_WORKSPACE_MODULES` returned by `/me/context` instead of hardcoded constants.
   - Add `/activate` and `/invitations/accept` universal/deep-link parsers to Mobile `deepLinkParser.ts` forwarding directly to `AccountFlowCoordinator`.
   - Unify the `"My Tasks"` / `"My Work"` filter contract (`UIX-024`) behind a shared query preset enum used by both `dashboard-statistics.service.ts` and `tasks.service.ts`.

---

## Part IV — Master Solutions & Upgradation Prompt

Copy and execute the prompt below cleanly inside this repository when ready to implement the fixes and upgrades.

```markdown
You are upgrading the Complete Member Flow across `backend/`, `web-frontend/`, and `mobile-frontend/` in this repository.

## Mandatory Pre-Execution Protocol
1. Read `AGENTS.md`, `PROJECT.md`, `.ai/MEMORY.md`, `.ai/CONTEXT.md`, `.ai/RULES.md`, `.ai/PROGRESS.md`, `.ai/CURRENT_TASK.md`, `.ai/HANDOFF.md`, and `docs/audits/COMPLETE_MEMBER_FLOW_AUDIT_AND_UPGRADATION_PROMPT.md` before making any edit.
2. Strictly preserve existing tenant isolation, server-authoritative RBAC, RFC 7807 error formatting, TypeScript strictness, and zero-data-loss production migration rules (any DB changes must use additive migrations or preserve existing rows; never reset or truncate live data).
3. Do NOT touch blocked OTP vendor choices (`STATUS: BLOCKED` on SMS provider selection). Use existing auth/challenge abstractions cleanly.

---

## Implementation Phases & Required Changes

### Phase 1 — Backend Lifecycle, Consent, Seat Integrity & Auth Activation
1. **Transactional Departure Cleanup (`backend/src/modules/workspaces/services/membership-lifecycle.helper.ts`, `workspaces.service.ts`, `organizations.service.ts`)**:
   - Extend `cleanupWorkspaceOperationalStateTx` to:
     - Delete `ModuleSeatAssignment` rows (`where: { workspaceId, userId }`) so removed/departing members immediately release paid modular seats.
     - Remove `TeamMember` and `TaskWatcher` memberships in that workspace.
     - Clear stale `UserWorkspacePreference.lastActiveWorkspaceId` when it matches the departed `workspaceId` (updating to another `ACTIVE` workspace if present, else `null`).
     - Support an optional `taskHandoff` policy (`UNASSIGN` or `REASSIGN` to `reassignToUserId`, validating target is an `ACTIVE` internal member of the workspace) in `removeMember` and `leaveWorkspace`.
   - Update `ModularSubscriptionService.seatOwner` / `assign`, `ModularAdminService.setSeats`, and `ModularBillingService` seat-count queries to always join/filter by `user.workspaceMemberships.some({ workspaceId, status: 'ACTIVE' })` as defense-in-depth alongside cleanup.

2. **Seat Limit & Reactivation Integrity (`backend/src/modules/invitations/services/invitations.service.ts`, `account-provisioning.service.ts`)**:
   - Extract one shared transactional helper to assert seat capacity inside `$transaction` with workspace/subscription row lock, and invoke it in:
     - `InvitationsService.createInvitation`
     - `InvitationsService.acceptInvitation` (only when activating a new or `REMOVED`/`INVITED` seat, not updating an already-`ACTIVE` user)
     - `AccountProvisioningService.activateNow` and `resendActivation` when promoting a `DRAFT` membership to `INVITED`/`ACTIVE`.
   - Fix organization duplicate-invite check in `InvitationsService` so email-only invitations check both `user.email` (verified/case-insensitive normalized) and pending invitations in addition to `phoneNumber`.
   - Fix `InvitationsService.acceptInvitation` reactivation update block (`REMOVED` -> `ACTIVE`) to reset/apply `scopedTaskIds`, `guestPermissions`, and `taskAssignmentEligible` cleanly from the invitation payload/role defaults rather than leaving stale values.

3. **Consent & Provisioning Unification (`backend/src/modules/people/services/account-provisioning.service.ts`)**:
   - Disallow silent consentless addition via `activationMethod: 'DIRECT'` for external existing users (`addExisting`): convert existing-user additions to an explicit pending invitation (`PENDING` invite + real-time notification + `/account?tab=invitations` surface) unless the caller holds verified Organization-level authority explicitly configured for auto-enrollment within the same org AND logs an audit event without silently mutating unverified user contacts.
   - Ensure activation sign-in (`LoginService` + `AccountProvisioningService` + `ActivationController`) cleanly handles email-only `PENDING_ACTIVATION` users when `auth.security.requirePhoneVerification` is enabled: either surface the standardized phone-gate challenge response expected by Web `/activate` or complete activation + issue a scoped onboarding/phone-verification step before full workspace entry without throwing an unhandled error.

4. **Consistent "My Work" vs "My Tasks" Metric Predicate (`UIX-024`, `backend/src/modules/dashboards/services/dashboard-statistics.service.ts`, `tasks.service.ts`)**:
   - Extract a shared, deterministic task-scope predicate builder (`buildUserTaskVisibilityWhere` / `matchesMyWorkScope`) so `MY_WORK` dashboard metrics (`assigned`, `dueToday`, `overdue`, `inProgress`, `completed`) and `/my-tasks` default counts use matching semantics, and label sub-counts explicitly (`Assigned to me`, `Watching`, `Created by me`).

5. **Real-Time Mid-Session Revocation & Context Sync (`backend/src/modules/workspaces/services/workspaces.service.ts`, `realtime.gateway.ts`)**:
   - Emit targeted `user:{userId}` real-time events (`membership.updated`, `membership.suspended`, `membership.removed`, `invitation.created`) on every permission/module/role/status mutation so Web and Mobile clients immediately invalidate `/me/context` and disconnect revoked workspace socket rooms.

---

### Phase 2 — Member Self-Service Split (`RBAC-HRMS-004`) & Navigation Registry
1. Define non-admin member self-service endpoints/permissions (`self.payslips.view`, `self.expenses.manage`, `self.policies.view`, `self.helpdesk.manage` OR explicit self-only controller scoping to `employee.userId === authUser.id`) separate from HR admin `hrms.*` permissions.
2. Update [navigation-registry.constant.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/user-context/constants/navigation-registry.constant.ts) and [notifications.service.ts](file:///Users/muzammil/Documents/Task%20Management%20System%20/backend/src/modules/notifications/services/notifications.service.ts) so:
   - Plain `MEMBER`s see a dedicated **My Self-Service / My HR** section (when Attendance/Leave/HRMS modules are licensed for the workspace) without exposing HR admin pages.
   - `openNotification` and `deepLink` resolution return accessible self-service routes when the recipient lacks `hrms.view`, reserving `403` only for admin-only alerts or revoked memberships.

---

### Phase 3 — Web Frontend Fixes & Member Experience (`web-frontend/`)
1. **Fix Activation Phone Gate (`web-frontend/src/app/activate/page.tsx`)**:
   - Support phone-gate outcomes inside `signedIn` by rendering the Phone Verification step inline before password setup/invitation acceptance (reusing existing auth phone-gate components) instead of throwing `'Could not complete the sign-in.'`.
2. **Fix `AccountCenterModal` Invitation Links (`web-frontend/src/components/layout/AccountCenterModal.tsx`)**:
   - Replace broken `<Link href="/invitations/accept">` with `/account?tab=invitations` (and support inline Accept/Decline actions or direct `?token=` links when present).
3. **Unlock Member Self-Serve Workspace Exit & Guard `/workspaces` (`web-frontend/src/components/account/AccessTabs.tsx`, `web-frontend/src/app/workspaces/page.tsx`, `web-frontend/src/lib/workspace/WorkspaceContext.tsx`)**:
   - Add a **Leave Workspace** button with confirmation dialog and optional open-task warning inside `WorkspacesTab` (`/account?tab=workspaces`) so any non-owner `MEMBER` can leave cleanly without requiring `workspaces.view`.
   - Guard `Create Workspace`, `Members`, and `Settings` actions in `workspaces/page.tsx` with explicit `hasPermission(...)` checks (`workspace.create`, `employees.view` / `workspace.members.read`, `settings.update`).
   - Change `WorkspaceContext.tsx` `hasModuleAccess` fallback when `!activeWorkspace` to fail closed (`false`) unless explicitly outside a workspace route (e.g., `/account`, `/invitations/accept`, `/onboarding`).
4. **Update Web Notification Routing & Real-Time Kickout (`web-frontend/src/lib/notifications/inbox.ts`, `WorkspaceContext.tsx`)**:
   - Route member-owned `HRMS_PAYSLIP`, `HRMS_EXPENSE`, `HRMS_POLICY`, and `HRMS_HELPDESK_TICKET` notifications to `/my-hr/*` (or `/account` / `/leave` equivalents) when `!hasPermission('hrms.view')`.
   - Handle live `membership.suspended` / `membership.removed` events in `WorkspaceContext` by immediately switching to another valid workspace or redirecting to `/workspaces` / `/account?tab=workspaces` with a clear banner.

---

### Phase 4 — Mobile Frontend Parity & Deep Links (`mobile-frontend/`)
1. **Deep Link Parity for `/activate` and `/invitations/accept` (`mobile-frontend/src/infrastructure/deep-linking/deepLinkParser.ts`, `navigation/index.tsx`, `AccountFlowCoordinator`)**:
   - Parse `/activate?token=...` and `/invitations/accept?token=...` (including custom scheme & universal link hosts in `ALLOWED_HOSTS`) into explicit `DeepLinkTarget` variants routed into `AccountFlowCoordinator` (`previewActivation` / `previewInvitationToken`) both cold-start and signed-in.
2. **Add Mobile Leave Workspace Flow (`mobile-frontend/src/features/account/screens/AccountHomeScreen.tsx`, `WorkspaceSwitcherSheet.tsx`, `WorkspaceList.tsx`)**:
   - Wire the generated `leaveWorkspace` API client into Workspace Management / Account settings with non-owner confirmation UX and immediate `workspaceContext.refresh()` fallback to next available workspace or `NoWorkspaceScreen`.
3. **Sync Module Access Management & Notifications (`mobile-frontend/src/features/people/screens/PersonAdminPanel.tsx`, `features/notifications/logic.ts`)**:
   - Replace the hardcoded 15-item `WORKSPACE_MODULES` array in `PersonAdminPanel.tsx` with backend-supplied workspace `enabledModules` / `availableModules` (preserving `'hrms'`, `'automation'`, `'integrations'`, `'billing'`).
   - Add `case 'invitation':` to `notificationTarget` in `mobile-frontend/src/features/notifications/logic.ts` pointing to `InvitationsScreen`, and adjust `hrms_*` notification targets when `hrmsAvailable === false` to open member self-service routes cleanly.

---

### Phase 5 — Verification Gates & Persistent Memory Sync
1. **Backend Tests**:
   - Add/update Jest unit & integration specs covering:
     - Email-only activation with phone verification gate ON
     - Rejection/consent-preserving behavior for `activationMethod: 'DIRECT'`
     - `ModuleSeatAssignment` automatic release on `removeMember`, `leaveWorkspace`, and org removal
     - Concurrent/reusable-link invite acceptance seat-cap enforcement + `DRAFT` promotion seat enforcement + reactivated `REMOVED` member field reset (`scopedTaskIds`, `guestPermissions`, `taskAssignmentEligible`)
     - `MY_WORK` vs `/my-tasks` count parity and member self-service RBAC boundaries
   - Run backend typecheck & test suites (`npm --prefix backend run build` + relevant Jest tests).
2. **Web & Mobile Checks**:
   - Re-generate/verify OpenAPI client if any DTO/route changed (`contracts/api/`).
   - Run Web typecheck/lint/tests (`npm --prefix web-frontend run typecheck` / `lint` / targeted tests).
   - Run Mobile typecheck & Jest tests (`npm --prefix mobile-frontend run typecheck` / targeted tests covering `deepLinkParser`, `notifications/logic`, `AccountFlowCoordinator`, `PersonAdminPanel`).
3. **Memory Synchronization (`AGENTS.md` §2 Step 3)**:
   - Update `.ai/PROGRESS.md`, `.ai/CURRENT_TASK.md`, `.ai/DECISIONS.md`, `.ai/KNOWN_ISSUES.md`, `.ai/NEXT_STEPS.md`, `.ai/HANDOFF.md`, and `CHANGELOG.md` after verification passes.
```
