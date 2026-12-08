import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AttendanceCommandCenterService } from '../../hr/services/attendance-command-center.service';
import { AttendanceReconciliationService } from '../../hr/services/attendance-reconciliation.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import {
  ATTENDANCE_GOVERNANCE_FEATURE_KEYS,
  CATALOG_BY_KEY,
  parseJson,
} from '../core/catalog';
import {
  AttendanceWorkspaceRestrictions,
  DEVICE_TRUST_FLOOR_RANK,
  DeviceTrustFloorMode,
  EntitlementsService,
  PlanOverrides,
} from '../core/entitlements.service';
import { PlatformAuditService } from '../core/platform-audit.service';
import { PlatformSettingsService } from '../core/platform-settings.service';
import { SubscriptionsService } from '../core/subscriptions.service';
import { AdminContext } from './platform-admin.guard';
import {
  ATTENDANCE_PLATFORM_METHODS,
  AttendanceAuditQueryDto,
  AttendanceWorkspaceMaintenanceDto,
  AttendanceWorkspacesQueryDto,
  UpdateAttendancePlatformDto,
  UpdateWorkspaceAttendanceGovernanceDto,
} from './platform.dto';
import { pageOf, paging } from './util';

const contains = (s: string) => ({ contains: s, mode: 'insensitive' as const });

