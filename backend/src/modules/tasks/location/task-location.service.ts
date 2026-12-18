import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
  UnprocessableEntityException,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { OutboxService } from '../../events/services/outbox.service';
import { AuditService } from '../../audit/audit.service';
import { TasksService } from '../services/tasks.service';
import { assertTaskReadable } from '../services/task-read-policy.helper';
import {
  EMPTY_POLICY,
  LOCATION_BOUNDS,
  LocationPhase,
  LocationPolicy,
  LocationPolicyError,
  LocationProgress,
  computeProgress,
  decideReading,
  haversineMeters,
  isEnforced,
  isSuccess,
  isValidLatitude,
  isValidLongitude,
  readPolicy,
  requiresCompletion,
  requiresStart,
  targetFor,
  validatePolicyInput,
} from './location-policy';

export const SAVED_LOCATION_KINDS = [
  'HEAD_OFFICE',
  'OFFICE',
  'BRANCH',
  'WAREHOUSE',
  'CLIENT_SITE',
  'PROJECT_SITE',
  'CONSTRUCTION_SITE',
  'SERVICE_LOCATION',
  'RETAIL_OUTLET',
  'REMOTE_AUTHORIZED',
  'OTHER',
] as const;
export const RETENTION_BOUNDS = { min: 7, max: 3650, default: 365 } as const;

export interface LocationReadingBody {
  latitude?: number;
  longitude?: number;
  accuracyMeters?: number;
  capturedAt?: string;
  deviceSource?: string;
  permissionDenied?: boolean;
  failureReason?: string;
  isMocked?: boolean;
  queuedOffline?: boolean;
  clientEventId?: string;
  deviceHint?: string;
}

/** Statuses after which the same phase may not be attempted again by the same person. */
const CLOSED_TASK_CATEGORIES = ['DONE', 'CANCELLED'];

/**
 * Server-authoritative location rules for tasks.
 *
 * Every write takes a per-(task, person) Postgres advisory lock, so two taps or
 * two devices cannot both check in. Client coordinates are treated as evidence:
 * the decision uses the server clock, the accuracy circle and the configured
 * thresholds, and OS mock flags or replays only ever make a result stricter.
 */
