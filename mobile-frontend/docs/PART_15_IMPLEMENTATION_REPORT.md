# Part 15 (repo unit 15) — Registration, Onboarding and Account Security

**Date:** 2026-12-04 · **Branch:** `feat/mobile-app` (uncommitted) · **App folder:** `~/Documents/Task Management System ` (trailing space)
**Delivery stage:** new Part 5 of 10, first half. **Builds on:** Part 2 sign-in coordinator, step-up broker and session manager.

Sources read: `backend/src/modules/{auth,users,onboarding,people (account-activation)}`, `onboarding.rules.ts`,
`docs/security/{MULTI_LOGIN_AUTHENTICATION,AUTHENTICATION,OTP_INTEGRATION}.md`, `docs/architecture/ONBOARDING.md`.
Every operation is checked against `contracts/api/openapi.json` (`tests/unit/part15/contract-part15.test.ts`, 41 bindings).
Response shapes were confirmed against an isolated live API before the schemas were written; they keep tokens out of screen state.

**Not built: new Part 4 (repo units 13–14).** It was sketched but never implemented; this part was built straight after Part 12.
Carried forward: no device file picker (DEC-132), blob module (MOB9-002), native projects/builds (MOB3-001), browser preview launcher.

---

## 1. Contract matrix

| Method & path | DTO / answer | Mobile entry | Notes | Verified |
| --- | --- | --- | --- | --- |
| GET `/auth/providers` | `ProviderPolicySchema` (+ registration, password and OTP policy, terms URLs) | Method picker, sign-up form | Only variants the server can perform are offered | Live |
| POST `/auth/register` · `/register/verify` | RegisterDto · VerifyRegistrationDto (+clientPlatform) → session / MFA / ticket | Create account → mobile | Session handed to `authCoordinator.continueWith` | Live (wrong code, then right) |
| POST `/auth/register/email-start` · `/email-verify` · `/phone-send` · `/phone-verify` | EmailRegisterStartDto … RegistrationPhoneVerifyDto | Create account → email + password | Email code, then the WhatsApp code the server already sent | Unit (email provider off in QA: 503) |
| POST `/auth/register/complete` | CompleteRegistrationDto | Email verified, phone not required | Only when the policy says so | Unit |
| GET `/auth/challenges/{id}` | `ChallengeStatusSchema` | Every code screen | Polled every 5 s **only while the code screen is open**; stops on exit, expiry, exhausted attempts | Live |
| POST `/auth/password/forgot` · `/forgot/verify` · `/reset` | ForgotPasswordDto · ChallengeProofDto · ResetPasswordDto (+MFA / recovery / second code) | Forgot password? | Generic copy; extra proof when the server asks | Live (probe) + Unit |
| POST `/auth/logout-all` | — | Account → Security → Sign out of all devices | Then the normal local purge (`endSession`) | Live |
| GET `/auth/me` | presentUser | (session checks in tests) | | Live |
| POST `/account-activation/preview` · `/start` · `/verify` | token in body only | `atmp://activate?token=…`, `https://app.atmp.io/activate?token=…` | See §3 (MOB15-001) | Live |
| GET/PATCH `/users/me` | UpdateProfileDto | Account → Profile | name, time zone, language, time format | Live (bad time zone refused) |
| POST `/users/me/avatar/upload` | multipart `file` | Profile → Change photo | Only with the PROPOSED picker (DEC-132) | Unit |
| POST `/users/me/onboarding` | OnboardingDto | — | Legacy one-shot form: bound in the contract test, never called | Contract |
| GET/PATCH `/me/onboarding` · POST `/me/onboarding/{welcome,workspace,join,business,profile,team,first-action,skip}` | WizardStateSchema | Native wizard (replaces the web gate) | Each answer is the next state | Live (restart resume) |
| GET `/me/onboarding/checklist` · POST `/checklist/dismiss` | ChecklistSchema | Workspace home → Getting started | Hidden on any failed read | Live |
| GET `/account/security-events` | paged | Account → Security history | Own account only | Live |
| POST `/account/identifiers/resolve` · DELETE `/account/identifiers/{email|phone}` | ResolveIdentifierDto | Security → Change/Remove contact | Recent auth; last method protected by the server | Live (LAST_LOGIN_METHOD) |
| PATCH `/account/login-methods/{method}` | SetMethodDto | Security → method switches | Recent auth | Live (probe) |
| DELETE `/account/google` | — | Security → Disconnect Google | Recent auth | Live (probe) |
| POST `/account/mfa/totp` · `/confirm` · `/disable` · `/recovery-codes` | TotpCodeDto · MfaProofDto | Security → Two-factor authentication | Secret and codes held only on screen | Live |