@Injectable()
export class AttendanceGovernanceService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PlatformSettingsService,
    private readonly audit: PlatformAuditService,
    private readonly entitlements: EntitlementsService,
    private readonly subscriptions: SubscriptionsService,
    private readonly moduleRef: ModuleRef,
    @Optional() private readonly authz?: AuthorizationService,
  ) {}

  /** Ensures every Attendance catalog feature has an active FeatureFlag row without overwriting admin choices. */
  async ensureAttendanceFlagsSynced(): Promise<void> {
    const missing: Array<{ key: string; name: string; isModule: boolean; mode: string }> = [];
    const existingRows = await this.prisma.featureFlag
      .findMany({ where: { key: { in: [...ATTENDANCE_GOVERNANCE_FEATURE_KEYS] } }, select: { key: true } })
      .catch(() => []);
    const existingSet = new Set(existingRows.map((r) => r.key));
    for (const key of ATTENDANCE_GOVERNANCE_FEATURE_KEYS) {
      if (existingSet.has(key)) continue;
      const def = CATALOG_BY_KEY.get(key);
      if (!def || !def.available) continue;
      missing.push({
        key: def.key,
        name: def.name,
        isModule: def.kind === 'MODULE',
        mode: 'ON',
      });
    }
    if (missing.length > 0) {
      await this.prisma.featureFlag
        .createMany({ data: missing, skipDuplicates: true })
        .catch(() => undefined);
    }
  }

  /** Rich Super Admin overview for Attendance 3.0 & platform integrations (zero employee PII). */
  async overview() {
    await this.ensureAttendanceFlagsSynced();

    const since30d = new Date(Date.now() - 30 * 86_400_000);
    const since7d = new Date(Date.now() - 7 * 86_400_000);
    const now = new Date();
    const attendanceFeatureKeys = [...ATTENDANCE_GOVERNANCE_FEATURE_KEYS];

    const [
      platformPolicy,
      billingModule,
      usageRates,
      flags,
      activeModuleSubscriptions,
      totalOrgWorkspaces,
      subsAll,
      activeDevices,
      trustedDevicesTotal,
      pendingTrustedDevices,
      policiesTotal,
      shiftsTotal,
      locationsTotal,
      activeGeofences,
      punches30d,
      offlineSync30d,
      flaggedPunches30d,
      conflictPunches30d,
      regularizations30d,
      outboxEvents30d,
      notifications30d,
      evidenceAgg,
      activeEmpTotal,
      hrmsWorkspacesRaw,
      locWorkspacesTotal,
      pendingWorkforceRequests,
      recentAuditCount,
      expiredLocationBacklog,
    ] = await Promise.all([
      this.entitlements.getAttendancePlatformPolicy(),
      this.prisma.billingModule.findUnique({ where: { code: 'ATTENDANCE_MANAGEMENT' } }),
      this.prisma.usageRate.findMany({
        where: {
          metric: {
            in: [
              'whatsapp_messages',
              'platform_email_messages',
              'platform_push_messages',
              'automation_runs',
              'attendance_automation_actions',
            ],
          },
        },
        orderBy: { metric: 'asc' },
      }),
      this.prisma.featureFlag.findMany({
        where: { key: { in: attendanceFeatureKeys } },
        orderBy: { key: 'asc' },
      }),
      this.prisma.subscriptionItem
        ? this.prisma.subscriptionItem
            .count({ where: { moduleCode: 'ATTENDANCE_MANAGEMENT', status: { in: ['ACTIVE', 'SCHEDULED_REMOVAL'] } } })
            .catch(() => 0)
        : Promise.resolve(0),
      this.prisma.workspace.count({ where: { deletedAt: null, type: { not: 'PERSONAL' } } }).catch(() => 0),
      this.prisma.workspaceSubscription
        .findMany({
          where: { workspace: { deletedAt: null, type: { not: 'PERSONAL' } } },
          select: { workspaceId: true, status: true, billingMode: true, seats: true, terms: true, overrides: true },
        })
        .catch(() => []),
      (this.prisma as any).attendanceDeviceAdapter?.count
        ? (this.prisma as any).attendanceDeviceAdapter.count({ where: { isActive: true } }).catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).attendanceTrustedDevice?.count
        ? (this.prisma as any).attendanceTrustedDevice
            .count({ where: { status: { in: ['TRUSTED', 'PENDING'] } } })
            .catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).attendanceTrustedDevice?.count
        ? (this.prisma as any).attendanceTrustedDevice.count({ where: { status: 'PENDING' } }).catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).attendancePolicy?.count
        ? (this.prisma as any).attendancePolicy.count({ where: { status: { not: 'ARCHIVED' } } }).catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).hrmsShiftDefinition?.count
        ? (this.prisma as any).hrmsShiftDefinition
            .count({ where: { deletedAt: null, status: { not: 'ARCHIVED' } } })
            .catch(() => 0)
        : Promise.resolve(0),
      this.prisma.workspaceLocation.count({ where: { archivedAt: null } }).catch(() => 0),
      this.prisma.workspaceLocation.count({ where: { archivedAt: null, geofenceEnabled: true } }).catch(() => 0),
      (this.prisma as any).attendancePunchEvent?.count
        ? (this.prisma as any).attendancePunchEvent.count({ where: { occurredAt: { gte: since30d } } }).catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).attendancePunchEvent?.count
        ? (this.prisma as any).attendancePunchEvent
            .count({ where: { occurredAt: { gte: since30d }, isOffline: true } })
            .catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).attendancePunchEvent?.count
        ? (this.prisma as any).attendancePunchEvent
            .count({ where: { occurredAt: { gte: since30d }, riskLevel: { in: ['MEDIUM', 'HIGH'] } } })
            .catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).attendancePunchEvent?.count
        ? (this.prisma as any).attendancePunchEvent
            .count({ where: { occurredAt: { gte: since30d }, conflictStatus: 'CONFLICT' } })
            .catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).hrmsWorkforceRequest?.count
        ? (this.prisma as any).hrmsWorkforceRequest
            .count({ where: { requestType: 'ATTENDANCE_REGULARIZATION', createdAt: { gte: since30d } } })
            .catch(() => 0)
        : Promise.resolve(0),
      this.prisma.outboxEvent
        .count({
          where: {
            createdAt: { gte: since30d },
            OR: [{ eventType: { startsWith: 'attendance.' } }, { eventType: { startsWith: 'hrms.attendance' } }],
          },
        })
        .catch(() => 0),
      this.prisma.notificationDelivery
        .count({ where: { createdAt: { gte: since30d }, eventKey: { startsWith: 'attendance.' } } })
        .catch(() => 0),
      (this.prisma as any).storedFileAsset?.aggregate
        ? (this.prisma as any).storedFileAsset
            .aggregate({ where: { entityType: 'ATTENDANCE_SELFIE', deletedAt: null }, _sum: { sizeBytes: true } })
            .catch(() => ({ _sum: { sizeBytes: 0 } }))
        : Promise.resolve({ _sum: { sizeBytes: 0 } }),
      this.prisma.employee
        .count({
          where: {
            deletedAt: null,
            archivedAt: null,
            status: { notIn: ['RESIGNED', 'TERMINATED', 'DEACTIVATED'] },
          },
        })
        .catch(() => 0),
      this.prisma.employee
        .groupBy({
          by: ['workspaceId'],
          where: { deletedAt: null, archivedAt: null },
        })
        .catch(() => []),
      (this.prisma as any).locationWorkspaceConfig?.count
        ? (this.prisma as any).locationWorkspaceConfig.count({ where: { trackingEnabled: true } }).catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).hrmsWorkforceRequest?.count
        ? (this.prisma as any).hrmsWorkforceRequest
            .count({ where: { status: { in: ['PENDING', 'SUBMITTED'] } } })
            .catch(() => 0)
        : Promise.resolve(0),
      this.prisma.platformAuditLog
        .count({
          where: {
            createdAt: { gte: since7d },
            OR: [
              { action: { startsWith: 'attendance.' } },
              { targetType: 'ATTENDANCE_GOVERNANCE' },
              { targetId: { startsWith: 'attendance.' } },
            ],
          },
        })
        .catch(() => 0),
      (this.prisma as any).attendancePunchEvent?.count
        ? (this.prisma as any).attendancePunchEvent
            .count({
              where: {
                locationPurgedAt: null,
                locationData: { not: Prisma.JsonNull },
                occurredAt: {
                  lt: new Date(now.getTime() - Number(await this.settings.get('attendance.platform.maxLocationRetentionDays').catch(() => 90)) * 86_400_000),
                },
              },
            })
            .catch(() => 0)
        : Promise.resolve(0),
    ]);

    let workspacesWithAttendance = 0;
    let trialWorkspaces = 0;
    let activeSubscriptions = 0;
    let suspendedAttendanceWorkspaces = 0;
    let expiredReadOnlyWorkspaces = 0;
    let totalSeatsExtra = 0;

    for (const s of subsAll) {
      const ov = parseJson<PlanOverrides>(s.overrides, {});
      const terms = parseJson<{ modules?: string[] }>(s.terms, {});
      const effStatus = s.status;
      if (ov.attendanceRestrictions?.suspended) suspendedAttendanceWorkspaces += 1;
      if (effStatus === 'TRIAL') trialWorkspaces += 1;
      if (effStatus === 'ACTIVE' || effStatus === 'COMPLIMENTARY') activeSubscriptions += 1;
      if (effStatus === 'EXPIRED' || effStatus === 'CANCELLED') expiredReadOnlyWorkspaces += 1;
      if (terms.modules?.includes('attendance') || (ov.grant || []).includes('attendance')) {
        workspacesWithAttendance += 1;
      }
      totalSeatsExtra += s.seats || 0;
    }
    if (workspacesWithAttendance < activeModuleSubscriptions) {
      workspacesWithAttendance = activeModuleSubscriptions;
    }

    const alerts: Array<{ severity: 'info' | 'warning' | 'critical'; code: string; title: string; detail: string }> = [];
    if (!platformPolicy.enabled) {
      alerts.push({
        severity: 'critical',
        code: 'PLATFORM_ATTENDANCE_DISABLED',
        title: 'Global Attendance Disabled',
        detail: 'Attendance check-ins and workspace settings writes are disabled across all workspaces.',
      });
    }
    if (platformPolicy.expiredAccess === 'BLOCKED') {
      alerts.push({
        severity: 'warning',
        code: 'EXPIRED_ACCESS_BLOCKED',
        title: 'Expired Subscriptions Fully Blocked',
        detail: 'Workspaces with expired billing lose read access to Attendance history until renewed.',
      });
    }
    if (pendingTrustedDevices > 0) {
      alerts.push({
        severity: 'info',
        code: 'PENDING_TRUSTED_DEVICES',
        title: `${pendingTrustedDevices} trusted device(s) awaiting workspace review`,
        detail: 'Employees registered new attendance devices waiting for HR/Admin decision.',
      });
    }
    if (conflictPunches30d > 0) {
      alerts.push({
        severity: 'warning',
        code: 'SYNC_CONFLICTS_DETECTED',
        title: `${conflictPunches30d} punch sync conflicts in the last 30 days`,
        detail: 'Offline/duplicate sync conflicts flagged for verification review.',
      });
    }
    if (expiredLocationBacklog > 0) {
      alerts.push({
        severity: 'warning',
        code: 'EXPIRED_LOCATION_BACKLOG',
        title: `${expiredLocationBacklog} punch(es) carry raw coordinates past platform retention ceiling`,
        detail: 'Run safe evidence cleanup in Workspace Diagnostics to enforce data minimization.',
      });
    }

    const flagMap = new Map((flags as Array<any>).map((f) => [f.key, f]));
    const orderedFlags = ATTENDANCE_GOVERNANCE_FEATURE_KEYS.map((key) => {
      const f = flagMap.get(key);
      const def = CATALOG_BY_KEY.get(key);
      return {
        key,
        name: f?.name || def?.name || key,
        isModule: f?.isModule ?? def?.kind === 'MODULE',
        mode: f?.mode || 'ON',
        rules: f ? parseJson<Record<string, unknown>>(f.rules, {}) : {},
        group: def?.group ?? 'Attendance',
        available: def?.available ?? true,
        updatedAt: f?.updatedAt || null,
      };
    });

    const featureAdoption = orderedFlags.map((f) => ({
      key: f.key,
      name: f.name,
      flagMode: f.mode,
      ruleScopedWorkspaces: Array.isArray((f.rules as any)?.workspaces) ? (f.rules as any).workspaces.length : 0,
      ruleScopedPlans: Array.isArray((f.rules as any)?.plans) ? (f.rules as any).plans.length : 0,
    }));

    return {
      config: {
        ...platformPolicy,
        availableMethods: [...ATTENDANCE_PLATFORM_METHODS],
      },
      platformPolicy,
      billingModule: billingModule
        ? {
            id: billingModule.id,
            code: billingModule.code,
            name: billingModule.name,
            description: billingModule.description,
            status: billingModule.status,
            currency: billingModule.currency,
            baseMonthlyMinor: billingModule.baseMonthlyMinor,
            baseYearlyMinor: billingModule.baseYearlyMinor,
            seatMonthlyMinor: billingModule.seatMonthlyMinor,
            seatYearlyMinor: billingModule.seatYearlyMinor,
            minSeats: billingModule.minSeats,
            includedSeats: billingModule.includedSeats,
            maxSeats: billingModule.maxSeats,
            trialEligible: billingModule.trialEligible,
            entitlementKeys: parseJson<string[]>(billingModule.entitlementKeys, []),
            activeSubscriptions: activeModuleSubscriptions,
          }
        : null,
      usageRates,
      flags: orderedFlags,
      telemetry: {
        workspacesWithAttendance,
        activeDevices,
        punches30d,
        regularizations30d,
        outboxEvents30d,
        notifications30d,
      },
      metrics: {
        totalOrgWorkspaces,
        workspacesWithAttendance,
        trialWorkspaces,
        activeSubscriptions,
        suspendedAttendanceWorkspaces,
        expiredReadOnlyWorkspaces,
        extraAttendanceSeats: totalSeatsExtra,
        activeEmployeesTotal: activeEmpTotal,
        policiesTotal,
        shiftsTotal,
        locationsTotal,
        activeGeofences,
        activeDevices,
        trustedDevicesTotal,
        pendingTrustedDevices,
        punches30d,
        offlineSync30d,
        flaggedPunches30d,
        conflictPunches30d,
        regularizations30d,
        outboxEvents30d,
        notifications30d,
        evidenceStorageBytes: Number(evidenceAgg?._sum?.sizeBytes || 0),
        expiredLocationBacklog,
      },
      integrations: {
        hrmsWorkspaces: Array.isArray(hrmsWorkspacesRaw) ? hrmsWorkspacesRaw.length : 0,
        locationIntelWorkspaces: locWorkspacesTotal,
        pendingWorkforceRequests,
        activeDeviceAdapters: activeDevices,
      },
      featureAdoption,
      alerts,
      recentAuditCount,
    };
  }

  /** Lists non-personal workspaces with live Attendance health, seat/resource usage, and active overrides (ZERO employee PII). */
  async listWorkspaces(q: AttendanceWorkspacesQueryDto) {
    const where: Prisma.WorkspaceWhereInput = {
      deletedAt: null,
      type: { not: 'PERSONAL' },
      ...(q.status && q.status !== 'ALL' ? { status: q.status } : {}),
      ...(q.billingMode && q.billingMode !== 'ALL' ? { subscription: { billingMode: q.billingMode } } : {}),
      ...(q.search
        ? {
            OR: [
              { name: contains(q.search) },
              { id: q.search },
              { subscription: { planName: contains(q.search) } },
            ],
          }
        : {}),
    };

    const { page, limit } = paging(q);
    const [allRows, platformPolicy] = await Promise.all([
      this.prisma.workspace.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        include: {
          subscription: {
            select: {
              id: true,
              status: true,
              billingMode: true,
              planCode: true,
              planName: true,
              seats: true,
              overrides: true,
              trialEndsAt: true,
              currentPeriodEnd: true,
              terms: true,
            },
          },
          _count: {
            select: {
              members: { where: { status: { in: ['ACTIVE', 'INVITED'] } } },
              employees: { where: { deletedAt: null, archivedAt: null } },
              savedLocations: { where: { archivedAt: null } },
            },
          },
        },
      }) as Promise<Array<any>>,
      this.entitlements.getAttendancePlatformPolicy(),
    ]);

    const since30d = new Date(Date.now() - 30 * 86_400_000);
    const wsIds = allRows.map((w) => w.id);

    const [policyGroups, shiftGroups, punchGroups, conflictGroups, flaggedGroups] = await Promise.all([
      (this.prisma as any).attendancePolicy?.groupBy
        ? (this.prisma as any).attendancePolicy
            .groupBy({ by: ['workspaceId'], where: { workspaceId: { in: wsIds }, status: { not: 'ARCHIVED' } }, _count: true })
            .catch(() => [])
        : Promise.resolve([]),
      (this.prisma as any).hrmsShiftDefinition?.groupBy
        ? (this.prisma as any).hrmsShiftDefinition
            .groupBy({ by: ['workspaceId'], where: { workspaceId: { in: wsIds }, deletedAt: null, status: { not: 'ARCHIVED' } }, _count: true })
            .catch(() => [])
        : Promise.resolve([]),
      (this.prisma as any).attendancePunchEvent?.groupBy
        ? (this.prisma as any).attendancePunchEvent
            .groupBy({ by: ['workspaceId'], where: { workspaceId: { in: wsIds }, occurredAt: { gte: since30d } }, _count: true })
            .catch(() => [])
        : Promise.resolve([]),
      (this.prisma as any).attendancePunchEvent?.groupBy
        ? (this.prisma as any).attendancePunchEvent
            .groupBy({ by: ['workspaceId'], where: { workspaceId: { in: wsIds }, occurredAt: { gte: since30d }, conflictStatus: 'CONFLICT' }, _count: true })
            .catch(() => [])
        : Promise.resolve([]),
      (this.prisma as any).attendancePunchEvent?.groupBy
        ? (this.prisma as any).attendancePunchEvent
            .groupBy({ by: ['workspaceId'], where: { workspaceId: { in: wsIds }, occurredAt: { gte: since30d }, riskLevel: 'HIGH' }, _count: true })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const toMap = (arr: any[]) => new Map<string, number>((arr || []).map((r) => [r.workspaceId, Number(r._count || 0)]));
    const polMap = toMap(policyGroups);
    const shiftMap = toMap(shiftGroups);
    const punchMap = toMap(punchGroups);
    const conflictMap = toMap(conflictGroups);
    const flaggedMap = toMap(flaggedGroups);

    const mapped = allRows.map((w) => {
      const sub = w.subscription;
      const ov = parseJson<PlanOverrides>(sub?.overrides ?? null, {});
      const terms = parseJson<{ modules?: string[]; limits?: Record<string, number | null> }>(sub?.terms ?? null, {});
      const restrictions = ov.attendanceRestrictions || {};
      const effStatus = sub ? this.subscriptions.effectiveStatus(sub as any) : 'NONE';
      const hasAttendance =
        Boolean(terms.modules?.includes('attendance') || terms.modules?.includes('hrms_attendance_sync')) ||
        Boolean((ov.grant || []).includes('attendance'));
      const revokedAttendance = (ov.revoke || []).includes('attendance');
      const conflicts30d = conflictMap.get(w.id) || 0;
      const highRisk30d = flaggedMap.get(w.id) || 0;
      const policiesCount = polMap.get(w.id) || 0;
      const shiftsCount = shiftMap.get(w.id) || 0;

      let attendanceStatus: 'ACTIVE' | 'TRIAL' | 'READ_ONLY' | 'SUSPENDED' | 'DISABLED' | 'UNSUBSCRIBED' = 'ACTIVE';
      if (!platformPolicy.enabled) attendanceStatus = 'DISABLED';
      else if (restrictions.suspended || w.status === 'SUSPENDED' || effStatus === 'SUSPENDED') attendanceStatus = 'SUSPENDED';
      else if (!hasAttendance || revokedAttendance) attendanceStatus = 'UNSUBSCRIBED';
      else if (effStatus === 'EXPIRED' || effStatus === 'CANCELLED') attendanceStatus = 'READ_ONLY';
      else if (effStatus === 'TRIAL') attendanceStatus = 'TRIAL';

      let healthStatus: 'HEALTHY' | 'ATTENTION' | 'SUSPENDED' | 'UNSUBSCRIBED' = 'HEALTHY';
      if (attendanceStatus === 'SUSPENDED' || attendanceStatus === 'DISABLED') healthStatus = 'SUSPENDED';
      else if (attendanceStatus === 'UNSUBSCRIBED') healthStatus = 'UNSUBSCRIBED';
      else if (
        attendanceStatus === 'READ_ONLY' ||
        conflicts30d > 0 ||
        highRisk30d > 5 ||
        effStatus === 'PAST_DUE' ||
        effStatus === 'GRACE_PERIOD'
      ) {
        healthStatus = 'ATTENTION';
      }

      const seatsLimit =
        ov.limits?.seats !== undefined
          ? ov.limits.seats
          : terms.limits?.seats != null
            ? terms.limits.seats + (sub?.seats || 0)
            : null;

      return {
        workspaceId: w.id,
        workspaceName: w.name,
        workspaceType: w.type,
        workspaceStatus: w.status,
        subscriptionStatus: effStatus,
        billingMode: sub?.billingMode || 'PLAN',
        planCode: sub?.planCode || null,
        planName: sub?.planName || 'None',
        trialEndsAt: sub?.trialEndsAt || null,
        currentPeriodEnd: sub?.currentPeriodEnd || null,
        attendanceStatus,
        healthStatus,
        activeMembers: w._count.members,
        seatsLimit,
        activeEmployees: w._count.employees,
        locationsCount: w._count?.savedLocations ?? 0,
        policiesCount,
        shiftsCount,
        punches30d: punchMap.get(w.id) || 0,
        conflicts30d,
        highRisk30d,
        overrideCount: (ov.grant?.length || 0) + (ov.revoke?.length || 0) + Object.keys(ov.limits || {}).length,
        hasRestrictions: Boolean(
          restrictions.suspended ||
            (restrictions.disallowedMethods?.length || 0) > 0 ||
            restrictions.forceMockLocationBlock ||
            restrictions.offlineMaxHours != null ||
            restrictions.maxTrustedDevicesPerEmployee != null,
        ),
      };
    });

    const filtered =
      q.health && q.health !== 'ALL' ? mapped.filter((row) => row.healthStatus === q.health) : mapped;
    const total = filtered.length;
    const sliced = filtered.slice((page - 1) * limit, page * limit);
    return pageOf(sliced, total, q);
  }

  /** Detailed Super Admin diagnostics & governance profile for a single non-personal workspace. */
  async workspaceDetail(workspaceId: string) {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, name: true, type: true, status: true, deletedAt: true },
    });
    if (!ws || ws.deletedAt) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    if (ws.type === 'PERSONAL') {
      throw new ForbiddenException({
        code: 'PERSONAL_WORKSPACE_PROTECTED',
        message: 'Personal workspaces are free task workspaces excluded from Attendance and platform inspection.',
      });
    }

    const governance = await this.entitlements.getWorkspaceAttendanceGovernance(workspaceId);
    const since30d = new Date(Date.now() - 30 * 86_400_000);
    const locCutoff = new Date(Date.now() - governance.platformFloors.maxLocationRetentionDays * 86_400_000);

    const [
      openSessionsCount,
      punches30d,
      offlinePunches30d,
      conflictPunches30d,
      flaggedPunches30d,
      lockedRecordsCount,
      expiredLocationsReadyToPurge,
      expiredSelfiesReadyToPurge,
      failedOutboxCount,
      recentAudit,
    ] = await Promise.all([
      (this.prisma as any).attendanceSession?.count
        ? (this.prisma as any).attendanceSession.count({ where: { workspaceId, endedAt: null } }).catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).attendancePunchEvent?.count
        ? (this.prisma as any).attendancePunchEvent.count({ where: { workspaceId, occurredAt: { gte: since30d } } }).catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).attendancePunchEvent?.count
        ? (this.prisma as any).attendancePunchEvent
            .count({ where: { workspaceId, occurredAt: { gte: since30d }, isOffline: true } })
            .catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).attendancePunchEvent?.count
        ? (this.prisma as any).attendancePunchEvent
            .count({ where: { workspaceId, occurredAt: { gte: since30d }, conflictStatus: 'CONFLICT' } })
            .catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).attendancePunchEvent?.count
        ? (this.prisma as any).attendancePunchEvent
            .count({ where: { workspaceId, occurredAt: { gte: since30d }, riskLevel: 'HIGH' } })
            .catch(() => 0)
        : Promise.resolve(0),
      this.prisma.attendanceRecord
        .count({ where: { workspaceId, payrollLockedAt: { not: null } } })
        .catch(() => 0),
      (this.prisma as any).attendancePunchEvent?.count
        ? (this.prisma as any).attendancePunchEvent
            .count({
              where: {
                workspaceId,
                locationPurgedAt: null,
                locationData: { not: Prisma.JsonNull },
                occurredAt: { lt: locCutoff },
              },
            })
            .catch(() => 0)
        : Promise.resolve(0),
      (this.prisma as any).storedFileAsset?.count
        ? (this.prisma as any).storedFileAsset
            .count({
              where: {
                workspaceId,
                entityType: 'ATTENDANCE_SELFIE',
                deletedAt: null,
                expiresAt: { lte: new Date() },
              },
            })
            .catch(() => 0)
        : Promise.resolve(0),
      this.prisma.outboxEvent
        .count({
          where: {
            workspaceId,
            status: 'FAILED',
            OR: [{ eventType: { startsWith: 'attendance.' } }, { eventType: { startsWith: 'hrms.attendance' } }],
          },
        })
        .catch(() => 0),
      this.prisma.platformAuditLog
        .findMany({
          where: {
            workspaceId,
            OR: [
              { action: { startsWith: 'attendance.' } },
              { action: { startsWith: 'subscription.' } },
            ],
          },
          orderBy: { sequence: 'desc' },
          take: 15,
          select: { id: true, sequence: true, action: true, adminLabel: true, targetType: true, reason: true, createdAt: true },
        })
        .catch(() => []),
    ]);

    return {
      governance,
      diagnostics: {
        openSessionsCount,
        punches30d,
        offlinePunches30d,
        conflictPunches30d,
        flaggedPunches30d,
        lockedRecordsCount,
        expiredLocationsReadyToPurge,
        expiredSelfiesReadyToPurge,
        failedOutboxCount,
      },
      recentAudit,
    };
  }

  /** Atomically updates per-workspace Attendance feature overrides, limits, and safety restrictions with platform validation. */
  async updateWorkspaceGovernance(
    admin: AdminContext,
    workspaceId: string,
    dto: UpdateWorkspaceAttendanceGovernanceDto,
  ) {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, type: true, deletedAt: true },
    });
    if (!ws || ws.deletedAt) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    if (ws.type === 'PERSONAL') {
      throw new ForbiddenException({
        code: 'PERSONAL_WORKSPACE_PROTECTED',
        message: 'Cannot apply Attendance governance overrides to a Personal workspace.',
      });
    }

    const sub = await this.subscriptions.ensure(workspaceId);
    if (!sub) throw new NotFoundException({ code: 'SUBSCRIPTION_NOT_FOUND', message: 'Workspace has no subscription.' });

    const platformPolicy = await this.entitlements.getAttendancePlatformPolicy();
    const prev = parseJson<PlanOverrides>(sub.overrides, {});

    if (dto.grant !== undefined && dto.revoke !== undefined) {
      const explicitOverlap = dto.grant.filter((k) => dto.revoke!.includes(k));
      if (explicitOverlap.length) {
        throw new BadRequestException({
          code: 'CONFLICTING_OVERRIDES',
          message: `Cannot both grant and revoke the same entitlement(s): ${explicitOverlap.join(', ')}`,
        });
      }
    }
    const baseRevoke = dto.revoke !== undefined ? Array.from(new Set(dto.revoke)) : prev.revoke || [];
    const baseGrant = dto.grant !== undefined ? Array.from(new Set(dto.grant)) : prev.grant || [];
    const nextGrant =
      dto.revoke !== undefined && dto.grant === undefined
        ? baseGrant.filter((k) => !baseRevoke.includes(k))
        : baseGrant;
    const nextRevoke =
      dto.grant !== undefined && dto.revoke === undefined
        ? baseRevoke.filter((k) => !baseGrant.includes(k))
        : baseRevoke;
    const overlap = nextGrant.filter((k) => nextRevoke.includes(k));
    if (overlap.length) {
      throw new BadRequestException({
        code: 'CONFLICTING_OVERRIDES',
        message: `Cannot both grant and revoke the same entitlement(s): ${overlap.join(', ')}`,
      });
    }
    for (const k of [...nextGrant, ...nextRevoke]) {
      const d = CATALOG_BY_KEY.get(k);
      if (!d || d.kind === 'LIMIT' || !d.available) {
        throw new BadRequestException({ code: 'UNKNOWN_ENTITLEMENT', message: `Not an available feature key: ${k}` });
      }
    }

    const nextLimits: Record<string, number | null> = { ...(prev.limits || {}), ...(dto.limits || {}) };
    const platformLimitCaps: Record<string, number> = {
      attendance_policies_max: platformPolicy.maxPoliciesPerWorkspace,
      attendance_shifts_max: platformPolicy.maxShiftsPerWorkspace,
      attendance_locations_max: platformPolicy.maxLocationsPerWorkspace,
      attendance_trusted_devices_per_employee_max: platformPolicy.maxTrustedDevicesPerEmployee,
      attendance_bulk_records_max: platformPolicy.maxBulkOperationRecords,
      attendance_import_rows_max: platformPolicy.maxImportRows,
    };
    for (const [k, v] of Object.entries(nextLimits)) {
      if (CATALOG_BY_KEY.get(k)?.kind !== 'LIMIT' || (v !== null && (!Number.isInteger(v) || v < 0))) {
        throw new BadRequestException({ code: 'INVALID_LIMIT', message: `Invalid limit value for key: ${k}` });
      }
      if (v !== null && platformLimitCaps[k] != null && v > platformLimitCaps[k]) {
        throw new BadRequestException({
          code: 'EXCEEDS_PLATFORM_CEILING',
          message: `Limit "${k}" (${v}) cannot exceed global platform ceiling (${platformLimitCaps[k]}).`,
        });
      }
    }

    const prevRestr = prev.attendanceRestrictions || {};
    const dtoRestr = dto.attendanceRestrictions || {};
    const mergedRestr: AttendanceWorkspaceRestrictions = {
      ...prevRestr,
      ...dtoRestr,
      ...(dtoRestr.disallowedMethods !== undefined
        ? { disallowedMethods: Array.from(new Set(dtoRestr.disallowedMethods.map((m) => m.toUpperCase()))) }
        : {}),
    };

    // Enforce global platform ceilings & security floors on workspace restrictions
    const checkCeiling = (field: string, val: number | null | undefined, max: number) => {
      if (val != null && val > max) {
        throw new BadRequestException({
          code: 'EXCEEDS_PLATFORM_CEILING',
          message: `Workspace restriction "${field}" (${val}) cannot exceed global platform limit (${max}).`,
        });
      }
    };
    checkCeiling('offlineMaxHours', mergedRestr.offlineMaxHours, platformPolicy.defaultOfflineMaxHours);
    checkCeiling('maxOfflineBatchSize', mergedRestr.maxOfflineBatchSize, platformPolicy.maxOfflineBatchSize);
    checkCeiling('maxBulkOperationRecords', mergedRestr.maxBulkOperationRecords, platformPolicy.maxBulkOperationRecords);
    checkCeiling('maxImportRows', mergedRestr.maxImportRows, platformPolicy.maxImportRows);
    checkCeiling('maxLocationRetentionDays', mergedRestr.maxLocationRetentionDays, platformPolicy.maxLocationRetentionDays);
    checkCeiling('maxSelfieRetentionDays', mergedRestr.maxSelfieRetentionDays, platformPolicy.maxSelfieRetentionDays);
    checkCeiling(
      'maxTrustedDevicesPerEmployee',
      mergedRestr.maxTrustedDevicesPerEmployee,
      platformPolicy.maxTrustedDevicesPerEmployee,
    );

    if (mergedRestr.minDeviceTrustMode) {
      const reqRank = DEVICE_TRUST_FLOOR_RANK[mergedRestr.minDeviceTrustMode] ?? 0;
      const floorRank = DEVICE_TRUST_FLOOR_RANK[platformPolicy.minDeviceTrustMode] ?? 0;
      if (reqRank < floorRank) {
        throw new BadRequestException({
          code: 'BELOW_PLATFORM_SECURITY_FLOOR',
          message: `Device trust floor (${mergedRestr.minDeviceTrustMode}) cannot be weaker than global platform floor (${platformPolicy.minDeviceTrustMode}).`,
        });
      }
    }
    if (mergedRestr.disallowedMethods?.length) {
      for (const m of mergedRestr.disallowedMethods) {
        if (!(ATTENDANCE_PLATFORM_METHODS as readonly string[]).includes(m)) {
          throw new BadRequestException({ code: 'INVALID_ATTENDANCE_METHOD', message: `Invalid method: ${m}` });
        }
      }
    }

    const updatedOverrides: PlanOverrides = {
      grant: nextGrant,
      revoke: nextRevoke,
      limits: nextLimits,
      attendanceRestrictions: mergedRestr,
    };

    await this.prisma.$transaction(async (tx) => {
      await this.subscriptions.change(
        sub,
        'OVERRIDES_CHANGED',
        { overrides: JSON.stringify(updatedOverrides) },
        { source: 'PLATFORM_ADMIN', actorId: admin.userId, reason: dto.reason },
        tx,
      );
      await this.audit.log(
        admin,
        {
          action: 'attendance.workspace_governance.updated',
          targetType: 'ATTENDANCE_GOVERNANCE',
          targetId: workspaceId,
          workspaceId,
          previous: prev,
          updated: updatedOverrides,
          reason: dto.reason,
        },
        tx,
      );
    });

    this.entitlements.invalidate(workspaceId);
    await this.authz
      ?.invalidateAndNotify(workspaceId, undefined, admin.userId || undefined, dto.reason)
      .catch(() => undefined);

    return this.workspaceDetail(workspaceId);
  }

  /**
   * Executes strictly non-destructive, idempotent Attendance maintenance & recovery operations.
   * Never deletes historical attendance records, payroll-locked rows, or closes live work sessions.
   */
  async runWorkspaceMaintenance(
    admin: AdminContext,
    workspaceId: string,
    dto: AttendanceWorkspaceMaintenanceDto,
  ) {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, type: true, deletedAt: true },
    });
    if (!ws || ws.deletedAt) throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    if (ws.type === 'PERSONAL') {
      throw new ForbiddenException({
        code: 'PERSONAL_WORKSPACE_PROTECTED',
        message: 'Maintenance operations are not applicable to Personal workspaces.',
      });
    }

    let affectedCount = 0;
    let skippedLockedCount = 0;
    let details: Record<string, unknown> = {};

    if (dto.action === 'INVALIDATE_GOVERNANCE_CACHE') {
      this.entitlements.invalidate(workspaceId);
      await this.authz
        ?.invalidateAndNotify(workspaceId, undefined, admin.userId || undefined, dto.reason)
        .catch(() => undefined);
      const ccService = this.safeResolveService(AttendanceCommandCenterService);
      if (ccService && typeof ccService.bumpWorkspaceCacheEpoch === 'function') {
        await ccService.bumpWorkspaceCacheEpoch(workspaceId).catch(() => undefined);
      }
      affectedCount = 1;
      details = { cachesCleared: ['entitlements', 'rbac', 'attendanceCommandCenter'] };
    } else if (dto.action === 'RECOMPUTE_ATTENDANCE_SUMMARIES') {
      const lookbackDays = Math.min(90, Math.max(1, dto.lookbackDays || 14));
      const since = new Date(Date.now() - lookbackDays * 86_400_000);
      const records = await this.prisma.attendanceRecord.findMany({
        where: { workspaceId, date: { gte: since } },
        select: { id: true, employeeId: true, date: true, payrollLockedAt: true, periodLockedAt: true },
        orderBy: { date: 'desc' },
        take: 1000,
      });
      const reconService = this.safeResolveService(AttendanceReconciliationService);
      for (const rec of records) {
        if (rec.payrollLockedAt || rec.periodLockedAt) {
          skippedLockedCount += 1;
          continue;
        }
        if (reconService && typeof reconService.recalculateEmployeeDay === 'function') {
          const out = await reconService
            .recalculateEmployeeDay(workspaceId, rec.employeeId, rec.date.toISOString().slice(0, 10), {
              actorId: admin.userId || undefined,
              useCurrentPolicyVersion: false,
            })
            .catch(() => null);
          if (out?.lockedByPayroll || out?.lockedByPeriod) skippedLockedCount += 1;
          else if (out) affectedCount += 1;
        }
      }
      details = { lookbackDays, inspectedRecords: records.length, recomputedCount: affectedCount, skippedLockedCount };
    } else if (dto.action === 'PURGE_EXPIRED_EVIDENCE') {
      const limits = await this.entitlements.getEffectiveAttendanceLimits(workspaceId);
      const now = new Date();
      const locCutoff = new Date(now.getTime() - limits.locationRetentionDaysMax * 86_400_000);
      const selfieCutoff = new Date(now.getTime() - limits.selfieRetentionDaysMax * 86_400_000);

      let purgedLocations = 0;
      let purgedSelfies = 0;
      await this.prisma.$transaction(async (tx) => {
        if ((tx as any).attendancePunchEvent?.updateMany) {
          const locRes = await (tx as any).attendancePunchEvent.updateMany({
            where: {
              workspaceId,
              locationPurgedAt: null,
              locationData: { not: Prisma.JsonNull },
              occurredAt: { lt: locCutoff },
            },
            data: { locationData: Prisma.DbNull, locationPurgedAt: now },
          });
          purgedLocations = Number(locRes?.count || 0);

          const selfEvtRes = await (tx as any).attendancePunchEvent.updateMany({
            where: {
              workspaceId,
              selfiePurgedAt: null,
              selfieAssetId: { not: null },
              occurredAt: { lt: selfieCutoff },
            },
            data: { selfiePurgedAt: now },
          });
          purgedSelfies = Number(selfEvtRes?.count || 0);
        }
        if ((tx as any).storedFileAsset?.updateMany) {
          await (tx as any).storedFileAsset.updateMany({
            where: {
              workspaceId,
              entityType: 'ATTENDANCE_SELFIE',
              deletedAt: null,
              OR: [{ expiresAt: { lte: now } }, { createdAt: { lt: selfieCutoff } }],
            },
            data: { deletedAt: now },
          });
        }
      });
      affectedCount = purgedLocations + purgedSelfies;
      details = {
        locationRetentionDaysMax: limits.locationRetentionDaysMax,
        selfieRetentionDaysMax: limits.selfieRetentionDaysMax,
        purgedLocationEvents: purgedLocations,
        purgedSelfieEvents: purgedSelfies,
      };
    } else if (dto.action === 'REPAIR_STALE_OUTBOX_MARKERS') {
      const staleProcCutoff = new Date(Date.now() - 60 * 60_000);
      const staleFailedCutoff = new Date(Date.now() - 7 * 86_400_000);
      const [requeued, archived] = await Promise.all([
        this.prisma.outboxEvent.updateMany({
          where: {
            workspaceId,
            status: 'PROCESSING',
            updatedAt: { lt: staleProcCutoff },
            OR: [{ eventType: { startsWith: 'attendance.' } }, { eventType: { startsWith: 'hrms.attendance' } }],
          },
          data: { status: 'PENDING', availableAt: new Date(), lastErrorCode: 'RECOVERED_BY_PLATFORM_ADMIN' },
        }),
        this.prisma.outboxEvent.updateMany({
          where: {
            workspaceId,
            status: 'FAILED',
            createdAt: { lt: staleFailedCutoff },
            OR: [{ eventType: { startsWith: 'attendance.' } }, { eventType: { startsWith: 'hrms.attendance' } }],
          },
          data: { status: 'PUBLISHED', processedAt: new Date(), lastErrorCode: 'CLEARED_STALE_MARKER' },
        }),
      ]);
      affectedCount = (requeued.count || 0) + (archived.count || 0);
      details = { requeuedProcessing: requeued.count || 0, clearedStaleFailed: archived.count || 0 };
    }

    await this.audit.log(admin, {
      action: `attendance.workspace_maintenance.${dto.action.toLowerCase()}`,
      targetType: 'ATTENDANCE_GOVERNANCE',
      targetId: workspaceId,
      workspaceId,
      updated: { action: dto.action, affectedCount, skippedLockedCount, details },
      reason: dto.reason,
    });

    return {
      action: dto.action,
      workspaceId,
      affectedCount,
      skippedLockedCount,
      executedAt: new Date().toISOString(),
      details,
    };
  }

  /** Lists PlatformAuditLog entries affecting Attendance global policy, overrides, flags, or maintenance. */
  async auditLogs(q: AttendanceAuditQueryDto) {
    const where: Prisma.PlatformAuditLogWhereInput = {
      OR: [
        { action: { startsWith: 'attendance.' } },
        { targetType: 'ATTENDANCE_GOVERNANCE' },
        { targetId: { startsWith: 'attendance.' } },
        { targetId: { in: [...ATTENDANCE_GOVERNANCE_FEATURE_KEYS] } },
      ],
      ...(q.workspaceId ? { workspaceId: q.workspaceId } : {}),
      ...(q.search
        ? {
            AND: [
              {
                OR: [
                  { action: contains(q.search) },
                  { reason: contains(q.search) },
                  { adminLabel: contains(q.search) },
                  { targetId: contains(q.search) },
                ],
              },
            ],
          }
        : {}),
    };

    const { page, limit, skip, take } = paging(q);
    const [rows, total] = await Promise.all([
      this.prisma.platformAuditLog.findMany({
        where,
        orderBy: { sequence: 'desc' },
        skip,
        take,
        select: {
          id: true,
          sequence: true,
          action: true,
          targetType: true,
          targetId: true,
          workspaceId: true,
          adminLabel: true,
          previous: true,
          updated: true,
          reason: true,
          createdAt: true,
        },
      }),
      this.prisma.platformAuditLog.count({ where }),
    ]);

    return pageOf(
      rows.map((r) => ({
        ...r,
        previous: parseJson(r.previous, null),
        updated: parseJson(r.updated, null),
      })),
      total,
      { page, limit },
    );
  }

  /** Forces immediate global invalidation of Attendance & entitlement caches and logs an audit entry. */
  async invalidateAllCaches(admin: AdminContext, reason: string) {
    this.entitlements.invalidate();
    await this.audit.log(admin, {
      action: 'attendance.cache.invalidated',
      targetType: 'ATTENDANCE_GOVERNANCE',
      targetId: 'GLOBAL',
      reason,
    });
    return { ok: true, invalidatedAt: new Date().toISOString() };
  }

  /** Helper mapping DTO properties onto `attendance.platform.*` keys for OperationsService.setSettings. */
  extractSettingsMap(dto: UpdateAttendancePlatformDto): Record<string, unknown> {
    const values: Record<string, unknown> = {};
    if (dto.enabled !== undefined) values['attendance.platform.enabled'] = dto.enabled;
    if (dto.allowedMethods !== undefined) values['attendance.platform.allowedMethods'] = dto.allowedMethods;
    if (dto.defaultOfflineMaxHours !== undefined) values['attendance.platform.defaultOfflineMaxHours'] = dto.defaultOfflineMaxHours;
    if (dto.maxOfflineBatchSize !== undefined) values['attendance.platform.maxOfflineBatchSize'] = dto.maxOfflineBatchSize;
    if (dto.locationConsentRequired !== undefined) values['attendance.platform.locationConsentRequired'] = dto.locationConsentRequired;
    if (dto.maxLocationRetentionDays !== undefined) values['attendance.platform.maxLocationRetentionDays'] = dto.maxLocationRetentionDays;
    if (dto.maxSelfieRetentionDays !== undefined) values['attendance.platform.maxSelfieRetentionDays'] = dto.maxSelfieRetentionDays;
    if (dto.maxSelfieSizeKb !== undefined) values['attendance.platform.maxSelfieSizeKb'] = dto.maxSelfieSizeKb;
    if (dto.maxTrustedDevicesPerEmployee !== undefined)
      values['attendance.platform.maxTrustedDevicesPerEmployee'] = dto.maxTrustedDevicesPerEmployee;
    if (dto.maxPoliciesPerWorkspace !== undefined) values['attendance.platform.maxPoliciesPerWorkspace'] = dto.maxPoliciesPerWorkspace;
    if (dto.maxShiftsPerWorkspace !== undefined) values['attendance.platform.maxShiftsPerWorkspace'] = dto.maxShiftsPerWorkspace;
    if (dto.maxLocationsPerWorkspace !== undefined) values['attendance.platform.maxLocationsPerWorkspace'] = dto.maxLocationsPerWorkspace;
    if (dto.maxBulkOperationRecords !== undefined) values['attendance.platform.maxBulkOperationRecords'] = dto.maxBulkOperationRecords;
    if (dto.maxImportRows !== undefined) values['attendance.platform.maxImportRows'] = dto.maxImportRows;
    if (dto.enforceMockLocationBlock !== undefined) values['attendance.platform.enforceMockLocationBlock'] = dto.enforceMockLocationBlock;
    if (dto.minDeviceTrustMode !== undefined) values['attendance.platform.minDeviceTrustMode'] = dto.minDeviceTrustMode;
    if (dto.requireSelfieChallenge !== undefined) values['attendance.platform.requireSelfieChallenge'] = dto.requireSelfieChallenge;
    if (dto.trustedProxyCidrs !== undefined) values['attendance.platform.trustedProxyCidrs'] = dto.trustedProxyCidrs;
    if (dto.expiredAccess !== undefined) values['attendance.platform.expiredAccess'] = dto.expiredAccess;
    return values;
  }

  private safeResolveService<T>(token: new (...args: any[]) => T): T | null {
    try {
      return this.moduleRef.get(token, { strict: false });
    } catch {
      return null;
    }
  }
}
