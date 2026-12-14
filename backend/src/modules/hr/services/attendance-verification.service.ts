import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { TX } from '../../approvals/services/approval-support';
import { assertNotRequestMaker, decideLinkedApproval } from '../../approvals/services/linked-approval.helper';
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../events/services/outbox.service';
import { formatDateKeyInTz } from '../../hrms/domain/workforce-calculator';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { TenantSecurityService } from '../../rbac/services/tenant-security.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { EffectiveAttendancePolicy } from '../domain/attendance-calculator';
import {
  AttendanceRiskAssessment,
  NetworkEvaluationResult,
  RecentPunchLocationSample,
  RiskSignal,
  assessAttendanceRisk,
  detectLocationRiskSignals,
  evaluateNetworkPolicy,
  extractTrustedClientIp,
  hashInstallationCredential,
  hashNetworkAddress,
} from '../domain/attendance-verification.domain';
import { AttendanceChannelsService } from './attendance-channels.service';
import { AttendanceReconciliationService } from './attendance-reconciliation.service';
import { assertAttendanceCapability, resolveEvidenceEmployeeIds } from './attendance-capabilities.helper';
import { EmployeesService } from './employees.service';

export interface RequestVerificationContext {
  socketIp?: string | null;
  expressReqIp?: string | null;
  forwardedForHeader?: string | string[] | null;
  realIpHeader?: string | string[] | null;
  rawDeviceIdHeader?: string | null;
  deviceCookie?: string | null;
  userAgent?: string | null;
  platform?: 'WEB' | 'ANDROID' | 'IOS' | 'API';
  appVersion?: string | null;
  osVersion?: string | null;
  attestationStatus?: string | null;
  attestationProvider?: string | null;
}

export interface EvaluatedDeviceResult {
  deviceRecordId: string | null;
  status: 'TRUSTED' | 'PENDING' | 'UNREGISTERED' | 'REVOKED' | 'BLOCKED' | 'EXPIRED' | 'NOT_REQUIRED';
  factorStatus: 'PASSED' | 'FAILED' | 'UNAVAILABLE' | 'REVIEW_REQUIRED' | 'PENDING' | 'EXPIRED';
  label: string | null;
  platform: string | null;
  attestationStatus: string | null;
  isNewRegistration: boolean;
  trustExpiresAt?: string | null;
}

type VerificationDecision = 'APPROVE' | 'REJECT' | 'REQUEST_MORE_EVIDENCE';
const OPEN_REVIEW_STATUSES = ['PENDING', 'MORE_EVIDENCE_REQUESTED', 'APPEALED'];
const REVIEW_STATUS_FOR: Record<VerificationDecision, string> = {
  APPROVE: 'APPROVED',
  REJECT: 'REJECTED',
  REQUEST_MORE_EVIDENCE: 'MORE_EVIDENCE_REQUESTED',
};

