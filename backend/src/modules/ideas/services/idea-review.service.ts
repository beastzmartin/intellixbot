/**
 * Idea review. Requests, submissions, decisions and the audit trail are stored in the existing approval
 * tables (module IDEA). Decisions happen here, because who may review depends on idea visibility and
 * department; the generic approval endpoints refuse IDEA records. Request titles never carry idea text.
 */
import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AssignIdeaReviewerDto, IdeaReviewDecisionDto, SubmitIdeaReviewDto } from '../dto/idea.dto';
import { canReviewIdea, IdeaActor } from '../idea-rules';
import { loadIdeaViewer } from '../idea-visibility';
import { IdeaConversionService } from './idea-conversion.service';
import { IdeaCoreService } from './idea-core.service';

@Injectable()
export class IdeaReviewService {
  constructor(
    private readonly core: IdeaCoreService,
    private readonly conversion: IdeaConversionService,
  ) {}

  private get prisma() {
    return this.core.prisma;
  }

  /** Everyone who could decide on this idea; used when no reviewer was named. */
  private async eligibleReviewers(idea: any): Promise<string[]> {
    const members = await this.prisma.workspaceMembership.findMany({
      where: {
        workspaceId: idea.workspaceId,
        status: 'ACTIVE',
        role: {
          permissions: { some: { permission: { key: PermissionKey.IDEA_REVIEW }, granted: true } },
        },
      },
      select: { userId: true },
      take: 100,
    });
    const workspace = await this.prisma.workspace.findUnique({
      where: { id: idea.workspaceId },
      select: { ownerId: true },
    });
    const ids = [...new Set([workspace!.ownerId, ...members.map((m) => m.userId)])];
    const result: string[] = [];
    for (const id of ids) {
      const viewer = await loadIdeaViewer(this.prisma, id, idea.workspaceId);
      if (canReviewIdea({ ...viewer, permissions: { review: true } } as IdeaActor, idea))
        result.push(id);
    }
    return result;
  }

  private audit(
    idea: any,
    requestId: string,
    actorId: string,
    action: string,
    from: string | null,
    to: string,
    notes?: string,
  ) {
    return this.prisma.approvalAuditLog.create({
      data: {
        workspaceId: idea.workspaceId,
        requestId,
        actorId,
        action,
        stageIndex: 1,
        fromState: from,
        toState: to,
        notes: notes || null,
      },
    });
  }

