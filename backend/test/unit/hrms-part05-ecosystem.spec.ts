import { ForbiddenException } from '@nestjs/common';
import { SecretBoxService } from '../../src/modules/auth/services/secret-box.service';
import { AutomationCapabilityRegistry } from '../../src/modules/automations/foundation/capability-registry';
import { HrmsAccessService } from '../../src/modules/hrms/services/hrms-access.service';
import { HrmsAnalyticsService } from '../../src/modules/hrms/services/hrms-analytics.service';
import { HRMS_AUTOMATION_CAPABILITIES, HrmsAutomationService } from '../../src/modules/hrms/services/hrms-automation.service';
import { HrmsEmployeesService } from '../../src/modules/hrms/services/hrms-employees.service';
import { HrmsSelfServiceService } from '../../src/modules/hrms/services/hrms-self-service.service';
import { PermissionKey, PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';

const makeAudit = () => ({ log: jest.fn().mockResolvedValue(undefined) });

const makeFullAccessMock = (overrides: Partial<Record<string, any>> = {}) => {
  const defaultAuth = {
    state: {
      available: true,
      isPersonal: false,
      status: 'ACTIVE',
      access: 'FULL',
      features: { selfService: true, analytics: true, automation: true },
    },
    roleKey: 'HR_ADMIN',
    isOwner: false,
    scope: PermissionScope.ALL,
  };
  return {
    assertAccess: jest.fn().mockResolvedValue(defaultAuth),
    assertAnyAccess: jest.fn().mockResolvedValue(defaultAuth),
    assertPayrollAccess: jest.fn().mockResolvedValue(defaultAuth),
    getFieldAccess: jest.fn().mockResolvedValue({
      employment: { view: true, edit: false },
      personal: { view: true, edit: true },
      emergency: { view: true, edit: true },
      qualifications: { view: true, edit: true },
      bank: { view: false, edit: false },
      confidential: { view: false, edit: false },
    }),
    resolveActorEmployee: jest.fn().mockResolvedValue({
      id: 'emp-1',
      employeeCode: 'EMP-0001',
      fullName: 'Asha Rao',
      departmentId: 'dept-1',
      userId: 'user-1',
    }),
    resolveVisibleEmployeeIds: jest.fn().mockResolvedValue(null),
    hasPermission: jest.fn().mockResolvedValue(false),
    getSubscriptionState: jest.fn().mockResolvedValue({
      available: true,
      isPersonal: false,
      status: 'ACTIVE',
      access: 'FULL',
      features: { selfService: true, analytics: true, automation: true },
    }),
    ...overrides,
  };
};

describe('HRMS Part 05 — Self-Service, Administration, Analytics & Automation', () => {
  const secretBox = new SecretBoxService({ get: () => 'hrms-part05-unit-test-secret-key-32chars' } as any);

  describe('1. Self-Service Permitted Edits vs Restricted Field Protection', () => {
    it('allows self-service update of personal/emergency fields but blocks restricted designation/bank edits with RESTRICTED_FIELD_CORRECTION_REQUIRED', async () => {
      const existingEmp = {
        id: 'emp-1',
        workspaceId: 'ws-1',
        userId: 'user-1',
        employeeCode: 'EMP-0001',
        fullName: 'Asha Rao',
        designation: 'Engineer',
        status: 'ACTIVE',
        deletedAt: null,
      };
      const prisma: any = {
        employee: {
          findFirst: jest.fn().mockResolvedValue(existingEmp),
          update: jest.fn().mockResolvedValue({ ...existingEmp, personalEmail: 'asha@personal.example' }),
        },
        employeeLifecycleEvent: { create: jest.fn().mockResolvedValue({}) },
        hrmsEmploymentHistory: { create: jest.fn().mockResolvedValue({}) },
        $transaction: jest.fn(async (fn: any) => fn(prisma)),
      };
      const selfAuth = {
        state: { available: true, isPersonal: false, status: 'ACTIVE', access: 'FULL', features: {} },
        roleKey: 'MEMBER',
        isOwner: false,
        scope: PermissionScope.OWN,
      };
      const access = makeFullAccessMock({
        assertAccess: jest.fn().mockResolvedValue(selfAuth),
        assertAnyAccess: jest.fn().mockResolvedValue(selfAuth),
        hasPermission: jest.fn().mockResolvedValue(false),
      });
      const svc = new HrmsEmployeesService(prisma, access as any, makeAudit() as any, secretBox);

      // Permitted self edit succeeds
      await svc.updateEmployee('user-1', 'ws-1', 'emp-1', {
        personalEmail: 'asha@personal.example',
        phoneNumber: '+919876543210',
      });
      expect(prisma.employee.update).toHaveBeenCalledTimes(1);

      // Restricted employment mutation is rejected with RESTRICTED_FIELD_CORRECTION_REQUIRED
      await expect(
        svc.updateEmployee('user-1', 'ws-1', 'emp-1', {
          designation: 'VP Engineering',
        }),
      ).rejects.toThrow(ForbiddenException);

      // Restricted bank mutation is also rejected
      await expect(
        svc.updateEmployee('user-1', 'ws-1', 'emp-1', {
          bankDetails: { accountNumber: '1234567890' },
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('2. Encrypted Restricted Profile Correction & Atomic HR Approval', () => {
    it('seals BANK correction payload with AES-256-GCM and applies it atomically onto employee on HR approval', async () => {
      let storedCorrection: any = null;
      const updatedEmpData: any[] = [];
      const prisma: any = {
        hrmsProfileCorrectionRequest: {
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn().mockImplementation(({ data }: any) => {
            storedCorrection = { id: 'cor-1', ...data, employee: { id: 'emp-1', employeeCode: 'EMP-0001', fullName: 'Asha Rao', userId: 'user-1', bankDetailsEncrypted: null, confidentialInfoEncrypted: null } };
            return Promise.resolve(storedCorrection);
          }),
          update: jest.fn().mockImplementation(({ data }: any) => {
            storedCorrection = { ...storedCorrection, ...data };
            return Promise.resolve(storedCorrection);
          }),
          findFirst: jest.fn().mockImplementation(() => Promise.resolve(storedCorrection)),
          findUnique: jest.fn().mockImplementation(() => Promise.resolve(storedCorrection)),
        },
        employee: {
          update: jest.fn().mockImplementation(({ data }: any) => {
            updatedEmpData.push(data);
            return Promise.resolve({ id: 'emp-1', ...data });
          }),
        },
        employeeLifecycleEvent: { create: jest.fn().mockResolvedValue({}) },
        hrmsEmploymentHistory: { create: jest.fn().mockResolvedValue({}) },
        $transaction: jest.fn(async (fn: any) => fn(prisma)),
      };
      const access = makeFullAccessMock({
        hasPermission: jest.fn().mockResolvedValue(true),
      });
      const svc = new HrmsSelfServiceService(prisma, access as any, makeAudit() as any, secretBox);

      const created = await svc.createProfileCorrectionRequest('user-1', 'ws-1', {
        section: 'BANK',
        requestedChanges: { bankAccountNumber: '9988776655', ifscCode: 'HDFC0001234' },
        reason: 'Switched salary account',
      });

      // Plaintext bank details must NEVER be stored in requestedChangesJson
      expect(created.id).toBe('cor-1');
      expect(storedCorrection.requestedChangesJson).toEqual({ fields: ['bankAccountNumber', 'ifscCode'] });
      expect(storedCorrection.encryptedPayload).toBeTruthy();
      expect(storedCorrection.encryptedPayload).not.toContain('9988776655');

      // HR approves correction -> atomically seals onto employee.bankDetailsEncrypted
      const approved = await svc.decideProfileCorrectionRequest('hr-admin', 'ws-1', 'cor-1', {
        decision: 'APPROVED',
        reviewNotes: 'Verified cancelled cheque',
      });
      expect(approved?.status).toBe('APPROVED');
      expect(updatedEmpData).toHaveLength(1);
      expect(updatedEmpData[0].bankDetailsEncrypted).toBeTruthy();
      expect(updatedEmpData[0].bankDetailsEncrypted).not.toContain('9988776655');
    });
  });

  describe('3. Workspace Feature Toggle vs Super Admin Entitlement Boundary', () => {
    it('enforces HRMS_FEATURE_DISABLED_BY_ADMIN when workspace admin disables an entitled feature, and never overrides Super Admin disablement', async () => {
      const prisma: any = {
        workspace: { findUnique: jest.fn().mockResolvedValue({ id: 'ws-1', type: 'BUSINESS' }) },
        workspaceSubscription: { findUnique: jest.fn().mockResolvedValue({ status: 'ACTIVE', billingMode: 'MODULAR' }) },
        subscriptionItem: { findFirst: jest.fn().mockResolvedValue({ moduleCode: 'HRMS', status: 'ACTIVE', seats: 50 }) },
        moduleSeatAssignment: { count: jest.fn().mockResolvedValue(3) },
        hrmsWorkspaceSettings: {
          findUnique: jest.fn().mockResolvedValue({
            workspaceFeatureToggles: { analytics: false, recruitment: true },
          }),
        },
        employee: { count: jest.fn().mockResolvedValue(3) },
      };
      const entitlements: any = {
        forWorkspace: jest.fn().mockResolvedValue({
          status: 'ACTIVE',
          access: 'FULL',
          modules: new Set(['hrms', 'hrms_analytics', 'hrms_self_service', 'hrms_automation']),
          limits: { hrms_employees_max: 50 },
        }),
        assertFeature: jest.fn().mockResolvedValue(undefined),
      };
      const authz: any = {
        getEffectivePermissions: jest.fn().mockResolvedValue({
          isOwner: false,
          roleKey: 'HR_ADMIN',
          permissions: new Map([
            [PermissionKey.HRMS_ANALYTICS_VIEW, { granted: true, scope: PermissionScope.ALL }],
            [PermissionKey.HRMS_RECRUITMENT_VIEW, { granted: true, scope: PermissionScope.ALL }],
          ]),
        }),
      };
      const access = new HrmsAccessService(prisma, authz, entitlements);

      const state = await access.getSubscriptionState('ws-1');
      // Workspace disabled analytics even though Super Admin entitled it -> effective false
      expect(state.features.analytics).toBe(false);
      // Super Admin did not include hrms_recruitment even though workspace toggle is true -> effective false
      expect(state.features.recruitment).toBe(false);

      // Assert access throws HRMS_FEATURE_DISABLED_BY_ADMIN for workspace-disabled analytics
      await expect(
        access.assertAccess('user-1', 'ws-1', PermissionKey.HRMS_ANALYTICS_VIEW, { feature: 'hrms_analytics' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('4. Fiscal Tax Declaration Upsert & Verification', () => {
    it('calculates totalDeclaredAmount on submission and enforces HR/Payroll verification', async () => {
      let decl: any = null;
      const prisma: any = {
        hrmsTaxDeclaration: {
          upsert: jest.fn().mockImplementation(({ create }: any) => {
            decl = { id: 'td-1', ...create };
            return Promise.resolve(decl);
          }),
          findFirst: jest.fn().mockImplementation(() => Promise.resolve({ ...decl, employee: { id: 'emp-1', employeeCode: 'EMP-0001', fullName: 'Asha Rao' } })),
          update: jest.fn().mockImplementation(({ data }: any) => {
            decl = { ...decl, ...data };
            return Promise.resolve(decl);
          }),
        },
      };
      const access = makeFullAccessMock();
      const svc = new HrmsSelfServiceService(prisma, access as any, makeAudit() as any, secretBox);

      const saved = await svc.upsertTaxDeclaration('user-1', 'ws-1', {
        fiscalYear: '2026-27',
        taxRegime: 'OLD_REGIME',
        declarationsJson: { section80C: 150000, section80D: 25000 },
        submitNow: true,
      });
      expect(Number(saved.totalDeclaredAmount)).toBe(175000);
      expect(saved.status).toBe('SUBMITTED');

      const verified = await svc.verifyTaxDeclaration('payroll-admin', 'ws-1', 'td-1', {
        status: 'VERIFIED',
        verifiedAmount: 160000,
        reviewerNotes: 'Receipts verified',
      });
      expect(verified.status).toBe('VERIFIED');
      expect(Number(verified.verifiedAmount)).toBe(160000);
    });
  });

  describe('5. HR Analytics Privacy Suppression (< 3 Cohort) & Branded Exports', () => {
    it('suppresses payroll cost aggregates when employee cohort < 3 and generates CSV export', async () => {
      const emps = [
        { id: 'e1', employeeCode: 'EMP-0001', fullName: 'Asha', status: 'ACTIVE', employmentType: 'FULL_TIME', joiningDate: new Date('2025-01-01'), exitDate: null, department: { name: 'Engineering' }, branch: { name: 'BLR' }, designation: 'SWE' },
        { id: 'e2', employeeCode: 'EMP-0002', fullName: 'Bala', status: 'ACTIVE', employmentType: 'FULL_TIME', joiningDate: new Date('2025-06-01'), exitDate: null, department: { name: 'Engineering' }, branch: { name: 'BLR' }, designation: 'SWE' },
      ];
      const prisma: any = {
        employee: { findMany: jest.fn().mockResolvedValue(emps) },
        leaveRequest: { findMany: jest.fn().mockResolvedValue([]) },
        attendanceRecord: { findMany: jest.fn().mockResolvedValue([]) },
        hrmsPayrollRun: { findMany: jest.fn().mockResolvedValue([{ periodKey: '2026-11', employeeCount: 2, totalGross: 200000, totalNetPay: 180000, totalCtcCost: 220000 }]) },
        hrmsSalaryRevision: { count: jest.fn().mockResolvedValue(1) },
        hrmsExpenseClaim: { findMany: jest.fn().mockResolvedValue([]) },
        hrmsCandidateApplication: { findMany: jest.fn().mockResolvedValue([]) },
        hrmsOnboardingPlan: { findMany: jest.fn().mockResolvedValue([]) },
        hrmsPerformanceReview: { findMany: jest.fn().mockResolvedValue([]) },
        hrmsTrainingEnrollment: { findMany: jest.fn().mockResolvedValue([]) },
        hrmsEmployeeCertification: { findMany: jest.fn().mockResolvedValue([]) },
        hrmsAsset: { findMany: jest.fn().mockResolvedValue([]) },
        hrmsOffboardingCase: { findMany: jest.fn().mockResolvedValue([]) },
        workspace: { findUnique: jest.fn().mockResolvedValue({ name: 'Acme Corp' }) },
        user: { findUnique: jest.fn().mockResolvedValue({ displayName: 'HR Admin' }) },
      };
      const access = makeFullAccessMock({ hasPermission: jest.fn().mockResolvedValue(true) });
      const svc = new HrmsAnalyticsService(prisma, access as any, makeAudit() as any);

      const dash = await svc.getAnalyticsDashboard('hr-1', 'ws-1', {});
      expect(dash.workforce.activeHeadcount).toBe(2);
      // Cohort < 3 suppresses salary cost aggregates even for payroll-authorized user
      expect(dash.payroll.restricted).toBe(true);
      expect(dash.payroll.totalCtcCost).toBeNull();

      const exported = await svc.exportCustomReport('hr-1', 'ws-1', { dataset: 'WORKFORCE_ROSTER' }, 'csv');
      expect(exported.mimeType).toContain('text/csv');
      expect(exported.buffer.toString('utf8')).toContain('EMP-0001');
    });
  });

  describe('6. Automation Studio Capabilities, Deduplicated Sweeps & Delivery Retry', () => {
    it('registers 6 HRMS capabilities, dispatches without leaking birth year, deduplicates on repeat sweep, and retries failed delivery', async () => {
      const today = new Date();
      const dobMatchingToday = `1992-${String(today.getUTCMonth() + 1).padStart(2, '0')}-${String(today.getUTCDate()).padStart(2, '0')}`;
      const dispatchedKeys = new Set<string>();
      const dispatchedPayloads: any[] = [];

      const prisma: any = {
        hrmsWorkspaceSettings: { findUnique: jest.fn().mockResolvedValue({ notificationPreferences: {} }) },
        workspaceMembership: { findMany: jest.fn().mockResolvedValue([{ userId: 'hr-1' }]) },
        employee: {
          findMany: jest.fn().mockImplementation(({ where }: any) => {
            if (where.status === 'PROBATION') return Promise.resolve([]);
            return Promise.resolve([
              {
                id: 'emp-1',
                fullName: 'Asha Rao',
                userId: 'user-1',
                joiningDate: new Date('2024-01-15'),
                personalInfo: { dateOfBirth: dobMatchingToday },
                primaryManagerEmployee: { userId: 'mgr-1' },
              },
            ]);
          }),
        },
        hrmsEmployeeDocument: { findMany: jest.fn().mockResolvedValue([]) },
        hrmsEmployeeCertification: { findMany: jest.fn().mockResolvedValue([]) },
        approvalRequest: { findMany: jest.fn().mockResolvedValue([]) },
        hrmsOnboardingTask: { findMany: jest.fn().mockResolvedValue([]) },
        hrmsAssetAssignment: { findMany: jest.fn().mockResolvedValue([]) },
        hrmsPerformanceReview: { findMany: jest.fn().mockResolvedValue([]) },
        hrmsTrainingEnrollment: { findMany: jest.fn().mockResolvedValue([]) },
        hrmsWorkforcePolicy: { findMany: jest.fn().mockResolvedValue([]) },
        notificationDelivery: {
          findFirst: jest.fn().mockImplementation(({ where }: any) => {
            const key = where?.idempotencyKey?.contains;
            return Promise.resolve(key && dispatchedKeys.has(key) ? { id: 'del-existing' } : null);
          }),
        },
        hrmsAutomationRunLog: {
          create: jest.fn().mockImplementation(({ data }: any) => Promise.resolve({ id: 'run-1', ...data })),
        },
      };

      const notifications: any = {
        dispatch: jest.fn().mockImplementation((ctx: any) => {
          dispatchedKeys.add(ctx.occurrenceKey);
          dispatchedPayloads.push(ctx);
          return Promise.resolve({ ok: true });
        }),
      };
      const delivery: any = {
        retryDelivery: jest.fn().mockResolvedValue({ id: 'del-1', status: 'PENDING' }),
      };
      const registry = new AutomationCapabilityRegistry();
      const svc = new HrmsAutomationService(
        prisma,
        makeFullAccessMock() as any,
        makeAudit() as any,
        notifications,
        delivery,
        registry,
      );

      svc.onModuleInit();
      const hrmsCaps = registry.list().filter((c) => c.ownerModule === 'HRMS');
      expect(hrmsCaps).toHaveLength(HRMS_AUTOMATION_CAPABILITIES.length);
      for (const expectedKey of [
        'hrms.probation_ending',
        'hrms.document_expiring',
        'hrms.celebration_milestone',
        'hrms.onboarding_overdue',
        'hrms.performance_deadline',
        'hrms.notify_hr_milestone',
      ]) {
        expect(hrmsCaps.some((c) => c.key === expectedKey)).toBe(true);
      }

      // Run 1: dispatches birthday milestone WITHOUT birth year (1992)
      const first = await svc.runManualSweep('hr-1', 'ws-1');
      expect(first.runLog.notificationsDispatched).toBe(1);
      expect(JSON.stringify(dispatchedPayloads[0].variables)).not.toContain('1992');

      // Run 2 on same day: deterministic occurrenceKey deduplicates completely
      const second = await svc.runManualSweep('hr-1', 'ws-1');
      expect(second.runLog.notificationsDispatched).toBe(0);
      expect(second.runLog.deduplicatedSkips).toBe(1);

      // Delivery retry delegates to NotificationDeliveryService
      const retried = await svc.retryFailedDelivery('hr-1', 'ws-1', 'del-1', 'Transient outage');
      expect(retried.retried).toBe(true);
      expect(delivery.retryDelivery).toHaveBeenCalledWith('del-1', { userId: 'hr-1', workspaceId: 'ws-1' }, 'Transient outage');
    });
  });
});
