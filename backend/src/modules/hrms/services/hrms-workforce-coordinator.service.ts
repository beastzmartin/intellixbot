import { Injectable, Logger, OnModuleInit, Optional } from '@nestjs/common';
import { OutboxService } from '../../events/services/outbox.service';
import { synchronousLinkedDecide } from '../../approvals/services/approval-support';
import { HrmsCompensationService } from './hrms-compensation.service';
import { HrmsExpensesBenefitsService } from './hrms-expenses-benefits.service';
import { HrmsLeaveService } from './hrms-leave.service';
import { HrmsOffboardingService } from './hrms-offboarding.service';
import { HrmsOnboardingService } from './hrms-onboarding.service';
import { HrmsPayrollRunsService } from './hrms-payroll-runs.service';
import { HrmsPerformanceService } from './hrms-performance.service';
import { HrmsRecruitmentService } from './hrms-recruitment.service';
import { HrmsSelfServiceService } from './hrms-self-service.service';
import { HrmsAttendancePeriodService } from './hrms-attendance-period.service';
import { HrmsShiftsHolidaysService } from './hrms-shifts-holidays.service';

/**
 * Listens to durable Outbox events from the centralized ApprovalEngineService so any approval
 * decided in the main Approval Inbox, Mobile Approval Inbox, or HRMS Approval Inbox reconciles
 * Leave balances, Attendance records, Shift swaps, Overtime Comp-Offs, WFH, Regularizations,
 * Payroll runs, Salary revisions, Expense claims, and Employee loans/advances.
 */
@Injectable()
export class HrmsWorkforceCoordinatorService implements OnModuleInit {
  private readonly logger = new Logger(HrmsWorkforceCoordinatorService.name);

