/**
 * Turning ideas into tasks, now or on a schedule.
 *
 * Duplicate protection has two layers: a conditional "claim" update so only one conversion of an idea runs
 * at a time, and the task engine's unique idempotency key (`idea-convert:<ideaId>`), so a retry after a
 * crash links the task that was already created instead of making another.
 */
import {
  BadRequestException,
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { CreateUnifiedTaskDto } from '../../tasks/dto/task.dto';
import { TaskUnifiedService } from '../../tasks/services/task-unified.service';
import { TasksService } from '../../tasks/services/tasks.service';
import { ConversionSettingsDto } from '../dto/idea.dto';
import {
  CONVERSION_RETRY_DELAYS_MS,
  IDEA_ATTACHMENT_ENTITY,
  MAX_CONVERSION_ATTEMPTS,
  REMINDER_LEAD_MS,
  STALE_CLAIM_MS,
} from '../ideas.constants';
import { approvalSatisfied, IdeaActor, ideaCapabilities } from '../idea-rules';
import { IdeaCoreService, parseTags } from './idea-core.service';

@Injectable()
export class IdeaConversionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(IdeaConversionService.name);
  private timer?: ReturnType<typeof setInterval>;
  private running = false;

  constructor(
    private readonly core: IdeaCoreService,
    private readonly unified: TaskUnifiedService,
    private readonly tasks: TasksService,
    @Optional() private readonly storage?: PlatformStorageService,
  ) {}

  onModuleInit() {
    this.timer = setInterval(() => {
      this.runDueConversions().catch((err) =>
        this.logger.warn(`Idea conversion tick failed: ${err?.message}`),
      );
    }, 60_000);
    this.timer.unref?.();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private get prisma() {
    return this.core.prisma;
  }

  /** Task fields derived from the idea; anything the person chose explicitly wins. */
  buildTask(idea: any, overrides?: Partial<CreateUnifiedTaskDto> | null): CreateUnifiedTaskDto {
    const task: any = {
      title: idea.title,
      description: idea.description || undefined,
      descriptionFormat: 'MARKDOWN',
      priority: idea.priority,
      projectId: idea.projectId || undefined,
      departmentId: idea.departmentId || undefined,
      assigneeIds: idea.assigneeId ? [idea.assigneeId] : [],
      assignToDepartmentMembers: Boolean(idea.assignDepartmentMembers && idea.departmentId),
      inlineTags: parseTags(idea.tags).map((name) => ({ name })),
      ...(overrides || {}),
    };
    return task;
  }

  async prefill(userId: string, workspaceId: string, ideaId: string) {
    const { idea, can } = await this.core.context(userId, workspaceId, ideaId);
    this.core.require(can.promote || can.schedule, 'You cannot turn this idea into a task.');
    const attachments = await this.attachments(workspaceId, ideaId);
    return {
      task: this.buildTask(
        idea,
        idea.conversionOptions ? JSON.parse(idea.conversionOptions) : null,
      ),
      attachments: attachments.map((a) => ({
        id: a.id,
        originalFileName: a.originalFileName,
        sizeBytes: a.sizeBytes,
      })),
      requiresShareConfirmation: idea.visibility === 'PRIVATE',
      approvalSatisfied: approvalSatisfied(idea),
    };
  }

  async convert(
    userId: string,
    workspaceId: string,
    ideaId: string,
    task: CreateUnifiedTaskDto,
    confirmShare?: boolean,
  ) {
    const { idea, can } = await this.core.context(userId, workspaceId, ideaId);
    if (idea.linkedTaskId) {
      throw new ConflictException({
        code: 'IDEA_ALREADY_CONVERTED',
        message: 'This idea is already a task.',
        taskId: idea.linkedTaskId,
      });
    }
    this.core.require(can.promote, 'You cannot turn this idea into a task.');
    this.assertConvertible(idea, confirmShare);
    return this.execute(userId, idea, this.buildTask(idea, task), idea.conversionState);
  }

  /**
   * Links tasks the person has just created from this idea with the AI Task Creator (which created them through
   * the normal task engine after the person confirmed the drafts). The same rules as a manual conversion apply:
   * the person may promote the idea, approval is satisfied, and a private idea needs an explicit share
   * confirmation. Only the person's own tasks created in the last day can be linked.
   */
  async linkCreatedTasks(
    userId: string,
    workspaceId: string,
    ideaId: string,
    taskIds: string[],
    confirmShare?: boolean,
  ) {
    const { idea, can } = await this.core.context(userId, workspaceId, ideaId);
    if (idea.linkedTaskId) {
      throw new ConflictException({
        code: 'IDEA_ALREADY_CONVERTED',
        message: 'This idea is already a task.',
        taskId: idea.linkedTaskId,
      });
    }
    this.core.require(can.promote, 'You cannot turn this idea into a task.');
    this.assertConvertible(idea, confirmShare);
    const ids = [...new Set(taskIds)];
    const tasks = await this.prisma.task.findMany({
      where: {
        id: { in: ids },
        workspaceId,
        deletedAt: null,
        createdBy: userId,
        createdAt: { gte: new Date(Date.now() - 24 * 3_600_000) },
      },
      select: { id: true },
      orderBy: { createdAt: 'asc' },
    });
    if (!ids.length || tasks.length !== ids.length) {
      throw new ConflictException({
        code: 'IDEA_TASKS_NOT_LINKABLE',
        message: 'Only tasks you created from this idea in the last day can be linked to it.',
      });
    }
    const stale = new Date(Date.now() - STALE_CLAIM_MS);
    const claim = await this.prisma.workspaceIdea.updateMany({
      where: {
        id: idea.id,
        linkedTaskId: null,
        archivedAt: null,
        deletedAt: null,
        OR: [{ conversionState: { not: 'PROCESSING' } }, { conversionClaimedAt: { lt: stale } }],
      },
      data: { conversionState: 'PROCESSING', conversionClaimedAt: new Date(), conversionOwnerId: userId },
    });
    if (claim.count !== 1) {
      throw new ConflictException({
        code: 'CONVERSION_IN_PROGRESS',
        message: 'This idea is already being converted.',
      });
    }
    // The first task created is the idea's primary task; every task is named in the idea's history
    const order = new Map(tasks.map((t, i) => [t.id, i]));
    const sorted = [...ids].sort((a, b) => order.get(a)! - order.get(b)!);
    return {
      ...(await this.finish(userId, idea, sorted[0], { taskId: sorted[0], taskIds: sorted, viaAi: true })),
      taskIds: sorted,
    };
  }

  private assertConvertible(idea: any, confirmShare?: boolean) {
    if (idea.archivedAt) {
      throw new ConflictException({
        code: 'IDEA_ARCHIVED',
        message: 'Restore the idea before converting it.',
      });
    }
    if (!approvalSatisfied(idea)) {
      throw new ConflictException({
        code: 'APPROVAL_REQUIRED',
        message: 'This idea needs approval before it can become a task.',
      });
    }
    if (idea.visibility === 'PRIVATE' && !confirmShare) {
      throw new ConflictException({
        code: 'CONFIRM_SHARE_REQUIRED',
        message:
          'This is a private idea. Confirm that its details may be shared through the new task.',
      });
    }
  }

  /** Claim, create through the normal task engine, then link. */
  private async execute(
    userId: string,
    idea: any,
    task: CreateUnifiedTaskDto,
    previousState: string,
  ) {
    const stale = new Date(Date.now() - STALE_CLAIM_MS);
    const claim = await this.prisma.workspaceIdea.updateMany({
      where: {
        id: idea.id,
        linkedTaskId: null,
        archivedAt: null,
        deletedAt: null,
        OR: [{ conversionState: { not: 'PROCESSING' } }, { conversionClaimedAt: { lt: stale } }],
      },
      data: {
        conversionState: 'PROCESSING',
        conversionClaimedAt: new Date(),
        conversionOwnerId: userId,
        conversionOptions: JSON.stringify(task),
      },
    });
    if (claim.count !== 1) {
      throw new ConflictException({
        code: 'CONVERSION_IN_PROGRESS',
        message: 'This idea is already being converted.',
      });
    }

    let taskId: string;
    try {
      const result: any = await this.unified.createUnifiedTasks(userId, idea.workspaceId, {
        ...task,
        assignmentMode: 'COLLABORATIVE',
        draftId: undefined,
        idempotencyKey: `idea-convert:${idea.id}`,
        sourceModule: 'IDEAS',
        sourceRecordId: idea.id,
      } as CreateUnifiedTaskDto);
      taskId = result.primaryTask?.id;
      if (!taskId) throw new Error('Task creation returned no task.');
    } catch (err) {
      // Release the claim so the person (or the scheduler's own handling) can act on it
      await this.prisma.workspaceIdea.updateMany({
        where: { id: idea.id, conversionState: 'PROCESSING', linkedTaskId: null },
        data: {
          conversionState: previousState === 'PROCESSING' ? 'FAILED' : previousState,
          conversionClaimedAt: null,
        },
      });
      throw err;
    }

    return this.finish(userId, idea, taskId, { taskId });
  }

  /** Links a created task, moves the idea to Converted, copies files and tells the people following it. */
  private async finish(userId: string, idea: any, taskId: string, detail: Record<string, unknown>) {
    const stages = await this.core.ensureStages(idea.workspaceId);
    await this.prisma.workspaceIdea.update({
      where: { id: idea.id },
      data: {
        linkedTaskId: taskId,
        stageId: stages.find((s) => s.kind === 'CONVERTED')!.id,
        status: 'CONVERTED',
        conversionState: 'SUCCEEDED',
        conversionError: null,
        conversionNextAttemptAt: null,
        conversionClaimedAt: null,
        convertedAt: new Date(),
        convertedById: userId,
      },
    });

    const skippedAttachments = await this.copyAttachments(
      userId,
      idea.workspaceId,
      idea.id,
      taskId,
    );
    await this.core.touch(idea, userId, 'CONVERTED', { ...detail, skippedAttachments });
    await this.core.notify(
      idea.id,
      [idea.authorId, idea.assigneeId, ...(await this.core.followerIds(idea.id))],
      userId,
      {
        type: 'IDEA_CONVERTED',
        title: 'Idea converted to a task',
        body: idea.title,
        dedupe: 'converted',
      },
    );
    return { ideaId: idea.id, taskId, skippedAttachments };
  }

  private attachments(workspaceId: string, ideaId: string) {
    return this.prisma.storedFileAsset.findMany({
      where: { workspaceId, entityType: IDEA_ATTACHMENT_ENTITY, entityId: ideaId, deletedAt: null },
      orderBy: { createdAt: 'asc' },
    });
  }

  /** Files are copied so that removing one from the task never removes it from the idea. */
  private async copyAttachments(
    userId: string,
    workspaceId: string,
    ideaId: string,
    taskId: string,
  ): Promise<string[]> {
    if (!this.storage) return [];
    const skipped: string[] = [];
    for (const asset of await this.attachments(workspaceId, ideaId)) {
      try {
        const buffer = await this.storage.downloadObject(asset);
        await this.tasks.uploadTaskAttachmentBinary(userId, taskId, {
          originalname: asset.originalFileName,
          mimetype: asset.mimeType,
          size: buffer.byteLength,
          buffer,
        });
      } catch (err: any) {
        this.logger.warn(`Could not copy idea attachment ${asset.id}: ${err?.message}`);
        skipped.push(asset.originalFileName);
      }
    }
    return skipped;
  }

  // ----- Scheduling -----

  /** Validates settings and returns the columns to write. Throws before anything is changed. */
  planSchedule(actor: IdeaActor, idea: any, dto: ConversionSettingsDto) {
    const cleared = {
      conversionScheduledAt: null as Date | null,
      conversionAfterDays: null as number | null,
      conversionAttempts: 0,
      conversionError: null as string | null,
      conversionNextAttemptAt: null,
      conversionClaimedAt: null,
      conversionReminderSentAt: null,
    };
    if (dto.mode === 'MANUAL') {
      return {
        ...cleared,
        conversionMode: 'MANUAL',
        conversionState:
          idea.conversionState && idea.conversionState !== 'NONE' ? 'CANCELLED' : 'NONE',
        conversionOwnerId: null,
        conversionOptions: null,
      };
    }
    this.core.require(
      ideaCapabilities(actor, idea).schedule,
      'You cannot schedule a conversion for this idea.',
    );
    if (idea.visibility === 'PRIVATE' && !dto.confirmShare) {
      throw new ConflictException({
        code: 'CONFIRM_SHARE_REQUIRED',
        message:
          'This is a private idea. Confirm that its details may be shared through the new task.',
      });
    }
    let at: Date | null = null;
    if (dto.mode === 'AFTER_DAYS') {
      if (!dto.afterDays)
        throw new BadRequestException({
          code: 'AFTER_DAYS_REQUIRED',
          message: 'Choose the number of days.',
        });
      at = new Date(Date.now() + dto.afterDays * 86_400_000);
    }
    if (dto.mode === 'AT_DATETIME') {
      at = dto.at ? new Date(dto.at) : null;
      if (!at || at.getTime() <= Date.now()) {
        throw new BadRequestException({
          code: 'SCHEDULE_IN_PAST',
          message: 'Choose a date and time in the future.',
        });
      }
    }
    const waiting = dto.mode === 'AFTER_APPROVAL' && idea.reviewStatus !== 'APPROVED';
    if (dto.mode === 'AFTER_APPROVAL' && !waiting) at = new Date();
    return {
      ...cleared,
      conversionMode: dto.mode,
      conversionAfterDays: dto.mode === 'AFTER_DAYS' ? dto.afterDays! : null,
      conversionScheduledAt: at,
      conversionState: waiting ? 'WAITING_APPROVAL' : 'SCHEDULED',
      conversionOwnerId: actor.userId,
      conversionOptions: dto.task ? JSON.stringify(dto.task) : null,
      // Converting "after approval" only means something if approval is required
      ...(dto.mode === 'AFTER_APPROVAL' ? { requiresApproval: true } : {}),
    };
  }

  async schedule(userId: string, workspaceId: string, ideaId: string, dto: ConversionSettingsDto) {
    const { actor, idea, can } = await this.core.context(userId, workspaceId, ideaId);
    this.core.require(can.schedule, 'You cannot schedule a conversion for this idea.');
    if (idea.conversionState === 'PROCESSING') {
      throw new ConflictException({
        code: 'CONVERSION_IN_PROGRESS',
        message: 'This idea is being converted right now.',
      });
    }
    const data = this.planSchedule(actor, idea, dto);
    const written = await this.prisma.workspaceIdea.updateMany({
      where: { id: idea.id, linkedTaskId: null, conversionState: idea.conversionState },
      data,
    });
    if (written.count !== 1) {
      throw new ConflictException({
        code: 'IDEA_CHANGED',
        message: 'The idea changed. Reload and try again.',
      });
    }
    await this.core.touch(
      idea,
      userId,
      dto.mode === 'MANUAL' ? 'CONVERSION_CANCELLED' : 'CONVERSION_SCHEDULED',
      {
        mode: dto.mode,
        at: data.conversionScheduledAt,
      },
    );
    return { state: data.conversionState, scheduledAt: data.conversionScheduledAt };
  }

  cancel(userId: string, workspaceId: string, ideaId: string) {
    return this.schedule(userId, workspaceId, ideaId, { mode: 'MANUAL' });
  }

  async retry(userId: string, workspaceId: string, ideaId: string) {
    const { idea, can } = await this.core.context(userId, workspaceId, ideaId);
    this.core.require(can.schedule, 'You cannot retry this conversion.');
    if (!['BLOCKED', 'FAILED'].includes(idea.conversionState)) {
      throw new ConflictException({
        code: 'NOTHING_TO_RETRY',
        message: 'There is no blocked or failed conversion.',
      });
    }
    await this.prisma.workspaceIdea.update({
      where: { id: idea.id },
      data: {
        conversionState: 'SCHEDULED',
        conversionScheduledAt: new Date(),
        conversionAttempts: 0,
        conversionError: null,
        conversionNextAttemptAt: null,
      },
    });
    await this.core.touch(idea, userId, 'CONVERSION_RETRIED');
    await this.runOne(idea.id);
    const after = await this.prisma.workspaceIdea.findUnique({ where: { id: idea.id } });
    return {
      state: after!.conversionState,
      error: after!.conversionError,
      taskId: after!.linkedTaskId,
    };
  }

  /** Called after a reviewer approves. */
  async onApproved(ideaId: string) {
    const released = await this.prisma.workspaceIdea.updateMany({
      where: {
        id: ideaId,
        linkedTaskId: null,
        OR: [
          { conversionState: 'WAITING_APPROVAL' },
          { conversionState: 'BLOCKED', conversionError: { startsWith: 'APPROVAL_REQUIRED' } },
        ],
      },
      data: {
        conversionState: 'SCHEDULED',
        conversionScheduledAt: new Date(),
        conversionError: null,
      },
    });
    if (released.count) await this.runOne(ideaId);
  }

  async runDueConversions(now = new Date()) {
    if (this.running) return;
    this.running = true;
    try {
      await this.sendReminders(now);
      const due = await this.prisma.workspaceIdea.findMany({
        where: this.dueWhere(now),
        select: { id: true },
        orderBy: { conversionScheduledAt: 'asc' },
        take: 25,
      });
      for (const { id } of due) await this.runOne(id, now);
    } finally {
      this.running = false;
    }
  }

  private dueWhere(now: Date) {
    return {
      deletedAt: null,
      archivedAt: null,
      linkedTaskId: null,
      OR: [
        { conversionState: 'SCHEDULED', conversionScheduledAt: { lte: now } },
        {
          conversionState: 'FAILED',
          conversionAttempts: { lt: MAX_CONVERSION_ATTEMPTS },
          conversionNextAttemptAt: { lte: now },
        },
        {
          conversionState: 'PROCESSING',
          conversionClaimedAt: { lt: new Date(now.getTime() - STALE_CLAIM_MS) },
        },
      ],
    };
  }

  /** Runs one due conversion as the person who scheduled it, re-checking their rights at this moment. */
  async runOne(ideaId: string, now = new Date()) {
    const idea = await this.prisma.workspaceIdea.findFirst({
      where: { AND: [this.dueWhere(now), { id: ideaId }] },
      include: { sharedDepartments: { select: { departmentId: true } } },
    });
    if (!idea) return;
    const ownerId = idea.conversionOwnerId || idea.authorId;
    const attempt = idea.conversionAttempts + 1;
    // Counting the attempt first also stops a second worker that read the same row
    const counted = await this.prisma.workspaceIdea.updateMany({
      where: {
        id: idea.id,
        conversionState: idea.conversionState,
        conversionAttempts: idea.conversionAttempts,
      },
      data: { conversionAttempts: attempt },
    });
    if (counted.count !== 1) return;

    try {
      const actor = await this.core.actor(ownerId, idea.workspaceId);
      await this.core.load(actor, idea.id);
      await this.core.authz.assertPermission(ownerId, PermissionKey.TASK_CREATE, {
        workspaceId: idea.workspaceId,
      });
      if (!ideaCapabilities(actor, idea).schedule) {
        throw new ConflictException({
          code: 'CONVERTER_NOT_ALLOWED',
          message: 'The person who scheduled this no longer has permission to convert it.',
        });
      }
      // The private-idea confirmation was given when the conversion was scheduled
      this.assertConvertible(idea, true);
      const options = idea.conversionOptions ? JSON.parse(idea.conversionOptions) : null;
      await this.execute(ownerId, idea, this.buildTask(idea, options), idea.conversionState);
    } catch (err: any) {
      await this.recordFailure(idea, ownerId, attempt, err);
    }
  }

  private async recordFailure(idea: any, ownerId: string, attempt: number, err: any) {
    const refusal: any = err instanceof HttpException ? err.getResponse() : null;
    if (refusal?.code === 'CONVERSION_IN_PROGRESS') return;
    // A rule or permission refusal will not fix itself; anything else is worth another try
    const blocked = err instanceof HttpException && err.getStatus() < 500;
    const code = refusal?.code || (blocked ? 'CONVERSION_BLOCKED' : 'CONVERSION_FAILED');
    const message = blocked
      ? String(refusal?.message || err.message)
      : 'An unexpected error stopped the conversion.';
    const delay = CONVERSION_RETRY_DELAYS_MS[attempt - 1];
    const willRetry = !blocked && attempt < MAX_CONVERSION_ATTEMPTS;
    if (!blocked)
      this.logger.error(
        `Conversion of idea ${idea.id} failed (attempt ${attempt}): ${err?.message}`,
      );
    const written = await this.prisma.workspaceIdea.updateMany({
      where: { id: idea.id, linkedTaskId: null },
      data: {
        conversionState: blocked ? 'BLOCKED' : 'FAILED',
        conversionError: `${code}: ${message}`.slice(0, 500),
        conversionNextAttemptAt: willRetry ? new Date(Date.now() + delay) : null,
        conversionClaimedAt: null,
      },
    });
    if (!written.count) return;
    await this.core.touch(idea, null, blocked ? 'CONVERSION_BLOCKED' : 'CONVERSION_FAILED', {
      code,
      attempt,
    });
    if (!willRetry) {
      await this.core.notify(idea.id, [ownerId, idea.authorId], null, {
        type: 'IDEA_CONVERSION_FAILED',
        title: blocked ? 'Idea conversion blocked' : 'Idea conversion failed',
        body: `${idea.title}: ${message}`,
        dedupe: `failed:${idea.conversionScheduledAt?.getTime() || 0}:${attempt}`,
      });
    }
  }

  private async sendReminders(now: Date) {
    const soon = await this.prisma.workspaceIdea.findMany({
      where: {
        deletedAt: null,
        archivedAt: null,
        linkedTaskId: null,
        conversionState: 'SCHEDULED',
        conversionReminderSentAt: null,
        conversionScheduledAt: { gt: now, lte: new Date(now.getTime() + REMINDER_LEAD_MS) },
      },
      take: 50,
    });
    for (const idea of soon) {
      const marked = await this.prisma.workspaceIdea.updateMany({
        where: { id: idea.id, conversionReminderSentAt: null },
        data: { conversionReminderSentAt: now },
      });
      if (!marked.count) continue;
      await this.core.notify(idea.id, [idea.conversionOwnerId, idea.authorId], null, {
        type: 'IDEA_CONVERSION_REMINDER',
        title: 'Idea becomes a task soon',
        body: idea.title,
        dedupe: `reminder:${idea.conversionScheduledAt!.getTime()}`,
      });
    }
  }
}
