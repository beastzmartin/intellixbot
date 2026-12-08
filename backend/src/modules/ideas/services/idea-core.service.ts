/** Shared plumbing for the idea services: access, loading, card shaping, activity, notifications. */
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../events/services/outbox.service';
import { NotificationsService } from '../../notifications/services/notifications.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { DEFAULT_IDEA_STAGES, IdeaStageKind, STATUS_BY_STAGE_KIND } from '../ideas.constants';
import { IdeaActor, canReviewIdea, ideaCapabilities } from '../idea-rules';
import { canViewIdea, ideaVisibilityWhere, loadIdeaViewer } from '../idea-visibility';

export const IDEA_INCLUDE = {
  sharedDepartments: { select: { departmentId: true } },
} as const;

export function parseTags(raw?: string | null): string[] {
  if (!raw) return [];
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) ? value.map(String) : [];
  } catch {
    return [];
  }
}

const USER_SELECT = { id: true, displayName: true, avatarUrl: true } as const;

@Injectable()
export class IdeaCoreService {
  private readonly logger = new Logger(IdeaCoreService.name);

  constructor(
    readonly prisma: PrismaService,
    readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly outbox: OutboxService,
    private readonly notifications: NotificationsService,
    @Optional() private readonly notificationEngine?: NotificationEngineService,
  ) {}

  /** Asserts idea.read and resolves everything the rules need about this person. */
  async actor(userId: string, workspaceId: string): Promise<IdeaActor> {
    await this.authz.assertPermission(userId, PermissionKey.IDEA_READ, { workspaceId });
    const viewer = await loadIdeaViewer(this.prisma, userId, workspaceId);
    // One effective-permission lookup: role, overrides, team access, module switches, plan and sign-in policy
    const granted = new Set<string>(
      await this.authz.getUserEffectivePermissions(userId, { workspaceId }),
    );
    const [
      create,
      manage,
      share,
      collaborate,
      suggest,
      review,
      promote,
      schedule,
      manageStages,
      createTask,
    ] = [
      PermissionKey.IDEA_CREATE,
      PermissionKey.IDEA_MANAGE,
      PermissionKey.IDEA_SHARE,
      PermissionKey.IDEA_COLLABORATE,
      PermissionKey.IDEA_SUGGEST,
      PermissionKey.IDEA_REVIEW,
      PermissionKey.IDEA_PROMOTE,
      PermissionKey.IDEA_SCHEDULE,
      PermissionKey.IDEA_STAGES_MANAGE,
      PermissionKey.TASK_CREATE,
    ].map((key) => granted.has(key));
    return {
      ...viewer,
      permissions: {
        create,
        manage,
        share,
        collaborate,
        suggest,
        review,
        promote,
        schedule,
        manageStages,
        createTask,
      },
    };
  }

  /** Loads an idea the actor may see. Hidden and missing ideas are indistinguishable. */
  async load(actor: IdeaActor, ideaId: string) {
    const idea = await this.prisma.workspaceIdea.findFirst({
      where: { AND: [ideaVisibilityWhere(actor), { id: ideaId }] },
      include: IDEA_INCLUDE,
    });
    if (!idea) throw new NotFoundException({ code: 'IDEA_NOT_FOUND', message: 'Idea not found.' });
    return idea;
  }

  async context(userId: string, workspaceId: string, ideaId: string) {
    const actor = await this.actor(userId, workspaceId);
    const idea = await this.load(actor, ideaId);
    return { actor, idea, can: ideaCapabilities(actor, idea) };
  }

  require(allowed: boolean, message = 'You are not allowed to do that with this idea.') {
    if (!allowed) throw new ForbiddenException({ code: 'IDEA_ACTION_DENIED', message });
  }