Skipped as instructed: `/auth/send-otp`, `/verify-otp`, `/resend-otp`, `/google/start`, `/google/callback`, `/google/link/start` (a test fails if they get bound).

## 2. What a person can do

- **Create an account** with mobile (WhatsApp code, optional password) or email + password (email code, then the mobile code), with country selection, consent and the server's password rules. Resend is enabled only when the server's deadline passes; the screen shows attempts left and expiry.
- **Reset a password** by mobile or email; accounts with 2FA or admin rights give the extra proof the server asks for.
- **Activate an account an administrator created** from the link: preview (who, which workspace, which role) → code → joined → sign in.
- **Finish setup in the app**: welcome, create or join a workspace, business details, profile, team, first task/project, skip where allowed, go back to a reached step, drafts saved on the server. Closing the app and signing in again resumes at the server's step with the saved draft.
- **Profile**: name, time zone, language, 12/24-hour time; photo when the picker exists.
- **Security**: change/add/remove email or mobile (moving it from another account you own when the server allows), turn sign-in methods on/off, disconnect Google, set up an authenticator (open-in-app link or key), see recovery codes once, make new ones, turn 2FA off, security history, sign out other devices or everywhere.

## 3. Security notes

| Topic | Behaviour |
| --- | --- |
| Tokens | registrationToken, resetToken, challengeIds, activation and invitation link tokens live only in coordinator private fields or component refs. Tests assert they never appear in screen state. Nothing is logged or stored. |
| Activation session (MOB15-001) | `/account-activation/verify` returns an access token but **no refresh token** to native apps (`VerifyActivationDto` has no `clientPlatform`; the whitelist rejects it). The app uses that token once to accept the invitation, logs that session out, and asks the person to sign in normally. Verified live. |
| Polling | Starts when a code screen mounts, stops on unmount, flow exit, a new step, expiry or exhausted attempts (unit-tested with fake timers). |
| Step-up | Recent-auth writes that answer `REAUTH_REQUIRED` open the step-up sheet; afterwards the person presses again (no silent replay). |
| Sensitive screens | TOTP setup and recovery codes: a privacy cover when the app leaves the foreground. Capture blocking needs the PROPOSED native module `AtmpScreenPrivacy` (Android FLAG_SECURE / iOS secure layer). This repo has no native projects (MOB3-001), so the screen says screenshots aren't blocked, and on Android that the recents preview may show it (MOB15-003). |
| QR code | Not shown: no QR renderer is approved (MOB15-002). The app offers the `otpauth://` link and the grouped key. |
| Sign out everywhere | `POST /auth/logout-all`, then the same local purge as sign-out (`endSession({revokeServer:false})`). |
| Links while signed in | An activation link shows "sign out first"; an invitation link opens Received invitations. |

## 4. Checks (from `mobile-frontend/`, after the final code edit)

| Check | Result |
| --- | --- |
| `npm run typecheck` | 0 errors in `src/`; 7 pre-existing in Part 8 / Part 4 test fixtures (unchanged). |
| `npm run lint` | 0 errors in `src/` and new tests; 16 pre-existing in `tests/unit/tasks/schemas.test.ts` (unchanged). |
| `npm test` | 43 suites passed, 7 skipped (live suites without credentials); **836 passed**, 45 skipped. Unit 15: 3 suites, **81 tests**. |
| API / permission drift | OK / OK (230 keys) |
| Release JS bundles | iOS **3,437,137 B**, Android **3,445,687 B**, exit 0 |
| Native / devices / browser preview | Not run (MOB3-001; no mobile preview config, launcher denied earlier) |
| Live `tests/integration/live-part15.test.ts` | **6/6** on isolated DB `task_management_mobile15_test` (API :4310), fresh fictitious number. |

Live journey: providers → register (wrong code lowers attempts on the status read, right code gives a refreshable session) → welcome →
draft saved → **sign out and in again: wizard resumes at WORKSPACE with the draft** → skip of a required step refused → workspace, business,
skips, first task → onboarding complete, checklist read → profile saved, bad time zone refused → **TOTP: wrong code refused, right code →
recovery codes shown once, regenerated codes are all new, turned off with a recovery code** → security history → last sign-in method
protected → sign out everywhere → `/auth/me` 401.

The live run also caught a real bug before release: the app wrapped the onboarding draft in its step name, but the server already does that
(the draft came back empty). Fixed in `features/onboarding/api.ts saveDraft`.

## 5. Closed / opened

- **Closed MOB2-001**: native registration and onboarding now exist and passed live.
- **Opened**: MOB15-001…005 (`.ai/KNOWN_ISSUES.md` §32).
