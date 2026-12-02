# Unified Multi-Login Authentication, Google Sign-In & Account Security

Extends mobile WhatsApp OTP authentication without replacing it. Every login channel (`Continue with Google`, `Email & Password`, `Mobile Number + WhatsApp OTP`) resolves to one permanent global `User` account without duplicating user profiles, employee records, or workspace memberships.

## Authentication Methods

| Method | Requirements | Runtime Configuration (Admin UI or `.env`) |
| :--- | :--- | :--- |
| **Continue with Google** | Verified Google email + mandatory verified mobile | Super Admin `/super-admin/authentication` (`GOOGLE_OAUTH`) or `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `GOOGLE_OAUTH_REDIRECT_URI` (+ optional `GOOGLE_OAUTH_ANDROID_CLIENT_ID`, `GOOGLE_OAUTH_IOS_CLIENT_ID`) |
| **Email & Password** | Verified email + password + mandatory verified mobile | Super Admin (`auth.methods.passwordEnabled`, dynamic `auth.password.*` policy) |
| **Mobile Number + WhatsApp OTP** | Verified E.164 mobile number | Super Admin (`INTELLIX_WHATSAPP`) or `INTELLIX_ACCESS_TOKEN`, `INTELLIX_PHONE_NUMBER_ID`, `INTELLIX_AUTH_TEMPLATE` |
| **Email OTP** | Verified email address | Super Admin (`TRANSACTIONAL_EMAIL_SMTP`: SMTP relay or HTTP API) or `EMAIL_API_URL`, `EMAIL_API_KEY`, `EMAIL_FROM` |

`GET /api/v1/auth/providers` returns runtime-enabled capabilities (`google`, `whatsappOtp`, `emailOtp`, `password`, `registrationEnabled`, `phoneOnlyRegistration`, `requirePhoneVerification`, `requireEmailVerification`, `passwordPolicy`). Disabled or unconfigured methods fail cleanly (`503 *_NOT_CONFIGURED` or `403 LOGIN_METHOD_DISABLED_GLOBALLY`) without simulating delivery.

---

## Google Cloud Console Setup (Web + Android + iOS)

1. In Google Cloud Console, open **APIs & Services -> Credentials -> Create Credentials -> OAuth client ID**.
2. **Web Application** (used by `web-frontend` OAuth 2.0 + PKCE flow):
   - Authorized JavaScript origins: `https://<web-host>` (local: `http://localhost:3000`).
   - Authorized redirect URIs: `https://<api-host>/api/v1/auth/google/callback` (local: `http://localhost:4000/api/v1/auth/google/callback`).
3. **Android / iOS Clients** (optional for native mobile SDKs):
   - Create platform client IDs with package name + SHA-1 (Android) or bundle identifier (iOS).
   - Native mobile apps obtain a Google OIDC `idToken` on device (using the Web Client ID as serverClientId / `aud` or matching platform audience) and exchange it via `POST /api/v1/auth/google/native`.
4. Save credentials either live in Super Admin (`/super-admin/authentication -> Providers & Credentials -> GOOGLE_OAUTH`, AES-256-GCM encrypted at rest) or via `backend/.env`. Run **Test Connection** to verify OIDC discovery & JWKS reachability.

---

## Mobile Native & Web Authentication Flows

### Web OAuth 2.0 + PKCE Flow
1. `POST /api/v1/auth/google/start` generates cryptographic `state`, `nonce`, and PKCE `code_verifier`/`S256` challenge, setting an HttpOnly state cookie.
2. `GET /api/v1/auth/google/callback` exchanges the authorization code, verifies the RS256 Google ID token (`iss`, `aud`, `exp`, `nonce`, `email_verified`) against cached Google JWKS keys, extracts `sub`, `email`, `name`, and `picture` (`avatarUrl`), and routes via URL fragment:
   - **Existing linked Google user with verified mobile** -> `/auth/callback` (HttpOnly cookies set).
   - **Existing linked Google user missing mobile verification** -> `/login#phoneVerificationToken=...` (`PHONE_VERIFY_GATE`).
   - **New Google user** -> `/register#registrationToken=...&provider=GOOGLE` (must complete mandatory WhatsApp OTP mobile verification before account creation & `/onboarding`).
   - **Matching verified email without linked Google account** -> `/login#error=ACCOUNT_EXISTS_LINK_REQUIRED&linkToken=...` (`OAUTH_LINK_CHALLENGE`, proof-of-ownership required via password, Email OTP, or WhatsApp OTP + MFA if enabled).

