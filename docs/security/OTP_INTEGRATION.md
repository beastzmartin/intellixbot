# IntellixAPI WhatsApp OTP Integration Specification

## 1. Integration Status & Provider Architecture

> **CURRENT STATUS**: `STATUS: IMPLEMENTED & VERIFIED`  
> **GATEWAY PROVIDER**: `IntellixAPI (Meta WhatsApp Cloud API v19.0)`  
> **DISPATCH CHANNEL**: `Official WhatsApp Business Account`  
> **LIVE CREDENTIAL STATUS**: `Token configurable via INTELLIX_ACCESS_TOKEN`  

### Provider Topology & Endpoint
- **Base Endpoint**: `POST https://crmapi.intellixapi.com/api/meta/v19.0/1394502523753822/messages`
- **Authentication**: `Authorization: Bearer <INTELLIX_ACCESS_TOKEN>`
- **Content Type**: `application/json`
- **Timeout**: 8,000ms with fail-fast exception handling.

---

## 2. Meta WhatsApp Template Specification

Delivery uses an approved Meta WhatsApp authentication template named `authentication_template`.

### Exact Payload Contract
```json
{
  "messaging_product": "whatsapp",
  "recipient_type": "individual",
  "to": "919876543210",
  "type": "template",
  "template": {
    "name": "authentication_template",
    "language": {
      "code": "en_US"
    },
    "components": [
      {
        "type": "body",
        "parameters": [
          {
            "type": "text",
            "text": "482910"
          }
        ]
      },
      {
        "type": "button",
        "sub_type": "url",
        "index": "0",
        "parameters": [
          {
            "type": "text",
            "text": "482910"
          }
        ]
      }
    ]
  }
}
```

### Critical Implementation Rules
1. **Identical Parameters**: Both the `body` parameter and the `button` URL parameter MUST contain the exact same 6-digit OTP string. The button parameter populates the native "Copy Code" one-tap action on the user's WhatsApp message.
2. **Recipient Number Formatting**:
   - The database stores phone numbers in canonical E.164 (`+919876543210`).
   - The IntellixAPI payload requires digits-only formatting WITHOUT leading `+` (e.g., `919876543210`). The `PhoneService` strictly enforces this distinction.
3. **Environment Security**:
   - `INTELLIX_ACCESS_TOKEN` is injected via environment variables and never logged or serialized.
   - If unconfigured in local development, the service gracefully detects the missing token, simulates dispatch in development, or logs an explicit configuration warning without exposing secrets.

---

## 3. Abuse Prevention & Multi-Tier Rate Limiting

Rate limiting is enforced at two layers: in-memory sliding window and Redis cache (when active).

| Constraint | Limit | Window | Scope | HTTP Response |
| :--- | :--- | :--- | :--- | :--- |
| **Resend Cooldown** | 1 request | 60 seconds | Per Phone Number | `429 Too Many Requests` |
| **Phone Hourly Limit** | 5 requests | 1 hour | Per Phone Number | `429 Too Many Requests` |
| **Phone Daily Limit** | 15 requests | 24 hours | Per Phone Number | `429 Too Many Requests` |
| **IP Hourly Limit** | 30 requests | 1 hour | Per IP Address | `429 Too Many Requests` |
| **Max Verification Attempts**| 5 attempts | Per Challenge | Per Challenge ID | `400 Bad Request` |

---

## 4. Verification & Testing Strategy

- **Zero Unsolicited WhatsApp Messages in CI**: Test suites (`npm test`, `npm run test:e2e`) utilize controlled test doubles and mocks (`IntellixService` stub), verifying contract adherence without sending live messages or consuming vendor quota.
- **Constant-Time Verification**: Verification uses `crypto.timingSafeEqual` with pre-computed buffers, completely mitigating timing side-channel attacks.
