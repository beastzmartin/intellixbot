import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  addNode,
  autoLayout,
  conditionFieldsAt,
  connect,
  disconnect,
  emptyHistory,
  fitViewport,
  guaranteedBefore,
  moveNode,
  parseRecovery,
  placeIssues,
  record,
  redo,
  removeNode,
  sameDefinition,
  setRuntime,
  undo,
  variablesAt,
  zoomAt,
} from '../../src/lib/automations/graph.ts';
import { fromSimpleModel, simpleModeBlockers, toSimpleModel, type Capability, type WorkflowDefinition } from '../../src/lib/automations/studio.ts';

const cap = (key: string, kind: Capability['kind'], extra: Partial<Capability> = {}): Capability => ({
  id: `${key}@1`,
  kind,
  key,
  version: 1,
  title: key,
  description: '',
  ownerModule: 'test',
  inputs: [],
  outputs: [],
  billing: { mode: 'NONE' },
  availability: { state: 'AVAILABLE', reasons: [] },
  ...extra,
});
const MANUAL = cap('automations.trigger.manual', 'TRIGGER', { outputs: [{ name: 'task.title', type: 'string', label: 'Task title' }] });
const COND = cap('core.condition.expression', 'CONDITION');
const COMMENT = cap('tasks.action.add_comment', 'ACTION', { inputs: [{ name: 'content', type: 'text', label: 'Comment', required: true, allowVariables: true }] });
const APPROVAL = cap('flow.wait_for_approval', 'ACTION', { ports: ['rejected', 'timeout'], outputs: [{ name: 'approvalRequestId', type: 'uuid', label: 'Approval' }] });
const caps = new Map([MANUAL, COND, COMMENT, APPROVAL].map((c) => [c.id, c]));

const edge = (from: string, to: string, port = 'next') => ({ id: `${from}-${to}-${port}`, from, to, port });
/** Same shape as backend test/fixtures/automation-graph.fixtures.ts approvalJoinFixture('v1'). */
const approvalJoin = (): WorkflowDefinition => ({
  schemaVersion: 1,
  scope: { type: 'WORKSPACE', id: null },
  policy: { onActionFailure: 'STOP_ON_FAILURE', policyRefs: [] },
  nodes: [
    { id: 'trigger', kind: 'TRIGGER', capability: { key: MANUAL.key, version: 1 }, config: { resourceType: 'TASK' }, x: 240, y: 0 },
    { id: 'branch', kind: 'CONDITION', capability: { key: COND.key, version: 1 }, config: { expression: { op: 'AND', items: [{ path: 'task.priority', operator: 'EQUALS', value: 'LOW' }] } }, x: 240, y: 120, name: 'Low priority?' },
    { id: 'raise', kind: 'ACTION', capability: { key: 'tasks.action.update_priority', version: 1 }, config: { priority: 'HIGH' }, x: 80, y: 240 },
    { id: 'note', kind: 'ACTION', capability: { key: COMMENT.key, version: 1 }, config: { content: 'v1: parallel note' }, x: 400, y: 240 },
    { id: 'approval', kind: 'ACTION', capability: { key: APPROVAL.key, version: 1 }, config: {}, x: 240, y: 360, name: 'Wait for approval', runtime: { join: 'ALL', timeoutSeconds: 3600 } },
    { id: 'done', kind: 'ACTION', capability: { key: COMMENT.key, version: 1 }, config: { content: 'v1: approved' }, x: 240, y: 480 },
    { id: 'escalate', kind: 'ACTION', capability: { key: COMMENT.key, version: 1 }, config: { content: 'v1: escalated' }, x: 480, y: 480 },
    { id: 'other', kind: 'ACTION', capability: { key: COMMENT.key, version: 1 }, config: { content: 'v1: not low' }, x: 560, y: 240 },
  ],
  edges: [edge('trigger', 'branch'), edge('branch', 'raise', 'true'), edge('branch', 'note', 'true'), edge('raise', 'approval'), edge('note', 'approval'), edge('approval', 'done'), edge('approval', 'escalate', 'timeout'), edge('branch', 'other', 'false')],
  presentation: { builder: 'WEB', viewport: { x: 0, y: 0, zoom: 1 } },
});
const linear = (): WorkflowDefinition => ({
  schemaVersion: 1,
  scope: { type: 'WORKSPACE', id: null },
  policy: { onActionFailure: 'STOP_ON_FAILURE', policyRefs: [] },
  nodes: [
    { id: 'trigger', kind: 'TRIGGER', capability: { key: MANUAL.key, version: 1 }, config: { resourceType: 'TASK' }, x: 0, y: 0 },
    { id: 'when', kind: 'CONDITION', capability: { key: COND.key, version: 1 }, config: { expression: { op: 'AND', items: [{ path: 'task.priority', operator: 'EQUALS', value: 'LOW' }] } }, x: 0, y: 120 },
    { id: 'comment', kind: 'ACTION', capability: { key: COMMENT.key, version: 1 }, config: { content: 'Hi {{trigger.task.title}}' }, x: 0, y: 240 },
  ],
  edges: [edge('trigger', 'when'), edge('when', 'comment', 'true')],
  presentation: { builder: 'WEB' },
});
const semantics = (d: WorkflowDefinition) =>
  JSON.stringify({
    nodes: [...d.nodes].sort((a, b) => a.id.localeCompare(b.id)).map((n) => [n.id, n.kind, n.capability, n.config, n.runtime ?? null]),
    edges: d.edges.map((e) => `${e.from}>${e.to}:${e.port ?? 'next'}`).sort(),
    scope: d.scope,
    policy: d.policy,
  });

