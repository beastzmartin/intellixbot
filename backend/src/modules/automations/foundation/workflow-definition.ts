import { createHash } from 'crypto';
import type { GraphEdge, Issue } from '../../approvals/engine/definition';

/**
 * Automation Studio workflow definition, schema version 1.
 *
 * One versioned document is shared by the web builder, the mobile builder and the worker. It extends the approval
 * engine's graph representation (`approvals/engine/definition.ts`): nodes keep `id`, `type`, `name`, `x`, `y` and
 * `config`; edges keep `id`, `from`, `to` and `port`; problems use the same `Issue` shape. What is new is that every
 * node names a registered capability by stable key and version, so the set of node kinds is owned by the capability
 * registry instead of a hard-coded list.
 *
 * Identity:
 * - Draft: `automation_rules.draft_definition` + `draft_revision` (mutable, optimistic concurrency by revision).
 * - Published version: one immutable `automation_rule_versions` row (`rule_id`, `version`) holding `definition`,
 *   `schema_version` and `definition_hash`.
 * - Execution: `automation_executions.execution_key` = executionKey(versionId, sourceEventId), unique.
 */
export const AUTOMATION_SCHEMA_VERSION = 1 as const;
export const SUPPORTED_SCHEMA_VERSIONS: readonly number[] = [AUTOMATION_SCHEMA_VERSION];

export const WORKFLOW_NODE_KINDS = ['TRIGGER', 'CONDITION', 'ACTION'] as const;
export type WorkflowNodeKind = (typeof WORKFLOW_NODE_KINDS)[number];

export const WORKFLOW_SCOPE_TYPES = ['WORKSPACE', 'PROJECT', 'DEPARTMENT'] as const;
export type WorkflowScopeType = (typeof WORKFLOW_SCOPE_TYPES)[number];

export const ACTION_FAILURE_POLICIES = ['STOP_ON_FAILURE', 'CONTINUE_INDEPENDENT'] as const;
export type ActionFailurePolicy = (typeof ACTION_FAILURE_POLICIES)[number];

/** Condition nodes branch on these ports. Every other node has the single `next` port. */
export const CONDITION_PORTS = ['true', 'false'] as const;
export const DEFAULT_PORT = 'next';

export const DEFINITION_LIMITS = {
  nodes: 60,
  edges: 120,
  nameLength: 120,
  configBytes: 16_000,
  nodeIdLength: 64,
} as const;

export const NODE_ID_PATTERN = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;
export const CAPABILITY_KEY_PATTERN = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*){1,5}$/;

export type JsonPrimitive = string | number | boolean | null;
export type JsonValue = JsonPrimitive | JsonValue[] | { [key: string]: JsonValue };
export type JsonObject = { [key: string]: JsonValue };

export interface CapabilityRef {
  key: string;
  version: number;
}

export interface WorkflowNode {
  /** Stable for the life of the rule; never re-used for another node. */
  id: string;
  kind: WorkflowNodeKind;
  capability: CapabilityRef;
  name?: string;
  /** Capability inputs. String values may contain variable references such as `{{trigger.task.title}}`. */
  config: JsonObject;
  /** Presentation only: never read by validation or execution. */
  x?: number;
  y?: number;
  /** How the runtime treats this step (Part 2). Absent means the capability defaults. */
  runtime?: NodeRuntimePolicy;
}

export const INSUFFICIENT_FUNDS_POLICIES = ['BLOCK', 'PAUSE', 'SKIP', 'FALLBACK'] as const;
export type InsufficientFundsPolicy = (typeof INSUFFICIENT_FUNDS_POLICIES)[number];

