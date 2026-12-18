import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { dec, decToNum, roundDec } from '../../../common/utils/decimal.util';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { synchronousLinkedDecide } from '../../approvals/services/approval-support';
import { ApprovalRulesService } from '../../approvals/services/approval-rules.service';
import { ApprovalsService } from '../../approvals/services/approvals.service';
import { assertNotRequestMaker, decideLinkedApproval, resolveRequestMakers } from '../../approvals/services/linked-approval.helper';
import { normalizeDefinition, RuleDefinition } from '../../approvals/engine/definition';
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../events/services/outbox.service';
import { formatDateKeyInTz, dateKeyToUtcDate, eachDateKey, resolveTimeZone } from '../../hrms/domain/workforce-calculator';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import {
  buildBeforeAfterDiff,
  computeAttendanceStateHash,
  evaluateMakerCheckerRequirement,
  generateImportErrorsXlsx,
  generateImportTemplateXlsx,
  generateMissingPunchSuggestion,
  parseCsvText,
  parseRowTimeOnDate,
  parseXlsxBuffer,
  sanitizeImportedText,
  suggestColumnMapping,
  toCsvString,
} from '../domain/attendance-operations.domain';
import {
  DEFAULT_MAKER_CHECKER_CONFIG,
  MakerCheckerApproverNode,
  MakerCheckerPolicyConfig,
  normalizeMakerCheckerConfig,
} from '../domain/attendance-policy.domain';
import {
  BulkAttendanceOperationDto,
  BulkOperationItemDto,
  CreateAttendanceDisputeDto,
  ImportAttendanceRequestDto,
  PreviewManualAttendanceDto,
  ResolveMissingPunchDto,
  ReverseAdjustmentDto,
  SubmitManualAttendanceV3Dto,
  SupervisorCrewMarkDto,
  UnifiedApprovalCommentDto,
  UnifiedApprovalDecisionDto,
  UnifiedApprovalDelegateDto,
  UnifiedApprovalResubmitDto,
  UpsertImportTemplateDto,
} from '../dto/attendance-operations.dto';
import { assertAttendanceCapability, findAttendanceGrant } from './attendance-capabilities.helper';
import { AttendanceReconciliationService } from './attendance-reconciliation.service';
import { AttendanceVerificationService } from './attendance-verification.service';
import { EmployeesService } from './employees.service';

const ATTENDANCE_OPS_ENTITY_TYPES = [
  'ATTENDANCE_MANUAL',
  'ATTENDANCE_BULK_ADJUSTMENT',
  'ATTENDANCE_IMPORT_BATCH',
  'ATTENDANCE_DISPUTE',
  'ATTENDANCE_MISSING_PUNCH',
  'ATTENDANCE_REVERSAL',
] as const;

const WORKFORCE_UNIFIED_REQUEST_TYPES = [
  'ATTENDANCE_REGULARIZATION',
  'ATTENDANCE_MANUAL',
  'ATTENDANCE_BULK_ADJUSTMENT',
  'ATTENDANCE_IMPORT_BATCH',
  'ATTENDANCE_DISPUTE',
  'ATTENDANCE_MISSING_PUNCH',
  'ATTENDANCE_REVERSAL',
  'OVERTIME',
  'WORK_FROM_HOME',
  'ON_DUTY',
  'POLICY_EXCEPTION',
  'SHIFT_EXCHANGE',
  'SHIFT_REPLACEMENT',
  'OPEN_SHIFT_CLAIM',
  'SHIFT_CHANGE',
  'EMERGENCY_SHIFT_CHANGE',
  'TEMPORARY_LOCATION',
  'WORK_MODE_CORRECTION',
] as const;

/** Requests that can settle a missing punch. While one of them is open the day is being dealt with. */
export const MISSING_PUNCH_REQUEST_TYPES = ['ATTENDANCE_REGULARIZATION', 'ATTENDANCE_MISSING_PUNCH', 'ATTENDANCE_DISPUTE', 'ATTENDANCE_MANUAL'] as const;

/** Types this service applies itself. Schedule, overtime and work-mode requests are applied by their own HRMS service. */
const APPLIED_HERE: string[] = [...ATTENDANCE_OPS_ENTITY_TYPES, 'ATTENDANCE_REGULARIZATION', 'WORK_MODE_CORRECTION', 'TEMPORARY_LOCATION'];
/** Requests that carry a snapshot of the day they change. */
const STALE_CHECKED: string[] = [
  'ATTENDANCE_REGULARIZATION',
  'ATTENDANCE_MANUAL',
  'ATTENDANCE_DISPUTE',
  'ATTENDANCE_MISSING_PUNCH',
  'ATTENDANCE_REVERSAL',
  'WORK_MODE_CORRECTION',
];
/** A request may only take effect while it is still waiting for a decision. */
const DECIDABLE_REQUEST = ['PENDING', 'IN_REVIEW'];

const VALID_ATTENDANCE_STATUSES = [
  'PRESENT',
  'LATE',
  'HALF_DAY',
  'ABSENT',
  'ON_LEAVE',
  'HOLIDAY',
  'WEEKLY_OFF',
  'REMOTE',
  'ON_DUTY',
] as const;

const VALID_WORK_MODES = ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'] as const;

/** Somebody else applied the request first. Thrown inside the transaction so nothing is written twice. */
class RequestAlreadyAppliedError extends Error {}

@Injectable()
export class AttendanceOperationsService implements OnModuleInit {
  private readonly logger = new Logger(AttendanceOperationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly employeesService: EmployeesService,
    private readonly reconciliation: AttendanceReconciliationService,
    private readonly audit: AuditService,
    @Optional() private readonly entitlements?: EntitlementsService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly notifications?: NotificationEngineService,
    @Optional() @Inject(forwardRef(() => ApprovalEngineService)) private readonly approvalEngine?: ApprovalEngineService,
    @Optional() @Inject(forwardRef(() => ApprovalsService)) private readonly approvalsService?: ApprovalsService,
    @Optional() @Inject(forwardRef(() => ApprovalRulesService)) private readonly approvalRules?: ApprovalRulesService,
    @Optional() private readonly verification?: AttendanceVerificationService,
  ) {}

  onModuleInit() {
    if (!this.outbox) return;

    this.outbox.subscribe('hrms.approval.apply', async (event) => {
      if (synchronousLinkedDecide.getStore()) return;
      const entityType = String(event.data?.entityType || '');
      const entityId = String(event.data?.entityId || event.data?.resourceId || '');
      if (!entityId) return;
      if (ATTENDANCE_OPS_ENTITY_TYPES.includes(entityType as any)) {
        const actorFromEvent = (event.data?.actorId as string) || (event.actorId as string) || null;
        await this.applyApprovedOperationsRequest(entityId, actorFromEvent, 'Approved via approval workflow');
      }
    });

    const closeWith = (status: 'REJECTED' | 'CHANGES_REQUESTED' | 'CANCELLED', fallback: string) => async (event: any) => {
      if (status !== 'CANCELLED' && synchronousLinkedDecide.getStore()) return;
      const target = await this.resolveOpsEventTarget(event.data || {});
      if (!target) return;
      const reason =
        (event.data?.decision_reason as string) || (event.data?.instructions as string) || (event.data?.reason as string) || fallback;
      await this.finalizeNonApprovedRequest(target, status, (event.actorId as string) || null, reason).catch((err) =>
        this.logger.warn(`Failed marking ${target} ${status}: ${err?.message}`),
      );
    };
    this.outbox.subscribe('approval.rejected', closeWith('REJECTED', 'Rejected'));
    this.outbox.subscribe('approval.changes_requested', closeWith('CHANGES_REQUESTED', 'Changes requested'));
    this.outbox.subscribe('approval.withdrawn', closeWith('CANCELLED', 'Withdrawn'));
  }

  /** Approval outcome events name the approval request, not the record it is about. */
  private async resolveOpsEventTarget(data: Record<string, any>): Promise<string | null> {
    let entityType = String(data.entityType || '');
    let entityId = String(data.entityId || '');
    if ((!entityType || !entityId) && data.approvalRequestId) {
      const request = await this.prisma.approvalRequest
        .findUnique({ where: { id: String(data.approvalRequestId) }, select: { entityType: true, entityId: true } })
        .catch(() => null);
      entityType = request?.entityType || '';
      entityId = request?.entityId || '';
    }
    return entityId && ATTENDANCE_OPS_ENTITY_TYPES.includes(entityType as any) ? entityId : null;
  }

  // ======================== SHARED SCOPE, LOCK & POLICY HELPERS ========================

  private async runWithEmployeeLock<T>(
    workspaceId: string,
    employeeId: string,
    fn: (db: PrismaService, txClient?: Prisma.TransactionClient) => Promise<T>,
  ): Promise<T> {
    if (typeof (this.prisma as any).$transaction === 'function') {
      return this.prisma.$transaction(async (rawTx: any) => {
        if (typeof rawTx?.$executeRawUnsafe === 'function') {
          await rawTx.$executeRawUnsafe(
            `SELECT pg_advisory_xact_lock(hashtext($1), hashtext($2))`,
            `att:${workspaceId}`,
            employeeId,
          );
        }
        const hasModels = Boolean(rawTx && typeof rawTx.attendanceRecord?.findUnique === 'function');
        const db = (hasModels ? rawTx : this.prisma) as PrismaService;
        const txClient = hasModels ? (rawTx as Prisma.TransactionClient) : undefined;
        return fn(db, txClient);
      });
    }
    return fn(this.prisma, undefined);
  }

  private async resolveVisibleScopeSets(actorId: string, workspaceId: string, scope: PermissionScope) {
    const hasEmpHelper = typeof (this.employeesService as any).getVisibleEmployeeIdsForScope === 'function';
    const [visibleEmployeeIds, visibleUserIds] = await Promise.all([
      hasEmpHelper
        ? (this.employeesService as any).getVisibleEmployeeIdsForScope(actorId, workspaceId, scope)
        : Promise.resolve(null),
      this.employeesService.getVisibleUserIdsForScope(actorId, workspaceId, scope),
    ]);
    return { visibleEmployeeIds: visibleEmployeeIds as string[] | null, visibleUserIds };
  }

  private assertEmployeeWithinVisibleScope(
    scopeSets: { visibleEmployeeIds: string[] | null; visibleUserIds: string[] | null },
    employee: { id: string; userId?: string | null },
    message: string,
  ) {
    if (scopeSets.visibleEmployeeIds !== null) {
      if (scopeSets.visibleEmployeeIds.includes(employee.id)) return;
      if (employee.userId && scopeSets.visibleUserIds?.includes(employee.userId)) return;
      throw new ForbiddenException({ code: 'ATTENDANCE_SCOPE_FORBIDDEN', message });
    }
    if (scopeSets.visibleUserIds !== null && (!employee.userId || !scopeSets.visibleUserIds.includes(employee.userId))) {
      throw new ForbiddenException({ code: 'ATTENDANCE_SCOPE_FORBIDDEN', message });
    }
  }

