import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../events/services/outbox.service';
import { formatDateKeyInTz } from '../../hrms/domain/workforce-calculator';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { AttendanceChannelsService } from './attendance-channels.service';
import { AttendanceReconciliationService } from './attendance-reconciliation.service';
import { AttendancePoliciesService } from './attendance-policies.service';
import { AttendanceVerificationService } from './attendance-verification.service';
import { AttendanceOperationsService } from './attendance-operations.service';
import { assertAttendanceCapability } from './attendance-capabilities.helper';

@Injectable()
export class AttendanceAutomationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(AttendanceAutomationService.name);
  private timer: NodeJS.Timeout | null = null;
  private sweeping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly reconciliation: AttendanceReconciliationService,
    private readonly audit: AuditService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly entitlements?: EntitlementsService,
    @Optional() private readonly policiesService?: AttendancePoliciesService,
    @Optional() private readonly channels?: AttendanceChannelsService,
    @Optional() private readonly verification?: AttendanceVerificationService,
    @Optional() private readonly attendanceOps?: AttendanceOperationsService,
  ) {}

  onModuleInit(): void {
    if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) {
      return;
    }

    this.timer = setInterval(() => {
      void this.sweepActiveWorkspaces().catch((e) => this.logger.warn(`Attendance sweep failed: ${e?.message}`));
    }, 15 * 60_000);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  private async emitOnce(params: {
    dedupeId: string;
    eventType: string;
    workspaceId: string;
    actorId?: string | null;
    resourceType: string;
    resourceId: string;
    data: Record<string, unknown>;
  }): Promise<boolean> {
    if (!this.outbox) return false;
    const seen = await this.prisma.outboxEvent
      .findUnique({ where: { id: params.dedupeId }, select: { id: true } })
      .catch(() => null);
    if (seen) return false;
    await this.outbox.recordEvent({
      eventId: params.dedupeId,
      eventType: params.eventType,
      workspaceId: params.workspaceId,
      actorId: params.actorId ?? null,
      resourceType: params.resourceType,
      resourceId: params.resourceId,
      data: params.data,
    });
    return true;
  }

  private async acquireSweepLease(ttlMinutes = 12): Promise<boolean> {
    if (typeof (this.prisma as any).$queryRaw !== 'function') return true;
    const leaseKey = 'attendance.sweep.lease';
    const holder = `${process.pid}:${Date.now()}:${Math.random().toString(36).slice(2, 8)}`;
    const staleBefore = new Date(Date.now() - ttlMinutes * 60_000);
    const rowId = `att-sweep-${Date.now()}`;
    try {
      const rows = await (this.prisma as any).$queryRaw<Array<{ value: string }>>`
        INSERT INTO "system_settings" ("id", "key", "value", "description", "created_at", "updated_at")
        VALUES (${rowId}, ${leaseKey}, ${holder}, 'Distributed lease for periodic attendance sweep', NOW(), NOW())
        ON CONFLICT ("key") DO UPDATE
          SET "value" = EXCLUDED."value", "updated_at" = NOW()
          WHERE "system_settings"."updated_at" < ${staleBefore}
        RETURNING "value"
      `;
      return Array.isArray(rows) && rows.length > 0 && rows[0]?.value === holder;
    } catch (err: any) {
      this.logger.warn(`Failed acquiring attendance sweep distributed lease: ${err?.message}`);
      return false;
    }
  }

  async sweepActiveWorkspaces() {
    if (this.sweeping) return;
    this.sweeping = true;
    try {
      const leased = await this.acquireSweepLease(12);
      if (!leased) return;
      const workspaces = await this.prisma.workspace.findMany({
        where: { deletedAt: null, status: 'ACTIVE', enabledModules: { contains: '"attendance"' } },
        select: { id: true },
        take: 100,
      });
      for (const w of workspaces) {
        const entitled = this.entitlements
          ? await this.entitlements.hasFeature(w.id, 'attendance_automation').catch(() => false)
          : true;
        if (!entitled) continue;
        await this.runSweepInternal(w.id, null, {}).catch(() => null);
      }
    } finally {
      this.sweeping = false;
    }
  }

  async triggerWorkspaceSweep(
    actorId: string,
    workspaceId: string,
    opts?: { shiftReminderLeadMinutes?: number; repeatedExceptionThreshold?: number; repeatedExceptionWindowDays?: number },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_automation');
    }
    return this.runSweepInternal(workspaceId, actorId, opts || {});
  }

  async runSweepInternal(
    workspaceId: string,
    actorId: string | null,
    opts: { shiftReminderLeadMinutes?: number; repeatedExceptionThreshold?: number; repeatedExceptionWindowDays?: number },
  ) {
    const now = new Date();
    const meta = await this.reconciliation.getWorkspaceMeta(workspaceId);
    const todayKey = formatDateKeyInTz(now, meta.timezone);

    // 0. Promote any scheduled Attendance Policy versions due at or before now
    if (this.policiesService) {
      await this.policiesService.processScheduledActivations(workspaceId).catch(() => null);
    }

    // 1. Missing punch sweep & automated scheduled-day absence sweep
    const missingRes = await this.reconciliation.runMissingPunchSweep(workspaceId, 7, actorId);
    const absenceRes =
      typeof (this.reconciliation as any).runAbsenceSweep === 'function'
        ? await (this.reconciliation as any).runAbsenceSweep(workspaceId, 7, actorId)
        : { evaluated: 0, markedAbsent: 0, flaggedForReview: 0, absentEventsEmitted: 0 };

    // 2. Repeated attendance exceptions sweep
    const threshold = Math.max(2, Math.min(30, Number(opts.repeatedExceptionThreshold ?? 3)));
    const windowDays = Math.max(3, Math.min(31, Number(opts.repeatedExceptionWindowDays ?? 7)));
    const sinceDate = new Date(now.getTime() - windowDays * 86_400_000);
    const exceptionRecords = await this.prisma.attendanceRecord.groupBy({
      by: ['employeeId'],
      where: {
        workspaceId,
        date: { gte: sinceDate },
        OR: [{ discrepancyStatus: 'OPEN' }, { status: { in: ['LATE', 'ABSENT'] } }, { lateMinutes: { gt: 0 } }],
      },
      _count: { _all: true },
    });

    let repeatedEmitted = 0;
    for (const g of exceptionRecords) {
      if (g._count._all < threshold) continue;
      const emp = await this.prisma.employee.findUnique({
        where: { id: g.employeeId },
        select: { id: true, employeeCode: true, fullName: true, userId: true, departmentId: true, reportingManagerId: true },
      });
      if (!emp) continue;
      const sent = await this.emitOnce({
        dedupeId: `att:rep:${workspaceId}:${emp.id}:${todayKey}`,
        eventType: 'attendance.repeated_exceptions',
        workspaceId,
        actorId,
        resourceType: 'EMPLOYEE',
        resourceId: emp.id,
        data: {
          employeeId: emp.id,
          employeeCode: emp.employeeCode,
          employeeName: emp.fullName,
          userId: emp.userId,
          departmentId: emp.departmentId ?? null,
          reportingManagerId: emp.reportingManagerId ?? null,
          dateKey: todayKey,
          exceptionCount: g._count._all,
          windowDays,
        },
      });
      if (sent) repeatedEmitted++;
    }

    // 3. Shift starting soon reminders (next N minutes based on workspace local time)
    const leadMinutes = Math.max(5, Math.min(180, Number(opts.shiftReminderLeadMinutes ?? 30)));
    const nowTimeStr = new Intl.DateTimeFormat('en-GB', {
      timeZone: meta.timezone,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(now);
    const [curH, curM] = nowTimeStr.split(':').map(Number);
    const curMinOfDay = (Number.isFinite(curH) ? curH : 0) * 60 + (Number.isFinite(curM) ? curM : 0);

    const activeEmployees = await this.prisma.employee.findMany({
      where: { workspaceId, deletedAt: null, archivedAt: null, status: 'ACTIVE' },
      select: { id: true, employeeCode: true, fullName: true, userId: true, departmentId: true, branchId: true, teamId: true, workLocation: true },
      take: 300,
    });
    let shiftRemindersEmitted = 0;
    for (const emp of activeEmployees) {
      if (!emp.userId) continue;
      const eff = await this.reconciliation.resolveEffectiveShift(workspaceId, emp, todayKey, meta);
      const [shH, shM] = (eff.shift.startTime || '09:00').split(':').map(Number);
      const shiftStartMin = (Number.isFinite(shH) ? shH : 9) * 60 + (Number.isFinite(shM) ? shM : 0);
      const diff = shiftStartMin - curMinOfDay;
      if (diff >= 0 && diff <= leadMinutes) {
        const sent = await this.emitOnce({
          dedupeId: `att:shift:${workspaceId}:${emp.id}:${todayKey}`,
          eventType: 'attendance.shift_starting_soon',
          workspaceId,
          actorId,
          resourceType: 'EMPLOYEE',
          resourceId: emp.id,
          data: {
            employeeId: emp.id,
            employeeCode: emp.employeeCode,
            employeeName: emp.fullName,
            userId: emp.userId,
            departmentId: emp.departmentId ?? null,
            dateKey: todayKey,
            shiftName: eff.shift.name,
            shiftStart: eff.shift.startTime,
          },
        });
        if (sent) shiftRemindersEmitted++;
      }
    }

    // 4. Automated retention & anti-replay cleanup (QR nonces, expired selfies, expired location coordinates)
    const qrNonceRes = this.channels
      ? await this.channels.purgeExpiredQrNonces(workspaceId).catch(() => ({ purged: 0 }))
      : { purged: 0 };
    const selfiePurgeRes = this.verification
      ? await this.verification.purgeExpiredSelfieEvidence(workspaceId).catch(() => ({ purgedCount: 0, preservedHoldCount: 0 }))
      : { purgedCount: 0, preservedHoldCount: 0 };

    // Auto-purge expired attendance coordinates per workspace/platform retention policy
    const settings =
      typeof (this.reconciliation as any).getAttendanceSettings === 'function'
        ? await this.reconciliation.getAttendanceSettings(workspaceId).catch(() => null)
        : null;
    let coordsPurged = 0;
    if (settings?.locationPolicy?.retentionDays && (this.prisma as any).attendancePunchEvent?.updateMany) {
      const coordCutoff = new Date(now.getTime() - settings.locationPolicy.retentionDays * 86_400_000);
      const [pPurged] = await Promise.all([
        (this.prisma as any).attendancePunchEvent
          .updateMany({
            where: { workspaceId, occurredAt: { lt: coordCutoff }, locationPurgedAt: null },
            data: { locationData: { redactedByRetention: true } as any, locationPurgedAt: now },
          })
          .catch(() => ({ count: 0 })),
        (this.prisma as any).locationAttendanceStamp
          ?.updateMany({
            where: { workspaceId, recordedAt: { lt: coordCutoff }, coordinatesPurgedAt: null },
            data: { latitude: null, longitude: null, accuracyMeters: null, coordinatesPurgedAt: now },
          })
          .catch(() => ({ count: 0 })),
        (this.prisma as any).fieldClientVisit
          ?.updateMany({
            where: { workspaceId, plannedArrivalAt: { lt: coordCutoff }, coordinatesPurgedAt: null },
            data: {
              checkInLatitude: null,
              checkInLongitude: null,
              checkInAccuracyMeters: null,
              checkOutLatitude: null,
              checkOutLongitude: null,
              checkOutAccuracyMeters: null,
              coordinatesPurgedAt: now,
            },
          })
          .catch(() => ({ count: 0 })),
      ]);
      coordsPurged = pPurged?.count || 0;
    }

    const slaRes = this.attendanceOps
      ? await this.attendanceOps
          .runApprovalSlaSweep(workspaceId, actorId, { systemSweep: true })
          .catch(() => ({ checked: 0, remindersSent: 0, escalatedCount: 0 }))
      : { checked: 0, remindersSent: 0, escalatedCount: 0 };

    return {
      dateKey: todayKey,
      evaluatedMissingPunches: missingRes.evaluated,
      flaggedMissingPunches: missingRes.flaggedMissingPunch,
      absentEvaluated: absenceRes.evaluated,
      markedAbsent: absenceRes.markedAbsent,
      flaggedUnloggedForReview: absenceRes.flaggedForReview,
      absentEventsEmitted: absenceRes.absentEventsEmitted,
      repeatedExceptionsEmitted: repeatedEmitted,
      shiftRemindersEmitted,
      qrNoncesPurged: qrNonceRes.purged,
      selfiesPurged: selfiePurgeRes.purgedCount,
      selfiesRetainedOnHold: selfiePurgeRes.preservedHoldCount,
      coordinatesPurged: coordsPurged,
      slaRemindersSent: slaRes.remindersSent,
      slaEscalatedCount: slaRes.escalatedCount,
    };
  }

  async getOverview(actorId: string, workspaceId: string) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'settings', { workspaceWide: true });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const recentEvents = await this.prisma.outboxEvent.findMany({
      where: { workspaceId, eventType: { startsWith: 'attendance.' } },
      orderBy: { createdAt: 'desc' },
      take: 25,
      select: { id: true, eventType: true, status: true, createdAt: true },
    });
    return { recentEvents };
  }
}
