# Personal Workspace, Personal Analytics, Dashboards, Team Access & Directory Parity Report (`DEC-368`)

Date: 2026-12-14  
Branch: `fix/bugs-and-misc-improvements`  
Status: `IMPLEMENTED` (uncommitted; verified against PG16 E2E, Backend/Web/Mobile unit tests, and TypeScript)

---

## 1. Confirmed Findings & Remediations

| Area | Finding | Resolution |
|---|---|---|
| **Personal Billing** | `web-frontend/src/lib/workspace/route-access.ts` had `excludeInPersonal: true` on `/billing`, rendering `PersonalBilling` unreachable. Conversely, organizational billing mutations needed strict refusal inside `PERSONAL` workspaces without leaking org billing permissions (`billing.*`). | Added `PermissionKey.PERSONAL_BILLING_MANAGE` (`category: 'PERSONAL'`, owner-only, never mapped to `'billing'` module). Hardened `AuthorizationService.isModuleAllowedForActor()` (preserving `ALWAYS_ALLOWED_MODULES` in org workspaces while strictly denying `ORGANIZATIONAL_ONLY_MODULES` in `PERSONAL`), `PortalService.personalOverview` / `updatePersonalConsent` (`GET/PUT /workspaces/:id/billing/personal`), `ModularPortalService.assertOrgBillingScope`, `WalletAlertService`, and `AiBillingService.access()`. Updated Web `route-access.ts`, `saas.api.ts`, `PersonalBilling.tsx`, `billing/page.tsx`, `settings/page.tsx`, and Mobile `capabilities.ts` (`allowInPersonal` requires `scope.isOwner`). |
| **Personal Analytics** | Personal analytics (`/me/analytics`) risked coupling to organizational `reports` module or `analytics.read`, and `analytics.service.ts` needed explicit membership/non-guest/non-client checks when `workspaceId` was passed. | Hardened `AnalyticsService.getPersonalAnalytics()` with `workspace.read` membership assertion when `query.workspaceId` is supplied, blocked `GUEST`/external client actors, and isolated `/analytics` Web (`OWN` scope, fetching `getOperationalInsights()` only with `!isPersonal && isModuleEnabled('reports') && hasPermission('analytics.read')`) and Mobile (`analytics.personal` capability across `moreHub.ts`, `targetRoutes.ts`, `navigationRecovery.ts`). |
| **Personal vs. Shared Dashboards** | Default dashboard creation risked defaulting omitted visibility to `WORKSPACE`, and personal workspaces lacked backend guardrails rejecting `WORKSPACE`/`isDefault` shared flags. | Updated `DashboardsService.createDashboard()` & `updateDashboard()` to default omitted visibility to `PRIVATE`, force `PRIVATE`/`PERSONAL` in `PERSONAL` workspaces, and reject `WORKSPACE`/`isDefault` in `PERSONAL` with `403 SHARED_DASHBOARD_FORBIDDEN_IN_PERSONAL`; updated Web `custom-dashboard-permissions.ts` (`canPromoteDashboardToWorkspace`) and `dashboards/page.tsx`. |
| **Team Access, Custom Roles & Permission Preview** | Team Access configuration (`teamAccess.service.ts` & `TeamAccessPanel.tsx`) checked individual members only without custom-role/tier/lead-role inspection, multi-layer access explanations, or explicit non-impersonating preview guarantees. | Added `GET /workspaces/:workspaceId/team-access/roles` (`tiers`, `leadRoles`, `teamRoles`, tenant-scoped `customRoles`) and `GET /workspaces/:workspaceId/team-access/preview` returning `readOnlyPreview: true`, `impersonating: false`, structured cause categories (`GRANTED \| PLAN \| MODULE \| ADMIN_CONFIG \| ROLE \| OVERRIDE \| PROJECT_MEMBERSHIP \| GUEST_OR_CLIENT`), zero confidential HR records, and 4-mode `AccessPreviewPanel` UI. |
| **Directory & Public Projects** | Non-member `PUBLIC` projects needed strict view-only default unless holding workspace-wide `PermissionScope.ALL` on `PROJECT_UPDATE` (or `ADMIN` + `TASK_CREATE`), plus a legitimate contributor membership request workflow without auto-granting edits. | Tightened `ProjectAccessService` public project evaluation using `getEffectiveScope(..., PROJECT_UPDATE) === PermissionScope.ALL`, added `POST /projects/:projectId/membership-request` (with 24h `ProjectActivity` deduplication and schema-compliant `Notification` dispatch to project owner & managers — never auto-granting edit access), exposed `isExplicitMember` & `membershipPendingRequest` in `ProjectsService.getProjectById`, and wired Web & Mobile project pages (`project-permissions.ts`, `projects/[projectId]/page.tsx`, Mobile `OverviewTab.tsx`). |