export interface NodeRuntimePolicy {
  /** Attempts including the first, 1..10. */
  maxAttempts?: number;
  /**
   * What a paid step does when funds, budget or a spending pause stop it: BLOCK fails the run, PAUSE holds the run
   * for an admin, SKIP continues without the step (only when `optional`), FALLBACK leaves through the `fallback` port.
   */
  onInsufficientFunds?: InsufficientFundsPolicy;
  optional?: boolean;
  /** Seconds before a wait (event, approval, sub-workflow) gives up and leaves through `timeout`. */
  timeoutSeconds?: number;
  /**
   * When a node has several incoming paths: ANY (default) runs it once all inputs have finished and at least one path
   * reached it; ALL runs it only if every path reached it, otherwise it is SKIPPED. Failed, cancelled and skipped inputs
   * never count as reaching it.
   */
  join?: 'ANY' | 'ALL';
}

export const PORT_PATTERN = /^[a-z][a-z_]{0,31}$/;

export type WorkflowEdge = GraphEdge;

export interface WorkflowScope {
  type: WorkflowScopeType;
  id: string | null;
}

export interface WorkflowPolicy {
  onActionFailure: ActionFailurePolicy;
  /** Named policies owned by other modules (quiet hours, approval gates, spend caps). Resolved by the registry. */
  policyRefs: string[];
}

export interface WorkflowPresentation {
  builder?: 'WEB' | 'MOBILE' | 'LEGACY_FORM';
  viewport?: { x: number; y: number; zoom: number };
  notes?: string;
}

export interface WorkflowDefinition {
  schemaVersion: typeof AUTOMATION_SCHEMA_VERSION;
  scope: WorkflowScope;
  policy: WorkflowPolicy;
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  presentation?: WorkflowPresentation;
}

export interface VariableReference {
  raw: string;
  source: 'trigger' | 'node';
  nodeId: string | null;
  path: string[];
}

export type DefinitionIssue = Issue & { code: string };

const issue = (
  code: string,
  path: string,
  message: string,
  severity: 'ERROR' | 'WARNING' = 'ERROR',
): DefinitionIssue => ({
  code,
  path,
  message,
  severity,
});

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

function isJsonValue(v: unknown, depth = 0): v is JsonValue {
  if (depth > 12) return false;
  if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
  if (typeof v === 'number') return Number.isFinite(v);
  if (Array.isArray(v)) return v.every((x) => isJsonValue(x, depth + 1));
  if (isObject(v)) return Object.values(v).every((x) => isJsonValue(x, depth + 1));
  return false;
}

/**
 * Parses untrusted input into a definition. Never throws: structural problems come back as issues and the caller
 * decides. Unknown top-level fields are dropped so the stored document only holds what schema v1 defines.
 */
