/**
 * Quick Rule definition (DEC-301): one trigger, optional conditions, ordered actions, a few safe settings.
 * Pure functions only (validation, condition evaluation, templating, the plain-language summary) so the API, the
 * runtime and the test runner all use the same logic.
 */
import {
  ACTIONS,
  CHANGED_OPERATOR,
  FieldDef,
  OPERATORS_BY_TYPE,
  OPERATOR_LABELS,
  RECIPIENT_OPTIONS,
  TriggerDef,
  actionByKey,
  triggerByKey,
} from './catalog';
import { Schedule, describeSchedule, scheduleIssues } from './schedule';

export interface ConditionLeaf {
  id: string;
  field: string;
  operator: string;
  value?: unknown;
}
export interface ConditionGroup {
  id: string;
  match: 'ALL' | 'ANY';
  items: ConditionLeaf[];
}
export type ConditionItem = ConditionLeaf | ConditionGroup;
export interface RuleAction {
  id: string;
  key: string;
  config: Record<string, unknown>;
}
/** A field an incoming webhook must or may send (Part 2). Becomes the variable `webhook.<name>`. */
export interface WebhookField {
  name: string;
  label: string;
  type: 'text' | 'number' | 'boolean' | 'date';
  required: boolean;
}

export interface RuleSettings {
  /** STOP: a failed action ends the run. CONTINUE: later actions still run. */
  onFailure: 'STOP' | 'CONTINUE';
  /** Extra attempts for a failed action whose error is temporary (0–5) */
  maxRetries: number;
  /** Start the actions this many minutes after the trigger (0 = immediately) */
  delayMinutes: number;
  /** Do not run again for the same task, idea or approval within this many minutes */
  cooldownMinutes: number;
  maxRunsPerHour: number | null;
  maxRunsPerDay: number | null;
  /** After this moment the rule stops running (it is not deleted) */
  expiresAt: string | null;
}
export interface RuleDefinition {
  trigger: {
    key: string;
    config?: { schedule?: Schedule; dueSoonHours?: number; webhookFields?: WebhookField[] };
  };
  conditions: { match: 'ALL' | 'ANY'; items: ConditionItem[] };
  actions: RuleAction[];
  settings: RuleSettings;
}

export const DEFAULT_SETTINGS: RuleSettings = {
  onFailure: 'STOP',
  maxRetries: 2,
  delayMinutes: 0,
  cooldownMinutes: 0,
  maxRunsPerHour: null,
  maxRunsPerDay: 500,
  expiresAt: null,
};
export const LIMITS = {
  maxActions: 10,
  maxConditions: 20,
  maxChainDepth: 3,
  maxWaitMinutes: 60 * 24 * 30,
  maxText: 4000,
};

export function emptyDefinition(): RuleDefinition {
  return {
    trigger: { key: '' },
    conditions: { match: 'ALL', items: [] },
    actions: [],
    settings: { ...DEFAULT_SETTINGS },
  };
}

const isGroup = (c: ConditionItem): c is ConditionGroup =>
  Array.isArray((c as ConditionGroup).items);
const isObj = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === 'object' && !Array.isArray(v);

