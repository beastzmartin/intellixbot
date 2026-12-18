import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { OutboxService } from '../../events/services/outbox.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { TaskConfigurationService } from '../../task-settings/services/task-configuration.service';
import { TaskRemindersService } from '../../task-settings/services/task-reminders.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { ProjectProgressService } from '../../projects/services/project-progress.service';
import { TaskCompletionEngineService } from '../../tasks/services/task-completion-engine.service';
import {
  assertTaskReadable,
  isTaskEligibleForReadScope,
  readableTaskWhere,
  resolveTaskReadContext,
} from '../../tasks/services/task-read-policy.helper';
import { assertTaskReferencesInWorkspace } from '../../tasks/services/task-reference-policy.helper';
import {
  FORBIDDEN_TASK_LINK_ENTITY_TYPES,
  isBlockedFilename,
  isDangerousMimeType,
  normalizeAndValidateStorageKey,
} from '../../integrations/file-security.util';
import {
  CreateChecklistDto,
  CreateChecklistItemDto,
  ReviewChecklistItemDto,
  SubmitChecklistProofDto,
  UpdateChecklistDto,
  UpdateChecklistItemDto,
} from '../dto/checklist.dto';

const MAX_PROOF_FILE_SIZE_BYTES = 25 * 1024 * 1024; // 25 MB limit per proof item

/** Handing somebody else's item on, for example to oneself, is not an ordinary edit: it decides whose proof counts. */
const takesFromOther = (item: { assignedUserId?: string | null }, dto: { assignedUserId?: string | null }, userId: string) =>
  dto.assignedUserId !== undefined && Boolean(item.assignedUserId) && item.assignedUserId !== userId && (dto.assignedUserId || null) !== item.assignedUserId;

const REVIEW_PERMISSIONS: PermissionKey[] = [
  PermissionKey.CHECKLIST_REVIEW,
  PermissionKey.CHECKLIST_MANAGE,
  PermissionKey.CHECKLIST_CONFIGURE,
  PermissionKey.TASK_APPROVE,
];

@Injectable()
export class ChecklistsService {
  private readonly logger = new Logger(ChecklistsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly configService?: TaskConfigurationService,
    @Optional() private readonly remindersService?: TaskRemindersService,
    @Optional() private readonly notificationsService?: NotificationsService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly outboxService?: OutboxService,
    @Optional()
    @Inject(forwardRef(() => ProjectAccessService))
    private readonly projectAccess?: ProjectAccessService,
    @Optional()
    @Inject(forwardRef(() => ProjectProgressService))
    private readonly projectProgress?: ProjectProgressService,
    @Optional()
    @Inject(forwardRef(() => TaskCompletionEngineService))
    private readonly completionEngine?: TaskCompletionEngineService,
  ) { }

