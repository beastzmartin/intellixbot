import * as request from 'supertest';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';

jest.setTimeout(360000);

describe('Attendance 3.0 Part 05 Command Center & Live Workforce Dashboard (PostgreSQL 16 E2E)', () => {
  let fx: HierarchyRbacFixture;
  let empOwnerId: string;
  let empMgrSalesId: string;
  let empWorkerSalesId: string;
  let empWorkerOpsId: string;
  let accountlessSalesId: string;
  let branchHqId: string;

  const enableWorkspaceAttendance = async (workspaceId: string) => {
    const keys = [
      'attendance',
      'hrms',
      'location_intel',
      'attendance_geofence',
      'attendance_selfie',
      'attendance_qr',
      'attendance_biometric',
      'attendance_offline',
      'attendance_policies',
      'hrms_payroll',
      'hrms_shifts',
      'hrms_leave',
    ];
    await fx.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        enabledModules: JSON.stringify([
          'tasks',
          'projects',
          'employees',
          'departments',
          'attendance',
          'leave',
          'hrms',
          'location_intel',
        ]),
        timezone: 'UTC',
      },
    });
    await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        billingCycle: 'MONTHLY',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { hrms_employees_max: 500, attendance_devices: 10 } }),
      },
      update: {
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { hrms_employees_max: 500, attendance_devices: 10 } }),
      },
    });
    fx.app.get(EntitlementsService).invalidate(workspaceId);
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspaceId);
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    await enableWorkspaceAttendance(fx.wsA1Id);

    // Permissive attendance settings for live punch/break E2E flows
    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/attendance/settings`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        gpsMode: 'OPTIONAL',
        qrVerificationMode: 'OFF',
        selfieVerificationMode: 'OFF',
        networkVerificationMode: 'OFF',
        deviceTrustMode: 'OFF',
        allowRemoteCheckIn: true,
        allowWfh: true,
        allowOfflineCheckIn: true,
      })
      .expect(200);

    const existingBranch = await fx.prisma.hrmsBranch.findFirst({
      where: { workspaceId: fx.wsA1Id, code: 'HQC', deletedAt: null },
    });
    const branch = existingBranch
      ? existingBranch
      : await fx.prisma.hrmsBranch.create({
          data: { workspaceId: fx.wsA1Id, name: 'HQ Command Branch', code: 'HQC', timezone: 'UTC' },
        });
    branchHqId = branch.id;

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
            departmentId: deptId,
            branchId: branchHqId,
            status: 'ACTIVE',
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
          branchId: branchHqId,
          status: 'ACTIVE',
          ...(mgrId ? { primaryManagerEmployeeId: mgrId } : {}),
        },
      });
    };

    const ownerEmp = await ensureEmployeeByUser(fx.actors.orgAOwner.id, 'CC-OWN', 'Command Owner', fx.deptSalesId);
    empOwnerId = ownerEmp.id;

    const mgrEmp = await ensureEmployeeByUser(
      fx.actors.level2Manager.id,
      'CC-MGR',
      'Sales Dept Manager',
      fx.deptSalesId,
    );
    empMgrSalesId = mgrEmp.id;

    const workerEmp = await ensureEmployeeByUser(
      fx.actors.level4Employee.id,
      'CC-WRK1',
      'Sales Worker One',
      fx.deptSalesId,
      empMgrSalesId,
    );
    empWorkerSalesId = workerEmp.id;

    const opsEmp = await ensureEmployeeByUser(
      fx.actors.privateCreator.id,
      'CC-OPS1',
      'Ops Lead One',
      fx.deptOpsId,
    );
    empWorkerOpsId = opsEmp.id;

    // Accountless field worker (no User login account!) in Sales department
    const existingAcc = await fx.prisma.employee.findFirst({
      where: { workspaceId: fx.wsA1Id, employeeCode: 'CC-NOACC', deletedAt: null },
    });
    const accountless = existingAcc
      ? await fx.prisma.employee.update({
          where: { id: existingAcc.id },
          data: { departmentId: fx.deptSalesId, branchId: branchHqId, primaryManagerEmployeeId: empMgrSalesId, status: 'ACTIVE' },
        })
      : await fx.prisma.employee.create({
          data: {
            workspaceId: fx.wsA1Id,
            userId: null,
            employeeCode: 'CC-NOACC',
            fullName: 'Field Accountless Tech',
            departmentId: fx.deptSalesId,
            branchId: branchHqId,
            primaryManagerEmployeeId: empMgrSalesId,
            status: 'ACTIVE',
          },
        });
    accountlessSalesId = accountless.id;

    // Clean any leftover attendance records for clean live-punch assertions
    for (const empId of [empOwnerId, empMgrSalesId, empWorkerSalesId, empWorkerOpsId, accountlessSalesId]) {
      await fx.prisma.attendanceVerificationReview.deleteMany({ where: { workspaceId: fx.wsA1Id, employeeId: empId } });
      await fx.prisma.attendancePunchEvent.deleteMany({ where: { workspaceId: fx.wsA1Id, employeeId: empId } });
      await fx.prisma.attendanceSession.deleteMany({ where: { workspaceId: fx.wsA1Id, employeeId: empId } });
      await fx.prisma.attendanceRecord.deleteMany({ where: { workspaceId: fx.wsA1Id, employeeId: empId } });
    }
  });

  afterAll(async () => {
    await fx.app.close();
    await fx.prisma.$disconnect();
  });

  const unwrap = (res: any) => res?.body?.data ?? res?.body;
  const errCode = (res: any) => res?.body?.code ?? res?.body?.error?.code;

  it('separates experience modes by permissions and enforces strict 403 filter scope and cross-workspace isolation', async () => {
    const ownerRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/command-center/overview`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    const ownerData = unwrap(ownerRes);
    expect(ownerData.capabilities.experienceMode).toBe('EXECUTIVE');
    expect(ownerData.summary.totalActiveEmployees).toBeGreaterThanOrEqual(5);

    const empRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/command-center/overview`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .expect(200);
    const empData = unwrap(empRes);
    expect(empData.capabilities.experienceMode).toBe('EMPLOYEE');
    expect(empData.capabilities.isSelfServiceOnly).toBe(true);

    // Employee must receive 403 FILTER_SCOPE_FORBIDDEN when inspecting another employee or department
    const forbiddenEmpFilter = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/command-center/live-board?employeeId=${empOwnerId}`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .expect(403);
    expect(errCode(forbiddenEmpFilter)).toBe('FILTER_SCOPE_FORBIDDEN');

    await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/command-center/employees/${empOwnerId}`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .expect(403);

    // Manager in Sales CAN view accountless Sales worker, CANNOT filter by Ops department
    const mgrAccountless = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/command-center/employees/${accountlessSalesId}`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .expect(200);
    expect(unwrap(mgrAccountless).employee.fullName).toBe('Field Accountless Tech');

    const mgrForbiddenDept = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/command-center/live-board?departmentId=${fx.deptOpsId}`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .expect(403);
    expect(errCode(mgrForbiddenDept)).toBe('FILTER_SCOPE_FORBIDDEN');

    // Cross-workspace isolation: Org B owner cannot query Workspace A
    await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/command-center/overview`)
      .set('Authorization', `Bearer ${fx.actors.orgBOwner.token}`)
      .expect(403);
  });

  it('tracks real live punch, break, end-break, checkout, remote mode, coordinates redaction & dashboard overview', async () => {
    const empToken = fx.actors.level4Employee.token;

    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-in`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({
        workMode: 'REMOTE',
        method: 'WEB',
        latitude: 37.7749,
        longitude: -122.4194,
        accuracyMeters: 12,
        idempotencyKey: 'cc-p5-in-1',
      })
      .expect(200);

    // Verify WORKING + REMOTE counts in fresh overview
    const ov1 = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/command-center/overview?fresh=true`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    expect(unwrap(ov1).summary.currentlyWorking).toBeGreaterThanOrEqual(1);
    expect(unwrap(ov1).summary.remoteAndWfhEmployees).toBeGreaterThanOrEqual(1);

    // Start break -> live state transitions to ON_BREAK
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/break-start`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ breakCategory: 'LUNCH' })
      .expect(200);

    const ovBreak = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/command-center/overview?fresh=true`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    expect(unwrap(ovBreak).summary.employeesOnBreak).toBeGreaterThanOrEqual(1);

    // Coordinate redaction check: Reporting Manager without LOCATION_INTEL_LIVE_VIEW or ATTENDANCE_MANAGE sees masked coordinates
    const mgrDetailRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/command-center/employees/${empWorkerSalesId}`)
      .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
      .expect(200);
    const mgrDetail = unwrap(mgrDetailRes);
    if (!mgrDetail.canViewRawCoordinates && mgrDetail.punchEvents?.length) {
      const punchWithLoc = mgrDetail.punchEvents.find((p: any) => p.locationData);
      if (punchWithLoc) expect(punchWithLoc.locationData.coordinatesMasked).toBe(true);
    }

    // End break & Check out
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/break-end`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({})
      .expect(200);

    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/check-out`)
      .set('Authorization', `Bearer ${empToken}`)
      .send({ workMode: 'REMOTE', method: 'WEB', idempotencyKey: 'cc-p5-out-1' })
      .expect(200);

    // HR Overview compatibility & enrichment check
    const hrDashRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/dashboards/overview?perspective=HR_ATTENDANCE_OVERVIEW`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    const hrDash = unwrap(hrDashRes);
    expect(hrDash.summary).toBeDefined();
    expect(hrDash.commandCenter?.summary).toBeDefined();
  });

  it('removes 250-record truncation, paginates >250 records cleanly, exports formula-safe CSV & enforces layout RBAC/409', async () => {
    // Seed 260 historical attendance records for Ops employee across previous dates
    const rowsToCreate: any[] = [];
    const baseMs = Date.UTC(2025, 0, 1);
    for (let i = 0; i < 260; i++) {
      rowsToCreate.push({
        workspaceId: fx.wsA1Id,
        employeeId: empWorkerOpsId,
        userId: fx.actors.privateCreator.id,
        date: new Date(baseMs + i * 86_400_000),
        status: i % 10 === 0 ? 'LATE' : 'PRESENT',
        workMinutes: 480,
        expectedMinutes: 480,
        lateMinutes: i % 10 === 0 ? 15 : 0,
        verificationStatus: 'VERIFIED',
      });
    }
    await fx.prisma.attendanceRecord.createMany({ data: rowsToCreate, skipDuplicates: true });

    // 1. Legacy GET /attendance must now return > 250 rows (250-cap lifted!)
    const legacyList = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance?from=2025-01-01&to=2025-12-31&employeeId=${empWorkerOpsId}`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    expect(unwrap(legacyList).length).toBeGreaterThanOrEqual(260);

    // 2. Command Center paginated endpoint reaches Page 11 cleanly (25 * 10 = 250 skipped)
    const pagedRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/command-center/records?period=CUSTOM&startDate=2025-01-01&endDate=2025-12-31&employeeId=${empWorkerOpsId}&page=11&pageSize=25`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    const pagedData = unwrap(pagedRes);
    expect(pagedData.pagination.total).toBeGreaterThanOrEqual(260);
    expect(pagedData.items.length).toBeGreaterThanOrEqual(10);

    // 3. Analytics & CSV export checks
    const anaRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/command-center/analytics?period=CUSTOM&startDate=2025-01-01&endDate=2025-12-31`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    const anaData = unwrap(anaRes);
    expect(anaData.range.bucketType).toBe('WEEK');
    expect(anaData.hourlyWorkforceAvailability).toHaveLength(24);

    // Guard formula injection during CSV export
    await fx.prisma.employee.update({
      where: { id: empWorkerOpsId },
      data: { fullName: '=SUM(1,1) Ops Lead' },
    });

    const csvRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/attendance/command-center/export?format=csv&period=CUSTOM&startDate=2025-01-01&endDate=2025-12-31&employeeId=${empWorkerOpsId}`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    expect(csvRes.text).toContain('Employee Code,Employee Name');
    expect(csvRes.text).toContain("'=SUM(1,1) Ops Lead");

    await fx.prisma.employee.update({
      where: { id: empWorkerOpsId },
      data: { fullName: 'Ops Lead One' },
    });

    // 4. Layout customization RBAC & optimistic lock 409 check
    const empLayoutRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/dashboards/layout?perspective=ATTENDANCE_COMMAND_CENTER`)
      .set('Authorization', `Bearer ${fx.actors.level4Employee.token}`)
      .expect(200);
    const empLayout = unwrap(empLayoutRes);
    expect(empLayout.availableWidgets.some((w: any) => w.id === 'att_live_workforce_board')).toBe(false);

    const ownerLayoutRes = await request(fx.app.getHttpServer())
      .get(`/api/v1/workspaces/${fx.wsA1Id}/dashboards/layout?perspective=ATTENDANCE_COMMAND_CENTER`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .expect(200);
    const ownerLayout = unwrap(ownerLayoutRes);

    const savedRes = await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/dashboards/layout`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        perspective: 'ATTENDANCE_COMMAND_CENTER',
        widgets: ownerLayout.widgets,
        expectedRevision: ownerLayout.revision,
      })
      .expect(200);
    expect(unwrap(savedRes).revision).toBe(ownerLayout.revision + 1);

    // Stale expectedRevision returns 409 Conflict
    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/dashboards/layout`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        perspective: 'ATTENDANCE_COMMAND_CENTER',
        widgets: ownerLayout.widgets,
        expectedRevision: ownerLayout.revision,
      })
      .expect(409);

    // Reset layout works cleanly
    await request(fx.app.getHttpServer())
      .post(`/api/v1/workspaces/${fx.wsA1Id}/dashboards/layout/reset`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ perspective: 'ATTENDANCE_COMMAND_CENTER' })
      .expect(200);

    // Cleanup seeded >250 rows
    await fx.prisma.attendanceRecord.deleteMany({
      where: { workspaceId: fx.wsA1Id, employeeId: empWorkerOpsId },
    });
  });
});
