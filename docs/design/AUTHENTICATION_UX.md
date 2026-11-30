# Cross-Platform Authentication & Onboarding UX Specification

## 1. Executive Summary & Design Philosophy

The Advanced Task Management Platform (ATMP) provides a **frictionless, WhatsApp-first, server-authoritative** authentication experience across Web and Mobile (iOS and Android). By utilizing WhatsApp OTP as the primary authentication mechanism via IntellixAPI, users experience instant, trusted message delivery without reliance on legacy SMS networks or passwords.

### Core UX Principles
1. **Zero Password Friction**: No passwords to remember, reset, or leak. Identity is anchored to verified mobile numbers.
2. **Platform Native & Responsive**: Unified layout foundations optimized for desktop widescreen, tablet drawers, and native mobile screens.
3. **State-Preserving Re-Authentication**: Unsaved task edits and draft comments are never lost due to token expiration; re-auth modals allow in-place session refresh.
4. **Instant & Accessible**: Input fields auto-focus, paste auto-detects 6-digit OTPs, countdown timers announce via screen readers, and touch targets exceed 44x44 pt/px.

---

## 2. Design Tokens & Visual Hierarchy

All authentication screens adhere strictly to the design tokens established in [DESIGN_SYSTEM.md](file:///Users/muzammil/Documents/Task%20Management%20System%20/docs/design/DESIGN_SYSTEM.md).

### Colors & Surfaces

| Token | Light Mode Value | Dark Mode Value | Usage Context |
| :--- | :--- | :--- | :--- |
| `--bg-canvas` | `#ffffff` | `#090d16` | Main background container |
| `--bg-surface` | `#f8fafc` | `#0f172a` | Auth card container, modal surface |
| `--border-subtle` | `#e2e8f0` | `#334155` | Default input border, dividers |
| `--border-strong` | `#cbd5e1` | `#475569` | Hover input border, card outline |
| `--primary` | `#4f46e5` | `#6366f1` | Primary CTA, active OTP cell border |
| `--primary-hover` | `#4338ca` | `#4f46e5` | Hovered action button |
| `--text-primary` | `#0f172a` | `#f8fafc` | Headings, entered OTP digits |
| `--text-secondary` | `#475569` | `#94a3b8` | Subheadings, input labels |
| `--text-muted` | `#94a3b8` | `#64748b` | Placeholders, timer countdown |
| `--status-error` | `#ef4444` | `#f87171` | Error borders, invalid OTP message |
| `--whatsapp-green` | `#25d366` | `#22c55e` | WhatsApp badge, delivery confirmation |

### Dimensions & Touch Targets
- **Auth Card Max Width (Web)**: `440px` centered on canvas.
- **Mobile Container (App)**: `100%` viewport width with `24px` horizontal padding.
- **Button Height**: `48px` (desktop), `52px` (mobile touch target).
- **OTP Cell Dimensions**: `48px × 56px` (desktop), `44px × 52px` (mobile).
- **Corner Radius**: `12px` for cards and inputs, `8px` for OTP cells, `9999px` for badges.

---

## 3. Screen 1: Mobile Number Entry

The entry point for both existing users and new sign-ups.

```
+-------------------------------------------------------+
|                       [ Logo ]                        |
|                                                       |
|              Sign in to your account                  |
|     Enter your phone number to receive a WhatsApp     |
|                   verification code.                  |
|                                                       |
|  +-------------------------------------------------+  |
|  | [🇮🇳 +91 ▾] | (987) 654-3210                     |  |
|  +-------------------------------------------------+  |
|                                                       |
|  +-------------------------------------------------+  |
|  |             Continue with WhatsApp              |  |
|  +-------------------------------------------------+  |
|                                                       |
|    🔒 Verification codes are sent via official        |
|       WhatsApp Business API. Carrier rates do not     |
|       apply.                                          |
|                                                       |
|    By continuing, you agree to our Terms of Service   |
|                 and Privacy Policy.                   |
+-------------------------------------------------------+
```

### Components & Behavioral Specification
1. **Country Code Selector**:
   - Displays current country flag, calling code (e.g., `+91`), and dropdown chevron.
   - Defaults to user's localized country code (derived from browser/device locale).
   - Tapping opens searchable modal/popover with flag, country name, and dial code.
2. **Phone Number Input**:
   - `type="tel"`, `inputmode="numeric"`, `autocomplete="tel-national"`.
   - Real-time input masking based on selected country (e.g., `(XXX) XXX-XXXX` or `XXXXX XXXXX`).
   - Rejects non-numeric characters immediately.
3. **Primary CTA ("Continue with WhatsApp")**:
   - Disabled until a valid number length is entered for the selected country.
   - Displays loading spinner with text `"Sending verification code..."` upon submission.
   - Dispatches `POST /api/v1/auth/send-otp` with normalized E.164 string.
4. **Trust & Security Elements**:
   - Official WhatsApp icon badge confirming verified delivery channel.
   - Informative footnote clarifying that delivery occurs via WhatsApp, not traditional SMS.

---

## 4. Screen 2: 6-Digit WhatsApp OTP Verification

Rendered immediately after a challenge is successfully initiated.

```
+-------------------------------------------------------+
|  [ ← Back ]                                           |
|                                                       |
|                 Verify your number                    |
|       We sent a 6-digit WhatsApp code to:             |
|                  +91 ••••• ••210  [ Edit ]            |
|                                                       |
|     +----+  +----+  +----+  +----+  +----+  +----+    |
|     |  4 |  |  8 |  |  2 |  |  9 |  |  1 |  |  0 |    |
|     +----+  +----+  +----+  +----+  +----+  +----+    |
|                                                       |
|           Resend code in 0:42                         |
|                                                       |
|  +-------------------------------------------------+  |
|  |             Verifying code...                   |  |
|  +-------------------------------------------------+  |
|                                                       |
|    💬 Open WhatsApp and look for a message from       |
|       "ATMP Verification". Tap "Copy Code" or         |
|       enter it manually above.                        |
+-------------------------------------------------------+
```

### Interaction & Mechanics
1. **6-Digit Input Grid**:
   - Six discrete input blocks. First box auto-focused upon screen mount.
   - **Auto-Advance**: Typing a digit automatically advances focus to the next cell.
   - **Backspace Navigation**: Pressing backspace on an empty cell moves focus to the previous cell and clears it.
   - **Clipboard Paste Support**: Pasting any 6-digit number (e.g., `482910` or `482-910`) distributes digits across all 6 cells and auto-submits.
   - **Input Type**: `inputmode="numeric"`, `pattern="[0-9]*"`, `autocomplete="one-time-code"`.
2. **Auto-Submit on Completion**:
   - Entering the 6th digit automatically triggers verification (`POST /api/v1/auth/verify-otp`) without requiring a button click.
3. **Resend Cooldown Timer**:
   - Initiates at `0:60` (synchronized with server `resendAvailableAt` timestamp).
   - Counts down smoothly: `"Resend code in 0:45"`.
   - Once expired, transforms into an active link button: `[ Resend WhatsApp Code ]`.
   - Tapping resend triggers `POST /api/v1/auth/resend-otp`, resets timer to 60s, and displays toast notification: `"New WhatsApp verification code sent"`.
4. **Error & Retry States**:
   - **Invalid Code (400)**: Visual horizontal shake animation (`0.4s ease-in-out`), all 6 cells highlight with `--status-error` border, error text displayed: `"Invalid verification code. 4 attempts remaining."`. Digits are automatically highlighted for quick overwrite.
   - **Expired Code (400)**: Error text: `"This code has expired. Please request a new one."` Focus moves to the Resend button.
   - **Challenge Blocked (429)**: Error text: `"Too many failed attempts. Please wait 15 minutes before trying again."`

---

## 5. Screen 3: First-Time User Onboarding & Profile Setup

Rendered automatically when `verify-otp` returns `isNewUser: true` or `user.onboardingCompletedAt === null`.

```
+-------------------------------------------------------+
|                                                       |
|                 Welcome to ATMP!                      |
|         Let's set up your personal profile.           |
|                                                       |
|                       ( 👤 )                          |
|                 [ Upload Photo ]                      |
|                                                       |
|  Full Name *                                          |
|  +-------------------------------------------------+  |
|  | Muzammil Khan                                   |  |
|  +-------------------------------------------------+  |
|                                                       |
|  Language & Region                                    |
|  +-------------------------------------------------+  |
|  | English (US)                                ▾   |  |
|  +-------------------------------------------------+  |
|                                                       |
|  Timezone                                             |
|  +-------------------------------------------------+  |
|  | Asia/Kolkata (GMT+5:30)                     ▾   |  |
|  +-------------------------------------------------+  |
|                                                       |
|  +-------------------------------------------------+  |
|  |              Complete Setup & Enter             |  |
|  +-------------------------------------------------+  |
+-------------------------------------------------------+
```

### Form Specifications
1. **Avatar Upload (Optional)**:
   - Circular drop zone with placeholder initial or camera icon.
   - Accepts PNG, JPG, WebP up to 5MB. Client-side crop to 1:1 aspect ratio.
2. **Full Name / Display Name (Required)**:
   - Minimum 2 characters, maximum 100 characters.
   - Real-time character counter and inline validation.
3. **Language & Timezone**:
   - Pre-populated using browser/OS settings (`navigator.language` and `Intl.DateTimeFormat().resolvedOptions().timeZone`).
   - Searchable select dropdown for customization.
4. **Submission**:
   - Submits `POST /api/v1/users/me/onboarding`.
   - On success, smoothly transitions into the user's default workspace dashboard without full page reload.

---

## 6. Screen 4: Session Expired / In-Place Re-Authentication Modal

When an access token expires and refresh token rotation fails (or is revoked), the application intercepts the `401 Unauthorized` response and displays a **non-destructive re-auth modal**.

```
+-----------------------------------------------------------------+
|  +-----------------------------------------------------------+  |
|  |                  Session Expired                          |  |
|  |   Your session timed out for your security.               |  |
|  |   Verify your number to continue where you left off.      |  |
|  |                                                           |  |
|  |   +91 ••••• ••210  (Active Account)                       |  |
|  |                                                           |  |
|  |   +---------------------------------------------------+   |  |
|  |   |             Send WhatsApp Code                    |   |  |
|  |   +---------------------------------------------------+   |  |
|  |                                                           |  |
|  |   [ Log in with a different account ]                     |  |
|  +-----------------------------------------------------------+  |
+-----------------------------------------------------------------+
```

### Non-Destructive Invariant
- **Draft Preservation**: Any unsaved task descriptions, form inputs, or active filters in client state (Redux/Zustand/Local Storage) remain intact behind a blurred modal backdrop.
- **Request Replay**: Once the 6-digit WhatsApp OTP is verified in the modal, the queued original request is automatically re-executed with the fresh access token, and the user continues uninterrupted.

---

## 7. Accessibility (a11y) & Usability Standards

1. **WCAG 2.1 AA Compliance**:
   - Contrast ratio ≥ 4.5:1 on all text and active control borders.
   - Explicit labels (`aria-label`, `aria-labelledby`) on all form inputs.
2. **Screen Reader Live Regions**:
   - Countdown timer uses `aria-live="polite"` so screen reader users hear updates without disruptive interruptions.
   - Error messages use `role="alert"` and `aria-live="assertive"`.
3. **Keyboard Navigation**:
   - `Tab` navigates through inputs, buttons, and links in logical DOM order.
   - `Escape` closes dropdowns and cancels non-mandatory dialogs.
   - `Enter` submits active forms.
4. **Reduced Motion**:
   - Respects `@media (prefers-reduced-motion: reduce)`: replaces shake animations with immediate static border color changes.

---

## 8. Cross-Platform Architectural Matrix

| Feature | Web Client (React/Next.js) | Native Mobile (iOS / Android) |
| :--- | :--- | :--- |
| **Session Storage** | Secure `HttpOnly` SameSite Cookie | Encrypted Storage (Keychain / Keystore) |
| **Token Delivery** | Handled transparently by browser | Extracted from `tokens` JSON response |
| **OTP Auto-Fill** | `autocomplete="one-time-code"` | Native SMS/WhatsApp autofill provider |
| **Haptic Feedback** | N/A | Success vibration on valid OTP, error buzz on 400 |
| **Offline Awareness** | Navigator online/offline banner | NetInfo network listener with retry queue |