@Injectable()
export class AttendanceVerificationService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly employeesService: EmployeesService,
    private readonly audit: AuditService,
    @Optional() private readonly entitlements?: EntitlementsService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly storage?: PlatformStorageService,
    @Optional() private readonly approvalEngine?: ApprovalEngineService,
    @Optional() private readonly reconciliation?: AttendanceReconciliationService,
    @Optional() private readonly channels?: AttendanceChannelsService,
    @Optional() private readonly tenantSecurity?: TenantSecurityService,
  ) {}

  private readonly logger = new Logger(AttendanceVerificationService.name);

  /** A review decided in the general approval inbox has to reach the attendance record as well. */
  onModuleInit() {
    if (!this.outbox || typeof this.outbox.subscribe !== 'function') return;
    const follow = (decision: 'APPROVE' | 'REJECT', status: string) => async (event: any) => {
      const requestId = String(event.data?.approvalRequestId || '');
      if (!requestId) return;
      // Read again: the event only tells us where to look, the request says what was decided
      const request = await this.prisma.approvalRequest.findFirst({
        where: { id: requestId, entityType: 'ATTENDANCE_VERIFICATION_REVIEW', status },
        select: { entityId: true, workspaceId: true, resolvedById: true },
      });
      if (!request?.entityId || !request.resolvedById) return;
      await this.applyReviewDecision(
        request.workspaceId,
        request.entityId,
        decision,
        (event.data?.decision_reason as string) || (event.data?.reason as string) || 'Decided in the approval inbox.',
        request.resolvedById,
      ).catch((err) => this.logger.warn(`Verification review ${request.entityId} was not updated: ${err?.message}`));
    };
    this.outbox.subscribe('approval.approved', follow('APPROVE', 'APPROVED'));
    this.outbox.subscribe('approval.rejected', follow('REJECT', 'REJECTED'));
  }

  private async emitOutboxSafe(
    eventType: string,
    workspaceId: string,
    actorId: string | null,
    resourceType: string,
    resourceId: string,
    data: Record<string, unknown>,
    prismaTx?: Prisma.TransactionClient,
  ) {
    if (!this.outbox || typeof this.outbox.recordEvent !== 'function') return;
    await this.outbox
      .recordEvent(
        {
          eventId: crypto.randomUUID(),
          eventType,
          workspaceId,
          actorId,
          resourceType,
          resourceId,
          data,
        },
        prismaTx as any,
      )
      .catch(() => null);
  }

  private async canViewRawCoordinates(
    actorId: string,
    workspaceId: string,
    locationPolicy?: { coordinateViewerRoles?: string[] },
  ): Promise<boolean> {
    const [canManageAtt, canLiveLoc] = await Promise.all([
      this.authz.can(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId }).catch(() => false),
      this.authz.can(actorId, PermissionKey.LOCATION_INTEL_LIVE_VIEW, { workspaceId }).catch(() => false),
    ]);
    if (!canManageAtt && !canLiveLoc) return false;
    const allowedRoles = locationPolicy?.coordinateViewerRoles;
    if (!allowedRoles?.length || !this.prisma.workspaceMembership?.findFirst) return true;
    const membership = await this.prisma.workspaceMembership
      .findFirst({
        where: { workspaceId, userId: actorId, status: 'ACTIVE' },
        select: { role: { select: { key: true, name: true } } },
      })
      .catch(() => null);
    if (!membership?.role) return true;
    const k = (membership.role.key || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    const n = (membership.role.name || '').toUpperCase().replace(/[^A-Z0-9]+/g, '_');
    const norm = allowedRoles.map((r) => String(r).toUpperCase().replace(/[^A-Z0-9]+/g, '_'));
    if (norm.includes(k) || norm.includes(n)) return true;
    if (canLiveLoc && norm.includes('LOCATION_VIEWER')) return true;
    return false;
  }

  // ---------------------------------------------------------------------------
  // 1. Trusted Reverse-Proxy Network Extraction & Evaluation
  // ---------------------------------------------------------------------------

  async resolveRequestNetwork(
    workspaceId: string,
    policy: EffectiveAttendancePolicy,
    workMode: string,
    employeeBranchId: string | null | undefined,
    reqCtx?: RequestVerificationContext,
  ): Promise<{ network: NetworkEvaluationResult; ipHash: string | null }> {
    const platformPolicy = this.entitlements
      ? await this.entitlements.getAttendancePlatformPolicy().catch(() => null)
      : null;
    const trustedProxyCidrs = Array.isArray((platformPolicy as any)?.trustedProxyCidrs)
      ? ((platformPolicy as any).trustedProxyCidrs as string[])
      : ['127.0.0.1/32', '::1/128'];

    const resolvedIp = extractTrustedClientIp({
      socketIp: reqCtx?.socketIp ?? null,
      expressReqIp: reqCtx?.expressReqIp ?? null,
      forwardedForHeader: reqCtx?.forwardedForHeader ?? null,
      realIpHeader: reqCtx?.realIpHeader ?? null,
      trustedProxyCidrs,
    });

    const branchCidrs =
      employeeBranchId && policy.branchNetworkCidrs?.[employeeBranchId]
        ? policy.branchNetworkCidrs[employeeBranchId]
        : [];

    const network = evaluateNetworkPolicy({
      mode: policy.networkVerificationMode || 'OFF',
      workMode,
      clientIp: resolvedIp.clientIp,
      ignoredUntrustedForwardHeader: resolvedIp.ignoredUntrustedForwardHeader,
      allowedCidrs: policy.allowedNetworkCidrs || [],
      branchCidrs,
      vpnExceptionModes: policy.networkVpnExceptionModes || ['REMOTE', 'WFH', 'FIELD'],
    });

    const ipHash = resolvedIp.clientIp ? hashNetworkAddress(workspaceId, resolvedIp.clientIp) : null;
    return { network, ipHash };
  }

  // ---------------------------------------------------------------------------
  // 2. Trusted Employee Device Management
  // ---------------------------------------------------------------------------

  async evaluateOrRegisterDeviceForPunch(params: {
    workspaceId: string;
    employeeId: string;
    userId: string | null;
    policy: EffectiveAttendancePolicy;
    rawCredential?: string | null;
    deviceLabel?: string | null;
    platform?: string | null;
    userAgent?: string | null;
    appVersion?: string | null;
    osVersion?: string | null;
    attestationStatus?: string | null;
    attestationProvider?: string | null;
    ipHash?: string | null;
    prismaTx?: Prisma.TransactionClient;
  }): Promise<EvaluatedDeviceResult> {
    const dtMode = params.policy.deviceTrustMode || 'OFF';
    const rawCred = params.rawCredential?.trim() || null;

    if (!rawCred) {
      if (dtMode === 'REQUIRED_EXISTING' || dtMode === 'REQUIRE_APPROVAL') {
        return {
          deviceRecordId: null,
          status: 'UNREGISTERED',
          factorStatus: 'FAILED',
          label: null,
          platform: params.platform ?? null,
          attestationStatus: params.attestationStatus ?? null,
          isNewRegistration: false,
        };
      }
      return {
        deviceRecordId: null,
        status: dtMode === 'OFF' ? 'NOT_REQUIRED' : 'UNREGISTERED',
        factorStatus: 'UNAVAILABLE',
        label: null,
        platform: params.platform ?? null,
        attestationStatus: params.attestationStatus ?? null,
        isNewRegistration: false,
      };
    }

    const db = (params.prismaTx || this.prisma) as PrismaService;
    if (typeof (db as any).attendanceTrustedDevice?.findUnique !== 'function') {
      return {
        deviceRecordId: null,
        status: 'NOT_REQUIRED',
        factorStatus: 'UNAVAILABLE',
        label: params.deviceLabel ?? null,
        platform: params.platform ?? 'WEB',
        attestationStatus: params.attestationStatus ?? 'NONE',
        isNewRegistration: false,
      };
    }

    const installHash = hashInstallationCredential(params.workspaceId, params.employeeId, rawCred);
    const existing = await db.attendanceTrustedDevice.findUnique({
      where: {
        workspaceId_employeeId_installationIdHash: {
          workspaceId: params.workspaceId,
          employeeId: params.employeeId,
          installationIdHash: installHash,
        },
      },
    });

    if (existing) {
      const updated = await db.attendanceTrustedDevice.update({
        where: { id: existing.id },
        data: {
          lastSeenAt: new Date(),
          lastIpHash: params.ipHash || existing.lastIpHash,
          appVersion: params.appVersion || existing.appVersion,
          osVersion: params.osVersion || existing.osVersion,
          attestationStatus: params.attestationStatus || existing.attestationStatus,
          attestationProvider: params.attestationProvider || existing.attestationProvider,
        },
      });
      const isExpiredTrust = Boolean(
        updated.status === 'TRUSTED' && updated.trustExpiresAt && new Date(updated.trustExpiresAt).getTime() < Date.now(),
      );
      const effectiveStatus = isExpiredTrust ? 'EXPIRED' : (updated.status as EvaluatedDeviceResult['status']);
      const factorStatus: EvaluatedDeviceResult['factorStatus'] = isExpiredTrust
        ? 'EXPIRED'
        : updated.status === 'TRUSTED'
          ? 'PASSED'
          : updated.status === 'PENDING'
            ? 'PENDING'
            : 'FAILED';
      return {
        deviceRecordId: updated.id,
        status: effectiveStatus,
        factorStatus,
        label: updated.deviceLabel,
        platform: updated.platform,
        attestationStatus: updated.attestationStatus,
        isNewRegistration: false,
        trustExpiresAt: updated.trustExpiresAt ? updated.trustExpiresAt.toISOString() : null,
      };
    }

    // New unrecognized device
    if (dtMode === 'OFF') {
      return {
        deviceRecordId: null,
        status: 'NOT_REQUIRED',
        factorStatus: 'UNAVAILABLE',
        label: params.deviceLabel ?? null,
        platform: params.platform ?? null,
        attestationStatus: params.attestationStatus ?? 'NONE',
        isNewRegistration: false,
      };
    }

    const activeCount = await db.attendanceTrustedDevice.count({
      where: {
        workspaceId: params.workspaceId,
        employeeId: params.employeeId,
        status: { in: ['TRUSTED', 'PENDING'] },
      },
    });
    const effLimits =
      typeof (this.entitlements as any)?.getEffectiveAttendanceLimits === 'function'
        ? await (this.entitlements as any).getEffectiveAttendanceLimits(params.workspaceId).catch(() => null)
        : null;
    const platformDeviceCap = effLimits?.trustedDevicesPerEmployeeMax ?? 5;
    const maxAllowed = Math.min(params.policy.maxRegisteredDevicesPerEmployee ?? 3, platformDeviceCap);
    if (activeCount >= maxAllowed) {
      throw new ForbiddenException({
        code: 'MAX_TRUSTED_DEVICES_REACHED',
        message: `Maximum registered attendance devices (${maxAllowed}) reached. Revoke or replace an older device first.`,
      });
    }

    const requiresApproval =
      dtMode === 'REQUIRE_APPROVAL' ||
      dtMode === 'REQUIRED_EXISTING' ||
      params.policy.requireApprovalForNewDevice === true ||
      (!params.policy.autoTrustFirstDevice && activeCount === 0);
    const shouldAutoTrust =
      !requiresApproval &&
      (activeCount === 0 ? params.policy.autoTrustFirstDevice !== false : dtMode === 'OPTIONAL_REGISTER');

    const status: 'TRUSTED' | 'PENDING' = shouldAutoTrust ? 'TRUSTED' : 'PENDING';
    const label = params.deviceLabel?.trim() || `${params.platform || 'WEB'} Device`;
    const expiryDays = params.policy.deviceTrustExpiryDays ?? null;
    const trustExpiresAt =
      status === 'TRUSTED' && expiryDays != null && expiryDays > 0
        ? new Date(Date.now() + expiryDays * 86_400_000)
        : null;

    const created = await db.attendanceTrustedDevice.create({
      data: {
        workspaceId: params.workspaceId,
        employeeId: params.employeeId,
        userId: params.userId,
        installationIdHash: installHash,
        deviceLabel: label.slice(0, 120),
        platform: (params.platform || 'WEB').toUpperCase(),
        userAgent: params.userAgent?.slice(0, 300) || null,
        appVersion: params.appVersion?.slice(0, 40) || null,
        osVersion: params.osVersion?.slice(0, 60) || null,
        attestationStatus: params.attestationStatus || 'NONE',
        attestationProvider: params.attestationProvider || null,
        status,
        trustedAt: status === 'TRUSTED' ? new Date() : null,
        trustExpiresAt,
        lastIpHash: params.ipHash || null,
      },
    });

    if (status === 'PENDING') {
      await this.emitOutboxSafe(
        'attendance.device.pending_approval',
        params.workspaceId,
        params.userId,
        'attendance_trusted_device',
        created.id,
        {
          deviceId: created.id,
          deviceLabel: created.deviceLabel,
          platform: created.platform,
          employeeId: params.employeeId,
        },
        params.prismaTx,
      );
    }

    return {
      deviceRecordId: created.id,
      status,
      factorStatus: status === 'TRUSTED' ? 'PASSED' : 'PENDING',
      label: created.deviceLabel,
      platform: created.platform,
      attestationStatus: created.attestationStatus,
      isNewRegistration: true,
      trustExpiresAt: created.trustExpiresAt ? created.trustExpiresAt.toISOString() : null,
    };
  }

  async listMyDevices(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const emp = await this.employeesService.resolveEmployeeForActor(workspaceId, actorId).catch(() => null);
    if (!emp) return [];
    const rows = await this.prisma.attendanceTrustedDevice.findMany({
      where: { workspaceId, employeeId: emp.id },
      select: {
        id: true,
        deviceLabel: true,
        platform: true,
        appVersion: true,
        osVersion: true,
        attestationStatus: true,
        status: true,
        trustedAt: true,
        trustExpiresAt: true,
        revokedAt: true,
        revocationReason: true,
        firstSeenAt: true,
        lastSeenAt: true,
        replacedDeviceId: true,
      },
      orderBy: [{ status: 'asc' }, { lastSeenAt: 'desc' }],
    });
    const nowMs = Date.now();
    return rows.map((r) => ({
      ...r,
      status: r.status === 'TRUSTED' && r.trustExpiresAt && r.trustExpiresAt.getTime() < nowMs ? 'EXPIRED' : r.status,
    }));
  }

  async registerMyDevice(
    actorId: string,
    workspaceId: string,
    dto: {
      installationId: string;
      deviceLabel?: string;
      platform?: 'WEB' | 'ANDROID' | 'IOS' | 'API';
      appVersion?: string;
      osVersion?: string;
      attestationStatus?: string;
      attestationProvider?: string;
      replaceDeviceId?: string;
    },
    reqCtx?: RequestVerificationContext,
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
    }
    const emp = await this.employeesService.resolveEmployeeForActor(workspaceId, actorId).catch(() => null);
    if (!emp) {
      throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee profile required.' });
    }
    if (!dto.installationId?.trim()) {
      throw new BadRequestException({ code: 'INSTALLATION_ID_REQUIRED', message: 'A privacy-preserving device installation identifier is required.' });
    }
    const policy = this.reconciliation
      ? await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, new Date())
      : ({
          deviceTrustMode: 'OPTIONAL_REGISTER',
          maxRegisteredDevicesPerEmployee: 3,
          autoTrustFirstDevice: true,
          requireApprovalForNewDevice: false,
        } as unknown as EffectiveAttendancePolicy);

    const effectivePolicy: EffectiveAttendancePolicy = {
      ...policy,
      deviceTrustMode:
        policy.deviceTrustMode && policy.deviceTrustMode !== 'OFF' ? policy.deviceTrustMode : 'OPTIONAL_REGISTER',
    };

    return this.prisma.$transaction(async (tx) => {
      if (dto.replaceDeviceId) {
        const old = await tx.attendanceTrustedDevice.findFirst({
          where: { id: dto.replaceDeviceId, workspaceId, employeeId: emp.id },
        });
        if (!old) {
          throw new NotFoundException({ code: 'DEVICE_NOT_FOUND', message: 'Device selected for replacement was not found.' });
        }
        await tx.attendanceTrustedDevice.update({
          where: { id: old.id },
          data: {
            status: 'REVOKED',
            revokedAt: new Date(),
            revokedById: actorId,
            revocationReason: 'Replaced with new device by employee',
          },
        });
      }

      const evalRes = await this.evaluateOrRegisterDeviceForPunch({
        workspaceId,
        employeeId: emp.id,
        userId: actorId,
        policy: effectivePolicy,
        rawCredential: dto.installationId,
        deviceLabel: dto.deviceLabel,
        platform: dto.platform || reqCtx?.platform || 'WEB',
        userAgent: reqCtx?.userAgent || null,
        appVersion: dto.appVersion || reqCtx?.appVersion || null,
        osVersion: dto.osVersion || reqCtx?.osVersion || null,
        attestationStatus: dto.attestationStatus || reqCtx?.attestationStatus || 'NONE',
        attestationProvider: dto.attestationProvider || reqCtx?.attestationProvider || null,
        prismaTx: tx,
      });

      if (dto.replaceDeviceId && evalRes.deviceRecordId) {
        await tx.attendanceTrustedDevice.update({
          where: { id: evalRes.deviceRecordId },
          data: { replacedDeviceId: dto.replaceDeviceId },
        });
      }

      const device = evalRes.deviceRecordId
        ? await tx.attendanceTrustedDevice.findUnique({ where: { id: evalRes.deviceRecordId } })
        : null;
      return {
        ...evalRes,
        id: device?.id ?? evalRes.deviceRecordId ?? '',
        deviceLabel: device?.deviceLabel ?? evalRes.label ?? null,
        platform: device?.platform ?? evalRes.platform ?? 'WEB',
        firstSeenAt: device?.firstSeenAt ? device.firstSeenAt.toISOString() : null,
        lastSeenAt: device?.lastSeenAt ? device.lastSeenAt.toISOString() : null,
        trustExpiresAt: device?.trustExpiresAt ? device.trustExpiresAt.toISOString() : evalRes.trustExpiresAt ?? null,
        replacedDeviceId: device?.replacedDeviceId ?? null,
        device: device
          ? {
              id: device.id,
              deviceLabel: device.deviceLabel,
              platform: device.platform,
              status: evalRes.status,
              attestationStatus: device.attestationStatus,
              firstSeenAt: device.firstSeenAt,
              lastSeenAt: device.lastSeenAt,
              trustExpiresAt: device.trustExpiresAt,
              replacedDeviceId: device.replacedDeviceId,
            }
          : null,
      };
    });
  }

  async revokeOwnDevice(actorId: string, workspaceId: string, deviceId: string, reason?: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const emp = await this.employeesService.resolveEmployeeForActor(workspaceId, actorId).catch(() => null);
    if (!emp) {
      throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee profile required.' });
    }
    const dev = await this.prisma.attendanceTrustedDevice.findFirst({
      where: { id: deviceId, workspaceId, employeeId: emp.id },
    });
    if (!dev) {
      throw new NotFoundException({ code: 'DEVICE_NOT_FOUND', message: 'Registered device not found.' });
    }
    const updated = await this.prisma.attendanceTrustedDevice.update({
      where: { id: dev.id },
      data: {
        status: 'REVOKED',
        revokedAt: new Date(),
        revokedById: actorId,
        revocationReason: reason?.trim() || 'Reported lost or revoked by employee',
      },
      select: { id: true, deviceLabel: true, platform: true, status: true, revokedAt: true, revocationReason: true },
    });
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.device_self_revoked',
      resourceType: 'attendance_trusted_device',
      resourceId: dev.id,
      newValues: { status: 'REVOKED', reason: updated.revocationReason },
    });
    return updated;
  }

  async listWorkspaceDevices(
    actorId: string,
    workspaceId: string,
    query?: { employeeId?: string; status?: string },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    // `attendance.view` alone shows only the person's own devices
    const visibleEmployeeIds = await resolveEvidenceEmployeeIds(this.authz, this.employeesService, actorId, workspaceId, ['devices', 'evidenceView']);
    if (query?.employeeId && visibleEmployeeIds !== null && !visibleEmployeeIds.includes(query.employeeId)) {
      throw new ForbiddenException({ code: 'DEVICE_SCOPE_FORBIDDEN', message: 'Employee is outside your authorized scope.' });
    }

    const rows = await this.prisma.attendanceTrustedDevice.findMany({
      where: {
        workspaceId,
        ...(query?.employeeId ? { employeeId: query.employeeId } : {}),
        ...(visibleEmployeeIds !== null && !query?.employeeId ? { employeeId: { in: visibleEmployeeIds } } : {}),
        ...(query?.status && query.status.toUpperCase() !== 'EXPIRED' ? { status: query.status.toUpperCase() } : {}),
      },
      select: {
        id: true,
        employeeId: true,
        userId: true,
        deviceLabel: true,
        platform: true,
        appVersion: true,
        osVersion: true,
        attestationStatus: true,
        attestationProvider: true,
        status: true,
        trustedAt: true,
        trustExpiresAt: true,
        revokedAt: true,
        revocationReason: true,
        approvedAt: true,
        firstSeenAt: true,
        lastSeenAt: true,
        replacedDeviceId: true,
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true } },
      },
      orderBy: [{ status: 'asc' }, { lastSeenAt: 'desc' }],
      take: 300,
    });
    const nowMs = Date.now();
    const mapped = rows.map((r) => ({
      ...r,
      status: r.status === 'TRUSTED' && r.trustExpiresAt && r.trustExpiresAt.getTime() < nowMs ? 'EXPIRED' : r.status,
    }));
    if (query?.status && query.status.toUpperCase() === 'EXPIRED') {
      return mapped.filter((r) => r.status === 'EXPIRED');
    }
    return mapped;
  }

  async getDeviceActivityHistory(actorId: string, workspaceId: string, deviceId: string, limit = 50) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const dev = await this.prisma.attendanceTrustedDevice.findFirst({
      where: { id: deviceId, workspaceId },
      select: {
        id: true,
        employeeId: true,
        userId: true,
        deviceLabel: true,
        platform: true,
        status: true,
        trustedAt: true,
        trustExpiresAt: true,
        firstSeenAt: true,
        lastSeenAt: true,
      },
    });
    if (!dev) {
      throw new NotFoundException({ code: 'DEVICE_NOT_FOUND', message: 'Registered device not found.' });
    }
    const ownEmp = await this.employeesService.resolveEmployeeForActor(workspaceId, actorId).catch(() => null);
    const isOwn = ownEmp?.id === dev.employeeId || dev.userId === actorId;
    if (!isOwn) {
      const visible = await resolveEvidenceEmployeeIds(this.authz, this.employeesService, actorId, workspaceId, ['devices', 'evidenceView']);
      if (visible !== null && !visible.includes(dev.employeeId)) {
        throw new ForbiddenException({ code: 'DEVICE_SCOPE_FORBIDDEN', message: 'Device belongs to an employee outside your scope.' });
      }
    }
    const settings = this.reconciliation ? await this.reconciliation.getAttendanceSettings(workspaceId).catch(() => null) : null;
    const rawCoordsAllowed = isOwn || (await this.canViewRawCoordinates(actorId, workspaceId, settings?.locationPolicy));
    const events = await this.prisma.attendancePunchEvent.findMany({
      where: { workspaceId, deviceId: dev.id },
      orderBy: { occurredAt: 'desc' },
      take: Math.min(200, Math.max(10, limit)),
      select: {
        id: true,
        attendanceRecordId: true,
        eventType: true,
        method: true,
        workMode: true,
        occurredAt: true,
        dateKey: true,
        isOffline: true,
        conflictStatus: true,
        geofenceStatus: true,
        distanceMeters: true,
        networkStatus: true,
        deviceTrustStatus: true,
        riskLevel: true,
        riskScore: true,
        locationData: true,
      },
    });
    return {
      device: {
        ...dev,
        status:
          dev.status === 'TRUSTED' && dev.trustExpiresAt && dev.trustExpiresAt.getTime() < Date.now()
            ? 'EXPIRED'
            : dev.status,
      },
      events: events.map((ev) => ({
        id: ev.id,
        attendanceRecordId: ev.attendanceRecordId,
        eventType: ev.eventType,
        method: ev.method,
        workMode: ev.workMode,
        occurredAt: ev.occurredAt,
        dateKey: ev.dateKey,
        isOffline: ev.isOffline,
        conflictStatus: ev.conflictStatus,
        geofenceStatus: ev.geofenceStatus,
        distanceMeters: ev.distanceMeters,
        networkStatus: ev.networkStatus,
        deviceTrustStatus: ev.deviceTrustStatus,
        riskLevel: ev.riskLevel,
        riskScore: ev.riskScore,
        location: rawCoordsAllowed
          ? ev.locationData
          : ev.locationData
            ? {
                placeId: (ev.locationData as any)?.placeId ?? null,
                placeName: (ev.locationData as any)?.placeName ?? null,
                coordinatesRedacted: true,
              }
            : null,
      })),
    };
  }

  async decideDeviceTrust(
    actorId: string,
    workspaceId: string,
    deviceId: string,
    dto: { decision: 'APPROVE' | 'REVOKE' | 'BLOCK'; reason?: string },
  ) {
    const grant = await assertAttendanceCapability(this.authz, actorId, workspaceId, 'devices');
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
    }
    const dev = await this.prisma.attendanceTrustedDevice.findFirst({
      where: { id: deviceId, workspaceId },
    });
    if (!dev) {
      throw new NotFoundException({ code: 'DEVICE_NOT_FOUND', message: 'Registered device not found.' });
    }
    const manageable = await this.employeesService.getVisibleEmployeeIdsForScope(actorId, workspaceId, grant.scope);
    if (manageable !== null && !manageable.includes(dev.employeeId)) {
      throw new ForbiddenException({ code: 'DEVICE_SCOPE_FORBIDDEN', message: 'Device belongs to an employee outside your scope.' });
    }
    const decision = String(dto.decision || '').toUpperCase();
    const newStatus = decision === 'APPROVE' ? 'TRUSTED' : decision === 'BLOCK' ? 'BLOCKED' : 'REVOKED';
    if (newStatus !== 'TRUSTED' && (!dto.reason || !dto.reason.trim())) {
      throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Provide a reason when revoking or blocking a device.' });
    }

    let nextTrustExpiresAt: Date | null = null;
    if (newStatus === 'TRUSTED') {
      let expiryDays: number | null = null;
      if (this.reconciliation) {
        const emp = await this.prisma.employee.findUnique({ where: { id: dev.employeeId } }).catch(() => null);
        const eff = emp
          ? await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp as any, new Date()).catch(() => null)
          : await this.reconciliation.getAttendanceSettings(workspaceId).catch(() => null);
        expiryDays = (eff as any)?.deviceTrustExpiryDays ?? null;
      }
      if (expiryDays != null && expiryDays > 0) {
        nextTrustExpiresAt = new Date(Date.now() + expiryDays * 86_400_000);
      }
    }

    const updated = await this.prisma.attendanceTrustedDevice.update({
      where: { id: dev.id },
      data: {
        status: newStatus,
        ...(newStatus === 'TRUSTED'
          ? {
              approvedById: actorId,
              approvedAt: new Date(),
              trustedAt: new Date(),
              trustExpiresAt: nextTrustExpiresAt,
              revokedAt: null,
              revocationReason: null,
            }
          : { revokedAt: new Date(), revokedById: actorId, revocationReason: dto.reason?.trim() || `Marked ${newStatus} by admin` }),
      },
      select: {
        id: true,
        employeeId: true,
        userId: true,
        deviceLabel: true,
        platform: true,
        status: true,
        trustedAt: true,
        trustExpiresAt: true,
        revokedAt: true,
        revocationReason: true,
      },
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: `attendance.device_${newStatus.toLowerCase()}`,
      resourceType: 'attendance_trusted_device',
      resourceId: dev.id,
      newValues: { status: newStatus, reason: dto.reason || null },
    });

    if (newStatus !== 'TRUSTED' && dev.userId) {
      await this.emitOutboxSafe(
        'attendance.device.revoked',
        workspaceId,
        actorId,
        'attendance_trusted_device',
        dev.id,
        {
          targetUserIds: [dev.userId],
          deviceLabel: dev.deviceLabel,
          status: newStatus,
          reason: updated.revocationReason,
        },
      );
    }

    return updated;
  }

  // ---------------------------------------------------------------------------
  // 3. Risk Assessment Aggregation & Verification Review Queue
  // ---------------------------------------------------------------------------

  async assessPunchRisk(params: {
    workspaceId: string;
    employeeId: string;
    policy: EffectiveAttendancePolicy;
    occurredAt: Date;
    latitude?: number | null;
    longitude?: number | null;
    accuracyMeters?: number | null;
    clientRecordedAt?: Date | null;
    isMocked?: boolean;
    insidePlace?: boolean | null;
    geofenceEvaluated?: boolean;
    deviceTrustStatus?: string | null;
    networkStatus?: NetworkEvaluationResult['status'] | null;
    ignoredUntrustedProxyHeader?: boolean;
    selfieReused?: boolean;
    unexpectedMethod?: boolean;
    isOffline?: boolean;
    extraSignals?: RiskSignal[];
  }): Promise<AttendanceRiskAssessment> {
    const riskCfg = params.policy.riskPolicy;
    const lookbackSince = new Date(params.occurredAt.getTime() - (riskCfg?.deviceChangeWindowDays ?? 14) * 86_400_000);

    const [recentPunches, recentReviews, recentDeviceChanges] = await Promise.all([
      typeof (this.prisma as any).attendancePunchEvent?.findMany === 'function'
        ? this.prisma.attendancePunchEvent
            .findMany({
              where: { workspaceId: params.workspaceId, employeeId: params.employeeId, occurredAt: { gte: lookbackSince } },
              select: { occurredAt: true, locationData: true, geofenceStatus: true, conflictStatus: true },
              orderBy: { occurredAt: 'desc' },
              take: 30,
            })
            .catch(() => [])
        : Promise.resolve([]),
      typeof (this.prisma as any).attendanceVerificationReview?.count === 'function'
        ? this.prisma.attendanceVerificationReview
            .count({
              where: {
                workspaceId: params.workspaceId,
                employeeId: params.employeeId,
                status: { in: ['PENDING', 'REJECTED'] },
                createdAt: { gte: lookbackSince },
              },
            })
            .catch(() => 0)
        : Promise.resolve(0),
      typeof (this.prisma as any).attendanceTrustedDevice?.count === 'function'
        ? this.prisma.attendanceTrustedDevice
            .count({
              where: {
                workspaceId: params.workspaceId,
                employeeId: params.employeeId,
                firstSeenAt: { gte: lookbackSince },
              },
            })
            .catch(() => 0)
        : Promise.resolve(0),
    ]);

    const recentSamples: RecentPunchLocationSample[] = (recentPunches as any[]).map((p) => ({
      occurredAt: new Date(p.occurredAt),
      latitude: typeof p.locationData?.latitude === 'number' ? p.locationData.latitude : null,
      longitude: typeof p.locationData?.longitude === 'number' ? p.locationData.longitude : null,
      accuracyMeters: typeof p.locationData?.accuracyMeters === 'number' ? p.locationData.accuracyMeters : null,
      geofenceStatus: p.geofenceStatus || null,
    }));

    const offlineConflicts = (recentPunches as any[]).filter((p) => p.conflictStatus === 'CONFLICT').length;

    const locationSignals = detectLocationRiskSignals({
      latitude: params.latitude,
      longitude: params.longitude,
      accuracyMeters: params.accuracyMeters,
      isMocked: params.isMocked,
      clientRecordedAt: params.clientRecordedAt ?? null,
      occurredAt: params.occurredAt,
      maxAccuracyMeters: params.policy.maxGpsAccuracyMeters ?? 150,
      maxAgeSeconds: params.policy.gpsMaxAgeSeconds ?? 900,
      futureSkewSeconds: params.policy.gpsFutureSkewSeconds ?? 300,
      insidePlace: params.insidePlace,
      geofenceEvaluated: params.geofenceEvaluated,
      recentSamples,
      riskConfig: riskCfg,
    });

    if (params.extraSignals?.length) {
      locationSignals.push(...params.extraSignals);
    }

    return assessAttendanceRisk({
      policyConfig: riskCfg,
      locationSignals,
      deviceTrustStatus: params.deviceTrustStatus ?? null,
      recentDeviceChanges,
      selfieReused: params.selfieReused,
      unexpectedMethod: params.unexpectedMethod,
      networkStatus: params.networkStatus ?? null,
      ignoredUntrustedProxyHeader: params.ignoredUntrustedProxyHeader,
      offlineConflictCount: offlineConflicts,
      recentExceptionCount: recentReviews,
      isOffline: params.isOffline,
    });
  }

  async createVerificationReviewTx(
    txDb: PrismaService,
    params: {
      workspaceId: string;
      employeeId: string;
      userId?: string | null;
      attendanceRecordId?: string | null;
      punchEventId?: string | null;
      dateKey: string;
      queueCategory: string;
      riskAssessment: AttendanceRiskAssessment;
      verificationResults: unknown[];
      actorId?: string | null;
      departmentId?: string | null;
    },
  ) {
    if (typeof (txDb as any).attendanceVerificationReview?.create !== 'function') return null;

    const review = await txDb.attendanceVerificationReview.create({
      data: {
        workspaceId: params.workspaceId,
        employeeId: params.employeeId,
        attendanceRecordId: params.attendanceRecordId ?? null,
        punchEventId: params.punchEventId ?? null,
        dateKey: params.dateKey,
        queueCategory: params.queueCategory,
        status: 'PENDING',
        riskLevel: params.riskAssessment.riskLevel,
        riskScore: params.riskAssessment.riskScore,
        riskSignals: params.riskAssessment.signals as any,
        verificationResults: params.verificationResults as any,
        triggeredActions: params.riskAssessment.triggeredActions as any,
      },
    });

    // Optional Approval Engine linkage when workflow exists (never creates a parallel approval system)
    if (this.approvalEngine && params.actorId) {
      const appReq = await this.approvalEngine
        .submit(params.actorId, {
          workspaceId: params.workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `att_ver_review:${review.id}`,
          module: 'HRMS',
          entityType: 'ATTENDANCE_VERIFICATION_REVIEW',
          entityId: review.id,
          departmentId: params.departmentId || null,
          title: `Verification Review (${params.queueCategory}) - ${params.dateKey}`,
          remarks: params.riskAssessment.signals.map((s) => s.message).join('; ').slice(0, 500) || null,
          idempotencyKey: `att_ver_review:${review.id}`,
        })
        .catch(() => null);
      if (appReq?.id) {
        await txDb.attendanceVerificationReview.update({
          where: { id: review.id },
          data: { approvalRequestId: appReq.id },
        });
      }
    }

    return review;
  }

  // ---------------------------------------------------------------------------
  // 4. Verification Timeline (Privacy-Masked Coordinates)
  // ---------------------------------------------------------------------------

  async getVerificationTimeline(actorId: string, workspaceId: string, recordId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const record = await this.prisma.attendanceRecord.findFirst({
      where: { id: recordId, workspaceId },
      include: {
        employee: { select: { id: true, userId: true, firstName: true, lastName: true, employeeCode: true, departmentId: true } },
        punchEvents: {
          orderBy: { occurredAt: 'asc' },
          include: {
            qrTerminal: { select: { id: true, name: true, code: true, locationId: true, branchId: true } },
            deviceAdapter: { select: { id: true, name: true, providerType: true } },
          },
        },
        sessions: { orderBy: { startedAt: 'asc' } },
        verificationReviews: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!record) {
      throw new NotFoundException({ code: 'ATTENDANCE_NOT_FOUND', message: 'Attendance record not found.' });
    }

    const visibleEmployeeIds = await resolveEvidenceEmployeeIds(this.authz, this.employeesService, actorId, workspaceId);
    const isOwn = record.employee?.userId === actorId;
    if (!isOwn && visibleEmployeeIds !== null && !visibleEmployeeIds.includes(record.employeeId)) {
      throw new ForbiddenException({ code: 'ATTENDANCE_SCOPE_FORBIDDEN', message: 'You cannot inspect verification evidence for this employee.' });
    }

    const settings = this.reconciliation ? await this.reconciliation.getAttendanceSettings(workspaceId).catch(() => null) : null;
    const rawCoordsAllowed = isOwn || (await this.canViewRawCoordinates(actorId, workspaceId, settings?.locationPolicy));

    const stamps =
      typeof (this.prisma as any).locationAttendanceStamp?.findMany === 'function'
        ? await this.prisma.locationAttendanceStamp
            .findMany({ where: { workspaceId, attendanceRecordId: record.id } })
            .catch(() => [])
        : [];

    return {
      attendanceRecordId: record.id,
      date: formatDateKeyInTz(record.date, settings?.timezone || 'UTC'),
      employee: record.employee,
      verificationStatus: record.verificationStatus,
      riskLevel: record.riskLevel,
      riskScore: record.riskScore,
      riskFlags: record.riskFlags,
      deviceTrustStatus: record.deviceTrustStatus,
      networkStatus: record.networkStatus,
      verificationSummary: record.verificationSummary,
      reviewedById: record.verificationReviewedById,
      reviewedAt: record.verificationReviewedAt,
      locationStamps: (stamps as any[]).map((s) => ({
        phase: s.phase,
        placeId: s.placeId,
        placeName: s.placeName,
        insidePlace: s.insidePlace,
        distanceMeters: s.distanceMeters,
        accuracyMeters: s.accuracyMeters,
        flags: s.flags,
        recordedAt: s.recordedAt,
        coordinatesRedacted: !rawCoordsAllowed || Boolean(s.coordinatesPurgedAt),
        ...(rawCoordsAllowed && !s.coordinatesPurgedAt ? { latitude: s.latitude, longitude: s.longitude } : {}),
      })),
      timeline: record.punchEvents.map((p: any) => ({
        id: p.id,
        eventType: p.eventType,
        method: p.method,
        workMode: p.workMode,
        occurredAt: p.occurredAt,
        receivedAt: p.receivedAt,
        policyVersionId: p.policyVersionId,
        isOffline: p.isOffline,
        conflictStatus: p.conflictStatus,
        conflictReason: p.conflictReason,
        geofenceStatus: p.geofenceStatus,
        distanceMeters: p.distanceMeters,
        verificationResults: p.verificationResults,
        riskLevel: p.riskLevel,
        riskScore: p.riskScore,
        riskSignals: p.riskSignals,
        deviceId: p.deviceId,
        deviceTrustStatus: p.deviceTrustStatus,
        networkStatus: p.networkStatus,
        qrTerminal: p.qrTerminal,
        deviceAdapter: p.deviceAdapter,
        hasSelfie: Boolean(p.selfieAssetId && !p.selfiePurgedAt),
        selfieAssetId: p.selfieAssetId && !p.selfiePurgedAt ? p.selfieAssetId : null,
        selfiePurgedAt: p.selfiePurgedAt,
        location: rawCoordsAllowed
          ? p.locationData
          : p.locationData
            ? {
                accuracyMeters: (p.locationData as any)?.accuracyMeters ?? null,
                placeId: (p.locationData as any)?.placeId ?? null,
                placeName: (p.locationData as any)?.placeName ?? null,
                coordinatesRedacted: true,
              }
            : null,
      })),
      reviews: record.verificationReviews,
    };
  }

  // ---------------------------------------------------------------------------
  // 5. Verification Review & Exception Queue + Appeals
  // ---------------------------------------------------------------------------

  async listVerificationReviews(
    actorId: string,
    workspaceId: string,
    query?: { status?: string; queueCategory?: string; riskLevel?: string; employeeId?: string },
  ) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const visibleEmployeeIds = await resolveEvidenceEmployeeIds(this.authz, this.employeesService, actorId, workspaceId);
    if (query?.employeeId && visibleEmployeeIds !== null && !visibleEmployeeIds.includes(query.employeeId)) {
      throw new ForbiddenException({ code: 'ATTENDANCE_SCOPE_FORBIDDEN', message: 'Employee is outside your scope.' });
    }

    return this.prisma.attendanceVerificationReview.findMany({
      where: {
        workspaceId,
        ...(query?.employeeId ? { employeeId: query.employeeId } : {}),
        ...(visibleEmployeeIds !== null && !query?.employeeId ? { employeeId: { in: visibleEmployeeIds } } : {}),
        ...(query?.status ? { status: query.status.toUpperCase() } : {}),
        ...(query?.queueCategory ? { queueCategory: query.queueCategory.toUpperCase() } : {}),
        ...(query?.riskLevel ? { riskLevel: query.riskLevel.toUpperCase() } : {}),
      },
      include: {
        employee: { select: { id: true, firstName: true, lastName: true, employeeCode: true, departmentId: true } },
        attendanceRecord: {
          select: {
            id: true,
            date: true,
            status: true,
            workMode: true,
            verificationStatus: true,
            discrepancyCode: true,
            discrepancyStatus: true,
            payrollLockedAt: true,
            periodLockedAt: true,
          },
        },
      },
      orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      take: 250,
    });
  }

  async decideVerificationReview(
    actorId: string,
    workspaceId: string,
    reviewId: string,
    dto: { decision: 'APPROVE' | 'REJECT' | 'REQUEST_MORE_EVIDENCE'; reason: string },
  ) {
    const canApprove = await this.authz.can(actorId, PermissionKey.ATTENDANCE_APPROVE, { workspaceId });
    const canManage = await this.authz.can(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId });
    if (!canApprove && !canManage) {
      throw new ForbiddenException({ code: 'ATTENDANCE_APPROVE_REQUIRED', message: 'Approval permission required to decide verification exceptions.' });
    }
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
    }
    const reason = dto.reason?.trim();
    if (!reason) {
      throw new BadRequestException({ code: 'DECISION_REASON_REQUIRED', message: 'A mandatory decision reason is required.' });
    }
    const decision = String(dto.decision || '').toUpperCase();
    if (!['APPROVE', 'REJECT', 'REQUEST_MORE_EVIDENCE'].includes(decision)) {
      throw new BadRequestException({ code: 'INVALID_DECISION', message: 'Choose approve, reject or request more evidence.' });
    }

    const review = await this.prisma.attendanceVerificationReview.findFirst({
      where: { id: reviewId, workspaceId },
      include: { employee: { select: { userId: true } } },
    });
    if (!review) {
      throw new NotFoundException({ code: 'VERIFICATION_REVIEW_NOT_FOUND', message: 'Verification review item not found.' });
    }

    const grant = await assertAttendanceCapability(this.authz, actorId, workspaceId, 'approvals');
    const visibleEmployeeIds = await this.employeesService.getVisibleEmployeeIdsForScope(actorId, workspaceId, grant.scope);
    if (visibleEmployeeIds !== null && !visibleEmployeeIds.includes(review.employeeId)) {
      throw new ForbiddenException({ code: 'ATTENDANCE_SCOPE_FORBIDDEN', message: 'Employee is outside your approval scope.' });
    }
    await assertNotRequestMaker(
      this.prisma,
      actorId,
      { workspaceId, employeeUserId: review.employee?.userId, approvalRequestId: review.approvalRequestId },
      'You cannot decide the verification review of your own attendance.',
    );
    this.assertReviewOpen(review.status);
    await this.assertReviewNotLocked(workspaceId, review);

    if (decision !== 'REQUEST_MORE_EVIDENCE') {
      // The approval engine decides first. Whatever it refuses stays undecided here as well.
      const linked = await decideLinkedApproval(
        { prisma: this.prisma, engine: this.approvalEngine },
        {
          actorId,
          workspaceId,
          approvalRequestId: review.approvalRequestId,
          decision: decision as 'APPROVE' | 'REJECT',
          comment: reason,
        },
      );
      if (linked.outcome === 'IN_REVIEW') {
        // Another approval level still has to decide: attendance keeps its status until then
        return this.prisma.attendanceVerificationReview.findFirst({ where: { id: review.id, workspaceId } });
      }
    }

    return this.applyReviewDecision(workspaceId, review.id, decision as VerificationDecision, reason, actorId);
  }

  private assertReviewOpen(status: string) {
    if (!OPEN_REVIEW_STATUSES.includes(status)) {
      throw new ConflictException({
        code: 'VERIFICATION_REVIEW_ALREADY_DECIDED',
        message: `This verification review is already ${status.toLowerCase().replace(/_/g, ' ')}. The employee can appeal it.`,
      });
    }
  }

  private async assertReviewNotLocked(
    workspaceId: string,
    review: { dateKey: string; attendanceRecordId?: string | null },
    db: PrismaService = this.prisma,
    tx?: Prisma.TransactionClient,
  ) {
    const rec = review.attendanceRecordId
      ? await db.attendanceRecord.findFirst({
          where: { id: review.attendanceRecordId, workspaceId },
          select: { payrollLockedAt: true, periodLockedAt: true },
        })
      : null;
    const lockedPeriod = this.reconciliation ? await this.reconciliation.isDatePeriodLocked(workspaceId, review.dateKey, tx) : null;
    if (rec?.payrollLockedAt || rec?.periodLockedAt || lockedPeriod) {
      throw new ConflictException({
        code: rec?.payrollLockedAt ? 'PAYROLL_PERIOD_LOCKED' : 'ATTENDANCE_PERIOD_LOCKED',
        message: 'Cannot mutate verification status for a locked attendance or payroll period.',
      });
    }
  }

  /**
   * Writes a final decision to the review, the attendance record and the recalculated day in one transaction.
   * Only the caller that closes the open review writes; a repeated click or a late approval event changes nothing.
   */
  private async applyReviewDecision(
    workspaceId: string,
    reviewId: string,
    decision: VerificationDecision,
    reason: string,
    actorId: string,
  ) {
    const reviewStatus = REVIEW_STATUS_FOR[decision];
    const now = new Date();
    const result = await this.prisma.$transaction(async (rawTx) => {
      const tx = rawTx as unknown as PrismaService;
      const review = await tx.attendanceVerificationReview.findFirst({ where: { id: reviewId, workspaceId } });
      if (!review) {
        throw new NotFoundException({ code: 'VERIFICATION_REVIEW_NOT_FOUND', message: 'Verification review item not found.' });
      }
      await rawTx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1))`, `att:${workspaceId}:${review.employeeId}`);
      await this.assertReviewNotLocked(workspaceId, review, tx, rawTx);

      const claimed = await tx.attendanceVerificationReview.updateMany({
        where: { id: review.id, workspaceId, status: { in: OPEN_REVIEW_STATUSES } },
        data: { status: reviewStatus, decisionReason: reason, decidedById: actorId, decidedAt: now },
      });
      const row = await tx.attendanceVerificationReview.findUniqueOrThrow({ where: { id: review.id } });
      if (claimed.count === 0) {
        if (row.status !== reviewStatus) this.assertReviewOpen(row.status);
        return { row, written: false };
      }

      if (review.attendanceRecordId) {
        const rec = await tx.attendanceRecord.findFirst({ where: { id: review.attendanceRecordId, workspaceId } });
        if (rec) {
          await tx.attendanceRecord.update({
            where: { id: rec.id },
            data: {
              verificationStatus: decision === 'APPROVE' ? 'VERIFIED' : decision === 'REJECT' ? 'FAILED' : 'REVIEW_REQUIRED',
              verificationReviewedById: actorId,
              verificationReviewedAt: now,
              // Approving the evidence says nothing about a check-out that is still missing
              ...(decision === 'APPROVE' && rec.discrepancyStatus === 'OPEN' && rec.discrepancyCode !== 'MISSING_PUNCH'
                ? { discrepancyStatus: 'WAIVED', resolvedById: actorId, resolvedAt: now, discrepancyResolutionNote: reason }
                : decision === 'REJECT'
                  ? { discrepancyCode: rec.discrepancyCode || 'VERIFICATION_FAILED', discrepancyStatus: 'OPEN', discrepancyResolutionNote: reason }
                  : {}),
            },
          });
          if (this.reconciliation && decision !== 'REQUEST_MORE_EVIDENCE') {
            await this.reconciliation.recalculateEmployeeDay(workspaceId, review.employeeId, review.dateKey, { actorId, prismaTx: rawTx });
          }
        }
      }
      return { row, written: true };
    }, TX);
    if (!result.written) return result.row;

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: `attendance.verification_review_${reviewStatus.toLowerCase()}`,
      resourceType: 'attendance_verification_review',
      resourceId: result.row.id,
      newValues: { status: reviewStatus, reason, attendanceRecordId: result.row.attendanceRecordId },
    });
    await this.emitOutboxSafe(
      'attendance.verification.decided',
      workspaceId,
      actorId,
      'ATTENDANCE_VERIFICATION_REVIEW',
      result.row.id,
      {
        reviewId: result.row.id,
        attendanceRecordId: result.row.attendanceRecordId,
        employeeId: result.row.employeeId,
        dateKey: result.row.dateKey,
        status: reviewStatus,
        decision,
      },
    );
    return result.row;
  }

  async appealVerificationReview(actorId: string, workspaceId: string, reviewId: string, reason: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    const emp = await this.employeesService.resolveEmployeeForActor(workspaceId, actorId).catch(() => null);
    if (!emp) {
      throw new ForbiddenException({ code: 'EMPLOYEE_PROFILE_REQUIRED', message: 'Employee profile required.' });
    }
    if (!reason || !reason.trim()) {
      throw new BadRequestException({ code: 'APPEAL_REASON_REQUIRED', message: 'Provide an explanation for your appeal.' });
    }
    const review = await this.prisma.attendanceVerificationReview.findFirst({
      where: { id: reviewId, workspaceId, employeeId: emp.id },
    });
    if (!review) {
      throw new NotFoundException({ code: 'VERIFICATION_REVIEW_NOT_FOUND', message: 'Verification review item not found.' });
    }
    if (!['REJECTED', 'MORE_EVIDENCE_REQUESTED', 'PENDING'].includes(review.status)) {
      throw new ConflictException({
        code: 'VERIFICATION_REVIEW_NOT_APPEALABLE',
        message: `This review is ${review.status.toLowerCase()} and cannot be appealed.`,
      });
    }

    // A closed approval cannot decide the appeal, so the appeal starts a new one
    let approvalRequestId = review.approvalRequestId;
    if (approvalRequestId && this.approvalEngine) {
      const linked = await this.prisma.approvalRequest.findFirst({ where: { id: approvalRequestId, workspaceId }, select: { status: true } });
      if (!linked || !['PENDING', 'IN_REVIEW'].includes(linked.status)) {
        const round = `att_ver_review:${review.id}:appeal:${crypto.randomUUID()}`;
        const request = await this.approvalEngine.submit(actorId, {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: round,
          module: 'HRMS',
          entityType: 'ATTENDANCE_VERIFICATION_REVIEW',
          entityId: review.id,
          departmentId: emp.departmentId || null,
          title: `Verification appeal (${review.queueCategory}) - ${review.dateKey}`,
          remarks: reason.trim().slice(0, 500),
          idempotencyKey: round,
        });
        approvalRequestId = request?.id ?? null;
      }
    }
    return this.prisma.attendanceVerificationReview.update({
      where: { id: review.id },
      data: {
        status: 'APPEALED',
        approvalRequestId,
        appealReason: reason.trim().slice(0, 1000),
        appealedAt: new Date(),
      },
    });
  }

  // ---------------------------------------------------------------------------
  // 6. Automated Evidence Retention Cleanup (Preserves Derived Outcomes & Logs)
  // ---------------------------------------------------------------------------

  async purgeExpiredSelfieEvidenceForWorkspace(
    actorId: string,
    workspaceId: string,
  ): Promise<{ purgedCount: number; preservedHoldCount: number }> {
    if (!workspaceId) {
      throw new ForbiddenException({
        code: 'WORKSPACE_ACCESS_DENIED',
        message: 'A valid workspaceId is required to purge expired selfie evidence.',
      });
    }
    if (this.tenantSecurity) {
      await this.tenantSecurity.assertActiveWorkspaceMembership(actorId, workspaceId, { disallowClient: true, disallowGuest: true });
    }
    // Deletes evidence of everyone in the workspace, so the right has to cover everyone
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'evidenceManage', { workspaceWide: true });
    await this.entitlements?.assertAttendanceAccess(workspaceId, 'WRITE');
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.selfie_retention_purge_triggered',
      resourceType: 'stored_file_asset',
      resourceId: workspaceId,
    });
    return this.purgeExpiredSelfieEvidence(workspaceId, actorId);
  }

  async purgeExpiredSelfieEvidence(workspaceId?: string, actorId?: string): Promise<{ purgedCount: number; preservedHoldCount: number }> {
    if (!this.storage || typeof (this.prisma as any).storedFileAsset?.findMany !== 'function') {
      return { purgedCount: 0, preservedHoldCount: 0 };
    }
    const now = new Date();
    // Retention comes from the stored settings only. Without a readable policy nothing is deleted.
    const platformPolicy = this.entitlements ? await this.entitlements.getAttendancePlatformPolicy() : null;
    const platformMaxSelfieDays = Number((platformPolicy as any)?.maxSelfieRetentionDays ?? 90);
    const workspaceSettings = workspaceId && this.reconciliation ? await this.reconciliation.getAttendanceSettings(workspaceId) : null;
    const retentionDays = Number(workspaceSettings?.selfieRetentionDays ?? platformMaxSelfieDays);
    if (!Number.isFinite(retentionDays) || retentionDays < 1) {
      throw new ConflictException({ code: 'INVALID_RETENTION_POLICY', message: 'The selfie retention period is not valid. Nothing was deleted.' });
    }
    const platformFallbackCutoff = new Date(now.getTime() - retentionDays * 86_400_000);

    const expiredAssets = await this.prisma.storedFileAsset.findMany({
      where: {
        ...(workspaceId ? { workspaceId } : {}),
        entityType: 'ATTENDANCE_SELFIE',
        deletedAt: null,
        OR: [
          { expiresAt: { lte: now } },
          { expiresAt: null, createdAt: { lte: platformFallbackCutoff } },
        ],
      },
      take: 250,
    });

    let purgedCount = 0;
    let preservedHoldCount = 0;

    for (const asset of expiredAssets) {
      // Do not delete evidence while a verification review/appeal or an attendance request about that day is open
      const punches = await this.prisma.attendancePunchEvent.findMany({
        where: { ...(asset.workspaceId ? { workspaceId: asset.workspaceId } : {}), selfieAssetId: asset.id },
        select: {
          id: true,
          workspaceId: true,
          employeeId: true,
          dateKey: true,
          attendanceRecord: {
            select: { verificationReviews: { where: { status: { in: OPEN_REVIEW_STATUSES } }, select: { id: true }, take: 1 } },
          },
        },
      });
      const onHold =
        punches.some((p) => (p.attendanceRecord?.verificationReviews || []).length > 0) ||
        (punches.length > 0 &&
          (await this.prisma.hrmsWorkforceRequest.count({
            where: {
              OR: punches.map((p) => ({
                workspaceId: p.workspaceId,
                employeeId: p.employeeId,
                targetDate: new Date(`${p.dateKey}T00:00:00.000Z`),
              })),
              requestType: { startsWith: 'ATTENDANCE_' },
              status: { in: ['PENDING', 'IN_REVIEW', 'CHANGES_REQUESTED'] },
            },
          })) > 0);
      if (onHold) {
        preservedHoldCount++;
        continue;
      }

      try {
        await this.storage.deleteObject({
          providerKey: asset.providerKey,
          storageKey: asset.storageKey,
          bucketName: asset.bucketName,
          assetId: asset.id,
        });
      } catch (err: any) {
        // Still stored, so it is not reported as purged; the next run tries again
        this.logger.warn(`Selfie ${asset.id} could not be deleted: ${err?.message}`);
        continue;
      }
      await this.prisma.attendancePunchEvent.updateMany({
        where: { selfieAssetId: asset.id, ...(asset.workspaceId ? { workspaceId: asset.workspaceId } : {}) },
        data: { selfiePurgedAt: now },
      });
      purgedCount++;
    }

    if (purgedCount > 0 && workspaceId && actorId) {
      await this.audit.logEvent({
        userId: actorId,
        workspaceId,
        action: 'attendance.selfie_retention_purged',
        resourceType: 'stored_file_asset',
        resourceId: workspaceId,
        newValues: { purgedCount, preservedHoldCount },
      });
    }

    return { purgedCount, preservedHoldCount };
  }
}
