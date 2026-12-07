/**
 * Automation Studio — canvas editing model for the full-screen builder (docs/architecture/AUTOMATION_STUDIO_EDITOR.md).
 * Pure functions over the schema v1 definition, with type-only imports so they run under `node --test`.
 *
 * Nothing here decides validity, availability or price: those come from the server (capability contract, validator,
 * estimate, simulation, run view). This file only classifies what the server returned for display, and performs
 * layout-safe edits (multi-select, clipboard, alignment, splicing a step into a connection).
 */
import type { Capability, CapabilityRef, DefinitionEdge, DefinitionNode, JsonObject, WorkflowDefinition } from './studio';

export const GRID = 16;
export const NODE_W = 216;
export const NODE_H = 68;

// ---------------------------------------------------------------- semantic node variants

export type NodeVariant =
  | 'trigger'
  | 'schedule'
  | 'condition'
  | 'branch'
  | 'delay'
  | 'approval'
  | 'task'
  | 'project'
  | 'attendance'
  | 'hrms'
  | 'notification'
  | 'report'
  | 'ai'
  | 'integration'
  | 'organization'
  | 'flow'
  | 'end';

export interface VariantMeta {
  label: string;
  /** Icon name resolved by the UI (lucide). */
  icon: string;
  /** Restrained accent: one Tailwind colour family per group, used only for the icon chip and left rule. */
  tone: 'neutral' | 'blue' | 'violet' | 'amber' | 'emerald' | 'rose' | 'sky' | 'teal' | 'slate';
}

export const VARIANT_META: Record<NodeVariant, VariantMeta> = {
  trigger: { label: 'Trigger', icon: 'Zap', tone: 'neutral' },
  schedule: { label: 'Schedule', icon: 'CalendarClock', tone: 'neutral' },
  condition: { label: 'Condition', icon: 'GitBranch', tone: 'amber' },
  branch: { label: 'Branch', icon: 'Split', tone: 'amber' },
  delay: { label: 'Delay', icon: 'Timer', tone: 'slate' },
  approval: { label: 'Approval', icon: 'ShieldCheck', tone: 'violet' },
  task: { label: 'Task', icon: 'CheckSquare', tone: 'blue' },
  project: { label: 'Project', icon: 'FolderKanban', tone: 'blue' },
  attendance: { label: 'Attendance', icon: 'Clock', tone: 'teal' },
  hrms: { label: 'HRMS', icon: 'Users', tone: 'teal' },
  notification: { label: 'Notification', icon: 'Send', tone: 'sky' },
  report: { label: 'Report', icon: 'FileBarChart', tone: 'slate' },
  ai: { label: 'AI', icon: 'Sparkles', tone: 'violet' },
  integration: { label: 'Integration', icon: 'Plug', tone: 'emerald' },
  organization: { label: 'Organization', icon: 'Building2', tone: 'slate' },
  flow: { label: 'Flow', icon: 'Workflow', tone: 'slate' },
  end: { label: 'End', icon: 'CircleStop', tone: 'neutral' },
};

const prefix = (key: string) => key.split('.')[0];

/** Variant of a capability (or a node whose capability the server no longer lists). */
export function variantOf(ref: Pick<CapabilityRef, 'key'>, kind: Capability['kind']): NodeVariant {
  const key = ref.key;
  if (kind === 'CONDITION') return 'condition';
  if (kind === 'TRIGGER') return key === 'automations.trigger.schedule' ? 'schedule' : 'trigger';
  if (key === 'flow.delay') return 'delay';
  if (key === 'flow.wait_for_approval') return 'approval';
  if (key === 'flow.wait_for_event') return 'delay';
  if (key.startsWith('flow.')) return 'flow';
  const p = prefix(key);
  if (p === 'tasks') return 'task';
  if (p === 'projects') return 'project';
  if (p === 'attendance' || p === 'hr' || p === 'leave' || p === 'location') return 'attendance';
  if (p === 'hrms' || p === 'payroll') return 'hrms';
  if (p === 'notifications' || p === 'channels') return 'notification';
  if (p === 'approvals') return 'approval';
  if (p === 'reports') return 'report';
  if (p === 'ai') return 'ai';
  if (p === 'integrations' || p === 'calendar' || key === 'automations.trigger.webhook') return 'integration';
  if (p === 'departments' || p === 'workspace' || p === 'billing') return 'organization';
  return 'flow';
}

