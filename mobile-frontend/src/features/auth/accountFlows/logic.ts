/**
 * Repo unit 15 — pure rules for registration, recovery and activation.
 * No I/O here: the coordinator and tests both use these functions.
 */

import type {ChallengeStatus, ProviderPolicy} from './schemas';

// ------------------------------------------------------------ challenge clock and polling

/** Challenge statuses during which a code can still arrive and be entered. */
const LIVE_STATUSES = new Set(['PENDING_SEND', 'SENT', 'DELIVERED', 'DELIVERY_UNKNOWN']);

export interface ChallengeClock {
  expired: boolean;
  /** Seconds until a new code may be requested (0 = now). */
  resendIn: number;
  attemptsRemaining: number | null;
  /** The server says the code failed to send (show resend / other channel). */
  deliveryFailed: boolean;
  /** No more codes can be accepted for this challenge. */
  dead: boolean;
}

/**
 * Server-driven deadlines: the status read wins over the local estimate made
 * when the challenge was issued. Missing status → use the issued deadlines.
 */
export function challengeClock(
  issued: {expiresAt: number; resendAvailableAt: number},
  status: ChallengeStatus | null,
  now: number,
): ChallengeClock {
  const expiresAt = status != null ? Date.parse(status.expiresAt) : issued.expiresAt;
  const resendAt = status?.resendAvailableAt != null ? Date.parse(status.resendAvailableAt) : issued.resendAvailableAt;
  const expired = (Number.isFinite(expiresAt) && now >= expiresAt) || status?.status === 'EXPIRED';
  const exhausted = status?.status === 'ATTEMPTS_EXCEEDED' || (status != null && status.attemptsRemaining <= 0);
  const deliveryFailed = status?.status === 'FAILED';
  const dead = expired || exhausted || status?.status === 'INVALIDATED' || (status != null && !LIVE_STATUSES.has(status.status) && !deliveryFailed);
  return {
    expired,
    resendIn: Number.isFinite(resendAt) ? Math.max(0, Math.ceil((resendAt - now) / 1000)) : 0,
    attemptsRemaining: status?.attemptsRemaining ?? null,
    deliveryFailed,
    dead,
  };
}

/** Poll only while the screen is open, the flow still owns this challenge and it can still change. */
export function shouldPollChallenge(args: {screenActive: boolean; ownsChallenge: boolean; clock: ChallengeClock}): boolean {
  return args.screenActive && args.ownsChallenge && !args.clock.dead;
}

export const CHALLENGE_POLL_MS = 5000;

// ------------------------------------------------------------ input checks (server re-validates)

export type FieldErrors = Partial<Record<'name' | 'identifier' | 'email' | 'phone' | 'password' | 'terms', string>>;