/** Normalises untrusted input into a definition shape. Unknown keys are dropped; nothing else is guessed. */
export function normalizeDefinition(raw: unknown): RuleDefinition {
  const d = isObj(raw) ? raw : {};
  const trig = isObj(d.trigger) ? d.trigger : {};
  const cond = isObj(d.conditions) ? d.conditions : {};
  const leaf = (x: unknown): ConditionLeaf | null =>
    isObj(x) && typeof x.field === 'string' && typeof x.operator === 'string'
      ? {
          id: String(x.id || ''),
          field: x.field,
          operator: x.operator,
          ...(x.value !== undefined ? { value: x.value } : {}),
        }
      : null;
  const items: ConditionItem[] = [];
  for (const x of Array.isArray(cond.items) ? cond.items : []) {
    if (isObj(x) && Array.isArray(x.items)) {
      items.push({
        id: String(x.id || ''),
        match: x.match === 'ANY' ? 'ANY' : 'ALL',
        items: x.items.map(leaf).filter(Boolean) as ConditionLeaf[],
      });
    } else {
      const l = leaf(x);
      if (l) items.push(l);
    }
  }
  const s = isObj(d.settings) ? d.settings : {};
  const num = (v: unknown, dflt: number | null) =>
    typeof v === 'number' && Number.isFinite(v) ? v : dflt;
  const tcfg = isObj(trig.config) ? trig.config : {};
  return {
    trigger: {
      key: typeof trig.key === 'string' ? trig.key : '',
      config: {
        ...(isObj(tcfg.schedule) ? { schedule: tcfg.schedule as unknown as Schedule } : {}),
        ...(typeof tcfg.dueSoonHours === 'number' ? { dueSoonHours: tcfg.dueSoonHours } : {}),
        ...(Array.isArray(tcfg.webhookFields)
          ? {
              webhookFields: tcfg.webhookFields
                .filter(isObj)
                .slice(0, 30)
                .map((f) => ({
                  name: String(f.name || ''),
                  label: String(f.label || f.name || ''),
                  type: (['number', 'boolean', 'date'].includes(String(f.type))
                    ? f.type
                    : 'text') as WebhookField['type'],
                  required: f.required === true,
                })),
            }
          : {}),
      },
    },
    conditions: { match: cond.match === 'ANY' ? 'ANY' : 'ALL', items },
    actions: (Array.isArray(d.actions) ? d.actions : []).filter(isObj).map((a) => ({
      id: String(a.id || ''),
      key: String(a.key || ''),
      config: isObj(a.config) ? a.config : {},
    })),
    settings: {
      onFailure: s.onFailure === 'CONTINUE' ? 'CONTINUE' : 'STOP',
      maxRetries: num(s.maxRetries, DEFAULT_SETTINGS.maxRetries) as number,
      delayMinutes: num(s.delayMinutes, 0) as number,
      cooldownMinutes: num(s.cooldownMinutes, 0) as number,
      maxRunsPerHour: num(s.maxRunsPerHour, null),
      maxRunsPerDay: num(s.maxRunsPerDay, DEFAULT_SETTINGS.maxRunsPerDay),
      expiresAt: typeof s.expiresAt === 'string' && s.expiresAt ? s.expiresAt : null,
    },
  };
}

/** Extra template-only variables (names, links) the runtime fills next to the condition fields. */
const DISPLAY_VARS: Record<string, FieldDef[]> = {
  task: [
    { key: 'task.creatorName', label: 'Creator name', type: 'text' },
    { key: 'task.assigneeNames', label: 'Assignee names', type: 'text' },
    { key: 'task.departmentName', label: 'Department name', type: 'text' },
    { key: 'task.projectName', label: 'Project name', type: 'text' },
    { key: 'task.url', label: 'Task link', type: 'text' },
  ],
  idea: [
    { key: 'idea.authorName', label: 'Author name', type: 'text' },
    { key: 'idea.url', label: 'Idea link', type: 'text' },
  ],
  approval: [
    { key: 'approval.requesterName', label: 'Requester name', type: 'text' },
    { key: 'approval.url', label: 'Approval link', type: 'text' },
  ],
  none: [],
};
const COMMON_VARS: FieldDef[] = [
  { key: 'rule.name', label: 'Rule name', type: 'text' },
  { key: 'time.now', label: 'Current date and time', type: 'date' },
];

/** Variables usable in action `index` (trigger variables plus outputs of earlier actions). */
export function variablesFor(def: RuleDefinition, index: number): FieldDef[] {
  const trig = effectiveTrigger(def);
  const out: FieldDef[] = [
    ...(trig?.fields || []),
    ...(trig ? DISPLAY_VARS[trig.resourceType] : []),
    ...COMMON_VARS,
  ];
  def.actions.slice(0, index).forEach((a, i) => {
    for (const o of actionByKey.get(a.key)?.outputs || []) {
      out.push({ ...o, key: `steps.${a.id}.${o.key}`, label: `Step ${i + 1}: ${o.label}` });
    }
  });
  return out;
}

export const TEMPLATE_VAR = /\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g;

export interface Issue {
  path: string;
  message: string;
  severity: 'ERROR' | 'WARNING';
}

/** The rule's trigger with fields it declares itself (incoming webhook fields). */
export function effectiveTrigger(def: RuleDefinition): TriggerDef | undefined {
  const t = triggerByKey.get(def.trigger.key);
  if (!t || t.config !== 'WEBHOOK') return t;
  const extra: FieldDef[] = (def.trigger.config?.webhookFields || []).map((f) => ({
    key: `webhook.${f.name}`,
    label: f.label || f.name,
    type: f.type === 'boolean' ? 'boolean' : f.type,
  }));
  return { ...t, fields: [...t.fields, ...extra] };
}

