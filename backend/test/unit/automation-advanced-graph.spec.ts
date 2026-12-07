import { AutomationCapabilityRegistry } from '../../src/modules/automations/foundation/capability-registry';
import { CORE_AUTOMATION_CAPABILITIES } from '../../src/modules/automations/foundation/core-capabilities';
import { RUNTIME_CAPABILITIES } from '../../src/modules/automations/runtime/runtime-capabilities';
import {
  altPortsOf,
  validateAgainstRegistry,
} from '../../src/modules/automations/foundation/definition-validator';
import { analyzeGraph, reachOf } from '../../src/modules/automations/foundation/graph-analysis';
import { diffDefinitions } from '../../src/modules/automations/foundation/definition-diff';
import {
  definitionHash,
  parseDefinition,
  WorkflowDefinition,
} from '../../src/modules/automations/foundation/workflow-definition';
import {
  approvalJoinFixture,
  badReferenceFixture,
  branchOutputMisuseFixture,
  cycleFixture,
  linearFixture,
  unsatisfiableJoinFixture,
} from '../fixtures/automation-graph.fixtures';

/** Automation Studio Part 4: advanced graph semantics, validation contract, version diff. Pure, no database. */

function registry() {
  const r = new AutomationCapabilityRegistry();
  r.registerMany(CORE_AUTOMATION_CAPABILITIES);
  r.registerMany(RUNTIME_CAPABILITIES);
  return r;
}
const parse = (raw: unknown) => {
  const p = parseDefinition(raw);
  return { def: p.definition as WorkflowDefinition, issues: p.issues };
};
const validate = (raw: unknown) => {
  const { def, issues } = parse(raw);
  if (!def) return issues;
  return [
    ...issues,
    ...validateAgainstRegistry(def, registry(), { mode: 'CONFIGURE', engine: 'STUDIO_V1' }).issues,
  ];
};
const codes = (issues: Array<{ code: string; severity?: string }>, severity = 'ERROR') =>
  issues.filter((i) => (i.severity ?? 'ERROR') === severity).map((i) => i.code);
const facts = (def: WorkflowDefinition) => {
  const r = registry();
  const descriptors = new Map(
    def.nodes.map((n) => [n.id, r.get(n.capability.key, n.capability.version)!]),
  );
  return analyzeGraph(def, (id) => altPortsOf(def, id, descriptors));
};

