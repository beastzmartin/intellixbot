import { AutomationCapabilityRegistry } from './capability-registry';
import {
  ACTION_FAILURE_POLICIES,
  ActionFailurePolicy,
  AUTOMATION_SCHEMA_VERSION,
  DEFAULT_PORT,
  JsonObject,
  JsonValue,
  WORKFLOW_SCOPE_TYPES,
  WorkflowDefinition,
  WorkflowEdge,
  WorkflowNode,
  WorkflowScopeType,
} from './workflow-definition';

/**
 * Converts the pre-Studio rule shape (`automation_rule_versions.trigger_config / condition_config / action_config`,
 * JSON strings) to a schema v1 definition and back.
 *
 * - The conversion is lossless for every shape the legacy engine can run: trigger type and options, one condition
 *   group (list or `{ logicalOperator, conditions }`), ordered actions, execution policy and scope.
 * - Unknown legacy trigger/action types are kept verbatim in `automations.legacy.*` placeholder nodes so nothing is
 *   lost; validation reports them and they can never be published to the Studio engine.
 * - Legacy columns are never rewritten by the adapter. On rollback the old code keeps reading them unchanged.
 */
export const LEGACY_CONDITION_KEY = 'tasks.condition.task_fields';
export const LEGACY_UNMAPPED_TRIGGER_KEY = 'automations.legacy.unmapped_trigger';
export const LEGACY_UNMAPPED_ACTION_KEY = 'automations.legacy.unmapped_action';

/**
 * Legacy columns written for versions run by the Studio engine. The pre-Studio code (for example after a code
 * rollback) matches triggers by `triggerType`; this value matches no event, so it can never run such a version.
 */
export const LEGACY_SENTINEL_TRIGGER = 'STUDIO_V1_ONLY';

export interface LegacyRuleConfig {
  trigger: { triggerType: string; options?: JsonValue };
  conditions: JsonValue | null;
  actions: Array<{ actionType: string; config: JsonValue }>;
}

export interface LegacyRuleContext {
  scopeType?: string | null;
  scopeId?: string | null;
  executionPolicy?: string | null;
}

export function legacyColumnsForStudioVersion(): {
  triggerConfig: string;
  conditionConfig: null;
  actionConfig: string;
} {
  return {
    triggerConfig: JSON.stringify({ triggerType: LEGACY_SENTINEL_TRIGGER }),
    conditionConfig: null,
    actionConfig: '[]',
  };
}

/** Parses the three stored JSON strings. Malformed JSON is reported, never thrown. */
export function readLegacyColumns(row: {
  triggerConfig: string;
  conditionConfig: string | null;
  actionConfig: string;
}): { config: LegacyRuleConfig | null; error: string | null } {
  try {
    const trigger = JSON.parse(row.triggerConfig || '{}') as Record<string, JsonValue>;
    const conditions = row.conditionConfig ? (JSON.parse(row.conditionConfig) as JsonValue) : null;
    const actions = JSON.parse(row.actionConfig || '[]') as JsonValue;
    if (typeof trigger?.triggerType !== 'string')
      return { config: null, error: 'LEGACY_TRIGGER_MISSING' };
    if (!Array.isArray(actions)) return { config: null, error: 'LEGACY_ACTIONS_NOT_LIST' };
    return {
      config: {
        trigger: {
          triggerType: trigger.triggerType,
          ...(trigger.options !== undefined ? { options: trigger.options } : {}),
        },
        conditions,
        actions: actions.map((a) => {
          const o = (a && typeof a === 'object' && !Array.isArray(a) ? a : {}) as Record<
            string,
            JsonValue
          >;
          return {
            actionType: typeof o.actionType === 'string' ? o.actionType : '',
            config: o.config ?? {},
          };
        }),
      },
      error: null,
    };
  } catch {
    return { config: null, error: 'LEGACY_JSON_INVALID' };
  }
}

const asObject = (v: JsonValue | undefined | null): JsonObject =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as JsonObject) : {};

/** Legacy condition storage, normalized: a bare list means AND, a missing operator means AND. */
export function normalizeLegacyConditions(raw: JsonValue | null): JsonObject | null {
  if (raw === null || raw === undefined) return null;
  if (Array.isArray(raw)) return { logicalOperator: 'AND', conditions: raw };
  const o = asObject(raw);
  const list = Array.isArray(o.conditions) ? o.conditions : [];
  return { logicalOperator: o.logicalOperator === 'OR' ? 'OR' : 'AND', conditions: list };
}

