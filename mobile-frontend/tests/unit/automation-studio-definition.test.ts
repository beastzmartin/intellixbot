import {
  basicEditBlockers,
  outlineDefinition,
  type StudioDefinition,
} from '../../src/features/automations/types/studioDefinition';

/** Same graph as backend test/fixtures/automation-graph.fixtures.ts approvalJoinFixture('v1'). */
const edge = (from: string, to: string, port = 'next'): StudioDefinition['edges'][number] => ({id: `${from}-${to}-${port}`, from, to, port});
const node = (id: string, key: string, extra: Record<string, unknown> = {}): StudioDefinition['nodes'][number] => ({
  id,
  kind: (key.includes('.trigger.') ? 'TRIGGER' : key.includes('.condition.') ? 'CONDITION' : 'ACTION') as 'TRIGGER' | 'CONDITION' | 'ACTION',
  capability: {key, version: 1},
  config: {},
  ...extra,
});
const approvalJoin = (): StudioDefinition => ({
  schemaVersion: 1,
  scope: {type: 'WORKSPACE', id: null},
  policy: {onActionFailure: 'STOP_ON_FAILURE', policyRefs: []},
  nodes: [
    node('trigger', 'automations.trigger.manual'),
    node('branch', 'core.condition.expression', {config: {expression: {op: 'AND', items: [{path: 'task.priority', operator: 'EQUALS', value: 'LOW'}]}}}),
    node('raise', 'tasks.action.update_priority'),
    node('note', 'tasks.action.add_comment'),
    node('approval', 'flow.wait_for_approval', {runtime: {join: 'ALL', timeoutSeconds: 3600}}),
    node('done', 'tasks.action.add_comment'),
    node('escalate', 'tasks.action.add_comment'),
    node('other', 'tasks.action.add_comment'),
  ],
  edges: [
    edge('trigger', 'branch'),
    edge('branch', 'raise', 'true'),
    edge('branch', 'note', 'true'),
    edge('raise', 'approval'),
    edge('note', 'approval'),
    edge('approval', 'done'),
    edge('approval', 'escalate', 'timeout'),
    edge('branch', 'other', 'false'),
  ],
});

describe('Automation Studio definitions on mobile', () => {
  it('refuses basic edits of advanced graphs and keeps them intact', () => {
    const def = approvalJoin();
    const before = JSON.stringify(def);
    const blockers = basicEditBlockers(def);
    expect(blockers).toEqual(
      expect.arrayContaining([
        'It has a branch or an exit other than the main path.',
        'It waits or calls another automation.',
        'A step has retry, timeout or join settings.',
        'It splits into parallel paths.',
        'Paths join back together.',
      ]),
    );
    expect(JSON.stringify(def)).toBe(before);
  });

  it('allows basic edits of a straight path', () => {
    const def: StudioDefinition = {
      ...approvalJoin(),
      nodes: [node('trigger', 'automations.trigger.manual'), node('c', 'tasks.action.add_comment')],
      edges: [edge('trigger', 'c')],
    };
    expect(basicEditBlockers(def)).toEqual([]);
  });

  it('outlines every step once, with how it is reached, and references joins', () => {
    const lines = outlineDefinition(approvalJoin());
    expect(lines.map(l => [l.nodeId, l.via, l.depth, l.joinReference])).toEqual([
      ['trigger', 'when', 0, false],
      ['branch', 'then', 1, false],
      ['raise', 'if yes', 2, false],
      ['approval', 'then', 3, false],
      ['done', 'then', 4, false],
      ['escalate', 'if it times out', 4, false],
      ['note', 'if yes', 2, false],
      ['approval', 'then', 3, true],
      ['other', 'if no', 2, false],
    ]);
    expect(lines.find(l => l.nodeId === 'approval')?.joinAll).toBe(true);
    const ids = new Set(lines.map(l => l.nodeId));
    expect(ids.size).toBe(approvalJoin().nodes.length);
  });
});
