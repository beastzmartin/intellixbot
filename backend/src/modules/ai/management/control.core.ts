/**
 * AI Management & Control Center — pure rules (no database), shared by services and unit tests.
 *
 * - Feature policies: which AI features run for a workspace, plan, module, role or user.
 * - Limit policies: which quotas apply to a request.
 * - Credits: how a charge is split over the included, trial and purchased buckets.
 * - Redaction of previews kept for diagnostics.
 * - Exchange-rate conversion for USD → INR reporting.
 */
import {
  AI_FEATURE_GROUPS,
  AI_FEATURE_SETS,
  featureMatches,
  featureSetMembers,
  NANOS_PER_USD,
} from '../core/ai.constants';

// ---- feature policies ----------------------------------------------------------------------------------------

export const POLICY_SCOPES = ['GLOBAL', 'PLAN', 'MODULE', 'WORKSPACE', 'ROLE', 'USER'] as const;
export type PolicyScope = (typeof POLICY_SCOPES)[number];
export const WORKSPACE_POLICY_SCOPES: PolicyScope[] = ['WORKSPACE', 'ROLE', 'USER'];
export type PolicyEffect = 'ALLOW' | 'DENY';

/** `*` covers every AI feature; otherwise a group (`ideas`) or a feature (`ideas.ai_voice`). */
export const POLICY_RULE_PATTERN = /^(\*|[a-z][a-z0-9_]*(\.[a-z0-9_]+){0,3})$/;

export interface PolicyRule {
  id?: string;
  featureRule: string;
  scopeType: PolicyScope;
  scopeId: string | null;
  effect: PolicyEffect;
}

/** Who is asking, as far as policies care. */
export interface PolicySubject {
  workspaceId: string;
  userId: string;
  planCode: string | null;
  /** Entitlement keys the workspace has (modules). */
  modules: Set<string> | string[];
  roleKey: string | null;
}

const SCOPE_RANK: Record<PolicyScope, number> = {
  GLOBAL: 0,
  PLAN: 1,
  MODULE: 2,
  WORKSPACE: 3,
  ROLE: 4,
  USER: 5,
};

export function ruleMatchesFeature(rule: string, feature: string): boolean {
  return rule === '*' || featureMatches(rule, feature);
}

/** 0 for `*`, 1 for a group, 2 for `group.feature`, … */
export function ruleSpecificity(rule: string): number {
  return rule === '*' ? 0 : rule.split('.').length;
}

export function ruleAppliesTo(rule: PolicyRule, s: PolicySubject): boolean {
  const modules = s.modules instanceof Set ? s.modules : new Set(s.modules);
  switch (rule.scopeType) {
    case 'GLOBAL':
      return true;
    case 'PLAN':
      return Boolean(s.planCode) && rule.scopeId === s.planCode;
    case 'MODULE':
      return Boolean(rule.scopeId) && modules.has(rule.scopeId as string);
    case 'WORKSPACE':
      return rule.scopeId === s.workspaceId;
    case 'ROLE':
      return Boolean(s.roleKey) && rule.scopeId === s.roleKey;
    case 'USER':
      return rule.scopeId === s.userId;
    default:
      return false;
  }
}

export interface PolicyDecision {
  allowed: boolean;
  /** The rule that decided, or null when no rule matched (allowed by default). */
  rule: PolicyRule | null;
}

/**
 * The most specific matching rule decides: first by scope (USER > ROLE > WORKSPACE > MODULE > PLAN > GLOBAL), then
 * by how narrowly it names the feature (`ideas.ai_voice` > `ideas` > `*`). Between equally specific rules DENY wins.
 * No matching rule: allowed.
 */