export function fromLegacyConfig(
  legacy: LegacyRuleConfig,
  ctx: LegacyRuleContext,
  registry: AutomationCapabilityRegistry,
): WorkflowDefinition {
  const nodes: WorkflowNode[] = [];
  const edges: WorkflowEdge[] = [];
  const trig = registry.byLegacyType('TRIGGER', legacy.trigger.triggerType);
  nodes.push(
    trig
      ? {
          id: 'trigger',
          kind: 'TRIGGER',
          capability: { key: trig.key, version: trig.version },
          config: legacy.trigger.options !== undefined ? { options: legacy.trigger.options } : {},
        }
      : {
          id: 'trigger',
          kind: 'TRIGGER',
          capability: { key: LEGACY_UNMAPPED_TRIGGER_KEY, version: 1 },
          config: {
            legacyType: legacy.trigger.triggerType,
            ...(legacy.trigger.options !== undefined ? { options: legacy.trigger.options } : {}),
          },
        },
  );

  let previous = 'trigger';
  let port: string | undefined = DEFAULT_PORT;
  const group = normalizeLegacyConditions(legacy.conditions);
  if (group) {
    nodes.push({
      id: 'condition',
      kind: 'CONDITION',
      capability: { key: LEGACY_CONDITION_KEY, version: 1 },
      config: group,
    });
    edges.push({ id: 'e-trigger-condition', from: 'trigger', to: 'condition', port: DEFAULT_PORT });
    previous = 'condition';
    port = 'true';
  }

  legacy.actions.forEach((a, i) => {
    const id = `action-${i + 1}`;
    const d = registry.byLegacyType('ACTION', a.actionType);
    nodes.push(
      d
        ? {
            id,
            kind: 'ACTION',
            capability: { key: d.key, version: d.version },
            config: asObject(a.config),
          }
        : {
            id,
            kind: 'ACTION',
            capability: { key: LEGACY_UNMAPPED_ACTION_KEY, version: 1 },
            config: { legacyType: a.actionType, legacyConfig: a.config ?? {} },
          },
    );
    edges.push({ id: `e-${previous}-${id}`, from: previous, to: id, port });
    previous = id;
    port = DEFAULT_PORT;
  });

  const scopeType = WORKFLOW_SCOPE_TYPES.includes(ctx.scopeType as WorkflowScopeType)
    ? (ctx.scopeType as WorkflowScopeType)
    : 'WORKSPACE';
  const onActionFailure = ACTION_FAILURE_POLICIES.includes(
    ctx.executionPolicy as ActionFailurePolicy,
  )
    ? (ctx.executionPolicy as ActionFailurePolicy)
    : 'STOP_ON_FAILURE';
  return {
    schemaVersion: AUTOMATION_SCHEMA_VERSION,
    scope: { type: scopeType, id: scopeType === 'WORKSPACE' ? null : ctx.scopeId || null },
    policy: { onActionFailure, policyRefs: [] },
    nodes,
    edges,
    presentation: { builder: 'LEGACY_FORM' },
  };
}

/**
 * The legacy shape of a definition, or null when the graph is not a straight line the legacy engine could run
 * (branches, `false` ports, more than one condition, capabilities without a legacy type).
 */
export function toLegacyConfig(
  def: WorkflowDefinition,
  registry: AutomationCapabilityRegistry,
): LegacyRuleConfig | null {
  const trigger = def.nodes.find((n) => n.kind === 'TRIGGER');
  if (!trigger) return null;
  const out = (id: string) => def.edges.filter((e) => e.from === id);
  const conditions = def.nodes.filter((n) => n.kind === 'CONDITION');
  if (conditions.length > 1) return null;
  if (def.edges.some((e) => e.port === 'false')) return null;

  let legacyTrigger: LegacyRuleConfig['trigger'];
  if (trigger.capability.key === LEGACY_UNMAPPED_TRIGGER_KEY) {
    const t = trigger.config.legacyType;
    if (typeof t !== 'string') return null;
    legacyTrigger = {
      triggerType: t,
      ...(trigger.config.options !== undefined ? { options: trigger.config.options } : {}),
    };
  } else {
    const d = registry.get(trigger.capability.key, trigger.capability.version);
    if (!d?.legacyType) return null;
    legacyTrigger = {
      triggerType: d.legacyType,
      ...(trigger.config.options !== undefined ? { options: trigger.config.options } : {}),
    };
  }

  let cursor = trigger.id;
  let legacyConditions: JsonValue | null = null;
  const actions: LegacyRuleConfig['actions'] = [];
  const visited = new Set<string>([cursor]);
  for (;;) {
    const next = out(cursor);
    if (next.length === 0) break;
    if (next.length > 1) return null;
    const node = def.nodes.find((n) => n.id === next[0].to);
    if (!node || visited.has(node.id)) return null;
    visited.add(node.id);
    if (node.kind === 'CONDITION') {
      if (node.capability.key !== LEGACY_CONDITION_KEY || actions.length) return null;
      legacyConditions = node.config;
    } else if (node.kind === 'ACTION') {
      if (node.capability.key === LEGACY_UNMAPPED_ACTION_KEY) {
        if (typeof node.config.legacyType !== 'string') return null;
        actions.push({
          actionType: node.config.legacyType,
          config: node.config.legacyConfig ?? {},
        });
      } else {
        const d = registry.get(node.capability.key, node.capability.version);
        if (!d?.legacyType) return null;
        actions.push({ actionType: d.legacyType, config: node.config });
      }
    } else {
      return null;
    }
    cursor = node.id;
  }
  if (visited.size !== def.nodes.length) return null;
  return { trigger: legacyTrigger, conditions: legacyConditions, actions };
}

/** Compares two legacy configs by what the legacy engine would do with them. */
export function legacySemanticsEqual(a: LegacyRuleConfig, b: LegacyRuleConfig): boolean {
  const norm = (c: LegacyRuleConfig) =>
    JSON.stringify(
      sortKeys({
        trigger: { triggerType: c.trigger.triggerType, options: c.trigger.options ?? null },
        conditions: normalizeLegacyConditions(c.conditions),
        actions: c.actions.map((x) => ({ actionType: x.actionType, config: x.config ?? {} })),
      }),
    );
  return norm(a) === norm(b);
}

function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v as Record<string, unknown>)
        .sort()
        .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
}
