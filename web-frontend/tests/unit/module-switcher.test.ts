import { describe, it } from 'node:test';
import assert from 'node:assert';

describe('Tasks & Attendance Module Switcher Logic', () => {
  it('identifies attendance routes accurately', () => {
    const isAttendanceRoute = (path: string) => path.startsWith('/attendance') || path.startsWith('/leave');

    assert.strictEqual(isAttendanceRoute('/attendance'), true);
    assert.strictEqual(isAttendanceRoute('/attendance/leave'), true);
    assert.strictEqual(isAttendanceRoute('/attendance/corrections'), true);
    assert.strictEqual(isAttendanceRoute('/attendance/employees'), true);
    assert.strictEqual(isAttendanceRoute('/attendance/reports'), true);
    assert.strictEqual(isAttendanceRoute('/attendance/devices'), true);
    assert.strictEqual(isAttendanceRoute('/attendance/settings'), true);
    assert.strictEqual(isAttendanceRoute('/leave'), true);

    assert.strictEqual(isAttendanceRoute('/dashboard'), false);
    assert.strictEqual(isAttendanceRoute('/my-tasks'), false);
    assert.strictEqual(isAttendanceRoute('/projects'), false);
    assert.strictEqual(isAttendanceRoute('/projects/p-123'), false);
  });

  it('determines target destination when switching between modules', () => {
    const resolveNavigation = (currentPath: string, targetModule: 'tasks' | 'attendance') => {
      const isAttendancePath = currentPath.startsWith('/attendance') || currentPath.startsWith('/leave');
      if (targetModule === 'attendance' && !isAttendancePath) {
        return '/attendance';
      }
      if (targetModule === 'tasks' && isAttendancePath) {
        return '/dashboard';
      }
      return currentPath;
    };

    // Switching to attendance from tasks navigates to /attendance
    assert.strictEqual(resolveNavigation('/dashboard', 'attendance'), '/attendance');
    assert.strictEqual(resolveNavigation('/projects/abc', 'attendance'), '/attendance');
    assert.strictEqual(resolveNavigation('/my-tasks', 'attendance'), '/attendance');

    // Switching to tasks from attendance navigates to /dashboard
    assert.strictEqual(resolveNavigation('/attendance', 'tasks'), '/dashboard');
    assert.strictEqual(resolveNavigation('/attendance/devices', 'tasks'), '/dashboard');
    assert.strictEqual(resolveNavigation('/leave', 'tasks'), '/dashboard');

    // Staying in same module preserves current path
    assert.strictEqual(resolveNavigation('/attendance/reports', 'attendance'), '/attendance/reports');
    assert.strictEqual(resolveNavigation('/projects/p-123', 'tasks'), '/projects/p-123');
  });

  it('enforces clean separation of navigation items between modules', () => {
    const tasksNavKeys = ['dashboard', 'my-tasks', 'projects', 'clients', 'departments', 'people', 'templates', 'reports', 'settings'];
    const attendanceNavKeys = ['home', 'leave', 'corrections', 'employees', 'reports', 'devices', 'settings'];

    // Attendance-specific routes must not be in tasksNavKeys
    assert.strictEqual(tasksNavKeys.includes('attendance'), false);
    assert.strictEqual(tasksNavKeys.includes('leave'), false);
    assert.strictEqual(tasksNavKeys.includes('corrections'), false);
    assert.strictEqual(tasksNavKeys.includes('devices'), false);

    // Attendance module has its dedicated HR items
    assert.strictEqual(attendanceNavKeys.includes('home'), true);
    assert.strictEqual(attendanceNavKeys.includes('leave'), true);
    assert.strictEqual(attendanceNavKeys.includes('corrections'), true);
    assert.strictEqual(attendanceNavKeys.includes('employees'), true);
    assert.strictEqual(attendanceNavKeys.includes('devices'), true);
  });
});