export function decide(rules: PolicyRule[], s: PolicySubject, feature: string): PolicyDecision {
  let best: PolicyRule | null = null;
  let bestKey = -1;
  for (const r of rules) {
    if (!ruleMatchesFeature(r.featureRule, feature) || !ruleAppliesTo(r, s)) continue;
    const key = SCOPE_RANK[r.scopeType] * 10 + ruleSpecificity(r.featureRule);
    if (key > bestKey || (key === bestKey && r.effect === 'DENY' && best?.effect !== 'DENY')) {
      best = r;
      bestKey = key;
    }
  }
  return { allowed: !best || best.effect === 'ALLOW', rule: best };
}

/** Platform rules decide first; workspace rules can only take away what the platform allows. */
export function decideFeature(
  platformRules: PolicyRule[],
  workspaceRules: PolicyRule[],
  s: PolicySubject,
  feature: string,
): { allowed: boolean; by: 'PLATFORM' | 'WORKSPACE' | null; rule: PolicyRule | null } {
  const p = decide(platformRules, s, feature);
  if (!p.allowed) return { allowed: false, by: 'PLATFORM', rule: p.rule };
  const w = decide(workspaceRules, s, feature);
  if (!w.allowed) return { allowed: false, by: 'WORKSPACE', rule: w.rule };
  return {
    allowed: true,
    by: w.rule ? 'WORKSPACE' : p.rule ? 'PLATFORM' : null,
    rule: w.rule || p.rule,
  };
}

export function describeScope(r: Pick<PolicyRule, 'scopeType' | 'scopeId'>): string {
  switch (r.scopeType) {
    case 'GLOBAL':
      return 'every workspace';
    case 'PLAN':
      return `the ${r.scopeId} plan`;
    case 'MODULE':
      return `workspaces with the ${r.scopeId} module`;
    case 'WORKSPACE':
      return 'this workspace';
    case 'ROLE':
      return `the ${String(r.scopeId).toLowerCase().replace(/_/g, ' ')} role`;
    case 'USER':
      return 'this person';
  }
}

/** Every feature people can switch, grouped, including future features added to AI_FEATURE_GROUPS. */
export function featureCatalog() {
  const labels = Object.fromEntries(
    Object.values(AI_FEATURE_GROUPS).flatMap((g) => Object.entries(g.features)),
  );
  return [
    ...Object.entries(AI_FEATURE_GROUPS).map(([key, g]) => ({
      key,
      label: g.label,
      crossGroup: false,
      features: Object.entries(g.features).map(([fk, label]) => ({ key: fk, label })),
    })),
    // Switches across groups: one rule turns off every member, wherever it lives
    ...Object.entries(AI_FEATURE_SETS).map(([key, set]) => ({
      key,
      label: set.label,
      crossGroup: true,
      features: featureSetMembers(key).map((fk) => ({ key: fk, label: labels[fk] || fk })),
    })),
  ];
}

/** The module (entitlement key) a feature group belongs to, used by MODULE rules' defaults and the UI. */
export const GROUP_MODULE: Record<string, string> = {
  tasks: 'tasks',
  ideas: 'ideas',
  reports: 'reports',
};

// ---- limits --------------------------------------------------------------------------------------------------

/**
 * COST_USD counts provider cost (what the platform pays); CHARGE_USD counts what the workspace is charged
 * (cost + markup + fees, by feature rate). TOKENS counts input + output.
 */
export const LIMIT_METRICS = [
  'REQUESTS',
  'COST_USD',
  'CHARGE_USD',
  'TOKENS',
  'INPUT_TOKENS',
  'OUTPUT_TOKENS',
  'AUDIO_MINUTES',
  'SPEECH_CHARS',
] as const;
export type LimitMetric = (typeof LIMIT_METRICS)[number];
export const LIMIT_PERIODS = ['DAY', 'WEEK', 'MONTH', 'YEAR'] as const;
export type LimitPeriod = (typeof LIMIT_PERIODS)[number];
export const LIMIT_SCOPES: PolicyScope[] = ['GLOBAL', 'PLAN', 'WORKSPACE', 'ROLE', 'USER'];