describe('Automation Studio Part 4 — graph semantics', () => {
  it('accepts the branch + parallel + ALL-join approval graph with no errors', () => {
    const issues = validate(approvalJoinFixture());
    expect(codes(issues)).toEqual([]);
    expect(codes(issues, 'WARNING')).toEqual([]);
  });

  it('marks which steps run on every run and which only on some branches', () => {
    const f = facts(parse(approvalJoinFixture()).def);
    expect(reachOf(f, 'branch')).toBe('ALWAYS');
    expect(reachOf(f, 'raise')).toBe('CONDITIONAL');
    expect(reachOf(f, 'approval')).toBe('CONDITIONAL');
    expect(reachOf(f, 'other')).toBe('CONDITIONAL');
    // Both inputs of the approval join come from the same true branch: not exclusive
    expect(f.exclusiveInputs.get('approval')).toBeUndefined();
    // ALL join: both parallel steps are guaranteed to have run when the approval wait runs
    expect([...(f.guaranteed.get('approval') || [])].sort()).toEqual([
      'branch',
      'note',
      'raise',
      'trigger',
    ]);
  });

  it('rejects an ALL join over exclusive branches, and branch-only outputs used after an ANY join', () => {
    expect(codes(validate(unsatisfiableJoinFixture()))).toContain('JOIN_ALL_UNSATISFIABLE');
    const misuse = validate(branchOutputMisuseFixture());
    expect(codes(misuse)).toEqual(['VARIABLE_NOT_ON_ALL_PATHS']);
    expect(misuse.find((i) => i.code === 'VARIABLE_NOT_ON_ALL_PATHS')?.path).toMatch(
      /^nodes\[8\]\.config\.content$/,
    );
  });

  it('rejects cycles, unknown edge targets and ports a node does not have', () => {
    expect(codes(validate(cycleFixture()))).toContain('GRAPH_CYCLE');
    const bad = codes(validate(badReferenceFixture()));
    expect(bad).toEqual(expect.arrayContaining(['EDGE_TO_UNKNOWN', 'EDGE_PORT_INVALID']));
  });

  it('validates join policy values and warns when a wait has no timeout path or a join has one input', () => {
    const d = linearFixture();
    d.nodes[3].runtime = { join: 'SOME' };
    expect(codes(validate(d))).toContain('RUNTIME_POLICY_INVALID');
    d.nodes[3].runtime = { join: 'ALL' };
    expect(codes(validate(d), 'WARNING')).toContain('JOIN_POLICY_UNUSED');
    const w = approvalJoinFixture();
    w.edges = w.edges.filter((e) => e.port !== 'timeout');
    w.nodes = w.nodes.filter((n) => n.id !== 'escalate');
    expect(codes(validate(w), 'WARNING')).toContain('TIMEOUT_PATH_MISSING');
  });

  it('keeps the semantic hash across layout changes and changes it for joins, ports and config', () => {
    const a = parse(approvalJoinFixture()).def;
    const moved = parse(approvalJoinFixture()).def;
    moved.nodes.forEach((n, i) => {
      n.x = (n.x ?? 0) + 37 * i;
      n.y = (n.y ?? 0) - 11;
      n.name = `Renamed ${i}`;
    });
    moved.nodes.reverse();
    moved.edges = moved.edges.map((e, i) => ({ ...e, id: `redrawn-${i}` })).reverse();
    moved.presentation = { builder: 'WEB', viewport: { x: 300, y: -40, zoom: 0.6 } };
    expect(definitionHash(moved)).toBe(definitionHash(a));
    const d = diffDefinitions(a, moved);
    expect(d.semanticChange).toBe(false);
    expect(d.layoutOnly).toBe(true);
    expect(d.edges).toEqual({ added: [], removed: [] });

    const anyJoin = parse(approvalJoinFixture()).def;
    anyJoin.nodes.find((n) => n.id === 'approval')!.runtime = { timeoutSeconds: 3600 };
    expect(definitionHash(anyJoin)).not.toBe(definitionHash(a));
    const rewired = parse(approvalJoinFixture()).def;
    rewired.edges.find((e) => e.id === 'approval-escalate-timeout')!.port = 'rejected';
    expect(definitionHash(rewired)).not.toBe(definitionHash(a));
  });

  it('describes version differences node by node', () => {
    const v1 = parse(approvalJoinFixture('v1')).def;
    const v2 = parse(approvalJoinFixture('v2')).def;
    v2.nodes = v2.nodes.filter((n) => n.id !== 'other');
    v2.edges = v2.edges.filter((e) => e.to !== 'other');
    v2.nodes.push({
      id: 'extra',
      kind: 'ACTION',
      capability: { key: 'tasks.action.update_priority', version: 1 },
      config: { priority: 'URGENT' },
    });
    v2.edges.push({ id: 'x', from: 'done', to: 'extra', port: 'next' });
    const d = diffDefinitions(v1, v2);
    expect(d.semanticChange).toBe(true);
    expect(d.nodes.added.map((n) => n.id)).toEqual(['extra']);
    expect(d.nodes.removed.map((n) => n.id)).toEqual(['other']);
    expect(d.nodes.changed.map((c) => [c.id, c.fields, c.configKeys])).toEqual([
      ['note', ['config'], ['content']],
      ['done', ['config'], ['content']],
      ['escalate', ['config'], ['content']],
    ]);
    expect(d.edges.added).toEqual([{ from: 'done', to: 'extra', port: 'next' }]);
    expect(d.edges.removed).toEqual([{ from: 'branch', to: 'other', port: 'false' }]);
  });

  it('marks disconnected draft steps UNREACHABLE and validates condition expression variable paths', () => {
    const withOrphan = parse(approvalJoinFixture()).def;
    withOrphan.nodes.push({
      id: 'orphan',
      kind: 'ACTION',
      capability: { key: 'tasks.action.add_comment', version: 1 },
      config: { content: 'disconnected draft step' },
    });
    const f = facts(withOrphan);
    expect(reachOf(f, 'orphan')).toBe('UNREACHABLE');
    expect(reachOf(f, 'trigger')).toBe('ALWAYS');

    // Condition expression referencing branch-only output after ANY join + unknown trigger/node refs
    const raw = branchOutputMisuseFixture();
    raw.nodes[8] = {
      id: 'after',
      kind: 'CONDITION',
      capability: { key: 'core.condition.expression', version: 1 },
      config: {
        expression: {
          op: 'AND',
          items: [
            { path: 'nodes.approval.approvalRequestId', operator: 'IS_NOT_EMPTY' },
            { path: 'nodes.ghost.commentId', operator: 'IS_NOT_EMPTY' },
            { path: 'trigger.unknownField', operator: 'EQUALS', value: 'x' },
          ],
        },
      },
    };
    const issues = validate(raw);
    expect(codes(issues)).toEqual(
      expect.arrayContaining([
        'VARIABLE_NOT_ON_ALL_PATHS',
        'VARIABLE_NODE_UNKNOWN',
        'VARIABLE_UNKNOWN',
      ]),
    );
  });
});
