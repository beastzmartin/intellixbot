/**
 * Automation Studio — advanced (canvas) builder model. Pure functions over the same schema v1 definition the simple
 * builder and the worker use (docs/architecture/AUTOMATION_STUDIO_ADVANCED.md). Only type imports, so it runs under
 * `node --test`.
 *
 * Every edit returns a new definition. Positions (`x`, `y`), names and `presentation` are layout: they never change what
 * the workflow does (the server's semantic hash ignores them). The server stays the authority on validity; the checks
 * here only stop edits that can never be valid (self-loops, cycles, edges into the trigger, duplicate connections).
 */
import type { Capability, ConditionFieldSpec, ConditionFieldType, DefinitionEdge, DefinitionNode, FieldSpec, JsonObject, JsonValue, WorkflowDefinition } from './studio';

export const NODE_W = 216;
export const NODE_H = 68;
const GAP_X = 56;
const GAP_Y = 72;

export type Viewport = { x: number; y: number; zoom: number };
export const ZOOM_MIN = 0.3;
export const ZOOM_MAX = 2;

const capKey = (c: { key: string; version: number }) => `${c.key}@${c.version}`;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** Exits a node offers on the canvas. Conditions: true / false. Others: next plus their declared ports. */
export function portsFor(node: DefinitionNode, cap: Capability | undefined): string[] {
  if (node.kind === 'CONDITION') return ['true', 'false'];
  const extra = (cap?.ports || []).filter((p) => p !== 'fallback' || node.runtime?.onInsufficientFunds === 'FALLBACK');
  return ['next', ...extra];
}

export const PORT_LABEL: Record<string, string> = {
  next: 'then',
  true: 'yes',
  false: 'no',
  timeout: 'timed out',
  rejected: 'rejected',
  failed: 'failed',
  fallback: 'if funds short',
};

export function descendants(def: Pick<WorkflowDefinition, 'edges'>, from: string): Set<string> {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const id = stack.pop() as string;
    for (const e of def.edges) if (e.from === id && !seen.has(e.to)) {
      seen.add(e.to);
      stack.push(e.to);
    }
  }
  return seen;
}

function uniqueId(prefix: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  for (let i = 1; ; i++) {
    const id = `${prefix}-${i}`;
    if (!used.has(id)) return id;
  }
}

const slug = (key: string) => {
  const last = key.split('.').pop() || 'step';
  return /^[A-Za-z]/.test(last) ? last.replace(/[^A-Za-z0-9_-]/g, '-').slice(0, 40) : `step-${last}`.slice(0, 40);
};

export function defaultConfig(cap: Capability, timezone?: string): JsonObject {
  if (cap.key === 'automations.trigger.schedule') return { timezone: timezone || 'UTC', schedule: { kind: 'RECURRING', every: 'DAY', interval: 1, at: '09:00' } };
  if (cap.key === 'automations.trigger.manual') return { resourceType: 'TASK' };
  if (cap.key === 'core.condition.expression') return { expression: { op: 'AND', items: [{ path: 'task.priority', operator: 'EQUALS', value: 'HIGH' }] } };
  if (cap.key === 'flow.delay') return { seconds: 3600 };
  return {};
}

/** Adds a node. With `after`, it is placed below that node and connected from the given port. */
export function addNode(
  def: WorkflowDefinition,
  cap: Capability,
  opts: { at?: { x: number; y: number }; after?: { nodeId: string; port: string }; timezone?: string } = {},
): { def: WorkflowDefinition; id: string } {
  const id = uniqueId(slug(cap.key), def.nodes.map((n) => n.id));
  const parent = opts.after ? def.nodes.find((n) => n.id === opts.after?.nodeId) : undefined;
  const siblings = parent ? def.edges.filter((e) => e.from === parent.id).length : 0;
  const at = opts.at ?? (parent ? { x: (parent.x ?? 0) + siblings * (NODE_W + GAP_X), y: (parent.y ?? 0) + NODE_H + GAP_Y } : { x: 0, y: 0 });
  const node: DefinitionNode = { id, kind: cap.kind, capability: { key: cap.key, version: cap.version }, config: defaultConfig(cap, opts.timezone), x: Math.round(at.x), y: Math.round(at.y) };
  let next: WorkflowDefinition = { ...def, nodes: [...def.nodes, node] };
  if (parent && opts.after && cap.kind !== 'TRIGGER') {
    const c = connect(next, parent.id, opts.after.port, id);
    if ('def' in c) next = c.def;
  }
  return { def: next, id };
}

