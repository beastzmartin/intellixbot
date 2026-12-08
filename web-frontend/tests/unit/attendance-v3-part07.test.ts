import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

const ALLOWED_OPERATIONS_ROUTES = ['/attendance/operations', '/attendance/corrections'];

function canOpenOperationsRoute(href: string, permissions: string[]): boolean {
  if (!ALLOWED_OPERATIONS_ROUTES.includes(href)) return false;
  return permissions.includes('attendance.view') || permissions.includes('attendance.manage');
}

function summarizeApprovalQueue(items: Array<{ status: string; isOverdue?: boolean; escalationCount?: number }>) {
  return {
    total: items.length,
    pending: items.filter((i) => ['PENDING', 'IN_REVIEW'].includes(i.status)).length,
    overdue: items.filter((i) => Boolean(i.isOverdue)).length,
    escalated: items.filter((i) => (i.escalationCount ?? 0) > 0).length,
    changesRequested: items.filter((i) => i.status === 'CHANGES_REQUESTED').length,
  };
}

function sanitizeFormulaCsvCell(raw: string): string {
  return /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
}

describe('Attendance 3.0 Part 07 — Web Operations & Approval Center UI Logic', () => {
  it('enforces operations route permissions cleanly', () => {
    assert.equal(canOpenOperationsRoute('/attendance/operations', ['attendance.view']), true);
    assert.equal(canOpenOperationsRoute('/attendance/operations', ['task.read']), false);
    assert.equal(canOpenOperationsRoute('/attendance/corrections', ['attendance.manage']), true);
  });

  it('aggregates unified approval queue counters accurately', () => {
    const summary = summarizeApprovalQueue([
      { status: 'PENDING', isOverdue: true, escalationCount: 1 },
      { status: 'IN_REVIEW', isOverdue: false, escalationCount: 0 },
      { status: 'CHANGES_REQUESTED', isOverdue: false, escalationCount: 0 },
      { status: 'APPROVED', isOverdue: false, escalationCount: 0 },
    ]);
    assert.equal(summary.total, 4);
    assert.equal(summary.pending, 2);
    assert.equal(summary.overdue, 1);
    assert.equal(summary.escalated, 1);
    assert.equal(summary.changesRequested, 1);
  });

  it('neutralizes CSV spreadsheet formula prefixes consistently', () => {
    assert.equal(sanitizeFormulaCsvCell('=CMD()'), "'=CMD()");
    assert.equal(sanitizeFormulaCsvCell('@SUM(A1)'), "'@SUM(A1)");
    assert.equal(sanitizeFormulaCsvCell('Normal Note'), 'Normal Note');
  });
});
