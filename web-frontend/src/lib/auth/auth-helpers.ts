/** Pure helpers shared by the authentication screens (kept framework-free so they can be unit tested). */

export function safeInternalPath(path?: string | null): string | null {
  return path && /^\/(?![/\\])[^\s\\]*$/.test(path) && !/^\/(login|register|forgot-password|auth\/)/.test(path)
    ? path
    : null;
}

export type IdentifierKind = 'EMAIL' | 'PHONE' | 'UNKNOWN';

export function detectIdentifier(raw: string): IdentifierKind {
  const t = raw.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t)) return 'EMAIL';
  if (/^[+\d][\d\s\-().]*$/.test(t) && t.replace(/\D/g, '').length >= 6) return 'PHONE';
  return 'UNKNOWN';
}

/** While typing: does this look like a number (so a country selector is useful)? */
export function looksNumeric(raw: string): boolean {
  return /^[+\d][\d\s\-().]*$/.test(raw.trim());
}

/** Combines the chosen country code with a national number; full international input wins. */
export function toE164(raw: string, countryCode: string): string {
  const t = raw.trim();
  if (t.startsWith('+')) return `+${t.replace(/\D/g, '')}`;
  if (t.startsWith('00')) return `+${t.slice(2).replace(/\D/g, '')}`;
  let digits = t.replace(/\D/g, '');
  if (countryCode !== '+39' && digits.startsWith('0')) digits = digits.slice(1);
  return `${countryCode}${digits}`;
}

export interface PasswordStrength {
  score: 0 | 1 | 2 | 3 | 4;
  label: string;
  hint: string;
  checks: {
    minLengthOk: boolean;
    uppercaseOk: boolean;
    numberOk: boolean;
    specialOk: boolean;
  };
}

/** Guidance only; the server makes the decision. Rewards length & respects configured rules. */
export function passwordStrength(
  pw: string,
  policy: {
    minLength?: number;
    requireUppercase?: boolean;
    requireNumber?: boolean;
    requireSpecial?: boolean;
  } = {},
): PasswordStrength {
  const minLen = Math.max(8, policy.minLength ?? 10);
  const len = Array.from(pw).length;
  const checks = {
    minLengthOk: len >= minLen,
    uppercaseOk: !policy.requireUppercase || /[A-Z]/.test(pw),
    numberOk: !policy.requireNumber || /\d/.test(pw),
    specialOk: !policy.requireSpecial || /[^A-Za-z0-9\s]/.test(pw),
  };
  if (!len) {
    return {
      score: 0,
      label: '',
      hint: `At least ${minLen} characters. A few random words work well.`,
      checks,
    };
  }
  const unique = new Set(pw.toLowerCase()).size;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  const common = /^(password|qwerty|welcome|admin|letmein|iloveyou|12345|abc123)/i.test(pw);
  if (!checks.minLengthOk) {
    return {
      score: 1,
      label: 'Too short',
      hint: `${minLen - len} more character${minLen - len === 1 ? '' : 's'} needed.`,
      checks,
    };
  }
  if (common || unique < 5) {
    return { score: 1, label: 'Easy to guess', hint: 'Avoid common words and repeated characters.', checks };
  }
  if (!checks.uppercaseOk) return { score: 2, label: 'Add uppercase', hint: 'Include at least one uppercase letter.', checks };
  if (!checks.numberOk) return { score: 2, label: 'Add number', hint: 'Include at least one number.', checks };
  if (!checks.specialOk) return { score: 2, label: 'Add symbol', hint: 'Include at least one symbol (e.g. ! @ # $).', checks };
  const points = (len >= 12 ? 1 : 0) + (len >= 16 ? 1 : 0) + (classes >= 3 ? 1 : 0) + (unique >= 10 ? 1 : 0);
  if (points >= 3) return { score: 4, label: 'Strong', hint: '', checks };
  if (points === 2) return { score: 3, label: 'Good', hint: '', checks };
  return { score: 2, label: 'Fair', hint: 'Make it longer for a stronger password.', checks };
}

export interface PostLoginContext {
  isExternalClientOnly?: boolean;
  activeContext?: { activeWorkspaceId?: string | null; lastActiveRestored?: boolean };
  dashboardContext?: { redirectPath?: string } | null;
  workspaces?: Array<{ status?: string }>;
  clientPortalAccess?: unknown[];
}

