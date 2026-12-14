import type { AssistantChange, AssistantSettings, AssistantStatus } from '../api/integrations.api';

export type AssistantForm = AssistantSettings;

const SWITCHES = ['enabled', 'platformNumber', 'workspaceNumber', 'tasks', 'ideas', 'voice', 'manageTasks'] as const;

export const toForm = (s: AssistantSettings): AssistantForm =>
  ({ ...Object.fromEntries(SWITCHES.map((k) => [k, Boolean(s[k])])), language: s.language || 'auto' }) as AssistantForm;

/** Only what differs from the saved settings, or null when nothing does. */
export function changesOf(f: AssistantForm, saved: AssistantSettings): AssistantChange | null {
  const out: AssistantChange = {};
  for (const k of SWITCHES) if (f[k] !== saved[k]) out[k] = f[k];
  if (f.language !== saved.language) out.language = f.language;
  return Object.keys(out).length ? out : null;
}

/** Problems by field, in the words shown next to it. The server checks the same things again. */
export function problemsOf(f: AssistantForm, ownNumberConnected: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  if (!f.enabled) return out;
  if (!f.platformNumber && !f.workspaceNumber) out.platformNumber = 'Choose at least one WhatsApp number.';
  if (f.workspaceNumber && !ownNumberConnected) out.workspaceNumber = 'Connect your own WhatsApp Business number first.';
  if (!f.tasks && !f.ideas) out.tasks = 'Choose tasks, ideas or both.';
  return out;
}

/** Why something does not work although its switch may be on. Null when there is nothing to explain. */
export function statusReason(s: AssistantStatus): string | null {
  switch (s) {
    case 'PLATFORM_DISABLED':
      return 'Not available on this platform yet.';
    case 'PAUSED':
      return 'Paused by the platform for now. Messages are kept and answered when it resumes, if that is within an hour.';
    case 'NOT_IN_ROLLOUT':
      return 'Not available for this workspace yet. Ask Intellix.Bot support to add it.';
    case 'PROVIDER_UNVERIFIED':
      return 'Not switched on by the platform yet. Your choice is saved and starts working when it is.';
    case 'NO_CONNECTION':
      return 'Your WhatsApp Business number is not connected.';
    case 'NOT_IN_PLAN':
      return 'Your plan does not include the AI features this needs.';
    default:
      return null;
  }
}

// ---- Platform staff only ------------------------------------------------------------------------------------

export type LimitKey = 'textPerUserPerDay' | 'voicePerUserPerDay' | 'requestsPerDay' | 'repliesPerMonth';
export type AssistantLimits = Record<LimitKey, number>;

/** The same ranges the server enforces. */
export const LIMITS: Record<LimitKey, { label: string; min: number; max: number }> = {
  textPerUserPerDay: { label: 'Text requests per person, per day', min: 1, max: 1000 },
  voicePerUserPerDay: { label: 'Voice notes per person, per day', min: 0, max: 200 },
  requestsPerDay: { label: 'AI requests per workspace, per day', min: 1, max: 20000 },
  repliesPerMonth: { label: 'WhatsApp replies per workspace, per month', min: 1, max: 100000 },
};
export const LIMIT_KEYS = Object.keys(LIMITS) as LimitKey[];

/** Limits stay text while typing, so an empty box is never silently a zero. Null for anything out of range. */
export function parseLimits(text: Record<LimitKey, string>): AssistantLimits | null {
  const out = {} as AssistantLimits;
  for (const k of LIMIT_KEYS) {
    const raw = text[k].trim();
    const n = Number(raw);
    if (!/^\d+$/.test(raw) || n < LIMITS[k].min || n > LIMITS[k].max) return null;
    out[k] = n;
  }
  return out;
}
