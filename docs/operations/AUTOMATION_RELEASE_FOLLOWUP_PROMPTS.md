# Automation Studio Release: Follow-up Prompts (REL-BLK-001, REL-BLK-002, REL-OPEN-001)

> Written 2026-12-07 from `.ai/KNOWN_ISSUES.md` §70 and `docs/operations/AUTOMATION_STUDIO_RELEASE_REPORT.md`.
> Paste §1 (Shared Preamble) followed by **one** prompt from §2–§4. Run them in the order A → B → C: B's mobile half needs A's native projects, and C reuses B's runners only if they were approved.

| Item | Prompt | Owner input needed before starting |
|---|---|---|
| REL-BLK-001 Android/iOS builds | §2 Prompt A | App identifiers, signing approach, approval of the native scaffold |
| REL-BLK-002 UI E2E runners | §3 Prompt B | Approval of Playwright and Detox (`NO SILENT TECH ADOPTION`) |
| REL-OPEN-001 throughput/latency SLO | §4 Prompt C | The target numbers (or approval of the proposed ones) |
| REL-NOTE-002 | none | Not a defect. Prompt C re-runs the release suite on the type-checked config and closes it. |

---

## 1. Shared Preamble (paste first)

```text
You are working in the Intellix.Bot / ATMP repository (folder name ends with a space:
"/Users/muzammil/Documents/Task Management System "). Branch: feat/mobile-app.

Before doing anything, read AGENTS.md, PROJECT.md, ARCHITECTURE.md and every file in .ai/
(MEMORY, CONTEXT, RULES, PROGRESS, CURRENT_TASK, HANDOFF, DECISIONS, KNOWN_ISSUES, NEXT_STEPS),
then docs/operations/AUTOMATION_STUDIO_RELEASE_REPORT.md.

Standing rules (do not break them):
- The backend is the only source of truth. Clients are untrusted.
- Mobile login is phone + OTP and the OTP provider is BLOCKED. Do not pick a vendor or mock one.
  Tests use the existing test-OTP path only.
- NO SILENT TECH ADOPTION: any library, tool or service not already in the stack is PROPOSED until
  the owner approves it in chat. Record approvals in .ai/DECISIONS.md with the next free DEC number.
- No secrets, signing keys, keystore passwords, phone numbers or real credentials in tracked files,
  commits, chat or .ai/ files. Signing material lives outside the repo (CI secrets or the owner's machine).
- Never reset or wipe data. Use your own scratch test database, never task_management_dev or production.
- Other sessions share this folder: change only files your task needs, commit by explicit paths only,
  never edit another session's in-progress files.
- The dev machine has 8 GB RAM: run one heavy job at a time; backend full runs use
  NODE_OPTIONS=--max-old-space-size=6144.
- Nothing is pushed or deployed unless the owner asks in chat.

When finished: update .ai/PROGRESS.md, CURRENT_TASK.md, DECISIONS.md, KNOWN_ISSUES.md (§70 item status),
NEXT_STEPS.md, HANDOFF.md and CHANGELOG.md, and add the evidence to the release report.
Report every command you ran with its exit code. Anything you could not verify is reported as
NOT VERIFIED with the reason, never as passed.
```

---

## 2. Prompt A: Native Android and iOS projects, builds and device checks (REL-BLK-001)

