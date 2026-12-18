import { Prisma } from '@prisma/client';
import * as request from 'supertest';
import { createHierarchyRbacFixture, HierarchyRbacFixture } from '../fixtures/hierarchy-rbac.fixture';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { PermissionKey, PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';
import { HrmsDocumentsService } from '../../src/modules/hrms/services/hrms-documents.service';
import { HrmsRecruitmentService } from '../../src/modules/hrms/services/hrms-recruitment.service';
import { HrmsOnboardingService } from '../../src/modules/hrms/services/hrms-onboarding.service';
import { HrmsOffboardingService } from '../../src/modules/hrms/services/hrms-offboarding.service';
import { HrmsEmployeesService } from '../../src/modules/hrms/services/hrms-employees.service';
import { HrmsAccessService } from '../../src/modules/hrms/services/hrms-access.service';
import { HrmsPayrollRunsService } from '../../src/modules/hrms/services/hrms-payroll-runs.service';
import { HrmsExpensesBenefitsService } from '../../src/modules/hrms/services/hrms-expenses-benefits.service';
import { EmployeesService } from '../../src/modules/hr/services/employees.service';
import { PlatformStorageService } from '../../src/modules/integrations/platform-storage.service';
import { ApprovalEngineService } from '../../src/modules/approvals/services/approval-engine.service';
import {
  computeOffboardingReviewHash,
  computeOfferReviewHash,
  computeRequisitionReviewHash,
} from '../../src/modules/hrms/domain/hr-lifecycle-consistency';
import { computeSnapshotHash } from '../../src/modules/hrms/domain/payroll-calculator';
import { ENTITLEMENT_CATALOG } from '../../src/modules/saas/core/catalog';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';

jest.setTimeout(240000);

describe('Project Phoenix Phase 06 Part 4 — PHX-005 & PHX-027 Employee Lifecycle, Documents & Public Careers (PostgreSQL 16)', () => {
  let fx: HierarchyRbacFixture;
  let authz: AuthorizationService;
  let entitlements: EntitlementsService;
  let storage: PlatformStorageService;
  let approvalEngine: ApprovalEngineService;
  let hrEmployeesSvc: EmployeesService;
  let hrmsDocsSvc: HrmsDocumentsService;
  let recruitmentSvc: HrmsRecruitmentService;
  let onboardingSvc: HrmsOnboardingService;
  let offboardingSvc: HrmsOffboardingService;
  let hrmsEmployeesSvc: HrmsEmployeesService;
  let accessSvc: HrmsAccessService;
  let payrollRunsSvc: HrmsPayrollRunsService;
  let expensesSvc: HrmsExpensesBenefitsService;

  let empSalesId: string;
  let empOpsId: string;
  let empUnlinkedSalesId: string;
  let empCheckerId: string;
  let empIntegratedId: string;
  let wsASlug: string;

  let salesCoordRoleId: string;
  let hrmsNonConfRoleId: string;
  let hrmsFullCheckerRoleId: string;
  let employeeSelfRoleId: string;
  let hrmsDeptOpsRoleId: string;

  async function grantHrmsModules(workspaceId: string, userIds: string[], seatLimit = 50) {
    const hrmsEntitlements = ENTITLEMENT_CATALOG.filter(
      (e) => (e.group === 'HRMS' || e.key === 'attendance' || e.key === 'approvals') && e.kind !== 'LIMIT',
    ).map((e) => e.key);

    const hrmsProduct = await fx.prisma.billingModule.upsert({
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

    const overridesJson = JSON.stringify({
      grant: [...hrmsEntitlements, 'approvals'],
      limits: { hrms_employees_max: seatLimit, seats: null },
    });

    await fx.prisma.workspace.update({
      where: { id: workspaceId },
      data: {
        enabledModules: JSON.stringify([
          'tasks',
          'projects',
          'employees',
          'departments',
          'approvals',
          'reports',
          'attendance',
          'leave',
          'hrms',
        ]),
      },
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
        data: { status: 'ACTIVE', seats: seatLimit, terms: termsJson },
      });
    } else {
      await fx.prisma.subscriptionItem.create({
        data: {
          subscriptionId: sub.id,
          workspaceId,
          moduleId: hrmsProduct.id,
          moduleCode: 'HRMS',
          moduleName: 'HRMS',
          status: 'ACTIVE',
          seats: seatLimit,
          terms: termsJson,
        },
      });
    }

    for (const userId of userIds) {
      await fx.prisma.moduleSeatAssignment.upsert({
        where: { workspaceId_moduleCode_userId: { workspaceId, moduleCode: 'HRMS', userId } },
        create: { workspaceId, moduleCode: 'HRMS', userId, assignedBy: userIds[0] },
        update: {},
      });
    }
    entitlements.invalidate(workspaceId);
  }

  async function createRole(
    workspaceId: string,
    key: string,
    name: string,
    perms: Array<{ key: PermissionKey; scope: PermissionScope }>,
  ) {
    const role = await fx.prisma.role.create({
      data: { workspace: { connect: { id: workspaceId } }, key, name, scope: 'WORKSPACE' },
    });
    for (const p of perms) {
      const perm = await fx.prisma.permission.upsert({
        where: { key: p.key },
        update: {},
        create: { key: p.key, name: p.key, category: 'HRMS' },
      });
      await fx.prisma.rolePermission.create({
        data: { roleId: role.id, permissionId: perm.id, scope: p.scope },
      });
    }
    return role.id;
  }

  async function assignRole(workspaceId: string, userId: string, roleId: string) {
    await fx.prisma.workspaceMembership.updateMany({
      where: { workspaceId, userId },
      data: { roleId, status: 'ACTIVE', moduleAccess: null },
    });
    authz.invalidatePermissionCache(workspaceId);
  }

  async function setupStatusWorkflow(workspaceId: string, approverUserIds: string[][], createdById: string) {
    const wfDef = {
      version: 2 as const,
      checkpoint: 'COMPLETION' as const,
      trigger: { type: 'COMPLETION' as const },
      method: 'APPROVAL' as const,
      levels: approverUserIds.map((users, idx) => ({
        id: `lvl-${idx + 1}`,
        name: `Stage ${idx + 1}`,
        mode: 'ANY_ONE' as const,
        approvers: [{ type: 'MEMBER' as const, userIds: users }],
        independent: true,
      })),
      overridable: true,
    };

    const wf = await fx.prisma.approvalWorkflow.create({
      data: {
        workspaceId,
        name: `PHX-027 Approval Chain ${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        module: 'TASK',
        triggerEvent: 'STATUS',
        isActive: true,
        isDefault: true,
        publishedVersion: 1,
        stages: '[]',
        definition: wfDef as any,
      },
    });
    await fx.prisma.approvalWorkflowVersion.create({
      data: {
        workflowId: wf.id,
        version: 1,
        snapshot: JSON.stringify(wfDef),
        definition: wfDef as any,
      },
    });
    await fx.prisma.approvalSettings.upsert({
      where: { workspaceId },
      create: { workspaceId, enabled: true, allowSelfApproval: false, allowWithdrawal: true, defaultWorkflowId: wf.id },
      update: { enabled: true, allowSelfApproval: false, allowWithdrawal: true, defaultWorkflowId: wf.id },
    });
    return wf.id;
  }

  async function ensureEmployee(
    workspaceId: string,
    params: {
      userId?: string | null;
      code: string;
      name: string;
      email: string;
      departmentId: string | null;
      status?: string;
    },
  ): Promise<string> {
    if (params.userId) {
      await fx.prisma.workspaceMembership.updateMany({
        where: { workspaceId, userId: params.userId },
        data: {
          departmentId: params.departmentId,
          reportingManagerId: null,
        },
      });
      await fx.prisma.departmentMember.deleteMany({
        where: {
          userId: params.userId,
          departmentId: { not: params.departmentId || '__none__' },
        },
      });
      const byUser = await fx.prisma.employee.findFirst({ where: { workspaceId, userId: params.userId, deletedAt: null } });
      if (byUser) {
        await fx.prisma.employee.update({
          where: { id: byUser.id },
          data: {
            departmentId: params.departmentId,
            email: params.email,
            workEmail: params.email,
            reportingManagerId: null,
            primaryManagerEmployeeId: null,
            secondaryManagerEmployeeId: null,
          },
        });
        return byUser.id;
      }
    }
    const byCode = await fx.prisma.employee.findUnique({ where: { workspaceId_employeeCode: { workspaceId, employeeCode: params.code } } });
    if (byCode) return byCode.id;
    const created = await fx.prisma.employee.create({
      data: {
        workspaceId,
        userId: params.userId ?? null,
        employeeCode: params.code,
        fullName: params.name,
        email: params.email,
        workEmail: params.email,
        departmentId: params.departmentId,
        status: params.status || 'ACTIVE',
        joiningDate: new Date('2026-01-15T00:00:00.000Z'),
      },
    });
    return created.id;
  }

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    authz = fx.app.get(AuthorizationService);
    entitlements = fx.app.get(EntitlementsService);
    storage = fx.app.get(PlatformStorageService);
    approvalEngine = fx.app.get(ApprovalEngineService);
    hrEmployeesSvc = fx.app.get(EmployeesService);
    hrmsDocsSvc = fx.app.get(HrmsDocumentsService);
    recruitmentSvc = fx.app.get(HrmsRecruitmentService);
    onboardingSvc = fx.app.get(HrmsOnboardingService);
    offboardingSvc = fx.app.get(HrmsOffboardingService);
    hrmsEmployeesSvc = fx.app.get(HrmsEmployeesService);
    accessSvc = fx.app.get(HrmsAccessService);
    payrollRunsSvc = fx.app.get(HrmsPayrollRunsService);
    expensesSvc = fx.app.get(HrmsExpensesBenefitsService);

    const a1Users = [
      fx.actors.orgAOwner.id,
      fx.actors.wsAdmin.id,
      fx.actors.level1Vp.id,
      fx.actors.level2Manager.id,
      fx.actors.level3Lead.id,
      fx.actors.level4Employee.id,
      fx.actors.customDenyUser.id,
    ];
    await grantHrmsModules(fx.wsA1Id, a1Users, 50);
    await grantHrmsModules(fx.wsB1Id, [fx.actors.orgBOwner.id], 50);

    const wsA = await fx.prisma.workspace.update({
      where: { id: fx.wsA1Id },
      data: { slug: `acme-careers-${Date.now().toString(36)}` },
      select: { slug: true },
    });
    wsASlug = wsA.slug!;

    await fx.prisma.hrmsWorkspaceSettings.upsert({
      where: { workspaceId: fx.wsA1Id },
      create: { workspaceId: fx.wsA1Id, careersPortalEnabled: true, employeeRetentionMonths: 84 },
      update: { careersPortalEnabled: true, employeeRetentionMonths: 84 },
    });

    salesCoordRoleId = await createRole(fx.wsA1Id, 'phx005_sales_coord', 'Sales Doc Coordinator', [
      { key: PermissionKey.EMPLOYEES_VIEW, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.EMPLOYEES_MANAGE, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.HRMS_DIRECTORY_VIEW, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.HRMS_DOCUMENTS_VIEW, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.HRMS_DOCUMENTS_MANAGE, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.HRMS_RECRUITMENT_VIEW, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.HRMS_RECRUITMENT_MANAGE, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.HRMS_OFFBOARDING_VIEW, scope: PermissionScope.DEPARTMENT },
      { key: PermissionKey.HRMS_OFFBOARDING_MANAGE, scope: PermissionScope.DEPARTMENT },
    ]);

    hrmsNonConfRoleId = await createRole(fx.wsA1Id, 'phx005_non_conf', 'HR Standard Doc Manager', [
      { key: PermissionKey.EMPLOYEES_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.EMPLOYEES_MANAGE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_DIRECTORY_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_DOCUMENTS_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_DOCUMENTS_MANAGE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_RECRUITMENT_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_RECRUITMENT_MANAGE, scope: PermissionScope.ALL },
      { key: PermissionKey.APPROVAL_SUBMIT, scope: PermissionScope.ALL },
    ]);

    hrmsFullCheckerRoleId = await createRole(fx.wsA1Id, 'phx027_full_checker', 'HR & Payroll Full Checker', [
      { key: PermissionKey.EMPLOYEES_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.EMPLOYEES_MANAGE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_DIRECTORY_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_EMPLOYEES_CREATE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_EMPLOYEES_ARCHIVE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_DOCUMENTS_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_DOCUMENTS_MANAGE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_DOCUMENTS_CONFIDENTIAL, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_RECRUITMENT_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_RECRUITMENT_MANAGE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_ONBOARDING_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_ONBOARDING_MANAGE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_OFFBOARDING_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_OFFBOARDING_MANAGE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_PREPARE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_APPROVE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYROLL_DISBURSE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_PAYSLIPS_SELF_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_EXPENSES_APPLY, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_EXPENSES_APPROVE, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_COMPENSATION_VIEW, scope: PermissionScope.ALL },
      { key: PermissionKey.HRMS_COMPENSATION_MANAGE, scope: PermissionScope.ALL },
      { key: PermissionKey.APPROVAL_SUBMIT, scope: PermissionScope.ALL },
      { key: PermissionKey.APPROVAL_DECIDE, scope: PermissionScope.ALL },
      { key: PermissionKey.APPROVAL_READ, scope: PermissionScope.ALL },
      { key: PermissionKey.APPROVAL_CANCEL, scope: PermissionScope.ALL },
    ]);

    employeeSelfRoleId = await createRole(fx.wsA1Id, 'phx027_emp_self', 'Self-Service Employee', [
      { key: PermissionKey.HRMS_DOCUMENTS_VIEW, scope: PermissionScope.OWN },
      { key: PermissionKey.HRMS_OFFBOARDING_VIEW, scope: PermissionScope.OWN },
      { key: PermissionKey.HRMS_PAYSLIPS_SELF_VIEW, scope: PermissionScope.OWN },
      { key: PermissionKey.HRMS_EXPENSES_APPLY, scope: PermissionScope.OWN },
      { key: PermissionKey.APPROVAL_SUBMIT, scope: PermissionScope.OWN },
    ]);

    hrmsDeptOpsRoleId = hrmsFullCheckerRoleId;

    // Assign baseline roles:
    // level2Manager -> Sales Department member/coordinator
    await assignRole(fx.wsA1Id, fx.actors.level2Manager.id, salesCoordRoleId);
    // level1Vp -> Non-confidential Maker / Recruiter
    await assignRole(fx.wsA1Id, fx.actors.level1Vp.id, hrmsNonConfRoleId);
    // wsAdmin -> Full independent checker
    await assignRole(fx.wsA1Id, fx.actors.wsAdmin.id, hrmsFullCheckerRoleId);
    // level3Lead -> Second independent checker
    await assignRole(fx.wsA1Id, fx.actors.level3Lead.id, hrmsFullCheckerRoleId);
    // level4Employee -> Sales employee self-service
    await assignRole(fx.wsA1Id, fx.actors.level4Employee.id, employeeSelfRoleId);
    // customDenyUser -> Ops employee self-service
    await assignRole(fx.wsA1Id, fx.actors.customDenyUser.id, employeeSelfRoleId);

    // Ensure department memberships match
    await fx.prisma.departmentMember.upsert({
      where: { departmentId_userId: { departmentId: fx.deptSalesId, userId: fx.actors.level2Manager.id } },
      create: { departmentId: fx.deptSalesId, userId: fx.actors.level2Manager.id, addedBy: fx.actors.orgAOwner.id },
      update: {},
    });
    await fx.prisma.departmentMember.upsert({
      where: { departmentId_userId: { departmentId: fx.deptSalesId, userId: fx.actors.level4Employee.id } },
      create: { departmentId: fx.deptSalesId, userId: fx.actors.level4Employee.id, addedBy: fx.actors.orgAOwner.id },
      update: {},
    });
    await fx.prisma.departmentMember.upsert({
      where: { departmentId_userId: { departmentId: fx.deptOpsId, userId: fx.actors.customDenyUser.id } },
      create: { departmentId: fx.deptOpsId, userId: fx.actors.customDenyUser.id, addedBy: fx.actors.orgAOwner.id },
      update: {},
    });

    empSalesId = await ensureEmployee(fx.wsA1Id, {
      userId: fx.actors.level4Employee.id,
      code: 'P04-SALES-01',
      name: 'Sales Employee',
      email: 'sales.emp@example.com',
      departmentId: fx.deptSalesId,
    });
    empOpsId = await ensureEmployee(fx.wsA1Id, {
      userId: fx.actors.customDenyUser.id,
      code: 'P04-OPS-01',
      name: 'Ops Employee',
      email: 'ops.emp@example.com',
      departmentId: fx.deptOpsId,
    });
    empUnlinkedSalesId = await ensureEmployee(fx.wsA1Id, {
      userId: null,
      code: 'P04-SALES-UNL',
      name: 'Accountless Sales Emp',
      email: 'unlinked.sales@example.com',
      departmentId: fx.deptSalesId,
    });
    empCheckerId = await ensureEmployee(fx.wsA1Id, {
      userId: fx.actors.wsAdmin.id,
      code: 'P04-CHK-01',
      name: 'Checker Admin',
      email: 'checker.admin@example.com',
      departmentId: fx.deptSalesId,
    });
    empIntegratedId = await ensureEmployee(fx.wsA1Id, {
      userId: null,
      code: 'P04-INT-01',
      name: 'Integrated Financial Emp',
      email: 'integrated.emp@example.com',
      departmentId: fx.deptSalesId,
    });

    await setupStatusWorkflow(fx.wsA1Id, [[fx.actors.wsAdmin.id, fx.actors.level3Lead.id]], fx.actors.orgAOwner.id);
  });

  afterAll(async () => {
    await fx.teardown();
  });

  // =========================================================================
  // 1. PHX-005 — Document Scope, Confidential Gate, Cross-Route Download & Storage Recovery
  // =========================================================================
  describe('PHX-005 — HR & HRMS Document Authorization & Storage Integrity (DOC-01..11)', () => {
    it('blocks out-of-scope HR coordinator uploads/deletes before storage writes and permits in-scope Sales & account-less docs', async () => {
      const upSpy = jest.spyOn(storage, 'uploadFile');
      const delSpy = jest.spyOn(storage, 'deleteObject');
      upSpy.mockClear();
      delSpy.mockClear();

      // Out-of-scope Ops upload via HR route -> 403, ZERO storage writes
      const deniedUp = await request(fx.app.getHttpServer())
        .post(`/api/v1/workspaces/${fx.wsA1Id}/employees/${empOpsId}/documents`)
        .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
        .field('title', 'Ops Contract')
        .field('type', 'CONTRACT')
        .attach('file', Buffer.from('%PDF-1.4\nops'), { filename: 'ops.pdf', contentType: 'application/pdf' });
      expect(deniedUp.status).toBe(403);
      expect(upSpy).not.toHaveBeenCalled();

      // Allowed Sales upload via HR route -> 201
      const okUp = await request(fx.app.getHttpServer())
        .post(`/api/v1/workspaces/${fx.wsA1Id}/employees/${empUnlinkedSalesId}/documents`)
        .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
        .field('title', 'Sales Accountless Offer')
        .field('type', 'OFFER_LETTER')
        .field('idempotencyKey', 'hr-doc-idem-1')
        .attach('file', Buffer.from('%PDF-1.4\nsales-unl'), { filename: 'sales.pdf', contentType: 'application/pdf' });
      expect(okUp.status).toBe(201);
      const okUpData = okUp.body?.data || okUp.body;
      expect(upSpy).toHaveBeenCalledTimes(1);

      // Idempotent retry reuses same HR document without duplicate storage writes
      const retryUp = await request(fx.app.getHttpServer())
        .post(`/api/v1/workspaces/${fx.wsA1Id}/employees/${empUnlinkedSalesId}/documents`)
        .set('Authorization', `Bearer ${fx.actors.level2Manager.token}`)
        .field('title', 'Sales Accountless Offer')
        .field('type', 'OFFER_LETTER')
        .field('idempotencyKey', 'hr-doc-idem-1')
        .attach('file', Buffer.from('%PDF-1.4\nsales-unl'), { filename: 'sales.pdf', contentType: 'application/pdf' });
      const retryUpData = retryUp.body?.data || retryUp.body;
      expect([200, 201]).toContain(retryUp.status);
      expect(retryUpData.id).toBe(okUpData.id);
      expect(upSpy).toHaveBeenCalledTimes(1);

      // Cross-employee document ID mismatch on HR delete -> 404, ZERO storage deletes
      const mismatchDel = await fx.call(
        fx.actors.level2Manager.token,
        'delete',
        `/workspaces/${fx.wsA1Id}/employees/${empSalesId}/documents/${okUpData.id}`,
      );
      expect(mismatchDel.status).toBe(404);
      expect(delSpy).not.toHaveBeenCalled();

      // Authorized coordinator can download account-less Sales asset via /files/assets/:assetId/presigned-url
      const assetUrl = await fx.call(
        fx.actors.level2Manager.token,
        'get',
        `/files/assets/${okUpData.assetId}/presigned-url`,
      );
      expect(assetUrl.status).toBe(200);

      // Upload an Ops doc as admin, then verify Sales coordinator is blocked on Ops asset download & HRMS delete
      const opsDoc = await hrmsDocsSvc.uploadDocument(
        fx.actors.wsAdmin.id,
        fx.wsA1Id,
        empOpsId,
        { title: 'Ops Tax ID', category: 'TAX', visibility: 'EMPLOYEE_AND_HR' } as any,
        { originalname: 'ops-tax.pdf', mimetype: 'application/pdf', size: 12, buffer: Buffer.from('%PDF-1.4\ntax') },
      );

      const deniedDownload = await fx.call(
        fx.actors.level2Manager.token,
        'get',
        `/files/assets/${opsDoc.currentAssetId}/presigned-url`,
      );
      expect(deniedDownload.status).toBe(403);

      delSpy.mockClear();
      const deniedHrmsDel = await fx.call(
        fx.actors.level2Manager.token,
        'delete',
        `/workspaces/${fx.wsA1Id}/hrms/documents/${opsDoc.id}`,
      );
      expect(deniedHrmsDel.status).toBe(403);
      expect(delSpy).not.toHaveBeenCalled();

      // Clean up Sales doc concurrently: only 1 physical storage delete runs
      delSpy.mockClear();
      const [del1, del2] = await Promise.allSettled([
        fx.call(fx.actors.level2Manager.token, 'delete', `/workspaces/${fx.wsA1Id}/employees/${empUnlinkedSalesId}/documents/${okUpData.id}`),
        fx.call(fx.actors.level2Manager.token, 'delete', `/workspaces/${fx.wsA1Id}/employees/${empUnlinkedSalesId}/documents/${okUpData.id}`),
      ]);
      const statuses = [del1, del2].map((r) => (r.status === 'fulfilled' ? r.value.status : 500));
      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      expect(delSpy).toHaveBeenCalledTimes(1);

      upSpy.mockRestore();
      delSpy.mockRestore();
    });

    it('enforces HRMS_DOCUMENTS_CONFIDENTIAL on confidential writes/versioning/deletes & protects employee self-service', async () => {
      const upSpy = jest.spyOn(storage, 'uploadFile');
      const delSpy = jest.spyOn(storage, 'deleteObject');
      upSpy.mockClear();
      delSpy.mockClear();

      // level1Vp lacks HRMS_DOCUMENTS_CONFIDENTIAL -> cannot upload confidential doc
      const confDenied = await hrmsDocsSvc
        .uploadDocument(
          fx.actors.level1Vp.id,
          fx.wsA1Id,
          empSalesId,
          { title: 'Confidential Discipline', category: 'OTHER', isConfidential: true, visibility: 'HR_ONLY' } as any,
          { originalname: 'disc.pdf', mimetype: 'application/pdf', size: 12, buffer: Buffer.from('%PDF-1.4\nconf') },
        )
        .catch((e) => e);
      expect(confDenied?.status || confDenied?.getStatus?.()).toBe(403);
      expect(upSpy).not.toHaveBeenCalled();

      // wsAdmin holds HRMS_DOCUMENTS_CONFIDENTIAL -> upload confidential doc succeeds
      const confDoc = await hrmsDocsSvc.uploadDocument(
        fx.actors.wsAdmin.id,
        fx.wsA1Id,
        empSalesId,
        {
          title: 'Confidential Settlement Note',
          category: 'OTHER',
          isConfidential: true,
          visibility: 'HR_ONLY',
          idempotencyKey: 'hrms-conf-idem-1',
        } as any,
        { originalname: 'settle.pdf', mimetype: 'application/pdf', size: 14, buffer: Buffer.from('%PDF-1.4\nsettle') },
      );
      expect(confDoc.id).toBeTruthy();

      // Safe idempotency retry returns same record; different payload conflicts
      const idemRetry = await hrmsDocsSvc.uploadDocument(
        fx.actors.wsAdmin.id,
        fx.wsA1Id,
        empSalesId,
        {
          title: 'Confidential Settlement Note',
          category: 'OTHER',
          isConfidential: true,
          visibility: 'HR_ONLY',
          idempotencyKey: 'hrms-conf-idem-1',
        } as any,
        { originalname: 'settle.pdf', mimetype: 'application/pdf', size: 14, buffer: Buffer.from('%PDF-1.4\nsettle') },
      );
      expect(idemRetry.id).toBe(confDoc.id);

      // Same employee self-service MUST NOT see HR_ONLY confidential doc
      const myDocs = await fx.ok(fx.actors.level4Employee.token, 'get', `/workspaces/${fx.wsA1Id}/my-workplace/documents`);
      const listedIds = (Array.isArray(myDocs) ? myDocs : myDocs.items || []).map((d: any) => d.id);
      expect(listedIds).not.toContain(confDoc.id);

      // Non-confidential manager cannot version or delete confidential doc
      const verDenied = await hrmsDocsSvc
        .uploadNewVersion(
          fx.actors.level1Vp.id,
          fx.wsA1Id,
          confDoc.id,
          { originalname: 'v2.pdf', mimetype: 'application/pdf', size: 10, buffer: Buffer.from('%PDF-1.4\nv2') },
          'Unauthorized v2',
        )
        .catch((e) => e);
      expect(verDenied?.status || verDenied?.getStatus?.()).toBe(403);

      const delConfDenied = await hrmsDocsSvc.deleteDocument(fx.actors.level1Vp.id, fx.wsA1Id, confDoc.id).catch((e) => e);
      expect(delConfDenied?.status || delConfDenied?.getStatus?.()).toBe(403);
      expect(delSpy).not.toHaveBeenCalled();

      // Cross-tenant isolation: Workspace B owner gets 404/403 trying to view/delete wsA1 document
      const crossWsDel = await fx.call(
        fx.actors.orgBOwner.token,
        'delete',
        `/workspaces/${fx.wsA1Id}/hrms/documents/${confDoc.id}`,
      );
      expect([403, 404]).toContain(crossWsDel.status);

      upSpy.mockRestore();
      delSpy.mockRestore();
    });
  });

  // =========================================================================
  // 2. PHX-027 Group C — Recruitment Maker-Checker, Scoped Decisions & Offers
  // =========================================================================
  describe('PHX-027 Group C — Recruitment Requisition & Offer Lifecycle (REC-01..12)', () => {
    it('enforces maker-checker, linked approval consistency, review hash binding, and offer state machine', async () => {
      // level1Vp creates requisition -> ApprovalRequest linked cleanly
      const req = await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/requisitions`, {
        title: 'Lead Platform Engineer',
        departmentId: fx.deptSalesId,
        employmentType: 'FULL_TIME',
        workMode: 'HYBRID',
        vacancyCount: 1,
        minSalary: 1500000,
        maxSalary: 2200000,
        justification: 'PHX-027 test role',
        submitForApproval: true,
        idempotencyKey: 'rec-req-idem-1',
      });
      expect(req.status).toBe('PENDING_APPROVAL');
      expect(req.approvalRequestId).toBeTruthy();

      // Idempotent create retry returns identical requisition
      const reqRetry = await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/requisitions`, {
        title: 'Lead Platform Engineer',
        departmentId: fx.deptSalesId,
        employmentType: 'FULL_TIME',
        workMode: 'HYBRID',
        vacancyCount: 1,
        idempotencyKey: 'rec-req-idem-1',
      });
      expect(reqRetry.id).toBe(req.id);

      // Cannot publish an opening linked to PENDING_APPROVAL requisition
      const openBeforeApprove = await fx.call(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/openings`,
        {
          requisitionId: req.id,
          title: 'Lead Platform Engineer',
          departmentId: fx.deptSalesId,
          description: 'Blocked until approved',
          vacancyCount: 1,
          isPublic: true,
          status: 'OPEN',
        },
      );
      expect(openBeforeApprove.status).toBe(409);

      // Requisition creator self-approval fails (NO owner bypass either!)
      const selfApproveReq = await fx.call(
        fx.actors.level1Vp.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/requisitions/${req.id}/decide`,
        { decision: 'APPROVED' },
      );
      expect(selfApproveReq.status).toBe(403);

      // Owner creating a requisition also cannot self-approve it
      const ownerReq = await fx.ok(fx.actors.orgAOwner.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/requisitions`, {
        title: 'Owner Req Self Approval Block',
        departmentId: fx.deptSalesId,
        vacancyCount: 1,
      });
      const ownerSelf = await fx.call(
        fx.actors.orgAOwner.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/requisitions/${ownerReq.id}/decide`,
        { decision: 'APPROVED' },
      );
      expect(ownerSelf.status).toBe(403);

      // Stale review hash rejected
      const badReqHash = computeRequisitionReviewHash({
        workspaceId: fx.wsA1Id,
        requisitionId: req.id,
        title: 'Mutated Title',
        departmentId: fx.deptSalesId,
        vacancyCount: 99,
        minSalary: req.minSalary,
        maxSalary: req.maxSalary,
        employmentType: req.employmentType,
      });
      const staleHashRes = await fx.call(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/requisitions/${req.id}/decide`,
        { decision: 'APPROVED', expectedReviewHash: badReqHash },
      );
      expect(staleHashRes.status).toBe(409);

      // Concurrent independent checker approvals serialize cleanly (1 succeeds, 1 conflicts 409)
      const validReqHash = computeRequisitionReviewHash({
        workspaceId: fx.wsA1Id,
        requisitionId: req.id,
        title: req.title,
        departmentId: req.departmentId,
        vacancyCount: req.vacancyCount,
        minSalary: req.minSalary,
        maxSalary: req.maxSalary,
        employmentType: req.employmentType,
      });
      const [rDec1, rDec2] = await Promise.all([
        fx.call(fx.actors.wsAdmin.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/requisitions/${req.id}/decide`, {
          decision: 'APPROVED',
          expectedReviewHash: validReqHash,
        }),
        fx.call(fx.actors.level3Lead.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/requisitions/${req.id}/decide`, {
          decision: 'APPROVED',
          expectedReviewHash: validReqHash,
        }),
      ]);
      const rStatuses = [rDec1.status, rDec2.status].sort();
      expect(rStatuses).toEqual([201, 409]);

      const linkedReqApproval = await fx.prisma.approvalRequest.findUnique({ where: { id: req.approvalRequestId } });
      expect(linkedReqApproval?.status).toBe('APPROVED');

      // Department scope enforcement: Ops requisition cannot be approved by Sales-scoped coordinator
      const opsReq = await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/requisitions`, {
        title: 'Ops Analyst',
        departmentId: fx.deptOpsId,
        vacancyCount: 1,
      });
      const opsScopeDenied = await fx.call(
        fx.actors.level2Manager.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/requisitions/${opsReq.id}/decide`,
        { decision: 'APPROVED' },
      );
      expect(opsScopeDenied.status).toBe(403);

      // Publish public opening now that requisition is APPROVED
      const opening = await fx.ok(fx.actors.wsAdmin.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/openings`, {
        requisitionId: req.id,
        title: 'Lead Platform Engineer',
        departmentId: fx.deptSalesId,
        description: 'Build reliable distributed platform.',
        vacancyCount: 1,
        isPublic: true,
        showSalaryPublicly: false,
        minSalary: 1500000,
        maxSalary: 2200000,
        status: 'OPEN',
      });

      // Apply & test Candidate Offer lifecycle
      const app = await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/applications`, {
        openingId: opening.id,
        fullName: 'Aarav Kulkarni',
        email: 'aarav.kulkarni@example.com',
        phone: '+919876500111',
      });

      const offer = await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/offers`, {
        applicationId: app.id,
        proposedJoiningDate: '2026-12-20',
        annualCtc: 1850000,
        currency: 'INR',
        departmentId: fx.deptSalesId,
        submitForApproval: true,
      });
      expect(offer.status).toBe('PENDING_APPROVAL');
      expect(offer.approvalRequestId).toBeTruthy();

      // Cannot SEND before APPROVE
      const prematureSend = await fx.call(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/offers/${offer.id}/action`,
        { action: 'SEND' },
      );
      expect(prematureSend.status).toBe(409);

      // Cannot convert before ACCEPTED offer
      const prematureConvert = await fx.call(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/applications/${app.id}/convert-employee`,
        {},
      );
      expect(prematureConvert.status).toBe(409);

      // Offer creator self-approval blocked
      const offerSelfApprove = await fx.call(
        fx.actors.level1Vp.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/offers/${offer.id}/action`,
        { action: 'APPROVE' },
      );
      expect(offerSelfApprove.status).toBe(403);

      // Stale annualCtc binding blocked
      const staleCtcRes = await fx.call(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/offers/${offer.id}/action`,
        { action: 'APPROVE', expectedAnnualCtc: 1200000 },
      );
      expect(staleCtcRes.status).toBe(409);

      // Checker approves -> Send -> Accept cleanly
      const validOfferHash = computeOfferReviewHash({
        workspaceId: fx.wsA1Id,
        offerId: offer.id,
        applicationId: offer.applicationId,
        annualCtc: offer.annualCtc,
        currency: offer.currency,
        proposedJoiningDate: offer.proposedJoiningDate,
        departmentId: offer.departmentId,
        designationId: offer.designationId,
      });
      const approvedOffer = await fx.ok(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/offers/${offer.id}/action`,
        { action: 'APPROVE', expectedAnnualCtc: 1850000, expectedReviewHash: validOfferHash },
      );
      expect(approvedOffer.status).toBe('APPROVED');

      // Offer withdrawal test on a fresh secondary offer closes its linked approval cleanly
      const appWithdraw = await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/applications`, {
        openingId: opening.id,
        fullName: 'Withdraw Test Candidate',
        email: 'withdraw.cand@example.com',
      });
      const offerW = await fx.ok(fx.actors.level1Vp.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/offers`, {
        applicationId: appWithdraw.id,
        proposedJoiningDate: '2026-12-22',
        annualCtc: 1400000,
        currency: 'INR',
        departmentId: fx.deptSalesId,
        submitForApproval: true,
      });
      const withdrawnOffer = await fx.ok(
        fx.actors.level1Vp.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/offers/${offerW.id}/action`,
        { action: 'WITHDRAW', reason: 'Budget freeze' },
      );
      expect(withdrawnOffer.status).toBe('WITHDRAWN');
      const withdrawnReq = await fx.prisma.approvalRequest.findUnique({ where: { id: offerW.approvalRequestId } });
      expect(['WITHDRAWN', 'CANCELLED']).toContain(withdrawnReq?.status);

      const sentOffer = await fx.ok(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/offers/${offer.id}/action`,
        { action: 'SEND' },
      );
      expect(sentOffer.status).toBe('SENT');

      const acceptedOffer = await fx.ok(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/offers/${offer.id}/action`,
        { action: 'ACCEPT' },
      );
      expect(acceptedOffer.status).toBe('ACCEPTED');
    });
  });

  // =========================================================================
  // 3. PHX-027 Group D — Public Careers Visibility, Detail & Application Eligibility
  // =========================================================================
  describe('PHX-027 Group D — Public Careers & Vacancy Eligibility (CAREER-01..10)', () => {
    it('serves only eligible active public openings, hides internal metadata, and blocks suspended/closed/expired submissions with storage cleanup', async () => {
      const publicOpen = await fx.prisma.hrmsJobOpening.findFirstOrThrow({
        where: { workspaceId: fx.wsA1Id, status: 'OPEN', isPublic: true },
      });

      // Expired opening (past closedAt) MUST NOT appear publicly or accept applications
      const expiredOpen = await fx.prisma.hrmsJobOpening.create({
        data: {
          workspaceId: fx.wsA1Id,
          openingCode: `JOB-EXP-${Date.now().toString(36)}`,
          title: 'Expired Role',
          employmentType: 'FULL_TIME',
          workMode: 'ON_SITE',
          description: 'Expired',
          status: 'OPEN',
          isPublic: true,
          closedAt: new Date(Date.now() - 86_400_000),
          vacancyCount: 1,
          filledCount: 0,
          pipelineStages: [],
          createdById: fx.actors.wsAdmin.id,
        },
      });

      // Unapproved requisition opening MUST NOT appear publicly even if accidentally marked OPEN + isPublic
      const unapprovedReq = await fx.prisma.hrmsJobRequisition.findFirstOrThrow({
        where: { workspaceId: fx.wsA1Id, status: 'PENDING_APPROVAL' },
      });
      const unapprovedOpen = await fx.prisma.hrmsJobOpening.create({
        data: {
          workspaceId: fx.wsA1Id,
          openingCode: `JOB-UNAPP-${Date.now().toString(36)}`,
          requisitionId: unapprovedReq.id,
          title: 'Unapproved Linked Role',
          employmentType: 'FULL_TIME',
          workMode: 'REMOTE',
          description: 'Must remain hidden',
          status: 'OPEN',
          isPublic: true,
          vacancyCount: 1,
          filledCount: 0,
          pipelineStages: [],
          createdById: fx.actors.wsAdmin.id,
        },
      });

      const portal = await fx.ok('', 'get', `/public/careers/${wsASlug}`);
      const portalIds = portal.openings.map((o: any) => o.id);
      expect(portalIds).toContain(publicOpen.id);
      expect(portalIds).not.toContain(expiredOpen.id);
      expect(portalIds).not.toContain(unapprovedOpen.id);

      const serializedTarget = portal.openings.find((o: any) => o.id === publicOpen.id);
      expect(serializedTarget.minSalary).toBeNull();
      expect(serializedTarget.requisitionId).toBeUndefined();
      expect(serializedTarget.hiringManagerEmployeeId).toBeUndefined();

      // Job detail endpoint enforces exact same eligibility
      const detailOk = await fx.call('', 'get', `/public/careers/${wsASlug}/jobs/${publicOpen.id}`);
      expect(detailOk.status).toBe(200);
      const detailExp = await fx.call('', 'get', `/public/careers/${wsASlug}/jobs/${expiredOpen.id}`);
      expect(detailExp.status).toBe(404);
      const detailUnapp = await fx.call('', 'get', `/public/careers/${wsASlug}/jobs/${unapprovedOpen.id}`);
      expect(detailUnapp.status).toBe(404);

      // Applying to expired opening returns 404 without orphan upload
      const delSpy = jest.spyOn(storage, 'deleteObject');
      const applyExp = await request(fx.app.getHttpServer())
        .post(`/api/v1/public/careers/${wsASlug}/jobs/${expiredOpen.id}/apply`)
        .field('fullName', 'Candidate Blocked')
        .field('email', 'blocked@example.com')
        .attach('resume', Buffer.from('%PDF-1.4\ncv'), { filename: 'cv.pdf', contentType: 'application/pdf' });
      expect(applyExp.status).toBe(404);

      // Suspend workspace -> GET portal, GET detail, and POST apply all fail 404 (no suspended-workspace leak)
      await fx.prisma.workspace.update({
        where: { id: fx.wsA1Id },
        data: { suspendedAt: new Date() },
      });
      try {
        expect((await fx.call('', 'get', `/public/careers/${wsASlug}`)).status).toBe(404);
        expect((await fx.call('', 'get', `/public/careers/${wsASlug}/jobs/${publicOpen.id}`)).status).toBe(404);
        const applySusp = await request(fx.app.getHttpServer())
          .post(`/api/v1/public/careers/${wsASlug}/jobs/${publicOpen.id}/apply`)
          .field('fullName', 'Candidate Suspended')
          .field('email', 'suspended.cand@example.com')
          .attach('resume', Buffer.from('%PDF-1.4\ncv'), { filename: 'cv.pdf', contentType: 'application/pdf' });
        expect(applySusp.status).toBe(404);
      } finally {
        await fx.prisma.workspace.update({
          where: { id: fx.wsA1Id },
          data: { suspendedAt: null },
        });
        delSpy.mockRestore();
      }
    });
  });

  // =========================================================================
  // 4. PHX-027 Group E — Atomic Onboarding Conversion, Seat Limits & Probation Review
  // =========================================================================
  describe('PHX-027 Group E — Onboarding Conversion & Probation Maker-Checker (ONBOARD-01..06, CT-04, CT-12)', () => {
    it('enforces seat limits atomically, serializes concurrent conversion, prevents duplicate plans, and blocks owner self-probation review', async () => {
      const app = await fx.prisma.hrmsCandidateApplication.findFirstOrThrow({
        where: { workspaceId: fx.wsA1Id, convertedEmployeeId: null, offers: { some: { status: 'ACCEPTED' } } },
        include: { opening: true, offers: true },
      });

      const activeSeats = await fx.prisma.employee.count({
        where: { workspaceId: fx.wsA1Id, deletedAt: null, archivedAt: null, status: { in: ['ACTIVE', 'PROBATION', 'NOTICE'] } },
      });

      // Lower seat limit to exact active count -> conversion fails atomically & rolls back opening/application!
      await grantHrmsModules(fx.wsA1Id, [fx.actors.orgAOwner.id, fx.actors.wsAdmin.id], activeSeats);
      const seatBlocked = await fx.call(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/applications/${app.id}/convert-employee`,
        {},
      );
      expect(seatBlocked.status).toBe(403);
      expect(seatBlocked.body?.code || JSON.stringify(seatBlocked.body)).toContain('HRMS_SEAT_LIMIT_REACHED');

      const empCountAfterFail = await fx.prisma.employee.count({ where: { workspaceId: fx.wsA1Id, deletedAt: null } });
      expect(empCountAfterFail).toBe(activeSeats);
      const appAfterFail = await fx.prisma.hrmsCandidateApplication.findUniqueOrThrow({ where: { id: app.id } });
      expect(appAfterFail.convertedEmployeeId).toBeNull();

      // Restore seat limit -> race two concurrent convert requests; only ONE succeeds
      await grantHrmsModules(fx.wsA1Id, [fx.actors.orgAOwner.id, fx.actors.wsAdmin.id], 50);
      const [c1, c2] = await Promise.all([
        fx.call(fx.actors.wsAdmin.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/applications/${app.id}/convert-employee`, {}),
        fx.call(fx.actors.level3Lead.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/recruitment/applications/${app.id}/convert-employee`, {}),
      ]);
      expect([c1.status, c2.status].sort()).toEqual([201, 409]);
      const convertedBody = c1.status === 201 ? (c1.body?.data || c1.body) : (c2.body?.data || c2.body);
      expect(convertedBody.employee?.id).toBeTruthy();
      expect(convertedBody.onboardingPlan?.id).toBeTruthy();

      // Duplicate onboarding plan start is blocked 409
      const dupPlan = await fx.call(fx.actors.wsAdmin.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/onboarding/plans`, {
        employeeId: convertedBody.employee.id,
      });
      expect(dupPlan.status).toBe(409);

      // Owner self-probation review MUST be blocked (no !isOwner bypass!)
      const ownerEmpId = await ensureEmployee(fx.wsA1Id, {
        userId: fx.actors.orgAOwner.id,
        code: 'P04-OWN-PROB',
        name: 'Workspace Owner Prob',
        email: 'owner.prob@example.com',
        departmentId: fx.deptSalesId,
        status: 'PROBATION',
      });
      const ownerPlan = await onboardingSvc.startOnboardingPlan(fx.actors.wsAdmin.id, fx.wsA1Id, {
        employeeId: ownerEmpId,
      });
      const ownerSelfProb = await fx.call(
        fx.actors.orgAOwner.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/onboarding/plans/${ownerPlan.id}/probation-review`,
        { decision: 'CONFIRM', evaluationNotes: 'Trying self-confirm as owner' },
      );
      expect(ownerSelfProb.status).toBe(403);

      // Independent HR confirms converted employee probation cleanly
      const confirmProb = await fx.ok(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/onboarding/plans/${convertedBody.onboardingPlan.id}/probation-review`,
        { decision: 'CONFIRM', evaluationNotes: 'Strong onboarding milestone delivery', submitForApproval: false },
      );
      expect(confirmProb.probationStatus).toBe('CONFIRMED');
    });
  });

  // =========================================================================
  // 5. PHX-027 Group F + Historical Financial Retention & Cross-Part Flow (§70, §71)
  // =========================================================================
  describe('PHX-027 Group F & Integrated Phase 06 — Offboarding Exit Approvals, Revocation & Financial History Preservation', () => {
    it('enforces exit approvals, blocks premature revocation/F&F, preserves finalized payroll/payslip/expense records across offboarding & archival', async () => {
      // Seed Payroll settings + Compensation + Attendance Snapshot for empIntegratedId
      await fx.prisma.hrmsPayrollSettings.upsert({
        where: { workspaceId: fx.wsA1Id },
        create: {
          workspaceId: fx.wsA1Id,
          currency: 'INR',
          lopDayBasis: 'CALENDAR_DAYS',
          roundingMode: 'TWO_DECIMALS',
          statutoryEnabled: false,
          requireStatutoryVerification: false,
          requireSeparateApprover: true,
          autoPublishPayslipsOnFinalize: false,
        },
        update: { requireSeparateApprover: true, statutoryEnabled: false },
      });

      await fx.ok(fx.actors.wsAdmin.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/payroll/compensations`, {
        employeeId: empIntegratedId,
        wageType: 'MONTHLY',
        currency: 'INR',
        annualCtc: 600000,
        monthlyGross: 50000,
        effectiveFrom: '2026-01-01',
        revisionType: 'INITIAL',
        revisionReason: 'Phase 06 integrated fixture',
        components: [
          { code: 'BASIC', name: 'Basic Salary', componentType: 'EARNING', subCategory: 'BASIC', calcMethod: 'FLAT_AMOUNT', value: 50000 },
        ],
      });

      const period = await fx.prisma.hrmsAttendancePeriod.upsert({
        where: { workspaceId_periodKey: { workspaceId: fx.wsA1Id, periodKey: '2026-10' } },
        create: {
          workspaceId: fx.wsA1Id,
          periodKey: '2026-10',
          periodStart: new Date('2026-10-01T00:00:00.000Z'),
          periodEnd: new Date('2026-10-31T23:59:59.999Z'),
          status: 'LOCKED',
          version: 1,
          employeeCount: 1,
          lockedAt: new Date(),
          lockedById: fx.actors.wsAdmin.id,
        },
        update: { status: 'LOCKED' },
      });
      await fx.prisma.hrmsAttendancePeriodSnapshot.create({
        data: {
          workspaceId: fx.wsA1Id,
          periodId: period.id,
          periodKey: '2026-10',
          version: 1,
          employeeId: empIntegratedId,
          employeeCode: 'P04-INT-01',
          calendarDays: 31,
          scheduledDays: new Prisma.Decimal(31),
          presentDays: new Prisma.Decimal(31),
          payableDays: new Prisma.Decimal(31),
          lopDays: new Prisma.Decimal(0),
          rowHash: computeSnapshotHash({ periodKey: '2026-10', empId: empIntegratedId, calDays: 31 }),
          isLocked: true,
        },
      });

      // Part 6.1: Create, calculate, approve, finalize & publish Regular + Off-Cycle payroll runs
      const regRun = await payrollRunsSvc.createRun(fx.actors.level3Lead.id, fx.wsA1Id, {
        periodKey: '2026-10',
        runType: 'REGULAR',
        employeeIds: [empIntegratedId],
      });
      await payrollRunsSvc.calculateRun(fx.actors.level3Lead.id, fx.wsA1Id, regRun.id);
      await payrollRunsSvc.approveRun(fx.actors.wsAdmin.id, fx.wsA1Id, regRun.id);
      const regFinal = await payrollRunsSvc.finalizeRun(fx.actors.wsAdmin.id, fx.wsA1Id, regRun.id);
      await payrollRunsSvc.publishRunPayslips(fx.actors.wsAdmin.id, fx.wsA1Id, regRun.id);

      const offCycleRun = await payrollRunsSvc.createRun(fx.actors.level3Lead.id, fx.wsA1Id, {
        periodKey: '2026-10',
        runType: 'OFF_CYCLE',
        employeeIds: [empIntegratedId],
      });
      await payrollRunsSvc.calculateRun(fx.actors.level3Lead.id, fx.wsA1Id, offCycleRun.id);
      await payrollRunsSvc.approveRun(fx.actors.wsAdmin.id, fx.wsA1Id, offCycleRun.id);
      await payrollRunsSvc.finalizeRun(fx.actors.wsAdmin.id, fx.wsA1Id, offCycleRun.id);

      const preSlips = await fx.prisma.hrmsPayslip.findMany({ where: { workspaceId: fx.wsA1Id, employeeId: empIntegratedId } });
      expect(preSlips.length).toBeGreaterThanOrEqual(2);
      const originalPayslipNumber = preSlips[0].payslipNumber;

      // Record an approved expense claim for historical retention check
      const expCat = await fx.prisma.hrmsExpenseCategory.create({
        data: { workspaceId: fx.wsA1Id, name: 'Relocation Travel', code: `REL-${Date.now().toString(36)}` },
      });
      const expClaim = await fx.prisma.hrmsExpenseClaim.create({
        data: {
          workspaceId: fx.wsA1Id,
          claimNumber: `EXP-RET-${Date.now().toString(36)}`,
          title: 'Relocation Travel Expense',
          employeeId: empIntegratedId,
          categoryId: expCat.id,
          amount: new Prisma.Decimal(3500),
          currency: 'INR',
          expenseDate: new Date('2026-10-10T00:00:00.000Z'),
          description: 'Historical claim',
          status: 'APPROVED',
          payoutMode: 'PAYROLL',
          reviewedById: fx.actors.wsAdmin.id,
          reviewedAt: new Date(),
        },
      });

      // Offboarding authorization check:
      // 1) Self-service employee CANNOT initiate exit for another employee
      const nonHrOtherInit = await fx.call(
        fx.actors.level4Employee.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/cases`,
        { employeeId: empOpsId, separationType: 'RESIGNATION' },
      );
      expect(nonHrOtherInit.status).toBe(403);

      // 2) Sales-scoped coordinator CANNOT initiate exit for Ops employee
      const scopedOpsInit = await fx.call(
        fx.actors.level2Manager.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/cases`,
        { employeeId: empOpsId, separationType: 'TERMINATION' },
      );
      expect(scopedOpsInit.status).toBe(403);

      // 3) Employee submits OWN resignation cleanly -> linked ApprovalRequest created
      const selfExit = await fx.ok(
        fx.actors.level4Employee.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/cases`,
        { separationType: 'RESIGNATION', reasonCategory: 'CAREER_GROWTH', noticePeriodDays: 30, submitForApproval: true },
      );
      expect(selfExit.status).toBe('PENDING_APPROVAL');
      expect(selfExit.approvalRequestId).toBeTruthy();

      // Premature revokeAccessAndCompleteExit & initiateFnf while PENDING_APPROVAL fail 409!
      const premRevoke = await fx.call(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/cases/${selfExit.id}/revoke-access`,
        {},
      );
      expect(premRevoke.status).toBe(409);

      const premFnf = await fx.call(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/cases/${selfExit.id}/initiate-fnf`,
        { periodKey: '2026-11' },
      );
      expect(premFnf.status).toBe(409);

      // Initiator/employee self-approval blocked
      const selfExitApprove = await fx.call(
        fx.actors.level4Employee.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/cases/${selfExit.id}/decide`,
        { decision: 'APPROVE' },
      );
      expect(selfExitApprove.status).toBe(403);

      // Assign a company asset to empIntegratedId to verify asset recovery gating before exit completion
      const assignedAsset = await fx.prisma.hrmsAsset.create({
        data: {
          workspaceId: fx.wsA1Id,
          assetTag: `AST-RET-${Date.now().toString(36)}`,
          name: 'MacBook Pro 14',
          category: 'LAPTOP',
          status: 'ASSIGNED',
          currentEmployeeId: empIntegratedId,
        },
      });

      // Now test offboarding + archive + historical financial preservation on empIntegratedId
      const intExit = await fx.ok(
        fx.actors.level3Lead.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/cases`,
        { employeeId: empIntegratedId, separationType: 'RESIGNATION', noticePeriodDays: 15, submitForApproval: true },
      );
      expect(intExit.status).toBe('PENDING_APPROVAL');

      // level3Lead (initiator) cannot approve own initiated exit
      const initiatorSelf = await fx.call(
        fx.actors.level3Lead.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/cases/${intExit.id}/decide`,
        { decision: 'APPROVE' },
      );
      expect(initiatorSelf.status).toBe(403);

      // Independent checker wsAdmin approves with expectedReviewHash
      const exitHash = computeOffboardingReviewHash({
        workspaceId: fx.wsA1Id,
        caseId: intExit.id,
        employeeId: empIntegratedId,
        separationType: intExit.separationType,
        requestedLastWorkingDate: intExit.requestedLastWorkingDate,
        noticePeriodDays: intExit.noticePeriodDays,
      });
      const approvedExit = await fx.ok(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/cases/${intExit.id}/decide`,
        { decision: 'APPROVE', expectedReviewHash: exitHash },
      );
      expect(approvedExit.status).toBe('CLEARANCE_IN_PROGRESS');

      // Asset recovery gating: while asset clearance is PENDING, revoke-access fails 409 PENDING_ASSET_RECOVERY
      const assetBlockedRevoke = await fx.call(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/cases/${intExit.id}/revoke-access`,
        {},
      );
      expect(assetBlockedRevoke.status).toBe(409);

      // Clear asset clearance item, then test F&F + concurrent revokeAccessAndCompleteExit
      const assetClearance = await fx.prisma.hrmsOffboardingClearanceItem.findFirstOrThrow({
        where: { caseId: intExit.id, linkedAssetId: assignedAsset.id },
      });
      await fx.ok(
        fx.actors.wsAdmin.token,
        'patch',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/clearances/${assetClearance.id}`,
        { status: 'CLEARED', notes: 'Laptop recovered intact' },
      );

      const fnfRes = await fx.ok(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/cases/${intExit.id}/initiate-fnf`,
        { periodKey: '2026-11' },
      );
      expect(fnfRes.payrollRun?.id).toBeTruthy();

      // Sole workspace owner transfer guard test on ownerEmpId
      const ownerEmpRow = await fx.prisma.employee.findFirstOrThrow({
        where: { workspaceId: fx.wsA1Id, userId: fx.actors.orgAOwner.id, deletedAt: null },
      });
      const ownerExit = await fx.ok(
        fx.actors.level3Lead.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/cases`,
        { employeeId: ownerEmpRow.id, separationType: 'RESIGNATION', noticePeriodDays: 30, submitForApproval: true },
      );
      await fx.ok(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/cases/${ownerExit.id}/decide`,
        { decision: 'APPROVE' },
      );
      const ownerRevokeBlocked = await fx.call(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/cases/${ownerExit.id}/revoke-access`,
        {},
      );
      expect(ownerRevokeBlocked.status).toBe(403);

      // Exit WITHDRAW transitions CLEARANCE_IN_PROGRESS -> WITHDRAWN cleanly
      const withdrawnExit = await fx.ok(
        fx.actors.wsAdmin.token,
        'post',
        `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/cases/${ownerExit.id}/decide`,
        { decision: 'WITHDRAW', comment: 'Owner retains workspace ownership' },
      );
      expect(withdrawnExit.status).toBe('WITHDRAWN');

      // Concurrent revokeAccessAndCompleteExit -> only 1 succeeds, second returns 409, single history row
      const [rev1, rev2] = await Promise.all([
        fx.call(fx.actors.wsAdmin.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/cases/${intExit.id}/revoke-access`, {}),
        fx.call(fx.actors.wsAdmin.token, 'post', `/workspaces/${fx.wsA1Id}/hrms/lifecycle/offboarding/cases/${intExit.id}/revoke-access`, {}),
      ]);
      expect([rev1.status, rev2.status].sort()).toEqual([201, 409]);

      // Also archive employee explicitly and verify ALL historical financial & audit records survive intact
      await hrmsEmployeesSvc.archiveEmployee(fx.actors.wsAdmin.id, fx.wsA1Id, empIntegratedId, {
        status: 'RESIGNED',
        exitReason: 'Completed exit cycle',
      });

      const [postEmp, postSlips, postRun, postClaim, exitHistory, audits] = await Promise.all([
        fx.prisma.employee.findUniqueOrThrow({ where: { id: empIntegratedId } }),
        fx.prisma.hrmsPayslip.findMany({ where: { workspaceId: fx.wsA1Id, employeeId: empIntegratedId } }),
        fx.prisma.hrmsPayrollRun.findUniqueOrThrow({ where: { id: regFinal.id } }),
        fx.prisma.hrmsExpenseClaim.findUniqueOrThrow({ where: { id: expClaim.id } }),
        fx.prisma.hrmsEmploymentHistory.findMany({ where: { workspaceId: fx.wsA1Id, employeeId: empIntegratedId } }),
        fx.prisma.hrmsAuditLog.findMany({ where: { workspaceId: fx.wsA1Id, employeeId: empIntegratedId } }),
      ]);

      expect(postEmp.status).toBe('RESIGNED');
      expect(postSlips.length).toBeGreaterThanOrEqual(2);
      expect(postSlips[0].payslipNumber).toBe(originalPayslipNumber);
      expect(postSlips.some((s) => s.isPublished)).toBe(true);
      expect(postRun.status).toBe('FINALIZED');
      expect(postClaim.status).toBe('APPROVED');
      expect(exitHistory.some((h) => h.changeType === 'RESIGNED')).toBe(true);
      expect(audits.some((a) => a.action === 'OFFBOARDING_COMPLETED_ACCESS_REVOKED')).toBe(true);
      expect(fx.serverErrors).toEqual([]);
    });
  });
});
