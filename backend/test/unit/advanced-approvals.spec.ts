import { Test, TestingModule } from '@nestjs/testing';
import { ApprovalsService } from '../../src/modules/approvals/services/approvals.service';
import { PrismaService } from '../../src/core/database/prisma.service';
import { AuthorizationService } from '../../src/modules/rbac/services/authorization.service';
import { OutboxService } from '../../src/modules/events/services/outbox.service';
import { ForbiddenException, BadRequestException, NotFoundException } from '@nestjs/common';

describe('Advanced Approvals & Workflow Engine (Unit)', () => {
  let service: ApprovalsService;
  let prisma: any;
  let authz: any;
  let outbox: any;

  const mockWorkspaceId = 'ws-acme-100';
  const mockUserId = 'usr-lead-1';
  const mockRequesterId = 'usr-emp-2';
  const mockTaskId = 'task-auth-401';

  beforeEach(async () => {
    prisma = {
      approvalWorkflow: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      approvalWorkflowVersion: {
        create: jest.fn(),
      },
      approvalRequest: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
        count: jest.fn(),
      },
      approvalDecision: {
        upsert: jest.fn(),
        findMany: jest.fn(),
      },
      approvalSubmission: {
        create: jest.fn(),
      },
      approvalComment: {
        create: jest.fn(),
        findMany: jest.fn(),
      },
      approvalDelegation: {
        create: jest.fn(),
        findMany: jest.fn(),
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      approvalSettings: {
        findUnique: jest.fn(),
        create: jest.fn(),
        upsert: jest.fn(),
      },
      approvalAuditLog: {
        create: jest.fn(),
      },
      task: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
      taskActivity: {
        create: jest.fn(),
      },
      taskStatus: {
        findFirst: jest.fn(),
      },
      project: {
        findUnique: jest.fn(),
      },
      department: {
        findMany: jest.fn(),
        findUnique: jest.fn(),
      },
      workspace: {
        findUnique: jest.fn(),
      },
      workspaceMembership: {
        findUnique: jest.fn(),
      },
      user: {
        findUnique: jest.fn(),
      },
    };

    authz = {
      assertPermission: jest.fn().mockResolvedValue(true),
      can: jest.fn().mockResolvedValue(true),
    };

    outbox = {
      recordEvent: jest.fn().mockResolvedValue({ id: 'evt-1' }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ApprovalsService,
        { provide: PrismaService, useValue: prisma },
        { provide: AuthorizationService, useValue: authz },
        { provide: OutboxService, useValue: outbox },
      ],
    }).compile();

    service = module.get<ApprovalsService>(ApprovalsService);
  });

  describe('Workflow Configuration & Versioning', () => {
    it('creates a multi-level approval workflow and records initial version 1', async () => {
      const dto: any = {
        name: 'Technical Signoff Workflow',
        module: 'TASK',
        triggerEvent: 'TASK_COMPLETION',
        stages: [
          { stageIndex: 1, name: 'Lead Review', approverType: 'REPORTING_MANAGER' },
          { stageIndex: 2, name: 'Architect Signoff', approverType: 'SPECIFIC_USER', approverId: mockUserId },
        ],
      };

      prisma.approvalWorkflow.create.mockResolvedValue({
        id: 'wf-tech-1',
        workspaceId: mockWorkspaceId,
        ...dto,
        version: 1,
        stages: JSON.stringify(dto.stages),
        isActive: true,
      });

      const result = await service.createWorkflow(mockUserId, mockWorkspaceId, dto);

      expect(authz.assertPermission).toHaveBeenCalled();
      expect(prisma.approvalWorkflow.create).toHaveBeenCalled();
      expect(prisma.approvalWorkflowVersion.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          workflowId: 'wf-tech-1',
          version: 1,
        }),
      });
      expect(result.id).toBe('wf-tech-1');
      expect(result.stages.length).toBe(2);
    });

    it('increments version and saves snapshot when stages are updated', async () => {
      prisma.approvalWorkflow.findUnique.mockResolvedValue({
        id: 'wf-tech-1',
        workspaceId: mockWorkspaceId,
        name: 'Technical Signoff Workflow',
        version: 1,
        stages: JSON.stringify([{ stageIndex: 1, name: 'Lead Review', approverType: 'REPORTING_MANAGER' }]),
      });

      const updatedStages = [
        { stageIndex: 1, name: 'Lead Review', approverType: 'REPORTING_MANAGER' },
        { stageIndex: 2, name: 'Security Review', approverType: 'WORKSPACE_ADMIN' },
      ];

      prisma.approvalWorkflow.update.mockResolvedValue({
        id: 'wf-tech-1',
        workspaceId: mockWorkspaceId,
        name: 'Technical Signoff Workflow v2',
        version: 2,
        stages: JSON.stringify(updatedStages),
      });

      const result = await service.updateWorkflow(mockUserId, 'wf-tech-1', {
        name: 'Technical Signoff Workflow v2',
        stages: updatedStages as any,
      });

      expect(prisma.approvalWorkflowVersion.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          workflowId: 'wf-tech-1',
          version: 2,
        }),
      });
      expect(result.version).toBe(2);
    });
  });

  describe('Approval Request Lifecycle & Self-Approval Guards', () => {
    it('creates an approval request, increments submission version, and logs outbox event', async () => {
      prisma.task.findUnique.mockResolvedValue({
        id: mockTaskId,
        workspaceId: mockWorkspaceId,
        taskKey: 'ENG-401',
        title: 'Implement OAuth Token Refresh',
        priority: 'HIGH',
        deletedAt: null,
      });

      prisma.approvalWorkflow.findMany.mockResolvedValue([
        {
          id: 'wf-1',
          version: 1,
          stages: JSON.stringify([{ stageIndex: 1, name: 'Review' }]),
          isDefault: true,
        },
      ]);

      prisma.approvalRequest.create.mockResolvedValue({
        id: 'req-1',
        workspaceId: mockWorkspaceId,
        taskId: mockTaskId,
        title: 'Task Approval: Implement OAuth Token Refresh',
        module: 'TASK',
        status: 'PENDING',
        currentStage: 1,
        totalStages: 1,
        submissionVersion: 1,
      });

      const req = await service.createApprovalRequest(mockRequesterId, mockWorkspaceId, {
        taskId: mockTaskId,
        notes: 'Ready for production review',
      });

      expect(prisma.approvalSubmission.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          requestId: 'req-1',
          version: 1,
          submittedById: mockRequesterId,
        }),
      });

      expect(prisma.task.update).toHaveBeenCalledWith({
        where: { id: mockTaskId },
        data: expect.objectContaining({
          requiresApproval: true,
          approvalStatus: 'SUBMITTED',
        }),
      });

      expect(outbox.recordEvent).toHaveBeenCalledWith(
        expect.objectContaining({
          eventType: 'approval.requested',
        }),
      );
      expect(req.id).toBe('req-1');
    });

    it('rejects self-approval when requester tries to approve unless workspace owner', async () => {
      prisma.approvalRequest.findUnique.mockResolvedValue({
        id: 'req-1',
        workspaceId: mockWorkspaceId,
        taskId: mockTaskId,
        requestedById: mockRequesterId,
        status: 'PENDING',
        currentStage: 1,
        totalStages: 1,
        submissionVersion: 1,
        workflow: { allowSelfApproval: false },
      });

      prisma.approvalSettings.findUnique.mockResolvedValue({
        allowSelfApproval: false,
      });

      prisma.workspace.findUnique.mockResolvedValue({
        id: mockWorkspaceId,
        ownerId: 'usr-different-owner',
      });

      prisma.workspaceMembership.findUnique.mockResolvedValue({
        role: { key: 'MEMBER' },
      });

      await expect(
        service.submitDecision(mockRequesterId, 'req-1', { decision: 'APPROVE' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('advances multi-stage workflow from Stage 1 to Stage 2, and then completes task on final approval', async () => {
      // Step 1: Decision on stage 1 of 2
      prisma.approvalRequest.findUnique.mockResolvedValueOnce({
        id: 'req-multi-1',
        workspaceId: mockWorkspaceId,
        taskId: mockTaskId,
        requestedById: mockRequesterId,
        status: 'PENDING',
        currentStage: 1,
        totalStages: 2,
        submissionVersion: 1,
        workflow: {
          stages: JSON.stringify([
            { stageIndex: 1, name: 'Lead', policy: 'ANY_ONE' },
            { stageIndex: 2, name: 'Architect', policy: 'ANY_ONE' },
          ]),
          autoCompleteAction: true,
        },
      });

      prisma.approvalDecision.upsert.mockResolvedValue({});
      prisma.approvalRequest.update.mockResolvedValueOnce({
        id: 'req-multi-1',
        status: 'IN_REVIEW',
        currentStage: 2,
      });

      const intermediateResult = await service.submitDecision(mockUserId, 'req-multi-1', {
        decision: 'APPROVE',
        comment: 'Lead stage satisfied',
      });

      expect(intermediateResult.status).toBe('IN_REVIEW');
      expect(intermediateResult.currentStage).toBe(2);

      // Step 2: Decision on final stage 2 of 2
      prisma.approvalRequest.findUnique.mockResolvedValueOnce({
        id: 'req-multi-1',
        workspaceId: mockWorkspaceId,
        taskId: mockTaskId,
        requestedById: mockRequesterId,
        status: 'IN_REVIEW',
        currentStage: 2,
        totalStages: 2,
        submissionVersion: 1,
        workflow: {
          stages: JSON.stringify([
            { stageIndex: 1, name: 'Lead', policy: 'ANY_ONE' },
            { stageIndex: 2, name: 'Architect', policy: 'ANY_ONE' },
          ]),
          autoCompleteAction: true,
        },
      });

      prisma.taskStatus.findFirst.mockResolvedValue({ id: 'status-done-9', category: 'DONE' });

      prisma.approvalRequest.update.mockResolvedValueOnce({
        id: 'req-multi-1',
        status: 'APPROVED',
        currentStage: 2,
        resolvedAt: new Date(),
      });

      const finalResult = await service.submitDecision(mockUserId, 'req-multi-1', {
        decision: 'APPROVE',
        comment: 'Architect final signoff complete',
      });

      expect(finalResult.status).toBe('APPROVED');
      expect(prisma.task.update).toHaveBeenCalledWith({
        where: { id: mockTaskId },
        data: expect.objectContaining({
          approvalStatus: 'APPROVED',
          progress: 100,
          statusId: 'status-done-9',
        }),
      });
    });

    it('requires a mandatory rejection reason when decision is REJECT', async () => {
      prisma.approvalRequest.findUnique.mockResolvedValue({
        id: 'req-rej-1',
        workspaceId: mockWorkspaceId,
        taskId: mockTaskId,
        status: 'PENDING',
        currentStage: 1,
        totalStages: 1,
        submissionVersion: 1,
      });

      await expect(
        service.submitDecision(mockUserId, 'req-rej-1', { decision: 'REJECT' }),
      ).rejects.toThrow(BadRequestException);
    });

    it('handles request changes and subsequent resubmission incrementing version', async () => {
      // 1. Request changes
      prisma.approvalRequest.findUnique.mockResolvedValueOnce({
        id: 'req-chg-1',
        workspaceId: mockWorkspaceId,
        taskId: mockTaskId,
        requestedById: mockRequesterId,
        status: 'PENDING',
        currentStage: 1,
        totalStages: 1,
        submissionVersion: 1,
      });

      prisma.approvalRequest.update.mockResolvedValueOnce({
        id: 'req-chg-1',
        status: 'CHANGES_REQUESTED',
      });

      await service.submitDecision(mockUserId, 'req-chg-1', {
        decision: 'REQUEST_CHANGES',
        revisionInstructions: 'Please attach test run screenshots and load testing report.',
      });

      // 2. Resubmit
      prisma.approvalRequest.findUnique.mockResolvedValueOnce({
        id: 'req-chg-1',
        workspaceId: mockWorkspaceId,
        taskId: mockTaskId,
        requestedById: mockRequesterId,
        status: 'CHANGES_REQUESTED',
        currentStage: 1,
        submissionVersion: 1,
        workflow: { resubmissionMode: 'CURRENT_STAGE' },
      });

      prisma.approvalRequest.update.mockResolvedValueOnce({
        id: 'req-chg-1',
        status: 'IN_REVIEW',
        submissionVersion: 2,
      });

      const resubmitted = await service.resubmitRequest(mockRequesterId, 'req-chg-1', {
        evidenceDescription: 'Attached screenshots and k6 load test results.',
      });

      expect(prisma.approvalSubmission.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          requestId: 'req-chg-1',
          version: 2,
        }),
      });
      expect(resubmitted.submissionVersion).toBe(2);
    });
  });

  describe('Dashboard Analytics & Reporting', () => {
    it('accurately computes turnaround time and department pending breakdown', async () => {
      prisma.approvalRequest.count
        .mockResolvedValueOnce(12) // total
        .mockResolvedValueOnce(4) // pending
        .mockResolvedValueOnce(2) // awaiting my approval
        .mockResolvedValueOnce(6) // approved
        .mockResolvedValueOnce(1) // rejected
        .mockResolvedValueOnce(1) // changes requested
        .mockResolvedValueOnce(1); // overdue

      prisma.approvalRequest.findMany
        .mockResolvedValueOnce([]) // recent
        .mockResolvedValueOnce([]) // upcoming
        .mockResolvedValueOnce([
          {
            requestedAt: new Date(Date.now() - 3600 * 1000 * 10),
            resolvedAt: new Date(Date.now()), // 10 hours
          },
          {
            requestedAt: new Date(Date.now() - 3600 * 1000 * 20),
            resolvedAt: new Date(Date.now()), // 20 hours
          },
        ]); // samples

      prisma.department.findMany.mockResolvedValue([
        { id: 'dept-eng', name: 'Engineering', color: '#4f46e5' },
        { id: 'dept-qa', name: 'Quality Assurance', color: '#06b6d4' },
      ]);

      const summary = await service.getDashboardSummary(mockUserId, mockWorkspaceId);

      expect(summary.metrics.totalRequests).toBe(12);
      expect(summary.metrics.pendingRequests).toBe(4);
      expect(summary.metrics.averageTurnaroundHours).toBe(15);
      expect(summary.departmentWisePending.length).toBe(2);
    });
  });
});