// ---------------------------------------------------------------- node library

export type LibraryGroup = 'Triggers' | 'Logic' | 'Tasks & projects' | 'Attendance & HR' | 'Messages' | 'Approvals' | 'AI' | 'Integrations' | 'Reports' | 'Organization';
export const LIBRARY_GROUPS: LibraryGroup[] = ['Triggers', 'Logic', 'Tasks & projects', 'Attendance & HR', 'Messages', 'Approvals', 'AI', 'Integrations', 'Reports', 'Organization'];

export function libraryGroupOf(c: Pick<Capability, 'key' | 'kind'>): LibraryGroup {
  if (c.kind === 'TRIGGER') return 'Triggers';
  const v = variantOf(c, c.kind);
  switch (v) {
    case 'condition':
    case 'branch':
    case 'delay':
    case 'flow':
      return c.key === 'flow.wait_for_approval' ? 'Approvals' : 'Logic';
    case 'approval':
      return 'Approvals';
    case 'task':
    case 'project':
      return 'Tasks & projects';
    case 'attendance':
    case 'hrms':
      return 'Attendance & HR';
    case 'notification':
      return 'Messages';
    case 'ai':
      return 'AI';
    case 'integration':
      return 'Integrations';
    case 'report':
      return 'Reports';
    default:
      return 'Organization';
  }
}

/** Module label for the library's module filter (server `ownerModule`, normalised). */
export function moduleLabel(ownerModule: string): string {
  const m = ownerModule.toLowerCase();
  const known: Record<string, string> = { hr: 'Attendance', hrms: 'HRMS', ai: 'AI', automations: 'Automations', tasks: 'Tasks', projects: 'Projects', notifications: 'Notifications', integrations: 'Integrations', reports: 'Reports', departments: 'Departments', workspace: 'Workspace', billing: 'Billing', approvals: 'Approvals' };
  return known[m] ?? ownerModule.charAt(0).toUpperCase() + ownerModule.slice(1);
}

/** Library entries the editor offers: legacy-only shims are never added to Studio graphs. */
export const isListable = (c: Pick<Capability, 'key'>) => !c.key.startsWith('automations.legacy.');

/**
 * Search ranking for the library and the quick picker: exact title, title prefix, word prefix, title substring,
 * then description / module. Empty query keeps the server's order. Ties keep the original order.
 */