export function parseDefinition(raw: unknown): {
  definition: WorkflowDefinition | null;
  issues: DefinitionIssue[];
} {
  const issues: DefinitionIssue[] = [];
  if (!isObject(raw)) {
    return {
      definition: null,
      issues: [issue('DEFINITION_NOT_OBJECT', '', 'The workflow definition must be an object.')],
    };
  }
  if (
    typeof raw.schemaVersion !== 'number' ||
    !SUPPORTED_SCHEMA_VERSIONS.includes(raw.schemaVersion)
  ) {
    return {
      definition: null,
      issues: [
        issue(
          'SCHEMA_VERSION_UNSUPPORTED',
          'schemaVersion',
          `Schema version ${String(raw.schemaVersion)} is not supported. Supported: ${SUPPORTED_SCHEMA_VERSIONS.join(', ')}.`,
        ),
      ],
    };
  }

  const scopeRaw = isObject(raw.scope) ? raw.scope : {};
  const scopeType = WORKFLOW_SCOPE_TYPES.includes(scopeRaw.type as WorkflowScopeType)
    ? (scopeRaw.type as WorkflowScopeType)
    : null;
  if (!scopeType)
    issues.push(issue('SCOPE_INVALID', 'scope.type', 'Choose WORKSPACE, PROJECT or DEPARTMENT.'));
  const scopeId = typeof scopeRaw.id === 'string' && scopeRaw.id.length > 0 ? scopeRaw.id : null;
  if (scopeType && scopeType !== 'WORKSPACE' && !scopeId) {
    issues.push(
      issue('SCOPE_ID_REQUIRED', 'scope.id', 'A project or department scope needs its id.'),
    );
  }

  const policyRaw = isObject(raw.policy) ? raw.policy : {};
  const onActionFailure = ACTION_FAILURE_POLICIES.includes(
    policyRaw.onActionFailure as ActionFailurePolicy,
  )
    ? (policyRaw.onActionFailure as ActionFailurePolicy)
    : null;
  if (!onActionFailure) {
    issues.push(
      issue(
        'POLICY_INVALID',
        'policy.onActionFailure',
        'Choose STOP_ON_FAILURE or CONTINUE_INDEPENDENT.',
      ),
    );
  }
  const policyRefs = Array.isArray(policyRaw.policyRefs) ? policyRaw.policyRefs : [];
  if (!policyRefs.every((p) => typeof p === 'string' && CAPABILITY_KEY_PATTERN.test(p))) {
    issues.push(
      issue(
        'POLICY_REF_INVALID',
        'policy.policyRefs',
        'Policy references must be dotted lower-case keys.',
      ),
    );
  }

  if (!Array.isArray(raw.nodes))
    issues.push(issue('NODES_INVALID', 'nodes', 'nodes must be a list.'));
  if (!Array.isArray(raw.edges))
    issues.push(issue('EDGES_INVALID', 'edges', 'edges must be a list.'));
  const rawNodes: unknown[] = Array.isArray(raw.nodes) ? raw.nodes : [];
  const rawEdges: unknown[] = Array.isArray(raw.edges) ? raw.edges : [];

  const nodes: WorkflowNode[] = [];
  rawNodes.forEach((n, i) => {
    const path = `nodes[${i}]`;
    if (!isObject(n)) {
      issues.push(issue('NODE_INVALID', path, 'Each node must be an object.'));
      return;
    }
    const cap = isObject(n.capability) ? n.capability : {};
    const kind = WORKFLOW_NODE_KINDS.includes(n.kind as WorkflowNodeKind)
      ? (n.kind as WorkflowNodeKind)
      : null;
    if (typeof n.id !== 'string' || !NODE_ID_PATTERN.test(n.id)) {
      issues.push(
        issue(
          'NODE_ID_INVALID',
          `${path}.id`,
          'Node ids start with a letter and use letters, digits, - or _.',
        ),
      );
    }
    if (!kind)
      issues.push(
        issue(
          'NODE_KIND_INVALID',
          `${path}.kind`,
          'Node kind must be TRIGGER, CONDITION or ACTION.',
        ),
      );
    if (typeof cap.key !== 'string' || !CAPABILITY_KEY_PATTERN.test(cap.key)) {
      issues.push(
        issue(
          'CAPABILITY_KEY_INVALID',
          `${path}.capability.key`,
          'Capability keys are dotted lower-case names.',
        ),
      );
    }
    if (typeof cap.version !== 'number' || !Number.isInteger(cap.version) || cap.version < 1) {
      issues.push(
        issue(
          'CAPABILITY_VERSION_INVALID',
          `${path}.capability.version`,
          'Capability versions are whole numbers from 1.',
        ),
      );
    }
    const config = n.config === undefined ? {} : n.config;
    if (!isObject(config) || !isJsonValue(config)) {
      issues.push(
        issue('NODE_CONFIG_INVALID', `${path}.config`, 'Node configuration must be a JSON object.'),
      );
    } else if (Buffer.byteLength(JSON.stringify(config)) > DEFINITION_LIMITS.configBytes) {
      issues.push(
        issue('NODE_CONFIG_TOO_LARGE', `${path}.config`, 'Node configuration is too large.'),
      );
    }
    if (
      n.name !== undefined &&
      (typeof n.name !== 'string' || n.name.length > DEFINITION_LIMITS.nameLength)
    ) {
      issues.push(
        issue('NODE_NAME_INVALID', `${path}.name`, 'Node names are text up to 120 characters.'),
      );
    }
    for (const axis of ['x', 'y'] as const) {
      if (n[axis] !== undefined && (typeof n[axis] !== 'number' || !Number.isFinite(n[axis]))) {
        issues.push(issue('NODE_POSITION_INVALID', `${path}.${axis}`, 'Positions are numbers.'));
      }
    }
    const runtime = parseRuntimePolicy(n.runtime, `${path}.runtime`, issues);
    if (
      typeof n.id === 'string' &&
      kind &&
      typeof cap.key === 'string' &&
      typeof cap.version === 'number' &&
      isObject(config)
    ) {
      nodes.push({
        id: n.id,
        kind,
        capability: { key: cap.key, version: cap.version },
        ...(typeof n.name === 'string' ? { name: n.name } : {}),
        config: (isJsonValue(config) ? config : {}) as JsonObject,
        ...(typeof n.x === 'number' && Number.isFinite(n.x) ? { x: n.x } : {}),
        ...(typeof n.y === 'number' && Number.isFinite(n.y) ? { y: n.y } : {}),
        ...(runtime ? { runtime } : {}),
      });
    }
  });

  const edges: WorkflowEdge[] = [];
  rawEdges.forEach((e, i) => {
    const path = `edges[${i}]`;
    if (
      !isObject(e) ||
      typeof e.id !== 'string' ||
      typeof e.from !== 'string' ||
      typeof e.to !== 'string'
    ) {
      issues.push(issue('EDGE_INVALID', path, 'Each edge needs string id, from and to.'));
      return;
    }
    if (e.port !== undefined && typeof e.port !== 'string') {
      issues.push(issue('EDGE_PORT_INVALID', `${path}.port`, 'Ports are text.'));
      return;
    }
    edges.push({
      id: e.id,
      from: e.from,
      to: e.to,
      ...(typeof e.port === 'string' ? { port: e.port } : {}),
    });
  });

  let presentation: WorkflowPresentation | undefined;
  if (raw.presentation !== undefined) {
    if (!isObject(raw.presentation) || !isJsonValue(raw.presentation)) {
      issues.push(
        issue(
          'PRESENTATION_INVALID',
          'presentation',
          'Presentation metadata must be a JSON object.',
        ),
      );
    } else {
      const p = raw.presentation;
      presentation = {};
      if (p.builder === 'WEB' || p.builder === 'MOBILE' || p.builder === 'LEGACY_FORM')
        presentation.builder = p.builder;
      if (
        isObject(p.viewport) &&
        [p.viewport.x, p.viewport.y, p.viewport.zoom].every((v) => typeof v === 'number')
      ) {
        presentation.viewport = {
          x: p.viewport.x as number,
          y: p.viewport.y as number,
          zoom: p.viewport.zoom as number,
        };
      }
      if (typeof p.notes === 'string') presentation.notes = p.notes.slice(0, 2000);
    }
  }

  if (issues.some((x) => x.severity === 'ERROR') || !scopeType || !onActionFailure) {
    return { definition: null, issues };
  }
  const definition: WorkflowDefinition = {
    schemaVersion: AUTOMATION_SCHEMA_VERSION,
    scope: { type: scopeType, id: scopeType === 'WORKSPACE' ? null : scopeId },
    policy: { onActionFailure, policyRefs: policyRefs as string[] },
    nodes,
    edges,
    ...(presentation ? { presentation } : {}),
  };
  return { definition, issues: [...issues, ...validateGraphStructure(definition)] };
}

