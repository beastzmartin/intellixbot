/**
 * Automation Studio ↔ Workflow Builder SDK mapping (DEC-272). The engine's schema v1 definition stays the source of
 * truth; the SDK store mirrors it for the canvas and palette. Every Studio field travels in
 * `node.data.properties.studio`, so a round trip changes nothing the server sees. Type-only imports: runs under
 * `node --test`.
 */
import type { PaletteItemOrGroup, WorkflowBuilderEdge, WorkflowBuilderNode } from '@workflowbuilder/sdk';
import type { Capability, DefinitionEdge, DefinitionNode, JsonObject, WorkflowDefinition } from './studio';
import { LIBRARY_GROUPS, isListable, libraryGroupOf, variantOf, type NodeVariant } from './canvas.ts';

const capId = (r: { key: string; version: number }) => `${r.key}@${r.version}`;
const UNKNOWN_TYPE = 'studio.unknown';

/** Phosphor icon names (SDK `WBIcon`) per node variant. */
export const variantForIcon = (icon: string | undefined): NodeVariant | null => {
  const hit = (Object.entries(WB_ICON) as Array<[NodeVariant, string]>).find(([, v]) => v === icon);
  return hit ? hit[0] : null;
};

export const WB_ICON: Record<NodeVariant, string> = {
  trigger: 'Lightning',
  schedule: 'CalendarDots',
  condition: 'GitBranch',
  branch: 'ArrowsSplit',
  delay: 'Timer',
  approval: 'SealCheck',
  task: 'CheckSquare',
  project: 'Kanban',
  attendance: 'ClockUser',
  hrms: 'UsersThree',
  notification: 'PaperPlaneTilt',
  report: 'ChartBar',
  ai: 'Sparkle',
  integration: 'PlugsConnected',
  organization: 'Buildings',
  flow: 'FlowArrow',
  end: 'StopCircle',
};

export interface StudioProps {
  kind: DefinitionNode['kind'];
  capability: { key: string; version: number };
  config: JsonObject;
  runtime?: JsonObject;
  /** Label the person typed; absent when the capability title is used. */
  name?: string;
}

/** Minimal schema: label/description for the SDK, the Studio payload opaque to it. */
const NODE_SCHEMA = {
  type: 'object',
  properties: {
    label: { type: 'string' },
    description: { type: 'string' },
    studio: { type: 'object', properties: {} },
  },
} as const;

export function defaultConfigFor(c: Capability, timezone?: string): JsonObject {
  if (c.key === 'automations.trigger.schedule') return { timezone: timezone || 'UTC', schedule: { kind: 'RECURRING', every: 'DAY', interval: 1, at: '09:00' } };
  if (c.key === 'automations.trigger.manual') return { resourceType: 'TASK' };
  if (c.key === 'core.condition.expression') return { expression: { op: 'AND', items: [{ path: 'task.priority', operator: 'EQUALS', value: 'HIGH' }] } };
  if (c.key === 'flow.delay') return { seconds: 3600 };
  return {};
}

/** Palette from the capability contract: available steps only, grouped like the engine's modules. */
export function paletteFrom(caps: Capability[], timezone?: string): PaletteItemOrGroup[] {
  const usable = caps.filter((c) => isListable(c) && c.availability.state === 'AVAILABLE');
  const groups: PaletteItemOrGroup[] = [];
  for (const g of LIBRARY_GROUPS) {
    const items = usable.filter((c) => libraryGroupOf(c) === g);
    if (!items.length) continue;
    groups.push({
      label: g,
      isOpen: g !== 'Triggers',
      groupItems: items.map((c) => ({
        type: capId(c),
        label: c.title,
        description: c.description,
        icon: WB_ICON[variantOf(c, c.kind)] as never,
        templateType: (c.kind === 'TRIGGER' ? 'start-node' : 'node') as never,
        isStartNode: c.kind === 'TRIGGER',
        schema: NODE_SCHEMA as never,
        defaultPropertiesData: {
          label: c.title,
          description: c.description,
          studio: { kind: c.kind, capability: { key: c.key, version: c.version }, config: defaultConfigFor(c, timezone) },
        } as never,
      })),
    });
  }
  return groups;
}

/** Template keys the canvas needs: every capability plus a fallback for unknown ones. */
export function templateKeys(caps: Capability[]): string[] {
  return [...caps.map(capId), UNKNOWN_TYPE];
}

