import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  AcknowledgeReviewDto,
  AddPipCheckInDto,
  CreatePerformanceCycleDto,
  CreatePipDto,
  LaunchCycleReviewsDto,
  SubmitManagerAssessmentDto,
  SubmitPeerFeedbackDto,
  SubmitPerformanceRecommendationDto,
  SubmitSelfAssessmentDto,
  UpsertEmployeeGoalDto,
} from '../dto/hrms-lifecycle.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';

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
        employee: { select: { id: true, employeeCode: true, fullName: true, designation: true, department: { select: { name: true } } } },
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
    const review = await this.prisma.hrmsPerformanceReview.findFirst({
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

    const updated = await this.prisma.hrmsPerformanceReview.update({
      where: { id: review.id },
      data: {
        recommendationType: dto.recommendationType,
        recommendationStatus: 'PENDING_APPROVAL',
        recommendationPayloadJson: {
          proposedDesignationId: dto.proposedDesignationId || null,
          proposedDepartmentId: dto.proposedDepartmentId || null,
          proposedIncrementPct: dto.proposedIncrementPct ?? null,
          effectiveDate: dto.effectiveDate || null,
          justification: dto.justification.trim(),
          proposedById: actorId,
          proposedAt: new Date().toISOString(),
        } as Prisma.InputJsonValue,
      },
    });

    if (this.approvalEngine) {
      try {
        const req = await this.approvalEngine.submit(actorId, {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `perf_rec:${review.id}`,
          module: 'HRMS',
          entityType: 'HRMS_PERFORMANCE_RECOMMENDATION',
          entityId: review.id,
          departmentId: review.employee.departmentId || null,
          title: `Appraisal Recommendation (${dto.recommendationType}) for ${review.employee.fullName}`,
          remarks: dto.justification,
          idempotencyKey: `hrms_perf_rec:${review.id}:${Date.now()}`,
          pendingChange: { type: 'HRMS_WORKFORCE', entityType: 'HRMS_PERFORMANCE_RECOMMENDATION', entityId: review.id },
          skipReadiness: true,
        });
        if (req?.id) {
          await this.prisma.hrmsPerformanceReview.update({
            where: { id: review.id },
            data: { recommendationApprovalId: req.id },
          });
        }
      } catch {
        // Direct approval fallback
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: review.employeeId,
      category: 'PERFORMANCE',
      action: 'RECOMMENDATION_SUBMITTED',
      resourceType: 'HrmsPerformanceReview',
      resourceId: review.id,
      summary: `Submitted ${dto.recommendationType} recommendation for ${review.employee.fullName}`,
    });
    return updated;
  }

  async decideRecommendation(actorId: string, workspaceId: string, reviewId: string, decision: 'APPROVED' | 'REJECTED') {
    const { isOwner, scope } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_PERFORMANCE_MANAGE, {
      write: true,
      feature: 'hrms_performance',
    });
    const review = await this.prisma.hrmsPerformanceReview.findFirst({
      where: { id: reviewId, workspaceId },
      include: { employee: { select: { id: true, userId: true } } },
    });
    if (!review) throw new NotFoundException({ code: 'REVIEW_NOT_FOUND', message: 'Performance review not found in this workspace.' });
    if (review.employee?.userId === actorId && !isOwner) {
      throw new ForbiddenException({ code: 'SELF_APPROVAL_DISALLOWED', message: 'You cannot approve your own appraisal recommendation.' });
    }
    const visible = await this.access.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visible !== null && !visible.includes(review.employeeId)) {
      throw new ForbiddenException({ code: 'OUT_OF_SCOPE', message: 'Appraisal recommendation is outside your authorized scope.' });
    }
    return this.reconcileRecommendationApproval(review.id, decision, actorId, workspaceId);
  }

  async reconcileRecommendationApproval(
    reviewId: string,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    actorId: string | null,
    expectedWorkspaceId?: string,
  ) {
    const review = await this.prisma.hrmsPerformanceReview.findFirst({
      where: expectedWorkspaceId ? { id: reviewId, workspaceId: expectedWorkspaceId } : { id: reviewId },
      include: { employee: true },
    });
    if (!review) return null;
    const status = outcome === 'APPROVED' ? 'APPROVED' : 'REJECTED';
    const updated = await this.prisma.hrmsPerformanceReview.update({
      where: { id: reviewId },
      data: { recommendationStatus: status },
    });

    // If approved and designation/department change was requested, apply org update & history cleanly
    const payload = (review.recommendationPayloadJson as Record<string, any>) || {};
    if (outcome === 'APPROVED' && (payload.proposedDesignationId || payload.proposedDepartmentId)) {
      const desig = payload.proposedDesignationId
        ? await this.prisma.hrmsDesignation.findFirst({ where: { id: payload.proposedDesignationId, workspaceId: review.workspaceId } })
        : null;
      await this.prisma.employee.update({
        where: { id: review.employeeId },
        data: {
          ...(payload.proposedDesignationId ? { designationId: payload.proposedDesignationId, designation: desig?.name || undefined } : {}),
          ...(payload.proposedDepartmentId ? { departmentId: payload.proposedDepartmentId } : {}),
        },
      });
      await this.prisma.hrmsEmploymentHistory.create({
        data: {
          workspaceId: review.workspaceId,
          employeeId: review.employeeId,
          changeType: review.recommendationType.includes('PROMOTION') ? 'PROMOTION' : 'DESIGNATION_CHANGE',
          effectiveDate: payload.effectiveDate ? new Date(payload.effectiveDate) : new Date(),
          reason: payload.justification || 'Performance appraisal recommendation approved',
          actorId: actorId || undefined,
        },
      });
      await this.prisma.hrmsPerformanceReview.update({
        where: { id: reviewId },
        data: { recommendationStatus: 'APPLIED' },
      });
    }
    return updated;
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
