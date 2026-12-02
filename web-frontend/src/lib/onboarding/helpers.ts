/** Pure helpers of the onboarding screens (framework-free so they can be unit tested). */

export const STEP_LABELS: Record<string, string> = {
  WELCOME: 'Welcome',
  WORKSPACE: 'Workspace',
  BUSINESS: 'Business',
  PROFILE: 'Profile',
  TEAM: 'Team',
  FIRST_ACTION: 'First step',
  SUCCESS: 'Done',
};

export const CAPABILITY_LABELS: Record<string, string> = {
  MANAGE_WORKSPACE: 'Manage workspace settings and people',
  INVITE_PEOPLE: 'Invite people to the workspace',
  CREATE_PROJECTS: 'Create and run projects',
  CREATE_TASKS: 'Create tasks',
  VIEW_TASKS: 'See the work shared with you',
  COMPLETE_TASKS: 'Update and complete tasks',
  COMMENT: 'Comment and discuss work',
  TRACK_ATTENDANCE: 'Record attendance',
};

export const INDUSTRIES = [
  'Software & Technology',
  'Digital Agency & Consulting',
  'Architecture & Engineering',
  'Finance & Accounting',
  'Healthcare & Life Sciences',
  'E-Commerce & Retail',
  'Education & Training',
  'Manufacturing & Logistics',
  'Legal & Compliance',
  'Other',
];

export const TEAM_SIZES = ['1-10', '11-50', '51-200', '201-500', '500+'];

export const DEPARTMENT_SUGGESTIONS = ['Operations', 'Sales', 'Marketing', 'Engineering', 'Finance', 'HR', 'Support'];

export type InviteRole = 'EMPLOYEE' | 'MANAGER' | 'ADMIN' | 'GUEST';

/** Only people who manage the workspace hand out its administrator role; the server decides in the end. */
export function inviteRoles(canManage: boolean): Array<{ value: InviteRole; label: string }> {
  return [
    { value: 'EMPLOYEE', label: 'Member' },
    { value: 'MANAGER', label: 'Manager' },
    ...(canManage ? [{ value: 'ADMIN' as const, label: 'Admin' }] : []),
    { value: 'GUEST', label: 'Guest' },
  ];
}

export interface InviteRow {
  contact: string;
  role: InviteRole;
  department: string;
  error?: string | null;
}

export function contactKind(raw: string): 'EMAIL' | 'PHONE' | null {
  const t = raw.trim();
  if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(t)) return 'EMAIL';
  const digits = t.replace(/\D/g, '');
  if (/^[+\d][\d\s\-().]*$/.test(t) && digits.length >= 7 && digits.length <= 15) return 'PHONE';
  return null;
}

/** Validates filled rows; blank rows are ignored. `normalize` turns a local number into E.164. */
export function checkInvites(
  rows: InviteRow[],
  normalize: (phone: string) => string,
): { rows: InviteRow[]; valid: boolean; filled: number[] } {
  const seen = new Set<string>();
  const filled: number[] = [];
  let valid = true;
  const checked = rows.map((row, i) => {
    const contact = row.contact.trim();
    if (!contact) return { ...row, error: null };
    const kind = contactKind(contact);
    const key = kind === 'PHONE' ? normalize(contact) : contact.toLowerCase();
    let error: string | null = null;
    if (!kind) error = 'Enter an email address or mobile number.';
    else if (seen.has(key)) error = 'This person is already in the list.';
    seen.add(key);
    if (error) valid = false;
    else filled.push(i);
    return { ...row, error };
  });
  return { rows: checked, valid, filled };
}

/** Splits pasted text such as "a@x.com, b@x.com" into separate contacts. */
export function splitContacts(text: string): string[] {
  return text
    .split(/[,;\n\t]+|\s+(?=[^\s@]+@)/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export function nameError(value: string, what: string, max: number): string | null {
  const t = value.trim();
  if (!t) return `Enter ${what}.`;
  if (t.length < 2) return 'Use at least 2 characters.';
  return t.length > max ? `Use at most ${max} characters.` : null;
}

export function imageError(file: { type: string; size: number }, maxMb = 5): string | null {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return 'Choose a PNG, JPG or WebP image.';
  return file.size > maxMb * 1024 * 1024 ? `Choose an image under ${maxMb} MB.` : null;
}

/** Local calendar date, `days` from now, as YYYY-MM-DD. */
export function dayFromNow(days: number, from = new Date()): string {
  const d = new Date(from.getFullYear(), from.getMonth(), from.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function greeting(name: string | null | undefined, hour = new Date().getHours()): string {
  const part = hour < 5 ? 'Welcome' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  const first = (name || '').trim().split(/\s+/)[0];
  return first ? `${part}, ${first}` : part;
}

export function timezones(current?: string): string[] {
  const zones = (Intl as { supportedValuesOf?: (k: string) => string[] }).supportedValuesOf?.('timeZone') || [];
  return Array.from(new Set([...(current ? [current] : []), 'UTC', ...zones]));
}

export function browserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  } catch {
    return 'UTC';
  }
}

/** What to show for an invitation that was just created. */
export function deliveryNote(inv: {
  deliveryStatus?: string;
  deliveryChannels?: string;
}): { sent: boolean; text: string } {
  const channel = (inv.deliveryChannels || '').includes('WHATSAPP') ? 'WhatsApp' : 'email';
  if (inv.deliveryStatus === 'SENT' || inv.deliveryStatus === 'DELIVERED') {
    return { sent: true, text: `Sent by ${channel}` };
  }
  return { sent: false, text: 'Not delivered. Share the link yourself.' };
}

const FRIENDLY: Record<string, string> = {
  NETWORK_ERROR: 'You seem to be offline. Your progress is saved; try again when you are connected.',
  REQUEST_TIMEOUT: 'This is taking longer than usual. Try again.',
  INTERNAL_SERVER_ERROR: 'Something went wrong on our side. Your progress is saved; try again.',
};

export function friendlyError(err: unknown): string {
  const e = err as { code?: string; status?: number; message?: string };
  if (e?.code && FRIENDLY[e.code]) return FRIENDLY[e.code];
  if (e?.status && e.status >= 500) return FRIENDLY.INTERNAL_SERVER_ERROR;
  return e?.message || 'That did not work. Try again.';
}
