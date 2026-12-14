import { ConflictException, ForbiddenException } from '@nestjs/common';
import { SecretBoxService } from '../../src/modules/auth/services/secret-box.service';
import { HrmsAssetsHelpdeskService } from '../../src/modules/hrms/services/hrms-assets-helpdesk.service';
import { HrmsLearningService } from '../../src/modules/hrms/services/hrms-learning.service';
import { HrmsOffboardingService } from '../../src/modules/hrms/services/hrms-offboarding.service';
import { HrmsOnboardingService } from '../../src/modules/hrms/services/hrms-onboarding.service';
import {
  DEFAULT_CRITERIA_TEMPLATE,
  HrmsPerformanceService,
  computeWeightedReferenceScore,
} from '../../src/modules/hrms/services/hrms-performance.service';
import { HrmsRecruitmentService } from '../../src/modules/hrms/services/hrms-recruitment.service';
import {
  PermissionKey,
  PermissionScope,
  WORKSPACE_ROLE_PERMISSIONS,
  getDefaultRolePermissionScope,
} from '../../src/modules/rbac/constants/permissions.constant';

const makeAudit = () => ({
  log: jest.fn().mockResolvedValue(undefined),
});

const makeSubscriptionState = (tasksModuleSubscribed: boolean) => ({
  available: true,
  isPersonal: false,
  status: 'ACTIVE',
  access: 'FULL',
  features: {
    recruitment: true,
    onboarding: true,
    performance: true,
    learning: true,
    assets: true,
    helpdesk: true,
    offboarding: true,
    tasksModuleSubscribed,
  },
});

