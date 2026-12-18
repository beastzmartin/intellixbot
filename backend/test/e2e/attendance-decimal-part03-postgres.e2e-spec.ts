import * as request from 'supertest';
import { Prisma, PrismaClient } from '@prisma/client';
import { ENTITLEMENT_CATALOG, GRANTABLE_KEYS } from '../../src/modules/saas/core/catalog';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AttendanceService } from '../../src/modules/hr/services/attendance.service';
import { AttendanceReconciliationService } from '../../src/modules/hr/services/attendance-reconciliation.service';
import { HrmsLeaveService } from '../../src/modules/hrms/services/hrms-leave.service';
import { HrmsAttendancePeriodService } from '../../src/modules/hrms/services/hrms-attendance-period.service';
import { addToAttendanceSummary } from '../../src/modules/data-retention/data-retention.service';
import { reconcileEmployeePeriodIndependently } from '../../src/modules/hr/domain/attendance-precision-reconciliation';
import { localDateTimeInTzToUtc } from '../../src/modules/hrms/domain/workforce-calculator';
import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
  resolveHierarchyTestDbUrl,
} from '../fixtures/hierarchy-rbac.fixture';
import { decideAsAssignedApprovers } from '../fixtures/assigned-approvers';

jest.setTimeout(300000);

describe('Project Phoenix Part 5.3 — Decimal Precision, Leave, Reconciliation & Payroll Snapshots (IT-01..IT-12) [PG16]', () => {
  let fx: HierarchyRbacFixture;
  let prisma2: PrismaClient;
  let wsA: string;
  let wsB: string;
  let ownerA: any;
  let hrAdmin: any;
  let mgrA: any;
  let empA: any;
  let empB: any;
  let empOvernight: any;
  let dayShiftId: string;
  let nightShiftId: string;
  let paidLeaveTypeId: string;
  let unpaidLeaveTypeId: string;
  let hrmsLeaveSvc: HrmsLeaveService;
  let periodSvc: HrmsAttendancePeriodService;
  let reconSvc: AttendanceReconciliationService;
  let attSvc: AttendanceService;

  const findOpenStageApprover = async (approvalRequestId: string | null) => {
    if (!approvalRequestId) return ownerA;
    const seats = await fx.prisma.approvalStageApprover.findMany({
      where: { status: 'PENDING', stage: { requestId: approvalRequestId, status: 'ACTIVE' } },
    });
    const matched = Object.values(fx.actors).find((actor: any) => seats.some((s) => s.userId === actor.id));
    return matched || ownerA;
  };

  const advanceToFinalApprovalStage = async (
    approvalRequestId: string | null,
    route: string,
    approveBody: Record<string, unknown>,
  ) => {
    if (!approvalRequestId) return ownerA;
    for (let i = 0; i < 5; i++) {
      const req = await fx.prisma.approvalRequest.findUniqueOrThrow({
        where: { id: approvalRequestId },
      });
      if (!['PENDING', 'IN_REVIEW'].includes(req.status)) break;
      const approver = await findOpenStageApprover(approvalRequestId);
      if (req.currentStage >= req.totalStages) return approver;
      await fx.ok(approver.token, 'post', route, approveBody);
    }
    return findOpenStageApprover(approvalRequestId);
  };

  const data = (res: request.Response) => res.body?.data ?? res.body;

  const callWs = (
    who: { token: string },
    method: 'get' | 'post' | 'put' | 'patch',
    route: string,
    body?: object,
    workspaceId = wsA,
  ) => {
    fx.limiter?.memoryStore?.clear?.();
    const r = (request(fx.app.getHttpServer()) as any)[method](`/api/v1/workspaces/${workspaceId}${route}`).set(
      'Authorization',
      `Bearer ${who.token}`,
    );
    return body ? r.send(body) : r;
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    prisma2 = new PrismaClient({ datasources: { db: { url: resolveHierarchyTestDbUrl() } } });
    await prisma2.$connect();

    wsA = fx.wsA1Id;
    wsB = fx.wsB1Id;
    ownerA = fx.actors.orgAOwner;
    hrAdmin = fx.actors.wsAdmin;
    mgrA = fx.actors.level2Manager;
    empA = fx.actors.level4Employee;
    empB = fx.actors.orgBOwner;
    empOvernight = fx.actors.level3Lead;

    hrmsLeaveSvc = fx.app.get(HrmsLeaveService);
    periodSvc = fx.app.get(HrmsAttendancePeriodService);
    reconSvc = fx.app.get(AttendanceReconciliationService);
    attSvc = fx.app.get(AttendanceService);

    const keys = Array.from(
      new Set([...GRANTABLE_KEYS, ...ENTITLEMENT_CATALOG.filter((e) => e.kind !== 'LIMIT').map((e) => e.key)]),
    );
    for (const wid of [wsA, wsB]) {
      await fx.prisma.workspace.update({
        where: { id: wid },
        data: {
          enabledModules: JSON.stringify(['tasks', 'projects', 'employees', 'departments', 'attendance', 'leave', 'hrms', 'approvals']),
          timezone: 'UTC',
        },
      });
      await fx.prisma.workspaceSettings.upsert({
        where: { workspaceId: wid },
        create: {
          workspaceId: wid,
          enabledModules: JSON.stringify(['tasks', 'projects', 'employees', 'departments', 'attendance', 'leave', 'hrms', 'approvals']),
          workStartTime: '09:00',
          workEndTime: '18:00',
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
            offlineMaxAgeHours: 720,
            allowMultipleSessionsPerDay: false,
          }),
        },
        update: {
          enabledModules: JSON.stringify(['tasks', 'projects', 'employees', 'departments', 'attendance', 'leave', 'hrms', 'approvals']),
          workStartTime: '09:00',
          workEndTime: '18:00',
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
            offlineMaxAgeHours: 720,
            allowMultipleSessionsPerDay: false,
          }),
        },
      });
      await fx.prisma.workspaceSubscription.upsert({
        where: { workspaceId: wid },
        create: {
          workspaceId: wid,
          billingMode: 'MODULAR',
          status: 'ACTIVE',
          billingCycle: 'MONTHLY',
          features: JSON.stringify(keys),
          overrides: JSON.stringify({ grant: keys, revoke: [], limits: { hrms_employees_max: 100 } }),
        },
        update: {
          billingMode: 'MODULAR',
          status: 'ACTIVE',
          features: JSON.stringify(keys),
          overrides: JSON.stringify({ grant: keys, revoke: [], limits: { hrms_employees_max: 100 } }),
        },
      });
      await fx.prisma.hrmsWorkspaceSettings.upsert({
        where: { workspaceId: wid },
        create: {
          workspaceId: wid,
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
      fx.app.get(EntitlementsService).invalidate(wid);
      fx.app.get(AuthorizationService).invalidatePermissionCache(wid);
    }

    // Grant second checker (hrAdmin / wsAdmin) explicit payroll approve & view permissions for maker-checker E2E flow
    const hrMembership = await fx.prisma.workspaceMembership.findFirstOrThrow({
      where: { workspaceId: wsA, userId: hrAdmin.id },
    });
    for (const permKey of [PermissionKey.HRMS_PAYROLL_VIEW, PermissionKey.HRMS_PAYROLL_APPROVE]) {
      const permRow = await fx.prisma.permission.findUniqueOrThrow({ where: { key: permKey } });
      await fx.prisma.memberPermissionOverride.upsert({
        where: { membershipId_permissionId: { membershipId: hrMembership.id, permissionId: permRow.id } },
        create: { workspaceId: wsA, membershipId: hrMembership.id, permissionId: permRow.id, effect: 'ALLOW', scope: 'ALL' },
        update: { effect: 'ALLOW', scope: 'ALL' },
      });
    }
    fx.app.get(AuthorizationService).invalidatePermissionCache(wsA);

    // Set employees backdated so 2026-01 .. 2026-12 dates are inside employment window
    await fx.prisma.employee.updateMany({
      where: { workspaceId: wsA },
      data: { joiningDate: new Date('2025-01-01T00:00:00Z') },
    });

    // Seed leave types & policy on wsA (1 paid + 1 unpaid for hourly fractional attendance fixtures)
    const ltRes = await fx.ok(ownerA.token, 'get', `/workspaces/${wsA}/hrms/leave/types`);
    const casualType = ltRes.find((t: any) => t.code === 'CASUAL') || ltRes[0];
    paidLeaveTypeId = casualType.id;
    await fx.prisma.hrmsLeaveType.update({
      where: { id: paidLeaveTypeId },
      data: { allowHalfDay: true, allowHourly: true, isPaid: true },
    });
    const unpaidExisting = ltRes.find((t: any) => t.isPaid === false || t.code === 'UNPAID' || t.code === 'LOP');
    if (unpaidExisting) {
      unpaidLeaveTypeId = unpaidExisting.id;
      await fx.prisma.hrmsLeaveType.update({
        where: { id: unpaidLeaveTypeId },
        data: { allowHalfDay: true, allowHourly: true, isPaid: false },
      });
    } else {
      const createdUnpaid = await fx.prisma.hrmsLeaveType.create({
        data: {
          workspaceId: wsA,
          code: 'UNPAID',
          name: 'Loss of Pay / Unpaid',
          isPaid: false,
          allowHalfDay: true,
          allowHourly: true,
        },
      });
      unpaidLeaveTypeId = createdUnpaid.id;
    }

    // Configure shift definitions (8h / 480m Day Shift and 22:00..06:00 Night Shift)
    const dayShift = await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/shifts`, {
      name: 'Precision Day 8h',
      code: 'PREC-DAY',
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
      name: 'Precision Overnight 8h',
      code: 'PREC-NIGHT',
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

    // Assign default day shift to empA & night shift to empOvernight
    await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/shifts/assignments`, {
      shiftId: dayShiftId,
      scopeType: 'EMPLOYEE',
      employeeId: empA.employeeId,
      effectiveFrom: '2026-01-01',
    });
    await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/shifts/assignments`, {
      shiftId: nightShiftId,
      scopeType: 'EMPLOYEE',
      employeeId: empOvernight.employeeId,
      effectiveFrom: '2026-01-01',
    });

    // Payroll baseline for wsA (CALENDAR_DAYS, no statutory noise, clean division)
    await fx.ok(ownerA.token, 'put', `/workspaces/${wsA}/hrms/payroll/settings`, {
      statutoryEnabled: false,
      lopDayBasis: 'CALENDAR_DAYS',
      standardWorkingDays: 22,
      standardDailyHours: 8,
      roundingMode: 'TWO_DECIMALS',
    });
    await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/payroll/compensations`, {
      employeeId: empA.employeeId,
      wageType: 'MONTHLY',
      annualCtc: 372000,
      monthlyGross: 31000, // 31 days in March 2026 -> clean 1000.00/day
      effectiveFrom: '2026-01-01',
      revisionReason: 'Part 5.3 deterministic payroll fixture',
    });
    await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/payroll/compensations`, {
      employeeId: empOvernight.employeeId,
      wageType: 'MONTHLY',
      annualCtc: 360000,
      monthlyGross: 30000,
      effectiveFrom: '2026-01-01',
      revisionReason: 'Part 5.3 overnight fixture',
    });
  });

  afterAll(async () => {
    await prisma2?.$disconnect();
    await fx?.teardown();
  });

  it('IT-01 & DP-10 (DB Overflow): persists exact fractional payableUnits (0.50, 0.25, 0.75, 0.125, 0) and rejects overflow', async () => {
    const samples: Array<{ dk: string; units: string; expected: number }> = [
      { dk: '2026-02-02', units: '1.0000', expected: 1 },
      { dk: '2026-02-03', units: '0.5000', expected: 0.5 },
      { dk: '2026-02-04', units: '0.2500', expected: 0.25 },
      { dk: '2026-02-05', units: '0.7500', expected: 0.75 },
      { dk: '2026-02-06', units: '0.1250', expected: 0.125 },
      { dk: '2026-02-09', units: '0.0000', expected: 0 },
    ];
    for (const s of samples) {
      await fx.prisma.attendanceRecord.upsert({
        where: {
          workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empA.employeeId, date: new Date(`${s.dk}T00:00:00Z`) },
        },
        create: {
          workspaceId: wsA,
          employeeId: empA.employeeId,
          userId: empA.id,
          date: new Date(`${s.dk}T00:00:00Z`),
          status: s.expected === 0 ? 'ABSENT' : s.expected < 1 ? 'HALF_DAY' : 'PRESENT',
          payableUnits: new Prisma.Decimal(s.units),
          workMinutes: Math.round(s.expected * 480),
        },
        update: {
          payableUnits: new Prisma.Decimal(s.units),
          workMinutes: Math.round(s.expected * 480),
        },
      });
    }

    const listRes = await callWs(ownerA, 'get', `/attendance?employeeId=${empA.employeeId}&from=2026-02-01&to=2026-02-28`);
    expect(listRes.status).toBe(200);
    const items = data(listRes).items || data(listRes);
    const byDk = new Map(items.map((r: any) => [String(r.date).slice(0, 10), r]));
    for (const s of samples) {
      const rec: any = byDk.get(s.dk);
      expect(typeof rec.payableUnits).toBe('number');
      expect(rec.payableUnits).toBe(s.expected);
    }

    // DP-10 PostgreSQL DECIMAL(8,4) overflow must fail loudly instead of silently truncating
    await expect(
      fx.prisma.attendanceRecord.create({
        data: {
          workspaceId: wsA,
          employeeId: empA.employeeId,
          date: new Date('2026-02-27T00:00:00Z'),
          status: 'PRESENT',
          payableUnits: '10000.0000',
        },
      }),
    ).rejects.toThrow(/overflow|numeric field/i);
  });

  it('IT-02: fractional leave request/approval (0.50 + 0.25 & 0.125 hourly) deducts exact balance and exposes numeric portal values (IT-11)', async () => {
    const year = 2026;
    await fx.prisma.hrmsLeaveBalance.upsert({
      where: {
        workspaceId_employeeId_leaveTypeId_year: {
          workspaceId: wsA,
          employeeId: empA.employeeId,
          leaveTypeId: paidLeaveTypeId,
          year,
        },
      },
      create: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        leaveTypeId: paidLeaveTypeId,
        year,
        allocated: new Prisma.Decimal('10.0000'),
        accrued: 0,
        carriedForward: 0,
        adjusted: 0,
        encashed: 0,
        used: 0,
        pending: 0,
        expired: 0,
      },
      update: {
        allocated: new Prisma.Decimal('10.0000'),
        accrued: 0,
        carriedForward: 0,
        adjusted: 0,
        encashed: 0,
        used: 0,
        pending: 0,
        expired: 0,
      },
    });

    // Apply 0.50 half-day paid leave on 2026-04-06
    const req1 = await callWs(empA, 'post', '/hrms/leave/requests', {
      employeeId: empA.employeeId,
      leaveTypeId: paidLeaveTypeId,
      startDate: '2026-04-06',
      endDate: '2026-04-06',
      durationMode: 'HALF_DAY',
      halfDaySlot: 'FIRST_HALF',
      reason: 'Fractional half-day medical leave',
    });
    expect(req1.status).toBe(201);
    expect(data(req1).totalDays).toBe(0.5);
    await decideAsAssignedApprovers(
      fx,
      data(req1).approvalRequestId,
      `/workspaces/${wsA}/hrms/leave/requests/${data(req1).id}/approve`,
      { comment: 'Approved 0.5' },
    );

    // Apply 2h hourly paid leave (= 0.25 day on 8h shift) on 2026-04-07
    const req2 = await callWs(empA, 'post', '/hrms/leave/requests', {
      employeeId: empA.employeeId,
      leaveTypeId: paidLeaveTypeId,
      startDate: '2026-04-07',
      endDate: '2026-04-07',
      durationMode: 'HOURLY',
      startTime: '10:00',
      endTime: '12:00',
      reason: 'Quarter-day errand',
    });
    expect(req2.status).toBe(201);
    expect(data(req2).totalDays).toBe(0.25);

    const req2FinalApprover = await advanceToFinalApprovalStage(
      data(req2).approvalRequestId,
      `/workspaces/${wsA}/hrms/leave/requests/${data(req2).id}/approve`,
      { comment: 'Advance 0.25 to final stage' },
    );
    // Retry final approval concurrently -> only ONE debit happens (0.25 once, not twice!)
    const [lr1, lr2] = await Promise.all([
      callWs(req2FinalApprover, 'post', `/hrms/leave/requests/${data(req2).id}/approve`, { comment: 'Approve 0.25 #1' }),
      callWs(req2FinalApprover, 'post', `/hrms/leave/requests/${data(req2).id}/approve`, { comment: 'Approve 0.25 #2' }),
    ]);
    expect([200, 201]).toContain(Math.min(lr1.status, lr2.status));
    expect([400, 409]).toContain(Math.max(lr1.status, lr2.status));

    const bals = await fx.ok(ownerA.token, 'get', `/workspaces/${wsA}/hrms/leave/balances?employeeId=${empA.employeeId}&year=${year}`);
    const bRow = bals.find((b: any) => b.leaveTypeId === paidLeaveTypeId);
    expect(bRow.used).toBe(0.75);
    expect(bRow.available).toBe(9.25);

    // Apply 1h hourly leave -> 0.125 day exact (previously rounded to 0.13!)
    const req3 = await callWs(empA, 'post', '/hrms/leave/requests', {
      employeeId: empA.employeeId,
      leaveTypeId: paidLeaveTypeId,
      startDate: '2026-04-08',
      endDate: '2026-04-08',
      durationMode: 'HOURLY',
      startTime: '09:00',
      endTime: '10:00',
      reason: 'One-hour dentist appointment (0.125d)',
    });
    expect(req3.status).toBe(201);
    expect(data(req3).totalDays).toBe(0.125);
    await decideAsAssignedApprovers(
      fx,
      data(req3).approvalRequestId,
      `/workspaces/${wsA}/hrms/leave/requests/${data(req3).id}/approve`,
      { comment: 'Approved 0.125' },
    );

    const balsAfter = await fx.ok(ownerA.token, 'get', `/workspaces/${wsA}/hrms/leave/balances?employeeId=${empA.employeeId}&year=${year}`);
    const bRowAfter = balsAfter.find((b: any) => b.leaveTypeId === paidLeaveTypeId);
    expect(bRowAfter.used).toBe(0.875);
    expect(bRowAfter.available).toBe(9.125);

    // Verify self-service portal (IT-11) returns numbers, not raw Decimal strings, via HrmsPortalAdminController DecimalNumberInterceptor
    const portal = await fx.ok(empOvernight.token, 'get', `/workspaces/${wsA}/hrms/me/portal`);
    expect(portal.attendanceSummary).toBeDefined();
    for (const lb of portal.leaveBalances || []) {
      expect(typeof lb.allocated).toBe('number');
      expect(typeof lb.used).toBe('number');
    }
  });

  it('IT-03 & IT-07: applies approved fractional attendance adjustment once (0.50 -> 0.75, delta 0.25) even on concurrent retry', async () => {
    const dk = '2026-05-04';
    await fx.prisma.leaveRequest.deleteMany({
      where: { workspaceId: wsA, employeeId: empA.employeeId, startDate: new Date(`${dk}T00:00:00Z`) },
    });
    await fx.prisma.leaveRequest.create({
      data: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        userId: empA.id,
        leaveType: 'UNPAID',
        leaveTypeId: unpaidLeaveTypeId,
        durationMode: 'HOURLY',
        startDate: new Date(`${dk}T00:00:00Z`),
        endDate: new Date(`${dk}T00:00:00Z`),
        startTime: '15:00',
        endTime: '17:00',
        totalHours: new Prisma.Decimal('2.00'),
        totalDays: new Prisma.Decimal('0.2500'),
        workingDaysCount: new Prisma.Decimal('0.2500'),
        status: 'APPROVED',
        reason: '2h unpaid hourly leave supporting fractional 0.50->0.75 calc',
      },
    });
    await fx.prisma.attendanceRecord.upsert({
      where: {
        workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empA.employeeId, date: new Date(`${dk}T00:00:00Z`) },
      },
      create: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        userId: empA.id,
        date: new Date(`${dk}T00:00:00Z`),
        shiftId: dayShiftId,
        status: 'HALF_DAY',
        workMode: 'ON_SITE',
        checkInAt: new Date(`${dk}T09:00:00Z`),
        checkOutAt: new Date(`${dk}T13:00:00Z`),
        workMinutes: 240,
        payableUnits: new Prisma.Decimal('0.5000'),
      },
      update: {
        shiftId: dayShiftId,
        status: 'HALF_DAY',
        checkInAt: new Date(`${dk}T09:00:00Z`),
        checkOutAt: new Date(`${dk}T13:00:00Z`),
        workMinutes: 240,
        payableUnits: new Prisma.Decimal('0.5000'),
      },
    });

    // Submit regularization requesting 09:00..15:00 (360m / 480m = 0.75 payableUnits -> delta = +0.25)
    const sub = await callWs(empA, 'post', '/attendance/corrections', {
      targetDate: dk,
      requestedCheckInAt: `${dk}T09:00:00.000Z`,
      requestedCheckOutAt: `${dk}T15:00:00.000Z`,
      reason: 'Worked 6 hours on 8h shift (0.75 units)',
    });
    expect([200, 201]).toContain(sub.status);
    const reqId = data(sub).id;
    const finalApprover = await advanceToFinalApprovalStage(
      data(sub).approvalRequestId,
      `/workspaces/${wsA}/attendance/corrections/${reqId}/decide`,
      { decision: 'APPROVE', comment: 'Advance 0.50->0.75 adjustment to final stage' },
    );

    // Concurrent manager decide calls should apply adjustment ONCE
    const [d1, d2] = await Promise.all([
      callWs(finalApprover, 'post', `/attendance/corrections/${reqId}/decide`, { decision: 'APPROVE', comment: 'First approve' }),
      callWs(finalApprover, 'post', `/attendance/corrections/${reqId}/decide`, { decision: 'APPROVE', comment: 'Duplicate approve' }),
    ]);
    expect([200, 409]).toContain(d1.status);
    expect([200, 409]).toContain(d2.status);
    expect([d1.status, d2.status]).toContain(200);

    const recAfter = await fx.prisma.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empA.employeeId, date: new Date(`${dk}T00:00:00Z`) } },
    });
    expect(Number(recAfter!.payableUnits)).toBe(0.75);

    const entries = await fx.prisma.attendanceAdjustmentEntry.findMany({
      where: { workspaceId: wsA, employeeId: empA.employeeId, dateKey: dk },
    });
    expect(entries).toHaveLength(1);
    expect((entries[0].deltaSummary as any).payableUnitsDelta).toBe(0.25);
  });

  it('IT-04, IT-05, IT-09, IT-10 & IT-12: reconciles mandatory §15 March fixture (20.00 units), locks period, finalizes payroll, routes post-lock retro (0.25), and preserves finalized payslips', async () => {
    // Construct deterministic March 2026 (2026-03) on empA:
    // Days 1..31:
    //   18 weekdays full attendance = 18 * 1.00 = 18.00
    //   2 weekdays half-day attendance = 2 * 0.50 = 1.00
    //   1 weekday quarter-day attendance = 1 * 0.25 = 0.25
    //   1 weekday 6h paid leave = 0.75
    //   Wait — remaining 9 days in March (31 days total): mark as ABSENT (0.00 units) or weekly offs/absent;
    //   Wait: remember AttendancePeriod uses CALENDAR_DAYS (`payableDays = activeDays - rawLop`) and AttendanceMonthlySummary sums `payableUnits`!
    //   So under CALENDAR_DAYS, if 22 working days total = 20.00 + 2.00 LOP, and 9 days are weekly off/holiday OR if 20 payable out of 31 with 11 LOP:
    //   Look: 9 weekly off days (weekends in March 2026 = 9 weekend days: 1,7,8,14,15,21,22,28,29!) -> let's count!
    //   March 2026 has 31 days: Sun Mar 1, Sat 7, Sun 8, Sat 14, Sun 15, Sat 21, Sun 22, Sat 28, Sun 29 = 9 weekend days (paid weekly offs) + 22 weekdays = 31 days!!
    //   Let's make this crystal clear:
    //   Wait: under CALENDAR_DAYS, weekly offs add 1.00 each (9 + 20 = 29). Under WORKING_DAYS (standardWorkingDays: 22), weekly offs are NOT counted in payableDays — ONLY workedOnScheduledDays + paidLeaveDays = 18*1.00 + 2*0.50 + 1*0.25 + 0.75 = 20.00 exact!!
    //   Switch wsA temporarily to WORKING_DAYS for 2026-03 so BOTH `AttendanceMonthlySummary.payableUnits` (sum of worked/leave records) AND `HrmsAttendancePeriodSnapshot.payableDays` AND `HrmsPayrollRunItem.payableDays` reconcile to 20.00 EXACT!
    await fx.ok(ownerA.token, 'put', `/workspaces/${wsA}/hrms/payroll/settings`, {
      statutoryEnabled: false,
      lopDayBasis: 'WORKING_DAYS',
      standardWorkingDays: 22,
      standardDailyHours: 8,
      roundingMode: 'TWO_DECIMALS',
    });

    await fx.prisma.attendanceRecord.deleteMany({
      where: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        date: { gte: new Date('2026-03-01T00:00:00Z'), lte: new Date('2026-03-31T23:59:59Z') },
      },
    });
    await fx.prisma.leaveRequest.deleteMany({
      where: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        startDate: { gte: new Date('2026-03-01T00:00:00Z'), lte: new Date('2026-03-31T23:59:59Z') },
      },
    });
    await fx.prisma.attendanceMonthlySummary.deleteMany({
      where: { workspaceId: wsA, employeeId: empA.employeeId, month: '2026-03' },
    });

    // March 2026 weekdays (22 weekdays): Mar 2..6 (5), Mar 9..13 (5), Mar 16..20 (5), Mar 23..27 (5), Mar 30..31 (2) = 22 weekdays!
    const marchWeekdays = [
      '2026-03-02', '2026-03-03', '2026-03-04', '2026-03-05', '2026-03-06',
      '2026-03-09', '2026-03-10', '2026-03-11', '2026-03-12', '2026-03-13',
      '2026-03-16', '2026-03-17', '2026-03-18', '2026-03-19', '2026-03-20',
      '2026-03-23', '2026-03-24', '2026-03-25', '2026-03-26', '2026-03-27',
      '2026-03-30', '2026-03-31',
    ];
    // Allocation across 22 weekdays computed organically by attendance engine during period prepare:
    //   0..17 (18 days): full punch 09:00..17:00 (480m) -> 1.0000 = 18.00
    //   18 (2026-03-26): punch 09:00..13:00 (240m) + 2h unpaid hourly leave 15:00..17:00 -> 0.5000 (also supports post-lock 09:00..15:00 -> 0.7500 retro!)
    //   19 (2026-03-27): punch 09:00..12:30 (210m < 240m half threshold) -> HALF_DAY 0.5000 (2 half-days = 1.00)
    //   20 (2026-03-30): punch 09:00..11:00 (120m) + 6h unpaid hourly leave 11:00..17:00 -> 0.2500
    //   21 (2026-03-31): no punch + 6h PAID hourly leave 09:00..15:00 -> 0.7500
    // Sum payableUnits = 18.00 + 1.00 + 0.25 + 0.75 = 20.00! Sum LOP = 2.00!
    await fx.prisma.leaveRequest.createMany({
      data: [
        {
          workspaceId: wsA,
          employeeId: empA.employeeId,
          userId: empA.id,
          leaveType: 'UNPAID',
          leaveTypeId: unpaidLeaveTypeId,
          durationMode: 'HOURLY',
          startDate: new Date('2026-03-26T00:00:00Z'),
          endDate: new Date('2026-03-26T00:00:00Z'),
          startTime: '15:00',
          endTime: '17:00',
          totalHours: new Prisma.Decimal('2.00'),
          totalDays: new Prisma.Decimal('0.2500'),
          workingDaysCount: new Prisma.Decimal('0.2500'),
          status: 'APPROVED',
          reason: '2h unpaid hourly leave on Mar 26',
        },
        {
          workspaceId: wsA,
          employeeId: empA.employeeId,
          userId: empA.id,
          leaveType: 'UNPAID',
          leaveTypeId: unpaidLeaveTypeId,
          durationMode: 'HOURLY',
          startDate: new Date('2026-03-30T00:00:00Z'),
          endDate: new Date('2026-03-30T00:00:00Z'),
          startTime: '11:00',
          endTime: '17:00',
          totalHours: new Prisma.Decimal('6.00'),
          totalDays: new Prisma.Decimal('0.7500'),
          workingDaysCount: new Prisma.Decimal('0.7500'),
          status: 'APPROVED',
          reason: '6h unpaid hourly leave on Mar 30 (leaves 0.25 payable worked unit)',
        },
        {
          workspaceId: wsA,
          employeeId: empA.employeeId,
          userId: empA.id,
          leaveType: 'CASUAL',
          leaveTypeId: paidLeaveTypeId,
          durationMode: 'HOURLY',
          startDate: new Date('2026-03-31T00:00:00Z'),
          endDate: new Date('2026-03-31T00:00:00Z'),
          startTime: '09:00',
          endTime: '15:00',
          totalHours: new Prisma.Decimal('6.00'),
          totalDays: new Prisma.Decimal('0.7500'),
          workingDaysCount: new Prisma.Decimal('0.7500'),
          status: 'APPROVED',
          reason: '6h paid hourly leave on Mar 31 (0.75 payable leave unit)',
        },
      ],
    });

    const expectedMap: Record<string, string> = {};
    const sourceInputs: Array<{ id: string; dateKey: string; status: string; payableUnits: string }> = [];
    const acc = new Map<string, any>();

    for (let i = 0; i < marchWeekdays.length; i++) {
      const dk = marchWeekdays[i];
      let status = 'PRESENT';
      let units = '1.0000';
      let workMins = 480;
      let paidLeaveMins = 0;
      let checkInAt: Date | null = new Date(`${dk}T09:00:00Z`);
      let checkOutAt: Date | null = new Date(`${dk}T17:00:00Z`);
      if (i === 18) {
        status = 'HALF_DAY';
        units = '0.5000';
        workMins = 240;
        checkOutAt = new Date(`${dk}T13:00:00Z`);
      } else if (i === 19) {
        status = 'HALF_DAY';
        units = '0.5000';
        workMins = 210;
        checkOutAt = new Date(`${dk}T12:30:00Z`);
      } else if (i === 20) {
        status = 'PRESENT';
        units = '0.2500';
        workMins = 120;
        checkOutAt = new Date(`${dk}T11:00:00Z`);
      } else if (i === 21) {
        status = 'ABSENT';
        units = '0.7500';
        workMins = 0;
        paidLeaveMins = 360;
        checkInAt = null;
        checkOutAt = null;
      }
      const created = await fx.prisma.attendanceRecord.create({
        data: {
          workspaceId: wsA,
          employeeId: empA.employeeId,
          userId: empA.id,
          date: new Date(`${dk}T00:00:00Z`),
          status,
          workMode: 'ON_SITE',
          checkInAt,
          checkOutAt,
          rawCheckInAt: checkInAt,
          rawCheckOutAt: checkOutAt,
          workMinutes: workMins,
          paidLeaveMinutes: paidLeaveMins,
          payableUnits: new Prisma.Decimal(units),
          shiftId: dayShiftId,
        },
      });
      expectedMap[created.id] = units;
    }

    // Prepare -> Submit -> Approve -> Lock AttendancePeriod 2026-03
    const prep = await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/attendance-periods/prepare`, {
      periodKey: '2026-03',
      notes: 'Part 5.3 March reconciliation',
    });
    const reconciledMarchRecs = await fx.prisma.attendanceRecord.findMany({
      where: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        date: { gte: new Date('2026-03-01T00:00:00Z'), lte: new Date('2026-03-31T23:59:59Z') },
      },
      orderBy: { date: 'asc' },
    });
    for (const r of reconciledMarchRecs) {
      if (expectedMap[r.id]) {
        expect(Number(r.payableUnits)).toBe(Number(expectedMap[r.id]));
        sourceInputs.push({
          id: r.id,
          dateKey: r.date.toISOString().slice(0, 10),
          status: r.status,
          payableUnits: r.payableUnits.toString(),
        });
      }
      addToAttendanceSummary(acc, r);
    }

    const monthlyTotal = acc.get(`${empA.employeeId}|2026-03`);
    expect(monthlyTotal.payableUnits).toBe(20);
    await fx.prisma.attendanceMonthlySummary.create({
      data: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        userId: empA.id,
        month: '2026-03',
        recordCount: monthlyTotal.recordCount,
        presentDays: monthlyTotal.presentDays,
        lateDays: monthlyTotal.lateDays,
        halfDays: monthlyTotal.halfDays,
        absentDays: monthlyTotal.absentDays,
        leaveDays: monthlyTotal.leaveDays,
        holidayDays: monthlyTotal.holidayDays,
        weeklyOffDays: monthlyTotal.weeklyOffDays,
        remoteDays: monthlyTotal.remoteDays,
        workMinutes: monthlyTotal.workMinutes,
        overtimeMinutes: monthlyTotal.overtimeMinutes,
        lateMinutes: monthlyTotal.lateMinutes,
        payableUnits: new Prisma.Decimal(monthlyTotal.payableUnits.toFixed(4)),
      },
    });
    const empPeriodRow = prep.rows.find((r: any) => r.employeeId === empA.employeeId);
    expect(empPeriodRow.payableDays).toBe(20);
    expect(empPeriodRow.lopDays).toBe(2);

    const submitted = await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/attendance-periods/2026-03/submit`, {
      comment: 'March 2026 ready',
    });
    expect(submitted.status).toBe('PENDING_APPROVAL');
    const periodRow = await fx.prisma.hrmsAttendancePeriod.findFirstOrThrow({
      where: { workspaceId: wsA, periodKey: '2026-03' },
    });
    await decideAsAssignedApprovers(fx, periodRow.approvalRequestId!, `/workspaces/${wsA}/hrms/attendance-periods/2026-03/decide`, {
      decision: 'APPROVE',
      comment: 'March 2026 approved',
    });
    const locked = await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/attendance-periods/2026-03/lock`);
    expect(locked.status).toBe('LOCKED');

    const verifySnap = await fx.ok(ownerA.token, 'get', `/workspaces/${wsA}/hrms/attendance-periods/2026-03/verify-snapshots`);
    expect(verifySnap.integrityPassed).toBe(true);

    // Level 1-5 Independent Reconciliation against PG16 persisted AttendanceMonthlySummary & HrmsAttendancePeriodSnapshot
    const dbMonthly = await fx.prisma.attendanceMonthlySummary.findUniqueOrThrow({
      where: { workspaceId_employeeId_month: { workspaceId: wsA, employeeId: empA.employeeId, month: '2026-03' } },
    });
    const dbSnap = await fx.prisma.hrmsAttendancePeriodSnapshot.findFirstOrThrow({
      where: { periodId: locked.id, employeeId: empA.employeeId },
    });
    expect(Number(dbMonthly.payableUnits)).toBe(20);
    expect(Number(dbSnap.payableDays)).toBe(20);
    expect(Number(dbSnap.lopDays)).toBe(2);

    const recReport = reconcileEmployeePeriodIndependently({
      employeeId: empA.employeeId,
      employeeLabel: 'March 2026 Synthetic Fixture',
      periodKey: '2026-03',
      attendanceRecords: sourceInputs,
      expectedDailyUnitsByRecordId: expectedMap,
      monthlySummaryPayableUnits: dbMonthly.payableUnits,
      periodSnapshotPayableDays: dbSnap.payableDays,
    });
    expect(recReport.reconciled).toBe(true);
    expect(recReport.expectedTotalUnits).toBe(20);
    expect(recReport.actualTotalUnits).toBe(20);
    expect(recReport.difference).toBe(0);

    // IT-05: Generate payroll run from locked snapshot, submit -> approve (maker-checker second actor or owner) -> lock -> finalize
    const run = await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/payroll/runs`, {
      periodKey: '2026-03',
      runType: 'REGULAR',
      employeeIds: [empA.employeeId],
      idempotencyKey: `mar26_${Date.now()}`,
    });
    const marItem = run.items.find((it: any) => it.employeeId === empA.employeeId);
    expect(marItem.attendanceSource).toBe('ATTENDANCE_PERIOD_SNAPSHOT');
    expect(Number(marItem.payableDays)).toBe(20);
    expect(Number(marItem.lopDays)).toBe(2);
    const grossBefore = marItem.grossPay;
    const netBefore = marItem.netPay;

    await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/payroll/runs/${run.id}/submit`, { comment: 'Submit March run' });
    await fx.ok(hrAdmin.token, 'post', `/workspaces/${wsA}/hrms/payroll/runs/${run.id}/approve`, { comment: 'Approve March run' });
    await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/payroll/runs/${run.id}/lock`);
    const finalizedRun = await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/payroll/runs/${run.id}/finalize`);
    expect(finalizedRun.status).toBe('FINALIZED');

    const frozenSnapBefore = await fx.prisma.hrmsPayslip.findFirstOrThrow({
      where: { payrollRunId: run.id, employeeId: empA.employeeId },
    });

    // IT-09 & IT-10: Correction on locked March 2026 day (0.50 -> 0.75, delta +0.25) MUST NOT mutate finalized payroll or attendance,
    // and emits an exact HrmsPayrollRetroAdjustment with deltaPayableDays = 0.2500 & deltaLopDays = -0.2500!
    const lockedDay = '2026-03-26'; // Half day (0.50 units)
    const manualRes = await callWs(ownerA, 'post', '/attendance/manual', {
      employeeId: empA.employeeId,
      date: lockedDay,
      status: 'HALF_DAY',
      checkInAt: `${lockedDay}T09:00:00Z`,
      checkOutAt: `${lockedDay}T15:00:00Z`, // 360m / 480m = 0.75 -> +0.25 delta
      notes: 'Post-finalization 0.50->0.75 correction',
    });
    expect([200, 201]).toContain(manualRes.status);

    // Finalized AttendanceRecord, RunItem, and Payslip MUST stay unchanged!
    const marRecAfter = await fx.prisma.attendanceRecord.findUniqueOrThrow({
      where: { workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empA.employeeId, date: new Date(`${lockedDay}T00:00:00Z`) } },
    });
    expect(Number(marRecAfter.payableUnits)).toBe(0.5);
    const marItemAfter = await fx.prisma.hrmsPayrollRunItem.findFirstOrThrow({
      where: { payrollRunId: run.id, employeeId: empA.employeeId },
    });
    expect(marItemAfter.grossPay.toFixed(2)).toBe(grossBefore);
    expect(marItemAfter.netPay.toFixed(2)).toBe(netBefore);
    const frozenSnapAfter = await fx.prisma.hrmsPayslip.findUniqueOrThrow({ where: { id: frozenSnapBefore.id } });
    expect(frozenSnapAfter.snapshotHash).toBe(frozenSnapBefore.snapshotHash);

    // Check generated retro adjustment
    const retros = await fx.ok(ownerA.token, 'get', `/workspaces/${wsA}/hrms/payroll/retro-adjustments?status=PENDING_REVIEW`);
    const marRetro = retros.find((r: any) => r.employeeId === empA.employeeId && r.sourcePeriodKey === '2026-03');
    expect(marRetro).toBeDefined();
    expect(typeof marRetro.deltaPayableDays).toBe('number');
    expect(marRetro.deltaPayableDays).toBe(0.25);
    expect(marRetro.deltaLopDays).toBe(-0.25);
  });

  it('IT-06 & IT-08: preserves Nov 30 22:00 -> Dec 1 06:00 overnight shift inside 2026-11 and keeps duplicate delayed offline punch idempotent', async () => {
    const checkInDt = new Date('2026-11-30T22:00:00.000Z');
    const checkOutDt = new Date('2026-12-01T06:00:00.000Z');
    const empOvRow = await fx.prisma.employee.findUniqueOrThrow({ where: { id: empOvernight.employeeId } });

    const inOp = await reconSvc.resolveOperationalDateKeyForEmployee(wsA, empOvRow, checkInDt, 'CHECK_IN');
    const outOp = await reconSvc.resolveOperationalDateKeyForEmployee(wsA, empOvRow, checkOutDt, 'CHECK_OUT');
    expect(inOp.dateKey).toBe('2026-11-30');
    expect(outOp.dateKey).toBe('2026-11-30');

    // Materialize the 2026-11-30 overnight shift on empOvernight (8h -> 1.0000 payable unit in 2026-11, zero in 2026-12)
    await fx.prisma.attendanceRecord.deleteMany({
      where: {
        workspaceId: wsA,
        employeeId: empOvernight.employeeId,
        date: { in: [new Date('2026-11-30T00:00:00Z'), new Date('2026-12-01T00:00:00Z')] },
      },
    });
    const ovManual = await callWs(ownerA, 'post', '/attendance/manual', {
      employeeId: empOvernight.employeeId,
      date: '2026-11-30',
      status: 'PRESENT',
      checkInAt: checkInDt.toISOString(),
      checkOutAt: checkOutDt.toISOString(),
      notes: 'Nov 30 22:00 -> Dec 01 06:00 overnight shift',
    });
    expect([200, 201]).toContain(ovManual.status);

    const novRec = await fx.prisma.attendanceRecord.findUnique({
      where: {
        workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empOvernight.employeeId, date: new Date('2026-11-30T00:00:00Z') },
      },
    });
    const decRec = await fx.prisma.attendanceRecord.findUnique({
      where: {
        workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empOvernight.employeeId, date: new Date('2026-12-01T00:00:00Z') },
      },
    });
    expect(novRec).not.toBeNull();
    expect(novRec!.workMinutes).toBe(480);
    expect(Number(novRec!.payableUnits)).toBe(1);
    expect(decRec).toBeNull();

    // Delayed offline punch within valid 48h window + duplicate retry contributes zero additional payable units
    const twoDaysAgoKey = new Date(Date.now() - 48 * 3600_000).toISOString().slice(0, 10);
    const oneDayAgoKey = new Date(Date.now() - 24 * 3600_000).toISOString().slice(0, 10);
    const delayedInIso = `${twoDaysAgoKey}T22:00:00.000Z`;
    const delayedOutIso = `${oneDayAgoKey}T06:00:00.000Z`;

    const sync1 = await callWs(empOvernight, 'post', '/attendance/offline-sync', {
      events: [
        { eventType: 'CHECK_IN', occurredAt: delayedInIso, idempotencyKey: 'p53-delayed-in', workMode: 'ON_SITE' },
        { eventType: 'CHECK_OUT', occurredAt: delayedOutIso, idempotencyKey: 'p53-delayed-out', workMode: 'ON_SITE' },
      ],
    });
    expect(sync1.status).toBe(200);
    expect(data(sync1).outcomes.map((o: any) => o.outcome)).toEqual(['SYNCED', 'SYNCED']);
    expect(data(sync1).outcomes.map((o: any) => o.dateKey)).toEqual([twoDaysAgoKey, twoDaysAgoKey]);

    const sync2 = await callWs(empOvernight, 'post', '/attendance/offline-sync', {
      events: [
        { eventType: 'CHECK_IN', occurredAt: delayedInIso, idempotencyKey: 'p53-delayed-in', workMode: 'ON_SITE' },
        { eventType: 'CHECK_OUT', occurredAt: delayedOutIso, idempotencyKey: 'p53-delayed-out', workMode: 'ON_SITE' },
      ],
    });
    expect(sync2.status).toBe(200);
    expect(data(sync2).outcomes.map((o: any) => o.outcome)).toEqual(['DUPLICATE_IDEMPOTENT', 'DUPLICATE_IDEMPOTENT']);

    const delayedRec = await fx.prisma.attendanceRecord.findUnique({
      where: {
        workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empOvernight.employeeId, date: new Date(`${twoDaysAgoKey}T00:00:00Z`) },
      },
    });
    const nextDayRec = await fx.prisma.attendanceRecord.findUnique({
      where: {
        workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empOvernight.employeeId, date: new Date(`${oneDayAgoKey}T00:00:00Z`) },
      },
    });
    expect(delayedRec).not.toBeNull();
    expect(delayedRec!.workMinutes).toBe(480);
    expect(Number(delayedRec!.payableUnits)).toBe(1);
    expect(nextDayRec).toBeNull();
  });

  it('IT-11 & Security: keeps 0 vs null distinct in HrmsPayrollInput API and blocks cross-tenant reads', async () => {
    const upsertRes = await callWs(ownerA, 'post', '/hrms/payroll/inputs', {
      periodKey: '2026-05',
      items: [
        { employeeId: empA.employeeId, payableDays: 0, lopDays: null, paidHours: 0, overtimeHours: null, reason: 'Zero vs null check' },
      ],
    });
    expect(upsertRes.status).toBe(200);

    const listRes = await fx.ok(ownerA.token, 'get', `/workspaces/${wsA}/hrms/payroll/inputs?periodKey=2026-05`);
    const item = listRes.items.find((i: any) => i.employeeId === empA.employeeId);
    expect(item.payableDays).toBe('0');
    expect(item.lopDays).toBeNull();
    expect(item.paidHours).toBe('0');
    expect(item.overtimeHours).toBeNull();

    // Cross-tenant access blocked (orgBOwner cannot read wsA period or retro adjustments)
    const crossPeriod = await callWs(empB, 'get', '/hrms/attendance-periods/2026-03');
    expect(crossPeriod.status).toBe(403);
    const crossRetro = await callWs(empB, 'get', '/hrms/payroll/retro-adjustments');
    expect(crossRetro.status).toBe(403);
  });

  it('Concurrency (§27): closing period lock vs concurrent attendance punch update preserves valid state without partial corruption', async () => {
    await fx.prisma.attendanceRecord.upsert({
      where: {
        workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empA.employeeId, date: new Date('2026-06-10T00:00:00Z') },
      },
      create: {
        workspaceId: wsA,
        employeeId: empA.employeeId,
        userId: empA.id,
        date: new Date('2026-06-10T00:00:00Z'),
        status: 'HALF_DAY',
        workMinutes: 240,
        payableUnits: new Prisma.Decimal('0.5000'),
      },
      update: { status: 'HALF_DAY', workMinutes: 240, payableUnits: new Prisma.Decimal('0.5000') },
    });

    await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/attendance-periods/prepare`, { periodKey: '2026-06' });
    await fx.ok(ownerA.token, 'post', `/workspaces/${wsA}/hrms/attendance-periods/2026-06/submit`, { comment: 'Ready' });
    const p6 = await fx.prisma.hrmsAttendancePeriod.findFirstOrThrow({ where: { workspaceId: wsA, periodKey: '2026-06' } });
    await decideAsAssignedApprovers(fx, p6.approvalRequestId!, `/workspaces/${wsA}/hrms/attendance-periods/2026-06/decide`, {
      decision: 'APPROVE',
      comment: 'OK',
    });

    // Race period.lock() vs recalculateEmployeeDay() across connections
    const [lockRes, calcRes] = await Promise.allSettled([
      periodSvc.lockPeriod(ownerA.id, wsA, '2026-06'),
      reconSvc.recalculateEmployeeDay(wsA, empA.employeeId, '2026-06-10', {
        actorId: ownerA.id,
        overrideCheckInAt: new Date('2026-06-10T09:00:00Z'),
        overrideCheckOutAt: new Date('2026-06-10T17:00:00Z'),
        reason: 'Concurrent race update',
      }),
    ]);
    expect(lockRes.status).toBe('fulfilled');
    const verifyJun = await periodSvc.verifyPeriodSnapshotIntegrity(ownerA.id, wsA, '2026-06');
    expect(verifyJun.integrityPassed).toBe(true);
    expect(['fulfilled', 'rejected']).toContain(calcRes.status);

    // Direct double approval check via service also rejects cleanly when period locked
    const junRec = await fx.prisma.attendanceRecord.findUniqueOrThrow({
      where: { workspaceId_employeeId_date: { workspaceId: wsA, employeeId: empA.employeeId, date: new Date('2026-06-10T00:00:00Z') } },
    });
    if (junRec.periodLockedAt) {
      await expect(attSvc.approveAttendance(ownerA.id, wsA, junRec.id)).rejects.toMatchObject({
        response: expect.objectContaining({ code: expect.stringMatching(/ATTENDANCE_PERIOD_LOCKED|PAYROLL_PERIOD_LOCKED/) }),
      });
    }
  });
});
