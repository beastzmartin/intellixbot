import { CATALOG_BY_KEY, LIMIT_KEYS, PlanTerms } from '../core/catalog';
import {
  EntitlementSource,
  ItemAnchor,
  ItemSource,
  LIVE_ITEM_STATUSES,
  PAID_OWN_GRACE_MS,
} from './commerce.constants';

/** The base plan as agreed (snapshot), with plan seats bought on top of the included ones. */
export interface BasePlanInput {
  terms: PlanTerms;
  extraSeats: number;
}

/** One module source (a subscription_items row). */
export interface ModuleSourceInput {
  code: string;
  name: string;
  status: string;
  source: ItemSource;
  anchor: ItemAnchor;
  startsAt: Date | null;
  endsAt: Date | null;
  seats: number;
  entitlementKeys: string[];
}

export interface ResolverInput {
  base: BasePlanInput | null;
  modules: ModuleSourceInput[];
  /** Effective commercial status of the subscription (SubscriptionsService.effectiveStatus). */
  subscriptionStatus: string;
  /** `billing.modular.coreKeys`: shared keys every module workspace gets. */
  coreKeys: string[];
  /** `billing.trial.excludedFeatures`, removed during a module trial. */
  trialExcludedKeys: string[];
  /** `billing.trial.memberLimit`, the member cap during a module-only trial. */
  trialMemberLimit: number | null;
  now: Date;
}

export interface SourceRef {
  source: EntitlementSource;
  ref: string;
}

export interface ResolvedEntitlements {
  planCode: string;
  planName: string;
  modules: Set<string>;
  limits: Record<string, number | null>;
  /** Entitlement key -> module codes whose seat unlocks it (only keys no base plan already covers). */
  seatModules: Map<string, string[]>;
  seatNames: Map<string, string>;
  /** Module code -> seats bought. */
  moduleSeats: Map<string, number>;
  /** Every key with the sources that grant it, for explanations and parity reports. */
  sources: Map<string, SourceRef[]>;
  /** Module codes whose own validity ended (kept for history; they grant nothing). */
  lapsedModules: string[];
}

export const MODULAR_PLAN_CODE = 'MODULAR';

/**
 * Whether one module source grants anything at `now`.
 * - Not live (REMOVED) -> no.
 * - Anchor SUBSCRIPTION -> follows the subscription lifecycle (every lifecycle status keeps its modules; access
 *   mode, not module loss, is how expiry shows, exactly as before).
 * - Anchor OWN -> its own window. Open-ended (endsAt null) never lapses by date. Paid sources get a short grace;
 *   trials and complimentary grants end exactly on time, so they are never extended or turned into paid access.
 */
export function isModuleSourceValid(m: ModuleSourceInput, now: Date): boolean {
  if (!(LIVE_ITEM_STATUSES as readonly string[]).includes(m.status)) return false;
  if (m.anchor === 'SUBSCRIPTION') return true;
  if (m.startsAt && m.startsAt > now) return false;
  if (!m.endsAt) return true;
  const grace = m.source === 'PAID_ADDON' || m.source === 'BUNDLE' ? PAID_OWN_GRACE_MS : 0;
  return now.getTime() < m.endsAt.getTime() + grace;
}

const usable = (k: string): boolean => {
  const d = CATALOG_BY_KEY.get(k);
  return Boolean(d && d.kind !== 'LIMIT' && d.available);
};

const add = (sources: Map<string, SourceRef[]>, key: string, ref: SourceRef) => {
  const list = sources.get(key) || [];
  if (!list.some((r) => r.source === ref.source && r.ref === ref.ref)) list.push(ref);
  sources.set(key, list);
};

/**
 * The one effective-entitlement function (DEC-491). Aggregation policy:
 * - Module/feature access: union of every valid source (boolean OR). Overlaps never double count anything.
 * - Seat gating: a key the base plan includes is workspace-wide; a key only modules give needs a seat in one of
 *   them. Each module's seats come from its single item row (no summing across plan, bundle and module).
 * - Limits: the base plan's snapshot limits; module sources set no limits (module-only workspaces stay
 *   unlimited except members during a trial, as before). Member limit = plan included seats + extra plan seats.
 * - Shared core keys come with the first valid module source.
 * Platform overrides, attendance auto-inheritance, flags and personal-workspace stripping are applied by the
 * caller (EntitlementsService) after this, unchanged.
 */
