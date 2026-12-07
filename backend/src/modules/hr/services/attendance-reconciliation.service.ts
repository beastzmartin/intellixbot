import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { OutboxService } from '../../events/services/outbox.service';
import { ATTENDANCE_PLATFORM_METHODS } from '../../saas/platform/platform.dto';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import {
  dateKeyToUtcDate,
  eachDateKey,
  formatDateKeyInTz,
  getIsoWeekdayForKey,
  resolveTimeZone,
} from '../../hrms/domain/workforce-calculator';
import {
  ApprovedLeaveSlice,
  buildShiftWindowAnchors,
  calculateAttendanceOutcome,
  EffectiveAttendancePolicy,
  resolveAssignedShiftAssignment,
  resolveAttendancePolicy,
  ResolvedShiftConfig,
  resolveOperationalDateKey,
} from '../domain/attendance-calculator';
import {
  calculateAttendanceOutcomeWithPolicy,
  DEFAULT_POLICY_SCOPE_PRIORITY,
  EmployeeMatchProfile,
  PolicyAssignmentCandidate,
  PolicyScopeType,
  resolveUnifiedAttendancePolicy,
} from '../domain/attendance-policy.domain';
import {
  expandRotationPattern,
  mergeShiftAndAttendancePolicy,
} from '../../hrms/domain/scheduling-engine.domain';

export interface UpdateAttendanceSettingsInput {
  workStartTime?: string;
  workEndTime?: string;
  workingDays?: number[];
  weeklyHolidays?: number[];
  graceMinutes?: number;
  halfDayThresholdRatio?: number;
  paidBreakMinutes?: number;
  overtimeEnabled?: boolean;
  overtimeRequiresApproval?: boolean;
  overtimeThresholdMinutes?: number | null;
  requireCheckoutAfterHours?: number;
  geofenceEnforcement?: 'WARN' | 'BLOCK' | 'FLAG_DISCREPANCY';
  allowRemoteCheckIn?: boolean;
  allowWfh?: boolean;
  selfieVerificationMode?: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE' | 'REQUIRED_ALL';
  qrVerificationMode?: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE';
  gpsMode?: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE' | 'REQUIRED_ALL';
  allowedWorkModes?: string[];
  allowOfflineCheckIn?: boolean;
  offlineMaxAgeHours?: number;
  lateDeduction?: {
    enabled: boolean;
    thresholdMinutes?: number;
    latesPerHalfDay?: number;
    latesPerFullDay?: number;
  };
  allowedMethods?: string[];
  approvalChainConfig?: {
    regularizationAutoCreateFlow?: boolean;
    overtimeAutoApproveBelowMinutes?: number | null;
    closingRequiresApproval?: boolean;
  };
  locationPolicy?: {
    consentRequired?: boolean;
    captureMode?: 'PUNCH_ONLY' | 'CONTINUOUS_POLICY_ONLY';
    storeRawCoordinates?: boolean;
    retentionDays?: number;
    coordinateViewerRoles?: string[];
  };
  absencePolicy?: 'AUTO_ABSENT_LOP' | 'FLAG_FOR_REVIEW';
  checkoutDuringBreakPolicy?: 'AUTO_CLOSE_BREAK' | 'BLOCK';
  allowMultipleSessionsPerDay?: boolean;
  implicitBreakMinWorkedMinutes?: number | null;
  syncHrmsPolicy?: boolean;
  scopePriorityOrder?: PolicyScopeType[];
}