export function removeNode(def: WorkflowDefinition, id: string): WorkflowDefinition {
  return { ...def, nodes: def.nodes.filter((n) => n.id !== id), edges: def.edges.filter((e) => e.from !== id && e.to !== id) };
}

export function updateNode(def: WorkflowDefinition, id: string, patch: Partial<Omit<DefinitionNode, 'id'>>): WorkflowDefinition {
  return { ...def, nodes: def.nodes.map((n) => (n.id === id ? dropEmpty({ ...n, ...patch }) : n)) };
}

function dropEmpty(n: DefinitionNode): DefinitionNode {
  const out = { ...n };
  if (out.runtime && !Object.keys(out.runtime).length) delete out.runtime;
  if (out.name !== undefined && !out.name.trim()) delete out.name;
  return out;
}

/** Sets or clears one step policy (`runtime`) value. */
export function setRuntime(def: WorkflowDefinition, id: string, key: string, value: JsonValue | undefined): WorkflowDefinition {
  const n = def.nodes.find((x) => x.id === id);
  if (!n) return def;
  const runtime: JsonObject = { ...(n.runtime || {}) };
  if (value === undefined || value === '' || value === null) delete runtime[key];
  else runtime[key] = value;
  return updateNode(def, id, { runtime });
}

export function moveNode(def: WorkflowDefinition, id: string, x: number, y: number): WorkflowDefinition {
  return { ...def, nodes: def.nodes.map((n) => (n.id === id ? { ...n, x: Math.round(x), y: Math.round(y) } : n)) };
}

export type ConnectResult = { def: WorkflowDefinition; edgeId: string } | { error: string };

/** Draws an edge from `from` (leaving through `port`) to `to`. Refuses shapes that can never be valid. */
export function connect(def: WorkflowDefinition, from: string, port: string, to: string): ConnectResult {
  const a = def.nodes.find((n) => n.id === from);
  const b = def.nodes.find((n) => n.id === to);
  if (!a || !b) return { error: 'Both steps must exist.' };
  if (from === to) return { error: 'A step cannot lead to itself.' };
  if (b.kind === 'TRIGGER') return { error: 'Nothing can lead into the trigger.' };
  if (def.edges.some((e) => e.from === from && e.to === to && (e.port ?? 'next') === port)) return { error: 'That connection already exists.' };
  if (descendants(def, to).has(from) ) return { error: 'That would make the workflow loop back on itself.' };
  const edgeId = uniqueId(`e-${from}-${to}`.slice(0, 60), def.edges.map((e) => e.id));
  return { def: { ...def, edges: [...def.edges, { id: edgeId, from, to, port }] }, edgeId };
}

export function disconnect(def: WorkflowDefinition, edgeId: string): WorkflowDefinition {
  return { ...def, edges: def.edges.filter((e) => e.id !== edgeId) };
}

export function setEdgePort(def: WorkflowDefinition, edgeId: string, port: string): WorkflowDefinition {
  return { ...def, edges: def.edges.map((e) => (e.id === edgeId ? { ...e, port } : e)) };
}

/**
 * Layered layout: each node goes one row below its deepest parent; within a row nodes follow their parents' order
 * (barycentre), centred on the widest row. Only `x`/`y` change; ids, edges and config are untouched.
 */
