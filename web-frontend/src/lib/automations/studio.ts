/**
 * Automation Studio — simple (guided) builder model and its mapping to the shared workflow definition (schema v1,
 * docs/architecture/AUTOMATION_STUDIO_FOUNDATION.md §4). Pure functions, no imports, runnable under `node --test`.
 *
 * Simple mode edits the common shape: one trigger → optional condition group → ordered actions. Anything else (branches,
 * false paths, joins, waits other than a delay, step policies it does not show) is an advanced graph: simple mode shows
 * it read-only and never rewrites it. When simple mode does save, it keeps node ids, positions, names, runtime policy
 * and presentation metadata of every node it did not change.
 */

export type JsonValue = string | number | boolean | null | JsonValue[] | { [k: string]: JsonValue };
export type JsonObject = { [k: string]: JsonValue };

export interface CapabilityRef {
  key: string;
  version: number;
}
export interface DefinitionNode {
  id: string;
  kind: 'TRIGGER' | 'CONDITION' | 'ACTION';
  capability: CapabilityRef;
  name?: string;
  config: JsonObject;
  x?: number;
  y?: number;
  runtime?: JsonObject;
}
export interface DefinitionEdge {
  id: string;
  from: string;
  to: string;
  port?: string;
}
export interface WorkflowDefinition {
  schemaVersion: 1;
  scope: { type: 'WORKSPACE' | 'PROJECT' | 'DEPARTMENT'; id: string | null };
  policy: { onActionFailure: 'STOP_ON_FAILURE' | 'CONTINUE_INDEPENDENT'; policyRefs: string[] };
  nodes: DefinitionNode[];
  edges: DefinitionEdge[];
  presentation?: JsonObject;
}

export interface FieldSpec {
  name: string;
  type: string;
  label: string;
  required?: boolean;
  enum?: string[];
  entity?: string;
  allowVariables?: boolean;
  maxLength?: number;
  description?: string;
}
export interface Capability {
  id: string;
  kind: 'TRIGGER' | 'CONDITION' | 'ACTION';
  key: string;
  version: number;
  title: string;
  description: string;
  ownerModule: string;
  inputs: FieldSpec[];
  outputs: FieldSpec[];
  ports?: string[];
  billing: { mode: 'NONE' | 'RUN_METER' | 'PER_USE' | 'SERVICE_METERED'; meterKey?: string; chargeabilityPolicyRef?: string | null; owner?: string };
  availability: { state: 'AVAILABLE' | 'UNAVAILABLE'; reasons: string[] };
}

export const EXPRESSION_KEY = 'core.condition.expression';
export const DELAY_KEY = 'flow.delay';
export const SCHEDULE_KEY = 'automations.trigger.schedule';
export const MANUAL_KEY = 'automations.trigger.manual';
export const WEBHOOK_KEY = 'automations.trigger.webhook';

export interface SimpleCondition {
  path: string;
  operator: string;
  value?: JsonValue;
}
export interface SimpleAction {
  nodeId: string;
  capability: CapabilityRef;
  config: JsonObject;
  runtime?: JsonObject;
}
export interface SimpleModel {
  trigger: { nodeId: string; capability: CapabilityRef; config: JsonObject };
  scope: WorkflowDefinition['scope'];
  onActionFailure: WorkflowDefinition['policy']['onActionFailure'];
  conditions: { nodeId: string; match: 'AND' | 'OR'; rules: SimpleCondition[] } | null;
  actions: SimpleAction[];
}

export type ConditionFieldType = 'enum' | 'date' | 'text' | 'id' | 'ids' | 'number' | 'boolean' | 'calendar';
export interface ConditionFieldSpec {
  path: string;
  label: string;
  type: ConditionFieldType;
  options?: string[];
  group?: string;
}

