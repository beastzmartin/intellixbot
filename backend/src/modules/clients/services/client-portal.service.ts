import { EntitlementsService } from '../../saas/core/entitlements.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { storageProviderUnavailable } from '../../integrations/storage-errors';
import {
  DEFAULT_MAX_UPLOAD_BYTES,
  inspectAndValidateUpload,
  normalizeAndValidateStorageKey,
  resolveContainedStoragePath,
} from '../../integrations/file-security.util';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional, forwardRef } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import { CustomFieldsService } from '../../custom-fields/services/custom-fields.service';
import { TaskDeadlineService } from '../../task-settings/services/task-deadline.service';
import { ApprovalGateService } from '../../approvals/services/approval-gate.service';
import { currentCycle, isOfCycle, lockSignOff, refreshSignOff } from './client-signoff.helper';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../events/services/outbox.service';
import { TaskStatusesService } from '../../task-statuses/services/task-statuses.service';
import { ProjectProgressService } from '../../projects/services/project-progress.service';
import { ProjectCollaborationService } from '../../projects/services/project-collaboration.service';
import { ProjectClientsService } from './project-clients.service';
import { WorkspaceAuthPolicyService } from '../../auth/services/workspace-auth-policy.service';
import {
  ClientPermissionsMap,
  ClientPortalTaskRequestDto,
  ClientPortalCommentDto,
  ClientPortalPreferencesDto,
  DecideClientApprovalDto,
  UploadClientPortalFileDto,
  UpdateClientPortalProfileDto,
} from '../dto/client.dto';

const ALLOWED_EXTENSIONS = new Set([
  '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
  '.txt', '.md', '.csv', '.json', '.png', '.jpg', '.jpeg',
  '.gif', '.webp', '.zip',
]);

@Injectable()
export class ClientPortalService {
  private readonly uploadsRoot = path.resolve(process.cwd(), 'uploads', 'projects');

  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;
  @Optional() @Inject(PlatformStorageService) private readonly platformStorage?: PlatformStorageService;

  @Optional() @Inject(TaskDeadlineService) private readonly deadlines?: TaskDeadlineService;
  @Optional() @Inject(CustomFieldsService) private readonly customFields?: CustomFieldsService;

