import {
  AutomationCapabilityRegistry,
  CapabilityDescriptor,
  FieldSpec,
  UnavailableReason,
} from './capability-registry';
import { analyzeGraph, GraphFacts, joinOf } from './graph-analysis';
import {
  ancestors,
  collectVariableReferences,
  DefinitionIssue,
  JsonValue,
  parseVariableReference,
  WorkflowDefinition,
} from './workflow-definition';

/**
 * - CONFIGURE: saving a draft. Shape, types and references must be right; availability is reported as warnings.
 * - PUBLISH: making a version live. Every capability must be available to this workspace and principal now.
 * - EXECUTE: the worker re-checks right before running, because plans, permissions and integrations change.
 */
export type ValidationMode = 'CONFIGURE' | 'PUBLISH' | 'EXECUTE';

/** Which engine will run the workflow. The legacy engine stores literal text and resolves no variables. */
export type TargetEngine = 'LEGACY' | 'STUDIO_V1';

export interface AvailabilityLookup {
  /** Undefined: the principal may not use the capability at all (hidden from them). */
  get(
    capabilityId: string,
  ): { state: 'AVAILABLE' | 'UNAVAILABLE'; reasons: UnavailableReason[] } | undefined;
}

export interface ValidationOptions {
  mode: ValidationMode;
  engine: TargetEngine;
  availability?: AvailabilityLookup;
}

export interface ValidationResult {
  valid: boolean;
  issues: DefinitionIssue[];
}

const err = (code: string, path: string, message: string): DefinitionIssue => ({
  severity: 'ERROR',
  code,
  path,
  message,
});
const warn = (code: string, path: string, message: string): DefinitionIssue => ({
  severity: 'WARNING',
  code,
  path,
  message,
});

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const hasVariable = (v: string) => /\{\{[^{}]*\}\}/.test(v);

