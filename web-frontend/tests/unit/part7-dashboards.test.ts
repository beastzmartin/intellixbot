import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';

const SRC = path.resolve(import.meta.dirname, '../../src');
const readSrc = (rel: string) => fs.readFileSync(path.join(SRC, rel), 'utf8');

describe('Part 7 Web Dashboards Security, Permissions & UX', () => {
  it('enforces real permissions and delegated billing without requiring billing module flag in DashboardQuickActions', () => {
    const code = readSrc('components/dashboards/DashboardQuickActions.tsx');
    assert.ok(code.includes('BILLING_DELEGATE_PERMISSIONS'));
    assert.ok(code.includes("'billing.manage'") && code.includes("'billing.subscription.manage'"));

    const billingIdx = code.indexOf('manage_billing:');
    assert.ok(billingIdx > -1, 'manage_billing quick action should exist');
    const billingBlock = code.slice(billingIdx, billingIdx + 250);
    assert.ok(!billingBlock.includes("requiredModule: 'billing'"));
    assert.ok(billingBlock.includes('ownerOrBillingOnly: true'));

    for (const actionId of [
      'view_approvals',
      'view_checklists',
      'open_my_tasks',
      'open_checklists',
      'add_idea',
      'open_calendar',
    ]) {
      const idx = code.indexOf(`${actionId}:`);
      assert.ok(idx > -1, `Expected quick action ${actionId}`);
      const block = code.slice(idx, idx + 250);
      assert.ok(
        block.includes('requiredPerm:') || block.includes('requiredAnyPerms:'),
        `${actionId} must enforce explicit permission checks`,
      );
    }
  });

  it('gates member and client filters strictly by supportedFilters in DashboardFilterBar', () => {
    const code = readSrc('components/dashboards/DashboardFilterBar.tsx');
    assert.ok(code.includes("const showMember = supported.has('employeeId') && Boolean(opts?.employees?.length);"));
    assert.ok(code.includes("const showClient = supported.has('clientId') && Boolean(opts?.clients?.length);"));
  });

  it('replaces window.confirm with ConfirmDialog and handles 409 layout revision conflicts on /dashboard', () => {
    const code = readSrc('app/dashboard/page.tsx');
    assert.ok(!code.includes('window.confirm'));
    assert.ok(code.includes('ConfirmDialog'));
    assert.ok(code.includes('LAYOUT_REVISION_CONFLICT'));
    assert.ok(code.includes('Reload latest layout'));
  });

  it('surfaces inline action errors, tablet col-span-6, unavailable attendance banner, and delegated billing text in Canvas', () => {
    const code = readSrc('components/dashboards/CustomizableDashboardCanvas.tsx');
    assert.ok(code.includes('md:col-span-6'));
    assert.ok(code.includes('actionError'));
    assert.ok(code.includes('DashboardUnavailableBanner'));
    assert.ok(!code.includes('Only the workspace owner can view subscription'));
    assert.ok(code.includes('Stop timer') || code.includes('stopTimer'));
    assert.ok(code.includes('markAsRead'));
    assert.ok(code.includes('approveLeaveRequest'));
  });

  it('wires /dashboards builder with queryDashboardData, all 8 widget types, scope bindings, PROJECT_COLLABORATOR guard, and semantic ink tokens', () => {
    const code = readSrc('app/dashboards/page.tsx');
    assert.ok(code.includes('dashboardsApi.queryDashboardData'));
    assert.ok(code.includes('dashboardsApi.getFilterOptions'));
    assert.ok(code.includes('PROJECT_COLLABORATOR'));
    assert.ok(code.includes('ConfirmDialog'));
    assert.ok(!code.includes('window.confirm'));
    assert.equal(code.match(/#[0-9a-fA-F]{3,8}\b/g), null, 'Expected zero raw hex literals');
    assert.equal(
      code.match(/\btext-destructive(?!-ink)\b/g),
      null,
      'Expected semantic text-destructive-ink instead of bare text-destructive',
    );
    for (const wt of [
      'KPI_CARD',
      'TASK_LIST',
      'BAR_CHART',
      'LINE_CHART',
      'DONUT_CHART',
      'WORKLOAD_SUMMARY',
      'APPROVAL_QUEUE',
      'RECENT_ACTIVITY',
    ]) {
      assert.ok(code.includes(`'${wt}'`), `Custom dashboard builder missing ${wt}`);
    }
  });

  it('aligns ScheduleShareModals widget preset with WORKLOAD_SUMMARY instead of WORKLOAD_BAR', () => {
    const code = readSrc('components/reports/ScheduleShareModals.tsx');
    assert.ok(code.includes('WORKLOAD_SUMMARY'));
    assert.ok(!code.includes('WORKLOAD_BAR'));
  });
});