export function autoLayout(def: WorkflowDefinition): WorkflowDefinition {
  const depth = new Map<string, number>();
  const ids = def.nodes.map((n) => n.id);
  const incoming = (id: string) => def.edges.filter((e) => e.to === id);
  // Longest-path layering; definitions are acyclic once valid, the guard stops runaway loops on drafts
  for (let pass = 0; pass < ids.length + 1; pass++) {
    let changed = false;
    for (const id of ids) {
      const d = Math.max(0, ...incoming(id).map((e) => (depth.get(e.from) ?? 0) + 1));
      if (d !== depth.get(id) && d <= ids.length) {
        depth.set(id, d);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const rows: string[][] = [];
  for (const id of ids) (rows[depth.get(id) ?? 0] ||= []).push(id);
  const order = new Map<string, number>();
  rows.forEach((row) => {
    row.sort((a, b) => bary(a) - bary(b) || ids.indexOf(a) - ids.indexOf(b));
    row.forEach((id, i) => order.set(id, i));
  });
  function bary(id: string) {
    const ps = incoming(id).map((e) => order.get(e.from) ?? 0);
    return ps.length ? ps.reduce((s, v) => s + v, 0) / ps.length : 0;
  }
  const widest = Math.max(1, ...rows.map((r) => r?.length ?? 0));
  const pos = new Map<string, { x: number; y: number }>();
  rows.forEach((row, d) => {
    if (!row) return;
    const offset = ((widest - row.length) * (NODE_W + GAP_X)) / 2;
    row.forEach((id, i) => pos.set(id, { x: Math.round(offset + i * (NODE_W + GAP_X)), y: d * (NODE_H + GAP_Y) }));
  });
  return { ...def, nodes: def.nodes.map((n) => ({ ...n, ...(pos.get(n.id) || { x: 0, y: 0 }) })) };
}

export function bounds(def: Pick<WorkflowDefinition, 'nodes'>) {
  if (!def.nodes.length) return { minX: 0, minY: 0, maxX: NODE_W, maxY: NODE_H };
  const xs = def.nodes.map((n) => n.x ?? 0);
  const ys = def.nodes.map((n) => n.y ?? 0);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs) + NODE_W, maxY: Math.max(...ys) + NODE_H };
}

/** Viewport that shows every node inside a `width` × `height` canvas with a margin. */
export function fitViewport(def: Pick<WorkflowDefinition, 'nodes'>, width: number, height: number, margin = 48): Viewport {
  const b = bounds(def);
  const w = b.maxX - b.minX;
  const h = b.maxY - b.minY;
  const zoom = clamp(Math.min((width - margin * 2) / Math.max(w, 1), (height - margin * 2) / Math.max(h, 1)), ZOOM_MIN, 1.25);
  return { zoom: round2(zoom), x: Math.round((width - w * zoom) / 2 - b.minX * zoom), y: Math.round((height - h * zoom) / 2 - b.minY * zoom) };
}

/** Zoom around a screen point so the point under the cursor stays put. */
export function zoomAt(v: Viewport, factor: number, px: number, py: number): Viewport {
  const zoom = clamp(round2(v.zoom * factor), ZOOM_MIN, ZOOM_MAX);
  const k = zoom / v.zoom;
  return { zoom, x: Math.round(px - (px - v.x) * k), y: Math.round(py - (py - v.y) * k) };
}
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Edge geometry: from the bottom of the source (spread by port) to the top of the target. */
export function edgePath(from: DefinitionNode, to: DefinitionNode, portIndex: number, portCount: number) {
  const sx = (from.x ?? 0) + (NODE_W * (portIndex + 1)) / (portCount + 1);
  const sy = (from.y ?? 0) + NODE_H;
  const tx = (to.x ?? 0) + NODE_W / 2;
  const ty = to.y ?? 0;
  const dy = Math.max(40, Math.abs(ty - sy) / 2);
  return { d: `M ${sx} ${sy} C ${sx} ${sy + dy}, ${tx} ${ty - dy}, ${tx} ${ty}`, sx, sy, tx, ty, mx: (sx + tx) / 2, my: (sy + ty) / 2 };
}

// ---------------------------------------------------------------- undo / redo

export interface History {
  past: WorkflowDefinition[];
  future: WorkflowDefinition[];
}
export const HISTORY_LIMIT = 100;
export const emptyHistory = (): History => ({ past: [], future: [] });

/** Records `previous` before a change. Consecutive moves of one node can be merged by the caller (`coalesce`). */
export function record(h: History, previous: WorkflowDefinition): History {
  return { past: [...h.past, previous].slice(-HISTORY_LIMIT), future: [] };
}
export function undo(h: History, current: WorkflowDefinition): { h: History; def: WorkflowDefinition } | null {
  if (!h.past.length) return null;
  return { h: { past: h.past.slice(0, -1), future: [current, ...h.future] }, def: h.past[h.past.length - 1] };
}
export function redo(h: History, current: WorkflowDefinition): { h: History; def: WorkflowDefinition } | null {
  if (!h.future.length) return null;
  return { h: { past: [...h.past, current].slice(-HISTORY_LIMIT), future: h.future.slice(1) }, def: h.future[0] };
}

// ---------------------------------------------------------------- server issues → canvas

export interface PlacedIssue {
  nodeId: string | null;
  edgeId: string | null;
  /** Config field (`content`), or `runtime.<key>`, or null for the node / edge as a whole. */
  field: string | null;
  message: string;
  code: string;
  severity: 'ERROR' | 'WARNING';
}

/** Maps server issue paths (`nodes[3].config.content`, `nodes[2].runtime.join`, `edges[4].to`) to what they name. */
export function placeIssues(def: WorkflowDefinition, issues: Array<{ path?: string; field?: string; message: string; code?: string; severity?: string }>): PlacedIssue[] {
  return issues.map((i) => {
    const path = i.field || i.path || '';
    const base = { message: i.message, code: i.code || 'INVALID', severity: (i.severity === 'WARNING' ? 'WARNING' : 'ERROR') as 'ERROR' | 'WARNING' };
    const n = /^nodes\[(\d+)\](?:\.(config|runtime)(?:\.([A-Za-z0-9_]+))?)?/.exec(path);
    if (n) {
      const node = def.nodes[Number(n[1])];
      const field = n[2] === 'runtime' ? `runtime${n[3] ? `.${n[3]}` : ''}` : n[3] ?? null;
      return { ...base, nodeId: node?.id ?? null, edgeId: null, field };
    }
    const e = /^edges\[(\d+)\](?:\.(\w+))?/.exec(path);
    if (e) return { ...base, nodeId: null, edgeId: def.edges[Number(e[1])]?.id ?? null, field: e[2] ?? null };
    return { ...base, nodeId: null, edgeId: null, field: path || null };
  });
}

// ---------------------------------------------------------------- variables

/**
 * Nodes certainly run before `nodeId` whenever it runs (mirrors the server's graph analysis: ANY joins keep only what
 * every input guarantees, ALL joins keep what any input guarantees).
 */
export function guaranteedBefore(def: WorkflowDefinition, nodeId: string): Set<string> {
  const memo = new Map<string, Set<string>>();
  const visiting = new Set<string>();
  const of = (id: string): Set<string> => {
    const hit = memo.get(id);
    if (hit) return hit;
    if (visiting.has(id)) return new Set();
    visiting.add(id);
    const node = def.nodes.find((n) => n.id === id);
    const ins = def.edges.filter((e) => e.to === id).map((e) => new Set([...Array.from(of(e.from)), e.from]));
    let out: Set<string>;
    if (!ins.length) out = new Set();
    else if (node?.runtime?.join === 'ALL') out = new Set(ins.flatMap((s) => Array.from(s)));
    else out = new Set(Array.from(ins[0]).filter((x) => ins.every((s) => s.has(x))));
    visiting.delete(id);
    memo.set(id, out);
    return out;
  };
  return of(nodeId);
}

/** Values a step may insert: trigger outputs, and outputs of steps that have certainly run before it. */
export function variablesAt(def: WorkflowDefinition, nodeId: string, caps: Map<string, Capability>): Array<{ token: string; label: string; group: string }> {
  const out: Array<{ token: string; label: string; group: string }> = [];
  const trigger = def.nodes.find((n) => n.kind === 'TRIGGER');
  const tc = trigger && caps.get(capKey(trigger.capability));
  for (const o of tc?.outputs || []) out.push({ token: `{{trigger.${o.name}}}`, label: o.label, group: 'Trigger' });
  if (trigger?.capability.key === 'automations.trigger.webhook' && Array.isArray(trigger.config.payloadSchema)) {
    for (const f of trigger.config.payloadSchema) {
      if (f && typeof f === 'object' && !Array.isArray(f) && typeof f.name === 'string' && f.name) {
        out.push({ token: `{{trigger.payload.${f.name}}}`, label: `Webhook · ${f.name}`, group: 'Trigger' });
      }
    }
  }
  const sure = guaranteedBefore(def, nodeId);
  for (const n of def.nodes) {
    if (n.kind === 'TRIGGER' || !sure.has(n.id)) continue;
    const c = caps.get(capKey(n.capability));
    for (const o of c?.outputs || []) out.push({ token: `{{nodes.${n.id}.${o.name}}}`, label: o.label, group: n.name || c?.title || n.id });
  }
  return out;
}

function mapSpecToConditionType(spec: Pick<FieldSpec, 'type' | 'enum'>): { type: ConditionFieldType; options?: string[] } {
  if (spec.type === 'enum' && spec.enum?.length) return { type: 'enum', options: spec.enum };
  if (spec.type === 'integer' || spec.type === 'number') return { type: 'number' };
  if (spec.type === 'boolean') return { type: 'boolean' };
  if (spec.type === 'datetime') return { type: 'date' };
  return { type: 'text' };
}

const BASE_TASK_CONDITION_FIELDS: ConditionFieldSpec[] = [
  { path: 'task.priority', label: 'Priority', type: 'enum', options: ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'], group: 'Task' },
  { path: 'task.statusCategory', label: 'Status group', type: 'enum', options: ['NOT_STARTED', 'ACTIVE', 'DONE', 'CANCELLED'], group: 'Task' },
  { path: 'task.dueDate', label: 'Due date', type: 'date', group: 'Task' },
  { path: 'task.title', label: 'Title', type: 'text', group: 'Task' },
  { path: 'task.projectId', label: 'Project', type: 'id', group: 'Task' },
  { path: 'task.departmentId', label: 'Department', type: 'id', group: 'Task' },
  { path: 'task.assigneeIds', label: 'Assignees', type: 'ids', group: 'Task' },
];

/**
 * Typed branch fields available to a condition node on the canvas: task fields, calendar checks, trigger/webhook
 * outputs, and outputs of upstream steps guaranteed to have run on every path leading here.
 */
export function conditionFieldsAt(def: WorkflowDefinition, nodeId: string, caps: Map<string, Capability>): ConditionFieldSpec[] {
  const seen = new Set<string>();
  const out: ConditionFieldSpec[] = [];
  const push = (f: ConditionFieldSpec) => {
    if (!seen.has(f.path)) {
      seen.add(f.path);
      out.push(f);
    }
  };
  for (const f of BASE_TASK_CONDITION_FIELDS) push(f);
  push({ path: 'task.statusId', label: 'Status', type: 'id', group: 'Task' });
  push({ path: 'task.assigneeCount', label: 'Assignee count', type: 'number', group: 'Task' });
  push({ path: 'now', label: 'Current time / calendar', type: 'calendar', group: 'Calendar' });

  const trigger = def.nodes.find((n) => n.kind === 'TRIGGER');
  const tc = trigger && caps.get(capKey(trigger.capability));
  for (const o of tc?.outputs || []) {
    push({ path: `trigger.${o.name}`, label: o.label, ...mapSpecToConditionType(o), group: 'Trigger' });
  }
  if (trigger?.capability.key === 'automations.trigger.webhook' && Array.isArray(trigger.config.payloadSchema)) {
    for (const f of trigger.config.payloadSchema) {
      if (f && typeof f === 'object' && !Array.isArray(f) && typeof f.name === 'string' && f.name) {
        push({
          path: `trigger.payload.${f.name}`,
          label: `Payload · ${f.name}`,
          ...mapSpecToConditionType({ type: String(f.type || 'string') }),
          group: 'Webhook payload',
        });
      }
    }
  }
  const sure = guaranteedBefore(def, nodeId);
  for (const n of def.nodes) {
    if (n.kind === 'TRIGGER' || !sure.has(n.id)) continue;
    const c = caps.get(capKey(n.capability));
    const group = n.name || c?.title || n.id;
    for (const o of c?.outputs || []) {
      push({ path: `nodes.${n.id}.${o.name}`, label: `${group} · ${o.label}`, ...mapSpecToConditionType(o), group: 'Earlier steps' });
    }
  }
  return out;
}

// ---------------------------------------------------------------- local recovery

export interface Recovery {
  ruleId: string | null;
  baseRevision: number;
  savedAt: string;
  name: string;
  definition: WorkflowDefinition;
}
export const recoveryKey = (ruleId: string | null, workspaceId: string) => `intellix.automation.advanced.${workspaceId}.${ruleId ?? 'new'}`;

export function parseRecovery(raw: string | null): Recovery | null {
  if (!raw) return null;
  try {
    const r = JSON.parse(raw) as Recovery;
    if (!r || typeof r !== 'object' || !r.definition || !Array.isArray(r.definition.nodes) || typeof r.baseRevision !== 'number') return null;
    return r;
  } catch {
    return null;
  }
}

/** Order-insensitive equality of two definitions, used to tell whether a recovery copy holds anything new. */
export function sameDefinition(a: WorkflowDefinition | null, b: WorkflowDefinition | null): boolean {
  return canonical(a) === canonical(b);
}
function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

export function emptyAdvancedDefinition(trigger: Capability | undefined, timezone?: string): WorkflowDefinition {
  const t = trigger ?? ({ key: 'automations.trigger.manual', version: 1, kind: 'TRIGGER' } as Capability);
  return {
    schemaVersion: 1,
    scope: { type: 'WORKSPACE', id: null },
    policy: { onActionFailure: 'STOP_ON_FAILURE', policyRefs: [] },
    nodes: [{ id: 'trigger', kind: 'TRIGGER', capability: { key: t.key, version: t.version }, config: defaultConfig(t, timezone), x: 0, y: 0 }],
    edges: [],
    presentation: { builder: 'WEB' },
  };
}

export type { DefinitionEdge, DefinitionNode };
