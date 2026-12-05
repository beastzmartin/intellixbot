import { ForbiddenException } from '@nestjs/common';
import {
  DevFallbackStore,
  DEV_ADMIN_USER_ID,
  DEV_WORKSPACE_ID,
} from '../../src/core/database/dev-fallback.store';
import { PermissionKey, PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';
import { FilesController } from '../../src/modules/integrations/files.controller';
import { ProjectAccessService } from '../../src/modules/projects/services/project-access.service';
import { TasksService } from '../../src/modules/tasks/services/tasks.service';
import { ChecklistsService } from '../../src/modules/checklists/services/checklists.service';

describe('Prompt 1 Read Policy & DevFallbackStore Parity (HIER-001, 004, 014, 028)', () => {
  let devStore: DevFallbackStore;

  beforeEach(() => {
    process.env.NODE_ENV = 'test';
    devStore = new DevFallbackStore();
  });

  describe('FilesController fail-closed asset authorization', () => {
    it('fails closed for unknown entity types and orphaned TASK_ATTACHMENT when DB state is unavailable', async () => {
      const storageMock: any = {
        assertWorkspaceIsolation: jest.fn(),
        getAssetById: jest.fn(),
        downloadObject: jest.fn().mockResolvedValue(Buffer.from('ok')),
        getSignedUrl: jest.fn().mockResolvedValue('https://signed.example/test'),
      };
      const authzMock: any = {
        assertPermission: jest.fn().mockResolvedValue(undefined),
        getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.ALL),
      };

      // Intentionally omit prisma/devStore (simulating unavailable state in deployed env)
      const controller = new FilesController(storageMock, authzMock);

      storageMock.getAssetById.mockResolvedValue({
        id: 'asset_unknown',
        workspaceId: 'ws_1',
        ownerUserId: 'other_user',
        entityType: 'UNKNOWN_ASSET_KIND',
        entityId: '123',
        providerKey: 'LOCAL_STORAGE',
        storageKey: 'ws/ws_1/unknown/123',
        originalFileName: 'secret.txt',
        mimeType: 'text/plain',
      });
      await expect(controller.getAssetMetadata('user_1', 'asset_unknown', 'ws_1')).rejects.toThrow(
        ForbiddenException,
      );

      storageMock.getAssetById.mockResolvedValue({
        id: 'asset_task_orphan',
        workspaceId: 'ws_1',
        ownerUserId: 'other_user',
        entityType: 'TASK_ATTACHMENT',
        entityId: 'task_missing',
        providerKey: 'LOCAL_STORAGE',
        storageKey: 'ws/ws_1/task/task_missing',
        originalFileName: 'spec.pdf',
        mimeType: 'application/pdf',
      });
      await expect(controller.getAssetMetadata('user_1', 'asset_task_orphan', 'ws_1')).rejects.toThrow(
        ForbiddenException,
      );
    });

    it('restricts unlinked GENERAL draft assets to their uploader and blocks unrelated workspace members', async () => {
      const storageMock: any = {
        assertWorkspaceIsolation: jest.fn(),
        getAssetById: jest.fn().mockResolvedValue({
          id: 'asset_gen',
          workspaceId: 'ws_1',
          ownerUserId: 'uploader_1',
          entityType: 'GENERAL',
          entityId: null,
          providerKey: 'LOCAL_STORAGE',
          storageKey: 'ws/ws_1/general/draft.png',
          originalFileName: 'draft.png',
          mimeType: 'image/png',
        }),
        getSignedUrl: jest.fn().mockResolvedValue('https://r2.example/signed'),
      };
      const authzMock: any = {
        assertPermission: jest.fn().mockResolvedValue(undefined),
      };
      const prismaMock: any = {
        taskAttachment: { findFirst: jest.fn().mockResolvedValue(null) },
        projectAttachment: { findFirst: jest.fn().mockResolvedValue(null) },
      };
      const controller = new FilesController(storageMock, authzMock, prismaMock, devStore);

      await expect(controller.getAssetMetadata('other_user', 'asset_gen', 'ws_1')).rejects.toThrow(
        ForbiddenException,
      );
      const allowed = await controller.getPresignedDownloadUrl('uploader_1', 'asset_gen', 'ws_1', '99999');
      expect(allowed.assetId).toBe('asset_gen');
      expect(storageMock.getSignedUrl).toHaveBeenCalledWith(
        expect.objectContaining({ expiresSeconds: 900 }),
      );
    });
  });

  describe('DevFallbackStore visibility & scope enforcement (HIER-028)', () => {
    it('enforces PRIVATE project & OWN/ASSIGNED task scope consistently across getTask, getTaskActivity, getTaskComments, getTaskAttachments, and listReviewQueue', async () => {
      const outsiderId = 'dev_outsider_emp';
      const privOwnerId = 'dev_priv_owner';

      devStore.memberships.set('mem_out', {
        id: 'mem_out',
        workspaceId: DEV_WORKSPACE_ID,
        userId: outsiderId,
        status: 'ACTIVE',
        role: { key: 'MEMBER' },
      });
      devStore.projects.set('proj_priv_dev', {
        id: 'proj_priv_dev',
        workspaceId: DEV_WORKSPACE_ID,
        name: 'Private Dev Project',
        visibility: 'PRIVATE',
        ownerId: privOwnerId,
        createdBy: privOwnerId,
        deletedAt: null,
        status: 'ACTIVE',
      });
      devStore.tasks.set('task_priv_dev', {
        id: 'task_priv_dev',
        workspaceId: DEV_WORKSPACE_ID,
        projectId: 'proj_priv_dev',
        taskKey: 'PRV-1',
        title: 'Secret Dev Task',
        createdBy: privOwnerId,
        ownerId: privOwnerId,
        assignments: [],
        checklists: [
          {
            id: 'cl_1',
            workspaceId: DEV_WORKSPACE_ID,
            items: [{ id: 'cli_1', title: 'Secret proof item', isArchived: false }],
          },
        ],
        deletedAt: null,
        isArchived: false,
      });
      devStore.taskActivities.set('task_priv_dev', [
        { id: 'ta_1', workspaceId: DEV_WORKSPACE_ID, actorId: privOwnerId, activityType: 'task.created' },
      ]);
      devStore.taskComments.set('task_priv_dev', [
        { id: 'tc_1', taskId: 'task_priv_dev', content: 'Confidential comment', deletedAt: null },
      ]);
      devStore.taskAttachments.set('task_priv_dev', [
        { id: 'tatt_1', taskId: 'task_priv_dev', workspaceId: DEV_WORKSPACE_ID, originalFileName: 'secret.pdf', deletedAt: null },
      ]);

      const authzByActor: any = {
        assertPermission: jest.fn().mockResolvedValue(undefined),
        can: jest.fn().mockResolvedValue(true),
        getEffectiveScope: jest.fn().mockImplementation(async (uid: string) =>
          uid === privOwnerId || uid === DEV_ADMIN_USER_ID ? PermissionScope.ALL : PermissionScope.OWN,
        ),
        assertSignInPolicy: jest.fn().mockResolvedValue(undefined),
      };
      const prismaOffline: any = {
        workspace: { findUnique: jest.fn().mockRejectedValue(Object.assign(new Error('offline'), { code: 'P1001' })) },
        project: { findUnique: jest.fn().mockRejectedValue(Object.assign(new Error('offline'), { code: 'P1001' })) },
        checklistItem: { findMany: jest.fn().mockRejectedValue(Object.assign(new Error('offline'), { code: 'P1001' })) },
      };

      const projectAccess = new ProjectAccessService(prismaOffline, authzByActor, devStore);
      const tasksService = new TasksService(
        prismaOffline,
        authzByActor,
        { logEvent: jest.fn() } as any,
        { ensureDefaultStatuses: jest.fn() } as any,
        undefined,
        projectAccess,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        devStore,
      );
      const checklistsService = new ChecklistsService(
        prismaOffline,
        authzByActor,
        undefined,
        undefined,
        undefined,
        devStore,
        undefined,
        projectAccess,
      );

      // Outsider blocked on PRIVATE project & task across all DevFallbackStore read paths
      const accessibleOut = await projectAccess.getAccessibleProjectIds(outsiderId, DEV_WORKSPACE_ID);
      expect(accessibleOut).not.toContain('proj_priv_dev');

      await expect(tasksService.getTask(outsiderId, 'task_priv_dev')).rejects.toThrow(ForbiddenException);
      await expect(tasksService.getTaskActivity(outsiderId, 'task_priv_dev')).rejects.toThrow(ForbiddenException);
      await expect(tasksService.getTaskComments(outsiderId, 'task_priv_dev')).rejects.toThrow(ForbiddenException);
      await expect(tasksService.getTaskAttachments(outsiderId, 'task_priv_dev')).rejects.toThrow(ForbiddenException);

      const queueOut = await checklistsService.listReviewQueue(outsiderId, DEV_WORKSPACE_ID);
      expect(queueOut.items).toEqual([]);

      // Private project owner succeeds
      const ownerTask = await tasksService.getTask(privOwnerId, 'task_priv_dev');
      expect(ownerTask.id).toBe('task_priv_dev');
      const queueOwner = await checklistsService.listReviewQueue(privOwnerId, DEV_WORKSPACE_ID);
      expect(queueOwner.items.map((i: any) => i.id)).toEqual(['cli_1']);
    });
  });
});
