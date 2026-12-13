import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { CustomFieldsService } from '../../custom-fields/services/custom-fields.service';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { OutboxService } from '../../events/services/outbox.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { TaskStatusesService } from '../../task-statuses/services/task-statuses.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { ProjectProgressService } from '../../projects/services/project-progress.service';
import { TaskConfigurationService } from '../../task-settings/services/task-configuration.service';
import { TaskSettingsService } from '../../task-settings/services/task-settings.service';
import { TaskRemindersService } from '../../task-settings/services/task-reminders.service';
import { TimeTrackingService } from '../../time-tracking/services/time-tracking.service';
import { ApprovalsService } from '../../approvals/services/approvals.service';
import { ApprovalGateService } from '../../approvals/services/approval-gate.service';
import { TasksService } from './tasks.service';
import { TaskLocationService } from '../location/task-location.service';
import { computeProgress, decideReading, haversineMeters, readPolicy, requiresCompletion, isEnforced } from '../location/location-policy';
import { assertTaskReadable } from './task-read-policy.helper';
import { evaluateEvidence, readEvidenceRules, sanitizeEvidence } from '../domain/evidence-rules';

export interface CompletionBlocker {
  code: string;
  category:
    | 'PERMISSIONS'
    | 'CHECKLISTS'
    | 'CHECKLIST_PROOF'
    | 'CHECKLIST_APPROVALS'
    | 'DEPENDENCIES'
    | 'LOCATION'
    | 'COMPLETION_PROOF'
    | 'CUSTOM_FIELDS'
    | 'APPROVAL'
    | 'CLIENT_APPROVAL';
  title: string;
  message: string;
  nextAction: string;
  metadata?: Record<string, any>;
}

export interface CompletionReadinessResult {
  taskId: string;
  canComplete: boolean;
  canSubmitForApproval: boolean;
  requiresApprovalFlow: boolean;
  actionRequired: 'COMPLETE' | 'SUBMIT_FOR_APPROVAL' | 'BLOCKED' | 'ALREADY_DONE';
  blockers: CompletionBlocker[];
  summary: {
    checklistsRemaining: number;
    checklistApprovalsPending: number;
    blockingDependencies: number;
    locationVerified: boolean;
    proofSatisfied: boolean;
    missingCustomFields: number;
    approvalStatus: string;
    clientApprovalStatus: string;
  };
}

/**
 * Pure WGS84 Haversine distance calculation in meters.
 */
export function computeHaversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
  return haversineMeters(lat1, lon1, lat2, lon2);
}

@Injectable()
export class TaskCompletionEngineService {
  private readonly logger = new Logger(TaskCompletionEngineService.name);
  // Short-window guard against concurrent duplicate side-effect execution
  private readonly activeCompletions = new Set<string>();