export function searchCapabilities<T extends Pick<Capability, 'title' | 'description' | 'ownerModule' | 'key'>>(items: T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return items.slice();
  const score = (c: T): number => {
    const t = c.title.toLowerCase();
    if (t === q) return 0;
    if (t.startsWith(q)) return 1;
    if (t.split(/[\s/·-]+/).some((w) => w.startsWith(q))) return 2;
    if (t.includes(q)) return 3;
    const rest = `${c.description} ${moduleLabel(c.ownerModule)} ${c.key}`.toLowerCase();
    if (rest.includes(q)) return 4;
    // Every word of a multi-word query somewhere
    const words = q.split(/\s+/).filter(Boolean);
    if (words.length > 1 && words.every((w) => `${t} ${rest}`.includes(w))) return 5;
    return -1;
  };
  return items
    .map((c, i) => ({ c, i, s: score(c) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s || a.i - b.i)
    .map((x) => x.c);
}

// ---------------------------------------------------------------- availability and chargeability (as the server says)

const REASON_TEXT: Record<string, string> = {
  NOT_IMPLEMENTED: 'Not built yet',
  BILLING_CONTRACT_MISSING: 'Paid step: waiting for Central Wallet approval',
  INTEGRATION_RESOLVER_MISSING: 'Integration not set up on this server',
  INTEGRATION_NOT_CONNECTED: 'Connect the integration first',
  MODULE_NOT_ENTITLED: 'Not in your plan',
  FEATURE_NOT_ENTITLED: 'Feature not in your plan',
  WORKSPACE_READ_ONLY: 'Workspace is read-only',
  ENGINE_NOT_ACTIVE: 'Not available in this engine',
};
export const availabilityText = (reason: string) => REASON_TEXT[reason] ?? reason.charAt(0) + reason.slice(1).toLowerCase().replace(/_/g, ' ');

/** Where the user can fix a lock, when there is a place for it. */
export function availabilityLink(reason: string): { href: string; label: string } | null {
  if (reason === 'MODULE_NOT_ENTITLED' || reason === 'FEATURE_NOT_ENTITLED') return { href: '/billing', label: 'Plans' };
  if (reason === 'INTEGRATION_NOT_CONNECTED') return { href: '/integrations', label: 'Integrations' };
  return null;
}

export type Chargeability = { label: string; tone: 'free' | 'included' | 'metered' | 'external' | 'blocked'; detail: string };

/**
 * How a step is billed, from the capability's server-declared billing mode and availability. Amounts are never
 * derived here: the estimate endpoint quotes them, and only for people who can view billing.
 */
export function chargeabilityOf(c: Pick<Capability, 'billing' | 'availability' | 'key'>): Chargeability {
  const blocked = c.availability.reasons.includes('BILLING_CONTRACT_MISSING');
  switch (c.billing.mode) {
    case 'NONE':
      return { label: 'Free', tone: 'free', detail: 'No charge and no usage counted.' };
    case 'RUN_METER':
      return { label: 'Included', tone: 'included', detail: 'Counts toward your monthly automation runs only.' };
    case 'SERVICE_METERED':
      return { label: 'Metered', tone: 'metered', detail: `Billed by its own service (${c.billing.owner || c.billing.meterKey || 'service ledger'}), not per automation step.` };
    case 'PER_USE':
      return blocked
        ? { label: 'Paid · blocked', tone: 'blocked', detail: 'Charged per use through the Central Wallet. Blocked until the owner approves the wallet contract (AUTO-BLK-001).' }
        : { label: 'Paid', tone: 'metered', detail: 'Charged per use from the workspace wallet at the price in force when the step runs.' };
    default:
      return { label: 'Unknown', tone: 'metered', detail: 'Billing for this step is not known.' };
  }
}

// ---------------------------------------------------------------- recents and favourites

export const libraryStorageKey = (workspaceId: string, kind: 'recent' | 'favourite') => `intellix.automation.library.${kind}.${workspaceId}`;

export function pushRecent(list: string[], id: string, max = 6): string[] {
  return [id, ...list.filter((x) => x !== id)].slice(0, max);
}
export function toggleFavourite(list: string[], id: string): string[] {
  return list.includes(id) ? list.filter((x) => x !== id) : [...list, id];
}
export function parseIdList(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v = JSON.parse(raw) as unknown;
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string').slice(0, 50) : [];
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------- node status for the canvas

export type NodeHealth = 'invalid' | 'incomplete' | 'warning' | 'unavailable' | 'valid';

const empty = (v: unknown) => v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);

/** Required inputs left empty (client-side hint; the server decides on save / check). */
export function missingInputs(node: Pick<DefinitionNode, 'config' | 'kind'>, cap: Pick<Capability, 'inputs'> | undefined): string[] {
  if (!cap) return [];
  return cap.inputs.filter((f) => f.required && f.type !== 'object[]' && empty(node.config[f.name])).map((f) => f.label);
}

export function nodeHealth(
  node: Pick<DefinitionNode, 'id' | 'config' | 'kind'>,
  cap: Pick<Capability, 'inputs' | 'availability'> | undefined,
  issues: Array<{ nodeId: string | null; severity: 'ERROR' | 'WARNING' }>,
): NodeHealth {
  const mine = issues.filter((i) => i.nodeId === node.id);
  if (mine.some((i) => i.severity === 'ERROR')) return 'invalid';
  if (!cap || cap.availability.state !== 'AVAILABLE') return 'unavailable';
  if (missingInputs(node, cap).length) return 'incomplete';
  if (mine.length) return 'warning';
  return 'valid';
}

// ---------------------------------------------------------------- selection, clipboard, bulk edits

const uniqueId = (prefixText: string, used: Set<string>) => {
  for (let i = 1; ; i++) {
    const id = `${prefixText}-${i}`;
    if (!used.has(id)) {
      used.add(id);
      return id;
    }
  }
};
const baseOf = (id: string) => id.replace(/-\d+$/, '') || 'step';

export interface Clipboard {
  kind: 'intellix.automation.clipboard';
  version: 1;
  nodes: DefinitionNode[];
  edges: DefinitionEdge[];
}

/** Copies the selected steps and the connections between them. The trigger is never copied. */
export function copySelection(def: WorkflowDefinition, ids: Iterable<string>): Clipboard | null {
  const set = new Set(ids);
  const nodes = def.nodes.filter((n) => set.has(n.id) && n.kind !== 'TRIGGER');
  if (!nodes.length) return null;
  const kept = new Set(nodes.map((n) => n.id));
  const edges = def.edges.filter((e) => kept.has(e.from) && kept.has(e.to));
  return { kind: 'intellix.automation.clipboard', version: 1, nodes: JSON.parse(JSON.stringify(nodes)), edges: JSON.parse(JSON.stringify(edges)) };
}

export function parseClipboard(raw: string | null | undefined): Clipboard | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as Clipboard;
    if (v?.kind !== 'intellix.automation.clipboard' || !Array.isArray(v.nodes) || !Array.isArray(v.edges)) return null;
    if (v.nodes.some((n) => !n || typeof n.id !== 'string' || !n.capability || typeof n.capability.key !== 'string' || n.kind === 'TRIGGER')) return null;
    return v;
  } catch {
    return null;
  }
}