  private async resolveScopeOrFallback(actorId: string, workspaceId: string, primaryKey: PermissionKey) {
    const hasPrimary = await this.authz.can(actorId, primaryKey, { workspaceId });
    const key = hasPrimary
      ? primaryKey
      : (await this.authz.can(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId }))
        ? PermissionKey.ATTENDANCE_MANAGE
        : (await this.authz.can(actorId, PermissionKey.ATTENDANCE_EDIT, { workspaceId }))
          ? PermissionKey.ATTENDANCE_EDIT
          : (await this.authz.can(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId }))
            ? PermissionKey.ATTENDANCE_APPROVE
            : PermissionKey.ATTENDANCE_VIEW;
    await this.authz.assertPermission(actorId, key, { workspaceId });
    const scope =
      typeof (this.authz as any).getEffectiveScope === 'function'
        ? await this.authz.getEffectiveScope(actorId, key, { workspaceId })
        : PermissionScope.NO_ACCESS;
    return { permissionKey: key, scope, scopeSets: await this.resolveVisibleScopeSets(actorId, workspaceId, scope) };
  }

  /** Deciding attendance needs `attendance.approve` or `attendance.manage`, each within its own scope. */
  private async resolveApproverScope(actorId: string, workspaceId: string) {
    const permissionKey = (await this.authz.can(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId }))
      ? PermissionKey.ATTENDANCE_APPROVE
      : (await this.authz.can(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId }))
        ? PermissionKey.ATTENDANCE_MANAGE
        : PermissionKey.ATTENDANCE_APPROVE;
    await this.authz.assertPermission(actorId, permissionKey, { workspaceId });
    const scope = await this.authz.getEffectiveScope(actorId, permissionKey, { workspaceId });
    return { permissionKey, scope, scopeSets: await this.resolveVisibleScopeSets(actorId, workspaceId, scope) };
  }

  private async tryApproverScope(actorId: string, workspaceId: string): Promise<{
    canApprove: boolean;
    scope: PermissionScope;
    scopeSets: { visibleEmployeeIds: string[] | null; visibleUserIds: string[] | null } | null;
  }> {
    const hasApprove = await this.authz.can(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId });
    const hasManage = !hasApprove && (await this.authz.can(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId }));
    if (!hasApprove && !hasManage) {
      return { canApprove: false, scope: PermissionScope.NO_ACCESS, scopeSets: null };
    }
    const permissionKey = hasApprove ? PermissionKey.ATTENDANCE_APPROVE : PermissionKey.ATTENDANCE_MANAGE;
    const scope = await this.authz.getEffectiveScope(actorId, permissionKey, { workspaceId });
    if (scope === PermissionScope.NO_ACCESS) {
      return { canApprove: false, scope, scopeSets: null };
    }
    const scopeSets = await this.resolveVisibleScopeSets(actorId, workspaceId, scope);
    return { canApprove: true, scope, scopeSets };
  }

  private isEmployeeInScope(
    scopeSets: { visibleEmployeeIds: string[] | null; visibleUserIds: string[] | null } | null,
    employee: { id?: string | null; userId?: string | null } | null | undefined,
  ): boolean {
    if (!scopeSets) return false;
    if (!employee) return scopeSets.visibleEmployeeIds === null && scopeSets.visibleUserIds === null;
    if (scopeSets.visibleEmployeeIds !== null) {
      if (employee.id && scopeSets.visibleEmployeeIds.includes(employee.id)) return true;
      if (employee.userId && scopeSets.visibleUserIds?.includes(employee.userId)) return true;
      return false;
    }
    if (scopeSets.visibleUserIds !== null) {
      return Boolean(employee.userId && scopeSets.visibleUserIds.includes(employee.userId));
    }
    return true;
  }

  /** Changing records needs `attendance.edit` or `attendance.manage`; its scope, not the viewing scope, limits who can be changed. */
  private async resolveEditorScope(actorId: string, workspaceId: string) {
    const permissionKey = (await this.authz.can(actorId, PermissionKey.ATTENDANCE_EDIT, { workspaceId }))
      ? PermissionKey.ATTENDANCE_EDIT
      : (await this.authz.can(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId }))
        ? PermissionKey.ATTENDANCE_MANAGE
        : PermissionKey.ATTENDANCE_EDIT;
    await this.authz.assertPermission(actorId, permissionKey, { workspaceId });
    const scope = await this.authz.getEffectiveScope(actorId, permissionKey, { workspaceId });
    return { permissionKey, scope, scopeSets: await this.resolveVisibleScopeSets(actorId, workspaceId, scope) };
  }

  /** Bulk jobs and imports list many employees: without workspace-wide access a person sees only the ones they started. */
  private async resolveJobOwnerFilter(actorId: string, workspaceId: string): Promise<{ createdById?: string }> {
    const grant =
      (await findAttendanceGrant(this.authz, actorId, workspaceId, 'approvals')) ||
      (await assertAttendanceCapability(this.authz, actorId, workspaceId, 'operations'));
    const operations = await findAttendanceGrant(this.authz, actorId, workspaceId, 'operations');
    return [grant.scope, operations?.scope].includes(PermissionScope.ALL) ? {} : { createdById: actorId };
  }

  /** The maker-checker policy that applies to this employee on this day. */
  private async resolveEmployeeMakerChecker(workspaceId: string, employee: any, dateKey: string): Promise<MakerCheckerPolicyConfig> {
    const effective =
      typeof (this.reconciliation as any).resolveEffectivePolicyForEmployee === 'function'
        ? await this.reconciliation
            .resolveEffectivePolicyForEmployee(workspaceId, employee, dateKeyToUtcDate(dateKey))
            .catch(() => null)
        : null;
    const raw = (effective as any)?.makerChecker;
    return raw ? normalizeMakerCheckerConfig(raw, DEFAULT_MAKER_CHECKER_CONFIG) : this.getWorkspaceMakerCheckerDefaults(workspaceId);
  }

  /**
   * Server-side answer to "may this person write this change directly?", shared by every endpoint that edits attendance.
   * What the client sends can only ask for more review, never for less.
   */
  async evaluateDirectChange(
    actorId: string,
    workspaceId: string,
    operationType: 'MANUAL' | 'SUPERVISOR' | 'MISSING_PUNCH' | 'BULK',
    employee: { id: string; userId?: string | null },
    dateKey: string,
    options?: { reason?: string | null; affectedRecordsCount?: number; affectedEmployeesCount?: number; explicitSubmitForApproval?: boolean },
  ) {
    return evaluateMakerCheckerRequirement({
      operationType,
      config: await this.resolveEmployeeMakerChecker(workspaceId, employee, dateKey),
      affectedRecordsCount: options?.affectedRecordsCount ?? 1,
      affectedEmployeesCount: options?.affectedEmployeesCount ?? 1,
      oldestDateKey: dateKey,
      touchesOwnRecord: Boolean(employee.userId && employee.userId === actorId),
      explicitSubmitForApproval: options?.explicitSubmitForApproval === true,
      reason: options?.reason,
    });
  }

  private async canIncludePayrollImpact(actorId: string, workspaceId: string): Promise<boolean> {
    const [canManage, canPayroll, canComp] = await Promise.all([
      this.authz.can(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId }),
      this.authz.can(actorId, PermissionKey.HRMS_PAYROLL_VIEW, { workspaceId }),
      this.authz.can(actorId, PermissionKey.HRMS_COMPENSATION_VIEW, { workspaceId }),
    ]);
    return Boolean(canManage || canPayroll || canComp);
  }

  private async resolveTargetEmployee(workspaceId: string, opts: { userId?: string; employeeId?: string }) {
    if (opts.employeeId) {
      const emp = await this.prisma.employee.findFirst({
        where: { id: opts.employeeId, workspaceId, deletedAt: null },
      });
      if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found in this workspace.' });
      return emp;
    }
    if (opts.userId) {
      const emp = await this.prisma.employee.findUnique({
        where: { workspaceId_userId: { workspaceId, userId: opts.userId } },
      });
      if (emp && !emp.deletedAt) return emp;
      throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee profile not found for user in this workspace.' });
    }
    throw new BadRequestException({ code: 'EMPLOYEE_REQUIRED', message: 'employeeId or userId is required.' });
  }

  private normalizeDateKey(raw: string): string {
    const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw || '').trim());
    if (!m) {
      throw new BadRequestException({ code: 'INVALID_DATE', message: `Invalid date "${raw}". Expected YYYY-MM-DD.` });
    }
    const dt = dateKeyToUtcDate(m[1]);
    if (!Number.isFinite(dt.getTime())) {
      throw new BadRequestException({ code: 'INVALID_DATE', message: `Invalid date "${raw}".` });
    }
    return m[1];
  }

  private async getWorkspaceMakerCheckerDefaults(workspaceId: string): Promise<MakerCheckerPolicyConfig> {
    const wsSettings = await (this.reconciliation as any).getAttendanceSettings(workspaceId).catch(() => null);
    return normalizeMakerCheckerConfig((wsSettings as any)?.makerChecker, DEFAULT_MAKER_CHECKER_CONFIG);
  }

  private async buildAttendanceApprovalDefinition(params: {
    workspaceId: string;
    employee: {
      id: string;
      userId?: string | null;
      departmentId?: string | null;
      branchId?: string | null;
      reportingManagerId?: string | null;
      primaryManagerEmployeeId?: string | null;
    };
    makerChecker: MakerCheckerPolicyConfig;
    entityType: string;
    entityId: string;
  }): Promise<RuleDefinition> {
    const { workspaceId, employee, makerChecker } = params;
    const deadlineMinutes = Math.max(60, (makerChecker.slaDeadlineHours || 48) * 60);
    const remindAfter = [Math.max(30, (makerChecker.slaReminderHours || 24) * 60)];
    const escalations = [
      {
        afterMinutes: Math.max(60, (makerChecker.slaEscalationHours || 72) * 60),
        action: 'NOTIFY_ADMIN' as const,
      },
    ];

    let branchHeadUserId: string | null = null;
    if (employee.branchId && makerChecker.defaultChain.includes('BRANCH_HEAD')) {
      const branch = await (this.prisma as any).hrmsBranch
        ?.findFirst({
          where: { id: employee.branchId, workspaceId, deletedAt: null },
          include: { headEmployee: { select: { userId: true, deletedAt: true } } },
        })
        .catch(() => null);
      if (branch?.headEmployee?.userId && !branch.headEmployee.deletedAt) {
        branchHeadUserId = branch.headEmployee.userId;
      }
    }

    const buildLevel = (node: MakerCheckerApproverNode, idx: number) => {
      let approvers: any[] = [{ type: 'WORKSPACE_OWNER' }];
      let name = `Review Level ${idx + 1}`;
      if (node === 'REPORTING_MANAGER') {
        name = 'Reporting Manager Review';
        approvers = [{ type: 'REPORTING_MANAGER' }];
      } else if (node === 'BRANCH_HEAD') {
        name = 'Branch Head Review';
        approvers = branchHeadUserId
          ? [{ type: 'MEMBER', userIds: [branchHeadUserId] }]
          : employee.departmentId
            ? [{ type: 'DEPARTMENT_HEAD' }]
            : [{ type: 'ROLE', roleKeys: ['HR_ADMIN', 'HR_MANAGER', 'ADMIN'] }];
      } else if (node === 'DEPARTMENT_HEAD') {
        name = 'Department Head Review';
        approvers = employee.departmentId
          ? [{ type: 'DEPARTMENT_HEAD' }]
          : [{ type: 'ROLE', roleKeys: ['HR_ADMIN', 'HR_MANAGER', 'ADMIN'] }];
      } else if (node === 'HR_MANAGER') {
        name = 'HR Operations Review';
        approvers = [{ type: 'ROLE', roleKeys: ['HR_ADMIN', 'HR_MANAGER', 'ADMIN'] }];
      } else if (node === 'WORKSPACE_OWNER') {
        name = 'Workspace Owner Approval';
        approvers = [{ type: 'WORKSPACE_OWNER' }];
      }
      return {
        id: `att_ops_lvl_${idx + 1}`,
        name,
        approvers,
        mode: 'FIRST_RESPONSE' as const,
        allowDelegation: true,
        allowReassign: true,
        allowEscalate: true,
        allowSelf: !makerChecker.blockSelfApproval,
        deadlineMinutes,
        remindAfter,
        escalations,
        // When the owner is the one who submitted it, an administrator or HR decides. Otherwise it could never be decided.
        fallback: [
          { type: 'WORKSPACE_OWNER' as const },
          { type: 'WORKSPACE_ADMIN' as const },
          { type: 'ROLE' as const, roleKeys: ['HR_ADMIN', 'HR_MANAGER'] },
        ],
      };
    };

    // Only keep REPORTING_MANAGER / DEPARTMENT_HEAD steps when applicable or fallback safely
    const filteredChain = makerChecker.defaultChain.filter((node) => {
      if (node === 'REPORTING_MANAGER') {
        return Boolean(employee.reportingManagerId || employee.primaryManagerEmployeeId);
      }
      if (node === 'DEPARTMENT_HEAD') {
        return Boolean(employee.departmentId);
      }
      return true;
    });
    const effectiveNodes: MakerCheckerApproverNode[] =
      filteredChain.length > 0 ? filteredChain : ['HR_MANAGER'];

    return normalizeDefinition({
      builder: 'BASIC',
      trigger: { type: 'STATUS' },
      method: 'APPROVAL',
      chain: 'SEQUENTIAL',
      levels: effectiveNodes.map(buildLevel),
      allowBulk: true,
      allowSelf: !makerChecker.blockSelfApproval,
      actions: {
        approved: [
          {
            type: 'APPLY_CHANGE',
            config: {
              type: 'HRMS_WORKFORCE',
              entityType: params.entityType,
              entityId: params.entityId,
            },
          },
        ],
        rejected: [],
        changes: [],
        timeout: [],
        cancelled: [],
      },
    });
  }

  async submitWorkforceRequestToApprovalEngine(params: {
    actorId: string;
    workspaceId: string;
    workforceRequestId: string;
    entityType: string;
    title: string;
    remarks?: string | null;
    evidenceUrls?: string[];
    employee: {
      id: string;
      userId?: string | null;
      departmentId?: string | null;
      branchId?: string | null;
      reportingManagerId?: string | null;
      primaryManagerEmployeeId?: string | null;
    };
    makerChecker?: MakerCheckerPolicyConfig;
  }): Promise<string | null> {
    const resolvedMc = params.makerChecker ?? (await this.getWorkspaceMakerCheckerDefaults(params.workspaceId));
    return this.submitToApprovalEngine({ ...params, makerChecker: resolvedMc });
  }

  private async submitToApprovalEngine(params: {
    actorId: string;
    workspaceId: string;
    workforceRequestId: string;
    entityType: string;
    title: string;
    remarks?: string | null;
    evidenceUrls?: string[];
    employee: {
      id: string;
      userId?: string | null;
      departmentId?: string | null;
      branchId?: string | null;
      reportingManagerId?: string | null;
      primaryManagerEmployeeId?: string | null;
    };
    makerChecker: MakerCheckerPolicyConfig;
    /** Set when a request is sent again after it was closed: a closed approval must never be reused for new values. */
    round?: string;
  }): Promise<string | null> {
    if (!this.approvalEngine) return null;
    const requestKey = `att_ops:${params.workforceRequestId}${params.round ? `:${params.round}` : ''}`;
    try {
      // Check if workspace configured a dedicated active ATTENDANCE/HRMS workflow in ApprovalRulesService
      let selection: any = null;
      const customRule = await this.prisma.approvalWorkflow
        .findFirst({
          where: {
            workspaceId: params.workspaceId,
            module: { in: ['ATTENDANCE', 'HRMS'] },
            isActive: true,
            archivedAt: null,
            publishedVersion: { not: null },
            definition: { not: Prisma.DbNull },
          },
          orderBy: [{ priority: 'asc' }, { updatedAt: 'desc' }],
        })
        .catch(() => null);

      if (customRule?.definition) {
        const def = normalizeDefinition(customRule.definition);
        selection = {
          definition: def,
          name: customRule.name,
          workflowId: customRule.id,
          versionId: null,
          version: customRule.publishedVersion || 1,
          outcome: 'MATCHED',
          reason: `Matched workspace workflow ${customRule.name}`,
          evaluations: [],
        };
      } else {
        const definition = await this.buildAttendanceApprovalDefinition({
          workspaceId: params.workspaceId,
          employee: params.employee,
          makerChecker: params.makerChecker,
          entityType: params.entityType,
          entityId: params.workforceRequestId,
        });
        selection = {
          definition,
          name: `${params.entityType.replace(/_/g, ' ')} Workflow`,
          workflowId: null,
          versionId: null,
          version: 1,
          outcome: 'DEFAULT',
          reason: 'Policy-governed Attendance Operations workflow',
          evaluations: [],
        };
      }

      const appReq = await this.approvalEngine.submit(params.actorId, {
        workspaceId: params.workspaceId,
        checkpoint: 'STATUS',
        checkpointKey: requestKey,
        module: 'ATTENDANCE',
        entityType: params.entityType,
        entityId: params.workforceRequestId,
        departmentId: params.employee.departmentId || null,
        title: params.title,
        remarks: params.remarks || null,
        evidenceUrls: params.evidenceUrls,
        idempotencyKey: requestKey,
        pendingChange: {
          type: 'HRMS_WORKFORCE',
          entityType: params.entityType,
          entityId: params.workforceRequestId,
        },
        selection,
        skipReadiness: true,
      });

      if (appReq?.id) {
        await (this.prisma.hrmsWorkforceRequest as any).update({
          where: { id: params.workforceRequestId },
          data: {
            approvalRequestId: appReq.id,
            slaDueAt: appReq.dueAt || new Date(Date.now() + (params.makerChecker.slaDeadlineHours || 48) * 3600_000),
          },
        });
        return appReq.id;
      }
      return null;
    } catch (err: any) {
      this.logger.warn(`ApprovalEngine submit skipped for ${params.workforceRequestId}: ${err?.message}`);
      return null;
    }
  }

  /** Bulk and import requests cover several people; the row itself needs one of them. */
  private async anchorEmployeeId(workspaceId: string, actorId: string, affectedEmployeeId?: string): Promise<string> {
    return affectedEmployeeId || (await this.resolveTargetEmployee(workspaceId, { userId: actorId })).id;
  }

  /** An approver must be allowed to decide for every person a bulk or import request changes, not only the first one. */
  private async assertRequestWithinScope(
    workspaceId: string,
    wr: any,
    scopeSets: { visibleEmployeeIds: string[] | null; visibleUserIds: string[] | null },
    message: string,
  ) {
    this.assertEmployeeWithinVisibleScope(scopeSets, wr.employee, message);
    if (scopeSets.visibleEmployeeIds === null || !['ATTENDANCE_BULK_ADJUSTMENT', 'ATTENDANCE_IMPORT_BATCH'].includes(wr.requestType)) return;
    const payload = (wr.payload || {}) as Record<string, any>;
    let ids: string[] = Array.isArray(payload.affectedEmployeeIds) ? payload.affectedEmployeeIds.map(String) : [];
    if (ids.length === 0 && payload.bulkJobId) {
      const job = await (this.prisma as any).attendanceBulkOperationJob.findFirst({ where: { id: String(payload.bulkJobId), workspaceId } });
      ids = (((job?.requestPayload as any)?.items || []) as any[]).map((i) => String(i.employeeId));
    } else if (ids.length === 0 && payload.batchId) {
      const batch = await (this.prisma as any).attendanceImportBatch.findFirst({ where: { id: String(payload.batchId), workspaceId } });
      ids = ((batch?.rowResults || []) as any[]).map((r) => r.employeeId).filter(Boolean).map(String);
    }
    const employees = await this.prisma.employee.findMany({
      where: { workspaceId, id: { in: [...new Set(ids)] } },
      select: { id: true, userId: true },
    });
    for (const emp of employees) this.assertEmployeeWithinVisibleScope(scopeSets, emp, message);
  }

  private async recordAdjustmentLedgerEntry(
    db: PrismaService | Prisma.TransactionClient,
    params: {
      workspaceId: string;
      employeeId: string;
      attendanceRecordId?: string | null;
      dateKey: string;
      source: string;
      category?: string | null;
      beforeSnapshot?: unknown;
      afterSnapshot?: unknown;
      deltaSummary?: unknown;
      reason?: string | null;
      evidenceUrls?: string[];
      attachmentAssetId?: string | null;
      policyId?: string | null;
      policyVersionNumber?: number | null;
      shiftId?: string | null;
      shiftVersion?: number | null;
      workforceRequestId?: string | null;
      approvalRequestId?: string | null;
      importBatchId?: string | null;
      bulkJobId?: string | null;
      retroAdjustmentId?: string | null;
      reversalOfId?: string | null;
      actorId?: string | null;
      approvedById?: string | null;
      approvedAt?: Date | null;
    },
  ) {
    const model = (db as any).attendanceAdjustmentEntry;
    if (!model?.create) return null;
    return model.create({
      data: {
        workspaceId: params.workspaceId,
        employeeId: params.employeeId,
        attendanceRecordId: params.attendanceRecordId ?? null,
        dateKey: params.dateKey,
        source: params.source,
        category: params.category ?? null,
        beforeSnapshot: params.beforeSnapshot ? (params.beforeSnapshot as Prisma.InputJsonValue) : Prisma.DbNull,
        afterSnapshot: params.afterSnapshot ? (params.afterSnapshot as Prisma.InputJsonValue) : Prisma.DbNull,
        deltaSummary: params.deltaSummary ? (params.deltaSummary as Prisma.InputJsonValue) : Prisma.DbNull,
        reason: params.reason ?? null,
        evidenceUrls: params.evidenceUrls || [],
        attachmentAssetId: params.attachmentAssetId ?? null,
        policyId: params.policyId ?? null,
        policyVersionNumber: params.policyVersionNumber ?? null,
        shiftId: params.shiftId ?? null,
        shiftVersion: params.shiftVersion ?? null,
        workforceRequestId: params.workforceRequestId ?? null,
        approvalRequestId: params.approvalRequestId ?? null,
        importBatchId: params.importBatchId ?? null,
        bulkJobId: params.bulkJobId ?? null,
        retroAdjustmentId: params.retroAdjustmentId ?? null,
        reversalOfId: params.reversalOfId ?? null,
        actorId: params.actorId ?? null,
        approvedById: params.approvedById ?? null,
        approvedAt: params.approvedAt ?? null,
      },
    });
  }

  private async appendPunchEvent(
    db: PrismaService | Prisma.TransactionClient,
    data: {
      workspaceId: string;
      employeeId: string;
      userId?: string | null;
      attendanceRecordId?: string | null;
      eventType: string;
      method?: string;
      workMode?: string;
      occurredAt: Date;
      dateKey: string;
      idempotencyKey?: string;
      rawPayload?: Record<string, unknown> | null;
      createdById?: string | null;
    },
  ) {
    const model = (db as any).attendancePunchEvent;
    if (!model?.create) return null;
    return model.create({
      data: {
        workspaceId: data.workspaceId,
        employeeId: data.employeeId,
        userId: data.userId ?? null,
        attendanceRecordId: data.attendanceRecordId ?? null,
        eventType: data.eventType,
        method: data.method || 'MANUAL',
        workMode: data.workMode || 'ON_SITE',
        occurredAt: data.occurredAt,
        dateKey: data.dateKey,
        idempotencyKey: data.idempotencyKey ?? null,
        rawPayload: data.rawPayload ? (data.rawPayload as Prisma.InputJsonValue) : undefined,
        createdById: data.createdById ?? null,
      },
    });
  }

  private async emitOutbox(
    eventType: string,
    workspaceId: string,
    actorId: string | null,
    resourceType: string,
    resourceId: string,
    data: Record<string, unknown>,
    tx?: Prisma.TransactionClient,
  ) {
    if (!this.outbox) return;
    if (tx) {
      await this.outbox.recordEvent({ eventType, workspaceId, actorId, resourceType, resourceId, data }, tx);
      return;
    }
    await this.outbox.recordEvent({ eventType, workspaceId, actorId, resourceType, resourceId, data }).catch(() => null);
  }

  // ======================== 1. OPERATIONS OVERVIEW & BLOCKERS ========================

  async getOperationsOverview(
    actorId: string,
    workspaceId: string,
    query?: { from?: string; to?: string },
  ) {
    const grant =
      (await findAttendanceGrant(this.authz, actorId, workspaceId, 'operations')) ||
      (await findAttendanceGrant(this.authz, actorId, workspaceId, 'approvals'));
    if (!grant) await assertAttendanceCapability(this.authz, actorId, workspaceId, 'operations');
    const scopeSets = await this.resolveVisibleScopeSets(actorId, workspaceId, grant!.scope);
    const isWorkspaceWide = scopeSets.visibleEmployeeIds === null;
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }

    const now = new Date();
    const wsMeta =
      typeof (this.reconciliation as any).getWorkspaceMeta === 'function'
        ? await (this.reconciliation as any).getWorkspaceMeta(workspaceId).catch(() => null)
        : null;
    const tz = wsMeta?.timezone || 'UTC';
    const todayKey = formatDateKeyInTz(now, tz);
    const fromKey = query?.from ? this.normalizeDateKey(query.from) : formatDateKeyInTz(new Date(now.getTime() - 30 * 86_400_000), tz);
    const toKey = query?.to ? this.normalizeDateKey(query.to) : todayKey;
    const periodKey = toKey.slice(0, 7);
    const approverInfo = await this.tryApproverScope(actorId, workspaceId);

    const empScopeWhere =
      scopeSets.visibleEmployeeIds !== null
        ? { employeeId: { in: scopeSets.visibleEmployeeIds.length ? scopeSets.visibleEmployeeIds : ['00000000-0000-0000-0000-000000000000'] } }
        : {};

    const [
      pendingRequests,
      verificationPendingList,
      missingPunchRecords,
      importBatchesCount,
      pendingImportCount,
      bulkJobsCount,
      adjustmentCount,
      periodRow,
      retroPendingCount,
      openDiscrepancyCount,
    ] = await Promise.all([
      (this.prisma.hrmsWorkforceRequest as any).findMany({
        where: {
          workspaceId,
          ...empScopeWhere,
          requestType: { in: [...WORKFORCE_UNIFIED_REQUEST_TYPES] },
          status: { in: ['PENDING', 'CHANGES_REQUESTED', 'IN_REVIEW'] },
        },
        select: { id: true, employeeId: true, userId: true, requestType: true, status: true, slaDueAt: true, escalationCount: true },
      }),
      this.prisma.attendanceVerificationReview.findMany({
        where: { workspaceId, ...empScopeWhere, status: { in: ['PENDING', 'MORE_EVIDENCE_REQUESTED', 'APPEALED'] } },
        select: { id: true, employeeId: true },
      }),
      this.prisma.attendanceRecord.count({
        where: {
          workspaceId,
          ...empScopeWhere,
          date: { gte: dateKeyToUtcDate(fromKey), lte: dateKeyToUtcDate(toKey) },
          OR: [
            { checkInAt: { not: null }, checkOutAt: null },
            { checkInAt: null, checkOutAt: { not: null } },
            { discrepancyStatus: 'OPEN' },
          ],
        },
      }),
      (this.prisma as any).attendanceImportBatch.count({ where: { workspaceId, ...(isWorkspaceWide ? {} : { createdById: actorId }) } }),
      (this.prisma as any).attendanceImportBatch.count({ where: { workspaceId, status: 'PENDING_APPROVAL', ...(isWorkspaceWide ? {} : { createdById: actorId }) } }),
      (this.prisma as any).attendanceBulkOperationJob.count({ where: { workspaceId, ...(isWorkspaceWide ? {} : { createdById: actorId }) } }),
      (this.prisma as any).attendanceAdjustmentEntry.count({
        where: { workspaceId, ...empScopeWhere, dateKey: { gte: fromKey, lte: toKey } },
      }),
      (this.prisma as any).hrmsAttendancePeriod
        ?.findFirst({
          where: { workspaceId, periodKey },
          select: { id: true, periodKey: true, status: true, version: true, lockedAt: true },
        })
        .catch(() => null),
      (this.prisma as any).hrmsPayrollRetroAdjustment
        ?.count({
          where: { workspaceId, ...empScopeWhere, status: 'PENDING_REVIEW' },
        })
        .catch(() => 0),
      this.prisma.attendanceRecord.count({
        where: {
          workspaceId,
          ...empScopeWhere,
          date: { gte: dateKeyToUtcDate(`${periodKey}-01`), lte: dateKeyToUtcDate(`${periodKey}-31`) },
          discrepancyStatus: 'OPEN',
        },
      }),
    ]);

    const verificationPendingCount = verificationPendingList.length;
    const overdueCount = pendingRequests.filter(
      (r: any) => r.slaDueAt && new Date(r.slaDueAt).getTime() < now.getTime(),
    ).length;
    const escalatedCount = pendingRequests.filter((r: any) => (r.escalationCount || 0) > 0).length;
    const actionablePendingRequests = approverInfo.canApprove
      ? pendingRequests.filter((r: any) => this.isEmployeeInScope(approverInfo.scopeSets, { id: r.employeeId, userId: r.userId }))
      : [];
    const actionableVerifications = approverInfo.canApprove
      ? verificationPendingList.filter((v: any) => this.isEmployeeInScope(approverInfo.scopeSets, { id: v.employeeId }))
      : [];
    const byType: Record<string, number> = {};
    for (const r of pendingRequests) {
      byType[r.requestType] = (byType[r.requestType] || 0) + 1;
    }

    return {
      periodKey,
      from: fromKey,
      to: toKey,
      counts: {
        pendingWorkforceRequests: pendingRequests.length,
        verificationExceptions: verificationPendingCount,
        missingOrDiscrepancyDays: missingPunchRecords,
        overdueSlaCount: overdueCount,
        escalatedCount,
        importBatchesTotal: importBatchesCount,
        pendingImportApprovals: pendingImportCount,
        bulkJobsTotal: bulkJobsCount,
        adjustmentEntriesInRange: adjustmentCount,
        byRequestType: byType,
      },
      payrollBlockers: {
        periodKey,
        periodStatus: periodRow?.status || 'OPEN',
        periodVersion: periodRow?.version ?? null,
        isLocked: periodRow?.status === 'LOCKED',
        openDiscrepancyCount,
        pendingApprovalsCount: approverInfo.canApprove
          ? actionablePendingRequests.length + actionableVerifications.length
          : 0,
        pendingRetroAdjustmentsCount: retroPendingCount || 0,
      },
    };
  }

  // ======================== 2. MANUAL ATTENDANCE V3 + LIVE PREVIEW ========================

  async previewManualAttendance(
    actorId: string,
    workspaceId: string,
    dto: PreviewManualAttendanceDto,
    editorScope?: { visibleEmployeeIds: string[] | null; visibleUserIds: string[] | null },
  ) {
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ', 'attendance_manual');
    }
    const scopeSets = editorScope ?? (await this.resolveEditorScope(actorId, workspaceId)).scopeSets;
    const employee = await this.resolveTargetEmployee(workspaceId, {
      employeeId: dto.employeeId,
      userId: dto.userId,
    });
    this.assertEmployeeWithinVisibleScope(
      scopeSets,
      employee,
      'You cannot preview attendance adjustments outside your authorized scope.',
    );

    const dateKey = this.normalizeDateKey(dto.date);
    const sessions = (dto.sessions || []).map((s) => ({
      sessionType: s.sessionType,
      breakCategory: s.breakCategory ?? null,
      isPaidBreak: Boolean(s.isPaidBreak),
      startedAt: new Date(s.startedAt),
      endedAt: s.endedAt ? new Date(s.endedAt) : null,
      workMode: s.workMode || dto.workMode || employee.workMode || 'ON_SITE',
    }));

    for (const s of sessions) {
      if (!Number.isFinite(s.startedAt.getTime()) || (s.endedAt && !Number.isFinite(s.endedAt.getTime()))) {
        throw new BadRequestException({ code: 'INVALID_SESSION_TIMESTAMP', message: 'Invalid session timestamp in manual entry.' });
      }
      if (s.endedAt && s.endedAt.getTime() <= s.startedAt.getTime()) {
        throw new BadRequestException({ code: 'INVALID_TIME_RANGE', message: 'Session end time must be later than start time.' });
      }
    }

    const workSessions = sessions.filter((s) => s.sessionType !== 'BREAK');
    const derivedCheckIn = dto.checkInAt
      ? new Date(dto.checkInAt)
      : workSessions.length > 0
        ? new Date(Math.min(...workSessions.map((s) => s.startedAt.getTime())))
        : undefined;
    const closedWorkEnds = workSessions.filter((s) => s.endedAt).map((s) => s.endedAt!.getTime());
    const derivedCheckOut = dto.checkOutAt
      ? new Date(dto.checkOutAt)
      : closedWorkEnds.length > 0
        ? new Date(Math.max(...closedWorkEnds))
        : undefined;

    if (derivedCheckIn && derivedCheckOut && derivedCheckOut.getTime() <= derivedCheckIn.getTime()) {
      throw new BadRequestException({ code: 'INVALID_TIME_RANGE', message: 'Check-out must be later than check-in.' });
    }

    const includePayrollEstimate = await this.canIncludePayrollImpact(actorId, workspaceId);
    const preview = await this.reconciliation.previewEmployeeDay(workspaceId, employee.id, dateKey, {
      overrideCheckInAt: derivedCheckIn,
      overrideCheckOutAt: derivedCheckOut,
      overrideStatus: dto.status ?? null,
      overrideWorkMode: dto.workMode ?? null,
      overrideSessions: sessions.length > 0 ? sessions : null,
      regularized: true,
      includePayrollEstimate,
    });
    if (!preview) {
      throw new BadRequestException({ code: 'PREVIEW_FAILED', message: 'Unable to simulate attendance calculation.' });
    }

    const mcDefaults = preview.policy.makerChecker || (await this.getWorkspaceMakerCheckerDefaults(workspaceId));
    const makerChecker = evaluateMakerCheckerRequirement({
      operationType: 'MANUAL',
      config: mcDefaults,
      affectedRecordsCount: 1,
      affectedEmployeesCount: 1,
      oldestDateKey: dateKey,
      maxWorkMinutesDelta: preview.diff.deltas.workMinutesDelta,
      maxOvertimeMinutesDelta: preview.diff.deltas.overtimeMinutesDelta,
      maxPayableUnitsDelta: preview.diff.deltas.payableUnitsDelta,
      touchesLockedOrClosingPeriod: preview.period.isLocked || preview.period.isClosing,
      touchesOwnRecord: Boolean(employee.userId && employee.userId === actorId),
      explicitSubmitForApproval: dto.submitForApproval === true,
      reason: dto.notes,
      hasEvidence: false,
    });

    return {
      employee: {
        id: employee.id,
        employeeCode: employee.employeeCode,
        fullName: employee.fullName,
        departmentId: employee.departmentId,
        branchId: employee.branchId,
        isAccountless: !employee.userId,
      },
      preview,
      makerChecker,
    };
  }

  async submitManualAttendanceV3(
    actorId: string,
    workspaceId: string,
    dto: SubmitManualAttendanceV3Dto,
  ) {
    const { scopeSets } = await this.resolveEditorScope(actorId, workspaceId);
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_manual');
    }

    const sim = await this.previewManualAttendance(actorId, workspaceId, dto, scopeSets);
    if (sim.makerChecker.validationErrors.length > 0) {
      throw new BadRequestException({
        code: 'MANUAL_POLICY_VALIDATION_FAILED',
        message: sim.makerChecker.validationErrors[0],
        details: sim.makerChecker.validationErrors,
      });
    }

    const { preview, makerChecker } = sim;
    if (preview.period.isLocked && !dto.allowRetroAdjustment) {
      throw new ConflictException({
        code: 'ATTENDANCE_PERIOD_LOCKED',
        message: `Attendance period ${preview.period.periodKey} is locked. Enable retro-adjustment routing or reopen the period before editing.`,
      });
    }

    const dateKey = preview.dateKey;
    const employee = await this.resolveTargetEmployee(workspaceId, { employeeId: sim.employee.id });

    // Maker-checker approval routing when triggered by policy or explicit toggle
    if (makerChecker.requiresApproval) {
      const trimmedIdemp = dto.idempotencyKey?.trim() || null;
      const lockedCreate = await this.runWithEmployeeLock(workspaceId, employee.id, async (txDb) => {
        if (trimmedIdemp) {
          const recent = await (txDb.hrmsWorkforceRequest as any).findMany({
            where: {
              workspaceId,
              employeeId: employee.id,
              requestType: 'ATTENDANCE_MANUAL',
              status: { notIn: ['CANCELLED', 'WITHDRAWN', 'EXPIRED'] },
            },
            orderBy: { createdAt: 'desc' },
            take: 30,
          });
          const hit = recent.find((r: any) => String(r.payload?.idempotencyKey || '') === trimmedIdemp);
          if (hit) {
            return { deduplicated: true, requestRow: hit };
          }
        }
        const alreadyOpen = await (txDb.hrmsWorkforceRequest as any).findFirst({
          where: {
            workspaceId,
            employeeId: employee.id,
            targetDate: dateKeyToUtcDate(dateKey),
            requestType: { in: ['ATTENDANCE_MANUAL', 'ATTENDANCE_REGULARIZATION'] },
            status: { in: ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'] },
          },
          select: { id: true },
        });
        if (alreadyOpen) {
          throw new ConflictException({
            code: 'DUPLICATE_CORRECTION_REQUEST',
            message: `An unresolved adjustment request for ${dateKey} already exists.`,
            workforceRequestId: alreadyOpen.id,
          });
        }
        const created = await (txDb.hrmsWorkforceRequest as any).create({
          data: {
            workspaceId,
            employeeId: employee.id,
            userId: employee.userId || actorId,
            requestType: 'ATTENDANCE_MANUAL',
            title: `Manual Attendance Adjustment — ${employee.fullName} (${dateKey})`,
            targetDate: dateKeyToUtcDate(dateKey),
            workMode: dto.workMode || employee.workMode || 'ON_SITE',
            beforeSnapshot: preview.diff.before as unknown as Prisma.InputJsonValue,
            afterSnapshot: preview.diff.after as unknown as Prisma.InputJsonValue,
            snapshotHash: preview.existingSnapshotHash,
            evidenceUrls: dto.evidenceUrls || [],
            attachmentAssetId: dto.attachmentAssetId || null,
            conflictSummary: {
              makerCheckerReasons: makerChecker.reasons,
              reasonCodes: makerChecker.reasonCodes,
              deltas: preview.diff.deltas,
              period: preview.period,
            } as Prisma.InputJsonValue,
            payload: {
              status: dto.status || preview.diff.after.status,
              checkInAt: dto.checkInAt || preview.diff.after.checkInAt,
              checkOutAt: dto.checkOutAt || preview.diff.after.checkOutAt,
              workMode: dto.workMode || preview.diff.after.workMode,
              sessions: dto.sessions || [],
              notes: dto.notes || null,
              allowRetroAdjustment: Boolean(dto.allowRetroAdjustment),
              submittedByUserId: actorId,
              idempotencyKey: trimmedIdemp,
            } as unknown as Prisma.InputJsonValue,
            reason: (dto.notes || 'Manual attendance entry').trim(),
            status: 'PENDING',
            slaDueAt: new Date(Date.now() + (makerChecker.effectiveConfig.slaDeadlineHours || 48) * 3600_000),
          },
        });
        return { deduplicated: false, requestRow: created };
      });
      const requestRow = lockedCreate.requestRow;
      if (lockedCreate.deduplicated) {
        return {
          status: 'PENDING_APPROVAL',
          requiresApproval: true,
          deduplicated: true,
          workforceRequestId: requestRow.id,
          approvalRequestId: requestRow.approvalRequestId || null,
          makerChecker,
          preview,
        };
      }

      const approvalRequestId = await this.submitToApprovalEngine({
        actorId,
        workspaceId,
        workforceRequestId: requestRow.id,
        entityType: 'ATTENDANCE_MANUAL',
        title: requestRow.title,
        remarks: requestRow.reason,
        evidenceUrls: dto.evidenceUrls,
        employee,
        makerChecker: makerChecker.effectiveConfig,
      });

      await this.audit.logEvent({
        userId: actorId,
        workspaceId,
        action: 'attendance.manual_submitted_for_approval',
        resourceType: 'hrms_workforce_request',
        resourceId: requestRow.id,
        newValues: { employeeId: employee.id, dateKey, reasons: makerChecker.reasonCodes },
      });

      return {
        status: 'PENDING_APPROVAL',
        requiresApproval: true,
        workforceRequestId: requestRow.id,
        approvalRequestId,
        makerChecker,
        preview,
      };
    }

    const applied = await this.applyManualMutationInternal({
      workspaceId,
      actorId,
      approvedById: actorId,
      employee,
      dateKey,
      status: dto.status || preview.diff.after.status,
      checkInAt: dto.checkInAt ? new Date(dto.checkInAt) : preview.diff.after.checkInAt ? new Date(preview.diff.after.checkInAt) : undefined,
      checkOutAt: dto.checkOutAt ? new Date(dto.checkOutAt) : preview.diff.after.checkOutAt ? new Date(preview.diff.after.checkOutAt) : undefined,
      workMode: dto.workMode || employee.workMode || 'ON_SITE',
      sessions: dto.sessions || [],
      notes: dto.notes || 'Manual attendance adjustment',
      evidenceUrls: dto.evidenceUrls || [],
      attachmentAssetId: dto.attachmentAssetId || null,
      ledgerSource: 'MANUAL',
      beforeSnapshot: preview.diff.before,
    });

    return {
      status: 'APPLIED',
      requiresApproval: false,
      record: applied.record,
      adjustmentEntry: applied.adjustmentEntry,
      lockedByPayroll: applied.lockedByPayroll,
      lockedByPeriod: applied.lockedByPeriod,
      retroAdjustmentCreated: applied.retroAdjustmentCreated,
      preview,
    };
  }

  private async applyManualMutationInternal(params: {
    workspaceId: string;
    actorId: string;
    requestedById?: string | null;
    approvedById?: string | null;
    employee: { id: string; userId?: string | null; workMode?: string | null; departmentId?: string | null; branchId?: string | null };
    dateKey: string;
    status: string;
    checkInAt?: Date;
    checkOutAt?: Date;
    workMode: string;
    sessions?: Array<{
      sessionType: string;
      breakCategory?: string | null;
      isPaidBreak?: boolean;
      startedAt: Date | string;
      endedAt?: Date | string | null;
      workMode?: string;
      notes?: string;
    }>;
    notes: string;
    evidenceUrls?: string[];
    attachmentAssetId?: string | null;
    ledgerSource: string;
    category?: string | null;
    workforceRequestId?: string | null;
    approvalRequestId?: string | null;
    importBatchId?: string | null;
    bulkJobId?: string | null;
    beforeSnapshot?: unknown;
    isSupervisorEntry?: boolean;
    /** The adjustment this change undoes. */
    reversalOfId?: string | null;
    /** Runs inside the same transaction, before anything is written. Throwing leaves attendance untouched. */
    beforeApply?: (db: PrismaService, existing: any, txClient?: Prisma.TransactionClient) => Promise<void>;
    /** The times were missing and are now confirmed by a person: closes the open session and the discrepancy. */
    resolvesMissingPunch?: boolean;
    closeBreakAt?: Date | null;
  }) {
    const dateUtc = dateKeyToUtcDate(params.dateKey);
    const txRes = await this.runWithEmployeeLock(params.workspaceId, params.employee.id, async (txDb, txClient) => {
      const existing = await txDb.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId: params.workspaceId, employeeId: params.employee.id, date: dateUtc } },
        include: { sessions: { orderBy: { startedAt: 'asc' } } },
      });
      if (params.beforeApply) await params.beforeApply(txDb, existing, txClient);
      const lockedPeriod = await this.reconciliation.isDatePeriodLocked(params.workspaceId, params.dateKey, txClient, {
        employeeId: params.employee.id,
      });
      const isLocked = Boolean(existing?.payrollLockedAt || (existing as any)?.periodLockedAt || lockedPeriod);

      if (!isLocked && existing && params.checkOutAt) {
        // A confirmed check-out also ends what was still running, otherwise the person keeps showing as working
        for (const open of (existing.sessions || []).filter((x) => !x.endedAt && x.startedAt.getTime() < params.checkOutAt!.getTime())) {
          const requestedEnd =
            open.sessionType === 'BREAK' && params.closeBreakAt && params.closeBreakAt.getTime() > open.startedAt.getTime()
              ? params.closeBreakAt
              : params.checkOutAt;
          const endedAt = requestedEnd.getTime() > params.checkOutAt.getTime() ? params.checkOutAt : requestedEnd;
          await txDb.attendanceSession.update({
            where: { id: open.id },
            data: { endedAt, durationMinutes: Math.max(0, Math.round((endedAt.getTime() - open.startedAt.getTime()) / 60_000)) },
          });
        }
      }

      // Preserve raw historical check-in/check-out & never overwrite raw* fields on locked/existing tracked records!
      let targetRecordId = existing?.id || null;
      if (!isLocked) {
        if (!existing) {
          const created = await txDb.attendanceRecord.create({
            data: {
              workspaceId: params.workspaceId,
              employeeId: params.employee.id,
              userId: params.employee.userId || null,
              date: dateUtc,
              status: params.status,
              workMode: params.workMode,
              source: params.ledgerSource === 'IMPORT' ? 'IMPORT' : params.ledgerSource === 'REGULARIZATION' ? 'REGULARIZATION' : 'MANUAL',
              rawSource: params.ledgerSource === 'IMPORT' ? 'IMPORT' : params.isSupervisorEntry ? 'SUPERVISOR' : 'MANUAL',
              checkInAt: params.checkInAt ?? null,
              checkOutAt: params.checkOutAt ?? null,
              rawCheckInAt: params.checkInAt ?? null,
              rawCheckOutAt: params.checkOutAt ?? null,
              rawEvidence: params.isSupervisorEntry
                ? ({ supervisorActorId: params.actorId, mode: 'SUPERVISOR' } as Prisma.InputJsonValue)
                : Prisma.DbNull,
              notes: params.notes,
              approvedById: params.approvedById || params.actorId,
              approvedAt: new Date(),
            },
          });
          targetRecordId = created.id;
        } else {
          await txDb.attendanceRecord.update({
            where: { id: existing.id },
            data: {
              status: params.status,
              workMode: params.workMode,
              ...(params.checkInAt !== undefined ? { checkInAt: params.checkInAt } : {}),
              ...(params.checkOutAt !== undefined ? { checkOutAt: params.checkOutAt } : {}),
              notes: params.notes,
              approvedById: params.approvedById || params.actorId,
              approvedAt: new Date(),
            },
          });
        }

        // Write manual session segments when supplied cleanly (preserving historical non-manual sessions untouched if desired, or replacing prior manual segments)
        if (params.sessions && params.sessions.length > 0 && targetRecordId) {
          await txDb.attendanceSession.deleteMany({
            where: { workspaceId: params.workspaceId, attendanceRecordId: targetRecordId, isManual: true },
          });
          for (const seg of params.sessions) {
            const startedAt = new Date(seg.startedAt);
            const endedAt = seg.endedAt ? new Date(seg.endedAt) : null;
            const durationMinutes =
              endedAt && endedAt.getTime() > startedAt.getTime()
                ? Math.round((endedAt.getTime() - startedAt.getTime()) / 60_000)
                : 0;
            await txDb.attendanceSession.create({
              data: {
                workspaceId: params.workspaceId,
                attendanceRecordId: targetRecordId,
                employeeId: params.employee.id,
                userId: params.employee.userId || null,
                sessionType: seg.sessionType,
                startedAt,
                endedAt,
                durationMinutes,
                isPaidBreak: Boolean(seg.isPaidBreak),
                breakCategory: seg.breakCategory ?? null,
                workMode: seg.workMode || params.workMode,
                source: params.ledgerSource === 'SUPERVISOR' ? 'SUPERVISOR' : 'MANUAL',
                method: params.ledgerSource === 'SUPERVISOR' ? 'SUPERVISOR' : 'MANUAL',
                notes: seg.notes || params.notes,
                isManual: true,
              },
            });
          }
        }
      }

      const recalc = await this.reconciliation.recalculateEmployeeDay(
        params.workspaceId,
        params.employee.id,
        params.dateKey,
        {
          actorId: params.actorId,
          overrideCheckInAt: params.checkInAt,
          overrideCheckOutAt: params.checkOutAt,
          overrideStatus: params.status,
          overrideWorkMode: params.workMode,
          regularized: true,
          regularizationRequestId: params.workforceRequestId ?? undefined,
          reason: params.notes,
          createIfMissing: true,
          sourceOverride:
            params.ledgerSource === 'IMPORT'
              ? 'IMPORT'
              : params.ledgerSource === 'REGULARIZATION'
                ? 'REGULARIZATION'
                : 'MANUAL',
          prismaTx: txClient,
        },
      );

      let finalRecord: any = recalc?.record || existing;
      const hadOpenDiscrepancy = existing?.discrepancyStatus === 'OPEN' || finalRecord?.discrepancyStatus === 'OPEN';
      if (params.resolvesMissingPunch && hadOpenDiscrepancy && !isLocked && finalRecord?.id) {
        finalRecord = await txDb.attendanceRecord.update({
          where: { id: finalRecord.id },
          data: {
            discrepancyStatus: 'RESOLVED',
            discrepancyResolutionNote: params.notes,
            resolvedById: params.approvedById || params.actorId,
            resolvedAt: new Date(),
          },
          include: { shift: true, sessions: { orderBy: { startedAt: 'asc' } } },
        });
      }
      await this.appendPunchEvent(txDb, {
        workspaceId: params.workspaceId,
        employeeId: params.employee.id,
        userId: params.employee.userId,
        attendanceRecordId: finalRecord?.id ?? targetRecordId ?? null,
        eventType: 'MANUAL_ADJUSTMENT',
        method: params.isSupervisorEntry ? 'SUPERVISOR' : params.ledgerSource === 'IMPORT' ? 'IMPORT' : 'MANUAL',
        workMode: params.workMode,
        occurredAt: new Date(),
        dateKey: params.dateKey,
        rawPayload: {
          source: params.ledgerSource,
          status: params.status,
          checkInAt: params.checkInAt?.toISOString() ?? null,
          checkOutAt: params.checkOutAt?.toISOString() ?? null,
          notes: params.notes,
          supervisorActorId: params.isSupervisorEntry ? params.actorId : null,
        },
        createdById: params.actorId,
      });

      const afterSnapshot = finalRecord
        ? {
            status: finalRecord.status,
            workMode: finalRecord.workMode,
            checkInAt: finalRecord.checkInAt ? new Date(finalRecord.checkInAt).toISOString() : null,
            checkOutAt: finalRecord.checkOutAt ? new Date(finalRecord.checkOutAt).toISOString() : null,
            workMinutes: finalRecord.workMinutes,
            breakMinutes: finalRecord.breakMinutes,
            overtimeMinutes: finalRecord.overtimeMinutes,
            payableUnits: decToNum(finalRecord.payableUnits ?? 0, 4),
          }
        : null;

      const calcMeta = (finalRecord?.calculationMeta as any) || {};
      const entry = await this.recordAdjustmentLedgerEntry(txDb, {
        workspaceId: params.workspaceId,
        employeeId: params.employee.id,
        attendanceRecordId: finalRecord?.id ?? targetRecordId ?? null,
        dateKey: params.dateKey,
        source: params.ledgerSource,
        category: params.category ?? null,
        beforeSnapshot: params.beforeSnapshot ?? null,
        afterSnapshot,
        deltaSummary:
          params.beforeSnapshot && afterSnapshot
            ? {
                workMinutesDelta:
                  (afterSnapshot.workMinutes || 0) - Number((params.beforeSnapshot as any).workMinutes || 0),
                payableUnitsDelta: roundDec(
                  dec(afterSnapshot.payableUnits || 0).minus(dec((params.beforeSnapshot as any).payableUnits || 0)),
                  4,
                ).toNumber(),
              }
            : null,
        reason: params.notes,
        evidenceUrls: params.evidenceUrls || [],
        attachmentAssetId: params.attachmentAssetId || null,
        policyId: calcMeta.policyId || null,
        policyVersionNumber: typeof calcMeta.policyVersion === 'number' ? calcMeta.policyVersion : null,
        shiftId: finalRecord?.shiftId || null,
        shiftVersion: typeof (finalRecord as any)?.shiftVersion === 'number' ? (finalRecord as any).shiftVersion : null,
        workforceRequestId: params.workforceRequestId || null,
        approvalRequestId: params.approvalRequestId || null,
        importBatchId: params.importBatchId || null,
        bulkJobId: params.bulkJobId || null,
        reversalOfId: params.reversalOfId || null,
        actorId: params.requestedById ?? params.actorId,
        approvedById: params.approvedById || params.actorId,
        approvedAt: new Date(),
      });

      return {
        record: finalRecord,
        adjustmentEntry: entry,
        lockedByPayroll: Boolean(recalc?.lockedByPayroll),
        lockedByPeriod: Boolean((recalc as any)?.lockedByPeriod),
        retroAdjustmentCreated: Boolean((recalc as any)?.retroAdjustmentCreated),
      };
    });

    await this.audit.logEvent({
      userId: params.actorId,
      workspaceId: params.workspaceId,
      action: `attendance.${params.ledgerSource.toLowerCase()}_applied`,
      resourceType: 'attendance_record',
      resourceId: txRes.record?.id || params.employee.id,
      newValues: { employeeId: params.employee.id, dateKey: params.dateKey, status: params.status },
    });

    await this.emitOutbox(
      'attendance.manual_updated',
      params.workspaceId,
      params.actorId,
      'ATTENDANCE_RECORD',
      txRes.record?.id || params.employee.id,
      {
        attendanceRecordId: txRes.record?.id || null,
        employeeId: params.employee.id,
        dateKey: params.dateKey,
        status: params.status,
      },
    );

    return txRes;
  }

  // ======================== 3. BULK WORKFORCE OPERATIONS ENGINE ========================

  private async resolveBulkItems(
    workspaceId: string,
    scopeSets: { visibleEmployeeIds: string[] | null; visibleUserIds: string[] | null },
    dto: BulkAttendanceOperationDto,
  ): Promise<BulkOperationItemDto[]> {
    if (dto.items && dto.items.length > 0) {
      return dto.items.slice(0, 500);
    }

    const empWhere: any = { workspaceId, deletedAt: null, archivedAt: null };
    if (dto.employeeIds?.length) empWhere.id = { in: dto.employeeIds };
    if (dto.departmentId) empWhere.departmentId = dto.departmentId;
    if (dto.branchId) empWhere.branchId = dto.branchId;
    if (dto.teamId) empWhere.teamId = dto.teamId;

    const employees = await this.prisma.employee.findMany({
      where: empWhere,
      select: { id: true, userId: true, employeeCode: true },
      take: 250,
    });
    const scopedEmployees = employees.filter((e) => {
      try {
        this.assertEmployeeWithinVisibleScope(scopeSets, e, 'Out of scope');
        return true;
      } catch {
        return false;
      }
    });

    let dateKeys: string[] = [];
    if (dto.dates && dto.dates.length > 0) {
      dateKeys = dto.dates.map((d) => this.normalizeDateKey(d));
    } else if (dto.fromDate && dto.toDate) {
      dateKeys = eachDateKey(this.normalizeDateKey(dto.fromDate), this.normalizeDateKey(dto.toDate), 31);
    } else {
      const wsMeta = await this.reconciliation.getWorkspaceMeta(workspaceId);
      dateKeys = [formatDateKeyInTz(new Date(), wsMeta.timezone)];
    }

    const generated: BulkOperationItemDto[] = [];
    for (const emp of scopedEmployees) {
      for (const dk of dateKeys) {
        if (generated.length >= 500) break;
        generated.push({
          employeeId: emp.id,
          date: dk,
          status: dto.defaultStatus,
          workMode: dto.defaultWorkMode,
          checkInAt: dto.defaultCheckInTime
            ? parseRowTimeOnDate(dk, dto.defaultCheckInTime)?.toISOString() ?? undefined
            : undefined,
          checkOutAt: dto.defaultCheckOutTime
            ? parseRowTimeOnDate(dk, dto.defaultCheckOutTime)?.toISOString() ?? undefined
            : undefined,
          notes: dto.reason,
        });
      }
    }
    if (generated.length === 0) {
      throw new BadRequestException({ code: 'EMPTY_BULK_TARGET', message: 'No employees or dates matched the bulk selection within your scope.' });
    }
    return generated;
  }

  /** `authorizedScope` is for server callers that already checked the person's permission, scope and plan themselves. */
  async previewBulkOperations(
    actorId: string,
    workspaceId: string,
    dto: BulkAttendanceOperationDto,
    authorizedScope?: { visibleEmployeeIds: string[] | null; visibleUserIds: string[] | null },
  ) {
    if (this.entitlements && !authorizedScope) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ', 'attendance_bulk_import');
    }
    // Approving records is limited by the approver's scope, every other action by the editor's scope
    const scopeSets =
      authorizedScope ??
      (dto.actionType === 'APPROVE_RECORDS'
        ? await this.resolveApproverScope(actorId, workspaceId)
        : await this.resolveEditorScope(actorId, workspaceId)
      ).scopeSets;
    const items = await this.resolveBulkItems(workspaceId, scopeSets, dto);
    const effLimits =
      typeof (this.entitlements as any)?.getEffectiveAttendanceLimits === 'function'
        ? await (this.entitlements as any).getEffectiveAttendanceLimits(workspaceId).catch(() => null)
        : null;
    const maxBulkRecords = effLimits?.bulkRecordsMax ?? 500;
    if (items.length > maxBulkRecords) {
      throw new BadRequestException({
        code: 'BULK_RECORD_LIMIT_EXCEEDED',
        message: `Bulk attendance operations support up to ${maxBulkRecords} records per batch under current governance limits (requested ${items.length}).`,
        limit: maxBulkRecords,
        requested: items.length,
      });
    }
    const mcDefaults = await this.getWorkspaceMakerCheckerDefaults(workspaceId);
    const includePayrollEstimate = await this.canIncludePayrollImpact(actorId, workspaceId);

    const previewItems: Array<{
      employeeId: string;
      employeeCode: string;
      fullName: string;
      dateKey: string;
      status: 'READY' | 'LOCKED_SKIPPED' | 'INVALID' | 'SCOPE_DENIED';
      error?: string;
      isLockedPeriod: boolean;
      before?: any;
      after?: any;
      deltas?: any;
    }> = [];

    let oldestDateKey: string | null = null;
    let maxWorkDelta = 0;
    let maxOtDelta = 0;
    let maxPayableDelta = 0;
    let touchesLockedOrClosing = false;
    let touchesOwnRecord = false;
    const uniqueEmp = new Set<string>();

    for (const item of items) {
      const dateKey = this.normalizeDateKey(item.date);
      if (!oldestDateKey || dateKey < oldestDateKey) oldestDateKey = dateKey;
      const emp = await this.prisma.employee.findFirst({
        where: { id: item.employeeId, workspaceId, deletedAt: null },
        select: { id: true, userId: true, employeeCode: true, fullName: true },
      });
      if (!emp) {
        previewItems.push({
          employeeId: item.employeeId,
          employeeCode: 'UNKNOWN',
          fullName: 'Unknown Employee',
          dateKey,
          status: 'INVALID',
          error: 'Employee not found in this workspace.',
          isLockedPeriod: false,
        });
        continue;
      }

      try {
        this.assertEmployeeWithinVisibleScope(scopeSets, emp, 'Outside authorized scope.');
      } catch (e: any) {
        previewItems.push({
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          dateKey,
          status: 'SCOPE_DENIED',
          error: e?.message || 'Outside authorized scope.',
          isLockedPeriod: false,
        });
        continue;
      }

      uniqueEmp.add(emp.id);
      if (emp.userId && emp.userId === actorId) touchesOwnRecord = true;
      const inAt = item.checkInAt ? new Date(item.checkInAt) : undefined;
      const outAt = item.checkOutAt ? new Date(item.checkOutAt) : undefined;
      if (inAt && outAt && outAt.getTime() <= inAt.getTime()) {
        previewItems.push({
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          fullName: emp.fullName,
          dateKey,
          status: 'INVALID',
          error: 'Check-out must be later than check-in.',
          isLockedPeriod: false,
        });
        continue;
      }

      const dayPreview = await this.reconciliation.previewEmployeeDay(workspaceId, emp.id, dateKey, {
        overrideCheckInAt: inAt,
        overrideCheckOutAt: outAt,
        overrideStatus: item.status ?? null,
        overrideWorkMode: item.workMode ?? null,
        regularized: ['CORRECT_PUNCHES', 'RESOLVE_DISCREPACCIES', 'APPLY_ADJUSTMENTS'].includes(dto.actionType),
        includePayrollEstimate,
      });

      if (dayPreview) {
        maxWorkDelta = Math.max(maxWorkDelta, Math.abs(dayPreview.diff.deltas.workMinutesDelta));
        maxOtDelta = Math.max(maxOtDelta, Math.abs(dayPreview.diff.deltas.overtimeMinutesDelta));
        maxPayableDelta = Math.max(maxPayableDelta, Math.abs(dayPreview.diff.deltas.payableUnitsDelta));
        if (dayPreview.period.isClosing || (dayPreview.period.isLocked && dto.allowRetroAdjustment)) touchesLockedOrClosing = true;
      }

      const isLocked = Boolean(dayPreview?.period.isLocked);
      previewItems.push({
        employeeId: emp.id,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        dateKey,
        status: isLocked && !dto.allowRetroAdjustment ? 'LOCKED_SKIPPED' : 'READY',
        error: isLocked && !dto.allowRetroAdjustment ? `Period ${dateKey.slice(0, 7)} is locked.` : undefined,
        isLockedPeriod: isLocked,
        before: dayPreview?.diff.before,
        after: dayPreview?.diff.after,
        deltas: dayPreview?.diff.deltas,
      });
    }

    const readyCount = previewItems.filter((x) => x.status === 'READY').length;
    const lockedCount = previewItems.filter((x) => x.status === 'LOCKED_SKIPPED').length;
    const invalidCount = previewItems.filter((x) => x.status === 'INVALID' || x.status === 'SCOPE_DENIED').length;

    const makerChecker = evaluateMakerCheckerRequirement({
      operationType: 'BULK',
      config: mcDefaults,
      affectedRecordsCount: readyCount,
      affectedEmployeesCount: uniqueEmp.size,
      oldestDateKey,
      maxWorkMinutesDelta: maxWorkDelta,
      maxOvertimeMinutesDelta: maxOtDelta,
      maxPayableUnitsDelta: maxPayableDelta,
      touchesLockedOrClosingPeriod: touchesLockedOrClosing,
      touchesOwnRecord,
      explicitSubmitForApproval: dto.submitForApproval === true,
      reason: dto.reason,
    });

    return {
      actionType: dto.actionType,
      processingMode: dto.processingMode || 'PARTIAL_SUCCESS',
      summary: {
        totalItems: previewItems.length,
        readyCount,
        lockedCount,
        invalidCount,
        affectedEmployeesCount: uniqueEmp.size,
      },
      makerChecker,
      items: previewItems,
    };
  }

  async executeBulkOperations(
    actorId: string,
    workspaceId: string,
    dto: BulkAttendanceOperationDto,
    authorizedScope?: { visibleEmployeeIds: string[] | null; visibleUserIds: string[] | null },
  ) {
    if (!authorizedScope) {
      if (dto.actionType === 'APPROVE_RECORDS') await this.resolveApproverScope(actorId, workspaceId);
      else await this.resolveEditorScope(actorId, workspaceId);
    }
    if (this.entitlements && !authorizedScope) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_bulk_import');
    }

    // Idempotency guard for repeated bulk job clicks/retries
    if (dto.idempotencyKey) {
      const existingJob = await (this.prisma as any).attendanceBulkOperationJob.findUnique({
        where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey: dto.idempotencyKey } },
      });
      if (existingJob) {
        return { duplicateIdempotent: true, job: existingJob };
      }
    }

    const preview = await this.previewBulkOperations(actorId, workspaceId, dto, authorizedScope);
    const processingMode = dto.processingMode || 'PARTIAL_SUCCESS';

    if (processingMode === 'ALL_OR_NOTHING' && (preview.summary.invalidCount > 0 || (preview.summary.lockedCount > 0 && !dto.allowRetroAdjustment))) {
      throw new BadRequestException({
        code: 'BULK_ALL_OR_NOTHING_ABORTED',
        message: `All-or-nothing bulk validation failed: ${preview.summary.invalidCount} invalid item(s) and ${preview.summary.lockedCount} locked item(s).`,
        preview,
      });
    }

    if (preview.makerChecker.requiresApproval) {
      const job = await (this.prisma as any).attendanceBulkOperationJob.create({
        data: {
          workspaceId,
          actionType: dto.actionType,
          processingMode,
          idempotencyKey: dto.idempotencyKey || null,
          status: 'PENDING_APPROVAL',
          totalItems: preview.summary.totalItems,
          processedItems: 0,
          succeededItems: 0,
          failedItems: preview.summary.invalidCount,
          skippedLockedItems: preview.summary.lockedCount,
          reason: dto.reason,
          requestPayload: {
            ...dto,
            items: preview.items.map((p) => ({
              employeeId: p.employeeId,
              date: p.dateKey,
              status: p.after?.status,
              checkInAt: p.after?.checkInAt,
              checkOutAt: p.after?.checkOutAt,
              workMode: p.after?.workMode,
            })),
          } as Prisma.InputJsonValue,
          resultSummary: preview.summary as Prisma.InputJsonValue,
          createdById: actorId,
        },
      });

      const wr = await (this.prisma.hrmsWorkforceRequest as any).create({
        data: {
          workspaceId,
          employeeId: await this.anchorEmployeeId(workspaceId, actorId, preview.items.find((p) => p.status === 'READY')?.employeeId),
          userId: actorId,
          requestType: 'ATTENDANCE_BULK_ADJUSTMENT',
          title: `Bulk ${dto.actionType.replace(/_/g, ' ')} (${preview.summary.readyCount} records)`,
          targetDate: preview.items[0]?.dateKey ? dateKeyToUtcDate(preview.items[0].dateKey) : new Date(),
          beforeSnapshot: { count: preview.summary.totalItems, previewSample: preview.items.slice(0, 5) } as Prisma.InputJsonValue,
          afterSnapshot: { actionType: dto.actionType, summary: preview.summary } as Prisma.InputJsonValue,
          conflictSummary: {
            bulkJobId: job.id,
            makerCheckerReasons: preview.makerChecker.reasons,
          } as Prisma.InputJsonValue,
          payload: {
            bulkJobId: job.id,
            actionType: dto.actionType,
            submittedByUserId: actorId,
            affectedEmployeeIds: [...new Set(preview.items.filter((p) => p.status === 'READY').map((p) => p.employeeId))],
          } as Prisma.InputJsonValue,
          reason: dto.reason,
          status: 'PENDING',
          slaDueAt: new Date(Date.now() + (preview.makerChecker.effectiveConfig.slaDeadlineHours || 48) * 3600_000),
        },
      });

      const approvalRequestId = await this.submitToApprovalEngine({
        actorId,
        workspaceId,
        workforceRequestId: wr.id,
        entityType: 'ATTENDANCE_BULK_ADJUSTMENT',
        title: wr.title,
        remarks: dto.reason,
        employee: { id: wr.employeeId, userId: actorId },
        makerChecker: preview.makerChecker.effectiveConfig,
      });

      await (this.prisma as any).attendanceBulkOperationJob.update({
        where: { id: job.id },
        data: { approvalRequestId: approvalRequestId || null },
      });

      return {
        status: 'PENDING_APPROVAL',
        requiresApproval: true,
        jobId: job.id,
        workforceRequestId: wr.id,
        approvalRequestId,
        makerChecker: preview.makerChecker,
        preview,
      };
    }

    const job = await (this.prisma as any).attendanceBulkOperationJob.create({
      data: {
        workspaceId,
        actionType: dto.actionType,
        processingMode,
        idempotencyKey: dto.idempotencyKey || null,
        status: 'PROCESSING',
        totalItems: preview.summary.totalItems,
        reason: dto.reason,
        requestPayload: dto as unknown as Prisma.InputJsonValue,
        createdById: actorId,
        approvedById: actorId,
        approvedAt: new Date(),
      },
    });

    const outcome = await this.applyBulkJobItems(workspaceId, actorId, actorId, job.id, dto, preview.items);
    return { status: outcome.finalJob.status, requiresApproval: false, job: outcome.finalJob, results: outcome.results };
  }

  private async applyBulkJobItems(
    workspaceId: string,
    actorId: string,
    approvedById: string,
    bulkJobId: string,
    dto: BulkAttendanceOperationDto,
    evaluatedItems: Array<{ employeeId: string; dateKey: string; status: string; isLockedPeriod: boolean; before?: any }>,
  ) {
    const resolvedItems = await this.resolveBulkItems(
      workspaceId,
      { visibleEmployeeIds: null, visibleUserIds: null },
      dto,
    );
    const byKey = new Map<string, BulkOperationItemDto>();
    for (const it of resolvedItems) {
      byKey.set(`${it.employeeId}:${this.normalizeDateKey(it.date)}`, it);
    }

    let succeeded = 0;
    let failed = 0;
    let skippedLocked = 0;
    const results: Array<{ employeeId: string; dateKey: string; outcome: string; message?: string }> = [];

    for (const ev of evaluatedItems) {
      if (ev.status === 'LOCKED_SKIPPED') {
        skippedLocked += 1;
        results.push({ employeeId: ev.employeeId, dateKey: ev.dateKey, outcome: 'LOCKED_SKIPPED', message: 'Period is locked' });
        continue;
      }
      if (ev.status === 'INVALID' || ev.status === 'SCOPE_DENIED') {
        failed += 1;
        results.push({ employeeId: ev.employeeId, dateKey: ev.dateKey, outcome: ev.status });
        continue;
      }

      const rawItem = byKey.get(`${ev.employeeId}:${ev.dateKey}`);
      const emp = await this.prisma.employee.findFirst({ where: { id: ev.employeeId, workspaceId, deletedAt: null } });
      if (!emp) {
        failed += 1;
        results.push({ employeeId: ev.employeeId, dateKey: ev.dateKey, outcome: 'FAILED', message: 'Employee missing' });
        continue;
      }

      try {
        if (dto.actionType === 'APPROVE_RECORDS') {
          const outcome = await this.runWithEmployeeLock(workspaceId, emp.id, async (txDb, txClient) => {
            const rec = await txDb.attendanceRecord.findUnique({
              where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dateKeyToUtcDate(ev.dateKey) } },
            });
            if (!rec) {
              return { status: 'MISSING_RECORD' as const };
            }
            const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, ev.dateKey, txClient, {
              employeeId: emp.id,
            });
            if (rec.payrollLockedAt || (rec as any).periodLockedAt || lockedPeriod) {
              return { status: 'LOCKED' as const };
            }
            // Flagged evidence has its own review with its own approval; a bulk approval must not skip it
            const openReviews = await txDb.attendanceVerificationReview.count({
              where: { workspaceId, attendanceRecordId: rec.id, status: { in: ['PENDING', 'MORE_EVIDENCE_REQUESTED', 'APPEALED'] } },
            });
            if (openReviews > 0) {
              return { status: 'VERIFICATION_REVIEW_PENDING' as const };
            }
            await txDb.attendanceRecord.update({
              where: { id: rec.id },
              data: {
                approvedById,
                approvedAt: new Date(),
                discrepancyStatus: rec.discrepancyStatus === 'OPEN' ? 'RESOLVED' : rec.discrepancyStatus,
                verificationStatus: ['FLAGGED', 'REVIEW_REQUIRED', 'PENDING'].includes(rec.verificationStatus)
                  ? 'VERIFIED'
                  : rec.verificationStatus,
              },
            });
            await this.recordAdjustmentLedgerEntry(txDb, {
              workspaceId,
              employeeId: emp.id,
              attendanceRecordId: rec.id,
              dateKey: ev.dateKey,
              source: 'BULK',
              category: dto.actionType,
              beforeSnapshot: ev.before || null,
              afterSnapshot: { ...ev.before, approvedAt: new Date().toISOString() },
              reason: dto.reason,
              bulkJobId,
              actorId,
              approvedById,
              approvedAt: new Date(),
            });
            return { status: 'APPROVED' as const };
          });
          if (outcome.status === 'MISSING_RECORD') {
            failed += 1;
            results.push({ employeeId: emp.id, dateKey: ev.dateKey, outcome: 'MISSING_RECORD' });
            continue;
          }
          if (outcome.status === 'LOCKED') {
            failed += 1;
            results.push({
              employeeId: emp.id,
              dateKey: ev.dateKey,
              outcome: 'LOCKED',
              message: 'Attendance record is locked by a closed attendance or finalized payroll period.',
            });
            continue;
          }
          if (outcome.status === 'VERIFICATION_REVIEW_PENDING') {
            failed += 1;
            results.push({
              employeeId: emp.id,
              dateKey: ev.dateKey,
              outcome: 'VERIFICATION_REVIEW_PENDING',
              message: 'Decide the open verification review for this day first.',
            });
            continue;
          }
        } else {
          await this.applyManualMutationInternal({
            workspaceId,
            actorId,
            approvedById,
            employee: emp,
            dateKey: ev.dateKey,
            status: rawItem?.status || 'PRESENT',
            checkInAt: rawItem?.checkInAt ? new Date(rawItem.checkInAt) : undefined,
            checkOutAt: rawItem?.checkOutAt ? new Date(rawItem.checkOutAt) : undefined,
            workMode: rawItem?.workMode || emp.workMode || 'ON_SITE',
            notes: rawItem?.notes ? `${dto.reason} (${rawItem.notes})` : dto.reason,
            ledgerSource: 'BULK',
            category: dto.actionType,
            bulkJobId,
            beforeSnapshot: ev.before || null,
          });
        }
        succeeded += 1;
        results.push({ employeeId: emp.id, dateKey: ev.dateKey, outcome: 'APPLIED' });
      } catch (err: any) {
        failed += 1;
        results.push({ employeeId: emp.id, dateKey: ev.dateKey, outcome: 'FAILED', message: err?.message });
      }
    }

    const finalStatus =
      succeeded === 0 && (failed > 0 || skippedLocked > 0)
        ? 'FAILED'
        : failed > 0 || skippedLocked > 0
          ? 'PARTIAL_SUCCESS'
          : 'COMPLETED';

    const finalJob = await (this.prisma as any).attendanceBulkOperationJob.update({
      where: { id: bulkJobId },
      data: {
        status: finalStatus,
        processedItems: evaluatedItems.length,
        succeededItems: succeeded,
        failedItems: failed,
        skippedLockedItems: skippedLocked,
        approvedById,
        approvedAt: new Date(),
        resultSummary: { succeeded, failed, skippedLocked, results } as Prisma.InputJsonValue,
      },
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.bulk_job_completed',
      resourceType: 'attendance_bulk_operation_job',
      resourceId: bulkJobId,
      newValues: { actionType: dto.actionType, status: finalStatus, succeeded, failed, skippedLocked },
    });

    return { finalJob, results };
  }

  async listBulkOperationJobs(actorId: string, workspaceId: string) {
    const jobOwner = await this.resolveJobOwnerFilter(actorId, workspaceId);
    return (this.prisma as any).attendanceBulkOperationJob.findMany({
      where: { workspaceId, ...jobOwner },
      orderBy: { createdAt: 'desc' },
      take: 40,
    });
  }

  async getBulkOperationJob(actorId: string, workspaceId: string, jobId: string) {
    const jobOwner = await this.resolveJobOwnerFilter(actorId, workspaceId);
    const job = await (this.prisma as any).attendanceBulkOperationJob.findFirst({
      where: { id: jobId, workspaceId, ...jobOwner },
    });
    if (!job) throw new NotFoundException('Bulk operation job not found.');
    return job;
  }

  // ======================== 4. CSV & XLSX ATTENDANCE IMPORT ENGINE ========================

  async downloadImportTemplate(actorId: string, workspaceId: string, format: 'csv' | 'xlsx') {
    await this.resolveEditorScope(actorId, workspaceId);
    if (format === 'xlsx') {
      const buffer = await generateImportTemplateXlsx(true);
      return {
        fileName: 'attendance-import-template.xlsx',
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer,
      };
    }
    const csv = toCsvString(
      ['employeeCode', 'externalBadgeId', 'date', 'checkInAt', 'checkOutAt', 'status', 'workMode', 'breakMinutes', 'notes'],
      [['EMP-001', '', '2026-12-01', '2026-12-01T09:00:00Z', '2026-12-01T18:00:00Z', 'PRESENT', 'ON_SITE', '60', 'Regular attendance sync']],
    );
    return {
      fileName: 'attendance-import-template.csv',
      contentType: 'text/csv; charset=utf-8',
      buffer: Buffer.from(csv, 'utf8'),
    };
  }

  async listImportTemplates(actorId: string, workspaceId: string) {
    await this.resolveEditorScope(actorId, workspaceId);
    return (this.prisma as any).attendanceImportTemplate.findMany({
      where: { workspaceId },
      orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
    });
  }

  async upsertImportTemplate(actorId: string, workspaceId: string, dto: UpsertImportTemplateDto) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_EDIT, { workspaceId });
    if (dto.isDefault) {
      await (this.prisma as any).attendanceImportTemplate.updateMany({
        where: { workspaceId, isDefault: true },
        data: { isDefault: false },
      });
    }
    if (dto.id) {
      const existing = await (this.prisma as any).attendanceImportTemplate.findFirst({ where: { id: dto.id, workspaceId } });
      if (!existing) throw new NotFoundException('Import template not found.');
      return (this.prisma as any).attendanceImportTemplate.update({
        where: { id: dto.id },
        data: {
          name: dto.name,
          fileType: dto.fileType || existing.fileType,
          columnMapping: dto.columnMapping as Prisma.InputJsonValue,
          conflictStrategy: dto.conflictStrategy || existing.conflictStrategy,
          isDefault: dto.isDefault ?? existing.isDefault,
        },
      });
    }
    return (this.prisma as any).attendanceImportTemplate.create({
      data: {
        workspaceId,
        name: dto.name,
        fileType: dto.fileType || 'BOTH',
        columnMapping: dto.columnMapping as Prisma.InputJsonValue,
        conflictStrategy: dto.conflictStrategy || 'SUBMIT_CORRECTION',
        isDefault: Boolean(dto.isDefault),
        createdById: actorId,
      },
    });
  }

  async deleteImportTemplate(actorId: string, workspaceId: string, templateId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_EDIT, { workspaceId });
    const existing = await (this.prisma as any).attendanceImportTemplate.findFirst({ where: { id: templateId, workspaceId } });
    if (!existing) throw new NotFoundException('Import template not found.');
    await (this.prisma as any).attendanceImportTemplate.delete({ where: { id: templateId } });
    return { deleted: true, id: templateId };
  }

  private async extractRowsFromImportDto(dto: ImportAttendanceRequestDto): Promise<{
    fileName: string;
    fileType: 'CSV' | 'XLSX';
    fileHash: string;
    headers: string[];
    rawRows: Array<Record<string, string>>;
  }> {
    if (Array.isArray(dto.rows) && dto.rows.length > 0) {
      const normRows = dto.rows.map((r) => {
        const rec: Record<string, string> = {};
        for (const [k, v] of Object.entries(r || {})) {
          rec[k] = sanitizeImportedText(v);
        }
        return rec;
      });
      const headers = Array.from(new Set(normRows.flatMap((r) => Object.keys(r))));
      const hash = crypto.createHash('sha256').update(JSON.stringify(normRows)).digest('hex');
      return {
        fileName: dto.fileName || 'manual-rows.json',
        fileType: dto.fileType || 'CSV',
        fileHash: hash,
        headers,
        rawRows: normRows,
      };
    }

    if (dto.fileBase64) {
      const cleanB64 = dto.fileBase64.replace(/^data:[^;]+;base64,/, '');
      const buf = Buffer.from(cleanB64, 'base64');
      const fileHash = crypto.createHash('sha256').update(buf).digest('hex');
      const isXlsx = dto.fileType === 'XLSX' || (dto.fileName || '').toLowerCase().endsWith('.xlsx');
      if (isXlsx) {
        const parsed = await parseXlsxBuffer(buf);
        return {
          fileName: dto.fileName || 'attendance-import.xlsx',
          fileType: 'XLSX',
          fileHash,
          headers: parsed.headers,
          rawRows: parsed.rows,
        };
      }
      const parsed = parseCsvText(buf.toString('utf8'));
      return {
        fileName: dto.fileName || 'attendance-import.csv',
        fileType: 'CSV',
        fileHash,
        headers: parsed.headers,
        rawRows: parsed.rows,
      };
    }

    if (dto.csvContent) {
      const buf = Buffer.from(dto.csvContent, 'utf8');
      const fileHash = crypto.createHash('sha256').update(buf).digest('hex');
      const parsed = parseCsvText(dto.csvContent);
      return {
        fileName: dto.fileName || 'attendance-import.csv',
        fileType: 'CSV',
        fileHash,
        headers: parsed.headers,
        rawRows: parsed.rows,
      };
    }

    throw new BadRequestException({
      code: 'IMPORT_SOURCE_REQUIRED',
      message: 'Provide an uploaded CSV/XLSX file, raw CSV content, or mapped rows.',
    });
  }

  async previewImport(actorId: string, workspaceId: string, dto: ImportAttendanceRequestDto) {
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ', 'attendance_bulk_import');
    }
    const canEdit = await this.authz.can(actorId, PermissionKey.ATTENDANCE_EDIT, { workspaceId });
    await this.authz.assertPermission(
      actorId,
      canEdit ? PermissionKey.ATTENDANCE_EDIT : PermissionKey.ATTENDANCE_MANAGE,
      { workspaceId },
    );
    const scope = await this.authz.getEffectiveScope(
      actorId,
      canEdit ? PermissionKey.ATTENDANCE_EDIT : PermissionKey.ATTENDANCE_MANAGE,
      { workspaceId },
    );
    const scopeSets = await this.resolveVisibleScopeSets(actorId, workspaceId, scope);

    const extracted = await this.extractRowsFromImportDto(dto);
    if (extracted.rawRows.length === 0) {
      throw new BadRequestException({ code: 'EMPTY_IMPORT_FILE', message: 'The uploaded file contains no attendance rows.' });
    }
    const effLimits =
      typeof (this.entitlements as any)?.getEffectiveAttendanceLimits === 'function'
        ? await (this.entitlements as any).getEffectiveAttendanceLimits(workspaceId).catch(() => null)
        : null;
    const maxImportRows = effLimits?.importRowsMax ?? 2000;
    if (extracted.rawRows.length > maxImportRows) {
      throw new BadRequestException({
        code: 'IMPORT_ROW_LIMIT',
        message: `Import batches support up to ${maxImportRows.toLocaleString()} rows per batch under current governance limits (uploaded ${extracted.rawRows.length.toLocaleString()}).`,
        limit: maxImportRows,
        requested: extracted.rawRows.length,
      });
    }

    let templateMapping: Record<string, string> = {};
    let conflictStrategy = dto.conflictStrategy || 'SUBMIT_CORRECTION';
    if (dto.templateId) {
      const tpl = await (this.prisma as any).attendanceImportTemplate.findFirst({ where: { id: dto.templateId, workspaceId } });
      if (tpl) {
        templateMapping = (tpl.columnMapping as Record<string, string>) || {};
        if (!dto.conflictStrategy) conflictStrategy = tpl.conflictStrategy;
      }
    }

    const suggestedMapping = suggestColumnMapping(extracted.headers);
    const columnMapping: Record<string, string> = {
      ...suggestedMapping,
      ...templateMapping,
      ...(dto.columnMapping || {}),
    };

    const existingBatchWithSameHash = await (this.prisma as any).attendanceImportBatch.findFirst({
      where: { workspaceId, fileHash: extracted.fileHash, status: { in: ['COMPLETED', 'PARTIAL_SUCCESS', 'PENDING_APPROVAL'] } },
      orderBy: { createdAt: 'desc' },
      select: { id: true, fileName: true, status: true, createdAt: true, importedRows: true },
    });

    const [workspaceEmployees, credentials, mcDefaults] = await Promise.all([
      this.prisma.employee.findMany({
        where: { workspaceId, deletedAt: null },
        select: { id: true, userId: true, employeeCode: true, fullName: true, workMode: true, departmentId: true, branchId: true },
      }),
      (this.prisma as any).attendanceEmployeeCredential
        ?.findMany({
          where: { workspaceId, isActive: true },
          select: { employeeId: true, externalUserId: true, cardNumber: true },
        })
        .catch(() => []),
      this.getWorkspaceMakerCheckerDefaults(workspaceId),
    ]);

    const byEmpId = new Map(workspaceEmployees.map((e) => [e.id, e]));
    const byEmpCode = new Map(workspaceEmployees.map((e) => [e.employeeCode.toLowerCase(), e]));
    const byBadge = new Map<string, (typeof workspaceEmployees)[number]>();
    for (const c of credentials || []) {
      const emp = byEmpId.get(c.employeeId);
      if (emp && c.externalUserId) byBadge.set(String(c.externalUserId).toLowerCase(), emp);
      if (emp && c.cardNumber) byBadge.set(String(c.cardNumber).toLowerCase(), emp);
    }

    const rowResults: Array<any> = [];
    const seenRowKeys = new Set<string>();
    let oldestDateKey: string | null = null;
    let touchesLockedOrClosing = false;
    const uniqueEmps = new Set<string>();
    const includePayrollEstimate = await this.canIncludePayrollImpact(actorId, workspaceId);

    for (let idx = 0; idx < extracted.rawRows.length; idx += 1) {
      const raw = extracted.rawRows[idx];
      const readField = (canonical: string) => {
        const mappedHeader = columnMapping[canonical] || canonical;
        return sanitizeImportedText(raw[mappedHeader] ?? raw[canonical] ?? '');
      };

      const rawEmpId = readField('employeeId');
      const rawEmpCode = readField('employeeCode');
      const rawBadge = readField('externalBadgeId');
      const rawDate = readField('date');
      const rawIn = readField('checkInAt');
      const rawOut = readField('checkOutAt');
      const rawStatus = (readField('status') || 'PRESENT').toUpperCase();
      const rawMode = (readField('workMode') || '').toUpperCase();
      const rawNotes = readField('notes');

      const errors: string[] = [];
      const warnings: string[] = [];

      const matchedEmp =
        (rawEmpId ? byEmpId.get(rawEmpId) : undefined) ||
        (rawEmpCode ? byEmpCode.get(rawEmpCode.toLowerCase()) : undefined) ||
        (rawBadge ? byBadge.get(rawBadge.toLowerCase()) : undefined);

      if (!matchedEmp) {
        if (rawEmpId) {
          errors.push(`Cross-workspace or unknown employeeId "${rawEmpId}" rejected.`);
        } else {
          errors.push(`Unable to map employee (${rawEmpCode || rawBadge || 'missing identifier'}).`);
        }
      } else {
        try {
          this.assertEmployeeWithinVisibleScope(scopeSets, matchedEmp, 'Employee is outside your authorized scope.');
        } catch {
          errors.push(`Employee ${matchedEmp.employeeCode} is outside your authorized scope.`);
        }
      }

      let dateKey: string | null = null;
      if (!rawDate) {
        errors.push('Missing attendance date.');
      } else {
        const m = /^(\d{4}-\d{2}-\d{2})/.exec(rawDate);
        if (!m) {
          errors.push(`Invalid date format "${rawDate}". Expected YYYY-MM-DD.`);
        } else {
          dateKey = m[1];
          if (!oldestDateKey || dateKey < oldestDateKey) oldestDateKey = dateKey;
        }
      }

      const checkInAt = dateKey && rawIn ? parseRowTimeOnDate(dateKey, rawIn) : null;
      let checkOutAt = dateKey && rawOut ? parseRowTimeOnDate(dateKey, rawOut) : null;
      if (rawIn && !checkInAt) errors.push(`Invalid checkInAt timestamp "${rawIn}".`);
      if (rawOut && !checkOutAt) errors.push(`Invalid checkOutAt timestamp "${rawOut}".`);
      if (checkInAt && checkOutAt && checkOutAt.getTime() <= checkInAt.getTime()) {
        // Handle HH:mm overnight shift shorthand neatly if checkOutAt wasn't full ISO
        if (/^\d{1,2}:\d{2}/.test(rawOut)) {
          checkOutAt = new Date(checkOutAt.getTime() + 86_400_000);
        } else {
          errors.push('checkOutAt must be later than checkInAt.');
        }
      }

      if (rawStatus && !VALID_ATTENDANCE_STATUSES.includes(rawStatus as any)) {
        errors.push(`Unsupported attendance status "${rawStatus}".`);
      }
      const workMode = rawMode
        ? VALID_WORK_MODES.includes(rawMode as any)
          ? rawMode
          : null
        : matchedEmp?.workMode || 'ON_SITE';
      if (!workMode) errors.push(`Unsupported workMode "${rawMode}".`);

      if (matchedEmp && dateKey) {
        const dupKey = `${matchedEmp.id}:${dateKey}`;
        if (seenRowKeys.has(dupKey)) {
          warnings.push('Duplicate employee+date row within uploaded file; only first/latest precedence applies.');
        }
        seenRowKeys.add(dupKey);
      }

      let hasExistingRecord = false;
      let hasVerifiedExisting = false;
      let isLockedPeriod = false;
      let dayPreview: any = null;

      if (errors.length === 0 && matchedEmp && dateKey) {
        uniqueEmps.add(matchedEmp.id);
        const existingRec = await this.prisma.attendanceRecord.findUnique({
          where: { workspaceId_employeeId_date: { workspaceId, employeeId: matchedEmp.id, date: dateKeyToUtcDate(dateKey) } },
          select: { id: true, status: true, source: true, checkInAt: true, checkOutAt: true, verificationStatus: true, payrollLockedAt: true, periodLockedAt: true },
        });
        const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, dateKey, undefined, { employeeId: matchedEmp.id });
        hasExistingRecord = Boolean(existingRec);
        hasVerifiedExisting = Boolean(existingRec && (existingRec.verificationStatus === 'VERIFIED' || existingRec.checkInAt));
        isLockedPeriod = Boolean(existingRec?.payrollLockedAt || existingRec?.periodLockedAt || lockedPeriod);

        dayPreview = await this.reconciliation.previewEmployeeDay(workspaceId, matchedEmp.id, dateKey, {
          overrideCheckInAt: checkInAt,
          overrideCheckOutAt: checkOutAt,
          overrideStatus: rawStatus,
          overrideWorkMode: workMode,
          regularized: true,
          includePayrollEstimate,
        });
        if (dayPreview?.period?.isClosing) touchesLockedOrClosing = true;
      }

      const outcome =
        errors.length > 0
          ? 'ERROR'
          : isLockedPeriod
            ? 'LOCKED_CONFLICT'
            : hasExistingRecord
              ? 'CONFLICT_EXISTING'
              : 'READY_CREATE';

      rowResults.push({
        rowNumber: idx + 1,
        employeeId: matchedEmp?.id ?? null,
        employeeCode: matchedEmp?.employeeCode ?? (rawEmpCode || rawBadge || null),
        fullName: matchedEmp?.fullName ?? null,
        dateKey,
        status: rawStatus,
        workMode: workMode || 'ON_SITE',
        checkInAt: checkInAt?.toISOString() ?? null,
        checkOutAt: checkOutAt?.toISOString() ?? null,
        notes: rawNotes || null,
        hasExistingRecord,
        hasVerifiedExisting,
        isLockedPeriod,
        outcome,
        errors,
        warnings,
        previewDiff: dayPreview?.diff || null,
      });
    }

    const totalRows = rowResults.length;
    const errorRows = rowResults.filter((r) => r.outcome === 'ERROR').length;
    const lockedRows = rowResults.filter((r) => r.outcome === 'LOCKED_CONFLICT').length;
    const conflictRows = rowResults.filter((r) => r.outcome === 'CONFLICT_EXISTING').length;
    const validRows = totalRows - errorRows;

    const makerChecker = evaluateMakerCheckerRequirement({
      operationType: 'IMPORT',
      config: mcDefaults,
      affectedRecordsCount: validRows,
      affectedEmployeesCount: uniqueEmps.size,
      oldestDateKey,
      touchesLockedOrClosingPeriod: touchesLockedOrClosing,
      explicitSubmitForApproval: Boolean(dto.submitForApproval),
      replaceDerivedImport: conflictStrategy === 'REPLACE_DERIVED' && conflictRows > 0,
      reason: dto.reason || `Import ${extracted.fileName}`,
    });

    const summary = {
      fileName: extracted.fileName,
      fileType: extracted.fileType,
      fileHash: extracted.fileHash,
      isDuplicateFile: Boolean(existingBatchWithSameHash),
      previousDuplicateBatch: existingBatchWithSameHash,
      headers: extracted.headers,
      suggestedMapping,
      columnMapping,
      conflictStrategy,
      totalRows,
      validRows,
      errorRows,
      conflictRows,
      lockedRows,
      readyCreateRows: rowResults.filter((r) => r.outcome === 'READY_CREATE').length,
      affectedEmployeesCount: uniqueEmps.size,
      makerChecker,
    };

    const batch = await (this.prisma as any).attendanceImportBatch.create({
      data: {
        workspaceId,
        fileName: extracted.fileName,
        fileHash: extracted.fileHash,
        fileType: extracted.fileType,
        status: 'PREVIEWED',
        conflictStrategy,
        totalRows,
        validRows,
        errorRows,
        conflictRows,
        lockedSkippedRows: lockedRows,
        columnMapping: columnMapping as Prisma.InputJsonValue,
        summary: summary as unknown as Prisma.InputJsonValue,
        rowResults: rowResults as Prisma.InputJsonValue,
        createdById: actorId,
      },
    });

    return {
      batchId: batch.id,
      summary,
      rowResults,
    };
  }

  async executeImport(actorId: string, workspaceId: string, dto: ImportAttendanceRequestDto) {
    const { scopeSets } = await this.resolveEditorScope(actorId, workspaceId);
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_bulk_import');
    }

    let batch: any = null;
    if (dto.batchId) {
      batch = await (this.prisma as any).attendanceImportBatch.findFirst({ where: { id: dto.batchId, workspaceId } });
      if (!batch) throw new NotFoundException('Import batch not found.');
      if (['COMPLETED', 'PARTIAL_SUCCESS'].includes(batch.status) && !dto.allowDuplicateReimport) {
        return { duplicateIdempotent: true, batch };
      }
    } else {
      const prev = await this.previewImport(actorId, workspaceId, dto);
      batch = await (this.prisma as any).attendanceImportBatch.findUnique({ where: { id: prev.batchId } });
    }

    const summary = (batch.summary || {}) as Record<string, any>;
    if (summary.isDuplicateFile && !dto.allowDuplicateReimport) {
      throw new ConflictException({
        code: 'DUPLICATE_IMPORT_FILE',
        message: `This exact file (${summary.fileName}) was already processed in batch ${summary.previousDuplicateBatch?.id}. Pass allowDuplicateReimport=true to re-run intentionally.`,
        previousBatch: summary.previousDuplicateBatch,
      });
    }

    const conflictStrategy = dto.conflictStrategy || batch.conflictStrategy || 'SUBMIT_CORRECTION';
    const rowResults = (Array.isArray(batch.rowResults) ? batch.rowResults : []) as Array<any>;
    const mcDefaults = await this.getWorkspaceMakerCheckerDefaults(workspaceId);
    const conflictCount = rowResults.filter((r) => r.outcome === 'CONFLICT_EXISTING').length;
    const validRows = rowResults.filter((r) => r.outcome !== 'ERROR').length;
    // The batch may have been previewed by someone with a wider scope: check the people in it again
    const batchEmployees = await this.prisma.employee.findMany({
      where: { workspaceId, id: { in: [...new Set(rowResults.map((r) => r.employeeId).filter(Boolean))] as string[] } },
      select: { id: true, userId: true, employeeCode: true },
    });
    for (const emp of batchEmployees) {
      this.assertEmployeeWithinVisibleScope(scopeSets, emp, `This import changes ${emp.employeeCode}, who is outside your scope.`);
    }
    if (batch.status === 'PENDING_APPROVAL') {
      throw new ConflictException({ code: 'IMPORT_AWAITING_APPROVAL', message: 'This import is already waiting for approval.' });
    }
    const makerChecker = evaluateMakerCheckerRequirement({
      operationType: 'IMPORT',
      config: mcDefaults,
      affectedRecordsCount: validRows,
      affectedEmployeesCount: new Set(rowResults.filter((r) => r.employeeId).map((r) => r.employeeId)).size,
      touchesLockedOrClosingPeriod: rowResults.some((r) => r.isLockedPeriod),
      touchesOwnRecord: batchEmployees.some((e) => e.userId === actorId),
      explicitSubmitForApproval: dto.submitForApproval === true,
      replaceDerivedImport: conflictStrategy === 'REPLACE_DERIVED' && conflictCount > 0,
      reason: dto.reason || `Import batch ${batch.fileName}`,
    });

    if (makerChecker.requiresApproval) {
      const affectedEmployeeIds = [...new Set(rowResults.filter((r) => r.outcome !== 'ERROR' && r.employeeId).map((r) => String(r.employeeId)))];
      const wr = await (this.prisma.hrmsWorkforceRequest as any).create({
        data: {
          workspaceId,
          employeeId: await this.anchorEmployeeId(workspaceId, actorId, affectedEmployeeIds[0]),
          userId: actorId,
          requestType: 'ATTENDANCE_IMPORT_BATCH',
          title: `Import Batch: ${batch.fileName} (${validRows} rows, strategy: ${conflictStrategy})`,
          targetDate: new Date(),
          beforeSnapshot: { conflictRows: conflictCount, lockedRows: batch.lockedSkippedRows } as Prisma.InputJsonValue,
          afterSnapshot: { batchId: batch.id, totalRows: batch.totalRows, validRows, conflictStrategy } as Prisma.InputJsonValue,
          conflictSummary: { batchId: batch.id, makerCheckerReasons: makerChecker.reasons } as Prisma.InputJsonValue,
          payload: { batchId: batch.id, conflictStrategy, submittedByUserId: actorId, affectedEmployeeIds } as Prisma.InputJsonValue,
          reason: dto.reason || `Imported ${batch.fileName} via ${conflictStrategy}`,
          status: 'PENDING',
          slaDueAt: new Date(Date.now() + (makerChecker.effectiveConfig.slaDeadlineHours || 48) * 3600_000),
        },
      });

      const approvalRequestId = await this.submitToApprovalEngine({
        actorId,
        workspaceId,
        workforceRequestId: wr.id,
        entityType: 'ATTENDANCE_IMPORT_BATCH',
        title: wr.title,
        remarks: dto.reason || wr.title,
        employee: { id: wr.employeeId, userId: actorId },
        makerChecker: makerChecker.effectiveConfig,
      });

      const updatedBatch = await (this.prisma as any).attendanceImportBatch.update({
        where: { id: batch.id },
        data: { status: 'PENDING_APPROVAL', conflictStrategy, approvalRequestId: approvalRequestId || null },
      });

      return {
        status: 'PENDING_APPROVAL',
        requiresApproval: true,
        batch: updatedBatch,
        workforceRequestId: wr.id,
        approvalRequestId,
        makerChecker,
      };
    }

    const appliedBatch = await this.commitImportBatch(workspaceId, actorId, actorId, batch.id, conflictStrategy);
    return { status: appliedBatch.status, requiresApproval: false, batch: appliedBatch };
  }

  private async commitImportBatch(
    workspaceId: string,
    actorId: string,
    approvedById: string,
    batchId: string,
    conflictStrategyOverride?: string,
  ) {
    const batch = await (this.prisma as any).attendanceImportBatch.findFirst({ where: { id: batchId, workspaceId } });
    if (!batch) throw new NotFoundException('Import batch not found.');

    const strategy = conflictStrategyOverride || batch.conflictStrategy || 'SUBMIT_CORRECTION';
    const rowResults = (Array.isArray(batch.rowResults) ? batch.rowResults : []) as Array<any>;
    const updatedRows: Array<any> = [];

    let importedRows = 0;
    let skippedRows = 0;
    let errorRows = 0;
    let lockedSkippedRows = 0;

    for (const row of rowResults) {
      if (row.outcome === 'ERROR' || !row.employeeId || !row.dateKey) {
        errorRows += 1;
        updatedRows.push({ ...row, executionOutcome: 'SKIPPED_ERROR' });
        continue;
      }
      if (row.isLockedPeriod) {
        lockedSkippedRows += 1;
        updatedRows.push({ ...row, executionOutcome: 'LOCKED_SKIPPED' });
        continue;
      }

      const emp = await this.prisma.employee.findFirst({ where: { id: row.employeeId, workspaceId, deletedAt: null } });
      if (!emp) {
        errorRows += 1;
        updatedRows.push({ ...row, executionOutcome: 'EMPLOYEE_NOT_FOUND' });
        continue;
      }

      const hasConflict = Boolean(row.hasExistingRecord);
      if (hasConflict && (strategy === 'SKIP' || strategy === 'CREATE_MISSING')) {
        skippedRows += 1;
        updatedRows.push({ ...row, executionOutcome: 'SKIPPED_CONFLICT' });
        continue;
      }

      if (hasConflict && strategy === 'SUBMIT_CORRECTION') {
        const wr = await (this.prisma.hrmsWorkforceRequest as any).create({
          data: {
            workspaceId,
            employeeId: emp.id,
            userId: emp.userId || actorId,
            requestType: 'ATTENDANCE_REGULARIZATION',
            title: `Import Conflict Review — ${emp.fullName} (${row.dateKey})`,
            targetDate: dateKeyToUtcDate(row.dateKey),
            workMode: row.workMode || 'ON_SITE',
            beforeSnapshot: row.previewDiff?.before || null,
            afterSnapshot: row.previewDiff?.after || null,
            payload: {
              requestedStatus: row.status,
              requestedCheckInAt: row.checkInAt,
              requestedCheckOutAt: row.checkOutAt,
              importBatchId: batch.id,
              rowNumber: row.rowNumber,
              submittedByUserId: actorId,
            } as Prisma.InputJsonValue,
            reason: row.notes || `Imported conflict row #${row.rowNumber} from ${batch.fileName}`,
            status: 'PENDING',
          },
        });
        importedRows += 1;
        updatedRows.push({ ...row, executionOutcome: 'ROUTED_TO_CORRECTION', workforceRequestId: wr.id });
        continue;
      }

      if (hasConflict && strategy === 'ROUTE_REVIEW') {
        const rec = await this.prisma.attendanceRecord.findUnique({
          where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dateKeyToUtcDate(row.dateKey) } },
          select: { id: true },
        });
        const review = await this.prisma.attendanceVerificationReview.create({
          data: {
            workspaceId,
            employeeId: emp.id,
            attendanceRecordId: rec?.id || null,
            dateKey: row.dateKey,
            queueCategory: 'LOCATION_DISCREPANCY',
            status: 'PENDING',
            riskLevel: 'MEDIUM',
            riskScore: 40,
            riskSignals: [{ code: 'IMPORT_CONFLICT', message: `Import batch ${batch.fileName} row #${row.rowNumber} conflicted with existing attendance.` }],
            verificationResults: [{ method: 'IMPORT', status: 'REVIEW_REQUIRED', batchId: batch.id, row }],
          },
        });
        importedRows += 1;
        updatedRows.push({ ...row, executionOutcome: 'ROUTED_TO_REVIEW', verificationReviewId: review.id });
        continue;
      }

      if (hasConflict && strategy === 'APPEND_PUNCHES') {
        const rec = await this.prisma.attendanceRecord.findUnique({
          where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dateKeyToUtcDate(row.dateKey) } },
        });
        if (row.checkInAt) {
          await this.appendPunchEvent(this.prisma, {
            workspaceId,
            employeeId: emp.id,
            userId: emp.userId,
            attendanceRecordId: rec?.id || null,
            eventType: 'CHECK_IN',
            method: 'IMPORT',
            workMode: row.workMode || 'ON_SITE',
            occurredAt: new Date(row.checkInAt),
            dateKey: row.dateKey,
            rawPayload: { importBatchId: batch.id, rowNumber: row.rowNumber },
            createdById: actorId,
          });
        }
        if (row.checkOutAt) {
          await this.appendPunchEvent(this.prisma, {
            workspaceId,
            employeeId: emp.id,
            userId: emp.userId,
            attendanceRecordId: rec?.id || null,
            eventType: 'CHECK_OUT',
            method: 'IMPORT',
            workMode: row.workMode || 'ON_SITE',
            occurredAt: new Date(row.checkOutAt),
            dateKey: row.dateKey,
            rawPayload: { importBatchId: batch.id, rowNumber: row.rowNumber },
            createdById: actorId,
          });
        }
        await this.recordAdjustmentLedgerEntry(this.prisma, {
          workspaceId,
          employeeId: emp.id,
          attendanceRecordId: rec?.id || null,
          dateKey: row.dateKey,
          source: 'IMPORT',
          category: 'APPEND_PUNCHES',
          beforeSnapshot: row.previewDiff?.before || null,
          afterSnapshot: { appendedCheckInAt: row.checkInAt, appendedCheckOutAt: row.checkOutAt },
          reason: row.notes || `Appended punch from import ${batch.fileName}`,
          importBatchId: batch.id,
          actorId,
          approvedById,
          approvedAt: new Date(),
        });
        importedRows += 1;
        updatedRows.push({ ...row, executionOutcome: 'APPENDED_PUNCH' });
        continue;
      }

      // READY_CREATE or REPLACE_DERIVED (preserves rawCheckInAt/rawCheckOutAt if record already exists!)
      await this.applyManualMutationInternal({
        workspaceId,
        actorId,
        approvedById,
        employee: emp,
        dateKey: row.dateKey,
        status: row.status || 'PRESENT',
        checkInAt: row.checkInAt ? new Date(row.checkInAt) : undefined,
        checkOutAt: row.checkOutAt ? new Date(row.checkOutAt) : undefined,
        workMode: row.workMode || emp.workMode || 'ON_SITE',
        notes: row.notes || `Imported from ${batch.fileName} (row #${row.rowNumber})`,
        ledgerSource: 'IMPORT',
        category: hasConflict ? 'REPLACE_DERIVED' : 'CREATE_MISSING',
        importBatchId: batch.id,
        beforeSnapshot: row.previewDiff?.before || null,
      });
      importedRows += 1;
      updatedRows.push({ ...row, executionOutcome: hasConflict ? 'REPLACED_DERIVED' : 'IMPORTED' });
    }

    const status =
      errorRows === rowResults.length
        ? 'FAILED'
        : errorRows > 0 || skippedRows > 0 || lockedSkippedRows > 0
          ? 'PARTIAL_SUCCESS'
          : 'COMPLETED';

    const saved = await (this.prisma as any).attendanceImportBatch.update({
      where: { id: batch.id },
      data: {
        status,
        conflictStrategy: strategy,
        importedRows,
        skippedRows,
        errorRows,
        lockedSkippedRows,
        approvedById,
        approvedAt: new Date(),
        rowResults: updatedRows as Prisma.InputJsonValue,
      },
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.import_batch_executed',
      resourceType: 'attendance_import_batch',
      resourceId: batch.id,
      newValues: { status, importedRows, skippedRows, errorRows, lockedSkippedRows, strategy },
    });

    return saved;
  }

  async listImportBatches(actorId: string, workspaceId: string) {
    const jobOwner = await this.resolveJobOwnerFilter(actorId, workspaceId);
    return (this.prisma as any).attendanceImportBatch.findMany({
      where: { workspaceId, ...jobOwner },
      orderBy: { createdAt: 'desc' },
      take: 40,
      select: {
        id: true,
        fileName: true,
        fileHash: true,
        fileType: true,
        status: true,
        conflictStrategy: true,
        totalRows: true,
        validRows: true,
        importedRows: true,
        skippedRows: true,
        errorRows: true,
        conflictRows: true,
        lockedSkippedRows: true,
        approvalRequestId: true,
        createdById: true,
        approvedById: true,
        approvedAt: true,
        createdAt: true,
      },
    });
  }

  async getImportBatch(actorId: string, workspaceId: string, batchId: string) {
    const jobOwner = await this.resolveJobOwnerFilter(actorId, workspaceId);
    const batch = await (this.prisma as any).attendanceImportBatch.findFirst({ where: { id: batchId, workspaceId, ...jobOwner } });
    if (!batch) throw new NotFoundException('Import batch not found.');
    return batch;
  }

  async downloadImportErrors(actorId: string, workspaceId: string, batchId: string, format: 'csv' | 'xlsx') {
    const batch = await this.getImportBatch(actorId, workspaceId, batchId);
    const rows = (Array.isArray(batch.rowResults) ? batch.rowResults : []) as Array<any>;
    if (format === 'xlsx') {
      const buf = await generateImportErrorsXlsx(rows);
      return {
        fileName: `import-report-${batchId.slice(0, 8)}.xlsx`,
        contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        buffer: buf,
      };
    }
    const csv = toCsvString(
      ['rowNumber', 'employeeCode', 'dateKey', 'outcome', 'executionOutcome', 'errors', 'warnings'],
      rows.map((r) => [
        r.rowNumber,
        r.employeeCode || '',
        r.dateKey || '',
        r.outcome,
        r.executionOutcome || '',
        (r.errors || []).join('; '),
        (r.warnings || []).join('; '),
      ]),
    );
    return {
      fileName: `import-report-${batchId.slice(0, 8)}.csv`,
      contentType: 'text/csv; charset=utf-8',
      buffer: Buffer.from(csv, 'utf8'),
    };
  }

  // ======================== 5. SMART MISSING PUNCH RESOLUTION CENTER ========================

  async getMissingPunchQueue(
    actorId: string,
    workspaceId: string,
    query?: { from?: string; to?: string; category?: string; departmentId?: string },
  ) {
    const { scopeSets } = await this.resolveScopeOrFallback(actorId, workspaceId, PermissionKey.ATTENDANCE_VIEW);
    const now = new Date();
    const wsMeta =
      typeof (this.reconciliation as any).getWorkspaceMeta === 'function'
        ? await (this.reconciliation as any).getWorkspaceMeta(workspaceId).catch(() => null)
        : null;
    const tz = wsMeta?.timezone || 'UTC';
    const fromKey = query?.from ? this.normalizeDateKey(query.from) : formatDateKeyInTz(new Date(now.getTime() - 30 * 86_400_000), tz);
    const toKey = query?.to ? this.normalizeDateKey(query.to) : formatDateKeyInTz(now, tz);

    const empScopeWhere =
      scopeSets.visibleEmployeeIds !== null
        ? { employeeId: { in: scopeSets.visibleEmployeeIds.length ? scopeSets.visibleEmployeeIds : ['00000000-0000-0000-0000-000000000000'] } }
        : {};

    const [records, offlineConflicts, deviceFailures] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where: {
          workspaceId,
          ...empScopeWhere,
          date: { gte: dateKeyToUtcDate(fromKey), lte: dateKeyToUtcDate(toKey) },
          ...(query?.departmentId ? { employee: { departmentId: query.departmentId } } : {}),
          OR: [
            { checkInAt: { not: null }, checkOutAt: null },
            { checkInAt: null, checkOutAt: { not: null } },
            { discrepancyStatus: 'OPEN' },
            { sessions: { some: { endedAt: null } } },
          ],
        },
        include: {
          employee: { select: { id: true, employeeCode: true, fullName: true, departmentId: true, branchId: true, userId: true } },
          shift: true,
          sessions: { orderBy: { startedAt: 'asc' } },
        },
        orderBy: { date: 'desc' },
        take: 250,
      }),
      (this.prisma as any).attendancePunchEvent
        .findMany({
          where: { workspaceId, ...empScopeWhere, conflictStatus: 'CONFLICT', dateKey: { gte: fromKey, lte: toKey } },
          include: { employee: { select: { id: true, employeeCode: true, fullName: true } } },
          take: 50,
        })
        .catch(() => []),
      (await findAttendanceGrant(this.authz, actorId, workspaceId, 'devices'))?.scope !== PermissionScope.ALL
        ? Promise.resolve([])
        : (this.prisma as any).attendanceDeviceSyncLog
        ?.findMany({
          where: { workspaceId, status: { in: ['PARTIAL_ERROR', 'ERROR', 'FAILED'] }, createdAt: { gte: dateKeyToUtcDate(fromKey) } },
          orderBy: { createdAt: 'desc' },
          take: 20,
        })
        .catch(() => []),
    ]);

    const { timezone } = await this.reconciliation.getWorkspaceMeta(workspaceId);
    const pendingFixes = records.length
      ? await (this.prisma.hrmsWorkforceRequest as any).findMany({
          where: {
            workspaceId,
            employeeId: { in: [...new Set(records.map((r) => r.employeeId))] },
            requestType: { in: [...MISSING_PUNCH_REQUEST_TYPES] },
            status: { in: ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'] },
            targetDate: { gte: dateKeyToUtcDate(fromKey), lte: dateKeyToUtcDate(toKey) },
          },
          select: { id: true, employeeId: true, targetDate: true, status: true },
        })
      : [];

    const items = records.map((rec) => {
      const dateKey = rec.date.toISOString().slice(0, 10);
      const pendingFix = pendingFixes.find(
        (p: any) => p.employeeId === rec.employeeId && new Date(p.targetDate).toISOString().slice(0, 10) === dateKey,
      );
      const hasOpenBreak = (rec.sessions || []).some((s) => s.sessionType === 'BREAK' && !s.endedAt);
      let hasOverlapping = false;
      for (let i = 1; i < (rec.sessions || []).length; i += 1) {
        const prev = rec.sessions[i - 1];
        const curr = rec.sessions[i];
        if (prev.sessionType !== 'BREAK' && curr.sessionType !== 'BREAK' && prev.endedAt && curr.startedAt.getTime() < prev.endedAt.getTime()) {
          hasOverlapping = true;
        }
      }
      const hasOfflineConflict = offlineConflicts.some((o: any) => o.attendanceRecordId === rec.id || (o.employeeId === rec.employeeId && o.dateKey === dateKey));

      const recTz = resolveTimeZone(rec.shift?.timezone || timezone);
      const suggestion = generateMissingPunchSuggestion({
        dateKey,
        checkInAt: rec.checkInAt,
        checkOutAt: rec.checkOutAt,
        shiftStartTime: rec.shift?.startTime,
        shiftEndTime: rec.shift?.endTime,
        isOvernightShift: rec.shift?.isOvernight,
        discrepancyCode: rec.discrepancyCode,
        hasOpenBreak,
        hasOverlappingSessions: hasOverlapping,
        hasOfflineConflict,
        timeZone: recTz,
      });

      return {
        timezone: recTz,
        pendingRequestId: pendingFix?.id ?? null,
        pendingRequestStatus: pendingFix?.status ?? null,
        recordId: rec.id,
        employeeId: rec.employeeId,
        employeeCode: rec.employee.employeeCode,
        fullName: rec.employee.fullName,
        isAccountless: !rec.employee.userId,
        dateKey,
        status: rec.status,
        workMode: rec.workMode,
        checkInAt: rec.checkInAt,
        checkOutAt: rec.checkOutAt,
        discrepancyCode: rec.discrepancyCode,
        discrepancyStatus: rec.discrepancyStatus,
        hasOpenBreak,
        hasOverlappingSessions: hasOverlapping,
        shiftName: rec.shift?.name || null,
        suggestion,
      };
    });

    const filtered = query?.category && query.category !== 'ALL'
      ? items.filter((it) => it.suggestion.category === query.category)
      : items;

    return {
      from: fromKey,
      to: toKey,
      timezone,
      items: filtered,
      offlineConflictsCount: offlineConflicts.length,
      biometricMappingFailures: deviceFailures || [],
    };
  }

  async resolveMissingPunch(
    actorId: string,
    workspaceId: string,
    recordId: string,
    dto: ResolveMissingPunchDto,
  ) {
    const canApprove = await this.authz.can(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId });
    const { scopeSets } = canApprove
      ? await this.resolveApproverScope(actorId, workspaceId)
      : await this.resolveEditorScope(actorId, workspaceId);
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_corrections');
    }

    const record = await this.prisma.attendanceRecord.findFirst({
      where: { id: recordId, workspaceId },
      include: { employee: true, sessions: true },
    });
    if (!record) throw new NotFoundException('Attendance record not found.');
    this.assertEmployeeWithinVisibleScope(scopeSets, record.employee, 'Cannot resolve missing punch outside your scope.');

    const dateKey = record.date.toISOString().slice(0, 10);
    if (dto.action === 'REQUEST_CLARIFICATION') {
      const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, dateKey, undefined, {
        employeeId: record.employeeId,
      });
      if (record.payrollLockedAt || (record as any).periodLockedAt || lockedPeriod) {
        throw new ConflictException({
          code: record.payrollLockedAt ? 'PAYROLL_PERIOD_LOCKED' : 'ATTENDANCE_PERIOD_LOCKED',
          message: 'Cannot mutate a missing-punch discrepancy in a locked attendance or payroll period.',
        });
      }
      if (record.employee.userId) {
        await this.notifications
          ?.dispatch({
            eventKey: 'hrms.workforce_request.decided',
            workspaceId,
            actorId,
            targetUserId: record.employee.userId,
            recipientUserIds: [record.employee.userId],
            resourceType: 'ATTENDANCE_RECORD',
            resourceId: record.id,
            variables: {
              user_name: record.employee.fullName,
              request_type: 'MISSING_PUNCH_CLARIFICATION',
              decision_status: 'CLARIFICATION_REQUESTED',
              decision_reason: dto.note,
            },
          })
          .catch(() => null);
      }
      await this.prisma.attendanceRecord.update({
        where: { id: record.id },
        data: { discrepancyResolutionNote: dto.note, discrepancyStatus: 'OPEN' },
      });
      return { status: 'CLARIFICATION_REQUESTED', recordId: record.id };
    }

    const inAt = dto.checkInAt ? new Date(dto.checkInAt) : record.checkInAt || undefined;
    const outAt = dto.checkOutAt ? new Date(dto.checkOutAt) : record.checkOutAt || undefined;
    if (inAt && outAt && outAt.getTime() <= inAt.getTime()) {
      throw new BadRequestException({ code: 'INVALID_TIME_RANGE', message: 'Check-out must be later than check-in.' });
    }
    if ((inAt && inAt.getTime() > Date.now()) || (outAt && outAt.getTime() > Date.now())) {
      throw new BadRequestException({ code: 'INVALID_PUNCH_TIME', message: 'A punch time cannot be in the future.' });
    }
    if (!inAt || !outAt) {
      // Shift hours are only offered as a suggestion: somebody has to state the real time
      throw new BadRequestException({
        code: 'PUNCH_TIME_REQUIRED',
        message: `Enter the missing ${!inAt ? 'check-in' : 'check-out'} time. It is never filled in automatically.`,
        missing: !inAt ? 'CHECK_IN' : 'CHECK_OUT',
      });
    }

    const preview = await this.reconciliation.previewEmployeeDay(workspaceId, record.employeeId, dateKey, {
      overrideCheckInAt: inAt,
      overrideCheckOutAt: outAt,
      overrideWorkMode: dto.workMode || record.workMode,
      regularized: true,
    });

    const mcDefaults = preview?.policy?.makerChecker || (await this.getWorkspaceMakerCheckerDefaults(workspaceId));
    const makerChecker = evaluateMakerCheckerRequirement({
      operationType: 'MISSING_PUNCH',
      config: mcDefaults,
      affectedRecordsCount: 1,
      affectedEmployeesCount: 1,
      oldestDateKey: dateKey,
      touchesLockedOrClosingPeriod: Boolean(preview?.period.isLocked || preview?.period.isClosing),
      touchesOwnRecord: Boolean(record.employee.userId && record.employee.userId === actorId),
      explicitSubmitForApproval: dto.action === 'SUBMIT_REGULARIZATION' || dto.submitForApproval === true,
      reason: dto.note,
    });

    if (makerChecker.requiresApproval || dto.action === 'SUBMIT_REGULARIZATION') {
      const trimmedIdemp = dto.idempotencyKey?.trim() || null;
      const lockedCreate = await this.runWithEmployeeLock(workspaceId, record.employeeId, async (txDb) => {
        if (trimmedIdemp) {
          const recent = await (txDb.hrmsWorkforceRequest as any).findMany({
            where: {
              workspaceId,
              employeeId: record.employeeId,
              requestType: 'ATTENDANCE_MISSING_PUNCH',
              status: { notIn: ['CANCELLED', 'WITHDRAWN', 'EXPIRED'] },
            },
            orderBy: { createdAt: 'desc' },
            take: 30,
          });
          const hit = recent.find((r: any) => String(r.payload?.idempotencyKey || '') === trimmedIdemp);
          if (hit) {
            return { deduplicated: true, wr: hit };
          }
        }
        const alreadyOpen = await (txDb.hrmsWorkforceRequest as any).findFirst({
          where: {
            workspaceId,
            employeeId: record.employeeId,
            targetDate: record.date,
            requestType: { in: ['ATTENDANCE_MISSING_PUNCH', 'ATTENDANCE_REGULARIZATION'] },
            status: { in: ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'] },
          },
          select: { id: true },
        });
        if (alreadyOpen) {
          throw new ConflictException({
            code: 'DUPLICATE_CORRECTION_REQUEST',
            message: `A fix for ${dateKey} is already waiting for a decision.`,
            workforceRequestId: alreadyOpen.id,
          });
        }
        const created = await (txDb.hrmsWorkforceRequest as any).create({
          data: {
            workspaceId,
            employeeId: record.employeeId,
            userId: record.employee.userId || actorId,
            requestType: 'ATTENDANCE_MISSING_PUNCH',
            title: `Missing Punch Resolution — ${record.employee.fullName} (${dateKey})`,
            targetDate: record.date,
            workMode: dto.workMode || record.workMode,
            beforeSnapshot: preview?.diff.before || null,
            afterSnapshot: preview?.diff.after || null,
            snapshotHash: preview?.existingSnapshotHash || computeAttendanceStateHash(record),
            payload: {
              recordId: record.id,
              checkInAt: inAt?.toISOString() ?? null,
              checkOutAt: outAt?.toISOString() ?? null,
              closeBreakAt: dto.closeBreakAt || null,
              workMode: dto.workMode || record.workMode,
              submittedByUserId: actorId,
              idempotencyKey: trimmedIdemp,
            } as Prisma.InputJsonValue,
            reason: dto.note,
            status: 'PENDING',
            slaDueAt: new Date(Date.now() + (mcDefaults.slaDeadlineHours || 48) * 3600_000),
          },
        });
        return { deduplicated: false, wr: created };
      });
      const wr = lockedCreate.wr;
      if (lockedCreate.deduplicated) {
        return {
          status: 'PENDING_APPROVAL',
          requiresApproval: true,
          deduplicated: true,
          workforceRequestId: wr.id,
          approvalRequestId: wr.approvalRequestId || null,
          preview,
        };
      }
      const approvalRequestId = await this.submitToApprovalEngine({
        actorId,
        workspaceId,
        workforceRequestId: wr.id,
        entityType: 'ATTENDANCE_MISSING_PUNCH',
        title: wr.title,
        remarks: dto.note,
        employee: record.employee,
        makerChecker: mcDefaults,
      });
      return {
        status: 'PENDING_APPROVAL',
        requiresApproval: true,
        workforceRequestId: wr.id,
        approvalRequestId,
        preview,
      };
    }

    if (preview?.period.isLocked) {
      throw new ConflictException({
        code: 'ATTENDANCE_PERIOD_LOCKED',
        message: `Period ${dateKey.slice(0, 7)} is locked. Submit via regularization approval instead of direct edit.`,
      });
    }

    const applied = await this.applyManualMutationInternal({
      workspaceId,
      actorId,
      approvedById: actorId,
      employee: record.employee,
      dateKey,
      status: preview?.diff.after.status || 'PRESENT',
      checkInAt: inAt,
      checkOutAt: outAt,
      workMode: dto.workMode || record.workMode,
      notes: `Missing punch resolved: ${dto.note}`,
      ledgerSource: 'REGULARIZATION',
      category: 'MISSING_PUNCH',
      beforeSnapshot: preview?.diff.before || null,
      resolvesMissingPunch: true,
      closeBreakAt: dto.closeBreakAt ? new Date(dto.closeBreakAt) : null,
      beforeApply: this.assertUnchanged(preview?.existingSnapshotHash),
    });

    return { status: 'RESOLVED', record: applied.record, adjustmentEntry: applied.adjustmentEntry };
  }

  // ======================== 6. DISPUTES & UNIFIED APPROVAL CENTER ========================

  async submitDispute(actorId: string, workspaceId: string, dto: CreateAttendanceDisputeDto) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_corrections');
    }
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const scopeSets = await this.resolveVisibleScopeSets(actorId, workspaceId, scope);

    const employee = dto.employeeId
      ? await this.resolveTargetEmployee(workspaceId, { employeeId: dto.employeeId })
      : await this.resolveTargetEmployee(workspaceId, { userId: actorId });

    if (employee.userId !== actorId) {
      this.assertEmployeeWithinVisibleScope(scopeSets, employee, 'You cannot file disputes for employees outside your scope.');
    }

    const dateKey = this.normalizeDateKey(dto.date);
    const inAt = dto.requestedCheckInAt ? new Date(dto.requestedCheckInAt) : undefined;
    const outAt = dto.requestedCheckOutAt ? new Date(dto.requestedCheckOutAt) : undefined;
    if ((inAt && (!Number.isFinite(inAt.getTime()) || inAt.getTime() > Date.now())) || (outAt && (!Number.isFinite(outAt.getTime()) || outAt.getTime() > Date.now()))) {
      throw new BadRequestException({ code: 'INVALID_PUNCH_TIME', message: 'A punch time cannot be invalid or in the future.' });
    }
    if (inAt && outAt && outAt.getTime() <= inAt.getTime()) {
      throw new BadRequestException({ code: 'INVALID_TIME_RANGE', message: 'Requested check-out must be later than check-in.' });
    }

    const preview = await this.reconciliation.previewEmployeeDay(workspaceId, employee.id, dateKey, {
      overrideCheckInAt: inAt,
      overrideCheckOutAt: outAt,
      overrideStatus: dto.requestedStatus ?? null,
      overrideWorkMode: dto.requestedWorkMode ?? null,
      regularized: true,
    });
    const mcDefaults = preview?.policy?.makerChecker || (await this.getWorkspaceMakerCheckerDefaults(workspaceId));

    const evalRes = evaluateMakerCheckerRequirement({
      operationType: 'DISPUTE',
      config: mcDefaults,
      affectedRecordsCount: 1,
      affectedEmployeesCount: 1,
      oldestDateKey: dateKey,
      reason: dto.reason,
      hasEvidence: Boolean((dto.evidenceUrls && dto.evidenceUrls.length > 0) || dto.attachmentAssetId),
    });
    if (evalRes.validationErrors.length > 0) {
      throw new BadRequestException({ code: 'DISPUTE_EVIDENCE_REQUIRED', message: evalRes.validationErrors[0] });
    }

    const targetDate = dateKeyToUtcDate(dateKey);
    const trimmedIdemp = dto.idempotencyKey?.trim() || null;
    const lockedCreate = await this.runWithEmployeeLock(workspaceId, employee.id, async (txDb) => {
      if (trimmedIdemp) {
        const recent = await (txDb.hrmsWorkforceRequest as any).findMany({
          where: {
            workspaceId,
            employeeId: employee.id,
            requestType: 'ATTENDANCE_DISPUTE',
            status: { notIn: ['CANCELLED', 'WITHDRAWN', 'EXPIRED'] },
          },
          orderBy: { createdAt: 'desc' },
          take: 30,
        });
        const hit = recent.find((r: any) => String(r.payload?.idempotencyKey || '') === trimmedIdemp);
        if (hit) {
          return { deduplicated: true, wr: hit };
        }
      }
      const existingRec = await txDb.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date: targetDate } },
        select: { id: true, checkInAt: true, checkOutAt: true },
      });
      if (outAt && !inAt && existingRec?.checkInAt && outAt.getTime() <= new Date(existingRec.checkInAt).getTime()) {
        throw new BadRequestException({ code: 'INVALID_TIME_RANGE', message: 'Requested check-out must be later than existing check-in.' });
      }
      if (inAt && !outAt && existingRec?.checkOutAt && new Date(existingRec.checkOutAt).getTime() <= inAt.getTime()) {
        throw new BadRequestException({ code: 'INVALID_TIME_RANGE', message: 'Requested check-in must be earlier than existing check-out.' });
      }
      const alreadyOpen = await (txDb.hrmsWorkforceRequest as any).findFirst({
        where: {
          workspaceId,
          employeeId: employee.id,
          targetDate,
          requestType: 'ATTENDANCE_DISPUTE',
          status: { in: ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'] },
        },
        select: { id: true },
      });
      if (alreadyOpen) {
        throw new ConflictException({
          code: 'DUPLICATE_CORRECTION_REQUEST',
          message: `An unresolved dispute already exists for ${dateKey}.`,
          workforceRequestId: alreadyOpen.id,
        });
      }
      const created = await (txDb.hrmsWorkforceRequest as any).create({
        data: {
          workspaceId,
          employeeId: employee.id,
          userId: employee.userId || actorId,
          requestType: 'ATTENDANCE_DISPUTE',
          title: `Attendance Dispute (${dto.disputeCategory.replace(/_/g, ' ')}) — ${employee.fullName} (${dateKey})`,
          targetDate,
          workMode: dto.requestedWorkMode || employee.workMode || 'ON_SITE',
          disputeCategory: dto.disputeCategory,
          beforeSnapshot: preview?.diff.before || null,
          afterSnapshot: preview?.diff.after || null,
          snapshotHash: preview?.existingSnapshotHash || null,
          evidenceUrls: dto.evidenceUrls || [],
          attachmentAssetId: dto.attachmentAssetId || null,
          payload: {
            attendanceRecordId: dto.attendanceRecordId || existingRec?.id || preview?.existingRecordId || null,
            disputeCategory: dto.disputeCategory,
            requestedCheckInAt: inAt?.toISOString() ?? null,
            requestedCheckOutAt: outAt?.toISOString() ?? null,
            requestedStatus: dto.requestedStatus ?? null,
            requestedWorkMode: dto.requestedWorkMode ?? null,
            submittedByUserId: actorId,
            idempotencyKey: trimmedIdemp,
            comments: [],
          } as Prisma.InputJsonValue,
          reason: dto.reason.trim(),
          status: 'PENDING',
          slaDueAt: new Date(Date.now() + (mcDefaults.slaDeadlineHours || 48) * 3600_000),
        },
      });
      return { deduplicated: false, wr: created };
    });
    const wr = lockedCreate.wr;
    if (lockedCreate.deduplicated) {
      return {
        request: wr,
        approvalRequestId: wr.approvalRequestId || null,
        deduplicated: true,
        preview,
      };
    }

    const approvalRequestId = await this.submitToApprovalEngine({
      actorId,
      workspaceId,
      workforceRequestId: wr.id,
      entityType: 'ATTENDANCE_DISPUTE',
      title: wr.title,
      remarks: dto.reason.trim(),
      evidenceUrls: dto.evidenceUrls,
      employee,
      makerChecker: mcDefaults,
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.dispute_submitted',
      resourceType: 'hrms_workforce_request',
      resourceId: wr.id,
      newValues: { employeeId: employee.id, dateKey, disputeCategory: dto.disputeCategory },
    });

    return {
      workforceRequest: await this.prisma.hrmsWorkforceRequest.findUnique({ where: { id: wr.id } }),
      approvalRequestId,
      preview,
    };
  }

  async listUnifiedApprovals(
    actorId: string,
    workspaceId: string,
    query?: {
      tab?: string;
      requestType?: string;
      status?: string;
      employeeId?: string;
      departmentId?: string;
      from?: string;
      to?: string;
      search?: string;
      includeVerificationReviews?: string;
    },
  ) {
    const { scopeSets } = await this.resolveScopeOrFallback(actorId, workspaceId, PermissionKey.ATTENDANCE_VIEW);
    const approverInfo = await this.tryApproverScope(actorId, workspaceId);
    const tab = (query?.tab || 'ALL').toUpperCase();
    const now = new Date();

    if (tab === 'AWAITING_MY_APPROVAL' && !approverInfo.canApprove) {
      return { tab, count: 0, items: [] };
    }

    const where: any = {
      workspaceId,
      requestType: {
        in: query?.requestType && query.requestType !== 'ALL' ? [query.requestType] : [...WORKFORCE_UNIFIED_REQUEST_TYPES],
      },
    };

    if (tab === 'SUBMITTED_BY_ME') {
      where.userId = actorId;
    } else if (tab === 'AWAITING_MY_APPROVAL') {
      where.NOT = { userId: actorId };
      if (approverInfo.scopeSets?.visibleEmployeeIds !== null && approverInfo.scopeSets?.visibleEmployeeIds !== undefined) {
        where.employeeId = {
          in: approverInfo.scopeSets.visibleEmployeeIds.length
            ? approverInfo.scopeSets.visibleEmployeeIds
            : ['00000000-0000-0000-0000-000000000000'],
        };
      }
    } else if (scopeSets.visibleEmployeeIds !== null) {
      where.OR = [
        { userId: actorId },
        { employeeId: { in: scopeSets.visibleEmployeeIds.length ? scopeSets.visibleEmployeeIds : ['00000000-0000-0000-0000-000000000000'] } },
      ];
    }

    if (tab === 'AWAITING_MY_APPROVAL' || tab === 'PENDING') {
      where.status = { in: ['PENDING', 'IN_REVIEW'] };
    } else if (tab === 'CHANGES_REQUESTED') {
      where.status = 'CHANGES_REQUESTED';
    } else if (tab === 'APPROVED') {
      where.status = 'APPROVED';
    } else if (tab === 'REJECTED') {
      where.status = 'REJECTED';
    } else if (tab === 'OVERDUE') {
      where.status = { in: ['PENDING', 'IN_REVIEW'] };
      where.slaDueAt = { lt: now };
    } else if (tab === 'ESCALATED') {
      where.escalationCount = { gt: 0 };
    } else if (tab === 'HISTORY') {
      where.status = { in: ['APPROVED', 'REJECTED', 'CANCELLED', 'EXPIRED', 'STALE'] };
    } else if (query?.status && query.status !== 'ALL') {
      where.status = { in: query.status.split(',') };
    }

    if (query?.employeeId) {
      where.employeeId = where.employeeId?.in
        ? { in: (where.employeeId.in as string[]).filter((id) => id === query.employeeId) }
        : query.employeeId;
    }
    if (query?.departmentId) where.employee = { departmentId: query.departmentId };
    if (query?.from || query?.to) {
      where.targetDate = {
        ...(query.from ? { gte: dateKeyToUtcDate(this.normalizeDateKey(query.from)) } : {}),
        ...(query.to ? { lte: dateKeyToUtcDate(this.normalizeDateKey(query.to)) } : {}),
      };
    }
    if (query?.search?.trim()) {
      const q = query.search.trim();
      where.AND = [
        ...(where.AND || []),
        {
          OR: [
            { title: { contains: q, mode: 'insensitive' } },
            { reason: { contains: q, mode: 'insensitive' } },
            { employee: { fullName: { contains: q, mode: 'insensitive' } } },
            { employee: { employeeCode: { contains: q, mode: 'insensitive' } } },
          ],
        },
      ];
    }

    const verTabAllowed = !['SUBMITTED_BY_ME', 'CHANGES_REQUESTED', 'OVERDUE', 'ESCALATED', 'DELEGATED'].includes(tab);
    const verEmpFilter =
      tab === 'AWAITING_MY_APPROVAL'
        ? approverInfo.scopeSets?.visibleEmployeeIds !== null && approverInfo.scopeSets?.visibleEmployeeIds !== undefined
          ? approverInfo.scopeSets.visibleEmployeeIds
          : null
        : scopeSets.visibleEmployeeIds;
    const verWhereEmp =
      verEmpFilter !== null && verEmpFilter !== undefined
        ? { employeeId: { in: verEmpFilter.length ? verEmpFilter : ['00000000-0000-0000-0000-000000000000'] } }
        : {};

    const [wrRows, verReviews] = await Promise.all([
      (this.prisma.hrmsWorkforceRequest as any).findMany({
        where,
        include: {
          employee: {
            select: {
              id: true,
              userId: true,
              fullName: true,
              employeeCode: true,
              departmentId: true,
              branchId: true,
            },
          },
        },
        orderBy: [{ createdAt: 'desc' }],
        take: 150,
      }),
      verTabAllowed && query?.includeVerificationReviews !== 'false' && (!query?.requestType || query.requestType === 'ALL' || query.requestType === 'VERIFICATION_REVIEW')
        ? this.prisma.attendanceVerificationReview.findMany({
            where: {
              workspaceId,
              ...verWhereEmp,
              ...(query?.employeeId ? { employeeId: query.employeeId } : {}),
              ...(query?.departmentId ? { employee: { departmentId: query.departmentId } } : {}),
              ...(tab === 'AWAITING_MY_APPROVAL' || tab === 'PENDING'
                ? { status: { in: ['PENDING', 'APPEALED', 'MORE_EVIDENCE_REQUESTED'] } }
                : tab === 'APPROVED'
                  ? { status: 'APPROVED' }
                  : tab === 'REJECTED'
                    ? { status: 'REJECTED' }
                    : tab === 'HISTORY'
                      ? { status: { in: ['APPROVED', 'REJECTED'] } }
                      : {}),
            },
            include: {
              employee: { select: { id: true, userId: true, fullName: true, employeeCode: true, departmentId: true } },
            },
            orderBy: { createdAt: 'desc' },
            take: 50,
          })
        : Promise.resolve([]),
    ]);

    const appIds = wrRows.map((r: any) => r.approvalRequestId).filter(Boolean);
    const appMap = new Map<string, any>();
    if (appIds.length > 0) {
      const appRows = await this.prisma.approvalRequest.findMany({
        where: { id: { in: appIds } },
        include: {
          stages: {
            where: { status: { in: ['ACTIVE', 'BLOCKED', 'APPROVED', 'REJECTED'] } },
            include: { approvers: { include: { user: { select: { id: true, displayName: true, avatarUrl: true } } } } },
            orderBy: { sequence: 'asc' },
          },
          decisions: { orderBy: { decidedAt: 'desc' }, take: 5 },
        },
      });
      for (const a of appRows) appMap.set(a.id, a);
    }

    const mappedWorkforce = wrRows.map((r: any) => {
      const ar = r.approvalRequestId ? appMap.get(r.approvalRequestId) : null;
      const slaDue = r.slaDueAt || ar?.dueAt || null;
      const isOverdue = Boolean(slaDue && new Date(slaDue).getTime() < now.getTime() && ['PENDING', 'IN_REVIEW'].includes(r.status));
      const isDelegated = Boolean(
        ar?.stages?.some((s: any) => s.approvers?.some((a: any) => a.originalUserId)),
      );
      const inApproverScope = Boolean(approverInfo.canApprove && this.isEmployeeInScope(approverInfo.scopeSets, r.employee));
      return {
        id: r.id,
        entityKind: 'WORKFORCE_REQUEST',
        requestType: r.requestType,
        title: r.title,
        status: r.status,
        targetDate: r.targetDate ? new Date(r.targetDate).toISOString().slice(0, 10) : null,
        endDate: r.endDate ? new Date(r.endDate).toISOString().slice(0, 10) : null,
        employee: r.employee,
        requestedByUserId: r.userId,
        reason: r.reason,
        disputeCategory: r.disputeCategory || null,
        evidenceUrls: r.evidenceUrls || [],
        attachmentAssetId: r.attachmentAssetId || null,
        beforeSnapshot: r.beforeSnapshot || null,
        afterSnapshot: r.afterSnapshot || null,
        approvalRequestId: r.approvalRequestId || null,
        currentStage: ar?.currentStage ?? 1,
        totalStages: ar?.totalStages ?? 1,
        pendingApprovers: (ar?.stages || [])
          .filter((s: any) => s.status === 'ACTIVE')
          .flatMap((s: any) => s.approvers.filter((a: any) => a.status === 'PENDING').map((a: any) => a.user)),
        slaDueAt: slaDue,
        isOverdue,
        isDelegated,
        escalationCount: r.escalationCount || 0,
        canAct: Boolean(
          inApproverScope &&
            ![r.userId, r.employee?.userId, (r.payload as any)?.submittedByUserId, (r.payload as any)?.supervisorActorId, ar?.requestedById].includes(actorId) &&
            ['PENDING', 'IN_REVIEW'].includes(r.status),
        ),
        createdAt: r.createdAt,
        updatedAt: r.updatedAt,
      };
    });

    const mappedReviews = (verReviews || []).map((v: any) => {
      const inApproverScope = Boolean(approverInfo.canApprove && this.isEmployeeInScope(approverInfo.scopeSets, v.employee));
      return {
        id: v.id,
        entityKind: 'VERIFICATION_REVIEW',
        requestType: 'VERIFICATION_REVIEW',
        title: `Verification Review (${v.queueCategory.replace(/_/g, ' ')}) — ${v.employee?.fullName || ''}`,
        status: v.status,
        targetDate: v.dateKey,
        endDate: v.dateKey,
        employee: v.employee,
        requestedByUserId: v.employee?.userId || null,
        reason: v.appealReason || v.decisionReason || `Risk Score ${v.riskScore} (${v.riskLevel})`,
        disputeCategory: v.queueCategory,
        evidenceUrls: [],
        beforeSnapshot: { riskScore: v.riskScore, riskLevel: v.riskLevel, queueCategory: v.queueCategory },
        afterSnapshot: null,
        approvalRequestId: v.approvalRequestId || null,
        currentStage: 1,
        totalStages: 1,
        pendingApprovers: [],
        slaDueAt: null,
        isOverdue: false,
        isDelegated: false,
        escalationCount: 0,
        canAct: Boolean(inApproverScope && actorId !== v.employee?.userId && ['PENDING', 'APPEALED', 'MORE_EVIDENCE_REQUESTED'].includes(v.status)),
        createdAt: v.createdAt,
        updatedAt: v.updatedAt,
      };
    });

    const merged = [...mappedWorkforce, ...mappedReviews];
    const items =
      tab === 'DELEGATED'
        ? mappedWorkforce.filter((x: any) => x.isDelegated)
        : tab === 'AWAITING_MY_APPROVAL'
          ? merged
              .filter((x: any) => x.canAct)
              .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
          : merged.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    return { tab, count: items.length, items };
  }

  async getUnifiedApprovalDetail(actorId: string, workspaceId: string, requestId: string) {
    const { scopeSets } = await this.resolveScopeOrFallback(actorId, workspaceId, PermissionKey.ATTENDANCE_VIEW);
    const wr = await (this.prisma.hrmsWorkforceRequest as any).findFirst({
      where: { id: requestId, workspaceId },
      include: {
        employee: { select: { id: true, userId: true, fullName: true, employeeCode: true, departmentId: true, branchId: true } },
      },
    });
    if (!wr) {
      throw new NotFoundException('Approval item not found.');
    }

    if (wr.userId !== actorId) {
      this.assertEmployeeWithinVisibleScope(scopeSets, wr.employee, 'Cannot inspect approval requests outside your scope.');
    }

    const dateKey = wr.targetDate ? new Date(wr.targetDate).toISOString().slice(0, 10) : null;
    let isStale = false;
    let liveRecordHash: string | null = null;
    let liveComparison: any = null;

    if (dateKey && ['ATTENDANCE_REGULARIZATION', 'ATTENDANCE_MANUAL', 'ATTENDANCE_DISPUTE', 'ATTENDANCE_MISSING_PUNCH', 'ATTENDANCE_REVERSAL'].includes(wr.requestType)) {
      const currentRec = await this.prisma.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: wr.employeeId, date: dateKeyToUtcDate(dateKey) } },
      });
      liveRecordHash = computeAttendanceStateHash(currentRec || null);
      if (wr.snapshotHash && ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'].includes(wr.status)) {
        isStale = wr.snapshotHash !== liveRecordHash;
      }

      const payload = (wr.payload as Record<string, any>) || {};
      const includePayrollEstimate = await this.canIncludePayrollImpact(actorId, workspaceId);
      liveComparison = await this.reconciliation.previewEmployeeDay(workspaceId, wr.employeeId, dateKey, {
        overrideCheckInAt:
          payload.requestedCheckInAt || payload.checkInAt
            ? new Date(payload.requestedCheckInAt || payload.checkInAt)
            : undefined,
        overrideCheckOutAt:
          payload.requestedCheckOutAt || payload.checkOutAt
            ? new Date(payload.requestedCheckOutAt || payload.checkOutAt)
            : undefined,
        overrideStatus: payload.requestedStatus || payload.status || undefined,
        overrideWorkMode: payload.requestedWorkMode || payload.workMode || wr.workMode || undefined,
        regularized: true,
        includePayrollEstimate,
      });
    }

    let approvalRequest: any = null;
    let comments: any[] = [];
    if (wr.approvalRequestId) {
      approvalRequest = await this.prisma.approvalRequest.findUnique({
        where: { id: wr.approvalRequestId },
        include: {
          stages: {
            include: { approvers: { include: { user: { select: { id: true, displayName: true, email: true } } } } },
            orderBy: { sequence: 'asc' },
          },
          decisions: {
            include: { approver: { select: { id: true, displayName: true } } },
            orderBy: { decidedAt: 'desc' },
          },
          comments: {
            include: { author: { select: { id: true, displayName: true } } },
            orderBy: { createdAt: 'asc' },
          },
        },
      });
      comments = approvalRequest?.comments || [];
    } else if (Array.isArray((wr.payload as any)?.comments)) {
      comments = (wr.payload as any).comments;
    }

    const mcDefaults = await this.getWorkspaceMakerCheckerDefaults(workspaceId);
    const approverInfo = await this.tryApproverScope(actorId, workspaceId);
    const canApprove = Boolean(approverInfo.canApprove && this.isEmployeeInScope(approverInfo.scopeSets, wr.employee));
    const isSelf = (
      await resolveRequestMakers(this.prisma, {
        workspaceId,
        userId: wr.userId,
        employeeUserId: wr.employee?.userId,
        payload: wr.payload,
        approvalRequestId: wr.approvalRequestId,
      })
    ).has(actorId);

    return {
      request: wr,
      approvalRequest,
      comments,
      comparison: {
        savedBefore: wr.beforeSnapshot || null,
        savedAfter: wr.afterSnapshot || null,
        livePreview: liveComparison,
      },
      staleState: {
        isStale,
        submittedHash: wr.snapshotHash || null,
        currentHash: liveRecordHash,
      },
      actionsAllowed: {
        canApprove: Boolean(canApprove && !isSelf && !isStale && ['PENDING', 'IN_REVIEW'].includes(wr.status)),
        canReject: Boolean(canApprove && !isSelf && ['PENDING', 'IN_REVIEW'].includes(wr.status)),
        canRequestChanges: Boolean(canApprove && !isSelf && ['PENDING', 'IN_REVIEW'].includes(wr.status)),
        canResubmit: Boolean(wr.userId === actorId && wr.status === 'CHANGES_REQUESTED'),
        canWithdraw: Boolean(wr.userId === actorId && ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'].includes(wr.status)),
        canDelegate: Boolean(canApprove && ['PENDING', 'IN_REVIEW'].includes(wr.status) && Boolean(wr.approvalRequestId)),
        selfApprovalBlocked: Boolean(mcDefaults.blockSelfApproval && isSelf),
      },
    };
  }

  async decideUnifiedApproval(
    actorId: string,
    workspaceId: string,
    requestId: string,
    dto: UnifiedApprovalDecisionDto,
  ) {
    if (typeof (this.authz as any).invalidatePermissionCache === 'function') {
      (this.authz as any).invalidatePermissionCache(workspaceId, actorId, false);
    }
    const { scopeSets } = await this.resolveApproverScope(actorId, workspaceId);
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
    }

    if (dto.entityKind === 'VERIFICATION_REVIEW') {
      // One implementation decides verification reviews, whichever screen the decision comes from
      if (!this.verification) {
        throw new ConflictException({ code: 'VERIFICATION_UNAVAILABLE', message: 'Verification reviews cannot be decided right now.' });
      }
      const decision = dto.decision === 'APPROVE' || dto.decision === 'REJECT' ? dto.decision : 'REQUEST_MORE_EVIDENCE';
      const review = await this.verification.decideVerificationReview(actorId, workspaceId, requestId, {
        decision,
        reason: dto.comment?.trim() || (dto.decision === 'APPROVE' ? 'Approved in the approval centre.' : ''),
      });
      return { entityKind: 'VERIFICATION_REVIEW', decision: review?.status, review };
    }

    const wr = await (this.prisma.hrmsWorkforceRequest as any).findFirst({
      where: { id: requestId, workspaceId },
      include: { employee: true },
    });
    if (!wr) throw new NotFoundException('Approval request not found.');
    await this.assertRequestWithinScope(workspaceId, wr, scopeSets, 'Cannot decide approval outside your authorized scope.');

    if (wr.status === 'CHANGES_REQUESTED') {
      throw new ConflictException({
        code: 'APPROVAL_AWAITING_RESUBMISSION',
        message: 'This request was sent back. It has to be submitted again before it can be decided.',
      });
    }
    if (!DECIDABLE_REQUEST.includes(wr.status)) {
      if (dto.idempotencyKey?.trim()) {
        const expectedStatus =
          dto.decision === 'APPROVE' ? 'APPROVED' : dto.decision === 'REJECT' ? 'REJECTED' : null;
        if (expectedStatus && wr.status === expectedStatus) {
          const sameLinked = wr.approvalRequestId
            ? await this.prisma.approvalDecision
                .findFirst({
                  where: { requestId: wr.approvalRequestId, approverId: actorId, idempotencyKey: dto.idempotencyKey.trim() },
                  select: { id: true },
                })
                .catch(() => null)
            : null;
          const samePayloadKey =
            String((wr.payload as any)?.decisionIdempotencyKey || '') === dto.idempotencyKey.trim() &&
            wr.reviewedById === actorId;
          if (sameLinked || samePayloadKey) {
            return { status: wr.status, alreadyApplied: true, request: wr };
          }
        }
      }
      throw new ConflictException({ code: 'APPROVAL_ALREADY_RESOLVED', message: `This request is already ${wr.status}.` });
    }

    const mcDefaults = await this.getWorkspaceMakerCheckerDefaults(workspaceId);
    if (mcDefaults.blockSelfApproval) {
      await assertNotRequestMaker(
        this.prisma,
        actorId,
        {
          workspaceId,
          userId: wr.userId,
          employeeUserId: wr.employee?.userId,
          payload: wr.payload,
          approvalRequestId: wr.approvalRequestId,
        },
        'Maker-checker policy blocks approving or deciding your own attendance request.',
      );
    }

    if (['REJECT', 'REQUEST_CHANGES', 'REQUEST_PROOF'].includes(dto.decision) && !dto.comment?.trim()) {
      throw new BadRequestException({ code: 'DECISION_COMMENT_REQUIRED', message: 'Provide a clear reason or instruction for this decision.' });
    }

    // Stale drift detection BEFORE the engine records a decision. It is checked again under the lock when applying.
    if (dto.decision === 'APPROVE') await this.assertRequestNotStale(wr, actorId);

    // CT-08 recovery guard: if linked ApprovalRequest already settled to the matching outcome while
    // HrmsWorkforceRequest is still DECIDABLE after an earlier rollback, finish applying directly.
    let existingLinkedStatus: string | null = null;
    if (wr.approvalRequestId) {
      const existingLinked = await this.prisma.approvalRequest
        .findUnique({ where: { id: wr.approvalRequestId }, select: { status: true } })
        .catch(() => null);
      existingLinkedStatus = existingLinked?.status || null;
    }
    const alreadyMatchedTerminal =
      (existingLinkedStatus === 'APPROVED' && dto.decision === 'APPROVE') ||
      (existingLinkedStatus === 'REJECTED' && dto.decision === 'REJECT') ||
      (existingLinkedStatus === 'CHANGES_REQUESTED' && ['REQUEST_CHANGES', 'REQUEST_PROOF'].includes(dto.decision));

    if (!alreadyMatchedTerminal) {
      const linked = await decideLinkedApproval(
        { prisma: this.prisma, engine: this.approvalEngine },
        {
          actorId,
          workspaceId,
          approvalRequestId: wr.approvalRequestId,
          decision: dto.decision,
          comment: dto.comment,
          idempotencyKey: dto.idempotencyKey,
        },
      );
      if (linked.outcome === 'IN_REVIEW') {
        // It stays PENDING until the last level: month closing, payroll checks, counts and both apps look for that
        await (this.prisma.hrmsWorkforceRequest as any).updateMany({
          where: { id: wr.id, status: { in: DECIDABLE_REQUEST } },
          data: { status: 'PENDING', reviewComment: dto.comment || null },
        });
        return {
          status: 'IN_REVIEW',
          message: 'Stage approved; awaiting next approval level.',
          workforceRequestId: wr.id,
          approvalRequest: linked.request,
        };
      }
    }

    if (dto.decision === 'REQUEST_CHANGES' || dto.decision === 'REQUEST_PROOF') {
      const updated = await this.finalizeNonApprovedRequest(
        wr.id,
        'CHANGES_REQUESTED',
        actorId,
        dto.comment || 'Clarification requested',
        { throwIfClosed: true, recheckApprover: true },
      );
      return { status: 'CHANGES_REQUESTED', request: updated };
    }

    if (dto.decision === 'REJECT') {
      const updated = await this.finalizeNonApprovedRequest(
        wr.id,
        'REJECTED',
        actorId,
        dto.comment || 'Rejected',
        { throwIfClosed: true, recheckApprover: true, decisionIdempotencyKey: dto.idempotencyKey?.trim() || null },
      );
      return { status: 'REJECTED', request: updated };
    }

    const applied = await this.applyApprovedOperationsRequest(
      wr.id,
      actorId,
      dto.comment || 'Approved',
      dto.idempotencyKey?.trim() || null,
    );
    return { status: 'APPROVED', ...applied };
  }

  private async assertRequestNotStale(wr: any, actorId: string) {
    const dateKey = wr.targetDate ? new Date(wr.targetDate).toISOString().slice(0, 10) : null;
    if (!wr.snapshotHash || !dateKey || !STALE_CHECKED.includes(wr.requestType)) return;
    const current = await this.prisma.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId: wr.workspaceId, employeeId: wr.employeeId, date: dateKeyToUtcDate(dateKey) } },
    });
    if (computeAttendanceStateHash(current || null) === wr.snapshotHash) return;
    await this.expireStaleRequest(wr, actorId);
    throw this.staleError();
  }

  private staleError() {
    return new ConflictException({
      code: 'APPROVAL_STALE',
      message: 'Underlying attendance record changed after submission. The stale request was invalidated; please review and resubmit.',
    });
  }

  /** Closing a stale request only ever withdraws it. It can come back through a new submission with a new approval. */
  private async expireStaleRequest(wr: any, actorId: string | null) {
    const now = new Date();
    await (this.prisma.hrmsWorkforceRequest as any).updateMany({
      where: { id: wr.id, status: { in: DECIDABLE_REQUEST } },
      data: {
        status: 'EXPIRED',
        reviewComment: 'Invalidated automatically (APPROVAL_STALE): attendance record changed after submission.',
        reviewedById: actorId,
        reviewedAt: now,
      },
    });
    if (wr.approvalRequestId) {
      await this.prisma.approvalRequest.updateMany({
        where: { id: wr.approvalRequestId, workspaceId: wr.workspaceId, status: { in: ['PENDING', 'IN_REVIEW', 'APPROVED'] } },
        data: { status: 'EXPIRED', invalidatedAt: now, cancelledReason: 'Underlying attendance record modified after submission.' },
      });
    }
  }

  /** Refuses the write when the day changed since the values were calculated or submitted. */
  private assertUnchanged(expectedHash?: string | null) {
    return async (_db: PrismaService, existing: any) => {
      if (expectedHash && computeAttendanceStateHash(existing || null) !== expectedHash) throw this.staleError();
    };
  }

  private async finalizeNonApprovedRequest(
    workforceRequestId: string,
    status: 'REJECTED' | 'CHANGES_REQUESTED' | 'CANCELLED',
    actorId: string | null,
    comment: string,
    opts?: {
      throwIfClosed?: boolean;
      recheckApprover?: boolean;
      decisionIdempotencyKey?: string | null;
      txDb?: PrismaService;
    },
  ) {
    const dbRoot = opts?.txDb || this.prisma;
    const wr = await (dbRoot.hrmsWorkforceRequest as any).findUnique({
      where: { id: workforceRequestId },
      include: { employee: true },
    });
    if (!wr) return null;

    const allowedSourceStatuses = [
      ...DECIDABLE_REQUEST,
      ...(status === 'CANCELLED' ? ['CHANGES_REQUESTED'] : []),
    ];

    const runMutation = async (txDb: PrismaService, txClient?: Prisma.TransactionClient) => {
      if (opts?.recheckApprover && actorId && actorId !== 'system') {
        if (txClient && typeof (this.authz as any).lockActorAuthority === 'function') {
          await (this.authz as any).lockActorAuthority(txClient, actorId, { workspaceId: wr.workspaceId });
        } else if (typeof (this.authz as any).invalidatePermissionCache === 'function') {
          (this.authz as any).invalidatePermissionCache(wr.workspaceId, actorId, false);
        }
        const freshApprover = await this.resolveApproverScope(actorId, wr.workspaceId);
        await this.assertRequestWithinScope(wr.workspaceId, wr, freshApprover.scopeSets, 'Cannot decide approval outside your authorized scope.');
      }

      const fresh = await (txDb.hrmsWorkforceRequest as any).findUnique({ where: { id: wr.id } });
      if (!fresh || !allowedSourceStatuses.includes(fresh.status)) {
        if (opts?.throwIfClosed) {
          throw new ConflictException({
            code: fresh?.status === 'CHANGES_REQUESTED' ? 'APPROVAL_AWAITING_RESUBMISSION' : 'APPROVAL_ALREADY_RESOLVED',
            message: `This request is already ${fresh?.status || 'resolved'}.`,
          });
        }
        return { closedCount: 0, updated: fresh };
      }

      const nextPayload = opts?.decisionIdempotencyKey
        ? { ...((fresh.payload as Record<string, any>) || {}), decisionIdempotencyKey: opts.decisionIdempotencyKey }
        : undefined;

      // Only a request that is still open can be closed: a late event must not undo an approval that was applied
      const closed = await (txDb.hrmsWorkforceRequest as any).updateMany({
        where: { id: wr.id, status: { in: allowedSourceStatuses } },
        data: {
          status,
          reviewedById: actorId || fresh.reviewedById,
          reviewedAt: new Date(),
          reviewComment: comment,
          ...(nextPayload ? { payload: nextPayload as Prisma.InputJsonValue } : {}),
        },
      });
      const updated = await (txDb.hrmsWorkforceRequest as any).findUnique({ where: { id: wr.id } });
      if (closed.count === 0) {
        if (opts?.throwIfClosed) {
          throw new ConflictException({
            code: 'APPROVAL_ALREADY_RESOLVED',
            message: `This request is already ${updated?.status || 'resolved'}.`,
          });
        }
        return { closedCount: 0, updated };
      }
      return { closedCount: closed.count, updated };
    };

    const { closedCount, updated } =
      !opts?.txDb && wr.employeeId
        ? await this.runWithEmployeeLock(wr.workspaceId, wr.employeeId, runMutation)
        : await runMutation(dbRoot, undefined);

    if (closedCount === 0) return updated;

    if (wr.requestType === 'ATTENDANCE_BULK_ADJUSTMENT' && (wr.payload as any)?.bulkJobId) {
      await (this.prisma as any).attendanceBulkOperationJob
        .update({
          where: { id: String((wr.payload as any).bulkJobId) },
          data: { status: status === 'CANCELLED' ? 'CANCELLED' : status === 'REJECTED' ? 'REJECTED' : 'PREVIEWED' },
        })
        .catch(() => null);
    } else if (wr.requestType === 'ATTENDANCE_IMPORT_BATCH' && (wr.payload as any)?.batchId) {
      await (this.prisma as any).attendanceImportBatch
        .update({
          where: { id: String((wr.payload as any).batchId) },
          data: { status: status === 'CANCELLED' ? 'CANCELLED' : status === 'REJECTED' ? 'REJECTED' : 'PREVIEWED' },
        })
        .catch(() => null);
    } else if (wr.requestType === 'TEMPORARY_LOCATION' && (wr.payload as any)?.authorizationId) {
      await (this.prisma as any).fieldLocationAuthorization
        .update({
          where: { id: String((wr.payload as any).authorizationId) },
          data: {
            status: status === 'CANCELLED' ? 'REVOKED' : 'REJECTED',
            revokedById: actorId || wr.reviewedById,
            revokedAt: new Date(),
            revokedReason: comment,
          },
        })
        .catch(() => null);
    }

    if (wr.userId) {
      await this.notifications
        ?.dispatch({
          eventKey: 'hrms.workforce_request.decided',
          workspaceId: wr.workspaceId,
          actorId: actorId || wr.userId,
          targetUserId: wr.userId,
          recipientUserIds: [wr.userId],
          resourceType: 'HRMS_WORKFORCE_REQUEST',
          resourceId: wr.id,
          variables: {
            user_name: wr.employee?.fullName || 'Employee',
            request_type: wr.requestType,
            decision_status: status,
            decision_reason: comment,
          },
        })
        .catch(() => null);
    }
    return updated;
  }

  private async applyApprovedOperationsRequest(
    workforceRequestId: string,
    actorId: string | null,
    comment: string,
    decisionIdempotencyKey?: string | null,
  ) {
    const wr = await (this.prisma.hrmsWorkforceRequest as any).findUnique({
      where: { id: workforceRequestId },
      include: { employee: true },
    });
    if (!wr) return { applied: false };
    if (wr.status === 'APPROVED') return { applied: true, alreadyApplied: true, request: wr };
    if (!DECIDABLE_REQUEST.includes(wr.status)) {
      throw new ConflictException({ code: 'APPROVAL_ALREADY_RESOLVED', message: `This request is already ${wr.status}.` });
    }

    const effectiveActor = actorId || wr.reviewedById || 'system';
    const payload = (wr.payload as Record<string, any>) || {};
    const dateKey = wr.targetDate ? new Date(wr.targetDate).toISOString().slice(0, 10) : null;
    const approval = {
      status: 'APPROVED',
      reviewedById: effectiveActor,
      reviewedAt: new Date(),
      reviewComment: comment,
      ...(decisionIdempotencyKey
        ? { payload: { ...payload, decisionIdempotencyKey } as Prisma.InputJsonValue }
        : {}),
    };

    if (!APPLIED_HERE.includes(wr.requestType)) {
      // Schedule, overtime and work-mode requests take effect through the HRMS service that owns them
      await this.emitOutbox('hrms.approval.apply', wr.workspaceId, effectiveActor, 'HRMS_WORKFORCE_REQUEST', wr.id, {
        approvalRequestId: wr.approvalRequestId || null,
        entityType: `HRMS_${wr.requestType}`,
        entityId: wr.id,
        actorId: effectiveActor,
        reason: comment,
        decision: 'APPROVED',
      });
      return { applied: false, queued: true, request: wr };
    }

    /**
     * Whoever flips the request from open to APPROVED applies it, in the same transaction as the attendance change.
     * The approver's click and the engine's own event both end up here; the second one finds nothing left to claim.
     */
    const verifyApproverUnderLock = async (txClient?: Prisma.TransactionClient) => {
      if (!actorId || actorId === 'system') return;
      if (txClient && typeof (this.authz as any).lockActorAuthority === 'function') {
        await (this.authz as any).lockActorAuthority(txClient, actorId, { workspaceId: wr.workspaceId });
      } else if (typeof (this.authz as any).invalidatePermissionCache === 'function') {
        (this.authz as any).invalidatePermissionCache(wr.workspaceId, actorId, false);
      }
      const freshApprover = await this.resolveApproverScope(actorId, wr.workspaceId);
      await this.assertRequestWithinScope(wr.workspaceId, wr, freshApprover.scopeSets, 'Cannot decide approval outside your authorized scope.');
    };
    const claim = async (db: PrismaService): Promise<boolean> =>
      (await (db.hrmsWorkforceRequest as any).updateMany({ where: { id: wr.id, status: { in: DECIDABLE_REQUEST } }, data: approval })).count === 1;
    const claimInTx = async (db: PrismaService, existing: any, txClient?: Prisma.TransactionClient) => {
      await verifyApproverUnderLock(txClient);
      if (!(await claim(db))) throw new RequestAlreadyAppliedError();
      if (wr.snapshotHash && STALE_CHECKED.includes(wr.requestType)) await this.assertUnchanged(wr.snapshotHash)(db, existing);
    };
    /** Bulk and import jobs commit person by person, so the claim is handed back when the job itself cannot run. */
    const claimed = async <T>(run: () => Promise<T>): Promise<T> => {
      await verifyApproverUnderLock(undefined);
      if (!(await claim(this.prisma))) throw new RequestAlreadyAppliedError();
      try {
        return await run();
      } catch (err) {
        await (this.prisma.hrmsWorkforceRequest as any).updateMany({
          where: { id: wr.id, status: 'APPROVED' },
          data: { status: wr.status, reviewedById: wr.reviewedById, reviewedAt: wr.reviewedAt, reviewComment: wr.reviewComment, payload: wr.payload },
        });
        throw err;
      }
    };

    try {
      const detail = await this.runApprovedRequest(wr, payload, dateKey, effectiveActor, comment, claimInTx, claimed);
      const updatedWr = await (this.prisma.hrmsWorkforceRequest as any).findUnique({ where: { id: wr.id } });
      if (wr.userId) {
        await this.notifications
          ?.dispatch({
            eventKey: 'hrms.workforce_request.decided',
            workspaceId: wr.workspaceId,
            actorId: effectiveActor,
            targetUserId: wr.userId,
            recipientUserIds: [wr.userId],
            resourceType: 'HRMS_WORKFORCE_REQUEST',
            resourceId: wr.id,
            variables: {
              user_name: wr.employee?.fullName || 'Employee',
              request_type: wr.requestType,
              decision_status: 'APPROVED',
              decision_reason: comment,
            },
          })
          .catch(() => null);
      }
      return { applied: true, request: updatedWr, detail };
    } catch (err: any) {
      if (err instanceof RequestAlreadyAppliedError) {
        const current = await (this.prisma.hrmsWorkforceRequest as any).findUnique({ where: { id: wr.id } });
        if (current?.status === 'APPROVED') {
          return { applied: true, alreadyApplied: true, request: current };
        }
        throw new ConflictException({
          code: 'APPROVAL_ALREADY_RESOLVED',
          message: `This request is already ${current?.status || 'resolved'}.`,
        });
      }
      if (err?.getResponse?.()?.code === 'APPROVAL_STALE') await this.expireStaleRequest(wr, effectiveActor);
      throw err;
    }
  }

  private async runApprovedRequest(
    wr: any,
    payload: Record<string, any>,
    dateKey: string | null,
    effectiveActor: string,
    comment: string,
    claimInTx: (db: PrismaService, existing: any, txClient?: Prisma.TransactionClient) => Promise<void>,
    claimed: <T>(run: () => Promise<T>) => Promise<T>,
  ): Promise<any> {
    let resultDetail: any = null;

    if (wr.requestType === 'ATTENDANCE_BULK_ADJUSTMENT' && payload.bulkJobId) {
      const job = await (this.prisma as any).attendanceBulkOperationJob.findFirst({
        where: { id: String(payload.bulkJobId), workspaceId: wr.workspaceId },
      });
      if (!job) throw new NotFoundException({ code: 'BULK_JOB_NOT_FOUND', message: 'The bulk operation behind this request no longer exists.' });
      {
        const reqPayload = job.requestPayload as BulkAttendanceOperationDto;
        const evalItems = await Promise.all(
          (reqPayload.items || []).map(async (i: any) => {
            const dk = String(i.date).slice(0, 10);
            const [lockedPeriod, lockedRec] = await Promise.all([
              this.reconciliation.isDatePeriodLocked(wr.workspaceId, dk, undefined, { employeeId: i.employeeId }),
              this.prisma.attendanceRecord
                .findFirst({
                  where: {
                    workspaceId: wr.workspaceId,
                    employeeId: i.employeeId,
                    date: new Date(`${dk}T00:00:00.000Z`),
                    OR: [{ payrollLockedAt: { not: null } }, { periodLockedAt: { not: null } }],
                  },
                  select: { id: true },
                })
                .catch(() => null),
            ]);
            return {
              employeeId: i.employeeId,
              dateKey: dk,
              status: 'READY',
              isLockedPeriod: Boolean(lockedPeriod || lockedRec),
            };
          }),
        );
        resultDetail = await claimed(() => this.applyBulkJobItems(wr.workspaceId, effectiveActor, effectiveActor, job.id, reqPayload, evalItems));
      }
    } else if (wr.requestType === 'ATTENDANCE_IMPORT_BATCH' && payload.batchId) {
      resultDetail = await claimed(() =>
        this.commitImportBatch(wr.workspaceId, effectiveActor, effectiveActor, String(payload.batchId), payload.conflictStrategy),
      );
    } else if (wr.requestType === 'TEMPORARY_LOCATION' && payload.authorizationId) {
      resultDetail = await this.runWithEmployeeLock(wr.workspaceId, wr.employeeId, async (txDb, txClient) => {
        await claimInTx(txDb, null, txClient);
        return (txDb as any).fieldLocationAuthorization.updateMany({
          where: { id: String(payload.authorizationId), workspaceId: wr.workspaceId, status: 'PENDING_APPROVAL' },
          data: { status: 'ACTIVE', approvedById: effectiveActor, approvedAt: new Date() },
        });
      });
    } else if (wr.requestType === 'ATTENDANCE_REVERSAL' && dateKey) {
      const priorBefore = (wr.beforeSnapshot || {}) as any;
      resultDetail = await this.applyManualMutationInternal({
        workspaceId: wr.workspaceId,
        actorId: effectiveActor,
        requestedById: String(payload.submittedByUserId || wr.userId || effectiveActor),
        approvedById: effectiveActor,
        employee: wr.employee,
        dateKey,
        status: priorBefore.status || 'ABSENT',
        checkInAt: priorBefore.checkInAt ? new Date(priorBefore.checkInAt) : undefined,
        checkOutAt: priorBefore.checkOutAt ? new Date(priorBefore.checkOutAt) : undefined,
        workMode: priorBefore.workMode || wr.employee.workMode || 'ON_SITE',
        notes: `Compensating reversal: ${wr.reason || comment}`,
        ledgerSource: 'REVERSAL',
        workforceRequestId: wr.id,
        approvalRequestId: wr.approvalRequestId || null,
        beforeSnapshot: wr.afterSnapshot || null,
        reversalOfId: payload.adjustmentEntryId || null,
        beforeApply: async (db, existing, txClient) => {
          await claimInTx(db, existing, txClient);
          if (payload.adjustmentEntryId) await this.assertNotReversed(db, wr.workspaceId, String(payload.adjustmentEntryId));
        },
      });
    } else if (dateKey && ['BREAK_START', 'BREAK_END'].includes(String(payload.supervisorAction || ''))) {
      resultDetail = await this.applySupervisorBreak({
        workspaceId: wr.workspaceId,
        actorId: String(payload.supervisorActorId || effectiveActor),
        employee: wr.employee,
        dateKey,
        action: payload.supervisorAction,
        occurredAt: new Date(payload.occurredAt || wr.createdAt),
        isPaidBreak: Boolean(payload.isPaidBreak),
        breakCategory: payload.breakCategory || null,
        workMode: payload.workMode || wr.workMode || wr.employee.workMode || 'FIELD',
        reason: wr.reason || comment,
        beforeApply: claimInTx,
      });
    } else if (dateKey) {
      const checkInAt = payload.requestedCheckInAt || payload.checkInAt ? new Date(payload.requestedCheckInAt || payload.checkInAt) : undefined;
      const checkOutAt = payload.requestedCheckOutAt || payload.checkOutAt ? new Date(payload.requestedCheckOutAt || payload.checkOutAt) : undefined;
      resultDetail = await this.applyManualMutationInternal({
        workspaceId: wr.workspaceId,
        actorId: effectiveActor,
        requestedById: String(payload.submittedByUserId || wr.userId || effectiveActor),
        approvedById: effectiveActor,
        employee: wr.employee,
        dateKey,
        status: payload.requestedStatus || payload.status || 'PRESENT',
        checkInAt,
        checkOutAt,
        workMode: payload.requestedWorkMode || payload.workMode || wr.workMode || wr.employee.workMode || 'ON_SITE',
        sessions: Array.isArray(payload.sessions) ? payload.sessions : undefined,
        notes: `${wr.reason || comment}`,
        evidenceUrls: wr.evidenceUrls || [],
        attachmentAssetId: wr.attachmentAssetId || null,
        ledgerSource: wr.requestType === 'ATTENDANCE_MANUAL' ? 'MANUAL' : wr.requestType === 'ATTENDANCE_DISPUTE' ? 'DISPUTE' : 'REGULARIZATION',
        category: wr.disputeCategory || wr.requestType,
        workforceRequestId: wr.id,
        approvalRequestId: wr.approvalRequestId || null,
        beforeSnapshot: wr.beforeSnapshot || null,
        isSupervisorEntry: Boolean(payload.supervisorAction),
        resolvesMissingPunch: wr.requestType === 'ATTENDANCE_MISSING_PUNCH' || Boolean(checkInAt && checkOutAt),
        closeBreakAt: payload.closeBreakAt ? new Date(payload.closeBreakAt) : null,
        beforeApply: claimInTx,
      });
    } else {
      throw new BadRequestException({ code: 'REQUEST_NOT_APPLICABLE', message: 'This request has nothing that can be applied.' });
    }

    return resultDetail;
  }

  async resubmitUnifiedApproval(
    actorId: string,
    workspaceId: string,
    requestId: string,
    dto: UnifiedApprovalResubmitDto,
  ) {
    const wr = await (this.prisma.hrmsWorkforceRequest as any).findFirst({
      where: { id: requestId, workspaceId },
      include: { employee: true },
    });
    if (!wr) throw new NotFoundException('Approval request not found.');
    if (wr.userId !== actorId) {
      throw new ForbiddenException('Only the original submitter can resubmit this request.');
    }

    const reqIn = dto.requestedCheckInAt ? new Date(dto.requestedCheckInAt) : null;
    const reqOut = dto.requestedCheckOutAt ? new Date(dto.requestedCheckOutAt) : null;
    if ((reqIn && (!Number.isFinite(reqIn.getTime()) || reqIn.getTime() > Date.now())) || (reqOut && (!Number.isFinite(reqOut.getTime()) || reqOut.getTime() > Date.now()))) {
      throw new BadRequestException({ code: 'INVALID_PUNCH_TIME', message: 'A punch time cannot be invalid or in the future.' });
    }

    return this.runWithEmployeeLock(workspaceId, wr.employeeId, async (txDb) => {
      const current = await (txDb.hrmsWorkforceRequest as any).findFirst({
        where: { id: requestId, workspaceId },
        include: { employee: true },
      });
      if (!current) throw new NotFoundException('Approval request not found.');
      if (!['CHANGES_REQUESTED', 'EXPIRED'].includes(current.status)) {
        throw new ConflictException({
          code: 'APPROVAL_ALREADY_RESOLVED',
          message: `Cannot resubmit a request in status ${current.status}.`,
        });
      }

      const dateKey = current.targetDate ? new Date(current.targetDate).toISOString().slice(0, 10) : null;
      const prevPayload = (current.payload as Record<string, any>) || {};
      const nextPayload: Record<string, any> = {
        ...prevPayload,
        submittedByUserId: actorId,
        ...(dto.requestedCheckInAt ? { requestedCheckInAt: dto.requestedCheckInAt } : {}),
        ...(dto.requestedCheckOutAt ? { requestedCheckOutAt: dto.requestedCheckOutAt } : {}),
        ...(dto.requestedWorkMode ? { requestedWorkMode: dto.requestedWorkMode } : {}),
      };

      const effInStr = nextPayload.requestedCheckInAt || nextPayload.checkInAt;
      const effOutStr = nextPayload.requestedCheckOutAt || nextPayload.checkOutAt;
      if (effInStr && effOutStr && new Date(effOutStr).getTime() <= new Date(effInStr).getTime()) {
        throw new BadRequestException({
          code: 'INVALID_TIME_RANGE',
          message: 'Requested check-out time must be later than requested check-in time.',
        });
      }

      let freshHash = current.snapshotHash;
      let preview: any = null;
      if (dateKey) {
        const currRec = await txDb.attendanceRecord.findUnique({
          where: { workspaceId_employeeId_date: { workspaceId, employeeId: current.employeeId, date: dateKeyToUtcDate(dateKey) } },
        });
        if (!effOutStr && effInStr && currRec?.checkOutAt && new Date(currRec.checkOutAt).getTime() <= new Date(effInStr).getTime()) {
          throw new BadRequestException({ code: 'INVALID_TIME_RANGE', message: 'Requested check-in time must be earlier than existing check-out time.' });
        }
        if (!effInStr && effOutStr && currRec?.checkInAt && new Date(effOutStr).getTime() <= new Date(currRec.checkInAt).getTime()) {
          throw new BadRequestException({ code: 'INVALID_TIME_RANGE', message: 'Requested check-out time must be later than existing check-in time.' });
        }
        freshHash = computeAttendanceStateHash(currRec || null);
        preview = await this.reconciliation.previewEmployeeDay(workspaceId, current.employeeId, dateKey, {
          overrideCheckInAt: effInStr ? new Date(effInStr) : undefined,
          overrideCheckOutAt: effOutStr ? new Date(effOutStr) : undefined,
          overrideWorkMode: nextPayload.requestedWorkMode || current.workMode || undefined,
          regularized: true,
        });
      }

      // New values always need a new decision: an approval that was already given is never carried over
      let approvalRequestId: string | null = current.approvalRequestId || null;
      if (approvalRequestId && this.approvalEngine) {
        const linked = await txDb.approvalRequest.findFirst({ where: { id: approvalRequestId, workspaceId }, select: { status: true } });
        if (linked?.status === 'CHANGES_REQUESTED') {
          await this.approvalEngine.resubmit(actorId, approvalRequestId, {
            remarks: dto.remarks || current.reason,
            evidenceUrls: dto.evidenceUrls,
          });
        } else {
          approvalRequestId = await this.submitToApprovalEngine({
            actorId,
            workspaceId,
            workforceRequestId: current.id,
            entityType: current.requestType === 'ATTENDANCE_REGULARIZATION' ? 'HRMS_ATTENDANCE_REGULARIZATION' : current.requestType,
            title: current.title,
            remarks: dto.remarks || current.reason,
            evidenceUrls: dto.evidenceUrls,
            employee: current.employee,
            makerChecker: await this.getWorkspaceMakerCheckerDefaults(workspaceId),
            round: crypto.randomUUID(),
          });
        }
      }

      const claimed = await (txDb.hrmsWorkforceRequest as any).updateMany({
        where: { id: current.id, status: { in: ['CHANGES_REQUESTED', 'EXPIRED'] } },
        data: {
          status: 'PENDING',
          approvalRequestId,
          reviewedById: null,
          reviewedAt: null,
          reviewComment: null,
          reason: dto.remarks?.trim() || current.reason,
          payload: nextPayload as Prisma.InputJsonValue,
          snapshotHash: freshHash,
          beforeSnapshot: preview?.diff.before || current.beforeSnapshot,
          afterSnapshot: preview?.diff.after || current.afterSnapshot,
          ...(dto.evidenceUrls ? { evidenceUrls: dto.evidenceUrls } : {}),
          ...(dto.attachmentAssetId ? { attachmentAssetId: dto.attachmentAssetId } : {}),
        },
      });
      if (claimed.count === 0) {
        throw new ConflictException({
          code: 'APPROVAL_ALREADY_RESOLVED',
          message: 'This request changed state concurrently and could not be resubmitted.',
        });
      }
      return (txDb.hrmsWorkforceRequest as any).findUnique({ where: { id: current.id } });
    });
  }

  async withdrawUnifiedApproval(
    actorId: string,
    workspaceId: string,
    requestId: string,
    reason?: string,
  ) {
    const wr = await (this.prisma.hrmsWorkforceRequest as any).findFirst({ where: { id: requestId, workspaceId } });
    if (!wr) throw new NotFoundException('Request not found.');
    if (wr.userId !== actorId) {
      throw new ForbiddenException('Only the requester can withdraw this request.');
    }
    if (!['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'].includes(wr.status)) {
      throw new ConflictException({ code: 'APPROVAL_ALREADY_RESOLVED', message: `Cannot withdraw request in status ${wr.status}.` });
    }
    const executeWithdraw = async (txDb: PrismaService) => {
      const current = await (txDb.hrmsWorkforceRequest as any).findFirst({ where: { id: requestId, workspaceId } });
      if (!current || !['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'].includes(current.status)) {
        throw new ConflictException({ code: 'APPROVAL_ALREADY_RESOLVED', message: `Cannot withdraw request in status ${current?.status || 'resolved'}.` });
      }
      if (current.approvalRequestId && this.approvalEngine) {
        const open = await txDb.approvalRequest.findFirst({
          where: { id: current.approvalRequestId, workspaceId, status: { in: ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'] } },
          select: { id: true },
        });
        if (open) await this.approvalEngine.withdraw(actorId, open.id, reason || 'Withdrawn by requester');
      }
      return this.finalizeNonApprovedRequest(current.id, 'CANCELLED', actorId, reason || 'Withdrawn by requester', {
        throwIfClosed: true,
        txDb,
      });
    };
    return wr.employeeId ? this.runWithEmployeeLock(workspaceId, wr.employeeId, executeWithdraw) : executeWithdraw(this.prisma);
  }

  async delegateUnifiedApproval(
    actorId: string,
    workspaceId: string,
    requestId: string,
    dto: UnifiedApprovalDelegateDto,
  ) {
    const { scopeSets } = await this.resolveApproverScope(actorId, workspaceId);
    const wr = await (this.prisma.hrmsWorkforceRequest as any).findFirst({ where: { id: requestId, workspaceId }, include: { employee: true } });
    if (!wr || !wr.approvalRequestId || !this.approvalEngine) {
      throw new BadRequestException('This request is not attached to a delegatable workflow stage.');
    }
    await this.assertRequestWithinScope(workspaceId, wr, scopeSets, 'Cannot delegate approvals outside your authorized scope.');
    const updated = await this.approvalEngine.handOver(
      actorId,
      wr.approvalRequestId,
      { toUserId: dto.toUserId, reason: dto.reason },
      dto.mode,
    );
    return { status: dto.mode === 'DELEGATE' ? 'DELEGATED' : 'REASSIGNED', approvalRequest: updated };
  }

  async escalateUnifiedApproval(
    actorId: string,
    workspaceId: string,
    requestId: string,
    reason?: string,
  ) {
    const { scopeSets } = await this.resolveApproverScope(actorId, workspaceId);
    const wr = await (this.prisma.hrmsWorkforceRequest as any).findFirst({ where: { id: requestId, workspaceId }, include: { employee: true } });
    if (!wr) throw new NotFoundException('Approval request not found.');
    await this.assertRequestWithinScope(workspaceId, wr, scopeSets, 'Cannot escalate approvals outside your authorized scope.');
    if (wr.approvalRequestId && this.approvalEngine) {
      await this.approvalEngine.escalateNow(actorId, wr.approvalRequestId, { reason: reason || 'Escalated manually' }).catch(() => null);
    }
    return (this.prisma.hrmsWorkforceRequest as any).update({
      where: { id: wr.id },
      data: {
        escalationCount: { increment: 1 },
        lastEscalatedAt: new Date(),
      },
    });
  }

  async addApprovalComment(
    actorId: string,
    workspaceId: string,
    requestId: string,
    dto: UnifiedApprovalCommentDto,
  ) {
    const { scopeSets } = await this.resolveScopeOrFallback(actorId, workspaceId, PermissionKey.ATTENDANCE_VIEW);
    const wr = await (this.prisma.hrmsWorkforceRequest as any).findFirst({
      where: { id: requestId, workspaceId },
      include: { employee: { select: { id: true, userId: true } } },
    });
    if (!wr) throw new NotFoundException('Approval request not found.');
    if (wr.userId !== actorId) {
      this.assertEmployeeWithinVisibleScope(scopeSets, wr.employee, 'Cannot comment outside your scope.');
    }

    if (wr.approvalRequestId && this.approvalsService) {
      return this.approvalsService.addComment(actorId, wr.approvalRequestId, {
        content: dto.comment,
        attachments: dto.evidenceUrls?.length ? dto.evidenceUrls : undefined,
      } as any);
    }

    const author = await this.prisma.user.findUnique({ where: { id: actorId }, select: { id: true, displayName: true } });
    const payload = (wr.payload as Record<string, any>) || {};
    const nextComments = [
      ...(Array.isArray(payload.comments) ? payload.comments : []),
      {
        id: crypto.randomUUID(),
        authorId: actorId,
        author: author || { id: actorId, displayName: 'User' },
        content: dto.comment,
        evidenceUrls: dto.evidenceUrls || [],
        attachmentAssetId: dto.attachmentAssetId || null,
        createdAt: new Date().toISOString(),
      },
    ];
    await (this.prisma.hrmsWorkforceRequest as any).update({
      where: { id: wr.id },
      data: { payload: { ...payload, comments: nextComments } as Prisma.InputJsonValue },
    });
    return nextComments[nextComments.length - 1];
  }

  // ======================== 7. SUPERVISOR & CREW ATTENDANCE ========================

  async getSupervisorRoster(
    actorId: string,
    workspaceId: string,
    query?: { date?: string; branchId?: string; departmentId?: string; teamId?: string },
  ) {
    const { scopeSets } = await this.resolveScopeOrFallback(actorId, workspaceId, PermissionKey.ATTENDANCE_VIEW);
    const wsMeta = query?.date ? null : await this.reconciliation.getWorkspaceMeta(workspaceId);
    const dateKey = query?.date ? this.normalizeDateKey(query.date) : formatDateKeyInTz(new Date(), wsMeta!.timezone);

    const empWhere: any = {
      workspaceId,
      deletedAt: null,
      archivedAt: null,
      status: { in: ['ACTIVE', 'PROBATION', 'CONTRACTUAL', 'INTERNSHIP', 'ON_LEAVE'] },
      ...(query?.branchId ? { branchId: query.branchId } : {}),
      ...(query?.departmentId ? { departmentId: query.departmentId } : {}),
      ...(query?.teamId ? { teamId: query.teamId } : {}),
    };
    if (scopeSets.visibleEmployeeIds !== null) {
      empWhere.id = { in: scopeSets.visibleEmployeeIds.length ? scopeSets.visibleEmployeeIds : ['00000000-0000-0000-0000-000000000000'] };
    }

    const employees = await this.prisma.employee.findMany({
      where: empWhere,
      select: {
        id: true,
        userId: true,
        employeeCode: true,
        fullName: true,
        departmentId: true,
        branchId: true,
        teamId: true,
        workMode: true,
      },
      orderBy: { fullName: 'asc' },
      take: 250,
    });

    const recs = await this.prisma.attendanceRecord.findMany({
      where: {
        workspaceId,
        date: dateKeyToUtcDate(dateKey),
        employeeId: { in: employees.map((e) => e.id) },
      },
      include: { sessions: { orderBy: { startedAt: 'asc' } }, shift: { select: { id: true, name: true, code: true } } },
    });
    const recMap = new Map(recs.map((r) => [r.employeeId, r]));

    return {
      dateKey,
      crew: employees.map((e) => {
        const rec = recMap.get(e.id);
        const openBreak = (rec?.sessions || []).find((s) => s.sessionType === 'BREAK' && !s.endedAt);
        return {
          ...e,
          isAccountless: !e.userId,
          attendance: rec
            ? {
                recordId: rec.id,
                status: rec.status,
                workMode: rec.workMode,
                checkInAt: rec.checkInAt,
                checkOutAt: rec.checkOutAt,
                workMinutes: rec.workMinutes,
                breakMinutes: rec.breakMinutes,
                onBreak: Boolean(openBreak),
                source: rec.source,
                shiftName: rec.shift?.name || null,
              }
            : null,
        };
      }),
    };
  }

  async markSupervisorCrewAttendance(
    actorId: string,
    workspaceId: string,
    dto: SupervisorCrewMarkDto,
  ) {
    const supervisorPerm = (await this.authz.can(actorId, PermissionKey.ATTENDANCE_EDIT, { workspaceId }))
      ? PermissionKey.ATTENDANCE_EDIT
      : (await this.authz.can(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId }))
        ? PermissionKey.ATTENDANCE_MANAGE
        : PermissionKey.ATTENDANCE_APPROVE;
    await this.authz.assertPermission(actorId, supervisorPerm, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_manual');
    }
    const scope = await this.authz.getEffectiveScope(actorId, supervisorPerm, { workspaceId });
    const scopeSets = await this.resolveVisibleScopeSets(actorId, workspaceId, scope);
    if (!dto.employeeIds?.length) {
      throw new BadRequestException('Select at least one crew worker.');
    }

    const dateKey = this.normalizeDateKey(dto.date);
    const dateUtc = dateKeyToUtcDate(dateKey);
    const occurredAt = dto.occurredAt ? new Date(dto.occurredAt) : new Date();
    if (!Number.isFinite(occurredAt.getTime())) {
      throw new BadRequestException({ code: 'INVALID_PUNCH_TIME', message: 'Enter a valid time.' });
    }
    if (dto.status && !(VALID_ATTENDANCE_STATUSES as readonly string[]).includes(dto.status)) {
      throw new BadRequestException({ code: 'INVALID_STATUS', message: `Unsupported attendance status "${dto.status}".` });
    }

    // Everyone is checked before anything is written, so a person outside the scope stops the whole roll call
    const crew: any[] = [];
    for (const empId of [...new Set(dto.employeeIds)].slice(0, 100)) {
      const emp = await this.resolveTargetEmployee(workspaceId, { employeeId: empId });
      this.assertEmployeeWithinVisibleScope(
        scopeSets,
        emp,
        `Cannot mark crew attendance for ${emp.employeeCode} outside your reporting scope.`,
      );
      crew.push(emp);
    }

    const results: Array<{
      employeeId: string;
      employeeCode: string;
      status: string;
      isAccountless: boolean;
      workforceRequestId?: string;
      reasons?: string[];
    }> = [];

    for (const emp of crew) {
      const base = { employeeId: emp.id, employeeCode: emp.employeeCode, isAccountless: !emp.userId };
      const existing = await this.prisma.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: emp.id, date: dateUtc } },
        include: { sessions: { orderBy: { startedAt: 'asc' } } },
      });

      const lockedPeriod = await this.reconciliation.isDatePeriodLocked(workspaceId, dateKey, undefined, { employeeId: emp.id });
      if (existing?.payrollLockedAt || (existing as any)?.periodLockedAt || lockedPeriod) {
        results.push({ ...base, status: 'LOCKED_SKIPPED' });
        continue;
      }
      const isBreak = dto.action === 'BREAK_START' || dto.action === 'BREAK_END';
      if (isBreak && !existing?.checkInAt) {
        // A break never creates a check-in: nobody stated when the person arrived
        results.push({ ...base, status: 'NO_ACTIVE_CHECKIN' });
        continue;
      }

      // The workspace policy decides. The client may ask for a review, but leaving the flag out or sending false changes nothing.
      const policy = await this.evaluateDirectChange(actorId, workspaceId, 'SUPERVISOR', emp, dateKey, {
        reason: dto.reason,
        explicitSubmitForApproval: dto.submitForApproval === true,
      });
      if (policy.validationErrors.length > 0) {
        throw new BadRequestException({ code: 'MANUAL_POLICY_VALIDATION_FAILED', message: policy.validationErrors[0] });
      }

      if (policy.requiresApproval) {
        const wr = await (this.prisma.hrmsWorkforceRequest as any).create({
          data: {
            workspaceId,
            employeeId: emp.id,
            userId: emp.userId || actorId,
            requestType: 'ATTENDANCE_MANUAL',
            title: `Supervisor Crew Entry (${dto.action}) — ${emp.fullName} (${dateKey})`,
            targetDate: dateUtc,
            workMode: dto.workMode || emp.workMode || 'FIELD',
            snapshotHash: computeAttendanceStateHash(existing || null),
            conflictSummary: { makerCheckerReasons: policy.reasons, reasonCodes: policy.reasonCodes } as Prisma.InputJsonValue,
            payload: {
              supervisorAction: dto.action,
              status: dto.status || existing?.status || 'PRESENT',
              checkInAt: dto.action === 'CHECK_IN' ? occurredAt.toISOString() : existing?.checkInAt?.toISOString() ?? null,
              checkOutAt: dto.action === 'CHECK_OUT' ? occurredAt.toISOString() : existing?.checkOutAt?.toISOString() ?? null,
              occurredAt: occurredAt.toISOString(),
              isPaidBreak: Boolean(dto.isPaidBreak),
              breakCategory: dto.breakCategory || null,
              workMode: dto.workMode || emp.workMode || 'FIELD',
              supervisorActorId: actorId,
              submittedByUserId: actorId,
            } as Prisma.InputJsonValue,
            reason: dto.reason,
            status: 'PENDING',
            slaDueAt: new Date(Date.now() + (policy.effectiveConfig.slaDeadlineHours || 48) * 3600_000),
          },
        });
        await this.submitToApprovalEngine({
          actorId,
          workspaceId,
          workforceRequestId: wr.id,
          entityType: 'ATTENDANCE_MANUAL',
          title: wr.title,
          remarks: dto.reason,
          employee: emp,
          makerChecker: policy.effectiveConfig,
        });
        results.push({ ...base, status: 'PENDING_APPROVAL', workforceRequestId: wr.id, reasons: policy.reasons });
        continue;
      }

      if (isBreak) {
        const outcome = await this.applySupervisorBreak({
          workspaceId,
          actorId,
          employee: emp,
          dateKey,
          action: dto.action as 'BREAK_START' | 'BREAK_END',
          occurredAt,
          isPaidBreak: Boolean(dto.isPaidBreak),
          breakCategory: dto.breakCategory || null,
          workMode: dto.workMode || emp.workMode || 'FIELD',
          reason: dto.reason,
        });
        results.push({ ...base, status: outcome.status });
        continue;
      }

      const applied = await this.applyManualMutationInternal({
        workspaceId,
        actorId,
        approvedById: actorId,
        employee: emp,
        dateKey,
        status: dto.status || existing?.status || 'PRESENT',
        checkInAt: dto.action === 'CHECK_IN' ? occurredAt : existing?.checkInAt ?? undefined,
        checkOutAt: dto.action === 'CHECK_OUT' ? occurredAt : existing?.checkOutAt ?? undefined,
        workMode: dto.workMode || emp.workMode || 'FIELD',
        notes: `Supervisor crew entry (${dto.action}): ${dto.reason}`,
        ledgerSource: 'SUPERVISOR',
        category: dto.action,
        beforeSnapshot: existing
          ? {
              status: existing.status,
              workMode: existing.workMode,
              checkInAt: existing.checkInAt?.toISOString() ?? null,
              checkOutAt: existing.checkOutAt?.toISOString() ?? null,
              workMinutes: existing.workMinutes,
              payableUnits: decToNum(existing.payableUnits ?? 0, 4),
            }
          : null,
        isSupervisorEntry: true,
      });

      results.push({ ...base, status: applied.record?.status || dto.action });
    }

    return { dateKey, action: dto.action, processed: results.length, results };
  }

  /** Starts or ends a break for someone who is checked in. One transaction, also when it runs after an approval. */
  private async applySupervisorBreak(params: {
    workspaceId: string;
    actorId: string;
    employee: { id: string; userId?: string | null };
    dateKey: string;
    action: 'BREAK_START' | 'BREAK_END';
    occurredAt: Date;
    isPaidBreak: boolean;
    breakCategory: string | null;
    workMode: string;
    reason: string;
    beforeApply?: (db: PrismaService, existing: any, txClient?: Prisma.TransactionClient) => Promise<void>;
  }): Promise<{ status: string; recordId: string | null }> {
    const { workspaceId, employee, dateKey, occurredAt } = params;
    return this.runWithEmployeeLock(workspaceId, employee.id, async (db, txClient) => {
      const record = await db.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date: dateKeyToUtcDate(dateKey) } },
        include: { sessions: { orderBy: { startedAt: 'asc' } } },
      });
      if (params.beforeApply) await params.beforeApply(db, record, txClient);
      if (!record?.checkInAt) return { status: 'NO_ACTIVE_CHECKIN', recordId: null };
      const openBreak = [...(record.sessions || [])].reverse().find((x) => x.sessionType === 'BREAK' && !x.endedAt);

      if (params.action === 'BREAK_START') {
        if (openBreak) return { status: 'BREAK_ALREADY_ACTIVE', recordId: record.id };
        await db.attendanceSession.create({
          data: {
            workspaceId,
            attendanceRecordId: record.id,
            employeeId: employee.id,
            userId: employee.userId || null,
            sessionType: 'BREAK',
            startedAt: occurredAt,
            isPaidBreak: params.isPaidBreak,
            breakCategory: params.breakCategory || 'REST',
            workMode: params.workMode,
            source: 'SUPERVISOR',
            method: 'SUPERVISOR',
            notes: `Supervisor break started (${params.reason})`,
            isManual: true,
          },
        });
      } else {
        if (!openBreak) return { status: 'NO_ACTIVE_BREAK', recordId: record.id };
        await db.attendanceSession.update({
          where: { id: openBreak.id },
          data: {
            endedAt: occurredAt,
            durationMinutes: Math.max(0, Math.round((occurredAt.getTime() - openBreak.startedAt.getTime()) / 60_000)),
          },
        });
      }
      await this.appendPunchEvent(db, {
        workspaceId,
        employeeId: employee.id,
        userId: employee.userId,
        attendanceRecordId: record.id,
        eventType: params.action,
        method: 'SUPERVISOR',
        workMode: params.workMode,
        occurredAt,
        dateKey,
        rawPayload: { supervisorActorId: params.actorId, action: params.action, reason: params.reason },
        createdById: params.actorId,
      });
      await this.reconciliation.recalculateEmployeeDay(workspaceId, employee.id, dateKey, {
        actorId: params.actorId,
        reason: `Supervisor ${params.action}: ${params.reason}`,
        prismaTx: txClient,
      });
      return { status: params.action, recordId: record.id };
    });
  }

  // ======================== 8. IMMUTABLE ADJUSTMENT LEDGER & REVERSAL ========================

  async listAdjustments(
    actorId: string,
    workspaceId: string,
    query?: { employeeId?: string; source?: string; from?: string; to?: string; limit?: string },
  ) {
    const { scopeSets } = await this.resolveScopeOrFallback(actorId, workspaceId, PermissionKey.ATTENDANCE_VIEW);
    const where: any = { workspaceId };
    if (query?.employeeId) {
      const emp = await this.resolveTargetEmployee(workspaceId, { employeeId: query.employeeId });
      this.assertEmployeeWithinVisibleScope(scopeSets, emp, 'Cannot view adjustment ledger outside your scope.');
      where.employeeId = query.employeeId;
    } else if (scopeSets.visibleEmployeeIds !== null) {
      where.employeeId = { in: scopeSets.visibleEmployeeIds.length ? scopeSets.visibleEmployeeIds : ['00000000-0000-0000-0000-000000000000'] };
    }
    if (query?.source && query.source !== 'ALL') where.source = query.source;
    if (query?.from || query?.to) {
      where.dateKey = {
        ...(query.from ? { gte: this.normalizeDateKey(query.from) } : {}),
        ...(query.to ? { lte: this.normalizeDateKey(query.to) } : {}),
      };
    }

    return (this.prisma as any).attendanceAdjustmentEntry.findMany({
      where,
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true, userId: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: Math.min(300, Math.max(10, Number(query?.limit) || 100)),
    });
  }

  async exportAdjustmentsCsv(
    actorId: string,
    workspaceId: string,
    query?: { employeeId?: string; source?: string; from?: string; to?: string },
  ) {
    const rows = await this.listAdjustments(actorId, workspaceId, { ...query, limit: '300' });
    const csv = toCsvString(
      ['entryId', 'employeeCode', 'employeeName', 'dateKey', 'source', 'category', 'reason', 'actorId', 'approvedById', 'reversalOfId', 'createdAt', 'workMinutesDelta', 'payableUnitsDelta'],
      rows.map((r: any) => [
        r.id,
        r.employee?.employeeCode || '',
        r.employee?.fullName || '',
        r.dateKey,
        r.source,
        r.category || '',
        r.reason || '',
        r.actorId || '',
        r.approvedById || '',
        r.reversalOfId || '',
        new Date(r.createdAt).toISOString(),
        r.deltaSummary?.workMinutesDelta != null ? Number(r.deltaSummary.workMinutesDelta) : '',
        r.deltaSummary?.payableUnitsDelta != null ? Number(r.deltaSummary.payableUnitsDelta) : '',
      ]),
    );
    return {
      fileName: `attendance-adjustments-${new Date().toISOString().slice(0, 10)}.csv`,
      contentType: 'text/csv; charset=utf-8',
      buffer: Buffer.from(csv, 'utf8'),
    };
  }

  private async assertNotReversed(db: PrismaService, workspaceId: string, entryId: string) {
    const reversal = await (db as any).attendanceAdjustmentEntry.findFirst({ where: { workspaceId, reversalOfId: entryId }, select: { id: true } });
    if (reversal) {
      throw new ConflictException({ code: 'ALREADY_REVERSED', message: 'This adjustment entry already has a compensating reversal.' });
    }
  }

  async reverseAdjustment(
    actorId: string,
    workspaceId: string,
    entryId: string,
    dto: ReverseAdjustmentDto,
  ) {
    if (typeof (this.authz as any).invalidatePermissionCache === 'function') {
      (this.authz as any).invalidatePermissionCache(workspaceId, actorId, false);
    }
    const { scopeSets } = await this.resolveApproverScope(actorId, workspaceId);
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
    }

    const entry = await (this.prisma as any).attendanceAdjustmentEntry.findFirst({
      where: { id: entryId, workspaceId },
      include: { employee: true },
    });
    if (!entry) throw new NotFoundException('Adjustment entry not found.');
    this.assertEmployeeWithinVisibleScope(scopeSets, entry.employee, 'Cannot reverse adjustments outside your scope.');

    if (entry.source === 'REVERSAL') {
      throw new BadRequestException('Cannot reverse an entry that is already a reversal.');
    }
    await this.assertNotReversed(this.prisma, workspaceId, entry.id);

    const beforeState = (entry.beforeSnapshot || {}) as any;
    const mcDefaults = await this.getWorkspaceMakerCheckerDefaults(workspaceId);
    const makerChecker = evaluateMakerCheckerRequirement({
      operationType: 'REVERSAL',
      config: mcDefaults,
      affectedRecordsCount: 1,
      affectedEmployeesCount: 1,
      oldestDateKey: entry.dateKey,
      touchesOwnRecord: Boolean(entry.employee.userId && entry.employee.userId === actorId),
      explicitSubmitForApproval: dto.submitForApproval === true,
      reason: dto.reason,
    });

    if (makerChecker.requiresApproval) {
      const wr = await this.runWithEmployeeLock(workspaceId, entry.employeeId, async (txDb) => {
        await this.assertNotReversed(txDb, workspaceId, entry.id);
        const pendingReversal = await (txDb.hrmsWorkforceRequest as any).findFirst({
          where: {
            workspaceId,
            requestType: 'ATTENDANCE_REVERSAL',
            status: { in: ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'] },
            payload: { path: ['adjustmentEntryId'], equals: entry.id },
          },
          select: { id: true },
        });
        if (pendingReversal) {
          throw new ConflictException({
            code: 'REVERSAL_AWAITING_APPROVAL',
            message: 'Reversing this adjustment is already waiting for approval.',
            workforceRequestId: pendingReversal.id,
          });
        }
        return (txDb.hrmsWorkforceRequest as any).create({
          data: {
            workspaceId,
            employeeId: entry.employeeId,
            userId: actorId,
            requestType: 'ATTENDANCE_REVERSAL',
            title: `Reverse Adjustment ${entry.source} — ${entry.employee.fullName} (${entry.dateKey})`,
            targetDate: dateKeyToUtcDate(entry.dateKey),
            beforeSnapshot: beforeState,
            afterSnapshot: entry.afterSnapshot || null,
            payload: { adjustmentEntryId: entry.id, submittedByUserId: actorId } as Prisma.InputJsonValue,
            reason: dto.reason,
            status: 'PENDING',
          },
        });
      });
      const approvalRequestId = await this.submitToApprovalEngine({
        actorId,
        workspaceId,
        workforceRequestId: wr.id,
        entityType: 'ATTENDANCE_REVERSAL',
        title: wr.title,
        remarks: dto.reason,
        employee: entry.employee,
        makerChecker: mcDefaults,
      });
      return { status: 'PENDING_APPROVAL', requiresApproval: true, workforceRequestId: wr.id, approvalRequestId, reasons: makerChecker.reasons };
    }

    const restored = await this.applyManualMutationInternal({
      workspaceId,
      actorId,
      approvedById: actorId,
      employee: entry.employee,
      dateKey: entry.dateKey,
      status: beforeState.status || 'ABSENT',
      checkInAt: beforeState.checkInAt ? new Date(beforeState.checkInAt) : undefined,
      checkOutAt: beforeState.checkOutAt ? new Date(beforeState.checkOutAt) : undefined,
      workMode: beforeState.workMode || entry.employee.workMode || 'ON_SITE',
      notes: `Compensating reversal of entry ${entry.id}: ${dto.reason}`,
      ledgerSource: 'REVERSAL',
      category: `REVERSAL_OF_${entry.source}`,
      beforeSnapshot: entry.afterSnapshot || null,
      reversalOfId: entry.id,
      beforeApply: (db) => this.assertNotReversed(db, workspaceId, entry.id),
    });

    return { status: 'REVERSED', reversalEntryId: restored.adjustmentEntry?.id || null, record: restored.record };
  }

  // ======================== 9. SLA REMINDERS & ESCALATIONS (DEDUPLICATED) ========================

  async runApprovalSlaSweep(
    workspaceId: string,
    actorId?: string | null,
    options?: { systemSweep?: boolean },
  ) {
    if (!options?.systemSweep) {
      if (!actorId) {
        throw new ForbiddenException({
          code: 'ATTENDANCE_SWEEP_UNAUTHORIZED',
          message: 'Authenticated workspace approval permission is required to trigger an SLA sweep.',
        });
      }
      const canManage = await this.authz.can(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId }).catch(() => false);
      if (!canManage) {
        await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId });
      }
      if (this.entitlements) {
        await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
      }
    }
    const now = new Date();
    const mcDefaults = await this.getWorkspaceMakerCheckerDefaults(workspaceId);
    const reminderLeadMs = Math.max(1, mcDefaults.slaReminderHours || 24) * 3600_000;
    const escalationGapMs = Math.max(1, mcDefaults.slaEscalationHours || 72) * 3600_000;

    const pendingRequests = await (this.prisma.hrmsWorkforceRequest as any).findMany({
      where: {
        workspaceId,
        requestType: { in: [...WORKFORCE_UNIFIED_REQUEST_TYPES] },
        status: { in: ['PENDING', 'IN_REVIEW'] },
        slaDueAt: { not: null },
      },
      include: { employee: { select: { id: true, fullName: true, userId: true, departmentId: true } } },
      take: 200,
    });

    let remindersSent = 0;
    let escalatedCount = 0;

    for (const req of pendingRequests) {
      const dueMs = new Date(req.slaDueAt).getTime();
      const createdMs = new Date(req.createdAt).getTime();

      // Reminder sweep: deduplicated via lastReminderAt
      if (
        !req.lastReminderAt &&
        now.getTime() >= Math.min(dueMs, createdMs + reminderLeadMs)
      ) {
        const updateRes = await (this.prisma.hrmsWorkforceRequest as any).updateMany({
          where: { id: req.id, lastReminderAt: null },
          data: { lastReminderAt: now },
        });
        if (updateRes.count > 0) {
          remindersSent += 1;
          await this.emitOutbox(
            'approval.reminder',
            workspaceId,
            actorId || null,
            'HRMS_WORKFORCE_REQUEST',
            req.id,
            {
              workforceRequestId: req.id,
              approvalRequestId: req.approvalRequestId || null,
              requestType: req.requestType,
              employeeId: req.employeeId,
              slaDueAt: req.slaDueAt,
            },
          );
        }
      }

      // Escalation sweep: overdue past slaDueAt, deduplicated via lastEscalatedAt / escalationGapMs
      if (
        now.getTime() > dueMs &&
        (!req.lastEscalatedAt || now.getTime() - new Date(req.lastEscalatedAt).getTime() >= escalationGapMs)
      ) {
        await (this.prisma.hrmsWorkforceRequest as any).update({
          where: { id: req.id },
          data: { lastEscalatedAt: now, escalationCount: { increment: 1 } },
        });
        if (req.approvalRequestId && this.approvalEngine) {
          await this.approvalEngine
            .escalateNow(actorId || req.userId || 'system', req.approvalRequestId, {
              reason: `SLA deadline passed (${req.slaDueAt.toISOString()})`,
            })
            .catch(() => null);
        }
        await this.emitOutbox(
          'approval.escalated',
          workspaceId,
          actorId || null,
          'HRMS_WORKFORCE_REQUEST',
          req.id,
          {
            workforceRequestId: req.id,
            approvalRequestId: req.approvalRequestId || null,
            requestType: req.requestType,
            employeeId: req.employeeId,
            escalationTarget: mcDefaults.escalationTarget,
          },
        );
        escalatedCount += 1;
      }
    }

    return { checked: pendingRequests.length, remindersSent, escalatedCount };
  }
}
