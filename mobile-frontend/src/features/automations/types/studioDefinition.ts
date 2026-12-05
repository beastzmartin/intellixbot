/**
 * Automation Studio definition (schema v1) as mobile reads it. Mobile displays every definition, including advanced
 * graphs (branches, parallel paths, joins, waits, sub-workflows), and never rewrites one it cannot edit: a basic edit
 * is allowed only when `basicEditBlockers` is empty. Same rules as web simple mode
 * (web-frontend/src/lib/automations/studio.ts `simpleModeBlockers`, docs/architecture/AUTOMATION_STUDIO_ADVANCED.md §5).
 */

export type StudioJson = string | number | boolean | null | StudioJson[] | {[k: string]: StudioJson};

export interface StudioNode {
  id: string;
  kind: 'TRIGGER' | 'CONDITION' | 'ACTION';
  capability: {key: string; version: number};
  name?: string;
  config: Record<string, StudioJson>;
  x?: number;
  y?: number;
  runtime?: Record<string, StudioJson>;
}
export interface StudioEdge {
  id: string;
  from: string;
  to: string;
  port?: string;
}
export interface StudioDefinition {
  schemaVersion: 1;
  scope: {type: string; id: string | null};
  policy: {onActionFailure: string; policyRefs: string[]};
  nodes: StudioNode[];
  edges: StudioEdge[];
  presentation?: Record<string, StudioJson>;
}

const PORT_TEXT: Record<string, string> = {
  next: 'then',
  true: 'if yes',
  false: 'if no',
  timeout: 'if it times out',
  rejected: 'if rejected',
  failed: 'if it fails',
  fallback: 'if funds run short',
};

const isObj = (v: unknown): v is Record<string, StudioJson> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Why mobile cannot make a basic edit to this definition (empty = it can). */
export function basicEditBlockers(def: StudioDefinition): string[] {
  const out: string[] = [];
  const triggers = def.nodes.filter(n => n.kind === 'TRIGGER');
  if (triggers.length !== 1) {
    return ['It has no single trigger.'];
  }
  const conditions = def.nodes.filter(n => n.kind === 'CONDITION');
  if (conditions.length > 1) {
    out.push('It has more than one condition step.');
  }
  const cond = conditions[0];
  if (cond) {
    const e = cond.config.expression;
    if (
      cond.capability.key !== 'core.condition.expression' ||
      !isObj(e) ||
      (e.op !== 'AND' && e.op !== 'OR') ||
      !Array.isArray(e.items) ||
      e.items.some(x => !isObj(x) || 'op' in x)
    ) {
      out.push('Its conditions are nested.');
    }
  }
  if (def.edges.some(e => e.port && !['next', 'true'].includes(e.port))) {
    out.push('It has a branch or an exit other than the main path.');
  }
  for (const n of def.nodes) {
    if (n.kind === 'ACTION' && n.capability.key.startsWith('flow.') && n.capability.key !== 'flow.delay') {
      out.push('It waits or calls another automation.');
    }
    if (n.runtime && Object.keys(n.runtime).some(k => !['onInsufficientFunds', 'optional'].includes(k))) {
      out.push('A step has retry, timeout or join settings.');
    }
    if (def.edges.filter(e => e.from === n.id).length > 1) {
      out.push('It splits into parallel paths.');
    }
    if (def.edges.filter(e => e.to === n.id).length > 1) {
      out.push('Paths join back together.');
    }
  }
  return Array.from(new Set(out));
}

export interface StudioStepLine {
  nodeId: string;
  depth: number;
  /** How this step is reached from the step above it (`then`, `if yes`, `if it times out`, …). */
  via: string;
  title: string;
  kind: StudioNode['kind'];
  /** The step was already shown higher up (a join): listed once more as a reference, not expanded again. */
  joinReference: boolean;
  joinAll: boolean;
}

/**
 * A read-only outline of any graph, depth-first from the trigger: each line says how it is reached. Joined steps are
 * expanded once and referenced afterwards, so nothing is dropped and nothing repeats endlessly.
 */
export function outlineDefinition(
  def: StudioDefinition,
  titleOf: (n: StudioNode) => string = n => n.name || n.capability.key,
): StudioStepLine[] {
  const out: StudioStepLine[] = [];
  const trigger = def.nodes.find(n => n.kind === 'TRIGGER');
  if (!trigger) {
    return out;
  }
  const seen = new Set<string>();
  const walk = (id: string, depth: number, via: string): void => {
    const n = def.nodes.find(x => x.id === id);
    if (!n) {
      return;
    }
    const again = seen.has(id);
    out.push({
      nodeId: id,
      depth,
      via,
      title: titleOf(n),
      kind: n.kind,
      joinReference: again,
      joinAll: n.runtime?.join === 'ALL',
    });
    if (again || depth > 60) {
      return;
    }
    seen.add(id);
    for (const e of def.edges.filter(x => x.from === id)) {
      walk(e.to, depth + 1, PORT_TEXT[e.port ?? 'next'] ?? e.port ?? 'then');
    }
  };
  walk(trigger.id, 0, 'when');
  // Steps not reachable from the trigger (unfinished drafts) are still listed
  for (const n of def.nodes) {
    if (!seen.has(n.id)) {
      out.push({nodeId: n.id, depth: 0, via: 'not connected', title: titleOf(n), kind: n.kind, joinReference: false, joinAll: false});
    }
  }
  return out;
}