export interface LimitRule {
  id: string;
  name: string;
  ownerType: 'PLATFORM' | 'WORKSPACE';
  workspaceId: string | null;
  featureRule: string | null;
  scopeType: PolicyScope;
  scopeId: string | null;
  metric: LimitMetric;
  period: LimitPeriod;
  /** ROLE and USER limits always count one member's use. */
  perMember: boolean;
  /** MONTH only: the quota resets on this day of the month (1-28, UTC); null is the 1st. */
  resetAnchorDay?: number | null;
  limitValue: number;
  enforcement: 'HARD' | 'SOFT';
  alertAtPct: number | null;
  isActive: boolean;
}

export function limitApplies(l: LimitRule, s: PolicySubject, feature: string): boolean {
  if (!l.isActive) return false;
  if (l.ownerType === 'WORKSPACE' && l.workspaceId !== s.workspaceId) return false;
  if (l.featureRule && !ruleMatchesFeature(l.featureRule, feature)) return false;
  return ruleAppliesTo(
    { featureRule: '*', scopeType: l.scopeType, scopeId: l.scopeId, effect: 'DENY' },
    s,
  );
}

export function countsPerMember(l: Pick<LimitRule, 'scopeType' | 'perMember'>): boolean {
  return l.perMember || l.scopeType === 'ROLE' || l.scopeType === 'USER';
}

/**
 * Start of the current quota window (UTC). Weeks start on Monday; a monthly quota may reset on another day of the
 * month (`anchorDay`, 1-28) instead of the 1st.
 */
export function periodStart(
  period: LimitPeriod,
  now = new Date(),
  anchorDay?: number | null,
): Date {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const d = now.getUTCDate();
  switch (period) {
    case 'DAY':
      return new Date(Date.UTC(y, m, d));
    case 'WEEK': {
      const back = (now.getUTCDay() + 6) % 7; // Monday = 0
      return new Date(Date.UTC(y, m, d - back));
    }
    case 'YEAR':
      return new Date(Date.UTC(y, 0, 1));
    case 'MONTH':
    default: {
      const a = anchorDay && anchorDay >= 1 && anchorDay <= 28 ? anchorDay : 1;
      return d >= a ? new Date(Date.UTC(y, m, a)) : new Date(Date.UTC(y, m - 1, a));
    }
  }
}

/** When the current quota window ends and use counts from zero again. */
export function nextReset(period: LimitPeriod, now = new Date(), anchorDay?: number | null): Date {
  const s = periodStart(period, now, anchorDay);
  switch (period) {
    case 'DAY':
      return new Date(s.getTime() + 86_400_000);
    case 'WEEK':
      return new Date(s.getTime() + 7 * 86_400_000);
    case 'YEAR':
      return new Date(Date.UTC(s.getUTCFullYear() + 1, 0, 1));
    case 'MONTH':
    default:
      return new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + 1, s.getUTCDate()));
  }
}

/** A stable name for the current window, used to raise one alert per window. */
export function periodKey(
  period: LimitPeriod,
  now = new Date(),
  anchorDay?: number | null,
): string {
  const s = periodStart(period, now, anchorDay).toISOString().slice(0, 10);
  return period === 'DAY' ? s : `${period[0]}${s}`;
}

export const PERIOD_WORD: Record<LimitPeriod, string> = {
  DAY: 'day',
  WEEK: 'week',
  MONTH: 'month',
  YEAR: 'year',
};

/** The limit expressed in the unit usage is counted in: nanos for cost, seconds for audio. */
export function limitInUnits(l: Pick<LimitRule, 'metric' | 'limitValue'>): number {
  if (l.metric === 'COST_USD' || l.metric === 'CHARGE_USD')
    return Math.round(l.limitValue * NANOS_PER_USD);
  if (l.metric === 'AUDIO_MINUTES') return Math.round(l.limitValue * 60);
  return Math.floor(l.limitValue);
}