  constructor(
    private readonly leaveService: HrmsLeaveService,
    private readonly shiftsService: HrmsShiftsHolidaysService,
    @Optional() private readonly payrollRuns?: HrmsPayrollRunsService,
    @Optional() private readonly compensation?: HrmsCompensationService,
    @Optional() private readonly expenses?: HrmsExpensesBenefitsService,
    @Optional() private readonly recruitment?: HrmsRecruitmentService,
    @Optional() private readonly onboarding?: HrmsOnboardingService,
    @Optional() private readonly performance?: HrmsPerformanceService,
    @Optional() private readonly offboarding?: HrmsOffboardingService,
    @Optional() private readonly selfService?: HrmsSelfServiceService,
    @Optional() private readonly attendancePeriods?: HrmsAttendancePeriodService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  onModuleInit() {
    if (!this.outbox) return;

    this.outbox.subscribe('hrms.approval.apply', async (event) => {
      if (synchronousLinkedDecide.getStore()) return;
      await this.handleOutcome(event.data || {}, 'APPROVED', event.actorId || null, true, event.workspaceId);
    });

    this.outbox.subscribe('approval.approved', async (event) => {
      if (synchronousLinkedDecide.getStore()) return;
      if (event.data?.module !== 'HRMS') return;
      await this.handleOutcome(event.data || {}, 'APPROVED', event.actorId || null, false, event.workspaceId);
    });

    this.outbox.subscribe('approval.rejected', async (event) => {
      if (synchronousLinkedDecide.getStore()) return;
      if (event.data?.module !== 'HRMS') return;
      await this.handleOutcome(event.data || {}, 'REJECTED', event.actorId || null, false, event.workspaceId);
    });

    this.outbox.subscribe('approval.withdrawn', async (event) => {
      if (synchronousLinkedDecide.getStore()) return;
      if (event.data?.module !== 'HRMS') return;
      await this.handleOutcome(event.data || {}, 'CANCELLED', event.actorId || null, false, event.workspaceId);
    });

    this.outbox.subscribe('approval.changes_requested', async (event) => {
      if (synchronousLinkedDecide.getStore()) return;
      if (event.data?.module !== 'HRMS') return;
      await this.handleOutcome(event.data || {}, 'REJECTED', event.actorId || null, false, event.workspaceId);
    });
  }

  private async handleOutcome(
    data: Record<string, any>,
    outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED',
    fallbackActorId: string | null = null,
    throwOnError = false,
    eventWorkspaceId?: string,
  ) {
    const entityType = String(data.entityType || '');
    const entityId = String(data.entityId || data.resourceId || '');
    const actorId = (data.actorId as string) || fallbackActorId || null;
    const comment = (data.decision_reason as string) || (data.reason as string) || null;
    const approvalRequestId = typeof data.approvalRequestId === 'string' ? data.approvalRequestId : null;
    const workspaceId = eventWorkspaceId || (typeof data.workspaceId === 'string' ? data.workspaceId : undefined);

    if (!entityId || entityType.startsWith('ATTENDANCE_')) return;

    try {
      if (entityType === 'HRMS_LEAVE') {
        await this.leaveService.reconcileApprovedLeave(entityId, outcome, actorId, comment);
      } else if (entityType === 'HRMS_PAYROLL_RUN' && this.payrollRuns) {
        await this.payrollRuns.reconcileApprovalOutcome(entityId, outcome, actorId, comment);
      } else if (entityType === 'HRMS_SALARY_REVISION' && this.compensation) {
        await this.compensation.reconcileRevisionApproval(entityId, outcome, actorId, comment);
      } else if (entityType === 'HRMS_EXPENSE_CLAIM' && this.expenses) {
        await this.expenses.reconcileExpenseApproval(entityId, outcome, actorId, comment, null, {
          workspaceId,
          approvalRequestId,
          fromApprovalCallback: true,
        });
      } else if (entityType === 'HRMS_LOAN_ADVANCE' && this.expenses) {
        await this.expenses.reconcileLoanApproval(entityId, outcome, actorId, comment, {
          workspaceId,
          approvalRequestId,
          fromApprovalCallback: true,
        });
      } else if (entityType === 'HRMS_BENEFIT_ENROLLMENT' && this.expenses) {
        await this.expenses.reconcileBenefitApproval(entityId, outcome, actorId, comment, {
          workspaceId,
          approvalRequestId,
          fromApprovalCallback: true,
        });
      } else if (entityType === 'HRMS_JOB_REQUISITION' && this.recruitment) {
        await this.recruitment.reconcileRequisitionApproval(entityId, outcome, actorId, {
          workspaceId,
          approvalRequestId,
          comment,
          fromApprovalCallback: true,
        });
      } else if (entityType === 'HRMS_CANDIDATE_OFFER' && this.recruitment) {
        await this.recruitment.reconcileOfferApproval(entityId, outcome, actorId, {
          workspaceId,
          approvalRequestId,
          comment,
          fromApprovalCallback: true,
        });
      } else if (entityType === 'HRMS_PROBATION_REVIEW' && this.onboarding) {
        await this.onboarding.reconcileProbationApproval(entityId, outcome, actorId, {
          workspaceId,
          approvalRequestId,
          comment,
          fromApprovalCallback: true,
        });
      } else if (entityType === 'HRMS_PERFORMANCE_RECOMMENDATION' && this.performance) {
        await this.performance.reconcileRecommendationApproval(entityId, outcome, actorId, workspaceId, {
          approvalRequestId,
          comment,
          fromApprovalCallback: true,
        });
      } else if (entityType === 'HRMS_OFFBOARDING' && this.offboarding) {
        await this.offboarding.reconcileOffboardingApproval(entityId, outcome, actorId, {
          workspaceId,
          approvalRequestId,
          comment,
          fromApprovalCallback: true,
        });
      } else if (entityType === 'HRMS_PROFILE_CORRECTION' && this.selfService) {
        await this.selfService.reconcileProfileCorrectionApproval(entityId, outcome, actorId, comment);
      } else if (entityType === 'HRMS_TRANSFER_REQUEST' && this.selfService) {
        await this.selfService.reconcileTransferApproval(entityId, outcome, actorId, comment);
      } else if (entityType === 'HRMS_ATTENDANCE_PERIOD' && this.attendancePeriods) {
        await this.attendancePeriods.reconcilePeriodApproval(entityId, outcome, actorId, comment);
      } else if (entityType.startsWith('HRMS_')) {
        await this.shiftsService.reconcileWorkforceRequest(entityId, outcome, actorId, comment);
      }
    } catch (err: any) {
      this.logger.warn(`Failed to reconcile ${entityType}:${entityId} (${outcome}): ${err?.message}`);
      if (throwOnError) throw err;
    }
  }
}
