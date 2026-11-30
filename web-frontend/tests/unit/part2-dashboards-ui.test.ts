import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

function formatMetricDisplay(val: number | null | undefined, suffix = '', emptyLabel = 'N/A'): string {
  if (val === null || val === undefined || Number.isNaN(val)) return emptyLabel;
  return `${val}${suffix}`;
}

function filterAllowedQuickActions(params: {
  allowedActionIds: string[];
  actionMeta: Record<string, { perm?: string; mod?: string; ownerOnly?: boolean }>;
  isOwner: boolean;
  enabledModules: string[];
  hasPermission: (k: string) => boolean;
}): string[] {
  return params.allowedActionIds.filter((id) => {
    const meta = params.actionMeta[id];
    if (!meta) return false;
    if (meta.ownerOnly && !params.isOwner) return false;
    if (meta.mod && !params.enabledModules.includes(meta.mod)) return false;
    if (meta.perm && !params.isOwner && !params.hasPermission(meta.perm)) return false;
    return true;
  });
}

describe('Part 2 Frontend Dashboard Metrics & Custom Role Quick Actions', () => {
  it('renders N/A rather than 100% when completion rates are null on empty workspaces', () => {
    assert.equal(formatMetricDisplay(null, '%', 'N/A (No tasks)'), 'N/A (No tasks)');
    assert.equal(formatMetricDisplay(undefined, '%'), 'N/A');
    assert.equal(formatMetricDisplay(85.5, '%'), '85.5%');
    assert.equal(formatMetricDisplay(0, '%'), '0%');
  });

  it('dynamically filters quick actions for custom roles without relying on role names', () => {
    const meta = {
      create_task: { perm: 'task.create', mod: 'tasks' },
      manage_billing: { ownerOnly: true, mod: 'billing' },
      generate_report: { mod: 'reports' },
      check_in_out: { perm: 'attendance.create', mod: 'attendance' },
    };

    const customOpsExec = filterAllowedQuickActions({
      allowedActionIds: ['create_task', 'manage_billing', 'generate_report', 'check_in_out'],
      actionMeta: meta,
      isOwner: false,
      enabledModules: ['tasks', 'projects', 'reports'],
      hasPermission: (k) => ['task.read', 'task.create', 'project.read', 'reports.view'].includes(k),
    });

    assert.deepEqual(customOpsExec, ['create_task', 'generate_report']);
    assert.ok(!customOpsExec.includes('manage_billing'));
    assert.ok(!customOpsExec.includes('check_in_out'));
  });
});
