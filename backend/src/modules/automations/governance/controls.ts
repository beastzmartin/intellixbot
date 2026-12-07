/**
 * Automation Studio governance controls (Part 7, DEC-250). Pure: parsing, validation and the merge that gives the
 * effective controls for one workspace. Three layers, most restrictive wins:
 *
 *   GLOBAL row `settings`            Super Admin, every workspace
 *   workspace row `platformSettings` Super Admin, that workspace (availability, caps)
 *   workspace row `settings`         workspace administrators (access, channels, quotas within the caps)
 *
 * Spending limits are not here: they belong to the central spending owner (`wallet_spend_controls`, DEC-252).
 */

export const NOTIFICATION_CHANNELS = [
  'IN_APP',
  'EMAIL',
  'WHATSAPP',
  'MOBILE_PUSH',
  'WEB_PUSH',
] as const;
export const LOW_BALANCE_BEHAVIORS = ['PAUSE', 'BLOCK', 'FALLBACK', 'SKIP'] as const;
export type LowBalanceBehavior = (typeof LOW_BALANCE_BEHAVIORS)[number];

export interface AccessList {
  roleKeys: string[];
  userIds: string[];
  departmentIds: string[];
}

export interface ControlSettings {
  /** Availability. false = no step of this scope runs and nothing can be published. */
  enabled?: boolean;
  /** Capability owner modules allowed (null/absent = all). */
  allowedModules?: string[] | null;
  /** Capability keys that may not be used. */
  blockedCapabilities?: string[];
  maxActiveRules?: number | null;
  minScheduleIntervalMinutes?: number | null;
  maxStepsPerWorkflow?: number | null;
  /** Steps of one workspace running at the same moment (enforced at claim; may overshoot by one claim batch). */
  maxConcurrentSteps?: number | null;
  aiStepsPerDay?: number | null;
  messageStepsPerDay?: number | null;
  allowedChannels?: string[] | null;
  templatesEnabled?: boolean;
  /** GLOBAL only: finished runs older than this are deleted (runs with open or disputed billing never are). */
  runRetentionDays?: number | null;
  /** Workspace only: who may create drafts / publish (absent = anyone with automation.manage). */
  builderAccess?: AccessList | null;
  publishAccess?: AccessList | null;
  /** Workspace only: what a paid step does on low funds when the workflow does not say. */
  lowBalanceBehavior?: LowBalanceBehavior | null;
}

export type ControlLayer = 'GLOBAL' | 'WORKSPACE_PLATFORM' | 'WORKSPACE';

export interface ControlIssue {
  path: string;
  code: string;
  message: string;
}

const LIMITS: Record<string, [number, number]> = {
  maxActiveRules: [0, 10_000],
  minScheduleIntervalMinutes: [1, 60 * 24 * 31],
  maxStepsPerWorkflow: [2, 200],
  maxConcurrentSteps: [1, 1_000],
  aiStepsPerDay: [0, 1_000_000],
  messageStepsPerDay: [0, 1_000_000],
  runRetentionDays: [7, 3_650],
};

const KEY_RE = /^[a-z][a-z0-9_.]{0,99}$/;
const ROLE_RE = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const ONLY_GLOBAL = new Set(['runRetentionDays']);
const ONLY_WORKSPACE = new Set(['builderAccess', 'publishAccess', 'lowBalanceBehavior']);