export function formatLimit(metric: LimitMetric, units: number): string {
  if (metric === 'COST_USD' || metric === 'CHARGE_USD')
    return `$${(units / NANOS_PER_USD).toFixed(4)}`;
  if (metric === 'AUDIO_MINUTES') return `${(units / 60).toFixed(1)} audio minutes`;
  if (metric === 'SPEECH_CHARS') return `${units.toLocaleString('en')} speech characters`;
  if (metric === 'TOKENS') return `${units.toLocaleString('en')} tokens`;
  if (metric === 'INPUT_TOKENS') return `${units.toLocaleString('en')} input tokens`;
  if (metric === 'OUTPUT_TOKENS') return `${units.toLocaleString('en')} output tokens`;
  return `${units.toLocaleString('en')} requests`;
}

// ---- credits -------------------------------------------------------------------------------------------------

export interface CreditBuckets {
  included: bigint;
  trial: bigint;
  purchased: bigint;
}

export const totalCredits = (b: CreditBuckets) => b.included + b.trial + b.purchased;

/**
 * Takes `amount` from the buckets in order included → trial → purchased. Never goes below zero: what cannot be
 * covered is returned as `shortfall` (the request was already allowed under its reservation).
 */
export function splitCharge(b: CreditBuckets, amount: bigint) {
  let rest = amount < 0n ? 0n : amount;
  const take = (have: bigint) => {
    const t = have < rest ? have : rest;
    rest -= t;
    return t;
  };
  const included = take(b.included);
  const trial = take(b.trial);
  const purchased = take(b.purchased);
  return {
    taken: { included, trial, purchased },
    after: {
      included: b.included - included,
      trial: b.trial - trial,
      purchased: b.purchased - purchased,
    },
    charged: included + trial + purchased,
    shortfall: rest,
    bucket:
      [included, trial, purchased].filter((x) => x > 0n).length > 1
        ? 'MIXED'
        : purchased > 0n
          ? 'PURCHASED'
          : trial > 0n
            ? 'TRIAL'
            : 'INCLUDED',
  };
}

/** Provider cost plus markup, rounded up to the next nano. */
export function billable(costNanos: bigint, markupBps: number): bigint {
  if (costNanos <= 0n) return 0n;
  const bps = BigInt(Math.max(0, Math.min(100_000, Math.round(markupBps))));
  return (costNanos * (10_000n + bps) + 9_999n) / 10_000n;
}

// ---- customer pricing ----------------------------------------------------------------------------------------

/**
 * How a workspace pays for AI on the platform key:
 * - CREDITS: prepaid (included, trial and purchased credits); refused at zero.
 * - USAGE: postpaid; every request is charged and billed on a usage invoice.
 * - BUDGET: included in the subscription; nothing is charged (limits and budgets still apply).
 * - FREE: nothing is charged.
 */
export const BILLING_MODES = ['CREDITS', 'USAGE', 'BUDGET', 'FREE'] as const;
export type BillingMode = (typeof BILLING_MODES)[number];
export const CHARGED_MODES: BillingMode[] = ['CREDITS', 'USAGE'];

export interface PricingRule {
  /** Percentage markup on provider cost, in basis points. */
  markupBps: number;
  /** Fixed fee per successful request, in nanos. */
  fixedFeeNanos: bigint;
  /** Multiplier per feature or group, in basis points (10 000 = 1×). */
  featureRates: Record<string, number>;
  /** Platform rates, used for features none of `featureRates` covers (a workspace's own rates win). */
  fallbackRates?: Record<string, number>;
}

/** The rate for a feature: the most specific matching key (`ideas.ai_voice` > `ideas` > `*`), else 1×. */
export function featureRateBps(
  rates: Record<string, number>,
  feature: string,
  fallback?: Record<string, number>,
): number {
  if (fallback && !Object.keys(rates).some((k) => ruleMatchesFeature(k, feature)))
    return featureRateBps(fallback, feature);
  let best: string | null = null;
  for (const k of Object.keys(rates)) {
    if (!ruleMatchesFeature(k, feature)) continue;
    if (best === null || ruleSpecificity(k) > ruleSpecificity(best)) best = k;
  }
  const v = best === null ? 10_000 : Number(rates[best]);
  return Number.isFinite(v) && v >= 0 ? Math.round(v) : 10_000;
}