/** Graph rules that need no registry: ids, one trigger, connected acyclic graph, legal ports. */
export function validateGraphStructure(def: WorkflowDefinition): DefinitionIssue[] {
  const out: DefinitionIssue[] = [];
  if (def.nodes.length > DEFINITION_LIMITS.nodes)
    out.push(issue('TOO_MANY_NODES', 'nodes', `At most ${DEFINITION_LIMITS.nodes} nodes.`));
  if (def.edges.length > DEFINITION_LIMITS.edges)
    out.push(issue('TOO_MANY_EDGES', 'edges', `At most ${DEFINITION_LIMITS.edges} edges.`));

  const byId = new Map<string, WorkflowNode>();
  def.nodes.forEach((n, i) => {
    if (byId.has(n.id))
      out.push(issue('NODE_ID_DUPLICATE', `nodes[${i}].id`, `Node id "${n.id}" is used twice.`));
    byId.set(n.id, n);
  });
  const triggers = def.nodes.filter((n) => n.kind === 'TRIGGER');
  if (triggers.length !== 1)
    out.push(issue('TRIGGER_COUNT', 'nodes', 'A workflow has exactly one trigger node.'));
  if (!def.nodes.some((n) => n.kind === 'ACTION'))
    out.push(issue('NO_ACTION', 'nodes', 'Add at least one action.'));

  const edgeIds = new Set<string>();
  const portUse = new Set<string>();
  def.edges.forEach((e, i) => {
    const path = `edges[${i}]`;
    if (edgeIds.has(e.id))
      out.push(issue('EDGE_ID_DUPLICATE', `${path}.id`, `Edge id "${e.id}" is used twice.`));
    edgeIds.add(e.id);
    const from = byId.get(e.from);
    const to = byId.get(e.to);
    if (!from)
      out.push(
        issue('EDGE_FROM_UNKNOWN', `${path}.from`, `Edge starts at unknown node "${e.from}".`),
      );
    if (!to)
      out.push(issue('EDGE_TO_UNKNOWN', `${path}.to`, `Edge ends at unknown node "${e.to}".`));
    if (to?.kind === 'TRIGGER')
      out.push(issue('EDGE_INTO_TRIGGER', `${path}.to`, 'Nothing may lead into the trigger.'));
    if (e.from === e.to) out.push(issue('EDGE_SELF_LOOP', path, 'A node cannot lead to itself.'));
    if (from) {
      const port = e.port ?? (from.kind === 'CONDITION' ? '' : DEFAULT_PORT);
      // Conditions branch on true/false; other nodes leave through `next` or a port their capability declares
      // (checked against the registry in definition-validator.ts)
      const legal =
        from.kind === 'CONDITION' ? (CONDITION_PORTS as readonly string[]) : [DEFAULT_PORT];
      if (from.kind === 'CONDITION' ? !legal.includes(port) : !PORT_PATTERN.test(port)) {
        out.push(
          issue(
            'EDGE_PORT_INVALID',
            `${path}.port`,
            `Node "${from.id}" leaves through ${legal.join(' or ')}.`,
          ),
        );
      }
      const key = `${e.from}->${e.to}:${port}`;
      if (portUse.has(key))
        out.push(issue('EDGE_DUPLICATE', path, 'The same connection is drawn twice.'));
      portUse.add(key);
    }
  });

  if (
    triggers.length === 1 &&
    !out.some((x) => x.code.startsWith('EDGE_') && x.severity === 'ERROR')
  ) {
    const order = topologicalOrder(def);
    if (!order) out.push(issue('GRAPH_CYCLE', 'edges', 'The workflow loops back on itself.'));
    const reachable = descendants(def, triggers[0].id);
    def.nodes.forEach((n, i) => {
      if (n.kind !== 'TRIGGER' && !reachable.has(n.id)) {
        out.push(
          issue(
            'NODE_UNREACHABLE',
            `nodes[${i}]`,
            `Node "${n.id}" cannot be reached from the trigger.`,
          ),
        );
      }
    });
  }
  return out;
}

