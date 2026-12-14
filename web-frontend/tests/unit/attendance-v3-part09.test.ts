import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { canOpenRoute, getRoutePermission } from '../../src/lib/workspace/route-access.ts';
import { filterFallbackNavigationGroups } from '../../src/lib/navigation/navigation-fallback.ts';

describe('Attendance 3.0 Part 09 — Web Field Workforce Route & Navigation Governance', () => {
  it('enforces field operations permissions and attendance module for /attendance/field', () => {
    const rule = getRoutePermission('/attendance/field');
    assert.ok(rule);
    assert.equal(rule.permission, 'attendance.approve');
    assert.equal(rule.requiredModule, 'attendance');
    // Plain attendance.view does not grant Field Workforce operations
    assert.equal(canOpenRoute('/attendance/field', (k) => k === 'attendance.view'), false);
    assert.equal(canOpenRoute('/attendance/field', (k) => k === 'task.read'), false);
    assert.equal(canOpenRoute('/attendance/field', (k) => k === 'attendance.approve'), true);
    assert.equal(canOpenRoute('/attendance/field', (k) => k === 'attendance.manage'), true);
  });

  it('includes Field Workforce nav entry inside attendance group for authorized supervisors regardless of Location Intelligence status', () => {
    const groups = filterFallbackNavigationGroups(
      {
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        isExternalClientOnly: false,
        enabledModules: ['attendance', 'tasks'],
        hasPermission: (k) => k === 'attendance.view' || k === 'attendance.approve',
      },
      ({ moduleKey, enabledModules }) => Boolean(enabledModules?.includes(moduleKey)),
    );

    const attGroup = groups.find((g) => g.key === 'attendance');
    assert.ok(attGroup);
    const fieldItem = attGroup.items.find((i) => i.href === '/attendance/field');
    assert.ok(fieldItem);
    assert.equal(fieldItem.label, 'Field Workforce');

    // Also confirm Location Intelligence nav stays gated when user lacks location_intel permissions
    const opsGroup = groups.find((g) => g.key === 'operations');
    assert.equal(Boolean(opsGroup?.items.some((i) => i.href === '/location-intelligence')), false);

    // And plain employee with attendance.view only does not see Field Workforce nav
    const plainEmployeeGroups = filterFallbackNavigationGroups(
      {
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        isExternalClientOnly: false,
        enabledModules: ['attendance', 'tasks'],
        hasPermission: (k) => k === 'attendance.view',
      },
      ({ moduleKey, enabledModules }) => Boolean(enabledModules?.includes(moduleKey)),
    );
    const plainAtt = plainEmployeeGroups.find((g) => g.key === 'attendance');
    assert.equal(Boolean(plainAtt?.items.some((i) => i.href === '/attendance/field')), false);
  });
});
