import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { filterFallbackNavigationGroups } from '../../src/lib/navigation/navigation-fallback.ts';
import { isWorkspaceModuleVisible } from '../../src/lib/workspace/module-visibility.ts';
import { canOpenRoute, evaluateRouteAccess } from '../../src/lib/workspace/route-access.ts';

/**
 * DEC-337: plain members never see HRMS. Mirrors the server (navigation-registry.constant.ts): every HRMS page
 * and nav item needs hrms.view; attendance/leave/approval keys no longer open HRMS. Workload uses workload.read.
 */
const MEMBER_KEYS = [
  'workspace.read',
  'task.read',
  'task.create',
  'project.read',
  'attendance.view',
  'attendance.create',
  'leave.view',
  'leave.create',
  'approval.read',
  'approval.decide',
  'calendar.view',
];
const memberHas = (k: string) => MEMBER_KEYS.includes(k);

const HRMS_PATHS = [
  '/hrms',
  '/hrms/me',
  '/hrms/leave',
  '/hrms/shifts',
  '/hrms/holidays',
  '/hrms/policies',
  '/hrms/approvals',
  '/hrms/directory',
  '/hrms/org-chart',
  '/hrms/payroll/payslips',
  '/hrms/payroll/expenses',
  '/hrms/helpdesk',
];

const visible = (p: { moduleKey: string; workspaceType?: string | null; enabledModules?: string[] | null; memberModuleAccess?: Record<string, boolean> | null; isOwner?: boolean }) =>
  isWorkspaceModuleVisible({
    moduleKey: p.moduleKey as never,
    workspaceType: p.workspaceType,
    enabledModules: p.enabledModules,
    memberModuleAccess: p.memberModuleAccess,
    isOwner: p.isOwner,
  });

describe('DEC-337 members never see HRMS (web)', () => {
  it('every /hrms route is closed for a plain member', () => {
    for (const path of HRMS_PATHS) {
      assert.equal(canOpenRoute(path, memberHas), false, `${path} must be closed for a member`);
      const d = evaluateRouteAccess({
        href: path,
        workspaceType: 'ORGANIZATION',
        memberType: 'EMPLOYEE',
        hasPermission: memberHas,
        isModuleVisible: () => true,
      });
      assert.equal(d.allowed, false, path);
      assert.equal(d.reason, 'permission_denied', path);
    }
  });

  it('a self-service HRMS key without hrms.view does not open the page', () => {
    const has = (k: string) => memberHas(k) || k === 'hrms.payslips.self' || k === 'hrms.leave.view';
    assert.equal(canOpenRoute('/hrms/payroll/payslips', has), false);
    assert.equal(canOpenRoute('/hrms/leave', has), false);
  });

  it('HRMS opens with hrms.view plus the page key', () => {
    const has = (k: string) => ['hrms.view', 'hrms.leave.view', 'hrms.shifts.view'].includes(k);
    assert.equal(canOpenRoute('/hrms', has), true);
    assert.equal(canOpenRoute('/hrms/leave', has), true);
    assert.equal(canOpenRoute('/hrms/shifts', has), true);
    assert.equal(canOpenRoute('/hrms/payroll/runs', has), false);
  });

  it('member keeps Attendance and Leave pages', () => {
    assert.equal(canOpenRoute('/attendance', memberHas), true);
    assert.equal(canOpenRoute('/attendance/leave', memberHas), true);
    assert.equal(canOpenRoute('/leave', memberHas), true);
  });

  it('fallback navigation shows no HRMS item for a member, even with attendance/leave/approval keys', () => {
    const groups = filterFallbackNavigationGroups(
      {
        workspaceType: 'ORGANIZATION',
        isOwner: false,
        isExternalClientOnly: false,
        memberType: 'EMPLOYEE',
        enabledModules: ['tasks', 'projects', 'attendance', 'leave', 'hrms', 'approvals'],
        hasPermission: (k) => memberHas(k) || k === 'leave.approve',
      },
      visible,
    );
    const items = groups.flatMap((g) => g.items);
    assert.equal(items.some((i) => i.moduleGroup === 'hrms'), false);
    assert.equal(groups.some((g) => g.key === 'hrms'), false);
    assert.equal(items.some((i) => i.moduleGroup === 'attendance'), true);
  });

  it('fallback navigation keeps HRMS for hrms.view holders and owners', () => {
    const base = {
      workspaceType: 'ORGANIZATION',
      isExternalClientOnly: false,
      memberType: 'EMPLOYEE',
      enabledModules: ['tasks', 'hrms'],
    };
    const hr = filterFallbackNavigationGroups(
      { ...base, isOwner: false, hasPermission: (k) => k === 'hrms.view' || k === 'hrms.leave.view' },
      visible,
    ).flatMap((g) => g.items);
    assert.equal(hr.some((i) => i.id === 'hrms-me'), true);
    assert.equal(hr.some((i) => i.id === 'hrms-leave'), true);

    const owner = filterFallbackNavigationGroups({ ...base, isOwner: true, hasPermission: () => false }, visible).flatMap(
      (g) => g.items,
    );
    assert.equal(owner.some((i) => i.moduleGroup === 'hrms'), true);
  });

  it('Workload follows workload.read (NAV-WORKLOAD-WEB)', () => {
    assert.equal(canOpenRoute('/workload', (k) => k === 'workload.read'), true);
    assert.equal(canOpenRoute('/workload', (k) => k === 'workload.view'), false);
  });
});