const WEBHOOK_NAME = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const RESERVED_HEADERS = new Set([
  'authorization',
  'cookie',
  'host',
  'content-length',
  'proxy-authorization',
  'x-forwarded-for',
  'x-real-ip',
  'connection',
  'transfer-encoding',
]);
const MESSAGE_ACTIONS = new Set(['notify.in_app', 'notify.email', 'notify.whatsapp']);
const RECIPIENT_FITS: Record<string, string> = {
  TASK_ASSIGNEES: 'task',
  TASK_CREATOR: 'task',
  DEPARTMENT_MANAGER: 'task',
  PROJECT_MANAGER: 'task',
  IDEA_AUTHOR: 'idea',
  APPROVAL_REQUESTER: 'approval',
  APPROVERS: 'approval',
};

function fieldFor(trig: TriggerDef | undefined, key: string): FieldDef | undefined {
  return trig?.fields.find((f) => f.key === key);
}

function leafIssues(trig: TriggerDef | undefined, c: ConditionLeaf, path: string): Issue[] {
  const out: Issue[] = [];
  const f = fieldFor(trig, c.field);
  if (!f)
    return [
      {
        path,
        severity: 'ERROR',
        message: `"${c.field}" is not available for this trigger. Change or remove this condition.`,
      },
    ];
  const allowed = [
    ...OPERATORS_BY_TYPE[f.type],
    ...(f.changeTracked && trig?.source === 'EVENT' ? [CHANGED_OPERATOR] : []),
  ];
  if (!allowed.includes(c.operator))
    out.push({
      path,
      severity: 'ERROR',
      message: `"${OPERATOR_LABELS[c.operator] || c.operator}" does not work with ${f.label}.`,
    });
  const noValue = ['IS_EMPTY', 'IS_NOT_EMPTY', 'HAS_CHANGED', 'IS_TRUE', 'IS_FALSE'].includes(
    c.operator,
  );
  if (!noValue) {
    const v = c.value;
    const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
    if (empty) out.push({ path, severity: 'ERROR', message: `Give a value for ${f.label}.` });
    else if (c.operator === 'BETWEEN' && !(Array.isArray(v) && v.length === 2))
      out.push({ path, severity: 'ERROR', message: 'Give both ends of the range.' });
    else if (['ANY_OF', 'NONE_OF'].includes(c.operator) && !Array.isArray(v))
      out.push({ path, severity: 'ERROR', message: 'Choose one or more values.' });
    else if (
      ['WITHIN_NEXT_DAYS', 'WITHIN_LAST_DAYS'].includes(c.operator) &&
      !(typeof v === 'number' && v > 0)
    )
      out.push({ path, severity: 'ERROR', message: 'Give a number of days.' });
    else if (f.type === 'number' && c.operator !== 'BETWEEN' && typeof v !== 'number')
      out.push({ path, severity: 'ERROR', message: `${f.label} needs a number.` });
  }
  return out;
}

/**
 * Validation used before saving (warnings only) and before publishing (any ERROR blocks). `available` lets the
 * caller apply run-time facts (entitlements); the catalog's own availability is always checked here.
 */
