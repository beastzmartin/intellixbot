# 16 — Web Frontend Functional Audit

> **Audit Scope**: Next.js web application (`web-frontend/`): `120` `page.tsx` routes (`164` page/layout files), access control & workspace state (`WorkspaceContext`, `RouteAccessGate`, `route-access.ts`), navigation (`Sidebar`, `MobileNav`, `CommandPalette`, `navigation-registry.ts`, `navigation-fallback.ts`), API client (`lib/api/client.ts` vs `lib/api-client.ts`), domain panels (`AdjustmentLedgerPanel`, `ImportWizardPanel`, `TaskDetailDrawer`, `billing`, `attendance`), build/deployment configs (`open-next.config.ts`, `wrangler.jsonc`, `next.config.js`), TypeScript check, and unit tests.  
> **Baseline Commit**: `fix/bugs-and-misc-improvements` @ `d7f9897adf46f8234ee7dd242a7914c9626ca4ef`  
> **Cross-References**: Deduplicated findings `PHX-035`, `PHX-037`, `PHX-038`.

---

## 1. Automated Verification Results (Observed Directly)

| Check | Command | Result | Exact Details |
|---|---|---|---|
| **Web Unit Tests** | `npm test` | **PASS** | `317` passed, `0` failed, `0` skipped across `70` suites (`5001.9ms`) |
| **Web TypeScript** | `npx tsc --noEmit` | **FAIL** | **`10` TS2307 errors across `5` files** (`open-next.config.ts:4`, `.next/types/...`, `.next-location-qa/types/...`, `.next-notif-qa/types/...`, `private/tmp/...`) |

---

## 2. Architecture, Routing & Access-Control Consistency

Verified strengths in Web source:
- **In-Memory Token + HttpOnly Refresh Security**: `web-frontend/src/lib/api/client.ts:71-85` holds JWT access tokens solely in JS memory (`accessToken`) rather than leaking persistent bearer tokens into `localStorage`, backed by HttpOnly cookie refresh coordination.
- **Unified Route Gate (`route-access.ts:1-282`, `RouteAccessGate.tsx:1-86`, `WorkspaceContext.tsx:140-240,600-697`)**: Routes declare permissions consistently in `route-access.ts`, gated cleanly with loading suppression so restricted screens do not flash unauthorized content before permission hydration completes.
- **Navigation Sync (`AppShell.tsx:1-197`, `Sidebar.tsx`, `MobileNav.tsx`, `CommandPalette.tsx`, `navigation-registry.ts`)**: Top-level navigation integrates registry-driven filtering and personal billing access (`billing/page.tsx`, `PersonalBilling.tsx`).

However, **functional breakage (`401` file downloads), build/dependency skew (`10` TypeScript errors), dead modules, and heavy component bloat** undermine production web quality.

---

## 3. Detailed Web Findings

### PHX-035 (Web Scope) — Attendance CSV export & import template download fail with `401` via stale `localStorage.getItem('token')`
- **File & Lines**: `web-frontend/src/components/attendance/operations/AdjustmentLedgerPanel.tsx:51`, `web-frontend/src/components/attendance/operations/ImportWizardPanel.tsx:161`
- **Summary**: Both UI controls bypass `src/lib/api/client.ts` and invoke `fetch` with `localStorage.getItem('token')`, which is always `null`/empty because `client.ts:71-85` uses memory-only `accessToken`. Export & template download buttons therefore return `401 Unauthorized` in the Web app (full details in Report `07`).

---

