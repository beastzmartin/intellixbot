/** Capturing, finding and organising ideas: lists, board, stages, summary figures and preferences. */
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'crypto';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { TasksService } from '../../tasks/services/tasks.service';
import {
  BulkIdeaDto,
  CreateIdeaDto,
  CreateStageDto,
  IdeaQueryDto,
  MoveIdeaDto,
  UpdateIdeaDto,
  UpdateStageDto,
} from '../dto/idea.dto';
import { IDEA_REACTIONS } from '../ideas.constants';
import { IdeaActor, positionBetween, stageMoveBlocker } from '../idea-rules';
import { ideaVisibilityWhere } from '../idea-visibility';
import { IdeaConversionService } from './idea-conversion.service';
import { IDEA_INCLUDE, IdeaCoreService, parseTags } from './idea-core.service';

const PRIORITY_RANK: Record<string, number> = { LOW: 1, MEDIUM: 2, HIGH: 3, URGENT: 4 };
const TRENDING_WINDOW_MS = 7 * 86_400_000;

@Injectable()
export class IdeasService {
  constructor(
    private readonly core: IdeaCoreService,
    private readonly conversion: IdeaConversionService,
    private readonly projectAccess: ProjectAccessService,
    private readonly tasks: TasksService,
  ) {}

  private get prisma() {
    return this.core.prisma;
  }

  // ----- Queries -----

  private filters(actor: IdeaActor, q: IdeaQueryDto): Prisma.WorkspaceIdeaWhereInput {
    const and: Prisma.WorkspaceIdeaWhereInput[] = [ideaVisibilityWhere(actor)];
    const scope = q.scope || 'all';
    if (scope === 'archived') and.push({ archivedAt: { not: null } });
    else {
      and.push({ archivedAt: null });
      if (scope === 'rejected') and.push({ reviewStatus: 'REJECTED' });
      else if (q.review !== 'REJECTED') and.push({ reviewStatus: { not: 'REJECTED' } });
    }
    if (scope === 'mine') and.push({ authorId: actor.userId });
    if (q.space === 'SKETCHPAD') and.push({ visibility: 'PRIVATE', authorId: actor.userId });
    if (q.space === 'OPEN') and.push({ visibility: 'WORKSPACE' });
    if (q.space === 'TEAM') and.push({ visibility: 'DEPARTMENTS' });
    const search = q.search?.trim();
    if (search) {
      and.push({
        OR: [
          { title: { contains: search, mode: 'insensitive' } },
          { description: { contains: search, mode: 'insensitive' } },
        ],
      });
    }
    if (q.departmentId) {
      and.push({
        OR: [
          { departmentId: q.departmentId },
          { sharedDepartments: { some: { departmentId: q.departmentId } } },
        ],
      });
    }
    if (q.stageId) and.push({ stageId: q.stageId });
    if (q.creatorId) and.push({ authorId: q.creatorId });
    if (q.assigneeId) and.push({ assigneeId: q.assigneeId });
    if (q.tag) and.push({ tags: { contains: JSON.stringify(q.tag), mode: 'insensitive' } });
    if (q.priority) and.push({ priority: q.priority });
    if (q.category) and.push({ category: q.category });
    if (q.minVotes) and.push({ voteCount: { gte: q.minVotes } });
    if (q.review) and.push({ reviewStatus: q.review });
    if (q.conversion === 'CONVERTED') and.push({ linkedTaskId: { not: null } });
    if (q.conversion === 'NOT_CONVERTED') and.push({ linkedTaskId: null });
    if (q.conversion === 'SCHEDULED')
      and.push({ conversionState: { in: ['SCHEDULED', 'WAITING_APPROVAL'] } });
    if (q.conversion === 'BLOCKED' || q.conversion === 'FAILED')
      and.push({ conversionState: q.conversion });
    if (q.scheduledFrom || q.scheduledTo) {
      and.push({
        conversionScheduledAt: {
          ...(q.scheduledFrom ? { gte: new Date(q.scheduledFrom) } : {}),
          ...(q.scheduledTo ? { lte: new Date(q.scheduledTo) } : {}),
        },
      });
    }
    return { AND: and };
  }

  private order(sort?: string): Prisma.WorkspaceIdeaOrderByWithRelationInput[] {
    const tie: Prisma.WorkspaceIdeaOrderByWithRelationInput = { createdAt: 'desc' };
    switch (sort) {
      case 'popular':
        return [{ voteCount: 'desc' }, tie];
      case 'created':
        return [tie];
      case 'discussed':
        return [{ discussionCount: 'desc' }, tie];
      case 'priority':
        return [{ priorityRank: 'desc' }, tie];
      case 'title':
        return [{ title: 'asc' }, tie];
      case 'position':
        return [{ position: 'asc' }, tie];
      default:
        return [{ lastActivityAt: 'desc' }, tie];
    }
  }