```text
TASK: Close REL-BLK-001. mobile-frontend/android and mobile-frontend/ios contain only NATIVE_CONFIG.md.
Create the native projects, make debug and release builds work, and run the app on a device or simulator.

STEP 0. STOP AND ASK THE OWNER (do not guess any of these):
1. Android applicationId and iOS bundle identifier (e.g. com.<company>.<app>), and the display name
   (app.json says "ATMP"; product name elsewhere is Intellix.Bot: which one ships?).
2. Signing: who holds the Android upload keystore and the Apple team / certificates / provisioning
   profiles? Are builds signed on the owner's machine or in CI (which CI secrets)?
3. Minimum OS versions (proposed: Android minSdk 24 as NATIVE_CONFIG §9.4 needs, iOS 15.1 per RN 0.76).
4. Approval to add the React Native 0.76.5 template's native folders (Gradle, CocoaPods, Xcode project).
   This is the standard RN scaffold, not a new library, but it is new build tooling: get a yes.
5. Production API host and certificate pins. If not available, keep pinning BLOCKED as today.
Record the answers as a DEC entry. Write no native code before the answers arrive.

STEP 1. SCAFFOLD
- Generate the RN 0.76.5 template in a scratch folder (same version as package.json) and copy only
  android/ and ios/ into mobile-frontend/. Keep the existing NATIVE_CONFIG.md files.
- Do not change JS dependencies or versions. If a native dependency already in package.json needs
  linking (keychain, Google sign-in, etc.), link it; do not add new ones.

STEP 2. APPLY NATIVE_CONFIG.md, item by item
- Android §1–§7 and §9: network security config (cleartext only for localhost/10.0.2.2), biometric
  permissions, keystore-backed storage, FLAG_SECURE, splash, fonts, R8 rules, Google sign-in config
  (google-services.json comes from the owner, git-ignored, never committed).
- iOS §1–§9: keychain entitlements, Face ID string, ATS dev-only exception, app-switcher blur, launch
  screen, fonts, Google sign-in URL scheme (GoogleService-Info.plist from the owner, git-ignored).
- Deep links: register the atmp:// scheme so parseDeepLink routes (including /automations/runs/{runId})
  open the app.
- Items marked PROPOSED / not approved in NATIVE_CONFIG.md (AtmpLocation background location DEC-192,
  react-native-maps) stay out. Certificate pinning stays BLOCKED unless the owner supplied pins.

STEP 3. BUILD
- Android: ./gradlew assembleDebug and assembleRelease (release signed only if the owner provided a
  keystore through environment variables / ~/.gradle/gradle.properties outside the repo; otherwise
  report "release unsigned").
- iOS: pod install, then xcodebuild for the simulator (Debug) and an archive (Release) if signing
  was provided.
- Add the build commands to mobile-frontend/README or docs/development, and a .gitignore for
  keystores, *.jks, google-services.json, GoogleService-Info.plist, Pods/, build/.

STEP 4. RUN AND CHECK ON A DEVICE / SIMULATOR (against the QA backend with the test OTP)
- Sign in, switch workspace, open Automations: list, dashboard card, detail, New, Edit (simple and
  advanced read-only), run timeline, deep link atmp://workspaces/<ws>/automations/runs/<run>.
- Accessibility: TalkBack (Android) and VoiceOver (iOS) reach and announce every control on those
  screens; touch targets >= 44 pt / 48 dp; text scales at the largest font size without clipping.
- Screenshot each screen into docs/operations/evidence/ (no phone numbers or personal data visible).

ACCEPTANCE
- Debug builds succeed on both platforms; release builds succeed (signed if keys provided).
- mobile tsc 0 errors, lint 0 errors, Jest unchanged or higher pass count.
- The device checklist above is PASS or listed with a defect id.
- REL-BLK-001 moves to RESOLVED (or PARTLY RESOLVED naming exactly what is still blocked, e.g. signing).
```

---

## 3. Prompt B: UI end-to-end tests for web (Playwright) and mobile (Detox) (REL-BLK-002)

```text
TASK: Close REL-BLK-002. The repo has no browser or device UI test runner.

STEP 0. STOP AND ASK THE OWNER for approval, presenting this as PROPOSED:
- Web: @playwright/test (dev dependency of web-frontend), Chromium only by default.
- Mobile: Detox (dev dependency of mobile-frontend). Needs Prompt A's native projects;
  if Prompt A is not done, do the web half only and leave mobile BLOCKED on REL-BLK-001.
- Where it runs: locally only, or also in CI (.github/workflows has only backend-ci.yml today).
Explain the cost: ~150 MB browser download, Android emulator / iOS simulator for Detox, and the
8 GB RAM dev machine (run them one at a time). Record the decision as a DEC entry.
If the owner rejects one, do not add it; record the rejection and keep that half BLOCKED.

STEP 1. TEST ENVIRONMENT (no shared data)
- Backend on a dedicated scratch database migrated with prisma migrate deploy, seeded by a test-only
  seed that creates its own org, workspace, users and roles. Never task_management_dev.
- Sign-in uses the existing test-OTP path (OTP provider is BLOCKED; do not mock a vendor).
- Test credentials come from the seed or a git-ignored env file, never typed into tracked files.

STEP 2. WEB (Playwright), in web-frontend/e2e/
Automation Studio journeys, one spec each:
1. Create a simple automation from a template, save draft, publish, see it ACTIVE.
2. Advanced builder: add a condition branch and an approval wait, validate, fix the reported issue, publish.
3. Testing Studio: run a simulation, see step results and the "simulated" label.
4. Run history: open a run with the keyboard (Tab + Enter), see the timeline and ledger links only
   for a billing-view user.
5. Settings: emergency pause and resume; a member without manage rights sees the controls disabled.
6. Permission: a viewer cannot reach builder or settings actions (server refusal shown as an alert).
Add axe-core accessibility checks (@axe-core/playwright, same approval as Playwright) on the
automations list, builder, history, templates and settings pages: zero serious/critical violations.

STEP 3. MOBILE (Detox), in mobile-frontend/e2e/ (only if approved and Prompt A is done)
1. Sign in with the test OTP, open Automations, create a simple automation (trigger + priority + 2 steps), publish.
2. Open an advanced automation: read-only notice shown, Save keeps the graph unchanged
   (check through the API that the definition is byte-identical).
3. Start a manual run, open its timeline from Recent runs and from the deep link.
4. Two devices editing the same draft: the second save shows the AUTOMATION_DRAFT_CONFLICT message.

STEP 4. WIRE IT UP
- npm scripts: web "test:e2e", mobile "e2e:build" / "e2e:test". Document how to run them.
- If CI was approved: a workflow job that starts Postgres + backend + web and runs Playwright; Detox in
  CI only if the owner approved a macOS/emulator runner.

ACCEPTANCE
- All specs pass twice in a row locally (no flaky retries hiding failures; retries = 0).
- Existing unit suites, tsc and lint unchanged.
- Release report §3 rows "Web/mobile UI E2E" and "device a11y" updated with real results.
- REL-BLK-002 moves to RESOLVED, or the rejected half stays BLOCKED with the owner's decision recorded.
```