export function passwordProblems(password: string, policy: ProviderPolicy['passwordPolicy'] | undefined): string | null {
  const p = policy ?? {minLength: 8, maxLength: 128, requireUppercase: false, requireNumber: false, requireSpecial: false};
  if (password.length < p.minLength) {
    return `Use at least ${p.minLength} characters.`;
  }
  if (password.length > p.maxLength) {
    return `Use at most ${p.maxLength} characters.`;
  }
  if (p.requireUppercase && !/[A-Z]/.test(password)) {
    return 'Add an uppercase letter.';
  }
  if (p.requireNumber && !/\d/.test(password)) {
    return 'Add a number.';
  }
  if (p.requireSpecial && !/[^A-Za-z0-9]/.test(password)) {
    return 'Add a symbol.';
  }
  return null;
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const isEmail = (v: string): boolean => EMAIL_RE.test(v.trim());

export function validateRegistration(
  input: {method: 'phone' | 'email'; name: string; phoneE164: string | null; email: string; password: string; acceptTerms: boolean},
  policy: ProviderPolicy | null,
): FieldErrors {
  const errors: FieldErrors = {};
  if (input.name.trim().length < 2) {
    errors.name = 'Enter your full name.';
  }
  if (input.method === 'phone' && input.phoneE164 == null) {
    errors.phone = 'Enter a valid mobile number.';
  }
  if (input.method === 'email') {
    if (!isEmail(input.email)) {
      errors.email = 'Enter a valid email address.';
    }
    if (input.phoneE164 == null && policy?.requirePhoneVerification !== false) {
      errors.phone = 'Enter a mobile number. It is verified on WhatsApp.';
    }
    const pw = passwordProblems(input.password, policy?.passwordPolicy);
    if (pw != null) {
      errors.password = pw;
    }
  } else if (input.password !== '') {
    const pw = passwordProblems(input.password, policy?.passwordPolicy);
    if (pw != null) {
      errors.password = pw;
    }
  }
  if (!input.acceptTerms) {
    errors.terms = 'Accept the terms to continue.';
  }
  return errors;
}

/** Which registration variants this server can actually perform right now. */
export function registrationVariants(policy: ProviderPolicy | null): {phone: boolean; email: boolean; open: boolean} {
  if (policy == null) {
    return {phone: false, email: false, open: false};
  }
  const open = policy.registration === true;
  return {
    open,
    phone: open && policy.whatsappOtp,
    // Email sign-up proves the email by code and (when required) the phone on WhatsApp.
    email: open && policy.emailOtp && policy.password && (policy.requirePhoneVerification === false || policy.whatsappOtp),
  };
}

// ------------------------------------------------------------ account links (pre-session)

export type AccountLink = {kind: 'activate'; token: string} | {kind: 'invite'; token: string};

const LINK_HOSTS = new Set(['app.atmp.io']);
const TOKEN_RE = /^[A-Za-z0-9._~-]{16,200}$/;

/**
 * atmp://activate?token=…, atmp://invite?token=…, and the web links the server
 * issues (https://app.atmp.io/activate?token=…, …/invitations/accept?token=…).
 * Anything else, or a malformed token, is ignored.
 */
export function parseAccountLink(raw: string): AccountLink | null {
  const url = raw.trim();
  let path: string;
  let query: string;
  const custom = /^atmp:\/\/([^?#]*)\??([^#]*)/i.exec(url);
  if (custom != null) {
    path = (custom[1] ?? '').replace(/\/+$/, '');
    query = custom[2] ?? '';
  } else {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'https:' || !LINK_HOSTS.has(parsed.hostname)) {
        return null;
      }
      path = parsed.pathname.replace(/^\/+|\/+$/g, '');
      query = parsed.search.replace(/^\?/, '');
    } catch {
      return null;
    }
  }
  const token = new URLSearchParams(query).get('token');
  if (token == null || !TOKEN_RE.test(token)) {
    return null;
  }
  if (path === 'activate') {
    return {kind: 'activate', token};
  }
  if (path === 'invite' || path === 'invitations/accept') {
    return {kind: 'invite', token};
  }
  return null;
}

// ------------------------------------------------------------ error copy

export function accountFlowError(code: string | undefined, detail: string | undefined): string {
  switch (code) {
    case 'OTP_INVALID':
      return detail ?? 'That code is not correct.';
    case 'OTP_EXPIRED':
    case 'OTP_CHALLENGE_EXPIRED':
      return 'That code expired. Request a new one.';
    case 'OTP_ATTEMPTS_EXCEEDED':
      return 'Too many wrong codes. Request a new one.';
    case 'OTP_RESEND_COOLDOWN':
      return detail ?? 'Wait a moment before requesting another code.';
    case 'REGISTRATION_EXPIRED':
      return 'Your sign-up session expired. Start again.';
    case 'REGISTRATION_DISABLED':
      return 'New sign-ups are turned off. Ask your workspace for an invitation.';
    case 'ACCOUNT_ALREADY_EXISTS':
      return detail ?? 'An account already uses these details. Sign in instead.';
    case 'ACTIVATION_INVALID':
      return 'This activation link is not valid. Ask your administrator for a new one.';
    case 'ACTIVATION_USED':
      return 'This account is already active. Sign in instead.';
    case 'ACTIVATION_EXPIRED':
      return 'This activation link expired. Ask your administrator to resend it.';
    case 'CHANNEL_NOT_AVAILABLE':
    case 'EMAIL_PROVIDER_NOT_CONFIGURED':
    case 'WHATSAPP_PROVIDER_NOT_CONFIGURED':
      return 'Codes can’t be sent that way right now. Try the other option.';
    case 'NO_ACCOUNT_FOR_IDENTIFIER':
      return 'No account uses that contact.';
    case 'TERMS_REQUIRED':
      return 'Accept the terms to continue.';
    case 'PASSWORD_MISMATCH':
      return 'The passwords don’t match.';
    case 'MFA_CODE_INVALID':
      return 'That authenticator code is not correct.';
    default:
      return detail ?? 'Something went wrong. Try again.';
  }
}