/** Condition fields offered in simple mode, with the operators that make sense for each type. */
export const CONDITION_FIELDS: ConditionFieldSpec[] = [
  { path: 'task.priority', label: 'Priority', type: 'enum', options: ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'], group: 'Task' },
  { path: 'task.statusCategory', label: 'Status group', type: 'enum', options: ['NOT_STARTED', 'ACTIVE', 'DONE', 'CANCELLED'], group: 'Task' },
  { path: 'task.dueDate', label: 'Due date', type: 'date', group: 'Task' },
  { path: 'task.title', label: 'Title', type: 'text', group: 'Task' },
  { path: 'task.projectId', label: 'Project', type: 'id', group: 'Task' },
  { path: 'task.departmentId', label: 'Department', type: 'id', group: 'Task' },
  { path: 'task.assigneeIds', label: 'Assignees', type: 'ids', group: 'Task' },
];
export const OPERATORS_BY_TYPE: Record<ConditionFieldType, Array<{ op: string; label: string; needsValue: boolean }>> = {
  enum: [
    { op: 'EQUALS', label: 'is', needsValue: true },
    { op: 'NOT_EQUALS', label: 'is not', needsValue: true },
    { op: 'IN', label: 'is one of', needsValue: true },
    { op: 'CHANGED', label: 'changed', needsValue: false },
  ],
  date: [
    { op: 'LT', label: 'is before', needsValue: true },
    { op: 'GT', label: 'is after', needsValue: true },
    { op: 'IS_EMPTY', label: 'is not set', needsValue: false },
    { op: 'IS_NOT_EMPTY', label: 'is set', needsValue: false },
    { op: 'IS_WITHIN_BUSINESS_HOURS', label: 'is in business hours', needsValue: false },
  ],
  text: [
    { op: 'CONTAINS', label: 'contains', needsValue: true },
    { op: 'NOT_CONTAINS', label: 'does not contain', needsValue: true },
    { op: 'EQUALS', label: 'is', needsValue: true },
    { op: 'NOT_EQUALS', label: 'is not', needsValue: true },
    { op: 'STARTS_WITH', label: 'starts with', needsValue: true },
    { op: 'IS_EMPTY', label: 'is empty', needsValue: false },
    { op: 'IS_NOT_EMPTY', label: 'is not empty', needsValue: false },
  ],
  id: [
    { op: 'EQUALS', label: 'is', needsValue: true },
    { op: 'NOT_EQUALS', label: 'is not', needsValue: true },
    { op: 'CHANGED', label: 'changed', needsValue: false },
    { op: 'IS_EMPTY', label: 'is not set', needsValue: false },
  ],
  ids: [
    { op: 'CONTAINS', label: 'includes', needsValue: true },
    { op: 'IS_EMPTY', label: 'is nobody', needsValue: false },
  ],
  number: [
    { op: 'EQUALS', label: '=', needsValue: true },
    { op: 'NOT_EQUALS', label: '≠', needsValue: true },
    { op: 'GT', label: '>', needsValue: true },
    { op: 'GTE', label: '≥', needsValue: true },
    { op: 'LT', label: '<', needsValue: true },
    { op: 'LTE', label: '≤', needsValue: true },
    { op: 'IS_EMPTY', label: 'is empty', needsValue: false },
  ],
  boolean: [
    { op: 'EQUALS', label: 'is', needsValue: true },
  ],
  calendar: [
    { op: 'IS_WITHIN_BUSINESS_HOURS', label: 'is in business hours', needsValue: false },
    { op: 'IS_WORKING_DAY', label: 'is a working day', needsValue: false },
    { op: 'IS_HOLIDAY', label: 'is a holiday', needsValue: false },
  ],
};

const isObj = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Why a definition cannot be edited in simple mode (empty = it can). */
export function simpleModeBlockers(def: WorkflowDefinition): string[] {
  const out: string[] = [];
  const triggers = def.nodes.filter((n) => n.kind === 'TRIGGER');
  if (triggers.length !== 1) return ['It has no single trigger.'];
  const conditions = def.nodes.filter((n) => n.kind === 'CONDITION');
  if (conditions.length > 1) out.push('It has more than one condition step.');
  const cond = conditions[0];
  if (cond && cond.capability.key !== EXPRESSION_KEY) out.push('Its condition uses the classic field matcher.');
  if (cond && cond.capability.key === EXPRESSION_KEY) {
    const e = cond.config.expression;
    if (!isObj(e) || (e.op !== 'AND' && e.op !== 'OR') || !Array.isArray(e.items) || e.items.some((x) => !isObj(x) || 'op' in x)) {
      out.push('Its conditions are nested.');
    }
  }
  if (def.edges.some((e) => e.port && !['next', 'true'].includes(e.port))) out.push('It has a branch or an exit other than the main path.');
  for (const n of def.nodes) {
    if (n.kind === 'ACTION' && n.capability.key.startsWith('flow.') && n.capability.key !== DELAY_KEY) out.push(`It waits or calls another automation (${n.name || n.id}).`);
    if (n.runtime && Object.keys(n.runtime).some((k) => !['onInsufficientFunds', 'optional'].includes(k))) out.push(`Step ${n.name || n.id} has retry or timeout settings.`);
  }
  // A single straight path: every node has at most one way in and one way out
  for (const n of def.nodes) {
    if (def.edges.filter((e) => e.from === n.id).length > 1) out.push('It splits into parallel paths.');
    if (def.edges.filter((e) => e.to === n.id).length > 1) out.push('Paths join back together.');
  }
  if (!out.length && pathOrder(def) === null) out.push('Its steps are not one connected path.');
  return Array.from(new Set(out));
}

/** Node ids along the main path, trigger first, or null when the graph is not one straight path. */
export function pathOrder(def: WorkflowDefinition): string[] | null {
  const t = def.nodes.find((n) => n.kind === 'TRIGGER');
  if (!t) return null;
  const order = [t.id];
  let cur = t.id;
  for (;;) {
    const next = def.edges.filter((e) => e.from === cur);
    if (!next.length) break;
    if (next.length > 1 || order.includes(next[0].to)) return null;
    order.push(next[0].to);
    cur = next[0].to;
  }
  return order.length === def.nodes.length ? order : null;
}

export function toSimpleModel(def: WorkflowDefinition): SimpleModel | null {
  if (simpleModeBlockers(def).length) return null;
  const order = pathOrder(def) as string[];
  const byId = new Map(def.nodes.map((n) => [n.id, n]));
  const trigger = byId.get(order[0]) as DefinitionNode;
  const cond = def.nodes.find((n) => n.kind === 'CONDITION');
  const expr = cond ? (cond.config.expression as JsonObject) : null;
  return {
    trigger: { nodeId: trigger.id, capability: trigger.capability, config: trigger.config },
    scope: def.scope,
    onActionFailure: def.policy.onActionFailure,
    conditions: cond && expr
      ? {
          nodeId: cond.id,
          match: expr.op === 'OR' ? 'OR' : 'AND',
          rules: (expr.items as JsonObject[]).map((x) => ({ path: String(x.path), operator: String(x.operator), ...(x.value !== undefined ? { value: x.value } : {}) })),
        }
      : null,
    actions: order
      .slice(1)
      .map((id) => byId.get(id) as DefinitionNode)
      .filter((n) => n.kind === 'ACTION')
      .map((n) => ({ nodeId: n.id, capability: n.capability, config: n.config, ...(n.runtime ? { runtime: n.runtime } : {}) })),
  };
}

let seq = 0;
/** A node id that is stable once created and unique within the definition. */
export function newNodeId(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  for (;;) {
    seq++;
    const id = `${prefix}-${Date.now().toString(36).slice(-4)}${seq.toString(36)}`;
    if (!used.has(id)) return id;
  }
}

/**
 * Builds the definition from the simple model. Nodes that already existed keep their id, name and position; new nodes
 * are placed below the previous step. Presentation metadata is carried over.
 */
export function fromSimpleModel(model: SimpleModel, previous?: WorkflowDefinition | null): WorkflowDefinition {
  const prev = new Map((previous?.nodes || []).map((n) => [n.id, n]));
  const prevEdges = new Map((previous?.edges || []).map((e) => [`${e.from}>${e.to}>${e.port ?? 'next'}`, e.id]));
  const edgeId = (from: string, to: string, port: string) => prevEdges.get(`${from}>${to}>${port}`) ?? `e-${from}-${to}`;
  const keepLayout = (id: string, fallbackY: number) => {
    const p = prev.get(id);
    return {
      ...(p?.name ? { name: p.name } : {}),
      x: p?.x ?? 0,
      y: p?.y ?? fallbackY,
    };
  };
  const nodes: DefinitionNode[] = [];
  const edges: DefinitionEdge[] = [];
  let y = 0;
  nodes.push({ id: model.trigger.nodeId, kind: 'TRIGGER', capability: model.trigger.capability, config: model.trigger.config, ...keepLayout(model.trigger.nodeId, y) });
  let last = model.trigger.nodeId;
  let port = 'next';
  const rules = (model.conditions?.rules || []).filter((r) => r.path && r.operator);
  if (model.conditions && rules.length) {
    y += 120;
    const items = rules.map((r) => ({ path: r.path, operator: r.operator, ...(r.value !== undefined ? { value: r.value } : {}) }));
    nodes.push({ id: model.conditions.nodeId, kind: 'CONDITION', capability: { key: EXPRESSION_KEY, version: 1 }, config: { expression: { op: model.conditions.match, items } }, ...keepLayout(model.conditions.nodeId, y) });
    edges.push({ id: edgeId(last, model.conditions.nodeId, port), from: last, to: model.conditions.nodeId, port });
    last = model.conditions.nodeId;
    port = 'true';
  }
  for (const a of model.actions) {
    y += 120;
    nodes.push({ id: a.nodeId, kind: 'ACTION', capability: a.capability, config: a.config, ...(a.runtime && Object.keys(a.runtime).length ? { runtime: a.runtime } : {}), ...keepLayout(a.nodeId, y) });
    edges.push({ id: edgeId(last, a.nodeId, port), from: last, to: a.nodeId, port });
    last = a.nodeId;
    port = 'next';
  }
  return {
    schemaVersion: 1,
    scope: model.scope,
    policy: { onActionFailure: model.onActionFailure, policyRefs: previous?.policy.policyRefs ?? [] },
    nodes,
    edges,
    presentation: { ...(previous?.presentation || {}), builder: (previous?.presentation?.builder as JsonValue) ?? 'WEB' },
  };
}

export function moveAction(actions: SimpleAction[], index: number, delta: -1 | 1): SimpleAction[] {
  const to = index + delta;
  if (to < 0 || to >= actions.length) return actions;
  const next = [...actions];
  [next[index], next[to]] = [next[to], next[index]];
  return next;
}

/** Variables a step may use: the trigger's outputs and the outputs of the steps before it. */
export function variablesFor(model: SimpleModel, actionIndex: number, caps: Map<string, Capability>): Array<{ token: string; label: string }> {
  const out: Array<{ token: string; label: string }> = [];
  const t = caps.get(`${model.trigger.capability.key}@${model.trigger.capability.version}`);
  for (const o of t?.outputs || []) out.push({ token: `{{trigger.${o.name}}}`, label: o.label });
  model.actions.slice(0, actionIndex).forEach((a, i) => {
    const c = caps.get(`${a.capability.key}@${a.capability.version}`);
    for (const o of c?.outputs || []) out.push({ token: `{{nodes.${a.nodeId}.${o.name}}}`, label: `Step ${i + 1}: ${o.label}` });
  });
  return out;
}

/** Maps server issue paths (`nodes[3].config.statusId`) to the node and field they belong to. */
export function issuesByField(def: WorkflowDefinition, issues: Array<{ field?: string; path?: string; message: string; code?: string }>) {
  const out = new Map<string, string[]>();
  for (const i of issues) {
    const path = i.field || i.path || '';
    const m = /^nodes\[(\d+)\](?:\.config\.([A-Za-z0-9_]+))?/.exec(path);
    const key = m ? `${def.nodes[Number(m[1])]?.id ?? '?'}${m[2] ? `.${m[2]}` : ''}` : path || 'definition';
    out.set(key, [...(out.get(key) || []), i.message]);
  }
  return out;
}

const VALUE_TEXT = (v: JsonValue | undefined): string => {
  if (v === undefined || v === null) return '';
  if (isObj(v) && v.relative === 'now') {
    const s = Number(v.offsetSeconds || 0);
    return s === 0 ? 'now' : s < 0 ? `${Math.round(-s / 3600)} h ago` : `in ${Math.round(s / 3600)} h`;
  }
  if (Array.isArray(v)) return v.map((x) => humanizeValue(x)).join(', ');
  return humanizeValue(v);
};
function humanizeValue(v: JsonValue): string {
  const s = String(v);
  return /^[A-Z_]+$/.test(s) ? s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ') : s;
}

/** One plain sentence per part, for the safe preview. Never runs anything. */
export function describe(model: SimpleModel, caps: Map<string, Capability>): { when: string; ifs: string[]; then: string[] } {
  const cap = (r: CapabilityRef) => caps.get(`${r.key}@${r.version}`);
  const trig = cap(model.trigger.capability);
  const fieldLabel = (p: string) => CONDITION_FIELDS.find((f) => f.path === p)?.label ?? p;
  const opLabel = (p: string, op: string) => {
    const f = CONDITION_FIELDS.find((x) => x.path === p);
    return (f && OPERATORS_BY_TYPE[f.type].find((o) => o.op === op)?.label) || op.toLowerCase().replace(/_/g, ' ');
  };
  return {
    when: trig ? trig.title : model.trigger.capability.key,
    ifs: (model.conditions?.rules || []).map((r) => `${fieldLabel(r.path)} ${opLabel(r.path, r.operator)} ${VALUE_TEXT(r.value)}`.trim()),
    then: model.actions.map((a) => cap(a.capability)?.title ?? a.capability.key),
  };
}

export function emptyModel(trigger: Capability | undefined): SimpleModel {
  return {
    trigger: { nodeId: 'trigger', capability: trigger ? { key: trigger.key, version: trigger.version } : { key: 'tasks.trigger.task_created', version: 1 }, config: {} },
    scope: { type: 'WORKSPACE', id: null },
    onActionFailure: 'STOP_ON_FAILURE',
    conditions: null,
    actions: [],
  };
}

/** Client-side required-field check, run before the server validates. */
export function missingRequired(model: SimpleModel, caps: Map<string, Capability>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const a of model.actions) {
    const c = caps.get(`${a.capability.key}@${a.capability.version}`);
    for (const f of c?.inputs || []) {
      const v = a.config[f.name];
      const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length);
      if (f.required && empty) out.set(`${a.nodeId}.${f.name}`, [`${f.label} is required`]);
    }
  }
  if (!model.actions.length) out.set('actions', ['Add at least one action']);
  return out;
}

export function formatMinor(amountMinor: number, currency: string | null | undefined): string {
  const c = currency || 'INR';
  try {
    return new Intl.NumberFormat('en-IN', { style: 'currency', currency: c, minimumFractionDigits: 2 }).format(amountMinor / 100);
  } catch {
    return `${(amountMinor / 100).toFixed(2)} ${c}`;
  }
}
