import {z} from 'zod';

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

const STUDIO_CAPABILITY_TITLES: Readonly<Record<string, string>> = {
  'automations.trigger.manual': 'Run on demand',
  'automations.trigger.schedule': 'On a schedule',
  'automations.trigger.webhook': 'Incoming webhook',
  'tasks.trigger.task_created': 'Task created',
  'tasks.trigger.task_status_changed': 'Task status changed',
  'tasks.trigger.task_priority_changed': 'Task priority changed',
  'tasks.trigger.task_assignee_added': 'Assignee added',
  'tasks.trigger.task_completed': 'Task completed',
  'tasks.trigger.task_reopened': 'Task reopened',
  'tasks.trigger.comment_created': 'Comment added',
  'core.condition.expression': 'Branch condition',
  'tasks.condition.task_fields': 'Task field condition',
  'flow.delay': 'Wait (delay)',
  'flow.wait_for_event': 'Wait for event',
  'flow.wait_for_approval': 'Wait for approval',
  'flow.subworkflow': 'Call sub-workflow',
  'tasks.action.update_status': 'Update task status',
  'tasks.action.update_priority': 'Update task priority',
  'tasks.action.assign_user': 'Assign team member',
  'tasks.action.assign_department': 'Assign department',
  'tasks.action.add_comment': 'Add task comment',
  'notifications.action.send_notification': 'Send notification',
};

export function studioNodeTitle(node: StudioNode): string {
  if (node.name != null && node.name.trim() !== '') {
    return node.name;
  }
  return STUDIO_CAPABILITY_TITLES[node.capability.key] ?? node.capability.key;
}

export function describeStudioNodeSummary(node: StudioNode): string | null {
  const cfg = node.config;
  switch (node.capability.key) {
    case 'flow.subworkflow':
      return typeof cfg.version === 'number' ? `Pinned version v${cfg.version}` : null;
    case 'flow.delay':
      if (typeof cfg.seconds === 'number') {
        const mins = Math.round(cfg.seconds / 60);
        return mins >= 60 ? `Wait ${Math.round(mins / 60)}h` : `Wait ${mins}m`;
      }
      return typeof cfg.until === 'string' ? `Until ${cfg.until}` : null;
    case 'flow.wait_for_approval':
    case 'flow.wait_for_event': {
      const timeout = node.runtime?.timeoutSeconds;
      return typeof timeout === 'number' ? `Timeout: ${Math.round(timeout / 60)}m` : null;
    }
    case 'tasks.action.add_comment':
      return typeof cfg.content === 'string' && cfg.content !== '' ? `"${cfg.content.slice(0, 80)}"` : null;
    case 'tasks.action.update_priority':
      return typeof cfg.priority === 'string' ? `Set priority to ${cfg.priority}` : null;
    default: {
      const safeKeys = Object.keys(cfg).filter(k => !/secret|token|password|auth/i.test(k));
      return safeKeys.length > 0 ? `Fields: ${safeKeys.join(', ')}` : null;
    }
  }
}

const StudioNodeSchema: z.ZodType<StudioNode> = z
  .object({
    id: z.string(),
    kind: z.enum(['TRIGGER', 'CONDITION', 'ACTION']),
    capability: z.object({key: z.string(), version: z.number()}),
    name: z.string().optional(),
    config: z.record(z.unknown()).default({}) as z.ZodType<Record<string, StudioJson>>,
    x: z.number().optional(),
    y: z.number().optional(),
    runtime: z.record(z.unknown()).optional() as z.ZodType<Record<string, StudioJson> | undefined>,
  })
  .passthrough() as z.ZodType<StudioNode>;

const StudioEdgeSchema: z.ZodType<StudioEdge> = z
  .object({
    id: z.string(),
    from: z.string(),
    to: z.string(),
    port: z.string().optional(),
  })
  .passthrough() as z.ZodType<StudioEdge>;

export const StudioDefinitionSchema: z.ZodType<StudioDefinition> = z
  .object({
    schemaVersion: z.literal(1),
    scope: z.object({type: z.string(), id: z.string().nullable()}),
    policy: z.object({onActionFailure: z.string(), policyRefs: z.array(z.string())}),
    nodes: z.array(StudioNodeSchema),
    edges: z.array(StudioEdgeSchema),
    presentation: z.record(z.unknown()).optional() as z.ZodType<Record<string, StudioJson> | undefined>,
  })
  .passthrough() as z.ZodType<StudioDefinition>;

export const AutomationRuleDefinitionViewSchema = z.object({
  ruleId: z.string(),
  name: z.string(),
  description: z.string().nullable().optional(),
  activeVersion: z.number(),
  workspaceId: z.string(),
  engine: z.string(),
  status: z.string(),
  legacyCompatible: z.boolean(),
  conversionError: z.string().nullable().optional(),
  published: z
    .object({
      versionId: z.string(),
      version: z.number(),
      schemaVersion: z.number(),
      definitionHash: z.string(),
      source: z.enum(['STORED', 'CONVERTED_FROM_LEGACY']),
      definition: StudioDefinitionSchema,
    })
    .nullable(),
  draft: z
    .object({
      revision: z.number(),
      updatedAt: z.string().nullable().optional(),
      definition: StudioDefinitionSchema.nullable(),
    })
    .nullable()
    .optional(),
});
export type AutomationRuleDefinitionView = z.infer<typeof AutomationRuleDefinitionViewSchema>;