@Injectable()
export class TaskLocationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TaskLocationService.name);
  private retentionTimer: NodeJS.Timeout | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly audit?: AuditService,
    @Optional() @Inject(forwardRef(() => TasksService)) private readonly tasks?: TasksService,
  ) {}

  onModuleInit() {
    if (process.env.NODE_ENV === 'test') return;
    // Daily retention sweep; also runnable on demand by an administrator.
    this.retentionTimer = setInterval(
      () =>
        void this.purgeExpired().catch((e) =>
          this.logger.warn(`Location retention sweep failed: ${e?.message}`),
        ),
      24 * 3600_000,
    );
    this.retentionTimer.unref?.();
  }

  onModuleDestroy() {
    if (this.retentionTimer) clearInterval(this.retentionTimer);
  }

  // ------------------------------------------------------------ task config

  /**
   * Validates and normalises a task's location settings before it is saved.
   * Saved-location references are resolved here and their coordinates copied,
   * so the task keeps its own snapshot.
   */
  async normalizeForWrite(
    workspaceId: string,
    requires: boolean | null | undefined,
    rawConfig: unknown,
  ): Promise<{
    requiresLocationVerification: boolean;
    locationVerificationConfig: LocationPolicy | null;
  }> {
    const cfg = typeof rawConfig === 'string' ? safeJson(rawConfig) : rawConfig;
    if (cfg && typeof cfg === 'object') {
      const c = cfg as Json;
      if (c.version === 2) {
        const site = asJson(c.site);
        if (site?.savedLocationId) c.site = await this.resolveSaved(workspaceId, site);
        if (Array.isArray(c.checkpoints)) {
          c.checkpoints = await Promise.all(
            c.checkpoints.map((cp: unknown) => {
              const o = asJson(cp);
              return o?.savedLocationId ? this.resolveSaved(workspaceId, o) : cp;
            }),
          );
        }
      } else if (c.savedLocationId) {
        Object.assign(c, await this.resolveSaved(workspaceId, c));
      }
    }
    let policy: LocationPolicy;
    try {
      policy = validatePolicyInput(cfg, requires);
    } catch (e) {
      if (e instanceof LocationPolicyError)
        throw new BadRequestException({ code: e.code, message: e.message });
      throw e;
    }
    if (policy.mode === 'NONE')
      return { requiresLocationVerification: false, locationVerificationConfig: null };
    return { requiresLocationVerification: isEnforced(policy), locationVerificationConfig: policy };
  }

  private async resolveSaved(workspaceId: string, ref: Json): Promise<Json> {
    const saved = await this.prisma.workspaceLocation.findFirst({
      where: { id: String(ref.savedLocationId), workspaceId },
    });
    if (!saved)
      throw new BadRequestException({
        code: 'SAVED_LOCATION_NOT_FOUND',
        message: 'The saved location was not found in this workspace.',
      });
    if (saved.archivedAt)
      throw new BadRequestException({
        code: 'SAVED_LOCATION_ARCHIVED',
        message: `"${saved.name}" is archived and cannot be assigned to tasks.`,
      });
    return {
      ...ref,
      savedLocationId: saved.id,
      name: ref.name || saved.name,
      address: saved.address,
      latitude: saved.latitude,
      longitude: saved.longitude,
      radiusMeters: ref.radiusMeters ?? saved.defaultRadiusMeters,
    };
  }

  policyOf(task: {
    locationVerificationConfig?: unknown;
    requiresLocationVerification?: boolean | null;
  }): LocationPolicy {
    return readPolicy(task.locationVerificationConfig, task.requiresLocationVerification);
  }

  // ------------------------------------------------------------ gates

  /**
   * Called before a status change on every server path (task update, bulk
   * update, automation). Moving a check-in-required task out of NOT_STARTED
   * into ACTIVE needs a successful check-in by an assignee (or an approved
   * exception).
   */
  async assertStartGate(
    task: {
      id: string;
      locationVerificationConfig?: unknown;
      requiresLocationVerification?: boolean | null;
      status?: { category?: string } | null;
    },
    nextCategory: string,
  ) {
    if (nextCategory !== 'ACTIVE' || task.status?.category !== 'NOT_STARTED') return;
    const policy = this.policyOf(task);
    if (!requiresStart(policy)) return;
    const progress = await this.progressFor(task.id, policy);
    if (!progress.startSatisfied) {
      throw new UnprocessableEntityException({
        code: 'LOCATION_CHECK_IN_REQUIRED',
        message: `Check in at ${policy.site?.name || 'the task location'} before starting this task.`,
        nextAction: 'CHECK_IN',
      });
    }
  }

  async progressFor(taskId: string, policy: LocationPolicy): Promise<LocationProgress> {
    const records = await this.prisma.taskLocationVerification.findMany({
      where: { taskId },
      select: { status: true, phase: true, checkpointId: true, userId: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
      take: 1000,
    });
    return computeProgress(policy, records);
  }

  // ------------------------------------------------------------ verification

  /**
   * One location reading for one phase. Returns the stored record plus the
   * server's message; never throws for an ordinary failed reading (that is
   * recorded so the person can retry or request an exception).
   */
  async submitReading(
    userId: string,
    taskId: string,
    phase: LocationPhase | undefined,
    body: LocationReadingBody,
    checkpointId?: string,
  ) {
    const task = await this.loadTask(taskId);
    await this.assertActor(userId, task);
    const policy = this.policyOf(task);
    if (policy.mode === 'NONE') {
      throw new BadRequestException({
        code: 'LOCATION_NOT_CONFIGURED',
        message: 'This task has no location rules.',
      });
    }
    if (CLOSED_TASK_CATEGORIES.includes(task.status?.category)) {
      throw new ConflictException({
        code: 'TASK_CLOSED',
        message: 'Location cannot be recorded on a completed or cancelled task.',
      });
    }
    const source =
      body.deviceSource === 'BROWSER' || body.deviceSource === 'WEB'
        ? 'BROWSER'
        : body.deviceSource === 'MOBILE'
          ? 'MOBILE'
          : null;
    if (
      policy.requireMobileDevice &&
      source !== 'MOBILE' &&
      !body.permissionDenied &&
      body.latitude !== undefined
    ) {
      throw new UnprocessableEntityException({
        code: 'LOCATION_MOBILE_DEVICE_REQUIRED',
        message:
          'This task must be verified from the mobile app. Open the task on your phone to continue.',
      });
    }
    if (body.clientEventId !== undefined && !/^[A-Za-z0-9_-]{8,80}$/.test(body.clientEventId)) {
      throw new BadRequestException({
        code: 'CLIENT_EVENT_ID_INVALID',
        message: 'clientEventId must be 8–80 letters, digits, "-" or "_".',
      });
    }

    return this.prisma
      .$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`tloc:${taskId}:${userId}`}))`;

        if (body.clientEventId) {
          const existing = await tx.taskLocationVerification.findFirst({
            where: { taskId, userId, clientEventId: body.clientEventId },
          });
          if (existing)
            return {
              ...this.present(existing, userId, true),
              message: 'Already recorded.',
              idempotentReplay: true as const,
            };
        }

        const mine = await tx.taskLocationVerification.findMany({
          where: { taskId, userId },
          select: {
            status: true,
            phase: true,
            checkpointId: true,
            userId: true,
            createdAt: true,
            capturedAt: true,
            capturedLatitude: true,
            capturedLongitude: true,
          },
          orderBy: { createdAt: 'asc' },
        });
        const myProgress = computeProgress(policy, mine);
        const resolvedPhase: LocationPhase =
          phase ??
          (requiresStart(policy) && !myProgress.checkedInUserIds.includes(userId)
            ? 'CHECK_IN'
            : 'CHECK_OUT');

        if (resolvedPhase === 'CHECKPOINT') {
          if (!checkpointId || !policy.checkpoints.some((c) => c.id === checkpointId)) {
            throw new NotFoundException({
              code: 'LOCATION_CHECKPOINT_NOT_FOUND',
              message: 'That checkpoint is not part of this task.',
            });
          }
          if (myProgress.checkpointsDone.includes(checkpointId)) {
            throw new ConflictException({
              code: 'LOCATION_CHECKPOINT_ALREADY_VERIFIED',
              message: 'This checkpoint is already verified.',
            });
          }
        }
        const checkedIn = myProgress.checkedInUserIds.includes(userId);
        if (resolvedPhase === 'CHECK_IN' && checkedIn) {
          throw new ConflictException({
            code: 'LOCATION_ALREADY_CHECKED_IN',
            message: 'You are already checked in to this task.',
          });
        }
        if (resolvedPhase !== 'CHECK_IN' && requiresStart(policy) && !checkedIn) {
          throw new ConflictException({
            code: 'LOCATION_CHECK_IN_FIRST',
            message: 'Check in at the task location first.',
          });
        }
        if (
          resolvedPhase === 'CHECK_OUT' &&
          mine.some((r) => (r.phase || 'CHECK_OUT') === 'CHECK_OUT' && isSuccess(r.status))
        ) {
          throw new ConflictException({
            code: 'LOCATION_ALREADY_CHECKED_OUT',
            message: 'You have already checked out of this task.',
          });
        }

        const target = targetFor(policy, resolvedPhase, checkpointId);
        const now = new Date();
        const decision = decideReading(body, target, policy, now);

        // Replay: the exact same capture (time + coordinates) sent again under a new event id.
        if (body.capturedAt && isValidLatitude(body.latitude) && isValidLongitude(body.longitude)) {
          const t = new Date(body.capturedAt).getTime();
          const replay = mine.some(
            (r) =>
              r.capturedAt?.getTime() === t &&
              r.capturedLatitude !== null &&
              r.capturedLongitude !== null &&
              // Doubles do not always round-trip exactly; 1e-9° is ~0.1 mm.
              Math.abs(r.capturedLatitude - (body.latitude as number)) < 1e-9 &&
              Math.abs(r.capturedLongitude - (body.longitude as number)) < 1e-9,
          );
          if (replay) {
            throw new ConflictException({
              code: 'LOCATION_READING_REPLAYED',
              message: 'This exact reading was already submitted. Take a new reading.',
            });
          }
        }

        const record = await tx.taskLocationVerification.create({
          data: {
            workspaceId: task.workspaceId,
            taskId,
            userId,
            phase: resolvedPhase,
            checkpointId: resolvedPhase === 'CHECKPOINT' ? checkpointId : null,
            status: decision.status,
            targetLatitude: target?.latitude ?? null,
            targetLongitude: target?.longitude ?? null,
            allowedRadiusMeters: target?.radiusMeters ?? null,
            capturedLatitude: isValidLatitude(body.latitude) ? body.latitude : null,
            capturedLongitude: isValidLongitude(body.longitude) ? body.longitude : null,
            accuracyMeters: typeof body.accuracyMeters === 'number' ? body.accuracyMeters : null,
            distanceMeters: decision.distanceMeters,
            marginMeters: decision.marginMeters,
            capturedAt:
              body.capturedAt && !Number.isNaN(new Date(body.capturedAt).getTime())
                ? new Date(body.capturedAt)
                : null,
            readingAgeSeconds: decision.readingAgeSeconds,
            exceptionReason:
              decision.status === 'FAILED' ? body.failureReason?.slice(0, 500) || null : null,
            deviceSource: source,
            deviceHint: body.deviceHint?.slice(0, 200) || null,
            clientEventId: body.clientEventId || null,
            riskFlags: decision.riskFlags.length ? JSON.stringify(decision.riskFlags) : null,
            isMocked: body.isMocked === true,
            queuedOffline: body.queuedOffline === true,
          },
        });

        const allRecords = await tx.taskLocationVerification.findMany({
          where: { taskId },
          select: { status: true, phase: true, checkpointId: true, userId: true, createdAt: true },
        });
        const taskStatus = this.taskLevelStatus(policy, computeProgress(policy, allRecords));
        const updated = await tx.task.update({
          where: { id: taskId },
          data: { locationVerificationStatus: taskStatus, version: { increment: 1 } },
          select: { version: true },
        });
        await tx.taskActivity.create({
          data: {
            workspaceId: task.workspaceId,
            taskId,
            actorId: userId,
            activityType: `task.location.${resolvedPhase.toLowerCase()}.${decision.status.toLowerCase()}`,
            changedField: 'locationVerificationStatus',
            newValue: decision.status,
            // Coordinates are deliberately not copied into the activity feed.
            metadata: JSON.stringify({
              phase: resolvedPhase,
              checkpointId: checkpointId ?? null,
              distanceMeters: decision.distanceMeters,
              radiusMeters: target?.radiusMeters ?? null,
              riskFlags: decision.riskFlags,
            }),
          },
        });
        return { record, version: updated.version, decision, resolvedPhase };
      })
      .then(async (res) => {
        if ('idempotentReplay' in res) return res;
        await this.outbox?.recordEvent({
          eventType: 'task.updated',
          workspaceId: task.workspaceId,
          actorId: userId,
          resourceType: 'task',
          resourceId: taskId,
          resourceVersion: res.version,
          data: {
            taskId,
            locationEvent: {
              phase: res.resolvedPhase,
              status: res.decision.status,
              checkpointId: checkpointId ?? null,
            },
          },
        });
        return { ...this.present(res.record, userId, true), message: res.decision.message };
      });
  }

  /** The single task-level status shown in lists (kept for older clients). */
  private taskLevelStatus(policy: LocationPolicy, p: LocationProgress): string {
    if (!isEnforced(policy)) return 'NOT_REQUIRED';
    if (p.pendingException) return 'EXCEPTION_REQUESTED';
    if (p.startSatisfied && p.completionSatisfied) return 'VERIFIED';
    return p.latestStatus && !isSuccess(p.latestStatus) ? p.latestStatus : 'PENDING';
  }

  // ------------------------------------------------------------ exceptions

  async requestException(
    userId: string,
    taskId: string,
    body: { reason: string; phase?: LocationPhase; checkpointId?: string },
  ) {
    const reason = body.reason?.trim();
    if (!reason)
      throw new BadRequestException({
        code: 'EXCEPTION_REASON_REQUIRED',
        message: 'Explain why the location cannot be verified.',
      });
    const task = await this.loadTask(taskId);
    await this.assertActor(userId, task);
    const policy = this.policyOf(task);
    if (!isEnforced(policy))
      throw new BadRequestException({
        code: 'LOCATION_NOT_REQUIRED',
        message: 'This task does not require location verification.',
      });
    const phase: LocationPhase =
      body.phase ??
      (requiresStart(policy) &&
      !(await this.progressFor(taskId, policy)).checkedInUserIds.includes(userId)
        ? 'CHECK_IN'
        : 'CHECK_OUT');
    if (phase === 'CHECKPOINT' && !policy.checkpoints.some((c) => c.id === body.checkpointId)) {
      throw new NotFoundException({
        code: 'LOCATION_CHECKPOINT_NOT_FOUND',
        message: 'That checkpoint is not part of this task.',
      });
    }
    const target = targetFor(policy, phase, body.checkpointId);
    const record = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`tloc:${taskId}:${userId}`}))`;
      const open = await tx.taskLocationVerification.findFirst({
        where: { taskId, userId, status: 'EXCEPTION_REQUESTED', phase },
      });
      if (open)
        throw new ConflictException({
          code: 'LOCATION_EXCEPTION_PENDING',
          message: 'An exception for this step is already waiting for a decision.',
        });
      const created = await tx.taskLocationVerification.create({
        data: {
          workspaceId: task.workspaceId,
          taskId,
          userId,
          phase,
          checkpointId: phase === 'CHECKPOINT' ? body.checkpointId : null,
          status: 'EXCEPTION_REQUESTED',
          targetLatitude: target?.latitude ?? null,
          targetLongitude: target?.longitude ?? null,
          allowedRadiusMeters: target?.radiusMeters ?? null,
          exceptionReason: reason.slice(0, 1500),
        },
      });
      await tx.task.update({
        where: { id: taskId },
        data: { locationVerificationStatus: 'EXCEPTION_REQUESTED', version: { increment: 1 } },
      });
      await tx.taskActivity.create({
        data: {
          workspaceId: task.workspaceId,
          taskId,
          actorId: userId,
          activityType: 'task.location.exception_requested',
          changedField: 'locationVerificationStatus',
          newValue: 'EXCEPTION_REQUESTED',
          metadata: JSON.stringify({ phase }),
        },
      });
      return created;
    });
    return this.present(record, userId, true);
  }

  /**
   * Approve or reject a pending exception (task.approve). Reviewers cannot
   * decide their own request. A specific request can be named; otherwise the
   * oldest pending one is decided.
   */
  async reviewException(
    userId: string,
    taskId: string,
    body: { decision: 'APPROVE' | 'REJECT'; note?: string; verificationId?: string },
  ) {
    const task = await this.loadTask(taskId);
    await this.assertCanRead(userId, task);
    await assertTaskReadable(
      { prisma: this.prisma, authz: this.authz },
      userId,
      task,
      { permission: PermissionKey.TASK_APPROVE },
    );
    const next = body.decision === 'APPROVE' ? 'EXCEPTION_APPROVED' : 'EXCEPTION_REJECTED';
    const result = await this.prisma.$transaction(async (tx) => {
      const pending = await tx.taskLocationVerification.findFirst({
        where: {
          taskId,
          status: { in: ['EXCEPTION_REQUESTED', 'PENDING_REVIEW'] },
          ...(body.verificationId ? { id: body.verificationId } : {}),
        },
        orderBy: { createdAt: 'asc' },
      });
      if (!pending)
        throw new NotFoundException({
          code: 'LOCATION_EXCEPTION_NOT_FOUND',
          message: 'No pending location exception found.',
        });
      if (pending.userId === userId)
        throw new ForbiddenException({
          code: 'LOCATION_SELF_REVIEW',
          message: 'You cannot decide your own location exception.',
        });
      // Compare-and-set so two reviewers cannot both decide.
      const changed = await tx.taskLocationVerification.updateMany({
        where: { id: pending.id, status: pending.status },
        data: {
          status: next,
          exceptionReviewedById: userId,
          exceptionReviewedAt: new Date(),
          exceptionReviewNote: body.note?.trim().slice(0, 1500) || null,
        },
      });
      if (changed.count !== 1)
        throw new ConflictException({
          code: 'LOCATION_EXCEPTION_ALREADY_DECIDED',
          message: 'Someone already decided this exception.',
        });
      const all = await tx.taskLocationVerification.findMany({
        where: { taskId },
        select: { status: true, phase: true, checkpointId: true, userId: true, createdAt: true },
      });
      const policy = this.policyOf(task);
      await tx.task.update({
        where: { id: taskId },
        data: {
          locationVerificationStatus: this.taskLevelStatus(policy, computeProgress(policy, all)),
          version: { increment: 1 },
        },
      });
      await tx.taskActivity.create({
        data: {
          workspaceId: task.workspaceId,
          taskId,
          actorId: userId,
          activityType: `task.location.${next.toLowerCase()}`,
          changedField: 'locationVerificationStatus',
          previousValue: pending.status,
          newValue: next,
          metadata: JSON.stringify({ phase: pending.phase, subjectUserId: pending.userId }),
        },
      });
      return tx.taskLocationVerification.findUniqueOrThrow({ where: { id: pending.id } });
    });
    await this.audit?.logEvent({
      userId,
      workspaceId: task.workspaceId,
      action: `task.location.${next.toLowerCase()}`,
      resourceType: 'task',
      resourceId: taskId,
      metadata: { verificationId: result.id },
    });
    return this.present(result, userId, true);
  }

  // ------------------------------------------------------------ reads

  /** Location rules, progress and the caller's own next step. */
  async getState(userId: string, taskId: string) {
    const task = await this.loadTask(taskId);
    await this.assertCanRead(userId, task);
    const policy = this.policyOf(task);
    const progress = await this.progressFor(taskId, policy);
    const mine = await this.prisma.taskLocationVerification.findMany({
      where: { taskId, userId },
      select: { status: true, phase: true, checkpointId: true, userId: true, createdAt: true },
    });
    const me = computeProgress(policy, mine);
    const isAssignee = task.assignments.some((a) => a.userId === userId);
    const canReview = await this.authz
      .can(userId, PermissionKey.TASK_APPROVE, { workspaceId: task.workspaceId })
      .catch(() => false);
    let nextAction: string | null = null;
    if (isEnforced(policy) && !CLOSED_TASK_CATEGORIES.includes(task.status?.category)) {
      if (me.pendingException) nextAction = 'AWAIT_EXCEPTION';
      else if (requiresStart(policy) && !me.checkedInUserIds.includes(userId))
        nextAction = 'CHECK_IN';
      else if (progress.checkpointsMissing.length) nextAction = 'VERIFY_CHECKPOINT';
      else if (requiresCompletion(policy) && !progress.checkedOut) nextAction = 'CHECK_OUT';
    }
    return {
      taskId,
      policy,
      progress: {
        ...progress,
        checkedInUserIds: undefined,
        checkedInCount: progress.checkedInUserIds.length,
      },
      me: {
        userId,
        checkedIn: me.checkedInUserIds.includes(userId),
        checkedOut: me.checkedOut,
        checkpointsDone: me.checkpointsDone,
        pendingException: me.pendingException,
        isAssignee,
        canVerify: isAssignee || task.assignments.length === 0,
        canReview,
        nextAction,
      },
      bounds: LOCATION_BOUNDS,
    };
  }

  /**
   * Verification history. Exact coordinates, accuracy and distance are shown
   * only to the person who captured them and to reviewers (task.approve);
   * everyone else who can see the task sees the outcome and time only.
   */
  async listHistory(userId: string, taskId: string) {
    const task = await this.loadTask(taskId);
    await this.assertCanRead(userId, task);
    const canReview = await this.authz
      .can(userId, PermissionKey.TASK_APPROVE, { workspaceId: task.workspaceId })
      .catch(() => false);
    const rows = await this.prisma.taskLocationVerification.findMany({
      where: { taskId },
      include: {
        user: { select: { id: true, displayName: true, avatarUrl: true } },
        exceptionReviewer: { select: { id: true, displayName: true, avatarUrl: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map((r) => this.present(r, userId, canReview));
  }

  private present<T extends { userId: string; riskFlags: string | null }>(
    r: T,
    viewerId: string,
    viewerIsReviewer: boolean,
  ) {
    const full = viewerIsReviewer || r.userId === viewerId;
    const riskFlags: unknown = r.riskFlags ? safeJson(r.riskFlags) : [];
    const base = {
      ...r,
      riskFlags: Array.isArray(riskFlags) ? riskFlags.map(String) : [],
      coordinatesRestricted: false,
    };
    if (full) return base;
    return {
      ...base,
      capturedLatitude: null,
      capturedLongitude: null,
      accuracyMeters: null,
      distanceMeters: null,
      marginMeters: null,
      deviceHint: null,
      exceptionReason: null,
      coordinatesRestricted: true,
    };
  }

  /**
   * Open tasks assigned to the caller whose site is within `radiusMeters` of
   * the given point. The point is used for this request only and not stored.
   */
  async nearby(
    userId: string,
    workspaceId: string,
    q: { latitude: number; longitude: number; radiusMeters?: number },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId });
    if (!isValidLatitude(q.latitude) || !isValidLongitude(q.longitude)) {
      throw new BadRequestException({
        code: 'LOCATION_COORDINATES_INVALID',
        message: 'latitude/longitude out of range.',
      });
    }
    const radius = Math.min(50_000, Math.max(100, Number(q.radiusMeters) || 5000));
    const tasks = await this.prisma.task.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        isArchived: false,
        locationVerificationConfig: { not: null },
        assignments: { some: { userId } },
        status: { category: { notIn: CLOSED_TASK_CATEGORIES } },
      },
      select: {
        id: true,
        title: true,
        taskKey: true,
        dueDate: true,
        priority: true,
        requiresLocationVerification: true,
        locationVerificationConfig: true,
        locationVerificationStatus: true,
        status: { select: { id: true, name: true, category: true, color: true } },
      },
      take: 500,
    });
    return tasks
      .map((t) => {
        const policy = this.policyOf(t);
        if (!policy.site) return null;
        const distanceMeters = haversineMeters(
          q.latitude,
          q.longitude,
          policy.site.latitude,
          policy.site.longitude,
        );
        return distanceMeters <= radius
          ? {
              id: t.id,
              title: t.title,
              taskKey: t.taskKey,
              dueDate: t.dueDate,
              priority: t.priority,
              status: t.status,
              locationMode: policy.mode,
              locationStatus: t.locationVerificationStatus,
              site: {
                name: policy.site.name,
                address: policy.site.address,
                latitude: policy.site.latitude,
                longitude: policy.site.longitude,
                radiusMeters: policy.site.radiusMeters,
              },
              distanceMeters: Math.round(distanceMeters),
            }
          : null;
      })
      .filter(<T>(x: T | null): x is T => x !== null)
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .slice(0, 100);
  }

  // ------------------------------------------------------------ saved locations

  async listSaved(userId: string, workspaceId: string, includeArchived = false) {
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId });
    if (includeArchived)
      await this.authz.assertPermission(userId, PermissionKey.SETTINGS_UPDATE, { workspaceId });
    return this.prisma.workspaceLocation.findMany({
      where: { workspaceId, ...(includeArchived ? {} : { archivedAt: null }) },
      orderBy: [{ archivedAt: 'asc' }, { name: 'asc' }],
      take: 1000,
    });
  }

  async createSaved(userId: string, workspaceId: string, dto: SavedLocationInput) {
    await this.authz.assertPermission(userId, PermissionKey.SETTINGS_UPDATE, { workspaceId });
    const data = this.validateSaved(dto, true) as Required<SavedLocationInput>;
    const created = await this.prisma.workspaceLocation.create({
      data: { ...data, workspaceId, createdById: userId, updatedById: userId },
    });
    await this.audit?.logEvent({
      userId,
      workspaceId,
      action: 'workspace_location.created',
      resourceType: 'workspace_location',
      resourceId: created.id,
      metadata: { name: created.name },
    });
    return created;
  }

  async updateSaved(
    userId: string,
    workspaceId: string,
    id: string,
    dto: SavedLocationInput & { expectedVersion?: number; archived?: boolean },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.SETTINGS_UPDATE, { workspaceId });
    const current = await this.prisma.workspaceLocation.findFirst({ where: { id, workspaceId } });
    if (!current)
      throw new NotFoundException({
        code: 'SAVED_LOCATION_NOT_FOUND',
        message: 'Saved location not found.',
      });
    const data: Prisma.WorkspaceLocationUncheckedUpdateManyInput = this.validateSaved(dto, false);
    if (dto.archived !== undefined)
      data.archivedAt = dto.archived ? (current.archivedAt ?? new Date()) : null;
    const changed = await this.prisma.workspaceLocation.updateMany({
      where: {
        id,
        workspaceId,
        ...(dto.expectedVersion !== undefined ? { version: dto.expectedVersion } : {}),
      },
      data: { ...data, updatedById: userId, version: { increment: 1 } },
    });
    if (changed.count !== 1)
      throw new ConflictException({
        code: 'SAVED_LOCATION_VERSION_CONFLICT',
        message: 'Someone else changed this location. Reload and try again.',
      });
    await this.audit?.logEvent({
      userId,
      workspaceId,
      action: dto.archived === true ? 'workspace_location.archived' : 'workspace_location.updated',
      resourceType: 'workspace_location',
      resourceId: id,
      metadata: { fields: Object.keys(data) },
    });
    return this.prisma.workspaceLocation.findUniqueOrThrow({ where: { id } });
  }

  private validateSaved(
    dto: SavedLocationInput,
    creating: boolean,
  ): Prisma.WorkspaceLocationUncheckedUpdateManyInput {
    const out: Prisma.WorkspaceLocationUncheckedUpdateManyInput = {};
    if (creating || dto.name !== undefined) {
      const name = dto.name?.trim();
      if (!name)
        throw new BadRequestException({
          code: 'SAVED_LOCATION_NAME_REQUIRED',
          message: 'Give the location a name.',
        });
      out.name = name.slice(0, 200);
    }
    if (creating || dto.kind !== undefined) {
      const kind = dto.kind ?? 'OTHER';
      if (!(SAVED_LOCATION_KINDS as readonly string[]).includes(kind))
        throw new BadRequestException({
          code: 'SAVED_LOCATION_KIND_INVALID',
          message: `kind must be one of ${SAVED_LOCATION_KINDS.join(', ')}.`,
        });
      out.kind = kind;
    }
    if (creating || dto.latitude !== undefined || dto.longitude !== undefined) {
      if (!isValidLatitude(dto.latitude) || !isValidLongitude(dto.longitude)) {
        throw new BadRequestException({
          code: 'LOCATION_COORDINATES_INVALID',
          message: 'Latitude must be between -90 and 90 and longitude between -180 and 180.',
        });
      }
      out.latitude = dto.latitude;
      out.longitude = dto.longitude;
    }
    if (creating || dto.defaultRadiusMeters !== undefined) {
      const r = Number(dto.defaultRadiusMeters ?? LOCATION_BOUNDS.radiusMeters.default);
      if (
        !Number.isFinite(r) ||
        r < LOCATION_BOUNDS.radiusMeters.min ||
        r > LOCATION_BOUNDS.radiusMeters.max
      ) {
        throw new BadRequestException({
          code: 'LOCATION_RADIUS_OUT_OF_RANGE',
          message: `Radius must be ${LOCATION_BOUNDS.radiusMeters.min}–${LOCATION_BOUNDS.radiusMeters.max} m.`,
        });
      }
      out.defaultRadiusMeters = r;
    }
    if (dto.address !== undefined) out.address = dto.address?.trim().slice(0, 500) || null;
    if (dto.notes !== undefined) out.notes = dto.notes?.trim().slice(0, 2000) || null;
    return out;
  }

  // ------------------------------------------------------------ retention

  async getSettings(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.SETTINGS_READ, { workspaceId });
    const s = await this.prisma.workspaceLocationSettings.findUnique({ where: { workspaceId } });
    return {
      workspaceId,
      retentionDays: s?.retentionDays ?? RETENTION_BOUNDS.default,
      bounds: RETENTION_BOUNDS,
    };
  }

  async updateSettings(userId: string, workspaceId: string, dto: { retentionDays: number }) {
    await this.authz.assertPermission(userId, PermissionKey.SETTINGS_SECURITY, { workspaceId });
    const days = Math.round(Number(dto.retentionDays));
    if (!Number.isFinite(days) || days < RETENTION_BOUNDS.min || days > RETENTION_BOUNDS.max) {
      throw new BadRequestException({
        code: 'LOCATION_RETENTION_OUT_OF_RANGE',
        message: `Retention must be ${RETENTION_BOUNDS.min}–${RETENTION_BOUNDS.max} days.`,
      });
    }
    const before = await this.prisma.workspaceLocationSettings.findUnique({
      where: { workspaceId },
    });
    await this.prisma.workspaceLocationSettings.upsert({
      where: { workspaceId },
      create: { workspaceId, retentionDays: days, updatedById: userId },
      update: { retentionDays: days, updatedById: userId },
    });
    await this.audit?.logEvent({
      userId,
      workspaceId,
      action: 'workspace_location.retention_updated',
      resourceType: 'workspace',
      resourceId: workspaceId,
      previousValues: { retentionDays: before?.retentionDays ?? RETENTION_BOUNDS.default },
      newValues: { retentionDays: days },
    });
    return this.getSettings(userId, workspaceId);
  }

  /** Administrator-triggered purge for one workspace. */
  async purgeNow(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.SETTINGS_SECURITY, { workspaceId });
    const purged = await this.purgeExpired(workspaceId);
    await this.audit?.logEvent({
      userId,
      workspaceId,
      action: 'workspace_location.purged',
      resourceType: 'workspace',
      resourceId: workspaceId,
      metadata: { purged },
    });
    return { purged };
  }

  /**
   * Erases captured coordinates, accuracy, distance and device hints on records
   * older than each workspace's retention period. The outcome (status, phase,
   * time, who) stays for audit. Target coordinates are the task's own site and
   * are not personal data, so they are kept.
   */
  async purgeExpired(onlyWorkspaceId?: string): Promise<number> {
    const [settings, heldRows] = await Promise.all([
      this.prisma.workspaceLocationSettings.findMany({
        where: onlyWorkspaceId ? { workspaceId: onlyWorkspaceId } : {},
      }),
      typeof (this.prisma as any).workspaceDataRetentionSetting?.findMany === 'function'
        ? this.prisma.workspaceDataRetentionSetting
            .findMany({
              where: {
                legalHold: true,
                ...(onlyWorkspaceId ? { workspaceId: onlyWorkspaceId } : {}),
              },
              select: { workspaceId: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);
    const heldWorkspaces = new Set(heldRows.map((h) => h.workspaceId));
    if (onlyWorkspaceId && heldWorkspaces.has(onlyWorkspaceId)) {
      return 0;
    }
    const custom = new Map(
      settings.filter((s) => !heldWorkspaces.has(s.workspaceId)).map((s) => [s.workspaceId, s.retentionDays]),
    );
    const BATCH_LIMIT = 1000;
    const now = new Date();
    const erase = {
      capturedLatitude: null,
      capturedLongitude: null,
      accuracyMeters: null,
      distanceMeters: null,
      marginMeters: null,
      deviceHint: null,
      coordinatesPurgedAt: now,
    };
    const purgeWhereBatched = async (where: Prisma.TaskLocationVerificationWhereInput): Promise<number> => {
      let purged = 0;
      for (;;) {
        const batch = await this.prisma.taskLocationVerification.findMany({
          where,
          select: { id: true },
          orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
          take: BATCH_LIMIT,
        });
        if (!batch.length) break;
        const r = await this.prisma.taskLocationVerification.updateMany({
          where: { id: { in: batch.map((b) => b.id) }, coordinatesPurgedAt: null },
          data: erase,
        });
        purged += r.count;
        if (batch.length < BATCH_LIMIT || r.count === 0) break;
      }
      return purged;
    };
    let total = 0;
    for (const [workspaceId, days] of custom) {
      total += await purgeWhereBatched({
        workspaceId,
        coordinatesPurgedAt: null,
        status: { not: 'EXCEPTION_REQUESTED' },
        createdAt: { lt: new Date(now.getTime() - days * 86400_000) },
      });
    }
    if (!onlyWorkspaceId || (!custom.has(onlyWorkspaceId) && !heldWorkspaces.has(onlyWorkspaceId))) {
      const excludedWorkspaces = [...new Set([...custom.keys(), ...heldWorkspaces])];
      total += await purgeWhereBatched({
        coordinatesPurgedAt: null,
        status: { not: 'EXCEPTION_REQUESTED' },
        createdAt: { lt: new Date(now.getTime() - RETENTION_BOUNDS.default * 86400_000) },
        ...(onlyWorkspaceId
          ? { workspaceId: onlyWorkspaceId }
          : excludedWorkspaces.length
            ? { workspaceId: { notIn: excludedWorkspaces } }
            : {}),
      });
    }
    return total;
  }

  // ------------------------------------------------------------ helpers

  private async loadTask(taskId: string): Promise<LoadedTask> {
    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: TASK_SELECT,
    });
    if (!task || task.deletedAt)
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    return task;
  }

  /** Read access follows the task module's own visibility rules. */
  private async assertCanRead(userId: string, task: LoadedTask) {
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, {
      workspaceId: task.workspaceId,
    });
    if (this.tasks) await this.tasks.getTask(userId, task.id);
  }

  /**
   * Only an assignee records location for a task. A task without assignees can
   * be checked in by anyone who may edit it.
   */
  private async assertActor(userId: string, task: LoadedTask) {
    await this.assertCanRead(userId, task);
    if (task.assignments.length === 0) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, {
        workspaceId: task.workspaceId,
      });
      return;
    }
    if (!task.assignments.some((a) => a.userId === userId)) {
      throw new ForbiddenException({
        code: 'LOCATION_NOT_ASSIGNEE',
        message: 'Only people assigned to this task can record its location.',
      });
    }
  }
}

type Json = Record<string, unknown>;

function asJson(v: unknown): Json | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Json) : null;
}

const TASK_SELECT = {
  id: true,
  workspaceId: true,
  projectId: true,
  deletedAt: true,
  requiresLocationVerification: true,
  locationVerificationConfig: true,
  locationVerificationStatus: true,
  status: { select: { category: true } },
  assignments: { select: { userId: true } },
} satisfies Prisma.TaskSelect;
type LoadedTask = Prisma.TaskGetPayload<{ select: typeof TASK_SELECT }>;

export interface SavedLocationInput {
  name?: string;
  kind?: string;
  address?: string | null;
  latitude?: number;
  longitude?: number;
  defaultRadiusMeters?: number;
  notes?: string | null;
}

function safeJson(raw: string): unknown {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export { EMPTY_POLICY };
