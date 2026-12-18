import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { decideLinkedApproval } from '../../approvals/services/linked-approval.helper';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  assertAuthoritativeLinkedApproval,
  computeRecommendationReviewPayloadHash,
  deterministicHrEventId,
  submitLinkedApprovalInTx,
} from '../domain/hr-approval-consistency';
import { assertPayrollMakerCheckerIndependence } from '../domain/payroll-maker-checker';
import {
  AcknowledgeReviewDto,
  AddPipCheckInDto,
  CreatePerformanceCycleDto,
  CreatePipDto,
  DecidePerformanceRecommendationDto,
  LaunchCycleReviewsDto,
  SubmitManagerAssessmentDto,
  SubmitPeerFeedbackDto,
  SubmitPerformanceRecommendationDto,
  SubmitSelfAssessmentDto,
  UpsertEmployeeGoalDto,
} from '../dto/hrms-lifecycle.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService, LogHrmsAuditInput } from './hrms-audit.service';

export const DEFAULT_RATING_SCALE = [
  { value: 1, label: 'Needs Improvement', description: 'Below role expectations' },
  { value: 2, label: 'Developing', description: 'Partially meets expectations' },
  { value: 3, label: 'Meets Expectations', description: 'Consistently delivers role expectations' },
  { value: 4, label: 'Exceeds Expectations', description: 'Frequently exceeds impact targets' },
  { value: 5, label: 'Outstanding', description: 'Exceptional leadership and impact' },
];

export const DEFAULT_CRITERIA_TEMPLATE = [
  { key: 'DELIVERY', label: 'Goal & Outcome Delivery', weightPct: 40 },
  { key: 'QUALITY', label: 'Execution Quality & Craft', weightPct: 25 },
  { key: 'COLLABORATION', label: 'Collaboration & Communication', weightPct: 20 },
  { key: 'GROWTH', label: 'Ownership & Growth Mindset', weightPct: 15 },
];

export function computeWeightedReferenceScore(
  criteria: Array<{ key: string; weightPct: number }>,
  scores: Record<string, number>,
): number | null {
  let weightedSum = 0;
  let weightTotal = 0;
  for (const c of criteria) {
    const val = Number(scores[c.key]);
    if (!Number.isNaN(val) && val > 0 && c.weightPct > 0) {
      weightedSum += val * c.weightPct;
      weightTotal += c.weightPct;
    }
  }
  if (weightTotal <= 0) return null;
  return Number((weightedSum / weightTotal).toFixed(2));
}

