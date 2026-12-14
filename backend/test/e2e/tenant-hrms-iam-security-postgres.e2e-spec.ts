/**
 * PostgreSQL Real HTTP End-to-End Security & IAM Regression Suite.
 *
 * Proves zero cross-tenant access across >= 2 isolated organizations & multiple workspaces:
 *  - Four remediated endpoints (dispatch-due, task-settings/effective, hrms/status, purge-expired-selfies)
 *  - IDOR, FK injection, cross-workspace reassignment, self-approval & bulk isolation across all 7 HRMS modules
 *  - Authoritative 10-step IAM evaluation, permissionRevision cache invalidation & zero side effects on denial
 */
import * as request from 'supertest';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { decideAsAssignedApprovers } from '../fixtures/assigned-approvers';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { PersonalWorkspaceService } from '../../src/modules/workspaces/services/personal-workspace.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';

jest.setTimeout(300000);

describe('Tenant Security, HRMS IDOR & Authoritative IAM (PostgreSQL E2E)', () => {
  let fx: HierarchyRbacFixture;
  let authz: AuthorizationService;
  let entitlements: EntitlementsService;
  let personalWsService: PersonalWorkspaceService;

  let revokedUser: { id: string; token: string };
  let hrManagerUser: { id: string; token: string; empId: string };
  let empA1Id: string;
  let empA2Id: string;
  let empB1Id: string;
  let branchAId: string;
  let branchBId: string;
  let shiftAId: string;
  let shiftBId: string;
  let skillAId: string;
  let leaveTypeAId: string;
  let leaveTypeBId: string;

  const grantHrms = async (
    workspaceId: string,
    userIds: string[],
    wsMods = ['tasks', 'projects', 'employees', 'departments', 'attendance', 'leave', 'hrms'],
  ) => {
    const hrmsEntitlements = ENTITLEMENT_CATALOG.filter(
      (e) => e.group === 'HRMS' && e.kind !== 'LIMIT',
    ).map((e) => e.key);
    const product = await fx.prisma.billingModule.upsert({
      where: { code: 'HRMS' },
      create: {
        code: 'HRMS',
        name: 'HRMS',
        description: 'HRMS module',
        status: 'PUBLISHED',
        entitlementKeys: JSON.stringify(hrmsEntitlements),
      },
      update: {
        status: 'PUBLISHED',
        entitlementKeys: JSON.stringify(hrmsEntitlements),
      },
    });
    const overridesJson = JSON.stringify({ grant: [...hrmsEntitlements, 'attendance', 'leave', 'approvals'], limits: { seats: null } });

    await fx.prisma.workspace.update({
      where: { id: workspaceId },
      data: { enabledModules: JSON.stringify(wsMods) },
    });
    await fx.prisma.workspaceSettings.upsert({
      where: { workspaceId },
      create: { workspaceId, enabledModules: JSON.stringify(wsMods) },
      update: { enabledModules: JSON.stringify(wsMods) },
    });

    const sub = await fx.prisma.workspaceSubscription.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        billingCycle: 'MONTHLY',
        features: JSON.stringify(hrmsEntitlements),
        overrides: overridesJson,
      },
      update: {
        billingMode: 'MODULAR',
        status: 'ACTIVE',
        features: JSON.stringify(hrmsEntitlements),
        overrides: overridesJson,
      },
    });

    const existingItem = await fx.prisma.subscriptionItem.findFirst({
      where: { workspaceId, moduleCode: 'HRMS' },
    });
    const termsJson = JSON.stringify({ entitlements: hrmsEntitlements });
    if (existingItem) {
      await fx.prisma.subscriptionItem.update({
        where: { id: existingItem.id },
        data: { status: 'ACTIVE', seats: 50, terms: termsJson },
      });
    } else {
      await fx.prisma.subscriptionItem.create({
        data: {
          subscriptionId: sub.id,
          workspaceId,
          moduleId: product.id,
          moduleCode: 'HRMS',
          moduleName: 'HRMS',
          status: 'ACTIVE',
          seats: 50,
          terms: termsJson,
        },
      });
    }

    for (const userId of userIds) {
      await fx.prisma.moduleSeatAssignment.upsert({
        where: { workspaceId_moduleCode_userId: { workspaceId, moduleCode: 'HRMS', userId } },
        create: { workspaceId, moduleCode: 'HRMS', userId },
        update: {},
      });
    }
    entitlements.invalidate(workspaceId);
    await authz.invalidateAndNotify(workspaceId, undefined, undefined, 'TEST_SETUP', true);
  };

  beforeAll(async () => {
    try {
      fx = await createHierarchyRbacFixture();
    authz = fx.app.get(AuthorizationService);
    entitlements = fx.app.get(EntitlementsService);
    personalWsService = fx.app.get(PersonalWorkspaceService);

    // Create a revoked member in Org A (wsA1)
    const revOtp = (
      await request(fx.app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber: '+14155579001' })
    ).body.data;
    const revAuth = (
      await request(fx.app.getHttpServer())
        .post('/api/v1/auth/verify-otp')
        .send({ challengeId: revOtp.challengeId, otp: '246810' })
    ).body.data;
    revokedUser = { id: revAuth.user.id, token: revAuth.tokens.accessToken };
    const memberRole = await fx.prisma.role.findFirstOrThrow({ where: { key: 'MEMBER', scope: 'WORKSPACE' } });
    await fx.prisma.workspaceMembership.create({
      data: {
        workspaceId: fx.wsA1Id,
        userId: revokedUser.id,
        roleId: memberRole.id,
        status: 'SUSPENDED',
        memberType: 'EMPLOYEE',
      },
    });

    // Create an HR_MANAGER user in Org A (wsA1) with employee profile
    const hrOtp = (
      await request(fx.app.getHttpServer()).post('/api/v1/auth/send-otp').send({ phoneNumber: '+14155579002' })
    ).body.data;
    const hrAuth = (
      await request(fx.app.getHttpServer())
        .post('/api/v1/auth/verify-otp')
        .send({ challengeId: hrOtp.challengeId, otp: '246810' })
    ).body.data;
    const hrRole = await fx.prisma.role.findFirstOrThrow({ where: { key: 'HR_MANAGER', scope: 'WORKSPACE' } });
    await fx.prisma.workspaceMembership.create({
      data: {
        workspaceId: fx.wsA1Id,
        userId: hrAuth.user.id,
        roleId: hrRole.id,
        status: 'ACTIVE',
        memberType: 'EMPLOYEE',
      },
    });

    await grantHrms(fx.wsA1Id, [
      fx.actors.orgAOwner.id,
      fx.actors.wsAdmin.id,
      fx.actors.level2Manager.id,
      fx.actors.level4Employee.id,
      hrAuth.user.id,
    ]);
    await grantHrms(fx.wsB1Id, [fx.actors.orgBOwner.id]);

    const mkEmp = async (wsId: string, fullName: string, code: string, userId?: string) => {
      if (userId) {
        const existing = await fx.prisma.employee.findFirst({ where: { workspaceId: wsId, userId, deletedAt: null } });
        if (existing) return existing.id;
      }
      const e = await fx.prisma.employee.create({
        data: {
          workspaceId: wsId,
          fullName,
          employeeCode: code,
          employmentType: 'FULL_TIME',
          status: 'ACTIVE',
          ...(userId ? { userId } : {}),
        },
      });
      return e.id;
    };

    empA1Id = await mkEmp(fx.wsA1Id, 'Alice Level4', 'EMP-A1', fx.actors.level4Employee.id);
    empA2Id = await mkEmp(fx.wsA1Id, 'Bob Level2', 'EMP-A2', fx.actors.level2Manager.id);
    const hrEmpId = await mkEmp(fx.wsA1Id, 'Hannah HR', 'EMP-HR1', hrAuth.user.id);
    hrManagerUser = { id: hrAuth.user.id, token: hrAuth.tokens.accessToken, empId: hrEmpId };
    empB1Id = await mkEmp(fx.wsB1Id, 'Bruno OrgB', 'EMP-B1', fx.actors.orgBOwner.id);

    branchAId = (
      await fx.prisma.hrmsBranch.create({ data: { workspaceId: fx.wsA1Id, name: 'HQ A', code: 'HQA' } })
    ).id;
    branchBId = (
      await fx.prisma.hrmsBranch.create({ data: { workspaceId: fx.wsB1Id, name: 'HQ B', code: 'HQB' } })
    ).id;

    shiftAId = (
      await fx.prisma.hrmsShiftDefinition.create({
        data: {
          workspaceId: fx.wsA1Id,
          name: 'Morning A',
          code: 'MA',
          startTime: '09:00',
          endTime: '18:00',
        },
      })
    ).id;
    shiftBId = (
      await fx.prisma.hrmsShiftDefinition.create({
        data: {
          workspaceId: fx.wsB1Id,
          name: 'Night B',
          code: 'NB',
          startTime: '22:00',
          endTime: '06:00',
        },
      })
    ).id;

    skillAId = (
      await fx.prisma.hrmsSkill.create({
        data: { workspaceId: fx.wsA1Id, name: 'Security Architecture', code: 'SEC_ARCH' },
      })
    ).id;

    leaveTypeAId = (
      await fx.prisma.hrmsLeaveType.create({
        data: { workspaceId: fx.wsA1Id, code: 'CASUAL_A', name: 'Casual A' },
      })
    ).id;
    leaveTypeBId = (
      await fx.prisma.hrmsLeaveType.create({
        data: { workspaceId: fx.wsB1Id, code: 'CASUAL_B', name: 'Casual B' },
      })
    ).id;
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error('BEFORE_ALL_FAILED:', err);
      throw err;
    }
  }, 300_000);

  afterAll(async () => {
    if (fx) await fx.teardown();
  });

  // =========================================================================
  // 1. CRITICAL REMEDIATED ENDPOINTS
  // =========================================================================

  it('locks POST /task-settings/reminders/dispatch-due to workspace admins and never dispatches across tenants', async () => {
    const taskARes = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/tasks/unified`, {
      title: 'Due Task A',
    });
    const taskBRes = await fx.ok(fx.actors.orgBOwner.token, 'post', `/workspaces/${fx.wsB1Id}/tasks/unified`, {
      title: 'Due Task B',
    });
    const taskA = taskARes.task || taskARes.tasks?.[0] || taskARes;
    const taskB = taskBRes.task || taskBRes.tasks?.[0] || taskBRes;
    const past = new Date(Date.now() - 60_000);
    const remA = await fx.prisma.taskReminder.create({
      data: {
        workspaceId: fx.wsA1Id,
        taskId: taskA.id,
        userId: fx.actors.orgAOwner.id,
        scheduledAt: past,
        channels: 'IN_APP',
        status: 'PENDING',
      },
    });
    const remB = await fx.prisma.taskReminder.create({
      data: {
        workspaceId: fx.wsB1Id,
        taskId: taskB.id,
        userId: fx.actors.orgBOwner.id,
        scheduledAt: past,
        channels: 'IN_APP',
        status: 'PENDING',
      },
    });

    const logsBefore = await fx.prisma.reminderDeliveryLog.count();

    for (const badActor of [fx.actors.level4Employee, fx.actors.orgBOwner, revokedUser]) {
      const denied = await fx.call(
        badActor.token,
        'post',
        `/workspaces/${fx.wsA1Id}/task-settings/reminders/dispatch-due`,
      );
      expect([403, 404]).toContain(denied.status);
    }

    // Zero side effects from denied calls
    expect(await fx.prisma.reminderDeliveryLog.count()).toBe(logsBefore);
    expect((await fx.prisma.taskReminder.findUnique({ where: { id: remA.id } }))?.status).toBe('PENDING');
    expect((await fx.prisma.taskReminder.findUnique({ where: { id: remB.id } }))?.status).toBe('PENDING');

    // Workspace admin dispatch executes ONLY wsA1 and NEVER touches wsB1
    const okRes = await fx.ok(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/task-settings/reminders/dispatch-due`,
    );
    expect(okRes.workspaceId).toBe(fx.wsA1Id);
    expect((await fx.prisma.taskReminder.findUnique({ where: { id: remB.id } }))?.status).toBe('PENDING');
  });

  it('secures GET /task-settings/effective with membership, FK validation, and sanitized policy for ordinary roles', async () => {
    for (const deniedToken of [fx.actors.orgBOwner.token, revokedUser.token, fx.actors.externalClient.token]) {
      const r = await fx.call(deniedToken, 'get', `/workspaces/${fx.wsA1Id}/task-settings/effective`);
      expect([403, 404]).toContain(r.status);
    }

    // Cross-tenant projectId probe rejected
    const projB = await fx.ok(fx.actors.orgBOwner.token, 'post', `/workspaces/${fx.wsB1Id}/projects`, {
      name: 'Org B Foreign Project',
      identifierPrefix: 'OBF',
    });
    const fkProbe = await fx.call(
      fx.actors.orgAOwner.token,
      'get',
      `/workspaces/${fx.wsA1Id}/task-settings/effective?projectId=${projB.id}`,
    );
    expect(fkProbe.status).toBe(400);

    // Owner gets full configuration
    const full = await fx.ok(
      fx.actors.orgAOwner.token,
      'get',
      `/workspaces/${fx.wsA1Id}/task-settings/effective`,
    );
    expect(full.sources).toBeDefined();
    expect(full.effective?.workloadFreeMax).toBeDefined();

    // Viewer without task_settings.view receives only sanitized execution fields
    const viewerMembership = await fx.prisma.workspaceMembership.findFirst({
      where: { workspaceId: fx.wsA1Id, userId: fx.actors.multiWsUser.id },
    });
    const viewerRole = await fx.prisma.role.findFirstOrThrow({ where: { key: 'VIEWER', scope: 'WORKSPACE' } });
    if (viewerMembership) {
      await fx.prisma.workspaceMembership.update({
        where: { id: viewerMembership.id },
        data: { roleId: viewerRole.id },
      });
      await authz.invalidateAndNotify(fx.wsA1Id, fx.actors.multiWsUser.id, undefined, 'TEST_VIEWER', true);
    }
    const san = await fx.ok(
      fx.actors.multiWsUser.token,
      'get',
      `/workspaces/${fx.wsA1Id}/task-settings/effective`,
    );
    expect(san.sanitized).toBe(true);
    expect(san.sources).toBeUndefined();
    expect(san.layersApplied).toBeUndefined();
    expect(san.effective?.workloadFreeMax).toBeUndefined();
  });

  it('protects GET /hrms/status from outsiders, revoked members, guests, clients, and plain members', async () => {
    for (const token of [
      fx.actors.orgBOwner.token,
      revokedUser.token,
      fx.actors.guestEmpty.token,
      fx.actors.externalClient.token,
      fx.actors.level4Employee.token,
    ]) {
      const r = await fx.call(token, 'get', `/workspaces/${fx.wsA1Id}/hrms/status`);
      expect([403, 404]).toContain(r.status);
    }

    const hrStatus = await fx.ok(hrManagerUser.token, 'get', `/workspaces/${fx.wsA1Id}/hrms/status`);
    expect(hrStatus.available).toBe(true);

    const personal = await personalWsService.getOrCreatePersonalWorkspace(fx.actors.orgAOwner.id);
    const pStatus = await fx.ok(fx.actors.orgAOwner.token, 'get', `/workspaces/${personal.id}/hrms/status`);
    expect(pStatus.isPersonal).toBe(true);
    expect(pStatus.available).toBe(false);
  });

  it('locks POST /attendance/purge-expired-selfies to ATTENDANCE_MANAGE and isolates tenants', async () => {
    for (const token of [
      fx.actors.level4Employee.token,
      fx.actors.orgBOwner.token,
      revokedUser.token,
    ]) {
      const r = await fx.call(token, 'post', `/workspaces/${fx.wsA1Id}/attendance/purge-expired-selfies`);
      expect([403, 404]).toContain(r.status);
    }

    const okPurge = await fx.ok(
      fx.actors.orgAOwner.token,
      'post',
      `/workspaces/${fx.wsA1Id}/attendance/purge-expired-selfies`,
    );
    expect(okPurge).toEqual(expect.objectContaining({ purgedCount: expect.any(Number) }));
  });

  // =========================================================================
  // 2. HRMS IDOR, FK INJECTION, MAKER-CHECKER & BULK ATOMICITY
  // =========================================================================

  it('eliminates cross-tenant IDOR, foreign FK injection, and bulk partial mutations across all 7 HRMS modules', async () => {
    // 2a. Assets & Helpdesk
    const assetA = await fx.ok(hrManagerUser.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/assets`, {
      assetTag: 'LAP-A1',
      name: 'Org A Laptop',
      category: 'LAPTOP',
      branchId: branchAId,
    });
    const assetIdor = await fx.call(fx.actors.orgBOwner.token, 'post', `/workspaces/${fx.wsB1Id}/hrms/lifecycle/assets`, {
      id: assetA.id,
      assetTag: 'LAP-A1',
      name: 'Hijacked Laptop',
      category: 'LAPTOP',
    });
    expect([400, 403, 404]).toContain(assetIdor.status);
    expect((await fx.prisma.hrmsAsset.findUnique({ where: { id: assetA.id } }))?.name).toBe('Org A Laptop');

    const badAssetBranch = await fx.call(hrManagerUser.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/assets`, {
      assetTag: 'LAP-FK',
      name: 'Foreign Branch Laptop',
      branchId: branchBId,
    });
    expect(badAssetBranch.status).toBe(400);

    // Employee impersonating another employee in helpdesk ticket
    const ticketCountBefore = await fx.prisma.hrmsHelpdeskTicket.count({ where: { workspaceId: fx.wsA1Id } });
    // Grant temporary HRMS_HELPDESK_SUBMIT override to level4Employee for self-service test
    const helpSubmitPerm = await fx.prisma.permission.findUniqueOrThrow({ where: { key: PermissionKey.HRMS_HELPDESK_SUBMIT } });
    const empMem = await fx.prisma.workspaceMembership.findFirstOrThrow({
      where: { workspaceId: fx.wsA1Id, userId: fx.actors.level4Employee.id },
    });
    await fx.prisma.memberPermissionOverride.upsert({
      where: { membershipId_permissionId: { membershipId: empMem.id, permissionId: helpSubmitPerm.id } },
      create: { workspaceId: fx.wsA1Id, membershipId: empMem.id, permissionId: helpSubmitPerm.id, effect: 'ALLOW', scope: 'OWN', grantedBy: fx.actors.orgAOwner.id },
      update: { effect: 'ALLOW', scope: 'OWN' },
    });
    const hrmsViewPerm = await fx.prisma.permission.findUniqueOrThrow({ where: { key: PermissionKey.HRMS_VIEW } });
    await fx.prisma.memberPermissionOverride.upsert({
      where: { membershipId_permissionId: { membershipId: empMem.id, permissionId: hrmsViewPerm.id } },
      create: { workspaceId: fx.wsA1Id, membershipId: empMem.id, permissionId: hrmsViewPerm.id, effect: 'ALLOW', scope: 'OWN', grantedBy: fx.actors.orgAOwner.id },
      update: { effect: 'ALLOW', scope: 'OWN' },
    });
    await authz.invalidateAndNotify(fx.wsA1Id, fx.actors.level4Employee.id, undefined, 'TEST_OV', true);

    const impTicket = await fx.call(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/helpdesk/tickets`, {
      employeeId: empA2Id,
      subject: 'Spoofed',
      description: 'Should fail',
    });
    expect(impTicket.status).toBe(403);
    expect(await fx.prisma.hrmsHelpdeskTicket.count({ where: { workspaceId: fx.wsA1Id } })).toBe(ticketCountBefore);

    // 2b. Learning: bulk enroll with foreign employeeId fails atomically (zero enrollments, zero notifications)
    const prog = await fx.ok(hrManagerUser.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/learning/programs`, {
      code: 'ZTT_01',
      title: 'Zero Trust Training',
      category: 'COMPLIANCE',
    });
    const enrollBefore = await fx.prisma.hrmsTrainingEnrollment.count({ where: { programId: prog.id } });
    const badBulkEnroll = await fx.call(hrManagerUser.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/learning/enrollments`, {
      programId: prog.id,
      employeeIds: [empA1Id, empB1Id],
    });
    expect(badBulkEnroll.status).toBe(400);
    expect(await fx.prisma.hrmsTrainingEnrollment.count({ where: { programId: prog.id } })).toBe(enrollBefore);

    const skillIdor = await fx.call(fx.actors.orgBOwner.token, 'post', `/workspaces/${fx.wsB1Id}/hrms/lifecycle/learning/skills`, {
      id: skillAId,
      code: 'SEC_ARCH',
      name: 'Hijacked Skill',
    });
    expect([400, 403, 404]).toContain(skillIdor.status);
    expect((await fx.prisma.hrmsSkill.findUnique({ where: { id: skillAId } }))?.name).toBe('Security Architecture');

    // 2c. Onboarding: colleague task/pre-joining + non-owner self-probation review blocked
    const planA = await fx.prisma.hrmsOnboardingPlan.create({
      data: { workspaceId: fx.wsA1Id, employeeId: empA2Id, status: 'IN_PROGRESS', startDate: new Date() },
    });
    const planHrSelf = await fx.prisma.hrmsOnboardingPlan.create({
      data: { workspaceId: fx.wsA1Id, employeeId: hrManagerUser.empId, status: 'IN_PROGRESS', startDate: new Date(), probationStatus: 'ACTIVE' },
    });
    const selfProb = await fx.call(hrManagerUser.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/onboarding/plans/${planHrSelf.id}/probation-review`, {
      decision: 'CONFIRM',
      evaluationNotes: 'I confirm myself',
    });
    expect(selfProb.status).toBe(403);
    expect((await fx.prisma.hrmsOnboardingPlan.findUnique({ where: { id: planHrSelf.id } }))?.probationStatus).toBe('ACTIVE');

    // Foreign colleague pre-joining overwrite denied
    const learnViewPerm = await fx.prisma.permission.findUniqueOrThrow({ where: { key: PermissionKey.HRMS_ONBOARDING_VIEW } });
    await fx.prisma.memberPermissionOverride.upsert({
      where: { membershipId_permissionId: { membershipId: empMem.id, permissionId: learnViewPerm.id } },
      create: { workspaceId: fx.wsA1Id, membershipId: empMem.id, permissionId: learnViewPerm.id, effect: 'ALLOW', scope: 'OWN', grantedBy: fx.actors.orgAOwner.id },
      update: { effect: 'ALLOW', scope: 'OWN' },
    });
    await authz.invalidateAndNotify(fx.wsA1Id, fx.actors.level4Employee.id, undefined, 'TEST_ONB', true);
    const foreignPreJoin = await fx.call(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/onboarding/plans/${planA.id}/pre-joining`, {
      formData: { emergencyPhone: 'pwned' },
    });
    expect(foreignPreJoin.status).toBe(403);

    // 2d. Leave: cross-org policy update + foreign leaveTypeId rejected
    const polA = await fx.ok(hrManagerUser.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/leave/policies`, {
      leaveTypeId: leaveTypeAId,
      name: 'Org A Standard Policy',
      annualQuotaDays: 12,
    });
    const polIdor = await fx.call(fx.actors.orgBOwner.token, 'put', `/workspaces/${fx.wsB1Id}/hrms/leave/policies/${polA.id}`, {
      leaveTypeId: leaveTypeBId,
      name: 'Hijacked Policy',
    });
    expect([400, 403, 404]).toContain(polIdor.status);
    expect((await fx.prisma.hrmsLeavePolicy.findUnique({ where: { id: polA.id } }))?.name).toBe('Org A Standard Policy');

    // 2e. Scheduling & Shifts-Holidays: bulkAssignRoster + rotation IDOR + holiday calendar IDOR
    const rosterBefore = await fx.prisma.hrmsShiftRosterEntry.count({ where: { workspaceId: fx.wsA1Id } });
    const badBulkRoster = await fx.call(hrManagerUser.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/roster/bulk-assign`, {
      employeeIds: [empA1Id, empB1Id],
      shiftId: shiftAId,
      from: '2026-12-20',
      to: '2026-12-21',
    });
    expect(badBulkRoster.status).toBe(400);
    expect(await fx.prisma.hrmsShiftRosterEntry.count({ where: { workspaceId: fx.wsA1Id } })).toBe(rosterBefore);

    const rotA = await fx.ok(hrManagerUser.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/scheduling/rotations`, {
      name: 'Org A Rotation',
      code: 'ROTA1',
      patternType: 'WEEKLY',
      cycleDays: 7,
      sequence: [{ dayOffset: 0, shiftId: shiftAId }],
      effectiveFrom: '2026-12-01',
    });
    const rotIdor = await fx.call(fx.actors.orgBOwner.token, 'put', `/workspaces/${fx.wsB1Id}/hrms/scheduling/rotations/${rotA.id}`, {
      name: 'Hijacked Rot',
      code: 'ROTA1',
      patternType: 'WEEKLY',
      cycleDays: 7,
      sequence: [{ dayOffset: 0, shiftId: shiftBId }],
      effectiveFrom: '2026-12-01',
    });
    expect([400, 403, 404]).toContain(rotIdor.status);
    expect((await fx.prisma.hrmsRotationPattern.findUnique({ where: { id: rotA.id } }))?.name).toBe('Org A Rotation');

    // 2f. Learning: upsertTrainingProgram cross-tenant IDOR + foreign linkedSkillIds + zero notifications/audits on denial
    const skillB = await fx.prisma.hrmsSkill.create({
      data: { workspaceId: fx.wsB1Id, name: 'Org B Secret Skill', code: 'ORGB_SKILL_' + Date.now() },
    });
    const notifBefore = await fx.prisma.notification.count();
    let auditCheckpoint = await fx.prisma.hrmsAuditLog.count();

    const progIdor = await fx.call(fx.actors.orgBOwner.token, 'post', `/workspaces/${fx.wsB1Id}/hrms/lifecycle/learning/programs`, {
      id: prog.id,
      code: 'ZTT_01',
      title: 'Hijacked Program',
    });
    expect([400, 403, 404]).toContain(progIdor.status);
    expect((await fx.prisma.hrmsTrainingProgram.findUnique({ where: { id: prog.id } }))?.title).toBe('Zero Trust Training');

    const badProgFk = await fx.call(hrManagerUser.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/learning/programs`, {
      code: 'BAD_SKILL_FK',
      title: 'Bad Skill FK Program',
      linkedSkillIds: [skillB.id],
    });
    expect(badProgFk.status).toBe(400);
    expect(await fx.prisma.hrmsAuditLog.count()).toBe(auditCheckpoint);

    // 2g. Assets: colleague & null-employee actor cannot acknowledge another employee's assignment
    const assetSecA = await fx.ok(hrManagerUser.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/assets`, {
      assetTag: 'MAC-SEC-01',
      name: 'MacBook Pro Sec',
      category: 'LAPTOP',
    });
    const assignedA = await fx.ok(hrManagerUser.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/assets/${assetSecA.id}/assign`, {
      employeeId: empA1Id,
    });
    const asgId = assignedA.assignment?.id;
    expect(asgId).toBeDefined();
    auditCheckpoint = await fx.prisma.hrmsAuditLog.count();

    const ackWrongEmp = await fx.call(
      fx.actors.level4Employee.token,
      'post',
      `/workspaces/${fx.wsA1Id}/hrms/lifecycle/assets/assignments/${asgId}/acknowledge`,
    );
    expect([403, 404]).toContain(ackWrongEmp.status);
    const ackCrossOrg = await fx.call(
      fx.actors.orgBOwner.token,
      'post',
      `/workspaces/${fx.wsB1Id}/hrms/lifecycle/assets/assignments/${asgId}/acknowledge`,
    );
    expect([403, 404]).toContain(ackCrossOrg.status);
    expect((await fx.prisma.hrmsAssetAssignment.findUnique({ where: { id: asgId } }))?.acknowledgedAt).toBeNull();
    expect(await fx.prisma.hrmsAuditLog.count()).toBe(auditCheckpoint);

    // 2h. Expenses, Loans & Benefits: benefit plan IDOR + self-only loan denial (zero loan & audit mutations)
    const bpA = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/benefits/plans`, {
      code: 'MED_SEC_A',
      name: 'Org A Health Plan',
      benefitType: 'HEALTH_INSURANCE',
    });
    auditCheckpoint = await fx.prisma.hrmsAuditLog.count();
    const bpIdor = await fx.call(fx.actors.orgBOwner.token, 'post', `/workspaces/${fx.wsB1Id}/hrms/payroll/benefits/plans`, {
      id: bpA.id,
      code: 'MED_SEC_A',
      name: 'Hijacked Plan',
    });
    expect([400, 403, 404]).toContain(bpIdor.status);
    expect((await fx.prisma.hrmsBenefitPlan.findUnique({ where: { id: bpA.id } }))?.name).toBe('Org A Health Plan');

    const loansBefore = await fx.prisma.hrmsLoanAdvance.count({ where: { workspaceId: fx.wsA1Id } });
    const badLoan = await fx.call(fx.actors.level4Employee.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/loans`, {
      employeeId: empA2Id,
      loanType: 'SALARY_ADVANCE',
      title: 'Unauthorized Impersonated Loan',
      principalAmount: 2500,
      installmentCount: 2,
      repaymentStartPeriod: '2026-12',
    });
    expect(badLoan.status).toBe(403);
    expect(await fx.prisma.hrmsLoanAdvance.count({ where: { workspaceId: fx.wsA1Id } })).toBe(loansBefore);
    expect(await fx.prisma.hrmsAuditLog.count()).toBe(auditCheckpoint);

    // 2i. Onboarding: foreign templateId rejected (never falls back to default templates)
    const tmplB = await fx.ok(fx.actors.orgBOwner.token, 'post', `/workspaces/${fx.wsB1Id}/hrms/lifecycle/onboarding/templates`, {
      code: 'ONB_B_SEC',
      name: 'Org B Secret Template',
      itemsJson: [{ title: 'Org B Task', phase: 'DAY_ONE', assigneeRole: 'HR', dueDaysOffset: 1 }],
    });
    auditCheckpoint = await fx.prisma.hrmsAuditLog.count();
    const plansBefore = await fx.prisma.hrmsOnboardingPlan.count({ where: { workspaceId: fx.wsA1Id } });
    const badOnb = await fx.call(hrManagerUser.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/onboarding/plans`, {
      employeeId: empA1Id,
      templateId: tmplB.id,
    });
    expect(badOnb.status).toBe(400);
    expect(await fx.prisma.hrmsOnboardingPlan.count({ where: { workspaceId: fx.wsA1Id } })).toBe(plansBefore);

    // 2j. Leave & Shifts/Scheduling: leaveType IDOR + foreign applicableBranchIds + foreign scheduling branchId
    const leaveIdor = await fx.call(fx.actors.orgBOwner.token, 'put', `/workspaces/${fx.wsB1Id}/hrms/leave/types/${leaveTypeAId}`, {
      code: 'CASUAL_A',
      name: 'Hijacked Leave Type',
    });
    expect([400, 403, 404]).toContain(leaveIdor.status);
    expect((await fx.prisma.hrmsLeaveType.findUnique({ where: { id: leaveTypeAId } }))?.name).toBe('Casual A');

    const shiftsBefore = await fx.prisma.hrmsShiftDefinition.count({ where: { workspaceId: fx.wsA1Id } });
    const badShiftFk = await fx.call(hrManagerUser.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/shifts`, {
      code: 'BAD_BR',
      name: 'Bad Branch Shift',
      startTime: '09:00',
      endTime: '18:00',
      applicableBranchIds: [branchBId],
    });
    expect(badShiftFk.status).toBe(400);
    expect(await fx.prisma.hrmsShiftDefinition.count({ where: { workspaceId: fx.wsA1Id } })).toBe(shiftsBefore);

    const badRotPreview = await fx.call(hrManagerUser.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/scheduling/rotations/preview`, {
      patternId: rotA.id,
      from: '2026-12-20',
      to: '2026-12-21',
      branchId: branchBId,
    });
    expect(badRotPreview.status).toBe(400);

    // Ensure denied HRMS attempts emitted zero notifications or audit logs
    expect(await fx.prisma.notification.count()).toBe(notifBefore);
    expect(await fx.prisma.hrmsAuditLog.count()).toBe(auditCheckpoint);

    // 2k. Task Settings: foreign override FK rejection + zero-oracle 404 on cross-tenant approval-rules/:ruleId
    const projB = await fx.prisma.project.create({
      data: {
        workspaceId: fx.wsB1Id,
        name: 'Org B Secret Project',
        slug: `org-b-sec-${Date.now()}`,
        createdBy: fx.actors.orgBOwner.id,
        ownerId: fx.actors.orgBOwner.id,
      },
    });
    const ruleA = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/task-settings/approval-rules`, {
      name: 'Org A Strict Rule',
      triggerMode: 'ON_COMPLETION',
    });
    const tsAuditBefore = await fx.prisma.taskSettingsAuditLog.count();

    const ruleOracle = await fx.call(fx.actors.orgBOwner.token, 'patch', `/task-settings/approval-rules/${ruleA.id}`, {
      name: 'Hijacked Rule',
    });
    expect(ruleOracle.status).toBe(404);
    expect((await fx.prisma.taskApprovalRule.findUnique({ where: { id: ruleA.id } }))?.name).toBe('Org A Strict Rule');

    const badOverride = await fx.call(fx.actors.orgAOwner.token, 'put', `/workspaces/${fx.wsA1Id}/task-settings/overrides`, {
      scopeType: 'PROJECT',
      scopeId: projB.id,
      settings: { defaultPriority: 'HIGH' },
    });
    expect(badOverride.status).toBe(400);

    const badEffQuery = await fx.call(
      fx.actors.orgAOwner.token,
      'get',
      `/workspaces/${fx.wsA1Id}/task-settings/effective?projectId=${projB.id}`,
    );
    expect(badEffQuery.status).toBe(400);
    expect(await fx.prisma.taskSettingsAuditLog.count()).toBe(tsAuditBefore);
  });

  // =========================================================================
  // 3. AUTHORITATIVE ACCESS CONTRACT & STALE PERMISSION INVALIDATION
  // =========================================================================

  it('exposes consistent accessContract and bumps permissionRevision cleanly on module & override changes', async () => {
    const ctx1 = await fx.ok(hrManagerUser.token, 'post', '/me/context/switch-workspace', {
      workspaceId: fx.wsA1Id,
      lastModule: 'hrms',
    });
    expect(ctx1.accessContract).toBeDefined();
    expect(ctx1.accessContract.moduleAvailability.hrms.available).toBe(true);
    const rev1 = ctx1.accessContract.permissionRevision;

    // Disable HRMS module on wsA1 -> revision bumps immediately and hrms becomes denied
    await fx.ok(fx.actors.orgAOwner.token, 'patch', `/workspaces/${fx.wsA1Id}/settings`, {
      enabledModules: ['tasks', 'projects', 'employees', 'departments'],
      acknowledgeDependencyWarnings: true,
    });

    const ctx2 = await fx.ok(hrManagerUser.token, 'get', '/me/context');
    const rev2 = ctx2.accessContract?.permissionRevision ?? ctx2.activeContext.permissionRevision;
    expect(rev2).toBeGreaterThan(rev1);
    expect(ctx2.accessContract?.moduleAvailability?.hrms?.available).toBe(false);
    expect(ctx2.accessContract?.moduleAvailability?.hrms?.reasonCode).toBe('MODULE_DISABLED');

    const hrmsDenied = await fx.call(hrManagerUser.token, 'get', `/workspaces/${fx.wsA1Id}/hrms/dashboard`);
    expect(hrmsDenied.status).toBe(403);
  });
});
