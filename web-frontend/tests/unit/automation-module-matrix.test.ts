import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { groupMatrix, stateText, stateTone, type MatrixRow } from '../../src/lib/automations/module-matrix.ts';

const row = (over: Partial<MatrixRow>): MatrixRow => ({
  module: 'tasks',
  item: 'Task becomes overdue (escalation)',
  kind: 'TRIGGER',
  capabilityId: 'tasks.trigger.task_overdue@1',
  service: 'DomainPackService.sweepOverdueTasks',
  classification: 'INTERNAL',
  billingOwner: 'MeteringService automation_runs',
  state: 'AVAILABLE',
  reasons: [],
  dependency: null,
  ...over,
});

describe('Automation Studio module matrix (server-decided states)', () => {
  it('groups rows by module in server order and counts ready items', () => {
    const g = groupMatrix([
      row({}),
      row({ item: 'Subtask created', state: 'DEFERRED', capabilityId: null, dependency: 'a typed task.subtask.created event is needed' }),
      row({ module: 'location', item: 'Geofence entry / exit / dwell', state: 'UNAVAILABLE', reasons: ['INTEGRATION_NOT_CONNECTED'] }),
    ]);
    assert.deepEqual(
      g.map((x) => [x.module, x.label, x.ready, x.total]),
      [
        ['tasks', 'Tasks', 1, 2],
        ['location', 'Location', 0, 1],
      ],
    );
  });

  it('states the server reasons and the exact missing dependency', () => {
    assert.equal(stateText(row({ state: 'UNAVAILABLE', reasons: ['INTEGRATION_NOT_CONNECTED'] })), 'Unavailable: turned off for this workspace');
    assert.equal(stateText(row({ state: 'DEFERRED', dependency: 'leave events go only to notifications' })), 'Not available yet: leave events go only to notifications');
    assert.equal(stateText(row({ state: 'UNAVAILABLE', reasons: ['SOMETHING_NEW'] })), 'Unavailable: SOMETHING_NEW');
    assert.equal(stateTone('AVAILABLE'), 'success');
    assert.equal(stateTone('NOT_PERMITTED'), 'warning');
    assert.equal(stateTone('DEFERRED'), 'neutral');
  });
});
