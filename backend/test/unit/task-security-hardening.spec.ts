import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import { TasksService } from '../../src/modules/tasks/services/tasks.service';
import { ChecklistsService } from '../../src/modules/checklists/services/checklists.service';
import { TimeTrackingService } from '../../src/modules/time-tracking/services/time-tracking.service';
import { ApprovalGateService } from '../../src/modules/approvals/services/approval-gate.service';
import { PermissionKey, PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';
import { resolveTaskActionCapabilities } from '../../src/modules/tasks/services/task-action-capabilities.helper';

describe('Task Security Hardening Unit Tests', () => {
  const wsId = 'ws-sec-1';
  const taskId = 'task-sec-1';
  const privProjId = 'proj-priv-1';
  const pubProjId = 'proj-pub-1';
  const authorId = 'user-author';
  const otherMemberId = 'user-other';
  const moderatorId = 'user-mod';
  const viewerId = 'user-viewer';

  function makeAuthz(roleMap: Record<string, { isOwner?: boolean; perms: Record<string, PermissionScope> }>) {
    return {
      resolveUserSecurityContext: jest.fn(async (userId: string) => {
        const entry = roleMap[userId];
        if (!entry) return { isOwner: false, effectivePermissions: [], scopes: {} };
        return {
          isOwner: Boolean(entry.isOwner),
          effectivePermissions: Object.keys(entry.perms),
          scopes: entry.perms,
        };
      }),
      assertPermission: jest.fn(async (userId: string, perm: string) => {
        const entry = roleMap[userId];
        if (entry?.isOwner) return true;
        if (!entry || !entry.perms[perm]) {
          throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: `Missing ${perm}` });
        }
        return true;
      }),
      can: jest.fn(async (userId: string, perm: string) => {
        const entry = roleMap[userId];
        if (entry?.isOwner) return true;
        return Boolean(entry && entry.perms[perm]);
      }),
      getEffectiveScope: jest.fn(async (userId: string, perm: string) => {
        const entry = roleMap[userId];
        if (entry?.isOwner) return PermissionScope.ALL;
        return entry?.perms[perm] || PermissionScope.NO_ACCESS;
      }),
    } as any;
  }

  function makeProjectAccess(evalMap: Record<string, Record<string, { canView: boolean; perms: Record<string, boolean> }>>) {
    return {
      evaluateProjectAccess: jest.fn(async (userId: string, projectId: string) => {
        const res = evalMap[projectId]?.[userId];
        if (!res) return { canView: false, permissions: {} };
        return { canView: res.canView, permissions: res.perms };
      }),
      assertProjectAction: jest.fn(async (userId: string, projectId: string, action: string) => {
        const res = evalMap[projectId]?.[userId];
        if (!res || !res.canView || !res.perms[action]) {
          throw new ForbiddenException({ code: 'PROJECT_ACCESS_DENIED', message: `Denied ${action}` });
        }
        return res;
      }),
    } as any;
  }

  describe('Comment & attachment ownership + storage key isolation', () => {
    it('prevents deleting another user comment/attachment with only TASK_UPDATE + COMMENT_CREATE/ATTACHMENT_CREATE, allows own delete, and allows moderator with COMMENT_DELETE/ATTACHMENT_DELETE', async () => {
      const baseTask = {
        id: taskId,
        workspaceId: wsId,
        projectId: pubProjId,
        parentTaskId: null,
        createdBy: authorId,
        ownerId: authorId,
        departmentId: null,
        deletedAt: null,
        assignments: [{ userId: authorId }, { userId: otherMemberId }],
        watchers: [],
        departments: [],
      };

      const authz = makeAuthz({
        [authorId]: {
          perms: {
            [PermissionKey.TASK_READ]: PermissionScope.ALL,
            [PermissionKey.TASK_UPDATE]: PermissionScope.ALL,
            [PermissionKey.COMMENT_READ]: PermissionScope.ALL,
            [PermissionKey.COMMENT_CREATE]: PermissionScope.ALL,
            [PermissionKey.ATTACHMENT_READ]: PermissionScope.ALL,
            [PermissionKey.ATTACHMENT_CREATE]: PermissionScope.ALL,
          },
        },
        [otherMemberId]: {
          perms: {
            [PermissionKey.TASK_READ]: PermissionScope.ALL,
            [PermissionKey.TASK_UPDATE]: PermissionScope.ALL,
            [PermissionKey.COMMENT_READ]: PermissionScope.ALL,
            [PermissionKey.COMMENT_CREATE]: PermissionScope.ALL,
            [PermissionKey.ATTACHMENT_READ]: PermissionScope.ALL,
            [PermissionKey.ATTACHMENT_CREATE]: PermissionScope.ALL,
          },
        },
        [moderatorId]: {
          perms: {
            [PermissionKey.TASK_READ]: PermissionScope.ALL,
            [PermissionKey.COMMENT_DELETE]: PermissionScope.ALL,
            [PermissionKey.ATTACHMENT_DELETE]: PermissionScope.ALL,
          },
        },
        [viewerId]: {
          perms: {
            [PermissionKey.TASK_READ]: PermissionScope.ALL,
            [PermissionKey.COMMENT_READ]: PermissionScope.ALL,
            [PermissionKey.ATTACHMENT_READ]: PermissionScope.ALL,
          },
        },
      });

      const projectAccess = makeProjectAccess({
        [pubProjId]: {
          [authorId]: { canView: true, perms: { view: true, create_edit_tasks: true, manage_files: true } },
          [otherMemberId]: { canView: true, perms: { view: true, create_edit_tasks: true, manage_files: true } },
          [moderatorId]: { canView: true, perms: { view: true, create_edit_tasks: true, manage_files: true } },
          [viewerId]: { canView: true, perms: { view: true, create_edit_tasks: false, manage_files: false } },
        },
      });

      const commentUpdate = jest.fn().mockResolvedValue({ id: 'cmt-1', deletedAt: new Date() });
      const attUpdate = jest.fn().mockResolvedValue({ id: 'att-1', deletedAt: new Date() });

      const prisma: any = {
        task: { findUnique: jest.fn().mockResolvedValue(baseTask) },
        taskComment: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'cmt-1',
            workspaceId: wsId,
            taskId,
            authorId,
            deletedAt: null,
            task: baseTask,
          }),
          update: commentUpdate,
        },
        taskAttachment: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'att-1',
            workspaceId: wsId,
            taskId,
            uploadedBy: authorId,
            deletedAt: null,
            task: baseTask,
          }),
          update: attUpdate,
        },
      };

      const tasksService = new TasksService(
        prisma,
        authz,
        { logEvent: jest.fn() } as any,
        undefined as any,
        undefined,
        undefined,
        undefined,
        projectAccess,
      );

      // 1. Other member (has TASK_UPDATE + COMMENT_CREATE + ATTACHMENT_CREATE, NO *_DELETE) is blocked
      await expect(tasksService.deleteTaskComment(otherMemberId, 'cmt-1')).rejects.toThrow(ForbiddenException);
      await expect(tasksService.deleteTaskAttachment(otherMemberId, 'att-1')).rejects.toThrow(ForbiddenException);
      expect(commentUpdate).not.toHaveBeenCalled();
      expect(attUpdate).not.toHaveBeenCalled();

      // 2. Read-only viewer cannot comment, attach, or delete even on PUBLIC project
      await expect(tasksService.createTaskComment(viewerId, taskId, { content: 'hi' } as any)).rejects.toThrow(
        ForbiddenException,
      );
      await expect(tasksService.deleteTaskComment(viewerId, 'cmt-1')).rejects.toThrow(ForbiddenException);
      await expect(tasksService.deleteTaskAttachment(viewerId, 'att-1')).rejects.toThrow(ForbiddenException);

      // 3. Cross-tenant storageKey spoofing rejected
      await expect(
        tasksService.createTaskAttachment(authorId, taskId, {
          originalFileName: 'secret.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 100,
          storageKey: 'uploads/foreign-workspace/secret.pdf',
        } as any),
      ).rejects.toThrow(ForbiddenException);

      // 4. Author can delete own comment/attachment
      await expect(tasksService.deleteTaskComment(authorId, 'cmt-1')).resolves.toEqual({ success: true });
      await expect(tasksService.deleteTaskAttachment(authorId, 'att-1')).resolves.toEqual({ success: true });

      // 5. Moderator with COMMENT_DELETE / ATTACHMENT_DELETE can delete others' items
      await expect(tasksService.deleteTaskComment(moderatorId, 'cmt-1')).resolves.toEqual({ success: true });
      await expect(tasksService.deleteTaskAttachment(moderatorId, 'att-1')).resolves.toEqual({ success: true });
    });
  });

  describe('Checklist separated permissions & parent project validation', () => {
    it('separates complete vs submit_proof vs edit vs review, enforces assignedUserId, and blocks inaccessible project review', async () => {
      const completeOnlyUser = 'user-complete-only';
      const proofOnlyUser = 'user-proof-only';
      const assigneeUser = 'user-assignee';
      const outsiderReviewer = 'user-outsider-rev';

      const taskPriv = {
        id: taskId,
        workspaceId: wsId,
        projectId: privProjId,
        parentTaskId: null,
        createdBy: assigneeUser,
        ownerId: assigneeUser,
        departmentId: null,
        deletedAt: null,
        isArchived: false,
        assignments: [{ userId: completeOnlyUser }, { userId: proofOnlyUser }, { userId: assigneeUser }],
        watchers: [],
        departments: [],
      };

      const authz = makeAuthz({
        [completeOnlyUser]: {
          perms: {
            [PermissionKey.TASK_READ]: PermissionScope.ALL,
            [PermissionKey.CHECKLIST_COMPLETE]: PermissionScope.ALL,
          },
        },
        [proofOnlyUser]: {
          perms: {
            [PermissionKey.TASK_READ]: PermissionScope.ALL,
            [PermissionKey.CHECKLIST_SUBMIT_PROOF]: PermissionScope.ALL,
          },
        },
        [outsiderReviewer]: {
          perms: {
            [PermissionKey.TASK_READ]: PermissionScope.ALL,
            [PermissionKey.CHECKLIST_REVIEW]: PermissionScope.ALL,
          },
        },
      });

      const projectAccess = makeProjectAccess({
        [privProjId]: {
          [completeOnlyUser]: { canView: true, perms: { view: true, create_edit_tasks: true } },
          [proofOnlyUser]: { canView: true, perms: { view: true, create_edit_tasks: true } },
          [outsiderReviewer]: { canView: false, perms: { view: false, create_edit_tasks: false } },
        },
      });

      const itemAssignedToOther = {
        id: 'ci-1',
        title: 'Inspect Panel',
        isRequired: true,
        isArchived: false,
        assignedUserId: assigneeUser,
        completedBy: proofOnlyUser,
        checklist: { workspaceId: wsId, taskId, task: taskPriv },
        submissions: [{ submittedById: proofOnlyUser, version: 1 }],
      };

      const prisma: any = {
        task: { findUnique: jest.fn().mockResolvedValue(taskPriv), update: jest.fn().mockResolvedValue({}) },
        taskActivity: { create: jest.fn().mockResolvedValue({}) },
        checklistItem: {
          findUnique: jest.fn().mockResolvedValue(itemAssignedToOther),
          findUniqueOrThrow: jest.fn().mockResolvedValue(itemAssignedToOther),
          update: jest.fn().mockResolvedValue({ ...itemAssignedToOther, isCompleted: true }),
        },
        checklistItemSubmission: {
          // Phase 04: the newest submission is read under the item lock (no earlier one here)
          findFirst: jest.fn().mockResolvedValue(null),
          count: jest.fn().mockResolvedValue(0),
          create: jest.fn().mockResolvedValue({ id: 'sub-1', status: 'SUBMITTED' }),
        },
        $queryRaw: jest.fn().mockResolvedValue([]),
        $transaction: jest.fn(async (fn: any) => fn(prisma)),
        workspace: { findUnique: jest.fn().mockResolvedValue({ ownerId: 'owner-1' }) },
      };

      const checklists = new ChecklistsService(
        prisma,
        authz,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        projectAccess,
      );

      // 1. CHECKLIST_COMPLETE alone cannot submit proof or complete another user's assigned item or edit title
      await expect(
        checklists.submitItemProof(completeOnlyUser, 'ci-1', { proofType: 'COMMENT', comment: 'done' }),
      ).rejects.toThrow(ForbiddenException);
      await expect(checklists.updateItem(completeOnlyUser, 'ci-1', { isCompleted: true })).rejects.toThrow(
        ForbiddenException,
      );
      await expect(checklists.updateItem(completeOnlyUser, 'ci-1', { title: 'Renamed' })).rejects.toThrow(
        ForbiddenException,
      );

      // 2. CHECKLIST_SUBMIT_PROOF alone submits proof for the person's own item only (PHX-023), and CANNOT toggle
      // isCompleted or review/approve
      await expect(
        checklists.submitItemProof(proofOnlyUser, 'ci-1', { proofType: 'COMMENT', comment: 'proof' }),
      ).rejects.toThrow(ForbiddenException);
      itemAssignedToOther.assignedUserId = proofOnlyUser;
      const subRes = await checklists.submitItemProof(proofOnlyUser, 'ci-1', { proofType: 'COMMENT', comment: 'proof' });
      expect(subRes.submission).toBeDefined();
      await expect(checklists.updateItem(proofOnlyUser, 'ci-1', { isCompleted: true })).rejects.toThrow(
        ForbiddenException,
      );
      await expect(
        checklists.reviewChecklistItem(proofOnlyUser, 'ci-1', { decision: 'APPROVE' }),
      ).rejects.toThrow(ForbiddenException);

      // 3. Outsider reviewer without project access cannot review/approve checklist item
      await expect(
        checklists.reviewChecklistItem(outsiderReviewer, 'ci-1', { decision: 'APPROVE' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Time tracking isolation & anti-self-approval', () => {
    it('blocks self-approval on edit & decision and blocks access to private project tasks', async () => {
      const workerWithApprove = 'user-worker-approve';
      const privTask = {
        id: taskId,
        workspaceId: wsId,
        projectId: privProjId,
        parentTaskId: null,
        createdBy: 'other',
        ownerId: 'other',
        departmentId: null,
        isArchived: false,
        deletedAt: null,
        approvalHold: null,
        assignments: [{ userId: workerWithApprove }],
        watchers: [],
        departments: [],
      };

      const authz = makeAuthz({
        [workerWithApprove]: {
          perms: {
            [PermissionKey.TASK_READ]: PermissionScope.ALL,
            [PermissionKey.TIME_TRACKING_READ]: PermissionScope.ALL,
            [PermissionKey.TIME_TRACKING_CREATE]: PermissionScope.ALL,
            [PermissionKey.TIME_TRACKING_APPROVE]: PermissionScope.ALL,
          },
        },
        [otherMemberId]: {
          perms: {
            [PermissionKey.TASK_READ]: PermissionScope.ALL,
            [PermissionKey.TIME_TRACKING_READ]: PermissionScope.ALL,
            [PermissionKey.TIME_TRACKING_CREATE]: PermissionScope.ALL,
          },
        },
      });

      const projectAccess = makeProjectAccess({
        [privProjId]: {
          [workerWithApprove]: { canView: true, perms: { view: true, create_edit_tasks: true } },
          [otherMemberId]: { canView: false, perms: { view: false, create_edit_tasks: false } },
        },
      });

      const entryUpdate = jest.fn().mockImplementation(async ({ data }) => ({ id: 'te-1', ...data }));
      // Conditional write (PHX-009): the stored row is what a read-back returns.
      let lastEntryWrite: Record<string, unknown> = {};
      const entryUpdateMany = jest.fn().mockImplementation(async ({ data }) => {
        lastEntryWrite = { ...lastEntryWrite, ...data };
        return { count: 1 };
      });
      const prisma: any = {
        task: { findUnique: jest.fn().mockResolvedValue(privTask) },
        workspace: { findUnique: jest.fn().mockResolvedValue({ ownerId: 'owner-1' }) },
        timeEntry: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'te-1',
            workspaceId: wsId,
            taskId,
            userId: workerWithApprove,
            durationSeconds: 600,
            approvalStatus: 'PENDING_APPROVAL',
            deletedAt: null,
            task: privTask,
          }),
          update: entryUpdate,
          updateMany: entryUpdateMany,
          findUniqueOrThrow: jest.fn().mockImplementation(async () => ({ id: 'te-1', ...lastEntryWrite })),
        },
      };
      const configService: any = {
        resolveEffectiveConfiguration: jest.fn().mockResolvedValue({
          effective: { timeTrackingEnabled: true, requireApprovalForManualEdits: true },
        }),
      };

      const timeSvc = new TimeTrackingService(
        prisma,
        authz,
        { logEvent: jest.fn() } as any,
        configService,
        undefined,
        undefined,
        undefined,
      );
      (timeSvc as any).projectAccess = projectAccess;

      // Outsider without private project view cannot start timer or read entries
      await expect(timeSvc.startTimer(otherMemberId, { taskId })).rejects.toThrow(ForbiddenException);
      await expect(timeSvc.listTaskTimeEntries(otherMemberId, taskId)).rejects.toThrow(ForbiddenException);

      // Worker editing own entry cannot self-approve even with TIME_TRACKING_APPROVE
      const edited = await timeSvc.updateTimeEntry(workerWithApprove, 'te-1', { durationSeconds: 900 });
      expect(edited.approvalStatus).toBe('PENDING_APPROVAL');

      // Worker cannot approve own time log via decideTimeEntryApproval
      await expect(
        timeSvc.decideTimeEntryApproval(workerWithApprove, 'te-1', { decision: 'APPROVE' }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('Approval gate hold enforcement & Action capabilities', () => {
    it('blocks transitions while task is on CREATION hold and exposes read-only actionCapabilities for PUBLIC viewer', async () => {
      const prismaGate: any = {
        approvalRequest: {
          findFirst: jest.fn().mockImplementation(async ({ where }: any) => {
            if (where?.checkpoint === 'CREATION') return { id: 'req-create-1' };
            return null;
          }),
        },
        task: {
          findUnique: jest.fn().mockResolvedValue({ workspaceId: wsId, approvalHold: 'CREATION' }),
        },
      };
      const gate = new ApprovalGateService(prismaGate, {} as any, {} as any, {} as any);
      await expect(gate.status(authorId, { id: taskId, workspaceId: wsId, statusId: 's1' }, { id: 's2', category: 'ACTIVE' })).rejects.toThrow(
        ConflictException,
      );

      // Public project viewer receives canView=true and all mutation capabilities=false
      const authz = makeAuthz({
        [viewerId]: {
          perms: {
            [PermissionKey.TASK_READ]: PermissionScope.ALL,
            [PermissionKey.TASK_UPDATE]: PermissionScope.ALL,
            [PermissionKey.COMMENT_CREATE]: PermissionScope.ALL,
            [PermissionKey.CHECKLIST_SUBMIT_PROOF]: PermissionScope.ALL,
          },
        },
      });
      const projectAccess = makeProjectAccess({
        [pubProjId]: {
          [viewerId]: { canView: true, perms: { view: true, create_edit_tasks: false, assign_tasks: false, manage_files: false } },
        },
      });
      const caps = await resolveTaskActionCapabilities(
        { prisma: {}, authz, projectAccess },
        viewerId,
        { id: taskId, workspaceId: wsId, projectId: pubProjId, status: { category: 'ACTIVE' } },
      );
      expect(caps.canView).toBe(true);
      expect(caps.canUpdate).toBe(false);
      expect(caps.canAssign).toBe(false);
      expect(caps.canComment).toBe(false);
      expect(caps.canUploadAttachment).toBe(false);
      expect(caps.canSubmitChecklistProof).toBe(false);
      expect(caps.canSubmitProof).toBe(false);
    });
  });
});