export function validateDefinition(def: RuleDefinition): Issue[] {
  const out: Issue[] = [];
  const trig = effectiveTrigger(def);
  if (!def.trigger.key)
    out.push({ path: 'trigger', severity: 'ERROR', message: 'Choose what starts the rule.' });
  else if (!trig)
    out.push({ path: 'trigger', severity: 'ERROR', message: 'This trigger does not exist.' });
  else if (trig.availability.state !== 'AVAILABLE')
    out.push({
      path: 'trigger',
      severity: 'ERROR',
      message: `${trig.label} is not available: ${trig.availability.reason}`,
    });
  if (trig?.config === 'SCHEDULE') {
    for (const m of scheduleIssues(def.trigger.config?.schedule))
      out.push({ path: 'trigger.schedule', severity: 'ERROR', message: m });
  }
  if (trig?.config === 'WEBHOOK') {
    const fields = def.trigger.config?.webhookFields || [];
    const seen = new Set<string>();
    fields.forEach((f, i) => {
      if (!WEBHOOK_NAME.test(f.name))
        out.push({
          path: `trigger.webhookFields.${i}`,
          severity: 'ERROR',
          message: 'Field names start with a letter and use letters, numbers and _ (max 40).',
        });
      if (seen.has(f.name))
        out.push({
          path: `trigger.webhookFields.${i}`,
          severity: 'ERROR',
          message: `"${f.name}" is listed twice.`,
        });
      seen.add(f.name);
    });
  }
  if (trig?.config === 'DUE_SOON') {
    const h = def.trigger.config?.dueSoonHours;
    if (!(typeof h === 'number' && h >= 1 && h <= 24 * 14))
      out.push({
        path: 'trigger.dueSoonHours',
        severity: 'ERROR',
        message: 'Choose how many hours before the due date (1 to 336).',
      });
  }

  let leaves = 0;
  def.conditions.items.forEach((c, i) => {
    if (isGroup(c)) {
      if (!c.items.length)
        out.push({
          path: `conditions.${i}`,
          severity: 'ERROR',
          message: 'This group has no conditions.',
        });
      c.items.forEach((l, j) => {
        leaves++;
        out.push(...leafIssues(trig, l, `conditions.${i}.${j}`));
      });
    } else {
      leaves++;
      out.push(...leafIssues(trig, c, `conditions.${i}`));
    }
  });
  if (leaves > LIMITS.maxConditions)
    out.push({
      path: 'conditions',
      severity: 'ERROR',
      message: `Use at most ${LIMITS.maxConditions} conditions.`,
    });

  if (!def.actions.length)
    out.push({ path: 'actions', severity: 'ERROR', message: 'Add at least one action.' });
  if (def.actions.length > LIMITS.maxActions)
    out.push({
      path: 'actions',
      severity: 'ERROR',
      message: `Use at most ${LIMITS.maxActions} actions.`,
    });
  const ids = new Set<string>();
  def.actions.forEach((a, i) => {
    const path = `actions.${i}`;
    if (!a.id || ids.has(a.id))
      out.push({ path, severity: 'ERROR', message: 'Each action needs its own id.' });
    ids.add(a.id);
    const ad = actionByKey.get(a.key);
    if (!ad)
      return void out.push({ path, severity: 'ERROR', message: 'This action does not exist.' });
    if (ad.availability.state !== 'AVAILABLE')
      return void out.push({
        path,
        severity: 'ERROR',
        message: `${ad.label} is not available: ${ad.availability.reason}`,
      });
    if (ad.needsTask && trig && trig.resourceType !== 'task')
      out.push({ path, severity: 'ERROR', message: `${ad.label} needs a task trigger.` });
    if (ad.needsIdea && trig && trig.resourceType !== 'idea')
      out.push({ path, severity: 'ERROR', message: `${ad.label} needs an idea trigger.` });
    const vars = new Set(variablesFor(def, i).map((v) => v.key));
    for (const p of ad.params) {
      const v = a.config[p.key];
      const empty =
        v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
      if (p.required && empty)
        out.push({
          path: `${path}.${p.key}`,
          severity: 'ERROR',
          message: `${p.label} is required.`,
        });
      if (typeof v === 'string' && v.length > LIMITS.maxText)
        out.push({
          path: `${path}.${p.key}`,
          severity: 'ERROR',
          message: `${p.label} is too long.`,
        });
      if (typeof v === 'string' && p.templated) {
        for (const m of v.matchAll(TEMPLATE_VAR)) {
          if (!vars.has(m[1]))
            out.push({
              path: `${path}.${p.key}`,
              severity: 'ERROR',
              message: `{{${m[1]}}} is not available here.`,
            });
        }
      }
      if (p.type === 'number' && !empty && typeof v !== 'number')
        out.push({
          path: `${path}.${p.key}`,
          severity: 'ERROR',
          message: `${p.label} needs a number.`,
        });
    }
    if (a.key === 'flow.wait') {
      const m = a.config.minutes;
      if (!(typeof m === 'number' && m >= 1 && m <= LIMITS.maxWaitMinutes))
        out.push({
          path: `${path}.minutes`,
          severity: 'ERROR',
          message: 'Wait between 1 minute and 30 days.',
        });
    }
    if (MESSAGE_ACTIONS.has(a.key)) {
      const r = a.config.recipient;
      if (r === 'USERS' && !(Array.isArray(a.config.userIds) && a.config.userIds.length))
        out.push({
          path: `${path}.userIds`,
          severity: 'ERROR',
          message: 'Choose who receives it.',
        });
      if (r === 'TEAM' && !(typeof a.config.teamId === 'string' && a.config.teamId))
        out.push({ path: `${path}.teamId`, severity: 'ERROR', message: 'Choose the team.' });
      if (
        typeof r === 'string' &&
        RECIPIENT_FITS[r] &&
        trig &&
        trig.resourceType !== RECIPIENT_FITS[r]
      )
        out.push({
          path: `${path}.recipient`,
          severity: 'ERROR',
          message: 'These recipients do not exist for this trigger.',
        });
    }
    if (a.key === 'notify.in_app' && a.config.channels !== undefined) {
      const ch = a.config.channels;
      if (!Array.isArray(ch) || ch.some((c) => !['IN_APP', 'PUSH'].includes(String(c))))
        out.push({
          path: `${path}.channels`,
          severity: 'ERROR',
          message: 'Choose in-app and, optionally, push.',
        });
    }
    if (a.key === 'notify.whatsapp') {
      const t = a.config.template as { name?: unknown; language?: unknown } | undefined;
      if (!t || typeof t.name !== 'string' || typeof t.language !== 'string')
        out.push({
          path: `${path}.template`,
          severity: 'ERROR',
          message: 'Choose an approved template.',
        });
      const params = Array.isArray(a.config.params)
        ? (a.config.params as Array<Record<string, unknown>>)
        : [];
      params.forEach((pv, k) => {
        if (pv?.source === 'var' && typeof pv.value === 'string' && !vars.has(pv.value))
          out.push({
            path: `${path}.params`,
            severity: 'ERROR',
            message: `Template value ${k + 1}: {{${pv.value}}} is not available here.`,
          });
        if (pv?.source !== 'var' && !(typeof pv?.value === 'string' && pv.value.trim()))
          out.push({
            path: `${path}.params`,
            severity: 'ERROR',
            message: `Template value ${k + 1} is empty.`,
          });
      });
    }
    if (a.key === 'webhook.send') {
      const url = String(a.config.url || '');
      let ok = false;
      try {
        ok = new URL(url).protocol === 'https:';
      } catch {
        ok = false;
      }
      if (!ok)
        out.push({
          path: `${path}.url`,
          severity: 'ERROR',
          message: 'Use a full https:// address.',
        });
      if (!['POST', 'PUT', 'PATCH', 'GET'].includes(String(a.config.method)))
        out.push({
          path: `${path}.method`,
          severity: 'ERROR',
          message: 'Choose POST, PUT, PATCH or GET.',
        });
      const headers =
        a.config.headers && typeof a.config.headers === 'object'
          ? (a.config.headers as Record<string, unknown>)
          : {};
      for (const h of Object.keys(headers)) {
        if (RESERVED_HEADERS.has(h.toLowerCase()) || !/^[A-Za-z0-9-]{1,64}$/.test(h))
          out.push({
            path: `${path}.headers`,
            severity: 'ERROR',
            message: `Header "${h}" cannot be set here${RESERVED_HEADERS.has(h.toLowerCase()) ? '; use a credential' : ''}.`,
          });
      }
      if (typeof a.config.body === 'string' && a.config.body.trim()) {
        try {
          JSON.parse(a.config.body.replace(TEMPLATE_VAR, '"x"'));
        } catch {
          out.push({
            path: `${path}.body`,
            severity: 'ERROR',
            message:
              'The body is not valid JSON (put each {{value}} where a JSON value goes, without quotes).',
          });
        }
      }
    }
    if (a.key === 'flow.stop' && i !== def.actions.length - 1)
      out.push({ path, severity: 'WARNING', message: 'Actions after Stop never run.' });
  });

  const s = def.settings;
  if (!Number.isInteger(s.maxRetries) || s.maxRetries < 0 || s.maxRetries > 5)
    out.push({ path: 'settings.maxRetries', severity: 'ERROR', message: 'Retries are 0 to 5.' });
  if (s.delayMinutes < 0 || s.delayMinutes > LIMITS.maxWaitMinutes)
    out.push({
      path: 'settings.delayMinutes',
      severity: 'ERROR',
      message: 'Delay is 0 minutes to 30 days.',
    });
  if (s.cooldownMinutes < 0 || s.cooldownMinutes > 60 * 24 * 30)
    out.push({
      path: 'settings.cooldownMinutes',
      severity: 'ERROR',
      message: 'Cooldown is 0 minutes to 30 days.',
    });
  for (const k of ['maxRunsPerHour', 'maxRunsPerDay'] as const) {
    const v = s[k];
    if (v !== null && !(Number.isInteger(v) && v >= 1 && v <= 100_000))
      out.push({
        path: `settings.${k}`,
        severity: 'ERROR',
        message: 'Use a whole number from 1, or leave it empty.',
      });
  }
  if (s.expiresAt && Number.isNaN(Date.parse(s.expiresAt)))
    out.push({
      path: 'settings.expiresAt',
      severity: 'ERROR',
      message: 'Choose a valid end date.',
    });
  if (s.cooldownMinutes > 0 && trig?.resourceType === 'none')
    out.push({
      path: 'settings.cooldownMinutes',
      severity: 'WARNING',
      message: 'Cooldown applies to a task, idea or approval; schedules ignore it.',
    });
  return out;
}

