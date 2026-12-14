# 26 — Open Founder and Product Decisions

> **Purpose**: Items discovered during Project Phoenix where business policy, vendor selection, deployment target, or dependency authorization cannot be decided unilaterally by engineering (`AGENTS.md` §1.4, §3, Audit `§07`, `§14`, `§17`).

---

## 1. Security, Compliance & Governance Decisions

1. **OTP Provider Selection & Documentation (`AGENTS.md` §1.4 — `STATUS: BLOCKED`)**
   - **Question**: Which production SMS / WhatsApp OTP vendor and SLA contract will power mobile-number login/registration in production?
   - **Context**: `AGENTS.md` prohibits selecting/mocking Twilio, MSG91, or Firebase Auth without owner-supplied documentation.

2. **Mobile Push Architecture — FCM on iOS vs Dual Backend APNs HTTP/2 (`PHX-036`)**
   - **Question**: Should iOS emit a Firebase Cloud Messaging (FCM) token using `@react-native-firebase/messaging` (requiring `AGENTS.md` §3 native dependency approval), OR should `PushTransportService` (`backend/src/modules/notifications/push-transport.service.ts:257-265`) implement direct Apple APNs HTTP/2 delivery?
   - **Current State**: Currently broken mismatch (`AtmpPlatformModules.swift:222-230` emits `'APNS'`, backend rejects with `APNS_DIRECT_NOT_SUPPORTED`).

3. **Native Mobile Dependency Approval (`PHX-036` / `AGENTS.md` §3 `PROPOSED` Gate)**
   - **Question**: Does the Founder formally approve linking Android Firebase Messaging SDK (`AtmpPushModule.kt`) and CameraX + Google ML Kit / VisionCamera QR scanner libraries (`AtmpQrScannerModule.kt`)?
   - **Impact**: Native Android push and QR attendance clock-in remain blocked without explicit approval.

4. **HRMS Creator / Approver Roles vs External Statutory Payroll Targets (`PHX-025`, Report `08`)**
   - **Question**: Should company owners (1-person/very small SMB tenants) have an explicit documented single-owner override policy for retro payroll adjustments/reversals, OR is strict two-person Maker-Checker (`creator !== approver`) mandatory across all workspace plans? Also, which exact countries/jurisdictions will be supported in Payroll v1 so tax/statutory formulas can be certified?

5. **Role Hierarchy & Custom Role Authority (`PHX-013`, `PHX-014`)**
   - **Question**: Confirm intended product permissions where policy ambiguity exists:
     - Can an `ADMIN` or delegated custom role reset system default roles, or must `Owner` retain exclusive system-role reset power?
     - Should `EXTERNAL_CLIENT` share identical restricted visibility boundaries with `GUEST` and `PROJECT_COLLABORATOR` across search, reports, activity feeds, and dashboards?
     - When a Project Creator is removed from a `RESTRICTED` project, should their creator access always terminate immediately (`PHX-019`)?

---

## 2. Deployment, Hosting & Architecture Decisions

6. **Web Hosting Target: Docker VPS vs Cloudflare Workers / OpenNext (`PHX-037`)**
   - **Question**: Is `web-frontend` intended to deploy to Cloudflare Workers (`open-next.config.ts`, `wrangler.jsonc`), or to a standard Node/Docker server alongside the backend?
   - **Context**: `web-frontend/package.json` specifies `next ^16.5.1` & `react ^19.3.1`, installed `node_modules` has `next 14.2.35` & `react 18.3.1`, and `@opennextjs/cloudflare` is missing (causing TS errors in `open-next.config.ts`).

7. **Minimum Safe Initial Launch Scope (§36 Q17)**
   - **Question**: Does the Founder want to launch Web **Core Tasks + Projects + Basic Attendance (without Payroll Finalization / Mobile App Stores)** first once Gate A & Gate B fixes land, holding Payroll + Mobile Native (`APK`/`IPA`) + Field GPS for Phase 2 release?

8. **Redundant Product Modules Consolidation (`PHX-037`, `PHX-038`)**
   - **Question**: Confirm deprecation/merger of:
     - Dual reporting layers (`Reports` + `ProductivityViews` vs `Analytics`).
     - Dual billing portals (`portal.service.ts` vs `modular-portal.service.ts`).
     - Legacy unused Web `src/lib/api-client.ts` and mobile parity registry claims for unbuilt integrations (`Slack` in `featureParityRegistry.ts:331-335`).

9. **Meta WhatsApp Business API Verification (`Report 11`)**
   - **Question**: Confirm the approved Meta Cloud / IntellixAPI production WABA account, webhook verification secrets, and 24-hour session vs template billing policy in staging before enabling automated customer WhatsApp alerts.