/** Kahn's algorithm. Null when the graph has a cycle. Ties break by node id so the order is stable. */
export function topologicalOrder(
  def: Pick<WorkflowDefinition, 'nodes' | 'edges'>,
): string[] | null {
  const indegree = new Map(def.nodes.map((n) => [n.id, 0]));
  for (const e of def.edges)
    if (indegree.has(e.to)) indegree.set(e.to, (indegree.get(e.to) || 0) + 1);
  const ready = [...indegree.entries()]
    .filter(([, d]) => d === 0)
    .map(([id]) => id)
    .sort();
  const order: string[] = [];
  while (ready.length) {
    const id = ready.shift() as string;
    order.push(id);
    for (const e of def.edges.filter((x) => x.from === id)) {
      const d = (indegree.get(e.to) || 0) - 1;
      indegree.set(e.to, d);
      if (d === 0) {
        ready.push(e.to);
        ready.sort();
      }
    }
  }
  return order.length === def.nodes.length ? order : null;
}

export function descendants(def: Pick<WorkflowDefinition, 'edges'>, from: string): Set<string> {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const id = stack.pop() as string;
    for (const e of def.edges) {
      if (e.from === id && !seen.has(e.to)) {
        seen.add(e.to);
        stack.push(e.to);
      }
    }
  }
  return seen;
}

