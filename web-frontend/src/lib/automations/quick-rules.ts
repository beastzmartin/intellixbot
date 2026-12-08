/**
 * Editor-side Quick Rule helpers (DEC-301). The server validates and runs rules; these mirror its wording so the
 * summary and warnings update as the person types. Type-only imports: runs under `node --test`.
 */
import type { Catalog, ConditionGroup, ConditionItem, ConditionLeaf, FieldDef, RuleDefinition, RuleSettings, Schedule, TriggerDef } from '../api/automations.api';

export const DEFAULT_SETTINGS: RuleSettings = {
  onFailure: 'STOP',
  maxRetries: 2,
  delayMinutes: 0,
  cooldownMinutes: 0,
  maxRunsPerHour: null,
  maxRunsPerDay: 500,
  expiresAt: null,
};

export const emptyDefinition = (): RuleDefinition => ({ trigger: { key: '' }, conditions: { match: 'ALL', items: [] }, actions: [], settings: { ...DEFAULT_SETTINGS } });

export const isGroup = (c: ConditionItem): c is ConditionGroup => Array.isArray((c as ConditionGroup).items);

let seq = 0;
export const newId = (prefix: string) => `${prefix}${Date.now().toString(36)}${(seq++).toString(36)}`;

export const NO_VALUE_OPERATORS = ['IS_EMPTY', 'IS_NOT_EMPTY', 'HAS_CHANGED', 'IS_TRUE', 'IS_FALSE'];

export function triggerOf(catalog: Catalog | null, key: string): TriggerDef | undefined {
  return catalog?.triggers.find((t) => t.key === key);
}

/** The rule's trigger plus the fields an incoming webhook declares (variables `webhook.<name>`). */
export function effectiveTrigger(catalog: Catalog | null, def: RuleDefinition): TriggerDef | undefined {
  const t = triggerOf(catalog, def.trigger.key);
  if (!t || t.config !== 'WEBHOOK') return t;
  const extra: FieldDef[] = (def.trigger.config?.webhookFields || []).filter((f) => f.name).map((f) => ({ key: `webhook.${f.name}`, label: f.label || f.name, type: f.type }));
  return { ...t, fields: [...t.fields, ...extra] };
}

/** Operators the server accepts for this field and trigger. */
export function operatorsFor(catalog: Catalog, trig: TriggerDef | undefined, field: FieldDef | undefined): string[] {
  if (!field) return [];
  const base = catalog.operatorsByType[field.type] || [];
  return field.changeTracked && trig?.source === 'EVENT' ? [...base, catalog.changedOperator] : base;
}

/** Value input to show for an operator: none, one, two (range), many (list) or a number of days. */
export function valueShape(op: string): 'none' | 'one' | 'range' | 'many' | 'days' {
  if (NO_VALUE_OPERATORS.includes(op)) return 'none';
  if (op === 'BETWEEN') return 'range';
  if (op === 'ANY_OF' || op === 'NONE_OF') return 'many';
  if (op === 'WITHIN_NEXT_DAYS' || op === 'WITHIN_LAST_DAYS') return 'days';
  return 'one';
}

/** Ids of conditions that use fields the given trigger does not have. They are kept, never dropped silently. */
export function incompatibleConditions(def: RuleDefinition, trig: TriggerDef | undefined): string[] {
  const keys = new Set((trig?.fields || []).map((f) => f.key));
  return def.conditions.items.filter((c) => (isGroup(c) ? c.items : [c]).some((l) => !keys.has(l.field))).map((c) => c.id);
}

const DISPLAY_VARS: Record<string, FieldDef[]> = {
  task: [
    { key: 'task.creatorName', label: 'Creator name', type: 'text' },
    { key: 'task.assigneeNames', label: 'Assignee names', type: 'text' },
    { key: 'task.departmentName', label: 'Department name', type: 'text' },
    { key: 'task.projectName', label: 'Project name', type: 'text' },
    { key: 'task.url', label: 'Task link', type: 'text' },
  ],
  idea: [{ key: 'idea.authorName', label: 'Author name', type: 'text' }, { key: 'idea.url', label: 'Idea link', type: 'text' }],
  approval: [{ key: 'approval.requesterName', label: 'Requester name', type: 'text' }, { key: 'approval.url', label: 'Approval link', type: 'text' }],
  none: [],
};

/** Variables an action at `index` may use: trigger fields, names and links, and outputs of earlier actions. */
export function variablesFor(catalog: Catalog | null, def: RuleDefinition, index: number): Array<FieldDef & { group: string }> {
  const trig = effectiveTrigger(catalog, def);
  const out: Array<FieldDef & { group: string }> = [];
  for (const f of trig?.fields || []) out.push({ ...f, group: trig!.label });
  for (const f of trig ? DISPLAY_VARS[trig.resourceType] : []) out.push({ ...f, group: trig!.label });
  if (trig?.config === 'WEBHOOK') out.push({ key: 'webhook.receivedAt', label: 'Received at', type: 'date', group: trig.label });
  out.push({ key: 'rule.name', label: 'Rule name', type: 'text', group: 'Rule' }, { key: 'time.now', label: 'Current date and time', type: 'date', group: 'Rule' });
  def.actions.slice(0, index).forEach((a, i) => {
    const ad = catalog?.actions.find((x) => x.key === a.key);
    for (const o of ad?.outputs || []) out.push({ ...o, key: `steps.${a.id}.${o.key}`, label: o.label, group: `Step ${i + 1}: ${ad!.label}` });
  });
  return out;
}

