import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  describe as describeRule,
  fromSimpleModel,
  issuesByField,
  moveAction,
  simpleModeBlockers,
  toSimpleModel,
  variablesFor,
  type Capability,
  type WorkflowDefinition,
} from '../../src/lib/automations/studio.ts';

const edge = (from: string, to: string, port = 'next') => ({ id: `${from}-${to}-${port}`, from, to, port });
/** The saved definition of the Part 3 journey (also persisted by backend automation-studio-builder-api e2e). */
const overdue: WorkflowDefinition = {
  schemaVersion: 1,
  scope: { type: 'WORKSPACE', id: null },
  policy: { onActionFailure: 'STOP_ON_FAILURE', policyRefs: [] },
  nodes: [
    { id: 'trigger', kind: 'TRIGGER', capability: { key: 'tasks.trigger.task_status_changed', version: 1 }, config: {}, x: 0, y: 0 },
    {
      id: 'when',
      kind: 'CONDITION',
      capability: { key: 'core.condition.expression', version: 1 },
      config: { expression: { op: 'AND', items: [{ path: 'task.dueDate', operator: 'LT', value: { relative: 'now' } }, { path: 'task.priority', operator: 'IN', value: ['HIGH', 'URGENT'] }] } },
      x: 0,
      y: 120,
    },
    { id: 'raise', kind: 'ACTION', capability: { key: 'tasks.action.update_priority', version: 1 }, config: { priority: 'URGENT' }, x: 0, y: 240, name: 'Raise' },
    { id: 'comment', kind: 'ACTION', capability: { key: 'tasks.action.add_comment', version: 1 }, config: { content: 'Overdue: {{trigger.task.title}}' }, x: 40, y: 360 },
  ],
  edges: [edge('trigger', 'when'), edge('when', 'raise', 'true'), edge('raise', 'comment')],
  presentation: { builder: 'WEB', viewport: { x: 0, y: 0, zoom: 1 } },
};

const caps = new Map<string, Capability>(
  [
    { key: 'tasks.trigger.task_status_changed', kind: 'TRIGGER', title: 'Status changed', outputs: [{ name: 'task.title', type: 'string', label: 'Task title' }] },
    { key: 'tasks.action.update_priority', kind: 'ACTION', title: 'Change priority', outputs: [{ name: 'updatedPriority', type: 'enum', label: 'New priority' }] },
    { key: 'tasks.action.add_comment', kind: 'ACTION', title: 'Add comment', outputs: [{ name: 'commentId', type: 'uuid', label: 'Comment id' }] },
  ].map((c) => [
    `${c.key}@1`,
    { id: `${c.key}@1`, version: 1, description: '', ownerModule: 'automations', inputs: [], billing: { mode: 'RUN_METER' }, availability: { state: 'AVAILABLE', reasons: [] }, ...c } as Capability,
  ]),
);

describe('Automation Studio simple mode', () => {
  it('round-trips a simple definition unchanged, layout included', () => {
    assert.deepEqual(simpleModeBlockers(overdue), []);
    const model = toSimpleModel(overdue);
    assert.ok(model);
    assert.deepEqual(fromSimpleModel(model, overdue), overdue);
  });

  it('reorders actions and keeps node ids, names and positions', () => {
    const model = toSimpleModel(overdue)!;
    const swapped = { ...model, actions: moveAction(model.actions, 0, 1) };
    const out = fromSimpleModel(swapped, overdue);
    assert.deepEqual(out.edges.map((e) => [e.from, e.to, e.port]), [
      ['trigger', 'when', 'next'],
      ['when', 'comment', 'true'],
      ['comment', 'raise', 'next'],
    ]);
    const raise = out.nodes.find((n) => n.id === 'raise')!;
    assert.deepEqual([raise.name, raise.x, raise.y], ['Raise', 0, 240]);
    assert.deepEqual(moveAction(model.actions, 0, -1), model.actions);
  });

  it('refuses advanced graphs and says why, without touching them', () => {
    const branched: WorkflowDefinition = {
      ...overdue,
      nodes: [...overdue.nodes, { id: 'else', kind: 'ACTION', capability: { key: 'tasks.action.add_comment', version: 1 }, config: { content: 'no' } }],
      edges: [...overdue.edges, edge('when', 'else', 'false')],
    };
    assert.ok(simpleModeBlockers(branched).some((b) => /branch/.test(b)));
    assert.equal(toSimpleModel(branched), null);
    const nested: WorkflowDefinition = {
      ...overdue,
      nodes: overdue.nodes.map((n) => (n.id === 'when' ? { ...n, config: { expression: { op: 'AND', items: [{ op: 'NOT', item: { path: 'task.title', operator: 'IS_EMPTY' } }] } } } : n)),
    };
    assert.ok(simpleModeBlockers(nested).includes('Its conditions are nested.'));
    const waits: WorkflowDefinition = { ...overdue, nodes: overdue.nodes.map((n) => (n.id === 'raise' ? { ...n, capability: { key: 'flow.wait_for_event', version: 1 } } : n)) };
    assert.ok(simpleModeBlockers(waits).some((b) => /waits/.test(b)));
    const retries: WorkflowDefinition = { ...overdue, nodes: overdue.nodes.map((n) => (n.id === 'raise' ? { ...n, runtime: { maxAttempts: 4 } } : n)) };
    assert.ok(simpleModeBlockers(retries).some((b) => /retry/.test(b)));
  });

  it('offers only earlier steps as variables and maps server issues to fields', () => {
    const model = toSimpleModel(overdue)!;
    assert.deepEqual(variablesFor(model, 0, caps).map((v) => v.token), ['{{trigger.task.title}}']);
    assert.deepEqual(variablesFor(model, 1, caps).map((v) => v.token), ['{{trigger.task.title}}', '{{nodes.raise.updatedPriority}}']);
    const byField = issuesByField(overdue, [{ field: 'nodes[2].config.priority', message: 'Priority must be one of …' }, { field: 'scope.id', message: 'x' }]);
    assert.deepEqual([...byField.keys()], ['raise.priority', 'scope.id']);
  });

  it('describes the rule in plain words for the preview', () => {
    const d = describeRule(toSimpleModel(overdue)!, caps);
    assert.deepEqual(d, { when: 'Status changed', ifs: ['Due date is before now', 'Priority is one of High, Urgent'], then: ['Change priority', 'Add comment'] });
  });
});