@Injectable()
export class AttendanceReconciliationService {
  private readonly logger = new Logger(AttendanceReconciliationService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly entitlements?: EntitlementsService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  async getWorkspaceMeta(workspaceId: string, prismaTx?: Prisma.TransactionClient) {
    const db = (prismaTx || this.prisma) as PrismaService;
    const ws = await db.workspace.findUnique({
      where: { id: workspaceId },
      select: {
        id: true,
        name: true,
        timezone: true,
        type: true,
        workspaceSettings: {
          select: {
            workStartTime: true,
            workEndTime: true,
            workingDays: true,
            weeklyHolidays: true,
            attendanceRules: true,
            leavePolicies: true,
            attendanceAlerts: true,
            inAppNotifications: true,
            emailNotifications: true,
            whatsappNotifications: true,
          },
        },
      },
    });
    if (!ws) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    return {
      ...ws,
      settings: ws.workspaceSettings || null,
      timezone: resolveTimeZone(ws.timezone),
    };
  }

  /** Resolves shift definition for a workspace employee on a specific YYYY-MM-DD dateKey (published overrides > assignments/rotations > default, with pinned version fidelity). */
  async resolveEffectiveShift(
    workspaceId: string,
    employee: { id: string; departmentId?: string | null; branchId?: string | null; teamId?: string | null; workLocation?: string | null },
    dateKey: string,
    wsMeta?: Awaited<ReturnType<AttendanceReconciliationService['getWorkspaceMeta']>>,
    prismaTx?: Prisma.TransactionClient,
    opts?: { pinnedShiftId?: string | null; pinnedShiftVersion?: number | null; useCurrentShiftVersion?: boolean },
  ): Promise<{ shift: ResolvedShiftConfig; rosterEntry: any | null; rotationOff?: boolean }> {
    const db = (prismaTx || this.prisma) as PrismaService;
    const meta = wsMeta || (await this.getWorkspaceMeta(workspaceId, db));
    const dateUtc = dateKeyToUtcDate(dateKey);

    const [rawRosterEntry, assignments, defaultShift, pinnedVer] = await Promise.all([
      db.hrmsShiftRosterEntry.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date: dateUtc } },
        include: { shift: true },
      }),
      db.hrmsShiftAssignment.findMany({
        where: {
          workspaceId,
          isActive: true,
          effectiveFrom: { lte: dateUtc },
          OR: [{ effectiveTo: null }, { effectiveTo: { gte: dateUtc } }],
        },
        include: { shift: true, rotationPattern: true },
        orderBy: [{ effectiveFrom: 'desc' }, { createdAt: 'desc' }],
      }),
      db.hrmsShiftDefinition.findFirst({
        where: { workspaceId, deletedAt: null, isActive: true, status: { not: 'ARCHIVED' } },
        orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
      }),
      !opts?.useCurrentShiftVersion && opts?.pinnedShiftId && opts?.pinnedShiftVersion && typeof (db as any).hrmsShiftDefinitionVersion?.findFirst === 'function'
        ? (db as any).hrmsShiftDefinitionVersion
            .findFirst({
              where: { workspaceId, shiftId: opts.pinnedShiftId, version: opts.pinnedShiftVersion },
            })
            .catch(() => null)
        : Promise.resolve(null),
    ]);

    // Draft-only roster entries NEVER leak into operational employee attendance until published
    const rosterEntry =
      rawRosterEntry && (rawRosterEntry as any).publishState === 'DRAFT'
        ? null
        : rawRosterEntry;

    const matchedAssignment = resolveAssignedShiftAssignment(assignments, employee, dateUtc);

    let rotationOff = false;
    let rotationPatternShift: any = null;
    if (!rosterEntry?.shiftId && (matchedAssignment as any)?.rotationPattern && (matchedAssignment as any).rotationPattern.isActive) {
      const rp = (matchedAssignment as any).rotationPattern;
      const expanded = expandRotationPattern({
        pattern: {
          name: rp.name,
          code: rp.code,
          patternType: rp.patternType,
          cycleDays: rp.cycleDays,
          sequence: Array.isArray(rp.sequence) ? rp.sequence : [],
          effectiveFrom: rp.effectiveFrom,
          effectiveTo: rp.effectiveTo,
          defaultOffsetDays: rp.defaultOffsetDays,
        },
        fromKey: dateKey,
        toKey: dateKey,
        employeeOffsetDays: (matchedAssignment as any).rotationOffsetDays || 0,
      });
      const slot = expanded[0];
      if (slot) {
        if (slot.isOff) {
          rotationOff = true;
        } else if (slot.shiftId && typeof db.hrmsShiftDefinition?.findFirst === 'function') {
          rotationPatternShift = await db.hrmsShiftDefinition
            .findFirst({ where: { id: slot.shiftId, workspaceId, deletedAt: null } })
            .catch(() => null);
        }
      }
    }

    const basePicked =
      rosterEntry?.shift && !rosterEntry.shift.deletedAt
        ? rosterEntry.shift
        : rotationPatternShift || matchedAssignment?.shift || defaultShift;

    const pinnedSnap = pinnedVer?.snapshot && typeof pinnedVer.snapshot === 'object' ? (pinnedVer.snapshot as Record<string, any>) : null;
    const picked = pinnedSnap ? { ...basePicked, ...pinnedSnap, id: pinnedVer.shiftId, currentVersion: pinnedVer.version } : basePicked;

    const wsWeeklyOffs = parseIntArray(meta.settings?.weeklyHolidays, [6, 7]);
    const wsStart = meta.settings?.workStartTime || '09:00';
    const wsEnd = meta.settings?.workEndTime || '18:00';
    const wsStartMins = toMins(wsStart, 540);
    const wsEndMins = toMins(wsEnd, 1080);
    const rawWsSpan = wsEndMins <= wsStartMins ? 24 * 60 - wsStartMins + wsEndMins : wsEndMins - wsStartMins;

    if (!picked) {
      return {
        rosterEntry,
        rotationOff,
        shift: {
          id: null,
          code: 'DEFAULT_WS',
          name: 'Workspace Standard Hours',
          shiftType: 'FIXED',
          startTime: wsStart,
          endTime: wsEnd,
          isOvernight: wsEndMins < wsStartMins,
          breakMinutes: 60,
          paidBreakMinutes: 0,
          graceMinutes: 15,
          earlyDepartureGraceMinutes: 0,
          minWorkMinutes: Math.max(240, rawWsSpan - 60),
          halfDayMinutes: null,
          maxDailyWorkMinutes: null,
          overtimeThresholdMinutes: Math.max(240, rawWsSpan - 60),
          flexCoreStart: null,
          flexCoreEnd: null,
          requiredMethods: null,
          weeklyOffDays: wsWeeklyOffs,
          workingDays: null,
          timezone: meta.timezone,
          shiftAllowanceAmount: 0,
          shiftAllowanceMode: 'NONE',
          shiftVersion: null,
        },
      };
    }

    const pStartMins = toMins(picked.startTime || '09:00', 540);
    const pEndMins = toMins(picked.endTime || '18:00', 1080);
    const autoOvernight = Boolean(picked.isOvernight) || pEndMins < pStartMins || (picked.shiftType || '').toUpperCase() === 'OVERNIGHT';

    return {
      rosterEntry,
      rotationOff,
      shift: {
        id: picked.id,
        code: picked.code,
        name: picked.name,
        shiftType: picked.shiftType,
        startTime: picked.startTime,
        endTime: picked.endTime,
        flexibleWindowStart: picked.flexibleWindowStart,
        flexibleWindowEnd: picked.flexibleWindowEnd,
        splitSegments: Array.isArray(picked.splitSegments) ? (picked.splitSegments as any) : null,
        isOvernight: autoOvernight,
        breakMinutes: picked.breakMinutes ?? 60,
        paidBreakMinutes: picked.paidBreakMinutes ?? 0,
        graceMinutes: picked.graceMinutes ?? 15,
        earlyDepartureGraceMinutes: picked.earlyDepartureGraceMinutes ?? 0,
        minWorkMinutes: picked.minWorkMinutes ?? 480,
        halfDayMinutes: picked.halfDayMinutes ?? null,
        maxDailyWorkMinutes: picked.maxDailyWorkMinutes ?? null,
        overtimeThresholdMinutes: picked.overtimeThresholdMinutes ?? 480,
        flexCoreStart: picked.flexCoreStart ?? null,
        flexCoreEnd: picked.flexCoreEnd ?? null,
        requiredMethods:
          picked.requiredMethods && typeof picked.requiredMethods === 'object'
            ? (picked.requiredMethods as Record<string, unknown>)
            : null,
        weeklyOffDays: parseIntArray(picked.weeklyOffDays, wsWeeklyOffs),
        workingDays: Array.isArray(picked.workingDays) ? (picked.workingDays as number[]) : null,
        timezone: picked.timezone || meta.timezone,
        shiftAllowanceAmount: Number(picked.shiftAllowanceAmount || 0),
        shiftAllowanceMode: picked.shiftAllowanceMode || 'NONE',
        shiftVersion: pinnedSnap ? pinnedVer.version : (rosterEntry?.shiftVersion ?? picked.currentVersion ?? 1),
      },
    };
  }

  /** Resolves operational dateKey (handling overnight shifts cleanly without trapping forgotten fixed-shift checkouts). */
  async resolveOperationalDateKeyForEmployee(
    workspaceId: string,
    employee: { id: string; departmentId?: string | null; branchId?: string | null; teamId?: string | null; workLocation?: string | null },
    timestamp: Date,
    action: 'CHECK_IN' | 'CHECK_OUT' | 'AUTO' = 'AUTO',
    prismaTx?: Prisma.TransactionClient,
  ): Promise<{ dateKey: string; dateUtc: Date; shift: ResolvedShiftConfig; timeZone: string }> {
    const db = (prismaTx || this.prisma) as PrismaService;
    const wsMeta = await this.getWorkspaceMeta(workspaceId, db);
    const roughDateKey = formatDateKeyInTz(timestamp, wsMeta.timezone);
    const yDate = dateKeyToUtcDate(roughDateKey);
    yDate.setUTCDate(yDate.getUTCDate() - 1);
    const yesterdayKey = yDate.toISOString().slice(0, 10);
    const roughDateUtc = dateKeyToUtcDate(roughDateKey);

    const [openYesterday, todayRecord, todayShiftRes, yesterdayShiftRes] = await Promise.all([
      db.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date: yDate } },
        select: { id: true, checkInAt: true, checkOutAt: true, shiftId: true },
      }),
      db.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date: roughDateUtc } },
        select: { id: true, checkInAt: true, checkOutAt: true },
      }),
      this.resolveEffectiveShift(workspaceId, employee, roughDateKey, wsMeta, db),
      this.resolveEffectiveShift(workspaceId, employee, yesterdayKey, wsMeta, db),
    ]);

    const todayShift = todayShiftRes.shift;
    const yesterdayResKey = resolveOperationalDateKey(timestamp, wsMeta.timezone, yesterdayShiftRes.shift);

    let mapToYesterday = false;
    if (action === 'CHECK_IN') {
      mapToYesterday =
        yesterdayShiftRes.shift.isOvernight &&
        yesterdayResKey === yesterdayKey &&
        !(openYesterday && openYesterday.checkInAt && openYesterday.checkOutAt);
    } else {
      if (yesterdayResKey === yesterdayKey && yesterdayShiftRes.shift.isOvernight) {
        mapToYesterday = true;
      } else if (openYesterday && openYesterday.checkInAt && !openYesterday.checkOutAt && !todayRecord?.checkInAt) {
        const yAnchors = buildShiftWindowAnchors(yesterdayShiftRes.shift, yesterdayKey);
        const lateContinuationDeadlineMs = yAnchors.endAnchor.getTime() + 8 * 3600_000;
        if (timestamp.getTime() <= lateContinuationDeadlineMs) {
          mapToYesterday = true;
        }
      }
    }

    const activeShift = mapToYesterday ? yesterdayShiftRes.shift : todayShift;
    const dateKey = mapToYesterday
      ? yesterdayKey
      : resolveOperationalDateKey(timestamp, wsMeta.timezone, todayShift);

    const finalShiftRes =
      dateKey === roughDateKey
        ? { shift: todayShift }
        : yesterdayShiftRes;

    return {
      dateKey,
      dateUtc: dateKeyToUtcDate(dateKey),
      shift: finalShiftRes.shift,
      timeZone: wsMeta.timezone,
    };
  }

  async resolvePolicyForEmployee(
    workspaceId: string,
    employee: { id: string; departmentId?: string | null; branchId?: string | null; teamId?: string | null },
    refDate: Date,
    wsMeta?: Awaited<ReturnType<AttendanceReconciliationService['getWorkspaceMeta']>>,
    prismaTx?: Prisma.TransactionClient,
  ): Promise<EffectiveAttendancePolicy> {
    const db = (prismaTx || this.prisma) as PrismaService;
    const meta = wsMeta || (await this.getWorkspaceMeta(workspaceId, db));
    const policies = await db.hrmsWorkforcePolicy.findMany({
      where: {
        workspaceId,
        status: 'ACTIVE',
        category: { in: ['ATTENDANCE', 'OVERTIME'] },
      },
    });
    return resolveAttendancePolicy({
      employee,
      policies,
      workspaceSettings: meta.settings,
      referenceDate: refDate,
    });
  }

  /**
   * Resolves the unified Attendance 3.0 Part 02 policy for an employee on `refDate`
   * across Platform constraints -> Waivers -> Policy Assignments -> HRMS Policies -> Workspace Defaults,
   * preserving pinned version fidelity for historical calculations.
   */
  async resolveEffectivePolicyForEmployee(
    workspaceId: string,
    employee: EmployeeMatchProfile,
    refDate: Date,
    wsMeta?: Awaited<ReturnType<AttendanceReconciliationService['getWorkspaceMeta']>>,
    prismaTx?: Prisma.TransactionClient,
    opts?: {
      pinnedVersionId?: string | null;
      useCurrentPolicyVersion?: boolean;
      explicitOverride?: {
        policyId: string;
        policyName: string;
        policyCode: string;
        versionId: string | null;
        versionNumber: number | null;
        rules: Record<string, any>;
        reason?: string;
      } | null;
    },
  ): Promise<EffectiveAttendancePolicy> {
    const db = (prismaTx || this.prisma) as any;
    const meta = wsMeta || (await this.getWorkspaceMeta(workspaceId, prismaTx));
    const wsRulesRaw = parseJsonSafe<Record<string, any>>(meta.settings?.attendanceRules, {});
    const scopePriorityOrder: PolicyScopeType[] = Array.isArray(wsRulesRaw.scopePriorityOrder)
      ? wsRulesRaw.scopePriorityOrder
      : DEFAULT_POLICY_SCOPE_PRIORITY;

    const basePolicy = await this.resolvePolicyForEmployee(workspaceId, employee, refDate, meta, prismaTx);
    const platformPolicy = this.entitlements
      ? await this.entitlements.getAttendancePlatformPolicy().catch(() => null)
      : null;

    let explicitOverride = opts?.explicitOverride ?? null;
    if (
      !explicitOverride &&
      !opts?.useCurrentPolicyVersion &&
      opts?.pinnedVersionId &&
      typeof db.attendancePolicyVersion?.findFirst === 'function'
    ) {
      const pinned = await db.attendancePolicyVersion
        .findFirst({
          where: { id: opts.pinnedVersionId, workspaceId },
          include: { policy: { select: { id: true, name: true, code: true } } },
        })
        .catch(() => null);
      if (pinned) {
        explicitOverride = {
          policyId: pinned.policyId,
          policyName: pinned.policy?.name || 'Pinned Policy',
          policyCode: pinned.policy?.code || 'PINNED',
          versionId: pinned.id,
          versionNumber: pinned.version,
          rules: parseJsonSafe<Record<string, any>>(pinned.rules, {}),
          reason: `Preserved historical applied policy version v${pinned.version} for immutable auditability.`,
        };
      }
    }

    const refDayStart = new Date(Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth(), refDate.getUTCDate(), 0, 0, 0, 0));
    const refDayEnd = new Date(Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth(), refDate.getUTCDate(), 23, 59, 59, 999));
    const refDayStartMs = refDayStart.getTime();
    const refDayEndMs = refDayEnd.getTime();

    const [rawPolicies, waivers, hrmsExceptions] = await Promise.all([
      typeof db.attendancePolicy?.findMany === 'function'
        ? db.attendancePolicy
            .findMany({
              where: {
                workspaceId,
                status: 'ACTIVE',
                archivedAt: null,
              },
              include: {
                versions: {
                  where: { status: { in: ['ACTIVE', 'SUPERSEDED'] } },
                  orderBy: { version: 'desc' },
                },
                assignments: {
                  where: { isActive: true },
                },
              },
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof db.attendancePolicyWaiver?.findMany === 'function'
        ? db.attendancePolicyWaiver
            .findMany({
              where: {
                workspaceId,
                employeeId: employee.id,
                status: 'ACTIVE',
                effectiveFrom: { lte: refDayEnd },
                OR: [{ effectiveTo: null }, { effectiveTo: { gte: refDayStart } }],
              },
              orderBy: { effectiveFrom: 'desc' },
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof db.hrmsPolicyException?.findMany === 'function'
        ? db.hrmsPolicyException
            .findMany({
              where: {
                workspaceId,
                policyArea: 'ATTENDANCE',
                effectiveFrom: { lte: refDayEnd },
                OR: [{ effectiveTo: null }, { effectiveTo: { gte: refDayStart } }],
              },
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const v3Assignments: Array<PolicyAssignmentCandidate & { isSystemFallback?: boolean }> = [];
    for (const pol of rawPolicies || []) {
      const versions = Array.isArray(pol.versions) ? pol.versions : [];
      let pickedVersion =
        !opts?.useCurrentPolicyVersion
          ? versions.find((v: any) => {
              if (!v.effectiveFrom && !v.effectiveTo) return false;
              const startMs = v.effectiveFrom ? new Date(v.effectiveFrom).getTime() : 0;
              const endMs = v.effectiveTo ? new Date(v.effectiveTo).getTime() : Number.POSITIVE_INFINITY;
              return refDayEndMs >= startMs && refDayStartMs <= endMs;
            })
          : null;
      if (!pickedVersion) {
        pickedVersion =
          versions.find((v: any) => v.id === pol.currentVersionId) ||
          versions.find((v: any) => v.status === 'ACTIVE') ||
          versions[0];
      }
      if (!pickedVersion) continue;
      if (pol.activeEffectiveFrom && new Date(pol.activeEffectiveFrom).getTime() > refDayEndMs) continue;
      if (pol.activeEffectiveTo && new Date(pol.activeEffectiveTo).getTime() < refDayStartMs) continue;

      for (const a of pol.assignments || []) {
        v3Assignments.push({
          id: a.id,
          policyId: pol.id,
          policyName: pol.name,
          policyCode: pol.code,
          policyStatus: pol.status,
          isDefault: Boolean(pol.isDefault),
          isSystemFallback: Boolean(pol.isSystemFallback),
          versionId: pickedVersion.id,
          versionNumber: pickedVersion.version,
          scopeType: a.scopeType,
          scopeTargetId: a.scopeTargetId,
          scopeTargetLabel: a.scopeTargetLabel,
          priority: a.priority ?? 500,
          effectiveFrom: a.effectiveFrom,
          effectiveTo: a.effectiveTo,
          rules: parseJsonSafe<Record<string, any>>(pickedVersion.rules, {}),
        });
      }
    }

    return resolveUnifiedAttendancePolicy({
      basePolicy,
      workspaceRulesRaw: wsRulesRaw,
      employee,
      refDate,
      v3Assignments,
      waivers: (waivers || []).map((w: any) => ({
        id: w.id,
        policyId: w.policyId,
        employeeId: w.employeeId,
        waiverType: w.waiverType,
        overrideRules: parseJsonSafe<Record<string, any>>(w.overrideRules, {}),
        effectiveFrom: w.effectiveFrom,
        effectiveTo: w.effectiveTo,
        reason: w.reason,
        status: w.status,
      })),
      hrmsExceptions: (hrmsExceptions || []).map((ex: any) => ({
        id: ex.id,
        scopeType: ex.scopeType,
        scopeTargetId: ex.scopeTargetId,
        overrideRulesJson: ex.overrideRulesJson,
        effectiveFrom: ex.effectiveFrom,
        effectiveTo: ex.effectiveTo,
        reason: ex.reason,
      })),
      scopePriorityOrder,
      platformPolicy,
      explicitOverride,
    });
  }

  /**
   * Authoritatively recalculates one employee's attendance record for a YYYY-MM-DD dateKey.
   * Preserves rawCheckInAt/rawCheckOutAt/rawSource separately from calculated status & payableUnits.
   * Respects finalized payroll locks cleanly: creates a PENDING_REVIEW HrmsPayrollRetroAdjustment
   * instead of mutating locked payroll period snapshots when post-finalization corrections arrive.
   */
  async recalculateEmployeeDay(
    workspaceId: string,
    employeeId: string,
    dateKey: string,
    options?: {
      actorId?: string | null;
      overrideCheckInAt?: Date | null;
      overrideCheckOutAt?: Date | null;
      regularized?: boolean;
      regularizationRequestId?: string | null;
      reason?: string | null;
      createIfMissing?: boolean;
      now?: Date;
      prismaTx?: Prisma.TransactionClient;
      absencePolicyOverride?: 'AUTO_ABSENT_LOP' | 'FLAG_FOR_REVIEW';
      sourceOverride?: string;
      useCurrentPolicyVersion?: boolean;
      useCurrentShiftVersion?: boolean;
    },
  ) {
    const db = (options?.prismaTx || this.prisma) as PrismaService;
    const employee = await db.employee.findFirst({
      where: { id: employeeId, workspaceId, deletedAt: null },
      select: {
        id: true,
        userId: true,
        departmentId: true,
        branchId: true,
        teamId: true,
        designation: true,
        designationId: true,
        categoryId: true,
        employmentType: true,
        workLocation: true,
        workMode: true,
        joiningDate: true,
        exitDate: true,
        status: true,
      },
    });
    if (!employee) return null;

    const wsMeta = await this.getWorkspaceMeta(workspaceId, db);
    const dateUtc = dateKeyToUtcDate(dateKey);
    const existing = await db.attendanceRecord.findUnique({
      where: { workspaceId_employeeId_date: { workspaceId, employeeId, date: dateUtc } },
      include: { sessions: { orderBy: { startedAt: 'asc' } } },
    });

    const pinnedVersionId =
      !options?.useCurrentPolicyVersion && (existing?.calculationMeta as any)?.policyVersionId
        ? String((existing?.calculationMeta as any).policyVersionId)
        : null;
    const pinnedShiftId =
      !options?.useCurrentShiftVersion && existing?.shiftId ? existing.shiftId : null;
    const pinnedShiftVersion =
      !options?.useCurrentShiftVersion && ((existing as any)?.shiftVersion ?? (existing?.calculationMeta as any)?.shiftVersion ?? null);

    const [shiftRes, rawPolicy, holidays, approvedLeavesRaw, approvedRequests, locStamp, lockedPeriod] = await Promise.all([
      this.resolveEffectiveShift(workspaceId, employee, dateKey, wsMeta, db, {
        pinnedShiftId,
        pinnedShiftVersion: typeof pinnedShiftVersion === 'number' ? pinnedShiftVersion : null,
        useCurrentShiftVersion: Boolean(options?.useCurrentShiftVersion),
      }),
      this.resolveEffectivePolicyForEmployee(workspaceId, employee, dateUtc, wsMeta, db, {
        pinnedVersionId,
        useCurrentPolicyVersion: Boolean(options?.useCurrentPolicyVersion),
      }),
      db.hrmsHoliday.findMany({
        where: {
          workspaceId,
          date: dateUtc,
          isOptional: false,
        },
        include: { calendar: true },
      }),
      db.leaveRequest.findMany({
        where: {
          workspaceId,
          employeeId,
          status: 'APPROVED',
          startDate: { lte: dateUtc },
          endDate: { gte: dateUtc },
        },
        orderBy: [{ updatedAt: 'desc' as const }, { createdAt: 'desc' as const }],
        include: { leaveTypeConfig: { select: { isPaid: true } } },
      }).catch(async () =>
        db.leaveRequest.findMany({
          where: {
            workspaceId,
            employeeId,
            status: 'APPROVED',
            startDate: { lte: dateUtc },
            endDate: { gte: dateUtc },
          },
          include: { leaveTypeConfig: { select: { isPaid: true } } },
        }),
      ),
      db.hrmsWorkforceRequest.findMany({
        where: {
          workspaceId,
          employeeId,
          status: 'APPROVED',
          requestType: { in: ['WORK_FROM_HOME', 'ON_DUTY', 'ATTENDANCE_REGULARIZATION', 'OVERTIME'] },
          targetDate: { lte: dateUtc },
        },
      }),
      existing && typeof (db as any).locationAttendanceStamp?.findFirst === 'function'
        ? (db as any).locationAttendanceStamp.findFirst({
            where: { workspaceId, attendanceRecordId: existing.id },
            orderBy: { recordedAt: 'desc' },
          })
        : Promise.resolve(null),
      typeof (db as any).hrmsAttendancePeriod?.findFirst === 'function'
        ? (db as any).hrmsAttendancePeriod.findFirst({
            where: { workspaceId, periodKey: dateKey.slice(0, 7), status: 'LOCKED' },
            select: { id: true, version: true },
          })
        : Promise.resolve(null),
    ]);

    const { shift: rawShift, rosterEntry, rotationOff } = shiftRes;
    const combinedShiftPolicy = mergeShiftAndAttendancePolicy(rawShift, rawPolicy);
    const shift = combinedShiftPolicy.effectiveShift;
    const policy = combinedShiftPolicy.effectivePolicy;

    const holiday = holidays.find(
      (h) =>
        h.calendar?.scopeType === 'WORKSPACE' ||
        (h.calendar?.scopeType === 'BRANCH' && employee.branchId && h.calendar.branchId === employee.branchId) ||
        (h.calendar?.scopeType === 'DEPARTMENT' && employee.departmentId && h.calendar.departmentId === employee.departmentId),
    );
    const weekday = getIsoWeekdayForKey(dateKey);
    const isWorkingDayRestrictedOut =
      Array.isArray(shift.workingDays) && shift.workingDays.length > 0 && !shift.workingDays.includes(weekday);
    const isWeeklyOff =
      rosterEntry?.status === 'OFF' ||
      Boolean(rotationOff) ||
      (!holiday && (shift.weeklyOffDays.includes(weekday) || isWorkingDayRestrictedOut));

    const matchesDateSpan = (r: { targetDate: Date | null; endDate: Date | null }) => {
      if (!r.targetDate) return false;
      const startKey = r.targetDate.toISOString().slice(0, 10);
      const endKey = (r.endDate || r.targetDate).toISOString().slice(0, 10);
      return startKey <= dateKey && endKey >= dateKey;
    };

    const wfhApproved =
      rosterEntry?.workMode === 'REMOTE' ||
      approvedRequests.some((r) => r.requestType === 'WORK_FROM_HOME' && matchesDateSpan(r));

    const onDutyReqs = approvedRequests.filter((r) => r.requestType === 'ON_DUTY' && matchesDateSpan(r));
    const onDutyApproved = rosterEntry?.status === 'ON_DUTY' || onDutyReqs.length > 0;

    const approvedOtReqMins = approvedRequests
      .filter((r) => r.requestType === 'OVERTIME' && r.targetDate && r.targetDate.toISOString().slice(0, 10) === dateKey)
      .reduce((acc, r) => acc + Math.max(0, r.requestedMinutes || 0), 0);

    const regApproved =
      Boolean(options?.regularized) ||
      approvedRequests.some(
        (r) =>
          r.requestType === 'ATTENDANCE_REGULARIZATION' &&
          r.targetDate &&
          r.targetDate.toISOString().slice(0, 10) === dateKey,
      );

    const joiningKey = employee.joiningDate ? new Date(employee.joiningDate).toISOString().slice(0, 10) : null;
    const exitKey = employee.exitDate ? new Date(employee.exitDate).toISOString().slice(0, 10) : null;
    const outsideEmploymentWindow = Boolean((joiningKey && dateKey < joiningKey) || (exitKey && dateKey > exitKey));

    // Deduplicate overlapping approved leaves so dual leave entries never double-credit payable units
    const dedupedLeaves: ApprovedLeaveSlice[] = [];
    let seenFullDay = false;
    const seenHalfSlots = new Set<string>();
    for (const l of approvedLeavesRaw) {
      const mode = (l.durationMode || 'FULL_DAY').toUpperCase();
      if (mode === 'FULL_DAY') {
        if (seenFullDay) continue;
        seenFullDay = true;
      } else if (mode === 'HALF_DAY') {
        const slotKey = (l.halfDaySlot || 'ANY').toUpperCase();
        if (seenFullDay || seenHalfSlots.has(slotKey)) continue;
        seenHalfSlots.add(slotKey);
      } else if (seenFullDay) {
        continue;
      }
      dedupedLeaves.push({
        id: l.id,
        leaveType: l.leaveType,
        isPaid: l.leaveTypeConfig ? l.leaveTypeConfig.isPaid : l.leaveType !== 'UNPAID',
        durationMode: mode,
        halfDaySlot: l.halfDaySlot,
        totalHours: l.totalHours,
        startTime: l.startTime ?? null,
        endTime: l.endTime ?? null,
      });
    }
    const approvedLeaves: ApprovedLeaveSlice[] = dedupedLeaves;

    const openWorkSess = (existing?.sessions || []).find((s) => s.sessionType !== 'BREAK' && !s.endedAt);
    const rawIn = existing?.rawCheckInAt ?? existing?.checkInAt ?? null;
    const rawOut = existing?.rawCheckOutAt ?? existing?.checkOutAt ?? null;
    const effIn = options?.overrideCheckInAt !== undefined ? options.overrideCheckInAt : (existing?.checkInAt ?? rawIn);
    const effOut =
      options?.overrideCheckOutAt !== undefined
        ? options.overrideCheckOutAt
        : openWorkSess
          ? null
          : (existing?.checkOutAt ?? rawOut);

    if (
      !existing &&
      !options?.createIfMissing &&
      approvedLeaves.length === 0 &&
      !holiday &&
      !effIn &&
      !wfhApproved &&
      !onDutyApproved &&
      approvedOtReqMins <= 0
    ) {
      return null;
    }

    const preferredWorkMode = wfhApproved
      ? 'REMOTE'
      : onDutyApproved
        ? onDutyReqs[0]?.workMode || existing?.workMode || 'FIELD'
        : existing?.workMode || employee.workMode || 'ON_SITE';

    // Aggregate geofence evidence from both LocationAttendanceStamp and AttendanceSession
    const sessionGeofenceEvidence = (() => {
      const workSessions = (existing?.sessions || []).filter((s) => s.sessionType !== 'BREAK');
      const mocked = workSessions.find((s) => (s.locationFlags || '').toUpperCase().includes('MOCKED'));
      if (mocked) {
        return {
          insidePlace: false,
          distanceMeters: mocked.distanceMeters ?? null,
          flags: mocked.locationFlags ?? 'MOCKED',
          placeId: null,
          placeName: null,
        };
      }
      const outside = workSessions.find((s) => s.geofenceStatus === 'OUTSIDE');
      if (outside) {
        return {
          insidePlace: false,
          distanceMeters: outside.distanceMeters ?? null,
          flags: outside.locationFlags ?? null,
          placeId: null,
          placeName: null,
        };
      }
      const inside = workSessions.find((s) => s.geofenceStatus === 'INSIDE');
      if (inside) {
        return {
          insidePlace: true,
          distanceMeters: inside.distanceMeters ?? null,
          flags: inside.locationFlags ?? null,
          placeId: null,
          placeName: null,
        };
      }
      return null;
    })();

    const effectiveLocationEvidence = locStamp
      ? {
          insidePlace: locStamp.insidePlace ?? sessionGeofenceEvidence?.insidePlace ?? null,
          distanceMeters: locStamp.distanceMeters ?? sessionGeofenceEvidence?.distanceMeters ?? null,
          flags: locStamp.flags || sessionGeofenceEvidence?.flags || null,
          placeId: locStamp.placeId,
          placeName: locStamp.placeName,
        }
      : sessionGeofenceEvidence;

    const calc = calculateAttendanceOutcomeWithPolicy({
      dateKey,
      timeZone: wsMeta.timezone,
      now: options?.now || new Date(),
      rawCheckInAt: rawIn,
      rawCheckOutAt: rawOut,
      effectiveCheckInAt: effIn,
      effectiveCheckOutAt: effOut,
      sessions: (existing?.sessions || []).map((s) => ({
        id: s.id,
        sessionType: s.sessionType,
        breakCategory: (s as any).breakCategory ?? null,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        workMode: s.workMode,
        geofenceStatus: s.geofenceStatus,
        distanceMeters: s.distanceMeters,
        locationFlags: s.locationFlags,
      })),
      shift,
      policy,
      isHoliday: Boolean(holiday),
      holidayName: holiday?.name || null,
      isWeeklyOff,
      isWfhApproved: wfhApproved,
      isOnDutyApproved: onDutyApproved,
      approvedOvertimeMinutes: approvedOtReqMins > 0 ? approvedOtReqMins : null,
      isOutsideEmploymentWindow: outsideEmploymentWindow,
      workMode: preferredWorkMode,
      approvedLeaves,
      locationEvidence: effectiveLocationEvidence,
      regularized: regApproved,
      existingDiscrepancyStatus: options?.regularized ? 'RESOLVED' : existing?.discrepancyStatus,
      absencePolicyOverride: options?.absencePolicyOverride,
    });

    // Freeze Lock Check: if already locked inside a FINALIZED payroll run or LOCKED attendance period, emit Retro Adjustment instead of mutating!
    if (existing?.payrollLockedAt || (existing as any)?.periodLockedAt || lockedPeriod) {
      const prevPayable = Number(existing?.payableUnits ?? 0);
      const nextPayable = calc.payableUnits;
      const prevOtHrs = Number(((existing?.overtimeMinutes ?? 0)) / 60);
      const nextOtHrs = Number((calc.overtimeMinutes / 60));
      const deltaPayable = Number((nextPayable - prevPayable).toFixed(2));
      const deltaOt = Number((nextOtHrs - prevOtHrs).toFixed(2));

      if (Math.abs(deltaPayable) > 0.001 || Math.abs(deltaOt) > 0.01) {
        const nextPeriod = nextMonthPeriodKey(dateKey);
        await db.hrmsPayrollRetroAdjustment.create({
          data: {
            workspaceId,
            employeeId,
            sourceAttendanceRecordId: existing?.id || null,
            sourceRequestId: options?.regularizationRequestId || calc.reconciledLeaveId || null,
            sourceRunId: existing?.payrollRunId || null,
            targetPeriodKey: nextPeriod,
            deltaPayableDays: deltaPayable,
            deltaLopDays: deltaPayable < 0 ? Math.abs(deltaPayable) : -Math.max(0, deltaPayable),
            deltaOvertimeHours: deltaOt,
            deltaAmount: 0,
            reason:
              options?.reason ||
              `Post-closing attendance/leave update on ${dateKey} (${lockedPeriod ? `locked period v${lockedPeriod.version}` : `frozen run ${existing?.payrollRunId || ''}`})`.trim(),
            status: 'PENDING_REVIEW',
            createdById: options?.actorId || null,
          },
        });
      }
      return {
        record: existing,
        lockedByPayroll: Boolean(existing?.payrollLockedAt),
        lockedByPeriod: Boolean((existing as any)?.periodLockedAt || lockedPeriod),
        retroAdjustmentCreated: Math.abs(deltaPayable) > 0.001 || Math.abs(deltaOt) > 0.01,
      };
    }

    const dataPayload = {
      status: calc.status,
      workMode: calc.workMode,
      checkInAt: calc.checkInAt,
      checkOutAt: calc.checkOutAt,
      workMinutes: calc.workMinutes,
      expectedMinutes: calc.expectedMinutes,
      breakMinutes: calc.breakMinutes,
      paidBreakMinutes: calc.paidBreakMinutes,
      unpaidBreakMinutes: calc.unpaidBreakMinutes,
      lateMinutes: calc.lateMinutes,
      earlyLeaveMinutes: calc.earlyLeaveMinutes,
      undertimeMinutes: calc.undertimeMinutes,
      overtimeMinutes: calc.overtimeMinutes,
      rawOvertimeMinutes: calc.rawOvertimeMinutes,
      approvedOvertimeMinutes: calc.approvedOvertimeMinutes,
      paidLeaveMinutes: calc.paidLeaveMinutes,
      unpaidLeaveMinutes: calc.unpaidLeaveMinutes,
      payableUnits: calc.payableUnits,
      isHoliday: calc.isHoliday,
      isWeeklyOff: calc.isWeeklyOff,
      isWfh: calc.isWfh,
      isOnDuty: calc.isOnDuty,
      shiftId: shift.id,
      shiftVersion: shift.shiftVersion ?? null,
      reconciledLeaveId: calc.reconciledLeaveId,
      discrepancyCode: calc.discrepancyCode,
      discrepancyStatus: calc.discrepancyStatus,
      calculationVersion: (existing?.calculationVersion || 1) + (existing ? 1 : 0),
      calculatedAt: new Date(),
      calculationMeta: calc.calculationMeta as Prisma.InputJsonValue,
    };

    if (existing) {
      const updated = await db.attendanceRecord.update({
        where: { id: existing.id },
        data: {
          ...dataPayload,
          source: options?.sourceOverride
            ? options.sourceOverride
            : regApproved
              ? 'REGULARIZATION'
              : calc.reconciledLeaveId && !rawIn
                ? 'LEAVE_SYNC'
                : existing.source,
          rawCheckInAt: existing.rawCheckInAt ?? existing.checkInAt,
          rawCheckOutAt: existing.rawCheckOutAt ?? existing.checkOutAt,
          rawSource: existing.rawSource ?? existing.source,
        },
        include: { shift: true, sessions: true },
      });
      return { record: updated, lockedByPayroll: false, retroAdjustmentCreated: false };
    }

    const defaultSource =
      options?.sourceOverride ||
      (regApproved ? 'REGULARIZATION' : calc.reconciledLeaveId ? 'LEAVE_SYNC' : calc.isHoliday ? 'HOLIDAY_SYNC' : 'TRACKER');

    const created = await db.attendanceRecord.create({
      data: {
        workspaceId,
        employeeId,
        userId: employee.userId,
        date: dateUtc,
        rawCheckInAt: calc.checkInAt,
        rawCheckOutAt: calc.checkOutAt,
        rawSource: defaultSource,
        source: defaultSource,
        ...dataPayload,
      },
      include: { shift: true, sessions: true },
    });
    return { record: created, lockedByPayroll: false, retroAdjustmentCreated: false };
  }

  /**
   * Batch reconciles existing AttendanceRecord rows + approved leaves + holidays + weekly offs across a date range.
   */
  async reconcileWorkspaceRange(
    workspaceId: string,
    fromKey: string,
    toKey: string,
    options?: {
      actorId?: string | null;
      employeeIds?: string[];
      createHolidayAndLeaveRows?: boolean;
    },
  ) {
    const keys = eachDateKey(fromKey, toKey, 92);
    if (keys.length === 0) return { processed: 0, retroAdjustmentsCreated: 0 };

    const employees = await this.prisma.employee.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        archivedAt: null,
        ...(options?.employeeIds?.length ? { id: { in: options.employeeIds } } : {}),
      },
      select: { id: true },
    });

    const startUtc = dateKeyToUtcDate(keys[0]);
    const endUtc = dateKeyToUtcDate(keys[keys.length - 1]);

    const existingRecords = await this.prisma.attendanceRecord.findMany({
      where: {
        workspaceId,
        date: { gte: startUtc, lte: endUtc },
        ...(options?.employeeIds?.length ? { employeeId: { in: options.employeeIds } } : {}),
      },
      select: { employeeId: true, date: true },
    });

    const approvedLeaves = await this.prisma.leaveRequest.findMany({
      where: {
        workspaceId,
        status: 'APPROVED',
        startDate: { lte: endUtc },
        endDate: { gte: startUtc },
        ...(options?.employeeIds?.length ? { employeeId: { in: options.employeeIds } } : {}),
      },
      select: { employeeId: true, startDate: true, endDate: true },
    });

    const targetPairs = new Set<string>();
    for (const r of existingRecords) {
      targetPairs.add(`${r.employeeId}::${r.date.toISOString().slice(0, 10)}`);
    }
    for (const l of approvedLeaves) {
      const lStart = l.startDate.toISOString().slice(0, 10);
      const lEnd = l.endDate.toISOString().slice(0, 10);
      for (const k of eachDateKey(lStart < keys[0] ? keys[0] : lStart, lEnd > keys[keys.length - 1] ? keys[keys.length - 1] : lEnd)) {
        targetPairs.add(`${l.employeeId}::${k}`);
      }
    }
    if (options?.createHolidayAndLeaveRows) {
      for (const emp of employees) {
        for (const k of keys) {
          targetPairs.add(`${emp.id}::${k}`);
        }
      }
    }

    let processed = 0;
    let retroAdjustmentsCreated = 0;
    for (const pair of targetPairs) {
      const [empId, dk] = pair.split('::');
      const res = await this.recalculateEmployeeDay(workspaceId, empId, dk, {
        actorId: options?.actorId || null,
        createIfMissing: true,
      });
      if (res) processed++;
      if (res?.retroAdjustmentCreated) retroAdjustmentsCreated++;
    }

    return { processed, retroAdjustmentsCreated, range: { fromKey: keys[0], toKey: keys[keys.length - 1] } };
  }

  /**
   * Returns unified Attendance Settings accessible to both Attendance-only and HRMS+Attendance workspaces.
   */
  async getAttendanceSettings(workspaceId: string) {
    const meta = await this.getWorkspaceMeta(workspaceId);
    const rules = parseJsonSafe<Record<string, any>>(meta.settings?.attendanceRules, {});
    const workingDays = parseIntArray(meta.settings?.workingDays, [1, 2, 3, 4, 5]);
    const weeklyHolidays = parseIntArray(meta.settings?.weeklyHolidays, [6, 7]);
    const activeWsPolicy = await this.prisma.hrmsWorkforcePolicy.findFirst({
      where: {
        workspaceId,
        category: 'ATTENDANCE',
        scopeType: 'WORKSPACE',
        status: 'ACTIVE',
      },
      orderBy: { version: 'desc' },
    });
    const platformPolicy = this.entitlements
      ? await this.entitlements.getAttendancePlatformPolicy().catch(() => null)
      : null;

    const platformAllowedMethods = Array.isArray(platformPolicy?.allowedMethods)
      ? platformPolicy.allowedMethods
      : [...ATTENDANCE_PLATFORM_METHODS];
    const configuredMethods = Array.isArray(rules.allowedMethods)
      ? (rules.allowedMethods as string[]).map((m) => String(m).toUpperCase())
      : [...ATTENDANCE_PLATFORM_METHODS];
    const effectiveAllowedMethods = configuredMethods.filter((m) => platformAllowedMethods.includes(m));
    const maxPlatformRetention = platformPolicy?.maxLocationRetentionDays ?? 90;
    const rawLocationPolicy = (rules.locationPolicy && typeof rules.locationPolicy === 'object' ? rules.locationPolicy : {}) as Record<string, any>;
    const rawRetention = Number(rawLocationPolicy.retentionDays ?? Math.min(30, maxPlatformRetention));
    const clampedRetention = Math.min(
      maxPlatformRetention,
      Math.max(1, Number.isFinite(rawRetention) ? Math.round(rawRetention) : 30),
    );
    const consentRequired =
      Boolean(platformPolicy?.locationConsentRequired) || rawLocationPolicy.consentRequired === true;

    const approvalChainConfig = {
      regularizationAutoCreateFlow: rules.approvalChainConfig?.regularizationAutoCreateFlow !== false,
      overtimeAutoApproveBelowMinutes:
        rules.approvalChainConfig?.overtimeAutoApproveBelowMinutes !== undefined
          ? rules.approvalChainConfig.overtimeAutoApproveBelowMinutes
          : null,
      closingRequiresApproval: rules.approvalChainConfig?.closingRequiresApproval !== false,
    };

    const locationPolicy = {
      consentRequired,
      platformConsentEnforced: Boolean(platformPolicy?.locationConsentRequired),
      captureMode:
        rawLocationPolicy.captureMode === 'CONTINUOUS_POLICY_ONLY' ? ('CONTINUOUS_POLICY_ONLY' as const) : ('PUNCH_ONLY' as const),
      storeRawCoordinates: rawLocationPolicy.storeRawCoordinates !== false,
      retentionDays: clampedRetention,
      maxPlatformRetentionDays: maxPlatformRetention,
      coordinateViewerRoles: Array.isArray(rawLocationPolicy.coordinateViewerRoles)
        ? (rawLocationPolicy.coordinateViewerRoles as string[])
        : ['OWNER', 'ADMIN', 'HR_ADMIN'],
    };

    const configuredOfflineMax = Number(rules.offlineMaxAgeHours ?? 72);
    const platformMaxOffline = platformPolicy?.defaultOfflineMaxHours ?? 72;

    return {
      workspaceId,
      timezone: meta.timezone,
      workStartTime: meta.settings?.workStartTime || '09:00',
      workEndTime: meta.settings?.workEndTime || '18:00',
      workingDays,
      weeklyHolidays,
      graceMinutes: Number(rules.graceMinutes ?? 15),
      halfDayThresholdRatio: Number(rules.halfDayThresholdRatio ?? 0.55),
      paidBreakMinutes: Number(rules.paidBreakMinutes ?? 0),
      overtimeEnabled: rules.overtimeEnabled !== false,
      overtimeRequiresApproval: rules.overtimeRequiresApproval !== false,
      overtimeThresholdMinutes: rules.overtimeThresholdMinutes ?? null,
      requireCheckoutAfterHours: Number(rules.requireCheckoutAfterHours ?? 14),
      geofenceEnforcement: rules.geofenceEnforcement || 'FLAG_DISCREPANCY',
      allowRemoteCheckIn: rules.allowRemoteCheckIn !== false,
      allowWfh: rules.allowWfh !== false,
      selfieVerificationMode: rules.selfieVerificationMode || 'OFF',
      qrVerificationMode: rules.qrVerificationMode || 'OFF',
      gpsMode: rules.gpsMode || 'OPTIONAL',
      allowedWorkModes: Array.isArray(rules.allowedWorkModes)
        ? rules.allowedWorkModes
        : ['ON_SITE', 'REMOTE', 'HYBRID', 'FIELD'],
      allowedMethods: configuredMethods,
      effectiveAllowedMethods,
      allowOfflineCheckIn: rules.allowOfflineCheckIn !== false,
      offlineMaxAgeHours: Math.min(configuredOfflineMax, platformMaxOffline),
      absencePolicy: rules.absencePolicy === 'FLAG_FOR_REVIEW' ? ('FLAG_FOR_REVIEW' as const) : ('AUTO_ABSENT_LOP' as const),
      checkoutDuringBreakPolicy:
        rules.checkoutDuringBreakPolicy === 'BLOCK' ? ('BLOCK' as const) : ('AUTO_CLOSE_BREAK' as const),
      allowMultipleSessionsPerDay: rules.allowMultipleSessionsPerDay !== false,
      implicitBreakMinWorkedMinutes:
        rules.implicitBreakMinWorkedMinutes !== undefined && rules.implicitBreakMinWorkedMinutes !== null
          ? Number(rules.implicitBreakMinWorkedMinutes)
          : null,
      lateDeduction: rules.lateDeduction || {
        enabled: false,
        thresholdMinutes: 15,
        latesPerHalfDay: 3,
        latesPerFullDay: 6,
      },
      approvalChainConfig,
      locationPolicy,
      platformPolicy,
      activePolicyVersion: activeWsPolicy
        ? { id: activeWsPolicy.id, code: activeWsPolicy.code, version: activeWsPolicy.version, title: activeWsPolicy.title }
        : null,
    };
  }

  /**
   * Persists Attendance Settings to WorkspaceSettings (and optionally versions the workspace ATTENDANCE policy when HRMS policies exist).
   */
  async updateAttendanceSettings(actorId: string, workspaceId: string, dto: UpdateAttendanceSettingsInput) {
    const current = await this.getAttendanceSettings(workspaceId);
    const platformAllowed = new Set<string>(
      Array.isArray(current.platformPolicy?.allowedMethods)
        ? current.platformPolicy.allowedMethods
        : [...ATTENDANCE_PLATFORM_METHODS],
    );
    let nextAllowedMethods = current.allowedMethods;
    if (dto.allowedMethods !== undefined) {
      const requested = Array.from(new Set(dto.allowedMethods.map((m) => String(m).toUpperCase())));
      const disallowed = requested.filter((m) => !platformAllowed.has(m));
      if (disallowed.length) {
        throw new BadRequestException({
          code: 'METHOD_DISALLOWED_BY_PLATFORM',
          message: `Methods disallowed by platform settings: ${disallowed.join(', ')}`,
        });
      }
      nextAllowedMethods = requested;
    }

    const maxPlatformRetention = current.platformPolicy?.maxLocationRetentionDays ?? 90;
    const requestedRetention = dto.locationPolicy?.retentionDays ?? current.locationPolicy.retentionDays;
    if (
      dto.locationPolicy?.retentionDays !== undefined &&
      (dto.locationPolicy.retentionDays < 1 || dto.locationPolicy.retentionDays > maxPlatformRetention)
    ) {
      throw new BadRequestException({
        code: 'RETENTION_EXCEEDS_PLATFORM_MAX',
        message: `Location retention days must be between 1 and ${maxPlatformRetention}.`,
      });
    }

    const nextRules = {
      graceMinutes: dto.graceMinutes ?? current.graceMinutes,
      halfDayThresholdRatio: dto.halfDayThresholdRatio ?? current.halfDayThresholdRatio,
      paidBreakMinutes: dto.paidBreakMinutes ?? current.paidBreakMinutes,
      overtimeEnabled: dto.overtimeEnabled ?? current.overtimeEnabled,
      overtimeRequiresApproval: dto.overtimeRequiresApproval ?? current.overtimeRequiresApproval,
      overtimeThresholdMinutes:
        dto.overtimeThresholdMinutes !== undefined ? dto.overtimeThresholdMinutes : current.overtimeThresholdMinutes,
      requireCheckoutAfterHours: dto.requireCheckoutAfterHours ?? current.requireCheckoutAfterHours,
      geofenceEnforcement: dto.geofenceEnforcement ?? current.geofenceEnforcement,
      allowRemoteCheckIn: dto.allowRemoteCheckIn ?? current.allowRemoteCheckIn,
      allowWfh: dto.allowWfh ?? current.allowWfh,
      selfieVerificationMode: dto.selfieVerificationMode ?? current.selfieVerificationMode,
      qrVerificationMode: dto.qrVerificationMode ?? current.qrVerificationMode,
      gpsMode: dto.gpsMode ?? current.gpsMode,
      allowedWorkModes: dto.allowedWorkModes ?? current.allowedWorkModes,
      allowedMethods: nextAllowedMethods,
      allowOfflineCheckIn: dto.allowOfflineCheckIn ?? current.allowOfflineCheckIn,
      offlineMaxAgeHours: dto.offlineMaxAgeHours ?? current.offlineMaxAgeHours,
      absencePolicy: dto.absencePolicy ?? current.absencePolicy,
      checkoutDuringBreakPolicy: dto.checkoutDuringBreakPolicy ?? current.checkoutDuringBreakPolicy,
      allowMultipleSessionsPerDay: dto.allowMultipleSessionsPerDay ?? current.allowMultipleSessionsPerDay,
      implicitBreakMinWorkedMinutes:
        dto.implicitBreakMinWorkedMinutes !== undefined
          ? dto.implicitBreakMinWorkedMinutes
          : current.implicitBreakMinWorkedMinutes,
      lateDeduction: dto.lateDeduction ?? current.lateDeduction,
      scopePriorityOrder:
        dto.scopePriorityOrder ?? (current as any).scopePriorityOrder ?? DEFAULT_POLICY_SCOPE_PRIORITY,
      approvalChainConfig: {
        ...current.approvalChainConfig,
        ...(dto.approvalChainConfig || {}),
      },
      locationPolicy: {
        consentRequired:
          Boolean(current.platformPolicy?.locationConsentRequired) ||
          (dto.locationPolicy?.consentRequired ?? current.locationPolicy.consentRequired),
        captureMode: dto.locationPolicy?.captureMode ?? current.locationPolicy.captureMode,
        storeRawCoordinates: dto.locationPolicy?.storeRawCoordinates ?? current.locationPolicy.storeRawCoordinates,
        retentionDays: Math.min(maxPlatformRetention, Math.max(1, Math.round(requestedRetention))),
        coordinateViewerRoles:
          dto.locationPolicy?.coordinateViewerRoles ?? current.locationPolicy.coordinateViewerRoles,
      },
    };

    await this.prisma.workspaceSettings.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        workStartTime: dto.workStartTime || current.workStartTime,
        workEndTime: dto.workEndTime || current.workEndTime,
        workingDays: JSON.stringify(dto.workingDays || current.workingDays),
        weeklyHolidays: JSON.stringify(dto.weeklyHolidays || current.weeklyHolidays),
        attendanceRules: JSON.stringify(nextRules),
      },
      update: {
        ...(dto.workStartTime !== undefined ? { workStartTime: dto.workStartTime } : {}),
        ...(dto.workEndTime !== undefined ? { workEndTime: dto.workEndTime } : {}),
        ...(dto.workingDays !== undefined ? { workingDays: JSON.stringify(dto.workingDays) } : {}),
        ...(dto.weeklyHolidays !== undefined ? { weeklyHolidays: JSON.stringify(dto.weeklyHolidays) } : {}),
        attendanceRules: JSON.stringify(nextRules),
      },
    });

    if (dto.syncHrmsPolicy) {
      const existingWsPolicy = await this.prisma.hrmsWorkforcePolicy.findFirst({
        where: { workspaceId, category: 'ATTENDANCE', scopeType: 'WORKSPACE', status: 'ACTIVE' },
        orderBy: { version: 'desc' },
      });
      if (existingWsPolicy) {
        await this.prisma.hrmsWorkforcePolicy.update({
          where: { id: existingWsPolicy.id },
          data: { rules: nextRules as Prisma.InputJsonValue },
        });
      }
    }

    return this.getAttendanceSettings(workspaceId);
  }

  /**
   * Scans recent unclosed attendance records (checked in, no check-out) and triggers recalculation
   * so overdue records automatically transition to `MISSING_PUNCH` discrepancy status.
   */
  async isDatePeriodLocked(workspaceId: string, dateKey: string, prismaTx?: Prisma.TransactionClient) {
    const db = (prismaTx || this.prisma) as any;
    if (typeof db.hrmsAttendancePeriod?.findFirst !== 'function') return null;
    return db.hrmsAttendancePeriod.findFirst({
      where: { workspaceId, periodKey: dateKey.slice(0, 7), status: 'LOCKED' },
      select: { id: true, periodKey: true, version: true },
    });
  }

  async runMissingPunchSweep(workspaceId: string, lookbackDays = 3, actorId?: string | null) {
    const now = new Date();
    const cutoffStart = new Date(now.getTime() - lookbackDays * 24 * 3600_000);
    const openRecords = await this.prisma.attendanceRecord.findMany({
      where: {
        workspaceId,
        checkInAt: { not: null },
        checkOutAt: null,
        date: { gte: cutoffStart },
        payrollLockedAt: null,
      },
      select: { id: true, employeeId: true, date: true },
      take: 500,
    });

    let flaggedCount = 0;
    for (const row of openRecords) {
      const dateKey = row.date.toISOString().slice(0, 10);
      const res = await this.recalculateEmployeeDay(workspaceId, row.employeeId, dateKey, {
        actorId: actorId ?? null,
        now,
      });
      if (res?.record?.discrepancyCode === 'MISSING_PUNCH' && res.record.discrepancyStatus === 'OPEN') {
        flaggedCount += 1;
        if (this.outbox) {
          const dedupeId = `att:missing:${workspaceId}:${row.employeeId}:${dateKey}`;
          const seen = await this.prisma.outboxEvent
            .findUnique({ where: { id: dedupeId }, select: { id: true } })
            .catch(() => null);
          if (!seen) {
            const emp = await this.prisma.employee
              .findUnique({
                where: { id: row.employeeId },
                select: { id: true, employeeCode: true, fullName: true, userId: true, departmentId: true, reportingManagerId: true },
              })
              .catch(() => null);
            await this.outbox
              .recordEvent({
                eventId: dedupeId,
                eventType: 'attendance.missing_checkout',
                workspaceId,
                actorId: actorId ?? null,
                resourceType: 'ATTENDANCE_RECORD',
                resourceId: res.record.id,
                data: {
                  attendanceRecordId: res.record.id,
                  employeeId: row.employeeId,
                  employeeCode: emp?.employeeCode || '',
                  employeeName: emp?.fullName || 'Employee',
                  userId: emp?.userId ?? null,
                  departmentId: emp?.departmentId ?? null,
                  reportingManagerId: emp?.reportingManagerId ?? null,
                  dateKey,
                },
              })
              .catch(() => null);
          }
        }
      }
    }

    return { evaluated: openRecords.length, flaggedMissingPunch: flaggedCount };
  }

  /**
   * Evaluates past scheduled working days whose shift + grace window have completed with zero punches,
   * creating/finalizing ABSENT (`AUTO_ABSENT_LOP`) or `UNLOGGED_SCHEDULED_DAY` exceptions (`FLAG_FOR_REVIEW`),
   * strictly excluding approved leaves, holidays, weekly offs, outside-employment dates, active overnight shifts,
   * approved WFH/ON_DUTY/regularization requests, and pending offline punches.
   */
  async runAbsenceSweep(workspaceId: string, lookbackDays = 7, actorId?: string | null) {
    const now = new Date();
    const wsMeta = await this.getWorkspaceMeta(workspaceId);
    const todayKey = formatDateKeyInTz(now, wsMeta.timezone);
    const spanDays = Math.max(1, Math.min(31, lookbackDays));
    const startDate = dateKeyToUtcDate(todayKey);
    startDate.setUTCDate(startDate.getUTCDate() - spanDays);
    const fromKey = startDate.toISOString().slice(0, 10);
    const dateKeys = eachDateKey(fromKey, todayKey, 32);

    const employees = await this.prisma.employee.findMany({
      where: { workspaceId, deletedAt: null, archivedAt: null, status: 'ACTIVE' },
      select: {
        id: true,
        employeeCode: true,
        fullName: true,
        userId: true,
        departmentId: true,
        branchId: true,
        teamId: true,
        designation: true,
        designationId: true,
        categoryId: true,
        employmentType: true,
        workMode: true,
        workLocation: true,
        reportingManagerId: true,
        joiningDate: true,
        exitDate: true,
      },
      take: 500,
    });
    if (employees.length === 0 || dateKeys.length === 0) {
      return { evaluated: 0, markedAbsent: 0, flaggedForReview: 0, absentEventsEmitted: 0 };
    }

    const startUtc = dateKeyToUtcDate(dateKeys[0]);
    const endUtc = dateKeyToUtcDate(dateKeys[dateKeys.length - 1]);
    const empIds = employees.map((e) => e.id);

    const [existingRecords, punchEvents, holidays, approvedLeaves, approvedReqs, lockedPeriods] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where: { workspaceId, employeeId: { in: empIds }, date: { gte: startUtc, lte: endUtc } },
        select: {
          id: true,
          employeeId: true,
          date: true,
          status: true,
          checkInAt: true,
          rawCheckInAt: true,
          payrollLockedAt: true,
          periodLockedAt: true,
          discrepancyCode: true,
          discrepancyStatus: true,
          source: true,
        },
      }),
      typeof (this.prisma as any).attendancePunchEvent?.findMany === 'function'
        ? (this.prisma as any).attendancePunchEvent
            .findMany({
              where: {
                workspaceId,
                employeeId: { in: empIds },
                dateKey: { in: dateKeys },
              },
              select: { employeeId: true, dateKey: true, isOffline: true, conflictStatus: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
      this.prisma.hrmsHoliday.findMany({
        where: { workspaceId, date: { gte: startUtc, lte: endUtc }, isOptional: false },
        include: { calendar: true },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          workspaceId,
          employeeId: { in: empIds },
          status: 'APPROVED',
          startDate: { lte: endUtc },
          endDate: { gte: startUtc },
        },
        select: { employeeId: true, startDate: true, endDate: true, durationMode: true },
      }),
      this.prisma.hrmsWorkforceRequest.findMany({
        where: {
          workspaceId,
          employeeId: { in: empIds },
          status: 'APPROVED',
          requestType: { in: ['WORK_FROM_HOME', 'ON_DUTY', 'ATTENDANCE_REGULARIZATION'] },
          targetDate: { lte: endUtc },
        },
        select: { employeeId: true, requestType: true, targetDate: true, endDate: true },
      }),
      typeof (this.prisma as any).hrmsAttendancePeriod?.findMany === 'function'
        ? (this.prisma as any).hrmsAttendancePeriod
            .findMany({
              where: { workspaceId, status: 'LOCKED' },
              select: { periodKey: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const lockedPeriodKeys = new Set<string>((lockedPeriods || []).map((p: any) => p.periodKey));
    const recMap = new Map<string, (typeof existingRecords)[number]>();
    for (const r of existingRecords) {
      recMap.set(`${r.employeeId}::${r.date.toISOString().slice(0, 10)}`, r);
    }
    const punchPairs = new Set<string>(
      (punchEvents || []).map((p: any) => `${p.employeeId}::${p.dateKey}`),
    );

    let evaluated = 0;
    let markedAbsent = 0;
    let flaggedForReview = 0;
    let absentEventsEmitted = 0;

    for (const emp of employees) {
      const joiningKey = emp.joiningDate ? new Date(emp.joiningDate).toISOString().slice(0, 10) : null;
      const exitKey = emp.exitDate ? new Date(emp.exitDate).toISOString().slice(0, 10) : null;

      for (const dk of dateKeys) {
        if (joiningKey && dk < joiningKey) continue;
        if (exitKey && dk > exitKey) continue;
        if (lockedPeriodKeys.has(dk.slice(0, 7))) continue;

        const key = `${emp.id}::${dk}`;
        if (punchPairs.has(key)) continue;

        const existing = recMap.get(key);
        if (existing) {
          if (existing.rawCheckInAt || existing.checkInAt || existing.payrollLockedAt || existing.periodLockedAt) continue;
          if (['RESOLVED', 'WAIVED'].includes(existing.discrepancyStatus || '')) continue;
          if (['PRESENT', 'LATE', 'REMOTE', 'HALF_DAY', 'ON_LEAVE', 'HOLIDAY', 'WEEKLY_OFF'].includes(existing.status)) {
            continue;
          }
          if (existing.status === 'ABSENT' && existing.source === 'AUTO_ABSENT') {
            continue;
          }
        }

        const dateUtc = dateKeyToUtcDate(dk);
        const [{ shift, rosterEntry }, effPolicy] = await Promise.all([
          this.resolveEffectiveShift(workspaceId, emp, dk, wsMeta),
          this.resolveEffectivePolicyForEmployee(workspaceId, emp, dateUtc, wsMeta),
        ]);

        const anchors = buildShiftWindowAnchors(shift, dk);
        const cutoffMs = anchors.endAnchor.getTime() + Math.max(0, effPolicy.graceMinutes) * 60_000;
        if (now.getTime() <= cutoffMs) {
          // Shift + grace window is still running (or overnight shift crosses into tomorrow)
          continue;
        }

        const weekday = getIsoWeekdayForKey(dk);
        const isHol = holidays.some(
          (h) =>
            h.date.toISOString().slice(0, 10) === dk &&
            (h.calendar?.scopeType === 'WORKSPACE' ||
              (h.calendar?.scopeType === 'BRANCH' && emp.branchId && h.calendar.branchId === emp.branchId) ||
              (h.calendar?.scopeType === 'DEPARTMENT' && emp.departmentId && h.calendar.departmentId === emp.departmentId)),
        );
        const isWeeklyOff = rosterEntry?.status === 'OFF' || (!isHol && shift.weeklyOffDays.includes(weekday));
        if (isHol || isWeeklyOff || rosterEntry?.status === 'ON_DUTY') continue;

        const hasApprovedLeave = approvedLeaves.some(
          (l) =>
            l.employeeId === emp.id &&
            l.startDate.toISOString().slice(0, 10) <= dk &&
            l.endDate.toISOString().slice(0, 10) >= dk,
        );
        if (hasApprovedLeave) continue;

        const hasApprovedException = approvedReqs.some((r) => {
          if (r.employeeId !== emp.id || !r.targetDate) return false;
          const s = r.targetDate.toISOString().slice(0, 10);
          const e = (r.endDate || r.targetDate).toISOString().slice(0, 10);
          return s <= dk && e >= dk;
        });
        if (hasApprovedException) continue;

        evaluated += 1;
        const absPolicy = effPolicy.absencePolicy || 'AUTO_ABSENT_LOP';
        const recalc = await this.recalculateEmployeeDay(workspaceId, emp.id, dk, {
          actorId: actorId ?? null,
          createIfMissing: true,
          now,
          absencePolicyOverride: absPolicy,
          sourceOverride: 'AUTO_ABSENT',
        });

        if (recalc?.record?.status === 'ABSENT') {
          if (recalc.record.discrepancyCode === 'UNLOGGED_SCHEDULED_DAY') {
            flaggedForReview += 1;
          } else {
            markedAbsent += 1;
          }

          if (this.outbox) {
            const dedupeId = `att:absent:${workspaceId}:${emp.id}:${dk}`;
            const seen = await this.prisma.outboxEvent
              .findUnique({ where: { id: dedupeId }, select: { id: true } })
              .catch(() => null);
            if (!seen) {
              await this.outbox
                .recordEvent({
                  eventId: dedupeId,
                  eventType: 'attendance.absent',
                  workspaceId,
                  actorId: actorId ?? null,
                  resourceType: 'ATTENDANCE_RECORD',
                  resourceId: recalc.record.id,
                  data: {
                    attendanceRecordId: recalc.record.id,
                    employeeId: emp.id,
                    employeeCode: emp.employeeCode,
                    employeeName: emp.fullName,
                    user_name: emp.fullName,
                    employee_code: emp.employeeCode,
                    date_key: dk,
                    userId: emp.userId ?? null,
                    departmentId: emp.departmentId ?? null,
                    reportingManagerId: emp.reportingManagerId ?? null,
                    dateKey: dk,
                    absencePolicy: absPolicy,
                    discrepancyCode: recalc.record.discrepancyCode,
                  },
                })
                .then(() => {
                  absentEventsEmitted += 1;
                })
                .catch(() => null);
            }
          }
        }
      }
    }

    return { evaluated, markedAbsent, flaggedForReview, absentEventsEmitted };
  }
}

function nextMonthPeriodKey(dateKey: string): string {
  const [y, m] = dateKey.slice(0, 7).split('-').map(Number);
  if (m === 12) return `${y + 1}-01`;
  return `${y}-${String(m + 1).padStart(2, '0')}`;
}

function parseIntArray(raw: unknown, fallback: number[]): number[] {
  if (Array.isArray(raw)) {
    const nums = raw.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);
    return nums.length ? nums : fallback;
  }
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const nums = parsed.map(Number).filter((n) => Number.isInteger(n) && n >= 1 && n <= 7);
        return nums.length ? nums : fallback;
      }
    } catch {
      return fallback;
    }
  }
  return fallback;
}

function parseJsonSafe<T>(raw: unknown, fallback: T): T {
  if (!raw) return fallback;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }
  return raw as T;
}

function toMins(hhmm: string, fallback: number): number {
  const [h, m] = (hhmm || '').split(':').map(Number);
  if (!Number.isFinite(h) || !Number.isFinite(m)) return fallback;
  return h * 60 + m;
}