/** Pastes with fresh ids, offset from the originals. Returns the new node ids (to select them). */
export function pasteClipboard(def: WorkflowDefinition, clip: Clipboard, offset = { x: GRID * 2, y: GRID * 2 }): { def: WorkflowDefinition; ids: string[] } {
  const used = new Set(def.nodes.map((n) => n.id));
  const usedEdges = new Set(def.edges.map((e) => e.id));
  const map = new Map<string, string>();
  const nodes = clip.nodes.map((n) => {
    const id = uniqueId(baseOf(n.id), used);
    map.set(n.id, id);
    return { ...JSON.parse(JSON.stringify(n)), id, x: Math.round((n.x ?? 0) + offset.x), y: Math.round((n.y ?? 0) + offset.y) } as DefinitionNode;
  });
  const edges = clip.edges
    .filter((e) => map.has(e.from) && map.has(e.to))
    .map((e) => ({ ...e, id: uniqueId(`e-${map.get(e.from)}-${map.get(e.to)}`.slice(0, 60), usedEdges), from: map.get(e.from) as string, to: map.get(e.to) as string }));
  return { def: { ...def, nodes: [...def.nodes, ...nodes], edges: [...def.edges, ...edges] }, ids: nodes.map((n) => n.id) };
}

export function duplicateNodes(def: WorkflowDefinition, ids: Iterable<string>) {
  const clip = copySelection(def, ids);
  return clip ? pasteClipboard(def, clip) : { def, ids: [] as string[] };
}