export function ancestors(def: Pick<WorkflowDefinition, 'edges'>, of: string): Set<string> {
  const seen = new Set<string>();
  const stack = [of];
  while (stack.length) {
    const id = stack.pop() as string;
    for (const e of def.edges) {
      if (e.to === id && !seen.has(e.from)) {
        seen.add(e.from);
        stack.push(e.from);
      }
    }
  }
  return seen;
}

const VARIABLE_PATTERN = /\{\{\s*([^{}]+?)\s*\}\}/g;
const VARIABLE_SEGMENT = /^[A-Za-z_][A-Za-z0-9_-]*$/;

/**
 * Finds variable references in node configuration. `{{trigger.task.title}}` reads the trigger's variables and
 * `{{nodes.<nodeId>.<output>}}` reads an upstream node's declared output. Malformed references are returned with
 * `source: null`-like handling by the caller through `parseVariableReference`.
 */
export function collectVariableReferences(
  value: JsonValue,
  path = 'config',
): Array<{ path: string; raw: string }> {
  const found: Array<{ path: string; raw: string }> = [];
  if (typeof value === 'string') {
    for (const m of value.matchAll(VARIABLE_PATTERN)) found.push({ path, raw: m[1] });
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => found.push(...collectVariableReferences(v, `${path}[${i}]`)));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value))
      found.push(...collectVariableReferences(v, `${path}.${k}`));
  }
  return found;
}

export function parseVariableReference(raw: string): VariableReference | null {
  const parts = raw.split('.');
  if (!parts.every((p) => VARIABLE_SEGMENT.test(p))) return null;
  if (parts[0] === 'trigger' && parts.length >= 2)
    return { raw, source: 'trigger', nodeId: null, path: parts.slice(1) };
  if (parts[0] === 'nodes' && parts.length >= 3)
    return { raw, source: 'node', nodeId: parts[1], path: parts.slice(2) };
  return null;
}

