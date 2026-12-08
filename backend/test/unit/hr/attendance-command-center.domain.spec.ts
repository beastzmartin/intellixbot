import {
  buildCommandCenterAnalytics,
  buildLiveWorkforceAndMetrics,
  buildOrgUnitBreakdown,
  buildUnifiedExceptionInbox,
  NormalizedEmployeeContext,
  resolveAttendanceExperienceMode,
  resolveScheduleForEmployeeOnDate,
} from '../../../src/modules/hr/domain/attendance-command-center.domain';
import { PermissionKey } from '../../../src/modules/rbac/constants/permissions.constant';

describe('Attendance Command Center Domain Engine (Unit)', () => {
  const makeSecCtx = (overrides: Record<string, any> = {}): any => ({
    workspaceId: 'ws-1',
    userId: 'usr-1',
    isOwner: false,
    enabledModules: ['attendance', 'hrms', 'leave', 'employees'],
    memberModuleAccess: null,
    effectivePermissions: [PermissionKey.ATTENDANCE_VIEW],
    permissionScopes: { [PermissionKey.ATTENDANCE_VIEW]: 'OWN' },
    managedDepartmentIds: [],
    managedTeamScope: [],
    ...overrides,
  });

  it('resolves permission-driven experience modes without hardcoded role dependencies', () => {
    expect(resolveAttendanceExperienceMode(makeSecCtx({ isOwner: true })).experienceMode).toBe('EXECUTIVE');

    const hrAdmin = resolveAttendanceExperienceMode(
      makeSecCtx({
        effectivePermissions: [PermissionKey.ATTENDANCE_VIEW, PermissionKey.ATTENDANCE_MANAGE, PermissionKey.ATTENDANCE_APPROVE],
        permissionScopes: {
          [PermissionKey.ATTENDANCE_VIEW]: 'ALL',
          [PermissionKey.ATTENDANCE_MANAGE]: 'ALL',
        },
      }),
    );
    expect(hrAdmin.experienceMode).toBe('HR_ADMIN');
    expect(hrAdmin.canViewTeamOrOrgMetrics).toBe(true);
    expect(hrAdmin.isSelfServiceOnly).toBe(false);

    const deptMgr = resolveAttendanceExperienceMode(
      makeSecCtx({
        effectivePermissions: [PermissionKey.ATTENDANCE_VIEW, PermissionKey.ATTENDANCE_APPROVE],
        permissionScopes: { [PermissionKey.ATTENDANCE_VIEW]: 'DEPARTMENT' },
        managedDepartmentIds: ['dept-1'],
      }),
    );
    expect(deptMgr.experienceMode).toBe('DEPARTMENT_MANAGER');
    expect(deptMgr.canViewOrgBreakdown).toBe(true);

    const lead = resolveAttendanceExperienceMode(
      makeSecCtx({
        effectivePermissions: [PermissionKey.ATTENDANCE_VIEW, PermissionKey.ATTENDANCE_APPROVE],
        permissionScopes: { [PermissionKey.ATTENDANCE_VIEW]: 'REPORTING' },
        managedTeamScope: ['usr-2'],
      }),
    );
    expect(lead.experienceMode).toBe('REPORTING_MANAGER');
    expect(lead.canViewLiveBoard).toBe(true);

    const emp = resolveAttendanceExperienceMode(makeSecCtx());
    expect(emp.experienceMode).toBe('EMPLOYEE');
    expect(emp.isSelfServiceOnly).toBe(true);
    expect(emp.canViewTeamOrOrgMetrics).toBe(false);
  });

  it('computes accurate mutually exclusive statuses, live break/work sessions, accountless workers & null zero-denominators', () => {
    const employees: NormalizedEmployeeContext[] = [
      {
        id: 'emp-working',
        userId: 'u-1',
        employeeCode: 'E001',
        fullName: 'Alice Working',
        employmentType: 'FULL_TIME',
        status: 'ACTIVE',
        departmentId: 'd-1',
        departmentName: 'Engineering',
        branchId: 'b-1',
        branchName: 'HQ',
      },
      {
        id: 'emp-break',
        userId: 'u-2',
        employeeCode: 'E002',
        fullName: 'Bob OnBreak',
        employmentType: 'FULL_TIME',
        status: 'ACTIVE',
        departmentId: 'd-1',
        departmentName: 'Engineering',
        branchId: 'b-1',
        branchName: 'HQ',
      },
      {
        id: 'emp-awaiting',
        userId: null, // Accountless worker!
        employeeCode: 'E003',
        fullName: 'Carlos Accountless',
        employmentType: 'FULL_TIME',
        status: 'ACTIVE',
        departmentId: 'd-1',
        departmentName: 'Engineering',
        branchId: 'b-1',
        branchName: 'HQ',
      },
      {
        id: 'emp-leave',
        userId: 'u-4',
        employeeCode: 'E004',
        fullName: 'Dana OnLeave',
        employmentType: 'FULL_TIME',
        status: 'ACTIVE',
        departmentId: 'd-2',
        departmentName: 'Support',
        branchId: 'b-1',
        branchName: 'HQ',
      },
    ];

    const nightShift = {
      id: 'sh-night',
      name: 'Night Support',
      shiftType: 'OVERNIGHT',
      startTime: '22:00',
      endTime: '06:00',
      isOvernight: true,
      isActive: true,
      graceMinutes: 15,
      minWorkMinutes: 480,
      weeklyOffDays: [6, 7],
    };
    const dayShift = {
      id: 'sh-day',
      name: 'Day Core',
      shiftType: 'FIXED',
      startTime: '09:00',
      endTime: '18:00',
      isOvernight: false,
      isActive: true,
      graceMinutes: 15,
      minWorkMinutes: 480,
      weeklyOffDays: [6, 7],
    };

    const now = new Date('2026-12-07T11:30:00.000Z'); // Monday morning
    const result = buildLiveWorkforceAndMetrics({
      employees,
      records: [
        {
          id: 'rec-1',
          employeeId: 'emp-working',
          userId: 'u-1',
          date: new Date('2026-12-07T00:00:00.000Z'),
          status: 'PRESENT',
          workMode: 'REMOTE',
          checkInAt: new Date('2026-12-07T09:00:00.000Z'),
          workMinutes: 150,
          expectedMinutes: 480,
          lateMinutes: 0,
          approvedOvertimeMinutes: 0,
          overtimeMinutes: 0,
        },
        {
          id: 'rec-2',
          employeeId: 'emp-break',
          userId: 'u-2',
          date: new Date('2026-12-07T00:00:00.000Z'),
          status: 'LATE',
          workMode: 'ON_SITE',
          checkInAt: new Date('2026-12-07T09:25:00.000Z'),
          workMinutes: 110,
          expectedMinutes: 480,
          lateMinutes: 25,
          approvedOvertimeMinutes: 0,
          overtimeMinutes: 0,
        },
      ],
      openSessions: [
        {
          id: 's-1',
          employeeId: 'emp-working',
          sessionType: 'WORK',
          workMode: 'REMOTE',
          startedAt: new Date('2026-12-07T09:00:00.000Z'),
          endedAt: null,
          method: 'WEB',
        },
        {
          id: 's-2',
          employeeId: 'emp-break',
          sessionType: 'BREAK',
          workMode: 'ON_SITE',
          startedAt: new Date('2026-12-07T11:15:00.000Z'),
          endedAt: null,
          method: 'WEB',
        },
      ],
      approvedLeaves: [{ id: 'lv-1', employeeId: 'emp-leave', status: 'APPROVED' }],
      pendingReviews: [],
      pendingCorrectionCount: 0,
      offlinePendingByEmp: new Map(),
      assignments: [
        { employeeId: 'emp-awaiting', scopeType: 'EMPLOYEE', shiftId: 'sh-night', shift: nightShift, isActive: true, effectiveFrom: new Date('2026-01-01') },
      ],
      rosterByEmpDate: new Map(),
      shiftById: new Map([['sh-day', dayShift], ['sh-night', nightShift]]),
      defaultShift: dayShift,
      holidays: [],
      wsSettings: { timezone: 'UTC', workStartTime: '09:00', workEndTime: '18:00', weeklyHolidays: [6, 7] },
      policyByEmp: new Map(),
      dateKey: '2026-12-07',
      timezone: 'UTC',
      now,
    });

    expect(result.summary.totalActiveEmployees).toBe(4);
    expect(result.summary.currentlyWorking).toBe(1);
    expect(result.summary.employeesOnBreak).toBe(1);
    expect(result.summary.approvedLeave).toBe(1);
    expect(result.summary.awaitingShiftStart).toBe(1);
    // Accountless night worker must NOT be marked absent before shift starts
    expect(result.summary.absentEmployees).toBe(0);
    expect(result.summary.remoteAndWfhEmployees).toBe(1);
    expect(result.summary.lateArrivals).toBe(1);
    expect(result.summary.presentEmployees).toBe(2);
    expect(result.summary.attendanceRate).toBeCloseTo(66.67, 1);

    // Zero denominator check -> null, never 100% or NaN
    const zeroResult = buildLiveWorkforceAndMetrics({
      employees: [],
      records: [],
      openSessions: [],
      approvedLeaves: [],
      pendingReviews: [],
      pendingCorrectionCount: 0,
      offlinePendingByEmp: new Map(),
      assignments: [],
      rosterByEmpDate: new Map(),
      shiftById: new Map(),
      defaultShift: null,
      holidays: [],
      wsSettings: null,
      policyByEmp: new Map(),
      dateKey: '2026-12-07',
      timezone: 'UTC',
      now,
    });
    expect(zeroResult.summary.attendanceRate).toBeNull();
    expect(zeroResult.summary.scheduleAdherence).toBeNull();

    // Org Breakdown with Staffing Requirement gap detection
    const org = buildOrgUnitBreakdown({
      groupBy: 'DEPARTMENT',
      liveRows: result.rows,
      units: [{ id: 'd-1', name: 'Engineering' }, { id: 'd-2', name: 'Support' }],
      staffingRequirements: [{ scopeType: 'DEPARTMENT', departmentId: 'd-1', minStaffCount: 5, dayOfWeek: 1 }],
      rosterEntries: [],
      dateKey: '2026-12-07',
    });
    const eng = org.find((u) => u.id === 'd-1');
    expect(eng?.understaffedShiftsCount).toBe(1);
    expect(eng?.currentlyWorkingCount).toBe(1);
    expect(eng?.onBreakCount).toBe(1);

    // Analytics & Unified Exception Inbox checks
    const analytics = buildCommandCenterAnalytics({
      fromKey: '2026-12-06',
      toKey: '2026-12-07',
      timezone: 'UTC',
      records: [
        {
          id: 'r-1',
          employeeId: 'emp-working',
          date: new Date('2026-12-07T00:00:00.000Z'),
          status: 'PRESENT',
          workMinutes: 150,
          expectedMinutes: 480,
          overtimeMinutes: 60,
          approvedOvertimeMinutes: 30,
        },
      ],
      sessions: [
        { employeeId: 'emp-working', sessionType: 'WORK', startedAt: new Date('2026-12-07T09:00:00.000Z'), endedAt: null },
      ],
      punchEvents: [{ occurredAt: new Date('2026-12-07T09:00:00.000Z'), eventType: 'CHECK_IN', method: 'REMOTE', isOffline: false }],
      verificationReviews: [],
      liveRows: result.rows,
      employees,
      departmentBreakdown: org,
      branchBreakdown: [],
      now,
    });
    expect(analytics.overtimeTrend.length).toBe(2);
    expect(analytics.hourlyWorkforceAvailability.length).toBe(24);
    expect(analytics.hourlyWorkforceAvailability[9].activeCount).toBe(1);

    const inbox = buildUnifiedExceptionInbox({
      records: [
        {
          id: 'rec-open',
          employeeId: 'emp-break',
          date: new Date('2026-12-06T00:00:00.000Z'),
          status: 'LATE',
          discrepancyStatus: 'OPEN',
          discrepancyCode: 'MISSING_CHECKOUT',
          lateMinutes: 25,
          createdAt: new Date('2026-12-06T18:00:00.000Z'),
        },
      ],
      verificationReviews: [
        {
          id: 'rev-1',
          employeeId: 'emp-break',
          attendanceRecordId: 'rec-open',
          dateKey: '2026-12-06',
          status: 'PENDING',
          queueCategory: 'LOCATION_DISCREPANCY',
          riskLevel: 'HIGH',
          createdAt: new Date('2026-12-06T18:05:00.000Z'),
        },
      ],
      offlineConflicts: [],
      workforceRequests: [],
      employeeMap: new Map(employees.map((e) => [e.id, e])),
      timezone: 'UTC',
      capabilities: resolveAttendanceExperienceMode(makeSecCtx({ isOwner: true })),
      now,
    });
    expect(inbox.length).toBe(2);
    expect(inbox.some((i) => i.category === 'MISSING_CHECKOUT' && i.severity === 'CRITICAL')).toBe(true);
    expect(inbox.some((i) => i.category === 'GEOFENCE_FAILURE' && i.severity === 'HIGH')).toBe(true);
  });

  it('ignores unpublished DRAFT roster entries and respects holiday calendar overrides', () => {
    const schedDraft = resolveScheduleForEmployeeOnDate({
      employee: { id: 'e-1', branchId: 'b-1' },
      dateKey: '2026-12-25',
      timezone: 'UTC',
      wsSettings: { workStartTime: '09:00', workEndTime: '18:00', weeklyHolidays: [6, 7] },
      rosterEntry: { publishState: 'DRAFT', dayType: 'OFF' },
      assignments: [],
      shiftById: new Map(),
      holidays: [{ dateKey: '2026-12-25', branchId: null, isOptional: false }],
    });
    expect(schedDraft.isHoliday).toBe(true);
    expect(schedDraft.scheduledToWork).toBe(false);
  });
});