/** Removes steps and every connection touching them. The trigger stays. */
export function removeNodes(def: WorkflowDefinition, ids: Iterable<string>): WorkflowDefinition {
  const set = new Set(Array.from(ids).filter((id) => def.nodes.find((n) => n.id === id)?.kind !== 'TRIGGER'));
  if (!set.size) return def;
  return { ...def, nodes: def.nodes.filter((n) => !set.has(n.id)), edges: def.edges.filter((e) => !set.has(e.from) && !set.has(e.to)) };
}

/** Moves several steps by the same offset from where they started (positions only). */
export function moveNodesFrom(def: WorkflowDefinition, origin: Map<string, { x: number; y: number }>, dx: number, dy: number): WorkflowDefinition {
  return { ...def, nodes: def.nodes.map((n) => (origin.has(n.id) ? { ...n, x: Math.round((origin.get(n.id) as { x: number }).x + dx), y: Math.round((origin.get(n.id) as { y: number }).y + dy) } : n)) };
}

export const snap = (v: number, grid = GRID) => Math.round(v / grid) * grid;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export function normRect(a: { x: number; y: number }, b: { x: number; y: number }): Rect {
  return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(a.x - b.x), h: Math.abs(a.y - b.y) };
}
/** Steps that overlap a world-space rectangle (box select). */
export function nodesInRect(def: Pick<WorkflowDefinition, 'nodes'>, r: Rect): string[] {
  return def.nodes
    .filter((n) => {
      const x = n.x ?? 0;
      const y = n.y ?? 0;
      return x < r.x + r.w && x + NODE_W > r.x && y < r.y + r.h && y + NODE_H > r.y;
    })
    .map((n) => n.id);
}

export interface Guide {
  axis: 'x' | 'y';
  at: number;
}
/**
 * Alignment while dragging: if the moved box's left/centre/right (or top/middle/bottom) is within `tolerance` of
 * another step's, it snaps to it and a guide is drawn. Otherwise it snaps to the grid.
 */
export function alignTo(def: Pick<WorkflowDefinition, 'nodes'>, moving: Set<string>, x: number, y: number, tolerance = 6): { x: number; y: number; guides: Guide[] } {
  const others = def.nodes.filter((n) => !moving.has(n.id));
  let bestX: { d: number; x: number; at: number } | null = null;
  let bestY: { d: number; y: number; at: number } | null = null;
  const xs = (left: number) => [left, left + NODE_W / 2, left + NODE_W];
  const ys = (top: number) => [top, top + NODE_H / 2, top + NODE_H];
  for (const o of others) {
    const ox = xs(o.x ?? 0);
    const oy = ys(o.y ?? 0);
    xs(x).forEach((v, i) => {
      for (const t of ox) {
        const d = Math.abs(v - t);
        if (d <= tolerance && (!bestX || d < bestX.d)) bestX = { d, x: x + (t - v), at: t };
      }
      void i;
    });
    ys(y).forEach((v) => {
      for (const t of oy) {
        const d = Math.abs(v - t);
        if (d <= tolerance && (!bestY || d < bestY.d)) bestY = { d, y: y + (t - v), at: t };
      }
    });
  }
  const guides: Guide[] = [];
  const bx = bestX as { d: number; x: number; at: number } | null;
  const by = bestY as { d: number; y: number; at: number } | null;
  if (bx) guides.push({ axis: 'x', at: bx.at });
  if (by) guides.push({ axis: 'y', at: by.at });
  return { x: Math.round(bx ? bx.x : snap(x)), y: Math.round(by ? by.y : snap(y)), guides };
}

// ---------------------------------------------------------------- splice a step into a connection

function reaches(def: Pick<WorkflowDefinition, 'edges'>, from: string, to: string): boolean {
  const stack = [from];
  const seen = new Set<string>();
  while (stack.length) {
    const id = stack.pop() as string;
    if (id === to) return true;
    for (const e of def.edges) if (e.from === id && !seen.has(e.to)) {
      seen.add(e.to);
      stack.push(e.to);
    }
  }
  return false;
}

