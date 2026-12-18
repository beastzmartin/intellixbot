# Phase 03 · 09 — Client compatibility and rollout

## What changes for clients

| Change | Web | Mobile | Contract |
|---|---|---|---|
| Losing OTP verify after a resend now answers `OTP_REPLACED` instead of `OTP_ATTEMPTS_EXCEEDED` / `OTP_ALREADY_USED` | no code-specific handling; shows the server's message (not checked in a browser) | maps `OTP_REPLACED` already (`account/security.ts`) | existing code, no OpenAPI change |
| Suspending a member that changed meanwhile answers 409 `MEMBERSHIP_CHANGED` | generic error display (not checked in a browser); reload fixes it | generic error display | new error code on an existing route |
| A grant refused because the actor lost authority mid-request answers the usual 403 `PERMISSION_DENIED` | unchanged | unchanged | none |
| Native Google sign-in requires `challengeToken` (section 05) | n/a | **not supported by the installed SDK**; sign-in refused (fail closed) | unchanged since section 05 |

No request body changed, so the live backend still accepts every request the current web build sends
(owner rule for `beastzmartin/web-frontend`).

## Rollout order

1. Back up the database (done automatically by `infrastructure/deploy/deploy-backend.sh`).
2. Deploy the backend. **No migration, no environment change, no cache version change.** Mixed versions during the
   container swap are harmless: the old instance lacks only the new lock/re-check (the same behaviour as today).
3. Web: nothing required.
4. Mobile: nothing required for this phase. Native Google sign-in stays off until an SDK with nonce support is approved.

## Rollback

Rolling back the backend restores the old race windows (C05, C06) and the misleading OTP message; it does not touch
data. Safe.

## Operator checks after deploy

- `/api/v1/health/live` answers; container logs show no `CONFIG VALIDATION ERROR`.
- Change a custom role and suspend a test member in the demo tenant; both succeed.
- Watch 429 counts on `/auth/*` (limits unchanged since section 05).