describe('HRMS Employee Lifecycle & Talent Management (Part 04)', () => {
  describe('Recruitment, Candidate-to-Employee Conversion & AI Guardrails', () => {
    const baseApplication = {
      id: 'app-1',
      workspaceId: 'ws-1',
      openingId: 'open-1',
      candidateId: 'cand-1',
      currentStage: 'OFFER',
      status: 'OFFERED',
      convertedEmployeeId: null as string | null,
      stageHistory: [],
      candidate: {
        id: 'cand-1',
        fullName: 'Meera Nair',
        email: 'meera.nair@example.com',
        phone: '+919900011122',
        tags: ['frontend', 'react'],
      },
      opening: {
        id: 'open-1',
        requisitionId: 'req-1',
        title: 'Senior Frontend Engineer',
        departmentId: 'dept-eng',
        branchId: 'br-blr',
        designationId: 'des-sfe',
        employmentType: 'FULL_TIME',
        hiringManagerEmployeeId: 'emp-mgr',
        vacancyCount: 1,
        filledCount: 0,
      },
      offers: [
        {
          id: 'off-1',
          offerNumber: 'OFR-2026-0001',
          status: 'ACCEPTED',
          proposedJoiningDate: new Date('2026-07-01T00:00:00.000Z'),
          departmentId: 'dept-eng',
          branchId: 'br-blr',
          designationId: 'des-sfe',
          letterContent: 'Welcome to Acme Corp.',
        },
      ],
    };

    it('throws CANDIDATE_ALREADY_CONVERTED if application was already converted', async () => {
      const prisma: any = {
        hrmsCandidateApplication: {
          findFirst: jest.fn().mockResolvedValue({ ...baseApplication, convertedEmployeeId: 'emp-existing' }),
        },
      };
      const access: any = { assertAccess: jest.fn().mockResolvedValue({ isOwner: true, state: makeSubscriptionState(true) }) };
      const svc = new HrmsRecruitmentService(prisma, access, makeAudit() as any, { createEmployee: jest.fn() } as any);

      await expect(
        svc.convertCandidateToEmployee('user-1', 'ws-1', 'app-1', {}),
      ).rejects.toThrow(ConflictException);
      try {
        await svc.convertCandidateToEmployee('user-1', 'ws-1', 'app-1', {});
      } catch (err: any) {
        expect(err.getResponse()?.code).toBe('CANDIDATE_ALREADY_CONVERTED');
      }
    });

    it('throws DUPLICATE_EMPLOYEE_EMAIL if an active employee already uses the candidate email', async () => {
      const prisma: any = {
        hrmsCandidateApplication: { findFirst: jest.fn().mockResolvedValue(baseApplication) },
        $transaction: jest.fn().mockImplementation(async (fn: any) => fn(prisma)),
        employee: { findFirst: jest.fn().mockResolvedValue({ id: 'emp-99', employeeCode: 'EMP-0099' }) },
      };
      const access: any = { assertAccess: jest.fn().mockResolvedValue({ isOwner: true, state: makeSubscriptionState(true) }) };
      const svc = new HrmsRecruitmentService(prisma, access, makeAudit() as any, { createEmployee: jest.fn() } as any);

      try {
        await svc.convertCandidateToEmployee('user-1', 'ws-1', 'app-1', {});
        fail('Expected ConflictException');
      } catch (err: any) {
        expect(err).toBeInstanceOf(ConflictException);
        expect(err.getResponse()?.code).toBe('DUPLICATE_EMPLOYEE_EMAIL');
      }
    });

    it('converts candidate once, closes filled opening, stores offer document, and starts onboarding', async () => {
      const tx = {
        hrmsCandidateApplication: { update: jest.fn().mockResolvedValue({}) },
        hrmsCandidateOffer: { update: jest.fn().mockResolvedValue({}) },
        hrmsJobOpening: { update: jest.fn().mockResolvedValue({}) },
        hrmsJobRequisition: { update: jest.fn().mockResolvedValue({}) },
        hrmsEmployeeDocument: { create: jest.fn().mockResolvedValue({}) },
      };
      const prisma: any = {
        hrmsCandidateApplication: { findFirst: jest.fn().mockResolvedValue(baseApplication) },
        $transaction: jest.fn().mockImplementation(async (fn: any) => fn(prisma)),
        employee: { findFirst: jest.fn().mockResolvedValue(null) },
        $transaction: jest.fn((fn: any) => fn(tx)),
      };
      const access: any = { assertAccess: jest.fn().mockResolvedValue({ isOwner: true, state: makeSubscriptionState(true) }) };
      const employees: any = {
        createEmployee: jest.fn().mockResolvedValue({ id: 'emp-new', employeeCode: 'EMP-0101', fullName: 'Meera Nair' }),
      };
      const onboarding: any = {
        startOnboardingPlan: jest.fn().mockResolvedValue({ id: 'plan-1', status: 'IN_PROGRESS' }),
      };
      const audit = makeAudit();
      const svc = new HrmsRecruitmentService(prisma, access, audit as any, employees, onboarding);

      const res = await svc.convertCandidateToEmployee('user-1', 'ws-1', 'app-1', {});

      expect(res.employee.id).toBe('emp-new');
      expect(res.onboardingPlan?.id).toBe('plan-1');
      expect(employees.createEmployee).toHaveBeenCalledWith(
        'user-1',
        'ws-1',
        expect.objectContaining({
          fullName: 'Meera Nair',
          email: 'meera.nair@example.com',
          status: 'PROBATION',
        }),
        { skipAccessCheck: true },
      );
      expect(tx.hrmsJobOpening.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'open-1' },
          data: expect.objectContaining({ filledCount: 1, status: 'FILLED' }),
        }),
      );
      expect(tx.hrmsEmployeeDocument.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            employeeId: 'emp-new',
            category: 'OFFER_LETTER',
            documentNumber: 'OFR-2026-0001',
          }),
        }),
      );
      expect(onboarding.startOnboardingPlan).toHaveBeenCalledWith(
        'user-1',
        'ws-1',
        expect.objectContaining({ employeeId: 'emp-new', syncWorkspaceTasks: true }),
        { skipAccessCheck: true },
      );
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'CANDIDATE_CONVERTED_TO_EMPLOYEE' }));
    });

    it('routes AI draft requests through AiTextService with hrms.ai_jd and enforces humanReviewRequired', async () => {
      const access: any = { assertAccess: jest.fn().mockResolvedValue({ isOwner: true }) };
      const aiText: any = {
        generate: jest.fn().mockResolvedValue({ text: '## Senior Frontend Engineer\n- Build accessible UIs' }),
      };
      const svc = new HrmsRecruitmentService(
        {} as any,
        access,
        makeAudit() as any,
        {} as any,
        undefined,
        undefined,
        undefined,
        undefined,
        aiText,
      );

      const res = await svc.generateAiDraft('user-1', 'ws-1', {
        kind: 'JOB_DESCRIPTION',
        prompt: 'Write a JD for a Senior Frontend Engineer',
      });

      expect(aiText.generate).toHaveBeenCalledWith(
        { userId: 'user-1', workspaceId: 'ws-1' },
        expect.objectContaining({ format: 'markdown' }),
        { feature: 'hrms.ai_jd' },
      );
      expect(res.feature).toBe('hrms.ai_jd');
      expect(res.humanReviewRequired).toBe(true);
      expect(res.disclaimer).toContain('Human review');
      expect(res.draftText).toContain('Senior Frontend Engineer');
    });
  });

  describe('Onboarding Tasks Module Integration & Standalone Fallback', () => {
    const makeOnboardingMocks = (tasksModuleSubscribed: boolean) => {
      let obCounter = 0;
      let taskCounter = 0;
      const prisma: any = {
        $transaction: jest.fn().mockImplementation(async (fn: any) => fn(prisma)),
        employee: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'emp-1',
            employeeCode: 'EMP-0001',
            fullName: 'Rohan Sharma',
            status: 'PROBATION',
            userId: 'user-emp-1',
            departmentId: 'dept-1',
            designationId: 'des-1',
            branchId: 'br-1',
            employmentType: 'FULL_TIME',
            joiningDate: new Date('2026-07-01T00:00:00.000Z'),
            probationEndDate: null,
            primaryManagerEmployee: { userId: 'user-mgr' },
          }),
        },
        hrmsOnboardingTemplate: {
          findFirst: jest.fn().mockResolvedValue(null),
          findMany: jest.fn().mockResolvedValue([]),
        },
        hrmsWorkspaceSettings: {
          findUnique: jest.fn().mockResolvedValue({ defaultProbationDays: 90 }),
        },
        hrmsOnboardingPlan: {
          create: jest.fn().mockResolvedValue({ id: 'plan-1', employeeId: 'emp-1', status: 'IN_PROGRESS' }),
        },
        taskStatus: {
          findFirst: jest.fn().mockResolvedValue({ id: 'status-todo' }),
        },
        task: {
          aggregate: jest.fn().mockResolvedValue({ _max: { taskNumber: 40 } }),
          create: jest.fn().mockImplementation(async ({ data }) => ({ id: `task-${++taskCounter}`, ...data })),
        },
        taskAssignment: {
          create: jest.fn().mockResolvedValue({}),
        },
        hrmsOnboardingTask: {
          create: jest.fn().mockImplementation(async ({ data }) => ({
            id: `ob-${++obCounter}`,
            linkedTaskId: null,
            ...data,
          })),
          update: jest.fn().mockResolvedValue({}),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
      };
      const access: any = {
        assertAccess: jest.fn().mockResolvedValue({
          isOwner: true,
          state: makeSubscriptionState(tasksModuleSubscribed),
        }),
        getSubscriptionState: jest.fn().mockResolvedValue(makeSubscriptionState(tasksModuleSubscribed)),
      };
      return { prisma, access, audit: makeAudit() };
    };

    it('creates linked workspace Tasks with sourceModule=HRMS_ONBOARDING when Tasks module is subscribed', async () => {
      const { prisma, access, audit } = makeOnboardingMocks(true);
      const svc = new HrmsOnboardingService(prisma, access, audit as any, {} as any);

      const res = await svc.startOnboardingPlan('user-hr', 'ws-1', { employeeId: 'emp-1' });

      expect(res.tasks).toHaveLength(5);
      // 3 default items have createWorkspaceTask: true
      expect(prisma.task.create).toHaveBeenCalledTimes(3);
      expect(prisma.task.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            sourceModule: 'HRMS_ONBOARDING',
            statusId: 'status-todo',
          }),
        }),
      );
      expect(prisma.hrmsOnboardingTask.updateMany).toHaveBeenCalledTimes(3);
    });

    it('keeps standalone HR checklists without touching Tasks when Tasks module is not subscribed', async () => {
      const { prisma, access, audit } = makeOnboardingMocks(false);
      const svc = new HrmsOnboardingService(prisma, access, audit as any, {} as any);

      const res = await svc.startOnboardingPlan('user-hr', 'ws-1', { employeeId: 'emp-1' });

      expect(res.tasks).toHaveLength(5);
      expect(prisma.task.create).not.toHaveBeenCalled();
      expect(prisma.hrmsOnboardingTask.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('Performance Weighted Scoring & Non-Auto-Rating Task Insights', () => {
    it('computes exact weighted reference score across evaluation criteria', () => {
      const score = computeWeightedReferenceScore(DEFAULT_CRITERIA_TEMPLATE, {
        DELIVERY: 5,
        QUALITY: 4,
        COLLABORATION: 4,
        GROWTH: 3,
      });
      // (5*40 + 4*25 + 4*20 + 3*15) / 100 = (200 + 100 + 80 + 45) / 100 = 4.25
      expect(score).toBe(4.25);
    });

    it('returns read-only advisory task insights with autoRatingApplied=false and never mutates ratings', async () => {
      const reviewUpdate = jest.fn();
      const prisma: any = {
        $transaction: jest.fn().mockImplementation(async (fn: any) => fn(prisma)),
        employee: {
          findFirst: jest.fn().mockResolvedValue({ id: 'emp-1', fullName: 'Rohan Sharma', userId: 'u-1' }),
        },
        task: {
          findMany: jest.fn().mockResolvedValue([
            { id: 't1', completedAt: new Date('2026-06-05'), dueDate: new Date('2026-06-10') },
            { id: 't2', completedAt: new Date('2026-06-12'), dueDate: new Date('2026-06-10') },
            { id: 't3', completedAt: null, dueDate: new Date('2020-01-01') },
          ]),
        },
        hrmsPerformanceReview: { update: reviewUpdate, create: jest.fn() },
      };
      const access: any = {
        assertAccess: jest.fn().mockResolvedValue({ isOwner: true, state: makeSubscriptionState(true) }),
      };
      const svc = new HrmsPerformanceService(prisma, access, makeAudit() as any);

      const insights = await svc.getEmployeeTaskInsights('user-mgr', 'ws-1', 'emp-1');

      expect(insights.available).toBe(true);
      expect((insights as any).autoRatingApplied).toBe(false);
      expect(insights.disclaimer).toContain('never automatically determine');
      expect(insights.metrics).toEqual({
        totalAssigned: 3,
        completedCount: 2,
        completedOnTimeCount: 1,
        overdueOpenCount: 1,
      });
      expect(reviewUpdate).not.toHaveBeenCalled();
    });
  });

  describe('Learning Department Skill Gap Analysis', () => {
    it('computes exact skill deficits, sorts descending, and matches recommended training programs', async () => {
      const prisma: any = {
        hrmsRoleCompetency: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'comp-ts',
              departmentId: 'dept-eng',
              designationId: null,
              skillId: 'skill-ts',
              requiredLevel: 4,
              isMandatory: true,
              skill: { id: 'skill-ts', code: 'TS', name: 'TypeScript' },
            },
            {
              id: 'comp-sec',
              departmentId: 'dept-eng',
              designationId: null,
              skillId: 'skill-sec',
              requiredLevel: 5,
              isMandatory: true,
              skill: { id: 'skill-sec', code: 'SEC', name: 'AppSec' },
            },
          ]),
        },
        $transaction: jest.fn().mockImplementation(async (fn: any) => fn(prisma)),
        employee: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'e1', fullName: 'A', employeeCode: 'E1', departmentId: 'dept-eng', designationId: 'd1' },
            { id: 'e2', fullName: 'B', employeeCode: 'E2', departmentId: 'dept-eng', designationId: 'd1' },
          ]),
        },
        hrmsEmployeeSkill: {
          findMany: jest.fn().mockResolvedValue([
            { employeeId: 'e1', skillId: 'skill-ts', selfLevel: 3, assessedLevel: 4 },
            { employeeId: 'e2', skillId: 'skill-ts', selfLevel: 2, assessedLevel: 3 },
            { employeeId: 'e1', skillId: 'skill-sec', selfLevel: 2, assessedLevel: 2 },
            { employeeId: 'e2', skillId: 'skill-sec', selfLevel: 1, assessedLevel: null },
          ]),
        },
        hrmsTrainingProgram: {
          findMany: jest.fn().mockResolvedValue([
            { id: 'prog-1', code: 'TRN-SEC', title: 'OWASP Security Bootcamp', linkedSkillIds: ['skill-sec'] },
          ]),
        },
        department: {
          findMany: jest.fn().mockResolvedValue([{ id: 'dept-eng', name: 'Engineering' }]),
        },
      };
      const access: any = { assertAccess: jest.fn().mockResolvedValue({ isOwner: true }) };
      const svc = new HrmsLearningService(prisma, access, makeAudit() as any);

      const result = await svc.getDepartmentSkillGapAnalysis('user-hr', 'ws-1', 'dept-eng');

      expect(result.items).toHaveLength(2);
      // AppSec avg = (2 + 1) / 2 = 1.5, deficit = 5 - 1.5 = 3.5 -> sorted first
      expect(result.items[0]).toMatchObject({
        skillCode: 'SEC',
        averageLevel: 1.5,
        gapScore: 3.5,
        employeesEvaluated: 2,
        employeesBelowTarget: 2,
        recommendedPrograms: [{ id: 'prog-1', code: 'TRN-SEC', title: 'OWASP Security Bootcamp' }],
      });
      // TypeScript avg = (4 + 3) / 2 = 3.5, deficit = 4 - 3.5 = 0.5 -> sorted second
      expect(result.items[1]).toMatchObject({
        skillCode: 'TS',
        averageLevel: 3.5,
        gapScore: 0.5,
        employeesBelowTarget: 1,
        recommendedPrograms: [],
      });
    });
  });

  describe('Grievance Confidentiality, AES-256-GCM Sealing & RBAC Isolation', () => {
    it('isolates HRMS_GRIEVANCES_MANAGE strictly to OWNER and HR_ADMIN and sets OWN scope on submit keys', () => {
      expect(WORKSPACE_ROLE_PERMISSIONS.OWNER).toContain(PermissionKey.HRMS_GRIEVANCES_MANAGE);
      expect(WORKSPACE_ROLE_PERMISSIONS.HR_ADMIN).toContain(PermissionKey.HRMS_GRIEVANCES_MANAGE);

      const excludedRoles = [
        'ADMIN',
        'MANAGER',
        'DEPARTMENT_HEAD',
        'REPORTING_MANAGER',
        'PROJECT_MANAGER',
        'HR_MANAGER',
        'HR_EXECUTIVE',
        'PAYROLL_MANAGER',
        'MEMBER',
      ] as const;
      for (const role of excludedRoles) {
        expect(WORKSPACE_ROLE_PERMISSIONS[role]).not.toContain(PermissionKey.HRMS_GRIEVANCES_MANAGE);
      }

      expect(getDefaultRolePermissionScope('MEMBER', PermissionKey.HRMS_HELPDESK_SUBMIT)).toBe(PermissionScope.OWN);
      expect(getDefaultRolePermissionScope('MEMBER', PermissionKey.HRMS_GRIEVANCES_SUBMIT)).toBe(PermissionScope.OWN);
    });

    it('seals grievance text with AES-256-GCM on create and decrypts round-trip while masking anonymous reporter', async () => {
      const secretBox = new SecretBoxService({ get: (_k: string, def: string) => def } as any);
      let storedRow: any = null;
      const prisma: any = {
        hrmsGrievance: {
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn().mockImplementation(async ({ data }) => {
            storedRow = { id: 'grv-1', createdAt: new Date(), updatedAt: new Date(), ...data };
            return storedRow;
          }),
          update: jest.fn().mockImplementation(async ({ data }) => {
            storedRow = { ...storedRow, ...data };
            return storedRow;
          }),
          findMany: jest.fn().mockImplementation(async () => [
            {
              ...storedRow,
              complainantEmployee: { id: 'emp-rep', employeeCode: 'E01', fullName: 'Hidden Reporter' },
              againstEmployee: null,
            },
          ]),
        },
      };
      const access: any = {
        assertAnyAccess: jest.fn().mockResolvedValue({ isOwner: true }),
        hasPermission: jest.fn().mockResolvedValue(true),
        resolveActorEmployee: jest.fn().mockResolvedValue({ id: 'emp-rep', fullName: 'Hidden Reporter' }),
      };
      const svc = new HrmsAssetsHelpdeskService(prisma, access, makeAudit() as any, secretBox);

      const secretText = 'Confidential workplace harassment incident report';
      await svc.createGrievance('user-1', 'ws-1', {
        category: 'HARASSMENT',
        severity: 'HIGH',
        description: secretText,
        isAnonymous: true,
      });

      expect(storedRow.descriptionEncrypted).toMatch(/^v1\./);
      expect(storedRow.descriptionEncrypted).not.toContain('harassment');
      expect(storedRow.complainantEmployeeId).toBeNull();

      const listed = await svc.listGrievances('user-owner', 'ws-1');
      expect(listed.items).toHaveLength(1);
      expect(listed.items[0].description).toBe(secretText);
      expect(listed.items[0].complainantEmployee).toBeNull();
    });

    it('blocks non-owner HR_ADMIN from managing a grievance filed against themselves (conflict of interest)', async () => {
      const secretBox = new SecretBoxService({ get: (_k: string, def: string) => def } as any);
      const prisma: any = {
        hrmsGrievance: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'grv-coi',
            workspaceId: 'ws-1',
            caseNumber: 'GRV-2026-0002',
            againstEmployeeId: 'emp-hr-admin',
            status: 'SUBMITTED',
            escalationLevel: 1,
          }),
          update: jest.fn().mockImplementation(async ({ data }) => ({
            id: 'grv-coi',
            caseNumber: 'GRV-2026-0002',
            ...data,
          })),
        },
      };
      const access: any = {
        assertAccess: jest.fn().mockResolvedValue({ isOwner: false }),
        resolveActorEmployee: jest.fn().mockResolvedValue({ id: 'emp-hr-admin', fullName: 'HR Admin' }),
      };
      const svc = new HrmsAssetsHelpdeskService(prisma, access, makeAudit() as any, secretBox);

      try {
        await svc.updateOrEscalateGrievance('user-hr', 'ws-1', 'grv-coi', { status: 'DISMISSED' });
        fail('Expected ForbiddenException');
      } catch (err: any) {
        expect(err).toBeInstanceOf(ForbiddenException);
        expect(err.getResponse()?.code).toBe('GRIEVANCE_CONFLICT_OF_INTEREST');
      }

      // A different investigator without conflict can escalate cleanly
      access.resolveActorEmployee.mockResolvedValueOnce({ id: 'emp-other-hr', fullName: 'Other HR' });
      const escalated = await svc.updateOrEscalateGrievance('user-hr-2', 'ws-1', 'grv-coi', {
        escalate: true,
        investigationNotes: 'Escalating to ethics committee',
      });
      expect(escalated.status).toBe('ESCALATED');
      expect(escalated.escalationLevel).toBe(2);
    });
  });

  describe('Offboarding Safeguards (Asset Recovery & Last Owner Rule)', () => {
    const baseCase = {
      id: 'off-1',
      workspaceId: 'ws-1',
      caseNumber: 'OFF-2026-0001',
      employeeId: 'emp-exit',
      separationType: 'RESIGNATION',
      reasonCategory: 'PERSONAL',
      reasonDetails: 'Relocating',
      requestedLastWorkingDate: new Date('2026-08-31T00:00:00.000Z'),
      approvedLastWorkingDate: new Date('2026-08-31T00:00:00.000Z'),
      retentionUntilDate: new Date('2033-08-31T00:00:00.000Z'),
      employee: { id: 'emp-exit', fullName: 'Vikram Rao', userId: 'u-exit' },
      clearanceItems: [{ id: 'ci-1', linkedAssetId: 'asset-1', status: 'PENDING' }],
    };

    it('blocks exit completion with PENDING_ASSET_RECOVERY when a linked company asset is not cleared', async () => {
      const prisma: any = {
        hrmsOffboardingCase: { findFirst: jest.fn().mockResolvedValue(baseCase) },
      };
      const access: any = { assertAccess: jest.fn().mockResolvedValue({ isOwner: true }) };
      const svc = new HrmsOffboardingService(prisma, access, makeAudit() as any);

      try {
        await svc.revokeAccessAndCompleteExit('user-hr', 'ws-1', 'off-1');
        fail('Expected ConflictException');
      } catch (err: any) {
        expect(err).toBeInstanceOf(ConflictException);
        expect(err.getResponse()?.code).toBe('PENDING_ASSET_RECOVERY');
      }
    });

    it('blocks revoking access for the sole active workspace OWNER (SOLE_OWNER_TRANSFER_REQUIRED)', async () => {
      const prisma: any = {
        hrmsOffboardingCase: {
          findFirst: jest.fn().mockResolvedValue({
            ...baseCase,
            clearanceItems: [{ id: 'ci-1', linkedAssetId: 'asset-1', status: 'CLEARED' }],
          }),
        },
        workspaceMembership: {
          findUnique: jest.fn().mockResolvedValue({ role: { key: 'OWNER' } }),
          count: jest.fn().mockResolvedValue(0),
        },
      };
      const access: any = { assertAccess: jest.fn().mockResolvedValue({ isOwner: true }) };
      const svc = new HrmsOffboardingService(prisma, access, makeAudit() as any);

      try {
        await svc.revokeAccessAndCompleteExit('user-hr', 'ws-1', 'off-1');
        fail('Expected ForbiddenException');
      } catch (err: any) {
        expect(err).toBeInstanceOf(ForbiddenException);
        expect(err.getResponse()?.code).toBe('SOLE_OWNER_TRANSFER_REQUIRED');
      }
    });

    it('deactivates membership, marks employee RESIGNED, logs history, and completes case once cleared', async () => {
      const tx = {
        workspaceMembership: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        $transaction: jest.fn().mockImplementation(async (fn: any) => fn(prisma)),
        employee: { update: jest.fn().mockResolvedValue({}) },
        hrmsShiftRosterEntry: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
        hrmsShiftAssignment: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
        leaveRequest: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
        hrmsWorkforceRequest: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) },
        hrmsEmploymentHistory: { create: jest.fn().mockResolvedValue({}) },
        hrmsOffboardingCase: {
          update: jest.fn().mockResolvedValue({ id: 'off-1', status: 'COMPLETED', accessRevokedAt: new Date() }),
        },
      };
      const prisma: any = {
        hrmsOffboardingCase: {
          findFirst: jest.fn().mockResolvedValue({
            ...baseCase,
            clearanceItems: [{ id: 'ci-1', linkedAssetId: 'asset-1', status: 'CLEARED' }],
          }),
        },
        workspaceMembership: {
          findUnique: jest.fn().mockResolvedValue({ role: { key: 'MEMBER' } }),
        },
        $transaction: jest.fn((fn: any) => fn(tx)),
      };
      const access: any = { assertAccess: jest.fn().mockResolvedValue({ isOwner: true }) };
      const audit = makeAudit();
      const svc = new HrmsOffboardingService(prisma, access, audit as any);

      const res = await svc.revokeAccessAndCompleteExit('user-hr', 'ws-1', 'off-1');

      expect(res.status).toBe('COMPLETED');
      expect(tx.workspaceMembership.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ workspaceId: 'ws-1', userId: 'u-exit' }),
          data: expect.objectContaining({ status: 'DEACTIVATED', taskAssignmentEligible: false }),
        }),
      );
      expect(tx.employee.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'emp-exit' },
          data: expect.objectContaining({ status: 'RESIGNED' }),
        }),
      );
      expect(tx.hrmsEmploymentHistory.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({ employeeId: 'emp-exit', changeType: 'RESIGNED' }),
        }),
      );
      expect(audit.log).toHaveBeenCalledWith(expect.objectContaining({ action: 'OFFBOARDING_COMPLETED_ACCESS_REVOKED' }));
    });
  });
});