@Injectable()
export class HrmsPerformanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    @Optional()
    @Inject(forwardRef(() => ApprovalEngineService))
    private readonly approvalEngine?: ApprovalEngineService,
    @Optional() private readonly notifications?: NotificationEngineService,
  ) {}

  private async runInTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
    if (typeof (this.prisma as any).$transaction === 'function') {
      return this.prisma.$transaction(fn);
    }
    return fn(this.prisma as unknown as Prisma.TransactionClient);
  }

  private async acquirePerfLock(tx: Prisma.TransactionClient, workspaceId: string, reviewId: string): Promise<void> {
    if (typeof (tx as any).$executeRaw === 'function') {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`hrms_perf:${workspaceId}`}), hashtext(${reviewId}))`;
    }
  }

  private async logAuditInTx(tx: Prisma.TransactionClient, input: LogHrmsAuditInput): Promise<void> {
    if (typeof (this.audit as any).logInTx === 'function' && (tx as any).hrmsAuditLog) {
      await this.audit.logInTx(tx, input);
    } else if (typeof (this.audit as any).log === 'function') {
      await this.audit.log(input);
    }
  }

  private async recordOutboxInTx(
    tx: Prisma.TransactionClient,
    params: {
      eventId: string;
      workspaceId: string;
      eventType: string;
      aggregateType: string;
      aggregateId: string;
      actorId?: string | null;
      data: Record<string, unknown>;
    },
  ): Promise<void> {
    if (typeof (tx as any).outboxEvent?.createMany === 'function') {
      const fullEvent = {
        eventId: params.eventId,
        eventType: params.eventType,
        eventVersion: 1,
        occurredAt: new Date().toISOString(),
        organizationId: null,
        workspaceId: params.workspaceId,
        actorId: params.actorId || null,
        resourceType: params.aggregateType,
        resourceId: params.aggregateId,
        resourceVersion: 1,
        correlationId: params.eventId,
        data: params.data,
      };
      await (tx as any).outboxEvent.createMany({
        data: [
          {
            id: params.eventId,
            workspaceId: params.workspaceId,
            eventType: params.eventType,
            eventVersion: 1,
            aggregateType: params.aggregateType.toUpperCase(),
            aggregateId: params.aggregateId,
            aggregateVersion: 1,
            payload: JSON.stringify(fullEvent),
            status: 'PENDING',
          },
        ],
        skipDuplicates: true,
      });
    }
  }

  // ---- Cycles ----

  async listCycles(actorId: string, workspaceId: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_VIEW, {
      feature: 'hrms_performance',
      allowSelfServiceWhenRestricted: true,
    });
    return this.prisma.hrmsPerformanceCycle.findMany({
      where: { workspaceId },
      include: { _count: { select: { reviews: true, goals: true } } },
      orderBy: { periodStart: 'desc' },
    });
  }

  async upsertCycle(actorId: string, workspaceId: string, dto: CreatePerformanceCycleDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_MANAGE, {
      write: true,
      feature: 'hrms_performance',
    });
    const code = dto.code.trim().toUpperCase();
    const criteria = dto.criteriaTemplateJson?.length ? dto.criteriaTemplateJson : DEFAULT_CRITERIA_TEMPLATE;
    const totalWeight = criteria.reduce((acc, c) => acc + Number(c.weightPct || 0), 0);
    if (Math.round(totalWeight) !== 100) {
      throw new BadRequestException({
        code: 'INVALID_CRITERIA_WEIGHTS',
        message: `Evaluation criteria weights must sum to 100% (currently ${totalWeight}%).`,
      });
    }

    const data = {
      name: dto.name.trim(),
      cycleType: (dto.cycleType || 'QUARTERLY').toUpperCase(),
      periodStart: new Date(dto.periodStart),
      periodEnd: new Date(dto.periodEnd),
      selfReviewDueDate: dto.selfReviewDueDate ? new Date(dto.selfReviewDueDate) : null,
      managerReviewDueDate: dto.managerReviewDueDate ? new Date(dto.managerReviewDueDate) : null,
      status: (dto.status || 'ACTIVE').toUpperCase(),
      ratingScaleJson: (dto.ratingScaleJson?.length ? dto.ratingScaleJson : DEFAULT_RATING_SCALE) as Prisma.InputJsonValue,
      criteriaTemplateJson: criteria as Prisma.InputJsonValue,
      enable360PeerFeedback: dto.enable360PeerFeedback ?? true,
      includeTaskInsights: dto.includeTaskInsights ?? true,
    };

    if (dto.id) {
      const existing = await this.prisma.hrmsPerformanceCycle.findFirst({ where: { id: dto.id, workspaceId } });
      if (!existing) throw new NotFoundException({ code: 'CYCLE_NOT_FOUND', message: 'Performance cycle not found in this workspace.' });
    }

    const row = dto.id
      ? await this.prisma.hrmsPerformanceCycle.update({ where: { id: dto.id }, data })
      : await this.prisma.hrmsPerformanceCycle.upsert({
          where: { workspaceId_code: { workspaceId, code } },
          create: { workspaceId, code, createdById: actorId, ...data },
          update: data,
        });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PERFORMANCE',
      action: 'CYCLE_SAVED',
      resourceType: 'HrmsPerformanceCycle',
      resourceId: row.id,
      summary: `Saved performance cycle ${row.code} (${row.name})`,
    });
    return row;
  }

  async launchCycleReviews(actorId: string, workspaceId: string, cycleId: string, dto: LaunchCycleReviewsDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_MANAGE, {
      write: true,
      feature: 'hrms_performance',
    });
    const cycle = await this.prisma.hrmsPerformanceCycle.findFirst({ where: { id: cycleId, workspaceId } });
    if (!cycle) throw new NotFoundException({ code: 'CYCLE_NOT_FOUND', message: 'Performance cycle not found.' });

    const employees = await this.prisma.employee.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        archivedAt: null,
        status: { in: ['ACTIVE', 'PROBATION', 'CONTRACTUAL', 'INTERNSHIP'] },
        ...(dto.employeeIds?.length ? { id: { in: dto.employeeIds } } : {}),
      },
      select: { id: true, fullName: true, userId: true, primaryManagerEmployeeId: true },
    });

    let createdCount = 0;
    for (const emp of employees) {
      const existing = await this.prisma.hrmsPerformanceReview.findUnique({
        where: { cycleId_employeeId: { cycleId: cycle.id, employeeId: emp.id } },
      });
      if (existing) continue;
      await this.prisma.hrmsPerformanceReview.create({
        data: {
          workspaceId,
          cycleId: cycle.id,
          employeeId: emp.id,
          reviewerEmployeeId: emp.primaryManagerEmployeeId || null,
          status: 'PENDING_SELF',
          peerFeedbackJson: [],
        },
      });
      createdCount++;
    }

    await this.prisma.hrmsPerformanceCycle.update({ where: { id: cycle.id }, data: { status: 'ACTIVE' } });
    await this.audit.log({
      workspaceId,
      actorId,
      category: 'PERFORMANCE',
      action: 'CYCLE_REVIEWS_LAUNCHED',
      resourceType: 'HrmsPerformanceCycle',
      resourceId: cycle.id,
      summary: `Launched ${createdCount} performance reviews for cycle ${cycle.name}`,
    });
    return { cycleId: cycle.id, createdCount };
  }

  // ---- Goals (OKRs / KPIs / KRAs) ----

  async listGoals(actorId: string, workspaceId: string, filters?: { employeeId?: string; cycleId?: string }) {
    const { scope } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_VIEW, {
      feature: 'hrms_performance',
      allowSelfServiceWhenRestricted: true,
    });
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visibleIds !== null && visibleIds.length === 0) return [];

    return this.prisma.hrmsEmployeeGoal.findMany({
      where: {
        workspaceId,
        ...(visibleIds !== null
          ? { employeeId: filters?.employeeId ? (visibleIds.includes(filters.employeeId) ? filters.employeeId : '__none__') : { in: visibleIds } }
          : filters?.employeeId
            ? { employeeId: filters.employeeId }
            : {}),
        ...(filters?.cycleId ? { cycleId: filters.cycleId } : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true, designation: true } },
        cycle: { select: { id: true, code: true, name: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
  }

  async upsertGoal(actorId: string, workspaceId: string, dto: UpsertEmployeeGoalDto) {
    const { scope, isOwner } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_VIEW, {
      write: true,
      feature: 'hrms_performance',
      allowSelfServiceWhenRestricted: true,
    });
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const canManage = isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_MANAGE));
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    let employeeId = dto.employeeId || actorEmp?.id;
    if (!employeeId) throw new BadRequestException({ code: 'EMPLOYEE_REQUIRED', message: 'employeeId is required.' });
    const targetEmp = await this.prisma.employee.findFirst({
      where: { id: employeeId, workspaceId, deletedAt: null },
      select: { id: true, userId: true },
    });
    if (!targetEmp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found in this workspace.' });
    employeeId = targetEmp.id;
    if (!canManage && targetEmp.userId !== actorId) {
      throw new ForbiddenException({ code: 'GOAL_WRITE_FORBIDDEN', message: 'You can only manage goals for yourself.' });
    }
    if (canManage && visibleIds !== null && !visibleIds.includes(employeeId)) {
      throw new ForbiddenException({ code: 'OUT_OF_SCOPE', message: 'Employee is outside your performance scope.' });
    }
    if (dto.id) {
      const existingGoal = await this.prisma.hrmsEmployeeGoal.findFirst({
        where: { id: dto.id, workspaceId },
        include: { employee: { select: { userId: true } } },
      });
      if (!existingGoal) throw new NotFoundException({ code: 'GOAL_NOT_FOUND', message: 'Goal not found in this workspace.' });
      if (!canManage && existingGoal.employee?.userId !== actorId) {
        throw new ForbiddenException({ code: 'GOAL_WRITE_FORBIDDEN', message: 'You cannot edit another employee\'s goal.' });
      }
      if (canManage && visibleIds !== null && !visibleIds.includes(existingGoal.employeeId)) {
        throw new ForbiddenException({ code: 'OUT_OF_SCOPE', message: 'Goal is outside your performance scope.' });
      }
    }

    const progressPct =
      dto.progressPct !== undefined
        ? dto.progressPct
        : dto.targetValue && dto.targetValue > 0 && dto.currentValue !== undefined
          ? Math.min(100, Math.max(0, Number(((dto.currentValue / dto.targetValue) * 100).toFixed(2))))
          : 0;

    const data = {
      cycleId: dto.cycleId || null,
      goalType: (dto.goalType || 'OKR').toUpperCase(),
      title: dto.title.trim(),
      description: dto.description?.trim() || null,
      weightPct: new Prisma.Decimal(dto.weightPct ?? 0),
      targetMetric: dto.targetMetric?.trim() || null,
      targetValue: dto.targetValue !== undefined ? new Prisma.Decimal(dto.targetValue) : null,
      currentValue: dto.currentValue !== undefined ? new Prisma.Decimal(dto.currentValue) : null,
      unit: dto.unit?.trim() || null,
      progressPct: new Prisma.Decimal(progressPct),
      dueDate: dto.dueDate ? new Date(dto.dueDate) : null,
      status: (dto.status || (progressPct >= 100 ? 'COMPLETED' : 'ON_TRACK')).toUpperCase(),
    };

    const row = dto.id
      ? await this.prisma.hrmsEmployeeGoal.update({ where: { id: dto.id }, data })
      : await this.prisma.hrmsEmployeeGoal.create({
          data: { workspaceId, employeeId, createdById: actorId, ...data },
        });
    return row;
  }

  // ---- Reviews (Self, Manager, 360 Peer, Calibration, Recommendations) ----

  async listReviews(actorId: string, workspaceId: string, filters?: { cycleId?: string; employeeId?: string }) {
    const { scope } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_VIEW, {
      feature: 'hrms_performance',
      allowSelfServiceWhenRestricted: true,
    });
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visibleIds !== null && visibleIds.length === 0) return [];

    const rows = await this.prisma.hrmsPerformanceReview.findMany({
      where: {
        workspaceId,
        ...(filters?.cycleId ? { cycleId: filters.cycleId } : {}),
        ...(visibleIds !== null
          ? { employeeId: filters?.employeeId ? (visibleIds.includes(filters.employeeId) ? filters.employeeId : '__none__') : { in: visibleIds } }
          : filters?.employeeId
            ? { employeeId: filters.employeeId }
            : {}),
      },
      include: {
        cycle: { select: { id: true, code: true, name: true, cycleType: true, criteriaTemplateJson: true, ratingScaleJson: true, enable360PeerFeedback: true, includeTaskInsights: true } },
        employee: { select: { id: true, userId: true, employeeCode: true, fullName: true, designation: true, department: { select: { name: true } } } },
        reviewer: { select: { id: true, employeeCode: true, fullName: true } },
      },
      orderBy: { updatedAt: 'desc' },
    });
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    return rows.map((row) => {
      if (row.employeeId !== actorEmp?.id) return row;
      const published = ['PUBLISHED', 'ACKNOWLEDGED'].includes(row.status);
      const peers = Array.isArray(row.peerFeedbackJson) ? (row.peerFeedbackJson as any[]) : [];
      return {
        ...row,
        // Until it is published the employee sees only what they wrote; anonymous peers stay anonymous afterwards
        finalRating: published ? row.finalRating : null,
        managerAssessmentJson: published ? row.managerAssessmentJson : null,
        peerFeedbackJson: published
          ? peers.map((p) => (p?.anonymousToEmployee ? { ...p, providerUserId: null, providerName: 'Peer Reviewer (Anonymous)' } : p))
          : null,
      };
    });
  }

  /** Only the person who is reviewed writes their own part of the review. */
  private async assertOwnReview(actorId: string, workspaceId: string, review: { employeeId: string }) {
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    if (!actorEmp || actorEmp.id !== review.employeeId) {
      throw new ForbiddenException({ code: 'REVIEW_NOT_YOURS', message: 'Only the reviewed employee can do this.' });
    }
  }

  async submitSelfAssessment(actorId: string, workspaceId: string, reviewId: string, dto: SubmitSelfAssessmentDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_VIEW, {
      write: true,
      feature: 'hrms_performance',
      allowSelfServiceWhenRestricted: true,
    });
    const review = await this.prisma.hrmsPerformanceReview.findFirst({
      where: { id: reviewId, workspaceId },
      include: { cycle: true },
    });
    if (!review) throw new NotFoundException({ code: 'REVIEW_NOT_FOUND', message: 'Performance review not found.' });
    await this.assertOwnReview(actorId, workspaceId, review);

    const criteria = (review.cycle.criteriaTemplateJson as Array<{ key: string; weightPct: number }>) || DEFAULT_CRITERIA_TEMPLATE;
    const weightedReferenceScore = computeWeightedReferenceScore(criteria, dto.criteriaScores);

    return this.prisma.hrmsPerformanceReview.update({
      where: { id: review.id },
      data: {
        status: review.status === 'PENDING_SELF' ? 'PENDING_MANAGER' : review.status,
        selfAssessmentJson: {
          criteriaScores: dto.criteriaScores,
          weightedReferenceScore,
          summary: dto.summary.trim(),
          achievements: dto.achievements?.trim() || null,
          growthGoals: dto.growthGoals?.trim() || null,
          submittedById: actorId,
          submittedAt: new Date().toISOString(),
        } as Prisma.InputJsonValue,
      },
    });
  }

  async submitPeerFeedback(actorId: string, workspaceId: string, reviewId: string, dto: SubmitPeerFeedbackDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_VIEW, {
      write: true,
      feature: 'hrms_performance',
      allowSelfServiceWhenRestricted: true,
    });
    const review = await this.prisma.hrmsPerformanceReview.findFirst({
      where: { id: reviewId, workspaceId },
      include: { cycle: true },
    });
    if (!review) throw new NotFoundException({ code: 'REVIEW_NOT_FOUND', message: 'Performance review not found.' });
    if (!review.cycle.enable360PeerFeedback) {
      throw new BadRequestException({ code: 'PEER_FEEDBACK_DISABLED', message: '360-degree peer feedback is disabled for this cycle.' });
    }
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    if (actorEmp?.id === review.employeeId) {
      throw new ForbiddenException({ code: 'PEER_FEEDBACK_OWN_REVIEW', message: 'You cannot give peer feedback on your own review.' });
    }
    const existing = Array.isArray(review.peerFeedbackJson) ? [...(review.peerFeedbackJson as any[])] : [];
    existing.push({
      id: `peer-${Date.now()}`,
      providerUserId: actorId,
      providerName: dto.anonymousToEmployee ? 'Peer Reviewer (Anonymous)' : actorEmp?.fullName || 'Peer Reviewer',
      relationship: dto.relationship || 'PEER',
      criteriaScores: dto.criteriaScores || {},
      strengths: dto.strengths.trim(),
      improvements: dto.improvements?.trim() || null,
      anonymousToEmployee: Boolean(dto.anonymousToEmployee),
      submittedAt: new Date().toISOString(),
    });
    await this.prisma.hrmsPerformanceReview.update({
      where: { id: review.id },
      data: { peerFeedbackJson: existing as Prisma.InputJsonValue },
    });
    // A peer gives feedback; the rest of the review is not theirs to read
    return { id: review.id, submitted: true };
  }

  async submitManagerAssessment(actorId: string, workspaceId: string, reviewId: string, dto: SubmitManagerAssessmentDto) {
    const auth = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_VIEW, {
      write: true,
      feature: 'hrms_performance',
    });
    const review = await this.prisma.hrmsPerformanceReview.findFirst({
      where: { id: reviewId, workspaceId },
      include: { cycle: true, employee: { select: { id: true, fullName: true, userId: true } } },
    });
    if (!review) throw new NotFoundException({ code: 'REVIEW_NOT_FOUND', message: 'Performance review not found.' });
    if (review.employee.userId === actorId) {
      throw new ForbiddenException({ code: 'SELF_APPROVAL_DISALLOWED', message: 'You cannot rate your own performance.' });
    }
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const isReviewer = Boolean(actorEmp && review.reviewerEmployeeId === actorEmp.id);
    if (!isReviewer) await this.access.assertEmployeeInScope(actorId, workspaceId, auth.scope, review.employee, 'OUT_OF_SCOPE');

    const criteria = (review.cycle.criteriaTemplateJson as Array<{ key: string; weightPct: number }>) || DEFAULT_CRITERIA_TEMPLATE;
    const weightedReferenceScore = computeWeightedReferenceScore(criteria, dto.criteriaScores);
    const nextStatus = dto.publishNow ? 'PUBLISHED' : 'PENDING_CALIBRATION';

    const updated = await this.prisma.hrmsPerformanceReview.update({
      where: { id: review.id },
      data: {
        status: nextStatus,
        finalRating: new Prisma.Decimal(dto.finalRating),
        publishedAt: dto.publishNow ? new Date() : review.publishedAt,
        managerAssessmentJson: {
          criteriaScores: dto.criteriaScores,
          weightedReferenceScore,
          finalRatingEnteredByHuman: dto.finalRating,
          summary: dto.summary.trim(),
          strengths: dto.strengths?.trim() || null,
          growthAreas: dto.growthAreas?.trim() || null,
          developmentPlan: dto.developmentPlan?.trim() || null,
          meetingDate: dto.meetingDate || null,
          meetingNotes: dto.meetingNotes?.trim() || null,
          submittedById: actorId,
          submittedAt: new Date().toISOString(),
        } as Prisma.InputJsonValue,
      },
    });

    if (dto.publishNow && this.notifications && review.employee.userId) {
      await this.notifications
        .dispatch({
          eventKey: 'hrms.performance.review_published',
          workspaceId,
          actorId,
          resourceType: 'HrmsPerformanceReview',
          resourceId: review.id,
          targetUserId: review.employee.userId,
          variables: {
            employee_name: review.employee.fullName,
            cycle_name: review.cycle.name,
            review_status: 'PUBLISHED',
          },
        })
        .catch(() => null);
    }

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: review.employeeId,
      category: 'PERFORMANCE',
      action: dto.publishNow ? 'REVIEW_PUBLISHED' : 'MANAGER_ASSESSMENT_SUBMITTED',
      resourceType: 'HrmsPerformanceReview',
      resourceId: review.id,
      summary: `Manager assessment recorded for ${review.employee.fullName} (rating: ${dto.finalRating})`,
    });
    return updated;
  }

  async acknowledgeReview(actorId: string, workspaceId: string, reviewId: string, dto: AcknowledgeReviewDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_VIEW, {
      write: true,
      feature: 'hrms_performance',
      allowSelfServiceWhenRestricted: true,
    });
    const review = await this.prisma.hrmsPerformanceReview.findFirst({ where: { id: reviewId, workspaceId } });
    if (!review) throw new NotFoundException({ code: 'REVIEW_NOT_FOUND', message: 'Performance review not found.' });
    await this.assertOwnReview(actorId, workspaceId, review);
    if (!['PUBLISHED', 'ACKNOWLEDGED'].includes(review.status)) {
      throw new BadRequestException({ code: 'REVIEW_NOT_PUBLISHED', message: 'This review has not been published yet.' });
    }
    return this.prisma.hrmsPerformanceReview.update({
      where: { id: review.id },
      data: {
        status: 'ACKNOWLEDGED',
        employeeAcknowledgedAt: new Date(),
        employeeComments: dto.employeeComments?.trim() || null,
      },
    });
  }

  /**
   * Optional Task Performance Insights — strictly read-only advisory reference.
   * Never automatically computes or mutates employee performance ratings.
   */
  async getEmployeeTaskInsights(
    actorId: string,
    workspaceId: string,
    employeeId: string,
    from?: string,
    to?: string,
  ) {
    const { state } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_VIEW, {
      feature: 'hrms_performance',
    });
    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, workspaceId, deletedAt: null },
      select: { id: true, fullName: true, userId: true },
    });
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });

    const disclaimer =
      'Advisory context only: Task completion metrics provide factual workload context and never automatically determine or calculate performance ratings.';

    if (!state.features.tasksModuleSubscribed || !emp.userId) {
      return {
        available: false,
        tasksModuleSubscribed: state.features.tasksModuleSubscribed,
        employeeId: emp.id,
        metrics: null,
        disclaimer,
      };
    }

    const fromDate = from ? new Date(from) : new Date(Date.now() - 90 * 86_400_000);
    const toDate = to ? new Date(to) : new Date();
    const tasks = await this.prisma.task.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        createdAt: { gte: fromDate, lte: toDate },
        OR: [
          { ownerId: emp.userId },
          { primaryAssigneeId: emp.userId },
          { assignments: { some: { userId: emp.userId } } },
        ],
      },
      select: { id: true, completedAt: true, dueDate: true },
    });

    const totalAssigned = tasks.length;
    const completedCount = tasks.filter((t) => Boolean(t.completedAt)).length;
    const completedOnTimeCount = tasks.filter(
      (t) => t.completedAt && (!t.dueDate || t.completedAt <= t.dueDate),
    ).length;
    const overdueOpenCount = tasks.filter(
      (t) => !t.completedAt && t.dueDate && t.dueDate < new Date(),
    ).length;

    return {
      available: true,
      tasksModuleSubscribed: true,
      employeeId: emp.id,
      period: { from: fromDate.toISOString(), to: toDate.toISOString() },
      metrics: {
        totalAssigned,
        completedCount,
        completedOnTimeCount,
        overdueOpenCount,
      },
      autoRatingApplied: false,
      disclaimer,
    };
  }

  // ---- Promotion / Increment / Role Change Recommendations ----

  async submitRecommendation(actorId: string, workspaceId: string, reviewId: string, dto: SubmitPerformanceRecommendationDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PERFORMANCE_MANAGE, PermissionKey.HRMS_PERFORMANCE_VIEW],
      { write: true, feature: 'hrms_performance' },
    );

    const idemKey = dto.idempotencyKey?.trim() || null;

    const result = await this.runInTransaction(async (tx) => {
      await this.acquirePerfLock(tx, workspaceId, reviewId);

      const review = await tx.hrmsPerformanceReview.findFirst({
        where: { id: reviewId, workspaceId },
        include: { employee: true },
      });
      if (!review) throw new NotFoundException({ code: 'REVIEW_NOT_FOUND', message: 'Performance review not found.' });

      const canManage =
        auth.isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_MANAGE));
      if (!canManage) {
        if (review.employee.userId === actorId) {
          throw new BadRequestException({ code: 'SELF_RECOMMENDATION_FORBIDDEN', message: 'You cannot submit a promotion or increment recommendation for yourself.' });
        }
        const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, auth.scope);
        if (visible !== null && !visible.includes(review.employeeId)) {
          throw new NotFoundException({ code: 'REVIEW_NOT_FOUND', message: 'Performance review not found in your team scope.' });
        }
      }

      const prevPayload = (review.recommendationPayloadJson as Record<string, any> | null) || null;
      if (idemKey && prevPayload?.idempotencyKey === idemKey) {
        if (
          review.recommendationType !== dto.recommendationType ||
          (prevPayload.proposedDesignationId || null) !== (dto.proposedDesignationId || null) ||
          (prevPayload.proposedDepartmentId || null) !== (dto.proposedDepartmentId || null) ||
          Number(prevPayload.proposedIncrementPct ?? -1) !== Number(dto.proposedIncrementPct ?? -1)
        ) {
          throw new ConflictException({
            code: 'IDEMPOTENCY_KEY_CONFLICT',
            message: 'Idempotency key was already used for a different recommendation payload.',
          });
        }
        return review;
      }

      if (review.recommendationStatus === 'PENDING_APPROVAL') {
        throw new ConflictException({
          code: 'RECOMMENDATION_APPROVAL_PENDING',
          message: 'An appraisal recommendation is already pending approval. Withdraw it before submitting a new one.',
        });
      }
      if (['APPROVED', 'APPLIED'].includes(review.recommendationStatus)) {
        throw new ConflictException({
          code: 'RECOMMENDATION_ALREADY_DECIDED',
          message: `Appraisal recommendation is already ${review.recommendationStatus}.`,
        });
      }

      const cycleVersion = Number(prevPayload?.cycleVersion || 0) + 1;
      const reviewPayloadHash = computeRecommendationReviewPayloadHash({
        workspaceId,
        reviewId: review.id,
        employeeId: review.employeeId,
        recommendationType: dto.recommendationType,
        proposedDesignationId: dto.proposedDesignationId || null,
        proposedDepartmentId: dto.proposedDepartmentId || null,
        proposedIncrementPct: dto.proposedIncrementPct ?? null,
        effectiveDate: dto.effectiveDate || null,
        cycleVersion,
      });

      const approvalIdemKey = idemKey
        ? `hrms_perf_rec:${workspaceId}:${review.id}:${idemKey}`
        : `hrms_perf_rec:${workspaceId}:${review.id}:c${cycleVersion}:${crypto.randomBytes(4).toString('hex')}`;

      const payloadJson = {
        proposedDesignationId: dto.proposedDesignationId || null,
        proposedDepartmentId: dto.proposedDepartmentId || null,
        proposedIncrementPct: dto.proposedIncrementPct ?? null,
        effectiveDate: dto.effectiveDate || null,
        justification: dto.justification.trim(),
        proposedById: actorId,
        proposedAt: new Date().toISOString(),
        cycleVersion,
        reviewPayloadHash,
        idempotencyKey: idemKey,
      };

      await tx.hrmsPerformanceReview.update({
        where: { id: review.id },
        data: {
          recommendationType: dto.recommendationType,
          recommendationStatus: 'PENDING_APPROVAL',
          recommendationApprovalId: null,
          recommendationPayloadJson: payloadJson as Prisma.InputJsonValue,
        },
      });

      const submitRes = await submitLinkedApprovalInTx(
        this.approvalEngine as any,
        actorId,
        {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `perf_rec:${review.id}`,
          module: 'HRMS',
          entityType: 'HRMS_PERFORMANCE_RECOMMENDATION',
          entityId: review.id,
          departmentId: review.employee.departmentId || null,
          title: `Appraisal Recommendation (${dto.recommendationType}) for ${review.employee.fullName}`,
          remarks: dto.justification,
          idempotencyKey: approvalIdemKey,
          pendingChange: {
            type: 'HRMS_WORKFORCE',
            entityType: 'HRMS_PERFORMANCE_RECOMMENDATION',
            entityId: review.id,
            cycleVersion,
            reviewPayloadHash,
            submittedByUserId: actorId,
          },
          skipReadiness: true,
        },
        tx,
      );

      if (submitRes.mode === 'WORKFLOW_LINKED' && submitRes.request) {
        if (submitRes.request.workspaceId && submitRes.request.workspaceId !== workspaceId) {
          throw new ForbiddenException({
            code: 'APPROVAL_LINKAGE_MISMATCH',
            message: 'Linked approval request workspace mismatch.',
          });
        }
        await tx.hrmsPerformanceReview.update({
          where: { id: review.id },
          data: { recommendationApprovalId: submitRes.request.id },
        });
      }

      const finalReview = await tx.hrmsPerformanceReview.findUniqueOrThrow({ where: { id: review.id } });

      await this.logAuditInTx(tx, {
        workspaceId,
        actorId,
        employeeId: review.employeeId,
        category: 'PERFORMANCE',
        action: 'RECOMMENDATION_SUBMITTED',
        resourceType: 'HrmsPerformanceReview',
        resourceId: review.id,
        summary: `Submitted ${dto.recommendationType} recommendation for ${review.employee.fullName}`,
        metadata: {
          cycleVersion,
          reviewPayloadHash,
          linkedWorkflowMode: submitRes.mode,
          approvalRequestId: finalReview.recommendationApprovalId || null,
          idempotencyKey: idemKey,
        },
      });

      return finalReview;
    });

    if (result.recommendationApprovalId && typeof this.approvalEngine?.applyQueued === 'function') {
      await this.approvalEngine.applyQueued(result.recommendationApprovalId).catch(() => undefined);
    }

    return result;
  }

  async withdrawRecommendation(actorId: string, workspaceId: string, reviewId: string, reason?: string) {
    await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_PERFORMANCE_MANAGE, PermissionKey.HRMS_PERFORMANCE_VIEW],
      { write: true, feature: 'hrms_performance' },
    );

    let withdrawnReqId: string | null = null;
    const cancelled = await this.runInTransaction(async (tx) => {
      await this.acquirePerfLock(tx, workspaceId, reviewId);
      const review = await tx.hrmsPerformanceReview.findFirst({
        where: { id: reviewId, workspaceId },
        include: { employee: { select: { id: true, userId: true } } },
      });
      if (!review) throw new NotFoundException({ code: 'REVIEW_NOT_FOUND', message: 'Performance review not found.' });

      const payload = (review.recommendationPayloadJson as Record<string, any> | null) || {};
      const canWithdraw =
        payload.proposedById === actorId ||
        (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_MANAGE));
      if (!canWithdraw) {
        throw new ForbiddenException({ code: 'WITHDRAWAL_FORBIDDEN', message: 'You cannot withdraw this recommendation.' });
      }
      if (review.recommendationStatus !== 'PENDING_APPROVAL') {
        throw new ConflictException({
          code: 'RECOMMENDATION_ALREADY_DECIDED',
          message: `Recommendation is already in status ${review.recommendationStatus}.`,
        });
      }

      const claim = await tx.hrmsPerformanceReview.updateMany({
        where: { id: review.id, workspaceId, recommendationStatus: 'PENDING_APPROVAL' },
        data: { recommendationStatus: 'CANCELLED' },
      });
      if (claim.count !== 1) {
        throw new ConflictException({ code: 'RECOMMENDATION_ALREADY_DECIDED', message: 'Recommendation was decided concurrently.' });
      }

      if (review.recommendationApprovalId) {
        const req = await tx.approvalRequest.findFirst({
          where: { id: review.recommendationApprovalId, workspaceId },
        });
        if (req && !['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED', 'WITHDRAWN', 'CANCELLED'].includes(req.status)) {
          throw new ConflictException({
            code: 'APPROVAL_ALREADY_RESOLVED',
            message: 'Linked approval request was already decided concurrently.',
          });
        }
        withdrawnReqId = review.recommendationApprovalId;
      }

      await this.logAuditInTx(tx, {
        workspaceId,
        actorId,
        employeeId: review.employeeId,
        category: 'PERFORMANCE',
        action: 'RECOMMENDATION_CANCELLED',
        resourceType: 'HrmsPerformanceReview',
        resourceId: review.id,
        summary: `Withdrew performance recommendation for review ${review.id}`,
        metadata: { reason: reason?.trim() || null },
      });

      return tx.hrmsPerformanceReview.findUniqueOrThrow({ where: { id: review.id } });
    });

    if (withdrawnReqId && this.approvalEngine) {
      await this.approvalEngine.withdraw(actorId, withdrawnReqId, reason?.trim() || 'Recommendation withdrawn').catch(() => undefined);
    }

    return cancelled;
  }

  async decideRecommendation(
    actorId: string,
    workspaceId: string,
    reviewId: string,
    decisionOrDto: 'APPROVED' | 'REJECTED' | DecidePerformanceRecommendationDto,
  ) {
    const dto: DecidePerformanceRecommendationDto =
      typeof decisionOrDto === 'string' ? { decision: decisionOrDto } : decisionOrDto;

    const { scope } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_MANAGE, {
      write: true,
      feature: 'hrms_performance',
    });

    const review = await this.prisma.hrmsPerformanceReview.findFirst({
      where: { id: reviewId, workspaceId },
      include: { employee: { select: { id: true, userId: true } } },
    });
    if (!review) throw new NotFoundException({ code: 'REVIEW_NOT_FOUND', message: 'Performance review not found in this workspace.' });

    const payload = (review.recommendationPayloadJson as Record<string, any> | null) || {};
    const linkedReq =
      review.recommendationApprovalId && (this.prisma as any).approvalRequest?.findFirst
        ? await (this.prisma as any).approvalRequest.findFirst({
            where: { id: review.recommendationApprovalId, workspaceId },
            select: { requestedById: true },
          })
        : null;

    assertPayrollMakerCheckerIndependence({
      actorId,
      initiatorIds: [payload.proposedById, linkedReq?.requestedById],
      affectedEmployeeUserIds: [review.employee?.userId],
      operation: 'decideRecommendation',
    });

    const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visible !== null && !visible.includes(review.employeeId)) {
      throw new ForbiddenException({ code: 'OUT_OF_SCOPE', message: 'Appraisal recommendation is outside your authorized scope.' });
    }

    if (dto.expectedCycleVersion !== undefined && Number(payload.cycleVersion || 1) !== dto.expectedCycleVersion) {
      throw new ConflictException({
        code: 'REVIEWED_PAYLOAD_MISMATCH',
        message: 'Recommendation cycle version mismatch. Reload before deciding.',
      });
    }
    if (dto.expectedReviewHash && payload.reviewPayloadHash && dto.expectedReviewHash.trim() !== String(payload.reviewPayloadHash)) {
      throw new ConflictException({
        code: 'REVIEWED_PAYLOAD_MISMATCH',
        message: 'Recommendation payload changed after review. Reload before deciding.',
      });
    }

    if (review.recommendationStatus !== 'PENDING_APPROVAL') {
      const sameApprove = dto.decision === 'APPROVED' && ['APPROVED', 'APPLIED'].includes(review.recommendationStatus);
      const sameReject = dto.decision === 'REJECTED' && review.recommendationStatus === 'REJECTED';
      if (sameApprove || sameReject) {
        return review;
      }
      throw new ConflictException({
        code: 'RECOMMENDATION_ALREADY_DECIDED',
        message: `Appraisal recommendation is already in status ${review.recommendationStatus}.`,
      });
    }

    let linkedRequestId = review.recommendationApprovalId;
    if (review.recommendationApprovalId) {
      const linked = await decideLinkedApproval(
        { prisma: this.prisma, engine: this.approvalEngine },
        {
          actorId,
          workspaceId,
          approvalRequestId: review.recommendationApprovalId,
          expectedEntityType: 'HRMS_PERFORMANCE_RECOMMENDATION',
          expectedEntityId: review.id,
          decision: dto.decision === 'APPROVED' ? 'APPROVE' : 'REJECT',
          comment: dto.comment || null,
          idempotencyKey: dto.idempotencyKey,
        },
      );
      linkedRequestId = linked.request?.id || review.recommendationApprovalId;
      if (linked.outcome === 'IN_REVIEW') {
        const current = await this.prisma.hrmsPerformanceReview.findUniqueOrThrow({ where: { id: review.id } });
        return { ...current, approvalOutcome: 'IN_REVIEW' };
      }
    }

    return this.reconcileRecommendationApproval(review.id, dto.decision, actorId, workspaceId, {
      approvalRequestId: linkedRequestId,
      comment: dto.comment || null,
      fromLinkedDecision: Boolean(review.recommendationApprovalId),
      expectedCycleVersion: dto.expectedCycleVersion,
      expectedReviewHash: dto.expectedReviewHash,
    });
  }

  async reconcileRecommendationApproval(
    reviewId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    actorId: string | null,
    expectedWorkspaceId?: string,
    context?: {
      approvalRequestId?: string | null;
      comment?: string | null;
      fromApprovalCallback?: boolean;
      fromLinkedDecision?: boolean;
      expectedCycleVersion?: number;
      expectedReviewHash?: string;
    },
  ) {
    return this.runInTransaction(async (tx) => {
      const pre = await tx.hrmsPerformanceReview.findUnique({ where: { id: reviewId } });
      if (!pre) return null;
      if (expectedWorkspaceId && pre.workspaceId !== expectedWorkspaceId) {
        throw new ForbiddenException({
          code: 'APPROVAL_LINKAGE_MISMATCH',
          message: 'Performance recommendation does not belong to the requested workspace.',
        });
      }

      await this.acquirePerfLock(tx, pre.workspaceId, pre.id);

      const review = await tx.hrmsPerformanceReview.findUnique({
        where: { id: reviewId },
        include: { employee: true },
      });
      if (!review) return null;

      const payload = (review.recommendationPayloadJson as Record<string, any> | null) || {};

      if (!context?.fromApprovalCallback && actorId && outcome !== 'CANCELLED') {
        if (typeof (this.access as any).lockAndReassertAccess === 'function') {
          const liveAuth = await (this.access as any).lockAndReassertAccess(
            tx,
            actorId,
            review.workspaceId,
            PermissionKey.HRMS_PERFORMANCE_MANAGE,
            { write: true, feature: 'hrms_performance' },
          );
          const visible = await this.access.resolveVisibleEmployeeIds(actorId, review.workspaceId, liveAuth.scope);
          if (visible !== null && !visible.includes(review.employeeId)) {
            throw new ForbiddenException({ code: 'OUT_OF_SCOPE', message: 'Appraisal recommendation is outside your authorized scope.' });
          }
        }
        const linkedReqRow =
          review.recommendationApprovalId && (tx as any).approvalRequest?.findFirst
            ? await (tx as any).approvalRequest.findFirst({
                where: { id: review.recommendationApprovalId, workspaceId: review.workspaceId },
                select: { requestedById: true },
              })
            : null;
        assertPayrollMakerCheckerIndependence({
          actorId,
          initiatorIds: [payload.proposedById, linkedReqRow?.requestedById],
          affectedEmployeeUserIds: [review.employee?.userId],
          operation: 'reconcileRecommendationApproval',
        });
      }

      if (context?.fromApprovalCallback || review.recommendationApprovalId) {
        const targetReqId = context?.approvalRequestId || review.recommendationApprovalId;
        const req =
          targetReqId && (tx as any).approvalRequest?.findFirst
            ? await (tx as any).approvalRequest.findFirst({
                where: { id: targetReqId, workspaceId: review.workspaceId },
              })
            : null;
        assertAuthoritativeLinkedApproval(req, {
          workspaceId: review.workspaceId,
          entityType: 'HRMS_PERFORMANCE_RECOMMENDATION',
          entityId: review.id,
          expectedRequestId: review.recommendationApprovalId,
          requiredTerminalOutcome: outcome,
        });
      }

      if (context?.expectedCycleVersion !== undefined && Number(payload.cycleVersion || 1) !== context.expectedCycleVersion) {
        throw new ConflictException({
          code: 'REVIEWED_PAYLOAD_MISMATCH',
          message: 'Recommendation cycle version mismatch.',
        });
      }
      if (context?.expectedReviewHash && payload.reviewPayloadHash && context.expectedReviewHash.trim() !== String(payload.reviewPayloadHash)) {
        throw new ConflictException({
          code: 'REVIEWED_PAYLOAD_MISMATCH',
          message: 'Recommendation payload hash mismatch.',
        });
      }

      const alreadySame =
        (outcome === 'APPROVED' && ['APPROVED', 'APPLIED'].includes(review.recommendationStatus)) ||
        (outcome !== 'APPROVED' && review.recommendationStatus === outcome);
      if (alreadySame) {
        return review;
      }
      if (review.recommendationStatus !== 'PENDING_APPROVAL') {
        throw new ConflictException({
          code: 'RECOMMENDATION_ALREADY_DECIDED',
          message: `Appraisal recommendation is already in terminal state ${review.recommendationStatus}.`,
        });
      }

      const nextStatus = outcome === 'APPROVED' ? 'APPROVED' : outcome;
      const claim = await tx.hrmsPerformanceReview.updateMany({
        where: { id: review.id, workspaceId: review.workspaceId, recommendationStatus: 'PENDING_APPROVAL' },
        data: { recommendationStatus: nextStatus },
      });
      if (claim.count !== 1) {
        throw new ConflictException({
          code: 'RECOMMENDATION_ALREADY_DECIDED',
          message: 'Appraisal recommendation was decided concurrently.',
        });
      }

      let finalStatus = nextStatus;
      let nonMonetaryEffectApplied = false;

      // Apply only authorized non-monetary designation/department changes; salary increments stay separate from payroll bypasses (§31)
      if (outcome === 'APPROVED' && (payload.proposedDesignationId || payload.proposedDepartmentId)) {
        const desig = payload.proposedDesignationId
          ? await tx.hrmsDesignation.findFirst({ where: { id: payload.proposedDesignationId, workspaceId: review.workspaceId } })
          : null;
        await tx.employee.update({
          where: { id: review.employeeId },
          data: {
            ...(payload.proposedDesignationId ? { designationId: payload.proposedDesignationId, designation: desig?.name || undefined } : {}),
            ...(payload.proposedDepartmentId ? { departmentId: payload.proposedDepartmentId } : {}),
          },
        });
        await tx.hrmsEmploymentHistory.create({
          data: {
            workspaceId: review.workspaceId,
            employeeId: review.employeeId,
            changeType: review.recommendationType.includes('PROMOTION') ? 'PROMOTION' : 'DESIGNATION_CHANGE',
            effectiveDate: payload.effectiveDate ? new Date(payload.effectiveDate) : new Date(),
            reason: payload.justification || 'Performance appraisal recommendation approved',
            actorId: actorId || undefined,
          },
        });
        await tx.hrmsPerformanceReview.update({
          where: { id: review.id },
          data: { recommendationStatus: 'APPLIED' },
        });
        finalStatus = 'APPLIED';
        nonMonetaryEffectApplied = true;
      }

      const finalReview = await tx.hrmsPerformanceReview.findUniqueOrThrow({ where: { id: review.id } });

      await this.logAuditInTx(tx, {
        workspaceId: review.workspaceId,
        actorId,
        employeeId: review.employeeId,
        category: 'PERFORMANCE',
        action: `RECOMMENDATION_${finalStatus}`,
        resourceType: 'HrmsPerformanceReview',
        resourceId: review.id,
        summary: `Performance recommendation (${review.recommendationType}) ${finalStatus.toLowerCase()} for ${review.employee?.fullName || review.employeeId}`,
        metadata: {
          approvalRequestId: review.recommendationApprovalId,
          cycleVersion: payload.cycleVersion || 1,
          nonMonetaryEffectApplied,
          comment: context?.comment || null,
        },
      });

      const cycleKey = `${review.recommendationApprovalId || 'direct'}:c${payload.cycleVersion || 1}:${finalStatus}`;
      await this.recordOutboxInTx(tx, {
        eventId: deterministicHrEventId('hrms.performance.recommendation.decided', review.workspaceId, review.id, cycleKey),
        workspaceId: review.workspaceId,
        eventType: 'hrms.performance.recommendation.decided',
        aggregateType: 'hrms_performance_review',
        aggregateId: review.id,
        actorId,
        data: {
          reviewId: review.id,
          employeeId: review.employeeId,
          recommendationType: review.recommendationType,
          recommendationStatus: finalStatus,
          approvalRequestId: review.recommendationApprovalId,
          nonMonetaryEffectApplied,
        },
      });

      return finalReview;
    });
  }

  // ---- Performance Improvement Plans (PIPs) ----

  async listPips(actorId: string, workspaceId: string) {
    const { scope } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_VIEW, {
      feature: 'hrms_performance',
    });
    const visibleIds = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visibleIds !== null && visibleIds.length === 0) return [];
    return this.prisma.hrmsPerformancePip.findMany({
      where: { workspaceId, ...(visibleIds !== null ? { employeeId: { in: visibleIds } } : {}) },
      include: { employee: { select: { id: true, employeeCode: true, fullName: true, designation: true } } },
      orderBy: { createdAt: 'desc' },
    });
  }

  async createPip(actorId: string, workspaceId: string, dto: CreatePipDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_MANAGE, {
      write: true,
      feature: 'hrms_performance',
    });
    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const pip = await this.prisma.hrmsPerformancePip.create({
      data: {
        workspaceId,
        employeeId: dto.employeeId,
        reviewId: dto.reviewId || null,
        ownerEmployeeId: actorEmp?.id || null,
        title: dto.title.trim(),
        reason: dto.reason.trim(),
        startDate: new Date(dto.startDate),
        endDate: new Date(dto.endDate),
        objectivesJson: dto.objectivesJson as Prisma.InputJsonValue,
        checkInsJson: [],
        status: 'ACTIVE',
      },
    });
    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: dto.employeeId,
      category: 'PERFORMANCE',
      action: 'PIP_CREATED',
      resourceType: 'HrmsPerformancePip',
      resourceId: pip.id,
      summary: `Created Performance Improvement Plan "${pip.title}"`,
    });
    return pip;
  }

  async addPipCheckIn(actorId: string, workspaceId: string, pipId: string, dto: AddPipCheckInDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_MANAGE, {
      write: true,
      feature: 'hrms_performance',
    });
    const pip = await this.prisma.hrmsPerformancePip.findFirst({ where: { id: pipId, workspaceId } });
    if (!pip) throw new NotFoundException({ code: 'PIP_NOT_FOUND', message: 'Performance improvement plan not found.' });
    const checkIns = Array.isArray(pip.checkInsJson) ? [...(pip.checkInsJson as any[])] : [];
    checkIns.push({
      id: `ci-${Date.now()}`,
      notes: dto.notes.trim(),
      actorId,
      at: new Date().toISOString(),
    });
    return this.prisma.hrmsPerformancePip.update({
      where: { id: pip.id },
      data: {
        checkInsJson: checkIns as Prisma.InputJsonValue,
        ...(dto.status ? { status: dto.status.toUpperCase() } : {}),
        ...(dto.outcomeNotes ? { outcomeNotes: dto.outcomeNotes.trim() } : {}),
      },
    });
  }
}
