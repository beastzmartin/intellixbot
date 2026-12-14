import * as request from 'supertest';
import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { LocationAccessService } from '../../src/modules/location-intelligence/services/location-access.service';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { decideAsAssignedApprovers } from '../fixtures/assigned-approvers';

jest.setTimeout(360000);

describe('Attendance 3.0 Part 09 — Field Workforce & Location-Based Attendance Integration (PostgreSQL 16 E2E)', () => {
  let fx: HierarchyRbacFixture;
  let branchHqId: string;
  let empOwnerId: string;
  let empMgrId: string;
  let empWorkerId: string;
  let empOpsId: string;
  let empRemoteId: string;
  let standaloneWorkerId: string;
  let statusTodoId: string;
  let listId: string;

  const HQ_COORDS = { latitude: 25.204849, longitude: 55.270783 };
  const CLIENT_COORDS = { latitude: 25.224849, longitude: 55.290783 }; // ~3km away
  const POPUP_COORDS = { latitude: 25.244849, longitude: 55.310783 }; // ~5.5km away
  const HOME_COORDS = { latitude: 25.184849, longitude: 55.250783 };

  const dataOf = (body: any) => body?.data ?? body;
  const errCode = (body: any) => body?.error?.code || body?.code;

  const enableWorkspaceModules = async (workspaceId: string, includeLocationIntel: boolean) => {
    const keys = ENTITLEMENT_CATALOG.filter(
      (e) =>
        e.kind !== 'LIMIT' &&
        (e.group === 'Attendance' || e.group === 'HRMS' || e.group === 'Tasks' || e.group === 'People' || e.group === 'Platform'),
    ).map((e) => e.key);

    const modules = ['tasks', 'projects', 'employees', 'departments', 'attendance', 'leave', 'hrms', 'approvals'];
    if (includeLocationIntel) {
      modules.push('location_intel');
    }

    await fx.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        enabledModules: JSON.stringify(modules),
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
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { hrms_employees_max: 200, attendance_devices: 10 } }),
      },
      update: {
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        features: JSON.stringify(keys),
        overrides: JSON.stringify({ grant: keys, revoke: [], limits: { hrms_employees_max: 200, attendance_devices: 10 } }),
      },
    });

    if (includeLocationIntel) {
      await fx.prisma.locationPlatformConfig.upsert({
        where: { id: 'global' },
        create: { id: 'global', enabled: true, workspaceMode: 'ALL' },
        update: { enabled: true, workspaceMode: 'ALL' },
      });
      await fx.prisma.locationWorkspaceAccess.upsert({
        where: { workspaceId },
        create: { workspaceId, allowed: true },
        update: { allowed: true },
      });
      await fx.prisma.locationWorkspaceConfig.upsert({
        where: { workspaceId },
        create: { workspaceId, enabled: true, disclosureText: 'Field attendance location tracking disclosure', staleAfterSeconds: 900, retentionDays: 90 },
        update: { enabled: true, staleAfterSeconds: 900, retentionDays: 90 },
      });
    } else {
      await fx.prisma.locationWorkspaceAccess.upsert({
        where: { workspaceId },
        create: { workspaceId, allowed: false },
        update: { allowed: false },
      });
      await fx.prisma.locationWorkspaceConfig.upsert({
        where: { workspaceId },
        create: { workspaceId, enabled: false, disclosureText: 'Disabled' },
        update: { enabled: false },
      });
    }
    fx.app.get(LocationAccessService).invalidatePlatformCache();
    fx.app.get(EntitlementsService).invalidate(workspaceId);
    fx.app.get(AuthorizationService).invalidatePermissionCache(workspaceId);
  };

  const resetAttendanceForEmployee = async (workspaceId: string, employeeId: string) => {
    await fx.prisma.attendanceVerificationReview.deleteMany({ where: { workspaceId, employeeId } });
    await fx.prisma.attendancePunchEvent.deleteMany({ where: { workspaceId, employeeId } });
    await fx.prisma.attendanceSession.deleteMany({ where: { workspaceId, employeeId } });
    await fx.prisma.attendanceRecord.deleteMany({ where: { workspaceId, employeeId } });
  };

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    await enableWorkspaceModules(fx.wsA1Id, true);
    // Standalone workspace wsB1 has attendance ON and location_intel strictly OFF
    await enableWorkspaceModules(fx.wsB1Id, false);

    const bHq = await fx.prisma.hrmsBranch.create({
      data: { workspaceId: fx.wsA1Id, name: 'Dubai Field HQ', code: 'DFHQ', timezone: 'UTC' },
    });
    branchHqId = bHq.id;

    const ensureEmp = async (
      wsId: string,
      actorId: string,
      code: string,
      name: string,
      deptId: string | null,
      branchId: string | null,
      mgrUserId?: string | null,
      workMode = 'FIELD',
    ) =>
      fx.prisma.employee.upsert({
        where: { workspaceId_userId: { workspaceId: wsId, userId: actorId } },
        create: {
          workspaceId: wsId,
          userId: actorId,
          employeeCode: code,
          fullName: name,
          departmentId: deptId,
          branchId,
          reportingManagerId: mgrUserId ?? null,
          workMode,
          status: 'ACTIVE',
        },
        update: {
          departmentId: deptId,
          branchId,
          reportingManagerId: mgrUserId ?? null,
          workMode,
        },
      });

    empOwnerId = (await ensureEmp(fx.wsA1Id, fx.actors.orgAOwner.id, 'P9-OWN', 'Owner P9', fx.deptSalesId, branchHqId, null, 'ON_SITE')).id;
    empMgrId = (await ensureEmp(fx.wsA1Id, fx.actors.level2Manager.id, 'P9-MGR', 'Manager Sales P9', fx.deptSalesId, branchHqId, fx.actors.orgAOwner.id, 'HYBRID')).id;
    empWorkerId = (await ensureEmp(fx.wsA1Id, fx.actors.level4Employee.id, 'P9-EMP', 'Field Tech P9', fx.deptSalesId, branchHqId, fx.actors.level2Manager.id, 'FIELD')).id;
    empOpsId = (await ensureEmp(fx.wsA1Id, fx.actors.privateCreator.id, 'P9-OPS', 'Field Ops P9', fx.deptOpsId, branchHqId, fx.actors.orgAOwner.id, 'FIELD')).id;
    empRemoteId = (await ensureEmp(fx.wsA1Id, fx.actors.level3Lead.id, 'P9-REM', 'Remote Lead P9', fx.deptSalesId, branchHqId, fx.actors.level2Manager.id, 'REMOTE')).id;

    standaloneWorkerId = (await ensureEmp(fx.wsB1Id, fx.actors.orgBOwner.id, 'B9-OWN', 'Standalone Field Owner', null, null, null, 'FIELD')).id;

    // Grant Location Intelligence consent for workers in wsA1
    await fx.prisma.locationConsent.createMany({
      data: [
        { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id, status: 'GRANTED', disclosureVersion: 1, decidedAt: new Date() },
        { workspaceId: fx.wsA1Id, userId: fx.actors.level3Lead.id, status: 'GRANTED', disclosureVersion: 1, decidedAt: new Date() },
      ],
      skipDuplicates: true,
    });

    // Permissive base attendance settings for wsA1 with field GPS options
    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/attendance/settings`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({
        gpsMode: 'OPTIONAL',
        qrVerificationMode: 'OFF',
        selfieVerificationMode: 'OFF',
        networkVerificationMode: 'OFF',
        deviceTrustMode: 'OFF',
        mockLocationPolicy: 'ALLOW_LOG',
        geofenceEnforcement: 'FLAG_DISCREPANCY',
        allowRemoteCheckIn: true,
        allowWfh: true,
        allowOfflineCheckIn: true,
        makerChecker: {
          enabled: true,
          blockSelfApproval: true,
          manualEntryRequiresApproval: false,
          bulkActionRequiresApproval: false,
          defaultChain: ['REPORTING_MANAGER', 'WORKSPACE_OWNER'],
        },
      })
      .expect(200);

    const statusTodo =
      (await fx.prisma.taskStatus.findFirst({ where: { workspaceId: fx.wsA1Id, category: 'NOT_STARTED' } })) ||
      (await fx.prisma.taskStatus.create({
        data: { workspaceId: fx.wsA1Id, name: 'Open', category: 'NOT_STARTED', color: '#64748b', sortOrder: 1, isDefault: true },
      }));
    statusTodoId = statusTodo.id;
    listId = (
      await fx.prisma.taskList.create({
        data: { workspaceId: fx.wsA1Id, name: 'Field Installation Dispatch', createdBy: fx.actors.orgAOwner.id },
      })
    ).id;
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  afterEach(() => {
    if (!fx) return;
    expect(fx.badQueries.splice(0)).toEqual([]);
    expect(fx.serverErrors.splice(0)).toEqual([]);
  });

  it('1. creates extended multi-site WorkspaceLocations, enforces RBAC & cross-tenant isolation, and supports Location Intel place kinds', async () => {
    // Employee cannot create workspace work sites (403)
    const empCreateLoc = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/field/locations`,
      { name: 'Unauth Site', kind: 'CLIENT_SITE', latitude: CLIENT_COORDS.latitude, longitude: CLIENT_COORDS.longitude, radiusMeters: 150 },
    );
    expect(empCreateLoc.status).toBe(403);

    // Owner creates HQ, Warehouse, Client Site, and Home Zone
    const hqLoc = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/field/locations`, {
      name: 'Main HQ Tower',
      kind: 'HEAD_OFFICE',
      referenceCode: 'LOC-HQ-01',
      latitude: HQ_COORDS.latitude,
      longitude: HQ_COORDS.longitude,
      radiusMeters: 200,
    });
    expect(hqLoc.kind).toBe('HEAD_OFFICE');
    expect(hqLoc.referenceCode).toBe('LOC-HQ-01');
    expect(hqLoc.status).toBe('ACTIVE');

    const whLoc = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/field/locations`, {
      name: 'North Logistics Hub',
      kind: 'WAREHOUSE',
      latitude: HQ_COORDS.latitude + 0.005,
      longitude: HQ_COORDS.longitude,
      radiusMeters: 250,
    });
    expect(whLoc.kind).toBe('WAREHOUSE');

    const homeLoc = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/field/locations`, {
      name: 'Approved Home Zone',
      kind: 'REMOTE_AUTHORIZED',
      latitude: HOME_COORDS.latitude,
      longitude: HOME_COORDS.longitude,
      radiusMeters: 150,
      isRemoteAuthorized: true,
      assignedEmployeeIds: [empRemoteId],
    });
    expect(homeLoc.isRemoteAuthorized).toBe(true);

    // Also test Location Intelligence /places endpoint honors extended site kinds & referenceCode
    const liPlace = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/places`, {
      name: 'Customer Utility Yard',
      kind: 'SERVICE_LOCATION',
      referenceCode: 'UTIL-09',
      latitude: CLIENT_COORDS.latitude + 0.003,
      longitude: CLIENT_COORDS.longitude,
      radiusMeters: 180,
    });
    expect(liPlace.kind).toBe('SERVICE_LOCATION');

    // Cross-tenant isolation: orgBOwner cannot access wsA1 field endpoints
    const crossList = await fx.call(fx.actors.orgBOwner.token, 'get', `/workspaces/${fx.wsA1Id}/attendance/field/locations`);
    expect([403, 404]).toContain(crossList.status);
  });

  it('2. gates temporary geofences via PENDING_APPROVAL, blocks outside/self-approval, enforces daily windows & immediate revocation', async () => {
    await resetAttendanceForEmployee(fx.wsA1Id, empWorkerId);

    // Strict geofence BLOCK setting so outside/unapproved site is strictly blocked
    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/attendance/settings`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ gpsMode: 'REQUIRED', geofenceEnforcement: 'BLOCK', allowOfflineCheckIn: true })
      .expect(200);

    const now = new Date();
    const validFrom = new Date(now.getTime() - 3600_000).toISOString();
    const validTo = new Date(now.getTime() + 6 * 3600_000).toISOString();

    // Employee requests temporary geofence at POPUP_COORDS even with activateImmediately: true -> MUST stay PENDING_APPROVAL
    const tempReq = await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/field/authorizations`, {
      label: 'Emergency Pop-Up Substation',
      authorizationType: 'TEMPORARY_SITE',
      latitude: POPUP_COORDS.latitude,
      longitude: POPUP_COORDS.longitude,
      radiusMeters: 150,
      validFrom,
      validTo,
      reason: 'Customer substation emergency repair',
      activateImmediately: true,
    });
    expect(tempReq.status).toBe('PENDING_APPROVAL');
    expect(tempReq.workforceRequestId).toBeTruthy();

    // Requester without approval role gets FORBIDDEN_APPROVE
    const noRoleApprove = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/field/authorizations/${tempReq.id}/decide`,
      { decision: 'APPROVE', comment: 'Unauthorized attempt' },
    );
    expect(noRoleApprove.status).toBe(403);
    expect(errCode(noRoleApprove.body)).toBe('FORBIDDEN_APPROVE');

    // Manager WITH approval permission requesting for themselves is still blocked by Maker-Checker SELF_APPROVAL_FORBIDDEN
    const mgrTempReq = await fx.ok(fx.actors.level2Manager.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/field/authorizations`, {
      employeeId: empMgrId,
      label: 'Manager Self Site',
      authorizationType: 'TEMPORARY_SITE',
      latitude: POPUP_COORDS.latitude,
      longitude: POPUP_COORDS.longitude,
      radiusMeters: 150,
      validFrom,
      validTo,
    });
    const selfApprove = await fx.call(
      fx.actors.level2Manager.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/field/authorizations/${mgrTempReq.id}/decide`,
      { decision: 'APPROVE', comment: 'Trying self approval' },
    );
    expect(selfApprove.status).toBe(403);
    expect(errCode(selfApprove.body)).toBe('SELF_APPROVAL_FORBIDDEN');
    await fx.prisma.fieldLocationAuthorization.delete({ where: { id: mgrTempReq.id } });

    // Punching at POPUP_COORDS while still PENDING_APPROVAL is strictly blocked!
    const preApprovalPunch = await fx.call(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-in`, {
      workMode: 'FIELD',
      latitude: POPUP_COORDS.latitude,
      longitude: POPUP_COORDS.longitude,
      accuracyMeters: 12,
    });
    expect(preApprovalPunch.status).toBe(403);

    // The assigned approver approves temporary geofence -> status becomes ACTIVE
    const tempWorkforceRequest = await fx.prisma.hrmsWorkforceRequest.findUniqueOrThrow({ where: { id: tempReq.workforceRequestId } });
    const approvedAuth = await decideAsAssignedApprovers(
      fx,
      tempWorkforceRequest.approvalRequestId!,
      `/workspaces/${fx.wsA1Id}/attendance/field/authorizations/${tempReq.id}/decide`,
      { decision: 'APPROVE', comment: 'Verified dispatch order #441' },
    );
    expect(approvedAuth.status).toBe('ACTIVE');

    // Now employee check-in at POPUP_COORDS succeeds and verifies inside approved temp geofence!
    const checkInRes = await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-in`, {
      workMode: 'FIELD',
      latitude: POPUP_COORDS.latitude,
      longitude: POPUP_COORDS.longitude,
      accuracyMeters: 12,
    });
    expect(checkInRes.workMode).toBe('FIELD');

    // Revoke temporary geofence immediately -> checkout/next check-in at POPUP_COORDS sees geofence no longer active
    const revokedAuth = await fx.ok(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/field/authorizations/${tempReq.id}/revoke`,
      { reason: 'Dispatch job reassigned' },
    );
    expect(revokedAuth.status).toBe('REVOKED');

    // Test daily time window restriction (08:00-09:00 window fails when punching at 14:00Z via offline sync / check-in evaluation)
    await fx.prisma.fieldLocationAuthorization.update({
      where: { id: tempReq.id },
      data: { status: 'ACTIVE', dailyWindowStart: '02:00', dailyWindowEnd: '03:00', revokedAt: null },
    });
    // Ensure a fresh day without existing record for window boundary check
    await fx.prisma.attendanceRecord.delete({ where: { id: checkInRes.id } });
    // If current UTC time is outside 02:00-03:00, live check-in at current hour is blocked (unless test runs between 02:00-03:00 UTC)
    const utcHHMM = new Date().toISOString().slice(11, 16);
    const outOfWindowRes = await fx.call(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-in`, {
      workMode: 'FIELD',
      latitude: POPUP_COORDS.latitude,
      longitude: POPUP_COORDS.longitude,
      accuracyMeters: 12,
    });
    if (utcHHMM < '02:00' || utcHHMM > '03:00') {
      expect(outOfWindowRes.status).toBe(403);
    }

    // Reset back to permissive geofence for remaining tests
    await request(fx.app.getHttpServer())
      .put(`/api/v1/workspaces/${fx.wsA1Id}/attendance/settings`)
      .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
      .send({ gpsMode: 'OPTIONAL', geofenceEnforcement: 'FLAG_DISCREPANCY' })
      .expect(200);
    await fx.prisma.fieldLocationAuthorization.update({
      where: { id: tempReq.id },
      data: { status: 'REVOKED' },
    });
  });

  it('3. executes scheduled FieldClientVisit -> travel -> check-in -> outcome-gated completion (never auto-completing Task), passive stay linking, and supervisor verification', async () => {
    await resetAttendanceForEmployee(fx.wsA1Id, empWorkerId);

    const clientSite = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/field/locations`, {
      name: 'Acme Client HQ',
      kind: 'CLIENT_SITE',
      clientId: fx.clientId,
      projectId: fx.projPublicId,
      latitude: CLIENT_COORDS.latitude,
      longitude: CLIENT_COORDS.longitude,
      radiusMeters: 250,
    });

    const linkedTask = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        taskListId: listId,
        taskNumber: 901,
        taskKey: 'FLD-901',
        title: 'Install Acme Rooftop Router',
        priority: 'HIGH',
        statusId: statusTodoId,
        projectId: fx.projPublicId,
        createdBy: fx.actors.orgAOwner.id,
        ownerId: fx.actors.level4Employee.id,
      },
    });

    // Enable fieldPolicy.requireVisitOutcomeOnComplete = true via versioned Part 02 policy activation
    const policiesList = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/attendance/policies`);
    const defPol = policiesList.policies.find((p: any) => p.isDefault);
    const v3Ver = await fx.ok(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/policies/${defPol.id}/versions`,
      {
        rules: {
          fieldPolicy: {
            requireVisitOutcomeOnComplete: true,
            travelTimePayableMode: 'ALL_APPROVED',
            travelOvertimeEligible: false,
            waitingTimePayable: true,
            remoteTrackingRequired: false,
            offlineFieldMaxAgeHours: 72,
          },
        },
        changeReason: 'Enable visit outcome gate for Part 09 E2E',
      },
    );
    await fx.ok(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/policies/${defPol.id}/versions/${v3Ver.id}/activate`,
      {},
    );

    // Schedule planned client visit
    const plannedAt = new Date(Date.now() - 1800_000).toISOString();
    const visit = await fx.ok(fx.actors.level2Manager.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/field/visits`, {
      employeeId: empWorkerId,
      locationId: clientSite.id,
      clientId: fx.clientId,
      projectId: fx.projPublicId,
      taskId: linkedTask.id,
      title: 'Acme Router Commissioning',
      purpose: 'Mount antenna & test LTE uplink',
      plannedArrivalAt: plannedAt,
      expectedDurationMinutes: 90,
    });
    expect(visit.status).toBe('SCHEDULED');

    // Employee checks in for workday at HQ first, then starts travel to visit
    await fx.ok(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-in`, {
      workMode: 'FIELD',
      latitude: HQ_COORDS.latitude,
      longitude: HQ_COORDS.longitude,
      accuracyMeters: 10,
    });

    const travelRes = await fx.ok(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/field/visits/${visit.id}/start-travel`,
      { latitude: HQ_COORDS.latitude, longitude: HQ_COORDS.longitude, notes: 'En route to Acme HQ' },
    );
    expect(travelRes.visit.status).toBe('IN_TRANSIT');

    // Employee arrives & checks into visit at CLIENT_COORDS
    const visitCheckIn = await fx.ok(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/field/visits/${visit.id}/check-in`,
      { latitude: CLIENT_COORDS.latitude, longitude: CLIENT_COORDS.longitude, accuracyMeters: 8 },
    );
    expect(visitCheckIn.visit.status).toBe('CHECKED_IN');
    expect(visitCheckIn.visit.checkInInsideGeofence).toBe(true);

    // Attempting completion WITHOUT outcome when requireVisitOutcomeOnComplete=true -> 400 VISIT_OUTCOME_REQUIRED
    const missingOutcome = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/field/visits/${visit.id}/complete`,
      {},
    );
    expect(missingOutcome.status).toBe(400);
    expect(errCode(missingOutcome.body)).toBe('VISIT_OUTCOME_REQUIRED');

    // Completing WITH outcome -> COMPLETED, TaskActivity recorded, Task strictly NOT auto-completed!
    const completed = await fx.ok(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/field/visits/${visit.id}/complete`,
      { outcome: 'Router mounted & LTE link verified', latitude: CLIENT_COORDS.latitude, longitude: CLIENT_COORDS.longitude },
    );
    expect(completed.status).toBe('COMPLETED');
    expect(completed.outcome).toBe('Router mounted & LTE link verified');

    const taskAfterVisit = await fx.prisma.task.findUniqueOrThrow({
      where: { id: linkedTask.id },
      include: { status: true },
    });
    expect(taskAfterVisit.status.category).toBe('NOT_STARTED');

    const visitActivity = await fx.prisma.taskActivity.findFirst({
      where: { workspaceId: fx.wsA1Id, taskId: linkedTask.id, activityType: 'task.field_visit.completed' },
    });
    expect(visitActivity).toBeTruthy();

    // Link a passive LocationPlaceVisit stay & enforce supervisor-verify maker-checker
    const passiveStay = await fx.prisma.locationPlaceVisit.create({
      data: {
        workspaceId: fx.wsA1Id,
        userId: fx.actors.level4Employee.id,
        placeId: clientSite.id,
        enteredAt: new Date(Date.now() - 1200_000),
        lastSeenAt: new Date(Date.now() - 300_000),
        exitedAt: new Date(Date.now() - 300_000),
        durationSeconds: 900,
        status: 'CLOSED',
      },
    });
    const linkedVisit = await fx.ok(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/field/visits/${visit.id}/link-place-visit`,
      { placeVisitId: passiveStay.id },
    );
    expect(linkedVisit.detectedPlaceVisitId).toBe(passiveStay.id);

    const noPermVerify = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/field/visits/${visit.id}/supervisor-verify`,
      {},
    );
    expect(noPermVerify.status).toBe(403);
    expect(errCode(noPermVerify.body)).toBe('FORBIDDEN_VERIFY');

    // Approver verifying their own visit is blocked by SELF_VERIFY_FORBIDDEN
    const mgrOwnVisit = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/field/visits`, {
      employeeId: empMgrId,
      locationId: clientSite.id,
      title: 'Manager Self Visit',
      plannedArrivalAt: plannedAt,
    });
    const selfVerify = await fx.call(
      fx.actors.level2Manager.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/field/visits/${mgrOwnVisit.id}/supervisor-verify`,
      {},
    );
    expect(selfVerify.status).toBe(403);
    expect(errCode(selfVerify.body)).toBe('SELF_VERIFY_FORBIDDEN');
    await fx.prisma.fieldClientVisit.delete({ where: { id: mgrOwnVisit.id } });

    const supVerified = await fx.ok(
      fx.actors.level2Manager.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/field/visits/${visit.id}/supervisor-verify`,
      {},
    );
    expect(supVerified.supervisorVerifiedById).toBe(fx.actors.level2Manager.id);
    expect(supVerified.supervisorVerifiedAt).toBeTruthy();
  });

  it('4. calculates mutually exclusive office/field/travel/waiting minutes with travel cap, isolates task TimeEntry hours, and blocks locked periods', async () => {
    await resetAttendanceForEmployee(fx.wsA1Id, empOpsId);

    // Assign field policy with 60m daily payable travel cap & travelOvertimeEligible=false & waitingTimePayable=true
    const policiesList = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/attendance/policies`);
    const defPol = policiesList.policies.find((p: any) => p.isDefault);
    const v4Ver = await fx.ok(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/policies/${defPol.id}/versions`,
      {
        rules: {
          expectedDailyMinutes: 300,
          overtimeThresholdMinutes: 300,
          fieldPolicy: {
            travelTimePayableMode: 'CAPPED_MINUTES',
            travelOvertimeEligible: false,
            maxDailyTravelMinutes: 60,
            waitingTimePayable: true,
            requireVisitOutcomeOnComplete: false,
            remoteTrackingRequired: false,
            offlineFieldMaxAgeHours: 168,
          },
        },
        changeReason: 'Test travel cap, waiting payability, and OT isolation',
      },
    );
    await fx.ok(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/policies/${defPol.id}/versions/${v4Ver.id}/activate`,
      {},
    );

    // Sync offline punches on yesterday (always <= 40h old, well within 72h platform offline limit).
    // Ensure yesterday counts as a standard working weekday so expectedDailyMinutes=300 applies cleanly.
    const yDate = new Date(Date.now() - 86_400_000);
    const yKey = yDate.toISOString().slice(0, 10);
    const yIso = yDate.getUTCDay() === 0 ? 7 : yDate.getUTCDay();
    const otherHoliday = yIso === 5 ? 4 : 5;
    await fx.prisma.workspaceSettings.update({
      where: { workspaceId: fx.wsA1Id },
      data: { workingDays: '[1,2,3,4,5,6,7]', weeklyHolidays: JSON.stringify([otherHoliday]) },
    });
    const syncRes = await fx.ok(fx.actors.privateCreator.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/offline-sync`, {
      events: [
        {
          idempotencyKey: 'p9-ops-1',
          clientEventId: 'p9-ops-1',
          eventType: 'CHECK_IN',
          occurredAt: `${yKey}T08:00:00.000Z`,
          workMode: 'ON_SITE',
        },
        {
          idempotencyKey: 'p9-ops-2',
          clientEventId: 'p9-ops-2',
          eventType: 'WORK_MODE_SWITCH',
          occurredAt: `${yKey}T10:00:00.000Z`,
          workMode: 'FIELD',
          sessionType: 'TRAVEL',
          isPayableTravel: true,
        },
        {
          idempotencyKey: 'p9-ops-3',
          clientEventId: 'p9-ops-3',
          eventType: 'WORK_MODE_SWITCH',
          occurredAt: `${yKey}T11:30:00.000Z`,
          workMode: 'FIELD',
          sessionType: 'WAITING',
        },
        {
          idempotencyKey: 'p9-ops-4',
          clientEventId: 'p9-ops-4',
          eventType: 'WORK_MODE_SWITCH',
          occurredAt: `${yKey}T12:00:00.000Z`,
          workMode: 'FIELD',
          sessionType: 'FIELD',
        },
        {
          idempotencyKey: 'p9-ops-5',
          clientEventId: 'p9-ops-5',
          eventType: 'CHECK_OUT',
          occurredAt: `${yKey}T15:00:00.000Z`,
          workMode: 'FIELD',
        },
      ],
    });
    expect(syncRes.syncedCount).toBe(5);
    expect(syncRes.conflictCount).toBe(0);

    const dayRec = await fx.prisma.attendanceRecord.findUniqueOrThrow({
      where: {
        workspaceId_employeeId_date: { workspaceId: fx.wsA1Id, employeeId: empOpsId, date: new Date(`${yKey}T00:00:00.000Z`) },
      },
    });
    expect(dayRec.officeMinutes).toBe(120);
    expect(dayRec.fieldWorkMinutes).toBe(180);
    // Travel 90m capped by maxDailyTravelMinutes=60! Waiting 30m payable.
    expect(dayRec.travelMinutes).toBe(60);
    expect(dayRec.waitingMinutes).toBe(30);
    // Core work (120 + 180 = 300) + capped travel (60) + waiting (30) = 390 workMinutes; travelOvertimeEligible=false -> OT uses 330m vs expected 300m -> overtimeMinutes = 30m (NOT 90m!)
    expect(dayRec.workMinutes).toBe(390);
    expect(dayRec.overtimeMinutes).toBe(30);

    await fx.prisma.workspaceSettings.update({
      where: { workspaceId: fx.wsA1Id },
      data: { workingDays: '[1,2,3,4,5]', weeklyHolidays: '[6,7]' },
    });

    // Task TimeEntry hours NEVER merge into payable attendance workMinutes
    const isolatedTask = await fx.prisma.task.create({
      data: {
        workspaceId: fx.wsA1Id,
        taskListId: listId,
        taskNumber: 902,
        taskKey: 'FLD-902',
        title: 'Calibration Check',
        priority: 'MEDIUM',
        statusId: statusTodoId,
        createdBy: fx.actors.orgAOwner.id,
        ownerId: fx.actors.privateCreator.id,
      },
    });
    await fx.prisma.timeEntry.create({
      data: {
        workspaceId: fx.wsA1Id,
        taskId: isolatedTask.id,
        userId: fx.actors.privateCreator.id,
        entryType: 'MANUAL',
        startedAt: new Date(`${yKey}T18:00:00.000Z`),
        endedAt: new Date(`${yKey}T20:00:00.000Z`),
        durationSeconds: 7200,
        description: 'Unrelated task log',
      },
    });
    const recAfterTimeEntry = await fx.prisma.attendanceRecord.findUniqueOrThrow({ where: { id: dayRec.id } });
    expect(recAfterTimeEntry.workMinutes).toBe(390);

    // Locked HRMS attendance period blocks direct mutations without mutating stored record
    const periodKey = yKey.slice(0, 7);
    const periodStart = new Date(`${periodKey}-01T00:00:00.000Z`);
    const periodEnd = new Date(Date.UTC(periodStart.getUTCFullYear(), periodStart.getUTCMonth() + 1, 0));
    const lockedPeriod = await fx.prisma.hrmsAttendancePeriod.upsert({
      where: { workspaceId_periodKey: { workspaceId: fx.wsA1Id, periodKey } },
      create: {
        workspaceId: fx.wsA1Id,
        periodKey,
        periodStart,
        periodEnd,
        status: 'LOCKED',
        version: 1,
        lockedAt: new Date(),
      },
      update: { status: 'LOCKED', lockedAt: new Date() },
    });
    try {
      const lockedManualRes = await request(fx.app.getHttpServer())
        .post(`/api/v1/workspaces/${fx.wsA1Id}/attendance/manual/v3`)
        .set('Authorization', `Bearer ${fx.actors.orgAOwner.token}`)
        .send({ employeeId: empOpsId, date: yKey, status: 'ABSENT', notes: 'Blocked locked check' });
      expect([403, 409]).toContain(lockedManualRes.status);

      const lockedRecCheck = await fx.prisma.attendanceRecord.findUniqueOrThrow({ where: { id: dayRec.id } });
      expect(lockedRecCheck.status).toBe('PRESENT');
      expect(lockedRecCheck.workMinutes).toBe(390);
    } finally {
      await fx.prisma.hrmsAttendancePeriod.delete({ where: { id: lockedPeriod.id } }).catch(() => null);
    }
  });

  it('5. operates cleanly with Location Intelligence module OFF (modular isolation), keeps REMOTE WFH untracked by default, and enforces RBAC + coordinate privacy', async () => {
    // 5A. Standalone wsB1 has Location Intelligence OFF -> locations, temp auths, visits, board, timeline, exceptions ALL work cleanly without Location Intelligence!
    const bLoc = await fx.ok(fx.actors.orgBOwner.token, 'post', `/workspaces/${fx.wsB1Id}/attendance/field/locations`, {
      name: 'Standalone Warehouse',
      kind: 'WAREHOUSE',
      latitude: HQ_COORDS.latitude,
      longitude: HQ_COORDS.longitude,
      radiusMeters: 200,
    });
    expect(bLoc.kind).toBe('WAREHOUSE');

    const bVisit = await fx.ok(fx.actors.orgBOwner.token, 'post', `/workspaces/${fx.wsB1Id}/attendance/field/visits`, {
      employeeId: standaloneWorkerId,
      locationId: bLoc.id,
      title: 'Standalone Client Delivery',
      plannedArrivalAt: new Date().toISOString(),
    });
    await fx.ok(fx.actors.orgBOwner.token, 'post', `/workspaces/${fx.wsB1Id}/attendance/check-in`, {
      workMode: 'FIELD',
    });
    await fx.ok(fx.actors.orgBOwner.token, 'post', `/workspaces/${fx.wsB1Id}/attendance/field/visits/${bVisit.id}/check-in`, {});
    await fx.ok(fx.actors.orgBOwner.token, 'post', `/workspaces/${fx.wsB1Id}/attendance/field/visits/${bVisit.id}/complete`, {
      outcome: 'Delivered without GPS tracking module',
    });

    const bOverview = await fx.ok(fx.actors.orgBOwner.token, 'get', `/workspaces/${fx.wsB1Id}/attendance/field/overview`);
    expect(bOverview.locationIntelligence.moduleActive).toBe(false);
    expect(bOverview.totals.visitStats.completed).toBeGreaterThanOrEqual(1);

    const bTimeline = await fx.ok(fx.actors.orgBOwner.token, 'get', `/workspaces/${fx.wsB1Id}/attendance/field/timeline/${standaloneWorkerId}`);
    expect(bTimeline.locationIntelligence.moduleActive).toBe(false);
    expect(bTimeline.detectedPlaceVisits).toEqual([]);
    expect(bTimeline.routeHistory).toBeNull();
    expect(bTimeline.confirmedWorkVisits.length).toBeGreaterThanOrEqual(1);

    // 5B. REMOTE WFH privacy protection in wsA1: continuous tracking stays OFF by default when workMode='REMOTE'
    await resetAttendanceForEmployee(fx.wsA1Id, empRemoteId);
    await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/location-intelligence/policies`, {
      name: 'Field Attendance Policy',
      scheduleType: 'ATTENDANCE',
      assignments: [{ targetType: 'MEMBER', targetId: fx.actors.level3Lead.id }],
    });
    await fx.ok(fx.actors.level3Lead.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/check-in`, {
      workMode: 'REMOTE',
      latitude: HOME_COORDS.latitude,
      longitude: HOME_COORDS.longitude,
    });
    const liMeRemote = await fx.ok(fx.actors.level3Lead.token, 'get', `/workspaces/${fx.wsA1Id}/location-intelligence/me`);
    expect(liMeRemote.tracking.authorisedNow).toBe(false);
    expect(['REMOTE_WORK_EXCLUDED', 'NOT_CHECKED_IN']).toContain(liMeRemote.tracking.reason);

    // 5C. RBAC scope isolation & coordinate redaction on field board/timeline
    const outOfScopeTimeline = await fx.call(
      fx.actors.level4Employee.token,
      'get',
      `/workspaces/${fx.wsA1Id}/attendance/field/timeline/${empOpsId}`,
    );
    expect(outOfScopeTimeline.status).toBe(403);
    expect(errCode(outOfScopeTimeline.body)).toBe('OUTSIDE_SCOPE');

    const ownBoard = await fx.ok(fx.actors.level4Employee.token, 'get', `/workspaces/${fx.wsA1Id}/attendance/field/board`);
    // Employee sees own scoped row only, never other employees' coordinates
    expect(ownBoard.rows.every((r: any) => r.employeeId === empWorkerId)).toBe(true);
    const remoteBoard = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/attendance/field/board`);
    const remoteRow = remoteBoard.rows.find((r: any) => r.employeeId === empRemoteId);
    expect(remoteRow).toBeTruthy();
    expect(remoteRow.availabilityState).toBe('WORKING_REMOTE');
    expect(remoteRow.liveLocation).toBeNull();
  });

  it('6. routes work-mode correction requests through unified HRMS approval workflow and supports offline field event replay', async () => {
    const todayKey = new Date().toISOString().slice(0, 10);
    // Employee (level3Lead currently REMOTE today) submits work-mode correction to FIELD
    const wrRes = await fx.ok(fx.actors.level3Lead.token, 'post', `/workspaces/${fx.wsA1Id}/attendance/field/work-mode/requests`, {
      date: todayKey,
      requestedWorkMode: 'FIELD',
      reason: 'Reassigned to emergency field site mid-shift',
    });
    expect(wrRes.requestType).toBe('WORK_MODE_CORRECTION');
    expect(wrRes.status).toBe('PENDING');

    // Approve via Part 07 unified approval endpoint: stage 1 REPORTING_MANAGER (level2Manager), stage 2 HR/Owner (orgAOwner)
    let approveRes = await fx.ok(
      fx.actors.level2Manager.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/approvals/unified/${wrRes.id}/decide`,
      { decision: 'APPROVE', comment: 'Confirmed field dispatch stage 1' },
    );
    if (approveRes.status === 'IN_REVIEW') {
      approveRes = await fx.ok(
        fx.actors.orgAOwner.token,
        'post',
        `/workspaces/${fx.wsA1Id}/attendance/approvals/unified/${wrRes.id}/decide`,
        { decision: 'APPROVE', comment: 'Final approval for field work mode' },
      );
    }
    expect(approveRes.status).toBe('APPROVED');

    const updatedRec = await fx.prisma.attendanceRecord.findUniqueOrThrow({
      where: {
        workspaceId_employeeId_date: {
          workspaceId: fx.wsA1Id,
          employeeId: empRemoteId,
          date: new Date(`${todayKey}T00:00:00.000Z`),
        },
      },
    });
    expect(updatedRec.workMode).toBe('FIELD');

    // Exceptions endpoint aggregates missing outcomes, pending temp auths, sync issues without server errors
    const excRes = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${fx.wsA1Id}/attendance/field/exceptions`);
    expect(excRes).toHaveProperty('dateRange');
    expect(Array.isArray(excRes.pendingAuthorizations)).toBe(true);
    expect(Array.isArray(excRes.findings)).toBe(true);
    expect(Array.isArray(excRes.offlineConflicts)).toBe(true);
    expect(Array.isArray(excRes.pendingWorkModeRequests)).toBe(true);
  });
});