  async submit(userId: string, workspaceId: string, ideaId: string, dto: SubmitIdeaReviewDto) {
    const stages = await this.core.ensureStages(workspaceId);
    const { idea, can } = await this.core.context(userId, workspaceId, ideaId);
    if (idea.visibility === 'PRIVATE') {
      throw new ConflictException({
        code: 'SHARE_BEFORE_REVIEW',
        message: 'Share the idea before sending it for review.',
      });
    }
    this.core.require(can.submitReview, 'This idea cannot be sent for review.');
    const reviewerId = dto.reviewerId !== undefined ? dto.reviewerId || null : idea.reviewerId;
    const subject = { ...idea, reviewerId };
    if (reviewerId) await this.core.assertReviewer(subject, reviewerId);

    // Claim the transition first so a double submit creates a single request
    const claimed = await this.prisma.workspaceIdea.updateMany({
      where: { id: idea.id, reviewStatus: idea.reviewStatus },
      data: { reviewStatus: 'PENDING', reviewerId, requiresApproval: true },
    });
    if (claimed.count !== 1)
      throw new ConflictException({
        code: 'IDEA_CHANGED',
        message: 'The idea changed. Reload and try again.',
      });

    const previous = idea.approvalRequestId
      ? await this.prisma.approvalRequest.findUnique({ where: { id: idea.approvalRequestId } })
      : null;
    let requestId: string;
    let version = 1;
    if (previous && ['CHANGES_REQUESTED', 'REJECTED'].includes(previous.status)) {
      version = previous.submissionVersion + 1;
      requestId = previous.id;
      await this.prisma.approvalRequest.update({
        where: { id: previous.id },
        data: {
          status: 'PENDING',
          submissionVersion: version,
          resolvedAt: null,
          resolvedById: null,
          delegatedToUserId: reviewerId,
          departmentId: idea.departmentId,
        },
      });
    } else {
      requestId = (
        await this.prisma.approvalRequest.create({
          data: {
            workspaceId,
            requestedById: userId,
            module: 'IDEA',
            entityType: 'IDEA',
            entityId: idea.id,
            title: `Idea review ${idea.id.slice(0, 8)}`,
            departmentId: idea.departmentId,
            priority: idea.priority,
            status: 'PENDING',
            delegatedToUserId: reviewerId,
          },
        })
      ).id;
    }
    await this.prisma.approvalSubmission.create({
      data: { requestId, version, submittedById: userId, description: dto.note?.trim() || null },
    });
    await this.audit(
      idea,
      requestId,
      userId,
      version > 1 ? 'RESUBMITTED' : 'REQUEST_CREATED',
      previous?.status || null,
      'PENDING',
      dto.note,
    );

    const review = stages.find((s) => s.kind === 'REVIEW')!;
    await this.prisma.workspaceIdea.update({
      where: { id: idea.id },
      data: {
        approvalRequestId: requestId,
        stageId: review.id,
        status: this.core.statusFor('REVIEW'),
      },
    });
    await this.core.touch(idea, userId, version > 1 ? 'RESUBMITTED' : 'SUBMITTED_FOR_REVIEW');
    const recipients = reviewerId ? [reviewerId] : await this.eligibleReviewers(subject);
    await this.core.notify(idea.id, recipients, userId, {
      type: 'IDEA_REVIEW_REQUESTED',
      title: 'An idea is waiting for your review',
      body: idea.title,
      dedupe: `review:${requestId}:${version}`,
    });
    return { reviewStatus: 'PENDING', approvalRequestId: requestId };
  }

  async assignReviewer(
    userId: string,
    workspaceId: string,
    ideaId: string,
    dto: AssignIdeaReviewerDto,
  ) {
    const { idea, can } = await this.core.context(userId, workspaceId, ideaId);
    this.core.require(can.assignReviewer, 'You cannot choose the reviewer.');
    const reviewerId = dto.reviewerId || null;
    if (reviewerId) await this.core.assertReviewer({ ...idea, reviewerId }, reviewerId);
    await this.prisma.workspaceIdea.update({ where: { id: idea.id }, data: { reviewerId } });
    if (idea.approvalRequestId) {
      await this.prisma.approvalRequest.update({
        where: { id: idea.approvalRequestId },
        data: { delegatedToUserId: reviewerId },
      });
      await this.audit(
        idea,
        idea.approvalRequestId,
        userId,
        'REVIEWER_ASSIGNED',
        idea.reviewStatus,
        idea.reviewStatus,
      );
    }
    await this.core.touch(idea, userId, 'REVIEWER_ASSIGNED');
    if (reviewerId && idea.reviewStatus === 'PENDING') {
      await this.core.notify(idea.id, [reviewerId], userId, {
        type: 'IDEA_REVIEW_REQUESTED',
        title: 'An idea is waiting for your review',
        body: idea.title,
      });
    }
    return { reviewerId };
  }