/**
 * Inserts an existing (unconnected) step into a connection: from → step on the connection's port, then step → to.
 * A condition continues on its `true` exit. Refused when it would loop.
 */
export function spliceIntoEdge(def: WorkflowDefinition, edgeId: string, nodeId: string): { def: WorkflowDefinition } | { error: string } {
  const edge = def.edges.find((e) => e.id === edgeId);
  const node = def.nodes.find((n) => n.id === nodeId);
  if (!edge || !node) return { error: 'That connection or step no longer exists.' };
  if (node.kind === 'TRIGGER') return { error: 'A trigger cannot go in the middle of a workflow.' };
  if (nodeId === edge.from || nodeId === edge.to) return { error: 'That step is already on this connection.' };
  const without = { ...def, edges: def.edges.filter((e) => e.id !== edgeId) };
  if (reaches(without, edge.to, nodeId)) return { error: 'That would make the workflow loop back on itself.' };
  const used = new Set(def.edges.map((e) => e.id));
  const outPort = node.kind === 'CONDITION' ? 'true' : 'next';
  const a: DefinitionEdge = { id: uniqueId(`e-${edge.from}-${nodeId}`.slice(0, 60), used), from: edge.from, to: nodeId, port: edge.port ?? 'next' };
  const b: DefinitionEdge = { id: uniqueId(`e-${nodeId}-${edge.to}`.slice(0, 60), used), from: nodeId, to: edge.to, port: outPort };
  const nx = Math.round(((def.nodes.find((n) => n.id === edge.from)?.x ?? 0) + (def.nodes.find((n) => n.id === edge.to)?.x ?? 0)) / 2);
  const fromY = def.nodes.find((n) => n.id === edge.from)?.y ?? 0;
  // Push everything below the insertion point down one row so the new step has room
  const shiftFrom = fromY + NODE_H;
  const room = NODE_H + 72;
  const nodes = without.nodes.map((n) => {
    if (n.id === nodeId) return { ...n, x: nx, y: Math.round(fromY + room) };
    return (n.y ?? 0) > shiftFrom ? { ...n, y: Math.round((n.y ?? 0) + room) } : n;
  });
  return { def: { ...without, nodes, edges: [...without.edges, a, b] } };
}

// ---------------------------------------------------------------- run states on nodes

export type RunState = 'running' | 'completed' | 'failed' | 'waiting' | 'skipped';

/** Live run step status (server `automation_step_runs.status`) → node state. */
export function runStateOfStep(status: string): RunState | null {
  switch (status) {
    case 'SUCCEEDED':
      return 'completed';
    case 'FAILED':
    case 'DEAD_LETTER':
      return 'failed';
    case 'RUNNING':
    case 'READY':
      return 'running';
    case 'WAITING':
    case 'HELD':
    case 'PENDING':
      return 'waiting';
    case 'SKIPPED':
    case 'CANCELLED':
      return 'skipped';
    default:
      return null;
  }
}

/** Simulation step status (Testing Studio) → node state. */
export function runStateOfSimulation(status: string): RunState | null {
  switch (status) {
    case 'WOULD_RUN':
      return 'completed';
    case 'WOULD_FAIL':
      return 'failed';
    case 'WOULD_PAUSE':
      return 'waiting';
    case 'WOULD_SKIP':
    case 'NOT_REACHED':
    case 'WOULD_NOT_RUN':
      return 'skipped';
    default:
      return null;
  }
}

// ---------------------------------------------------------------- publish review

export type IssueArea = 'Graph' | 'Connections' | 'Fields' | 'Permissions' | 'Availability & limits' | 'Integrations' | 'Spending';

