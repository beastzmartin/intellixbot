import { ConfigService } from '@nestjs/config';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { TaskConfigurationService } from '../../src/modules/task-settings/services/task-configuration.service';
import { TaskSettingsService } from '../../src/modules/task-settings/services/task-settings.service';
import { TaskRemindersService } from '../../src/modules/task-settings/services/task-reminders.service';
import {
  resolveDueDateWithDefaultTime,
  classifyWorkloadTier,
  normalizeAndCapReminderIntervals,
} from '../../src/modules/task-settings/task-settings.constants';
import { ChecklistsService } from '../../src/modules/checklists/services/checklists.service';
import { WorkloadService } from '../../src/modules/workload/services/workload.service';
import { TimeTrackingService } from '../../src/modules/time-tracking/services/time-tracking.service';
import { CustomFieldsService } from '../../src/modules/custom-fields/services/custom-fields.service';
import { IntellixService } from '../../src/modules/auth/providers/intellix/intellix.service';

describe('Part 23: Advanced Task Settings & Centralized Configuration Engine', () => {
  describe('Configuration Hierarchy & Mandatory Floors', () => {
    it('prevents project and personal overrides from weakening mandatory workspace security and governance floors', async () => {
      const mockPrisma: any = {
        workspace: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ws-1',
            timezone: 'Asia/Kolkata',
            name: 'Acme',
            status: 'ACTIVE',
          }),
        },
        workspaceSettings: { findUnique: jest.fn().mockResolvedValue(null) },
        approvalSettings: { findUnique: jest.fn().mockResolvedValue(null) },
        workspaceTaskPolicy: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'pol-1',
            workspaceId: 'ws-1',
            maxRemindersPerTask: 2,
            defaultReminderMode: 'REMINDERS',
            defaultReminderIntervals: '[60,1440]',
            allowCreatorReminderOverride: true,
            reminderSmartSuggestEnabled: true,
            reminderChannels: '["WHATSAPP","IN_APP"]',
            approvalMasterEnabled: true,
            defaultApprovalWorkflowId: null,
            requireCommentOnApprove: false,
            requireCommentOnReject: true,
            blockCompletionOnPendingApproval: true,
            checklistShowPage: true,
            checklistAutoCompleteTask: 'OFF',
            checklistBlockCompletionOpen: true,
            checklistRequireApprovalItem: true,
            checklistReviewerStrategy: 'TASK_CREATOR',
            checklistDefaultReviewerUserId: null,
            checklistAllowSelfApproval: false,
            checklistRequireProof: true,
            checklistAllowedProofTypes: '["PHOTO"]',
            checklistProofCustomSchema: null,
            checklistAllowItemOverride: true,
            defaultDueTime: '19:00',
            defaultDueTimePreset: '7PM',
            allowPersonalDueTimeOverride: false,
            defaultTaskViewFilter: 'MY_OPEN',
            workloadFreeMax: 0,
            workloadBalancedMin: 1,
            workloadBalancedMax: 5,
            workloadBusyMin: 6,
            workloadBusyMax: 9,
            workloadOverloadedMin: 10,
            workloadCalculationMode: 'TASK_COUNT',
            workloadIncludedCategories: '["NOT_STARTED","ACTIVE"]',
            workloadIncludedStatusIds: null,
            workloadIncludeSubtasks: false,
            workloadPriorityWeights: '{"URGENT":3,"HIGH":2,"MEDIUM":1,"LOW":0.5}',
            workloadOverloadAction: 'WARN',
            timeTrackingEnabled: true,
            autoStartTimerOnInProgress: true,
            allowSimultaneousTimers: false,
            autoPauseRunningTimers: true,
            requireEstimateForAutoTrack: false,
            requireApprovalForManualEdits: false,
            timeAlertPercent1: 75,
            timeAlertPercent2: 100,
            timeAlertOnExceeded: true,
            trackingRulePriorityStrategy: 'SPECIFICITY',
          }),
        },
        scopedTaskConfigOverride: {
          findMany: jest.fn().mockResolvedValue([
            {
              scopeType: 'PROJECT',
              scopeId: 'proj-1',
              settingsJson: JSON.stringify({
                maxRemindersPerTask: 5,
                approvalMasterEnabled: false,
                checklistBlockCompletionOpen: false,
                checklistRequireApprovalItem: false,
                checklistRequireProof: false,
                checklistAllowSelfApproval: true,
                defaultDueTime: '17:00',
              }),
            },
          ]),
        },
        userWorkspacePreference: {
          findUnique: jest.fn().mockResolvedValue({
            userId: 'user-1',
          }),
        },
        userWorkspaceState: {
          findUnique: jest.fn().mockResolvedValue({ defaultDueTimeOverride: '09:00' }),
        },
      };

      const mockAuthz: any = { can: jest.fn().mockResolvedValue(true) };
      const configService = new TaskConfigurationService(mockPrisma, mockAuthz);

      const resolved = await configService.resolveEffectiveConfiguration({
        workspaceId: 'ws-1',
        projectId: 'proj-1',
        userId: 'user-1',
      });

      expect(resolved.effective.maxRemindersPerTask).toBe(2);
      expect(resolved.sources.maxRemindersPerTask).toBe('RESTRICTED_BY_ADMIN');
      expect(resolved.effective.approvalMasterEnabled).toBe(true);
      expect(resolved.sources.approvalMasterEnabled).toBe('RESTRICTED_BY_ADMIN');
      expect(resolved.effective.checklistBlockCompletionOpen).toBe(true);
      expect(resolved.sources.checklistBlockCompletionOpen).toBe('RESTRICTED_BY_ADMIN');
      expect(resolved.effective.checklistRequireProof).toBe(true);
      expect(resolved.sources.checklistRequireProof).toBe('RESTRICTED_BY_ADMIN');
      expect(resolved.effective.checklistAllowSelfApproval).toBe(false);
      expect(resolved.sources.checklistAllowSelfApproval).toBe('RESTRICTED_BY_ADMIN');
      expect(resolved.effective.defaultDueTime).toBe('17:00');
      expect(resolved.sources.defaultDueTime).toBe('RESTRICTED_BY_ADMIN');
    });
  });

  describe('Reminders, Recipient Resolution & Dedicated Intellix Template', () => {
    it('caps duplicate intervals closest to due date and excludes creators, watchers, and inactive members', async () => {
      const capped = normalizeAndCapReminderIntervals([2880, 1440, 1440, 60, 30], 2);
      expect(capped).toEqual({
        intervals: [30, 60],
        truncated: true,
        removedDuplicates: true,
      });

      const mockPrisma: any = {
        task: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'task-1',
            workspaceId: 'ws-1',
            createdBy: 'user-creator',
            departmentId: 'dept-1',
            assignments: [{ userId: 'user-emp1' }],
            departments: [{ departmentId: 'dept-1' }],
          }),
        },
        departmentMember: {
          findMany: jest.fn().mockResolvedValue([
            { userId: 'user-emp1' }, // overlaps direct assignment
            { userId: 'user-emp2' },
            { userId: 'user-inactive' },
          ]),
        },
        workspaceMembership: {
          findMany: jest.fn().mockResolvedValue([
            {
              userId: 'user-emp1',
              user: { id: 'user-emp1', displayName: 'Emp One', phoneNumber: '+919900112233', status: 'ACTIVE' },
              role: { key: 'MEMBER' },
            },
            {
              userId: 'user-emp2',
              user: { id: 'user-emp2', displayName: 'Emp Two', phoneNumber: '+919900112244', status: 'ACTIVE' },
              role: { key: 'MEMBER' },
            },
          ]),
        },
      };

      const remindersService = new TaskRemindersService(
        mockPrisma,
        {} as any,
        {} as any,
        {} as any,
      );

      const recipients = await remindersService.resolveResponsibleRecipients('task-1');
      expect(recipients.map((r) => r.userId)).toEqual(['user-emp1', 'user-emp2']);
      expect(recipients.some((r) => r.userId === 'user-creator')).toBe(false);
    });

    it('fails cleanly with CONFIGURATION_ERROR when INTELLIX_TASK_REMINDER_TEMPLATE is unconfigured and never uses authentication_template', async () => {
      const mockConfig = {
        get: jest.fn((key: string, defaultValue: unknown) => {
          if (key === 'intellix.apiUrl') return 'https://crmapi.intellixapi.com/api/meta';
          if (key === 'intellix.apiVersion') return 'v19.0';
          if (key === 'intellix.phoneNumberId') return '1394502523753822';
          if (key === 'intellix.accessToken') return 'test_token';
          if (key === 'intellix.authTemplate') return 'authentication_template';
          if (key === 'intellix.taskReminderTemplate') return '';
          return defaultValue;
        }),
      } as unknown as ConfigService;

      const intellix = new IntellixService(mockConfig);
      const res = await intellix.sendTaskReminderTemplate({
        recipientPhoneNumber: '919876543210',
        recipientName: 'Muzammil',
        taskKey: 'DEV-101',
        taskTitle: 'Finish deployment',
        dueDateFormatted: 'Dec 1, 7:00 PM',
        intervalLabel: '1 hour before',
        projectOrWorkspaceName: 'Core Platform',
        taskUrl: 'https://app.example.com/tasks/t1',
      });

      expect(res.success).toBe(false);
      expect(res.status).toBe('CONFIGURATION_ERROR');
      expect(res.errorCode).toBe('TASK_REMINDER_TEMPLATE_NOT_CONFIGURED');
    });
  });

  describe('Default Due Time & Workload Validation / Deduplication', () => {
    it('applies workspace due time in workspace timezone for date-only input and preserves explicit time', () => {
      const dateOnly = resolveDueDateWithDefaultTime('2026-12-01', '19:00', 'Asia/Kolkata');
      expect(dateOnly.appliedDefaultTime).toBe(true);
      expect(dateOnly.date?.toISOString()).toBe('2026-12-01T13:30:00.000Z');

      const explicit = resolveDueDateWithDefaultTime(
        '2026-12-01T10:15:00.000Z',
        '19:00',
        'Asia/Kolkata',
      );
      expect(explicit.appliedDefaultTime).toBe(false);
      expect(explicit.date?.toISOString()).toBe('2026-12-01T10:15:00.000Z');
    });

    it('rejects overlapping workload thresholds via TaskSettingsService', async () => {
      const mockPrisma: any = {
        workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ id: 'm1', status: 'ACTIVE' }) },
      };
      const mockAuthz: any = { can: jest.fn().mockResolvedValue(true) };
      const mockConfigService: any = {
        ensureWorkspacePolicyRecord: jest.fn().mockResolvedValue({ policy: {} }),
        resolveEffectiveConfiguration: jest.fn().mockResolvedValue({
          effective: {
            workloadFreeMax: 0,
            workloadBalancedMin: 1,
            workloadBalancedMax: 5,
            workloadBusyMin: 6,
            workloadBusyMax: 9,
            workloadOverloadedMin: 10,
            workloadCalculationMode: 'TASK_COUNT',
            workloadIncludedCategories: ['NOT_STARTED', 'ACTIVE'],
            workloadIncludeSubtasks: false,
            workloadPriorityWeights: {},
            workloadOverloadAction: 'WARN',
          },
        }),
      };

      const svc = new TaskSettingsService(mockPrisma, mockAuthz, mockConfigService);
      await expect(
        svc.updateWorkloadPolicy('user-1', 'ws-1', {
          workloadBalancedMin: 1,
          workloadBalancedMax: 6,
          workloadBusyMin: 5, // overlaps balancedMax = 6!
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('deduplicates multi-assigned tasks in WorkloadService and blocks over-capacity assignments when policy is BLOCK', async () => {
      expect(
        classifyWorkloadTier(0, {
          workloadFreeMax: 0,
          workloadBalancedMin: 1,
          workloadBalancedMax: 2,
          workloadBusyMin: 3,
          workloadBusyMax: 3,
          workloadOverloadedMin: 4,
        }),
      ).toBe('FREE');

      const mockPrisma: any = {
        workspaceMembership: {
          findMany: jest.fn().mockResolvedValue([
            {
              userId: 'u-busy',
              user: {
                id: 'u-busy',
                displayName: 'Busy Lead',
                email: 'b@x.com',
                avatarUrl: null,
                departmentMemberships: [{ departmentId: 'dept-1', department: { id: 'dept-1', name: 'Eng' } }],
              },
            },
            {
              userId: 'u-free',
              user: {
                id: 'u-free',
                displayName: 'Free Teammate',
                email: 'f@x.com',
                avatarUrl: null,
                departmentMemberships: [],
              },
            },
          ]),
        },
        task: {
          findMany: jest.fn().mockResolvedValue([
            // Task assigned BOTH directly and via dept-1 — must count ONCE!
            {
              id: 't1',
              workspaceId: 'ws-1',
              taskKey: 'T-1',
              title: 'One',
              departmentId: 'dept-1',
              priority: 'MEDIUM',
              estimatedMinutes: 60,
              assignments: [{ userId: 'u-busy' }],
              departments: [{ departmentId: 'dept-1' }],
              timeEntries: [],
              status: { id: 's1', name: 'Active', color: '#000', category: 'ACTIVE' },
            },
            {
              id: 't2',
              workspaceId: 'ws-1',
              taskKey: 'T-2',
              title: 'Two',
              departmentId: null,
              priority: 'MEDIUM',
              estimatedMinutes: 60,
              assignments: [{ userId: 'u-busy' }],
              departments: [],
              timeEntries: [],
              status: { id: 's1', name: 'Active', color: '#000', category: 'ACTIVE' },
            },
            {
              id: 't3',
              workspaceId: 'ws-1',
              taskKey: 'T-3',
              title: 'Three',
              departmentId: null,
              priority: 'MEDIUM',
              estimatedMinutes: 60,
              assignments: [{ userId: 'u-busy' }],
              departments: [],
              timeEntries: [],
              status: { id: 's1', name: 'Active', color: '#000', category: 'ACTIVE' },
            },
          ]),
        },
        workingCalendar: { findMany: jest.fn().mockResolvedValue([]) },
      };
      const mockAuthz: any = { assertPermission: jest.fn().mockResolvedValue(true) };
      const mockConfig: any = {
        resolveEffectiveConfiguration: jest.fn().mockResolvedValue({
          effective: {
            workloadFreeMax: 0,
            workloadBalancedMin: 1,
            workloadBalancedMax: 2,
            workloadBusyMin: 3,
            workloadBusyMax: 3,
            workloadOverloadedMin: 4,
            workloadCalculationMode: 'TASK_COUNT',
            workloadIncludedCategories: ['ACTIVE'],
            workloadIncludedStatusIds: [],
            workloadIncludeSubtasks: false,
            workloadPriorityWeights: { MEDIUM: 1 },
            workloadOverloadAction: 'BLOCK',
          },
        }),
      };

      // PHX-004: workload reads require a project-access resolver (fail closed without it).
      const projectAccess: any = { getAccessibleProjectIds: jest.fn().mockResolvedValue([]) };
      const workloadService = new WorkloadService(mockPrisma, mockAuthz, mockConfig, projectAccess);
      const evaluation = await workloadService.evaluateAssignmentWorkload('u-admin', 'ws-1', {
        assigneeIds: ['u-busy'],
      });

      expect(evaluation.evaluated[0].currentLoad).toBe(3); // t1 counted once, not twice
      expect(evaluation.evaluated[0].projectedLoad).toBe(4);
      expect(evaluation.evaluated[0].projectedTier).toBe('OVERLOADED');
      expect(evaluation.blocked).toBe(true);
      expect(evaluation.suggestedAlternatives[0].userId).toBe('u-free');
    });
  });

  describe('Checklist Proof, Anti-Self-Approval, Time Tracking Rules & Custom Fields', () => {
    it('enforces checklist proof validation and blocks self-approval by non-owner reviewers', async () => {
      const mockPrisma: any = {
        checklistItem: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ci-1',
            title: 'Verify receipt',
            completedBy: 'user-worker',
            checklist: {
              workspaceId: 'ws-1',
              taskId: 't-1',
              task: { id: 't-1', workspaceId: 'ws-1', projectId: null, departmentId: null, title: 'T1' },
            },
            submissions: [{ submittedById: 'user-worker', version: 1 }],
          }),
        },
        workspace: { findUnique: jest.fn().mockResolvedValue({ ownerId: 'user-owner' }) },
      };
      const mockAuthz: any = {
        assertPermission: jest.fn().mockResolvedValue(true),
        can: jest.fn().mockResolvedValue(true),
      };
      const mockConfig: any = {
        resolveEffectiveConfiguration: jest.fn().mockResolvedValue({
          effective: {
            checklistRequireProof: true,
            checklistRequireApprovalItem: true,
            checklistAllowSelfApproval: false,
            checklistAllowedProofTypes: ['COMMENT'],
          },
        }),
      };

      const checklistsService = new ChecklistsService(mockPrisma, mockAuthz, mockConfig);
      await expect(
        checklistsService.submitItemProof('user-worker', 'ci-1', { proofType: 'COMMENT', comment: '' }),
      ).rejects.toThrow(BadRequestException);

      await expect(
        checklistsService.reviewChecklistItem('user-worker', 'ci-1', { decision: 'APPROVE' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('auto-starts and stops AUTO timers once when entering/exiting In Progress', async () => {
      const createdTimers: any[] = [];
      const mockPrisma: any = {
        task: {
          findUnique: jest.fn().mockResolvedValue({
            id: 't-1',
            workspaceId: 'ws-1',
            deletedAt: null,
            estimatedMinutes: 120,
            assignments: [{ userId: 'u-1' }],
            departments: [],
          }),
        },
        timeEntry: {
          findFirst: jest.fn().mockImplementation(async () => (createdTimers.length ? createdTimers[0] : null)),
          findMany: jest.fn().mockImplementation(async () => createdTimers),
          create: jest.fn().mockImplementation(async ({ data }) => {
            const entry = { id: 'te-1', ...data };
            createdTimers.push(entry);
            return entry;
          }),
          update: jest.fn().mockImplementation(async ({ data }) => ({ ...createdTimers[0], ...data })),
        },
      };
      const mockConfig: any = {
        resolveEffectiveConfiguration: jest.fn().mockResolvedValue({
          effective: {
            timeTrackingEnabled: true,
            autoStartTimerOnInProgress: true,
            allowSimultaneousTimers: false,
            autoPauseRunningTimers: false,
            requireEstimateForAutoTrack: true,
          },
        }),
      };
      const mockSettings: any = {
        matchTimeTrackingRuleForTask: jest.fn().mockResolvedValue({
          id: 'rule-1',
          name: 'Auto Engineering Log',
          isBillableDefault: true,
        }),
      };

      const timeService = new TimeTrackingService(
        mockPrisma,
        { assertPermission: jest.fn(), can: jest.fn() } as any,
        { logEvent: jest.fn() } as any,
        mockConfig,
        mockSettings,
      );

      await timeService.handleTaskStatusTransition('t-1', 'u-1', 'NOT_STARTED', 'ACTIVE');
      expect(mockPrisma.timeEntry.create).toHaveBeenCalledTimes(1);
      expect(createdTimers[0].entryType).toBe('AUTO');

      await timeService.handleTaskStatusTransition('t-1', 'u-1', 'NOT_STARTED', 'ACTIVE');
      expect(mockPrisma.timeEntry.create).toHaveBeenCalledTimes(1); // deduplicated

      await timeService.handleTaskStatusTransition('t-1', 'u-1', 'ACTIVE', 'DONE');
      expect(mockPrisma.timeEntry.update).toHaveBeenCalledTimes(1);
    });

    it('defaults Custom Fields to INTERNAL visibility, safely evaluates formulas, and validates typed inputs', () => {
      const fieldsService = new CustomFieldsService({} as any, {} as any);

      expect(
        fieldsService.evaluateFormulaExpression('{hours} * {rate} + 50', { hours: 10, rate: 20 }),
      ).toBe(250);
      expect(fieldsService.evaluateFormulaExpression('process.exit(1)', {})).toBeNull();

      expect(() =>
        fieldsService.validateValueForField(
          { name: 'Completion %', fieldType: 'PERCENTAGE', isRequired: true },
          '150',
        ),
      ).toThrow(BadRequestException);

      expect(() =>
        fieldsService.validateValueForField(
          { name: 'Client Email', fieldType: 'EMAIL', isRequired: false },
          'user@example.com',
        ),
      ).not.toThrow();
    });
  });

  describe('Approval Rule Matcher', () => {
    it('evaluates matching conditions in simulateApprovalRule', async () => {
      const mockPrisma: any = {
        workspaceMembership: { findUnique: jest.fn().mockResolvedValue({ id: 'm1', status: 'ACTIVE' }) },
        taskApprovalRule: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'rule-1',
            workspaceId: 'ws-1',
            name: 'Urgent High Sign-Off',
            triggerMode: 'ON_COMPLETION',
            matchConditions: JSON.stringify({ priorities: ['URGENT', 'HIGH'], projectIds: ['p-1'] }),
            triggerStatusIds: '[]',
            approverConfig: JSON.stringify({ approverType: 'PROJECT_OWNER' }),
          }),
        },
      };
      const svc = new TaskSettingsService(
        mockPrisma,
        { can: jest.fn().mockResolvedValue(true) } as any,
        {} as any,
      );

      const matchRes = await svc.simulateApprovalRule('u-1', 'ws-1', 'rule-1', {
        priority: 'URGENT',
        projectId: 'p-1',
      });
      expect(matchRes.matched).toBe(true);

      const missRes = await svc.simulateApprovalRule('u-1', 'ws-1', 'rule-1', {
        priority: 'LOW',
        projectId: 'p-1',
      });
      expect(missRes.matched).toBe(false);
    });
  });
});