export function resolveEntitlements(input: ResolverInput): ResolvedEntitlements {
  const { base, now } = input;
  const sources = new Map<string, SourceRef[]>();
  const baseKeys = new Set<string>();
  const trial = input.subscriptionStatus === 'TRIAL';

  if (base) {
    for (const k of base.terms.modules) {
      baseKeys.add(k);
      add(sources, k, { source: trial ? 'TRIAL' : 'BASE_PLAN', ref: base.terms.planCode });
    }
  }

  const valid = input.modules.filter((m) => isModuleSourceValid(m, now));
  const lapsed = input.modules
    .filter(
      (m) =>
        (LIVE_ITEM_STATUSES as readonly string[]).includes(m.status) &&
        !isModuleSourceValid(m, now),
    )
    .map((m) => m.code);
  // Module-trial rules (member cap, excluded keys) last until something is paid for: a trial that ended unpaid keeps
  // them instead of lifting the cap (legacy parity; found by the live VALIDATE run on 2026-12-19).
  const moduleTrial =
    !base && valid.length > 0 && (trial || valid.every((m) => m.source === 'TRIAL'));

  const moduleKeys = new Set<string>();
  const seatModules = new Map<string, string[]>();
  const seatNames = new Map<string, string>();
  const moduleSeats = new Map<string, number>();
  for (const m of valid) {
    seatNames.set(m.code, m.name);
    moduleSeats.set(m.code, Math.max(moduleSeats.get(m.code) || 0, m.seats));
    for (const k of m.entitlementKeys) {
      moduleKeys.add(k);
      add(sources, k, { source: m.source, ref: m.code });
      if (!baseKeys.has(k))
        seatModules.set(k, [...new Set([...(seatModules.get(k) || []), m.code])]);
    }
  }
  if (valid.length) {
    for (const k of input.coreKeys) {
      moduleKeys.add(k);
      for (const m of valid) add(sources, k, { source: m.source, ref: m.code });
    }
    // A module-only trial excludes the configured keys; a base plan's own keys are its agreed terms
    if (moduleTrial) input.trialExcludedKeys.forEach((k) => moduleKeys.delete(k));
  }

  const modules = new Set<string>([...baseKeys, ...moduleKeys].filter(usable));
  for (const k of [...seatModules.keys()]) if (!modules.has(k)) seatModules.delete(k);

  let limits: Record<string, number | null>;
  if (base) {
    limits = { ...Object.fromEntries(LIMIT_KEYS.map((k) => [k, null])), ...base.terms.limits };
    if (limits.seats !== null && limits.seats !== undefined)
      limits.seats += Math.max(0, base.extraSeats);
  } else {
    limits = Object.fromEntries(LIMIT_KEYS.map((k) => [k, null]));
    limits.seats = moduleTrial ? input.trialMemberLimit : null;
  }

  const names = valid.map((m) => m.name);
  const planCode = base ? base.terms.planCode : MODULAR_PLAN_CODE;
  const planName = base
    ? names.length
      ? `${base.terms.planName} + ${names.join(' + ')}`
      : base.terms.planName
    : names.length
      ? names.join(' + ')
      : 'No modules';

  return {
    planCode,
    planName,
    modules,
    limits,
    seatModules,
    seatNames,
    moduleSeats,
    sources,
    lapsedModules: lapsed,
  };
}

/** Terms snapshot of a resolution, written to `workspace_subscriptions.terms` so older readers stay correct. */
export function mirrorTerms(
  r: ResolvedEntitlements,
  base: BasePlanInput | null,
  currency: string,
): PlanTerms {
  return {
    planCode: r.planCode,
    planName: r.planName,
    currency: base?.terms.currency || currency,
    pricingModel: base?.terms.pricingModel || 'PER_SEAT',
    prices: base?.terms.prices || { MONTHLY: null, QUARTERLY: null, YEARLY: null },
    seatPrices: base?.terms.seatPrices || { MONTHLY: null, QUARTERLY: null, YEARLY: null },
    includedSeats: base?.terms.includedSeats ?? 0,
    maxSeats: base?.terms.maxSeats ?? null,
    supportLevel: base?.terms.supportLevel || 'STANDARD',
    modules: [...r.modules],
    // Plan seats are mirrored without the extra seats; `seats` on the row carries those (legacy contract)
    limits: { ...r.limits, seats: base ? (base.terms.limits.seats ?? null) : r.limits.seats },
  };
}