  /** Built-in columns are created the first time a workspace opens Ideas; older ideas are placed in them. */
  async ensureStages(workspaceId: string) {
    const read = () =>
      this.prisma.ideaStage.findMany({ where: { workspaceId }, orderBy: { position: 'asc' } });
    let stages = await read();
    if (DEFAULT_IDEA_STAGES.some((d) => !stages.some((s) => s.key === d.kind))) {
      await this.prisma.ideaStage.createMany({
        data: DEFAULT_IDEA_STAGES.map((d, i) => ({
          workspaceId,
          ...d,
          key: d.kind,
          position: (i + 1) * 1024,
        })),
        skipDuplicates: true,
      });
      stages = await read();
    }
    const unplaced = await this.prisma.workspaceIdea.count({
      where: { workspaceId, stageId: null, deletedAt: null },
    });
    if (unplaced > 0) {
      const byKind = (kind: string) => stages.find((s) => s.kind === kind)!.id;
      const moves: Array<[Record<string, unknown>, string]> = [
        [{ linkedTaskId: { not: null } }, byKind('CONVERTED')],
        [{ status: 'PLANNED' }, byKind('PLANNED')],
        [{ status: 'EXPLORING' }, byKind('DISCUSSION')],
        [{}, byKind('CAPTURED')],
      ];
      for (const [where, stageId] of moves) {
        await this.prisma.workspaceIdea.updateMany({
          where: { workspaceId, stageId: null, ...where },
          data: { stageId },
        });
      }
    }
    return stages;
  }

  statusFor(kind: string): string {
    return STATUS_BY_STAGE_KIND[kind as IdeaStageKind] || 'EXPLORING';
  }