/** Stable JSON: object keys sorted, so equal documents hash equally whatever order a client sent. */
export function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map((v) => canonicalJson(v)).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .filter((k) => value[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(value[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

/**
 * What the workflow does, without presentation (names, positions, viewport, notes). Edges are keyed by what they
 * connect, not by their id or list order, so re-laying out or redrawing the same connection keeps the semantics.
 */
export function semanticDefinition(def: WorkflowDefinition) {
  return {
    schemaVersion: def.schemaVersion,
    scope: def.scope,
    policy: def.policy,
    nodes: [...def.nodes]
      .sort((a, b) => a.id.localeCompare(b.id))
      .map((n) => ({
        id: n.id,
        kind: n.kind,
        capability: n.capability,
        config: n.config,
        // Step policies change behaviour (retries, joins, funds): part of the hash when present
        ...(n.runtime && Object.keys(n.runtime).length ? { runtime: n.runtime } : {}),
      })),
    edges: def.edges.map((e) => `${e.from}>${e.to}:${e.port ?? DEFAULT_PORT}`).sort(),
  };
}

/** Hash of what the workflow does. Presentation (positions, viewport, notes, edge ids) does not change it. */
export function definitionHash(def: WorkflowDefinition): string {
  return createHash('sha256')
    .update(canonicalJson(semanticDefinition(def)))
    .digest('hex');
}

/** One published version handles one source event at most once. */
export function executionKey(versionId: string, sourceEventId: string): string {
  return createHash('sha256').update(`${versionId}:${sourceEventId}`).digest('hex');
}

function parseRuntimePolicy(
  raw: unknown,
  path: string,
  issues: DefinitionIssue[],
): NodeRuntimePolicy | undefined {
  if (raw === undefined) return undefined;
  if (!isObject(raw)) {
    issues.push(issue('RUNTIME_POLICY_INVALID', path, 'runtime must be an object.'));
    return undefined;
  }
  const out: NodeRuntimePolicy = {};
  for (const key of Object.keys(raw)) {
    if (
      !['maxAttempts', 'onInsufficientFunds', 'optional', 'timeoutSeconds', 'join'].includes(key)
    ) {
      issues.push(
        issue('RUNTIME_POLICY_INVALID', `${path}.${key}`, `Unknown runtime setting "${key}".`),
      );
    }
  }
  if (raw.maxAttempts !== undefined) {
    if (
      typeof raw.maxAttempts === 'number' &&
      Number.isInteger(raw.maxAttempts) &&
      raw.maxAttempts >= 1 &&
      raw.maxAttempts <= 10
    ) {
      out.maxAttempts = raw.maxAttempts;
    } else
      issues.push(
        issue(
          'RUNTIME_POLICY_INVALID',
          `${path}.maxAttempts`,
          'maxAttempts is a whole number from 1 to 10.',
        ),
      );
  }
  if (raw.onInsufficientFunds !== undefined) {
    if (INSUFFICIENT_FUNDS_POLICIES.includes(raw.onInsufficientFunds as InsufficientFundsPolicy)) {
      out.onInsufficientFunds = raw.onInsufficientFunds as InsufficientFundsPolicy;
    } else
      issues.push(
        issue(
          'RUNTIME_POLICY_INVALID',
          `${path}.onInsufficientFunds`,
          'Choose BLOCK, PAUSE, SKIP or FALLBACK.',
        ),
      );
  }
  if (raw.optional !== undefined) {
    if (typeof raw.optional === 'boolean') out.optional = raw.optional;
    else
      issues.push(
        issue('RUNTIME_POLICY_INVALID', `${path}.optional`, 'optional is true or false.'),
      );
  }
  if (raw.timeoutSeconds !== undefined) {
    if (
      typeof raw.timeoutSeconds === 'number' &&
      Number.isInteger(raw.timeoutSeconds) &&
      raw.timeoutSeconds >= 1 &&
      raw.timeoutSeconds <= 30 * 86400
    ) {
      out.timeoutSeconds = raw.timeoutSeconds;
    } else
      issues.push(
        issue(
          'RUNTIME_POLICY_INVALID',
          `${path}.timeoutSeconds`,
          'timeoutSeconds is 1 second to 30 days.',
        ),
      );
  }
  if (raw.join !== undefined) {
    if (raw.join === 'ANY' || raw.join === 'ALL') out.join = raw.join;
    else issues.push(issue('RUNTIME_POLICY_INVALID', `${path}.join`, 'join is ANY or ALL.'));
  }
  if (out.onInsufficientFunds === 'SKIP' && !out.optional) {
    issues.push(
      issue(
        'RUNTIME_POLICY_INVALID',
        `${path}.onInsufficientFunds`,
        'Only an optional step can be skipped.',
      ),
    );
  }
  return out;
}