/**
 * The customer charge for one request: (provider cost + markup, rounded up) + fixed fee (successful requests
 * only), times the feature rate, rounded up to the nano. Never negative.
 */
export function customerCharge(
  costNanos: bigint,
  rule: PricingRule,
  feature: string,
  succeeded: boolean,
): { chargeNanos: bigint; rateBps: number; fixedFeeNanos: bigint } {
  const rateBps = featureRateBps(rule.featureRates, feature, rule.fallbackRates);
  const fee = succeeded && rule.fixedFeeNanos > 0n ? rule.fixedFeeNanos : 0n;
  const base = billable(costNanos < 0n ? 0n : costNanos, rule.markupBps) + fee;
  if (base <= 0n || rateBps <= 0) return { chargeNanos: 0n, rateBps, fixedFeeNanos: fee };
  return {
    chargeNanos: (base * BigInt(rateBps) + 9_999n) / 10_000n,
    rateBps,
    fixedFeeNanos: fee,
  };
}

/**
 * Workspace overrides on top of the platform's pricing; unset fields follow the platform. A workspace's own
 * feature rates win over the platform's for every feature they cover, however specific the platform rate is.
 */
export function effectivePricing(
  platform: AiControlConfig,
  ws: {
    markupBps?: number | null;
    fixedFeeNanos?: bigint | null;
    featureRates?: Record<string, number>;
  },
): PricingRule {
  return {
    markupBps: ws.markupBps ?? platform.defaultMarkupBps,
    fixedFeeNanos: ws.fixedFeeNanos ?? usdToNanosExact(platform.fixedFeeUsd),
    featureRates: ws.featureRates || {},
    fallbackRates: platform.featureRates,
  };
}

export function parseRates(raw: unknown): Record<string, number> {
  let v = raw;
  if (typeof raw === 'string') {
    try {
      v = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  const out: Record<string, number> = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out;
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
    const num = Number(n);
    if (POLICY_RULE_PATTERN.test(k) && Number.isFinite(num) && num >= 0 && num <= 1_000_000)
      out[k] = Math.round(num);
  }
  return out;
}

/** Straight-line projection of a month's spend from the days elapsed so far (UTC). */
export function projectMonth(spentSoFar: number, now = new Date()): number {
  const days = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0)).getUTCDate();
  const elapsed =
    (now.getTime() - Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)) / 86_400_000;
  if (elapsed <= 0) return spentSoFar;
  return (spentSoFar / Math.max(elapsed, 1 / 24)) * days;
}

export function monthKey(now = new Date()): string {
  return now.toISOString().slice(0, 7);
}

// ---- money and exchange rates --------------------------------------------------------------------------------

export function nanosToUsdNumber(n: bigint | number | null | undefined): number {
  if (n === null || n === undefined) return 0;
  return Number(n) / NANOS_PER_USD;
}

export function usdToNanosExact(usd: number): bigint {
  if (!Number.isFinite(usd)) return 0n;
  return BigInt(Math.round(usd * NANOS_PER_USD));
}

/** INR for a USD amount at a rate; null when no rate is configured (never a made-up rate). */
export function toInr(usd: number, rate: number | null): number | null {
  if (rate === null || !Number.isFinite(rate) || rate <= 0) return null;
  return Math.round(usd * rate * 10_000) / 10_000;
}

// ---- redaction -----------------------------------------------------------------------------------------------

