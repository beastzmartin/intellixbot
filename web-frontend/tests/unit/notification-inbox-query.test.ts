import test from 'node:test';
import assert from 'node:assert/strict';
import { buildInboxQuery, INBOX_TABS } from '../../src/lib/notifications/inbox-query.ts';
import { HR_RESOURCE_PATHS, MODULE_FILTERS, resolveNotificationTargetPath } from '../../src/lib/notifications/inbox.ts';

test('"Assigned to me" asks for the ASSIGNMENT category and mentions use the server view', () => {
  assert.equal(buildInboxQuery('assigned', {}).category, 'ASSIGNMENT');
  const mentions = buildInboxQuery('mentions', { workspaceId: 'ws-1' });
  assert.equal(mentions.view, 'mentions');
  assert.equal(mentions.category, undefined);
  assert.equal(mentions.workspaceId, 'ws-1');
  assert.equal(buildInboxQuery('needs_ack', {}).view, 'needs_ack');
  assert.equal(buildInboxQuery('archived', {}).isArchived, true);
  assert.equal(buildInboxQuery('all', {}).isArchived, false);
});

test('filters are passed through only when set', () => {
  const q = buildInboxQuery('all', { module: 'HRMS', priority: 'HIGH', search: '  payslip ' });
  assert.deepEqual([q.module, q.priority, q.search], ['HRMS', 'HIGH', 'payslip']);
  const empty = buildInboxQuery('all', { module: '', priority: '', search: '  ' });
  assert.equal('module' in empty || 'priority' in empty || 'search' in empty, false);
  assert.ok(INBOX_TABS.some((t) => t.id === 'assigned'));
});

test('HR and attendance modules can be filtered', () => {
  const values = MODULE_FILTERS.map((m) => m.value);
  assert.ok(values.includes('ATTENDANCE'));
  assert.ok(values.includes('HRMS'));
});

test('HR and field notifications open their module screen without ids in the URL', () => {
  const at = (resourceType: string) => resolveNotificationTargetPath({ deepLink: null, resourceType, resourceId: 'secret-id' });
  assert.equal(at('HRMS_PAYSLIP'), '/hrms/payroll/payslips');
  assert.equal(at('HRMS_LEAVE'), '/hrms/leave');
  assert.equal(at('HRMS_EXPENSE'), '/hrms/payroll/expenses');
  assert.equal(at('HRMS_LOAN'), '/hrms/payroll/expenses');
  assert.equal(at('HRMS_ROSTER'), '/hrms/shifts');
  assert.equal(at('HRMS_EMPLOYEE'), '/hrms/me');
  assert.equal(at('FIELD_CLIENT_VISIT'), '/attendance/field');
  assert.equal(at('MILESTONE'), '/projects');
  for (const path of Object.values(HR_RESOURCE_PATHS)) assert.ok(!path.includes('secret-id'));
  // A safe deep link from the server still wins.
  assert.equal(
    resolveNotificationTargetPath({ deepLink: '/hrms/leave?request=1', resourceType: 'HRMS_LEAVE', resourceId: 'x' }),
    '/hrms/leave?request=1',
  );
});