  @Optional() @Inject(forwardRef(() => ApprovalGateService)) private readonly approvalGate?: ApprovalGateService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly projectClientsService: ProjectClientsService,
    @Optional() private readonly outboxService?: OutboxService,
    @Optional() private readonly taskStatusesService?: TaskStatusesService,
    @Optional()
    @Inject(forwardRef(() => ProjectProgressService))
    private readonly projectProgress?: ProjectProgressService,
    @Optional()
    @Inject(forwardRef(() => ProjectCollaborationService))
    private readonly projectCollaboration?: ProjectCollaborationService,
    @Optional() private readonly signInPolicy?: WorkspaceAuthPolicyService,
  ) { }

  private isVisibleToClient(
    visibility: string | null | undefined,
    visibleClientIdsJson: string | null | undefined,
    clientId: string,
  ): boolean {
    if (visibility === 'CLIENT_VISIBLE') return true;
    if (visibility === 'SELECTED_CLIENTS' && visibleClientIdsJson) {
      try {
        const list: string[] = JSON.parse(visibleClientIdsJson);
        return Array.isArray(list) && list.includes(clientId);
      } catch {
        return false;
      }
    }
    return false;
  }

  private async assertClientProjectAccess(
    userId: string,
    projectId: string,
    requiredPermission?: keyof ClientPermissionsMap,
  ) {
    const pc = await this.prisma.projectClient.findFirst({
      where: {
        userId,
        projectId,
        status: 'ACTIVE',
      },
      include: {
        client: {
          select: {
            id: true,
            name: true,
            companyName: true,
            clientType: true,
            logoUrl: true,
            status: true,
          },
        },
        project: {
          select: {
            id: true,
            workspaceId: true,
            name: true,
            slug: true,
            description: true,
            identifierPrefix: true,
            icon: true,
            color: true,
            status: true,
            progressStatus: true,
            progress: true,
            startDate: true,
            dueDate: true,
            clientPortalEnabled: true,
            deletedAt: true,
            owner: { select: { id: true, displayName: true, avatarUrl: true } },
            workspace: {
              select: { id: true, name: true, logoUrl: true, brandName: true, brandColor: true },
            },
          },
        },
      },
    });

    if (
      !pc ||
      !pc.project ||
      pc.project.deletedAt ||
      pc.project.status === 'ARCHIVED' ||
      !pc.project.clientPortalEnabled ||
      pc.client.status !== 'ACTIVE'
    ) {
      throw new ForbiddenException({
        code: 'CLIENT_PORTAL_ACCESS_DENIED',
        message: 'You do not have active client access to this project.',
      });
    }

    await this.signInPolicy?.assertSatisfied(userId, pc.project.workspaceId);

    const permissions = this.projectClientsService.mergeClientPermissions(
      pc.permissionsJson,
      pc.projectRole,
    );

    if (requiredPermission && !permissions[requiredPermission]) {
      throw new ForbiddenException({
        code: 'CLIENT_PERMISSION_DENIED',
        message: `Client permission "${requiredPermission}" is disabled for this project.`,
      });
    }

    // Update lastActiveAt silently
    await this.prisma.projectClient
      .update({ where: { id: pc.id }, data: { lastActiveAt: new Date() } })
      .catch(() => { });

    return { projectClient: pc, project: pc.project, client: pc.client, permissions };
  }

  async listClientProjects(userId: string) {
    const memberships = await this.prisma.projectClient.findMany({
      where: {
        userId,
        status: 'ACTIVE',
        client: { status: 'ACTIVE', deletedAt: null },
        project: { deletedAt: null, status: { not: 'ARCHIVED' }, clientPortalEnabled: true },
      },
      include: {
        client: {
          select: { id: true, name: true, companyName: true, logoUrl: true, clientType: true },
        },
        project: {
          select: {
            id: true,
            name: true,
            slug: true,
            identifierPrefix: true,
            description: true,
            icon: true,
            color: true,
            status: true,
            progressStatus: true,
            progress: true,
            startDate: true,
            dueDate: true,
            workspace: {
              select: { id: true, name: true, logoUrl: true, brandName: true, brandColor: true },
            },
            owner: { select: { id: true, displayName: true, avatarUrl: true } },
          },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    const items = await Promise.all(
      memberships.map(async (m) => {
        const perms = this.projectClientsService.mergeClientPermissions(
          m.permissionsJson,
          m.projectRole,
        );
        const pendingApprovals = await this.prisma.clientApproval.count({
          where: {
            projectId: m.projectId,
            status: 'AWAITING_CLIENT_APPROVAL',
            OR: [{ clientId: null }, { clientId: m.clientId }],
          },
        });
        return {
          projectClientId: m.id,
          projectRole: m.projectRole,
          notificationFrequency: m.notificationFrequency,
          receiveWhatsappUpdates: m.receiveWhatsappUpdates,
          receiveEmailUpdates: m.receiveEmailUpdates,
          permissions: perms,
          client: m.client,
          pendingApprovals,
          project: {
            ...m.project,
            progress: perms.viewProgress ? m.project.progress : null,
            progressStatus: perms.viewProgress ? m.project.progressStatus : null,
            startDate: perms.viewDeadlines ? m.project.startDate : null,
            dueDate: perms.viewDeadlines ? m.project.dueDate : null,
          },
        };
      }),
    );

    return items;
  }

  async getClientProjectWorkspace(userId: string, projectId: string) {
    const { projectClient, project, client, permissions } = await this.assertClientProjectAccess(
      userId,
      projectId,
    );

    const [tasksRaw, milestonesRaw, projectFilesRaw, commentsRaw, approvalsRaw, activityRaw] =
      await Promise.all([
        permissions.viewSharedTasks
          ? this.prisma.task.findMany({
            where: {
              projectId,
              deletedAt: null,
              isArchived: false,
              visibility: { in: ['CLIENT_VISIBLE', 'SELECTED_CLIENTS'] },
            },
            select: {
              id: true,
              taskKey: true,
              title: true,
              description: true,
              priority: true,
              dueDate: true,
              startDate: true,
              completedAt: true,
              progress: true,
              visibility: true,
              visibleClientIds: true,
              requiresClientApproval: true,
              clientApprovalStatus: true,
              isClientRequest: true,
              approvalHold: true,
              status: { select: { id: true, name: true, color: true, category: true } },
              milestone: { select: { id: true, title: true } },
              attachments: {
                where: {
                  deletedAt: null,
                  visibility: { in: ['CLIENT_VISIBLE', 'SELECTED_CLIENTS'] },
                },
                select: {
                  id: true,
                  originalFileName: true,
                  mimeType: true,
                  sizeBytes: true,
                  visibility: true,
                  visibleClientIds: true,
                  downloadEnabled: true,
                  createdAt: true,
                  uploader: { select: { id: true, displayName: true } },
                },
              },
            },
            orderBy: [{ sortOrder: 'asc' }, { createdAt: 'desc' }],
          })
          : Promise.resolve([]),
        permissions.viewMilestones
          ? this.prisma.milestone.findMany({
            where: {
              projectId,
              visibility: { in: ['CLIENT_VISIBLE', 'SELECTED_CLIENTS'] },
            },
            select: {
              id: true,
              title: true,
              description: true,
              deliverables: true,
              targetDate: true,
              completionDate: true,
              status: true,
              progress: true,
              visibility: true,
              visibleClientIds: true,
              requiresClientApproval: true,
              clientApprovalStatus: true,
            },
            orderBy: [{ sortOrder: 'asc' }, { targetDate: 'asc' }],
          })
          : Promise.resolve([]),
        permissions.viewSharedFiles
          ? this.prisma.projectAttachment.findMany({
            where: {
              projectId,
              deletedAt: null,
              visibility: { in: ['CLIENT_VISIBLE', 'SELECTED_CLIENTS'] },
            },
            select: {
              id: true,
              originalFileName: true,
              mimeType: true,
              sizeBytes: true,
              category: true,
              description: true,
              versionNumber: true,
              visibility: true,
              visibleClientIds: true,
              downloadEnabled: true,
              createdAt: true,
              uploader: { select: { id: true, displayName: true } },
            },
            orderBy: { createdAt: 'desc' },
          })
          : Promise.resolve([]),
        permissions.viewOverview || permissions.addComments
          ? this.prisma.projectComment.findMany({
            where: {
              projectId,
              deletedAt: null,
              parentCommentId: null,
              visibility: { in: ['CLIENT_VISIBLE', 'SELECTED_CLIENTS'] },
            },
            include: {
              author: { select: { id: true, displayName: true, avatarUrl: true, accountType: true } },
              reactions: { include: { user: { select: { id: true, displayName: true } } } },
              replies: {
                where: {
                  deletedAt: null,
                  visibility: { in: ['CLIENT_VISIBLE', 'SELECTED_CLIENTS'] },
                },
                include: {
                  author: { select: { id: true, displayName: true, avatarUrl: true, accountType: true } },
                },
                orderBy: { createdAt: 'asc' },
              },
            },
            orderBy: [{ isPinned: 'desc' }, { createdAt: 'desc' }],
          })
          : Promise.resolve([]),
        this.prisma.clientApproval.findMany({
          where: {
            projectId,
            OR: [{ clientId: null }, { clientId: client.id }],
          },
          include: {
            requester: { select: { id: true, displayName: true } },
            reviewer: { select: { id: true, displayName: true } },
            history: { orderBy: { createdAt: 'desc' } },
          },
          orderBy: { requestedAt: 'desc' },
        }),
        permissions.viewOverview
          ? this.prisma.projectActivity.findMany({
            where: {
              projectId,
              visibility: { in: ['CLIENT_VISIBLE', 'SELECTED_CLIENTS'] },
            },
            select: {
              id: true,
              activityType: true,
              entityType: true,
              newValue: true,
              visibility: true,
              visibleClientIds: true,
              createdAt: true,
              actor: { select: { id: true, displayName: true, avatarUrl: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 30,
          })
          : Promise.resolve([]),
      ]);

    const ownAnswer = (entityType: string, entityId: string) => {
      const own = approvalsRaw.filter((a) => a.clientId === client.id && a.entityType === entityType && a.entityId === entityId && a.status !== 'NOT_REQUESTED');
      return (own.find((a) => a.status === 'AWAITING_CLIENT_APPROVAL') || own[0])?.status;
    };

    const sharedTasks = tasksRaw
      .filter((t) => this.isVisibleToClient(t.visibility, t.visibleClientIds, client.id))
      .map(({ approvalHold, ...t }) => ({
        ...t,
        awaitingTeamApproval: Boolean(approvalHold),
        // Their own answer: what another client said is between that client and the team
        clientApprovalStatus: ownAnswer('TASK', t.id) || t.clientApprovalStatus,
        startDate: permissions.viewDeadlines ? t.startDate : null,
        dueDate: permissions.viewDeadlines ? t.dueDate : null,
        attachments: permissions.viewSharedFiles
          ? t.attachments.filter((a) => this.isVisibleToClient(a.visibility, a.visibleClientIds, client.id))
          : [],
      }));

    const milestones = milestonesRaw
      .filter((m) => this.isVisibleToClient(m.visibility, m.visibleClientIds, client.id))
      .map((m) => ({
        ...m,
        clientApprovalStatus: ownAnswer('MILESTONE', m.id) || m.clientApprovalStatus,
        targetDate: permissions.viewDeadlines ? m.targetDate : null,
        progress: permissions.viewProgress ? m.progress : null,
      }));

    const taskAttachmentFiles = permissions.viewSharedFiles
      ? sharedTasks.flatMap((t) =>
        (t.attachments || []).map((a) => ({
          ...a,
          source: 'TASK' as const,
          taskKey: t.taskKey,
          taskTitle: t.title,
        })),
      )
      : [];

    const files = [
      ...projectFilesRaw
        .filter((f) => this.isVisibleToClient(f.visibility, f.visibleClientIds, client.id))
        .map((f) => ({ ...f, source: 'PROJECT' as const })),
      ...taskAttachmentFiles,
    ];

    const comments = commentsRaw.filter((c) =>
      this.isVisibleToClient(c.visibility, c.visibleClientIds, client.id),
    );

    const activity = activityRaw.filter((a) =>
      this.isVisibleToClient(a.visibility, a.visibleClientIds, client.id),
    );

    const completedTasksCount = sharedTasks.filter((t) => t.status.category === 'DONE').length;

    return {
      project: {
        id: project.id,
        name: project.name,
        description: permissions.viewOverview ? project.description : null,
        icon: project.icon,
        color: project.color,
        status: project.status,
        progressStatus: permissions.viewProgress ? project.progressStatus : null,
        progress: permissions.viewProgress ? project.progress : null,
        startDate: permissions.viewDeadlines ? project.startDate : null,
        dueDate: permissions.viewDeadlines ? project.dueDate : null,
        workspace: project.workspace,
        owner: project.owner,
      },
      client,
      projectClient: {
        id: projectClient.id,
        projectRole: projectClient.projectRole,
        notificationFrequency: projectClient.notificationFrequency,
        receiveWhatsappUpdates: projectClient.receiveWhatsappUpdates,
        receiveEmailUpdates: projectClient.receiveEmailUpdates,
      },
      permissions,
      summary: {
        sharedTasksCount: sharedTasks.length,
        completedSharedTasks: completedTasksCount,
        milestonesCount: milestones.length,
        filesCount: files.length,
        pendingApprovalsCount: approvalsRaw.filter((a) => a.status === 'AWAITING_CLIENT_APPROVAL').length,
      },
      tasks: sharedTasks,
      milestones,
      files,
      comments,
      approvals: approvalsRaw,
      activity,
    };
  }

  async submitTaskRequest(userId: string, projectId: string, dto: ClientPortalTaskRequestDto) {
    const { project, client } = await this.assertClientProjectAccess(
      userId,
      projectId,
      'submitTaskRequests',
    );

    await this.taskStatusesService?.ensureDefaultStatuses(project.workspaceId);
    const defaultStatus = await this.prisma.taskStatus.findFirst({
      where: { workspaceId: project.workspaceId, category: 'NOT_STARTED' },
      orderBy: { sortOrder: 'asc' },
    });
    if (!defaultStatus) {
      throw new BadRequestException({ code: 'NO_DEFAULT_STATUS', message: 'Project task workflow is not initialized.' });
    }

    let taskList = await this.prisma.taskList.findFirst({
      where: { projectId, deletedAt: null },
      orderBy: { sortOrder: 'asc' },
    });
    if (!taskList) {
      taskList = await this.prisma.taskList.create({
        data: {
          workspaceId: project.workspaceId,
          projectId,
          name: 'Client Requests',
          createdBy: project.owner.id,
        },
      });
    }

    const projCounter = await this.prisma.project.update({
      where: { id: projectId },
      data: { taskCounter: { increment: 1 } },
      select: { identifierPrefix: true, taskCounter: true },
    });

    // A client is not a member: the request follows the workspace's due time, and internal fields start with their defaults
    const due = await this.deadlines?.resolve({
      workspaceId: project.workspaceId,
      creatorId: null,
      dueDate: dto.dueDate,
      projectId,
    });
    const fieldChanges =
      (await this.customFields?.prepareForCreate(null, project.workspaceId, { projectId, taskType: 'REQUEST' }, [], {
        enforceRequired: false,
      })) || [];

    const write = async (tx: Prisma.TransactionClient) => {
      const created = await tx.task.create({
        data: {
          workspaceId: project.workspaceId,
          projectId,
          taskListId: taskList.id,
          taskNumber: projCounter.taskCounter,
          taskKey: `${projCounter.identifierPrefix}-${projCounter.taskCounter}`,
          title: dto.title.trim(),
          description: dto.description?.trim() || null,
          taskType: 'REQUEST',
          priority: dto.priority || 'MEDIUM',
          statusId: defaultStatus.id,
          dueDate: due ? due.dueDate : dto.dueDate ? new Date(dto.dueDate) : null,
          dueTimezone: due?.dueTimezone ?? null,
          defaultDueTimeApplied: due?.defaultApplied ?? false,
          visibility: 'CLIENT_VISIBLE',
          visibleClientIds: JSON.stringify([client.id]),
          isClientRequest: true,
          requestedByClientId: client.id,
          createdBy: userId,
          ownerId: project.owner.id,
        },
        include: { status: true },
      });
      await this.customFields?.writeChanges(
        tx,
        { workspaceId: project.workspaceId, taskId: created.id, userId: null, history: false },
        fieldChanges,
      );
      return created;
    };
    // New work follows the workspace's approval rules whoever asks for it. A client cannot ask for an approval, so
    // the request is made for them in the name of whoever answers for the project.
    const gate = this.approvalGate;
    const created = gate
      ? await (async () => {
        const submitterId = await gate.submitterFor(project.workspaceId, project.owner.id);
        const r = await gate.write(
          project.workspaceId,
          async (tx) => {
            const task = await write(tx);
            const outcome = await gate.created(submitterId, task.id, tx);
            return { task: { ...task, approvalHold: outcome.held?.checkpoint === 'CREATION' ? 'CREATION' : null }, outcome };
          },
          (x) => [x.outcome],
        );
        return r.task;
      })()
      : await write(this.prisma as unknown as Prisma.TransactionClient);

    await this.projectCollaboration?.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'task.client_request.created',
      entityType: 'task',
      entityId: created.id,
      newValue: `${created.taskKey}: ${created.title}`,
      visibility: 'CLIENT_VISIBLE',
    });

    await this.projectProgress?.recalculateProjectProgress(projectId);

    await this.outboxService?.recordEvent({
      eventType: 'task.client_request.created',
      workspaceId: project.workspaceId,
      actorId: userId,
      resourceType: 'project',
      resourceId: projectId,
      resourceVersion: 1,
      data: {
        projectId,
        projectName: project.name,
        taskId: created.id,
        taskKey: created.taskKey,
        taskTitle: created.title,
        clientName: client.name,
      },
    });

    return created;
  }

  async addPortalComment(userId: string, projectId: string, dto: ClientPortalCommentDto) {
    const { project, client } = await this.assertClientProjectAccess(
      userId,
      projectId,
      'addComments',
    );

    const comment = await this.prisma.projectComment.create({
      data: {
        workspaceId: project.workspaceId,
        projectId,
        authorId: userId,
        parentCommentId: dto.parentCommentId || null,
        content: dto.content.trim(),
        visibility: 'CLIENT_VISIBLE',
        visibleClientIds: JSON.stringify([client.id]),
      },
      include: {
        author: { select: { id: true, displayName: true, avatarUrl: true, accountType: true } },
      },
    });

    await this.projectCollaboration?.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.client.commented',
      entityType: 'comment',
      entityId: comment.id,
      newValue: dto.content.trim().slice(0, 80),
      visibility: 'CLIENT_VISIBLE',
    });

    await this.outboxService?.recordEvent({
      eventType: 'project.comment.created',
      workspaceId: project.workspaceId,
      actorId: userId,
      resourceType: 'project',
      resourceId: projectId,
      resourceVersion: 1,
      data: {
        projectId,
        projectName: project.name,
        commentId: comment.id,
        authorName: client.name,
        visibility: 'CLIENT_VISIBLE',
        fromClient: true,
      },
    });

    return comment;
  }

  async uploadPortalFile(
    userId: string,
    projectId: string,
    dto: UploadClientPortalFileDto,
  ) {
    const { project, client } = await this.assertClientProjectAccess(
      userId,
      projectId,
      'uploadFiles',
    );

    if (!dto.contentBase64) {
      throw new BadRequestException({
        code: 'MISSING_UPLOAD_CONTENT',
        message: 'File contentBase64 payload is required.',
      });
    }
    if (!this.platformStorage) {
      throw storageProviderUnavailable();
    }

    const inspected = inspectAndValidateUpload({
      originalFileName: dto.originalFileName,
      mimeType: dto.mimeType,
      contentBase64: dto.contentBase64,
      maxBytes: DEFAULT_MAX_UPLOAD_BYTES,
      allowedExtensions: ALLOWED_EXTENSIONS,
    });

    const executePortalUpload = async () => {
      const stored = await this.platformStorage!.uploadFile({
        workspaceId: project.workspaceId,
        ownerUserId: userId,
        entityType: 'PROJECT_ATTACHMENT',
        entityId: projectId,
        originalFileName: inspected.cleanFileName,
        mimeType: inspected.verifiedMimeType,
        buffer: inspected.buffer,
        visibility: 'CLIENT_VISIBLE',
        isPrivate: true,
        skipQuotaCheck: true,
      });

      try {
        return await this.prisma.projectAttachment.create({
          data: {
            workspaceId: project.workspaceId,
            projectId,
            uploadedBy: userId,
            storageKey: stored.storageKey,
            storageProvider: stored.providerKey,
            storageBucket: stored.bucketName,
            originalFileName: stored.originalFileName,
            mimeType: stored.mimeType,
            sizeBytes: stored.sizeBytes,
            checksum: stored.checksumSha256,
            category: 'CLIENT_UPLOAD',
            description: dto.description || null,
            visibility: 'CLIENT_VISIBLE',
            visibleClientIds: JSON.stringify([client.id]),
            downloadEnabled: true,
          },
          include: { uploader: { select: { id: true, displayName: true } } },
        });
      } catch (err) {
        await this.platformStorage!
          .deleteObject({
            providerKey: stored.providerKey,
            storageKey: stored.storageKey,
            bucketName: stored.bucketName,
            assetId: stored.assetId,
          })
          .catch(() => undefined);
        throw err;
      }
    };

    const uploaded =
      this.entitlements && typeof this.entitlements.withStorageReservation === 'function'
        ? await this.entitlements.withStorageReservation(
          project.workspaceId,
          inspected.sizeBytes,
          executePortalUpload,
        )
        : await (async () => {
          await this.entitlements?.assertStorage(project.workspaceId, inspected.sizeBytes);
          return executePortalUpload();
        })();

    await this.projectCollaboration?.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'project.file.uploaded',
      entityType: 'file',
      entityId: uploaded.id,
      newValue: inspected.cleanFileName,
      visibility: 'CLIENT_VISIBLE',
    });

    return uploaded;
  }

  async downloadPortalFile(userId: string, projectId: string, fileId: string) {
    const { client } = await this.assertClientProjectAccess(userId, projectId, 'downloadFiles');

    const projectFile = await this.prisma.projectAttachment.findUnique({ where: { id: fileId } });
    if (projectFile && !projectFile.deletedAt && projectFile.projectId === projectId) {
      if (!this.isVisibleToClient(projectFile.visibility, projectFile.visibleClientIds, client.id) || !projectFile.downloadEnabled) {
        throw new ForbiddenException({
          code: 'FILE_ACCESS_DENIED',
          message: 'This confidential file is not shared with your client portal.',
        });
      }
      let buffer: Buffer | null = null;
      if (this.platformStorage && projectFile.storageKey) {
        buffer = await this.platformStorage
          .downloadObject({
            providerKey: projectFile.storageProvider || 'LOCAL_STORAGE',
            storageKey: projectFile.storageKey,
            bucketName: projectFile.storageBucket || null,
          })
          .catch(() => null);
      }
      if (!buffer && projectFile.storageKey) {
        try {
          const cleanKey = normalizeAndValidateStorageKey(projectFile.storageKey).replace(/^uploads\//, '');
          const fullPath = resolveContainedStoragePath(this.uploadsRoot, cleanKey);
          buffer = fs.existsSync(fullPath) ? fs.readFileSync(fullPath) : null;
        } catch {
          buffer = null;
        }
      }
      return { file: projectFile, buffer };
    }

    const taskFile = await this.prisma.taskAttachment.findUnique({
      where: { id: fileId },
      include: { task: { select: { projectId: true, visibility: true, visibleClientIds: true } } },
    });
    if (taskFile && !taskFile.deletedAt && taskFile.task?.projectId === projectId) {
      const canSeeTask = this.isVisibleToClient(taskFile.task.visibility, taskFile.task.visibleClientIds, client.id);
      const canSeeFile = this.isVisibleToClient(taskFile.visibility, taskFile.visibleClientIds, client.id);
      if (!canSeeTask || !canSeeFile || !taskFile.downloadEnabled) {
        throw new ForbiddenException({
          code: 'FILE_ACCESS_DENIED',
          message: 'This internal task attachment is not accessible.',
        });
      }
      let buffer: Buffer | null = null;
      if (this.platformStorage && taskFile.storageKey) {
        buffer = await this.platformStorage
          .downloadObject({
            providerKey: taskFile.storageProvider || 'LOCAL_STORAGE',
            storageKey: taskFile.storageKey,
            bucketName: taskFile.storageBucket || null,
          })
          .catch(() => null);
      }
      return { file: taskFile, buffer };
    }

    throw new NotFoundException({ code: 'FILE_NOT_FOUND', message: 'File not found.' });
  }

  /**
   * A request that belongs to a step of an approval workflow counts the people seated on that step. Anybody else's
   * answer would close the request without the workflow ever moving on.
   */
  private async assertReviewerSeat(userId: string, stageId: string): Promise<void> {
    const seat = await this.prisma.approvalStageApprover.findUnique({ where: { stageId_userId: { stageId, userId } }, select: { isExternal: true } });
    if (!seat?.isExternal) {
      throw new ForbiddenException({ code: 'CLIENT_APPROVAL_DENIED', message: 'Approval is assigned to another reviewer.' });
    }
    const answered = await this.prisma.clientApproval.count({ where: { approvalStageId: stageId, reviewedByUserId: userId } });
    if (answered) {
      throw new ConflictException({ code: 'CLIENT_APPROVAL_ALREADY_DECIDED', message: 'You already answered this step. The request is waiting for the other reviewers.' });
    }
  }

  async decideApproval(
    userId: string,
    projectId: string,
    approvalId: string,
    dto: DecideClientApprovalDto,
  ) {
    const { project, client, permissions } = await this.assertClientProjectAccess(
      userId,
      projectId,
      dto.decision === 'CHANGES_REQUESTED' ? 'submitFeedback' : 'approveDeliverables',
    );

    const approval = await this.prisma.clientApproval.findUnique({ where: { id: approvalId } });
    if (!approval || approval.projectId !== projectId) {
      throw new NotFoundException({ code: 'CLIENT_APPROVAL_NOT_FOUND', message: 'Approval request not found.' });
    }
    if (approval.clientId && approval.clientId !== client.id) {
      throw new ForbiddenException({ code: 'CLIENT_APPROVAL_DENIED', message: 'Approval is assigned to another client.' });
    }

    // The same decision by the same person again, such as a resent request: answer with what is recorded
    const recorded = () =>
      this.prisma.clientApproval.findUnique({ where: { id: approvalId }, include: { history: { orderBy: { createdAt: 'desc' } } } });
    const settled = (current: { status: string; reviewedByUserId: string | null; submissionCount: number } | null): 'SAME' => {
      if (current && current.status === dto.decision && current.reviewedByUserId === userId && (!dto.submissionCount || dto.submissionCount === current.submissionCount)) return 'SAME';
      throw new ConflictException({
        code: current && current.status === 'NOT_REQUESTED' ? 'CLIENT_APPROVAL_NOT_PENDING' : 'CLIENT_APPROVAL_ALREADY_DECIDED',
        message:
          current && current.status === 'NOT_REQUESTED'
            ? 'This approval is no longer needed.'
            : 'This request was already decided. Reload it to see the result.',
        status: current?.status,
      });
    };
    if (approval.status !== 'AWAITING_CLIENT_APPROVAL') {
      settled(approval);
      return recorded();
    }
    if (dto.submissionCount && dto.submissionCount !== approval.submissionCount) {
      throw new ConflictException({ code: 'CLIENT_APPROVAL_STALE', message: 'A newer version was submitted for your review. Reload the request.', submissionCount: approval.submissionCount });
    }
    if (approval.approvalStageId) await this.assertReviewerSeat(userId, approval.approvalStageId);

    const updated = await this.prisma.$transaction(async (tx) => {
      await lockSignOff(tx, approval);
      // PHX-022: a question about an earlier completion cycle of a reopened task is closed. Read under the lock, so a
      // reopen either happened before this answer (and refuses it) or waits for it (and then sets the answer aside).
      if (!isOfCycle(approval, await currentCycle(tx, approval))) {
        throw new ConflictException({
          code: 'CLIENT_APPROVAL_STALE',
          reason: 'TASK_REOPENED',
          message: 'This work was reopened after you were asked. Wait for the new request.',
        });
      }
      // PHX-022: of several decisions at once one wins. The others wait for this row and then no longer find it pending.
      const won = await tx.clientApproval.updateMany({
        where: { id: approvalId, status: 'AWAITING_CLIENT_APPROVAL', submissionCount: approval.submissionCount },
        data: {
          status: dto.decision,
          reviewedByUserId: userId,
          reviewedAt: new Date(),
          feedback: dto.feedback?.trim() || null,
          supportingFileIds: dto.supportingFileIds?.length
            ? JSON.stringify(dto.supportingFileIds)
            : approval.supportingFileIds,
        },
      });
      if (!won.count) return null;

      await tx.clientApprovalHistory.create({
        data: {
          approvalId,
          actorId: userId,
          action: dto.decision,
          comment: dto.feedback?.trim() || null,
          supportingFileIds: dto.supportingFileIds?.length ? JSON.stringify(dto.supportingFileIds) : null,
        },
      });

      // The work is signed off when everybody who was asked approved it
      await refreshSignOff(tx, approval);

      // Committed with the decision, so an approval workflow waiting for the client always hears of it, once
      await this.outboxService?.recordEvent(
        {
          eventType: 'client.approval.decided',
          workspaceId: project.workspaceId,
          actorId: userId,
          resourceType: 'project',
          resourceId: projectId,
          resourceVersion: approval.submissionCount,
          data: {
            projectId,
            projectName: project.name,
            approvalId,
            title: approval.title,
            decision: dto.decision,
            feedback: dto.feedback,
            clientName: client.name,
            requestedById: approval.requestedById,
          },
        },
        tx,
      );

      return tx.clientApproval.findUnique({
        where: { id: approvalId },
        include: { history: { orderBy: { createdAt: 'desc' } } },
      });
    });
    if (!updated) {
      settled(await this.prisma.clientApproval.findUnique({ where: { id: approvalId } }));
      return recorded();
    }

    await this.projectCollaboration?.logProjectActivity({
      workspaceId: project.workspaceId,
      projectId,
      actorId: userId,
      activityType: 'client.approval.decided',
      entityType: approval.entityType.toLowerCase(),
      entityId: approval.entityId,
      previousValue: approval.status,
      newValue: dto.decision,
      visibility: 'CLIENT_VISIBLE',
    });

    await this.projectProgress?.recalculateProjectProgress(projectId);

    return updated;
  }

  async updatePortalNotificationPreferences(
    userId: string,
    projectId: string,
    dto: ClientPortalPreferencesDto,
  ) {
    const { projectClient, permissions } = await this.assertClientProjectAccess(userId, projectId);
    const updated = await this.prisma.projectClient.update({
      where: { id: projectClient.id },
      data: {
        notificationFrequency: dto.notificationFrequency,
        receiveWhatsappUpdates:
          dto.receiveWhatsappUpdates !== undefined
            ? dto.receiveWhatsappUpdates && permissions.receiveWhatsappUpdates
            : undefined,
        receiveEmailUpdates:
          dto.receiveEmailUpdates !== undefined
            ? dto.receiveEmailUpdates && permissions.receiveEmailUpdates
            : undefined,
      },
    });
    return updated;
  }

  async listClientNotifications(userId: string) {
    const memberships = await this.prisma.projectClient.findMany({
      where: { userId, status: 'ACTIVE' },
      select: { projectId: true },
    });
    const projectIds = memberships.map((m) => m.projectId);
    if (projectIds.length === 0) return [];

    return this.prisma.notification.findMany({
      where: {
        recipientUserId: userId,
        archivedAt: null,
        resourceType: 'project',
        resourceId: { in: projectIds },
      },
      orderBy: { createdAt: 'desc' },
      take: 40,
    });
  }

  async getPortalProfile(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        displayName: true,
        email: true,
        phoneNumber: true,
        avatarUrl: true,
        timezone: true,
        accountType: true,
      },
    });
  }

  async updatePortalProfile(
    userId: string,
    dto: UpdateClientPortalProfileDto,
  ) {
    if (dto.email !== undefined) {
      const current = await this.prisma.user.findUnique({
        where: { id: userId },
        select: { email: true },
      });
      if (dto.email.trim().toLowerCase() !== (current?.email || '').toLowerCase()) {
        throw new BadRequestException({
          code: 'EMAIL_CHANGE_REQUIRES_VERIFICATION',
          message: 'Change your email under Account Settings > Login Methods, where it is verified first.',
        });
      }
    }
    return this.prisma.user.update({
      where: { id: userId },
      data: {
        ...(dto.displayName !== undefined ? { displayName: dto.displayName.trim() } : {}),
        ...(dto.timezone !== undefined ? { timezone: dto.timezone.trim() } : {}),
      },
      select: {
        id: true,
        displayName: true,
        email: true,
        phoneNumber: true,
        avatarUrl: true,
        timezone: true,
        accountType: true,
      },
    });
  }
}