const REDACTIONS: Array<[RegExp, string]> = [
  [/\b(?:(sk|pk|rk)-[A-Za-z0-9_-]{8,}|gsk_[A-Za-z0-9_-]{8,})\b/g, '[key]'],
  [/\b(?:Bearer|token|apikey|api_key|password|secret)\s*[:=]?\s*\S{6,}/gi, '[secret]'],
  [/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, '[email]'],
  [/(?:\+?\d[\d\s-]{8,}\d)/g, '[number]'],
  [/\b\d{6,}\b/g, '[number]'],
];

/** Removes keys, secrets, e-mail addresses and long numbers (phones, accounts, OTPs), then trims to `max`. */
export function redact(text: string | null | undefined, max = 400): string | null {
  if (!text) return null;
  let out = text;
  for (const [re, rep] of REDACTIONS) out = out.replace(re, rep);
  out = out.replace(/\s+/g, ' ').trim();
  return out.length > max ? `${out.slice(0, max - 1)}…` : out;
}

// ---- control settings ----------------------------------------------------------------------------------------

export interface AiControlConfig {
  /** Markup on provider cost when credits are charged, in basis points (1500 = 15 %). */
  defaultMarkupBps: number;
  /** Fixed fee added to every successful charged request, in USD. */
  fixedFeeUsd: number;
  /** Credit consumption rate per feature or group, in basis points (10 000 = 1×). */
  featureRates: Record<string, number>;
  /**
   * Limit id → workspaces it no longer applies to, because an approved request gave them their own higher
   * limit for the same measure.
   */
  limitExemptions: Record<string, string[]>;
  /** Workspace budget alerts at these percentages of the monthly budget. */
  budgetAlertPercents: number[];
  /** Low-credit warning when the balance falls below this many USD (per workspace, unless it sets its own). */
  lowCreditUsd: number;
  /** Warn when the OpenRouter key's remaining limit falls below this many USD. */
  providerLowCreditUsd: number;
  /** E-mail platform administrators with AI access about key, credit, outage and model alerts. */
  adminAlertEmails: boolean;
  /** Failed platform-key requests in 15 minutes (at least half of them) that raise an outage alert. */
  providerFailureThreshold: number;
  privacy: {
    /** Keep redacted previews of input and output for diagnostics. Off by default. */
    storePreviews: boolean;
    previewChars: number;
    previewRetentionDays: number;
    /** Request log rows older than this are deleted (credit ledger entries keep their own amounts). */
    requestRetentionDays: number;
  };
}

export const DEFAULT_CONTROL_CONFIG: AiControlConfig = {
  defaultMarkupBps: 0,
  fixedFeeUsd: 0,
  featureRates: {},
  limitExemptions: {},
  budgetAlertPercents: [80, 100],
  lowCreditUsd: 1,
  providerLowCreditUsd: 5,
  adminAlertEmails: true,
  providerFailureThreshold: 5,
  privacy: {
    storePreviews: false,
    previewChars: 400,
    previewRetentionDays: 14,
    requestRetentionDays: 400,
  },
};

const clamp = (v: unknown, def: number, min: number, max: number) => {
  const n = Number(v);
  return v === undefined || v === null || !Number.isFinite(n)
    ? def
    : Math.min(max, Math.max(min, n));
};

const UUIDISH = /^[0-9a-f-]{36}$/i;

function normalizeExemptions(raw: unknown): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!UUIDISH.test(k) || !Array.isArray(v)) continue;
    const ids = [
      ...new Set(v.filter((x): x is string => typeof x === 'string' && UUIDISH.test(x))),
    ];
    if (ids.length) out[k] = ids.slice(0, 5_000);
  }
  return out;
}