const DAY_NAMES = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
export function describeSchedule(s: Schedule | undefined): string | null {
  if (!s) return null;
  if (s.kind === 'ONCE') return s.at ? `once on ${s.at.slice(0, 16).replace('T', ' ')}` : null;
  if (!s.time) return null;
  if (s.kind === 'DAILY') return `every day at ${s.time}`;
  if (s.kind === 'WEEKLY') return s.days?.length ? `every ${s.days.map((d) => DAY_NAMES[d - 1]).join(', ')} at ${s.time}` : null;
  return s.dayOfMonth ? `on day ${s.dayOfMonth} of every month at ${s.time}` : null;
}

function show(f: FieldDef | undefined, v: unknown, names: Record<string, string>): string {
  if (v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return '…';
  if (Array.isArray(v)) return v.map((x) => show(f, x, names)).join(' or ');
  const opt = f?.options?.find((o) => o.value === v);
  if (opt) return opt.label;
  if (typeof v === 'string' && names[v]) return names[v];
  return String(v);
}

function leafText(catalog: Catalog, trig: TriggerDef | undefined, c: ConditionLeaf, names: Record<string, string>): string {
  const f = trig?.fields.find((x) => x.key === c.field);
  const label = (f?.label || c.field || 'a field').toLowerCase();
  const op = catalog.operatorLabels[c.operator] || '…';
  if (f?.type === 'boolean' && /^is /.test(label)) return c.operator === 'IS_TRUE' ? `it ${label}` : `it ${label.replace(/^is /, 'is not ')}`;
  if ((c.operator === 'ANY_OF' || c.operator === 'NONE_OF') && Array.isArray(c.value) && c.value.length) {
    return `${label} ${c.operator === 'ANY_OF' ? 'is' : 'is not'} ${show(f, c.value, names)}`;
  }
  if (NO_VALUE_OPERATORS.includes(c.operator)) return `${label} ${op}`;
  if (c.operator === 'BETWEEN' && Array.isArray(c.value)) return `${label} ${op} ${show(f, c.value[0], names)} and ${show(f, c.value[1], names)}`;
  return `${label} ${op} ${show(f, c.value, names)}${c.operator.startsWith('WITHIN') ? ' days' : ''}`;
}

/** "When a task is created and priority is High, change status and notify task assignees." */
export function summarize(catalog: Catalog | null, def: RuleDefinition, names: Record<string, string> = {}): string {
  const trig = effectiveTrigger(catalog, def);
  if (!catalog || !trig) return 'Choose what starts the rule.';
  let when = `When ${trig.phrase || trig.label.toLowerCase()}`;
  const sched = trig.key === 'schedule' ? describeSchedule(def.trigger.config?.schedule) : null;
  if (sched) when = `Run ${sched}`;
  if (trig.key === 'task.due_soon' && def.trigger.config?.dueSoonHours) when = `When a task is due within ${def.trigger.config.dueSoonHours} hours`;
  const parts = def.conditions.items.map((c) =>
    isGroup(c) ? `(${c.items.map((l) => leafText(catalog, trig, l, names)).join(c.match === 'ANY' ? ' or ' : ' and ')})` : leafText(catalog, trig, c, names),
  );
  const cond = parts.length ? ` and ${parts.join(def.conditions.match === 'ANY' ? ' or ' : ' and ')}` : '';
  const acts = def.actions.map((a) => {
    const ad = catalog.actions.find((x) => x.key === a.key);
    if (!ad) return 'an unknown action';
    if (a.key === 'flow.wait') return `wait ${a.config.minutes || '…'} minutes`;
    if (['notify.in_app', 'notify.email', 'notify.whatsapp'].includes(a.key)) {
      const r = ad.params.find((p) => p.key === 'recipient')?.options?.find((o) => o.value === a.config.recipient);
      const how = a.key === 'notify.email' ? 'email' : a.key === 'notify.whatsapp' ? 'send WhatsApp to' : 'notify';
      return `${how} ${r ? r.label.toLowerCase() : 'someone'}`;
    }
    return ad.label.charAt(0).toLowerCase() + ad.label.slice(1);
  });
  const then = acts.length ? `, ${acts.length > 1 ? `${acts.slice(0, -1).join(', ')} and ${acts[acts.length - 1]}` : acts[0]}` : ', do nothing yet';
  const delay = def.settings.delayMinutes > 0 ? ` after ${def.settings.delayMinutes} minutes` : '';
  return `${when}${cond}${delay}${then}.`;
}

/** Issues for one path prefix ("actions.0", "conditions.1") from a server issue list. */
export function issuesAt<T extends { path: string }>(issues: T[] | undefined, prefix: string): T[] {
  return (issues || []).filter((i) => i.path === prefix || i.path.startsWith(`${prefix}.`));
}

/** Moves item `from` to `to` (for reordering conditions and actions). */
export function move<T>(list: T[], from: number, to: number): T[] {
  if (to < 0 || to >= list.length || from === to) return list;
  const next = [...list];
  const [x] = next.splice(from, 1);
  next.splice(to, 0, x);
  return next;
}

export const STATUS_LABEL: Record<string, string> = {
  DRAFT: 'Draft', ACTIVE: 'On', PAUSED: 'Off', ERROR: 'Needs attention', ARCHIVED: 'Archived',
  QUEUED: 'Queued', RUNNING: 'Running', WAITING: 'Waiting', SUCCEEDED: 'Succeeded', SKIPPED: 'Skipped', PARTIAL: 'Partly succeeded', FAILED: 'Failed', CANCELLED: 'Cancelled',
  PENDING: 'Not started', UNKNOWN: 'Outcome unknown', SIMULATED: 'Simulated',
};