/** Validates one layer. Unknown keys are refused, not dropped, so a typo never silently loosens a control. */
export function parseControlSettings(
  raw: unknown,
  layer: ControlLayer,
): { settings: ControlSettings; issues: ControlIssue[] } {
  const issues: ControlIssue[] = [];
  const out: ControlSettings = {};
  if (raw === null || raw === undefined) return { settings: out, issues };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      settings: out,
      issues: [{ path: '', code: 'CONTROL_INVALID', message: 'Settings must be an object.' }],
    };
  }
  const bad = (path: string, message: string, code = 'CONTROL_INVALID') =>
    issues.push({ path, code, message });
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (ONLY_GLOBAL.has(k) && layer !== 'GLOBAL') {
      bad(k, 'Only the platform-wide policy can set this.', 'CONTROL_SCOPE');
      continue;
    }
    if (ONLY_WORKSPACE.has(k) && layer !== 'WORKSPACE') {
      bad(k, 'Only workspace administrators set this.', 'CONTROL_SCOPE');
      continue;
    }
    if (k in LIMITS) {
      if (v === null) {
        (out as Record<string, unknown>)[k] = null;
        continue;
      }
      const [min, max] = LIMITS[k];
      if (!Number.isInteger(v) || (v as number) < min || (v as number) > max)
        bad(k, `Use a whole number from ${min} to ${max}, or null for no limit.`);
      else (out as Record<string, unknown>)[k] = v;
      continue;
    }
    switch (k) {
      case 'enabled':
      case 'templatesEnabled':
        if (typeof v !== 'boolean') bad(k, 'Use true or false.');
        else out[k] = v;
        break;
      case 'allowedModules':
      case 'blockedCapabilities': {
        if (v === null && k === 'allowedModules') {
          out.allowedModules = null;
          break;
        }
        if (
          !Array.isArray(v) ||
          v.length > 200 ||
          v.some((x) => typeof x !== 'string' || !KEY_RE.test(x))
        )
          bad(k, 'Use a list of keys.');
        else out[k] = [...new Set(v as string[])].sort();
        break;
      }
      case 'allowedChannels':
        if (v === null) out.allowedChannels = null;
        else if (
          !Array.isArray(v) ||
          v.some((x) => !(NOTIFICATION_CHANNELS as readonly unknown[]).includes(x))
        )
          bad(k, `Use channels from ${NOTIFICATION_CHANNELS.join(', ')}.`);
        else out.allowedChannels = [...new Set(v as string[])].sort();
        break;
      case 'builderAccess':
      case 'publishAccess': {
        if (v === null) {
          out[k] = null;
          break;
        }
        const a = parseAccess(v);
        if (!a) bad(k, 'Use { roleKeys, userIds, departmentIds } lists.');
        else out[k] = a;
        break;
      }
      case 'lowBalanceBehavior':
        if (v === null) out.lowBalanceBehavior = null;
        else if (!(LOW_BALANCE_BEHAVIORS as readonly unknown[]).includes(v))
          bad(k, `Use one of ${LOW_BALANCE_BEHAVIORS.join(', ')}.`);
        else out.lowBalanceBehavior = v as LowBalanceBehavior;
        break;
      default:
        bad(k, 'Unknown control.', 'CONTROL_UNKNOWN');
    }
  }
  return { settings: out, issues };
}

function parseAccess(v: unknown): AccessList | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  const list = (x: unknown, re: RegExp) =>
    x === undefined
      ? []
      : Array.isArray(x) && x.length <= 500 && x.every((i) => typeof i === 'string' && re.test(i))
        ? [...new Set(x as string[])]
        : null;
  const roleKeys = list(o.roleKeys, ROLE_RE);
  const userIds = list(o.userIds, UUID_RE);
  const departmentIds = list(o.departmentIds, UUID_RE);
  if (!roleKeys || !userIds || !departmentIds) return null;
  if (Object.keys(o).some((k) => !['roleKeys', 'userIds', 'departmentIds'].includes(k)))
    return null;
  return { roleKeys, userIds, departmentIds };
}

export interface EffectiveControls {
  enabled: boolean;
  allowedModules: string[] | null;
  blockedCapabilities: string[];
  maxActiveRules: number | null;
  minScheduleIntervalMinutes: number | null;
  maxStepsPerWorkflow: number | null;
  maxConcurrentSteps: number | null;
  aiStepsPerDay: number | null;
  messageStepsPerDay: number | null;
  allowedChannels: string[] | null;
  templatesEnabled: boolean;
  runRetentionDays: number | null;
  builderAccess: AccessList | null;
  publishAccess: AccessList | null;
  lowBalanceBehavior: LowBalanceBehavior | null;
  executionPaused: boolean;
  executionPausedBy: 'PLATFORM' | 'WORKSPACE' | null;
  executionPausedReason: string | null;
  spendPaused: boolean;
  spendPausedReason: string | null;
  /** For each numeric/list control, which layer set the binding value. */
  limitedBy: Record<string, ControlLayer>;
}

const minOf = (vals: Array<[number | null | undefined, ControlLayer]>) => {
  let best: [number, ControlLayer] | null = null;
  for (const [v, layer] of vals)
    if (v !== null && v !== undefined && (!best || v < best[0])) best = [v, layer];
  return best;
};
const intersect = (lists: Array<[string[] | null | undefined, ControlLayer]>) => {
  let cur: string[] | null = null;
  let by: ControlLayer | null = null;
  for (const [l, layer] of lists) {
    if (!l) continue;
    cur = cur ? cur.filter((x) => l.includes(x)) : [...l];
    by = layer;
  }
  return { value: cur, by };
};

export interface ControlRows {
  global: {
    settings: ControlSettings;
    executionPaused: boolean;
    executionPausedReason: string | null;
    spendPaused: boolean;
    spendPausedReason: string | null;
  } | null;
  workspace: {
    settings: ControlSettings;
    platformSettings: ControlSettings;
    executionPaused: boolean;
    executionPausedBy: string | null;
    executionPausedReason: string | null;
  } | null;
}

