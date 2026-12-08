import * as request from 'supertest';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

jest.setTimeout(360000);

describe('Attendance 3.0 Part 06 Calendar, Timeline & Matrix (PostgreSQL 16 E2E)', () => {
  let fx: HierarchyRbacFixture;
  let empOwnerId: string;
  let empMgrSalesId: string;
  let empWorkerSalesId: string;
  let empWorkerOpsId: string;
  let accountlessSalesId: string;

  const unwrap = (res: any) => res?.body?.data ?? res?.body;
  const errCode = (res: any) => res?.body?.code ?? res?.body?.error?.code;

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();

    await fx.prisma.workspace.updateMany({
      where: { id: { in: [fx.wsA1Id, fx.wsA2Id] } },
      data: { timezone: 'UTC' },
    });

    await fx.prisma.employee.updateMany({
      where: { workspaceId: fx.wsA1Id },
      data: { joiningDate: new Date('2023-01-01T00:00:00.000Z') },
    });

    // Ensure standalone attendance-only workspace wsA2 (without HRMS module) has an Employee profile for orgAOwner
    const existingWsA2Emp = await fx.prisma.employee.findFirst({
      where: { workspaceId: fx.wsA2Id, userId: fx.actors.orgAOwner.id, deletedAt: null },
    });
    if (!existingWsA2Emp) {
      await fx.prisma.employee.create({
        data: {
          workspaceId: fx.wsA2Id,
          userId: fx.actors.orgAOwner.id,
          employeeCode: 'CAL-A2-OWN',
          fullName: 'Standalone Attendance Owner',
          status: 'ACTIVE',
          joiningDate: new Date('2023-01-01T00:00:00.000Z'),
        },
      });
    }

    // Ensure wsA1 has a fixed default shift so Test 2's SPLIT shift does not pollute fallback resolution
    const existingDefaultShift = await fx.prisma.hrmsShiftDefinition.findFirst({
      where: { workspaceId: fx.wsA1Id, isDefault: true, deletedAt: null },
    });
    if (!existingDefaultShift) {
      await fx.prisma.hrmsShiftDefinition.create({
        data: {
          workspaceId: fx.wsA1Id,
          name: 'Standard Day Shift',
          code: 'DEF-DAY',
          shiftType: 'FIXED',
          startTime: '09:00',
          endTime: '18:00',
          breakMinutes: 60,
          paidBreakMinutes: 0,
          minWorkMinutes: 480,
          graceMinutes: 15,
          overtimeThresholdMinutes: 480,
          weeklyOffDays: [6, 7],
          isDefault: true,
          isActive: true,
        },
      });
    }

    const ensureEmployeeByUser = async (
      userId: string,
      code: string,
      fullName: string,
      deptId: string,
      mgrId?: string,
    ) => {
      const existing = await fx.prisma.employee.findFirst({
        where: { workspaceId: fx.wsA1Id, userId, deletedAt: null },
      });
      if (existing) {
        return fx.prisma.employee.update({
          where: { id: existing.id },
          data: {
            employeeCode: code,
            fullName,
            departmentId: deptId,
            status: 'ACTIVE',
            joiningDate: new Date('2023-01-01T00:00:00.000Z'),
            ...(mgrId ? { primaryManagerEmployeeId: mgrId } : {}),
          },
        });
      }
      return fx.prisma.employee.create({
        data: {
          workspaceId: fx.wsA1Id,
          userId,
          employeeCode: code,
          fullName,
          departmentId: deptId,
          status: 'ACTIVE',
          joiningDate: new Date('2023-01-01T00:00:00.000Z'),
          ...(mgrId ? { primaryManagerEmployeeId: mgrId } : {}),
        },
      });
    };

    empOwnerId = (await ensureEmployeeByUser(fx.actors.orgAOwner.id, 'CAL-OWN', 'Calendar Owner', fx.deptSalesId)).id;
    empMgrSalesId = (await ensureEmployeeByUser(fx.actors.level2Manager.id, 'CAL-MGR', 'Sales Manager', fx.deptSalesId)).id;
    empWorkerSalesId = (
      await ensureEmployeeByUser(fx.actors.level4Employee.id, 'CAL-SLS', 'Sales Worker', fx.deptSalesId, empMgrSalesId)
    ).id;
    empWorkerOpsId = (await ensureEmployeeByUser(fx.actors.privateCreator.id, 'CAL-OPS', 'Ops Worker', fx.deptOpsId)).id;

    const existingAcc = await fx.prisma.employee.findFirst({
      where: { workspaceId: fx.wsA1Id, employeeCode: 'CAL-NOACC', deletedAt: null },
    });
    const acc = existingAcc
      ? await fx.prisma.employee.update({
          where: { id: existingAcc.id },
          data: { departmentId: fx.deptSalesId, primaryManagerEmployeeId: empMgrSalesId, status: 'ACTIVE', joiningDate: new Date('2023-01-01T00:00:00.000Z') },
        })
      : await fx.prisma.employee.create({
          data: {
            workspaceId: fx.wsA1Id,
            userId: null,
            employeeCode: 'CAL-NOACC',
            fullName: 'Field Accountless Worker',
            departmentId: fx.deptSalesId,
            primaryManagerEmployeeId: empMgrSalesId,
            status: 'ACTIVE',
            joiningDate: new Date('2023-01-01T00:00:00.000Z'),
          },
        });
    accountlessSalesId = acc.id;

    // Clean leftover records across seeded months so tests stay deterministic
    for (const id of [empOwnerId, empMgrSalesId, empWorkerSalesId, empWorkerOpsId, accountlessSalesId]) {
      await fx.prisma.attendanceVerificationReview.deleteMany({ where: { workspaceId: fx.wsA1Id, employeeId: id } });
      await fx.prisma.attendancePunchEvent.deleteMany({ where: { workspaceId: fx.wsA1Id, employeeId: id } });
      await fx.prisma.attendanceSession.deleteMany({ where: { workspaceId: fx.wsA1Id, employeeId: id } });
      await fx.prisma.attendanceRecord.deleteMany({ where: { workspaceId: fx.wsA1Id, employeeId: id } });
      await fx.prisma.hrmsWorkforceRequest.deleteMany({ where: { workspaceId: fx.wsA1Id, employeeId: id } });
      await fx.prisma.leaveRequest.deleteMany({ where: { workspaceId: fx.wsA1Id, employeeId: id } });
    }
  });

  afterAll(async () => {
    if (fx?.app) await fx.app.close();
    if (fx?.prisma) await fx.prisma.$disconnect();
  });

  it('derives employee monthly & leap-year calendars without marking future dates absent and enforces strict RBAC/tenant isolation', async () => {
    // 1. Standalone Attendance-only workspace (wsA2 without HRMS) still renders employee calendar cleanly
    const standaloneRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA2Id}/attendance/calendar/employee?view=MONTHLY`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    const standaloneData = unwrap(standaloneRes);
    expect(Array.isArray(standaloneData.cells)).toBe(true);
    expect(standaloneData.cells.length).toBeGreaterThanOrEqual(28);

    // 2. Leap year heatmap (2024 -> 366 days) with approved leave on 2024-02-29
    await fx.prisma.leaveRequest.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: empWorkerSalesId,
        userId: fx.actors.level4Employee.id,
        leaveType: 'ANNUAL',
        startDate: new Date('2024-02-29T00:00:00.000Z'),
        endDate: new Date('2024-02-29T00:00:00.000Z'),
        durationMode: 'FULL_DAY',
        totalDays: 1,
        status: 'APPROVED',
      },
    });

    const heatmapRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/calendar/heatmap?year=2024&heatmapMetric=LEAVE`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .expect(200);
    const hm = unwrap(heatmapRes);
    expect(hm.isLeapYear).toBe(true);
    expect(hm.totalDaysInYear).toBe(366);
    const leapDay = hm.days.find((d: any) => d.dateKey === '2024-02-29');
    expect(leapDay.primaryStatus).toBe('ON_LEAVE');
    expect(leapDay.isApprovedLeave).toBe(true);

    // 3. Future dates NEVER classified ABSENT
    const futureYear = new Date().getUTCFullYear() + 1;
    const futureCal = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/calendar/employee?year=${futureYear}&month=3&view=MONTHLY`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .expect(200);
    const futureCells = unwrap(futureCal).cells;
    expect(futureCells.some((c: any) => c.primaryStatus === 'ABSENT')).toBe(false);
    expect(futureCells.some((c: any) => c.primaryStatus === 'UPCOMING_SHIFT')).toBe(true);

    // 4. Scoped RBAC & Cross-Tenant Checks:
    // Employee cannot inspect another employee
    const forbiddenEmp = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/calendar/employee?employeeId=${empOwnerId}`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .expect(403);
    expect(errCode(forbiddenEmp)).toBe('FILTER_SCOPE_FORBIDDEN');

    // Sales Manager CAN view accountless Sales worker, CANNOT filter matrix by Ops dept or select Ops worker
    const mgrAcc = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/calendar/employee?employeeId=${accountlessSalesId}`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .expect(200);
    expect(unwrap(mgrAcc).employee.fullName).toBe('Field Accountless Worker');

    const mgrForbiddenOps = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/calendar/matrix?departmentId=${fx.deptOpsId}`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .expect(403);
    expect(errCode(mgrForbiddenOps)).toBe('FILTER_SCOPE_FORBIDDEN');

    await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/calendar/matrix?selectedEmployeeIds=${empWorkerOpsId}`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .expect(403);

    // Org B cannot access Org A calendar
    await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/calendar/matrix`)
      .set('Authorization', `Bearer ${fx.actors.orgBOwner.token}`)
      .expect(403);
  });

  it('builds overnight & split-shift multi-session daily timelines with partial leave, raw timestamps & coordinate masking', async () => {
    const splitShift = await fx.prisma.hrmsShiftDefinition.create({
      data: {
        workspaceId: fx.wsA1Id,
        name: 'Split Night Support',
        code: `SPL-${Date.now().toString().slice(-5)}`,
        shiftType: 'SPLIT',
        startTime: '09:00',
        endTime: '01:00',
        isOvernight: true,
        minWorkMinutes: 480,
        graceMinutes: 10,
        weeklyOffDays: [7],
        splitSegments: [
          { id: 'seg1', label: 'Morning Block', startTime: '09:00', endTime: '13:00', isPaid: true },
          { id: 'seg2', label: 'Night Block', startTime: '21:00', endTime: '01:00', isPaid: true, crossesMidnight: true },
        ],
      },
    });
    await fx.prisma.hrmsShiftAssignment.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: empWorkerSalesId,
        shiftId: splitShift.id,
        scopeType: 'EMPLOYEE',
        effectiveFrom: new Date('2026-05-01T00:00:00.000Z'),
        isActive: true,
      },
    });

    const targetDateKey = '2026-05-12';
    const rec = await fx.prisma.attendanceRecord.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: empWorkerSalesId,
        userId: fx.actors.level4Employee.id,
        date: new Date(`${targetDateKey}T00:00:00.000Z`),
        status: 'PRESENT',
        workMode: 'ON_SITE',
        rawCheckInAt: new Date(`${targetDateKey}T09:06:00.000Z`),
        checkInAt: new Date(`${targetDateKey}T09:00:00.000Z`),
        rawCheckOutAt: new Date('2026-05-13T01:15:00.000Z'),
        checkOutAt: new Date('2026-05-13T01:15:00.000Z'),
        workMinutes: 495,
        expectedMinutes: 480,
        paidBreakMinutes: 15,
        unpaidBreakMinutes: 20,
        breakMinutes: 35,
        rawOvertimeMinutes: 15,
        approvedOvertimeMinutes: 15,
        payableUnits: 1,
        shiftId: splitShift.id,
        shiftVersion: 1,
      },
    });
    await fx.prisma.attendanceSession.createMany({
      data: [
        {
          workspaceId: fx.wsA1Id,
          attendanceRecordId: rec.id,
          employeeId: empWorkerSalesId,
          userId: fx.actors.level4Employee.id,
          sessionType: 'WORK',
          startedAt: new Date(`${targetDateKey}T09:00:00.000Z`),
          endedAt: new Date(`${targetDateKey}T13:00:00.000Z`),
          durationMinutes: 240,
          method: 'GPS',
          workMode: 'ON_SITE',
        },
        {
          workspaceId: fx.wsA1Id,
          attendanceRecordId: rec.id,
          employeeId: empWorkerSalesId,
          userId: fx.actors.level4Employee.id,
          sessionType: 'BREAK',
          isPaidBreak: true,
          breakCategory: 'TEA',
          startedAt: new Date(`${targetDateKey}T11:00:00.000Z`),
          endedAt: new Date(`${targetDateKey}T11:15:00.000Z`),
          durationMinutes: 15,
          method: 'WEB',
          workMode: 'ON_SITE',
        },
        {
          workspaceId: fx.wsA1Id,
          attendanceRecordId: rec.id,
          employeeId: empWorkerSalesId,
          userId: fx.actors.level4Employee.id,
          sessionType: 'BREAK',
          isPaidBreak: false,
          breakCategory: 'LUNCH',
          startedAt: new Date(`${targetDateKey}T12:15:00.000Z`),
          endedAt: new Date(`${targetDateKey}T12:35:00.000Z`),
          durationMinutes: 20,
          method: 'WEB',
          workMode: 'ON_SITE',
        },
      ],
    });
    await fx.prisma.attendancePunchEvent.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: empWorkerSalesId,
        userId: fx.actors.level4Employee.id,
        attendanceRecordId: rec.id,
        eventType: 'CHECK_IN',
        method: 'GPS',
        workMode: 'ON_SITE',
        occurredAt: new Date(`${targetDateKey}T09:06:00.000Z`),
        dateKey: targetDateKey,
        locationData: { placeName: 'Main Gate', latitude: 37.77, longitude: -122.41 },
      },
    });
    await fx.prisma.leaveRequest.create({
      data: {
        workspaceId: fx.wsA1Id,
        employeeId: empWorkerSalesId,
        userId: fx.actors.level4Employee.id,
        leaveType: 'CASUAL',
        startDate: new Date(`${targetDateKey}T00:00:00.000Z`),
        endDate: new Date(`${targetDateKey}T00:00:00.000Z`),
        durationMode: 'HOURLY',
        startTime: '14:00',
        endTime: '15:00',
        totalHours: 1,
        totalDays: 0.125,
        status: 'APPROVED',
      },
    });

    const detailRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/calendar/day-detail?employeeId=${empWorkerSalesId}&date=${targetDateKey}`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .expect(200);
    const detail = unwrap(detailRes);
    expect(detail.calendarCell.dateKey).toBe(targetDateKey);
    expect(detail.calendarCell.indicators.hasSplitShift).toBe(true);
    expect(detail.calendarCell.indicators.hasPartialLeave).toBe(true);
    expect(detail.crossesMidnight).toBe(true);
    expect(detail.timeline.some((t: any) => t.kind === 'SHIFT_SEGMENT')).toBe(true);
    expect(detail.timeline.some((t: any) => t.kind === 'SHIFT_GAP')).toBe(true);
    expect(detail.timeline.some((t: any) => t.kind === 'PAID_BREAK')).toBe(true);
    expect(detail.timeline.some((t: any) => t.kind === 'UNPAID_BREAK')).toBe(true);
    expect(detail.timeline.some((t: any) => t.kind === 'PARTIAL_LEAVE')).toBe(true);
    expect(detail.timeline.some((t: any) => t.kind === 'MANUAL_ADJUSTMENT')).toBe(true);
    // Manager without ATTENDANCE_MANAGE or LOCATION_INTEL_LIVE_VIEW sees redacted coordinates
    if (!detail.canViewRawCoordinates) {
      const punch = detail.punchEvents.find((p: any) => p.locationData);
      expect(punch?.locationData?.coordinatesMasked).toBe(true);
    }
  });

  it('paginates matrix with full-month totals, saves isolated views, blocks duplicate corrections, respects LOCKED periods & exports formula-safe CSV', async () => {
    // 1. Seed May 2026 record for Ops worker and verify cache invalidation after manual check-in
    const mayDate = '2026-05-15';
    const matInitial = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/calendar/matrix?year=2026&month=5&page=1&pageSize=2&matrixGroupBy=DEPARTMENT`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    const matData1 = unwrap(matInitial);
    expect(matData1.pagination.pageSize).toBe(2);
    expect(matData1.pagination.total).toBeGreaterThanOrEqual(4);
    expect(matData1.rows).toHaveLength(2);
    // Full-month range (31 days in May) even when paginated over employees!
    expect(matData1.rows[0].cells).toHaveLength(31);
    expect(matData1.rows[0].summary.calendarDays).toBe(31);

    // Update Ops employee record via manual endpoint -> invalidates cache epoch automatically
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/manual`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        employeeId: empWorkerOpsId,
        date: mayDate,
        status: 'PRESENT',
        checkInAt: `${mayDate}T09:00:00.000Z`,
        checkOutAt: `${mayDate}T18:00:00.000Z`,
        workMode: 'REMOTE',
        notes: 'Manual calendar entry test',
      })
      .expect(200);

    const opsCalAfter = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/calendar/employee?employeeId=${empWorkerOpsId}&year=2026&month=5`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    const opsCell = unwrap(opsCalAfter).cells.find((c: any) => c.dateKey === mayDate);
    expect(opsCell.dataOrigin).toBe('PERSISTED');
    expect(opsCell.primaryStatus).toBe('REMOTE');

    // 2. Saved Calendar Views remain isolated from Task views + Preferences round-trip
    const savedViewRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/calendar/views`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        name: 'Sales Exceptions View',
        filters: { departmentId: fx.deptSalesId, hasExceptions: true },
        configuration: { displayMode: 'VERIFICATION', density: 'COMPACT' },
      })
      .expect(201);
    const viewId = unwrap(savedViewRes).id;

    const calViewsRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/calendar/views`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    expect(unwrap(calViewsRes).some((v: any) => v.id === viewId)).toBe(true);

    // Ensure generic /views excludes ATTENDANCE_CALENDAR unless viewType=ATTENDANCE_CALENDAR
    const taskViewsRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/views`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    expect(unwrap(taskViewsRes).some((v: any) => v.id === viewId)).toBe(false);

    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/attendance/calendar/preferences`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ defaultDisplayMode: 'PAYROLL', density: 'COMPACT' })
      .expect(200);
    const prefRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/calendar/preferences`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    expect(unwrap(prefRes).defaultDisplayMode).toBe('PAYROLL');
    expect(unwrap(prefRes).density).toBe('COMPACT');

    // 3. Duplicate correction prevention (409 DUPLICATE_CORRECTION_REQUEST)
    const corrDate = '2026-05-14';
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/corrections`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({
        targetDate: corrDate,
        correctionCategory: 'MISSING_CHECK_OUT',
        requestedCheckInAt: `${corrDate}T09:00:00.000Z`,
        requestedCheckOutAt: `${corrDate}T18:00:00.000Z`,
        reason: 'Forgot badge swipe on exit',
      })
      .expect(201);

    const dupCorrRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/corrections`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .send({
        targetDate: corrDate,
        correctionCategory: 'MISSING_CHECK_OUT',
        requestedCheckInAt: `${corrDate}T09:00:00.000Z`,
        requestedCheckOutAt: `${corrDate}T18:05:00.000Z`,
        reason: 'Duplicate try',
      })
      .expect(409);
    expect(errCode(dupCorrRes)).toBe('DUPLICATE_CORRECTION_REQUEST');

    // 4. Locked period indicator & mutation protection
    const lockedPeriod = await fx.prisma.hrmsAttendancePeriod.upsert({
      where: { workspaceId_periodKey: { workspaceId: fx.wsA1Id, periodKey: '2026-04' } },
      create: {
        workspaceId: fx.wsA1Id,
        periodKey: '2026-04',
        periodStart: new Date('2026-04-01T00:00:00.000Z'),
        periodEnd: new Date('2026-04-30T00:00:00.000Z'),
        status: 'LOCKED',
        version: 1,
        lockedAt: new Date(),
      },
      update: { status: 'LOCKED', lockedAt: new Date() },
    });

    const lockedDayDetail = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/calendar/day-detail?employeeId=${empWorkerSalesId}&date=2026-04-10`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    expect(unwrap(lockedDayDetail).calendarCell.payroll.isLocked).toBe(true);
    expect(unwrap(lockedDayDetail).contextualActions.isPeriodLocked).toBe(true);
    expect(unwrap(lockedDayDetail).contextualActions.canRequestCorrection).toBe(false);

    const bulkLockedRes = await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/bulk-correct`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        reason: 'Attempt edit locked period',
        items: [{ employeeId: empWorkerSalesId, date: '2026-04-10', status: 'PRESENT' }],
      })
      .expect(200);
    expect(unwrap(bulkLockedRes).results[0].lockedByPeriod).toBe(true);
    const lockedRecordCheck = await fx.prisma.attendanceRecord.findFirst({
      where: { workspaceId: fx.wsA1Id, employeeId: empWorkerSalesId, date: new Date('2026-04-10T00:00:00.000Z') },
    });
    expect(lockedRecordCheck).toBeNull();

    // 5. Matrix formula-injection-safe CSV export across ALL scoped employees (ignores page=1&pageSize=1!)
    await fx.prisma.employee.update({ where: { id: empWorkerOpsId }, data: { fullName: '=SUM(1,1) Ops' } });
    const csvRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/calendar/export?format=csv&year=2026&month=5&page=1&pageSize=1`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    expect(csvRes.text).toContain('Attendance Matrix Export');
    expect(csvRes.text).toContain("'=SUM(1,1) Ops");
    expect(csvRes.text).toContain('Field Accountless Worker');

    // Cleanup temporary test rows
    await fx.prisma.employee.update({ where: { id: empWorkerOpsId }, data: { fullName: 'Ops Worker' } });
    await fx.prisma.hrmsAttendancePeriod.delete({ where: { id: lockedPeriod.id } }).catch(() => null);
    await fx.prisma.savedView.delete({ where: { id: viewId } }).catch(() => null);
  });
});
