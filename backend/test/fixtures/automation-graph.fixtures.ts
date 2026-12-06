/**
 * Automation Studio graph fixtures (schema v1), shared by the Part 4 unit and PostgreSQL suites and handed to Part 5.
 * Plain data: no ids from a database except where a builder function takes them.
 * See docs/architecture/AUTOMATION_STUDIO_ADVANCED.md §6.
 */

export type FixtureNode = {
  id: string;
  kind: 'TRIGGER' | 'CONDITION' | 'ACTION';
  capability: { key: string; version: number };
  config: Record<string, unknown>;
  name?: string;
  x?: number;
  y?: number;
  runtime?: Record<string, unknown>;
};
export type FixtureEdge = { id: string; from: string; to: string; port?: string };
export type FixtureDefinition = {
  schemaVersion: 1;
  scope: { type: 'WORKSPACE' | 'PROJECT' | 'DEPARTMENT'; id: string | null };
  policy: { onActionFailure: 'STOP_ON_FAILURE' | 'CONTINUE_INDEPENDENT'; policyRefs: string[] };
  nodes: FixtureNode[];
  edges: FixtureEdge[];
  presentation?: Record<string, unknown>;
};

export const gNode = (
  id: string,
  key: string,
  config: Record<string, unknown> = {},
  extra: Partial<FixtureNode> = {},
): FixtureNode => ({
  id,
  kind: key.includes('.trigger.')
    ? 'TRIGGER'
    : key.includes('.condition.')
      ? 'CONDITION'
      : 'ACTION',
  capability: { key, version: 1 },
  config,
  ...extra,
});
export const gEdge = (from: string, to: string, port = 'next'): FixtureEdge => ({
  id: `${from}-${to}-${port}`,
  from,
  to,
  port,
});
export const gDef = (
  nodes: FixtureNode[],
  edges: FixtureEdge[],
  onActionFailure: 'STOP_ON_FAILURE' | 'CONTINUE_INDEPENDENT' = 'STOP_ON_FAILURE',
): FixtureDefinition => ({
  schemaVersion: 1,
  scope: { type: 'WORKSPACE', id: null },
  policy: { onActionFailure, policyRefs: [] },
  nodes,
  edges,
});

/** Linear rule both builders can edit: manual trigger → condition → two actions. */
export const linearFixture = (): FixtureDefinition =>
  gDef(
    [
      gNode('trigger', 'automations.trigger.manual', { resourceType: 'TASK' }, { x: 0, y: 0 }),
      gNode(
        'when',
        'core.condition.expression',
        {
          expression: {
            op: 'AND',
            items: [{ path: 'task.priority', operator: 'EQUALS', value: 'LOW' }],
          },
        },
        { x: 0, y: 120 },
      ),
      gNode(
        'comment',
        'tasks.action.add_comment',
        { content: 'Hi {{trigger.task.title}}' },
        { x: 0, y: 240 },
      ),
      gNode('raise', 'tasks.action.update_priority', { priority: 'HIGH' }, { x: 0, y: 360 }),
    ],
    [gEdge('trigger', 'when'), gEdge('when', 'comment', 'true'), gEdge('comment', 'raise')],
  );

/**
 * The Part 4 acceptance graph: a branch, two parallel steps on the true path, a join that waits for both and is an
 * approval wait (with a timeout escalation), then a final step; the false path comments.
 * `tag` lets two versions differ visibly in what they post.
 */