export function effectiveControls(rows: ControlRows): EffectiveControls {
  const g = rows.global?.settings ?? {};
  const p = rows.workspace?.platformSettings ?? {};
  const w = rows.workspace?.settings ?? {};
  const limitedBy: Record<string, ControlLayer> = {};
  const layers: Array<[ControlSettings, ControlLayer]> = [
    [g, 'GLOBAL'],
    [p, 'WORKSPACE_PLATFORM'],
    [w, 'WORKSPACE'],
  ];
  const num = (k: keyof ControlSettings) => {
    const best = minOf(layers.map(([s, l]) => [s[k] as number | null | undefined, l]));
    if (best) limitedBy[k] = best[1];
    return best ? best[0] : null;
  };
  const list = (k: 'allowedModules' | 'allowedChannels') => {
    const r = intersect(layers.map(([s, l]) => [s[k], l]));
    if (r.by) limitedBy[k] = r.by;
    return r.value;
  };
  const disabledBy = layers.find(([s]) => s.enabled === false);
  if (disabledBy) limitedBy.enabled = disabledBy[1];
  const globalPaused = Boolean(rows.global?.executionPaused);
  const wsPaused = Boolean(rows.workspace?.executionPaused);
  return {
    enabled: !disabledBy,
    allowedModules: list('allowedModules'),
    blockedCapabilities: [...new Set(layers.flatMap(([s]) => s.blockedCapabilities ?? []))].sort(),
    maxActiveRules: num('maxActiveRules'),
    minScheduleIntervalMinutes: (() => {
      // A minimum interval binds at its largest value
      const vals = layers
        .map(([s, l]) => [s.minScheduleIntervalMinutes, l] as const)
        .filter(([v]) => v !== null && v !== undefined) as Array<[number, ControlLayer]>;
      if (!vals.length) return null;
      const best = vals.reduce((a, b) => (b[0] > a[0] ? b : a));
      limitedBy.minScheduleIntervalMinutes = best[1];
      return best[0];
    })(),
    maxStepsPerWorkflow: num('maxStepsPerWorkflow'),
    maxConcurrentSteps: num('maxConcurrentSteps'),
    aiStepsPerDay: num('aiStepsPerDay'),
    messageStepsPerDay: num('messageStepsPerDay'),
    allowedChannels: list('allowedChannels'),
    templatesEnabled:
      g.templatesEnabled !== false && p.templatesEnabled !== false && w.templatesEnabled !== false,
    runRetentionDays: g.runRetentionDays ?? null,
    builderAccess: w.builderAccess ?? null,
    publishAccess: w.publishAccess ?? null,
    lowBalanceBehavior: w.lowBalanceBehavior ?? null,
    executionPaused: globalPaused || wsPaused,
    executionPausedBy: globalPaused
      ? 'PLATFORM'
      : wsPaused
        ? ((rows.workspace?.executionPausedBy as 'PLATFORM' | 'WORKSPACE' | null) ?? 'WORKSPACE')
        : null,
    executionPausedReason: globalPaused
      ? (rows.global?.executionPausedReason ?? null)
      : wsPaused
        ? (rows.workspace?.executionPausedReason ?? null)
        : null,
    spendPaused: Boolean(rows.global?.spendPaused),
    spendPausedReason: rows.global?.spendPaused ? (rows.global.spendPausedReason ?? null) : null,
    limitedBy,
  };
}

/** Whether a person is on an access list. An empty list (all three empty) admits nobody. */
export function onAccessList(
  list: AccessList,
  who: { userId: string; roleKeys: string[]; departmentIds: string[] },
): boolean {
  return (
    list.userIds.includes(who.userId) ||
    who.roleKeys.some((r) => list.roleKeys.includes(r)) ||
    who.departmentIds.some((d) => list.departmentIds.includes(d))
  );
}

/** Capability usable under the effective controls? Returns the refusal code or null. */
export function capabilityRefusal(c: EffectiveControls, d: { key: string }): string | null {
  if (!c.enabled) return 'AUTOMATIONS_DISABLED';
  if (c.blockedCapabilities.includes(d.key)) return 'CAPABILITY_BLOCKED_BY_POLICY';
  // Control flow and core building blocks always stay usable; module policy applies to domain capabilities
  const mod = capabilityModule(d.key);
  if (c.allowedModules && !ALWAYS_ALLOWED_MODULES.includes(mod) && !c.allowedModules.includes(mod))
    return 'MODULE_BLOCKED_BY_POLICY';
  return null;
}

/** Policy module of a capability: the first segment of its key (`tasks.action.x` -> `tasks`). */
export const capabilityModule = (key: string) => key.split('.')[0];
export const ALWAYS_ALLOWED_MODULES = ['core', 'flow', 'automations'];

/** Interval of a recurring schedule in minutes (null for ONCE or calendar schedules longer than a day). */
export function scheduleIntervalMinutes(spec: unknown): number | null {
  if (!spec || typeof spec !== 'object') return null;
  const s = spec as { kind?: string; every?: string; interval?: number };
  if (s.kind !== 'RECURRING' || !Number.isInteger(s.interval)) return null;
  const unit: Record<string, number> = {
    MINUTE: 1,
    HOUR: 60,
    DAY: 1440,
    WEEK: 10080,
    MONTH: 40320,
  };
  return unit[s.every ?? ''] ? unit[s.every as string] * (s.interval as number) : null;
}