/** Conditions that no longer fit a newly chosen trigger. The editor warns and keeps them; publishing is blocked. */
export function incompatibleConditions(def: RuleDefinition, triggerKey: string): string[] {
  const trig = triggerByKey.get(triggerKey);
  const ids: string[] = [];
  for (const c of def.conditions.items) {
    const leaves = isGroup(c) ? c.items : [c];
    if (leaves.some((l) => !fieldFor(trig, l.field))) ids.push(c.id);
  }
  return ids;
}

// ------------------------------------------------------------------------------------------------ evaluation

export type Vars = Record<string, unknown>;
export interface ConditionResult {
  id: string;
  passed: boolean;
  /** Plain explanation, e.g. "Priority was Medium; the rule needs High." */
  reason: string;
}

const lower = (v: unknown) => String(v ?? '').toLowerCase();
const isEmptyVal = (v: unknown) =>
  v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
const asTime = (v: unknown): number | null => {
  if (v instanceof Date) return v.getTime();
  if (typeof v === 'string' || typeof v === 'number') {
    if (v === 'TODAY' || v === 'NOW') return Date.now();
    const t = new Date(v).getTime();
    return Number.isNaN(t) ? null : t;
  }
  return null;
};
const show = (f: FieldDef | undefined, v: unknown): string => {
  if (f?.type === 'boolean') return v === true ? 'yes' : 'no';
  if (isEmptyVal(v)) return 'empty';
  if (Array.isArray(v)) return v.map((x) => show(f, x)).join(', ');
  const opt = f?.options?.find((o) => o.value === v);
  if (opt) return opt.label;
  if (f?.type === 'date') {
    const t = asTime(v);
    return t === null ? String(v) : new Date(t).toISOString().slice(0, 10);
  }
  return String(v);
};

