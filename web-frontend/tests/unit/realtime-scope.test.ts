import test from 'node:test';
import assert from 'node:assert/strict';
import { eventMatchesChannel } from '../../src/lib/realtime/scope.ts';

test('realtime scope: drops events from another workspace after a switch', () => {
  assert.equal(eventMatchesChannel('workspace:B', { workspaceId: 'A', eventType: 'task.updated' }), false);
  assert.equal(eventMatchesChannel('workspace:B', { workspaceId: 'B' }), true);
  // Events without a workspace id (older emitters) are kept
  assert.equal(eventMatchesChannel('workspace:B', { taskId: 't1' }), true);
});

test('realtime scope: project and task channels', () => {
  assert.equal(eventMatchesChannel('project:p1', { projectId: 'p2' }), false);
  assert.equal(eventMatchesChannel('project:p1', { projectId: 'p1', workspaceId: 'A' }), true);
  // Task rooms can carry subtask events, so they are not filtered by task id
  assert.equal(eventMatchesChannel('task:t1', { taskId: 't2' }), true);
  assert.equal(eventMatchesChannel('user:u1', { workspaceId: 'A' }), true);
  assert.equal(eventMatchesChannel('workspace:B', null), true);
});