export function normalizeControlConfig(raw: Record<string, unknown>): AiControlConfig {
  const d = DEFAULT_CONTROL_CONFIG;
  const p = (raw.privacy && typeof raw.privacy === 'object' ? raw.privacy : {}) as Record<
    string,
    unknown
  >;
  const percents = Array.isArray(raw.budgetAlertPercents)
    ? [
        ...new Set(
          raw.budgetAlertPercents
            .map(Number)
            .filter((n) => Number.isInteger(n) && n >= 1 && n <= 100),
        ),
      ]
        .sort((a, b) => a - b)
        .slice(0, 5)
    : d.budgetAlertPercents;
  return {
    defaultMarkupBps: Math.round(clamp(raw.defaultMarkupBps, d.defaultMarkupBps, 0, 100_000)),
    fixedFeeUsd: clamp(raw.fixedFeeUsd, d.fixedFeeUsd, 0, 100),
    featureRates: parseRates(raw.featureRates),
    limitExemptions: normalizeExemptions(raw.limitExemptions),
    budgetAlertPercents: percents,
    lowCreditUsd: clamp(raw.lowCreditUsd, d.lowCreditUsd, 0, 1_000_000),
    providerLowCreditUsd: clamp(raw.providerLowCreditUsd, d.providerLowCreditUsd, 0, 1_000_000),
    adminAlertEmails:
      typeof raw.adminAlertEmails === 'boolean' ? raw.adminAlertEmails : d.adminAlertEmails,
    providerFailureThreshold: Math.round(
      clamp(raw.providerFailureThreshold, d.providerFailureThreshold, 2, 1_000),
    ),
    privacy: {
      storePreviews:
        typeof p.storePreviews === 'boolean' ? p.storePreviews : d.privacy.storePreviews,
      previewChars: Math.round(clamp(p.previewChars, d.privacy.previewChars, 50, 2_000)),
      previewRetentionDays: Math.round(
        clamp(p.previewRetentionDays, d.privacy.previewRetentionDays, 1, 90),
      ),
      requestRetentionDays: Math.round(
        clamp(p.requestRetentionDays, d.privacy.requestRetentionDays, 90, 3_650),
      ),
    },
  };
}

// ---- routing -------------------------------------------------------------------------------------------------

export const ROUTING_PROFILES = ['ECONOMY', 'BALANCED', 'QUALITY'] as const;
export type RoutingProfile = (typeof ROUTING_PROFILES)[number];

export const SELECTION_STRATEGIES = [
  'PRIMARY_WITH_FALLBACK',
  'COST_FIRST',
  'LATENCY_FIRST',
] as const;
export type SelectionStrategy = (typeof SELECTION_STRATEGIES)[number];

export interface FeatureRoute {
  feature: string;
  primaryModel: string | null;
  fallbackModels: string[];
  profile: RoutingProfile;
  /** Candidate ordering strategy across eligible models of the same modality/unit. */
  selectionStrategy: SelectionStrategy;
  /** USD per million tokens; OpenRouter's `max_price` and a filter on the model chain. */
  maxPromptPerMillion: number | null;
  maxOutputPerMillion: number | null;
  maxOutputTokens: number | null;
  providerOnly: string[];
  providerIgnore: string[];
  temperature: number | null;
  reasoningEffort: 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH' | null;
  timeoutMs: number | null;
  maxRetries: number | null;
  /** AUTO, OPENROUTER or GROQ; null follows the platform. */
  routingStrategy: 'AUTO' | 'OPENROUTER' | 'GROQ' | null;
  /** null follows the platform setting. */
  crossProviderFallback: boolean | null;
  /** Optimistic concurrency timestamp (ISO-8601). */
  updatedAt?: string;
}

/** Whether a model's published price stays within the route's ceilings. Unknown prices pass. */
export function withinCeiling(
  route: Pick<FeatureRoute, 'maxPromptPerMillion' | 'maxOutputPerMillion'>,
  promptPerToken: number,
  completionPerToken: number,
): boolean {
  if (
    route.maxPromptPerMillion !== null &&
    promptPerToken * 1e6 > route.maxPromptPerMillion + 1e-12
  )
    return false;
  if (
    route.maxOutputPerMillion !== null &&
    completionPerToken * 1e6 > route.maxOutputPerMillion + 1e-12
  )
    return false;
  return true;
}
