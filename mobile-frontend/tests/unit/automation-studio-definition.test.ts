import {render} from '@testing-library/react-native';
import {createElement} from 'react';

import {StudioWorkflowOutline} from '../../src/features/automations/components/StudioWorkflowOutline';
import {
  AutomationRuleDefinitionViewSchema,
  basicEditBlockers,
  describeStudioNodeSummary,
  outlineDefinition,
  studioNodeTitle,
  type StudioDefinition,
} from '../../src/features/automations/types/studioDefinition';

/** Same graph as backend test/fixtures/automation-graph.fixtures.ts approvalJoinFixture('v1'). */
const edge = (from: string, to: string, port = 'next'): StudioDefinition['edges'][number] => ({
  id: `${from}-${to}-${port}`,
  from,
  to,
  port,
});
const node = (
  id: string,
  key: string,
  extra: Record<string, unknown> = {},
): StudioDefinition['nodes'][number] => ({
  id,
  kind: (key.includes('.trigger.')
    ? 'TRIGGER'
    : key.includes('.condition.')
      ? 'CONDITION'
      : 'ACTION') as 'TRIGGER' | 'CONDITION' | 'ACTION',
  capability: {key, version: 1},
  config: {},
  ...extra,
});
const approvalJoin = (): StudioDefinition => ({
  schemaVersion: 1,
  scope: {type: 'WORKSPACE', id: null},
  policy: {onActionFailure: 'STOP_ON_FAILURE', policyRefs: []},
  nodes: [
    node('trigger', 'automations.trigger.manual', {x: 240, y: 0}),
    node('branch', 'core.condition.expression', {
      config: {
        expression: {op: 'AND', items: [{path: 'task.priority', operator: 'EQUALS', value: 'LOW'}]},
      },
      x: 240,
      y: 120,
    }),
    node('raise', 'tasks.action.update_priority', {config: {priority: 'HIGH'}}),
    node('note', 'tasks.action.add_comment', {config: {content: 'parallel note'}}),
    node('approval', 'flow.wait_for_approval', {runtime: {join: 'ALL', timeoutSeconds: 3600}}),
    node('done', 'tasks.action.add_comment', {config: {content: 'approved'}}),
    node('escalate', 'tasks.action.add_comment', {config: {content: 'escalated'}}),
    node('other', 'tasks.action.add_comment', {config: {content: 'not low'}}),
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
  presentation: {builder: 'WEB', viewport: {x: 12, y: 24, zoom: 0.9}},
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
      nodes: [
        node('trigger', 'automations.trigger.manual'),
        node('c', 'tasks.action.add_comment'),
      ],
      edges: [edge('trigger', 'c')],
    };
    expect(basicEditBlockers(def)).toEqual([]);
  });

  it('outlines every step once, with how it is reached, and references joins', () => {
    const lines = outlineDefinition(approvalJoin(), studioNodeTitle);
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

  it('parses full Studio definition payloads without stripping layout or unknown config keys and redacts secret keys in summaries', () => {
    const parsed = AutomationRuleDefinitionViewSchema.parse({
      ruleId: 'rule-1',
      name: 'Approval pipeline',
      description: null,
      activeVersion: 1,
      workspaceId: 'ws-1',
      engine: 'STUDIO_V1',
      status: 'ACTIVE',
      legacyCompatible: false,
      published: {
        versionId: 'ver-1',
        version: 1,
        schemaVersion: 1,
        definitionHash: 'abc123',
        source: 'STORED',
        definition: approvalJoin(),
      },
      draft: {
        revision: 2,
        updatedAt: '2026-12-06T12:00:00.000Z',
        definition: approvalJoin(),
      },
    });
    expect(parsed.published?.definition.presentation).toEqual({
      builder: 'WEB',
      viewport: {x: 12, y: 24, zoom: 0.9},
    });
    expect(parsed.published?.definition.nodes[0]?.x).toBe(240);

    const sub = node('sub', 'flow.subworkflow', {config: {ruleId: 'r-2', version: 3}});
    expect(describeStudioNodeSummary(sub)).toBe('Pinned version v3');

    const customSecret = node('ext', 'custom.action.webhook_call', {
      config: {endpoint: 'https://example.invalid', authHeader: 'Bearer x', secretToken: 'y'},
    });
    expect(describeStudioNodeSummary(customSecret)).toBe('Fields: endpoint');
  });

  it('renders StudioWorkflowOutline with read-only preservation banner, draft notice, and join badges', () => {
    const view = render(
      createElement(StudioWorkflowOutline, {
        definition: approvalJoin(),
        engine: 'STUDIO_V1',
        hasDraft: true,
      }),
    );
    expect(view.getByText('UNPUBLISHED DRAFT')).toBeTruthy();
    expect(view.getByText('ADVANCED GRAPH · PRESERVED READ-ONLY')).toBeTruthy();
    expect(view.getByText('JOIN: ALL PATHS')).toBeTruthy();
    expect(view.getByText('JOINS STEP ABOVE (ALL PATHS)')).toBeTruthy();
    expect(view.getAllByText('Wait for approval')).toHaveLength(2);
  });
});