export function defToWb(def: WorkflowDefinition, caps: Map<string, Capability>): { nodes: WorkflowBuilderNode[]; edges: WorkflowBuilderEdge[] } {
  const nodes = def.nodes.map((n): WorkflowBuilderNode => {
    const c = caps.get(capId(n.capability));
    const studio: StudioProps = { kind: n.kind, capability: n.capability, config: n.config, ...(n.runtime ? { runtime: n.runtime } : {}), ...(n.name ? { name: n.name } : {}) };
    return {
      id: n.id,
      // The SDK renders a node with the template registered under its React Flow type
      type: c ? capId(c) : UNKNOWN_TYPE,
      position: { x: n.x ?? 0, y: n.y ?? 0 },
      deletable: n.kind !== 'TRIGGER',
      data: {
        type: c ? capId(c) : capId(n.capability),
        icon: WB_ICON[variantOf(n.capability, n.kind)] as never,
        templateType: (n.kind === 'TRIGGER' ? 'start-node' : 'node') as never,
        isStartNode: n.kind === 'TRIGGER',
        properties: { label: n.name || c?.title || n.capability.key, description: c?.description ?? '', studio: studio as unknown as Record<string, unknown> },
      },
    };
  });
  const edges = def.edges.map((e): WorkflowBuilderEdge => {
    const port = e.port ?? 'next';
    return { id: e.id, source: e.from, target: e.to, sourceHandle: port, type: 'labelEdge', data: port === 'next' ? {} : { label: port } };
  });
  return { nodes, edges };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Reads Studio fields back. Nodes dropped from the palette carry the defaults set in `paletteFrom`. */
export function studioOf(node: Pick<WorkflowBuilderNode, 'data'>): StudioProps | null {
  const s = node.data?.properties?.studio;
  if (!isObj(s) || !isObj(s.capability) || typeof s.capability.key !== 'string') return null;
  const kind = s.kind === 'TRIGGER' || s.kind === 'CONDITION' || s.kind === 'ACTION' ? s.kind : null;
  if (!kind) return null;
  return {
    kind,
    capability: { key: s.capability.key, version: typeof s.capability.version === 'number' ? s.capability.version : 1 },
    config: isObj(s.config) ? (s.config as JsonObject) : {},
    ...(isObj(s.runtime) ? { runtime: s.runtime as JsonObject } : {}),
    ...(typeof s.name === 'string' && s.name ? { name: s.name } : {}),
  };
}

/**
 * Canvas state → definition. Keeps scope, policy and presentation from `base`. A label edited on the canvas becomes
 * the node name unless it equals the capability title. Edges without a known port use `next`.
 */
export function wbToDef(nodes: WorkflowBuilderNode[], edges: WorkflowBuilderEdge[], base: WorkflowDefinition, caps: Map<string, Capability>): WorkflowDefinition {
  const out: DefinitionNode[] = [];
  for (const n of nodes) {
    const s = studioOf(n);
    if (!s) continue;
    const c = caps.get(capId(s.capability));
    const label = typeof n.data?.properties?.label === 'string' ? n.data.properties.label.trim() : '';
    const name = s.name ?? (label && label !== c?.title ? label : undefined);
    out.push({
      id: n.id,
      kind: s.kind,
      capability: s.capability,
      config: s.config,
      ...(s.runtime && Object.keys(s.runtime).length ? { runtime: s.runtime } : {}),
      ...(name ? { name } : {}),
      x: Math.round(n.position.x),
      y: Math.round(n.position.y),
    });
  }
  const ids = new Set(out.map((n) => n.id));
  const outEdges: DefinitionEdge[] = edges
    .filter((e) => ids.has(e.source) && ids.has(e.target))
    .map((e) => ({ id: e.id, from: e.source, to: e.target, port: e.sourceHandle && !e.sourceHandle.includes(':') && e.sourceHandle !== 'source' ? e.sourceHandle : 'next' }));
  return { ...base, nodes: out, edges: outEdges };
}

const NODE_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/**
 * The SDK names new nodes with UUIDs; the engine wants ids that start with a letter (backend NODE_ID_PATTERN).
 * Renames such nodes to `<capability>-<n>` and rewires their edges. Returns null when nothing needs renaming.
 */
export function normalizeIds(nodes: WorkflowBuilderNode[], edges: WorkflowBuilderEdge[]): { nodes: WorkflowBuilderNode[]; edges: WorkflowBuilderEdge[] } | null {
  const bad = nodes.filter((n) => !NODE_ID.test(n.id));
  if (!bad.length) return null;
  const used = new Set(nodes.map((n) => n.id));
  const map = new Map<string, string>();
  for (const n of bad) {
    const key = studioOf(n)?.capability.key ?? 'step';
    const base = (key.split('.').pop() || 'step').replace(/[^A-Za-z0-9_-]/g, '-').replace(/^[^A-Za-z]+/, '').slice(0, 40) || 'step';
    let i = 1;
    while (used.has(`${base}-${i}`)) i++;
    const id = `${base}-${i}`;
    used.add(id);
    map.set(n.id, id);
  }
  return {
    nodes: nodes.map((n) => (map.has(n.id) ? { ...n, id: map.get(n.id) as string } : n)),
    edges: edges.map((e) => ({ ...e, source: map.get(e.source) ?? e.source, target: map.get(e.target) ?? e.target })),
  };
}

export { UNKNOWN_TYPE };