### PHX-037 (Web Scope) — Web dependency/Cloudflare build drift (`10` TS errors), dead `api-client.ts`, `TaskDetailDrawer` `3,787`L monolith & `alert()` dialogs, dual reporting UI
- **Severity**: P2 (Medium)
- **Evidence confidence**: Confirmed in source + Verified by `npx tsc --noEmit` failure
- **Module**: Web Frontend Platform & Tasks/Reports UI
- **Affected platform**: Web Frontend
- **Exact file path**: `web-frontend/package.json`, `web-frontend/open-next.config.ts`, `web-frontend/wrangler.jsonc`, `web-frontend/src/lib/api-client.ts`, `web-frontend/src/components/tasks/TaskDetailDrawer.tsx`, stale `.next*` typegen directories
- **Exact line numbers**: `open-next.config.ts:4-5`; `src/lib/api-client.ts:1-111` (`0` callers); `TaskDetailDrawer.tsx` (`3,787` lines, `:725-825` inspected + `6` `alert()` calls)
- **Root cause**:
  1. `web-frontend/package.json` targets `next ^16.5.1` and `react ^19.3.1`, whereas installed `web-frontend/node_modules` resolves `next 14.2.35` / `react 18.3.1` and omits `@opennextjs/cloudflare` completely, causing `npx tsc --noEmit` to fail (`10` TS2307 errors across `5` files, including stale `.next-location-qa`, `.next-notif-qa`, and `private/tmp/...` typegen artifacts left in the tree).
  2. Dead legacy file `web-frontend/src/lib/api-client.ts` (`111` lines) sits alongside live `src/lib/api/client.ts` with `0` active callers.
  3. `TaskDetailDrawer.tsx` has grown into a `3,787`-line monolithic component and invokes `6` blocking browser `window.alert()` dialogs instead of unified toast/inline RFC problem feedback.
  4. Dual reporting UI & API surfaces coexist (Reports vs Analytics/Productivity Views).
- **Current behavior**: `tsc --noEmit` exits non-zero out of the box on a clean check, Cloudflare OpenNext config cannot compile (`@opennextjs/cloudflare` missing), installed `node_modules` is two major React/Next versions behind `package.json`, and core task detail interactions trigger jarring native `alert()` popups.
- **Expected behavior**: Installed packages, `tsconfig.json` excludes, and `package.json` dependencies must align strictly with zero TypeScript errors; legacy `api-client.ts` removed; `TaskDetailDrawer` decomposed into modular subcomponents with accessible inline/toast error states; reporting consolidated.
- **Affected roles**: All Web users (Tasks UI blockers/alerts) & Engineering/Release pipelines (`tsc`/Cloudflare deploy failure).
- **Required conditions**: Running `npx tsc --noEmit` or Cloudflare OpenNext deploy, or opening validation errors inside Task Detail Drawer.
- **Business impact**: Broken Cloudflare deployment configuration, CI typecheck failure, high frontend maintenance drag, and unprofessional blocking browser `alert()` UX in enterprise SaaS.
- **Security impact**: Dependency skew increases risk of build-time/runtime incompatibility between React 18 installed trees and Next 16/React 19 code assumptions.
- **Founder explanation**: The Web app fails its TypeScript build check with 10 errors (missing Cloudflare adapters and leftover QA temp files), runs on mismatched Next 14 vs package.json Next 16 dependencies, has an unused duplicate API client, and uses crude browser `alert()` popup boxes inside the giant Task Detail screen.
- **Safe local verification procedure**: Run `cd web-frontend && npx tsc --noEmit` (observes `10 errors in 5 files`) and check installed `node_modules/next/package.json` vs `web-frontend/package.json`.
- **Recommended fix**: Synchronize `package-lock.json` / dependencies (`npm ci` vs verified Next target), either install approved OpenNext dependencies or clean stale Cloudflare/QA `.next-*`/`private/` typegen artifacts from tsconfig/tree, delete unused `src/lib/api-client.ts`, and split `TaskDetailDrawer.tsx` while replacing all `alert()` calls with the design system's notification/error banner.
- **Regression tests required**: CI step asserting clean `npx tsc --noEmit` with 0 errors and lint rule forbidding `alert(` in `web-frontend/src/`.
- **Dependencies**: None (`open-next` alignment requires founder/platform decision on Cloudflare Pages/Workers vs Docker Next deployment — Report `26`).
- **Previously reported**: New in Phoenix audit.
- **Current verification status**: Confirmed in source + `npx tsc --noEmit` failure verified directly.

---

### PHX-038 (Web Navigation Bloat Scope) — Fallback navigation overload (`40+` items in `12` groups)
- **File & Lines**: `web-frontend/src/lib/navigation/navigation-fallback.ts:1-100`
- **Summary**: When fallback navigation renders or for full-permission Owners/Admins, `navigation-fallback.ts` surfaces `40+` navigation links split across `12` distinct groups, overwhelming first-time onboarding and non-enterprise SMB tenants (examined further with ASCII sketches in Report `19`).

---

## 4. Verification Status Summary
- `web-frontend` Jest/Node tests: **317 / 317 passed** (`70` suites, `0` failed, `0` skipped).
- `web-frontend` TypeScript (`npx tsc --noEmit`): **FAIL (10 errors in 5 files)**.
- Functional `401` confirmed in Attendance CSV export/template downloads (`PHX-035`).
