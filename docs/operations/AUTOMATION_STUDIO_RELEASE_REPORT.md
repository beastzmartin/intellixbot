# Automation Studio — Release Report (Parts 1–8)

Prepared 2026-12-07 for the release decision. **Production deployment is not authorized by this report**; it needs
the owner's separate go-ahead (AGENTS.md §4).

## 1. Build identity

| Item | Value |
|---|---|
| Branch | `feat/mobile-app` |
| Base commit | `644cebd` (Parts 5–8 are **uncommitted** working-tree changes on top; the tree is shared with other sessions' Attendance/HRMS work) |
| Migrations | 58 (`20270101000000_automation_studio_governance` is the newest Automation Studio migration) |
| Backend | Node 22, NestJS, Prisma, PostgreSQL 16 (local `127.0.0.1:5432`, isolated DBs `task_management_domainpack_test`, `task_management_release_fresh`) |
| Web | Next.js production build (`next build`) |
| Mobile | React Native source + Jest; no native Android/iOS project in the repository (see §8) |
| Hardware for measurements | Apple A18 Pro, 6 cores, 9 GB RAM, macOS 25.3, shared with other agent sessions (load average 41–46 during runs) |

**Verdict: READY FOR NAMED SCOPE** (§10). The final commit id must be recorded here once Parts 5–8 are committed;
re-run §9 against that commit before rollout.

## 2. Scope

| Capability | Status | Dependency / owner |
|---|---|---|
| Studio authoring (simple + advanced builder), versions, rollback, sub-workflows (Parts 1–4) | Release | — |
| Domain triggers/actions (Part 5) | Release | — |
| In-app messages, workspace-owned email/WhatsApp (customer-billed), free push, Calendar, AI via AI credit ledger (Part 6) | Release | WhatsApp webhook signing secret must be set in production (fail-closed) — Ops |
| Templates, Testing Studio, history/analytics/reconciliation, controls, pauses (Part 7) | Release | — |
| Mobile dashboard, list, simplified create/edit/publish, run timeline, delivery states (Part 8) | Release (code + Jest + type checks); device runs BLOCKED (§8) | Native project + signing — Mobile owner |
| Paid platform channels (Intellix WhatsApp, platform email/push) and any `PER_USE` wallet-charged capability | **Excluded — stays disabled** | Central Wallet approval (AUTO-BLK-001 / DEC-215) — Owner |
| Outbound webhooks, MCP tool calls | **Excluded — DEFERRED in registry** | Destination allow-list + secret store; tool policy — Owner |
| Attendance `attendance.central_wallet.v1` registered `verified: true` | **Flagged** (AUTO-P6-001) | Owner review |

How exclusion is enforced: `PER_USE` capabilities without a verified chargeability policy report
`BILLING_CONTRACT_MISSING` (registry) and the worker refuses them (`assertAuthority`); automation message deliveries
carry `platformChargeAllowed: false`, re-checked by the delivery worker; deferred adapters have no capability key.
Platform operators can additionally block any capability or module (`/platform/automations/controls`).

## 3. Traceability matrix

Runner abbreviations: **PG** = Jest E2E on isolated PostgreSQL 16 (`npx jest --config ./test/jest-e2e.json <file>`),
**U** = backend Jest unit, **WU** = web `node --test`, **MU** = mobile Jest, **TC** = type check, **B** = build.
"Sandbox" = in-process provider double; no real provider or recipient is contacted anywhere.

| Feature / requirement | Test case | Runner | Expected | Observed |
|---|---|---|---|---|
| A. Web rule: create → preview → publish → real event → timeline | `automation-release-postgres` A1 | PG | 1 run, 1 comment, timeline readable over HTTP | PASS |
| A. Mobile-authored draft reopens on web, stale save refused, publish, one run after double tap + reconnect | release A2; `automation-mobile-editor.test.ts` | PG, MU | 409 on stale revision; one run id for 3 requests; graph unchanged | PASS / PASS |
| A. Advanced branching approval across worker restart; approval replay; pinned run survives publish + rollback | runtime "resumes a waiting run after a restart…", "branches, joins… approvals exactly once"; advanced-builder "publishes v1… rolls back while v1 waits…" | PG | one branch, one effect, v1 completes | PASS |
| A. Workspace B sees nothing of A (rules, counts, timeline, recipients, financial refs) | release A3; cross-tenant-security; runtime "scopes run commands…" | PG | 403/404 on 17 routes, no hold refs in bodies | PASS |
| A. Manager removed from private project before delayed message | release A5; channels-ai "a recipient who cannot see the record…"; domain-pack "reports… recheck" | PG | 0 dispatched to the removed person | PASS |
| B. Funds cover one of two simultaneous equal-price requests | release B1; runtime "keeps concurrent chargeable runs inside funds…" | PG | exactly 1 COMMITTED hold; other HELD `INSUFFICIENT_FUNDS` | PASS |
| B. Free, included, quota reset, precision/rounding (7 per 3 units), partial failure, release, refunds, price/role change during delay | runtime "covers free, included, quota reset, precision…" | PG | per-case assertions | PASS |
| B. Per-run cap, per-workflow budget, daily limit, spending pause, emergency pause, budget exhaustion | governance "a spending pause holds paid steps…", "an emergency pause stops the worker…" | PG | HELD with code; wallet unchanged | PASS |
| B. Balance recovery + repeated resume | release B1 | PG | second resume 409; one more charge | PASS |
| B. Provider failure before/after usage, ambiguous ack, restart mid-call, duplicate callbacks, restart after settlement | runtime "recovers a worker…", "reconciles after provider acceptance…", "holds an unknown outcome…"; channels-ai "workspace-owned WhatsApp… callbacks deduplicated", "a provider timeout is an unknown outcome…"; release B2 | PG | one dispatch, one charge; `DUPLICATE` on re-commit | PASS |
| B. Eligible / ineligible refunds | release B2 | PG | `REFUNDED` / `EXCEEDS_COMMITTED` | PASS |
| B. Opening/closing posted balance = signed ledger movements; holds ↔ ledger ↔ receipts ↔ run ids | release B2; runtime "balances central records…"; governance "dashboard totals reconcile…" | PG | difference 0; no unexplained issue | PASS (§4) |
| Dry run zero side effects incl. replay | governance "a paid dry run changes nothing…" | PG | identical 13-table snapshot | PASS |
| C. Duplicate-event burst | release C1; runtime "replays one event…" | PG | 50 deliveries → 1 run, 1 effect | PASS |
| C. Parallel jobs, backlog drain, queue age, p95 | release C2 | PG | all succeed, 0 duplicates; metrics recorded (§5) | PASS |
| C. Dependency outage, dead-letter replay, expired wait, cancellation | release C3; runtime "cancels, pauses spending, dead-letters and recovers" | PG | dead-lettered then replayed once; cancel and timeout clean | PASS |
| C. Rate limits / concurrency controls | governance controls (`maxConcurrentSteps` claim filter, quotas) | PG | quota refusal codes | PASS (concurrency cap exercised indirectly; AUTO-P7-001) |
| Role/budget changes enforced mid-session | governance "platform policy and quotas…", release A4 (P8-001); builder-api "downgraded editors" | PG | refused with policy code | PASS |
| Entitlement change | runtime price/role change case; foundation "reports plan gaps" | PG | `ENTITLEMENT_REVOKED` | PASS |
| Simulation = live outcome | governance "an authorized simulation matches a fixed-input live sandbox run" | PG | same steps and branch | PASS |
| Templates across scopes | governance "built-in templates clone…" | PG | foreign ids refused; private draft | PASS |
| Regional date windows, retention | governance windows + retention cases | PG | IST/UTC buckets; open billing kept | PASS |
| Financial redaction (member/owner/Super Admin) | governance history case; channels-ai delivery shapes; builder-api financial fields | PG | money only with billing.view; no margin/secret in workspace payloads | PASS |
| Inbound webhooks verified | runtime "accepts only authentic, fresh, schema-valid webhooks…"; channels-ai WhatsApp callbacks | PG | forged/stale refused | PASS |
| Consent enforcement | domain-pack "location: consent is required…" | PG | refused without consent | PASS |
| Mobile graph preservation, run deep link, ledger link visibility | `automation-mobile-editor.test.ts` | MU | 5/5 | PASS |
| Upgrade from prior rule data | foundation "reads pre-Studio rules unchanged and backfills…"; migration-rehearsal suite | PG | legacy unchanged | see §9 |
| Mixed old/new workers | foundation "runs each rule on exactly one engine…" | PG | one engine per rule | PASS |
| Fresh install | `prisma migrate deploy` on empty `task_management_release_fresh` | CLI | all 58 applied, schema up to date | PASS (exit 0, 7 s) |
| Migration rollback rehearsal | Part 7 down script, then `migrate deploy` | CLI | status shows pending, re-apply clean | PASS |
| Web/mobile UI E2E, Android/iOS builds, device a11y | — | — | — | **BLOCKED** (§8) |

## 4. Financial reconciliation (release B2, isolated test wallet)

| Measure | Value |
|---|---|
| Opening posted balance (minor units) | 1000 |
| Wallet-metered operations | 4 × 25 committed |
| Refunds | 1 eligible (10), 1 ineligible refused (`EXCEEDS_COMMITTED`) |
| Duplicate settlement callback | `DUPLICATE`, no ledger row |
| Closing posted balance | 910 |
| Signed ledger movements in window | −90 (= −100 + 10) |
| Closing − opening − signed movements | **0** |
| Outstanding holds | 0 |
| Holds ↔ ledger debits ↔ step receipts ↔ run ids | all matched |
| `CentralWalletService.reconcile()` issues (excluding stale holds) | **0** |

Free, externally billed (workspace-owned WhatsApp) and service-metered (AI credits) operations moved no wallet money
(channels-ai suite). No unexplained difference: **financial sign-off for the sandbox scope is not blocked**. Live paid
providers remain excluded (§2).

## 5. Load and resilience evidence (release C1–C3)

Workload: manual runs of a 3-step workflow (trigger → sandbox provider → task comment) on one task; 4 worker loops
in one process against PostgreSQL 16; machine shared (load average ~45).

| Metric | Value |
|---|---|
| Duplicate burst | 50 concurrent deliveries of one event → 1 run, 1 effect, 401 ms |
| Backlog | 120 runs, enqueue 13.2 s, drained in 20.3 s |
| Throughput | 5.9 runs/s (17.7 steps/s) |
| Max queue age | 16.8 s |
| Completion latency | p50 19.3 s, p95 28.7 s, max 31.3 s (from enqueue; includes the backlog wait) |
| Duplicate effects / charges | 0 / 0 |
| Provider outage | 5 runs dead-lettered after 2 attempts each; replayed once after recovery; 1 effect each |

No SLO exists in the repository for automation throughput or latency: **target decision OPEN** (owner). These numbers
are a capacity floor on contended hardware, not a production benchmark.

## 6. Accessibility

| Surface | Check | Result |
|---|---|---|
| Web history table | Rows opened only by mouse click | **Fixed (P8-002)**: a real button per row with an accessible name, focus ring, 44 px target |
| Web templates/settings/Testing Studio | Errors not announced | **Fixed (P8-002)**: `role="alert"`; notices `role="status"` |
| Web Testing Studio | Toggle buttons expose `aria-pressed`; result region labelled | Code review PASS |
| Mobile edit/run/dashboard | Labels on inputs and buttons, header roles, `accessibilityLiveRegion="assertive"` on save errors, ≥44 pt links, list semantics | Code review PASS |
| Keyboard, focus order, screen reader, text scaling on rendered pages | Signed-in walkthrough | **NOT RUN** — web: machine had ~80 MB free RAM with other sessions active (8 GB Mac; dev servers are killed under pressure); needs a dedicated runner. Android/iOS **BLOCKED** (§8) |

## 7. Defects found in Part 8

| Id | Severity | Scope | Reproduction | Expected / actual | Fix | Regression test |
|---|---|---|---|---|---|---|
| P8-001 | High (policy bypass) | Studio activation via `/automations/{id}/status` and classic `/activate` | Pause a Studio rule, set workspace `maxActiveRules: 0` (or block its capability), activate | Refused / was activated without Part 7 policy, publish access, schedule resume or audit on the classic route | `AutomationStudioService.setStatus` applies `assertCanPublish` + `publishIssues`; classic controller hands Studio rules to Studio | release A4 |
| P8-001b | High (boot failure, caught before release) | First fix imported the Studio service into `AutomationsService` (circular import → Nest could not resolve the runtime) | Boot the app | App boots / failed | Moved hand-off to the controller | release suite boots; all PG suites |
| P8-002 | Medium (a11y) | Web history rows; error/notice announcements | Keyboard-only use of `/automations/history` | Reach run detail / unreachable | Button per row; live regions | web `tsc`, build |
| T-1 | Test | `automation-studio-foundation.spec.ts` expected the pre-Part-5 envelope | Run unit suite | — | Expectation includes `originRuleId/originRunId` | unit 23/23 |

Pre-existing, outside Automation Studio (not fixed here, owners named in `.ai/KNOWN_ISSUES.md` §67):
NOTIF-V2-TEAMS (notification resolver vs org-only fixture teams), APPROVALS-2 (2 approvals cases), DEC-221
(saas-platform seat limit), HR leave-scope unit case (another session's uncommitted `leave.service.ts`).

## 8. Blocked checks and exact dependencies

| Check | Status | Dependency |
|---|---|---|
| Android build/run, iOS build/run, device accessibility | BLOCKED | `mobile-frontend/android` and `ios` contain only `NATIVE_CONFIG.md`; no Gradle/Xcode project, no signing identities |
| Web UI E2E runner | BLOCKED | No Playwright/Cypress in the repo; adoption needs approval (AGENTS.md "no silent tech adoption") |
| Mobile UI E2E (Detox) | BLOCKED | Not in the repo; same approval rule |
| Live provider sandboxes (WhatsApp/SMTP/OpenRouter) | Not used by design | Provider sandbox credentials; all tests use in-process doubles |
| Production queue (Redis) restart claims | Not applicable | The automation worker's queue is PostgreSQL (`FOR UPDATE SKIP LOCKED` claims, lease recovery) — exercised on real PostgreSQL |
| SLO comparison | OPEN | No approved targets |
| Rendered web accessibility walkthrough | NOT RUN | A machine with free memory for backend + web servers (this one had ~80 MB free) |

## 9. Verification commands and results (working tree over `644cebd`, 2026-12-07)

Prefix for PG suites: `NODE_OPTIONS=--max-old-space-size=6144 TEST_DATABASE_URL=<…/task_management_domainpack_test> npx jest --config ./test/jest-e2e.json --testTimeout=60000 test/e2e/<suite>.e2e-spec.ts`

| Command | Exit | Result | Duration |
|---|---|---|---|
| backend `npx tsc --noEmit` (6 GB) | 0 | 0 errors | 249 s |
| backend `jest test/(unit|integration) -w 2` | 1 | 746/751; 5 failures all in another session's in-progress HR/Attendance 3.0 files (`attendance-v3-part01.spec.ts` untracked, `multi-workspace-rbac-hr.spec.ts` leave scope); all automation unit suites pass | 247 s |
| PG `automation-release-postgres` | 0 | 11/11 | 285 s |
| PG `automation-governance-postgres` | 0 | 13/13 | 177 s |
| PG `automation-studio-builder-api-postgres` | 0 | 7/7 | 90 s |
| PG `automation-advanced-builder-postgres` | 0 | 9/9 | 249 s |
| PG `automation-runtime-postgres` | 0 | 15/15 | 125 s |
| PG `automation-studio-foundation-postgres` | 0 | 8/8 | 66 s |
| PG `automation-domain-pack-postgres` | 0 | 12/12 | 88 s |
| PG `automation-channels-ai-postgres` | 0 | 15/15 | 92 s |
| PG `prompt4-assignment-overrides-automation-postgres` | 0 | 3/3 | 40 s |
| PG `automation-studio-migration-rehearsal-postgres` (`REHEARSAL_DATABASE_URL=<…/task_management_automation_rehearsal_test>`) | 0 | 3/3 (upgrade, backfill, rollback + re-upgrade) | 40 s |
| PG `cross-tenant-security` | 0 | 11/11 | 20 s |
| PG `team-access` | 0 | 14/14 | 51 s |
| Earlier today (Part 7 gate): notification-management 5/5, integrations-hub 25/25, ai-engine 36/36, ai-task-creator 11/11, saas-platform 55/56 (DEC-221), approvals 52/54 (pre-existing), notification-engine-v2 11/12 (pre-existing NOTIF-V2-TEAMS) | — | unchanged code paths since | — |
| `prisma migrate deploy` on empty DB | 0 | all 58 applied | 7 s |
| Part 7 down script + `migrate deploy` | 0 | rolled back, re-applied, up to date | — |
| web `npx tsc --noEmit` | 0 | 0 errors | — |
| web `npm test` | 0 | 229/229 | 11 s |
| web `next build` | 0 | built, incl. `/automations/{history,settings,templates}` | 122 s |
| mobile `npx tsc --noEmit` | 0 | 0 errors | — |
| mobile `npm run test:unit` | 0 | 62 suites, 1050/1050 | 40 s |
| mobile `npm run lint` | 1 | 22 errors repo-wide before my fix → 19, all in other features (REL-NOTE-001); automation files 0 errors | — |
| mobile `check:api-drift`, `check:permissions-drift` | 0 | OK, 300/300 | — |

One release-suite run used ts-jest with type diagnostics off while another session's `attendance.service.ts` did not compile (REL-NOTE-002); the table above is the normal, type-checked configuration.

## 10. Release decision

**READY FOR NAMED SCOPE**: Automation Studio Parts 1–8 for in-app, workspace-owned (customer-billed) channels,
Calendar, AI credit-ledger steps, templates, Testing Studio, analytics, controls and the mobile experience — with
paid platform channels and wallet-charged `PER_USE` capabilities excluded and disabled (§2), outbound webhooks/MCP
deferred, and native mobile store builds blocked (§8). Conditions before rollout: commit Parts 5–8, re-run §9 on that
commit, set the WhatsApp webhook secret, and obtain the owner's deployment authorization.

## 11. Rollout plan

1. **Pre-flight** (owner-authorized window): backup is automatic in `deploy-backend.sh`; confirm free disk; note the
   current commit for rollback.
2. **Migrations** (in order, additive only): the four Studio migrations are additive (new tables/columns/indexes);
   `20270101000000_automation_studio_governance` adds `automation_controls`, `automation_templates`, four
   `wallet_spend_controls` columns. Old code ignores the new tables/columns, so migrating first is compatible.
3. **Emergency controls first**: before the new code serves traffic, set the platform execution pause
   (`PUT /platform/automations/controls {executionPaused: true}`) if a cautious start is wanted; events still queue
   runs and nothing is lost.
4. **Deploy backend** with `AUTOMATION_WORKER_ENABLED=false` on all but one instance (single worker canary), then
   lift the pause.
5. **Capability activation**: keep platform policy `allowedModules`/`blockedCapabilities` restrictive; open modules
   per canary workspace (`/platform/automations/workspaces/{ws}/controls`).
6. **Canary metrics** (1–24 h): `/platform/automations/queue` (READY age, HELD, RUNNING), run failure codes,
   `billingReviews`, `GET …/reconciliation` per canary workspace (`matches: true`), 5xx rate, notification
   UNKNOWN_OUTCOME count.
7. **Widen**: enable the worker on remaining instances; relax platform policy.
8. **Web** (Vercel) after the backend; **mobile** via the normal store process once native projects exist.

## 12. Rollback

- **Published versions**: `POST /automations/{id}/rollback {version}` publishes an older definition as a new
  version; in-flight runs stay pinned to the version they started on (advanced-builder suite).
- **Emergency**: platform or workspace execution pause stops new steps at the worker boundary; spending pause stops
  paid reservations only; in-flight provider calls finish and their holds settle; waits continue; reconciliation
  continues.
- **Application**: redeploy the previous commit. The new tables/columns are ignored by older code, so no database
  rollback is needed. If the schema must go, `prisma/rollbacks/20270101000000_automation_studio_governance.down.sql`
  drops only Part 7 objects (controls/templates data is lost; wallet holds and the ledger are untouched) — rehearsed.
- **In-flight work**: runs, steps and holds are durable rows; a redeployed worker recovers expired claims and
  reconciles provider calls (never blind re-sends). Holds under review keep their money reserved until resolved.
- **Financial records** are never deleted by any rollback; the reconciliation report remains available.
- **Mobile app**: older app versions keep working (no endpoint was removed; classic endpoints now delegate Studio rules
  to Studio).
