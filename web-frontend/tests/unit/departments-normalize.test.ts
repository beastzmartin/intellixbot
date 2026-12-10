import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  normalizeDepartment,
  normalizeDepartmentMember,
  normalizeDepartmentReports,
} from '../../src/lib/api/departments.normalize.ts';

// Shapes copied from backend DepartmentsService (listDepartments, getDepartment,
// listMembers, getDepartmentReports).
describe('department normalizers', () => {
  it('maps list card taskStats/totalMembers onto metrics/memberCount', () => {
    const d = normalizeDepartment({
      id: 'd1',
      name: 'Sales',
      code: 'SAL',
      status: 'ACTIVE',
      totalMembers: 12,
      taskStats: { totalTasks: 40, pendingTasks: 30, completedTasks: 10, overdueTasks: 4, progressPercentage: 25 },
    });
    assert.equal(d.memberCount, 12);
    assert.deepEqual(d.metrics, {
      totalTasks: 40,
      completedTasks: 10,
      pendingTasks: 30,
      overdueTasks: 4,
      completionRate: 25,
    });
  });

  it('maps detail _count.members when totalMembers is absent', () => {
    const d = normalizeDepartment({
      id: 'd1',
      _count: { members: 7, tasks: 3 },
      taskStats: { totalTasks: 3, pendingTasks: 1, completedTasks: 2, overdueTasks: 0, progressPercentage: 67 },
    });
    assert.equal(d.memberCount, 7);
    assert.equal(d.metrics.completionRate, 67);
  });

  it('keeps zeros (not NaN) when stats are missing', () => {
    const d = normalizeDepartment({ id: 'd1' });
    assert.equal(d.memberCount, 0);
    assert.deepEqual(d.metrics, { totalTasks: 0, completedTasks: 0, pendingTasks: 0, overdueTasks: 0, completionRate: 0 });
  });

  it('maps member activeTasks onto activeWorkload', () => {
    const m = normalizeDepartmentMember({ id: 'm1', userId: 'u1', departmentRole: 'MEMBER', activeTasks: 5 });
    assert.equal(m.activeWorkload, 5);
  });

  it('flattens report summary and member workload', () => {
    const r = normalizeDepartmentReports({
      summary: { totalTasks: 20, pendingTasks: 15, completedTasks: 5, overdueTasks: 2, completionRate: 25 },
      priorityBreakdown: { urgent: 1, high: 4, medium: 10, low: 5 },
      memberWorkload: [
        {
          user: { id: 'u1', displayName: 'Asha', avatarUrl: null },
          departmentRole: 'HEAD',
          totalAssigned: 8,
          active: 6,
          completed: 2,
          overdue: 1,
        },
      ],
    });
    assert.ok(r);
    assert.equal(r.totalTasks, 20);
    assert.equal(r.completionRate, 25);
    assert.equal(r.overdueTasks, 2);
    assert.equal(r.priorityBreakdown.high, 4);
    assert.deepEqual(r.memberWorkload[0], {
      userId: 'u1',
      displayName: 'Asha',
      avatarUrl: null,
      role: 'HEAD',
      activeTasks: 6,
      completedTasks: 2,
      overdueTasks: 1,
    });
  });

  it('returns null for a missing report (e.g. no reports permission)', () => {
    assert.equal(normalizeDepartmentReports(null), null);
  });
});

it('department sections explain why they failed instead of showing empty lists', async () => {
  const { describeSectionError } = await import('../../src/lib/api/departments.normalize.ts');
  assert.equal(describeSectionError('members', { status: 403 }), "You do not have access to this department's members.");
  assert.equal(describeSectionError('tasks', Object.assign(new Error('offline'), { status: 0 })), 'Could not reach the server to load tasks.');
  assert.equal(describeSectionError('reports', Object.assign(new Error('Boom'), { status: 500 })), 'Reports could not be loaded: Boom');
});