export const approvalJoinFixture = (tag = 'v1'): FixtureDefinition => ({
  ...gDef(
    [
      gNode('trigger', 'automations.trigger.manual', { resourceType: 'TASK' }, { x: 240, y: 0 }),
      gNode(
        'branch',
        'core.condition.expression',
        {
          expression: {
            op: 'AND',
            items: [{ path: 'task.priority', operator: 'EQUALS', value: 'LOW' }],
          },
        },
        { x: 240, y: 120, name: 'Low priority?' },
      ),
      gNode('raise', 'tasks.action.update_priority', { priority: 'HIGH' }, { x: 80, y: 240 }),
      gNode(
        'note',
        'tasks.action.add_comment',
        { content: `${tag}: parallel note` },
        { x: 400, y: 240 },
      ),
      gNode(
        'approval',
        'flow.wait_for_approval',
        {},
        {
          x: 240,
          y: 360,
          name: 'Wait for approval',
          runtime: { join: 'ALL', timeoutSeconds: 3600 },
        },
      ),
      gNode(
        'done',
        'tasks.action.add_comment',
        { content: `${tag}: approved` },
        { x: 240, y: 480 },
      ),
      gNode(
        'escalate',
        'tasks.action.add_comment',
        { content: `${tag}: escalated` },
        { x: 480, y: 480 },
      ),
      gNode(
        'other',
        'tasks.action.add_comment',
        { content: `${tag}: not low` },
        { x: 560, y: 240 },
      ),
    ],
    [
      gEdge('trigger', 'branch'),
      gEdge('branch', 'raise', 'true'),
      gEdge('branch', 'note', 'true'),
      gEdge('raise', 'approval'),
      gEdge('note', 'approval'),
      gEdge('approval', 'done'),
      gEdge('approval', 'escalate', 'timeout'),
      gEdge('branch', 'other', 'false'),
    ],
  ),
  presentation: { builder: 'WEB', viewport: { x: 0, y: 0, zoom: 1 } },
});

/** Invalid: a join set to ALL over the two exclusive exits of one condition (can never run). */
export const unsatisfiableJoinFixture = (): FixtureDefinition => {
  const d = approvalJoinFixture();
  d.nodes.push(
    gNode('merge', 'tasks.action.add_comment', { content: 'merged' }, { runtime: { join: 'ALL' } }),
  );
  d.edges.push(gEdge('done', 'merge'), gEdge('other', 'merge'));
  return d;
};

/** Invalid: after an ANY join, a step reads the output of a step that ran on one branch only. */
export const branchOutputMisuseFixture = (): FixtureDefinition => {
  const d = approvalJoinFixture();
  d.nodes.push(
    gNode('after', 'tasks.action.add_comment', {
      content: 'Approval {{nodes.approval.approvalRequestId}}',
    }),
  );
  d.edges.push(gEdge('done', 'after'), gEdge('other', 'after'));
  return d;
};

/** Invalid: a cycle drawn on the canvas. */
export const cycleFixture = (): FixtureDefinition => {
  const d = linearFixture();
  d.edges.push(gEdge('raise', 'comment'));
  return d;
};

/** Invalid: an edge that names a node that does not exist, and a port a condition does not have. */
export const badReferenceFixture = (): FixtureDefinition => {
  const d = linearFixture();
  d.edges.push({ id: 'ghost', from: 'when', to: 'nowhere', port: 'true' });
  d.edges.push({ id: 'odd', from: 'when', to: 'raise', port: 'maybe' });
  return d;
};

/** A rule that only calls another (pinned) rule. */
export const callerFixture = (ruleId: string, version: number): FixtureDefinition =>
  gDef(
    [
      gNode('trigger', 'automations.trigger.manual', { resourceType: 'TASK' }),
      gNode('call', 'flow.subworkflow', { ruleId, version }, { runtime: { timeoutSeconds: 600 } }),
    ],
    [gEdge('trigger', 'call')],
  );

/** Paid steps for cost checks: one always reached, two parallel on the true branch, one on the false branch. */
export const paidParallelFixture = (paidKey: string): FixtureDefinition =>
  gDef(
    [
      gNode('trigger', 'automations.trigger.manual', { resourceType: 'TASK' }),
      gNode('first', paidKey, { to: '+10000000000' }),
      gNode('branch', 'core.condition.expression', {
        expression: {
          op: 'AND',
          items: [{ path: 'task.priority', operator: 'EQUALS', value: 'LOW' }],
        },
      }),
      gNode('p1', paidKey, { to: '+10000000001' }),
      gNode('p2', paidKey, { to: '+10000000002' }),
      gNode('alt', paidKey, { to: '+10000000003' }),
    ],
    [
      gEdge('trigger', 'first'),
      gEdge('first', 'branch'),
      gEdge('branch', 'p1', 'true'),
      gEdge('branch', 'p2', 'true'),
      gEdge('branch', 'alt', 'false'),
    ],
  );
