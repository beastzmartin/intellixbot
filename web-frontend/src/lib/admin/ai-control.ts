/**
 * Pure helpers for the AI Management pages: money formatting, date ranges and the limit form payload. No React and
 * no path aliases, so they run under the plain Node test runner.
 */

/** USD with enough decimals for sub-cent AI costs. */
export function usd(n: number | null | undefined): string {
  if (n === null || n === undefined || Number.isNaN(n)) return '—';
  const a = Math.abs(n);
  const digits = a === 0 ? 2 : a < 0.01 ? 6 : a < 1 ? 4 : 2;
  return `${n < 0 ? '−' : ''}$${a.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** INR only when the server converted it with a configured rate; never a guessed rate. */
export function inr(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  const a = Math.abs(n);
  const digits = a === 0 ? 2 : a < 1 ? 4 : 2;
  return `${n < 0 ? '−' : ''}₹${a.toLocaleString('en-IN', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

export interface Range {
  from: string;
  to: string;
}
const iso = (d: Date) => d.toISOString().slice(0, 10);
/** The last n days including today, as YYYY-MM-DD. */
export const lastDays = (n: number, now = Date.now()): Range => ({ from: iso(new Date(now - (n - 1) * 86_400_000)), to: iso(new Date(now)) });

/** Shapes the limit form into the API body; ROLE and USER limits always count one member. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- loose form state from text inputs
export function limitPayload(v: Record<string, any>) {
  const scopeType = String(v.scopeType || 'GLOBAL');
  return {
    name: String(v.name || '').trim(),
    featureRule: v.featureRule || null,
    scopeType,
    scopeId: scopeType === 'GLOBAL' ? null : v.scopeId || null,
    metric: v.metric,
    period: v.period,
    perMember: Boolean(v.perMember) || scopeType === 'ROLE' || scopeType === 'USER',
    resetAnchorDay: v.period === 'MONTH' && v.resetAnchorDay !== '' && v.resetAnchorDay !== null && v.resetAnchorDay !== undefined ? Number(v.resetAnchorDay) : null,
    limitValue: Number(v.limitValue),
    enforcement: v.enforcement === 'SOFT' ? 'SOFT' : 'HARD',
    alertAtPct: v.alertAtPct === '' || v.alertAtPct === null || v.alertAtPct === undefined ? null : Number(v.alertAtPct),
    isActive: v.isActive !== false,
  };
}

export const LIMIT_METRICS: Array<[string, string]> = [
  ['REQUESTS', 'Requests'],
  ['CHARGE_USD', 'Charges (USD)'],
  ['COST_USD', 'Provider cost (USD)'],
  ['TOKENS', 'Tokens, in + out'],
  ['INPUT_TOKENS', 'Input tokens'],
  ['OUTPUT_TOKENS', 'Output tokens'],
  ['AUDIO_MINUTES', 'Voice minutes'],
  ['SPEECH_CHARS', 'Speech synthesis characters'],
];
export const LIMIT_PERIODS: Array<[string, string]> = [
  ['DAY', 'Per day'],
  ['WEEK', 'Per week (Monday)'],
  ['MONTH', 'Per month'],
  ['YEAR', 'Per year'],
];
const PERIOD_WORD: Record<string, string> = { DAY: 'day', WEEK: 'week', MONTH: 'month', YEAR: 'year' };
export const periodWord = (p: string) => PERIOD_WORD[p] || p.toLowerCase();

/** A limit value in its own unit: money for USD measures, minutes for voice, counts otherwise. */
export function limitUnit(metric: string, v: number | null | undefined): string {
  if (v === null || v === undefined) return '—';
  if (metric === 'COST_USD' || metric === 'CHARGE_USD') return usd(v);
  if (metric === 'AUDIO_MINUTES') return `${v.toLocaleString('en-US', { maximumFractionDigits: 1 })} min`;
  if (metric === 'SPEECH_CHARS') return `${Math.round(v).toLocaleString('en-US')} chars`;
  return Math.round(v).toLocaleString('en-US');
}

export const SELECTION_STRATEGIES: Array<[string, string]> = [
  ['PRIMARY_WITH_FALLBACK', 'Primary with fallback'],
  ['COST_FIRST', 'Cost-first (unit-verified)'],
  ['LATENCY_FIRST', 'Latency-first (measured p50)'],
];

export const PROVIDER_SCOPES: Array<[string, string]> = [
  ['AUTO', 'Automatic (OpenRouter + Groq)'],
  ['OPENROUTER', 'OpenRouter only'],
  ['GROQ', 'Groq only'],
];

export const MODEL_CAPABILITY_OPTIONS: Array<[string, string]> = [
  ['', 'All capabilities'],
  ['text', 'Text generation'],
  ['reasoning', 'Reasoning'],
  ['vision', 'Vision (image input)'],
  ['transcription', 'Speech-to-text'],
  ['translation', 'Audio translation (→ EN)'],
  ['speech', 'Text-to-speech'],
  ['structured_outputs', 'Structured JSON outputs'],
  ['tools', 'Tool calling'],
];

export function ownershipLabel(status: string | null | undefined): string {
  switch (status) {
    case 'PLATFORM':
      return 'Platform-managed';
    case 'WORKSPACE':
      return 'Workspace-managed (BYOK)';
    case 'DISABLED':
      return 'Disabled';
    case 'UNAVAILABLE':
      return 'Unavailable';
    default:
      return status || '—';
  }
}

/** Unit-appropriate display of verified catalog pricing; UNKNOWN is never rendered as $0 / free. */
export function formatModelPricing(model: {
  kind?: string;
  pricing?: {
    status?: string;
    promptPerMillionUsd?: number | null;
    completionPerMillionUsd?: number | null;
    audioPerSecondUsd?: number | null;
    audioPerHourUsd?: number | null;
    perMillionCharactersUsd?: number | null;
  } | null;
}): string {
  const p = model?.pricing;
  if (!p || p.status === 'UNKNOWN') return 'Unverified (BYOK only)';
  const fmt = (n: number | null | undefined, max = 3) =>
    n === null || n === undefined ? '—' : `$${n.toLocaleString('en-US', { maximumFractionDigits: max })}`;
  if (model.kind === 'TRANSCRIPTION') {
    const hr = p.audioPerHourUsd ?? (p.audioPerSecondUsd != null ? p.audioPerSecondUsd * 3600 : null);
    return hr !== null ? `${fmt(hr, 4)} / hr` : '—';
  }
  if (model.kind === 'SPEECH') {
    return p.perMillionCharactersUsd != null ? `${fmt(p.perMillionCharactersUsd, 2)} / 1M chars` : '—';
  }
  if (model.kind === 'TEXT') {
    return `${fmt(p.promptPerMillionUsd)} / ${fmt(p.completionPerMillionUsd)} per 1M`;
  }
  return p.status === 'PUBLISHED' ? 'Included' : '—';
}

export const BILLING_MODES: Array<[string, string]> = [
  ['CREDITS', 'Prepaid AI credits'],
  ['USAGE', 'Usage-based, billed monthly'],
  ['BUDGET', 'Included in the subscription'],
  ['FREE', 'Free'],
];
export const modeLabel = (m: string | null | undefined) => BILLING_MODES.find(([k]) => k === m)?.[1] || m || '—';

/** Feature rates as editable lines `feature = multiplier` (1 = normal price), and back to basis points. */
export function ratesToText(rates: Record<string, number> | null | undefined): string {
  return Object.entries(rates || {})
    .map(([k, bps]) => `${k} = ${Number((bps / 10_000).toFixed(4))}`)
    .join('\n');
}
export function textToRates(text: string): { rates: Record<string, number>; errors: string[] } {
  const rates: Record<string, number> = {};
  const errors: string[] = [];
  text.split(/\n+/).forEach((line, i) => {
    const t = line.trim();
    if (!t) return;
    const m = /^(\*|[a-z][a-z0-9_]*(?:\.[a-z0-9_]+){0,3})\s*=\s*(\d+(?:\.\d+)?)$/.exec(t);
    if (!m) errors.push(`Line ${i + 1}: write it as feature = multiplier, e.g. ideas.ai_voice = 1.5`);
    else rates[m[1]] = Math.round(Number(m[2]) * 10_000);
  });
  return { rates, errors };
}

/** Month keys (YYYY-MM) for the current month and the n − 1 before it, newest first. */
export function recentMonths(n: number, now = new Date()): string[] {
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)).toISOString().slice(0, 7));
  return out;
}

/** Feature groups from the server. `crossGroup` entries (voice, insights) are switches that span groups. */
export type AiFeatureCatalog = Array<{
  key: string;
  label: string;
  crossGroup?: boolean;
  kind?: string;
  requiredCapability?: string;
  privacyRestriction?: string;
  enabled?: boolean;
  features: Array<{
    key: string;
    label: string;
    kind?: string;
    requiredCapability?: string;
    privacyRestriction?: string;
    enabled?: boolean;
  }>;
}>;

/**
 * Choices for a feature rule: optionally "all", then each group with its features. A cross-group switch is one
 * choice; its members are already listed under their own groups.
 */
export const featureRuleOptions = (catalog: AiFeatureCatalog | undefined, all?: [string, string]): Array<[string, string]> => [
  ...(all ? [all] : []),
  ...(catalog || []).flatMap((g) => [
    [g.key, g.crossGroup ? `${g.label} (every group)` : `${g.label} (all)`] as [string, string],
    ...(g.crossGroup ? [] : g.features.map((f) => [f.key, `${g.label} · ${f.label}`] as [string, string])),
  ]),
];