  @Optional() @Inject(CustomFieldsService) private readonly customFields?: CustomFieldsService;
  @Optional() @Inject(forwardRef(() => ApprovalGateService)) private readonly approvalGate?: ApprovalGateService;
  @Optional() @Inject(forwardRef(() => TaskLocationService)) private readonly location?: TaskLocationService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly outboxService?: OutboxService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly taskStatusesService?: TaskStatusesService,
    @Optional()
    @Inject(forwardRef(() => ProjectAccessService))
    private readonly projectAccess?: ProjectAccessService,
    @Optional()
    @Inject(forwardRef(() => ProjectProgressService))
    private readonly projectProgress?: ProjectProgressService,
    @Optional() private readonly taskConfigService?: TaskConfigurationService,
    @Optional() private readonly taskSettingsService?: TaskSettingsService,
    @Optional() private readonly taskRemindersService?: TaskRemindersService,
    @Optional() private readonly timeTrackingService?: TimeTrackingService,
    @Optional() private readonly approvalsService?: ApprovalsService,
    @Optional()
    @Inject(forwardRef(() => TasksService))
    private readonly tasksService?: TasksService,
  ) {}

  /** Whether the given task is mid-completion in this process (re-entrant guard for approval callbacks). */
  isCompletingInThisChain(taskId: string): boolean {
    return this.activeCompletions.has(taskId);
  }

  /** Convenience wrapper: evaluate readiness with standard permission checks. */
  async getCompletionReadinessForUser(userId: string, taskId: string) {
    return this.evaluateCompletionReadiness(userId, taskId);
  }

  /** Throws if the task cannot be completed by this user right now. */
  async assertCompletionAllowed(userId: string, taskId: string, _targetStatusId?: string) {
    const readiness = await this.evaluateCompletionReadiness(userId, taskId);
    if (!readiness.canComplete) {
      const primary = readiness.blockers[0];
      if (primary?.category === 'PERMISSIONS') {
        throw new ForbiddenException({ code: primary.code, message: primary.message, blockers: readiness.blockers });
      }
      throw new BadRequestException({
        code: primary?.code || 'TASK_COMPLETION_BLOCKED',
        message: primary?.message || 'Task completion requirements are not yet satisfied.',
        actionRequired: readiness.actionRequired,
        blockers: readiness.blockers,
      });
    }
  }

  /**
   * Run the completion inside an existing Prisma interactive transaction.
   * Returns `{ deferred: false, completedTask, previousCategory }` on success,
   * or `{ deferred: true }` when completion was deferred (approval pending).
   */
  async completeInTransaction(
    tx: any,
    userId: string,
    taskId: string,
    targetDoneStatusId: string,
  ): Promise<{ deferred: boolean; completedTask?: any; previousCategory: string }> {
    const task = await tx.task.findUnique({
      where: { id: taskId },
      include: { status: true },
    });
    if (!task || task.status?.category === 'DONE') {
      return { deferred: false, completedTask: task, previousCategory: task?.status?.category || 'DONE' };
    }

    const prevCategory = task.status?.category || 'NOT_STARTED';
    const doneStatus =
      (targetDoneStatusId
        ? await tx.taskStatus.findUnique({ where: { id: targetDoneStatusId } })
        : null) ||
      (await tx.taskStatus.findFirst({
        where: { workspaceId: task.workspaceId, category: 'DONE' },
        orderBy: { sortOrder: 'asc' },
      }));

    if (!doneStatus) {
      throw new BadRequestException({ code: 'NO_DONE_STATUS', message: 'No completion (DONE) status configured.' });
    }

    const now = new Date();
    const updated = await tx.task.update({
      where: { id: taskId },
      data: {
        statusId: doneStatus.id,
        completedAt: now,
        progress: 100,
        version: { increment: 1 },
      },
    });
    await tx.taskActivity.create({
      data: {
        workspaceId: task.workspaceId,
        taskId,
        actorId: userId,
        activityType: 'task.completed',
        changedField: 'statusId',
        previousValue: task.status?.name || task.statusId,
        newValue: doneStatus.name,
      },
    }).catch(() => null);

    return {
      deferred: false,
      completedTask: { ...task, ...updated, status: doneStatus },
      previousCategory: prevCategory,
    };
  }

  /** Run post-completion side effects after a transactional completion committed. */
  async finishTransactionalCompletion(userId: string, completedTask: any, previousCategory: string) {
    await this.runPostCompletionSideEffects(userId, completedTask, previousCategory, 'MANUAL');
    return this.resolveCompletedTaskView(userId, completedTask.id, completedTask);
  }

  private parseJsonSafe<T>(raw: any, fallback: T): T {
    if (raw === null || raw === undefined) return fallback;
    if (typeof raw !== 'string') return raw as T;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  /**
   * Loads authoritative task snapshot + relations from DevFallbackStore or PostgreSQL.
   */
  private async loadTaskGraph(taskId: string): Promise<{ task: any; isDev: boolean }> {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && !devTask.deletedAt && this.devStore?.isDevModeActive()) {
      const wsDeps = this.devStore.taskDependencies.get(devTask.workspaceId) || [];
      const predecessors = wsDeps
        .filter((d) => d.successorTaskId === taskId)
        .map((d) => ({
          ...d,
          predecessor: this.devStore!.tasks.get(d.predecessorTaskId) || null,
        }));
      const approvalRequests = Array.from(this.devStore.approvals.values()).filter(
        (a) => a.taskId === taskId,
      );
      const proofSubmissions = this.devStore.taskCompletionProofs.get(taskId) || [];
      const locationVerifications = this.devStore.taskLocationVerifications.get(taskId) || [];
      return {
        isDev: true,
        task: {
          ...devTask,
          predecessors,
          approvalRequests,
          proofSubmissions,
          locationVerifications,
          checklists: (devTask.checklists || []).map((cl: any) => ({
            ...cl,
            items: (cl.items || []).map((it: any) => ({
              ...it,
              submissions: this.devStore!.checklistSubmissions.get(it.id) || it.submissions || [],
            })),
          })),
        },
      };
    }

    const task: any = await this.prisma.task.findUnique({
      where: { id: taskId },
      include: {
        status: true,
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
        labels: { select: { labelId: true } },
        checklists: {
          include: {
            items: {
              where: { isArchived: false },
              include: { submissions: { orderBy: { version: 'desc' }, take: 3 } },
            },
          },
        },
        predecessors: {
          include: {
            predecessor: {
              select: {
                id: true,
                taskKey: true,
                title: true,
                startDate: true,
                dueDate: true,
                completedAt: true,
                deletedAt: true,
                projectId: true,
                status: { select: { id: true, name: true, category: true } },
              },
            },
          },
        },
        customValues: true,
        approvalRequests: { orderBy: { requestedAt: 'desc' }, take: 5 },
      },
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    const proofSubmissions = await ((this.prisma as any).taskCompletionProof?.findMany?.({
      where: { taskId },
      orderBy: { version: 'desc' },
      take: 5,
    }).catch(() => []) ?? []);

    const locationVerifications = await ((this.prisma as any).taskLocationVerification?.findMany?.({
      where: { taskId },
      select: { id: true, status: true, phase: true, checkpointId: true, userId: true, createdAt: true },
      orderBy: { createdAt: 'desc' },
      take: 500,
    }).catch(() => []) ?? []);

    return {
      isDev: false,
      task: {
        ...task,
        proofSubmissions: Array.isArray(proofSubmissions) ? proofSubmissions : [],
        locationVerifications: Array.isArray(locationVerifications) ? locationVerifications : [],
      },
    };
  }

  /**
   * Central shared evaluation across all 8 Part 08B completion gates.
   */
  async evaluateCompletionReadiness(
    userId: string,
    taskId: string,
    options?: {
      skipPermissionCheck?: boolean;
      bypassWholeTaskApprovalCheck?: boolean;
      isAutoCompleteFromChecklist?: boolean;
    },
  ): Promise<CompletionReadinessResult> {
    const { task, isDev } = await this.loadTaskGraph(taskId);
    const blockers: CompletionBlocker[] = [];

    if (task.status?.category === 'DONE') {
      return {
        taskId,
        canComplete: true,
        canSubmitForApproval: false,
        requiresApprovalFlow: false,
        actionRequired: 'ALREADY_DONE',
        blockers: [],
        summary: {
          checklistsRemaining: 0,
          checklistApprovalsPending: 0,
          blockingDependencies: 0,
          locationVerified: true,
          proofSatisfied: true,
          missingCustomFields: 0,
          approvalStatus: task.approvalStatus || 'NONE',
          clientApprovalStatus: task.clientApprovalStatus || 'NOT_REQUESTED',
        },
      };
    }

    // 1. User permissions & task visibility scope
    if (!options?.skipPermissionCheck) {
      try {
        await assertTaskReadable(
          { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
          userId,
          task,
          { permission: PermissionKey.TASK_COMPLETE },
        );
        if (task.projectId && this.projectAccess) {
          await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
        }
      } catch (err: any) {
        blockers.push({
          code: 'PERMISSION_DENIED',
          category: 'PERMISSIONS',
          title: 'Permission Required',
          message: err?.message || 'You do not have permission to complete this task.',
          nextAction: 'REQUEST_ACCESS',
        });
      }
    }

    // Effective task settings policy
    const policy = this.taskConfigService
      ? await this.taskConfigService
          .resolveEffectiveConfiguration({
            workspaceId: task.workspaceId,
            projectId: task.projectId,
            departmentId: task.departmentId,
            userId,
          })
          .then((r) => r.effective)
          .catch(() => null)
      : null;

    // 2 & 3. Mandatory checklist items, checklist proofs & checklist approvals
    let checklistsRemaining = 0;
    let checklistApprovalsPending = 0;
    const enforceChecklistGate = policy ? policy.checklistBlockCompletionOpen !== false : true;
    const activeChecklists = (task.checklists || []).filter((cl: any) => !cl.isArchived);

    if (enforceChecklistGate && activeChecklists.length > 0) {
      for (const cl of activeChecklists) {
        for (const item of (cl.items || []).filter((i: any) => !i.isArchived)) {
          const isReq = item.isRequired !== false;
          if (isReq && !item.isCompleted) {
            checklistsRemaining++;
            blockers.push({
              code: 'CHECKLIST_INCOMPLETE',
              category: 'CHECKLISTS',
              title: 'Required Checklist Item Incomplete',
              message: `Complete required checklist item "${item.title}" in "${cl.title}".`,
              nextAction: 'COMPLETE_CHECKLIST_ITEM',
              metadata: { checklistId: cl.id, itemId: item.id, title: item.title },
            });
          } else if (item.isCompleted && (item.proofRequired || policy?.checklistRequireProof)) {
            const subs = item.submissions || [];
            const hasValidProof =
              subs.length > 0 && !['REJECTED', 'CHANGES_REQUESTED'].includes(subs[0]?.status);
            if (!hasValidProof) {
              checklistsRemaining++;
              blockers.push({
                code: 'CHECKLIST_PROOF_MISSING',
                category: 'CHECKLIST_PROOF',
                title: 'Checklist Item Proof Required',
                message: `Submit valid proof for checklist item "${item.title}".`,
                nextAction: 'SUBMIT_CHECKLIST_PROOF',
                metadata: { checklistId: cl.id, itemId: item.id, proofType: item.proofType },
              });
            }
          }
          if (item.approvalRequired && item.approvalStatus !== 'APPROVED') {
            checklistApprovalsPending++;
            blockers.push({
              code: 'CHECKLIST_APPROVAL_PENDING',
              category: 'CHECKLIST_APPROVALS',
              title: 'Checklist Item Approval Pending',
              message: `Checklist item "${item.title}" awaits reviewer approval (${item.approvalStatus || 'PENDING'}).`,
              nextAction: 'AWAIT_CHECKLIST_REVIEW',
              metadata: { checklistId: cl.id, itemId: item.id, approvalStatus: item.approvalStatus },
            });
          }
        }
      }
    }

    // 4. Task Dependencies (Blocked By)
    let blockingDependencies = 0;
    const nowMs = Date.now();
    for (const dep of task.predecessors || []) {
      const pred = dep.predecessor;
      if (!pred || pred.deletedAt) continue;
      const cat = pred.status?.category || 'NOT_STARTED';
      const type = (dep.dependencyType || 'FINISH_TO_START').toUpperCase();
      if (type === 'RELATED_TO' || type === 'RELATES_TO') continue;
      const lagMs = Math.max(0, Number(dep.lagMinutes || 0)) * 60_000;

      let satisfied = true;
      let detailMsg = '';

      if (type === 'START_TO_START' || type === 'START_TO_FINISH') {
        if (cat === 'NOT_STARTED') {
          satisfied = false;
          detailMsg = `Task is blocked because "${pred.taskKey || pred.title}" (${pred.title}) has not been started.`;
        }
      } else {
        // FINISH_TO_START / FINISH_TO_FINISH
        if (cat !== 'DONE' && cat !== 'CANCELLED') {
          satisfied = false;
          detailMsg = `Blocked by "${pred.taskKey ? `${pred.taskKey}: ` : ''}${pred.title}" (currently ${pred.status?.name || cat}).`;
        } else if (cat === 'DONE' && lagMs > 0 && pred.completedAt) {
          const readyAt = new Date(pred.completedAt).getTime() + lagMs;
          if (nowMs < readyAt) {
            satisfied = false;
            const minsLeft = Math.ceil((readyAt - nowMs) / 60_000);
            detailMsg = `Dependency lag time active for "${pred.title}" (${minsLeft} minute(s) remaining).`;
          }
        }
      }

      if (!satisfied) {
        blockingDependencies++;
        blockers.push({
          code: 'DEPENDENCY_INCOMPLETE',
          category: 'DEPENDENCIES',
          title: 'Prerequisite Task Incomplete',
          message: detailMsg,
          nextAction: 'COMPLETE_PREREQUISITE',
          metadata: {
            dependencyId: dep.id,
            predecessorTaskId: pred.id,
            taskKey: pred.taskKey,
            title: pred.title,
            dependencyType: type,
          },
        });
      }
    }

    // 5. On-Site Location Verification (check-out, checkpoints; check-in is enforced when the task starts)
    let locationVerified = true;
    const locPolicy = readPolicy(task.locationVerificationConfig, task.requiresLocationVerification);
    if (isEnforced(locPolicy)) {
      const locRecords = task.locationVerifications || [];
      const progress = computeProgress(locPolicy, locRecords);
      if (!progress.completionSatisfied) {
        locationVerified = false;
        const siteName = locPolicy.site?.name || locPolicy.site?.address || null;
        const latest = locRecords.find((r: any) => (r.phase || 'CHECK_OUT') === 'CHECK_OUT') || null;
        const status: string = progress.pendingException ? 'EXCEPTION_REQUESTED' : latest?.status || 'PENDING';
        const needCheckout = requiresCompletion(locPolicy) && !progress.checkedOut;
        const missingNames = locPolicy.checkpoints.filter((c) => progress.checkpointsMissing.includes(c.id)).map((c) => c.name || c.id);
        blockers.push({
          code: needCheckout ? 'LOCATION_VERIFICATION_REQUIRED' : 'LOCATION_CHECKPOINTS_REQUIRED',
          category: 'LOCATION',
          title: needCheckout ? 'On-Site Location Verification Required' : 'Location Checkpoints Required',
          message: progress.pendingException
            ? 'Location exception is pending manager approval.'
            : needCheckout
              ? status === 'OUTSIDE_RADIUS'
                ? `Last reading was outside the ${locPolicy.site?.radiusMeters ?? 100} m site area.`
                : status === 'LOW_ACCURACY' || status === 'UNCERTAIN'
                  ? 'Last reading was not accurate enough to confirm. Take a fresh reading or request an authorized exception.'
                  : `Check out on site${siteName ? ` at ${siteName}` : ''} before completing this task.`
              : `Verify the remaining checkpoints: ${missingNames.join(', ')}.`,
          nextAction: progress.pendingException ? 'AWAIT_LOCATION_EXCEPTION' : needCheckout ? 'VERIFY_LOCATION' : 'VERIFY_CHECKPOINT',
          metadata: {
            locationStatus: status,
            locationMode: locPolicy.mode,
            locationName: locPolicy.site?.name ?? null,
            address: locPolicy.site?.address ?? null,
            radiusMeters: locPolicy.site?.radiusMeters ?? null,
            checkpointsMissing: progress.checkpointsMissing,
          },
        });
      }
    }


    // 6. Task-Level Completion Proof
    let proofSatisfied = true;
    if (task.requiresCompletionProof) {
      const configuredTypes = this.parseJsonSafe<string[]>(task.completionProofTypes, []);
      const requiredTypes =
        configuredTypes.length > 0
          ? configuredTypes
          : [task.completionProofType || 'COMMENT'];
      const mode = (task.completionProofMode || 'ANY_ONE').toUpperCase();
      const minAttachments = Math.max(0, Number(task.completionProofMinAttachments || 0));
      const latestProof = (task.proofSubmissions || [])[0];
      const proofStatus = latestProof?.status || task.completionProofStatus || 'NONE';

      if (proofStatus === 'REJECTED' || proofStatus === 'CHANGES_REQUESTED') {
        proofSatisfied = false;
        blockers.push({
          code: 'COMPLETION_PROOF_REJECTED',
          category: 'COMPLETION_PROOF',
          title: 'Completion Proof Changes Requested',
          message:
            latestProof?.rejectionReason ||
            task.completionProofReviewComment ||
            'Submitted completion proof was rejected. Please upload corrected proof.',
          nextAction: 'RESUBMIT_PROOF',
          metadata: { mode, requiredTypes, minAttachments, latestProof },
        });
      } else if (!task.completionProofSubmittedAt && !latestProof) {
        proofSatisfied = false;
        blockers.push({
          code: 'COMPLETION_PROOF_REQUIRED',
          category: 'COMPLETION_PROOF',
          title: 'Completion Proof Required',
          message:
            task.completionProofPrompt ||
            `Submit required completion proof (${requiredTypes.join(', ')}) before completing this task.`,
          nextAction: 'SUBMIT_PROOF',
          metadata: {
            mode,
            requiredTypes,
            minAttachments,
            prompt: task.completionProofPrompt || null,
          },
        });
      } else if (latestProof) {
        const atts = this.parseJsonSafe<any[]>(latestProof.attachmentsJson, []);
        if (atts.length < this.attachmentsNeeded(requiredTypes, mode, minAttachments, atts.length)) {
          proofSatisfied = false;
          blockers.push({
            code: 'COMPLETION_PROOF_MIN_ATTACHMENTS',
            category: 'COMPLETION_PROOF',
            title: 'Minimum Proof Attachments Missing',
            message: `At least ${minAttachments} attachment(s) required (currently ${atts.length}).`,
            nextAction: 'SUBMIT_PROOF',
            metadata: { minAttachments, actualAttachments: atts.length },
          });
        } else if (mode === 'ALL_SELECTED' && requiredTypes.length > 1) {
          const missing = this.findMissingProofTypesInSubmission(requiredTypes, {
            notes: latestProof.notes,
            externalUrl: latestProof.externalUrl,
            attachments: atts,
          });
          if (missing.length > 0) {
            proofSatisfied = false;
            blockers.push({
              code: 'COMPLETION_PROOF_INCOMPLETE_TYPES',
              category: 'COMPLETION_PROOF',
              title: 'Additional Proof Types Required',
              message: `All selected proof types must be provided. Missing: ${missing.join(', ')}.`,
              nextAction: 'SUBMIT_PROOF',
              metadata: { missingTypes: missing, requiredTypes },
            });
          }
        }
      }
    }

    // 6b. Evidence rules v2 (GPS/geofence, photo slots, signature, form fields, capture age, approval)
    const evidenceRules = readEvidenceRules(task.completionEvidenceRules);
    if (evidenceRules) {
      const latestProof = (task.proofSubmissions || [])[0];
      const latestStatus = latestProof?.status || 'NONE';
      if (!latestProof) {
        if (!task.requiresCompletionProof) {
          proofSatisfied = false;
          blockers.push({
            code: 'COMPLETION_PROOF_REQUIRED',
            category: 'COMPLETION_PROOF',
            title: 'Completion Evidence Required',
            message: task.completionProofPrompt || 'Submit the required completion evidence before completing this task.',
            nextAction: 'SUBMIT_PROOF',
            metadata: { evidenceRules },
          });
        }
      } else if (latestStatus !== 'REJECTED' && latestStatus !== 'CHANGES_REQUESTED') {
        const issues = evaluateEvidence(
          evidenceRules,
          {
            attachments: this.parseJsonSafe<any[]>(latestProof.attachmentsJson, latestProof.attachments || []),
            evidence: this.parseJsonSafe<any>(latestProof.evidenceJson, latestProof.evidence || null),
            submittedAt: latestProof.submittedAt ? new Date(latestProof.submittedAt) : null,
          },
          new Date(),
        );
        if (issues.length > 0) {
          proofSatisfied = false;
          blockers.push({
            code: 'COMPLETION_EVIDENCE_INCOMPLETE',
            category: 'COMPLETION_PROOF',
            title: 'Completion Evidence Incomplete',
            message: issues.map((i) => i.message).join(' '),
            nextAction: 'RESUBMIT_PROOF',
            metadata: { issues },
          });
        } else if (evidenceRules.requireApproval && latestStatus !== 'APPROVED') {
          proofSatisfied = false;
          blockers.push({
            code: 'COMPLETION_PROOF_AWAITING_REVIEW',
            category: 'COMPLETION_PROOF',
            title: 'Evidence Awaiting Review',
            message: 'A supervisor must approve the submitted evidence before this task can be completed.',
            nextAction: 'AWAIT_PROOF_REVIEW',
            metadata: { proofId: latestProof.id, version: latestProof.version },
          });
        }
      }
    }

    // 7. Required Custom Fields
    let missingCustomFields = 0;
    const requiredFields = await this.getApplicableRequiredCustomFields(task, isDev);
    const cfValues = task.customValues || [];
    for (const cf of requiredFields) {
      const val = cfValues.find((v: any) => v.customFieldId === cf.id);
      const hasVal = isDev && val && String(val.value ?? '').trim() !== '';
      if (!hasVal) {
        missingCustomFields++;
        blockers.push({
          code: 'REQUIRED_CUSTOM_FIELD_MISSING',
          category: 'CUSTOM_FIELDS',
          title: 'Required Custom Field Empty',
          message: `Fill in required custom field "${cf.name}" before completing this task.`,
          nextAction: 'FILL_CUSTOM_FIELD',
          metadata: { customFieldId: cf.id, name: cf.name, fieldType: cf.fieldType },
        });
      }
    }

    // 8. Whole-Task Approval & Client Approval
    let matchedRule: any = null;
    const gate = !isDev && this.approvalGate ? await this.approvalGate.completion(taskId) : null;
    if (!gate && !task.requiresApproval && this.taskSettingsService) {
      matchedRule = await this.taskSettingsService
        .findMatchingApprovalRuleForTask(task.workspaceId, {
          projectId: task.projectId,
          departmentId: task.departmentId,
          departmentIds: (task.departments || []).map((d: any) => d.departmentId).filter(Boolean),
          priority: task.priority,
          taskType: task.taskType,
          assigneeIds: (task.assignments || []).map((a: any) => a.userId),
          labelIds: (task.labels || []).map((l: any) => l.labelId).filter(Boolean),
          isRecurring: Boolean(task.isRecurring),
          parentTaskId: task.parentTaskId || null,
          statusId: task.statusId || null,
          customValues: (task.customValues || []).map((cv: any) => ({
            customFieldId: cv.customFieldId,
            value: String(cv.value ?? ''),
          })),
        })
        .catch(() => null);
    }

    const requiresApprovalFlow = gate ? gate.required : Boolean(task.requiresApproval || matchedRule);
    const approvalStatus = gate
      ? gate.satisfied
        ? gate.required
          ? 'APPROVED'
          : 'NONE'
        : gate.status === 'PENDING' ? 'SUBMITTED' : gate.status
      : task.approvalStatus || 'NONE';
    const clientApprovalStatus = task.clientApprovalStatus || 'NOT_REQUESTED';

    if (!options?.bypassWholeTaskApprovalCheck) {
      if (gate?.hold) {
        blockers.push({
          code: 'TASK_APPROVAL_PENDING',
          category: 'APPROVAL',
          title: 'The task itself awaits approval',
          message: 'This task is not released yet: its creation is waiting for approval.',
          nextAction: 'AWAIT_APPROVAL',
          metadata: { hold: gate.hold },
        });
      }
      if (requiresApprovalFlow && approvalStatus !== 'APPROVED') {
        const alreadyInReview = ['PENDING', 'SUBMITTED', 'IN_REVIEW'].includes(approvalStatus);
        blockers.push({
          code: alreadyInReview ? 'TASK_APPROVAL_PENDING' : 'APPROVAL_SUBMISSION_REQUIRED',
          category: 'APPROVAL',
          title: alreadyInReview ? 'Awaiting Whole-Task Approval' : 'Approval Required Before Completion',
          message: alreadyInReview
            ? `This task is currently ${approvalStatus} and awaits reviewer sign-off.`
            : 'This task requires formal approval. Submit it for approval instead of direct completion.',
          nextAction: alreadyInReview ? 'AWAIT_APPROVAL' : 'SUBMIT_FOR_APPROVAL',
          metadata: {
            approvalStatus,
            workflowId: gate?.request?.workflowId || task.approvalWorkflowId || matchedRule?.workflowId || null,
            ruleId: matchedRule?.id || null,
            ruleName: gate?.ruleName || null,
            approvalRequestId: gate?.request?.id || null,
            automatic: gate?.method === 'AUTOMATIC',
          },
        });
      }
    }

    // The team's approval does not replace the client's
    if (task.requiresClientApproval && clientApprovalStatus !== 'APPROVED') {
      blockers.push({
        code: 'CLIENT_APPROVAL_REQUIRED',
        category: 'CLIENT_APPROVAL',
        title: 'Client Approval Required',
        message: `Client deliverable approval is currently "${clientApprovalStatus}" and must be approved before completion.`,
        nextAction: 'AWAIT_CLIENT_APPROVAL',
        metadata: { clientApprovalStatus },
      });
    }

    const nonApprovalBlockers = blockers.filter((b) => b.category !== 'APPROVAL');
    const canSubmitForApproval =
      requiresApprovalFlow &&
      approvalStatus !== 'APPROVED' &&
      nonApprovalBlockers.length === 0 &&
      !gate?.hold &&
      !['PENDING', 'SUBMITTED', 'IN_REVIEW'].includes(approvalStatus);

    const canComplete = blockers.length === 0;
    const actionRequired: CompletionReadinessResult['actionRequired'] = canComplete
      ? 'COMPLETE'
      : canSubmitForApproval
        ? 'SUBMIT_FOR_APPROVAL'
        : 'BLOCKED';

    return {
      taskId,
      canComplete,
      canSubmitForApproval,
      requiresApprovalFlow,
      actionRequired,
      blockers,
      summary: {
        checklistsRemaining,
        checklistApprovalsPending,
        blockingDependencies,
        locationVerified,
        proofSatisfied,
        missingCustomFields,
        approvalStatus,
        clientApprovalStatus,
      },
    };
  }

  private async getApplicableRequiredCustomFields(task: any, isDev: boolean): Promise<any[]> {
    const deptIds = new Set<string>([
      ...(task.departmentId ? [task.departmentId] : []),
      ...((task.departments || []).map((d: any) => d.departmentId).filter(Boolean)),
    ]);

    const filterFields = (fields: any[]) =>
      fields.filter((f) => {
        if (!f.isRequired || f.isArchived) return false;
        const st = (f.scopeType || 'WORKSPACE').toUpperCase();
        if (st === 'WORKSPACE') return true;
        const ids = this.parseJsonSafe<string[]>(f.scopeIds, []);
        if (st === 'PROJECT') {
          return f.projectId === task.projectId || (task.projectId && ids.includes(task.projectId));
        }
        if (st === 'DEPARTMENT') {
          return ids.some((id) => deptIds.has(id));
        }
        if (st === 'TASK_TYPE') {
          return task.taskType && ids.includes(task.taskType);
        }
        return false;
      });

    if (isDev) {
      return filterFields(this.devStore?.customFields.get(task.workspaceId) || []);
    }

    // Already reduced to the fields that apply and are still empty
    return (await this.customFields?.missingRequired(task)) ?? [];
  }

  /** A comment or link can be the whole proof: only file-based proof needs attachments. */
  private attachmentsNeeded(types: string[], mode: string, min: number, given: number): number {
    const textual = types.filter((t) => ['COMMENT', 'LINK'].includes(t));
    const files = types.filter((t) => !['COMMENT', 'LINK', 'NONE', 'NO_PROOF'].includes(t));
    if (files.length === 0) return 0;
    if (mode !== 'ALL_SELECTED' && textual.length > 0 && given === 0) return 0;
    return min;
  }

  private findMissingProofTypesInSubmission(
    requiredTypes: string[],
    submission: { notes?: string | null; externalUrl?: string | null; attachments?: any[] },
  ): string[] {
    const atts = submission.attachments || [];
    const missing: string[] = [];

    for (const rawType of requiredTypes) {
      const t = rawType.toUpperCase();
      if (t === 'NO_PROOF') continue;
      if (t === 'COMMENT') {
        if (!submission.notes?.trim()) missing.push('COMMENT');
      } else if (t === 'LINK') {
        const hasUrl =
          Boolean(submission.externalUrl?.trim()) ||
          Boolean(submission.notes && /https?:\/\/\S+/i.test(submission.notes));
        if (!hasUrl) missing.push('LINK');
      } else if (t === 'PHOTO') {
        if (!atts.some((a) => String(a.mimeType || '').startsWith('image/') || a.mediaType === 'PHOTO')) {
          missing.push('PHOTO');
        }
      } else if (t === 'VIDEO') {
        if (!atts.some((a) => String(a.mimeType || '').startsWith('video/') || a.mediaType === 'VIDEO')) {
          missing.push('VIDEO');
        }
      } else if (t === 'VOICE_NOTE') {
        if (!atts.some((a) => String(a.mimeType || '').startsWith('audio/') || a.mediaType === 'VOICE_NOTE')) {
          missing.push('VOICE_NOTE');
        }
      } else if (t === 'DOCUMENT' || t === 'FILE') {
        if (atts.length === 0) missing.push(t);
      } else if (t === 'MULTI' || t === 'CUSTOM') {
        if (atts.length === 0 && !submission.notes?.trim() && !submission.externalUrl?.trim()) {
          missing.push(t);
        }
      }
    }
    return missing;
  }

  private async resolveCompletedTaskView(userId: string, taskId: string, fallbackTask: any, skipPermissionCheck?: boolean) {
    if (!this.tasksService) return fallbackTask;
    if (skipPermissionCheck) {
      return this.tasksService.getTask(userId, taskId).catch(async () => {
        const refreshed = await this.loadTaskGraph(taskId).catch(() => null);
        return refreshed?.task || fallbackTask;
      });
    }
    return this.tasksService.getTask(userId, taskId);
  }

  /**
   * Authoritatively runs all completion gates, transitions status to DONE (or blocks/auto-submits for approval),
   * and executes post-completion cross-module automation exactly once.
   */
  async completeTaskAuthoritatively(
    userId: string,
    taskId: string,
    options?: {
      skipPermissionCheck?: boolean;
      bypassWholeTaskApprovalCheck?: boolean;
      targetDoneStatusId?: string;
      source?: 'MANUAL' | 'CHECKLIST_AUTO' | 'APPROVAL_FINAL' | 'AUTOMATION' | 'BULK';
      isChecklistAutoCompleted?: boolean;
    },
  ) {
    if (this.activeCompletions.has(taskId)) {
      return this.tasksService
        ? this.tasksService.getTask(userId, taskId).catch(() => null)
        : null;
    }

    this.activeCompletions.add(taskId);
    try {
      const { task, isDev } = await this.loadTaskGraph(taskId);
      if (task.status?.category === 'DONE') {
        return this.resolveCompletedTaskView(userId, taskId, task, options?.skipPermissionCheck);
      }

      let readiness = await this.evaluateCompletionReadiness(userId, taskId, {
        skipPermissionCheck: options?.skipPermissionCheck,
        // Only the mocked or offline store knows no approval requests; PostgreSQL always checks them
        bypassWholeTaskApprovalCheck: this.approvalGate && !isDev ? false : options?.bypassWholeTaskApprovalCheck,
        isAutoCompleteFromChecklist: options?.source === 'CHECKLIST_AUTO',
      });

      // A rule that approves on its conditions alone: record the approval, then complete
      const automatic = readiness.canSubmitForApproval && readiness.blockers.every((b) => b.category === 'APPROVAL' && b.metadata?.automatic);
      if (automatic && !isDev && this.approvalsService) {
        await this.approvalsService.createApprovalRequest(userId, task.workspaceId, { taskId });
        readiness = await this.evaluateCompletionReadiness(userId, taskId, { skipPermissionCheck: options?.skipPermissionCheck });
        if (readiness.actionRequired === 'ALREADY_DONE') {
          return this.resolveCompletedTaskView(userId, taskId, task, options?.skipPermissionCheck);
        }
      }

      if (!readiness.canComplete) {
        // Check Permission blocker first -> ForbiddenException
        const permBlocker = readiness.blockers.find((b) => b.category === 'PERMISSIONS');
        if (permBlocker) {
          throw new ForbiddenException({
            code: permBlocker.code,
            message: permBlocker.message,
            blockers: readiness.blockers,
          });
        }

        // If ONLY approval blocker holds task back and caller triggers completion, provide clear actionable error
        // (and when configured via rule/policy triggerMode, allow UI/controller to offer Submit for Approval)
        const primary = readiness.blockers[0];
        throw new BadRequestException({
          code: primary?.code || 'TASK_COMPLETION_BLOCKED',
          message: primary?.message || 'Task completion requirements are not yet satisfied.',
          actionRequired: readiness.actionRequired,
          canSubmitForApproval: readiness.canSubmitForApproval,
          blockers: readiness.blockers,
        });
      }

      const prevCategory = task.status?.category || 'NOT_STARTED';

      // Resolve DONE status in same workspace
      let doneStatus: any = null;
      if (isDev) {
        const statuses = this.devStore!.statuses.get(task.workspaceId) || [];
        doneStatus =
          (options?.targetDoneStatusId
            ? statuses.find((s) => s.id === options.targetDoneStatusId && s.category === 'DONE')
            : null) || statuses.find((s) => s.category === 'DONE');
      } else {
        doneStatus =
          (options?.targetDoneStatusId
            ? await this.prisma.taskStatus.findUnique({ where: { id: options.targetDoneStatusId } })
            : null) ||
          (await this.prisma.taskStatus.findFirst({
            where: { workspaceId: task.workspaceId, category: 'DONE' },
            orderBy: { sortOrder: 'asc' },
          }));
      }

      if (!doneStatus) {
        throw new BadRequestException({
          code: 'NO_DONE_STATUS',
          message: 'No completion (DONE) workflow status configured for this workspace.',
        });
      }

      const now = new Date();
      let updatedVersion = (task.version || 1) + 1;

      if (isDev) {
        const raw = this.devStore!.tasks.get(taskId);
        raw.statusId = doneStatus.id;
        raw.status = doneStatus;
        raw.completedAt = now;
        raw.progress = 100;
        raw.version = updatedVersion;
        raw.updatedAt = now;
        if (options?.isChecklistAutoCompleted) raw.checklistAutoCompleted = true;

        const acts = this.devStore!.taskActivities.get(taskId) || [];
        acts.unshift({
          id: this.devStore!.nextId('tact'),
          workspaceId: task.workspaceId,
          taskId,
          actorId: userId,
          activityType: 'task.completed',
          changedField: 'statusId',
          previousValue: task.status?.name || task.statusId,
          newValue: doneStatus.name,
          createdAt: now,
        });
        this.devStore!.taskActivities.set(taskId, acts);
      } else {
        const data = {
          statusId: doneStatus.id,
          completedAt: now,
          progress: 100,
          ...(options?.isChecklistAutoCompleted ? { checklistAutoCompleted: true } : {}),
          version: { increment: 1 },
        };
        if (typeof this.prisma.task.updateMany === 'function' && this.approvalGate) {
          // Whoever gets here second, on this server or another one, finds the task completed already
          const won = await this.prisma.task.updateMany({ where: { id: taskId, status: { category: { not: 'DONE' } } }, data });
          if (!won.count) {
            return this.resolveCompletedTaskView(userId, taskId, task, options?.skipPermissionCheck);
          }
          updatedVersion = (task.version || 1) + 1;
        } else {
          updatedVersion = (await this.prisma.task.update({ where: { id: taskId }, data })).version;
        }
        if (!task.workCompletedAt && this.approvalGate) await this.prisma.task.update({ where: { id: taskId }, data: { workCompletedAt: now } });

        await this.prisma.taskActivity
          .create({
            data: {
              workspaceId: task.workspaceId,
              taskId,
              actorId: userId,
              activityType: 'task.completed',
              changedField: 'statusId',
              previousValue: task.status?.name || task.statusId,
              newValue: doneStatus.name,
            },
          })
          .catch(() => null);
      }

      const completedTask = {
        ...task,
        statusId: doneStatus.id,
        status: doneStatus,
        completedAt: now,
        progress: 100,
        version: updatedVersion,
      };
      await this.runPostCompletionSideEffects(
        userId,
        completedTask,
        prevCategory,
        options?.source || 'MANUAL',
      );

      return this.resolveCompletedTaskView(userId, taskId, completedTask, options?.skipPermissionCheck);
    } finally {
      this.activeCompletions.delete(taskId);
    }
  }

  /**
   * Executes all post-completion updates cleanly across Project Progress, Milestones, Parent Subtask,
   * Time Tracking, Reminders, Outbox/Realtime/Automations, Dependent Unblocking & COMPLETION_BASED Recurrence.
   */
  async runPostCompletionSideEffects(
    actorUserId: string,
    task: any,
    previousCategory: string,
    source = 'MANUAL',
  ) {
    try {
      await this.taskRemindersService?.cancelTaskReminders(task.id, 'Task completed');
    } catch {
      // non-fatal
    }

    try {
      await this.timeTrackingService?.handleTaskStatusTransition(
        task.id,
        actorUserId,
        previousCategory,
        'DONE',
      );
    } catch {
      // non-fatal
    }

    if (task.projectId && this.projectProgress) {
      await this.projectProgress.recalculateProjectProgress(task.projectId).catch(() => null);
    }

    if (task.parentTaskId && this.tasksService) {
      await (this.tasksService as any).updateParentProgressIfSubtaskBased?.(task.parentTaskId).catch?.(() => null);
    }

    // Emit unified events cleanly (OutboxService prevents duplicate dispatch)
    await this.outboxService
      ?.recordEvent({
        eventType: 'task.status.changed',
        workspaceId: task.workspaceId,
        actorId: actorUserId,
        resourceType: 'task',
        resourceId: task.id,
        resourceVersion: task.version || 1,
        data: {
          taskId: task.id,
          previousStatusCategory: previousCategory,
          newStatusId: task.statusId,
          newStatusCategory: 'DONE',
          source,
        },
      })
      .catch(() => null);

    await this.outboxService
      ?.recordEvent({
        eventType: 'task.completed',
        workspaceId: task.workspaceId,
        actorId: actorUserId,
        resourceType: 'task',
        resourceId: task.id,
        resourceVersion: task.version || 1,
        data: {
          taskId: task.id,
          taskKey: task.taskKey,
          title: task.title,
          projectId: task.projectId,
          completedAt: task.completedAt,
          source,
        },
      })
      .catch(() => null);

    await this.outboxService
      ?.recordEvent({
        eventType: 'task.updated',
        workspaceId: task.workspaceId,
        actorId: actorUserId,
        resourceType: 'task',
        resourceId: task.id,
        resourceVersion: task.version || 1,
        data: { changedFields: ['statusId', 'completedAt', 'progress'], source },
      })
      .catch(() => null);

    // Handle dependent tasks unblocking notifications
    await this.handlePrerequisiteStatusChange(task.id, previousCategory, 'DONE', actorUserId).catch(
      () => null,
    );

    // Trigger next occurrence ONLY if rule uses COMPLETION_BASED behavior
    const recRule = task.recurrenceRule || (this.devStore?.recurrenceRules.get(task.id));
    let dbRule = recRule;
    if (!dbRule && !this.devStore?.isDevModeActive() && typeof this.prisma.recurrenceRule?.findUnique === 'function') {
      dbRule = await this.prisma.recurrenceRule
        .findUnique({ where: { sourceTaskId: task.id } })
        .catch(() => null);
      if (!dbRule && task.recurrenceSeriesId) {
        dbRule = await this.prisma.recurrenceRule
          .findUnique({ where: { sourceTaskId: task.recurrenceSeriesId } })
          .catch(() => null);
      }
    }

    if (
      dbRule &&
      dbRule.status === 'ACTIVE' &&
      dbRule.behavior === 'COMPLETION_BASED' &&
      this.tasksService
    ) {
      await this.tasksService
        .generateNextRecurrenceOccurrence(actorUserId, task.id)
        .catch((err) => {
          this.logger.warn(
            `Completion-based recurrence generation failed for task ${task.id}: ${err?.message}`,
          );
        });
    }
  }

  /**
   * Handles prerequisite completion/reopening policy across successor tasks cleanly
   * without silently mutating historical completed/approved tasks.
   */
  async handlePrerequisiteStatusChange(
    predecessorTaskId: string,
    previousCategory: string,
    newCategory: string,
    actorUserId: string,
  ) {
    if (previousCategory === newCategory) return;

    const now = new Date();
    if (this.devStore?.isDevModeActive()) {
      const target = this.devStore.tasks.get(predecessorTaskId);
      if (!target) return;
      const wsDeps = this.devStore.taskDependencies.get(target.workspaceId) || [];
      const downstreamDeps = wsDeps.filter((d) => d.predecessorTaskId === predecessorTaskId);

      for (const dep of downstreamDeps) {
        const succ = this.devStore.tasks.get(dep.successorTaskId);
        if (!succ || succ.deletedAt) continue;

        if (newCategory === 'DONE' || newCategory === 'CANCELLED') {
          // Check if ANY other predecessor still blocks succ
          const otherBlockers = wsDeps.filter((d) => {
            if (d.successorTaskId !== succ.id || d.predecessorTaskId === predecessorTaskId) return false;
            const otherPred = this.devStore!.tasks.get(d.predecessorTaskId);
            const c = otherPred?.status?.category || 'NOT_STARTED';
            return otherPred && !otherPred.deletedAt && c !== 'DONE' && c !== 'CANCELLED';
          });
          if (otherBlockers.length === 0) {
            await this.outboxService
              ?.recordEvent({
                eventType: 'task.dependency.unblocked',
                workspaceId: succ.workspaceId,
                actorId: actorUserId,
                resourceType: 'task',
                resourceId: succ.id,
                resourceVersion: succ.version || 1,
                data: {
                  taskId: succ.id,
                  taskTitle: succ.title,
                  unblockedByTaskId: predecessorTaskId,
                  unblockedByTitle: target.title,
                  assigneeIds: (succ.assignments || []).map((a: any) => a.userId),
                  ownerId: succ.ownerId,
                },
              })
              .catch(() => null);
          }
        } else if (previousCategory === 'DONE' && newCategory !== 'DONE') {
          // Prerequisite reopened: preserve completed/approved successors silently, warn open successors
          const isSuccClosed = succ.status?.category === 'DONE' || succ.approvalStatus === 'APPROVED';
          const acts = this.devStore.taskActivities.get(succ.id) || [];
          acts.unshift({
            id: this.devStore.nextId('tact'),
            workspaceId: succ.workspaceId,
            taskId: succ.id,
            actorId: actorUserId,
            activityType: 'task.dependency.predecessor_reopened',
            changedField: 'dependency',
            previousValue: target.title,
            newValue: isSuccClosed
              ? 'Prerequisite reopened (historical completed work preserved)'
              : 'Blocked again by reopened prerequisite',
            createdAt: now,
          });
          this.devStore.taskActivities.set(succ.id, acts);

          await this.outboxService
            ?.recordEvent({
              eventType: 'task.dependency.reblocked',
              workspaceId: succ.workspaceId,
              actorId: actorUserId,
              resourceType: 'task',
              resourceId: succ.id,
              resourceVersion: succ.version || 1,
              data: {
                taskId: succ.id,
                taskTitle: succ.title,
                prerequisiteTaskId: predecessorTaskId,
                prerequisiteTitle: target.title,
                historicalWorkPreserved: isSuccClosed,
                assigneeIds: (succ.assignments || []).map((a: any) => a.userId),
                ownerId: succ.ownerId,
              },
            })
            .catch(() => null);
        }
      }
      return;
    }

    if (typeof this.prisma.taskDependency?.findMany !== 'function') return;
    const downstream = await this.prisma.taskDependency
      .findMany({
        where: { predecessorTaskId },
        include: {
          predecessor: { select: { id: true, title: true } },
          successor: {
            include: {
              status: { select: { id: true, category: true } },
              assignments: { select: { userId: true } },
              predecessors: {
                include: { predecessor: { include: { status: { select: { category: true } } } } },
              },
            },
          },
        },
      })
      .catch(() => []);

    for (const dep of downstream) {
      const succ: any = dep.successor;
      if (!succ || succ.deletedAt) continue;

      if (newCategory === 'DONE' || newCategory === 'CANCELLED') {
        const stillBlocked = (succ.predecessors || []).some((p: any) => {
          if (p.predecessorTaskId === predecessorTaskId || p.predecessor?.deletedAt) return false;
          const cat = p.predecessor?.status?.category;
          return cat !== 'DONE' && cat !== 'CANCELLED';
        });
        if (!stillBlocked) {
          await this.outboxService
            ?.recordEvent({
              eventType: 'task.dependency.unblocked',
              workspaceId: succ.workspaceId,
              actorId: actorUserId,
              resourceType: 'task',
              resourceId: succ.id,
              resourceVersion: succ.version || 1,
              data: {
                taskId: succ.id,
                taskTitle: succ.title,
                unblockedByTaskId: predecessorTaskId,
                unblockedByTitle: dep.predecessor?.title,
                assigneeIds: (succ.assignments || []).map((a: any) => a.userId),
                ownerId: succ.ownerId,
              },
            })
            .catch(() => null);
        }
      } else if (previousCategory === 'DONE' && newCategory !== 'DONE') {
        const isSuccClosed = succ.status?.category === 'DONE' || succ.approvalStatus === 'APPROVED';
        await this.prisma.taskActivity
          .create({
            data: {
              workspaceId: succ.workspaceId,
              taskId: succ.id,
              actorId: actorUserId,
              activityType: 'task.dependency.predecessor_reopened',
              changedField: 'dependency',
              previousValue: dep.predecessor?.title || predecessorTaskId,
              newValue: isSuccClosed
                ? 'Prerequisite reopened (historical completed work preserved)'
                : 'Blocked again by reopened prerequisite',
            },
          })
          .catch(() => null);

        await this.outboxService
          ?.recordEvent({
            eventType: 'task.dependency.reblocked',
            workspaceId: succ.workspaceId,
            actorId: actorUserId,
            resourceType: 'task',
            resourceId: succ.id,
            resourceVersion: succ.version || 1,
            data: {
              taskId: succ.id,
              taskTitle: succ.title,
              prerequisiteTaskId: predecessorTaskId,
              prerequisiteTitle: dep.predecessor?.title,
              historicalWorkPreserved: isSuccClosed,
              assigneeIds: (succ.assignments || []).map((a: any) => a.userId),
              ownerId: succ.ownerId,
            },
          })
          .catch(() => null);
      }
    }
  }

  /**
   * Task-Level Completion Proof submission with full type/attachment validation & revision history.
   */
  async submitCompletionProof(
    userId: string,
    taskId: string,
    dto: {
      proofType?: string;
      notes?: string;
      externalUrl?: string;
      proofData?: Record<string, any>;
      attachments?: Array<{
        attachmentId?: string;
        originalFileName: string;
        mimeType: string;
        sizeBytes: number;
        storageKey?: string;
        mediaType?: string;
        slot?: string;
        captureSource?: string;
        capturedAt?: string;
      }>;
      evidence?: Record<string, unknown>;
      expectedProofVersion?: number;
      completionCycle?: number;
      idempotencyKey?: string;
    },
  ) {
    const { task, isDev } = await this.loadTaskGraph(taskId);
    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
    );
    const secCtx = await (this.authz as any).resolveUserSecurityContext?.(userId, task.workspaceId)?.catch?.(() => null) ?? null;
    const permSet = new Set<string>(secCtx?.effectivePermissions || []);
    const hasSubmitProofPerm =
      Boolean(secCtx?.isOwner) ||
      permSet.has(PermissionKey.CHECKLIST_SUBMIT_PROOF) ||
      permSet.has(PermissionKey.TASK_COMPLETE) ||
      permSet.has(PermissionKey.TASK_UPDATE) ||
      (!secCtx &&
        (await Promise.all([
          this.authz.can(userId, PermissionKey.CHECKLIST_SUBMIT_PROOF, { workspaceId: task.workspaceId }).catch(() => false),
          this.authz.can(userId, PermissionKey.TASK_COMPLETE, { workspaceId: task.workspaceId }).catch(() => false),
          this.authz.can(userId, PermissionKey.TASK_UPDATE, { workspaceId: task.workspaceId }).catch(() => false),
        ])).some(Boolean));
    if (!hasSubmitProofPerm) {
      throw new ForbiddenException({
        code: 'COMPLETION_PROOF_SUBMIT_DENIED',
        message: 'You do not have permission to submit completion proof for this task.',
      });
    }
    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }

    const configuredTypes = this.parseJsonSafe<string[]>(task.completionProofTypes, []);
    const allowedTypes =
      configuredTypes.length > 0
        ? configuredTypes
        : [dto.proofType || task.completionProofType || 'COMMENT'];
    const mode = (task.completionProofMode || 'ANY_ONE').toUpperCase();
    const minAttachments = Math.max(0, Number(task.completionProofMinAttachments || 0));

    const atts = dto.attachments || [];
    const hasNotes = Boolean(dto.notes?.trim());
    const hasUrl = Boolean(dto.externalUrl?.trim());

    const evidence = sanitizeEvidence(dto.evidence);
    const evidenceRules = readEvidenceRules(task.completionEvidenceRules);

    if (!hasNotes && !hasUrl && atts.length === 0 && !dto.proofData && !evidence) {
      throw new BadRequestException({
        code: 'COMPLETION_PROOF_EMPTY',
        message: 'Provide notes, an external link, or at least one uploaded file/media item as completion proof.',
      });
    }

    await this.assertProofAttachmentsOnTask(
      task,
      [...atts, ...(evidence?.signature ? [evidence.signature as { attachmentId?: string; storageKey?: string }] : [])],
      isDev,
    );

    if (atts.length < this.attachmentsNeeded(allowedTypes, mode, minAttachments, atts.length)) {
      throw new BadRequestException({
        code: 'COMPLETION_PROOF_MIN_ATTACHMENTS',
        message: `This task requires at least ${minAttachments} attachment(s) (received ${atts.length}).`,
      });
    }

    if (mode === 'ALL_SELECTED') {
      const missing = this.findMissingProofTypesInSubmission(allowedTypes, {
        notes: dto.notes,
        externalUrl: dto.externalUrl,
        attachments: atts,
      });
      if (missing.length > 0) {
        throw new BadRequestException({
          code: 'COMPLETION_PROOF_MISSING_TYPES',
          message: `All selected proof types are required. Missing: ${missing.join(', ')}.`,
          missingTypes: missing,
        });
      }
    } else if (allowedTypes.length > 0 && !allowedTypes.includes('NO_PROOF')) {
      // ANY_ONE mode: check at least one configured type is satisfied
      const satisfiedCount = allowedTypes.filter((rt) => {
        const missingForSingle = this.findMissingProofTypesInSubmission([rt], {
          notes: dto.notes,
          externalUrl: dto.externalUrl,
          attachments: atts,
        });
        return missingForSingle.length === 0;
      }).length;
      // Structured evidence that meets the task's evidence rules is proof on its own (checked below).
      if (satisfiedCount === 0 && !dto.proofData && !(evidence && evidenceRules)) {
        throw new BadRequestException({
          code: 'COMPLETION_PROOF_TYPE_MISMATCH',
          message: `Submitted evidence does not match required proof type(s): ${allowedTypes.join(', ')}.`,
        });
      }
    }

    const now = new Date();
    if (evidenceRules) {
      const issues = evaluateEvidence(evidenceRules, { attachments: atts, evidence, submittedAt: now }, now);
      if (issues.length > 0) {
        throw new BadRequestException({
          code: 'COMPLETION_EVIDENCE_INCOMPLETE',
          message: issues.map((i) => i.message).join(' '),
          issues,
        });
      }
    }
    const evidenceJson = evidence ? JSON.stringify(evidence) : null;
    const resolvedType = dto.proofType || (allowedTypes.length > 1 ? 'MULTI' : allowedTypes[0]) || 'COMMENT';
    const attachmentsJson = JSON.stringify(atts);
    const proofPayloadJson = JSON.stringify({
      notes: dto.notes?.trim() || null,
      externalUrl: dto.externalUrl?.trim() || null,
      attachments: atts,
      extra: dto.proofData || null,
      evidence,
    });

    if (isDev) {
      const existing = this.devStore!.taskCompletionProofs.get(taskId) || [];
      existing.forEach((p) => {
        if (p.status === 'SUBMITTED' || p.status === 'PENDING_REVIEW') p.status = 'SUPERSEDED';
      });
      const nextVersion = existing.length + 1;
      const proofObj = {
        id: this.devStore!.nextId('tproof'),
        workspaceId: task.workspaceId,
        taskId,
        version: nextVersion,
        proofType: resolvedType,
        notes: dto.notes?.trim() || null,
        externalUrl: dto.externalUrl?.trim() || null,
        attachmentsJson,
        attachments: atts,
        evidenceJson,
        evidence,
        submittedById: userId,
        submittedAt: now,
        status: 'SUBMITTED',
        reviewedById: null,
        reviewedAt: null,
        reviewComment: null,
        rejectionReason: null,
        createdAt: now,
        updatedAt: now,
      };
      this.devStore!.taskCompletionProofs.set(taskId, [proofObj, ...existing]);

      const raw = this.devStore!.tasks.get(taskId);
      raw.completionProofNotes = dto.notes?.trim() || null;
      raw.completionProofData = proofPayloadJson;
      raw.completionProofSubmittedAt = now;
      raw.completionProofStatus = 'SUBMITTED';
      raw.completionProofReviewedById = null;
      raw.completionProofReviewedAt = null;
      raw.completionProofReviewComment = null;
      raw.version = (raw.version || 1) + 1;
      raw.updatedAt = now;

      const acts = this.devStore!.taskActivities.get(taskId) || [];
      acts.unshift({
        id: this.devStore!.nextId('tact'),
        workspaceId: task.workspaceId,
        taskId,
        actorId: userId,
        activityType: 'task.proof.submitted',
        changedField: 'completionProof',
        newValue: `v${nextVersion} (${resolvedType})`,
        createdAt: now,
      });
      this.devStore!.taskActivities.set(taskId, acts);

      await this.outboxService?.recordEvent({
        eventType: 'task.updated',
        workspaceId: task.workspaceId,
        actorId: userId,
        resourceType: 'task',
        resourceId: taskId,
        resourceVersion: raw.version,
        data: { taskId, proofId: proofObj.id, action: 'proof.submitted' },
      });

      return proofObj;
    }

    await (this.prisma as any).taskCompletionProof.updateMany({
      where: { taskId, status: { in: ['SUBMITTED', 'PENDING_REVIEW'] } },
      data: { status: 'SUPERSEDED' },
    });

    const prevCount = await (this.prisma as any).taskCompletionProof.count({ where: { taskId } });
    const created = await (this.prisma as any).taskCompletionProof.create({
      data: {
        workspaceId: task.workspaceId,
        taskId,
        version: prevCount + 1,
        proofType: resolvedType,
        notes: dto.notes?.trim() || null,
        externalUrl: dto.externalUrl?.trim() || null,
        attachmentsJson,
        evidenceJson,
        submittedById: userId,
        submittedAt: now,
        status: 'SUBMITTED',
      },
    });

    const updatedTask = await this.prisma.task.update({
      where: { id: taskId },
      data: {
        completionProofNotes: dto.notes?.trim() || null,
        completionProofData: proofPayloadJson,
        completionProofSubmittedAt: now,
        completionProofStatus: 'SUBMITTED',
        completionProofReviewedById: null,
        completionProofReviewedAt: null,
        completionProofReviewComment: null,
        version: { increment: 1 },
      },
    });

    await this.prisma.taskActivity.create({
      data: {
        workspaceId: task.workspaceId,
        taskId,
        actorId: userId,
        activityType: 'task.proof.submitted',
        changedField: 'completionProof',
        newValue: `v${prevCount + 1} (${resolvedType})`,
      },
    });

    await this.outboxService?.recordEvent({
      eventType: 'task.updated',
      workspaceId: task.workspaceId,
      actorId: userId,
      resourceType: 'task',
      resourceId: taskId,
      resourceVersion: updatedTask.version,
      data: { taskId, proofId: created.id, action: 'proof.submitted' },
    });

    return { ...created, attachments: atts, evidence };
  }

  /**
   * Lists all completion proof submissions & review decisions for a task.
   */
  async listCompletionProofs(userId: string, taskId: string) {
    const { task, isDev } = await this.loadTaskGraph(taskId);
    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
    );

    // Evidence can hold GPS coordinates and signatures: full detail for the submitter and for people who
    // can edit the task (reviewers); others see that it exists, not the values.
    const canSeeAllEvidence = await this.authz.can(userId, PermissionKey.TASK_UPDATE, { workspaceId: task.workspaceId });
    const shapeEvidence = (row: any) => {
      const ev = row.evidence ?? this.parseJsonSafe<any>(row.evidenceJson, null);
      if (!ev || canSeeAllEvidence || row.submittedById === userId) return ev;
      return {
        location: ev.location ? { provided: true } : null,
        signature: ev.signature ? { provided: true, signedName: ev.signature.signedName ?? null } : null,
        formValues: ev.formValues ?? null,
      };
    };

    if (isDev) {
      return (this.devStore!.taskCompletionProofs.get(taskId) || []).map((r: any) => ({ ...r, evidence: shapeEvidence(r) }));
    }

    const rows = await (this.prisma as any).taskCompletionProof.findMany({
      where: { taskId },
      include: {
        submittedBy: { select: { id: true, displayName: true, avatarUrl: true } },
        reviewedBy: { select: { id: true, displayName: true, avatarUrl: true } },
      },
      orderBy: { version: 'desc' },
    });
    return rows.map((r: any) => ({
      ...r,
      attachments: this.parseJsonSafe<any[]>(r.attachmentsJson, []),
      evidenceJson: undefined,
      evidence: shapeEvidence(r),
    }));
  }

  /**
   * Reviews (approves or rejects/requests changes) on the latest submitted task completion proof.
   * Preserves all historical proof evidence rows.
   */
  /**
   * Every file named in a proof must be a live attachment of this task in this workspace, matched by
   * attachmentId or storageKey. Stops a proof from pointing at another task's (or tenant's) files.
   */
  private async assertProofAttachmentsOnTask(
    task: any,
    atts: Array<{ attachmentId?: string; storageKey?: string }>,
    isDev: boolean,
  ) {
    const refs = atts.filter((a) => a.attachmentId || a.storageKey);
    if (!refs.length) return;
    let live: Array<{ id: string; storageKey?: string | null }> = [];
    if (isDev) {
      live = (this.devStore?.taskAttachments.get(task.id) || []).filter((a: any) => !a.deletedAt);
    } else if (typeof (this.prisma as any)?.taskAttachment?.findMany === 'function') {
      live = await this.prisma.taskAttachment.findMany({
        where: {
          taskId: task.id,
          workspaceId: task.workspaceId,
          deletedAt: null,
          OR: [
            { id: { in: refs.map((a) => a.attachmentId).filter((v): v is string => Boolean(v)) } },
            { storageKey: { in: refs.map((a) => a.storageKey).filter((v): v is string => Boolean(v)) } },
          ],
        },
        select: { id: true, storageKey: true },
      });
    } else {
      return;
    }
    const ids = new Set(live.map((a) => a.id));
    const keys = new Set(live.map((a) => a.storageKey).filter(Boolean));
    const foreign = refs.filter((a) =>
      a.attachmentId ? !ids.has(a.attachmentId) : !keys.has(a.storageKey as string),
    );
    if (foreign.length) {
      throw new BadRequestException({
        code: 'PROOF_ATTACHMENT_NOT_ON_TASK',
        message: 'Proof files must be uploaded to this task.',
        attachmentIds: foreign.map((a) => a.attachmentId || null),
      });
    }
  }

  /** task.proof.approved / task.proof.rejected for the submitter and assignees. */
  private async recordProofReviewed(
    task: any,
    actorId: string,
    decision: 'APPROVE' | 'REQUEST_CHANGES' | 'REJECT',
    note: string | null,
    submittedById: string | null | undefined,
  ) {
    await this.outboxService
      ?.recordEvent({
        eventType: decision === 'APPROVE' ? 'task.proof.approved' : 'task.proof.rejected',
        workspaceId: task.workspaceId,
        actorId,
        resourceType: 'task',
        resourceId: task.id,
        data: {
          taskId: task.id,
          taskKey: task.taskKey || '',
          taskTitle: task.title || '',
          projectId: task.projectId || null,
          departmentId: task.departmentId || null,
          submittedById: submittedById || null,
          decision,
          reviewNote: (note || '').slice(0, 200),
        },
      })
      ?.catch?.(() => null);
  }

  async reviewCompletionProof(
    userId: string,
    taskId: string,
    dto: { decision: 'APPROVE' | 'REQUEST_CHANGES' | 'REJECT'; comment?: string; rejectionReason?: string },
  ) {
    const { task, isDev } = await this.loadTaskGraph(taskId);
    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.TASK_APPROVE },
    );

    if (dto.decision !== 'APPROVE' && !dto.rejectionReason?.trim() && !dto.comment?.trim()) {
      throw new BadRequestException({
        code: 'PROOF_REJECTION_REASON_REQUIRED',
        message: 'A clear reason is required when rejecting or requesting changes to completion proof.',
      });
    }

    const assertIndependentProofReviewer = async (submittedById: string | null | undefined) => {
      if (!submittedById || submittedById !== userId) return;
      let isWorkspaceOwner = false;
      if (isDev) {
        isWorkspaceOwner = this.devStore?.workspaces.get(task.workspaceId)?.ownerId === userId;
      } else if (typeof this.prisma?.workspace?.findUnique === 'function') {
        const ws = await this.prisma.workspace.findUnique({
          where: { id: task.workspaceId },
          select: { ownerId: true },
        });
        isWorkspaceOwner = ws?.ownerId === userId;
      }
      if (!isWorkspaceOwner) {
        throw new ForbiddenException({
          code: 'PROOF_SELF_REVIEW',
          message: 'You cannot review your own completion proof.',
        });
      }
    };

    const nextStatus =
      dto.decision === 'APPROVE'
        ? 'APPROVED'
        : dto.decision === 'REJECT'
          ? 'REJECTED'
          : 'CHANGES_REQUESTED';
    const now = new Date();
    const note = dto.rejectionReason?.trim() || dto.comment?.trim() || null;

    if (isDev) {
      const proofs = this.devStore!.taskCompletionProofs.get(taskId) || [];
      const target = proofs[0];
      if (!target) {
        throw new NotFoundException({ code: 'PROOF_NOT_FOUND', message: 'No submitted proof found on task.' });
      }
      await assertIndependentProofReviewer(target.submittedById);
      target.status = nextStatus;
      target.reviewedById = userId;
      target.reviewedAt = now;
      target.reviewComment = dto.comment?.trim() || null;
      target.rejectionReason = dto.decision === 'APPROVE' ? null : note;

      const raw = this.devStore!.tasks.get(taskId);
      raw.completionProofStatus = nextStatus;
      raw.completionProofReviewedById = userId;
      raw.completionProofReviewedAt = now;
      raw.completionProofReviewComment = note;
      raw.version = (raw.version || 1) + 1;

      await this.outboxService?.recordEvent({
        eventType: 'task.updated',
        workspaceId: task.workspaceId,
        actorId: userId,
        resourceType: 'task',
        resourceId: taskId,
        resourceVersion: raw.version,
        // The explicit proof event below carries the notification.
        data: { taskId, proofStatus: nextStatus, suppressNotification: true },
      });
      await this.recordProofReviewed(task, userId, dto.decision, note, target.submittedById);
      return target;
    }

    const latest = await (this.prisma as any).taskCompletionProof.findFirst({
      where: { taskId },
      orderBy: { version: 'desc' },
    });
    if (!latest) {
      throw new NotFoundException({ code: 'PROOF_NOT_FOUND', message: 'No submitted proof found on task.' });
    }
    await assertIndependentProofReviewer(latest.submittedById);

    const updated = await (this.prisma as any).taskCompletionProof.update({
      where: { id: latest.id },
      data: {
        status: nextStatus,
        reviewedById: userId,
        reviewedAt: now,
        reviewComment: dto.comment?.trim() || null,
        rejectionReason: dto.decision === 'APPROVE' ? null : note,
      },
    });

    const updatedTask = await this.prisma.task.update({
      where: { id: taskId },
      data: {
        completionProofStatus: nextStatus,
        completionProofReviewedById: userId,
        completionProofReviewedAt: now,
        completionProofReviewComment: note,
        version: { increment: 1 },
      },
    });

    await this.prisma.taskActivity.create({
      data: {
        workspaceId: task.workspaceId,
        taskId,
        actorId: userId,
        activityType: dto.decision === 'APPROVE' ? 'task.proof.approved' : 'task.proof.rejected',
        changedField: 'completionProofStatus',
        previousValue: latest.status,
        newValue: nextStatus,
      },
    });

    await this.outboxService?.recordEvent({
      eventType: 'task.updated',
      workspaceId: task.workspaceId,
      actorId: userId,
      resourceType: 'task',
      resourceId: taskId,
      resourceVersion: updatedTask.version,
      data: { taskId, proofStatus: nextStatus, suppressNotification: true },
    });
    await this.recordProofReviewed(task, userId, dto.decision, note, latest.submittedById);

    return {
      ...updated,
      attachments: this.parseJsonSafe<any[]>(updated.attachmentsJson, []),
    };
  }

  /**
   * Verifies a point-in-time on-site GPS reading on employee task completion.
   * Never collects continuous or background tracking data.
   */
  async verifyTaskLocation(
    userId: string,
    taskId: string,
    dto: {
      latitude?: number;
      longitude?: number;
      accuracyMeters?: number;
      capturedAt?: string;
      permissionDenied?: boolean;
      failureReason?: string;
      deviceHint?: string;
      deviceSource?: string;
      phase?: 'CHECK_IN' | 'CHECK_OUT' | 'CHECKPOINT';
      checkpointId?: string;
      isMocked?: boolean;
      queuedOffline?: boolean;
      clientEventId?: string;
    },
  ) {
    const { task, isDev } = await this.loadTaskGraph(taskId);
    if (!isDev && this.location) {
      return this.location.submitReading(userId, taskId, dto.phase, dto, dto.checkpointId);
    }
    // Offline development store only: same decision rules, no locking or assignment checks.
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, {
      workspaceId: task.workspaceId,
    });

    const policy = readPolicy(task.locationVerificationConfig, task.requiresLocationVerification);
    const site = policy.site;
    const targetLat = site ? site.latitude : NaN;
    const targetLon = site ? site.longitude : NaN;
    const allowedRadius = site?.radiusMeters ?? 100;
    const now = new Date();
    const capturedAt = dto.capturedAt ? new Date(dto.capturedAt) : null;
    const decision = decideReading(dto, site, policy, now);
    const status = decision.status;
    const distanceMeters = decision.distanceMeters;
    const message = decision.message;
    const readingAgeSeconds = decision.readingAgeSeconds;

    const recordData = {
      workspaceId: task.workspaceId,
      taskId,
      userId,
      status,
      targetLatitude: Number.isNaN(targetLat) ? null : targetLat,
      targetLongitude: Number.isNaN(targetLon) ? null : targetLon,
      allowedRadiusMeters: allowedRadius,
      capturedLatitude: dto.latitude ?? null,
      capturedLongitude: dto.longitude ?? null,
      accuracyMeters: dto.accuracyMeters ?? null,
      distanceMeters,
      capturedAt,
      readingAgeSeconds,
      exceptionReason: dto.failureReason || null,
      deviceHint: dto.deviceHint || null,
    };

    if (isDev) {
      const record = {
        id: this.devStore!.nextId('tloc'),
        ...recordData,
        createdAt: now,
        updatedAt: now,
      };
      const prev = this.devStore!.taskLocationVerifications.get(taskId) || [];
      this.devStore!.taskLocationVerifications.set(taskId, [record, ...prev]);

      const raw = this.devStore!.tasks.get(taskId);
      raw.locationVerificationStatus = status;
      raw.version = (raw.version || 1) + 1;

      await this.outboxService?.recordEvent({
        eventType: 'task.updated',
        workspaceId: task.workspaceId,
        actorId: userId,
        resourceType: 'task',
        resourceId: taskId,
        resourceVersion: raw.version,
        data: { taskId, locationVerificationStatus: status, distanceMeters },
      });

      return { ...record, message };
    }

    const record = await (this.prisma as any).taskLocationVerification.create({
      data: recordData,
    });

    const updatedTask = await this.prisma.task.update({
      where: { id: taskId },
      data: { locationVerificationStatus: status, version: { increment: 1 } },
    });

    await this.prisma.taskActivity
      .create({
        data: {
          workspaceId: task.workspaceId,
          taskId,
          actorId: userId,
          activityType: `task.location.${status.toLowerCase()}`,
          changedField: 'locationVerificationStatus',
          newValue: status,
          metadata: JSON.stringify({ distanceMeters, allowedRadius }),
        },
      })
      .catch(() => null);

    await this.outboxService?.recordEvent({
      eventType: 'task.updated',
      workspaceId: task.workspaceId,
      actorId: userId,
      resourceType: 'task',
      resourceId: taskId,
      resourceVersion: updatedTask.version,
      data: { taskId, locationVerificationStatus: status, distanceMeters },
    });

    return { ...record, message };
  }

  /**
   * Requests a supervisor exception for genuine GPS or connectivity difficulties without fake location spoofing.
   */
  async requestLocationException(
    userId: string,
    taskId: string,
    reason: string,
    extra: { phase?: 'CHECK_IN' | 'CHECK_OUT' | 'CHECKPOINT'; checkpointId?: string } = {},
  ) {
    if (!reason?.trim()) {
      throw new BadRequestException({
        code: 'EXCEPTION_REASON_REQUIRED',
        message: 'Provide a clear explanation for requesting a location verification exception.',
      });
    }
    const { task, isDev } = await this.loadTaskGraph(taskId);
    if (!isDev && this.location) {
      return this.location.requestException(userId, taskId, { reason, ...extra });
    }
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, {
      workspaceId: task.workspaceId,
    });

    const config = this.parseJsonSafe<Record<string, any>>(task.locationVerificationConfig, {});
    const now = new Date();

    if (isDev) {
      const record = {
        id: this.devStore!.nextId('tloc'),
        workspaceId: task.workspaceId,
        taskId,
        userId,
        status: 'EXCEPTION_REQUESTED',
        targetLatitude: config.latitude ?? null,
        targetLongitude: config.longitude ?? null,
        allowedRadiusMeters: config.radiusMeters ?? 100,
        exceptionReason: reason.trim(),
        createdAt: now,
        updatedAt: now,
      };
      const prev = this.devStore!.taskLocationVerifications.get(taskId) || [];
      this.devStore!.taskLocationVerifications.set(taskId, [record, ...prev]);
      const raw = this.devStore!.tasks.get(taskId);
      raw.locationVerificationStatus = 'EXCEPTION_REQUESTED';
      raw.version = (raw.version || 1) + 1;
      return record;
    }

    const record = await (this.prisma as any).taskLocationVerification.create({
      data: {
        workspaceId: task.workspaceId,
        taskId,
        userId,
        status: 'EXCEPTION_REQUESTED',
        targetLatitude: config.latitude ?? null,
        targetLongitude: config.longitude ?? null,
        allowedRadiusMeters: config.radiusMeters ?? 100,
        exceptionReason: reason.trim(),
      },
    });
    await this.prisma.task.update({
      where: { id: taskId },
      data: { locationVerificationStatus: 'EXCEPTION_REQUESTED', version: { increment: 1 } },
    });
    return record;
  }

  /**
   * Approves or rejects an employee's on-site location exception request (authorized leads/approvers only).
   */
  async reviewLocationException(
    userId: string,
    taskId: string,
    dto: { decision: 'APPROVE' | 'REJECT'; note?: string; verificationId?: string },
  ) {
    const { task, isDev } = await this.loadTaskGraph(taskId);
    if (!isDev && this.location) {
      return this.location.reviewException(userId, taskId, dto);
    }
    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
      { permission: PermissionKey.TASK_APPROVE },
    );

    const nextStatus = dto.decision === 'APPROVE' ? 'EXCEPTION_APPROVED' : 'EXCEPTION_REJECTED';
    const now = new Date();

    if (isDev) {
      const prev = this.devStore!.taskLocationVerifications.get(taskId) || [];
      const req = prev.find((r) => r.status === 'EXCEPTION_REQUESTED');
      if (!req) {
        throw new NotFoundException({ code: 'LOCATION_EXCEPTION_NOT_FOUND', message: 'No pending location exception found.' });
      }
      if (req.userId === userId) {
        throw new ForbiddenException({ code: 'LOCATION_SELF_REVIEW', message: 'You cannot decide your own location exception.' });
      }
      req.status = nextStatus;
      req.exceptionReviewedById = userId;
      req.exceptionReviewedAt = now;
      req.exceptionReviewNote = dto.note?.trim() || null;

      const raw = this.devStore!.tasks.get(taskId);
      raw.locationVerificationStatus = nextStatus;
      raw.version = (raw.version || 1) + 1;
      return req;
    }

    const latest = await (this.prisma as any).taskLocationVerification.findFirst({
      where: { taskId, status: 'EXCEPTION_REQUESTED' },
      orderBy: { createdAt: 'desc' },
    });
    if (!latest) {
      throw new NotFoundException({ code: 'LOCATION_EXCEPTION_NOT_FOUND', message: 'No pending location exception found.' });
    }
    if (latest.userId === userId) {
      throw new ForbiddenException({ code: 'LOCATION_SELF_REVIEW', message: 'You cannot decide your own location exception.' });
    }

    const updated = await (this.prisma as any).taskLocationVerification.update({
      where: { id: latest.id },
      data: {
        status: nextStatus,
        exceptionReviewedById: userId,
        exceptionReviewedAt: now,
        exceptionReviewNote: dto.note?.trim() || null,
      },
    });
    await this.prisma.task.update({
      where: { id: taskId },
      data: { locationVerificationStatus: nextStatus, version: { increment: 1 } },
    });
    return updated;
  }

  async listLocationVerifications(userId: string, taskId: string) {
    const { task, isDev } = await this.loadTaskGraph(taskId);
    if (!isDev && this.location) {
      return this.location.listHistory(userId, taskId);
    }
    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz, projectAccess: this.projectAccess, devStore: this.devStore },
      userId,
      task,
    );
    if (isDev) {
      return this.devStore!.taskLocationVerifications.get(taskId) || [];
    }
    return (this.prisma as any).taskLocationVerification.findMany({
      where: { taskId },
      include: {
        user: { select: { id: true, displayName: true, avatarUrl: true } },
        exceptionReviewer: { select: { id: true, displayName: true, avatarUrl: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }
}
