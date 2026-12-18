# Mobile Parts 9 & 10 — HRMS, Leave, Payroll & Employee Self-Service

Date: 2026-12-18. Uncommitted, not pushed, not deployed, **not run on any device** (no Android SDK, Xcode
or CocoaPods here). No backend, schema or migration change in this part.

## Audit result

Mobile HRMS is broad. Every one of the 41 employee self-service routes (`my-workplace`) is used: overview,
profile + correction requests, attendance + corrections, shifts, holidays, leave apply/cancel, payslips
(list, detail, PDF), tax declarations, expenses, assets + acknowledgement, documents (download,
acknowledge), policies + acknowledgement, helpdesk + replies, grievances, onboarding tasks, training
progress and skills, workforce requests + withdraw, reports. HRMS screens also cover dashboard, analytics,
directory and employee profile, documents, leave and leave conflicts, comp-off ledger, holiday calendars,
manager hub and transfer requests, onboarding plans, offboarding cases, performance goals/reviews,
learning programs/certifications, assets, helpdesk, grievances, policies, shifts/roster/open shifts,
payroll dashboard and readiness, payslips, benefits, expense categories and claims.

Sensitive data: bank and national-ID values come masked from the server and are revealed only through a
confirmed, audited action in the employee profile (verified, unchanged).

| Area | Status |
| --- | --- |
| Employee self-service (D1) | working |
| Manager self-service, leave approvals, transfer requests (D2) | working |
| Leave: apply, cancel, balances, conflicts, comp-off ledger, holidays (Part B) | working |
| Onboarding / offboarding / performance / learning / assets / helpdesk / grievances | working (mobile views + actions above) |
| Expense claims | **fixed** (receipts) |
| AI receipt extraction (C15) | **added** |
| Salary advance / loan requests (C13) | **added** (was list-only) |
| Payroll runs, approvals, finalization, payments, statutory config, salary structures (C2–C12, C16) | Web only (registry "Web-only by design") |
| Recruitment pipeline, offers (A6–A7) | Web only |

## Part 9 — HRMS & leave

No defects found in the HRMS/leave screens inspected; nothing changed there.

## Part 10 — Payroll, expenses & loans

### Bug fixed
- **Most expense claims could not be submitted from mobile.** The app sent claims as JSON with no way to
  attach a receipt, while the server rejects claims above a category's receipt threshold
  (`RECEIPT_REQUIRED`; defaults: travel > 500, meals > 200, accommodation/internet/medical always). Claims
  now attach a receipt photo or PDF (multipart field `receipt`, 10 MB), and the form says when one is
  required before submitting. The receipt is stored as evidence by the existing secure storage path.

### Added
- **Fill from receipt (AI)** for a receipt photo, using the existing `expenses/ai-extract` endpoint
  (central AI engine, limits and wallet). It only fills empty fields, shows the server's advisory notice
  and any total mismatches, and never submits; PDFs are not sent to AI (server rule).
- **Salary advance / loan requests**: type, title, amount, installments, first deduction month, reason;
  idempotent; self only (server enforces `LOAN_SELF_ONLY`). Pending own requests can be withdrawn with
  confirmation. Interest and final schedule stay with the organization.

## Shared backend changes
None.

## Tests
| Suite | Result |
| --- | --- |
| Mobile new `mobile-p910-expenses-loans.test.ts` | 8/8 |
| Mobile tsc / permission drift | 0 / OK |
| Mobile full suite | 1,487 passed, 1 failed: `part9/dashboards-workload` — caused by another writer's change to `src/features/dashboards/api.ts` (18:23 today), not by this part |
| Mobile ESLint | 1 error, in the other writer's `tests/unit/security/part7-dashboard-access.test.tsx` |
| Backend | not run: the backend is being edited by another writer and currently fails type-checking under the test config (dashboards, notifications, tasks dependency code, user-context) |
| Android / iOS builds, devices | not run |

## Note on concurrent work
Another writer is changing backend and mobile dashboard code in the same working tree today. They also
moved the Parts 3–4 recurrence claim in `tasks.service.ts` into a full transaction (an improvement on the
same fix); it was not lost.

## Remaining
1. Device QA of receipt capture (camera via the system picker), AI fill, loan requests.
2. In-app camera capture for receipts (currently the system picker: Photos/Files).
3. Payroll administration, recruitment and statutory configuration remain Web-only.
