import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { dec, roundDec } from '../../../common/utils/decimal.util';
import { PrismaService } from '../../../core/database/prisma.service';
import { OutboxService } from '../../events/services/outbox.service';
import { ATTENDANCE_PLATFORM_METHODS } from '../../saas/platform/platform.dto';
import {
  DEVICE_TRUST_FLOOR_RANK,
  DeviceTrustFloorMode,
  EntitlementsService,
} from '../../saas/core/entitlements.service';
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
  normalizeUnresolvedPunchPolicy,
  resolveAssignedShiftAssignment,
  resolveAttendancePolicy,
  ResolvedShiftConfig,
  resolveOperationalDateKey,
  UnresolvedPunchPolicy,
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
import { resolveProrationBasisDays } from '../../hrms/domain/hrms-attendance-integration.domain';
import {
  AttendanceComparisonState,
  buildBeforeAfterDiff,
  computeAttendanceStateHash,
} from '../domain/attendance-operations.domain';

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
  unresolvedPunchPolicy?: UnresolvedPunchPolicy;
  allowMultipleSessionsPerDay?: boolean;
  implicitBreakMinWorkedMinutes?: number | null;
  syncHrmsPolicy?: boolean;
  scopePriorityOrder?: PolicyScopeType[];
  verificationCombinations?: Record<string, string[][]>;
  checkOutVerificationCombinations?: Record<string, string[][]>;
  gpsMaxAgeSeconds?: number;
  gpsFutureSkewSeconds?: number;
  mockLocationPolicy?: 'ALLOW_LOG' | 'WARN' | 'REQUIRE_ADDITIONAL_VERIFICATION' | 'FLAG_REVIEW' | 'BLOCK';
  checkOutVerificationPolicy?: 'INHERIT' | 'GPS_ONLY' | 'CUSTOM';
  networkVerificationMode?: 'OFF' | 'OPTIONAL' | 'REQUIRED_ON_SITE' | 'REQUIRED_ALL';
  allowedNetworkCidrs?: string[];
  branchNetworkCidrs?: Record<string, string[]>;
  networkVpnExceptionModes?: string[];
  networkFailurePolicy?: 'ALLOW_LOG' | 'WARN' | 'REQUIRE_ADDITIONAL_VERIFICATION' | 'FLAG_REVIEW' | 'BLOCK';
  deviceTrustMode?: 'OFF' | 'OPTIONAL_REGISTER' | 'REQUIRED_EXISTING' | 'REQUIRE_APPROVAL';
  maxRegisteredDevicesPerEmployee?: number;
  autoTrustFirstDevice?: boolean;
  requireApprovalForNewDevice?: boolean;
  deviceTrustExpiryDays?: number | null;
  geofenceBoundaryToleranceMeters?: number;
  selfieRetentionDays?: number;
  selfieChallengeRequired?: boolean;
  selfieChallengeTtlSeconds?: number;
  selfieRequireLiveCapture?: boolean;
  selfieAllowAccessibilityFallback?: boolean;
  livenessMode?: 'OFF' | 'RANDOMIZED_PROMPT' | 'PROVIDER';
  livenessMinConfidence?: number;
  livenessInconclusivePolicy?: 'FLAG_REVIEW' | 'BLOCK';
  riskPolicy?: Record<string, unknown>;
  makerChecker?: Record<string, unknown>;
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

    const [rawRosterEntry, assignments, defaultShift, pinnedVer, pinnedShiftRow] = await Promise.all([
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
      !opts?.useCurrentShiftVersion && opts?.pinnedShiftId && typeof db.hrmsShiftDefinition?.findFirst === 'function'
        ? db.hrmsShiftDefinition
            .findFirst({ where: { id: opts.pinnedShiftId, workspaceId } })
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
      (!opts?.useCurrentShiftVersion && pinnedShiftRow ? pinnedShiftRow : null) ||
      (rosterEntry?.shift && !rosterEntry.shift.deletedAt
        ? rosterEntry.shift
        : rotationPatternShift || matchedAssignment?.shift || defaultShift);

    const pinnedSnap = pinnedVer?.snapshot && typeof pinnedVer.snapshot === 'object' ? (pinnedVer.snapshot as Record<string, any>) : null;
    const picked = pinnedSnap ? { ...basePicked, ...pinnedSnap, id: pinnedVer.shiftId, currentVersion: pinnedVer.version } : basePicked;

    const wsWeeklyOffs = parseIntArray(meta.settings?.weeklyHolidays, [6, 7]);
    const wsRulesRaw = parseJsonSafe<Record<string, unknown>>(meta.settings?.attendanceRules, {});
    const wsGrace = Number(wsRulesRaw.graceMinutes);
    const wsBreak = Number(wsRulesRaw.breakMinutes);
    const wsPaidBreak = Number(wsRulesRaw.paidBreakMinutes);
    const effectiveWsGrace = Number.isFinite(wsGrace) && wsGrace >= 0 && wsGrace <= 180 ? Math.round(wsGrace) : 15;
    const effectiveWsBreak = Number.isFinite(wsBreak) && wsBreak >= 0 && wsBreak <= 240 ? Math.round(wsBreak) : 60;
    const effectiveWsPaidBreak =
      Number.isFinite(wsPaidBreak) && wsPaidBreak >= 0 && wsPaidBreak <= 240 ? Math.round(wsPaidBreak) : 0;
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
          breakMinutes: effectiveWsBreak,
          paidBreakMinutes: effectiveWsPaidBreak,
          graceMinutes: effectiveWsGrace,
          earlyDepartureGraceMinutes: 0,
          minWorkMinutes: Math.max(240, rawWsSpan - Math.max(0, effectiveWsBreak - effectiveWsPaidBreak)),
          halfDayMinutes: null,
          maxDailyWorkMinutes: null,
          overtimeThresholdMinutes: Math.max(240, rawWsSpan - Math.max(0, effectiveWsBreak - effectiveWsPaidBreak)),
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

  /** Resolves operational dateKey (handling overnight shifts, pinned open sessions, and distinct shift timezones cleanly). */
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

    const recordSelect = {
      id: true,
      checkInAt: true,
      checkOutAt: true,
      shiftId: true,
      shiftVersion: true,
      sessions: { where: { endedAt: null }, select: { id: true, sessionType: true, startedAt: true } },
    };

    const isOpenRecord = (rec: any): boolean =>
      Boolean(
        rec?.checkInAt &&
          (!rec.checkOutAt || (Array.isArray(rec.sessions) && rec.sessions.some((s: any) => !s?.endedAt))),
      );

    const [openYesterday, todayRecord, todayShiftRes, yesterdayShiftRes] = await Promise.all([
      db.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date: yDate } },
        select: recordSelect as any,
      }),
      db.attendanceRecord.findUnique({
        where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date: roughDateUtc } },
        select: recordSelect as any,
      }),
      this.resolveEffectiveShift(workspaceId, employee, roughDateKey, wsMeta, db),
      this.resolveEffectiveShift(workspaceId, employee, yesterdayKey, wsMeta, db),
    ]);

    const resolvedOpenYesterdayShift =
      isOpenRecord(openYesterday) && (openYesterday as any)?.shiftId && (openYesterday as any).shiftId !== yesterdayShiftRes.shift.id
        ? await this.resolveEffectiveShift(workspaceId, employee, yesterdayKey, wsMeta, db, {
            pinnedShiftId: (openYesterday as any).shiftId,
            pinnedShiftVersion: (openYesterday as any).shiftVersion ?? null,
          })
        : yesterdayShiftRes;

    const roughYesterdayTz = resolveTimeZone(resolvedOpenYesterdayShift.shift.timezone || wsMeta.timezone);
    const keepRoughOpenOvernight =
      action !== 'CHECK_IN' &&
      isOpenRecord(openYesterday) &&
      (resolvedOpenYesterdayShift.shift.isOvernight
        ? resolveOperationalDateKey(timestamp, roughYesterdayTz, resolvedOpenYesterdayShift.shift) === yesterdayKey
        : true);

    const primaryShiftTz = resolveTimeZone(todayShiftRes.shift.timezone || wsMeta.timezone);
    const shiftCalKey = keepRoughOpenOvernight ? roughDateKey : formatDateKeyInTz(timestamp, primaryShiftTz);

    let calKey = roughDateKey;
    let prevKey = yesterdayKey;
    let calShiftRes = todayShiftRes;
    let prevShiftRes = resolvedOpenYesterdayShift;
    let openPrevRec: any = openYesterday;
    let calRec: any = todayRecord;

    if (shiftCalKey !== roughDateKey) {
      const sCalUtc = dateKeyToUtcDate(shiftCalKey);
      const sPrevUtc = dateKeyToUtcDate(shiftCalKey);
      sPrevUtc.setUTCDate(sPrevUtc.getUTCDate() - 1);
      const sPrevKey = sPrevUtc.toISOString().slice(0, 10);

      calKey = shiftCalKey;
      prevKey = sPrevKey;

      if (shiftCalKey === yesterdayKey) {
        calShiftRes = resolvedOpenYesterdayShift;
        calRec = openYesterday;
        const [prevRecFetched, prevShiftFetched] = await Promise.all([
          db.attendanceRecord.findUnique({
            where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date: sPrevUtc } },
            select: recordSelect as any,
          }),
          this.resolveEffectiveShift(workspaceId, employee, sPrevKey, wsMeta, db),
        ]);
        openPrevRec = prevRecFetched;
        prevShiftRes = prevShiftFetched;
      } else {
        const [prevRecFetched, calRecFetched, calShiftFetched, prevShiftFetched] = await Promise.all([
          db.attendanceRecord.findUnique({
            where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date: sPrevUtc } },
            select: recordSelect as any,
          }),
          db.attendanceRecord.findUnique({
            where: { workspaceId_employeeId_date: { workspaceId, employeeId: employee.id, date: sCalUtc } },
            select: recordSelect as any,
          }),
          this.resolveEffectiveShift(workspaceId, employee, shiftCalKey, wsMeta, db),
          this.resolveEffectiveShift(workspaceId, employee, sPrevKey, wsMeta, db),
        ]);
        openPrevRec = prevRecFetched;
        calRec = calRecFetched;
        calShiftRes = calShiftFetched;
        prevShiftRes = prevShiftFetched;
      }
    }

    if (isOpenRecord(openPrevRec) && openPrevRec?.shiftId && openPrevRec.shiftId !== prevShiftRes.shift.id) {
      prevShiftRes = await this.resolveEffectiveShift(workspaceId, employee, prevKey, wsMeta, db, {
        pinnedShiftId: openPrevRec.shiftId,
        pinnedShiftVersion: openPrevRec.shiftVersion ?? null,
      });
    }
    if (action === 'CHECK_OUT' && isOpenRecord(calRec) && calRec?.shiftId && calRec.shiftId !== calShiftRes.shift.id) {
      calShiftRes = await this.resolveEffectiveShift(workspaceId, employee, calKey, wsMeta, db, {
        pinnedShiftId: calRec.shiftId,
        pinnedShiftVersion: calRec.shiftVersion ?? null,
      });
    }

    const todayShift = calShiftRes.shift;
    const prevShiftTz = resolveTimeZone(prevShiftRes.shift.timezone || wsMeta.timezone);
    const todayShiftTz = resolveTimeZone(todayShift.timezone || wsMeta.timezone);
    const yesterdayResKey = resolveOperationalDateKey(timestamp, prevShiftTz, prevShiftRes.shift);
    const prevAnchors = buildShiftWindowAnchors(prevShiftRes.shift, prevKey);
    const prevClosedCleanly = Boolean(openPrevRec?.checkInAt && openPrevRec?.checkOutAt && !isOpenRecord(openPrevRec));

    let mapToYesterday = false;
    if (action === 'CHECK_IN') {
      // Fresh after-midnight check-ins only join yesterday's overnight shift while that shift occurrence is still active (<= shift end)
      mapToYesterday =
        Boolean(prevShiftRes.shift.isOvernight) &&
        yesterdayResKey === prevKey &&
        !prevClosedCleanly &&
        timestamp.getTime() <= prevAnchors.endAnchor.getTime();
    } else {
      if (action === 'CHECK_OUT' && isOpenRecord(calRec) && !isOpenRecord(openPrevRec)) {
        mapToYesterday = false;
      } else if (
        yesterdayResKey === prevKey &&
        prevShiftRes.shift.isOvernight &&
        !(action === 'CHECK_OUT' && prevClosedCleanly)
      ) {
        mapToYesterday = true;
      } else if (isOpenRecord(openPrevRec) && !calRec?.checkInAt) {
        const lateContinuationDeadlineMs = prevAnchors.endAnchor.getTime() + 8 * 3600_000;
        if (timestamp.getTime() <= lateContinuationDeadlineMs) {
          mapToYesterday = true;
        }
      }
    }

    const dateKey = mapToYesterday
      ? prevKey
      : action === 'CHECK_IN' || (action === 'CHECK_OUT' && isOpenRecord(calRec)) || prevClosedCleanly
        ? calKey
        : resolveOperationalDateKey(timestamp, todayShiftTz, todayShift);

    const finalShiftRes =
      dateKey === calKey
        ? calShiftRes
        : dateKey === prevKey
          ? prevShiftRes
          : await this.resolveEffectiveShift(workspaceId, employee, dateKey, wsMeta, db);

    return {
      dateKey,
      dateUtc: dateKeyToUtcDate(dateKey),
      shift: finalShiftRes.shift,
      timeZone: resolveTimeZone(finalShiftRes.shift.timezone || wsMeta.timezone),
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
  private async computeDayCalculation(
    workspaceId: string,
    employeeId: string,
    dateKey: string,
    options?: {
      actorId?: string | null;
      overrideCheckInAt?: Date | null;
      overrideCheckOutAt?: Date | null;
      overrideStatus?: string | null;
      overrideWorkMode?: string | null;
      overrideSessions?: Array<{
        id?: string;
        sessionType: string;
        breakCategory?: string | null;
        isPaidBreak?: boolean;
        startedAt: Date;
        endedAt: Date | null;
        workMode?: string;
        geofenceStatus?: string | null;
        distanceMeters?: number | null;
        locationFlags?: string | null;
      }> | null;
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

    const [shiftRes, rawPolicy, holidays, approvedLeavesRaw, approvedRequests, locStamp, periodRow, payrollSettingsRow, finalizedCoveringRun] = await Promise.all([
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
            where: { workspaceId, periodKey: dateKey.slice(0, 7) },
            select: { id: true, version: true, status: true, periodKey: true },
          })
        : Promise.resolve(null),
      typeof (db as any).hrmsPayrollSettings?.findUnique === 'function'
        ? (db as any).hrmsPayrollSettings
            .findUnique({ where: { workspaceId }, select: { overtimePayWithCompOffAllowed: true } })
            .catch(() => null)
        : Promise.resolve(null),
      typeof (db as any).hrmsPayrollRun?.findFirst === 'function'
        ? (db as any).hrmsPayrollRun
            .findFirst({
              where: {
                workspaceId,
                status: 'FINALIZED',
                reversedByRunId: null,
                periodStart: { lte: dateUtc },
                periodEnd: { gte: dateUtc },
                OR: [
                  { items: { some: { employeeId } } },
                  { items: { none: {} } },
                ],
              },
              select: { id: true, periodKey: true },
            })
            .catch(() => null)
        : Promise.resolve(null),
    ]);
    const lockedPeriod =
      periodRow?.status === 'LOCKED'
        ? periodRow
        : finalizedCoveringRun
          ? { id: finalizedCoveringRun.id, periodKey: finalizedCoveringRun.periodKey, payrollRunId: finalizedCoveringRun.id }
          : null;
    const isClosingPeriod = periodRow?.status === 'CLOSING' || periodRow?.status === 'PENDING_APPROVAL';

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

    const dualOtCompOffAllowed = payrollSettingsRow?.overtimePayWithCompOffAllowed ?? false;
    const approvedOtReqMins = approvedRequests
      .filter(
        (r: any) =>
          r.requestType === 'OVERTIME' &&
          r.targetDate &&
          r.targetDate.toISOString().slice(0, 10) === dateKey &&
          (!r.grantCompOff || dualOtCompOffAllowed),
      )
      .reduce((acc, r: any) => acc + Math.max(0, Number(r.approvedMinutes ?? r.requestedMinutes ?? 0)), 0);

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

    const effectiveSessionsSource = options?.overrideSessions
      ? options.overrideSessions
      : (existing?.sessions || []).map((s) => ({
          id: s.id,
          sessionType: s.sessionType,
          breakCategory: (s as any).breakCategory ?? null,
          startedAt: s.startedAt,
          endedAt: s.endedAt,
          workMode: s.workMode,
          locationId: (s as any).locationId ?? null,
          fieldVisitId: (s as any).fieldVisitId ?? null,
          isPayableTravel: (s as any).isPayableTravel ?? true,
          notes: (s as any).notes ?? null,
          geofenceStatus: s.geofenceStatus,
          distanceMeters: s.distanceMeters,
          locationFlags: s.locationFlags,
        }));

    const openWorkSess = effectiveSessionsSource.find((s) => s.sessionType !== 'BREAK' && !s.endedAt);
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
      approvedOtReqMins <= 0 &&
      !options?.overrideStatus
    ) {
      return null;
    }

    const preferredWorkMode = options?.overrideWorkMode
      ? options.overrideWorkMode
      : wfhApproved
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
      timeZone: resolveTimeZone(shift.timezone || wsMeta.timezone),
      now: options?.now || new Date(),
      rawCheckInAt: rawIn,
      rawCheckOutAt: rawOut,
      effectiveCheckInAt: effIn,
      effectiveCheckOutAt: effOut,
      sessions: effectiveSessionsSource.map((s) => ({
        id: s.id || 'preview',
        sessionType: s.sessionType,
        breakCategory: s.breakCategory ?? null,
        startedAt: s.startedAt,
        endedAt: s.endedAt,
        workMode: s.workMode || preferredWorkMode,
        locationId: (s as any).locationId ?? null,
        fieldVisitId: (s as any).fieldVisitId ?? null,
        isPayableTravel: (s as any).isPayableTravel ?? true,
        notes: (s as any).notes ?? null,
        geofenceStatus: s.geofenceStatus ?? null,
        distanceMeters: s.distanceMeters ?? null,
        locationFlags: s.locationFlags ?? null,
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

    if (
      options?.overrideStatus &&
      !options?.overrideCheckInAt &&
      !options?.overrideCheckOutAt &&
      !['PRESENT', 'REMOTE'].includes(options.overrideStatus.toUpperCase())
    ) {
      const upperStatus = options.overrideStatus.toUpperCase();
      (calc as any).status = upperStatus;
      calc.payableUnits =
        upperStatus === 'ABSENT'
          ? 0
          : upperStatus === 'HALF_DAY'
            ? 0.5
            : upperStatus === 'HOLIDAY' || upperStatus === 'WEEKLY_OFF' || upperStatus === 'ON_LEAVE'
              ? 1
              : calc.payableUnits;
    }

    return {
      db,
      employee,
      wsMeta,
      dateUtc,
      existing,
      shift,
      policy,
      lockedPeriod,
      isClosingPeriod,
      periodRow,
      rawIn,
      regApproved,
      calc,
    };
  }

  /**
   * Side-effect-free simulation of attendance recalculation returning Before vs After diff.
   */
  async previewEmployeeDay(
    workspaceId: string,
    employeeId: string,
    dateKey: string,
    options?: {
      overrideCheckInAt?: Date | null;
      overrideCheckOutAt?: Date | null;
      overrideStatus?: string | null;
      overrideWorkMode?: string | null;
      overrideSessions?: Array<{
        id?: string;
        sessionType: string;
        breakCategory?: string | null;
        isPaidBreak?: boolean;
        startedAt: Date;
        endedAt: Date | null;
        workMode?: string;
      }> | null;
      regularized?: boolean;
      includePayrollEstimate?: boolean;
    },
  ) {
    const computed = await this.computeDayCalculation(workspaceId, employeeId, dateKey, {
      ...options,
      createIfMissing: true,
    });
    if (!computed) return null;

    const { db, employee, existing, shift, policy, lockedPeriod, isClosingPeriod, periodRow, calc } = computed;

    let payrollMeta: { currency: string; dailyRate: number; source: string } | null = null;
    if (options?.includePayrollEstimate && typeof (db as any).hrmsEmployeeCompensation?.findFirst === 'function') {
      const comp = await (db as any).hrmsEmployeeCompensation
        .findFirst({
          where: {
            workspaceId,
            employeeId,
            status: 'ACTIVE',
            effectiveFrom: { lte: dateKeyToUtcDate(dateKey) },
            OR: [{ effectiveTo: null }, { effectiveTo: { gte: dateKeyToUtcDate(dateKey) } }],
          },
          orderBy: { version: 'desc' },
          select: { currency: true, dailyRate: true, monthlyGross: true },
        })
        .catch(() => null);
      if (comp) {
        const pSettings =
          typeof (db as any).hrmsPayrollSettings?.findUnique === 'function'
            ? await (db as any).hrmsPayrollSettings
                .findUnique({ where: { workspaceId }, select: { lopDayBasis: true, standardWorkingDays: true } })
                .catch(() => null)
            : null;
        const yr = Number(dateKey.slice(0, 4));
        const mo = Number(dateKey.slice(5, 7));
        const calDays = Number.isFinite(yr) && Number.isFinite(mo) ? new Date(Date.UTC(yr, mo, 0)).getUTCDate() : 30;
        const divDays = resolveProrationBasisDays({
          lopDayBasis: String(pSettings?.lopDayBasis || 'CALENDAR_DAYS'),
          calendarDaysInPeriod: calDays,
          standardWorkingDays: Number(pSettings?.standardWorkingDays || 26),
        });
        const daily = comp.dailyRate
          ? Number(comp.dailyRate)
          : comp.monthlyGross
            ? Math.round((Number(comp.monthlyGross) / Math.max(1, divDays)) * 100) / 100
            : 0;
        if (daily > 0) {
          payrollMeta = {
            currency: comp.currency || 'INR',
            dailyRate: daily,
            source: 'HRMS_ACTIVE_COMPENSATION',
          };
        }
      }
    }

    const toPayEstimate = (units: number) =>
      payrollMeta
        ? {
            currency: payrollMeta.currency,
            dailyRate: payrollMeta.dailyRate,
            estimatedPay: roundDec(dec(units).times(dec(payrollMeta.dailyRate)), 2).toNumber(),
            source: payrollMeta.source,
          }
        : null;

    const before: AttendanceComparisonState = existing
      ? {
          status: existing.status,
          workMode: existing.workMode,
          checkInAt: existing.checkInAt ? existing.checkInAt.toISOString() : null,
          checkOutAt: existing.checkOutAt ? existing.checkOutAt.toISOString() : null,
          workMinutes: existing.workMinutes,
          expectedMinutes: existing.expectedMinutes,
          breakMinutes: existing.breakMinutes,
          paidBreakMinutes: existing.paidBreakMinutes,
          unpaidBreakMinutes: existing.unpaidBreakMinutes,
          lateMinutes: existing.lateMinutes,
          earlyLeaveMinutes: existing.earlyLeaveMinutes,
          undertimeMinutes: existing.undertimeMinutes,
          overtimeMinutes: existing.overtimeMinutes,
          approvedOvertimeMinutes: existing.approvedOvertimeMinutes,
          payableUnits: Number(existing.payableUnits ?? 0),
          discrepancyCode: existing.discrepancyCode ?? null,
          discrepancyStatus: existing.discrepancyStatus,
          verificationStatus: existing.verificationStatus,
          shiftId: existing.shiftId ?? null,
          shiftName: shift.name,
          shiftVersion: (existing as any).shiftVersion ?? shift.shiftVersion ?? null,
          policyId: (existing.calculationMeta as any)?.policyId ?? policy.policyId ?? null,
          policyVersion: (existing.calculationMeta as any)?.policyVersion ?? policy.policyVersion ?? null,
          payrollImpactEstimate: toPayEstimate(Number(existing.payableUnits ?? 0)),
        }
      : {
          status: 'ABSENT',
          workMode: employee.workMode || 'ON_SITE',
          checkInAt: null,
          checkOutAt: null,
          workMinutes: 0,
          expectedMinutes: calc.expectedMinutes,
          breakMinutes: 0,
          paidBreakMinutes: 0,
          unpaidBreakMinutes: 0,
          lateMinutes: 0,
          earlyLeaveMinutes: 0,
          undertimeMinutes: 0,
          overtimeMinutes: 0,
          approvedOvertimeMinutes: 0,
          payableUnits: 0,
          discrepancyCode: null,
          discrepancyStatus: 'NONE',
          verificationStatus: 'NONE',
          shiftId: shift.id,
          shiftName: shift.name,
          shiftVersion: shift.shiftVersion ?? null,
          policyId: policy.policyId ?? null,
          policyVersion: policy.policyVersion ?? null,
          payrollImpactEstimate: toPayEstimate(0),
        };

    const after: AttendanceComparisonState = {
      status: calc.status,
      workMode: calc.workMode,
      checkInAt: calc.checkInAt ? calc.checkInAt.toISOString() : null,
      checkOutAt: calc.checkOutAt ? calc.checkOutAt.toISOString() : null,
      workMinutes: calc.workMinutes,
      expectedMinutes: calc.expectedMinutes,
      breakMinutes: calc.breakMinutes,
      paidBreakMinutes: calc.paidBreakMinutes,
      unpaidBreakMinutes: calc.unpaidBreakMinutes,
      lateMinutes: calc.lateMinutes,
      earlyLeaveMinutes: calc.earlyLeaveMinutes,
      undertimeMinutes: calc.undertimeMinutes,
      overtimeMinutes: calc.overtimeMinutes,
      approvedOvertimeMinutes: calc.approvedOvertimeMinutes,
      payableUnits: calc.payableUnits,
      discrepancyCode: calc.discrepancyCode ?? null,
      discrepancyStatus: calc.discrepancyStatus,
      verificationStatus: existing?.verificationStatus || 'NONE',
      shiftId: shift.id,
      shiftName: shift.name,
      shiftVersion: shift.shiftVersion ?? null,
      policyId: policy.policyId ?? null,
      policyVersion: policy.policyVersion ?? null,
      payrollImpactEstimate: toPayEstimate(calc.payableUnits),
    };

    const diff = buildBeforeAfterDiff(before, after);
    return {
      dateKey,
      employeeId,
      existingRecordId: existing?.id ?? null,
      existingSnapshotHash: computeAttendanceStateHash(existing || null),
      diff,
      shift: {
        id: shift.id,
        name: shift.name,
        code: shift.code,
        version: shift.shiftVersion ?? null,
      },
      policy: {
        id: policy.policyId ?? null,
        name: policy.policyName ?? null,
        code: policy.policyCode ?? null,
        version: policy.policyVersion ?? null,
        makerChecker: policy.makerChecker || null,
      },
      period: {
        periodKey: dateKey.slice(0, 7),
        status: periodRow?.status || 'OPEN',
        isLocked: Boolean(existing?.payrollLockedAt || (existing as any)?.periodLockedAt || lockedPeriod),
        isClosing: Boolean(isClosingPeriod),
        version: periodRow?.version ?? null,
      },
    };
  }

  async recalculateEmployeeDay(
    workspaceId: string,
    employeeId: string,
    dateKey: string,
    options?: {
      actorId?: string | null;
      overrideCheckInAt?: Date | null;
      overrideCheckOutAt?: Date | null;
      overrideStatus?: string | null;
      overrideWorkMode?: string | null;
      overrideSessions?: Array<{
        id?: string;
        sessionType: string;
        breakCategory?: string | null;
        isPaidBreak?: boolean;
        startedAt: Date;
        endedAt: Date | null;
        workMode?: string;
      }> | null;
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
    const computed = await this.computeDayCalculation(workspaceId, employeeId, dateKey, options);
    if (!computed) return null;
    const { db, employee, dateUtc, existing, shift, lockedPeriod, rawIn, regApproved, calc } = computed;

    // Freeze Lock Check: if already locked inside a FINALIZED payroll run or LOCKED attendance period, emit Retro Adjustment instead of mutating!
    if (existing?.payrollLockedAt || (existing as any)?.periodLockedAt || lockedPeriod) {
      const prevPayableDec = dec(existing?.payableUnits ?? 0);
      const nextPayableDec = dec(calc.payableUnits);
      const prevOtHrsDec = roundDec(dec(existing?.approvedOvertimeMinutes ?? 0).dividedBy(60), 2);
      const nextOtHrsDec = roundDec(dec(calc.approvedOvertimeMinutes ?? 0).dividedBy(60), 2);
      const deltaPayableDec = roundDec(nextPayableDec.minus(prevPayableDec), 4);
      const deltaOtDec = roundDec(nextOtHrsDec.minus(prevOtHrsDec), 2);
      const prevPayable = roundDec(prevPayableDec, 4).toNumber();
      const nextPayable = roundDec(nextPayableDec, 4).toNumber();
      const prevOtHrs = prevOtHrsDec.toNumber();
      const nextOtHrs = nextOtHrsDec.toNumber();
      const deltaPayable = deltaPayableDec.toNumber();
      const deltaOt = deltaOtDec.toNumber();
      const nextCalcVer = (existing?.calculationVersion ?? 0) + 1;
      const sourcePeriodKey = dateKey.slice(0, 7);
      const minTarget = nextMonthPeriodKey(dateKey);
      const latestFinalizedRun =
        typeof (db as any).hrmsPayrollRun?.findFirst === 'function'
          ? await (db as any).hrmsPayrollRun
              .findFirst({
                where: {
                  workspaceId,
                  periodKey: { gte: minTarget },
                  status: 'FINALIZED',
                  reversedByRunId: null,
                },
                orderBy: { periodKey: 'desc' },
                select: { periodKey: true },
              })
              .catch(() => null)
          : null;
      const resolvedTargetPeriod = latestFinalizedRun?.periodKey
        ? nextMonthPeriodKey(`${latestFinalizedRun.periodKey}-01`)
        : minTarget;
      const idempKey = `retro:${existing?.id || `${employeeId}:${dateKey}`}:v${nextCalcVer}:${deltaPayable}:${deltaOt}`;

      if (deltaPayableDec.abs().greaterThan('0.00005') || deltaOtDec.abs().greaterThan('0.005')) {
        const retroRepo = (db as any).hrmsPayrollRetroAdjustment;
        if (typeof retroRepo?.findFirst === 'function') {
          const existingPending = existing?.id
            ? await retroRepo
                .findFirst({
                  where: {
                    workspaceId,
                    sourceAttendanceRecordId: existing.id,
                    status: 'PENDING_REVIEW',
                    reversalOfId: null,
                  },
                })
                .catch(() => null)
            : null;
          const deltaCategory =
            deltaOtDec.abs().greaterThan('0.005') && deltaPayableDec.abs().lessThanOrEqualTo('0.00005')
              ? 'OVERTIME_CHANGE'
              : 'ATTENDANCE_CHANGE';
          const deltaBreakdown = {
            dateKey,
            sourcePeriodKey,
            prevPayableDays: prevPayable,
            nextPayableDays: nextPayable,
            prevApprovedOvertimeHours: prevOtHrs,
            nextApprovedOvertimeHours: nextOtHrs,
            prevOvertimeCategory: (existing as any)?.overtimeCategory || null,
            nextOvertimeCategory: (calc as any).overtimeCategory || null,
          };
          if (existingPending) {
            await retroRepo
              .update({
                where: { id: existingPending.id },
                data: {
                  deltaPayableDays: roundDec(dec(existingPending.deltaPayableDays || 0).plus(deltaPayableDec), 4).toNumber(),
                  deltaLopDays: roundDec(dec(existingPending.deltaLopDays || 0).minus(deltaPayableDec), 4).toNumber(),
                  deltaOvertimeHours: roundDec(dec(existingPending.deltaOvertimeHours || 0).plus(deltaOtDec), 2).toNumber(),
                  deltaCategory,
                  deltaBreakdown,
                  reason: options?.reason || `Post-lock attendance correction (${dateKey})`,
                },
              })
              .catch(() => null);
          } else {
            await retroRepo
              .upsert({
                where: { workspaceId_idempotencyKey: { workspaceId, idempotencyKey: idempKey } },
                create: {
                  workspaceId,
                  employeeId,
                  sourceAttendanceRecordId: existing?.id || null,
                  sourceRunId: existing?.payrollRunId || null,
                  sourcePeriodKey,
                  targetPeriodKey: resolvedTargetPeriod,
                  idempotencyKey: idempKey,
                  deltaCategory,
                  deltaBreakdown,
                  deltaPayableDays: deltaPayable,
                  deltaLopDays: roundDec(deltaPayableDec.negated(), 4).toNumber(),
                  deltaOvertimeHours: deltaOt,
                  deltaAmount: 0,
                  reason: options?.reason || `Post-lock attendance recalculation (${dateKey})`,
                  createdById: options?.actorId || null,
                },
                update: {},
              })
              .catch(() => null);
          }
          await this.outbox
            ?.recordEvent(
              {
                eventType: 'hrms.payroll.retro_created',
                workspaceId,
                actorId: options?.actorId || null,
                resourceType: 'hrms_payroll_retro_adjustment',
                resourceId: existing?.id || employeeId,
                data: {
                  employeeId,
                  dateKey,
                  sourcePeriodKey,
                  targetPeriodKey: resolvedTargetPeriod,
                  deltaPayableDays: deltaPayable,
                  deltaOvertimeHours: deltaOt,
                  deltaCategory,
                },
              },
              options?.prismaTx,
            )
            ?.catch(() => null);
        }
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
      overtimeCategory: (calc as any).overtimeCategory ?? null,
      weekdayOvertimeMinutes: (calc as any).weekdayOvertimeMinutes ?? 0,
      weekendOvertimeMinutes: (calc as any).weekendOvertimeMinutes ?? 0,
      holidayOvertimeMinutes: (calc as any).holidayOvertimeMinutes ?? 0,
      nightOvertimeMinutes: (calc as any).nightOvertimeMinutes ?? 0,
      nightWorkMinutes: (calc as any).nightWorkMinutes ?? 0,
      paidLeaveMinutes: calc.paidLeaveMinutes,
      unpaidLeaveMinutes: calc.unpaidLeaveMinutes,
      payableUnits: calc.payableUnits,
      leaveConflictStatus: (calc as any).leaveConflictStatus ?? 'NONE',
      leaveConflictSummary: ((calc as any).leaveConflictSummary ?? undefined) as any,
      fieldWorkMinutes: calc.fieldWorkMinutes ?? 0,
      travelMinutes: calc.travelMinutes ?? 0,
      officeMinutes: calc.officeMinutes ?? 0,
      waitingMinutes: calc.waitingMinutes ?? 0,
      unclassifiedFieldMinutes: calc.unclassifiedFieldMinutes ?? 0,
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
      if (options?.regularized && options.overrideCheckOutAt && typeof (db as any).attendanceSession?.update === 'function') {
        // An approved check-out ends what was still running, otherwise the person keeps showing as checked in
        const endedAt = options.overrideCheckOutAt;
        for (const open of (existing.sessions || []).filter((x: any) => !x.endedAt && x.id && new Date(x.startedAt).getTime() < endedAt.getTime())) {
          await db.attendanceSession.update({
            where: { id: open.id },
            data: { endedAt, durationMinutes: Math.max(0, Math.round((endedAt.getTime() - new Date(open.startedAt).getTime()) / 60_000)) },
          });
        }
      }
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

    const [existingRecords, approvedLeaves, approvedWorkforce] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where: {
          workspaceId,
          date: { gte: startUtc, lte: endUtc },
          ...(options?.employeeIds?.length ? { employeeId: { in: options.employeeIds } } : {}),
        },
        select: { employeeId: true, date: true },
      }),
      this.prisma.leaveRequest.findMany({
        where: {
          workspaceId,
          status: 'APPROVED',
          startDate: { lte: endUtc },
          endDate: { gte: startUtc },
          ...(options?.employeeIds?.length ? { employeeId: { in: options.employeeIds } } : {}),
        },
        select: { employeeId: true, startDate: true, endDate: true },
      }),
      typeof (this.prisma as any).hrmsWorkforceRequest?.findMany === 'function'
        ? (this.prisma as any).hrmsWorkforceRequest
            .findMany({
              where: {
                workspaceId,
                status: 'APPROVED',
                requestType: { in: ['WORK_FROM_HOME', 'ON_DUTY', 'OVERTIME', 'ATTENDANCE_REGULARIZATION'] },
                targetDate: { lte: endUtc },
                OR: [{ endDate: null }, { endDate: { gte: startUtc } }],
                ...(options?.employeeIds?.length ? { employeeId: { in: options.employeeIds } } : {}),
              },
              select: { employeeId: true, targetDate: true, endDate: true },
            })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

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
    for (const wr of approvedWorkforce || []) {
      if (!wr.targetDate) continue;
      const wStart = new Date(wr.targetDate).toISOString().slice(0, 10);
      const wEnd = new Date(wr.endDate || wr.targetDate).toISOString().slice(0, 10);
      if (wEnd < keys[0] || wStart > keys[keys.length - 1]) continue;
      for (const k of eachDateKey(wStart < keys[0] ? keys[0] : wStart, wEnd > keys[keys.length - 1] ? keys[keys.length - 1] : wEnd)) {
        targetPairs.add(`${wr.employeeId}::${k}`);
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
    const platformPolicy =
      typeof (this.entitlements as any)?.getAttendancePlatformPolicy === 'function'
        ? await this.entitlements!.getAttendancePlatformPolicy().catch(() => null)
        : null;
    const effLimits =
      typeof (this.entitlements as any)?.getEffectiveAttendanceLimits === 'function'
        ? await this.entitlements!.getEffectiveAttendanceLimits(workspaceId).catch(() => null)
        : null;
    const governance =
      typeof (this.entitlements as any)?.getWorkspaceAttendanceGovernance === 'function'
        ? await this.entitlements!.getWorkspaceAttendanceGovernance(workspaceId).catch(() => null)
        : null;

    const platformAllowedMethods = Array.isArray(platformPolicy?.allowedMethods)
      ? platformPolicy.allowedMethods
      : [...ATTENDANCE_PLATFORM_METHODS];
    const workspaceDisallowedSet = new Set<string>(
      (effLimits?.restrictions?.disallowedMethods || []).map((m: string) => String(m).toUpperCase()),
    );
    const configuredMethods = Array.isArray(rules.allowedMethods)
      ? (rules.allowedMethods as string[]).map((m) => String(m).toUpperCase())
      : [...ATTENDANCE_PLATFORM_METHODS];
    const effectiveAllowedMethods = configuredMethods.filter(
      (m) => platformAllowedMethods.includes(m) && !workspaceDisallowedSet.has(m),
    );
    const maxPlatformRetention = effLimits?.locationRetentionDaysMax ?? platformPolicy?.maxLocationRetentionDays ?? 90;
    const rawLocationPolicy = (rules.locationPolicy && typeof rules.locationPolicy === 'object' ? rules.locationPolicy : {}) as Record<string, any>;
    const rawRetention = Number(rawLocationPolicy.retentionDays ?? Math.min(30, maxPlatformRetention));
    const clampedRetention = Math.min(
      maxPlatformRetention,
      Math.max(1, Number.isFinite(rawRetention) ? Math.round(rawRetention) : 30),
    );
    const consentLocked = Boolean(platformPolicy?.locationConsentRequired || effLimits?.restrictions?.forceLocationConsentRequired);
    const consentRequired = consentLocked || rawLocationPolicy.consentRequired === true;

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

    const maxPlatformSelfieRetention =
      effLimits?.selfieRetentionDaysMax ?? (platformPolicy as any)?.maxSelfieRetentionDays ?? 90;
    const rawSelfieRet = rules.selfieRetentionDays != null ? Number(rules.selfieRetentionDays) : maxPlatformSelfieRetention;
    const clampedSelfieRetention = Math.min(
      maxPlatformSelfieRetention,
      Math.max(1, Number.isFinite(rawSelfieRet) ? Math.round(rawSelfieRet) : maxPlatformSelfieRetention),
    );

    const configuredOfflineMax = Number(rules.offlineMaxAgeHours ?? 72);
    const platformMaxOffline = effLimits?.offlineMaxHours ?? platformPolicy?.defaultOfflineMaxHours ?? 72;
    const maxTrustedDevices = effLimits?.trustedDevicesPerEmployeeMax ?? (platformPolicy as any)?.maxTrustedDevicesPerEmployee ?? 5;
    const configuredDevicesMax = Number(rules.maxRegisteredDevicesPerEmployee ?? 3);

    const floorMockLock = Boolean((platformPolicy as any)?.enforceMockLocationBlock || effLimits?.restrictions?.forceMockLocationBlock);
    const effectiveMockPolicy = floorMockLock ? 'BLOCK' : (rules.mockLocationPolicy || 'BLOCK');
    const platformDtFloor = ((effLimits?.restrictions?.minDeviceTrustMode as DeviceTrustFloorMode | undefined) ||
      ((platformPolicy as any)?.minDeviceTrustMode as DeviceTrustFloorMode | undefined) ||
      'OFF') as DeviceTrustFloorMode;
    const configuredDtMode = (rules.deviceTrustMode || 'OFF') as DeviceTrustFloorMode;
    const effectiveDeviceTrustMode =
      (DEVICE_TRUST_FLOOR_RANK[configuredDtMode] ?? 0) >= (DEVICE_TRUST_FLOOR_RANK[platformDtFloor] ?? 0)
        ? configuredDtMode
        : platformDtFloor;
    const selfieChallengeLocked = Boolean((platformPolicy as any)?.requireSelfieChallenge);
    const effectiveSelfieChallenge = selfieChallengeLocked || rules.selfieChallengeRequired === true;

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
      unresolvedPunchPolicy: normalizeUnresolvedPunchPolicy(rules.unresolvedPunchPolicy),
      implicitBreakMinWorkedMinutes:
        rules.implicitBreakMinWorkedMinutes !== undefined && rules.implicitBreakMinWorkedMinutes !== null
          ? Number(rules.implicitBreakMinWorkedMinutes)
          : null,
      selfieRetentionDays: clampedSelfieRetention,
      maxPlatformSelfieRetentionDays: maxPlatformSelfieRetention,
      verificationCombinations:
        rules.verificationCombinations && typeof rules.verificationCombinations === 'object' ? rules.verificationCombinations : {},
      checkOutVerificationCombinations:
        rules.checkOutVerificationCombinations && typeof rules.checkOutVerificationCombinations === 'object'
          ? rules.checkOutVerificationCombinations
          : {},
      gpsMaxAgeSeconds: Number(rules.gpsMaxAgeSeconds ?? 900),
      gpsFutureSkewSeconds: Number(rules.gpsFutureSkewSeconds ?? 300),
      networkVerificationMode: rules.networkVerificationMode || 'OFF',
      allowedNetworkCidrs: Array.isArray(rules.allowedNetworkCidrs) ? rules.allowedNetworkCidrs : [],
      branchNetworkCidrs:
        rules.branchNetworkCidrs && typeof rules.branchNetworkCidrs === 'object' ? rules.branchNetworkCidrs : {},
      networkVpnExceptionModes: Array.isArray(rules.networkVpnExceptionModes)
        ? rules.networkVpnExceptionModes
        : ['REMOTE', 'WFH', 'FIELD'],
      networkFailurePolicy: rules.networkFailurePolicy || 'REQUIRE_ADDITIONAL_VERIFICATION',
      deviceTrustMode: effectiveDeviceTrustMode,
      maxRegisteredDevicesPerEmployee: Math.min(configuredDevicesMax, maxTrustedDevices),
      autoTrustFirstDevice: rules.autoTrustFirstDevice !== false,
      requireApprovalForNewDevice: rules.requireApprovalForNewDevice === true,
      deviceTrustExpiryDays: rules.deviceTrustExpiryDays != null ? Number(rules.deviceTrustExpiryDays) : null,
      geofenceBoundaryToleranceMeters: Number(rules.geofenceBoundaryToleranceMeters ?? 0),
      selfieChallengeRequired: effectiveSelfieChallenge,
      selfieChallengeTtlSeconds: Number(rules.selfieChallengeTtlSeconds ?? 180),
      selfieRequireLiveCapture: rules.selfieRequireLiveCapture === true,
      selfieAllowAccessibilityFallback: rules.selfieAllowAccessibilityFallback !== false,
      livenessMode: rules.livenessMode || 'OFF',
      livenessMinConfidence: Number(rules.livenessMinConfidence ?? 0.8),
      livenessInconclusivePolicy: rules.livenessInconclusivePolicy || 'FLAG_REVIEW',
      mockLocationPolicy: effectiveMockPolicy,
      checkOutVerificationPolicy: rules.checkOutVerificationPolicy || 'GPS_ONLY',
      riskPolicy: rules.riskPolicy && typeof rules.riskPolicy === 'object' ? rules.riskPolicy : undefined,
      makerChecker: rules.makerChecker && typeof rules.makerChecker === 'object' ? rules.makerChecker : undefined,
      lateDeduction: rules.lateDeduction || {
        enabled: false,
        thresholdMinutes: 15,
        latesPerHalfDay: 3,
        latesPerFullDay: 6,
      },
      approvalChainConfig,
      locationPolicy,
      platformPolicy,
      platformLocks: {
        locationConsentLocked: consentLocked,
        mockLocationBlockLocked: floorMockLock,
        minDeviceTrustMode: platformDtFloor,
        selfieChallengeLocked,
        maxOfflineMaxHours: platformMaxOffline,
        maxOfflineBatchSize: effLimits?.offlineBatchSizeMax ?? (platformPolicy as any)?.maxOfflineBatchSize ?? 200,
        maxLocationRetentionDays: maxPlatformRetention,
        maxSelfieRetentionDays: maxPlatformSelfieRetention,
        maxTrustedDevicesPerEmployee: maxTrustedDevices,
        maxBulkOperationRecords: effLimits?.bulkRecordsMax ?? (platformPolicy as any)?.maxBulkOperationRecords ?? 500,
        maxImportRows: effLimits?.importRowsMax ?? (platformPolicy as any)?.maxImportRows ?? 2000,
        maxPoliciesPerWorkspace: effLimits?.policiesMax ?? (platformPolicy as any)?.maxPoliciesPerWorkspace ?? 50,
        maxShiftsPerWorkspace: effLimits?.shiftsMax ?? (platformPolicy as any)?.maxShiftsPerWorkspace ?? 100,
        maxLocationsPerWorkspace: effLimits?.locationsMax ?? (platformPolicy as any)?.maxLocationsPerWorkspace ?? 200,
        workspaceDisallowedMethods: Array.from(workspaceDisallowedSet),
      },
      governance,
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
    const locks = (current as any).platformLocks || {};
    const disallowedByWorkspace = new Set<string>(locks.workspaceDisallowedMethods || []);
    const platformAllowed = new Set<string>(
      Array.isArray(current.platformPolicy?.allowedMethods)
        ? current.platformPolicy.allowedMethods.filter((m: string) => !disallowedByWorkspace.has(String(m).toUpperCase()))
        : [...ATTENDANCE_PLATFORM_METHODS].filter((m) => !disallowedByWorkspace.has(m)),
    );
    let nextAllowedMethods = current.allowedMethods;
    if (dto.allowedMethods !== undefined) {
      const requested = Array.from(new Set(dto.allowedMethods.map((m) => String(m).toUpperCase())));
      const disallowed = requested.filter((m) => !platformAllowed.has(m));
      if (disallowed.length) {
        throw new BadRequestException({
          code: 'METHOD_DISALLOWED_BY_PLATFORM',
          message: `Methods disallowed by platform or workspace governance: ${disallowed.join(', ')}`,
        });
      }
      nextAllowedMethods = requested;
    }

    const maxPlatformRetention = locks.maxLocationRetentionDays ?? current.platformPolicy?.maxLocationRetentionDays ?? 90;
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

    const maxPlatformOffline = locks.maxOfflineMaxHours ?? current.platformPolicy?.defaultOfflineMaxHours ?? 72;
    if (dto.offlineMaxAgeHours !== undefined && (dto.offlineMaxAgeHours < 1 || dto.offlineMaxAgeHours > maxPlatformOffline)) {
      throw new BadRequestException({
        code: 'OFFLINE_WINDOW_EXCEEDS_PLATFORM_MAX',
        message: `Offline sync max age (${dto.offlineMaxAgeHours}h) must be between 1 and ${maxPlatformOffline} hours.`,
      });
    }

    const maxSelfieRet = locks.maxSelfieRetentionDays ?? current.maxPlatformSelfieRetentionDays ?? 90;
    if (dto.selfieRetentionDays !== undefined && (dto.selfieRetentionDays < 1 || dto.selfieRetentionDays > maxSelfieRet)) {
      throw new BadRequestException({
        code: 'SELFIE_RETENTION_EXCEEDS_PLATFORM_MAX',
        message: `Selfie retention days (${dto.selfieRetentionDays}d) must be between 1 and ${maxSelfieRet} days.`,
      });
    }

    const maxTrustedDevices = locks.maxTrustedDevicesPerEmployee ?? 5;
    if (
      (dto as any).maxRegisteredDevicesPerEmployee !== undefined &&
      ((dto as any).maxRegisteredDevicesPerEmployee < 1 || (dto as any).maxRegisteredDevicesPerEmployee > maxTrustedDevices)
    ) {
      throw new BadRequestException({
        code: 'DEVICE_LIMIT_EXCEEDS_PLATFORM_MAX',
        message: `Max registered trusted devices per employee cannot exceed platform ceiling of ${maxTrustedDevices}.`,
      });
    }

    if (locks.mockLocationBlockLocked && (dto as any).mockLocationPolicy && (dto as any).mockLocationPolicy !== 'BLOCK') {
      throw new BadRequestException({
        code: 'MOCK_LOCATION_POLICY_LOCKED_BY_PLATFORM',
        message: 'Blocking mocked GPS locations is mandatory under current Platform security policy.',
      });
    }

    const minDtFloor = (locks.minDeviceTrustMode || 'OFF') as DeviceTrustFloorMode;
    if ((dto as any).deviceTrustMode) {
      const reqDt = (dto as any).deviceTrustMode as DeviceTrustFloorMode;
      if ((DEVICE_TRUST_FLOOR_RANK[reqDt] ?? 0) < (DEVICE_TRUST_FLOOR_RANK[minDtFloor] ?? 0)) {
        throw new BadRequestException({
          code: 'DEVICE_TRUST_FLOOR_VIOLATION',
          message: `Device trust mode "${reqDt}" cannot be weaker than platform security floor "${minDtFloor}".`,
        });
      }
    }

    if (locks.selfieChallengeLocked && (dto as any).selfieChallengeRequired === false) {
      throw new BadRequestException({
        code: 'SELFIE_CHALLENGE_LOCKED_BY_PLATFORM',
        message: 'Live selfie capture challenge is enforced globally by Platform Administration.',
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
      unresolvedPunchPolicy: dto.unresolvedPunchPolicy ?? current.unresolvedPunchPolicy,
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
      verificationCombinations: dto.verificationCombinations ?? (current as any).verificationCombinations ?? {},
      checkOutVerificationCombinations:
        dto.checkOutVerificationCombinations ?? (current as any).checkOutVerificationCombinations ?? {},
      gpsMaxAgeSeconds: dto.gpsMaxAgeSeconds ?? (current as any).gpsMaxAgeSeconds ?? 900,
      gpsFutureSkewSeconds: dto.gpsFutureSkewSeconds ?? (current as any).gpsFutureSkewSeconds ?? 300,
      mockLocationPolicy: dto.mockLocationPolicy ?? current.mockLocationPolicy,
      checkOutVerificationPolicy: dto.checkOutVerificationPolicy ?? (current as any).checkOutVerificationPolicy ?? 'GPS_ONLY',
      networkVerificationMode: dto.networkVerificationMode ?? current.networkVerificationMode,
      allowedNetworkCidrs: dto.allowedNetworkCidrs ?? current.allowedNetworkCidrs,
      branchNetworkCidrs: dto.branchNetworkCidrs ?? (current as any).branchNetworkCidrs ?? {},
      networkVpnExceptionModes:
        dto.networkVpnExceptionModes ?? (current as any).networkVpnExceptionModes ?? ['REMOTE', 'WFH', 'FIELD'],
      networkFailurePolicy:
        dto.networkFailurePolicy ?? (current as any).networkFailurePolicy ?? 'REQUIRE_ADDITIONAL_VERIFICATION',
      deviceTrustMode: dto.deviceTrustMode ?? current.deviceTrustMode,
      maxRegisteredDevicesPerEmployee:
        dto.maxRegisteredDevicesPerEmployee ?? (current as any).maxRegisteredDevicesPerEmployee ?? 3,
      autoTrustFirstDevice: dto.autoTrustFirstDevice ?? (current as any).autoTrustFirstDevice ?? true,
      requireApprovalForNewDevice:
        dto.requireApprovalForNewDevice ?? (current as any).requireApprovalForNewDevice ?? false,
      deviceTrustExpiryDays:
        dto.deviceTrustExpiryDays !== undefined ? dto.deviceTrustExpiryDays : ((current as any).deviceTrustExpiryDays ?? null),
      geofenceBoundaryToleranceMeters:
        dto.geofenceBoundaryToleranceMeters ?? (current as any).geofenceBoundaryToleranceMeters ?? 0,
      selfieRetentionDays: Math.min(
        current.maxPlatformSelfieRetentionDays ?? 90,
        Math.max(1, Math.round(dto.selfieRetentionDays ?? current.selfieRetentionDays ?? 90)),
      ),
      selfieChallengeRequired: dto.selfieChallengeRequired ?? (current as any).selfieChallengeRequired ?? false,
      selfieChallengeTtlSeconds:
        dto.selfieChallengeTtlSeconds ?? (current as any).selfieChallengeTtlSeconds ?? 180,
      selfieRequireLiveCapture: dto.selfieRequireLiveCapture ?? (current as any).selfieRequireLiveCapture ?? false,
      selfieAllowAccessibilityFallback:
        dto.selfieAllowAccessibilityFallback ?? (current as any).selfieAllowAccessibilityFallback ?? true,
      livenessMode: dto.livenessMode ?? (current as any).livenessMode ?? 'OFF',
      livenessMinConfidence: dto.livenessMinConfidence ?? (current as any).livenessMinConfidence ?? 0.8,
      livenessInconclusivePolicy:
        dto.livenessInconclusivePolicy ?? (current as any).livenessInconclusivePolicy ?? 'FLAG_REVIEW',
      riskPolicy:
        dto.riskPolicy !== undefined
          ? { ...(((current as any).riskPolicy || {}) as Record<string, unknown>), ...dto.riskPolicy }
          : (current as any).riskPolicy,
      makerChecker:
        dto.makerChecker !== undefined
          ? { ...(((current as any).makerChecker || {}) as Record<string, unknown>), ...dto.makerChecker }
          : (current as any).makerChecker,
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
  async isDatePeriodLocked(
    workspaceId: string,
    dateKey: string,
    prismaTx?: Prisma.TransactionClient,
    opts?: { employeeId?: string },
  ) {
    const db = (prismaTx || this.prisma) as any;
    if (typeof db.hrmsAttendancePeriod?.findFirst === 'function') {
      const lockedPeriod = await db.hrmsAttendancePeriod.findFirst({
        where: { workspaceId, periodKey: dateKey.slice(0, 7), status: 'LOCKED' },
        select: { id: true, periodKey: true, version: true },
      });
      if (lockedPeriod) return lockedPeriod;
    }
    if (typeof db.hrmsPayrollRun?.findFirst === 'function') {
      const dateUtc = dateKeyToUtcDate(dateKey);
      const finalizedRun = await db.hrmsPayrollRun.findFirst({
        where: {
          workspaceId,
          status: 'FINALIZED',
          reversedByRunId: null,
          periodStart: { lte: dateUtc },
          periodEnd: { gte: dateUtc },
          ...(opts?.employeeId
            ? {
                OR: [
                  { items: { some: { employeeId: opts.employeeId } } },
                  { items: { none: {} } },
                ],
              }
            : {}),
        },
        select: { id: true, periodKey: true },
      });
      if (finalizedRun) {
        return { id: finalizedRun.id, periodKey: finalizedRun.periodKey, payrollRunId: finalizedRun.id };
      }
    }
    return null;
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
      where: {
        workspaceId,
        deletedAt: null,
        archivedAt: null,
        status: { in: ['ACTIVE', 'PROBATION', 'CONTRACTUAL', 'INTERNSHIP'] },
      },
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
