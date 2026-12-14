import type { AssistantBilling, AssistantChange, AssistantCost, AssistantSettings, AssistantStatus } from '../api/integrations.api';

/** What the form holds. Limits stay text while typing, so an empty box is not silently a zero. */
export interface AssistantForm {
  enabled: boolean;
  platformNumber: boolean;
  workspaceNumber: boolean;
  tasks: boolean;
  ideas: boolean;
  voice: boolean;
  textPerUserPerDay: string;
  voicePerUserPerDay: string;
  requestsPerDay: string;
  repliesPerMonth: string;
  retentionDays: string;
  acceptMessageCosts: boolean;
}

export type LimitKey = 'textPerUserPerDay' | 'voicePerUserPerDay' | 'requestsPerDay' | 'repliesPerMonth' | 'retentionDays';
const SWITCHES = ['enabled', 'platformNumber', 'workspaceNumber', 'tasks', 'ideas', 'voice'] as const;

/** The same ranges the server enforces. */
export const LIMITS: Record<LimitKey, { min: number; max: number }> = {
  textPerUserPerDay: { min: 1, max: 1000 },
  voicePerUserPerDay: { min: 0, max: 200 },
  requestsPerDay: { min: 1, max: 20000 },
  repliesPerMonth: { min: 1, max: 100000 },
  retentionDays: { min: 7, max: 90 },
};
export const LIMIT_KEYS = Object.keys(LIMITS) as LimitKey[];

export function toForm(s: AssistantSettings): AssistantForm {
  return {
    enabled: s.enabled,
    platformNumber: s.platformNumber,
    workspaceNumber: s.workspaceNumber,
    tasks: s.tasks,
    ideas: s.ideas,
    voice: s.voice,
    textPerUserPerDay: String(s.textPerUserPerDay),
    voicePerUserPerDay: String(s.voicePerUserPerDay),
    requestsPerDay: String(s.requestsPerDay),
    repliesPerMonth: String(s.repliesPerMonth),
    retentionDays: String(s.retentionDays),
    acceptMessageCosts: s.messageCostsAccepted,
  };
}

/** Only what differs from the saved settings, or null when nothing does. */
export function changesOf(f: AssistantForm, saved: AssistantSettings): AssistantChange | null {
  const out: AssistantChange = {};
  for (const k of SWITCHES) if (f[k] !== saved[k]) out[k] = f[k];
  for (const k of LIMIT_KEYS) if (f[k].trim() !== String(saved[k])) out[k] = Number(f[k]);
  if (f.acceptMessageCosts && !saved.messageCostsAccepted) out.acceptMessageCosts = true;
  return Object.keys(out).length ? out : null;
}

/** Problems by field, in the words shown next to it. The server checks the same things again. */
export function problemsOf(f: AssistantForm, ownNumberConnected: boolean): Record<string, string> {
  const out: Record<string, string> = {};
  for (const k of LIMIT_KEYS) {
    const { min, max } = LIMITS[k];
    const raw = f[k].trim();
    if (!/^\d+$/.test(raw) || Number(raw) < min || Number(raw) > max) out[k] = `Enter a whole number from ${min} to ${max.toLocaleString('en')}.`;
  }
  if (!f.enabled) return out;
  if (!f.platformNumber && !f.workspaceNumber) out.platformNumber = 'Choose at least one WhatsApp number.';
  if (f.workspaceNumber && !ownNumberConnected) out.workspaceNumber = 'Connect your own WhatsApp Business number first.';
  if (!f.tasks && !f.ideas) out.tasks = 'Choose tasks, ideas or both.';
  if (!f.acceptMessageCosts) out.acceptMessageCosts = 'Confirm this before switching the assistant on.';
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

/** A price that is not configured is unknown. It must never look like "free". */
export function costText(cost: AssistantCost[], locale?: string): string {
  if (!cost.length) return 'No replies yet';
  const known = cost
    .filter((c) => c.priceStatus === 'CONFIGURED' && c.amountMinor !== null)
    .map((c) => new Intl.NumberFormat(locale, { style: 'currency', currency: c.currency || 'INR' }).format((c.amountMinor as number) / 100));
  const unknown = cost.filter((c) => c.priceStatus !== 'CONFIGURED').reduce((n, c) => n + c.messages, 0);
  const rest = unknown ? `${unknown} ${unknown === 1 ? 'reply' : 'replies'} without a known price` : '';
  return [known.join(' + '), rest].filter(Boolean).join(', plus ');
}

/** The price of a reply from the Intellix.Bot number. "Not set" is said as it is, never as "free". */
export function priceText(b: AssistantBilling | undefined, locale?: string): string {
  if (!b?.price) return 'Not set';
  const { amountMinor, unitSize, currency } = b.price;
  const amount = new Intl.NumberFormat(locale, { style: 'currency', currency }).format(amountMinor / 100);
  return unitSize === 1 ? `${amount} per reply` : `${amount} per ${unitSize.toLocaleString(locale)} replies`;
}

/** How the next reply is paid for. */
export function paymentText(b: AssistantBilling | undefined): string {
  if (b?.nextReply === 'INCLUDED') return 'Included in your plan';
  if (b?.nextReply === 'WALLET') return b.walletCovers ? 'From your wallet' : 'Wallet balance too low';
  return 'Nothing is charged until a price is set';
}

/** Switching on from Billing: the Intellix.Bot number, and whatever is already chosen. Costs must be accepted first. */
export function switchOnChange(s: AssistantSettings): AssistantChange {
  return {
    enabled: true,
    ...(s.platformNumber || s.workspaceNumber ? {} : { platformNumber: true }),
    ...(s.tasks || s.ideas ? {} : { tasks: true }),
    ...(s.messageCostsAccepted ? {} : { acceptMessageCosts: true }),
  };
}
