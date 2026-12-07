import type { CapabilityDescriptor, FieldSpec } from '../foundation/capability-registry';
import type {
  JsonObject,
  JsonValue,
  WorkflowDefinition,
  WorkflowNode,
} from '../foundation/workflow-definition';

/**
 * Automation templates (Part 7, DEC-251). Pure helpers: turning a workflow into a template that can travel between
 * workspaces, and filling a template for one destination workspace.
 *
 * A template never carries values that only mean something in the workspace it came from: ids of people, teams,
 * departments, projects, lists, statuses and reports become placeholders; connection ids, secrets and addresses are
 * dropped. The destination supplies placeholder values, which the server checks against that workspace before the
 * private draft is created. Variable references (`{{trigger.task.id}}`) are kept: they resolve at run time.
 */

export interface TemplatePlaceholder {
  /** `<nodeId>.<field>` or `scope.id`. */
  key: string;
  nodeId: string | null;
  field: string;
  label: string;
  type: string;
  entity: string | null;
  required: boolean;
}

export interface TemplateShape {
  definition: WorkflowDefinition;
  placeholders: TemplatePlaceholder[];
  /** Fields removed because they cannot move between workspaces (connections, secrets). Never re-filled. */
  stripped: string[];
}

/** Entities whose ids belong to one workspace. `notification_event` keys are global, so they travel. */
const WORKSPACE_ENTITIES = new Set([
  'user',
  'department',
  'project',
  'task_status',
  'task_list',
  'report',
]);
/** Recipient lists that name people or groups of this workspace. */
const RECIPIENT_FIELDS: Record<string, string> = {
  memberIds: 'user',
  teamIds: 'team',
  roleKeys: 'role',
  userIds: 'user',
};
/** Never copied: connection ids, credentials and destinations. */
const PRIVILEGED =
  /(secret|token|password|apikey|api_key|credential|connection|webhookurl|callbackurl|endpoint)/i;

const isVar = (v: JsonValue | undefined) => typeof v === 'string' && v.includes('{{');
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;

