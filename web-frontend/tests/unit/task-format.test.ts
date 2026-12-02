import test from 'node:test';
import assert from 'node:assert/strict';
import { daysFromToday, dueState, formatDue, humanize, priorityLabel, statsFromCounts, timeAgo } from '../../src/lib/tasks/task-format.ts';

const now = new Date('2026-12-02T06:00:00.000Z'); // 11:30 in Kolkata

test('due dates are counted in the task timezone, not the browser', () => {
  // 20:00 UTC on 2 Dec is already 3 Dec in Kolkata
  assert.equal(daysFromToday('2026-12-02T20:00:00.000Z', 'Asia/Kolkata', now), 1);
  assert.equal(daysFromToday('2026-12-02T20:00:00.000Z', 'UTC', now), 0);
  assert.equal(formatDue('2026-12-02T20:00:00.000Z', 'Asia/Kolkata', now), 'Tomorrow');
  assert.equal(formatDue('2026-12-01T10:00:00.000Z', 'Asia/Kolkata', now), 'Yesterday');
  assert.equal(formatDue('2026-12-15T10:00:00.000Z', 'Asia/Kolkata', now), '15 Dec');
  assert.equal(formatDue('2027-01-15T10:00:00.000Z', 'Asia/Kolkata', now), '15 Jan 2027');
  assert.equal(formatDue('2026-12-02T10:00:00.000Z', 'Not/AZone', now), 'Today');
});

test('due state separates overdue, today, soon and finished work', () => {
  const open = { category: 'ACTIVE' };
  assert.equal(dueState({ dueDate: null }, 'UTC', now), 'none');
  assert.equal(dueState({ dueDate: '2026-12-01T00:00:00Z', status: open }, 'UTC', now), 'overdue');
  assert.equal(dueState({ dueDate: '2026-12-01T00:00:00Z', status: { category: 'DONE' } }, 'UTC', now), 'done');
  assert.equal(dueState({ dueDate: '2026-12-02T18:00:00Z', status: open }, 'UTC', now), 'today');
  assert.equal(dueState({ dueDate: '2026-12-04T18:00:00Z', status: open }, 'UTC', now), 'soon');
  assert.equal(dueState({ dueDate: '2026-12-20T18:00:00Z', status: open }, 'UTC', now), 'later');
});

test('labels read as sentences', () => {
  assert.equal(priorityLabel('URGENT'), 'Urgent');
  assert.equal(priorityLabel(undefined), 'None');
  assert.equal(humanize('PENDING_APPROVAL'), 'Pending approval');
  assert.equal(timeAgo('2026-12-02T05:58:00.000Z', now), '2m ago');
  assert.equal(timeAgo('2026-11-20T05:58:00.000Z', now), '20 Nov');
});

test('headline figures come from the status counts', () => {
  assert.deepEqual(statsFromCounts({ PENDING: 3, IN_PROGRESS: 2, OVERDUE: 1, COMPLETED: 9 }), {
    open: 5,
    overdue: 1,
    awaitingApproval: 0,
    completed: 9,
  });
});