export function validateAgainstRegistry(
  def: WorkflowDefinition,
  registry: AutomationCapabilityRegistry,
  opts: ValidationOptions,
): ValidationResult {
  const issues: DefinitionIssue[] = [];
  const strict = opts.mode !== 'CONFIGURE';
  const descriptors = new Map<string, CapabilityDescriptor>();
  const triggerNode = def.nodes.find((n) => n.kind === 'TRIGGER');

  def.nodes.forEach((node, i) => {
    const path = `nodes[${i}]`;
    const d = registry.get(node.capability.key, node.capability.version);
    if (!d) {
      const known = registry.versions(node.capability.key);
      issues.push(
        known.length
          ? err(
              'CAPABILITY_VERSION_UNKNOWN',
              `${path}.capability.version`,
              `${node.capability.key} has no version ${node.capability.version} here (known: ${known.join(', ')}).`,
            )
          : err(
              'CAPABILITY_UNKNOWN',
              `${path}.capability.key`,
              `No capability named ${node.capability.key} is registered.`,
            ),
      );
      return;
    }
    descriptors.set(node.id, d);
    if (d.kind !== node.kind) {
      issues.push(
        err(
          'CAPABILITY_KIND_MISMATCH',
          `${path}.kind`,
          `${d.key} is a ${d.kind}, not a ${node.kind}.`,
        ),
      );
    }
    if (opts.engine === 'LEGACY' && !d.legacyType) {
      issues.push(
        err(
          'CAPABILITY_NOT_IN_LEGACY_ENGINE',
          path,
          `${d.title} needs Automation Studio and cannot run as a classic rule.`,
        ),
      );
    }
    checkFields(d.inputs, node.config, `${path}.config`, issues, opts.engine);
    for (const p of d.validateConfig?.(node.config) || []) {
      issues.push(
        err(p.code || 'CONFIG_INVALID', `${path}.config${p.path ? `.${p.path}` : ''}`, p.message),
      );
    }

    if (opts.availability) {
      const a = opts.availability.get(`${d.key}@${d.version}`);
      if (!a) {
        issues.push(
          (strict ? err : warn)(
            'CAPABILITY_NOT_PERMITTED',
            path,
            `You do not have the permissions ${d.title} needs.`,
          ),
        );
      } else if (a.state !== 'AVAILABLE') {
        issues.push(
          (strict ? err : warn)(
            'CAPABILITY_UNAVAILABLE',
            path,
            `${d.title} is not available: ${a.reasons.join(', ')}.`,
          ),
        );
      }
    } else if (strict) {
      const reasons = registry.staticUnavailability(d);
      if (reasons.length)
        issues.push(
          err(
            'CAPABILITY_UNAVAILABLE',
            path,
            `${d.title} is not available: ${reasons.join(', ')}.`,
          ),
        );
    }
  });

  // Ports must be declared by the capability; FALLBACK needs a fallback exit
  def.edges.forEach((e, i) => {
    const from = def.nodes.find((n) => n.id === e.from);
    const d = from ? descriptors.get(from.id) : undefined;
    if (!from || !d || from.kind === 'CONDITION') return;
    const port = e.port ?? 'next';
    const allowed = ['next', ...(d.ports || [])];
    if (!allowed.includes(port)) {
      issues.push(
        err(
          'EDGE_PORT_INVALID',
          `edges[${i}].port`,
          `${d.title} leaves through ${allowed.join(', ')}.`,
        ),
      );
    }
  });
  def.nodes.forEach((node, i) => {
    const d = descriptors.get(node.id);
    if (
      node.runtime?.onInsufficientFunds === 'FALLBACK' &&
      !def.edges.some((e) => e.from === node.id && e.port === 'fallback')
    ) {
      issues.push(
        err(
          'FALLBACK_EXIT_MISSING',
          `nodes[${i}].runtime`,
          'Draw the fallback path this step should take.',
        ),
      );
    }
    if (node.runtime?.onInsufficientFunds && d && d.billing.mode !== 'PER_USE') {
      issues.push(
        warn('FUNDS_POLICY_UNUSED', `nodes[${i}].runtime`, `${d.title} is not charged per use.`),
      );
    }
    if (opts.engine === 'LEGACY' && node.runtime) {
      issues.push(
        err(
          'RUNTIME_POLICY_NOT_IN_LEGACY_ENGINE',
          `nodes[${i}].runtime`,
          'Classic rules have no step policies.',
        ),
      );
    }
  });

  // Branches, joins and paths (docs/architecture/AUTOMATION_STUDIO_ADVANCED.md §3)
  const facts = analyzeGraph(def, (id) => altPortsOf(def, id, descriptors));
  issues.push(...pathIssues(def, facts, descriptors));

  // Variable references: only upstream nodes and declared outputs
  const triggerDescriptor = triggerNode ? descriptors.get(triggerNode.id) : undefined;
  def.nodes.forEach((node, i) => {
    const d = descriptors.get(node.id);
    const upstream = ancestors(def, node.id);
    const sure = facts.guaranteed.get(node.id);
    for (const ref of collectVariableReferences(node.config, `nodes[${i}].config`)) {
      const parsed = parseVariableReference(ref.raw);
      if (!parsed) {
        issues.push(
          err('VARIABLE_REFERENCE_INVALID', ref.path, `"{{${ref.raw}}}" is not a valid reference.`),
        );
        continue;
      }
      if (opts.engine === 'LEGACY') {
        issues.push(
          err(
            'VARIABLES_NOT_SUPPORTED',
            ref.path,
            'Classic rules post text as written; variables need Automation Studio.',
          ),
        );
        continue;
      }
      if (node.kind === 'TRIGGER') {
        issues.push(err('VARIABLE_IN_TRIGGER', ref.path, 'Trigger settings cannot use variables.'));
        continue;
      }
      const field = ref.path.split('.')[2]?.replace(/\[.*$/, '');
      const spec = d?.inputs.find((f) => f.name === field);
      if (spec && !spec.allowVariables) {
        issues.push(
          err('VARIABLE_NOT_ALLOWED', ref.path, `${spec.label} does not accept variables.`),
        );
        continue;
      }
      const name = parsed.path.join('.');
      if (parsed.source === 'trigger') {
        if (
          triggerDescriptor &&
          !triggerDescriptor.outputs.some((o) => o.name === name) &&
          !(triggerDescriptor.dynamicOutputPrefixes || []).some((p) => name.startsWith(p))
        ) {
          issues.push(
            err('VARIABLE_UNKNOWN', ref.path, `The trigger provides no variable "${name}".`),
          );
        }
        continue;
      }
      const source = def.nodes.find((n) => n.id === parsed.nodeId);
      if (!source) {
        issues.push(
          err(
            'VARIABLE_NODE_UNKNOWN',
            ref.path,
            `"{{${ref.raw}}}" points at a node that does not exist.`,
          ),
        );
      } else if (!upstream.has(source.id)) {
        issues.push(
          err(
            'VARIABLE_NOT_UPSTREAM',
            ref.path,
            `"${source.id}" does not run before "${node.id}".`,
          ),
        );
      } else {
        const sd = descriptors.get(source.id);
        if (sd && !sd.outputs.some((o) => o.name === name)) {
          issues.push(
            err('VARIABLE_OUTPUT_UNKNOWN', ref.path, `"${source.id}" has no output "${name}".`),
          );
        } else if (sure && !sure.has(source.id)) {
          // Upstream on some path only: on the other branch it never ran and its output is missing
          issues.push(
            err(
              'VARIABLE_NOT_ON_ALL_PATHS',
              ref.path,
              `"${source.id}" does not run on every path to "${node.id}", so its output may be missing. Use it only after a join set to ALL, or on the same branch.`,
            ),
          );
        }
      }
    }

    // Condition expressions can also read `trigger.<out>` and `nodes.<id>.<out>` directly via leaf `path`
    if (node.kind === 'CONDITION' && node.config.expression) {
      for (const leaf of collectExpressionPathReferences(
        node.config.expression,
        `nodes[${i}].config.expression`,
      )) {
        const parsed = parseVariableReference(leaf.raw);
        if (!parsed) continue;
        const name = parsed.path.join('.');
        if (parsed.source === 'trigger') {
          if (
            triggerDescriptor &&
            !triggerDescriptor.outputs.some((o) => o.name === name) &&
            !(triggerDescriptor.dynamicOutputPrefixes || []).some((p) => name.startsWith(p))
          ) {
            issues.push(
              err('VARIABLE_UNKNOWN', leaf.path, `The trigger provides no variable "${name}".`),
            );
          }
          continue;
        }
        const source = def.nodes.find((n) => n.id === parsed.nodeId);
        if (!source) {
          issues.push(
            err(
              'VARIABLE_NODE_UNKNOWN',
              leaf.path,
              `"${leaf.raw}" points at a node that does not exist.`,
            ),
          );
        } else if (!upstream.has(source.id)) {
          issues.push(
            err(
              'VARIABLE_NOT_UPSTREAM',
              leaf.path,
              `"${source.id}" does not run before "${node.id}".`,
            ),
          );
        } else {
          const sd = descriptors.get(source.id);
          if (sd && !sd.outputs.some((o) => o.name === name)) {
            issues.push(
              err('VARIABLE_OUTPUT_UNKNOWN', leaf.path, `"${source.id}" has no output "${name}".`),
            );
          } else if (sure && !sure.has(source.id)) {
            issues.push(
              err(
                'VARIABLE_NOT_ON_ALL_PATHS',
                leaf.path,
                `"${source.id}" does not run on every path to "${node.id}", so its output may be missing. Use it only after a join set to ALL, or on the same branch.`,
              ),
            );
          }
        }
      }
    }
  });

  def.policy.policyRefs.forEach((ref, i) => {
    if (!registry.hasPolicyRef(ref)) {
      issues.push(
        (strict ? err : warn)(
          'POLICY_REF_UNKNOWN',
          `policy.policyRefs[${i}]`,
          `Policy ${ref} is not registered.`,
        ),
      );
    }
  });

  return { valid: !issues.some((x) => x.severity === 'ERROR'), issues };
}

/**
 * Exits a node may take besides `next`: a condition always branches; waits and sub-workflows can leave through their
 * declared ports; a paid step leaves through `fallback` only under a FALLBACK funds policy.
 */
export function altPortsOf(
  def: Pick<WorkflowDefinition, 'nodes'>,
  nodeId: string,
  descriptors: Map<string, CapabilityDescriptor>,
): string[] {
  const n = def.nodes.find((x) => x.id === nodeId);
  if (!n) return [];
  if (n.kind === 'CONDITION') return ['true', 'false'];
  const ports = descriptors.get(nodeId)?.ports || [];
  return ports.filter((p) => p !== 'fallback' || n.runtime?.onInsufficientFunds === 'FALLBACK');
}

function pathIssues(
  def: WorkflowDefinition,
  facts: GraphFacts,
  descriptors: Map<string, CapabilityDescriptor>,
): DefinitionIssue[] {
  const out: DefinitionIssue[] = [];
  if (!facts.order) return out;
  def.nodes.forEach((n, i) => {
    const incoming = def.edges.filter((e) => e.to === n.id);
    if (n.runtime?.join && incoming.length < 2) {
      out.push(warn('JOIN_POLICY_UNUSED', `nodes[${i}].runtime.join`, 'Only one path leads here.'));
    }
    const exclusive = facts.exclusiveInputs.get(n.id) || [];
    if (joinOf(n) === 'ALL' && exclusive.length) {
      const [a, b] = exclusive[0];
      out.push(
        err(
          'JOIN_ALL_UNSATISFIABLE',
          `nodes[${i}].runtime.join`,
          `"${n.id}" waits for all paths, but the paths from "${a.from}" and "${b.from}" never both run. Use ANY.`,
        ),
      );
    }
    const d = descriptors.get(n.id);
    if (
      d?.ports?.includes('timeout') &&
      !def.edges.some((e) => e.from === n.id && e.port === 'timeout')
    ) {
      out.push(
        warn(
          'TIMEOUT_PATH_MISSING',
          `nodes[${i}]`,
          `If "${n.name || n.id}" times out the run fails. Draw a timeout path to escalate instead.`,
        ),
      );
    }
  });
  return out;
}

function checkFields(
  specs: readonly FieldSpec[],
  config: Record<string, JsonValue>,
  path: string,
  issues: DefinitionIssue[],
  engine: TargetEngine,
) {
  for (const key of Object.keys(config)) {
    if (!specs.some((s) => s.name === key))
      issues.push(err('CONFIG_FIELD_UNKNOWN', `${path}.${key}`, `Unknown setting "${key}".`));
  }
  for (const s of specs) {
    const v = config[s.name];
    const p = `${path}.${s.name}`;
    const empty = v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
    if (empty) {
      if (s.required) issues.push(err('CONFIG_FIELD_REQUIRED', p, `${s.label} is required.`));
      continue;
    }
    const variable =
      typeof v === 'string' && s.allowVariables && engine === 'STUDIO_V1' && hasVariable(v);
    if (!variable && !matchesType(s, v)) {
      issues.push(err('CONFIG_FIELD_TYPE', p, `${s.label} must be ${describeType(s)}.`));
    }
    if (typeof v === 'string' && s.maxLength && v.length > s.maxLength) {
      issues.push(
        err('CONFIG_FIELD_TOO_LONG', p, `${s.label} is limited to ${s.maxLength} characters.`),
      );
    }
  }
}

function matchesType(s: FieldSpec, v: JsonValue): boolean {
  switch (s.type) {
    case 'string':
    case 'text':
      return typeof v === 'string';
    case 'integer':
      return typeof v === 'number' && Number.isInteger(v);
    case 'number':
      return typeof v === 'number' && Number.isFinite(v);
    case 'boolean':
      return typeof v === 'boolean';
    case 'datetime':
      return typeof v === 'string' && !Number.isNaN(Date.parse(v));
    case 'uuid':
      return typeof v === 'string' && UUID.test(v);
    case 'enum':
      return typeof v === 'string' && Boolean(s.enum?.includes(v));
    case 'string[]':
      return Array.isArray(v) && v.every((x) => typeof x === 'string');
    case 'uuid[]':
      return Array.isArray(v) && v.every((x) => typeof x === 'string' && UUID.test(x));
    case 'enum[]':
      return (
        Array.isArray(v) && v.every((x) => typeof x === 'string' && Boolean(s.enum?.includes(x)))
      );
    case 'object':
      return typeof v === 'object' && v !== null && !Array.isArray(v);
    case 'object[]':
      return (
        Array.isArray(v) && v.every((x) => typeof x === 'object' && x !== null && !Array.isArray(x))
      );
    default:
      return false;
  }
}

function collectExpressionPathReferences(
  expr: JsonValue | undefined,
  path: string,
): Array<{ raw: string; path: string }> {
  const out: Array<{ raw: string; path: string }> = [];
  const walk = (v: JsonValue | undefined, p: string, depth: number) => {
    if (depth > 8 || typeof v !== 'object' || v === null || Array.isArray(v)) return;
    if (v.op === 'AND' || v.op === 'OR') {
      if (Array.isArray(v.items))
        v.items.forEach((it, idx) => walk(it, `${p}.items[${idx}]`, depth + 1));
      return;
    }
    if (v.op === 'NOT') {
      walk(v.item, `${p}.item`, depth + 1);
      return;
    }
    if (
      typeof v.path === 'string' &&
      (v.path.startsWith('nodes.') || v.path.startsWith('trigger.'))
    ) {
      out.push({ raw: v.path, path: `${p}.path` });
    }
  };
  walk(expr, path, 0);
  return out;
}

function describeType(s: FieldSpec): string {
  if (s.type === 'enum' || s.type === 'enum[]') return `one of ${s.enum?.join(', ')}`;
  return {
    string: 'text',
    text: 'text',
    integer: 'a whole number',
    number: 'a number',
    boolean: 'true or false',
    datetime: 'a date and time',
    uuid: 'an id',
    'string[]': 'a list of text',
    'uuid[]': 'a list of ids',
    object: 'an object',
    'object[]': 'a list of objects',
  }[s.type as Exclude<FieldSpec['type'], 'enum' | 'enum[]'>];
}