---

## 4. Prompt C: Automation throughput and latency targets (SLO) (REL-OPEN-001, closes REL-NOTE-002)

```text
TASK: Close REL-OPEN-001. There is no target for automation throughput or latency. The release report §5
measured a floor on a contended dev machine: 5.9 runs/s (17.7 steps/s), max queue age 16.8 s,
completion p50 19.3 s / p95 28.7 s / max 31.3 s from enqueue, 0 duplicate effects or charges.

STEP 0. STOP AND ASK THE OWNER to set or approve the targets. Propose these as a starting point
(owner decides; do not adopt them silently):
| Objective | Proposed target | Window |
|---|---|---|
| Event-triggered run start (enqueue -> first step claimed), steady load | p95 <= 10 s, p99 <= 30 s | rolling 1 h |
| Simple run completion (<= 5 non-waiting steps, no external provider) | p95 <= 30 s | rolling 1 h |
| Sustained throughput per worker process | >= 5 runs/s without queue age growing | 15 min test |
| Max queue age | <= 60 s at 2x normal peak | during test |
| Duplicate effects / duplicate charges | 0 (hard rule, not a percentage) | always |
| Dead-lettered runs (excluding provider outages) | <= 0.1 % of runs | rolling 24 h |
Ask also: expected normal and peak event volume per workspace and platform-wide, and how many
worker processes the production VPS runs. Record the targets as a DEC entry.

STEP 1. MEASURE AGAINST THE TARGETS (no new tools unless approved)
- Extend backend/test/e2e/automation-release-postgres.e2e-spec.ts (or a new
  automation-capacity-postgres suite) to run the approved load shape: steady load at normal peak for
  15 minutes and a 2x burst, on a dedicated scratch database, recording p50/p95/p99, queue age and
  throughput to RELEASE_EVIDENCE.
- Run it on the type-checked jest config (this re-run closes REL-NOTE-002), with the 6 GB heap,
  and nothing else heavy running. Note the machine load average in the evidence.
- If the dev machine cannot reach the targets, say so and name the bottleneck (claim query, advisory
  locks, step executor, DB connections) with evidence; do not tune numbers to pass.

STEP 2. MAKE THE TARGETS OBSERVABLE IN PRODUCTION
- Use what already exists (automation_runs timestamps, governance analytics, Super Admin automation
  views). Add a server-side query/endpoint that reports, per window: runs started, p95 start delay,
  p95 completion, oldest queued run age, dead-letter count, duplicate-charge check (should be 0).
  Platform admins see all workspaces; workspace admins see only their own. RFC 7807 errors.
- Show it on the existing Super Admin automations page with target lines and a breach state.
- Alerting outside the app (email/Slack/pager) is PROPOSED only: list options, add nothing.

STEP 3. DOCUMENT
- New section in docs/operations/AUTOMATION_STUDIO_GOVERNANCE.md (or a new AUTOMATION_SLO.md):
  targets, how each is measured, what to do on breach (pause intake, add workers, check provider).
- Release report §5 and §9 updated with the new runs; verdict section updated.

ACCEPTANCE
- Targets approved and recorded in DECISIONS.md.
- Capacity suite passes or its failures are reported with the bottleneck evidence.
- The SLO view returns correct numbers in a PG E2E test (seeded runs with known timings) and refuses
  other workspaces' data.
- REL-OPEN-001 and REL-NOTE-002 move to RESOLVED in .ai/KNOWN_ISSUES.md §70.
```
