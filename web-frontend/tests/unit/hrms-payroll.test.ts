import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateRouteAccess } from '../../src/lib/workspace/route-access.ts';

const isModuleVisible = (m: string) => m === 'hrms' || m === 'tasks';

describe('HRMS Payroll Web Route Access & Salary Isolation', () => {
  it('blocks ordinary workspace ADMIN and MANAGER from salary/payroll routes while allowing self-service payslips and expenses', () => {
    const ordinaryAdminGrants = new Set([
      'workspace.read',
      'workspace.update',
      'hrms.view',
      'hrms.directory.view',
      'hrms.payslips.self',
      'hrms.expenses.apply',
    ]);
    const hasPermission = (k: string) => ordinaryAdminGrants.has(k);

    for (const restrictedPath of [
      '/hrms/payroll',
      '/hrms/payroll/structures',
      '/hrms/payroll/compensation',
      '/hrms/payroll/runs',
      '/hrms/payroll/settings',
    ]) {
      const decision = evaluateRouteAccess({
        href: restrictedPath,
        workspaceType: 'BUSINESS',
        memberType: 'ADMIN',
        hasPermission,
        isModuleVisible,
      });
      assert.equal(decision.allowed, false, `Expected ${restrictedPath} to be blocked for ordinary admin`);
      assert.equal(decision.reason, 'permission_denied');
    }

    for (const selfPath of ['/hrms/payroll/payslips', '/hrms/payroll/expenses']) {
      const decision = evaluateRouteAccess({
        href: selfPath,
        workspaceType: 'BUSINESS',
        memberType: 'ADMIN',
        hasPermission,
        isModuleVisible,
      });
      assert.equal(decision.allowed, true, `Expected ${selfPath} to be allowed for self-service`);
    }
  });

  it('allows Payroll Manager on payroll administration routes and blocks personal workspaces', () => {
    const payrollMgrGrants = new Set([
      'hrms.view',
      'hrms.payroll.view',
      'hrms.compensation.view',
      'hrms.compensation.manage',
      'hrms.payroll.prepare',
      'hrms.payroll.disburse',
      'hrms.payroll.settings',
      'hrms.payslips.self',
      'hrms.expenses.apply',
      'hrms.expenses.approve',
      'hrms.loans.manage',
    ]);
    const hasPermission = (k: string) => payrollMgrGrants.has(k);

    for (const path of [
      '/hrms/payroll',
      '/hrms/payroll/structures',
      '/hrms/payroll/compensation',
      '/hrms/payroll/runs',
      '/hrms/payroll/expenses',
      '/hrms/payroll/payslips',
      '/hrms/payroll/settings',
    ]) {
      const allowed = evaluateRouteAccess({
        href: path,
        workspaceType: 'BUSINESS',
        memberType: 'MEMBER',
        hasPermission,
        isModuleVisible,
      });
      assert.equal(allowed.allowed, true, `Expected ${path} allowed for Payroll Manager`);

      const personalBlocked = evaluateRouteAccess({
        href: path,
        workspaceType: 'PERSONAL',
        memberType: 'OWNER',
        hasPermission: () => true,
        isModuleVisible: () => true,
      });
      assert.equal(personalBlocked.allowed, false);
      assert.equal(personalBlocked.reason, 'personal_excluded');
    }
  });
});