describe('advanced builder graph editing', () => {
  it('adds a node below its parent and connects it from the chosen port', () => {
    const { def, id } = addNode(approvalJoin(), COMMENT, { after: { nodeId: 'approval', port: 'rejected' } });
    assert.equal(id, 'add_comment-1');
    const e = def.edges.find((x) => x.to === id);
    assert.deepEqual([e?.from, e?.port], ['approval', 'rejected']);
    const n = def.nodes.find((x) => x.id === id);
    assert.ok((n?.y ?? 0) > 360);
  });

  it('refuses self-loops, cycles, edges into the trigger and duplicates', () => {
    const d = approvalJoin();
    assert.ok('error' in connect(d, 'done', 'next', 'done'));
    assert.match((connect(d, 'done', 'next', 'branch') as { error: string }).error, /loop/);
    assert.match((connect(d, 'branch', 'true', 'trigger') as { error: string }).error, /trigger/);
    assert.match((connect(d, 'branch', 'true', 'raise') as { error: string }).error, /already/);
    const ok = connect(d, 'other', 'next', 'done');
    assert.ok('def' in ok && ok.def.edges.length === d.edges.length + 1);
  });

  it('removes a node with its edges and disconnects single edges', () => {
    const d = removeNode(approvalJoin(), 'approval');
    assert.equal(d.edges.some((e) => e.from === 'approval' || e.to === 'approval'), false);
    assert.equal(disconnect(approvalJoin(), 'branch-other-false').edges.length, 7);
  });

  it('undoes and redoes edits in order, and a new edit clears redo', () => {
    let h = emptyHistory();
    const a = approvalJoin();
    h = record(h, a);
    const b = moveNode(a, 'done', 10, 600);
    h = record(h, b);
    const c = removeNode(b, 'other');
    const u1 = undo(h, c);
    assert.ok(u1);
    assert.equal(u1.def, b);
    const u2 = undo(u1.h, u1.def);
    assert.ok(u2);
    assert.equal(u2.def, a);
    const r1 = redo(u2.h, u2.def);
    assert.ok(r1);
    assert.equal(r1.def, b);
    assert.equal(record(r1.h, r1.def).future.length, 0);
    assert.equal(undo(emptyHistory(), a), null);
  });

  it('changes only layout when moving, auto-laying-out or fitting', () => {
    const d = approvalJoin();
    const laid = autoLayout(moveNode(d, 'note', -999, 5000));
    assert.equal(semantics(laid), semantics(d));
    const y = (id: string) => laid.nodes.find((n) => n.id === id)?.y ?? -1;
    assert.ok(y('trigger') < y('branch') && y('branch') < y('raise') && y('raise') < y('approval') && y('approval') < y('done'));
    assert.equal(y('raise'), y('note'));
    const v = fitViewport(laid, 900, 600);
    assert.ok(v.zoom > 0.3 && v.zoom <= 1.25);
    const z = zoomAt({ x: 0, y: 0, zoom: 1 }, 2, 100, 100);
    assert.deepEqual(z, { zoom: 2, x: -100, y: -100 });
    assert.equal(zoomAt({ x: 0, y: 0, zoom: 2 }, 4, 0, 0).zoom, 2);
  });

  it('offers only outputs of steps that certainly ran, honouring ALL joins', () => {
    const d = approvalJoin();
    assert.deepEqual([...guaranteedBefore(d, 'approval')].sort(), ['branch', 'note', 'raise', 'trigger']);
    const tokens = variablesAt(d, 'done', caps).map((v) => v.token);
    assert.ok(tokens.includes('{{trigger.task.title}}'));
    assert.ok(tokens.includes('{{nodes.approval.approvalRequestId}}'));
    // After an ANY join of the approved path and the false branch, the approval output is not offered
    const merged = { ...d, nodes: [...d.nodes, { id: 'after', kind: 'ACTION' as const, capability: { key: COMMENT.key, version: 1 }, config: {} }], edges: [...d.edges, edge('done', 'after'), edge('other', 'after')] };
    assert.equal(variablesAt(merged, 'after', caps).some((v) => v.token.includes('approval')), false);
  });

  it('places server issues on the node, field, step policy or edge they name', () => {
    const d = approvalJoin();
    const placed = placeIssues(d, [
      { path: 'nodes[3].config.content', message: 'Comment is required', code: 'CONFIG_FIELD_REQUIRED', severity: 'ERROR' },
      { path: 'nodes[4].runtime.join', message: 'Use ANY', code: 'JOIN_ALL_UNSATISFIABLE' },
      { field: 'edges[7].to', message: 'Unknown', code: 'EDGE_TO_UNKNOWN' },
      { path: 'nodes[4]', message: 'No timeout path', code: 'TIMEOUT_PATH_MISSING', severity: 'WARNING' },
      { path: 'policy.budget', message: 'Over budget', code: 'ESTIMATE_EXCEEDS_BUDGET' },
    ]);
    assert.deepEqual(placed.map((p) => [p.nodeId, p.edgeId, p.field, p.severity]), [
      ['note', null, 'content', 'ERROR'],
      ['approval', null, 'runtime.join', 'ERROR'],
      [null, 'branch-other-false', 'to', 'ERROR'],
      ['approval', null, null, 'WARNING'],
      [null, null, 'policy.budget', 'ERROR'],
    ]);
  });

  it('round-trips a linear graph through simple mode and keeps advanced graphs intact', () => {
    const d = linear();
    const moved = autoLayout(moveNode(d, 'comment', 300, 400));
    assert.deepEqual(simpleModeBlockers(moved), []);
    const back = fromSimpleModel(toSimpleModel(moved)!, moved);
    assert.equal(sameDefinition(back, moved), true);
    // Advanced: simple mode refuses it, so it is never rewritten
    const adv = setRuntime(approvalJoin(), 'done', 'maxAttempts', 3);
    assert.ok(simpleModeBlockers(adv).length > 0);
    assert.equal(toSimpleModel(adv), null);
    assert.equal(setRuntime(adv, 'done', 'maxAttempts', undefined).nodes.find((n) => n.id === 'done')?.runtime, undefined);
  });

  it('reads only well-formed local recovery copies', () => {
    assert.equal(parseRecovery(null), null);
    assert.equal(parseRecovery('{bad json'), null);
    assert.equal(parseRecovery(JSON.stringify({ baseRevision: 2 })), null);
    const r = parseRecovery(JSON.stringify({ ruleId: 'r', baseRevision: 2, savedAt: 'x', name: 'n', definition: linear() }));
    assert.equal(r?.baseRevision, 2);
    assert.equal(sameDefinition(r?.definition ?? null, linear()), true);
  });

  it('places dropped palette nodes at canvas coordinates and builds typed condition fields for branches', () => {
    const dropped = addNode(approvalJoin(), COMMENT, { at: { x: 320, y: 440 } });
    const placedNode = dropped.def.nodes.find((n) => n.id === dropped.id);
    assert.deepEqual([placedNode?.x, placedNode?.y], [320, 440]);
    assert.equal(dropped.def.edges.some((e) => e.to === dropped.id), false);

    // Typed condition fields include task fields, calendar `now`, guaranteed upstream outputs and webhook payloadSchema
    const d = approvalJoin();
    const afterApproval = addNode(d, COND, { after: { nodeId: 'approval', port: 'next' } });
    const fields = conditionFieldsAt(afterApproval.def, afterApproval.id, caps);
    assert.ok(fields.some((f) => f.path === 'task.priority' && f.type === 'enum'));
    assert.ok(fields.some((f) => f.path === 'now' && f.type === 'calendar'));
    assert.ok(fields.some((f) => f.path === 'nodes.approval.approvalRequestId'));

    const WEBHOOK = cap('automations.trigger.webhook', 'TRIGGER', {
      outputs: [{ name: 'webhookId', type: 'uuid', label: 'Webhook ID' }],
    });
    const hookCaps = new Map([...caps, [WEBHOOK.id, WEBHOOK]]);
    const hookGraph: WorkflowDefinition = {
      schemaVersion: 1,
      scope: { type: 'WORKSPACE', id: null },
      policy: { onActionFailure: 'STOP_ON_FAILURE', policyRefs: [] },
      nodes: [
        {
          id: 'trigger',
          kind: 'TRIGGER',
          capability: { key: WEBHOOK.key, version: 1 },
          config: {
            payloadSchema: [
              { name: 'amount', type: 'number' },
              { name: 'urgent', type: 'boolean' },
            ],
          },
        },
        { id: 'cond', kind: 'CONDITION', capability: { key: COND.key, version: 1 }, config: { expression: { op: 'AND', items: [] } } },
        { id: 'act', kind: 'ACTION', capability: { key: COMMENT.key, version: 1 }, config: { content: '' } },
      ],
      edges: [edge('trigger', 'cond'), edge('cond', 'act', 'true')],
    };
    const hookFields = conditionFieldsAt(hookGraph, 'cond', hookCaps);
    assert.equal(hookFields.find((f) => f.path === 'trigger.payload.amount')?.type, 'number');
    assert.equal(hookFields.find((f) => f.path === 'trigger.payload.urgent')?.type, 'boolean');
    const hookVars = variablesAt(hookGraph, 'act', hookCaps).map((v) => v.token);
    assert.ok(hookVars.includes('{{trigger.payload.amount}}'));
  });
});
