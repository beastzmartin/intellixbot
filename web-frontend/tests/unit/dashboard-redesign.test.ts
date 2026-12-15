import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { QueryCache } from '../../src/lib/data/query-cache.ts';
import { canOpenRoute } from '../../src/lib/workspace/route-access.ts';

const src = (p: string) => fs.readFileSync(path.join(import.meta.dirname, '../../src', p), 'utf8');
const exists = (p: string) => fs.existsSync(path.join(import.meta.dirname, '../../src', p));

const DASHBOARD_UI_FILES = [
  'app/dashboard/page.tsx',
  'app/dashboard/loading.tsx',
  'components/dashboards/DashboardKpiCards.tsx',
  'components/dashboards/DashboardOperationalWidgets.tsx',
  'components/dashboards/DashboardViewSwitcher.tsx',
  'components/dashboards/DashboardQuickActions.tsx',
  'components/dashboards/DashboardFilterBar.tsx',
  'components/dashboards/DashboardWidgetShell.tsx',
  'components/dashboards/CustomizableDashboardCanvas.tsx',
  'components/dashboards/SmartActionCenterWidget.tsx',
  'components/dashboards/DashboardCharts.tsx',
  'components/reports/ReportCharts.tsx',
  'components/attendance/command-center/CommandCenterKpisWidget.tsx',
  'components/layout/Header.tsx',
  'components/ui/Badge.tsx',
];