/** Where an authenticated person belongs, given their server-resolved workspace context. */
export function resolvePostLoginRoute(
  ctx: PostLoginContext | null,
  opts: { redirect?: string | null; onboardingRequired?: boolean } = {},
): string {
  const redirect = safeInternalPath(opts.redirect);
  // Invitations come first: they may be what the new account is for.
  if (redirect?.startsWith('/invitations/')) return redirect;
  if (ctx?.isExternalClientOnly) return redirect?.startsWith('/client-portal') ? redirect : '/client-portal';
  if (opts.onboardingRequired) return '/onboarding';
  if (redirect) return redirect;
  const available = (ctx?.workspaces || []).filter((w) => w.status !== 'ARCHIVED').length;
  if (available > 1 && ctx?.activeContext?.lastActiveRestored === false) return '/select-workspace';
  return ctx?.dashboardContext?.redirectPath || '/dashboard';
}

const MESSAGES: Record<string, string> = {
  GOOGLE_CANCELLED: 'Google sign-in was cancelled.',
  ACCOUNT_EXISTS_LINK_REQUIRED:
    'An account already uses this email. Confirm ownership below to connect Google to it.',
  GOOGLE_EMAIL_UNVERIFIED: 'Your Google account has no verified email address.',
  GOOGLE_ALREADY_LINKED: 'This Google account is connected to a different account.',
  OAUTH_STATE_INVALID: 'Google sign-in could not be verified. Please try again.',
  LINK_SESSION_EXPIRED: 'This Google account linking request expired. Click Continue with Google again.',
  LOGIN_METHOD_DISABLED: 'This sign-in method is turned off for your account. Use another method.',
  LOGIN_METHOD_DISABLED_GLOBALLY: 'This sign-in method is currently disabled by your organization.',
  PHONE_VERIFICATION_REQUIRED: 'Verify your WhatsApp mobile number to continue.',
  PHONE_GATE_EXPIRED: 'Your mobile verification session expired. Please sign in again.',
  PHONE_BELONGS_TO_ANOTHER_ACCOUNT:
    'This mobile number belongs to a different account. Sign in with that mobile number instead.',
  ACCOUNT_ALREADY_EXISTS: 'An account already uses this contact. Sign in instead.',
  ACCOUNT_CONFLICT:
    'These contacts are tied to different pending invitations. Contact your workspace administrator.',
  PASSWORD_MISMATCH: 'Passwords do not match.',
  GOOGLE_CHALLENGE_INVALID: 'Google sign-in expired. Please try again.',
  REGISTRATION_EXPIRED: 'Your registration session expired. Please verify your contact again.',
  REGISTRATION_DISABLED: 'New sign-ups are disabled right now. Ask your workspace for an invitation.',
  PHONE_REGISTRATION_ONLY: 'Start your account with a mobile number, then add email later.',
  RESET_EXPIRED: 'Your password reset session expired. Please start again.',
  MEMBERSHIP_INACTIVE: 'Your workspace membership has expired or is inactive.',
};

export function authErrorMessage(code: string): string {
  return MESSAGES[code] || 'Sign-in did not complete. Please try again.';
}

const IDENTIFIER_KEY = 'auth_identifier';
const PENDING_REG_KEY = 'auth_pending_reg';

/** Keeps what was typed while moving between auth screens. Never placed in a URL (logs, history, Referer). */
export function rememberIdentifier(value: string): void {
  try {
    sessionStorage.setItem(IDENTIFIER_KEY, value);
  } catch { }
}

export function recallIdentifier(): string {
  try {
    return sessionStorage.getItem(IDENTIFIER_KEY) || '';
  } catch {
    return '';
  }
}

export interface PendingRegistrationState {
  registrationToken: string;
  displayName?: string;
  email?: string;
  avatarUrl?: string;
  provider?: 'GOOGLE' | 'EMAIL';
  phoneNumber?: string;
  redirect?: string | null;
}

export function savePendingRegistration(state: PendingRegistrationState): void {
  try {
    sessionStorage.setItem(PENDING_REG_KEY, JSON.stringify(state));
  } catch { }
}

export function loadPendingRegistration(): PendingRegistrationState | null {
  try {
    const raw = sessionStorage.getItem(PENDING_REG_KEY);
    return raw ? (JSON.parse(raw) as PendingRegistrationState) : null;
  } catch {
    return null;
  }
}

export function clearPendingRegistration(): void {
  try {
    sessionStorage.removeItem(PENDING_REG_KEY);
  } catch { }
}
