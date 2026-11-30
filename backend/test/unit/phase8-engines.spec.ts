import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException, BadRequestException, NotFoundException } from '@nestjs/common';
import { AutomationsService } from '../../src/modules/automations/services/automations.service';
import { ApprovalsService } from '../../src/modules/approvals/services/approvals.service';
import { AnalyticsService } from '../../src/modules/analytics/services/analytics.service';
import { ReportsService } from '../../src/modules/reports/services/reports.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { OutboxService } from '../../src/modules/events/services/outbox.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { AuditService } from '../../src/modules/audit/audit.service';
import { ReportCategory } from '../../src/modules/reports/dto/report.dto';

describe('Phase 8 Engines Unit & Security Suite', () => {
  let automationsService: AutomationsService;
  let approvalsService: ApprovalsService;
  let analyticsService: AnalyticsService;
  let reportsService: ReportsService;

  const mockPrisma = {
    automationRule: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    automationRuleVersion: {
      create: jest.fn(),
    },
    automationExecution: {
      create: jest.fn(),
      findMany: jest.fn(),
    },
    automationActionExecution: {
      create: jest.fn(),
    },
    approvalWorkflow: {
      create: jest.fn(),
      findMany: jest.fn(),
      findUnique: jest.fn(),
    },
    approvalRequest: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
    },
    approvalDecision: {
      upsert: jest.fn(),
      findMany: jest.fn(),
    },
    workspaceMembership: {
      findUnique: jest.fn(),
    },
    task: {
      findMany: jest.fn(),
      findUnique: jest.fn(),
      update: jest.fn(),
      count: jest.fn(),
    },
    taskActivity: {
      create: jest.fn(),
    },
    taskStatus: {
      findFirst: jest.fn().mockResolvedValue({ id: 'status-done', category: 'DONE' }),
    },
    approvalSettings: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'app-set-1',
        workspaceId: 'ws-1',
        enabled: true,
        allowSelfApproval: false,
      }),
      create: jest.fn().mockResolvedValue({
        id: 'app-set-1',
        workspaceId: 'ws-1',
        enabled: true,
        allowSelfApproval: false,
      }),
    },
    workspace: {
      findUnique: jest.fn().mockResolvedValue({ id: 'ws-1', ownerId: 'user-owner' }),
    },
    approvalAuditLog: {
      create: jest.fn(),
    },
    timeEntry: {
      findMany: jest.fn(),
    },
    reportDefinition: {
      create: jest.fn(),
      findMany: jest.fn(),
      findFirst: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    reportRun: {
      create: jest.fn(),
    },
    reportExport: {
      create: jest.fn(),
      findUnique: jest.fn(),
    },
  };

  const mockOutbox = {
    recordEvent: jest.fn().mockResolvedValue({ id: 'evt-1' }),
  };

  const mockAuthz = {
    assertPermission: jest.fn().mockResolvedValue(true),
    hasPermission: jest.fn().mockResolvedValue(true),
  };

  const mockAudit = {
    logEvent: jest.fn().mockResolvedValue(undefined),
  };

  beforeAll(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AutomationsService,
        ApprovalsService,
        AnalyticsService,
        ReportsService,
        { provide: PrismaService, useValue: mockPrisma },
        { provide: OutboxService, useValue: mockOutbox },
        { provide: AuthorizationService, useValue: mockAuthz },
        { provide: AuditService, useValue: mockAudit },
      ],
    }).compile();

    automationsService = module.get<AutomationsService>(AutomationsService);
    approvalsService = module.get<ApprovalsService>(ApprovalsService);
    analyticsService = module.get<AnalyticsService>(AnalyticsService);
    reportsService = module.get<ReportsService>(ReportsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  describe('ReportsService - Formula Injection & Formatting Security', () => {
    it('should sanitize formula injection characters by prepending single quote', () => {
      expect(reportsService.sanitizeSpreadsheetCell('=1+1')).toBe("'=1+1");
      expect(reportsService.sanitizeSpreadsheetCell('+cmd|')).toBe("'+cmd|");
      expect(reportsService.sanitizeSpreadsheetCell('-calc')).toBe("'-calc");
      expect(reportsService.sanitizeSpreadsheetCell('@SUM(A1:A10)')).toBe("'@SUM(A1:A10)");
      expect(reportsService.sanitizeSpreadsheetCell('\tmaliciousTab')).toBe("'\tmaliciousTab");
      expect(reportsService.sanitizeSpreadsheetCell('\rmaliciousCR')).toBe("'\rmaliciousCR");
    });

    it('should allow normal benign values to pass through without modification', () => {
      expect(reportsService.sanitizeSpreadsheetCell('Normal Task Title')).toBe('Normal Task Title');
      expect(reportsService.sanitizeSpreadsheetCell(100)).toBe(100);
      expect(reportsService.sanitizeSpreadsheetCell(true)).toBe(true);
      expect(reportsService.sanitizeSpreadsheetCell(null)).toBe('');
      expect(reportsService.sanitizeSpreadsheetCell(undefined)).toBe('');
    });

    it('should return pre-configured standard reports', () => {
      const standards = reportsService.getStandardReports('ws-1');
      expect(standards.length).toBeGreaterThanOrEqual(4);
      expect(standards.some((s) => s.id === 'std-task-summary')).toBe(true);
      expect(standards.some((s) => s.id === 'std-dept-progress')).toBe(true);
    });
  });

  describe('ApprovalsService - Multi-Stage & Self-Approval Security', () => {
    it('should block self-approval when requester is not supreme workspace owner', async () => {
      mockPrisma.approvalRequest.findUnique.mockResolvedValueOnce({
        id: 'req-1',
        workspaceId: 'ws-1',
        requestedById: 'user-1',
        status: 'PENDING',
        currentStage: 1,
        totalStages: 2,
        workflow: null,
      });

      mockPrisma.workspaceMembership.findUnique.mockResolvedValueOnce({
        role: { key: 'MEMBER' }, // Not OWNER
      });

      await expect(
        approvalsService.submitDecision('user-1', 'req-1', {
          decision: 'APPROVE',
          comment: 'Approving my own task',
        }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('should allow self-approval if user is verified supreme workspace OWNER', async () => {
      mockPrisma.approvalRequest.findUnique.mockResolvedValueOnce({
        id: 'req-1',
        workspaceId: 'ws-1',
        requestedById: 'user-owner',
        taskId: 'task-1',
        status: 'PENDING',
        currentStage: 1,
        totalStages: 1,
        workflow: null,
      });

      mockPrisma.workspaceMembership.findUnique.mockResolvedValueOnce({
        role: { key: 'OWNER' },
      });

      mockPrisma.approvalDecision.upsert.mockResolvedValueOnce({
        id: 'dec-1',
        decision: 'APPROVE',
      });

      mockPrisma.approvalRequest.update.mockResolvedValueOnce({
        id: 'req-1',
        status: 'APPROVED',
      });

      const res = await approvalsService.submitDecision('user-owner', 'req-1', {
        decision: 'APPROVE',
        comment: 'Owner final sign-off',
      });

      expect(res.status).toBe('APPROVED');
      expect(mockOutbox.recordEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'approval.approved',
          workspaceId: 'ws-1',
        }),
      );
    });

    it('should mark request as CHANGES_REQUESTED when decider requests revision', async () => {
      mockPrisma.approvalRequest.findUnique.mockResolvedValueOnce({
        id: 'req-2',
        workspaceId: 'ws-1',
        requestedById: 'user-author',
        taskId: 'task-2',
        status: 'PENDING',
        currentStage: 1,
        totalStages: 2,
        workflow: null,
      });

      mockPrisma.approvalDecision.upsert.mockResolvedValueOnce({
        id: 'dec-2',
        decision: 'REQUEST_CHANGES',
      });

      mockPrisma.approvalRequest.update.mockResolvedValueOnce({
        id: 'req-2',
        status: 'CHANGES_REQUESTED',
      });

      const res = await approvalsService.submitDecision('user-reviewer', 'req-2', {
        decision: 'REQUEST_CHANGES',
        comment: 'Please update documentation before sign-off',
      });

      expect(res.status).toBe('CHANGES_REQUESTED');
      expect(mockOutbox.recordEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'approval.changes_requested',
        }),
      );
    });
  });

  describe('AutomationsService - Simulation & Condition Evaluation', () => {
    it('should simulate rule conditions against sample task without mutations', async () => {
      mockPrisma.task.findUnique.mockResolvedValueOnce({
        id: 'task-1',
        title: 'Critical crash',
        priority: 'URGENT',
        workspaceId: 'ws-1',
        status: { name: 'BACKLOG', category: 'NOT_STARTED' },
        assignments: [],
      });

      const result = await automationsService.simulateRule('user-1', {
        taskId: 'task-1',
        triggerType: 'TASK_CREATED',
        conditions: [
          { field: 'priority', operator: 'EQUALS', value: 'URGENT' },
        ],
        actions: [
          { actionType: 'UPDATE_TASK_STATUS', config: { status: 'IN_PROGRESS' } },
        ],
      });

      expect(result.conditionsPassed).toBe(true);
      expect(result.actionsPlanned.length).toBe(1);
      expect(result.actionsPlanned[0].willExecute).toBe(true);
    });

    it('should report condition failure when task attributes do not match', async () => {
      mockPrisma.task.findUnique.mockResolvedValueOnce({
        id: 'task-2',
        title: 'Minor typo',
        priority: 'LOW',
        workspaceId: 'ws-1',
        status: { name: 'BACKLOG', category: 'NOT_STARTED' },
        assignments: [],
      });

      const result = await automationsService.simulateRule('user-1', {
        taskId: 'task-2',
        triggerType: 'TASK_CREATED',
        conditions: [
          { field: 'priority', operator: 'EQUALS', value: 'URGENT' },
        ],
        actions: [
          { actionType: 'UPDATE_TASK_STATUS', config: { status: 'IN_PROGRESS' } },
        ],
      });

      expect(result.conditionsPassed).toBe(false);
      expect(result.actionsPlanned.length).toBe(0);
    });
  });

  describe('AnalyticsService - Zero-Denominator Safety', () => {
    it('should safely return 0 completion rate when total tasks is 0 without throwing or NaN', async () => {
      mockPrisma.task.findMany.mockResolvedValueOnce([]);
      mockPrisma.task.count.mockResolvedValueOnce(0);
      mockPrisma.timeEntry.findMany.mockResolvedValueOnce([]);

      const metrics = await analyticsService.getPersonalAnalytics('user-new', {
        workspaceId: 'ws-1',
      });

      expect(metrics.totalTasks).toBe(0);
      expect(metrics.completionRate).toBe(0);
      expect(Number.isNaN(metrics.completionRate)).toBe(false);
      expect(metrics.activeCount).toBe(0);
      expect(metrics.totalTrackedHours).toBe(0);
    });
  });

  describe('Cross-Tenant Security Boundary Isolation', () => {
    it('should reject access when user requests report from a different workspace', async () => {
      mockPrisma.reportDefinition.findFirst.mockResolvedValueOnce(null);

      await expect(
        reportsService.getReport('workspace-tenant-A', 'report-tenant-B'),
      ).rejects.toThrow(NotFoundException);
    });

    it('should reject approval request review across workspace boundaries', async () => {
      mockPrisma.approvalRequest.findUnique.mockResolvedValueOnce(null);

      await expect(
        approvalsService.getRequestDetails('user-1', 'req-tenant-B'),
      ).rejects.toThrow(NotFoundException);
    });
  });
});
