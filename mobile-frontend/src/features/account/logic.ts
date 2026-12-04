/**
 * Account & Security Center — pure presentation rules. Nothing here invents
 * data: every label is derived from a field the server returned.
 */

import type {SessionRow} from '../../api/responses';

import {TIME_ZONES} from './timezones';

export const METHOD_LABEL: Record<string, string> = {
  PASSWORD: 'Password',
  WHATSAPP_OTP: 'WhatsApp code',
  EMAIL_OTP: 'Email code',
  GOOGLE: 'Google',
};

/**
 * Profile language preference. The server stores any code and the app is not
 * translated yet, so this only records the person's choice.
 */
export const LANGUAGES: ReadonlyArray<{value: string; label: string}> = [
  ['ar', 'Arabic'], ['bn', 'Bengali'], ['zh', 'Chinese'], ['nl', 'Dutch'], ['en', 'English'], ['fr', 'French'],
  ['de', 'German'], ['gu', 'Gujarati'], ['hi', 'Hindi'], ['id', 'Indonesian'], ['it', 'Italian'], ['ja', 'Japanese'],
  ['kn', 'Kannada'], ['ko', 'Korean'], ['ms', 'Malay'], ['ml', 'Malayalam'], ['mr', 'Marathi'], ['fa', 'Persian'],
  ['pl', 'Polish'], ['pt', 'Portuguese'], ['pa', 'Punjabi'], ['ru', 'Russian'], ['es', 'Spanish'], ['ta', 'Tamil'],
  ['te', 'Telugu'], ['th', 'Thai'], ['tr', 'Turkish'], ['uk', 'Ukrainian'], ['ur', 'Urdu'], ['vi', 'Vietnamese'],
].map(([value, label]) => ({value: value as string, label: label as string}));

export function languageLabel(code: string): string {
  return LANGUAGES.find(l => l.value === code)?.label ?? code;
}

export function timeZoneOptions(current: string): Array<{value: string; label: string}> {
  const all = current !== '' && !TIME_ZONES.includes(current) ? [current, ...TIME_ZONES] : TIME_ZONES;
  return all.map(z => ({value: z, label: z.replace(/_/g, ' ')}));
}

export function searchOptions<T extends {value: string; label: string}>(options: ReadonlyArray<T>, query: string): ReadonlyArray<T> {
  const q = query.trim().toLowerCase().replace(/_/g, ' ');
  return q === '' ? options : options.filter(o => o.label.toLowerCase().includes(q) || o.value.toLowerCase().includes(q));
}

export interface ProfileForm {
  displayName: string;
  timezone: string;
  locale: string;
}

export function profileDirty(saved: ProfileForm, form: ProfileForm): boolean {
  return saved.displayName !== form.displayName.trim() || saved.timezone !== form.timezone || saved.locale !== form.locale;
}

/** UpdateProfileDto: displayName 2–50. */
export function nameError(name: string): string | null {
  const n = name.trim().length;
  return n < 2 ? 'Enter at least 2 characters.' : n > 50 ? 'Use 50 characters or fewer.' : null;
}

export function initials(name: string | null | undefined): string {
  const parts = (name ?? '').trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map(p => [...p][0]?.toUpperCase() ?? '').join('');
}

/** Keeps the start (country code) and the last four digits. */
export function maskPhone(value: string): string {
  const v = value.replace(/\s+/g, '');
  if (v.length <= 6) {
    return '••••';
  }
  const head = v.startsWith('+') ? v.slice(0, 3) : v.slice(0, 2);
  return `${head} ••••• ${v.slice(-4)}`;
}

export interface PasswordPolicy {
  minLength: number;
  maxLength: number;
  requireUppercase: boolean;
  requireNumber: boolean;
  requireSpecial: boolean;
}

/** Mirrors the checks in password.service.ts that a client can evaluate; the server stays authoritative. */
export function passwordRequirements(policy: PasswordPolicy, value: string): Array<{label: string; met: boolean}> {
  const length = [...value].length;
  return [
    {label: `At least ${policy.minLength} characters`, met: length >= policy.minLength && length <= policy.maxLength},
    ...(policy.requireUppercase ? [{label: 'An uppercase letter', met: /[A-Z]/.test(value)}] : []),
    ...(policy.requireNumber ? [{label: 'A number', met: /\d/.test(value)}] : []),
    ...(policy.requireSpecial ? [{label: 'A symbol', met: /[^A-Za-z0-9\s]/.test(value)}] : []),
  ];
}

const known = (v: string | null | undefined): v is string => v != null && v !== '' && !/^unknown/i.test(v);

export type DeviceKind = 'phone' | 'computer';

export interface SessionView {
  title: string;
  detail: string;
  kind: DeviceKind;
}

/**
 * Native app requests carry no browser user agent, so the server reports
 * "Unknown …"; the platform the session was created with is shown instead of a
 * guessed model.
 */
export function describeSession(s: SessionRow): SessionView {
  const app = s.clientPlatform === 'IOS' ? 'iOS app' : s.clientPlatform === 'ANDROID' ? 'Android app' : null;
  const device = known(s.deviceName) ? s.deviceName : null;
  const os = known(s.os) ? s.os : null;
  const browser = known(s.browser) ? s.browser : null;
  const title = device ?? app ?? os ?? (s.clientPlatform === 'API' ? 'API client' : s.clientPlatform === 'WEB' ? 'Web browser' : 'Unrecognised device');
  const detail = [os !== title ? os : null, app != null ? (app !== title ? app : null) : browser].filter(known).join(' · ');
  const kind: DeviceKind = app != null || /iphone|android|ipad|phone|tablet/i.test(`${device ?? ''} ${os ?? ''}`) ? 'phone' : 'computer';
  return {title, detail, kind};
}

export function dayLabel(iso: string, now: Date = new Date()): string {
  const d = new Date(iso);
  const start = (x: Date): number => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const days = Math.round((start(now) - start(d)) / 86_400_000);
  if (days === 0) {
    return 'Today';
  }
  if (days === 1) {
    return 'Yesterday';
  }
  return d.toLocaleDateString(undefined, {day: 'numeric', month: 'long', year: 'numeric'});
}

/** Groups newest-first events by local calendar day, keeping the server order. */
export function groupByDay<T extends {createdAt: string}>(rows: ReadonlyArray<T>, now: Date = new Date()): Array<{title: string; data: T[]}> {
  const out: Array<{title: string; data: T[]}> = [];
  for (const row of rows) {
    const title = dayLabel(row.createdAt, now);
    const last = out[out.length - 1];
    if (last != null && last.title === title) {
      last.data.push(row);
    } else {
      out.push({title, data: [row]});
    }
  }
  return out;
}

export function eventIcon(type: string): 'key' | 'mail' | 'phone' | 'shield' | 'devices' | 'signout' | 'person' {
  if (/PASSWORD/.test(type)) {return 'key';}
  if (/EMAIL/.test(type)) {return 'mail';}
  if (/PHONE|IDENTIFIER/.test(type)) {return 'phone';}
  if (/MFA|RECOVERY|SUSPICIOUS|REFRESH/.test(type)) {return 'shield';}
  if (/LOGOUT|REVOKED/.test(type)) {return 'signout';}
  if (/LOGIN|DEVICE/.test(type)) {return 'devices';}
  return 'person';
}

export function formatWhen(iso: string, timeFormat?: '12H' | '24H' | null): string {
  return new Date(iso).toLocaleString(undefined, {day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: timeFormat !== '24H'});
}