function evaluateLeaf(
  trig: TriggerDef | undefined,
  c: ConditionLeaf,
  vars: Vars,
  changed: Set<string>,
  now: number,
): ConditionResult {
  const f = fieldFor(trig, c.field);
  const label = f?.label || c.field;
  if (!f) return { id: c.id, passed: false, reason: `${label} is not available for this trigger.` };
  const actual = vars[c.field];
  const want = c.value;
  let passed = false;
  switch (c.operator) {
    case 'EQUALS':
      passed = lower(actual) === lower(want);
      break;
    case 'NOT_EQUALS':
      passed = lower(actual) !== lower(want);
      break;
    case 'CONTAINS':
      passed = Array.isArray(actual)
        ? actual.map(lower).includes(lower(want))
        : lower(actual).includes(lower(want));
      break;
    case 'NOT_CONTAINS':
      passed = Array.isArray(actual)
        ? !actual.map(lower).includes(lower(want))
        : !lower(actual).includes(lower(want));
      break;
    case 'STARTS_WITH':
      passed = lower(actual).startsWith(lower(want));
      break;
    case 'ENDS_WITH':
      passed = lower(actual).endsWith(lower(want));
      break;
    case 'GREATER_THAN':
      passed = Number(actual) > Number(want);
      break;
    case 'LESS_THAN':
      passed = Number(actual) < Number(want);
      break;
    case 'IS_EMPTY':
      passed = isEmptyVal(actual);
      break;
    case 'IS_NOT_EMPTY':
      passed = !isEmptyVal(actual);
      break;
    case 'ANY_OF':
      passed = Array.isArray(want) && want.map(lower).includes(lower(actual));
      break;
    case 'NONE_OF':
      passed = Array.isArray(want) && !want.map(lower).includes(lower(actual));
      break;
    case 'IS_TRUE':
      passed = actual === true;
      break;
    case 'IS_FALSE':
      passed = actual !== true;
      break;
    case 'HAS_CHANGED':
      passed = changed.has(c.field);
      break;
    case 'BEFORE': {
      const a = asTime(actual),
        w = asTime(want);
      passed = a !== null && w !== null && a < w;
      break;
    }
    case 'AFTER': {
      const a = asTime(actual),
        w = asTime(want);
      passed = a !== null && w !== null && a > w;
      break;
    }
    case 'BETWEEN': {
      const [lo, hi] = Array.isArray(want) ? want : [];
      if (f.type === 'date') {
        const a = asTime(actual),
          l = asTime(lo),
          h = asTime(hi);
        passed = a !== null && l !== null && h !== null && a >= l && a <= h;
      } else passed = Number(actual) >= Number(lo) && Number(actual) <= Number(hi);
      break;
    }
    case 'WITHIN_NEXT_DAYS': {
      const a = asTime(actual);
      passed = a !== null && a >= now && a <= now + Number(want) * 86_400_000;
      break;
    }
    case 'WITHIN_LAST_DAYS': {
      const a = asTime(actual);
      passed = a !== null && a <= now && a >= now - Number(want) * 86_400_000;
      break;
    }
    default:
      passed = false;
  }
  const op = OPERATOR_LABELS[c.operator] || c.operator;
  const wanted = ['IS_EMPTY', 'IS_NOT_EMPTY', 'HAS_CHANGED', 'IS_TRUE', 'IS_FALSE'].includes(
    c.operator,
  )
    ? `${label} ${op}`
    : `${label} ${op} ${show(f, want)}${c.operator.startsWith('WITHIN') ? ' days' : ''}`;
  if (f.type === 'boolean') {
    const wantYes = c.operator === 'IS_TRUE';
    return {
      id: c.id,
      passed,
      reason: passed
        ? `${label}: ${show(f, actual)}.`
        : `${label} was ${show(f, actual)}, but the rule requires ${wantYes ? 'yes' : 'no'}.`,
    };
  }
  const reason =
    c.operator === 'HAS_CHANGED'
      ? passed
        ? `${label} changed.`
        : `${label} did not change.`
      : passed
        ? `${wanted}: yes (${show(f, actual)}).`
        : `${label} was ${show(f, actual)}, but the rule requires ${requirement(f, c.operator, want)}.`;
  return { id: c.id, passed, reason };
}

