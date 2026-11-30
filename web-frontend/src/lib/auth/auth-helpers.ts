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
}

/** Guidance only; the server makes the decision. Rewards length over symbol juggling. */
export function passwordStrength(pw: string): PasswordStrength {
  const len = Array.from(pw).length;
  if (!len) return { score: 0, label: '', hint: 'At least 10 characters. A few random words work well.' };
  const unique = new Set(pw.toLowerCase()).size;
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((r) => r.test(pw)).length;
  const common = /^(password|qwerty|welcome|admin|letmein|iloveyou|12345|abc123)/i.test(pw);
  if (len < 10) return { score: 1, label: 'Too short', hint: `${10 - len} more character${10 - len === 1 ? '' : 's'} needed.` };
  if (common || unique < 5) return { score: 1, label: 'Easy to guess', hint: 'Avoid common words and repeated characters.' };
  const points = (len >= 12 ? 1 : 0) + (len >= 16 ? 1 : 0) + (classes >= 3 ? 1 : 0) + (unique >= 10 ? 1 : 0);
  if (points >= 3) return { score: 4, label: 'Strong', hint: '' };
  if (points === 2) return { score: 3, label: 'Good', hint: '' };
  return { score: 2, label: 'Fair', hint: 'Make it longer for a stronger password.' };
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
    'An account already uses this email. Sign in with your usual method, then connect Google in Account Settings.',
  GOOGLE_EMAIL_UNVERIFIED: 'Your Google account has no verified email address.',
  GOOGLE_ALREADY_LINKED: 'This Google account is connected to a different account.',
  OAUTH_STATE_INVALID: 'Google sign-in could not be verified. Please try again.',
  LOGIN_METHOD_DISABLED: 'This sign-in method is turned off for your account. Use another method.',
};

export function authErrorMessage(code: string): string {
  return MESSAGES[code] || 'Sign-in did not complete. Please try again.';
}

const IDENTIFIER_KEY = 'auth_identifier';

/** Keeps what was typed while moving between auth screens. Never placed in a URL (logs, history, Referer). */
export function rememberIdentifier(value: string): void {
  try {
    sessionStorage.setItem(IDENTIFIER_KEY, value);
  } catch {}
}

export function recallIdentifier(): string {
  try {
    return sessionStorage.getItem(IDENTIFIER_KEY) || '';
  } catch {
    return '';
  }
}
