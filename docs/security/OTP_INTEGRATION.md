# Vendor-Agnostic OTP Provider Integration Specification

## 1. Integration Status & Non-Negotiable Directives

> **CURRENT STATUS**: `STATUS: BLOCKED`
> **DEPENDENCY**: `OTP Provider Documentation`
> **IMPLEMENTATION**: `NOT STARTED`

### Non-Negotiable Rules Pending Documentation:
- Do NOT select an OTP vendor (e.g., Twilio, MSG91, Firebase Auth, AWS SNS).
- Do NOT integrate vendor SDKs, invent API endpoints, or commit mock production flows.
- Do NOT hardcode OTP codes, lengths, or expiration times.
- Do NOT log OTP codes in plaintext in application logs or commit vendor secrets to git.

---

## 2. Pluggable Provider Interface Contract

To ensure the platform can connect to whichever SMS/OTP provider the project owner specifies without refactoring application logic, the backend defines a strict **Agnostic Provider Interface**:

```typescript
export interface OtpChallengeRequest {
  phoneNumber: string;       // Normalized E.164 string (e.g., "+14155552671")
  ipAddress: string;         // Client IP for abuse prevention
  locale?: string;           // Optional locale for localized SMS body
}

export interface OtpChallengeResult {
  providerChallengeId: string; // Vendor reference token
  expiresInSeconds: number;     // Expiration window
}

export interface OtpVerificationRequest {
  phoneNumber: string;
  providerChallengeId: string;
  code: string;                // User-supplied OTP
}

export interface OtpVerificationResult {
  isValid: boolean;
  errorCode?: 'EXPIRED' | 'INVALID_CODE' | 'TOO_MANY_ATTEMPTS';
}

/**
 * Agnostic Port for OTP Operations.
 * The concrete adapter will be implemented once provider documentation is provided.
 */
export interface IOtpProvider {
  dispatchOtp(req: OtpChallengeRequest): Promise<OtpChallengeResult>;
  verifyOtp(req: OtpVerificationRequest): Promise<OtpVerificationResult>;
}
```

---

## 3. Rate Limiting, Cooldown & Abuse Defenses

1. **Per-Phone Cooldown**: 60-second mandatory wait period before a new OTP can be requested for the same phone number.
2. **Per-Phone Request Ceiling**: Maximum 3 OTP requests per 10-minute window. Further requests return HTTP 429.
3. **Per-IP Rate Limit**: Maximum 10 OTP requests per hour per IP address to thwart automated SMS toll fraud.
4. **Brute Force Invalidation**: Maximum 5 incorrect verification attempts per challenge. Upon the 5th failure, the challenge is destroyed, forcing the user to wait for a new challenge.
