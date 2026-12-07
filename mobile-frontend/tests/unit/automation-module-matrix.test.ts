import {
  groupModuleMatrix,
  matrixStateText,
  ModuleMatrixSchema,
} from '../../src/features/automations/types/moduleMatrix';

const row = (over: Record<string, unknown>): Record<string, unknown> => ({
  module: 'tasks',
  item: 'Task becomes overdue (escalation)',
  kind: 'TRIGGER',
  capabilityId: 'tasks.trigger.task_overdue@1',
  service: 'sweep',
  classification: 'INTERNAL',
  billingOwner: 'run meter',
  state: 'AVAILABLE',
  reasons: [],
  dependency: null,
  ...over,
});

const payload = {
  packVersion: 1,
  registryRevision: 'abc',
  workspaceId: 'ws-1',
  rows: [
    row({}),
    row({
      item: 'Subtask created',
      capabilityId: null,
      state: 'DEFERRED',
      dependency: 'a typed task.subtask.created event is needed',
    }),
    row({
      module: 'location',
      item: 'Geofence entry / exit / dwell',
      state: 'UNAVAILABLE',
      reasons: ['INTEGRATION_NOT_CONNECTED'],
    }),
  ],
};

describe('Automation Studio module matrix (mobile, same contract as web)', () => {
  it('parses the server contract and groups by module in order', () => {
    const m = ModuleMatrixSchema.parse(payload);
    expect(groupModuleMatrix(m.rows).map(g => [g.module, g.ready, g.total])).toEqual([
      ['tasks', 1, 2],
      ['location', 0, 1],
    ]);
  });

  it('shows the server reason and the exact dependency, never its own verdict', () => {
    const [, deferred, unavailable] = ModuleMatrixSchema.parse(payload).rows;
    if (deferred == null || unavailable == null) {
      throw new Error('fixture rows missing');
    }
    expect(matrixStateText(deferred)).toBe(
      'Not available yet: a typed task.subtask.created event is needed',
    );
    expect(matrixStateText(unavailable)).toBe('Unavailable: turned off for this workspace');
  });

  it('rejects an unknown state instead of guessing', () => {
    expect(
      ModuleMatrixSchema.safeParse({...payload, rows: [row({state: 'MAYBE'})]}).success,
    ).toBe(false);
  });
});