  async list(userId: string, workspaceId: string, q: IdeaQueryDto) {
    const actor = await this.core.actor(userId, workspaceId);
    await this.core.ensureStages(workspaceId);
    const page = q.page || 1;
    const limit = q.limit || 24;
    const where = this.filters(actor, q);
    let rows: any[];
    let total: number;
    if (q.scope === 'trending') {
      const ranked = await this.trendingIds(where);
      total = ranked.length;
      const ids = ranked.slice((page - 1) * limit, page * limit);
      const found = await this.prisma.workspaceIdea.findMany({
        where: { id: { in: ids } },
        include: IDEA_INCLUDE,
      });
      rows = ids.map((id) => found.find((r) => r.id === id)).filter(Boolean) as any[];
    } else {
      [rows, total] = await Promise.all([
        this.prisma.workspaceIdea.findMany({
          where,
          include: IDEA_INCLUDE,
          orderBy: this.order(q.sort),
          skip: (page - 1) * limit,
          take: limit,
        }),
        this.prisma.workspaceIdea.count({ where }),
      ]);
    }
    return {
      items: await this.core.present(actor, rows),
      meta: { page, limit, total, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  /** Ideas ordered by votes (weighted 3) and discussion (weighted 1) from the last seven days. */
  private async trendingIds(where: Prisma.WorkspaceIdeaWhereInput): Promise<string[]> {
    const since = new Date(Date.now() - TRENDING_WINDOW_MS);
    const [votes, comments] = await Promise.all([
      this.prisma.ideaVote.groupBy({
        by: ['ideaId'],
        where: { createdAt: { gte: since }, idea: where },
        _count: { _all: true },
      }),
      this.prisma.ideaComment.groupBy({
        by: ['ideaId'],
        where: { createdAt: { gte: since }, deletedAt: null, idea: where },
        _count: { _all: true },
      }),
    ]);
    const score = new Map<string, number>();
    for (const v of votes) score.set(v.ideaId, (score.get(v.ideaId) || 0) + v._count._all * 3);
    for (const c of comments) score.set(c.ideaId, (score.get(c.ideaId) || 0) + c._count._all);
    return [...score.entries()]
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 200)
      .map(([id]) => id);
  }

  /** One query for counts plus a bounded page per column; discussions are never loaded here. */
  async board(userId: string, workspaceId: string, q: IdeaQueryDto) {
    const actor = await this.core.actor(userId, workspaceId);
    const stages = await this.core.ensureStages(workspaceId);
    const where = this.filters(actor, { ...q, stageId: undefined });
    const limit = Math.min(q.limit || 30, 100);
    const [counts, wip] = await Promise.all([
      this.prisma.workspaceIdea.groupBy({ by: ['stageId'], where, _count: { _all: true } }),
      // Work-in-progress counts every shared idea in the column, whatever the current filters
      this.prisma.workspaceIdea.groupBy({
        by: ['stageId'],
        where: {
          workspaceId,
          deletedAt: null,
          archivedAt: null,
          visibility: { not: 'PRIVATE' },
          reviewStatus: { not: 'REJECTED' },
        },
        _count: { _all: true },
      }),
    ]);
    const columns = await Promise.all(
      stages.map(async (stage) => {
        const rows = await this.prisma.workspaceIdea.findMany({
          where: { AND: [where, { stageId: stage.id }] },
          include: IDEA_INCLUDE,
          orderBy: this.order(q.sort || 'position'),
          take: limit,
        });
        return {
          ...stage,
          total: counts.find((c) => c.stageId === stage.id)?._count._all || 0,
          wipCount: wip.find((c) => c.stageId === stage.id)?._count._all || 0,
          items: await this.core.present(actor, rows),
        };
      }),
    );
    return { stages: columns };
  }

  async stats(userId: string, workspaceId: string) {
    const actor = await this.core.actor(userId, workspaceId);
    const visible = ideaVisibilityWhere(actor);
    const count = (extra: Prisma.WorkspaceIdeaWhereInput) =>
      this.prisma.workspaceIdea.count({ where: { AND: [visible, extra] } });
    const [total, mine, sums, awaitingReview, scheduled, converted, everything] = await Promise.all(
      [
        count({ archivedAt: null }),
        count({ archivedAt: null, authorId: userId }),
        this.prisma.workspaceIdea.aggregate({
          where: { AND: [visible, { archivedAt: null }] },
          _sum: { voteCount: true, suggestionCount: true },
        }),
        count({ archivedAt: null, reviewStatus: 'PENDING' }),
        count({
          archivedAt: null,
          linkedTaskId: null,
          conversionState: { in: ['SCHEDULED', 'WAITING_APPROVAL'] },
        }),
        count({ linkedTaskId: { not: null } }),
        count({}),
      ],
    );
    return {
      total,
      mine,
      votes: sums._sum.voteCount || 0,
      suggestions: sums._sum.suggestionCount || 0,
      awaitingReview,
      scheduled,
      converted,
      // Share of all visible ideas, archived ones included, that became tasks
      conversionRate: everything ? Math.round((converted / everything) * 100) : 0,
    };
  }

  async meta(userId: string, workspaceId: string) {
    const actor = await this.core.actor(userId, workspaceId);
    const stages = await this.core.ensureStages(workspaceId);
    const visible = ideaVisibilityWhere(actor);
    const [departments, memberships, workspace, labels, categories, tagged] = await Promise.all([
      this.prisma.department.findMany({
        where: { workspaceId, deletedAt: null, status: 'ACTIVE' },
        select: { id: true, name: true, color: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.workspaceMembership.findMany({
        where: { workspaceId, status: 'ACTIVE' },
        select: {
          userId: true,
          role: { select: { key: true } },
          user: { select: { displayName: true, avatarUrl: true } },
        },
        take: 1000,
      }),
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { ownerId: true } }),
      this.prisma.label.findMany({ where: { workspaceId }, select: { name: true }, take: 200 }),
      this.prisma.workspaceIdea.findMany({
        where: visible,
        distinct: ['category'],
        select: { category: true },
        take: 50,
      }),
      this.prisma.workspaceIdea.findMany({
        where: { AND: [visible, { tags: { not: null } }] },
        select: { tags: true },
        orderBy: { lastActivityAt: 'desc' },
        take: 200,
      }),
    ]);
    const reviewerRoles = new Set(['OWNER', 'ADMIN', 'MANAGER', 'DEPARTMENT_HEAD']);
    return {
      stages,
      permissions: actor.permissions,
      isAdmin: actor.isAdmin,
      departments: departments.map((d) => ({
        ...d,
        mine: actor.departmentIds.includes(d.id),
        canShare: actor.isAdmin || actor.departmentIds.includes(d.id),
      })),
      members: memberships
        .map((m) => ({
          id: m.userId,
          displayName: m.user.displayName || 'Member',
          avatarUrl: m.user.avatarUrl,
          canReview: m.userId === workspace?.ownerId || reviewerRoles.has(m.role.key),
        }))
        .sort((a, b) => a.displayName.localeCompare(b.displayName)),
      categories: [...new Set(['GENERAL', ...categories.map((c) => c.category)])],
      tags: [
        ...new Set([...labels.map((l) => l.name), ...tagged.flatMap((t) => parseTags(t.tags))]),
      ].sort(),
      reactions: IDEA_REACTIONS,
    };
  }

  async detail(userId: string, workspaceId: string, ideaId: string) {
    await this.core.ensureStages(workspaceId);
    const { actor, idea } = await this.core.context(userId, workspaceId, ideaId);
    const [card] = await this.core.present(actor, [idea]);
    const [reactions, convertedBy] = await Promise.all([
      this.prisma.ideaReaction.findMany({
        where: { targetId: idea.id },
        select: { emoji: true, userId: true },
      }),
      idea.convertedById
        ? this.prisma.user.findUnique({
            where: { id: idea.convertedById },
            select: { id: true, displayName: true },
          })
        : null,
    ]);
    // The task title is shown only to people who may open the task itself
    let linkedTaskTitle: string | null = null;
    if (idea.linkedTaskId) {
      linkedTaskTitle = await this.tasks
        .getTask(userId, idea.linkedTaskId)
        .then((t: any) => t.title as string)
        .catch(() => null);
    }
    return {
      ...card,
      linkedTask: card.linkedTask
        ? { ...card.linkedTask, title: linkedTaskTitle, accessible: linkedTaskTitle !== null }
        : null,
      convertedBy,
      reactions: this.groupReactions(reactions, userId),
    };
  }

  groupReactions(rows: Array<{ emoji: string; userId: string }>, userId: string) {
    return IDEA_REACTIONS.map((emoji) => {
      const matching = rows.filter((r) => r.emoji === emoji);
      return { emoji, count: matching.length, mine: matching.some((r) => r.userId === userId) };
    }).filter((r) => r.count > 0);
  }

  // ----- Writing -----

  private cleanTags(tags?: string[]) {
    if (tags === undefined) return undefined;
    const seen = new Map<string, string>();
    for (const raw of tags) {
      const tag = raw.trim();
      if (tag && !seen.has(tag.toLowerCase())) seen.set(tag.toLowerCase(), tag);
    }
    return seen.size ? JSON.stringify([...seen.values()]) : null;
  }

  private async assertDepartments(actor: IdeaActor, ids: string[]) {
    if (!ids.length) return;
    const found = await this.prisma.department.count({
      where: { id: { in: ids }, workspaceId: actor.workspaceId, deletedAt: null },
    });
    if (found !== ids.length) {
      throw new BadRequestException({
        code: 'INVALID_DEPARTMENT',
        message: 'Choose departments from this workspace.',
      });
    }
  }

  /** People may share with their own departments; administrators with any. Existing shares are kept as they are. */
  private assertShareTargets(actor: IdeaActor, ids: string[], existing: string[] = []) {
    if (!ids.length) {
      throw new BadRequestException({
        code: 'DEPARTMENT_REQUIRED',
        message: 'Choose at least one department.',
      });
    }
    const foreign = ids.filter((id) => !existing.includes(id) && !actor.departmentIds.includes(id));
    if (foreign.length && !actor.isAdmin) {
      this.core.require(false, 'You can only share ideas with departments you belong to.');
    }
  }

  private async assertReferences(
    userId: string,
    actor: IdeaActor,
    dto: { assigneeId?: string | null; projectId?: string | null },
  ) {
    if (dto.assigneeId)
      await this.core.assertActiveMember(actor.workspaceId, dto.assigneeId, 'assignee');
    if (dto.projectId) {
      const allowed = await this.projectAccess.getAccessibleProjectIds(userId, actor.workspaceId);
      if (!allowed.includes(dto.projectId)) {
        throw new BadRequestException({
          code: 'INVALID_PROJECT',
          message: 'Choose a project you have access to.',
        });
      }
    }
  }

  private async topPosition(stageId: string) {
    const first = await this.prisma.workspaceIdea.aggregate({
      where: { stageId, deletedAt: null },
      _min: { position: true },
    });
    return positionBetween(null, first._min.position) as number;
  }

  private async assertWip(stage: { id: string; name: string; wipLimit: number | null }) {
    if (!stage.wipLimit) return;
    const inColumn = await this.prisma.workspaceIdea.count({
      where: {
        stageId: stage.id,
        deletedAt: null,
        archivedAt: null,
        visibility: { not: 'PRIVATE' },
        reviewStatus: { not: 'REJECTED' },
      },
    });
    if (inColumn >= stage.wipLimit) {
      throw new ConflictException({
        code: 'WIP_LIMIT_REACHED',
        message: `"${stage.name}" is at its limit of ${stage.wipLimit} ideas.`,
      });
    }
  }

  /**
   * `sourceKey` ties the idea to an outside action (for example one confirmed WhatsApp draft). It is unique in the
   * database, so repeating the call returns the idea that exists instead of creating another.
   */
  async create(
    userId: string,
    workspaceId: string,
    dto: CreateIdeaDto,
    options: { sourceKey?: string } = {},
  ) {
    const actor = await this.core.actor(userId, workspaceId);
    this.core.require(actor.permissions.create, 'You cannot create ideas in this workspace.');
    if (options.sourceKey) {
      const existing = await this.prisma.workspaceIdea.findFirst({
        where: { sourceKey: options.sourceKey, workspaceId, authorId: userId },
        include: IDEA_INCLUDE,
      });
      if (existing) return (await this.core.present(actor, [existing]))[0];
    }
    const stages = await this.core.ensureStages(workspaceId);
    const visibility = dto.visibility || 'PRIVATE';
    if (visibility !== 'PRIVATE')
      this.core.require(actor.permissions.share, 'You can only create private ideas.');

    const selected = [
      ...new Set([dto.departmentId, ...(dto.departmentIds || [])].filter(Boolean) as string[]),
    ];
    await this.assertDepartments(actor, selected);
    const shared = visibility === 'DEPARTMENTS' ? selected : [];
    if (visibility === 'DEPARTMENTS') this.assertShareTargets(actor, shared);
    await this.assertReferences(userId, actor, dto);

    const stage = dto.stageId
      ? stages.find((s) => s.id === dto.stageId)
      : stages.find((s) => s.kind === 'CAPTURED');
    if (!stage)
      throw new BadRequestException({
        code: 'INVALID_STAGE',
        message: 'Choose a column from this board.',
      });
    const requiresApproval =
      Boolean(dto.requiresApproval) || dto.conversion?.mode === 'AFTER_APPROVAL';
    const subject = {
      authorId: userId,
      assigneeId: dto.assigneeId,
      reviewerId: dto.reviewerId,
      visibility,
      requiresApproval,
      reviewStatus: 'NONE',
      departmentId: dto.departmentId || selected[0] || null,
      sharedDepartments: shared.map((departmentId) => ({ departmentId })),
    };
    const audience = { ...subject, workspaceId };
    if (dto.assigneeId) await this.core.assertWithinAudience(audience, dto.assigneeId, 'assignee');
    if (dto.reviewerId) await this.core.assertReviewer(audience, dto.reviewerId);
    const blocker = stageMoveBlocker(
      { ...subject, stageId: null, linkedTaskId: null },
      stage,
      stages,
    );
    if (blocker) throw new ConflictException(blocker);
    if (visibility !== 'PRIVATE') await this.assertWip(stage);
    // Validate scheduling before writing so a bad schedule never leaves a half-created idea
    const schedule =
      dto.conversion && dto.conversion.mode !== 'MANUAL'
        ? this.conversion.planSchedule(actor, subject, dto.conversion)
        : null;

    const idea = await this.prisma.workspaceIdea.create({
      data: {
        workspaceId,
        authorId: userId,
        title: dto.title.trim(),
        description: dto.description?.trim() || null,
        category: dto.category?.trim() || 'GENERAL',
        priority: dto.priority || 'MEDIUM',
        priorityRank: PRIORITY_RANK[dto.priority || 'MEDIUM'],
        tags: this.cleanTags(dto.tags) ?? null,
        visibility,
        stageId: stage.id,
        status: this.core.statusFor(stage.kind),
        position: await this.topPosition(stage.id),
        assigneeId: dto.assigneeId || null,
        assignDepartmentMembers: Boolean(dto.assignDepartmentMembers),
        departmentId: subject.departmentId,
        projectId: dto.projectId || null,
        requiresApproval,
        reviewerId: dto.reviewerId || null,
        sourceKey: options.sourceKey || null,
        sharedDepartments: { create: shared.map((departmentId) => ({ departmentId })) },
        ...(schedule || {}),
      },
      include: IDEA_INCLUDE,
    });
    await this.core.follow(idea.id, [userId, idea.assigneeId]);
    await this.core.touch(idea, userId, 'CREATED', { visibility });
    if (idea.assigneeId) {
      await this.core.notify(idea.id, [idea.assigneeId], userId, {
        type: 'IDEA_ASSIGNED',
        title: 'An idea was assigned to you',
        body: idea.title,
      });
    }
    const [card] = await this.core.present(actor, [idea]);
    return card;
  }

  async update(userId: string, workspaceId: string, ideaId: string, dto: UpdateIdeaDto) {
    const { actor, idea, can } = await this.core.context(userId, workspaceId, ideaId);
    this.core.require(can.edit, 'You cannot edit this idea.');
    const existingShares = idea.sharedDepartments.map((d) => d.departmentId);
    const visibility = dto.visibility ?? idea.visibility;
    const visibilityChanged = visibility !== idea.visibility;
    const nextShares =
      visibility === 'DEPARTMENTS' ? [...new Set(dto.departmentIds ?? existingShares)] : [];
    const sharesChanged = [...nextShares].sort().join() !== [...existingShares].sort().join();

    if (visibilityChanged || sharesChanged) {
      this.core.require(can.share, 'You cannot change who sees this idea.');
      if (visibility === 'PRIVATE') {
        this.core.require(idea.authorId === userId, 'Only the creator can make an idea private.');
        if (idea.reviewStatus === 'PENDING') {
          throw new ConflictException({
            code: 'REVIEW_IN_PROGRESS',
            message: 'Wait for the review to finish before making it private.',
          });
        }
      }
      if (visibility === 'DEPARTMENTS') this.assertShareTargets(actor, nextShares, existingShares);
    }
    await this.assertDepartments(actor, [
      ...new Set([...(dto.departmentId ? [dto.departmentId] : []), ...nextShares]),
    ]);
    await this.assertReferences(userId, actor, dto);

    if (dto.requiresApproval === false && idea.requiresApproval) {
      if (idea.conversionMode === 'AFTER_APPROVAL' && idea.conversionState === 'WAITING_APPROVAL') {
        throw new ConflictException({
          code: 'CONVERSION_WAITS_FOR_APPROVAL',
          message: 'Cancel the scheduled conversion first.',
        });
      }
      // Once a review has started, the author cannot simply switch the requirement off
      if (idea.reviewStatus !== 'NONE') {
        this.core.require(
          can.review || actor.isAdmin,
          'Only a reviewer can remove the approval requirement now.',
        );
      }
    }

    const audience = {
      workspaceId,
      authorId: idea.authorId,
      visibility,
      sharedDepartments: nextShares.map((departmentId) => ({ departmentId })),
    };
    const nextAssignee = dto.assigneeId !== undefined ? dto.assigneeId : idea.assigneeId;
    if (nextAssignee && (sharesChanged || visibilityChanged || nextAssignee !== idea.assigneeId)) {
      await this.core.assertWithinAudience(audience, nextAssignee, 'assignee');
    }

    const data: Prisma.WorkspaceIdeaUncheckedUpdateInput = {};
    // A reviewer who falls outside the new audience is removed rather than keeping hidden access
    if (idea.reviewerId && (sharesChanged || visibilityChanged)) {
      await this.core.assertWithinAudience(audience, idea.reviewerId, 'reviewer').catch(() => {
        data.reviewerId = null;
      });
    }
    if (dto.title !== undefined) data.title = dto.title.trim();
    if (dto.description !== undefined) data.description = dto.description?.trim() || null;
    if (dto.category !== undefined) data.category = dto.category.trim() || 'GENERAL';
    if (dto.priority !== undefined) {
      data.priority = dto.priority;
      data.priorityRank = PRIORITY_RANK[dto.priority];
    }
    if (dto.tags !== undefined) data.tags = this.cleanTags(dto.tags) ?? null;
    if (dto.assigneeId !== undefined) data.assigneeId = dto.assigneeId || null;
    if (dto.assignDepartmentMembers !== undefined)
      data.assignDepartmentMembers = dto.assignDepartmentMembers;
    if (dto.projectId !== undefined) data.projectId = dto.projectId || null;
    if (dto.departmentId !== undefined) data.departmentId = dto.departmentId || null;
    else if (sharesChanged && nextShares.length && !nextShares.includes(idea.departmentId || ''))
      data.departmentId = nextShares[0];
    if (dto.requiresApproval !== undefined) data.requiresApproval = dto.requiresApproval;
    if (visibilityChanged) data.visibility = visibility;

    // An approval covers the text that was reviewed
    const textChanged =
      (dto.title !== undefined && dto.title.trim() !== idea.title) ||
      (dto.description !== undefined && (dto.description?.trim() || null) !== idea.description);
    const approvalReset =
      textChanged &&
      idea.reviewStatus === 'APPROVED' &&
      !idea.linkedTaskId &&
      !actor.isAdmin &&
      idea.reviewerId !== userId;
    if (approvalReset) {
      const stages = await this.core.ensureStages(workspaceId);
      const discussion = stages.find((s) => s.kind === 'DISCUSSION')!;
      Object.assign(data, {
        reviewStatus: 'NONE',
        requiresApproval: true,
        stageId: discussion.id,
        status: 'EXPLORING',
        ...(idea.conversionState === 'SCHEDULED'
          ? {
              conversionState: 'BLOCKED',
              conversionError: 'APPROVAL_REQUIRED: The idea changed after it was approved.',
            }
          : {}),
      });
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.workspaceIdea.update({ where: { id: idea.id }, data });
      if (sharesChanged) {
        await tx.ideaDepartment.deleteMany({ where: { ideaId: idea.id } });
        if (nextShares.length) {
          await tx.ideaDepartment.createMany({
            data: nextShares.map((departmentId) => ({ ideaId: idea.id, departmentId })),
          });
        }
      }
    });
    const next = { ...idea, visibility };
    await this.core.touch(next, userId, visibilityChanged || sharesChanged ? 'SHARED' : 'UPDATED', {
      fields: Object.keys(dto),
      ...(visibilityChanged ? { from: idea.visibility, to: visibility } : {}),
    });
    if (approvalReset) await this.core.touch(next, userId, 'APPROVAL_RESET');
    // People who just lost access need to refresh too
    if (visibilityChanged) await this.core.publish(idea);
    if (dto.assigneeId && dto.assigneeId !== idea.assigneeId) {
      await this.core.follow(idea.id, [dto.assigneeId]);
      await this.core.notify(idea.id, [dto.assigneeId], userId, {
        type: 'IDEA_ASSIGNED',
        title: 'An idea was assigned to you',
        body: dto.title || idea.title,
      });
    }
    if ((visibilityChanged || sharesChanged) && visibility !== 'PRIVATE') {
      await this.core.notify(idea.id, await this.core.followerIds(idea.id), userId, {
        type: 'IDEA_SHARED',
        title: 'An idea you follow was shared',
        body: dto.title || idea.title,
      });
    }
    return this.detail(userId, workspaceId, ideaId);
  }

  async move(userId: string, workspaceId: string, ideaId: string, dto: MoveIdeaDto) {
    const stages = await this.core.ensureStages(workspaceId);
    const { actor, idea, can } = await this.core.context(userId, workspaceId, ideaId);
    this.core.require(can.move, 'You cannot move this idea.');
    const target = stages.find((s) => s.id === dto.stageId);
    if (!target)
      throw new BadRequestException({
        code: 'INVALID_STAGE',
        message: 'Choose a column from this board.',
      });
    const blocker = stageMoveBlocker(idea, target, stages);
    if (blocker) throw new ConflictException(blocker);
    const stageChanged = idea.stageId !== target.id;
    if (stageChanged && idea.visibility !== 'PRIVATE') await this.assertWip(target);

    const position = await this.positionFor(actor, idea.id, target.id, dto);
    await this.prisma.workspaceIdea.update({
      where: { id: idea.id },
      data: { stageId: target.id, position, status: this.core.statusFor(target.kind) },
    });
    if (stageChanged) {
      const from = stages.find((s) => s.id === idea.stageId)?.name;
      await this.core.touch(idea, userId, 'MOVED', { from, to: target.name });
      await this.core.notify(idea.id, await this.core.followerIds(idea.id), userId, {
        type: 'IDEA_MOVED',
        title: `Idea moved to ${target.name}`,
        body: idea.title,
      });
    } else {
      await this.core.publish(idea);
    }
    return { id: idea.id, stageId: target.id, position };
  }

  private async positionFor(
    actor: IdeaActor,
    ideaId: string,
    stageId: string,
    dto: MoveIdeaDto,
  ): Promise<number> {
    const neighbour = async (id?: string) => {
      if (!id || id === ideaId) return null;
      const row = await this.prisma.workspaceIdea.findFirst({
        where: { AND: [ideaVisibilityWhere(actor), { id, stageId }] },
        select: { position: true },
      });
      if (!row)
        throw new ConflictException({
          code: 'BOARD_CHANGED',
          message: 'The board changed. Reload and try again.',
        });
      return row.position;
    };
    const compute = async () => {
      let above = await neighbour(dto.afterIdeaId);
      let below = await neighbour(dto.beforeIdeaId);
      // With one neighbour given, find the other side so hidden or filtered cards keep their place
      if (above != null && below == null) {
        below = (
          await this.prisma.workspaceIdea.aggregate({
            where: { stageId, deletedAt: null, id: { not: ideaId }, position: { gt: above } },
            _min: { position: true },
          })
        )._min.position;
      } else if (below != null && above == null) {
        above = (
          await this.prisma.workspaceIdea.aggregate({
            where: { stageId, deletedAt: null, id: { not: ideaId }, position: { lt: below } },
            _max: { position: true },
          })
        )._max.position;
      } else if (above == null && below == null) {
        above = (
          await this.prisma.workspaceIdea.aggregate({
            where: { stageId, deletedAt: null, id: { not: ideaId } },
            _max: { position: true },
          })
        )._max.position;
      }
      if (above != null && below != null && above >= below) {
        throw new ConflictException({
          code: 'BOARD_CHANGED',
          message: 'The board changed. Reload and try again.',
        });
      }
      return positionBetween(above, below);
    };
    let position = await compute();
    if (position == null) {
      const rows = await this.prisma.workspaceIdea.findMany({
        where: { stageId, deletedAt: null },
        orderBy: [{ position: 'asc' }, { createdAt: 'desc' }],
        select: { id: true },
      });
      await this.prisma.$transaction(
        rows.map((r, i) =>
          this.prisma.workspaceIdea.update({
            where: { id: r.id },
            data: { position: (i + 1) * 1024 },
          }),
        ),
      );
      position = await compute();
    }
    return position ?? 0;
  }

  async archive(userId: string, workspaceId: string, ideaId: string) {
    const { idea, can } = await this.core.context(userId, workspaceId, ideaId);
    this.core.require(can.archive, 'You cannot archive this idea.');
    if (idea.archivedAt) return { success: true };
    if (idea.conversionState === 'PROCESSING') {
      throw new ConflictException({
        code: 'CONVERSION_IN_PROGRESS',
        message: 'This idea is being converted right now.',
      });
    }
    const pending = ['SCHEDULED', 'WAITING_APPROVAL', 'BLOCKED', 'FAILED'].includes(
      idea.conversionState,
    );
    await this.prisma.workspaceIdea.update({
      where: { id: idea.id },
      data: {
        archivedAt: new Date(),
        status: 'ARCHIVED',
        ...(pending ? { conversionState: 'CANCELLED' } : {}),
      },
    });
    await this.core.touch(idea, userId, 'ARCHIVED');
    return { success: true };
  }

  async restore(userId: string, workspaceId: string, ideaId: string) {
    const stages = await this.core.ensureStages(workspaceId);
    const { idea, can } = await this.core.context(userId, workspaceId, ideaId);
    this.core.require(can.archive, 'You cannot restore this idea.');
    const stage =
      stages.find((s) => s.id === idea.stageId) || stages.find((s) => s.kind === 'CAPTURED')!;
    await this.prisma.workspaceIdea.update({
      where: { id: idea.id },
      data: { archivedAt: null, stageId: stage.id, status: this.core.statusFor(stage.kind) },
    });
    await this.core.touch(idea, userId, 'RESTORED');
    return { success: true };
  }

  async remove(userId: string, workspaceId: string, ideaId: string) {
    const { idea, can } = await this.core.context(userId, workspaceId, ideaId);
    if (idea.linkedTaskId) {
      throw new ConflictException({
        code: 'CONVERTED_IDEA_KEPT',
        message: 'Converted ideas are kept as history. Archive it instead.',
      });
    }
    this.core.require(can.delete, 'You cannot delete this idea.');
    if (idea.conversionState === 'PROCESSING') {
      throw new ConflictException({
        code: 'CONVERSION_IN_PROGRESS',
        message: 'This idea is being converted right now.',
      });
    }
    // Soft delete keeps votes, discussion and approval history
    await this.prisma.workspaceIdea.update({
      where: { id: idea.id },
      data: { deletedAt: new Date(), conversionState: 'CANCELLED' },
    });
    if (idea.approvalRequestId) {
      await this.prisma.approvalRequest.updateMany({
        where: { id: idea.approvalRequestId, status: { in: ['PENDING', 'IN_REVIEW'] } },
        data: { status: 'CANCELLED', cancelledAt: new Date(), cancelledReason: 'Idea deleted' },
      });
    }
    await this.core.touch(idea, userId, 'DELETED');
    return { success: true };
  }

  /** Each idea goes through the single-idea operation, so bulk actions cannot skip a rule. */
  async bulk(userId: string, workspaceId: string, dto: BulkIdeaDto) {
    if (dto.action === 'MOVE' && !dto.stageId)
      throw new BadRequestException({ code: 'STAGE_REQUIRED', message: 'Choose a column.' });
    if (dto.action === 'PRIORITY' && !dto.priority)
      throw new BadRequestException({ code: 'PRIORITY_REQUIRED', message: 'Choose a priority.' });
    const failures: Array<{ ideaId: string; code: string; message: string }> = [];
    let succeeded = 0;
    for (const ideaId of [...new Set(dto.ideaIds)]) {
      try {
        if (dto.action === 'MOVE')
          await this.move(userId, workspaceId, ideaId, { stageId: dto.stageId! });
        else if (dto.action === 'ARCHIVE') await this.archive(userId, workspaceId, ideaId);
        else if (dto.action === 'RESTORE') await this.restore(userId, workspaceId, ideaId);
        else if (dto.action === 'DELETE') await this.remove(userId, workspaceId, ideaId);
        else await this.update(userId, workspaceId, ideaId, { priority: dto.priority });
        succeeded++;
      } catch (err: any) {
        const res = err?.response || {};
        failures.push({
          ideaId,
          code: res.code || 'FAILED',
          message: res.message || 'Could not be updated.',
        });
      }
    }
    return { succeeded, failures };
  }

  // ----- Stages -----

  private async stageManager(userId: string, workspaceId: string) {
    const actor = await this.core.actor(userId, workspaceId);
    this.core.require(actor.permissions.manageStages, 'You cannot change the board columns.');
    return this.core.ensureStages(workspaceId);
  }

  private async stagesChanged(userId: string, workspaceId: string) {
    await this.core.publish({
      id: workspaceId,
      workspaceId,
      visibility: 'WORKSPACE',
      authorId: userId,
    });
    return this.core.ensureStages(workspaceId);
  }

  async createStage(userId: string, workspaceId: string, dto: CreateStageDto) {
    const stages = await this.stageManager(userId, workspaceId);
    if (stages.length >= 20)
      throw new ConflictException({
        code: 'TOO_MANY_STAGES',
        message: 'A board can have up to 20 columns.',
      });
    const at = stages.findIndex((s) => s.kind === 'CONVERTED');
    const position = positionBetween(stages[at - 1]?.position, stages[at]?.position) as number;
    const key = `custom-${randomUUID()}`;
    await this.prisma.ideaStage.create({
      data: {
        workspaceId,
        kind: 'CUSTOM',
        key,
        position,
        name: dto.name.trim(),
        color: dto.color || '#6366f1',
        description: dto.description || null,
        wipLimit: dto.wipLimit ?? null,
      },
    });
    return this.stagesChanged(userId, workspaceId);
  }

  async updateStage(userId: string, workspaceId: string, stageId: string, dto: UpdateStageDto) {
    const stages = await this.stageManager(userId, workspaceId);
    if (!stages.some((s) => s.id === stageId))
      throw new BadRequestException({ code: 'INVALID_STAGE', message: 'Column not found.' });
    await this.prisma.ideaStage.update({
      where: { id: stageId },
      data: {
        ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
        ...(dto.color !== undefined ? { color: dto.color } : {}),
        ...(dto.description !== undefined ? { description: dto.description || null } : {}),
        ...(dto.wipLimit !== undefined ? { wipLimit: dto.wipLimit } : {}),
      },
    });
    return this.stagesChanged(userId, workspaceId);
  }

  async deleteStage(userId: string, workspaceId: string, stageId: string) {
    const stages = await this.stageManager(userId, workspaceId);
    const index = stages.findIndex((s) => s.id === stageId);
    if (index < 0 || stages[index].kind !== 'CUSTOM') {
      throw new ConflictException({
        code: 'STAGE_PROTECTED',
        message: 'Only columns you added can be deleted.',
      });
    }
    // Ideas fall back to the column before, never forward past an approval
    const fallback = stages[index - 1] || stages.find((s) => s.kind === 'CAPTURED')!;
    await this.prisma.$transaction([
      this.prisma.workspaceIdea.updateMany({
        where: { workspaceId, stageId },
        data: { stageId: fallback.id, status: this.core.statusFor(fallback.kind) },
      }),
      this.prisma.ideaStage.delete({ where: { id: stageId } }),
    ]);
    return this.stagesChanged(userId, workspaceId);
  }

  async reorderStages(userId: string, workspaceId: string, stageIds: string[]) {
    const stages = await this.stageManager(userId, workspaceId);
    if (new Set(stageIds).size !== stages.length || stages.some((s) => !stageIds.includes(s.id))) {
      throw new BadRequestException({
        code: 'STAGE_LIST_MISMATCH',
        message: 'Send every column exactly once.',
      });
    }
    const builtIn = (ids: string[]) =>
      ids
        .map((id) => stages.find((s) => s.id === id)!)
        .filter((s) => s.kind !== 'CUSTOM')
        .map((s) => s.kind)
        .join();
    if (builtIn(stageIds) !== builtIn(stages.map((s) => s.id))) {
      throw new ConflictException({
        code: 'BUILTIN_ORDER_FIXED',
        message: 'The standard columns keep their order. Columns you added can go anywhere.',
      });
    }
    await this.prisma.$transaction(
      stageIds.map((id, i) =>
        this.prisma.ideaStage.update({ where: { id }, data: { position: (i + 1) * 1024 } }),
      ),
    );
    return this.stagesChanged(userId, workspaceId);
  }

  // ----- Preferences -----

  async getPreferences(userId: string, workspaceId: string) {
    await this.core.actor(userId, workspaceId);
    const row = await this.prisma.ideaViewPreference.findUnique({
      where: { workspaceId_userId: { workspaceId, userId } },
    });
    return { preferences: row ? JSON.parse(row.preferences) : {} };
  }

  async savePreferences(userId: string, workspaceId: string, preferences: Record<string, unknown>) {
    await this.core.actor(userId, workspaceId);
    const json = JSON.stringify(preferences);
    if (json.length > 8000)
      throw new BadRequestException({
        code: 'PREFERENCES_TOO_LARGE',
        message: 'Preferences are too large.',
      });
    await this.prisma.ideaViewPreference.upsert({
      where: { workspaceId_userId: { workspaceId, userId } },
      create: { workspaceId, userId, preferences: json },
      update: { preferences: json },
    });
    return { preferences };
  }
}
