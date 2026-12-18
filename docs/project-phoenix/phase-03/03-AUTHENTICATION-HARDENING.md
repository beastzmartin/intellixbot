# Phase 03 · 03 — Authentication hardening (PHX-012, PHX-017)

## PHX-012 — request limit window

**Installed package:** `@nestjs/throttler` 5.2.0 (`backend/node_modules/@nestjs/throttler/package.json`). Its
`ThrottlerOptions.ttl` is in **milliseconds**, and its in-memory `ThrottlerStorageService.increment(key, ttl)` adds one hit
per request — refused requests included — and removes each hit with `setTimeout(…, ttl)` exactly `ttl` ms later.

**Configuration path today**

```
THROTTLE_TTL (seconds, 1–3600, default 60)        backend/.env.example, env.validation.ts (@Min 1 @Max 3600)
  → app.config.ts  throttle.ttlMs = THROTTLE_TTL × 1000
  → app.module.ts  ThrottlerModule.forRootAsync([{ ttl: app.throttle.ttlMs, limit: app.throttle.limit (120) }])
  → APP_GUARD SessionThrottlerGuard (tracker: verified session id, else req.ip)
  → ThrottlerStorageService (in-process memory)
```

**Before (audit finding):** `ttl: 60` was passed straight to v5, i.e. a 60 **ms** window. **Fixed** in section 05
(`39bca8a`): seconds in the environment, converted once, validated so that a value in milliseconds (e.g. 60000) stops
startup instead of silently becoming a 16-hour window. **Legacy values:** a deployed `THROTTLE_TTL=60` was meant as
"60 seconds" in every document and example; it now means exactly that. Any value above 3600 is refused at startup,
which surfaces a millisecond value instead of multiplying it.

**Boundary evidence (this phase)** — `backend/test/unit/phx012-throttle-boundary.spec.ts`, real guard + real storage,
fake clock, limit 2:

| Moment | Result |
|---|---|
| requests 1 and 2 | 200, 200 |
| request 3, same bucket | 429 |
| +1 000 ms | 429 |
| +59 999 ms | 429 |
| +60 000 ms | 200 |
| another tracker while the first is exhausted | 200 |
| a refused request at +59 999 ms | counts until +119 999 ms (package behaviour, documented) |

**Route overrides kept:** all `/auth/*` routes `@Throttle({ default: { limit: 20, ttl: 60_000 } })`
(`auth.controller.ts:58`); account security 60/20 per minute; dashboards and location routes keep their own values
(`runtime-and-throttle.spec.ts › keeps route overrides`). OTP sending additionally passes through the per-phone and
per-IP limiter in `RateLimiterService` (unchanged).

**Tracker integrity:** only a JWT whose signature verifies against the server secret selects a session bucket; a
forged or expired token falls back to the client address (`runtime-and-throttle.spec.ts › …not made-up tokens`).
`req.ip` follows Express `trust proxy`, which is set only from `TRUST_PROXY`; arbitrary `X-Forwarded-For` values are not
trusted otherwise.

**Distributed behaviour:** storage is per process. Production runs one backend container (`compose.prod.yaml`, workers
in-process), so the effective limit equals the configured one. If the API is ever scaled to several containers the
limit becomes per container; a shared store (Redis-backed throttler storage) would then need approval as a new
dependency. Recorded as a rollout condition, not a current defect.

## PHX-017-A — OTP resend

**Lifecycle** (`challenge.service.ts`, `auth-repository.service.ts`): every transition is one conditional
`UPDATE … WHERE status IN (…)`, so PostgreSQL serializes competing requests on the challenge row.

| Step | Atomic operation |
|---|---|
| resend claims the old code | `claimChallengeForResend`: `status NOT IN (CONSUMED, INVALIDATED) AND resend_available_at ≤ now AND created_at ≥ now−1h` → `INVALIDATED` |
| verify spends an attempt | `spendChallengeAttempt`: `status IN (PENDING_SEND, SENT, DELIVERY_UNKNOWN) AND attempt_count < max` |
| verify consumes | `consumeChallenge`: `status IN (open) AND consumed_at IS NULL` → `CONSUMED` |
| late provider answer | `markChallengeSubmitted` never revives an `INVALIDATED` code |
| failed resend delivery | old code → `FAILED` (unusable), person may ask again |

OTP codes are stored only as an HMAC (`otp_hash`); logs and audit metadata carry the challenge id, attempt count and
purpose, never the code (`grep` of `challenge.service.ts` audit calls).

**This phase:** C03 (resend racing verify, 25 rounds, real PostgreSQL) — exactly one side wins every round and there is
never a signed-in person plus a live replacement code. One defect fixed: the losing verifier was told "too many attempts"
or "already used" when its code had actually been **replaced**; `closedWhileVerifying` now re-reads the row and answers
`OTP_REPLACED`. Before: C03 failed on HEAD with `OTP_ALREADY_USED`. Section 05 evidence still holds: ten parallel resends
→ one message, one usable challenge, nine `OTP_REPLACED`.

**Delivery guarantee (stated honestly):** one committed challenge ⇒ at most one send attempt from this server. The
WhatsApp/email providers do not offer idempotency keys, so a timeout after the provider accepted a message cannot be
distinguished from a lost request; the code is then kept as `DELIVERY_UNKNOWN` and not re-sent automatically. No
exactly-once delivery is claimed.

## PHX-017-B — native Google sign-in nonce

**Server flow** (`google-oauth.service.ts`):

```
POST /auth/google/native/start → issueTicket(OAUTH_NATIVE_NONCE, payload {nonce}, 10 min)  → {challengeToken, nonce}
app passes nonce to Google SDK, keeps challengeToken
POST /auth/google/native {idToken, challengeToken}
   findTicket(hash(challengeToken)) – unconsumed, unexpired, right type   else GOOGLE_CHALLENGE_INVALID
   verifyIdToken(idToken, expectedNonce)  – RS256 signature vs Google JWKS, iss, aud, exp, nonce   else GOOGLE_SIGN_IN_FAILED
   consumeTicket(id)  – UPDATE … WHERE consumed_at IS NULL AND expires_at > now   else GOOGLE_CHALLENGE_INVALID
   resolveLoginOrRegistration → session
```

A nonce sent by the client is ignored (OpenAPI says so); the expected value always comes from the server ticket.
Browser sign-in keeps its own state + PKCE + nonce ticket (`requests code flow with PKCE, state, and nonce`).

**This phase:** C04 on PostgreSQL with the real repository and the real signature check against a local RSA key:
eight parallel submissions of one valid token + challenge → one sign-in, seven `GOOGLE_CHALLENGE_INVALID`; another
session's nonce, a missing nonce, a forged signature and a wrong audience → `GOOGLE_SIGN_IN_FAILED` without using the
challenge up; an expired challenge → `GOOGLE_CHALLENGE_INVALID`.

**Mobile: BLOCKED.** `mobile-frontend` uses `@react-native-google-signin/google-signin` 13.3.1, which has no `nonce`
parameter anywhere in its JS, Android or iOS sources, and `coordinator.ts` sends the ID token without a
`challengeToken`. The server therefore refuses native Google sign-in today (fail closed). No Google client ID is
configured in the app either, so the button reports "not set up". Shipping native Google sign-in needs an approved SDK
that accepts a nonce, then a client change (call `/native/start`, pass `nonce` to the SDK, send `challengeToken`).
Not verified: simulator, Android device, iOS device, Google provider environment.