/** What a failed condition wanted, phrased to follow "the rule requires …". */
function requirement(f: FieldDef | undefined, op: string, want: unknown): string {
  const list = (v: unknown) =>
    Array.isArray(v) ? v.map((x) => show(f, x)).join(' or ') : show(f, v);
  if (op === 'EQUALS') return show(f, want);
  if (op === 'ANY_OF') return list(want);
  if (op === 'NOT_EQUALS' || op === 'NONE_OF') return `not ${list(want)}`;
  const label = (OPERATOR_LABELS[op] || op).replace(/^is /, '');
  if (op === 'BETWEEN' && Array.isArray(want))
    return `between ${show(f, want[0])} and ${show(f, want[1])}`;
  if (op.startsWith('WITHIN')) return `${label} ${show(f, want)} days`;
  return `${label} ${show(f, want)}`;
}

export function evaluateConditions(
  def: RuleDefinition,
  vars: Vars,
  changed: Set<string>,
  now = Date.now(),
): { passed: boolean; results: ConditionResult[] } {
  const trig = effectiveTrigger(def);
  const results: ConditionResult[] = [];
  const top = def.conditions.items.map((c) => {
    if (!isGroup(c)) {
      const r = evaluateLeaf(trig, c, vars, changed, now);
      results.push(r);
      return r.passed;
    }
    const inner = c.items.map((l) => evaluateLeaf(trig, l, vars, changed, now));
    results.push(...inner);
    const ok = c.match === 'ANY' ? inner.some((r) => r.passed) : inner.every((r) => r.passed);
    results.push({
      id: c.id,
      passed: ok,
      reason: ok
        ? 'Group matched.'
        : `Group did not match (${c.match === 'ANY' ? 'none' : 'not all'} of its conditions passed).`,
    });
    return ok;
  });
  const passed =
    !top.length || (def.conditions.match === 'ANY' ? top.some(Boolean) : top.every(Boolean));
  return { passed, results };
}