export function templateFromDefinition(
  def: WorkflowDefinition,
  descriptorOf: (n: WorkflowNode) => CapabilityDescriptor | undefined,
): TemplateShape {
  const out = clone(def);
  const placeholders: TemplatePlaceholder[] = [];
  const stripped: string[] = [];
  for (const n of out.nodes) {
    const d = descriptorOf(n);
    const specs = new Map<string, FieldSpec>((d?.inputs ?? []).map((f) => [f.name, f]));
    for (const field of Object.keys(n.config)) {
      const value = n.config[field];
      const spec = specs.get(field);
      if (PRIVILEGED.test(field)) {
        delete n.config[field];
        stripped.push(`${n.id}.${field}`);
        continue;
      }
      const entity =
        RECIPIENT_FIELDS[field] ??
        (spec?.entity && WORKSPACE_ENTITIES.has(spec.entity) ? spec.entity : null);
      if (!entity || isVar(value)) continue;
      if (Array.isArray(value) && value.every((x) => isVar(x))) continue;
      delete n.config[field];
      placeholders.push({
        key: `${n.id}.${field}`,
        nodeId: n.id,
        field,
        label: spec?.label ?? field,
        type: spec?.type ?? (Array.isArray(value) ? 'string[]' : 'string'),
        entity,
        required: Boolean(spec?.required),
      });
    }
  }
  if (out.scope.type !== 'WORKSPACE' && out.scope.id) {
    placeholders.push({
      key: 'scope.id',
      nodeId: null,
      field: 'id',
      label: out.scope.type === 'PROJECT' ? 'Project' : 'Department',
      type: 'uuid',
      entity: out.scope.type === 'PROJECT' ? 'project' : 'department',
      required: true,
    });
    out.scope = { type: out.scope.type, id: null };
  }
  if (out.presentation) delete out.presentation.notes;
  return { definition: out, placeholders, stripped };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Shape check of a supplied value. Membership in the destination workspace is checked by the server afterwards. */
function valueFits(p: TemplatePlaceholder, v: JsonValue): boolean {
  const list = p.type.endsWith('[]') || p.field in RECIPIENT_FIELDS;
  const one = (x: JsonValue) =>
    typeof x === 'string' &&
    (p.entity === 'role' ? /^[A-Za-z][A-Za-z0-9_-]{0,63}$/.test(x) : UUID.test(x));
  if (list) return Array.isArray(v) && v.length <= 200 && v.every(one);
  return one(v);
}

export function instantiateTemplate(
  shape: { definition: WorkflowDefinition; placeholders: TemplatePlaceholder[] },
  values: Record<string, JsonValue>,
): { definition: WorkflowDefinition; unresolved: string[]; invalid: string[] } {
  const def = clone(shape.definition);
  const unresolved: string[] = [];
  const invalid: string[] = [];
  const known = new Set(shape.placeholders.map((p) => p.key));
  for (const k of Object.keys(values)) if (!known.has(k)) invalid.push(k);
  for (const p of shape.placeholders) {
    const v = values[p.key];
    if (v === undefined || v === null || (Array.isArray(v) && !v.length)) {
      if (p.required || p.key === 'scope.id') unresolved.push(p.key);
      continue;
    }
    if (!valueFits(p, v)) {
      invalid.push(p.key);
      continue;
    }
    if (p.key === 'scope.id') {
      def.scope = { type: def.scope.type, id: v as string };
      continue;
    }
    const node = def.nodes.find((n) => n.id === p.nodeId);
    if (node) (node.config as JsonObject)[p.field] = v;
  }
  if (def.scope.type !== 'WORKSPACE' && !def.scope.id) def.scope = { type: 'WORKSPACE', id: null };
  return { definition: def, unresolved, invalid };
}

// ---------------------------------------------------------------- built-in global templates

const n = (
  id: string,
  kind: WorkflowNode['kind'],
  key: string,
  config: JsonObject = {},
  extra: Partial<WorkflowNode> = {},
): WorkflowNode => ({ id, kind, capability: { key, version: 1 }, config, ...extra });
const e = (from: string, to: string, port = 'next') => ({
  id: `${from}-${to}-${port}`,
  from,
  to,
  port,
});
const base = (nodes: WorkflowNode[], edges: ReturnType<typeof e>[]): WorkflowDefinition => ({
  schemaVersion: 1,
  scope: { type: 'WORKSPACE', id: null },
  policy: { onActionFailure: 'STOP_ON_FAILURE', policyRefs: [] },
  nodes,
  edges,
});

export interface BuiltInTemplate {
  key: string;
  name: string;
  description: string;
  category: string;
  requiredModules: string[];
  definition: WorkflowDefinition;
}

/** Shipped with the product. Created once per database; a Super Admin may edit or archive them afterwards. */
export const BUILT_IN_TEMPLATES: readonly BuiltInTemplate[] = [
  {
    key: 'builtin.overdue_escalation',
    name: 'Overdue task escalation',
    description:
      'When a task becomes overdue, tell its assignees in the app and escalate to their reporting manager.',
    category: 'tasks',
    requiredModules: ['automation'],
    definition: base(
      [
        n('trigger', 'TRIGGER', 'tasks.trigger.task_overdue'),
        n('notify', 'ACTION', 'notifications.action.send_message', {
          channels: ['IN_APP'],
          groups: ['TASK_ASSIGNEE', 'REPORTING_MANAGER'],
          title: 'Overdue: {{trigger.task.title}}',
          message: '{{trigger.task.key}} passed its due date and is still open.',
        }),
      ],
      [e('trigger', 'notify')],
    ),
  },
  {
    key: 'builtin.approval_reminder',
    name: 'Approval reminder',
    description:
      'When an approval passes its due time without a decision, remind the workspace administrators in the app.',
    category: 'approvals',
    requiredModules: ['automation'],
    definition: base(
      [
        n('trigger', 'TRIGGER', 'approvals.trigger.pending_overdue'),
        n('remind', 'ACTION', 'notifications.action.send_message', {
          channels: ['IN_APP'],
          groups: ['WORKSPACE_ADMINS'],
          title: 'Approval still pending: {{trigger.approval.title}}',
          message: 'This approval passed its due time without a decision.',
        }),
      ],
      [e('trigger', 'remind')],
    ),
  },
  {
    key: 'builtin.low_balance_alert',
    name: 'Low balance alert',
    description:
      'When the workspace wallet runs low, tell the workspace administrators in the app. It never spends money.',
    category: 'billing',
    requiredModules: ['automation', 'billing'],
    definition: base(
      [
        n('trigger', 'TRIGGER', 'billing.trigger.billing_alert'),
        n('isLow', 'CONDITION', 'core.condition.expression', {
          expression: {
            path: 'trigger.billing.alertType',
            operator: 'EQUALS',
            value: 'LOW_BALANCE',
          },
        }),
        n('notify', 'ACTION', 'notifications.action.send_message', {
          channels: ['IN_APP'],
          groups: ['WORKSPACE_ADMINS'],
          title: 'Wallet balance is low',
          message: 'Add credits so paid features keep working.',
        }),
      ],
      [e('trigger', 'isLow'), e('isLow', 'notify', 'true')],
    ),
  },
];