### Native Mobile ID Token Exchange (`POST /api/v1/auth/google/native`)
```json
{
  "idToken": "<google-oidc-id-token>",
  "clientPlatform": "ANDROID",
  "deviceName": "Pixel 9",
  "rememberMe": true
}
```
Returns one of:
- Direct login result `{ user, tokens, workspaceContext, onboardingRequired }` (refresh token included in `tokens` only for native `ANDROID`/`IOS`/`API` clients), or
- `{ mfaRequired: true, mfaToken }` -> complete via `POST /api/v1/auth/mfa/verify`, or
- `{ phoneVerificationRequired: true, phoneVerificationToken, hasPhoneOnFile, maskedPhoneNumber }` -> complete via `POST /api/v1/auth/phone-gate/send` & `POST /api/v1/auth/phone-gate/verify`, or
- `{ kind: "REGISTER", result: { registrationToken, ... }, email, displayName, avatarUrl }` -> complete via `POST /api/v1/auth/register/phone-send` & `POST /api/v1/auth/register/phone-verify`, or
- `{ kind: "LINK_REQUIRED", errorCode: "ACCOUNT_EXISTS_LINK_REQUIRED", linkToken, availableMethods, hasMfa }` -> complete via `POST /api/v1/auth/google/link/challenge` (optional for OTP) & `POST /api/v1/auth/google/link/confirm`.

---

## Mandatory WhatsApp Verification Engine & Route Guard

- Self-registration across all channels (`Google`, `Email & Password`, `WhatsApp OTP`) enforces WhatsApp OTP verification via `ChallengeService` + IntellixAPI before issuing workspace sessions (`auth.security.requirePhoneVerification`, enabled by default).
- Returning internal accounts (`INTERNAL`/`HYBRID`) lacking `phoneVerifiedAt` receive `PHONE_VERIFY_GATE` at sign-in and must verify their mobile number before receiving access/refresh tokens.
- `JwtAuthGuard` enforces `403 PHONE_VERIFICATION_REQUIRED` across workspace, task, project, notification, and onboarding routes if an unverified session attempts access (`/account` and `/auth/*` stay reachable). Owner-invited `EXTERNAL_CLIENT` portals and `GUEST` email-only accounts remain scoped without blocking client-portal acceptance.

---

## Security Controls & Governance

- **Verified Identities & Proof-Based Linking**: Unverified legacy email values never authenticate or auto-merge accounts. Linking a Google login or conflicting identifier always requires ownership proof of the target account plus MFA if enrolled.
- **Cryptography & Storage**:
  - Passwords hashed with Node `crypto.scrypt` (`N=2^17, r=8, p=1`), dynamically enforcing Super Admin `auth.password.*` complexity & optional k-anonymity breach lookups (`haveibeenpwned` range API).
  - OTPs hashed with HMAC-SHA256, purpose-bound (`REGISTER`, `LOGIN`, `PASSWORD_RESET`, `VERIFY_IDENTIFIER`, `STEP_UP`), cooldown/attempt-limited, and consumed atomically.
  - MFA TOTP secrets and managed integration credentials encrypted at rest using AES-256-GCM (`AUTH_ENCRYPTION_KEY`).
- **Sessions & Step-Up Reauth**: Short-lived access tokens (`auth.session.accessTtlSeconds`, default 15 min) + rotating refresh tokens with compare-and-set reuse detection and configurable concurrency caps (`auth.session.maxConcurrentSessions`). Sensitive changes require recent authentication within `auth.security.requireRecentAuthMinutes` (`403 REAUTH_REQUIRED`).
- **Super Admin Console (`/super-admin/authentication`)**: Centralized toggles, credential management, connection diagnostics, `SecurityEvent` stream monitoring (`GET /platform/auth-logs`), top failing IP detection, session revocation, and account suspension with immutable audit trail entries.
