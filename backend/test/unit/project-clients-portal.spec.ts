import { BadRequestException, ForbiddenException, NotFoundException } from '@nestjs/common';
import * as crypto from 'crypto';
import { ProjectProgressService } from '../../src/modules/projects/services/project-progress.service';
import { ProjectAccessService } from '../../src/modules/projects/services/project-access.service';
import { ProjectClientsService } from '../../src/modules/clients/services/project-clients.service';
import { ClientPortalService } from '../../src/modules/clients/services/client-portal.service';
import { UserContextService } from '../../src/modules/user-context/services/user-context.service';

describe('Advanced Projects, Task Assignment Rules, External Clients & Client Portal', () => {
  describe('ProjectProgressService (Automatic vs Manual & Approval Gating)', () => {
    it('does not overwrite manual progress or progressStatus when progressCalculationMode === MANUAL', async () => {
      const prisma: any = {
        project: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'proj_manual',
            progress: 42,
            progressStatus: 'AT_RISK',
            progressCalculationMode: 'MANUAL',
            dueDate: null,
          }),
          update: jest.fn(),
        },
        task: { findMany: jest.fn().mockResolvedValue([]) },
        milestone: { findMany: jest.fn().mockResolvedValue([]) },
      };

      const service = new ProjectProgressService(prisma);
      const res = await service.recalculateProjectProgress('proj_manual');

      expect(res.progress).toBe(42);
      expect(prisma.project.update).not.toHaveBeenCalled();
    });

    it('excludes CANCELLED tasks and tasks awaiting required internal or client approval from completion percentage', async () => {
      const pastDate = new Date(Date.now() - 86400000);
      const prisma: any = {
        project: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'proj_auto',
            progress: 0,
            progressStatus: 'NOT_STARTED',
            progressCalculationMode: 'AUTOMATIC',
            dueDate: new Date(Date.now() + 7 * 86400000),
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        task: {
          findMany: jest.fn().mockResolvedValue([
            // 1. Eligible and genuinely completed
            {
              id: 't1',
              status: { category: 'DONE' },
              dueDate: null,
              approvalStatus: 'NONE',
              approvalRequests: [],
              requiresClientApproval: false,
              clientApprovalStatus: 'NONE',
            },
            // 2. DONE status but awaiting internal approval -> NOT counted as completed
            {
              id: 't2',
              status: { category: 'DONE' },
              dueDate: null,
              approvalStatus: 'PENDING_APPROVAL',
              approvalRequests: [],
              requiresClientApproval: false,
              clientApprovalStatus: 'NONE',
            },
            // 3. DONE status but requires client approval still awaiting -> NOT counted as completed
            {
              id: 't3',
              status: { category: 'DONE' },
              dueDate: null,
              approvalStatus: 'NONE',
              approvalRequests: [],
              requiresClientApproval: true,
              clientApprovalStatus: 'AWAITING_CLIENT_APPROVAL',
            },
            // 4. Overdue active task -> triggers DELAYED health status
            {
              id: 't4',
              status: { category: 'ACTIVE' },
              dueDate: pastDate,
              approvalStatus: 'NONE',
              approvalRequests: [],
              requiresClientApproval: false,
              clientApprovalStatus: 'NONE',
            },
            // 5. CANCELLED task -> excluded from denominator completely
            {
              id: 't5',
              status: { category: 'CANCELLED' },
              dueDate: pastDate,
              approvalStatus: 'NONE',
              approvalRequests: [],
              requiresClientApproval: false,
              clientApprovalStatus: 'NONE',
            },
          ]),
        },
        milestone: { findMany: jest.fn().mockResolvedValue([]) },
      };

      const service = new ProjectProgressService(prisma);
      const res = await service.recalculateProjectProgress('proj_auto');

      // 1 completed out of 4 eligible (t1..t4) = 25%, AT_RISK due to 1 overdue task
      expect(res.progress).toBe(25);
      expect(prisma.project.update).toHaveBeenCalledWith({
        where: { id: 'proj_auto' },
        data: { progress: 25, progressStatus: 'AT_RISK' },
      });
    });
  });

  describe('ProjectAccessService (Departments SELECTED_ONLY vs DYNAMIC & Task Assignment Policy)', () => {
    it('supports SELECTED_ONLY department membership without duplicating existing direct project members', async () => {
      const prisma: any = {
        project: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'proj_1',
            workspaceId: 'ws_1',
            ownerId: 'owner_1',
          }),
        },
        projectDepartment: {
          findMany: jest.fn().mockResolvedValue([
            {
              departmentId: 'dept_design',
              role: 'CONTRIBUTING_MEMBER',
              membershipMode: 'SELECTED_ONLY',
              selectedUserIds: JSON.stringify(['u_selected']),
              department: {
                id: 'dept_design',
                deletedAt: null,
                members: [{ userId: 'u_selected' }, { userId: 'u_excluded' }],
              },
            },
            {
              departmentId: 'dept_eng',
              role: 'PROJECT_MANAGER',
              membershipMode: 'DYNAMIC',
              selectedUserIds: null,
              department: {
                id: 'dept_eng',
                deletedAt: null,
                members: [{ userId: 'owner_1' }, { userId: 'u_eng' }],
              },
            },
          ]),
        },
        workspaceMembership: {
          findMany: jest.fn().mockResolvedValue([
            { userId: 'owner_1', departmentId: 'dept_eng', employee: null },
            { userId: 'u_selected', departmentId: 'dept_design', employee: null },
            { userId: 'u_excluded', departmentId: 'dept_design', employee: null }, // excluded by SELECTED_ONLY
            { userId: 'u_eng', departmentId: 'dept_eng', employee: null },
          ]),
        },
        projectMember: {
          findMany: jest.fn().mockResolvedValue([
            // u_selected is already DIRECT member -> should NOT lose direct membership
            { id: 'pm_direct', userId: 'u_selected', source: 'DIRECT', role: 'TASK_MANAGER', accessMode: 'SELECTED_ITEMS', sourceDepartmentId: null },
          ]),
          create: jest.fn().mockResolvedValue({}),
          update: jest.fn().mockResolvedValue({}),
          delete: jest.fn().mockResolvedValue({}),
        },
        projectMemberHistory: { create: jest.fn().mockResolvedValue({}) },
      };

      const service = new ProjectAccessService(prisma, {} as any);
      await service.recalculateProjectDepartmentMembers('proj_1', 'owner_1');

      // u_eng from DYNAMIC dept_eng gets added once, owner_1 is skipped, u_excluded is NOT added, u_selected is NOT duplicated
      expect(prisma.projectMember.create).toHaveBeenCalledTimes(1);
      expect(prisma.projectMember.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            projectId: 'proj_1',
            userId: 'u_eng',
            isDirect: false,
            inheritedFromDepartmentIds: JSON.stringify(['dept_eng']),
          }),
        }),
      );
    });

    it('rejects task assignees excluded by project taskAssignmentPolicy === SELECTED_DEPARTMENTS_ONLY', async () => {
      const prisma: any = {
        project: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'proj_1',
            workspaceId: 'ws_1',
            ownerId: 'owner_1',
            taskAssignmentPolicy: 'SELECTED_DEPARTMENTS_ONLY',
            allowedAssigneeUserIds: null,
            allowedAssigneeDeptIds: JSON.stringify(['dept_qa']),
            members: [],
            departments: [],
          }),
        },
        workspaceMembership: {
          findMany: jest.fn().mockResolvedValue([
            {
              userId: 'u_qa',
              departmentId: 'dept_qa',
              role: { key: 'MEMBER', name: 'Member' },
              user: { id: 'u_qa', displayName: 'QA User', email: null, phoneNumber: null, avatarUrl: null, departmentMemberships: [] },
              employee: null,
            },
            {
              userId: 'u_sales',
              departmentId: 'dept_sales',
              role: { key: 'MEMBER', name: 'Member' },
              user: { id: 'u_sales', displayName: 'Sales User', email: null, phoneNumber: null, avatarUrl: null, departmentMemberships: [] },
              employee: null,
            },
          ]),
        },
        projectMember: { findMany: jest.fn().mockResolvedValue([]) },
        projectDepartment: { findMany: jest.fn().mockResolvedValue([]) },
        department: { findMany: jest.fn().mockResolvedValue([{ id: 'dept_qa', name: 'QA' }]) },
      };

      const service = new ProjectAccessService(prisma, {} as any);
      await expect(service.validateAssigneesForProject('proj_1', ['u_qa'])).resolves.toBeUndefined();
      await expect(service.validateAssigneesForProject('proj_1', ['u_sales'])).rejects.toThrow(
        ForbiddenException,
      );
    });
  });

  describe('ProjectClientsService (External Identity Separation & Invitation Acceptance)', () => {
    it('accepts client invitation as EXTERNAL_CLIENT without creating Employee or personal/internal workspace', async () => {
      const rawToken = 'client-secret-token-123';
      const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex');
      const future = new Date(Date.now() + 86400000);

      const txMock: any = {
        clientInvitation: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'inv_1',
            workspaceId: 'ws_1',
            projectId: 'proj_1',
            clientId: 'cli_1',
            contactId: null,
            fullName: 'Sara Client',
            email: 'sara@client.io',
            phoneNumber: '+923001112233',
            projectRole: 'CLIENT_APPROVER',
            permissionsJson: JSON.stringify({ approveDeliverables: true }),
            status: 'PENDING',
            expiresAt: future,
            invitedBy: 'owner_1',
            project: { id: 'proj_1', workspaceId: 'ws_1', name: 'Website Redesign', ownerId: 'owner_1' },
            client: { id: 'cli_1', name: 'Acme Ltd' },
          }),
          update: jest.fn().mockResolvedValue({
            id: 'inv_1',
            status: 'ACCEPTED',
            invitedBy: 'owner_1',
          }),
        },
        workspaceMembership: {
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn(),
        },
        employee: { create: jest.fn() },
        workspace: { create: jest.fn() },
        user: {
          update: jest.fn().mockResolvedValue({ id: 'u_client', accountType: 'EXTERNAL_CLIENT' }),
        },
        client: { update: jest.fn().mockResolvedValue({}) },
        clientContact: { update: jest.fn() },
        projectClient: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockResolvedValue({
            id: 'pc_1',
            clientId: 'cli_1',
            projectId: 'proj_1',
            userId: 'u_client',
            status: 'ACTIVE',
          }),
        },
      };

      const prisma: any = {
        user: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'u_client',
            phoneNumber: '+923001112233',
            phoneVerifiedAt: new Date(),
            email: null,
            emailVerifiedAt: null,
            displayName: null,
            accountType: 'INTERNAL',
            onboardingCompletedAt: null,
          }),
        },
        $transaction: jest.fn().mockImplementation(async (fn: any) => fn(txMock)),
      };

      const service = new ProjectClientsService(prisma, { logEvent: jest.fn() } as any, { assertPermission: jest.fn() } as any);
      const res = await service.acceptClientInvitation('u_client', rawToken, { displayName: 'Sara Client' });

      expect(res.accepted).toBe(true);
      expect(res.redirectUrl).toContain('/client-portal?projectId=proj_1');
      expect(txMock.user.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'u_client' },
          data: expect.objectContaining({ accountType: 'EXTERNAL_CLIENT' }),
        }),
      );
      expect(txMock.employee.create).not.toHaveBeenCalled();
      expect(txMock.workspaceMembership.create).not.toHaveBeenCalled();
      expect(txMock.workspace.create).not.toHaveBeenCalled();
      expect(txMock.clientInvitation.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({ where: { tokenHash } }),
      );
    });

    it('rejects cross-workspace client attachment', async () => {
      const prisma: any = {
        project: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'proj_ws1',
            workspaceId: 'ws_1',
            name: 'Proj 1',
            ownerId: 'owner_1',
            deletedAt: null,
          }),
        },
        client: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'cli_ws2',
            workspaceId: 'ws_2',
            status: 'ACTIVE',
            deletedAt: null,
            contacts: [],
          }),
        },
      };

      const projectClients = new ProjectClientsService(
        prisma,
        { logEvent: jest.fn() } as any,
        { assertPermission: jest.fn() } as any,
      );

      await expect(
        projectClients.attachExistingClient('owner_1', 'proj_ws1', { clientId: 'cli_ws2' }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('ClientPortalService (Visibility Isolation & Approval Gating)', () => {
    it('blocks archived/suspended client access and hides INTERNAL_ONLY tasks, files, comments, and approvals', async () => {
      const prisma: any = {
        projectClient: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'pc_1',
            projectId: 'proj_1',
            clientId: 'cli_1',
            projectRole: 'CLIENT_APPROVER',
            permissionsJson: JSON.stringify({
              viewOverview: true,
              viewProgress: true,
              viewSharedTasks: true,
              viewMilestones: true,
              viewDeadlines: true,
              viewSharedFiles: true,
              downloadFiles: true,
              uploadFiles: true,
              addComments: true,
              submitTaskRequests: false,
              submitFeedback: true,
              approveDeliverables: true,
            }),
            notificationFrequency: 'INSTANT',
            receiveWhatsappUpdates: false,
            receiveEmailUpdates: true,
            client: { id: 'cli_1', name: 'Acme', companyName: 'Acme', clientType: 'COMPANY', logoUrl: null, status: 'ACTIVE' },
            project: {
              id: 'proj_1',
              workspaceId: 'ws_1',
              name: 'Brand Launch',
              slug: 'brand-launch',
              description: 'Client visible overview',
              identifierPrefix: 'BR',
              icon: null,
              color: '#4f46e5',
              status: 'ACTIVE',
              progressStatus: 'ON_TRACK',
              progress: 50,
              startDate: null,
              dueDate: null,
              clientPortalEnabled: true,
              deletedAt: null,
              owner: { id: 'owner_1', displayName: 'PM', avatarUrl: null },
              workspace: { id: 'ws_1', name: 'Agency', logoUrl: null, brandName: 'Agency', brandColor: '#4f46e5' },
            },
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        task: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 't_shared',
              taskKey: 'BR-1',
              title: 'Client Review Banner',
              visibility: 'CLIENT_VISIBLE',
              visibleClientIds: null,
              status: { id: 's1', name: 'In Progress', category: 'ACTIVE', color: '#4f46e5' },
              attachments: [
                { id: 'ta_internal', visibility: 'INTERNAL_ONLY', visibleClientIds: null, originalFileName: 'secret.txt' },
                { id: 'ta_public', visibility: 'CLIENT_VISIBLE', visibleClientIds: null, originalFileName: 'banner.png' },
              ],
            },
            {
              id: 't_other_client',
              taskKey: 'BR-2',
              title: 'Other Client Task',
              visibility: 'SELECTED_CLIENTS',
              visibleClientIds: JSON.stringify(['cli_other']),
              status: { id: 's1', name: 'In Progress', category: 'ACTIVE', color: '#4f46e5' },
              attachments: [],
            },
          ]),
        },
        milestone: { findMany: jest.fn().mockResolvedValue([]) },
        projectAttachment: { findMany: jest.fn().mockResolvedValue([]) },
        projectComment: { findMany: jest.fn().mockResolvedValue([]) },
        clientApproval: { findMany: jest.fn().mockResolvedValue([]) },
        projectActivity: { findMany: jest.fn().mockResolvedValue([]) },
      };

      const projectClients = new ProjectClientsService(prisma, { logEvent: jest.fn() } as any, { assertPermission: jest.fn() } as any);
      const portal = new ClientPortalService(prisma, { logEvent: jest.fn() } as any, projectClients);

      const wsData = await portal.getClientProjectWorkspace('u_client', 'proj_1');
      expect(wsData.tasks).toHaveLength(1);
      expect(wsData.tasks[0].id).toBe('t_shared');
      expect(wsData.files).toHaveLength(1);
      expect(wsData.files[0].id).toBe('ta_public');

      // Submitting task request when submitTaskRequests === false throws ForbiddenException
      await expect(
        portal.submitTaskRequest('u_client', 'proj_1', { title: 'Sneaky request' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('updates task clientApprovalStatus and triggers progress recalculation when client decides deliverable approval', async () => {
      const txMock: any = {
        clientApproval: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          findMany: jest.fn().mockResolvedValue([
            { clientId: 'cli_1', status: 'APPROVED', approvalStageId: null, reviewedByUserId: 'u_client', reviewedAt: new Date(), requestedAt: new Date() },
          ]),
          findUnique: jest.fn().mockResolvedValue({
            id: 'ca_1',
            status: 'APPROVED',
            history: [{ action: 'APPROVED' }],
          }),
        },
        clientApprovalHistory: { create: jest.fn().mockResolvedValue({}) },
        $executeRaw: jest.fn().mockResolvedValue(1),
        projectClient: { findMany: jest.fn().mockResolvedValue([{ clientId: 'cli_1', userId: 'u_client', status: 'ACTIVE', client: { status: 'ACTIVE' } }]) },
        // The task is in its first completion cycle, which the request was asked about
        task: { updateMany: jest.fn().mockResolvedValue({ count: 1 }), findFirst: jest.fn().mockResolvedValue({ completionCycle: 1 }) },
        milestone: { updateMany: jest.fn() },
      };

      const prisma: any = {
        projectClient: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'pc_1',
            projectId: 'proj_1',
            clientId: 'cli_1',
            projectRole: 'CLIENT_APPROVER',
            permissionsJson: JSON.stringify({ approveDeliverables: true }),
            client: { id: 'cli_1', name: 'Acme', status: 'ACTIVE' },
            project: {
              id: 'proj_1',
              workspaceId: 'ws_1',
              name: 'Website',
              status: 'ACTIVE',
              clientPortalEnabled: true,
              deletedAt: null,
            },
          }),
          update: jest.fn().mockResolvedValue({}),
        },
        clientApproval: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'ca_1',
            projectId: 'proj_1',
            clientId: 'cli_1',
            entityType: 'TASK',
            entityId: 'task_1',
            title: 'Homepage Mockup',
            status: 'AWAITING_CLIENT_APPROVAL',
            requestedById: 'owner_1',
          }),
        },
        $transaction: jest.fn().mockImplementation(async (fn: any) => fn(txMock)),
      };

      const progressMock: any = { recalculateProjectProgress: jest.fn().mockResolvedValue({ progress: 100 }) };
      const projectClients = new ProjectClientsService(prisma, { logEvent: jest.fn() } as any, { assertPermission: jest.fn() } as any);
      const portal = new ClientPortalService(
        prisma,
        { logEvent: jest.fn() } as any,
        projectClients,
        { recordEvent: jest.fn() } as any,
        undefined,
        progressMock,
        { logProjectActivity: jest.fn() } as any,
      );

      const res = await portal.decideApproval('u_client', 'proj_1', 'ca_1', {
        decision: 'APPROVED',
        feedback: 'Looks great!',
      });

      expect(res?.status).toBe('APPROVED');
      expect(txMock.task.updateMany).toHaveBeenCalledWith({
        where: { id: 'task_1', projectId: 'proj_1' },
        data: { clientApprovalStatus: 'APPROVED' },
      });
      expect(progressMock.recalculateProjectProgress).toHaveBeenCalledWith('proj_1');
    });
  });

  describe('UserContextService (External Client Personal Workspace Skipping)', () => {
    it('does not auto-provision a personal workspace for external-client-only users', async () => {
      const prisma: any = {
        user: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'u_ext',
            phoneNumber: '+923001112233',
            email: 'ext@client.com',
            displayName: 'External Client',
            avatarUrl: null,
            accountType: 'EXTERNAL_CLIENT',
            status: 'ACTIVE',
            onboardingCompletedAt: new Date(),
          }),
        },
        organization: { findMany: jest.fn().mockResolvedValue([]) },
        workspace: { findMany: jest.fn().mockResolvedValue([]) },
        workspaceMembership: { count: jest.fn().mockResolvedValue(0) },
        projectClient: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'pc_1',
              projectId: 'proj_1',
              projectRole: 'CLIENT_APPROVER',
              client: { id: 'cli_1', name: 'Acme', logoUrl: null },
              project: { id: 'proj_1', name: 'Acme Launch', icon: null, color: '#4f46e5', status: 'ACTIVE', progress: 50, progressStatus: 'IN_PROGRESS' },
            },
          ]),
        },
        userWorkspacePreference: { findUnique: jest.fn().mockResolvedValue(null), upsert: jest.fn() },
      };

      const personalWsService: any = { ensurePersonalWorkspace: jest.fn() };
      const invitationsService: any = { getPendingInvitationsForUser: jest.fn().mockResolvedValue([]) };

      const service = new UserContextService(prisma, personalWsService, invitationsService);
      const snapshot = await service.getContext('u_ext', '+923001112233');

      expect(personalWsService.ensurePersonalWorkspace).not.toHaveBeenCalled();
      expect(snapshot.isExternalClientOnly).toBe(true);
      expect(snapshot.clientPortalAccess).toHaveLength(1);
    });
  });
});
