import * as request from 'supertest';
import { Prisma } from '@prisma/client';
import { ENTITLEMENT_CATALOG, GRANTABLE_KEYS } from '../../src/modules/saas/core/catalog';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { reconcileEmployeePeriodIndependently } from '../../src/modules/hr/domain/attendance-precision-reconciliation';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { decideAsAssignedApprovers } from '../fixtures/assigned-approvers';

jest.setTimeout(240000);

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

describe('Project Phoenix Part 5.4 — Batch D Final Attendance Reconciliation (§46) [PostgreSQL]', () => {
  let fx: HierarchyRbacFixture;
  let wsA: string;

  let ownerA: any;
  let hrAdmin: any;
  let mgrA: any;
  let empRecon: any;

  let dayShiftId: string;
  let nightShiftId: string;
  let unpaidLeaveTypeId: string;
  let sharedTaskId: string;

  const callWs = (
    who: { token: string },
    method: 'get' | 'post' | 'put' | 'patch',
    route: string,
    body?: object,
    workspaceId = wsA,
  ) => {
    fx.limiter?.memoryStore?.clear?.();
    const req = (request(fx.app.getHttpServer()) as any)
      [method](`/api/v1/workspaces/${workspaceId}${route}`)
      .set('Authorization', `Bearer ${who.token}`);
    return body ? req.send(body) : req;
  };

  const data = (res: request.Response) => (res.body?.data !== undefined ? res.body.data : res.body);

  const setOverride = async (
    workspaceId: string,
    membershipId: string,
    key: PermissionKey,
    scope: 'OWN' | 'TEAM' | 'DEPARTMENT' | 'ALL',
  ) => {
    const perm = await fx.prisma.permission.findUniqueOrThrow({ where: { key } });
    await fx.prisma.memberPermissionOverride.upsert({
      where: { membershipId_permissionId: { membershipId, permissionId: perm.id } },
      create: { workspaceId, membershipId, permissionId: perm.id, effect: 'ALLOW', scope },
      update: { effect: 'ALLOW', scope },
    });
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    wsA = fx.wsA1Id;

    const keys = Array.from(
      new Set([
        ...GRANTABLE_KEYS,
        ...ENTITLEMENT_CATALOG.filter((e) => e.kind !== 'LIMIT').map((e) => e.key),
      ]),
    );

    await fx.prisma.workspace.update({
      where: { id: wsA },
      data: {
        enabledModules: JSON.stringify(['tasks', 'projects', 'employees', 'departments', 'attendance', 'leave', 'hrms', 'approvals', 'time_tracking']),
        timezone: 'UTC',
      },
    });
    await fx.prisma.workspaceTaskPolicy.upsert({
      where: { workspaceId: wsA },
      create: { workspaceId: wsA, timeTrackingEnabled: true, requireApprovalForManualEdits: true },
      update: { timeTrackingEnabled: true, requireApprovalForManualEdits: true },
    });
    await fx.prisma.workspaceSettings.upsert({
      where: { workspaceId: wsA },
      create: {
        workspaceId: wsA,
        workStartTime: '09:00',
        workEndTime: '17:00',
        weeklyHolidays: '[6,7]',
        workingDays: '[1,2,3,4,5]',
        attendanceRules: JSON.stringify({
          graceMinutes: 15,
          allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL'],
          gpsMode: 'OPTIONAL',
          qrVerificationMode: 'OFF',
          selfieVerificationMode: 'OFF',
          networkVerificationMode: 'OFF',
          deviceTrustMode: 'OFF',
          allowRemoteCheckIn: true,
          allowWfh: true,
          allowOfflineCheckIn: true,
          offlineMaxAgeHours: 72,
          allowMultipleSessionsPerDay: false,
        }),
      },
      update: {
        workStartTime: '09:00',
        workEndTime: '17:00',
        weeklyHolidays: '[6,7]',
        workingDays: '[1,2,3,4,5]',
        attendanceRules: JSON.stringify({
          graceMinutes: 15,
          allowedMethods: ['WEB', 'MOBILE', 'GPS', 'QR', 'SELFIE', 'OFFLINE_SYNC', 'MANUAL'],
          gpsMode: 'OPTIONAL',
          qrVerificationMode: 'OFF',
          selfieVerificationMode: 'OFF',
          networkVerificationMode: 'OFF',
          deviceTrustMode: 'OFF',
          allowRemoteCheckIn: true,
          allowWfh: true,
          allowOfflineCheckIn: true,
          offlineMaxAgeHours: 72,
          allowMultipleSessionsPerDay: false,
        }),
      },
    });
    await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId: wsA },
      create: {
        workspaceId: wsA,
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        billingCycle: 'MONTHLY',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { seats: null, hrms_employees_max: 100 } }),
      },
      update: {
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { seats: null, hrms_employees_max: 100 } }),
      },
    });
    await fx.prisma.hrmsWorkspaceSettings.upsert({
      where: { workspaceId: wsA },
      create: {
        workspaceId: wsA,
        workspaceFeatureToggles: {
          shifts: true,
          leave: true,
          payroll: true,
          selfService: true,
          policies: true,
          attendanceSync: true,
        },
      },
      update: {
        workspaceFeatureToggles: {
          shifts: true,
          leave: true,
          payroll: true,
          selfService: true,
          policies: true,
          attendanceSync: true,
        },
      },
    });

    const ensureActorEmp = async (actor: any, code: string, name: string, mgr?: { userId: string; employeeId: string }) =>
      fx.prisma.employee.upsert({
        where: { workspaceId_userId: { workspaceId: wsA, userId: actor.id } },
        create: {
          workspaceId: wsA,
          userId: actor.id,
          employeeCode: code,
          fullName: name,
          workMode: 'ON_SITE',
          joiningDate: new Date('2025-01-01T00:00:00Z'),
          status: 'ACTIVE',
          ...(mgr ? { reportingManagerId: mgr.userId, primaryManagerEmployeeId: mgr.employeeId } : {}),
        },
        update: {
          status: 'ACTIVE',
          deletedAt: null,
          joiningDate: new Date('2025-01-01T00:00:00Z'),
          ...(mgr ? { reportingManagerId: mgr.userId, primaryManagerEmployeeId: mgr.employeeId } : {}),
        },
      });

    const ownerEmp = await ensureActorEmp(fx.actors.orgAOwner, 'RCN-OWN', 'Owner Recon');
    const hrEmp = await ensureActorEmp(fx.actors.wsAdmin, 'RCN-HR', 'HR Approver');
    const mgrEmp = await ensureActorEmp(fx.actors.level3Lead, 'RCN-MGR', 'Manager Recon', {
      userId: fx.actors.orgAOwner.id,
      employeeId: ownerEmp.id,
    });
    const recEmp = await ensureActorEmp(fx.actors.level4Employee, 'RCN-EMP', 'Synthetic Overnight Employee', {
      userId: fx.actors.level3Lead.id,
      employeeId: mgrEmp.id,
    });

    ownerA = { ...fx.actors.orgAOwner, employeeId: ownerEmp.id };
    hrAdmin = { ...fx.actors.wsAdmin, employeeId: hrEmp.id };
    mgrA = { ...fx.actors.level3Lead, employeeId: mgrEmp.id };
    empRecon = { ...fx.actors.level4Employee, employeeId: recEmp.id };

    const hrMem = await fx.prisma.workspaceMembership.findFirstOrThrow({ where: { workspaceId: wsA, userId: hrAdmin.id } });
    for (const k of [
      PermissionKey.HRMS_PAYROLL_VIEW,
      PermissionKey.HRMS_PAYROLL_APPROVE,
      PermissionKey.ATTENDANCE_VIEW,
      PermissionKey.ATTENDANCE_APPROVE,
      PermissionKey.APPROVAL_DECIDE,
    ]) {
      await setOverride(wsA, hrMem.id, k, 'ALL');
    }
    const mgrMem = await fx.prisma.workspaceMembership.findFirstOrThrow({ where: { workspaceId: wsA, userId: mgrA.id } });
    for (const k of [
      PermissionKey.ATTENDANCE_VIEW,
      PermissionKey.ATTENDANCE_APPROVE,
      PermissionKey.ATTENDANCE_EDIT,
      PermissionKey.APPROVAL_DECIDE,
      PermissionKey.TIME_TRACKING_READ,
      PermissionKey.TIME_TRACKING_APPROVE,
      PermissionKey.TIME_TRACKING_MANAGE,
    ]) {
      await setOverride(wsA, mgrMem.id, k, 'ALL');
    }
    const empMem = await fx.prisma.workspaceMembership.findFirstOrThrow({ where: { workspaceId: wsA, userId: empRecon.id } });
    for (const k of [
      PermissionKey.ATTENDANCE_CREATE,
      PermissionKey.ATTENDANCE_VIEW,
      PermissionKey.TASK_READ,
      PermissionKey.PROJECT_READ,
      PermissionKey.TIME_TRACKING_CREATE,
      PermissionKey.TIME_TRACKING_READ,
    ]) {
      await setOverride(wsA, empMem.id, k, 'ALL');
    }

    fx.app.get(EntitlementsService).invalidate(wsA);
    fx.app.get(AuthorizationService).invalidatePermissionCache(wsA);

    await fx.prisma.projectMember.createMany({
      data: [
        { workspaceId: wsA, projectId: fx.projPublicId, userId: empRecon.id, role: 'MEMBER' },
        { workspaceId: wsA, projectId: fx.projPublicId, userId: mgrA.id, role: 'MANAGER' },
      ],
      skipDuplicates: true,
    });

    const taskRes = await (request(fx.app.getHttpServer()) as any)
      .post(`/api/v1/projects/${fx.projPublicId}/tasks`)
      .set('Authorization', `Bearer ${ownerA.token}`)
      .send({ title: 'Overnight Recon Task', assigneeIds: [empRecon.id] });
    expect(taskRes.status).toBe(201);
    sharedTaskId = data(taskRes).id;

    // Configure unpaid hourly leave type for clean fractional 0.50 -> 0.75 adjustment calc
    const unpaidCreated = await fx.prisma.hrmsLeaveType.create({
      data: {
        workspaceId: wsA,
        code: `UNPAID_RCN_${Date.now().toString(36)}`,
        name: 'Unpaid Recon Leave',
        isPaid: false,
        allowHalfDay: true,
        allowHourly: true,
      },
    });
    unpaidLeaveTypeId = unpaidCreated.id;

    // Day shift for October 2026 & Overnight shift for November-December 2026
    const dayShift = await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/shifts`, {
      name: 'Recon Day 8h',
      code: `RCN-DAY-${Date.now().toString(36)}`,
      shiftType: 'FIXED',
      startTime: '09:00',
      endTime: '17:00',
      breakMinutes: 0,
      graceMinutes: 15,
      minWorkMinutes: 480,
      overtimeThresholdMinutes: 480,
      weeklyOffDays: [6, 7],
    });
    dayShiftId = dayShift.id;

    const nightShift = await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/shifts`, {
      name: 'Recon Overnight 8h',
      code: `RCN-NIGHT-${Date.now().toString(36)}`,
      shiftType: 'OVERNIGHT',
      startTime: '22:00',
      endTime: '06:00',
      isOvernight: true,
      breakMinutes: 0,
      graceMinutes: 15,
      minWorkMinutes: 480,
      overtimeThresholdMinutes: 480,
      weeklyOffDays: [6, 7],
    });
    nightShiftId = nightShift.id;

    await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/shifts/assignments`, {
      shiftId: dayShiftId,
      scopeType: 'EMPLOYEE',
      employeeId: empRecon.employeeId,
      effectiveFrom: '2026-09-01',
      effectiveTo: '2026-10-31',
    });
    await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/shifts/assignments`, {
      shiftId: nightShiftId,
      scopeType: 'EMPLOYEE',
      employeeId: empRecon.employeeId,
      effectiveFrom: '2026-11-01',
    });

    await fx.ok(ownerA.token, 'put', `/workspaces/${wsA}/hrms/payroll/settings`, {
      statutoryEnabled: false,
      lopDayBasis: 'WORKING_DAYS',
      standardWorkingDays: 22,
      standardDailyHours: 8,
      roundingMode: 'TWO_DECIMALS',
    });
    await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/payroll/compensations`, {
      employeeId: empRecon.employeeId,
      wageType: 'MONTHLY',
      annualCtc: 360000,
      monthlyGross: 30000,
      effectiveFrom: '2026-09-01',
      revisionReason: 'Part 5.4 §46 reconciliation baseline',
    });
  });

  afterAll(async () => {
    jest.useRealTimers();
    await fx?.teardown();
  });

  it('reconciles month-end overnight offline replay, approved adjustment, monthly summary, timesheet, payroll snapshot & CSV export while protecting finalized history (§46)', async () => {
    // Clean any baseline attendance records created on fixtures for isolated employee
    await fx.prisma.attendancePunchEvent.deleteMany({ where: { workspaceId: wsA, employeeId: empRecon.employeeId } });
    await fx.prisma.attendanceSession.deleteMany({ where: { workspaceId: wsA, employeeId: empRecon.employeeId } });
    await fx.prisma.attendanceRecord.deleteMany({ where: { workspaceId: wsA, employeeId: empRecon.employeeId } });
    await fx.prisma.attendanceAdjustmentEntry.deleteMany({ where: { workspaceId: wsA, employeeId: empRecon.employeeId } });

    // =========================================================================
    // STAGE 1: Protected finalized historical payroll fixture (2026-10, 22 weekdays)
    // =========================================================================
    const octWeekdays = [
      '2026-10-01', '2026-10-02',
      '2026-10-05', '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09',
      '2026-10-12', '2026-10-13', '2026-10-14', '2026-10-15', '2026-10-16',
      '2026-10-19', '2026-10-20', '2026-10-21', '2026-10-22', '2026-10-23',
      '2026-10-26', '2026-10-27', '2026-10-28', '2026-10-29', '2026-10-30',
    ];
    for (const dk of octWeekdays) {
      const checkInAt = new Date(`${dk}T09:00:00.000Z`);
      const checkOutAt = new Date(`${dk}T17:00:00.000Z`);
      const rec = await fx.prisma.attendanceRecord.create({
        data: {
          workspaceId: wsA,
          employeeId: empRecon.employeeId,
          userId: empRecon.id,
          date: new Date(`${dk}T00:00:00.000Z`),
          shiftId: dayShiftId,
          status: 'PRESENT',
          workMode: 'ON_SITE',
          checkInAt,
          checkOutAt,
          rawCheckInAt: checkInAt,
          rawCheckOutAt: checkOutAt,
          workMinutes: 480,
          payableUnits: new Prisma.Decimal('1.0000'),
        },
      });
      await fx.prisma.attendanceSession.create({
        data: {
          workspaceId: wsA,
          employeeId: empRecon.employeeId,
          userId: empRecon.id,
          attendanceRecordId: rec.id,
          sessionType: 'WORK',
          workMode: 'ON_SITE',
          method: 'WEB',
          startedAt: checkInAt,
          endedAt: checkOutAt,
          durationMinutes: 480,
        },
      });
    }

    await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/attendance-periods/prepare`, { periodKey: '2026-10' });
    await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/attendance-periods/2026-10/submit`, { comment: 'Oct final' });
    const octPeriodRow = await fx.prisma.hrmsAttendancePeriod.findFirstOrThrow({
      where: { workspaceId: wsA, periodKey: '2026-10' },
    });
    if (octPeriodRow.approvalRequestId) {
      await decideAsAssignedApprovers(fx, octPeriodRow.approvalRequestId, `/workspaces/${wsA}/hrms/attendance-periods/2026-10/decide`, {
        decision: 'APPROVE',
        comment: 'Oct period approved',
      });
    } else {
      await fx.ok(hrAdmin.token, 'post', `/workspaces/${wsA}/hrms/attendance-periods/2026-10/decide`, {
        decision: 'APPROVE',
        comment: 'Oct period approved',
      });
    }
    const octLocked = await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/attendance-periods/2026-10/lock`);
    expect(octLocked.status).toBe('LOCKED');

    const octRun = await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/payroll/runs`, {
      periodKey: '2026-10',
      runType: 'REGULAR',
      employeeIds: [empRecon.employeeId],
      idempotencyKey: `oct_hist_${Date.now()}`,
    });
    const octItem = octRun.items.find((i: any) => i.employeeId === empRecon.employeeId);
    expect(Number(octItem.payableDays)).toBe(22);
    const octGrossBefore = String(octItem.grossPay);
    const octNetBefore = String(octItem.netPay);

    await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/payroll/runs/${octRun.id}/submit`, { comment: 'Submit Oct run' });
    await fx.ok(hrAdmin.token, 'post', `/workspaces/${wsA}/hrms/payroll/runs/${octRun.id}/approve`, { comment: 'Approve Oct run' });
    await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/payroll/runs/${octRun.id}/lock`);
    const octFinalized = await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/payroll/runs/${octRun.id}/finalize`);
    expect(octFinalized.status).toBe('FINALIZED');
    const octPayslipBefore = await fx.prisma.hrmsPayslip.findFirstOrThrow({
      where: { payrollRunId: octRun.id, employeeId: empRecon.employeeId },
    });

    // =========================================================================
    // STAGE 2: November 2026 overnight shift baseline (21 weekdays: 19 full + 1 adjusted + 1 month-end offline)
    // =========================================================================
    const novFullWeekdays = [
      '2026-11-02', '2026-11-03', '2026-11-04', '2026-11-05', '2026-11-06',
      '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13',
      '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20',
      '2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26',
    ];
    for (const dk of novFullWeekdays) {
      const checkInAt = new Date(`${dk}T22:00:00.000Z`);
      const checkOutAt = new Date(checkInAt.getTime() + 8 * 3600_000);
      const rec = await fx.prisma.attendanceRecord.create({
        data: {
          workspaceId: wsA,
          employeeId: empRecon.employeeId,
          userId: empRecon.id,
          date: new Date(`${dk}T00:00:00.000Z`),
          shiftId: nightShiftId,
          status: 'PRESENT',
          workMode: 'ON_SITE',
          checkInAt,
          checkOutAt,
          rawCheckInAt: checkInAt,
          rawCheckOutAt: checkOutAt,
          workMinutes: 480,
          payableUnits: new Prisma.Decimal('1.0000'),
        },
      });
      await fx.prisma.attendanceSession.create({
        data: {
          workspaceId: wsA,
          employeeId: empRecon.employeeId,
          userId: empRecon.id,
          attendanceRecordId: rec.id,
          sessionType: 'WORK',
          workMode: 'ON_SITE',
          method: 'WEB',
          startedAt: checkInAt,
          endedAt: checkOutAt,
          durationMinutes: 480,
        },
      });
    }

    // 2026-11-27: initially half-day 22:00..02:00 (240m -> 0.5000) + 2h unpaid leave (04:00..06:00),
    // then regularized to 22:00..04:00 (360m -> 0.7500, delta +120m / +0.2500 units)
    const nov27In = new Date('2026-11-27T22:00:00.000Z');
    const nov27OutInitial = new Date('2026-11-28T02:00:00.000Z');
    await fx.prisma.leaveRequest.create({
      data: {
        workspaceId: wsA,
        employeeId: empRecon.employeeId,
        userId: empRecon.id,
        leaveType: 'UNPAID',
        leaveTypeId: unpaidLeaveTypeId,
        durationMode: 'HOURLY',
        startDate: new Date('2026-11-27T00:00:00.000Z'),
        endDate: new Date('2026-11-27T00:00:00.000Z'),
        startTime: '04:00',
        endTime: '06:00',
        totalHours: new Prisma.Decimal('2.00'),
        totalDays: new Prisma.Decimal('0.2500'),
        workingDaysCount: new Prisma.Decimal('0.2500'),
        status: 'APPROVED',
        reason: '2h unpaid leave supporting 0.7500 fractional attendance',
      },
    });
    const recNov27 = await fx.prisma.attendanceRecord.create({
      data: {
        workspaceId: wsA,
        employeeId: empRecon.employeeId,
        userId: empRecon.id,
        date: new Date('2026-11-27T00:00:00.000Z'),
        shiftId: nightShiftId,
        status: 'HALF_DAY',
        workMode: 'ON_SITE',
        checkInAt: nov27In,
        checkOutAt: nov27OutInitial,
        rawCheckInAt: nov27In,
        rawCheckOutAt: nov27OutInitial,
        workMinutes: 240,
        payableUnits: new Prisma.Decimal('0.5000'),
      },
    });

    const corrSub = await callWs(empRecon, 'post', '/attendance/corrections', {
      targetDate: '2026-11-27',
      requestedCheckInAt: '2026-11-27T22:00:00.000Z',
      requestedCheckOutAt: '2026-11-28T04:00:00.000Z',
      reason: 'Approved 6h overnight attendance adjustment (+0.25 units)',
    });
    expect([200, 201]).toContain(corrSub.status);
    const corrData = data(corrSub);
    if (corrData.approvalRequestId) {
      await decideAsAssignedApprovers(
        fx,
        corrData.approvalRequestId,
        `/workspaces/${wsA}/attendance/corrections/${corrData.id}/decide`,
        { decision: 'APPROVE', comment: 'Approve 0.50 -> 0.75 adjustment' },
      );
    } else {
      await fx.ok(mgrA.token, 'post', `/workspaces/${wsA}/attendance/corrections/${corrData.id}/decide`, {
        decision: 'APPROVE',
        comment: 'Approve 0.50 -> 0.75 adjustment',
      });
    }

    const recNov27After = await fx.prisma.attendanceRecord.findUniqueOrThrow({
      where: { workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empRecon.employeeId, date: new Date('2026-11-27T00:00:00Z') } },
    });
    expect(Number(recNov27After.payableUnits)).toBe(0.75);

    // =========================================================================
    // STAGE 3: Month-end overnight offline attendance replay (2026-11-30 22:00Z -> 2026-12-01 06:00Z)
    // Temporarily anchor system time inside valid 72h sync window without affecting async timers
    // =========================================================================
    jest.useFakeTimers({
      doNotFake: [
        'nextTick',
        'setImmediate',
        'setTimeout',
        'clearTimeout',
        'setInterval',
        'clearInterval',
        'performance',
        'hrtime',
        'queueMicrotask',
      ],
    });
    jest.setSystemTime(new Date('2026-12-01T08:00:00.000Z'));
    let syncFirst: request.Response;
    let syncReplay: request.Response;
    try {
      syncFirst = await callWs(empRecon, 'post', '/attendance/offline-sync', {
        events: [
          {
            eventType: 'CHECK_IN',
            occurredAt: '2026-11-30T22:00:00.000Z',
            idempotencyKey: 'p54-recon-nov30-in',
            workMode: 'ON_SITE',
            notes: 'Month-end overnight offline start',
          },
          {
            eventType: 'CHECK_OUT',
            occurredAt: '2026-12-01T06:00:00.000Z',
            idempotencyKey: 'p54-recon-nov30-out',
            workMode: 'ON_SITE',
            notes: 'Month-end overnight offline end',
          },
        ],
      });
      syncReplay = await callWs(empRecon, 'post', '/attendance/offline-sync', {
        events: [
          {
            eventType: 'CHECK_IN',
            occurredAt: '2026-11-30T22:00:00.000Z',
            idempotencyKey: 'p54-recon-nov30-in',
            workMode: 'ON_SITE',
            notes: 'Month-end overnight offline start',
          },
          {
            eventType: 'CHECK_OUT',
            occurredAt: '2026-12-01T06:00:00.000Z',
            idempotencyKey: 'p54-recon-nov30-out',
            workMode: 'ON_SITE',
            notes: 'Month-end overnight offline end',
          },
        ],
      });
    } finally {
      jest.useRealTimers();
    }

    expect(syncFirst!.status).toBe(200);
    expect(data(syncFirst!).outcomes.map((o: any) => o.outcome)).toEqual(['SYNCED', 'SYNCED']);
    expect(data(syncFirst!).outcomes.map((o: any) => o.dateKey)).toEqual(['2026-11-30', '2026-11-30']);
    expect(syncReplay!.status).toBe(200);
    expect(data(syncReplay!).outcomes.map((o: any) => o.outcome)).toEqual(['DUPLICATE_IDEMPOTENT', 'DUPLICATE_IDEMPOTENT']);

    // Verify authoritative AttendanceRecord, Session, PunchEvent counts, and zero spill to 2026-12-01
    const nov30Rec = await fx.prisma.attendanceRecord.findUniqueOrThrow({
      where: { workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empRecon.employeeId, date: new Date('2026-11-30T00:00:00Z') } },
    });
    const dec01Rec = await fx.prisma.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empRecon.employeeId, date: new Date('2026-12-01T00:00:00Z') } },
    });
    const nov30Sessions = await fx.prisma.attendanceSession.findMany({
      where: { workspaceId: wsA, attendanceRecordId: nov30Rec.id },
    });
    const nov30Punches = await fx.prisma.attendancePunchEvent.findMany({
      where: { workspaceId: wsA, attendanceRecordId: nov30Rec.id },
    });
    expect(nov30Rec.shiftId).toBe(nightShiftId);
    expect(nov30Rec.workMinutes).toBe(480);
    expect(Number(nov30Rec.payableUnits)).toBe(1);
    expect(nov30Rec.checkInAt!.toISOString()).toBe('2026-11-30T22:00:00.000Z');
    expect(nov30Rec.checkOutAt!.toISOString()).toBe('2026-12-01T06:00:00.000Z');
    expect(dec01Rec).toBeNull();
    expect(nov30Sessions).toHaveLength(1);
    expect(nov30Sessions[0].durationMinutes).toBe(480);
    expect(nov30Punches).toHaveLength(2);

    // =========================================================================
    // STAGE 4: Timesheet + AttendanceMonthlySummary + Calendar + Period Snapshot + Payroll Run + CSV Export
    // =========================================================================
    const calRes = await fx.ok(
      ownerA.token,
      'get',
      `/workspaces/${wsA}/attendance/calendar/employee?employeeId=${empRecon.employeeId}&year=2026&month=11&fresh=true`,
    );
    const nov30Cell = calRes.cells.find((c: any) => c.dateKey === '2026-11-30');
    expect(nov30Cell.payroll.payableUnits).toBe(1);
    expect(nov30Cell.hours.workMinutes).toBe(480);
    expect(calRes.summary.weeklyOffDays).toBe(9);
    expect(calRes.summary.payableUnits).toBe(29.75);
    expect(Number((calRes.summary.payableUnits - calRes.summary.weeklyOffDays).toFixed(4))).toBe(20.75);
    expect(calRes.summary.totalActualMinutes).toBe(19 * 480 + 360 + 480);

    // Timesheet 8h (28800s) matching overnight shift, approved by mgrA & verified visible + immutable
    const ttCreate = await (request(fx.app.getHttpServer()) as any)
      .post(`/api/v1/tasks/${sharedTaskId}/time-entries`)
      .set('Authorization', `Bearer ${empRecon.token}`)
      .send({
        startedAt: '2026-11-30T22:00:00.000Z',
        endedAt: '2026-12-01T06:00:00.000Z',
        durationSeconds: 28800,
        description: 'Overnight shift task effort 8h',
      });
    expect(ttCreate.status).toBe(201);
    const timeEntryId = data(ttCreate).id;
    await (request(fx.app.getHttpServer()) as any)
      .post(`/api/v1/time-entries/${timeEntryId}/decision`)
      .set('Authorization', `Bearer ${mgrA.token}`)
      .send({ decision: 'APPROVE' })
      .expect(200);
    // PHX-009: approved timesheet cannot be edited afterwards
    const ttPostEdit = await (request(fx.app.getHttpServer()) as any)
      .patch(`/api/v1/time-entries/${timeEntryId}`)
      .set('Authorization', `Bearer ${empRecon.token}`)
      .send({ durationSeconds: 3600, editReason: 'Post-approval tamper test' });
    expect([400, 403, 409]).toContain(ttPostEdit.status);

    const ttList = await fx.ok(ownerA.token, 'get', `/workspaces/${wsA}/time-entries?userId=${empRecon.id}&approvalStatus=APPROVED`);
    const approvedEntry = (Array.isArray(ttList) ? ttList : ttList.items || []).find((e: any) => e.id === timeEntryId);
    expect(approvedEntry).toBeDefined();
    expect(approvedEntry.durationSeconds).toBe(28800);

    // Persist AttendanceMonthlySummary + Prepare/Submit/Approve/Lock 2026-11 Period Snapshot & Payroll Run
    const novRecords = await fx.prisma.attendanceRecord.findMany({
      where: {
        workspaceId: wsA,
        employeeId: empRecon.employeeId,
        date: { gte: new Date('2026-11-01T00:00:00Z'), lte: new Date('2026-11-30T23:59:59Z') },
      },
    });
    const expectedMap: Record<string, string> = {};
    for (const r of novRecords) {
      expectedMap[r.id] = r.date.toISOString().slice(0, 10) === '2026-11-27' ? '0.7500' : '1.0000';
    }
    const novMonthly = await fx.prisma.attendanceMonthlySummary.upsert({
      where: {
        workspaceId_employeeId_month: {
          workspaceId: wsA,
          employeeId: empRecon.employeeId,
          month: '2026-11',
        },
      },
      create: {
        workspaceId: wsA,
        employeeId: empRecon.employeeId,
        userId: empRecon.id,
        month: '2026-11',
        recordCount: novRecords.length,
        presentDays: 20,
        lateDays: 0,
        halfDays: 1,
        absentDays: 0,
        leaveDays: 0,
        holidayDays: 0,
        weeklyOffDays: 0,
        remoteDays: 0,
        workMinutes: 19 * 480 + 360 + 480,
        overtimeMinutes: 0,
        lateMinutes: 0,
        payableUnits: new Prisma.Decimal('20.7500'),
      },
      update: {
        recordCount: novRecords.length,
        presentDays: 20,
        halfDays: 1,
        workMinutes: 19 * 480 + 360 + 480,
        payableUnits: new Prisma.Decimal('20.7500'),
      },
    });

    const novPrep = await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/attendance-periods/prepare`, { periodKey: '2026-11' });
    const novSnapRow = novPrep.rows.find((r: any) => r.employeeId === empRecon.employeeId);
    expect(novSnapRow.payableDays).toBe(20.75);
    expect(novSnapRow.lopDays).toBe(0.25);

    await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/attendance-periods/2026-11/submit`, { comment: 'Nov final' });
    const novPeriodRow = await fx.prisma.hrmsAttendancePeriod.findFirstOrThrow({
      where: { workspaceId: wsA, periodKey: '2026-11' },
    });
    if (novPeriodRow.approvalRequestId) {
      await decideAsAssignedApprovers(fx, novPeriodRow.approvalRequestId, `/workspaces/${wsA}/hrms/attendance-periods/2026-11/decide`, {
        decision: 'APPROVE',
        comment: 'Nov period approved',
      });
    } else {
      await fx.ok(hrAdmin.token, 'post', `/workspaces/${wsA}/hrms/attendance-periods/2026-11/decide`, {
        decision: 'APPROVE',
        comment: 'Nov period approved',
      });
    }
    const novLocked = await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/attendance-periods/2026-11/lock`);
    expect(novLocked.status).toBe('LOCKED');

    const dbNovSnap = await fx.prisma.hrmsAttendancePeriodSnapshot.findFirstOrThrow({
      where: { periodId: novLocked.id, employeeId: empRecon.employeeId },
    });
    const recReport = reconcileEmployeePeriodIndependently({
      employeeId: empRecon.employeeId,
      employeeLabel: 'November 2026 Overnight Reconciliation',
      periodKey: '2026-11',
      attendanceRecords: novRecords.map((r) => ({
        id: r.id,
        dateKey: r.date.toISOString().slice(0, 10),
        status: r.status,
        payableUnits: r.payableUnits.toString(),
      })),
      expectedDailyUnitsByRecordId: expectedMap,
      monthlySummaryPayableUnits: novMonthly.payableUnits,
      periodSnapshotPayableDays: dbNovSnap.payableDays,
    });
    expect(recReport.reconciled).toBe(true);
    expect(recReport.expectedTotalUnits).toBe(20.75);
    expect(recReport.actualTotalUnits).toBe(20.75);
    expect(recReport.difference).toBe(0);

    const novRun = await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/payroll/runs`, {
      periodKey: '2026-11',
      runType: 'REGULAR',
      employeeIds: [empRecon.employeeId],
      idempotencyKey: `nov_recon_${Date.now()}`,
    });
    const novRunItem = novRun.items.find((i: any) => i.employeeId === empRecon.employeeId);
    expect(novRunItem.attendanceSource).toBe('ATTENDANCE_PERIOD_SNAPSHOT');
    expect(Number(novRunItem.payableDays)).toBe(20.75);
    expect(Number(novRunItem.lopDays)).toBe(0.25);

    // Filtered Adjustment Ledger CSV must reconcile exactly with approved 2026-11-27 adjustment (+120m / +0.25u)
    const csvRes = await callWs(
      ownerA,
      'get',
      `/attendance/adjustments/export?employeeId=${empRecon.employeeId}&from=2026-11-01&to=2026-11-30`,
    );
    expect(csvRes.status).toBe(200);
    expect(csvRes.headers['content-type']).toContain('text/csv');
    const csvLines = csvRes.text.replace(/^\uFEFF/, '').trim().split(/\r?\n/);
    expect(csvLines.length).toBeGreaterThanOrEqual(2);
    const headerCols = parseCsvLine(csvLines[0]);
    const dataCols = parseCsvLine(csvLines[1]);
    expect(headerCols).toContain('payableUnitsDelta');
    expect(headerCols).toContain('workMinutesDelta');
    expect(dataCols[headerCols.indexOf('dateKey')]).toBe('2026-11-27');
    expect(dataCols[headerCols.indexOf('workMinutesDelta')]).toBe('120');
    expect(dataCols[headerCols.indexOf('payableUnitsDelta')]).toBe('0.25');

    // =========================================================================
    // STAGE 5: Protected-period variation — delayed offline replay targeting locked 2026-10
    // =========================================================================
    jest.useFakeTimers({
      doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'hrtime', 'queueMicrotask'],
    });
    jest.setSystemTime(new Date('2026-10-16T08:00:00.000Z'));
    let lockedSyncRes: request.Response;
    try {
      lockedSyncRes = await callWs(empRecon, 'post', '/attendance/offline-sync', {
        events: [
          {
            eventType: 'CHECK_IN',
            occurredAt: '2026-10-15T08:30:00.000Z',
            idempotencyKey: 'p54-locked-oct15-in',
            workMode: 'ON_SITE',
          },
        ],
      });
    } finally {
      jest.useRealTimers();
    }
    expect(lockedSyncRes!.status).toBe(200);
    expect(data(lockedSyncRes!).outcomes[0].outcome).toBe('CONFLICT');
    expect(['PAYROLL_PERIOD_LOCKED', 'ATTENDANCE_PERIOD_LOCKED']).toContain(data(lockedSyncRes!).outcomes[0].code);

    // Post-finalization manual override routes ONLY to retro queue without touching frozen October payroll
    const octManual = await callWs(ownerA, 'post', '/attendance/manual', {
      employeeId: empRecon.employeeId,
      date: '2026-10-15',
      status: 'HALF_DAY',
      checkInAt: '2026-10-15T09:00:00Z',
      checkOutAt: '2026-10-15T13:00:00Z',
      notes: 'Attempt locked October change',
    });
    expect([200, 201]).toContain(octManual.status);

    const octItemAfter = await fx.prisma.hrmsPayrollRunItem.findFirstOrThrow({
      where: { payrollRunId: octRun.id, employeeId: empRecon.employeeId },
    });
    const octPayslipAfter = await fx.prisma.hrmsPayslip.findUniqueOrThrow({ where: { id: octPayslipBefore.id } });
    const octRecAfter = await fx.prisma.attendanceRecord.findUniqueOrThrow({
      where: { workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empRecon.employeeId, date: new Date('2026-10-15T00:00:00Z') } },
    });
    expect(octItemAfter.grossPay.toFixed(2)).toBe(octGrossBefore);
    expect(octItemAfter.netPay.toFixed(2)).toBe(octNetBefore);
    expect(octPayslipAfter.snapshotHash).toBe(octPayslipBefore.snapshotHash);
    expect(Number(octRecAfter.payableUnits)).toBe(1);

    console.log(
      '[PHX-05 §46 RECONCILIATION EVIDENCE]',
      JSON.stringify({
        octoberLockedPayableDays: Number(octItem.payableDays),
        octoberGrossBefore: octGrossBefore,
        octoberGrossAfter: octItemAfter.grossPay.toFixed(2),
        octoberNetBefore: octNetBefore,
        octoberNetAfter: octItemAfter.netPay.toFixed(2),
        octoberPayslipHashUnchanged: octPayslipAfter.snapshotHash === octPayslipBefore.snapshotHash,
        nov30WorkDate: nov30Rec.date.toISOString().slice(0, 10),
        nov30PayableUnits: Number(nov30Rec.payableUnits),
        nov30WorkMinutes: nov30Rec.workMinutes,
        nov30PunchCount: nov30Punches.length,
        nov30SessionCount: nov30Sessions.length,
        dec01SpillRecord: dec01Rec,
        calendarWorkedUnitsExcludingWeeklyOffs: Number((calRes.summary.payableUnits - calRes.summary.weeklyOffDays).toFixed(4)),
        calendarSummaryTotalPayableUnits: calRes.summary.payableUnits,
        monthlySummaryPayableUnits: Number(novMonthly.payableUnits),
        periodSnapshotPayableDays: Number(dbNovSnap.payableDays),
        payrollRunItemPayableDays: String(novRunItem.payableDays),
        payrollRunItemLopDays: String(novRunItem.lopDays),
        approvedTimesheetSeconds: approvedEntry.durationSeconds,
        csvAdjustmentDateKey: dataCols[headerCols.indexOf('dateKey')],
        csvWorkMinutesDelta: dataCols[headerCols.indexOf('workMinutesDelta')],
        csvPayableUnitsDelta: dataCols[headerCols.indexOf('payableUnitsDelta')],
        lockedPeriodOfflineOutcome: data(lockedSyncRes!).outcomes[0],
      }),
    );
  });
});