/** Replaces {{variables}}. Missing values become empty text; the caller decides whether that is acceptable. */
export function renderTemplate(text: string, vars: Vars): string {
  return text.replace(TEMPLATE_VAR, (_m, key: string) => {
    const v = vars[key];
    if (v === undefined || v === null) return '';
    if (Array.isArray(v)) return v.join(', ');
    if (v instanceof Date) return v.toISOString();
    return String(v);
  });
}

// ------------------------------------------------------------------------------------------------ summary

const conditionText = (trig: TriggerDef | undefined, c: ConditionLeaf): string => {
  const f = fieldFor(trig, c.field);
  const label = (f?.label || c.field).toLowerCase();
  const op = OPERATOR_LABELS[c.operator] || c.operator.toLowerCase();
  if (f?.type === 'boolean' && /^is /.test(label))
    return c.operator === 'IS_TRUE' ? `it ${label}` : `it ${label.replace(/^is /, 'is not ')}`;
  if ((c.operator === 'ANY_OF' || c.operator === 'NONE_OF') && Array.isArray(c.value)) {
    return `${label} ${c.operator === 'ANY_OF' ? 'is' : 'is not'} ${c.value.map((v) => show(f, v)).join(' or ')}`;
  }
  if (['IS_EMPTY', 'IS_NOT_EMPTY', 'HAS_CHANGED', 'IS_TRUE', 'IS_FALSE'].includes(c.operator))
    return `${label} ${op}`;
  return `${label} ${op} ${show(f, c.value)}${c.operator.startsWith('WITHIN') ? ' days' : ''}`;
};

/** Plain-language summary: "When a task is created and priority is High, change status and send an in-app notification." */
export function summarize(def: RuleDefinition): string {
  const trig = effectiveTrigger(def);
  if (!trig) return 'Choose what starts the rule.';
  let when = `When ${trig.phrase || trig.label.toLowerCase()}`;
  if (
    trig.key === 'schedule' &&
    def.trigger.config?.schedule &&
    !scheduleIssues(def.trigger.config.schedule).length
  )
    when = `Run ${describeSchedule(def.trigger.config.schedule)}`;
  if (trig.key === 'task.due_soon' && def.trigger.config?.dueSoonHours)
    when = `When a task is due within ${def.trigger.config.dueSoonHours} hours`;
  const parts = def.conditions.items.map((c) =>
    isGroup(c)
      ? `(${c.items.map((l) => conditionText(trig, l)).join(c.match === 'ANY' ? ' or ' : ' and ')})`
      : conditionText(trig, c),
  );
  const cond = parts.length
    ? ` and ${parts.join(def.conditions.match === 'ANY' ? ' or ' : ' and ')}`
    : '';
  const acts = def.actions.map((a) => {
    const ad = actionByKey.get(a.key);
    if (!ad) return 'an unknown action';
    if (a.key === 'flow.wait') return `wait ${a.config.minutes || '?'} minutes`;
    if (MESSAGE_ACTIONS.has(a.key)) {
      const r = RECIPIENT_OPTIONS.find((o) => o.value === a.config.recipient);
      const how =
        a.key === 'notify.email'
          ? 'email'
          : a.key === 'notify.whatsapp'
            ? 'send WhatsApp to'
            : 'notify';
      return `${how} ${r ? r.label.toLowerCase() : 'someone'}`;
    }
    return ad.label.charAt(0).toLowerCase() + ad.label.slice(1);
  });
  const then = acts.length
    ? `, ${acts.length > 1 ? `${acts.slice(0, -1).join(', ')} and ${acts[acts.length - 1]}` : acts[0]}`
    : ', do nothing yet';
  const delay = def.settings.delayMinutes > 0 ? ` after ${def.settings.delayMinutes} minutes` : '';
  return `${when}${cond}${delay}${then}.`;
}

export { ACTIONS };