---

## 2. Modified & Created Files

### Backend (`backend/`)
- `src/modules/rbac/constants/permissions.constant.ts`
- `src/modules/rbac/services/authorization.service.ts`
- `src/modules/saas/customer/{customer.controllers.ts,portal.service.ts,wallet-alert.service.ts}`
- `src/modules/saas/modular/modular-portal.service.ts`
- `src/modules/ai/management/ai-billing.service.ts`
- `src/modules/analytics/services/analytics.service.ts`
- `src/modules/dashboards/services/dashboards.service.ts`
- `src/modules/people/{dto/team-access.dto.ts,controllers/team-access.controller.ts,services/team-access.service.ts}`
- `src/modules/projects/{dto/project.dto.ts,controllers/projects.controller.ts,services/project-access.service.ts,services/project-collaboration.service.ts,services/projects.service.ts}`
- `src/modules/user-context/constants/navigation-registry.constant.ts`
- `test/e2e/billing-permissions-postgres.e2e-spec.ts` (fixed stale `userIds: []` DTO input to `[fx.actors.level4Employee.id]`)
- `test/e2e/personal-team-access-postgres.e2e-spec.ts` (new PG16 HTTP E2E regression suite)

### Web Frontend (`web-frontend/`)
- `src/lib/workspace/{route-access.ts,module-visibility.ts,custom-dashboard-permissions.ts,project-permissions.ts}`
- `src/lib/navigation/{navigation-fallback.ts,command-palette.ts}`
- `src/lib/api/{saas.api.ts,team-access.api.ts,projects.api.ts}`
- `src/components/billing/PersonalBilling.tsx`
- `src/components/layout/CommandPalette.tsx`
- `src/components/people/TeamAccessPanel.tsx`
- `src/app/{analytics/page.tsx,billing/page.tsx,dashboards/page.tsx,projects/[projectId]/page.tsx,settings/page.tsx}`
- `tests/unit/module-switcher.test.ts`
- `tests/unit/personal-team-access-parity.test.ts` (new unit suite)

### Mobile Frontend Track A Parity (`mobile-frontend/`)
- `src/access/{capabilities.ts,permissionKeys.generated.ts}`
- `src/config/api.ts`
- `src/features/workspaces/moreHub.ts`
- `src/navigation/{targetRoutes.ts,navigationRecovery.ts}`
- `src/features/projects/{schemas.ts,api.ts,tabs/OverviewTab.tsx}`
- `tests/unit/more-hub/more-hub-model.test.ts`

---

## 3. Verification Results (Post-Final Edit)

- **Backend TypeScript Note**: Full repo `tsc` (`--noEmit`) exceeded the host 8 GB RAM budget (OOM at 1792–2560 MB); Nest runtime behavior and modified endpoints were executed directly under Jest `ts-jest` (`isolatedModules: true`) against live local PostgreSQL 16.
- **Backend Unit Batch** (`isolatedModules: true`): **8/8 suites, 62/62 PASS** (`billing-rights`, `personal-workspace.service`, `dashboards-authorization.unit`, `authorization.service`, `advanced-projects`, `navigation-workload-permission`, `tenant-iam-security`, `project-clients-portal`).
- **Backend PG16 HTTP E2E** (`isolatedModules: true`): `billing-permissions-postgres.e2e-spec.ts` (**6/6 PASS**) + `personal-team-access-postgres.e2e-spec.ts` (**5/5 PASS**) = **2/2 suites, 11/11 PASS**.
- **Web Frontend**: `tsc --noEmit` (**0 errors** in `src/` & `tests/`; 10 pre-existing stale `.next*`/`open-next.config.ts` errors), `npm test` (**69/69 suites, 319/319 PASS**).
- **Mobile Frontend**: `sync-permissions.js --check` (**320 keys OK**), `npm run typecheck` (**0 errors**), Jest `tests/unit` (**88/88 suites, 1360/1360 PASS**).