  async decide(userId: string, workspaceId: string, ideaId: string, dto: IdeaReviewDecisionDto) {
    const stages = await this.core.ensureStages(workspaceId);
    const { idea, can } = await this.core.context(userId, workspaceId, ideaId);
    if (idea.reviewStatus !== 'PENDING' || !idea.approvalRequestId) {
      throw new ConflictException({
        code: 'NOT_AWAITING_REVIEW',
        message: 'This idea is not waiting for review.',
      });
    }
    this.core.require(can.review, 'You are not a reviewer for this idea.');
    const comment = dto.comment?.trim() || null;
    if (dto.decision !== 'APPROVE' && !comment) {
      throw new BadRequestException({
        code: 'REVIEW_COMMENT_REQUIRED',
        message: 'Explain what needs to change or why it is rejected.',
      });
    }
    const status = {
      APPROVE: 'APPROVED',
      REJECT: 'REJECTED',
      REQUEST_CHANGES: 'CHANGES_REQUESTED',
    }[dto.decision];
    const stageKind =
      dto.decision === 'APPROVE'
        ? 'APPROVED'
        : dto.decision === 'REQUEST_CHANGES'
          ? 'DISCUSSION'
          : null;
    const stage = stageKind ? stages.find((s) => s.kind === stageKind)! : null;
    // Only one of two simultaneous decisions can win
    const claimed = await this.prisma.workspaceIdea.updateMany({
      where: { id: idea.id, reviewStatus: 'PENDING' },
      data: {
        reviewStatus: status,
        ...(stage ? { stageId: stage.id, status: this.core.statusFor(stage.kind) } : {}),
      },
    });
    if (claimed.count !== 1) {
      throw new ConflictException({
        code: 'NOT_AWAITING_REVIEW',
        message: 'This idea has already been reviewed.',
      });
    }
    const request = await this.prisma.approvalRequest.findUnique({
      where: { id: idea.approvalRequestId },
    });
    const version = request!.submissionVersion;
    await this.prisma.approvalDecision.create({
      data: {
        requestId: request!.id,
        stageIndex: 1,
        approverId: userId,
        decision: dto.decision,
        submissionVersion: version,
        comment,
        rejectionReason: dto.decision === 'REJECT' ? comment : null,
        revisionInstructions: dto.decision === 'REQUEST_CHANGES' ? comment : null,
      },
    });
    await this.prisma.approvalRequest.update({
      where: { id: request!.id },
      data: {
        status,
        resolvedAt: new Date(),
        resolvedById: userId,
        ...(dto.decision === 'REJECT' ? { rejectionReason: comment } : {}),
        ...(dto.decision === 'REQUEST_CHANGES' ? { revisionNotes: comment } : {}),
      },
    });
    await this.audit(
      idea,
      request!.id,
      userId,
      `DECISION_${dto.decision}`,
      'PENDING',
      status,
      comment || undefined,
    );
    await this.core.touch(idea, userId, status);
    await this.core.notify(
      idea.id,
      [idea.authorId, idea.assigneeId, ...(await this.core.followerIds(idea.id))],
      userId,
      {
        type: `IDEA_${status}`,
        title:
          dto.decision === 'APPROVE'
            ? 'Idea approved'
            : dto.decision === 'REJECT'
              ? 'Idea rejected'
              : 'Changes requested on an idea',
        body: comment ? `${idea.title}: ${comment}` : idea.title,
      },
    );
    if (dto.decision === 'APPROVE') await this.conversion.onApproved(idea.id);
    return { reviewStatus: status };
  }

  async history(userId: string, workspaceId: string, ideaId: string) {
    await this.core.context(userId, workspaceId, ideaId);
    const requests = await this.prisma.approvalRequest.findMany({
      where: { workspaceId, module: 'IDEA', entityId: ideaId },
      include: { auditLogs: { orderBy: { createdAt: 'desc' } } },
    });
    const logs = requests
      .flatMap((r) => r.auditLogs)
      .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
    const people = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(logs.map((l) => l.actorId))] } },
      select: { id: true, displayName: true, avatarUrl: true },
    });
    return logs.map((l) => ({
      id: l.id,
      action: l.action,
      status: l.toState,
      comment: l.notes,
      createdAt: l.createdAt,
      actor: people.find((p) => p.id === l.actorId) || null,
    }));
  }
}
