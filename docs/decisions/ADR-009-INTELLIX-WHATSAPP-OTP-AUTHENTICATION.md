# ADR-009: IntellixAPI WhatsApp OTP Delivery, Keyed Hash Verification & Session Rotation

## Status
`APPROVED` (2026-11-26)

## Context
During Phase 0 and Phase 1, primary user authentication was designed as Mobile Phone Number + One-Time Password (OTP). However, the specific OTP provider was unconfigured (`STATUS: BLOCKED`). In Phase 2 (Master Prompt 03), the project owner formally selected **IntellixAPI** as the exclusive delivery gateway, utilizing Meta WhatsApp Cloud API v19.0.

We required:
1. High-assurance, instant delivery to users' WhatsApp applications without SMS network failure rates or telecom carrier fees.
2. Zero plaintext OTP storage in the database or logs.
3. Cryptographically uniform 6-digit generation preserving leading zeros.
4. Timing-attack-resistant verification.
5. Revocable, multi-device sessions with rotating refresh tokens and reuse detection.
6. Frictionless first-time onboarding.

## Decision

1. **Exclusive Delivery Gateway**:
   - Integrate IntellixAPI via `POST https://crmapi.intellixapi.com/api/meta/v19.0/1394502523753822/messages`.
   - Dispatch Meta template `authentication_template` with identical 6-digit OTP in both `body` text and `button` URL component (`index: "0"`).
   - Format phone numbers into canonical E.164 for database persistence and digits-only for IntellixAPI recipient delivery.

2. **Cryptographic OTP Security**:
   - Use Node.js `crypto.randomInt(0, 1000000)` padded to 6 digits (`000000` to `999999`).
   - Hash OTPs with keyed `HMAC-SHA256` using `OTP_HASH_SECRET` (at least 32 characters entropy).
   - Verify OTPs with `crypto.timingSafeEqual` over pre-computed HMAC buffers.
   - Enforce 300s expiration, 60s resend cooldown, and max 5 attempts per challenge.
   - Destroy or consume challenges atomically upon successful verification or replacement.

3. **Session Management & Refresh Token Rotation**:
   - Issue 15-minute JWT access tokens and 30-day SHA-256 hashed refresh tokens.
   - Transport tokens via `HttpOnly`, `SameSite=Lax` cookies for Web clients and in JSON body for Mobile clients.
   - Every refresh operation rotates the token pair and generates a new secret.
   - If an old or revoked token is reused, revoke the entire `tokenFamilyId` immediately (breach containment).

4. **User Registration & Profile Onboarding**:
   - Automatically register first-time users upon valid OTP verification (`isNewUser: true`).
   - Provide `/api/v1/users/me/onboarding` and `/api/v1/users/me` to capture display name, avatar, timezone, and locale.

## Consequences

- **Positive**:
  - Unblocks the authentication dependency permanently.
  - Zero password-related security vulnerabilities or database credential leaks.
  - WhatsApp messages have higher delivery reliability and lower latency than international SMS.
  - Prevents token replay and theft via automatic token family revocation.
  - Fully compatible with future web and mobile clients without architectural changes.
- **Negative / Constraints**:
  - Live message dispatch requires active `INTELLIX_ACCESS_TOKEN` configuration.
  - Unsolicited messages must never be sent in automated CI; test doubles are strictly enforced.