/** Groups validator codes (backend `definition-validator.ts`, `graph-analysis.ts`) for the publish summary. */
export function issueArea(i: { code?: string | null; path?: string | null; field?: string | null }): IssueArea {
  const code = (i.code || '').toUpperCase();
  const path = i.field || i.path || '';
  if (/BUDGET|SPEND|COST|FUNDS|WALLET|PRICE|CHARGE|BILLING|FALLBACK_EXIT/.test(code)) return 'Spending';
  if (/NOT_PERMITTED|PERMISSION|FORBIDDEN/.test(code)) return 'Permissions';
  if (/INTEGRATION|CHANNEL|TEMPLATE|CONNECTION/.test(code)) return 'Integrations';
  if (/CAPABILITY_UNAVAILABLE|ENTITLE|QUOTA|LIMIT|TOO_MANY|TOO_WIDE|NOT_IN_LEGACY/.test(code)) return 'Availability & limits';
  if (/^EDGE|TIMEOUT_PATH|JOIN_/.test(code) || /^edges\[/.test(path)) return 'Connections';
  if (/^CONFIG_|^VARIABLE|NODE_CONFIG|SCHEDULE_|RUNTIME_POLICY|NODE_NAME|WEBHOOK_FIELD/.test(code) || /^nodes\[\d+\]\.(config|runtime)/.test(path)) return 'Fields';
  return 'Graph';
}

export function groupIssues<T extends { code?: string | null; path?: string | null; field?: string | null }>(issues: T[]): Array<{ area: IssueArea; items: T[] }> {
  const order: IssueArea[] = ['Graph', 'Connections', 'Fields', 'Permissions', 'Availability & limits', 'Integrations', 'Spending'];
  const by = new Map<IssueArea, T[]>();
  for (const i of issues) {
    const a = issueArea(i);
    by.set(a, [...(by.get(a) || []), i]);
  }
  return order.filter((a) => by.has(a)).map((a) => ({ area: a, items: by.get(a) as T[] }));
}

// ---------------------------------------------------------------- semantic comparison

/** What runs, without layout: positions, step labels and presentation are ignored (as the server's semantic hash does). */
export function semanticKey(def: WorkflowDefinition | null | undefined): string {
  if (!def) return '';
  const canon = (v: unknown): string => {
    if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
    }
    return JSON.stringify(v ?? null);
  };
  const nodes = def.nodes.map(({ x: _x, y: _y, name: _n, ...rest }) => rest).sort((a, b) => a.id.localeCompare(b.id));
  const edges = def.edges.map((e) => ({ from: e.from, to: e.to, port: e.port ?? 'next' })).sort((a, b) => `${a.from}${a.to}${a.port}`.localeCompare(`${b.from}${b.to}${b.port}`));
  return canon({ schemaVersion: def.schemaVersion, scope: def.scope, policy: def.policy, nodes, edges });
}

/** Same behaviour and same layout (positions, labels): used to stop store ↔ definition sync loops. */
export function sameLayoutAndSemantics(a: WorkflowDefinition, b: WorkflowDefinition): boolean {
  if (semanticKey(a) !== semanticKey(b)) return false;
  const layout = (d: WorkflowDefinition) => d.nodes.map((n) => `${n.id}:${Math.round(n.x ?? 0)},${Math.round(n.y ?? 0)}:${n.name ?? ''}`).sort().join('|');
  return layout(a) === layout(b);
}

// ---------------------------------------------------------------- autosave

export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'error' | 'conflict' | 'offline-copy';

/** Whether autosave may write now: a named, saved rule with changes, nothing in flight, no unresolved conflict. */
export function canAutosave(s: { ruleId: string | null; name: string; dirty: boolean; state: SaveState; readOnly: boolean }): boolean {
  return Boolean(s.ruleId) && Boolean(s.name.trim()) && s.dirty && !s.readOnly && s.state !== 'saving' && s.state !== 'conflict';
}

export type { JsonObject };