describe('Dashboard redesign tokens, contrast & structure', () => {
  it('uses zero raw hex literals across redesigned dashboard UI files', () => {
    for (const file of DASHBOARD_UI_FILES) {
      assert.doesNotMatch(src(file), /#[0-9a-fA-F]{3,8}\b/, `${file} must not contain raw hex colors`);
    }
  });

  it('uses WCAG AA *-ink status tokens and removes bare low-contrast text classes', () => {
    const badge = src('components/ui/Badge.tsx');
    assert.match(badge, /text-success-ink/);
    assert.match(badge, /text-warning-ink/);
    assert.match(badge, /text-destructive-ink/);

    for (const file of [
      'app/dashboard/page.tsx',
      'components/dashboards/DashboardOperationalWidgets.tsx',
      'components/dashboards/DashboardQuickActions.tsx',
      'components/dashboards/DashboardWidgetShell.tsx',
      'components/dashboards/SmartActionCenterWidget.tsx',
      'components/attendance/command-center/CommandCenterKpisWidget.tsx',
      'components/ui/Badge.tsx',
    ]) {
      assert.doesNotMatch(
        src(file),
        /\btext-(?:success|warning|destructive)(?![-\w])/,
        `${file} should use *-ink status tokens instead of bare text-success/warning/destructive`,
      );
    }
  });

  it('removes dead DashboardRoleViews.tsx file', () => {
    assert.equal(exists('components/dashboards/DashboardRoleViews.tsx'), false);
  });

  it('configures DashboardKpiCards with Tasks-style card anatomy and permission-gated links', () => {
    const kpi = src('components/dashboards/DashboardKpiCards.tsx');
    assert.match(kpi, /rounded-\[14px\]/);
    assert.match(kpi, /tabular-nums/);
    assert.match(kpi, /canOpenRoute\(target,\s*hasPermission\)/);
    assert.match(kpi, /h-0\.5/);
    for (const accent of ['indigo', 'rose', 'amber', 'emerald', 'sky', 'slate']) {
      assert.match(kpi, new RegExp(`\\b${accent}:`));
    }
  });

  it('upgrades CustomizableDashboardCanvas KPIs, task rows, tables, timezone formatting, and timers', () => {
    const canvas = src('components/dashboards/CustomizableDashboardCanvas.tsx');
    assert.match(canvas, /DashboardKpiCards/);
    assert.match(canvas, /DashboardKpiGrid/);
    assert.match(canvas, /DashboardKpiCard/);
    assert.match(canvas, /href="\/my-tasks\?mine=MY_WORK"/);
    assert.match(canvas, /useTaskCompletionAction/);
    assert.match(canvas, /data-row-open/);
    assert.match(canvas, /ProgressBar/);
    assert.match(canvas, /StatusPill/);
    assert.match(canvas, /DueLabel/);
    assert.match(canvas, /AvatarStack/);
    assert.match(canvas, /overview\.workspaceMeta\?\.timezone/);
    assert.match(canvas, /formatCheckInTime/);
  });

  it('wires DashboardViewSwitcher as underline tabs with keyboard navigation', () => {
    const switcher = src('components/dashboards/DashboardViewSwitcher.tsx');
    assert.match(switcher, /border-b border-border/);
    assert.match(switcher, /text-primary-ink/);
    assert.match(switcher, /after:bg-primary/);
    assert.match(switcher, /ArrowLeft/);
    assert.match(switcher, /ArrowRight/);
    assert.match(switcher, /if \(eligible\.length <= 1\) return null/);
  });

  it('wires DashboardFilterBar with supportedFilters gating, search shortcut hook, and reset/save defaults', () => {
    const filterBar = src('components/dashboards/DashboardFilterBar.tsx');
    assert.match(filterBar, /options\?\.supportedFilters/);
    assert.match(filterBar, /data-page-search/);
    assert.match(filterBar, /Save default filters/);
    assert.match(filterBar, /Reset/);
    assert.match(filterBar, /opts\?\.employees\?\.length/);
    assert.match(filterBar, /opts\?\.clients\?\.length/);
    assert.match(filterBar, /opts\?\.approvalStatuses\?\.length/);
  });

  it('wires dashboard/page.tsx with borderless PageHeader, alerts, SWR cache, lazy modals, and shortcuts', () => {
    const page = src('app/dashboard/page.tsx');
    assert.match(page, /<PageHeader/);
    assert.match(page, /overview\?\.alerts|visibleAlerts/);
    assert.match(page, /canOpenRoute\(/);
    assert.match(page, /Add member/);
    assert.match(page, /queryCache\.(?:get|fetch|set|invalidate)/);
    assert.match(page, /next\/dynamic/);
    assert.match(page, /useShortcuts\(/);
    assert.match(page, /selectedTaskId\s*&&\s*activeWorkspaceId\s*&&/);
    assert.match(page, /addModalOpen\s*&&/);
    assert.match(page, /configTarget\s*&&/);
    assert.match(page, /DashboardLoadingGrid/);
    assert.match(src('app/dashboard/loading.tsx'), /DashboardPageSkeleton/);
  });

  it('adds interactive spline area trend chart, multi-layered donut breakdown, and operational bento widgets', () => {
    const reportCharts = src('components/reports/ReportCharts.tsx');
    assert.match(reportCharts, /VelocityTrendChart/);
    assert.match(reportCharts, /buildSmoothSpline/);
    assert.match(reportCharts, /Total Volume/);
    assert.match(reportCharts, /strokeLinecap="round"/);
    assert.match(reportCharts, /onMouseEnter/);
    assert.match(reportCharts, /onFocus/);

    const dashCharts = src('components/dashboards/DashboardCharts.tsx');
    assert.match(dashCharts, /AttendanceDailyTrendBars/);
    assert.match(dashCharts, /StatusPill/);
    assert.match(dashCharts, /projectHealthToken/);

    const opsWidgets = src('components/dashboards/DashboardOperationalWidgets.tsx');
    assert.match(opsWidgets, /grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4/);
    assert.match(opsWidgets, /CircularProgressRing/);
    assert.match(opsWidgets, /Create Project/);
    assert.match(opsWidgets, /TeamWorkloadWidget/);
    assert.match(opsWidgets, /ApprovalReviewQueueWidget/);
    assert.match(opsWidgets, /OperationsHealthWidget/);
    assert.match(opsWidgets, /RecentActivityFeedWidget/);
  });
});

describe('Dashboard QueryCache isolation and route authorization checks', () => {
  it('isolates cached dashboard state across workspaces and invalidates cleanly by prefix', async () => {
    const cache = new QueryCache();
    await cache.fetch(['ws-a', 'dashboard', 'OWNER_OVERVIEW', 1, '{}'], async () => ({ perspective: 'OWNER_OVERVIEW', ws: 'a' }));
    await cache.fetch(['ws-a', 'dashboard-layout', 'OWNER_OVERVIEW', 1], async () => ({ revision: 3 }));
    await cache.fetch(['ws-b', 'dashboard', 'OWNER_OVERVIEW', 1, '{}'], async () => ({ perspective: 'OWNER_OVERVIEW', ws: 'b' }));

    assert.equal(cache.get(['ws-b', 'dashboard', 'OWNER_OVERVIEW', 1, '{}'])?.data.ws, 'b');
    assert.equal(cache.isFresh(['ws-a', 'dashboard', 'OWNER_OVERVIEW', 1, '{}']), true);
    cache.invalidate(['ws-a', 'dashboard']);
    assert.equal(cache.isFresh(['ws-a', 'dashboard', 'OWNER_OVERVIEW', 1, '{}']), false);
    assert.equal(cache.get(['ws-a', 'dashboard', 'OWNER_OVERVIEW', 1, '{}'])?.stale, true);
    assert.equal(cache.isFresh(['ws-a', 'dashboard', 'layout', 'OWNER_OVERVIEW', 1]), false);
    assert.equal(cache.isFresh(['ws-b', 'dashboard', 'OWNER_OVERVIEW', 1, '{}']), true);
    assert.equal(cache.get(['ws-b', 'dashboard', 'OWNER_OVERVIEW', 1, '{}'])?.data.ws, 'b');
    cache.clear();
    assert.equal(cache.get(['ws-b', 'dashboard', 'OWNER_OVERVIEW', 1, '{}']), undefined);
  });

  it('gates KPI drilldown destinations strictly via canOpenRoute', () => {
    const denyAll = () => false;
    for (const href of ['/overdue', '/projects', '/reports', '/people', '/approvals', '/today', '/my-tasks?mine=MY_WORK', '/tasks']) {
      assert.equal(canOpenRoute(href, denyAll), false, `${href} must be blocked without permissions`);
    }

    assert.equal(canOpenRoute('/overdue', (p) => p === 'task.read'), true);
    assert.equal(canOpenRoute('/my-tasks?mine=MY_WORK', (p) => p === 'task.read'), true);
    assert.equal(canOpenRoute('/projects', (p) => p === 'project.read'), true);
    assert.equal(canOpenRoute('/reports', (p) => p === 'reports.view'), true);
    assert.equal(canOpenRoute('/approvals', (p) => p === 'approval.read'), true);
    assert.equal(canOpenRoute('/people', (p) => p === 'employees.view'), false);
    assert.equal(
      canOpenRoute('/people', (p) => p === 'employees.view' || p === 'workspace.members.read'),
      true,
    );
  });
});
