# Mobile WhatsApp OTP Authentication & Session Architecture

## 1. Authentication Philosophy

The Advanced Task Management Platform (ATMP) designates **Mobile Phone Number + WhatsApp One-Time Password (OTP)** as its primary, authoritative registration and login mechanism across Web, Android, and iOS. Email and password authentication is not utilized.

Delivery is powered exclusively by **IntellixAPI** via official Meta WhatsApp Cloud API infrastructure.

---

## 2. Authentication Flow & Lifecycle

```mermaid
sequenceDiagram
    autonumber
    actor User as User (Web / Mobile)
    participant API as Auth Controller
    participant RateLimit as RateLimiter Service
    participant Crypto as OtpCrypto Service
    participant Intellix as IntellixAPI Gateway
    participant DB as PostgreSQL (Prisma)
    participant Audit as Audit Service

    User->>API: POST /api/v1/auth/send-otp { phoneNumber: "+919876543210" }
    Note over API: 1. PhoneService normalizes to E.164 (+919876543210)<br/>2. RateLimiter checks 60s cooldown, phone & IP limits
    API->>RateLimit: checkRateLimit(phone, ip)
    RateLimit-->>API: Allowed
    API->>Crypto: generateSecureOtp()
    Crypto-->>API: { otp: "482910", otpHash: "<HMAC-SHA256>", expiresAt, resendAvailableAt }
    API->>DB: Invalidate prior pending challenges & create new OtpChallenge
    API->>Intellix: sendAuthenticationOtp(recipient: "919876543210", code: "482910")
    Intellix-->>API: { success: true, status: "ACCEPTED", providerMessageId }
    API->>Audit: logEvent(OTP_CHALLENGE_CREATED)
    API-->>User: HTTP 200 { challengeId, expiresAt, resendAvailableAt }

    User->>API: POST /api/v1/auth/verify-otp { challengeId, phoneNumber, otp: "482910" }
    API->>DB: Find active OtpChallenge by ID
    Note over API: Verify challenge expiry & attemptCount < maxAttempts (5)
    API->>Crypto: verifyOtp("482910", storedHash)
    Note over Crypto: crypto.timingSafeEqual constant-time HMAC comparison
    alt Valid OTP
        API->>DB: Mark challenge VERIFIED & consumed
        API->>DB: Find or create User record (Auto-registration)
        API->>DB: Create Session record with SHA-256 hashed refresh token
        API->>Audit: logEvent(AUTH_SUCCESS)
        API-->>User: HTTP 200 + Set HttpOnly Cookies { user, tokens, isNewUser }
    else Invalid OTP
        API->>DB: Increment challenge attemptCount
        API->>Audit: logEvent(AUTH_FAILURE)
        API-->>User: HTTP 400 Bad Request { "Invalid verification code. 4 attempts remaining." }
    end
```

---

## 3. Cryptographic Security Standards

1. **Cryptographically Secure Random Generation**:
   - Generated using `crypto.randomInt(0, 1000000)` padded to exactly 6 digits (`000000` to `999999`).
   - Rejects biased pseudo-random generators (`Math.random`).
2. **Keyed HMAC-SHA256 Hashing**:
   - Plaintext OTPs are transient and never persisted in database tables, memory caches, or log files.
   - Stored digest: `HMAC-SHA256(otp, OTP_HASH_SECRET)`.
   - Entropy requirement: `OTP_HASH_SECRET` must be at least 32 characters long.
3. **Timing-Attack Resistance**:
   - Verification uses `crypto.timingSafeEqual` over pre-computed buffers to eliminate side-channel latency leaks.
4. **Challenge Expiration & Replay Protection**:
   - Expiration window: 300 seconds (5 minutes).
   - Once verified, status is set to `CONSUMED`. Subsequent verification attempts are immediately rejected.
   - Resending an OTP (`POST /api/v1/auth/resend-otp`) immediately transitions any pending challenge to `SUPERSEDED`.
5. **Brute Force Invalidation**:
   - Maximum 5 attempts per challenge.
   - On the 5th failed attempt, status is set to `MAX_ATTEMPTS_EXCEEDED` and the challenge is permanently locked.

---

## 4. Multi-Device Session Architecture & Token Rotation

1. **Short-Lived Access Token (JWT)**:
   - Validity: 15 minutes (`900s`).
   - Algorithm: `HS256`.
   - Payload:
     ```json
     {
       "sub": "user_uuid_v4",
       "phone": "+919876543210",
       "sessionId": "session_uuid_v4",
       "tokenFamilyId": "family_uuid_v4",
       "iat": 1732622400,
       "exp": 1732623300
     }
     ```
2. **Refresh Token Rotation with Reuse Detection**:
   - Refresh token format: `<sessionId>.<64-hex-random-entropy>`.
   - Database persistence: Stored as SHA-256 digest (`crypto.createHash('sha256').update(secret).digest('hex')`).
   - Every call to `/api/v1/auth/refresh` rotates the token pair: the submitted refresh token is consumed, a new token is generated, and `tokenFamilyId` is preserved.
   - **Compromise Detection**: If an already-rotated or revoked refresh token is presented, the system detects a token reuse attempt, immediately revokes the **entire token family**, and emits a security audit alert.
3. **Cookie Security for Web Clients**:
   - `access_token`: `HttpOnly`, `SameSite=Lax`, `Secure` (in production), maxAge: 15 minutes.
   - `refresh_token`: `HttpOnly`, `SameSite=Lax`, `Secure` (in production), path: `/api/v1/auth/refresh`, maxAge: 30 days.
4. **Mobile Client Compatibility**:
   - Both tokens are also returned in the JSON response body (`data.tokens`), enabling secure storage in iOS Keychain or Android Keystore.
5. **Session Management & Device Revocation**:
   - `GET /api/v1/auth/sessions`: Inspect all active sessions with device platform, IP address, user agent, and expiration.
   - `DELETE /api/v1/auth/sessions/:id`: Revoke a specific session.
   - `POST /api/v1/auth/logout`: Revoke active session and clear cookies.
   - `POST /api/v1/auth/logout-all`: Invalidate all active sessions across all devices.