  /** Shapes many ideas for cards and lists with a fixed number of queries. */
  async present(actor: IdeaActor, rows: any[]) {
    if (!rows.length) return [];
    const ids = rows.map((r) => r.id);
    const unique = (values: unknown[]) => [...new Set(values.filter(Boolean) as string[])];
    const userIds = unique(rows.flatMap((r) => [r.authorId, r.assigneeId, r.reviewerId]));
    const departmentIds = unique(
      rows.flatMap((r) => [
        r.departmentId,
        ...(r.sharedDepartments || []).map((d: any) => d.departmentId),
      ]),
    );
    const taskIds = unique(rows.map((r) => r.linkedTaskId));
    const projectIds = unique(rows.map((r) => r.projectId));
    const [users, departments, tasks, projects, votes, follows] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: userIds } }, select: USER_SELECT }),
      this.prisma.department.findMany({
        where: { id: { in: departmentIds }, workspaceId: actor.workspaceId },
        select: { id: true, name: true, color: true },
      }),
      this.prisma.task.findMany({
        where: { id: { in: taskIds }, workspaceId: actor.workspaceId },
        select: {
          id: true,
          taskKey: true,
          progress: true,
          completedAt: true,
          deletedAt: true,
          status: { select: { name: true, color: true } },
        },
      }),
      this.prisma.project.findMany({
        where: { id: { in: projectIds }, workspaceId: actor.workspaceId },
        select: { id: true, name: true, color: true },
      }),
      this.prisma.ideaVote.findMany({
        where: { userId: actor.userId, ideaId: { in: ids } },
        select: { ideaId: true },
      }),
      this.prisma.ideaFollower.findMany({
        where: { userId: actor.userId, ideaId: { in: ids } },
        select: { ideaId: true },
      }),
    ]);
    const user = new Map(users.map((u) => [u.id, u]));
    const department = new Map(departments.map((d) => [d.id, d]));
    const task = new Map(tasks.map((t) => [t.id, t]));
    const project = new Map(projects.map((p) => [p.id, p]));
    const voted = new Set(votes.map((v) => v.ideaId));
    const followed = new Set(follows.map((f) => f.ideaId));

    return rows.map((r) => {
      const linked = r.linkedTaskId ? task.get(r.linkedTaskId) : null;
      // Internal columns stay on the server
      const { tags, ...rest } = { ...r, conversionOptions: undefined, deletedAt: undefined };
      return {
        ...rest,
        // Raw start of the description; clients strip the Markdown markers
        excerpt: String(r.description || '')
          .trim()
          .slice(0, 220),
        tags: parseTags(tags),
        author: user.get(r.authorId) || null,
        assignee: r.assigneeId ? user.get(r.assigneeId) || null : null,
        reviewer: r.reviewerId ? user.get(r.reviewerId) || null : null,
        department: r.departmentId ? department.get(r.departmentId) || null : null,
        sharedDepartments: (r.sharedDepartments || [])
          .map((d: any) => department.get(d.departmentId))
          .filter(Boolean),
        project: r.projectId ? project.get(r.projectId) || null : null,
        // Status and progress only: opening the task goes through task authorisation
        linkedTask: linked
          ? {
              id: linked.id,
              taskKey: linked.taskKey,
              progress: linked.completedAt ? 100 : linked.progress,
              statusName: linked.deletedAt ? 'Deleted' : linked.status?.name || null,
              statusColor: linked.status?.color || null,
              completed: Boolean(linked.completedAt),
              removed: Boolean(linked.deletedAt),
            }
          : null,
        voted: voted.has(r.id),
        following: followed.has(r.id),
        capabilities: ideaCapabilities(actor, r),
      };
    });
  }

  async follow(ideaId: string, userIds: Array<string | null | undefined>) {
    const data = [...new Set(userIds.filter(Boolean) as string[])].map((userId) => ({
      ideaId,
      userId,
    }));
    if (data.length) await this.prisma.ideaFollower.createMany({ data, skipDuplicates: true });
  }

  /** Records the timeline entry and audit event, and tells open clients to refresh. */
  async touch(
    idea: { id: string; workspaceId: string; visibility: string; authorId: string },
    actorId: string | null,
    action: string,
    detail?: Record<string, unknown>,
  ) {
    await this.prisma.ideaActivity.create({
      data: { ideaId: idea.id, actorId, action, detail: detail ? JSON.stringify(detail) : null },
    });
    await this.prisma.workspaceIdea.update({
      where: { id: idea.id },
      data: { lastActivityAt: new Date() },
    });
    // Audit records never carry idea text, so administrators cannot read private ideas through them
    await this.audit.logEvent({
      userId: actorId || undefined,
      workspaceId: idea.workspaceId,
      action: `idea.${action.toLowerCase()}`,
      resourceType: 'idea',
      resourceId: idea.id,
    });
    await this.publish(idea, action);
  }

  /** Realtime is an invalidation signal only: clients refetch through the authorised API. */
  async publish(idea: { id: string; workspaceId: string; visibility: string; authorId: string }, action?: string) {
    await this.outbox.recordEvent({
      eventType: 'idea.changed',
      workspaceId: idea.workspaceId,
      resourceType: 'idea',
      resourceId: idea.id,
      resourceVersion: 1,
      data:
        idea.visibility === 'PRIVATE'
          ? { visibility: 'PRIVATE', recipientUserId: idea.authorId }
          : { ideaId: idea.id, ...(action ? { action } : {}) },
    });
  }

  /** Sends in-app notifications, only to active members who can currently see the idea. */
  async notify(
    ideaId: string,
    recipients: Array<string | null | undefined>,
    actorId: string | null,
    message: { type: string; title: string; body: string; dedupe?: string },
  ) {
    const idea = await this.prisma.workspaceIdea.findUnique({
      where: { id: ideaId },
      include: IDEA_INCLUDE,
    });
    if (!idea || idea.deletedAt) return;
    for (const recipient of new Set(recipients.filter(Boolean) as string[])) {
      if (recipient === actorId) continue;
      try {
        const readable = await this.authz.can(recipient, PermissionKey.IDEA_READ, {
          workspaceId: idea.workspaceId,
        });
        if (
          !readable ||
          !canViewIdea(await loadIdeaViewer(this.prisma, recipient, idea.workspaceId), idea)
        )
          continue;
        if (this.notificationEngine) {
          const eventKey =
            message.type === 'IDEA_CONVERTED'
              ? 'idea.converted_to_task'
              : message.type === 'IDEA_APPROVED'
                ? 'idea.approved'
                : message.type === 'IDEA_REJECTED'
                  ? 'idea.rejected'
                  : message.type === 'IDEA_COMMENT'
                    ? 'idea.comment.added'
                    : message.type === 'IDEA_MENTION'
                      ? 'idea.user.mentioned'
                      : message.type === 'IDEA_CONVERSION_REMINDER' ||
                          message.type === 'IDEA_CONVERSION_FAILED' ||
                          message.type === 'IDEA_SUBMITTED' ||
                          message.type === 'IDEA_CHANGES_REQUESTED'
                        ? 'idea.status.changed'
                        : 'idea.shared';
          await this.notificationEngine.dispatch({
            eventKey,
            workspaceId: idea.workspaceId,
            actorId,
            recipientUserIds: [recipient],
            resourceType: 'IDEA',
            resourceId: idea.id,
            occurrenceKey: message.dedupe || `${message.type}:${Date.now()}`,
            variables: {
              idea_title: idea.title,
              idea_summary: message.body.slice(0, 240),
              comment_preview: message.body.slice(0, 240),
              idea_status: message.title,
              task_title: idea.title,
            },
            metadata: {
              overrideRecipientTypes: ['TARGET_USER'],
              legacyType: message.type,
            },
          });
        } else {
          await this.notifications.createNotification({
            recipientUserId: recipient,
            workspaceId: idea.workspaceId,
            actorId,
            type: message.type,
            category: 'IDEA_UPDATE',
            resourceType: 'IDEA',
            resourceId: idea.id,
            title: message.title,
            body: message.body.slice(0, 240),
            metadata: { deepLink: `/ideas?idea=${idea.id}` },
            deduplicationKey: message.dedupe
              ? `idea:${idea.id}:${message.dedupe}:${recipient}`
              : undefined,
          });
        }
      } catch (err: any) {
        this.logger.warn(`Idea notification failed: ${err?.message}`);
      }
    }
  }

  async followerIds(ideaId: string): Promise<string[]> {
    const rows = await this.prisma.ideaFollower.findMany({
      where: { ideaId },
      select: { userId: true },
    });
    return rows.map((r) => r.userId);
  }

  /**
   * Naming someone on a department idea must not widen who can see it: they have to reach it already,
   * as a member or manager of a shared department, an administrator, or its creator.
   */
  async assertWithinAudience(
    idea: {
      workspaceId: string;
      authorId: string;
      visibility: string;
      sharedDepartments: Array<{ departmentId: string }>;
    },
    userId: string,
    field: string,
  ) {
    if (idea.visibility !== 'DEPARTMENTS') return;
    const viewer = await loadIdeaViewer(this.prisma, userId, idea.workspaceId);
    if (!canViewIdea(viewer, { ...idea, assigneeId: null, reviewerId: null })) {
      throw new BadRequestException({
        code: 'OUTSIDE_IDEA_AUDIENCE',
        message: `The ${field} must belong to a department this idea is shared with.`,
      });
    }
  }

  /** A reviewer must be an active member who may review, can already reach the idea, and is not its creator. */
  async assertReviewer(idea: any, reviewerId: string) {
    await this.assertActiveMember(idea.workspaceId, reviewerId, 'reviewer');
    await this.assertWithinAudience(idea, reviewerId, 'reviewer');
    const viewer = await loadIdeaViewer(this.prisma, reviewerId, idea.workspaceId);
    const review = await this.authz.can(reviewerId, PermissionKey.IDEA_REVIEW, {
      workspaceId: idea.workspaceId,
    });
    const candidate = { ...viewer, permissions: { review } } as IdeaActor;
    // Visibility is decided at submission time, so a private idea may name its future reviewer
    const subject = {
      ...idea,
      visibility: idea.visibility === 'PRIVATE' ? 'WORKSPACE' : idea.visibility,
      reviewerId,
    };
    if (!canReviewIdea(candidate, subject)) {
      throw new BadRequestException({
        code: 'REVIEWER_NOT_ELIGIBLE',
        message: 'Choose someone who is allowed to review ideas and is not the creator.',
      });
    }
  }

  /** People referenced by an idea must be active members of this workspace. */
  async assertActiveMember(workspaceId: string, userId: string, field: string) {
    const [membership, workspace] = await Promise.all([
      this.prisma.workspaceMembership.findFirst({
        where: { workspaceId, userId, status: 'ACTIVE' },
        select: { id: true },
      }),
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } }),
    ]);
    if (!membership && workspace?.ownerId !== userId) {
      throw new BadRequestException({
        code: 'INVALID_MEMBER',
        message: `The selected ${field} is not an active member.`,
      });
    }
  }
}
