import test from 'node:test';
import assert from 'node:assert/strict';
import {
  groupNotifications,
  isSafeInternalPath,
  needsAcknowledgement,
  resolveNotificationTargetPath,
  formatRelativeTime,
} from '../../src/lib/notifications/inbox.ts';
import { cleanAudienceSpec, toggleInList, AUDIENCE_GROUPS } from '../../src/lib/notifications/audience.ts';

const base = {
  recipientUserId: 'u',
  workspaceId: 'ws',
  type: 'X',
  category: 'TASK_UPDATE',
  title: 't',
  body: 'b',
  updatedAt: '2026-12-04T00:00:00.000Z',
};

test('deep links: only same-app paths are followed', () => {
  assert.equal(isSafeInternalPath('/tasks/1'), true);
  assert.equal(isSafeInternalPath('//evil.example/x'), false);
  assert.equal(isSafeInternalPath('https://evil.example'), false);
  assert.equal(isSafeInternalPath('javascript:alert(1)'), false);
  assert.equal(isSafeInternalPath('/\\evil.example'), false);
  assert.equal(resolveNotificationTargetPath({ deepLink: 'https://evil.example', resourceType: 'TASK', resourceId: 't1' }), '/tasks/t1');
  assert.equal(resolveNotificationTargetPath({ deepLink: '/projects/p1?tab=files', resourceType: 'PROJECT', resourceId: 'p1' }), '/projects/p1?tab=files');
});

test('deep links: upper-case resource types from the API resolve (old page checked lower-case)', () => {
  assert.equal(resolveNotificationTargetPath({ deepLink: null, resourceType: 'TASK', resourceId: 'a b' }), '/tasks/a%20b');
  assert.equal(resolveNotificationTargetPath({ deepLink: null, resourceType: 'report', resourceId: 'r1' }), '/reports?report=r1');
  assert.equal(resolveNotificationTargetPath({ deepLink: null, resourceType: 'APPROVAL', resourceId: 'ap' }), '/approvals?request=ap');
  assert.equal(resolveNotificationTargetPath({ deepLink: null, resourceType: 'SYSTEM', resourceId: 'x' }), '/notifications');
});

test('grouping: notifications about one item collapse, newest first', () => {
  const list = [
    { ...base, id: '1', resourceType: 'TASK', resourceId: 't1', createdAt: '2026-12-04T10:00:00.000Z', readAt: null },
    { ...base, id: '2', resourceType: 'TASK', resourceId: 't2', createdAt: '2026-12-04T11:00:00.000Z', readAt: '2026-12-04T11:05:00.000Z' },
    { ...base, id: '3', resourceType: 'TASK', resourceId: 't1', createdAt: '2026-12-04T12:00:00.000Z', readAt: null },
    { ...base, id: '4', resourceType: 'SYSTEM', resourceId: 's', createdAt: '2026-12-04T09:00:00.000Z', readAt: null },
    { ...base, id: '5', resourceType: 'SYSTEM', resourceId: 's', createdAt: '2026-12-04T08:00:00.000Z', readAt: null },
  ];
  const groups = groupNotifications(list as any);
  assert.deepEqual(groups.map((g) => g.latest.id), ['3', '2', '4', '5']);
  assert.equal(groups[0].items.length, 2);
  assert.equal(groups[0].unreadCount, 2);
  // System notices are never merged.
  assert.equal(groups[2].items.length, 1);
});

test('acknowledgement and time formatting', () => {
  assert.equal(needsAcknowledgement({ requiresAck: true, acknowledgedAt: null }), true);
  assert.equal(needsAcknowledgement({ requiresAck: true, acknowledgedAt: '2026-12-04T00:00:00Z' }), false);
  assert.equal(needsAcknowledgement({ requiresAck: false, acknowledgedAt: null }), false);
  const now = Date.parse('2026-12-04T12:00:00Z');
  assert.equal(formatRelativeTime('2026-12-04T11:59:30Z', now), 'just now');
  assert.equal(formatRelativeTime('2026-12-04T11:00:00Z', now), '1h ago');
  assert.equal(formatRelativeTime('2026-12-02T12:00:00Z', now), '2d ago');
});

test('audience: specs are cleaned and toggles are symmetric', () => {
  assert.deepEqual(toggleInList(['a'], 'b'), ['a', 'b']);
  assert.deepEqual(toggleInList(['a', 'b'], 'a'), ['b']);
  assert.deepEqual(
    cleanAudienceSpec({ teamIds: ['t', 't'], departmentIds: [], includeSubDepartments: false, exclude: { userIds: [], externalUsers: false } }),
    { teamIds: ['t'] },
  );
  assert.deepEqual(cleanAudienceSpec({ exclude: { externalUsers: true, roleKeys: ['GUEST'] } }), {
    exclude: { roleKeys: ['GUEST'], externalUsers: true },
  });
  const all = AUDIENCE_GROUPS.flatMap((g) => g.types);
  assert.equal(new Set(all).size, all.length, 'no recipient type appears in two groups');
  for (const t of ['ALL_WORKSPACE_MEMBERS', 'SKIP_LEVEL_MANAGER', 'INDIRECT_REPORTS', 'PERMISSION_GROUP', 'CLIENT_CONTACTS']) {
    assert.ok(all.includes(t), `${t} is offered`);
  }
});
