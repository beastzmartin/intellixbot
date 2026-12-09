# Demo Data Generator (multi-industry)

`backend/src/scripts/generate-demo-data.ts` builds 20 fictional Indian companies, one workspace each, all
owned by the demo account. Each has its own branches, departments, designations, shifts, holidays,
policies, people, projects, tasks, 180 days of attendance and HR records. It is deterministic,
idempotent, resumable, and only ever touches its own workspaces.

Status, numbers and verification of the production run: [§7](#7-production-run-2026-12-09).

## 1. Commands

Run from `backend/` locally (`npm run demo:generate -- <flags>`), or inside the production container with
`docker exec intellix-backend node dist/scripts/generate-demo-data.js <flags>`.

| Goal | Flags |
|---|---|
| See what would happen, write nothing | `--dry-run [--size full] [--industry CODE,CODE]` |
| Generate everything | `--size full` (production also needs `--confirm-production`) |
| One or a few industries | `--industry RETAIL,HOSPITAL` |
| Smaller data set | `--size small` (12 % people, 30 days) or `--size medium` (40 %, 90 days) |
| Another, independent data set | `--seed my-seed` (default `intellix-demo-2026`) |
| Re-check data | `--validate [--report file.json]` |
| Remove demo workspaces | `--reset --industry CODE --confirm-reset` (omit `--industry` for all 20) |
| Rows per INSERT | `--batch 1000` |
| Use an account that already has the demo phone but not the demo e-mail | `--adopt-phone-account` (refused for platform admins; by default the run stops) |
| Create the demo account with the e-mail only (production choice) | `--email-only` |
| Fix "today" for the dataset | `--anchor 2026-12-09T08:30:00Z` (stored on first run, reused afterwards) |

Production example (owner approved on 2026-12-09):

```bash
ssh root@162.35.39.181 'docker exec -e NODE_OPTIONS=--max-old-space-size=1536 intellix-backend node dist/scripts/generate-demo-data.js --dry-run --size full --email-only'
```

```bash
ssh root@162.35.39.181 'docker exec -e NODE_OPTIONS=--max-old-space-size=1536 intellix-backend node dist/scripts/generate-demo-data.js --size full --email-only --confirm-production --report /tmp/demo-report.json'
```

Reset one industry on production (deletes that demo workspace and its synthetic people only):

```bash
ssh root@162.35.39.181 'docker exec intellix-backend node dist/scripts/generate-demo-data.js --reset --industry RETAIL --confirm-reset --confirm-production'
```

## 2. Demo account

- E-mail `loginpass306@gmail.com`, phone `9876543210` normalised by the app's `PhoneService` to `+919876543210`.
  The owner confirmed on 2026-12-09 that they control both.
- **Production (owner decision 2026-12-09): e-mail only (`--email-only`).** On production the number already
  belongs to the server's boot-time "System Administrator" account (`ADMIN_PHONE_NUMBER`), which stays
  untouched. The demo account is created with the verified e-mail and no phone. Because the platform
  requires a verified phone, the owner verifies another number they own once at the first sign-in; after
  that the account signs in with e-mail + password and no OTP.
- The generator creates the account **without a password** (or reuses an existing one). The owner sets the
  password with **Forgot password** on the login page (email OTP). The generator never sees or stores it.
- With a password set, the account signs in with e-mail + password and no OTP (both contacts are verified,
  so the phone gate does not apply). It owns all 20 workspaces and switches between them with the normal
  workspace switcher on web and mobile.
- Synthetic people have no e-mail, phone or password: nobody can sign in as them and nothing can be sent to them.
  Candidate e-mails use the reserved `demo.intellix.invalid` domain, which can never receive mail.

## 3. How it works

1. **Setup through the app's services** (one Nest application context, like `seed-billing-catalog.ts`):
   `AuthRepository.createUser` (account), `AllowancesService` + `ModularAdminService.grantAllowance`
   (workspace and member slots, audited admin grants), `WorkspacesService.createWorkspace` with a fixed
   `creationKey` (`intellix-demo:<seed>:<INDUSTRY>`), `SubscriptionsService.ensure` +
   `ModularAdminService.grantComplimentary` (all three modules, seats for everyone, 3 years, no payment),
   `TaskStatusesService.ensureDefaultStatuses`, `HrmsLeaveService.ensureDefaultLeaveSetup`,
   `AttendancePoliciesService.ensureDefaultPolicyForWorkspace`, `HrmsCompensationService.ensureDefaultComponents`,
   `HrmsStatutoryService.ensureSettings`, `HrmsExpensesBenefitsService.ensureDefaultExpenseCategories`.
2. **Planning in memory** (`demo-data/plan*.ts`, pure and unit-tested). Business rules come from the app's
   own domain code: every attendance day goes through `calculateAttendanceOutcomeWithPolicy` (status, late,
   overtime incl. holiday/weekend/night, half days, leave minutes, payable units, discrepancies); leave days use
   `calculateLeaveBreakdown`; balances use `calculateProratedQuota` / `calculateExpectedAccrualYtd`; IST
   conversion uses `localDateTimeInTzToUtc`; recruitment stages, rating scale and review criteria are the
   app's defaults.
3. **Bulk insert** (`demo-data/writer.ts`): `createMany` in dependency order with deterministic ids and
   `skipDuplicates`. Calling services row by row for ~400k rows would take hours and would fire live
   notifications, so volumes are inserted directly, after the services above have set the workspace up.
4. **Validation** (`demo-data/validate.ts`): read-only checks per workspace (§5).

Determinism: ids are SHA-256 of seed + industry + key; random streams are seeded per person/day/task, so
adding data in one place never shifts another. The anchor time ("now" of the dataset) is stored on the
workspace and reused by later runs.

Idempotency and resume: the workspace marker (`Workspace.settings.demoData`) records the finished tables.
A re-run skips finished tables, inserts whatever is missing in the others, and changes nothing that exists.
A finished workspace is only re-validated.

Demo tagging: `Workspace.creationKey` starts with `intellix-demo:` and `Workspace.settings.demoData` holds
the generator marker. Every generated row lives in such a workspace; synthetic users are identified by
having no e-mail, phone, password, or membership outside their demo workspace. No new tables.

## 4. Safety

- **Outbound channels off before anything else**: for each demo workspace, EMAIL, WHATSAPP, WEB_PUSH and
  MOBILE_PUSH are force-disabled through `NotificationPolicyService.updatePlatformWorkspacePolicy`, the demo
  account is opted out of them through `updateConsent` (enforced at delivery time by the dispatch guard), and
  the workspace's e-mail/WhatsApp/task-reminder/attendance-alert switches are off. Generated notifications
  are in-app only.
- **Not generated on purpose**: payments, invoices, wallet entries, AI requests or credits, automations,
  webhooks, integrations, platform announcements, approval-engine requests, report schedules. On production
  these would reach real people, real providers or the platform's own revenue and cost figures.
- **No real payments**: billing is a complimentary grant (audited as the platform owner).
- **Never touches other data**: inserts only into the demo workspaces; the only updates are the demo marker,
  team/branch leads and the demo workspace's own settings row. Reset refuses any workspace without the demo
  `creationKey` and marker, or not owned by the demo account, and deletes only users without contacts or
  other memberships.
- **Production guard**: writes refuse to run when `NODE_ENV=production` unless `--confirm-production` is given.

## 5. Validation checks (per workspace)

Check-out after check-in · attendance only inside the employment window · no "present" on an approved
full-day leave · every on-leave day has an approved leave · no check-in in the future · done tasks have a
past completion time · assignees are workspace members · no negative leave balance (except unpaid) ·
synthetic people have no contact · external channels locked · demo account opted out · no external
deliveries queued · complimentary subscription with all modules · no payments · module seats within the grant.

## 6. Coverage

### Populated

| Area | What is generated |
|---|---|
| Organisation | legal entity, 1–4 branches with heads, 3–7 departments, job grades L1–L6, designations, employee categories, teams per department and branch with leads, geofenced work locations |
| People | ~1,500 employees with Indian names by region, reporting lines, grades, categories, work modes, joining dates, probation, resignations/terminations, memberships with system roles, department membership, module seats |
| Shifts & calendars | industry shifts incl. overnight and 24×7 rosters, version snapshots, per-employee assignments, 28-day rotation for 3-shift departments, holiday calendars for each year (national, festival, company), working calendar |
| Attendance | every day from joining (or 180 days ago) to today: present, late, half day, absent, on leave, holiday, weekly off, remote/WFH, field/on-duty, missed punch, holiday and weekend overtime, geofence risk flags; today shows who has checked in |
| Leave | requests (approved, pending, rejected, cancelled; half days; future dates), balances per type and year, ledger credits and debits; overflow becomes unpaid leave |
| Tasks | ~200 projects (industry projects + department operations), members, departments, lists, milestones, ~8,000 tasks with assignees, labels, checklists, comments, time entries, activity; clients |
| HRMS | expense claims, assets with assignment/return history, helpdesk tickets, job openings with candidates and applications across stages, an active performance cycle with goals, skills and employee skills, training programmes and enrolments |
| Experience | owner's in-app inbox (pending leave approvals, overdue work, new joiners), saved views, a workspace dashboard |
| Billing | complimentary Task + HRMS + Attendance subscription with seats; workspace and member slots |

### Cross-module scenarios

1. Approved leave → attendance "on leave" (full or half day), ledger debit, balance; leave beyond the balance becomes unpaid.
2. Resignation → membership deactivated, no seat, asset returned, no attendance after the exit date, open tasks moved to the manager with an activity entry.
3. New joiner → probation status, attendance from the joining date, prorated leave, owner notification.
4. Rotating and overnight shifts, and 24×7 industries with personal weekly offs and holiday duty, through the real calculator.
5. Hybrid/remote departments → WFH days; field departments → on-duty field attendance; occasional geofence risk.
6. Tasks due while the assignee is on leave are marked; overdue work drives project health (on track / at risk / delayed) and the owner's inbox.
7. Pending leave and expense approvals waiting for managers and the owner.

### Known effects visible in the app

- The HRMS leave page lists a few *Attendance conflicts*: "leave on holiday" warnings where a multi-day
  leave spans a festival, and some "punch during half-day leave" review items (the app checks half-day
  windows against a shift window that can differ from the person's rotating shift). They are real items in
  the conflict queue, not data errors, and make a useful demo of it.

### Not populated (and why)

| Feature | Reason |
|---|---|
| Payroll runs, payslips, employee compensation, salary revisions, bank exports | Compensation is stored encrypted and payroll must be computed by the payroll engine; fabricating it would show wrong money. Default salary components and statutory settings are set up, so a payroll run can be started from the UI. |
| Approval-engine requests | The approval worker would start escalations and reminders on production; leave and expense approvals are pending at module level instead. |
| Documents, onboarding/offboarding plans, grievances, loans, benefits enrolments, tax declarations, custom forms, policy acknowledgements, succession plans, workforce requests (swap/overtime/WFH), roster publications, open shifts, regularisations | Not generated in this version; each has its own lifecycle and files. Candidates for a later version. |
| Attendance sessions, punch events, QR/devices, selfies, location points, field client visits | Attendance records carry the computed outcome; raw device and location streams are not simulated. |
| AI usage, billing payments, invoices, wallet | Would mix fake revenue and cost into platform finance on production (see §4). |
| Reports, report schedules, automations, integrations, ideas, platform announcements | Would run jobs or reach real users on production. |

## 7. Production run (2026-12-09)

- **Code**: `95e8101` (generator) and `bf46d6a` (`--email-only`) deployed with `deploy-backend.sh`.
- **Backups before writing**: `pre-deploy-20261209T040132Z.sql.gz`, `pre-deploy-20261209T041455Z.sql.gz`,
  `pre-demo-data-20261209T041543Z.sql.gz` in `/opt/intellixbot/backups/`.
- **Dry run**: stopped on the phone conflict (the number belongs to the boot-time System Administrator
  account); owner chose `--email-only`. Second dry run clean.
- **Run**: `--size full --email-only --confirm-production`, about 55 minutes; log `/opt/intellixbot/demo-generation.log`,
  report `/opt/intellixbot/backups/demo-report-20261209.json`.
- **Result**: 20 workspaces, 1,540 memberships (1,520 synthetic people + owner rows), 1,397 active employees,
  103 departments, 199 projects, 8,054 tasks, 245,968 attendance days, 6,124 leave requests, 9,534 leave
  balances, 1,242 expense claims, 271 helpdesk tickets, 1,034 assets, 402 candidates, 1,908 goals,
  405 notifications. **All 17 checks passed in all 20 workspaces.**
- **Existing data unchanged**: before and after the run, non-demo data had 6 workspaces, 3 users,
  5 memberships, 3 tasks, 2 employees, 6 attendance days, 3 subscriptions, 17 notifications; platform-wide
  0 payments, 0 wallet transactions, 1 AI request. The only non-demo row touched in the window was the
  owner's own sign-in.
- **Outbound**: deliveries for demo workspaces were 1,253 in-app only; no e-mail, WhatsApp or push.
- **Demo account**: `287e4b61-bfa0-4585-9895-a2be854bc8af`, verified e-mail, no phone, no password, member of the
  20 demo workspaces. Owner steps: Forgot password, then verify a phone once at first sign-in.
- **Sign-in and switching**: verified on web (e-mail + password, no OTP, chooser lists all 20, sidebar switch
  without re-login) and on the mobile web preview (workspace switcher) against a full local copy. Production
  sign-in waits for the owner's password.