  private parseJsonSafe<T>(raw: any, fallback: T): T {
    if (raw === null || raw === undefined) return fallback;
    if (typeof raw !== 'string') return raw as T;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private normalizeItemShape(item: any, submissions?: any[]): any {
    const proofTypes = this.parseJsonSafe<string[]>(item.proofTypes, []);
    const attachments = this.parseJsonSafe<any[]>(item.attachments, []);
    return {
      ...item,
      instructions: item.instructions ?? null,
      isRequired: item.isRequired !== undefined ? Boolean(item.isRequired) : true,
      isArchived: Boolean(item.isArchived),
      proofTypes: proofTypes.length > 0 ? proofTypes : item.proofType ? [item.proofType] : [],
      attachments,
      ...(submissions !== undefined ? { submissions } : {}),
    };
  }

  private async hasAnyPermission(userId: string, workspaceId: string, keys: string[]): Promise<boolean> {
    const secCtx = await (this.authz as any).resolveUserSecurityContext?.(userId, workspaceId)?.catch?.(() => null) ?? null;
    if (secCtx?.isOwner) return true;
    const set = new Set(secCtx?.effectivePermissions || []);
    if (keys.some((k) => set.has(k))) return true;
    // Fallback to direct authz.can checks for unit tests with mocked AuthorizationService
    if (typeof (this.authz as any).can === 'function') {
      const checks = await Promise.all(
        keys.map((k) => this.authz.can(userId, k, { workspaceId }).catch(() => false)),
      );
      return checks.some(Boolean);
    }
    return false;
  }

  private async lockItem(tx: Prisma.TransactionClient, itemId: string): Promise<void> {
    if (typeof (tx as any).$queryRaw === 'function') {
      await tx.$queryRaw`SELECT id FROM checklist_items WHERE id = ${itemId} FOR UPDATE`;
    }
  }

  private async lockChecklist(tx: Prisma.TransactionClient, checklistId: string): Promise<void> {
    if (typeof (tx as any).$queryRaw === 'function') {
      await tx.$queryRaw`SELECT id FROM checklists WHERE id = ${checklistId} FOR UPDATE`;
    }
  }

  private async runChecklistTx<T>(
    externalDb: any | undefined,
    fn: (tx: any) => Promise<T>,
  ): Promise<T> {
    if (externalDb) return fn(externalDb);
    if (typeof this.prisma.$transaction === 'function') {
      return this.prisma.$transaction((tx) => fn(tx));
    }
    return fn(this.prisma);
  }

  /**
   * The task as a reviewer of one of its items sees it: the item's current assignee counts as one of its people, so a
   * manager reviews work assigned to their team even when the task's own people are outside it. Everything else that
   * decides access (project, department, parent task) is loaded as the read policy would load it.
   */
  private async withItemAssignee<T extends { id?: string }>(
    task: T,
    item: { assignedUserId?: string | null } | undefined,
  ): Promise<T> {
    const assignee: string | null | undefined = item?.assignedUserId;
    if (!assignee || !task?.id || typeof this.prisma.task?.findUnique !== 'function') return task;
    if (this.devStore?.isDevModeActive() && this.devStore.tasks.has(task.id)) return task;
    const people = {
      assignments: { select: { userId: true } },
      watchers: { select: { userId: true } },
      departments: { select: { departmentId: true } },
    };
    const loaded = await this.prisma.task.findUnique({
      where: { id: task.id },
      select: {
        ...people,
        parentTask: {
          select: {
            id: true,
            projectId: true,
            createdBy: true,
            ownerId: true,
            departmentId: true,
            ...people,
          },
        },
      },
    });
    if (!loaded) return task;
    return { ...task, ...loaded, assignments: [...loaded.assignments, { userId: assignee }] } as T;
  }

  /** Seeing a task is not enough to review it: one of the permissions to review has to reach it as well. */
  private async assertReviewScope(userId: string, task: any): Promise<void> {
    let denied: unknown = null;
    for (const permission of REVIEW_PERMISSIONS) {
      try {
        await assertTaskReadable(
          { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
          userId,
          task,
          { permission, errorCode: 'CHECKLIST_REVIEW_OUT_OF_SCOPE', errorMessage: 'This task is outside the people whose work you review.' },
        );
        return;
      } catch (err) {
        if (!(err instanceof ForbiddenException)) throw err;
        if (!denied || (err.getResponse() as any)?.code === 'CHECKLIST_REVIEW_OUT_OF_SCOPE') denied = err;
      }
    }
    throw denied;
  }

  /**
   * PHX-023: whose work an item is. An assigned item belongs to that person. Proof for an unassigned one comes from
   * the people on its task; with nobody on the task, from everybody who may work on it. Checklist managers may always
   * act for others.
   */
  private async assertItemIsTheirs(userId: string, workspaceId: string, task: any, item: any, proof: boolean): Promise<void> {
    if (item?.assignedUserId === userId || (!item?.assignedUserId && !proof)) return;
    if (!item?.assignedUserId) {
      const people: string[] = task?.assignments
        ? task.assignments.map((a: any) => a.userId)
        : task?.id && typeof this.prisma.taskAssignment?.findMany === 'function'
          ? (await this.prisma.taskAssignment.findMany({ where: { taskId: task.id }, select: { userId: true } })).map((a) => a.userId)
          : [];
      if (!people.length || people.includes(userId) || task.ownerId === userId || task.createdBy === userId) return;
    }
    if (await this.hasAnyPermission(userId, workspaceId, [PermissionKey.CHECKLIST_MANAGE, PermissionKey.CHECKLIST_CONFIGURE])) return;
    throw new ForbiddenException({
      code: 'CHECKLIST_ASSIGNED_TO_OTHER',
      message: item?.assignedUserId
        ? 'Only checklist managers can complete items assigned to another user.'
        : 'Only the people on this task can submit proof for its checklist.',
    });
  }

  private async assertChecklistPermission(
    userId: string,
    workspaceId: string,
    projectId: string | null | undefined,
    mode: 'view' | 'complete' | 'submit_proof' | 'edit' | 'configure' | 'review' | 'approve',
    context?: { task?: any; item?: any },
  ) {
    const resolvedTask = context?.task;
    if (resolvedTask?.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }
    if (mode !== 'view' && resolvedTask?.isArchived) {
      throw new BadRequestException({ code: 'TASK_ARCHIVED', message: 'Archived task checklists cannot be modified.' });
    }

    if (mode === 'view') {
      if (resolvedTask) {
        await assertTaskReadable(
          { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
          userId,
          resolvedTask,
          { permission: PermissionKey.TASK_READ },
        );
      } else {
        await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId });
        if (projectId && this.projectAccess) {
          await this.projectAccess.assertProjectAction(userId, projectId, 'view');
        }
      }
      return;
    }

    if (mode === 'complete') {
      const ok = await this.hasAnyPermission(userId, workspaceId, [
        PermissionKey.CHECKLIST_COMPLETE,
        PermissionKey.TASK_COMPLETE,
        PermissionKey.CHECKLIST_MANAGE,
      ]);
      if (!ok) {
        throw new ForbiddenException({
          code: 'PERMISSION_DENIED',
          message: 'Missing permission to complete checklist items.',
        });
      }
      if (context?.item) await this.assertItemIsTheirs(userId, workspaceId, resolvedTask, context.item, false);
    } else if (mode === 'submit_proof') {
      const ok = await this.hasAnyPermission(userId, workspaceId, [
        PermissionKey.CHECKLIST_SUBMIT_PROOF,
        PermissionKey.TASK_COMPLETE,
        PermissionKey.CHECKLIST_MANAGE,
      ]);
      if (!ok) {
        throw new ForbiddenException({
          code: 'PERMISSION_DENIED',
          message: 'Missing permission to submit checklist proof.',
        });
      }
      if (context?.item) await this.assertItemIsTheirs(userId, workspaceId, resolvedTask, context.item, true);
    } else if (mode === 'edit') {
      const ok = await this.hasAnyPermission(userId, workspaceId, [
        PermissionKey.CHECKLIST_MANAGE,
        PermissionKey.CHECKLIST_CONFIGURE,
        PermissionKey.TASK_UPDATE,
      ]);
      if (!ok) {
        throw new ForbiddenException({
          code: 'PERMISSION_DENIED',
          message: 'Missing permission to edit checklist items.',
        });
      }
    } else if (mode === 'configure') {
      const ok = await this.hasAnyPermission(userId, workspaceId, [
        PermissionKey.CHECKLIST_CONFIGURE,
        PermissionKey.CHECKLIST_MANAGE,
        PermissionKey.TASK_SETTINGS_CHECKLISTS_MANAGE,
        PermissionKey.APPROVAL_MANAGE,
      ]);
      if (!ok) {
        throw new ForbiddenException({
          code: 'CHECKLIST_CONFIGURE_FORBIDDEN',
          message:
            'Only authorized leads/managers can modify mandatory checks, delete required items, or alter approval rules.',
        });
      }
    } else if (mode === 'review' || mode === 'approve') {
      const ok = await this.hasAnyPermission(userId, workspaceId, REVIEW_PERMISSIONS);
      if (!ok) {
        throw new ForbiddenException({
          code: 'CHECKLIST_REVIEW_FORBIDDEN',
          message:
            mode === 'approve'
              ? 'Insufficient permission to approve or request changes on checklist submissions.'
              : 'Insufficient permission to review checklist submissions.',
        });
      }
    }

    if (resolvedTask) {
      // Decision of 15 Dec: a review follows the item's current assignee as well as the task's people
      const reviewing = mode === 'review' || mode === 'approve';
      const seen = reviewing
        ? await this.withItemAssignee(resolvedTask, context?.item)
        : resolvedTask;
      await assertTaskReadable(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        seen,
      );
      if (reviewing) await this.assertReviewScope(userId, seen);
    } else if (projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, projectId, 'view');
    }

    if (mode !== 'review' && mode !== 'approve' && projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, projectId, 'create_edit_tasks');
    }
  }

  private async emitChecklistUpdate(
    workspaceId: string,
    taskId: string,
    userId: string,
    action: string,
    metadata?: Record<string, any>,
    bumpTaskVersion = true,
    db?: any,
  ) {
    const client = db || this.prisma;
    if (bumpTaskVersion) {
      const devTask = this.devStore?.tasks.get(taskId);
      if (devTask) {
        devTask.version = (devTask.version || 1) + 1;
        devTask.updatedAt = new Date();
      } else {
        const upd = client.task.update({
          where: { id: taskId },
          data: { version: { increment: 1 } },
        });
        if (db) await upd;
        else await upd.catch(() => null);
      }
    }

    if (metadata?.activityType) {
      await this.recordActivity(
        workspaceId,
        taskId,
        userId,
        metadata.activityType,
        {
          changedField: metadata.changedField,
          previousValue: metadata.previousValue,
          newValue: metadata.newValue,
          extra: metadata,
        },
        db,
      );
    }

    if (this.outboxService) {
      const ev = this.outboxService.recordEvent(
        {
          eventType: 'task.checklist.updated',
          workspaceId,
          resourceType: 'task',
          resourceId: taskId,
          resourceVersion: this.devStore?.tasks.get(taskId)?.version || 1,
          data: {
            taskId,
            workspaceId,
            actorId: userId,
            action,
            ...(metadata || {}),
          },
        },
        db || undefined,
      );
      if (db) await ev;
      else await ev.catch(() => null);
    }
  }

  private async recordActivity(
    workspaceId: string,
    taskId: string,
    actorId: string,
    activityType: string,
    details: {
      changedField?: string;
      previousValue?: string | null;
      newValue?: string | null;
      extra?: Record<string, any>;
    } = {},
    db?: any,
  ) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      const list = this.devStore.taskActivities.get(taskId) || [];
      const member = this.devStore.getWorkspaceMembers(workspaceId).find((m) => m.userId === actorId);
      list.unshift({
        id: this.devStore.nextId('tact'),
        workspaceId,
        taskId,
        actorId,
        actor: member?.user || { id: actorId, displayName: 'Workspace Member' },
        activityType,
        changedField: details.changedField || null,
        previousValue: details.previousValue ?? null,
        newValue: details.newValue ?? null,
        metadata: details.extra ? JSON.stringify(details.extra) : null,
        createdAt: new Date(),
      });
      this.devStore.taskActivities.set(taskId, list);
      return;
    }

    const client = db || this.prisma;
    const createOp = client.taskActivity.create({
      data: {
        workspaceId,
        taskId,
        actorId,
        activityType,
        changedField: details.changedField || null,
        previousValue: details.previousValue ?? null,
        newValue: details.newValue ?? null,
        metadata: details.extra ? JSON.stringify(details.extra) : null,
      },
    });
    if (db) await createOp;
    else await createOp.catch(() => null);
  }

  private findDevChecklistById(checklistId: string): { task: any; checklist: any } | null {
    if (!this.devStore) return null;
    for (const task of this.devStore.tasks.values()) {
      const checklists = task.checklists || [];
      const found = checklists.find((c: any) => c.id === checklistId);
      if (found) return { task, checklist: found };
    }
    return null;
  }

  private findDevItemById(itemId: string): { task: any; checklist: any; item: any } | null {
    if (!this.devStore) return null;
    for (const task of this.devStore.tasks.values()) {
      for (const checklist of task.checklists || []) {
        const found = (checklist.items || []).find((i: any) => i.id === itemId);
        if (found) return { task, checklist, item: found };
      }
    }
    return null;
  }

  private async updateTaskProgressIfChecklistBased(taskId: string, db?: any) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      const allItems = (devTask.checklists || [])
        .flatMap((c: any) => c.items || [])
        .filter((i: any) => !i.isArchived);
      if (devTask.progressStrategy === 'CHECKLIST_BASED') {
        if (allItems.length === 0) devTask.progress = 0;
        else {
          const done = allItems.filter((i: any) => i.isCompleted).length;
          devTask.progress = Math.round((done / allItems.length) * 100);
        }
      }
      if (devTask.projectId) {
        await this.projectProgress?.recalculateProjectProgress(devTask.projectId).catch(() => null);
      }
      return;
    }

    const client = db || this.prisma;
    const task = await client.task.findUnique({
      where: { id: taskId },
      select: { id: true, projectId: true, progressStrategy: true },
    });

    if (!task) return;

    if (task.progressStrategy === 'CHECKLIST_BASED') {
      const checklists = await client.checklist.findMany({
        where: { taskId },
        include: { items: true },
      });

      const allItems = checklists.flatMap((c: any) => c.items).filter((i: any) => !i.isArchived);
      const progress =
        allItems.length === 0
          ? 0
          : Math.round((allItems.filter((i: any) => i.isCompleted).length / allItems.length) * 100);

      await client.task.update({
        where: { id: taskId },
        data: { progress },
      });
    }

    if (!db && task.projectId) {
      await this.projectProgress?.recalculateProjectProgress(task.projectId).catch(() => null);
    }
  }

  private async getEffectiveChecklistPolicy(task: {
    workspaceId: string;
    projectId?: string | null;
    departmentId?: string | null;
  }) {
    if (!this.configService) {
      return {
        checklistShowPage: true,
        checklistAutoCompleteTask: 'OFF',
        checklistBlockCompletionOpen: true,
        checklistRequireApprovalItem: false,
        checklistReviewerStrategy: 'TASK_CREATOR',
        checklistDefaultReviewerUserId: null,
        checklistAllowSelfApproval: false,
        checklistRequireProof: false,
        checklistAllowedProofTypes: ['COMMENT', 'PHOTO', 'DOCUMENT'],
        checklistAllowItemOverride: true,
      };
    }
    const { effective } = await this.configService.resolveEffectiveConfiguration({
      workspaceId: task.workspaceId,
      projectId: task.projectId,
      departmentId: task.departmentId,
    });
    return effective;
  }

  private isProofRequiredForItem(item: any, policy: any): boolean {
    if (policy.checklistRequireProof) return true;
    return Boolean(item.proofRequired);
  }

  private isApprovalRequiredForItem(item: any, policy: any): boolean {
    if (policy.checklistRequireApprovalItem) return true;
    return Boolean(item.approvalRequired);
  }

  /**
   * Verifies that any storageKey submitted in a PostgreSQL checklist proof resolves to an authorized,
   * non-expired asset in the same workspace (or an attachment on the owning task) rather than a fabricated key.
   */
  private async assertPrismaChecklistProofStorageAuthorized(
    userId: string,
    workspaceId: string,
    taskId: string | null,
    attachments?: Array<{ storageKey?: string | null; fileName?: string; mimeType?: string }>,
  ): Promise<void> {
    if (!attachments?.length) return;
    if (this.devStore?.isDevModeActive()) return;

    for (const att of attachments) {
      if (!att.storageKey) {
        throw new ForbiddenException({
          code: 'STORAGE_KEY_FORBIDDEN',
          message: 'Checklist proof attachment requires a valid uploaded storage reference.',
        });
      }
      const key = normalizeAndValidateStorageKey(att.storageKey);

      if (taskId && typeof (this.prisma as any).taskAttachment?.findFirst === 'function') {
        const taskAtt = await this.prisma.taskAttachment
          .findFirst({ where: { workspaceId, taskId, storageKey: key, deletedAt: null }, select: { id: true } })
          .catch(() => null);
        if (taskAtt) continue;
      }

      if (typeof (this.prisma as any).storedFileAsset?.findFirst === 'function') {
        const asset = await (this.prisma as any).storedFileAsset
          .findFirst({ where: { workspaceId, storageKey: key, deletedAt: null } })
          .catch(() => null);
        if (asset) {
          if (asset.expiresAt && new Date(asset.expiresAt).getTime() <= Date.now()) {
            throw new ForbiddenException({
              code: 'FILE_ASSET_EXPIRED',
              message: 'Checklist proof attachment reference has expired.',
            });
          }
          const kind = String(asset.entityType || '').toUpperCase();
          if (FORBIDDEN_TASK_LINK_ENTITY_TYPES.has(kind)) {
            throw new ForbiddenException({
              code: 'STORAGE_KEY_FORBIDDEN',
              message: 'Protected workspace assets cannot be linked as checklist proofs.',
            });
          }
          if (kind === 'GENERAL' && asset.ownerUserId === userId) continue;
          if (taskId && (kind === 'TASK_ATTACHMENT' || kind === 'TASK_PROOF') && asset.entityId === taskId) {
            continue;
          }
        }
      }

      throw new ForbiddenException({
        code: 'STORAGE_KEY_FORBIDDEN',
        message: 'Checklist proof attachment does not belong to an authorized workspace upload or task.',
      });
    }
  }

  private validateProofSubmissionPayload(
    requiredType: string,
    payload: SubmitChecklistProofDto | undefined,
  ) {
    if (requiredType === 'NO_PROOF') return;

    if (!payload) {
      throw new BadRequestException({
        code: 'CHECKLIST_PROOF_REQUIRED',
        message: `Proof (${requiredType}) is required before completing this checklist item.`,
      });
    }

    const attachments = payload.attachments || [];
    for (const att of attachments) {
      if (isBlockedFilename(att.fileName) || isDangerousMimeType(att.mimeType)) {
        throw new BadRequestException({
          code: 'DISALLOWED_FILE_TYPE',
          message: `Proof attachment "${att.fileName}" has a blocked extension or content type.`,
        });
      }
      if (att.storageKey) {
        try {
          normalizeAndValidateStorageKey(att.storageKey);
        } catch {
          throw new ForbiddenException({
            code: 'STORAGE_KEY_FORBIDDEN',
            message: 'Proof attachment contains an invalid storage key.',
          });
        }
      }
      if (att.sizeBytes > MAX_PROOF_FILE_SIZE_BYTES || att.sizeBytes <= 0) {
        throw new BadRequestException({
          code: 'INVALID_PROOF_FILE_SIZE',
          message: `Proof attachment "${att.fileName}" size must be between 1 byte and 25 MB.`,
        });
      }
    }

    const effectiveType = payload.proofType || requiredType || 'COMMENT';
    const hasComment = Boolean(payload.comment && payload.comment.trim().length > 0);
    const hasCustomData = Boolean(payload.proofData && Object.keys(payload.proofData).length > 0);

    if (effectiveType === 'COMMENT' && !hasComment) {
      throw new BadRequestException({
        code: 'PROOF_COMMENT_REQUIRED',
        message: 'A text comment is required as proof for this checklist item.',
      });
    }

    if (effectiveType === 'PHOTO') {
      const photos = attachments.filter((a) => a.mimeType.startsWith('image/'));
      if (photos.length === 0) {
        throw new BadRequestException({
          code: 'PROOF_PHOTO_REQUIRED',
          message: 'At least one image file is required as photo proof.',
        });
      }
    }

    if (effectiveType === 'VIDEO') {
      const videos = attachments.filter((a) => a.mimeType.startsWith('video/'));
      if (videos.length === 0) {
        throw new BadRequestException({
          code: 'PROOF_VIDEO_REQUIRED',
          message: 'At least one video file is required as video proof.',
        });
      }
    }

    if (effectiveType === 'VOICE_NOTE') {
      const audio = attachments.filter(
        (a) =>
          a.mimeType.startsWith('audio/') ||
          a.mimeType.includes('ogg') ||
          a.mimeType.includes('webm') ||
          a.mediaType === 'VOICE_NOTE',
      );
      if (audio.length === 0) {
        throw new BadRequestException({
          code: 'PROOF_VOICE_NOTE_REQUIRED',
          message: 'A voice note / audio recording is required as proof.',
        });
      }
    }

    if (effectiveType === 'DOCUMENT' || effectiveType === 'FILE') {
      const docs = attachments.filter(
        (a) =>
          effectiveType === 'FILE' ||
          a.mimeType === 'application/pdf' ||
          a.mimeType.startsWith('text/') ||
          a.mimeType.includes('document') ||
          a.mimeType.includes('msword') ||
          a.mimeType.includes('spreadsheet') ||
          a.mimeType.includes('presentation') ||
          a.mimeType === 'application/octet-stream',
      );
      if (docs.length === 0) {
        throw new BadRequestException({
          code: 'PROOF_DOCUMENT_REQUIRED',
          message: 'At least one document/file attachment is required.',
        });
      }
    }

    if (effectiveType === 'MULTI' && !hasComment && attachments.length === 0) {
      throw new BadRequestException({
        code: 'PROOF_MULTI_REQUIRED',
        message: 'Provide at least a comment or supporting file attachment as proof.',
      });
    }

    if (effectiveType === 'CUSTOM' && !hasCustomData && !hasComment && attachments.length === 0) {
      throw new BadRequestException({
        code: 'PROOF_CUSTOM_INPUT_REQUIRED',
        message: 'Custom structured proof data is required.',
      });
    }
  }

  /**
   * Checks if any mandatory/unapproved checklist item blocks task completion under workspace/project policy.
   */
  async assertNoBlockingOpenChecklists(taskId: string, db?: any) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      const policy = await this.getEffectiveChecklistPolicy(devTask);
      if (!policy.checklistBlockCompletionOpen) return;
      const items = (devTask.checklists || [])
        .flatMap((c: any) => c.items || [])
        .filter((i: any) => !i.isArchived);
      if (items.length === 0) return;

      const openOrUnapproved = items.filter((item: any) => {
        const isReq = item.isRequired !== false || Boolean(item.approvalRequired) || Boolean(item.proofRequired);
        if (item.approvalStatus === 'SUBMITTED_FOR_REVIEW' || item.approvalStatus === 'CHANGES_REQUESTED') {
          return true;
        }
        if (!isReq && !policy.checklistRequireApprovalItem && !policy.checklistRequireProof) return false;
        if (!item.isCompleted) return true;
        if (item.proofRequired || policy.checklistRequireProof) {
          const subs = this.devStore!.checklistSubmissions.get(item.id) || [];
          if (subs.length === 0 || ['REJECTED', 'CHANGES_REQUESTED'].includes(subs[0]?.status)) {
            return true;
          }
        }
        if (this.isApprovalRequiredForItem(item, policy) && item.approvalStatus !== 'APPROVED') return true;
        return false;
      });
      if (openOrUnapproved.length > 0) {
        throw new BadRequestException({
          code: 'CHECKLIST_ITEMS_OPEN',
          message: `Task cannot be completed while ${openOrUnapproved.length} required checklist item(s) remain incomplete or awaiting review approval.`,
          openItems: openOrUnapproved.map((i: any) => ({
            id: i.id,
            title: i.title,
            isCompleted: i.isCompleted,
            approvalStatus: i.approvalStatus,
          })),
        });
      }
      return;
    }

    const client = db || this.prisma;
    const task = await client.task.findUnique({
      where: { id: taskId },
      select: { id: true, workspaceId: true, projectId: true, departmentId: true },
    });
    if (!task) return;

    const policy = await this.getEffectiveChecklistPolicy(task);
    if (!policy.checklistBlockCompletionOpen) return;

    const checklists = await client.checklist.findMany({
      where: { taskId },
      include: {
        items: {
          include: {
            submissions: {
              orderBy: { version: 'desc' },
              take: 1,
            },
          },
        },
      },
    });

    const items = checklists.flatMap((c: any) => c.items).filter((i: any) => !i.isArchived);
    if (items.length === 0) return;

    const openOrUnapproved = items.filter((item: any) => {
      const isReq = item.isRequired !== false || Boolean(item.approvalRequired) || Boolean(item.proofRequired);
      if (item.approvalStatus === 'SUBMITTED_FOR_REVIEW' || item.approvalStatus === 'CHANGES_REQUESTED') {
        return true;
      }
      if (!isReq && !policy.checklistRequireApprovalItem && !policy.checklistRequireProof) return false;
      if (!item.isCompleted) return true;
      if (item.proofRequired || policy.checklistRequireProof) {
        const subs = item.submissions || [];
        if (subs.length === 0 || ['REJECTED', 'CHANGES_REQUESTED'].includes(subs[0]?.status)) {
          return true;
        }
      }
      const reqAppr = this.isApprovalRequiredForItem(item, policy);
      if (reqAppr && item.approvalStatus !== 'APPROVED') return true;
      return false;
    });

    if (openOrUnapproved.length > 0) {
      throw new BadRequestException({
        code: 'CHECKLIST_ITEMS_OPEN',
        message: `Task cannot be completed while ${openOrUnapproved.length} required checklist item(s) remain incomplete or awaiting review approval.`,
        openItems: openOrUnapproved.map((i: any) => ({
          id: i.id,
          title: i.title,
          isCompleted: i.isCompleted,
          approvalStatus: i.approvalStatus,
        })),
      });
    }
  }

  /**
   * Evaluates checklist auto-completion rules (`OFF`, `RECURRING_ONLY`, `ALL_TASKS`).
   */
  async checkAndApplyTaskAutoCompletion(taskId: string, actorUserId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      if (devTask.deletedAt || devTask.isArchived || devTask.status?.category === 'DONE') return null;
      const policy = await this.getEffectiveChecklistPolicy(devTask);
      if (policy.checklistAutoCompleteTask === 'OFF') return null;
      if (
        policy.checklistAutoCompleteTask === 'RECURRING_ONLY' &&
        !devTask.isRecurrenceOccurrence &&
        !devTask.recurrenceSeriesId
      ) {
        return null;
      }
      const requiredItems = (devTask.checklists || [])
        .flatMap((c: any) => c.items || [])
        .filter((i: any) => !i.isArchived && (i.isRequired !== false || policy.checklistRequireApprovalItem));
      if (requiredItems.length === 0) return null;
      const allReady = requiredItems.every(
        (item: any) =>
          item.isCompleted &&
          (!this.isApprovalRequiredForItem(item, policy) || item.approvalStatus === 'APPROVED'),
      );
      if (!allReady) return null;
      if (devTask.requiresClientApproval && devTask.clientApprovalStatus !== 'APPROVED') return null;
      if (devTask.requiresApproval && devTask.approvalStatus !== 'APPROVED') return null;
      if (this.completionEngine) {
        try {
          const readiness = await this.completionEngine.evaluateCompletionReadiness(actorUserId, taskId, {
            skipPermissionCheck: true,
            isAutoCompleteFromChecklist: true,
          });
          if (!readiness.canComplete) return null;
          return await this.completionEngine.completeTaskAuthoritatively(actorUserId, taskId, {
            skipPermissionCheck: true,
            source: 'CHECKLIST_AUTO',
            isChecklistAutoCompleted: true,
          });
        } catch {
          return null;
        }
      }
      const statuses = this.devStore.ensureStatuses(devTask.workspaceId);
      const doneStatus = statuses.find((s) => s.category === 'DONE');
      if (!doneStatus) return null;
      devTask.statusId = doneStatus.id;
      devTask.status = doneStatus;
      devTask.completedAt = new Date();
      devTask.progress = 100;
      devTask.checklistAutoCompleted = true;
      devTask.version = (devTask.version || 1) + 1;
      await this.recordActivity(devTask.workspaceId, taskId, actorUserId, 'task.checklist_auto_completed', {
        newValue: doneStatus.name,
        extra: { autoCompleteMode: policy.checklistAutoCompleteTask },
      });
      return devTask;
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      include: {
        status: true,
        checklists: { include: { items: true } },
      },
    });
    if (!task || task.deletedAt || task.isArchived || task.status?.category === 'DONE') {
      return null;
    }

    const policy = await this.getEffectiveChecklistPolicy(task);
    const mode = policy.checklistAutoCompleteTask;
    if (mode === 'OFF') return null;

    const isRecurring = Boolean((task as any).isRecurrenceOccurrence || (task as any).recurrenceSeriesId);
    if (mode === 'RECURRING_ONLY' && !isRecurring) return null;

    const allItems = task.checklists.flatMap((c) => c.items).filter((i: any) => !i.isArchived);
    const requiredItems = allItems.filter(
      (i: any) => i.isRequired !== false || policy.checklistRequireApprovalItem,
    );
    if (requiredItems.length === 0) return null;

    const allReady = requiredItems.every((item: any) => {
      if (!item.isCompleted) return false;
      const reqApproval = this.isApprovalRequiredForItem(item, policy);
      if (reqApproval && item.approvalStatus !== 'APPROVED') return false;
      if (item.approvalStatus === 'SUBMITTED_FOR_REVIEW' || item.approvalStatus === 'CHANGES_REQUESTED') {
        return false;
      }
      return true;
    });

    if (!allReady) return null;

    if ((task as any).requiresClientApproval && (task as any).clientApprovalStatus !== 'APPROVED') {
      return null;
    }
    if ((task as any).requiresApproval && (task as any).approvalStatus !== 'APPROVED') {
      return null;
    }
    if (typeof (this.prisma as any).approvalRequest?.count === 'function') {
      const pendingApprovals = await (this.prisma as any).approvalRequest.count({
        where: { taskId, status: { in: ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'] } },
      });
      if (pendingApprovals > 0) return null;
    }

    if (this.completionEngine) {
      try {
        const readiness = await this.completionEngine.evaluateCompletionReadiness(actorUserId, taskId, {
          skipPermissionCheck: true,
          isAutoCompleteFromChecklist: true,
        });
        if (!readiness.canComplete) return null;
        return await this.completionEngine.completeTaskAuthoritatively(actorUserId, taskId, {
          skipPermissionCheck: true,
          source: 'CHECKLIST_AUTO',
          isChecklistAutoCompleted: true,
        });
      } catch {
        return null;
      }
    }

    const doneStatus = await this.prisma.taskStatus.findFirst({
      where: { workspaceId: task.workspaceId, category: 'DONE' },
      orderBy: { sortOrder: 'asc' },
    });
    if (!doneStatus) return null;

    const completedTask = await this.prisma.task.update({
      where: { id: taskId },
      data: {
        statusId: doneStatus.id,
        completedAt: new Date(),
        progress: 100,
        checklistAutoCompleted: true,
        version: { increment: 1 },
      },
      include: { status: true },
    });

    await this.recordActivity(task.workspaceId, taskId, actorUserId, 'task.checklist_auto_completed', {
      newValue: doneStatus.name,
      extra: { autoCompleteMode: mode },
    });

    if (this.remindersService) {
      await this.remindersService.cancelTaskReminders(taskId, 'Task auto-completed via checklists').catch(() => null);
    }

    return completedTask;
  }

  /**
   * Resets checklist completion & approval statuses cleanly when spawning a recurring task occurrence.
   */
  async cloneChecklistsResetForOccurrence(sourceTaskId: string, targetTaskId: string, db?: any) {
    const devSrc = this.devStore?.tasks.get(sourceTaskId);
    const devDst = this.devStore?.tasks.get(targetTaskId);
    if (devSrc && devDst && this.devStore?.isDevModeActive()) {
      devDst.checklists = (devSrc.checklists || []).map((cl: any) => ({
        ...cl,
        id: this.devStore!.nextId('chk'),
        taskId: targetTaskId,
        createdAt: new Date(),
        updatedAt: new Date(),
        items: (cl.items || [])
          .filter((i: any) => !i.isArchived)
          .map((item: any) => ({
            ...item,
            id: this.devStore!.nextId('chki'),
            isCompleted: false,
            completedBy: null,
            completedAt: null,
            approvalStatus: item.approvalRequired ? 'PENDING' : 'NOT_REQUIRED',
            reviewedById: null,
            reviewedAt: null,
            reviewComment: null,
            rejectionReason: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          })),
      }));
      return;
    }

    const client = db || this.prisma;
    const sourceChecklists = await client.checklist.findMany({
      where: { taskId: sourceTaskId },
      include: { items: { orderBy: { sortOrder: 'asc' } } },
      orderBy: { sortOrder: 'asc' },
    });

    const targetTask = await client.task.findUnique({
      where: { id: targetTaskId },
      select: { workspaceId: true },
    });
    if (!targetTask || sourceChecklists.length === 0) return;

    for (const cl of sourceChecklists) {
      const cloned = await client.checklist.create({
        data: {
          workspaceId: targetTask.workspaceId,
          taskId: targetTaskId,
          title: cl.title,
          sortOrder: cl.sortOrder,
        },
      });
      const activeItems = cl.items.filter((i: any) => !i.isArchived);
      if (activeItems.length > 0) {
        await client.checklistItem.createMany({
          data: activeItems.map((item: any) => ({
            checklistId: cloned.id,
            title: item.title,
            instructions: item.instructions || null,
            isRequired: item.isRequired !== undefined ? item.isRequired : true,
            sortOrder: item.sortOrder,
            assignedUserId: item.assignedUserId,
            approvalRequired: item.approvalRequired,
            approvalStatus: item.approvalRequired ? 'PENDING' : 'NOT_REQUIRED',
            proofRequired: item.proofRequired,
            proofType: item.proofType,
            proofTypes: item.proofTypes || null,
            proofPrompt: item.proofPrompt,
            attachments: item.attachments || null,
            templateItemId: item.templateItemId || item.id,
            isCompleted: false,
            completedBy: null,
            completedAt: null,
          })),
        });
      }
    }
  }

  /**
   * Lists ordered checklists and items for a task.
   */
  async getTaskChecklists(userId: string, taskId: string, includeArchived = false) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await this.assertChecklistPermission(userId, devTask.workspaceId, devTask.projectId, 'view', { task: devTask });
      return (devTask.checklists || [])
        .slice()
        .sort((a: any, b: any) => (a.sortOrder || 0) - (b.sortOrder || 0))
        .map((cl: any) => ({
          ...cl,
          items: (cl.items || [])
            .filter((i: any) => includeArchived || !i.isArchived)
            .slice()
            .sort((a: any, b: any) => (a.sortOrder || 0) - (b.sortOrder || 0))
            .map((i: any) => this.normalizeItemShape(i, this.devStore?.checklistSubmissions.get(i.id) || [])),
        }));
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, workspaceId: true, projectId: true, parentTaskId: true, createdBy: true, ownerId: true, departmentId: true, deletedAt: true },
    });
    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }
    await this.assertChecklistPermission(userId, task.workspaceId, task.projectId, 'view', { task });

    const checklists = await this.prisma.checklist.findMany({
      where: { taskId },
      include: {
        items: {
          ...(includeArchived ? {} : { where: { isArchived: false } }),
          include: {
            reviewer: { select: { id: true, displayName: true, avatarUrl: true } },
            submissions: { orderBy: { version: 'desc' }, take: 5 },
          },
          orderBy: { sortOrder: 'asc' },
        },
      },
      orderBy: { sortOrder: 'asc' },
    });

    return checklists.map((cl) => ({
      ...cl,
      items: cl.items.map((item: any) =>
        this.normalizeItemShape(
          item,
          (item.submissions || []).map((s: any) => ({
            ...s,
            proofData: this.parseJsonSafe(s.proofData, null),
            attachments: this.parseJsonSafe(s.attachments, []),
          })),
        ),
      ),
    }));
  }

  /**
   * Creates a checklist on a task (optionally with initial items).
   */
  async createChecklist(userId: string, taskId: string, dto: CreateChecklistDto, db?: any) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await this.assertChecklistPermission(userId, devTask.workspaceId, devTask.projectId, 'edit', { task: devTask });
      const policy = await this.getEffectiveChecklistPolicy(devTask);
      const nextSort = dto.sortOrder ?? (devTask.checklists?.length || 0) + 1;
      const checklistId = this.devStore.nextId('chk');
      const items = (dto.items || []).map((itemDto, idx) =>
        this.buildDevItem(checklistId, itemDto, idx + 1, policy),
      );
      const created = {
        id: checklistId,
        workspaceId: devTask.workspaceId,
        taskId,
        title: dto.title.trim(),
        sortOrder: nextSort,
        createdAt: new Date(),
        updatedAt: new Date(),
        items,
      };
      devTask.checklists = [...(devTask.checklists || []), created];
      await this.updateTaskProgressIfChecklistBased(taskId);
      await this.emitChecklistUpdate(devTask.workspaceId, taskId, userId, 'checklist.created', {
        activityType: 'checklist.created',
        changedField: 'checklists',
        newValue: created.title,
      });
      return { ...created, items: created.items.map((i) => this.normalizeItemShape(i)) };
    }

    const client = db || this.prisma;
    const task = await client.task.findUnique({
      where: { id: taskId },
      select: { id: true, workspaceId: true, projectId: true, parentTaskId: true, createdBy: true, ownerId: true, departmentId: true, deletedAt: true, isArchived: true },
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    await this.assertChecklistPermission(userId, task.workspaceId, task.projectId, 'edit', { task });
    const policy = await this.getEffectiveChecklistPolicy(task);

    const created = await this.runChecklistTx(db, async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${taskId} FOR UPDATE`;
      }
      const row = await tx.checklist.create({
        data: {
          workspaceId: task.workspaceId,
          taskId,
          title: dto.title.trim(),
          sortOrder: dto.sortOrder || 0,
          ...(dto.items && dto.items.length > 0
            ? {
                items: {
                  create: dto.items.map((itemDto, idx) =>
                    this.buildPrismaItemData(itemDto, idx + 1, policy),
                  ),
                },
              }
            : {}),
        },
        include: {
          items: { orderBy: { sortOrder: 'asc' } },
        },
      });

      await this.updateTaskProgressIfChecklistBased(taskId, tx);
      await this.emitChecklistUpdate(
        task.workspaceId,
        taskId,
        userId,
        'checklist.created',
        {
          activityType: 'checklist.created',
          changedField: 'checklists',
          newValue: row.title,
        },
        true,
        tx,
      );
      return row;
    });

    if (!db && task.projectId) {
      await this.projectProgress?.recalculateProjectProgress(task.projectId).catch(() => null);
    }

    return {
      ...created,
      items: created.items.map((i: any) => this.normalizeItemShape(i)),
    };
  }

  private buildDevItem(checklistId: string, dto: CreateChecklistItemDto, sortOrder: number, policy: any) {
    const approvalRequired = policy.checklistRequireApprovalItem ? true : (dto.approvalRequired ?? undefined);
    const proofRequired = policy.checklistRequireProof ? true : (dto.proofRequired ?? undefined);
    const defaultProofType = policy.checklistAllowedProofTypes[0] || 'COMMENT';
    const proofType = dto.proofType || (dto.proofTypes?.[0]) || (proofRequired ? defaultProofType : null);
    return {
      id: this.devStore!.nextId('chki'),
      checklistId,
      title: dto.title.trim(),
      instructions: dto.instructions ?? null,
      isRequired: dto.isRequired !== undefined ? dto.isRequired : true,
      isCompleted: false,
      completedBy: null,
      completedAt: null,
      assignedUserId: dto.assignedUserId || null,
      dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
      sortOrder: dto.sortOrder ?? sortOrder,
      approvalRequired: approvalRequired ?? null,
      approvalStatus: approvalRequired ? 'PENDING' : 'NOT_REQUIRED',
      reviewedById: null,
      reviewedAt: null,
      reviewComment: null,
      rejectionReason: null,
      proofRequired: proofRequired ?? null,
      proofType,
      proofTypes: dto.proofTypes ? JSON.stringify(dto.proofTypes) : proofType ? JSON.stringify([proofType]) : null,
      proofPrompt: dto.proofPrompt || null,
      attachments: dto.attachments ? JSON.stringify(dto.attachments) : null,
      isArchived: false,
      archivedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
  }

  private buildPrismaItemData(dto: CreateChecklistItemDto, sortOrder: number, policy: any) {
    const approvalRequired = policy.checklistRequireApprovalItem ? true : (dto.approvalRequired ?? undefined);
    const proofRequired = policy.checklistRequireProof ? true : (dto.proofRequired ?? undefined);
    const defaultProofType = policy.checklistAllowedProofTypes[0] || 'COMMENT';
    const proofType = dto.proofType || (dto.proofTypes?.[0]) || (proofRequired ? defaultProofType : null);
    return {
      title: dto.title.trim(),
      instructions: dto.instructions ?? null,
      isRequired: dto.isRequired !== undefined ? dto.isRequired : true,
      assignedUserId: dto.assignedUserId || null,
      dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
      sortOrder: dto.sortOrder ?? sortOrder,
      approvalRequired: approvalRequired ?? null,
      approvalStatus: approvalRequired ? 'PENDING' : 'NOT_REQUIRED',
      proofRequired: proofRequired ?? null,
      proofType,
      proofTypes: dto.proofTypes ? JSON.stringify(dto.proofTypes) : proofType ? JSON.stringify([proofType]) : null,
      proofPrompt: dto.proofPrompt || null,
      attachments: dto.attachments ? JSON.stringify(dto.attachments) : null,
    };
  }

  /**
   * Updates checklist title, sort order, or syncs nested items cleanly while preserving existing IDs/history.
   */
  async updateChecklist(userId: string, checklistId: string, dto: UpdateChecklistDto, db?: any) {
    const devFound = this.findDevChecklistById(checklistId);
    if (devFound && this.devStore?.isDevModeActive()) {
      const { task, checklist } = devFound;
      await this.assertChecklistPermission(userId, task.workspaceId, task.projectId, 'edit', { task });
      const prevTitle = checklist.title;
      if (dto.title !== undefined) checklist.title = dto.title.trim();
      if (dto.sortOrder !== undefined) checklist.sortOrder = dto.sortOrder;
      checklist.updatedAt = new Date();
      if (dto.items) {
        for (const itemDto of dto.items) {
          if (itemDto.id) {
            await this.updateItem(userId, itemDto.id, itemDto);
          } else if (itemDto.title) {
            await this.addItem(userId, checklistId, itemDto as CreateChecklistItemDto);
          }
        }
      }
      await this.emitChecklistUpdate(task.workspaceId, task.id, userId, 'checklist.updated', {
        activityType: dto.title && dto.title !== prevTitle ? 'checklist.renamed' : 'checklist.updated',
        changedField: 'checklistTitle',
        previousValue: prevTitle,
        newValue: checklist.title,
      });
      return {
        ...checklist,
        items: (checklist.items || []).map((i: any) => this.normalizeItemShape(i)),
      };
    }

    const client = db || this.prisma;
    const checklist = await client.checklist.findUnique({
      where: { id: checklistId },
      include: { task: { select: { id: true, workspaceId: true, projectId: true, parentTaskId: true, createdBy: true, ownerId: true, departmentId: true, deletedAt: true, isArchived: true } } },
    });

    if (!checklist) {
      throw new NotFoundException({ code: 'CHECKLIST_NOT_FOUND', message: 'Checklist not found.' });
    }

    await this.assertChecklistPermission(
      userId,
      checklist.workspaceId,
      checklist.task?.projectId,
      'edit',
      { task: checklist.task },
    );

    const refreshed = await this.runChecklistTx(db, async (tx) => {
      await this.lockChecklist(tx, checklistId);
      const updated = await tx.checklist.update({
        where: { id: checklistId },
        data: {
          ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
          ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });

      if (dto.items) {
        for (const itemDto of dto.items) {
          if (itemDto.id) {
            await this.updateItem(userId, itemDto.id, itemDto, tx);
          } else if (itemDto.title) {
            await this.addItem(userId, checklistId, itemDto as CreateChecklistItemDto, tx);
          }
        }
      }

      await this.emitChecklistUpdate(
        checklist.workspaceId,
        checklist.taskId,
        userId,
        'checklist.updated',
        {
          activityType: dto.title && dto.title !== checklist.title ? 'checklist.renamed' : 'checklist.updated',
          changedField: 'checklistTitle',
          previousValue: checklist.title,
          newValue: updated.title,
        },
        true,
        tx,
      );

      return (
        (await tx.checklist.findUnique({
          where: { id: checklistId },
          include: { items: { orderBy: { sortOrder: 'asc' } } },
        })) || updated
      );
    });

    return {
      ...refreshed,
      items: refreshed.items.map((i: any) => this.normalizeItemShape(i)),
    };
  }

  /**
   * Reorders checklists within a task.
   */
  async reorderChecklists(userId: string, taskId: string, orderedChecklistIds: string[]) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await this.assertChecklistPermission(userId, devTask.workspaceId, devTask.projectId, 'edit', { task: devTask });
      const orderMap = new Map(orderedChecklistIds.map((id, i) => [id, i + 1]));
      for (const cl of devTask.checklists || []) {
        if (orderMap.has(cl.id)) cl.sortOrder = orderMap.get(cl.id);
      }
      devTask.checklists = (devTask.checklists || []).sort((a: any, b: any) => a.sortOrder - b.sortOrder);
      await this.emitChecklistUpdate(devTask.workspaceId, taskId, userId, 'checklists.reordered', {
        activityType: 'checklist.reordered',
      });
      return devTask.checklists;
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, workspaceId: true, projectId: true, parentTaskId: true, createdBy: true, ownerId: true, departmentId: true, deletedAt: true, isArchived: true },
    });
    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }
    await this.assertChecklistPermission(userId, task.workspaceId, task.projectId, 'edit', { task });

    await this.runChecklistTx(undefined, async (tx) => {
      if (typeof (tx as any).$queryRaw === 'function') {
        await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${taskId} FOR UPDATE`;
      }
      for (let index = 0; index < orderedChecklistIds.length; index++) {
        await tx.checklist.updateMany({
          where: { id: orderedChecklistIds[index], taskId },
          data: { sortOrder: index + 1 },
        });
      }
      await this.emitChecklistUpdate(
        task.workspaceId,
        taskId,
        userId,
        'checklists.reordered',
        { activityType: 'checklist.reordered' },
        true,
        tx,
      );
    });

    return this.getTaskChecklists(userId, taskId);
  }

  /**
   * Duplicates a checklist group with all items reset cleanly.
   */
  async duplicateChecklist(userId: string, checklistId: string) {
    const devFound = this.findDevChecklistById(checklistId);
    if (devFound && this.devStore?.isDevModeActive()) {
      const { task, checklist } = devFound;
      await this.assertChecklistPermission(userId, task.workspaceId, task.projectId, 'edit', { task });
      const copyId = this.devStore.nextId('chk');
      const copy = {
        ...checklist,
        id: copyId,
        title: `${checklist.title} (Copy)`,
        sortOrder: (checklist.sortOrder || 0) + 0.5,
        createdAt: new Date(),
        updatedAt: new Date(),
        items: (checklist.items || [])
          .filter((i: any) => !i.isArchived)
          .map((item: any) => ({
            ...item,
            id: this.devStore!.nextId('chki'),
            checklistId: copyId,
            isCompleted: false,
            completedBy: null,
            completedAt: null,
            approvalStatus: item.approvalRequired ? 'PENDING' : 'NOT_REQUIRED',
            reviewedById: null,
            reviewedAt: null,
            reviewComment: null,
            rejectionReason: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          })),
      };
      task.checklists = [...(task.checklists || []), copy];
      await this.updateTaskProgressIfChecklistBased(task.id);
      await this.emitChecklistUpdate(task.workspaceId, task.id, userId, 'checklist.duplicated', {
        activityType: 'checklist.duplicated',
        newValue: copy.title,
      });
      return { ...copy, items: copy.items.map((i: any) => this.normalizeItemShape(i)) };
    }

    const src = await this.prisma.checklist.findUnique({
      where: { id: checklistId },
      include: {
        task: { select: { id: true, workspaceId: true, projectId: true, parentTaskId: true, createdBy: true, ownerId: true, departmentId: true, deletedAt: true, isArchived: true } },
        items: { where: { isArchived: false }, orderBy: { sortOrder: 'asc' } },
      },
    });
    if (!src) {
      throw new NotFoundException({ code: 'CHECKLIST_NOT_FOUND', message: 'Checklist not found.' });
    }
    await this.assertChecklistPermission(userId, src.workspaceId, src.task?.projectId, 'edit', { task: src.task });

    const created = await this.runChecklistTx(undefined, async (tx) => {
      await this.lockChecklist(tx, checklistId);
      const row = await tx.checklist.create({
        data: {
          workspaceId: src.workspaceId,
          taskId: src.taskId,
          title: `${src.title} (Copy)`,
          sortOrder: (src.sortOrder || 0) + 1,
          items: {
            create: src.items.map((item: any) => ({
              title: item.title,
              instructions: item.instructions,
              isRequired: item.isRequired !== undefined ? item.isRequired : true,
              assignedUserId: item.assignedUserId,
              dueDate: item.dueDate,
              sortOrder: item.sortOrder,
              approvalRequired: item.approvalRequired,
              approvalStatus: item.approvalRequired ? 'PENDING' : 'NOT_REQUIRED',
              proofRequired: item.proofRequired,
              proofType: item.proofType,
              proofTypes: item.proofTypes,
              proofPrompt: item.proofPrompt,
              attachments: item.attachments,
            })),
          },
        },
        include: { items: { orderBy: { sortOrder: 'asc' } } },
      });

      await this.updateTaskProgressIfChecklistBased(src.taskId, tx);
      await this.emitChecklistUpdate(
        src.workspaceId,
        src.taskId,
        userId,
        'checklist.duplicated',
        { activityType: 'checklist.duplicated', newValue: row.title },
        true,
        tx,
      );
      return row;
    });

    if (src.task?.projectId) {
      await this.projectProgress?.recalculateProjectProgress(src.task.projectId).catch(() => null);
    }

    return {
      ...created,
      items: created.items.map((i: any) => this.normalizeItemShape(i)),
    };
  }

  /**
   * Deletes a checklist and recalculates task progress if needed.
   */
  async deleteChecklist(userId: string, checklistId: string, db?: any) {
    const devFound = this.findDevChecklistById(checklistId);
    if (devFound && this.devStore?.isDevModeActive()) {
      const { task, checklist } = devFound;
      const hasMandatory = (checklist.items || []).some(
        (i: any) => !i.isArchived && (i.isRequired !== false || i.approvalRequired),
      );
      await this.assertChecklistPermission(
        userId,
        task.workspaceId,
        task.projectId,
        hasMandatory ? 'configure' : 'edit',
        { task },
      );
      task.checklists = (task.checklists || []).filter((c: any) => c.id !== checklistId);
      await this.updateTaskProgressIfChecklistBased(task.id);
      await this.emitChecklistUpdate(task.workspaceId, task.id, userId, 'checklist.deleted', {
        activityType: 'checklist.deleted',
        changedField: 'checklists',
        previousValue: checklist.title,
      });
      return { success: true, message: 'Checklist deleted.' };
    }

    const client = db || this.prisma;
    const checklist = await client.checklist.findUnique({
      where: { id: checklistId },
      include: {
        task: { select: { id: true, workspaceId: true, projectId: true, parentTaskId: true, createdBy: true, ownerId: true, departmentId: true, deletedAt: true, isArchived: true } },
        items: true,
      },
    });

    if (!checklist) {
      throw new NotFoundException({ code: 'CHECKLIST_NOT_FOUND', message: 'Checklist not found.' });
    }

    const hasMandatory = (checklist.items || []).some(
      (i: any) => !i.isArchived && (i.isRequired !== false || i.approvalRequired),
    );
    await this.assertChecklistPermission(
      userId,
      checklist.workspaceId,
      checklist.task?.projectId,
      hasMandatory ? 'configure' : 'edit',
      { task: checklist.task },
    );

    await this.runChecklistTx(db, async (tx) => {
      await this.lockChecklist(tx, checklistId);
      await tx.checklist.delete({ where: { id: checklistId } });
      await this.updateTaskProgressIfChecklistBased(checklist.taskId, tx);
      await this.emitChecklistUpdate(
        checklist.workspaceId,
        checklist.taskId,
        userId,
        'checklist.deleted',
        {
          activityType: 'checklist.deleted',
          changedField: 'checklists',
          previousValue: checklist.title,
        },
        true,
        tx,
      );
    });

    if (!db && checklist.task?.projectId) {
      await this.projectProgress?.recalculateProjectProgress(checklist.task.projectId).catch(() => null);
    }

    return { success: true, message: 'Checklist deleted.' };
  }

  /**
   * PHX-020 (phase 04): the checklists sent with a new task, checked before the task is written. The same checks as
   * `createChecklist` and `addItem` (the task does not exist yet, so its project decides access). The result is
   * written by `writeNewTaskChecklists` inside the task's own transaction, so the task never exists without them.
   */
  async prepareNewTaskChecklists(
    userId: string,
    task: { workspaceId: string; projectId?: string | null; departmentId?: string | null },
    checklists: Array<{ title: string; items?: CreateChecklistItemDto[] }>,
  ): Promise<Array<{ title: string; items: Array<Record<string, unknown>> }>> {
    if (!checklists.length) return [];
    await this.assertChecklistPermission(userId, task.workspaceId, task.projectId, 'edit');
    const all = checklists.flatMap((cl) => cl.items || []);
    if (all.some((i) => i.approvalRequired || i.proofRequired)) {
      await this.assertChecklistPermission(userId, task.workspaceId, task.projectId, 'configure');
    }
    const assignees = all.map((i) => i.assignedUserId).filter((id): id is string => Boolean(id));
    if (assignees.length) {
      await assertTaskReferencesInWorkspace(this.prisma, {
        workspaceId: task.workspaceId,
        checklistAssigneeIds: assignees,
      });
    }
    const policy = await this.getEffectiveChecklistPolicy(task);
    return checklists.map((cl) => ({
      title: cl.title.trim(),
      items: (cl.items || []).map((i) => this.buildPrismaItemData(i, i.sortOrder || 0, policy)),
    }));
  }

  /** Writes prepared checklists inside the caller's transaction. */
  async writeNewTaskChecklists(
    tx: Prisma.TransactionClient,
    workspaceId: string,
    taskId: string,
    prepared: Array<{ title: string; items: Array<Record<string, unknown>> }>,
  ): Promise<void> {
    for (const cl of prepared) {
      const items = cl.items as unknown as Prisma.ChecklistItemCreateWithoutChecklistInput[];
      await tx.checklist.create({
        data: {
          workspaceId,
          taskId,
          title: cl.title,
          sortOrder: 0,
          ...(items.length ? { items: { create: items } } : {}),
        },
      });
    }
  }

  /** After the task's commit: what `createChecklist` and `addItem` did after their own writes. */
  async afterNewTaskChecklists(
    userId: string,
    workspaceId: string,
    taskId: string,
    prepared: Array<{ title: string; items: Array<{ title?: unknown }> }>,
  ): Promise<void> {
    if (!prepared.length) return;
    await this.updateTaskProgressIfChecklistBased(taskId);
    for (const cl of prepared) {
      await this.emitChecklistUpdate(workspaceId, taskId, userId, 'checklist.created', {
        activityType: 'checklist.created',
        changedField: 'checklists',
        newValue: cl.title,
      });
      for (const item of cl.items) {
        await this.emitChecklistUpdate(workspaceId, taskId, userId, 'checklist_item.added', {
          activityType: 'checklist_item.added',
          changedField: 'checklistItems',
          newValue: String(item.title ?? ''),
        });
      }
    }
  }

  /**
   * Adds a checklist item with optional instructions, requiredness, assignee, proof & approval rules.
   */
  async addItem(userId: string, checklistId: string, dto: CreateChecklistItemDto, db?: any) {
    const devFound = this.findDevChecklistById(checklistId);
    if (devFound && this.devStore?.isDevModeActive()) {
      const { task, checklist } = devFound;
      const needsConfig = Boolean(dto.approvalRequired || dto.proofRequired);
      await this.assertChecklistPermission(
        userId,
        task.workspaceId,
        task.projectId,
        needsConfig ? 'configure' : 'edit',
        { task },
      );
      const policy = await this.getEffectiveChecklistPolicy(task);
      const nextSort = dto.sortOrder ?? (checklist.items?.length || 0) + 1;
      const item = this.buildDevItem(checklistId, dto, nextSort, policy);
      checklist.items = [...(checklist.items || []), item];
      await this.updateTaskProgressIfChecklistBased(task.id);
      await this.emitChecklistUpdate(task.workspaceId, task.id, userId, 'checklist_item.added', {
        activityType: 'checklist_item.added',
        changedField: 'checklistItems',
        newValue: item.title,
      });
      return this.normalizeItemShape(item);
    }

    const client = db || this.prisma;
    const checklist = await client.checklist.findUnique({
      where: { id: checklistId },
      include: { task: { select: { id: true, workspaceId: true, projectId: true, parentTaskId: true, createdBy: true, ownerId: true, departmentId: true, deletedAt: true, isArchived: true } } },
    });

    if (!checklist) {
      throw new NotFoundException({ code: 'CHECKLIST_NOT_FOUND', message: 'Checklist not found.' });
    }

    const needsConfig = Boolean(dto.approvalRequired || dto.proofRequired);
    await this.assertChecklistPermission(
      userId,
      checklist.workspaceId,
      checklist.task?.projectId,
      needsConfig ? 'configure' : 'edit',
      { task: checklist.task },
    );

    if (dto.assignedUserId) {
      await assertTaskReferencesInWorkspace(client, { workspaceId: checklist.workspaceId, checklistAssigneeIds: [dto.assignedUserId] });
    }

    const policy = await this.getEffectiveChecklistPolicy(
      checklist.task || { workspaceId: checklist.workspaceId },
    );

    const data = this.buildPrismaItemData(dto, dto.sortOrder || 0, policy);
    const item = await this.runChecklistTx(db, async (tx) => {
      await this.lockChecklist(tx, checklistId);
      const createdItem = await tx.checklistItem.create({
        data: {
          checklistId,
          ...data,
        },
      });
      await this.updateTaskProgressIfChecklistBased(checklist.taskId, tx);
      await this.emitChecklistUpdate(
        checklist.workspaceId,
        checklist.taskId,
        userId,
        'checklist_item.added',
        {
          activityType: 'checklist_item.added',
          changedField: 'checklistItems',
          newValue: createdItem.title,
        },
        true,
        tx,
      );
      return createdItem;
    });

    if (!db && checklist.task?.projectId) {
      await this.projectProgress?.recalculateProjectProgress(checklist.task.projectId).catch(() => null);
    }

    return this.normalizeItemShape(item);
  }

  /**
   * Reorders items within a checklist (preserving item IDs, proof, and approvals).
   */
  async reorderItems(userId: string, checklistId: string, orderedItemIds: string[]) {
    const devFound = this.findDevChecklistById(checklistId);
    if (devFound && this.devStore?.isDevModeActive()) {
      const { task, checklist } = devFound;
      await this.assertChecklistPermission(userId, task.workspaceId, task.projectId, 'edit', { task });
      const orderMap = new Map(orderedItemIds.map((id, i) => [id, i + 1]));
      for (const item of checklist.items || []) {
        if (orderMap.has(item.id)) item.sortOrder = orderMap.get(item.id);
      }
      checklist.items = (checklist.items || []).sort((a: any, b: any) => (a.sortOrder || 0) - (b.sortOrder || 0));
      await this.emitChecklistUpdate(task.workspaceId, task.id, userId, 'checklist_items.reordered', {
        activityType: 'checklist_item.reordered',
      });
      return checklist.items.map((i: any) => this.normalizeItemShape(i));
    }

    const checklist = await this.prisma.checklist.findUnique({
      where: { id: checklistId },
      include: { task: { select: { id: true, workspaceId: true, projectId: true, parentTaskId: true, createdBy: true, ownerId: true, departmentId: true, deletedAt: true, isArchived: true } } },
    });
    if (!checklist) {
      throw new NotFoundException({ code: 'CHECKLIST_NOT_FOUND', message: 'Checklist not found.' });
    }
    await this.assertChecklistPermission(
      userId,
      checklist.workspaceId,
      checklist.task?.projectId,
      'edit',
      { task: checklist.task },
    );

    const refreshed = await this.runChecklistTx(undefined, async (tx) => {
      await this.lockChecklist(tx, checklistId);
      for (let index = 0; index < orderedItemIds.length; index++) {
        await tx.checklistItem.updateMany({
          where: { id: orderedItemIds[index], checklistId },
          data: { sortOrder: index + 1 },
        });
      }
      await this.emitChecklistUpdate(
        checklist.workspaceId,
        checklist.taskId,
        userId,
        'checklist_items.reordered',
        { activityType: 'checklist_item.reordered' },
        true,
        tx,
      );
      return tx.checklistItem.findMany({
        where: { checklistId, isArchived: false },
        orderBy: { sortOrder: 'asc' },
      });
    });
    return refreshed.map((i: any) => this.normalizeItemShape(i));
  }

  /**
   * Duplicates a checklist item cleanly right after the original item.
   */
  async duplicateItem(userId: string, itemId: string) {
    const devFound = this.findDevItemById(itemId);
    if (devFound && this.devStore?.isDevModeActive()) {
      const { task, checklist, item } = devFound;
      await this.assertChecklistPermission(userId, task.workspaceId, task.projectId, 'edit');
      const dup = {
        ...item,
        id: this.devStore.nextId('chki'),
        title: `${item.title} (Copy)`,
        isCompleted: false,
        completedBy: null,
        completedAt: null,
        approvalStatus: item.approvalRequired ? 'PENDING' : 'NOT_REQUIRED',
        reviewedById: null,
        reviewedAt: null,
        reviewComment: null,
        rejectionReason: null,
        sortOrder: (item.sortOrder || 0) + 0.5,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      checklist.items = [...(checklist.items || []), dup];
      await this.updateTaskProgressIfChecklistBased(task.id);
      await this.emitChecklistUpdate(task.workspaceId, task.id, userId, 'checklist_item.duplicated', {
        activityType: 'checklist_item.duplicated',
        newValue: dup.title,
      });
      return this.normalizeItemShape(dup);
    }

    const src = await this.prisma.checklistItem.findUnique({
      where: { id: itemId },
      include: { checklist: { include: { task: { select: { id: true, workspaceId: true, projectId: true, parentTaskId: true, createdBy: true, ownerId: true, departmentId: true, deletedAt: true, isArchived: true } } } } },
    });
    if (!src) {
      throw new NotFoundException({ code: 'CHECKLIST_ITEM_NOT_FOUND', message: 'Checklist item not found.' });
    }
    await this.assertChecklistPermission(
      userId,
      src.checklist.workspaceId,
      src.checklist.task?.projectId,
      'edit',
      { task: src.checklist.task, item: src },
    );

    const dup = await this.runChecklistTx(undefined, async (tx) => {
      await this.lockItem(tx, itemId);
      const createdDup = await tx.checklistItem.create({
        data: {
          checklistId: src.checklistId,
          title: `${src.title} (Copy)`,
          instructions: (src as any).instructions || null,
          isRequired: (src as any).isRequired !== undefined ? (src as any).isRequired : true,
          assignedUserId: src.assignedUserId,
          dueDate: src.dueDate,
          sortOrder: (src.sortOrder || 0) + 0.5,
          approvalRequired: src.approvalRequired,
          approvalStatus: src.approvalRequired ? 'PENDING' : 'NOT_REQUIRED',
          proofRequired: src.proofRequired,
          proofType: src.proofType,
          proofTypes: (src as any).proofTypes || null,
          proofPrompt: src.proofPrompt,
          attachments: (src as any).attachments || null,
        },
      });
      await this.updateTaskProgressIfChecklistBased(src.checklist.taskId, tx);
      await this.emitChecklistUpdate(
        src.checklist.workspaceId,
        src.checklist.taskId,
        userId,
        'checklist_item.duplicated',
        { activityType: 'checklist_item.duplicated', newValue: createdDup.title },
        true,
        tx,
      );
      return createdDup;
    });
    if (src.checklist.task?.projectId) {
      await this.projectProgress?.recalculateProjectProgress(src.checklist.task.projectId).catch(() => null);
    }
    return this.normalizeItemShape(dup);
  }

  /**
   * Archives or restores a checklist item without destroying completion or submission history.
   */
  async archiveOrRestoreItem(userId: string, itemId: string, isArchived: boolean) {
    const devFound = this.findDevItemById(itemId);
    if (devFound && this.devStore?.isDevModeActive()) {
      const { task, item } = devFound;
      const needsConfig = item.isRequired !== false || Boolean(item.approvalRequired);
      await this.assertChecklistPermission(
        userId,
        task.workspaceId,
        task.projectId,
        needsConfig ? 'configure' : 'edit',
        { task, item },
      );
      item.isArchived = isArchived;
      item.archivedAt = isArchived ? new Date() : null;
      item.updatedAt = new Date();
      await this.updateTaskProgressIfChecklistBased(task.id);
      await this.emitChecklistUpdate(
        task.workspaceId,
        task.id,
        userId,
        isArchived ? 'checklist_item.archived' : 'checklist_item.restored',
        {
          activityType: isArchived ? 'checklist_item.archived' : 'checklist_item.restored',
          newValue: item.title,
        },
      );
      return this.normalizeItemShape(item);
    }

    const item = await this.prisma.checklistItem.findUnique({
      where: { id: itemId },
      include: { checklist: { include: { task: { select: { id: true, workspaceId: true, projectId: true, parentTaskId: true, createdBy: true, ownerId: true, departmentId: true, deletedAt: true, isArchived: true } } } } },
    });
    if (!item) {
      throw new NotFoundException({ code: 'CHECKLIST_ITEM_NOT_FOUND', message: 'Checklist item not found.' });
    }
    const needsConfig = (item as any).isRequired !== false || Boolean(item.approvalRequired);
    await this.assertChecklistPermission(
      userId,
      item.checklist.workspaceId,
      item.checklist.task?.projectId,
      needsConfig ? 'configure' : 'edit',
      { task: item.checklist.task, item },
    );

    const updated = await this.runChecklistTx(undefined, async (tx) => {
      await this.lockItem(tx, itemId);
      const row = await tx.checklistItem.update({
        where: { id: itemId },
        data: {
          isArchived,
          archivedAt: isArchived ? new Date() : null,
        },
      });
      await this.updateTaskProgressIfChecklistBased(item.checklist.taskId, tx);
      await this.emitChecklistUpdate(
        item.checklist.workspaceId,
        item.checklist.taskId,
        userId,
        isArchived ? 'checklist_item.archived' : 'checklist_item.restored',
        {
          activityType: isArchived ? 'checklist_item.archived' : 'checklist_item.restored',
          newValue: item.title,
        },
        true,
        tx,
      );
      return row;
    });
    if (item.checklist.task?.projectId) {
      await this.projectProgress?.recalculateProjectProgress(item.checklist.task.projectId).catch(() => null);
    }
    return this.normalizeItemShape(updated);
  }

  /**
   * Submits proof/evidence for a checklist item (supports dev mode + Prisma).
   */
  async submitItemProof(userId: string, itemId: string, dto: SubmitChecklistProofDto, db?: any) {
    const devFound = this.findDevItemById(itemId);
    if (devFound && this.devStore?.isDevModeActive()) {
      const { task, item } = devFound;
      await this.assertChecklistPermission(userId, task.workspaceId, task.projectId, 'submit_proof', { task, item });
      const policy = await this.getEffectiveChecklistPolicy(task);
      const proofType =
        dto.proofType ||
        item.proofType ||
        (policy.checklistRequireProof ? policy.checklistAllowedProofTypes[0] || 'COMMENT' : 'COMMENT');

      this.validateProofSubmissionPayload(proofType, dto);

      const existingSubs = this.devStore.checklistSubmissions.get(itemId) || [];
      const requiresApproval =
        dto.submitForReview !== false && this.isApprovalRequiredForItem(item, policy);

      const submitterMember = this.devStore.getWorkspaceMembers(task.workspaceId).find((m) => m.userId === userId);
      const submission = {
        id: this.devStore.nextId('chksub'),
        workspaceId: task.workspaceId,
        checklistItemId: itemId,
        taskId: task.id,
        submittedById: userId,
        submittedBy: submitterMember?.user || { id: userId, displayName: 'Member', avatarUrl: null },
        version: existingSubs.length + 1,
        proofType,
        comment: dto.comment || null,
        proofData: dto.proofData || null,
        attachments: dto.attachments || [],
        status: requiresApproval ? 'SUBMITTED' : 'APPROVED',
        submittedAt: new Date(),
        createdAt: new Date(),
      };
      this.devStore.checklistSubmissions.set(itemId, [submission, ...existingSubs]);

      if (requiresApproval) {
        item.approvalStatus = 'SUBMITTED_FOR_REVIEW';
        item.isCompleted = false;
        item.completedBy = userId;
      } else {
        item.approvalStatus = item.approvalRequired ? 'APPROVED' : 'NOT_REQUIRED';
        item.isCompleted = true;
        item.completedBy = userId;
        item.completedAt = new Date();
      }
      item.updatedAt = new Date();

      await this.updateTaskProgressIfChecklistBased(task.id);
      let autoCompletedTask = null;
      if (!requiresApproval) {
        autoCompletedTask = await this.checkAndApplyTaskAutoCompletion(task.id, userId);
      }
      await this.emitChecklistUpdate(task.workspaceId, task.id, userId, 'checklist_item.proof_submitted', {
        activityType: 'checklist_item.proof_submitted',
        changedField: 'checklistProof',
        newValue: `${item.title} (${proofType})`,
      });
      return {
        item: this.normalizeItemShape(item, [submission, ...existingSubs]),
        submission,
        awaitingReview: requiresApproval,
        autoCompletedTask,
      };
    }

    const client = db || this.prisma;
    const item = await client.checklistItem.findUnique({
      where: { id: itemId },
      include: {
        checklist: {
          include: {
            task: { select: { id: true, workspaceId: true, projectId: true, parentTaskId: true, createdBy: true, ownerId: true, departmentId: true, title: true, deletedAt: true, isArchived: true } },
          },
        },
      },
    });

    if (!item) {
      throw new NotFoundException({ code: 'CHECKLIST_ITEM_NOT_FOUND', message: 'Checklist item not found.' });
    }

    await this.assertChecklistPermission(
      userId,
      item.checklist.workspaceId,
      item.checklist.task?.projectId,
      'submit_proof',
      { task: item.checklist.task, item },
    );

    const policy = await this.getEffectiveChecklistPolicy(
      item.checklist.task || { workspaceId: item.checklist.workspaceId },
    );
    const proofType =
      dto.proofType ||
      (item as any).proofType ||
      (policy.checklistRequireProof ? policy.checklistAllowedProofTypes[0] || 'COMMENT' : 'COMMENT');

    this.validateProofSubmissionPayload(proofType, dto);

    await this.assertPrismaChecklistProofStorageAuthorized(
      userId,
      item.checklist.workspaceId,
      item.checklist.task?.id || null,
      dto.attachments,
    );

    const requiresApproval =
      dto.submitForReview !== false && this.isApprovalRequiredForItem(item, policy);

    // The proof and the state of its item are one change, and the item is locked so versions follow each other
    const { submission, updatedItem, replayed } = await this.runChecklistTx(db, async (tx) => {
      await this.lockItem(tx, itemId);
      // PHX-023/C10 (phase 04): who may send this proof was decided on the item as read above. If it was reassigned
      // or its review setting changed before this lock was taken, that decision no longer holds.
      const now = await tx.checklistItem.findUnique({
        where: { id: itemId },
        select: { assignedUserId: true, approvalRequired: true },
      });
      if (
        !now ||
        now.assignedUserId !== item.assignedUserId ||
        now.approvalRequired !== item.approvalRequired
      ) {
        throw new ConflictException({
          code: 'CHECKLIST_ITEM_CHANGED',
          message:
            'This checklist item was changed or reassigned a moment ago. Refresh and try again.',
        });
      }
      // PHX-023 (phase 04): the same proof delivered again by the same person, while the newest submission still is
      // that proof in the state it left, is the same submission: answer with it instead of adding a version.
      // A proof sent again after a rejection or a request for changes is a new version, as before.
      const last = await tx.checklistItemSubmission.findFirst({
        where: { checklistItemId: itemId },
        orderBy: { version: 'desc' },
        include: { submittedBy: { select: { id: true, displayName: true, avatarUrl: true } } },
      });
      const json = (v: unknown) => (v ? JSON.stringify(v) : null);
      const current = await tx.checklistItem.findUniqueOrThrow({ where: { id: itemId } });
      const leftAsSubmitted = requiresApproval
        ? current.approvalStatus === 'SUBMITTED_FOR_REVIEW'
        : current.isCompleted;
      if (
        leftAsSubmitted &&
        last &&
        last.submittedById === userId &&
        last.status === (requiresApproval ? 'SUBMITTED' : 'APPROVED') &&
        last.proofType === proofType &&
        (last.comment || null) === (dto.comment || null) &&
        (last.proofData || null) === json(dto.proofData) &&
        (last.attachments || null) === json(dto.attachments)
      ) {
        return { submission: last, updatedItem: current, replayed: true };
      }
      const prevCount = await (tx as any).checklistItemSubmission.count({
        where: { checklistItemId: itemId },
      });
      const subRow = await (tx as any).checklistItemSubmission.create({
        data: {
          workspaceId: item.checklist.workspaceId,
          checklistItemId: itemId,
          taskId: item.checklist.taskId,
          submittedById: userId,
          version: prevCount + 1,
          proofType,
          comment: dto.comment || null,
          proofData: dto.proofData ? JSON.stringify(dto.proofData) : null,
          attachments: dto.attachments ? JSON.stringify(dto.attachments) : null,
          status: requiresApproval ? 'SUBMITTED' : 'APPROVED',
        },
        include: {
          submittedBy: { select: { id: true, displayName: true, avatarUrl: true } },
        },
      });
      const itemRow = await tx.checklistItem.update({
        where: { id: itemId },
        data: requiresApproval
          ? {
              approvalStatus: 'SUBMITTED_FOR_REVIEW',
              isCompleted: false,
              completedBy: userId,
            }
          : {
              approvalStatus: item.approvalRequired ? 'APPROVED' : 'NOT_REQUIRED',
              isCompleted: true,
              completedBy: userId,
              completedAt: new Date(),
            },
      });
      await this.updateTaskProgressIfChecklistBased(item.checklist.taskId, tx);
      await this.emitChecklistUpdate(
        item.checklist.workspaceId,
        item.checklist.taskId,
        userId,
        'checklist_item.proof_submitted',
        {
          activityType: 'checklist_item.proof_submitted',
          changedField: 'checklistProof',
          newValue: `${item.title} (${proofType})`,
        },
        true,
        tx,
      );
      return { submission: subRow, updatedItem: itemRow, replayed: false };
    });
    if (replayed) {
      return {
        item: this.normalizeItemShape(updatedItem),
        submission,
        awaitingReview: requiresApproval,
        autoCompletedTask: null,
        replayed: true,
      };
    }

    let autoCompletedTask = null;
    if (!db) {
      if (item.checklist.task?.projectId) {
        await this.projectProgress?.recalculateProjectProgress(item.checklist.task.projectId).catch(() => null);
      }
      if (!requiresApproval) {
        autoCompletedTask = await this.checkAndApplyTaskAutoCompletion(item.checklist.taskId, userId);
      }
    }

    return {
      item: this.normalizeItemShape(updatedItem),
      submission,
      awaitingReview: requiresApproval,
      autoCompletedTask,
    };
  }

  /**
   * Approves or requests changes on an individual checklist item.
   */
  async reviewChecklistItem(userId: string, itemId: string, dto: ReviewChecklistItemDto) {
    const devFound = this.findDevItemById(itemId);
    if (devFound && this.devStore?.isDevModeActive()) {
      const { task, item } = devFound;
      await this.assertChecklistPermission(userId, task.workspaceId, task.projectId, 'approve', { task, item });
      const policy = await this.getEffectiveChecklistPolicy(task);
      const subs = this.devStore.checklistSubmissions.get(itemId) || [];
      const latestSub = subs[0];
      const submitterId = latestSub?.submittedById || item.completedBy;
      if (
        dto.decision === 'APPROVE' &&
        submitterId === userId &&
        !policy.checklistAllowSelfApproval &&
        this.devStore.workspaces.get(task.workspaceId)?.ownerId !== userId
      ) {
        throw new ForbiddenException({
          code: 'CHECKLIST_SELF_APPROVAL_DISALLOWED',
          message: 'Workspace checklist policy disallows approving your own checklist submission.',
        });
      }
      if (dto.decision === 'REQUEST_CHANGES' && !dto.rejectionReason && !dto.comment) {
        throw new BadRequestException({
          code: 'REJECTION_REASON_REQUIRED',
          message: 'A reason or instruction note is required when requesting changes on a checklist item.',
        });
      }
      const now = new Date();
      const isApproved = dto.decision === 'APPROVE';
      if (latestSub) {
        latestSub.status = isApproved ? 'APPROVED' : 'CHANGES_REQUESTED';
        latestSub.reviewedById = userId;
        latestSub.reviewedAt = now;
        latestSub.reviewNotes = dto.rejectionReason || dto.comment || null;
      }
      item.isCompleted = isApproved;
      item.completedAt = isApproved ? now : null;
      item.approvalStatus = isApproved ? 'APPROVED' : 'CHANGES_REQUESTED';
      item.reviewedById = userId;
      item.reviewedAt = now;
      item.reviewComment = dto.comment || null;
      item.rejectionReason = isApproved ? null : (dto.rejectionReason || dto.comment || null);
      item.updatedAt = now;

      await this.updateTaskProgressIfChecklistBased(task.id);
      let autoCompletedTask = null;
      if (isApproved) {
        autoCompletedTask = await this.checkAndApplyTaskAutoCompletion(task.id, userId);
      }
      await this.emitChecklistUpdate(
        task.workspaceId,
        task.id,
        userId,
        isApproved ? 'checklist_item.approved' : 'checklist_item.changes_requested',
        {
          activityType: isApproved ? 'checklist_item.approved' : 'checklist_item.changes_requested',
          newValue: `${item.title}: ${dto.decision}`,
        },
      );
      return { item: this.normalizeItemShape(item, subs), autoCompletedTask };
    }

    const item = await this.prisma.checklistItem.findUnique({
      where: { id: itemId },
      include: {
        checklist: {
          include: {
            task: { select: { id: true, workspaceId: true, projectId: true, parentTaskId: true, createdBy: true, ownerId: true, departmentId: true, title: true, deletedAt: true, isArchived: true } },
          },
        },
        submissions: { orderBy: { version: 'desc' }, take: 1 },
      },
    });

    if (!item) {
      throw new NotFoundException({ code: 'CHECKLIST_ITEM_NOT_FOUND', message: 'Checklist item not found.' });
    }

    await this.assertChecklistPermission(
      userId,
      item.checklist.workspaceId,
      item.checklist.task?.projectId,
      'approve',
      { task: item.checklist.task, item },
    );

    const policy = await this.getEffectiveChecklistPolicy(
      item.checklist.task || { workspaceId: item.checklist.workspaceId },
    );

    const latestSub = (item as any).submissions?.[0];
    const submitterId = latestSub?.submittedById || item.completedBy;

    // Separation of duties: neither whoever sent the proof nor the person the item is assigned to signs it off
    if (
      dto.decision === 'APPROVE' &&
      (submitterId === userId || item.assignedUserId === userId) &&
      !policy.checklistAllowSelfApproval
    ) {
      const ws = await this.prisma.workspace.findUnique({
        where: { id: item.checklist.workspaceId },
        select: { ownerId: true },
      });
      if (ws?.ownerId !== userId) {
        throw new ForbiddenException({
          code: 'CHECKLIST_SELF_APPROVAL_DISALLOWED',
          message: 'Workspace checklist policy disallows approving your own checklist submission.',
        });
      }
    }

    if (dto.decision === 'REQUEST_CHANGES' && !dto.rejectionReason && !dto.comment) {
      throw new BadRequestException({
        code: 'REJECTION_REASON_REQUIRED',
        message: 'A reason or instruction note is required when requesting changes on a checklist item.',
      });
    }

    const now = new Date();
    const isApproved = dto.decision === 'APPROVE';

    const outcome = isApproved ? 'APPROVED' : 'CHANGES_REQUESTED';

    const assignedWhenRead = item.assignedUserId;
    // One decision per submission: of several reviews at once the first counts, and a resent one changes nothing
    const decided = await this.prisma.$transaction(async (tx) => {
      await this.lockItem(tx, itemId);
      const current = await tx.checklistItem.findUnique({
        where: { id: itemId },
        include: { submissions: { orderBy: { version: 'desc' }, take: 1 }, reviewer: { select: { id: true, displayName: true, avatarUrl: true } } },
      });
      const sub = current?.submissions?.[0];
      // The review was allowed for the item as it was assigned when it was read: a reassignment since decides again
      if (current && current.assignedUserId !== assignedWhenRead) {
        throw new ConflictException({
          code: 'CHECKLIST_ITEM_CHANGED',
          message: 'This checklist item was reassigned a moment ago. Refresh and review it again.',
        });
      }
      const settled = sub ? sub.status !== 'SUBMITTED' : ['APPROVED', 'CHANGES_REQUESTED'].includes(current?.approvalStatus || '');
      if (!current || sub?.id !== latestSub?.id) {
        throw new ConflictException({ code: 'CHECKLIST_REVIEW_STALE', message: 'A newer submission exists. Reload the checklist.' });
      }
      if (settled && ['APPROVED', 'CHANGES_REQUESTED'].includes(current.approvalStatus)) {
        if (current.approvalStatus === outcome && current.reviewedById === userId) return { item: current, repeated: true };
        throw new ConflictException({
          code: 'CHECKLIST_ITEM_ALREADY_REVIEWED',
          message: 'This submission was already reviewed. Reload the checklist to see the result.',
          approvalStatus: current.approvalStatus,
        });
      }
      if (sub) {
        await tx.checklistItemSubmission.update({
          where: { id: sub.id },
          data: { status: outcome, reviewedById: userId, reviewedAt: now, reviewNotes: dto.rejectionReason || dto.comment || null },
        });
      }
      const item = await tx.checklistItem.update({
        where: { id: itemId },
        data: {
          isCompleted: isApproved,
          completedAt: isApproved ? now : null,
          approvalStatus: isApproved ? 'APPROVED' : 'CHANGES_REQUESTED',
          reviewedById: userId,
          reviewedAt: now,
          reviewComment: dto.comment || null,
          rejectionReason: isApproved ? null : (dto.rejectionReason || dto.comment || null),
        },
        include: {
          reviewer: { select: { id: true, displayName: true, avatarUrl: true } },
        },
      });
      return { item, repeated: false };
    });
    const updated = decided.item;
    if (decided.repeated) return { item: this.normalizeItemShape(updated), autoCompletedTask: null };

    if (submitterId && submitterId !== userId && this.notificationsService) {
      await this.notificationsService
        .createNotification({
          workspaceId: item.checklist.workspaceId,
          recipientUserId: submitterId,
          actorId: userId,
          type: isApproved ? 'CHECKLIST_APPROVED' : 'CHECKLIST_CHANGES_REQUESTED',
          eventKey: isApproved ? 'task.checklist_completed' : 'approval.changes_requested',
          sourceModule: 'TASKS',
          category: 'TASK_UPDATES',
          resourceType: 'TASK',
          resourceId: item.checklist.taskId,
          title: isApproved
            ? `Checklist item approved: ${item.title}`
            : `Changes requested on checklist item: ${item.title}`,
          body:
            dto.rejectionReason ||
            dto.comment ||
            (isApproved ? 'Checklist submission approved.' : 'Revisions requested.'),
          metadata: { checklistItemId: item.id, deepLinkUrl: `/tasks/${item.checklist.taskId}` },
        })
        .catch(() => null);
    }

    await this.updateTaskProgressIfChecklistBased(item.checklist.taskId);

    let autoCompletedTask = null;
    if (isApproved) {
      autoCompletedTask = await this.checkAndApplyTaskAutoCompletion(item.checklist.taskId, userId);
    }

    await this.emitChecklistUpdate(
      item.checklist.workspaceId,
      item.checklist.taskId,
      userId,
      isApproved ? 'checklist_item.approved' : 'checklist_item.changes_requested',
      {
        activityType: isApproved ? 'checklist_item.approved' : 'checklist_item.changes_requested',
        newValue: `${item.title}: ${dto.decision}`,
        extra: { comment: dto.comment, rejectionReason: dto.rejectionReason },
      },
    );

    return {
      item: this.normalizeItemShape(updated),
      autoCompletedTask,
    };
  }

  /**
   * Updates a checklist item cleanly: separates completion/proof vs edit vs configure permissions,
   * persists all metadata fields without early-return drops, and invalidates approval on material change.
   */
  async updateItem(userId: string, itemId: string, dto: UpdateChecklistItemDto, db?: any) {
    const devFound = this.findDevItemById(itemId);
    if (devFound && this.devStore?.isDevModeActive()) {
      return this.updateItemInDevStore(userId, devFound, dto);
    }

    const client = db || this.prisma;
    const preItem = await client.checklistItem.findUnique({
      where: { id: itemId },
      include: {
        checklist: {
          include: {
            task: { select: { id: true, workspaceId: true, projectId: true, parentTaskId: true, createdBy: true, ownerId: true, departmentId: true, deletedAt: true, isArchived: true } },
          },
        },
        submissions: { orderBy: { version: 'desc' }, take: 1 },
      },
    });

    if (!preItem) {
      throw new NotFoundException({ code: 'CHECKLIST_ITEM_NOT_FOUND', message: 'Checklist item not found.' });
    }

    const hasGovernanceEdit =
      dto.isRequired !== undefined ||
      dto.approvalRequired !== undefined ||
      dto.proofRequired !== undefined ||
      dto.proofType !== undefined ||
      dto.proofTypes !== undefined ||
      dto.proofPrompt !== undefined ||
      (dto.isArchived === true && ((preItem as any).isRequired !== false || Boolean(preItem.approvalRequired))) ||
      takesFromOther(preItem, dto, userId);
    const hasStructureEdit =
      dto.title !== undefined ||
      dto.instructions !== undefined ||
      dto.assignedUserId !== undefined ||
      dto.dueDate !== undefined ||
      dto.sortOrder !== undefined ||
      dto.attachments !== undefined ||
      dto.isArchived !== undefined;
    const hasCompletionToggle = dto.isCompleted !== undefined || dto.proofSubmission !== undefined;

    if (hasGovernanceEdit) {
      await this.assertChecklistPermission(
        userId,
        preItem.checklist.workspaceId,
        preItem.checklist.task?.projectId,
        'configure',
        { task: preItem.checklist.task, item: preItem },
      );
    } else if (hasStructureEdit) {
      await this.assertChecklistPermission(
        userId,
        preItem.checklist.workspaceId,
        preItem.checklist.task?.projectId,
        'edit',
        { task: preItem.checklist.task, item: preItem },
      );
    }
    if (hasCompletionToggle) {
      await this.assertChecklistPermission(
        userId,
        preItem.checklist.workspaceId,
        preItem.checklist.task?.projectId,
        'complete',
        { task: preItem.checklist.task, item: preItem },
      );
    }

    const policy = await this.getEffectiveChecklistPolicy(
      preItem.checklist.task || { workspaceId: preItem.checklist.workspaceId },
    );

    if (dto.approvalRequired === false && policy.checklistRequireApprovalItem) {
      throw new BadRequestException({
        code: 'WORKSPACE_FLOOR_RESTRICTED',
        message: 'Checklist approval is mandatory at the workspace/project level.',
      });
    }
    if (dto.proofRequired === false && policy.checklistRequireProof) {
      throw new BadRequestException({
        code: 'WORKSPACE_FLOOR_RESTRICTED',
        message: 'Checklist proof is mandatory at the workspace/project level.',
      });
    }

    if (dto.assignedUserId && dto.assignedUserId !== preItem.assignedUserId) {
      await assertTaskReferencesInWorkspace(client, { workspaceId: preItem.checklist.workspaceId, checklistAssigneeIds: [dto.assignedUserId] });
    }

    const txOutcome = await this.runChecklistTx(db, async (tx) => {
      await this.lockItem(tx, itemId);
      const item = await tx.checklistItem.findUnique({
        where: { id: itemId },
        include: {
          checklist: {
            include: {
              task: { select: { id: true, workspaceId: true, projectId: true, parentTaskId: true, createdBy: true, ownerId: true, departmentId: true, deletedAt: true, isArchived: true } },
            },
          },
          submissions: { orderBy: { version: 'desc' }, take: 1 },
        },
      });
      if (!item) {
        throw new NotFoundException({ code: 'CHECKLIST_ITEM_NOT_FOUND', message: 'Checklist item not found.' });
      }

      const nextApprovalRequired =
        dto.approvalRequired !== undefined ? dto.approvalRequired : item.approvalRequired;
      const nextProofRequired =
        dto.proofRequired !== undefined ? dto.proofRequired : item.proofRequired;
      const nextProofType =
        dto.proofType !== undefined
          ? dto.proofType
          : dto.proofTypes && dto.proofTypes.length > 0
            ? dto.proofTypes[0]
            : item.proofType;

      const materialRequirementChanged =
        (dto.title !== undefined && dto.title.trim() !== item.title) ||
        (dto.instructions !== undefined && (dto.instructions || null) !== ((item as any).instructions || null)) ||
        (dto.approvalRequired !== undefined && Boolean(dto.approvalRequired) !== Boolean(item.approvalRequired)) ||
        (dto.proofRequired !== undefined && Boolean(dto.proofRequired) !== Boolean(item.proofRequired)) ||
        (dto.proofType !== undefined && (dto.proofType || null) !== (item.proofType || null)) ||
        (dto.proofTypes !== undefined && JSON.stringify(dto.proofTypes) !== ((item as any).proofTypes || null)) ||
        (dto.proofPrompt !== undefined && (dto.proofPrompt || null) !== (item.proofPrompt || null));

      const effectiveNextApproval = policy.checklistRequireApprovalItem ? true : Boolean(nextApprovalRequired);
      let approvalInvalidated = false;

      const updatePayload: any = {
        ...(dto.title !== undefined ? { title: dto.title.trim() } : {}),
        ...(dto.instructions !== undefined ? { instructions: dto.instructions } : {}),
        ...(dto.isRequired !== undefined ? { isRequired: dto.isRequired } : {}),
        ...(dto.assignedUserId !== undefined ? { assignedUserId: dto.assignedUserId } : {}),
        ...(dto.dueDate !== undefined ? { dueDate: dto.dueDate ? new Date(dto.dueDate) : null } : {}),
        ...(dto.sortOrder !== undefined ? { sortOrder: dto.sortOrder } : {}),
        ...(dto.approvalRequired !== undefined ? { approvalRequired: dto.approvalRequired } : {}),
        ...(dto.proofRequired !== undefined ? { proofRequired: dto.proofRequired } : {}),
        ...(nextProofType !== item.proofType ? { proofType: nextProofType } : {}),
        ...(dto.proofTypes !== undefined
          ? { proofTypes: dto.proofTypes ? JSON.stringify(dto.proofTypes) : null }
          : {}),
        ...(dto.proofPrompt !== undefined ? { proofPrompt: dto.proofPrompt } : {}),
        ...(dto.attachments !== undefined
          ? { attachments: dto.attachments ? JSON.stringify(dto.attachments) : null }
          : {}),
        ...(dto.isArchived !== undefined
          ? { isArchived: dto.isArchived, archivedAt: dto.isArchived ? new Date() : null }
          : {}),
      };

      if (item.approvalStatus === 'APPROVED' && (materialRequirementChanged || dto.isCompleted === false)) {
        approvalInvalidated = true;
        updatePayload.approvalStatus = effectiveNextApproval ? 'PENDING' : 'NOT_REQUIRED';
        updatePayload.reviewedById = null;
        updatePayload.reviewedAt = null;
        updatePayload.reviewComment = null;
        updatePayload.rejectionReason = null;
        updatePayload.isCompleted = dto.isCompleted === true && !effectiveNextApproval ? true : false;
        if (!updatePayload.isCompleted) {
          updatePayload.completedAt = null;
          updatePayload.completedBy = null;
        }
      } else if (dto.approvalRequired !== undefined && !item.isCompleted) {
        updatePayload.approvalStatus = effectiveNextApproval ? 'PENDING' : 'NOT_REQUIRED';
      }

      if (Object.keys(updatePayload).length > 0) {
        await tx.checklistItem.update({
          where: { id: itemId },
          data: updatePayload,
        });
      }

      if (approvalInvalidated) {
        await this.recordActivity(
          item.checklist.workspaceId,
          item.checklist.taskId,
          userId,
          'checklist_item.approval_invalidated',
          {
            changedField: 'approvalStatus',
            previousValue: 'APPROVED',
            newValue: updatePayload.approvalStatus,
            extra: { checklistItemId: itemId, title: updatePayload.title || item.title },
          },
          tx,
        );
      }

      // Process proofSubmission even when item was already completed (matches devStore + policy)
      if (dto.proofSubmission) {
        const proofRes = await this.submitItemProof(userId, itemId, dto.proofSubmission, tx);
        return { kind: 'PROOF' as const, proofRes, approvalInvalidated, item };
      }

      const togglingComplete = dto.isCompleted === true && !item.isCompleted && !approvalInvalidated;
      const mergedItem = {
        ...item,
        proofRequired: nextProofRequired,
        approvalRequired: nextApprovalRequired,
        proofType: nextProofType,
      };
      const requiresProof = this.isProofRequiredForItem(mergedItem, policy);
      const requiresApproval = this.isApprovalRequiredForItem(mergedItem, policy);
      const proofType =
        nextProofType ||
        policy.checklistAllowedProofTypes[0] ||
        'COMMENT';

      if (togglingComplete) {
        const latestSub = (item as any).submissions?.[0];
        if (requiresProof && (!latestSub || ['REJECTED', 'CHANGES_REQUESTED'].includes(latestSub.status))) {
          this.validateProofSubmissionPayload(proofType, undefined);
        }

        if (requiresApproval && (approvalInvalidated || item.approvalStatus !== 'APPROVED')) {
          if (latestSub || !requiresProof) {
            const subCount = await (tx as any).checklistItemSubmission?.count
              ? await (tx as any).checklistItemSubmission.count({ where: { checklistItemId: itemId } })
              : 0;
            if (!latestSub && (tx as any).checklistItemSubmission?.create) {
              await (tx as any).checklistItemSubmission.create({
                data: {
                  workspaceId: item.checklist.workspaceId,
                  checklistItemId: itemId,
                  taskId: item.checklist.taskId,
                  submittedById: userId,
                  version: subCount + 1,
                  proofType: 'NO_PROOF',
                  comment: 'Marked ready for review',
                  status: 'SUBMITTED',
                },
              });
            }

            const updatedPending = await tx.checklistItem.update({
              where: { id: itemId },
              data: {
                isCompleted: false,
                completedBy: userId,
                approvalStatus: 'SUBMITTED_FOR_REVIEW',
              },
            });
            await this.emitChecklistUpdate(
              item.checklist.workspaceId,
              item.checklist.taskId,
              userId,
              'checklist_item.submitted_for_review',
              undefined,
              true,
              tx,
            );
            return {
              kind: 'AWAITING_APPROVAL' as const,
              updatedPending,
              approvalInvalidated,
              item,
            };
          }
        }
      }

      const isCompleted =
        approvalInvalidated
          ? Boolean(updatePayload.isCompleted)
          : dto.isCompleted !== undefined
            ? dto.isCompleted
            : item.isCompleted;
      const completedAt =
        isCompleted && !item.isCompleted ? new Date() : !isCompleted ? null : item.completedAt;
      const completedBy =
        isCompleted && !item.isCompleted ? userId : !isCompleted ? null : item.completedBy;

      const updated = await tx.checklistItem.update({
        where: { id: itemId },
        data: {
          isCompleted,
          completedAt,
          completedBy,
        },
      });

      await this.updateTaskProgressIfChecklistBased(item.checklist.taskId, tx);
      await this.emitChecklistUpdate(
        item.checklist.workspaceId,
        item.checklist.taskId,
        userId,
        'checklist_item.updated',
        {
          activityType: dto.title && dto.title !== item.title ? 'checklist_item.updated' : undefined,
          changedField: dto.title ? 'title' : 'isCompleted',
          previousValue: dto.title ? item.title : String(item.isCompleted),
          newValue: dto.title || String(isCompleted),
        },
        true,
        tx,
      );

      return { kind: 'UPDATED' as const, updated, isCompleted, approvalInvalidated, item };
    });

    if (!db && txOutcome.item.checklist.task?.projectId) {
      await this.projectProgress?.recalculateProjectProgress(txOutcome.item.checklist.task.projectId).catch(() => null);
    }

    if (txOutcome.kind === 'PROOF') {
      if (!db && !txOutcome.proofRes.awaitingReview && !txOutcome.proofRes.replayed) {
        await this.checkAndApplyTaskAutoCompletion(txOutcome.item.checklist.taskId, userId);
      }
      return { ...txOutcome.proofRes, approvalInvalidated: txOutcome.approvalInvalidated };
    }
    if (txOutcome.kind === 'AWAITING_APPROVAL') {
      return {
        ...this.normalizeItemShape(txOutcome.updatedPending),
        awaitingApproval: true,
        approvalInvalidated: txOutcome.approvalInvalidated,
      };
    }

    if (!db && txOutcome.isCompleted) {
      await this.checkAndApplyTaskAutoCompletion(txOutcome.item.checklist.taskId, userId);
    }

    return {
      ...this.normalizeItemShape(txOutcome.updated),
      approvalInvalidated: txOutcome.approvalInvalidated,
    };
  }

  private async updateItemInDevStore(
    userId: string,
    found: { task: any; checklist: any; item: any },
    dto: UpdateChecklistItemDto,
  ) {
    const { task, item } = found;
    const hasGovernanceEdit =
      dto.isRequired !== undefined ||
      dto.approvalRequired !== undefined ||
      dto.proofRequired !== undefined ||
      dto.proofType !== undefined ||
      dto.proofTypes !== undefined ||
      dto.proofPrompt !== undefined ||
      (dto.isArchived === true && (item.isRequired !== false || Boolean(item.approvalRequired))) ||
      takesFromOther(item, dto, userId);
    const hasStructureEdit =
      dto.title !== undefined ||
      dto.instructions !== undefined ||
      dto.assignedUserId !== undefined ||
      dto.dueDate !== undefined ||
      dto.sortOrder !== undefined ||
      dto.attachments !== undefined ||
      dto.isArchived !== undefined;

    await this.assertChecklistPermission(
      userId,
      task.workspaceId,
      task.projectId,
      hasGovernanceEdit ? 'configure' : hasStructureEdit ? 'edit' : 'complete',
      { task, item },
    );
    if ((hasGovernanceEdit || hasStructureEdit) && (dto.isCompleted !== undefined || dto.proofSubmission !== undefined)) {
      await this.assertChecklistPermission(userId, task.workspaceId, task.projectId, 'complete', { task, item });
    }

    const policy = await this.getEffectiveChecklistPolicy(task);
    if (dto.approvalRequired === false && policy.checklistRequireApprovalItem) {
      throw new BadRequestException({
        code: 'WORKSPACE_FLOOR_RESTRICTED',
        message: 'Checklist approval is mandatory at the workspace/project level.',
      });
    }
    if (dto.proofRequired === false && policy.checklistRequireProof) {
      throw new BadRequestException({
        code: 'WORKSPACE_FLOOR_RESTRICTED',
        message: 'Checklist proof is mandatory at the workspace/project level.',
      });
    }

    const materialChanged =
      (dto.title !== undefined && dto.title.trim() !== item.title) ||
      (dto.instructions !== undefined && (dto.instructions || null) !== (item.instructions || null)) ||
      (dto.approvalRequired !== undefined && Boolean(dto.approvalRequired) !== Boolean(item.approvalRequired)) ||
      (dto.proofRequired !== undefined && Boolean(dto.proofRequired) !== Boolean(item.proofRequired)) ||
      (dto.proofType !== undefined && (dto.proofType || null) !== (item.proofType || null)) ||
      (dto.proofTypes !== undefined && JSON.stringify(dto.proofTypes) !== (item.proofTypes || null)) ||
      (dto.proofPrompt !== undefined && (dto.proofPrompt || null) !== (item.proofPrompt || null));

    const prevTitle = item.title;
    if (dto.title !== undefined) item.title = dto.title.trim();
    if (dto.instructions !== undefined) item.instructions = dto.instructions;
    if (dto.isRequired !== undefined) item.isRequired = dto.isRequired;
    if (dto.assignedUserId !== undefined) item.assignedUserId = dto.assignedUserId;
    if (dto.dueDate !== undefined) item.dueDate = dto.dueDate ? new Date(dto.dueDate) : null;
    if (dto.sortOrder !== undefined) item.sortOrder = dto.sortOrder;
    if (dto.approvalRequired !== undefined) item.approvalRequired = dto.approvalRequired;
    if (dto.proofRequired !== undefined) item.proofRequired = dto.proofRequired;
    if (dto.proofType !== undefined) item.proofType = dto.proofType;
    if (dto.proofTypes !== undefined) {
      item.proofTypes = dto.proofTypes ? JSON.stringify(dto.proofTypes) : null;
      if (!dto.proofType && dto.proofTypes && dto.proofTypes.length > 0) item.proofType = dto.proofTypes[0];
    }
    if (dto.proofPrompt !== undefined) item.proofPrompt = dto.proofPrompt;
    if (dto.attachments !== undefined) {
      item.attachments = dto.attachments ? JSON.stringify(dto.attachments) : null;
    }
    if (dto.isArchived !== undefined) {
      item.isArchived = dto.isArchived;
      item.archivedAt = dto.isArchived ? new Date() : null;
    }

    const reqApproval = this.isApprovalRequiredForItem(item, policy);
    let approvalInvalidated = false;
    if (item.approvalStatus === 'APPROVED' && (materialChanged || dto.isCompleted === false)) {
      approvalInvalidated = true;
      item.approvalStatus = reqApproval ? 'PENDING' : 'NOT_REQUIRED';
      item.reviewedById = null;
      item.reviewedAt = null;
      item.reviewComment = null;
      item.rejectionReason = null;
      item.isCompleted = false;
      item.completedAt = null;
      await this.recordActivity(task.workspaceId, task.id, userId, 'checklist_item.approval_invalidated', {
        changedField: 'approvalStatus',
        previousValue: 'APPROVED',
        newValue: item.approvalStatus,
      });
    } else if (dto.approvalRequired !== undefined && !item.isCompleted) {
      item.approvalStatus = reqApproval ? 'PENDING' : 'NOT_REQUIRED';
    }

    if (dto.proofSubmission) {
      return this.submitItemProof(userId, item.id, dto.proofSubmission);
    }

    if (dto.isCompleted === true && !item.isCompleted && !approvalInvalidated) {
      const subs = this.devStore!.checklistSubmissions.get(item.id) || [];
      if (this.isProofRequiredForItem(item, policy) && subs.length === 0) {
        this.validateProofSubmissionPayload(item.proofType || 'COMMENT', undefined);
      }
      if (reqApproval && item.approvalStatus !== 'APPROVED') {
        item.isCompleted = false;
        item.completedBy = userId;
        item.approvalStatus = 'SUBMITTED_FOR_REVIEW';
        item.updatedAt = new Date();
        await this.emitChecklistUpdate(task.workspaceId, task.id, userId, 'checklist_item.submitted_for_review');
        return { ...this.normalizeItemShape(item, subs), awaitingApproval: true, approvalInvalidated };
      }
      item.isCompleted = true;
      item.completedAt = new Date();
      item.completedBy = userId;
    } else if (dto.isCompleted === false) {
      item.isCompleted = false;
      item.completedAt = null;
      item.completedBy = null;
    }

    item.updatedAt = new Date();
    await this.updateTaskProgressIfChecklistBased(task.id);
    if (item.isCompleted) {
      await this.checkAndApplyTaskAutoCompletion(task.id, userId);
    }
    await this.emitChecklistUpdate(task.workspaceId, task.id, userId, 'checklist_item.updated', {
      activityType: dto.title && dto.title !== prevTitle ? 'checklist_item.updated' : undefined,
      changedField: dto.title ? 'title' : 'isCompleted',
      previousValue: dto.title ? prevTitle : String(!item.isCompleted),
      newValue: dto.title || String(item.isCompleted),
    });

    return {
      ...this.normalizeItemShape(item, this.devStore!.checklistSubmissions.get(item.id) || []),
      approvalInvalidated,
    };
  }

  /**
   * Lists proof submission revision history for a checklist item.
   */
  async getItemSubmissions(userId: string, itemId: string) {
    const devFound = this.findDevItemById(itemId);
    if (devFound && this.devStore?.isDevModeActive()) {
      await this.assertChecklistPermission(
        userId,
        devFound.task.workspaceId,
        devFound.task.projectId,
        'view',
        { task: devFound.task },
      );
      return this.devStore.checklistSubmissions.get(itemId) || [];
    }

    const item = await this.prisma.checklistItem.findUnique({
      where: { id: itemId },
      include: { checklist: { include: { task: { select: { id: true, workspaceId: true, projectId: true, parentTaskId: true, createdBy: true, ownerId: true, departmentId: true, deletedAt: true } } } } },
    });
    if (!item) {
      throw new NotFoundException({ code: 'CHECKLIST_ITEM_NOT_FOUND', message: 'Checklist item not found.' });
    }
    await this.assertChecklistPermission(
      userId,
      item.checklist.workspaceId,
      item.checklist.task?.projectId,
      'view',
      { task: item.checklist.task },
    );

    const submissions = await (this.prisma as any).checklistItemSubmission.findMany({
      where: { checklistItemId: itemId },
      include: {
        submittedBy: { select: { id: true, displayName: true, avatarUrl: true } },
        reviewedBy: { select: { id: true, displayName: true, avatarUrl: true } },
      },
      orderBy: { version: 'desc' },
    });

    return submissions.map((s: any) => ({
      ...s,
      proofData: this.parseJsonSafe(s.proofData, null),
      attachments: this.parseJsonSafe(s.attachments, []),
    }));
  }

  /**
   * Centralized Checklists Page Queue (workspace-scoped, filterable by review state, project, department, assignee).
   */
  async listReviewQueue(
    userId: string,
    workspaceId: string,
    query?: {
      status?: string;
      projectId?: string;
      departmentId?: string;
      assigneeId?: string;
      search?: string;
    },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId });
    const [policy, readCtx] = await Promise.all([
      this.getEffectiveChecklistPolicy({ workspaceId }),
      resolveTaskReadContext(
        { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
        userId,
        workspaceId,
      ),
    ]);

    if (readCtx.readScope === 'NO_ACCESS' || (query?.projectId && readCtx.accessibleProjectSet && !readCtx.accessibleProjectSet.has(query.projectId))) {
      return {
        showPage: policy.checklistShowPage,
        policy: {
          autoCompleteMode: policy.checklistAutoCompleteTask,
          blockCompletionWhileOpen: policy.checklistBlockCompletionOpen,
          requireApprovalEachItem: policy.checklistRequireApprovalItem,
          requireProof: policy.checklistRequireProof,
          allowedProofTypes: policy.checklistAllowedProofTypes,
          allowSelfApproval: policy.checklistAllowSelfApproval,
        },
        items: [],
      };
    }

    const reach = [userId, ...(readCtx.readScope === 'TEAM' ? readCtx.teamReportUserSet : [])];
    let items: any[] = [];
    let dbOffline = false;
    try {
      const rawItems = await this.prisma.checklistItem.findMany({
        where: {
          isArchived: false,
          checklist: {
            workspaceId,
            task: {
              deletedAt: null,
              isArchived: false,
              ...(query?.projectId ? { projectId: query.projectId } : {}),
              ...(query?.departmentId ? { departmentId: query.departmentId } : {}),
            },
          },
          // Decision of 15 Dec: items of readable tasks, and items assigned to the reader or to their team
          OR: [
            { checklist: { task: { AND: [readableTaskWhere(readCtx, userId)] } } },
            { assignedUserId: { in: reach } },
          ],
          ...(query?.status && query.status !== 'ALL' ? { approvalStatus: query.status } : {}),
          ...(query?.assigneeId ? { assignedUserId: query.assigneeId } : {}),
          ...(query?.search ? { title: { contains: query.search, mode: 'insensitive' } } : {}),
        },
        include: {
          checklist: {
            include: {
              task: {
                select: {
                  id: true,
                  taskKey: true,
                  title: true,
                  priority: true,
                  dueDate: true,
                  projectId: true,
                  parentTaskId: true,
                  createdBy: true,
                  ownerId: true,
                  departmentId: true,
                  deletedAt: true,
                  assignments: { select: { userId: true } },
                  watchers: { select: { userId: true } },
                  departments: { select: { departmentId: true } },
                  parentTask: {
                    select: {
                      id: true,
                      projectId: true,
                      createdBy: true,
                      ownerId: true,
                      departmentId: true,
                      assignments: { select: { userId: true } },
                      watchers: { select: { userId: true } },
                      departments: { select: { departmentId: true } },
                    },
                  },
                  project: { select: { id: true, name: true, color: true } },
                  department: { select: { id: true, name: true, color: true } },
                },
              },
            },
          },
          reviewer: { select: { id: true, displayName: true } },
          submissions: {
            orderBy: { version: 'desc' },
            take: 2,
            include: {
              submittedBy: { select: { id: true, displayName: true, avatarUrl: true } },
            },
          },
        },
        orderBy: [{ updatedAt: 'desc' }],
        take: 400,
      });
      const visible = (task: unknown) =>
        isTaskEligibleForReadScope({
          task,
          userId,
          readScope: readCtx.readScope,
          myDeptSet: readCtx.myDeptSet,
          teamReportUserSet: readCtx.teamReportUserSet,
          accessibleProjectSet: readCtx.accessibleProjectSet,
          inheritedHiddenTaskSet: readCtx.inheritedHiddenTaskSet,
        });
      // The item's current assignee counts as one of the task's people, with every project boundary still applied:
      // a previous assignee no longer finds it this way
      items = rawItems
        .filter((item) => {
          const task = item.checklist?.task;
          if (visible(task)) return true;
          return (
            Boolean(task && item.assignedUserId) &&
            visible({
              ...task,
              assignments: [...(task.assignments || []), { userId: item.assignedUserId }],
            })
          );
        })
        .slice(0, 150);
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        dbOffline = true;
      } else {
        throw err;
      }
    }

    if (dbOffline && this.devStore?.isDevModeActive()) {
      for (const task of this.devStore.tasks.values()) {
        if (task.workspaceId !== workspaceId || task.deletedAt || task.isArchived) continue;
        if (query?.projectId && task.projectId !== query.projectId) continue;
        if (query?.departmentId && task.departmentId !== query.departmentId) continue;
        if (
          !isTaskEligibleForReadScope({
            task: { ...task, watchers: this.devStore.taskWatchers.get(task.id) || [] },
            userId,
            readScope: readCtx.readScope,
            myDeptSet: readCtx.myDeptSet,
            teamReportUserSet: readCtx.teamReportUserSet,
            accessibleProjectSet: readCtx.accessibleProjectSet,
            inheritedHiddenTaskSet: readCtx.inheritedHiddenTaskSet,
          })
        ) {
          continue;
        }
        for (const cl of task.checklists || []) {
          for (const item of cl.items || []) {
            if (item.isArchived) continue;
            if (query?.status && query.status !== 'ALL' && item.approvalStatus !== query.status) continue;
            if (query?.assigneeId && item.assignedUserId !== query.assigneeId) continue;
            if (query?.search && !item.title.toLowerCase().includes(query.search.toLowerCase())) continue;
            items.push({
              ...item,
              checklist: {
                ...cl,
                task: {
                  id: task.id,
                  taskKey: task.taskKey,
                  title: task.title,
                  priority: task.priority,
                  dueDate: task.dueDate,
                  projectId: task.projectId,
                  project: task.project || null,
                  department: task.department || null,
                },
              },
              submissions: this.devStore.checklistSubmissions.get(item.id) || [],
            });
          }
        }
      }
    }

    return {
      showPage: policy.checklistShowPage,
      policy: {
        autoCompleteMode: policy.checklistAutoCompleteTask,
        blockCompletionWhileOpen: policy.checklistBlockCompletionOpen,
        requireApprovalEachItem: policy.checklistRequireApprovalItem,
        requireProof: policy.checklistRequireProof,
        allowedProofTypes: policy.checklistAllowedProofTypes,
        allowSelfApproval: policy.checklistAllowSelfApproval,
      },
      items: items.map((item: any) => ({
        ...this.normalizeItemShape(item),
        submissions: (item.submissions || []).map((s: any) => ({
          ...s,
          proofData: this.parseJsonSafe(s.proofData, null),
          attachments: this.parseJsonSafe(s.attachments, []),
        })),
      })),
    };
  }

  /**
   * Deletes a checklist item permanently (blocks deletion of mandatory/approval items without configure rights).
   */
  async deleteItem(userId: string, itemId: string, db?: any) {
    const devFound = this.findDevItemById(itemId);
    if (devFound && this.devStore?.isDevModeActive()) {
      const { task, checklist, item } = devFound;
      const isProtected = item.isRequired !== false || Boolean(item.approvalRequired);
      await this.assertChecklistPermission(
        userId,
        task.workspaceId,
        task.projectId,
        isProtected ? 'configure' : 'edit',
        { task, item },
      );
      checklist.items = (checklist.items || []).filter((i: any) => i.id !== itemId);
      await this.updateTaskProgressIfChecklistBased(task.id);
      await this.emitChecklistUpdate(task.workspaceId, task.id, userId, 'checklist_item.deleted', {
        activityType: 'checklist_item.deleted',
        changedField: 'checklistItems',
        previousValue: item.title,
      });
      return { success: true, message: 'Checklist item deleted.' };
    }

    const client = db || this.prisma;
    const item = await client.checklistItem.findUnique({
      where: { id: itemId },
      include: {
        checklist: { include: { task: { select: { id: true, workspaceId: true, projectId: true, parentTaskId: true, createdBy: true, ownerId: true, departmentId: true, deletedAt: true, isArchived: true } } } },
      },
    });

    if (!item) {
      throw new NotFoundException({ code: 'CHECKLIST_ITEM_NOT_FOUND', message: 'Checklist item not found.' });
    }

    const isProtected = (item as any).isRequired !== false || Boolean(item.approvalRequired);
    await this.assertChecklistPermission(
      userId,
      item.checklist.workspaceId,
      item.checklist.task?.projectId,
      isProtected ? 'configure' : 'edit',
      { task: item.checklist.task, item },
    );

    await this.runChecklistTx(db, async (tx) => {
      await this.lockItem(tx, itemId);
      await tx.checklistItem.delete({ where: { id: itemId } });
      await this.updateTaskProgressIfChecklistBased(item.checklist.taskId, tx);
      await this.emitChecklistUpdate(
        item.checklist.workspaceId,
        item.checklist.taskId,
        userId,
        'checklist_item.deleted',
        {
          activityType: 'checklist_item.deleted',
          changedField: 'checklistItems',
          previousValue: item.title,
        },
        true,
        tx,
      );
    });

    if (!db && item.checklist.task?.projectId) {
      await this.projectProgress?.recalculateProjectProgress(item.checklist.task.projectId).catch(() => null);
    }

    return { success: true, message: 'Checklist item deleted.' };
  }
}
