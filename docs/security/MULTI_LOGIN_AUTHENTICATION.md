# Multi-Login Authentication & Account Security

Extends `AUTHENTICATION.md` (WhatsApp OTP) without replacing it. One global `User`; every login method ends in `LoginService.complete()`.

## Login methods
| Method | Requires | Server configuration |
| :-- | :-- | :-- |
| WhatsApp OTP | verified mobile | `INTELLIX_ACCESS_TOKEN` (existing IntellixAPI template) |
| Email OTP | verified email | `EMAIL_API_URL`, `EMAIL_API_KEY`, `EMAIL_FROM` |
| Password | verified email **or** mobile + password | none |
| Google | connected Google account | `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI` |

`GET /auth/providers` reports what the server can do; clients hide the rest. Missing configuration returns `503 *_NOT_CONFIGURED`; delivery is never simulated.

### Enabling email
Any HTTPS endpoint accepting `POST {from,to,subject,html,text}` with `Authorization: Bearer <key>` (e.g. Resend).

### Enabling Google
1. Google Cloud Console > APIs & Services > Credentials > OAuth client ID > Web application.
2. Authorized redirect URI: `https://<api-host>/api/v1/auth/google/callback` (must equal `GOOGLE_OAUTH_REDIRECT_URI`).
3. Set the three variables and `APP_WEB_URL`, then restart. API and web hosts must share a site (cookies are `SameSite=Lax`).

## Required in staging and production
`AUTH_ENCRYPTION_KEY` (32+ characters; encrypts TOTP secrets, keep it stable), explicit `CORS_ALLOWED_ORIGINS`, no `DEFAULT_TEST_OTP`. Behind a proxy set `TRUST_PROXY`, otherwise per-IP limits see only the proxy.
Optional: `AUTH_PASSWORD_BREACH_CHECK=true` (k-anonymity lookup), `INTELLIX_SECURITY_ALERT_TEMPLATE` (two body parameters: title, detail), web `NEXT_PUBLIC_TERMS_URL` / `NEXT_PUBLIC_PRIVACY_URL`.

## Rules
- **Verified identities only.** `users.email` counts for login, recovery, and invitations only with `email_verified_at`. Legacy emails are unverified until the owner verifies them.
- **No implicit merging.** Matching email/phone never links accounts. Duplicate resolution moves one *proven* identifier (plus the other account's MFA), only if that account keeps another verified contact. Workspaces are never merged.
- **Codes** are HMAC-hashed, single use, purpose-bound, attempt-limited, and consumed atomically.
- **Passwords** use scrypt (N=2^17, r=8, p=1) from Node; format is self-describing for later upgrade. 10-128 characters, no composition rules or forced rotation.
- **Step-up.** Sensitive operations need a credential proven in the last 10 minutes (`403 REAUTH_REQUIRED`); with MFA on, only an authenticator or recovery code satisfies it.
- **Sessions.** 15-minute access token in memory; refresh token in an HttpOnly cookie, rotated with compare-and-set, 30-second multi-tab grace, replay revokes the family. Native clients (`clientPlatform` ANDROID/IOS/API) receive the refresh token in the body.
- **CSRF.** Cookie-authenticated writes must come from an allowed `Origin`.
- **Workspace policy** (`/workspaces/:id/auth-policy`) is evaluated in `JwtAuthGuard`, `AuthorizationService.can`, project access, client portal, workspace switch, and realtime subscribe. It never affects other workspaces.

## Not implemented
- **Passkeys**: need a WebAuthn library (`@simplewebauthn/server`), which repository rules require the owner to approve.
- **Argon2id/bcrypt**: not in Node 22; needs an approved native dependency.
- **Platform Super Admin**: no such module exists (DEP-001).
