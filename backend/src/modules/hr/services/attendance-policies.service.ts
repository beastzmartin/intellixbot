import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { dec, roundDec } from '../../../common/utils/decimal.util';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { OutboxService } from '../../events/services/outbox.service';
import { dateKeyToUtcDate, eachDateKey, formatDateKeyInTz } from '../../hrms/domain/workforce-calculator';
import { evaluateCompOffLotsFifo } from '../../hrms/domain/hrms-attendance-integration.domain';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import {
  DEVICE_TRUST_FLOOR_RANK,
  DeviceTrustFloorMode,
  EntitlementsService,
} from '../../saas/core/entitlements.service';
import { ATTENDANCE_PLATFORM_METHODS } from '../../saas/platform/platform.dto';
import {
  ATTENDANCE_POLICY_TEMPLATES,
  AttendancePolicyRuleSet,
  calculateAttendanceOutcomeWithPolicy,
  DEFAULT_ATTENDANCE_POLICY_RULESET,
  DEFAULT_POLICY_SCOPE_PRIORITY,
  detectAssignmentConflicts,
  doesAssignmentMatchEmployee,
  EmployeeMatchProfile,
  evaluateVerificationRequirements,
  normalizePolicyRuleSet,
  POLICY_SCOPE_TYPES,
  PolicyScopeType,
  resolveUnifiedAttendancePolicy,
  validatePolicyRuleSet,
} from '../domain/attendance-policy.domain';
import {
  ActivateAttendancePolicyVersionDto,
  CreateAttendancePolicyDto,
  CreateAttendancePolicyVersionDto,
  CreateAttendancePolicyWaiverDto,
  CreatePolicyFromTemplateDto,
  DuplicateAttendancePolicyDto,
  RecalculateUnlockedRangeDto,
  SimulateAttendancePolicyDto,
  UpdateAttendancePolicyMetaDto,
  UpsertPolicyAssignmentDto,
} from '../dto/attendance-policy.dto';
import { AttendanceReconciliationService } from './attendance-reconciliation.service';
import { EmployeesService } from './employees.service';
import { assertAttendanceCapability, findAttendanceGrant } from './attendance-capabilities.helper';

@Injectable()
export class AttendancePoliciesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly reconciliation: AttendanceReconciliationService,
    private readonly employeesService: EmployeesService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly entitlements?: EntitlementsService,
    @Optional() private readonly audit?: AuditService,
    @Optional() private readonly outbox?: OutboxService,
    @Optional() private readonly notifications?: NotificationEngineService,
  ) {}

  private async runWithWorkspacePolicyLock<T>(workspaceId: string, fn: (db: PrismaService) => Promise<T>): Promise<T> {
    if (typeof (this.prisma as any).$transaction === 'function') {
      return this.prisma.$transaction(async (rawTx: any) => {
        if (typeof rawTx?.$executeRawUnsafe === 'function') {
          await rawTx.$executeRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext($1))`, `attpol:${workspaceId}`).catch(() => null);
        }
        const db = (rawTx && typeof rawTx.attendancePolicy?.findMany === 'function' ? rawTx : this.prisma) as PrismaService;
        return fn(db);
      });
    }
    return fn(this.prisma);
  }

  /**
   * Ensures existing WorkspaceSettings.attendanceRules are preserved as an explicit Default Attendance Policy
   * without altering existing employee behavior.
   */
  async ensureDefaultPolicyForWorkspace(workspaceId: string, actorId?: string | null) {
    const existingCount = await this.prisma.attendancePolicy.count({ where: { workspaceId } });
    if (existingCount > 0) return null;

    return this.runWithWorkspacePolicyLock(workspaceId, async (db) => {
      const again = await db.attendancePolicy.count({ where: { workspaceId } });
      if (again > 0) return null;

      const meta = await this.reconciliation.getWorkspaceMeta(workspaceId);
      const wsRulesRaw = parseJsonSafe<Record<string, any>>(meta.settings?.attendanceRules, {});
      const initialRules = normalizePolicyRuleSet(wsRulesRaw, DEFAULT_ATTENDANCE_POLICY_RULESET);
      const now = new Date();

      const policy = await db.attendancePolicy.create({
        data: {
          workspaceId,
          code: 'DEFAULT_WS',
          name: 'Workspace Default Policy',
          description: 'Auto-preserved baseline policy initialized from Workspace Attendance Settings.',
          color: '#2563EB',
          status: 'ACTIVE',
          isDefault: true,
          isSystemFallback: true,
          latestVersionNumber: 1,
          activeEffectiveFrom: null,
          createdById: actorId ?? null,
          updatedById: actorId ?? null,
        },
      });

      const version = await db.attendancePolicyVersion.create({
        data: {
          workspaceId,
          policyId: policy.id,
          version: 1,
          status: 'ACTIVE',
          rules: initialRules as unknown as Prisma.InputJsonValue,
          changeReason: 'Auto-initialized default policy preserving existing workspace attendance settings.',
          effectiveFrom: null,
          activatedAt: now,
          activatedById: actorId ?? null,
          createdById: actorId ?? null,
        },
      });

      await db.attendancePolicy.update({
        where: { id: policy.id },
        data: { currentVersionId: version.id },
      });

      await db.attendancePolicyAssignment.create({
        data: {
          workspaceId,
          policyId: policy.id,
          scopeType: 'WORKSPACE',
          scopeTargetId: 'DEFAULT',
          scopeTargetLabel: meta.name || 'Entire Workspace',
          priority: 1000,
          effectiveFrom: null,
          isActive: true,
          createdById: actorId ?? null,
        },
      });

      return policy;
    });
  }

  /** Policies, assignments and waivers describe other people's rules. Employees read their own through `my-allowances`. */
  private async assertPolicyReader(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    for (const capability of ['settings', 'operations', 'approvals'] as const) {
      if (await findAttendanceGrant(this.authz, actorId, workspaceId, capability)) return;
    }
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'settings');
  }

  async listPolicies(
    actorId: string,
    workspaceId: string,
    query?: { status?: string; search?: string; scopeType?: string },
  ) {
    await this.assertPolicyReader(actorId, workspaceId);
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ', 'attendance_policies');
    }
    await this.ensureDefaultPolicyForWorkspace(workspaceId, actorId);

    const [policies, activeEmployees] = await Promise.all([
      this.prisma.attendancePolicy.findMany({
        where: {
          workspaceId,
          ...(query?.status && query.status !== 'ALL' ? { status: query.status.toUpperCase() } : {}),
        },
        include: {
          versions: { orderBy: { version: 'desc' } },
          assignments: { orderBy: [{ priority: 'asc' }, { createdAt: 'desc' }] },
        },
        orderBy: [{ isDefault: 'desc' }, { updatedAt: 'desc' }],
      }),
      this.prisma.employee.findMany({
        where: { workspaceId, deletedAt: null, archivedAt: null, status: 'ACTIVE' },
        select: {
          id: true,
          departmentId: true,
          branchId: true,
          teamId: true,
          designation: true,
          designationId: true,
          categoryId: true,
          employmentType: true,
          workMode: true,
          workLocation: true,
        },
      }),
    ]);

    const allActiveAssignments = policies.flatMap((p) =>
      p.assignments
        .filter((a) => a.isActive && p.status === 'ACTIVE')
        .map((a) => ({
          ...a,
          policyName: p.name,
        })),
    );
    const allConflicts = detectAssignmentConflicts(allActiveAssignments);
    const now = new Date();
    const searchLower = query?.search?.trim().toLowerCase() || '';
    const scopeFilter = query?.scopeType && query.scopeType !== 'ALL' ? query.scopeType.toUpperCase() : null;

    const items = policies
      .filter((p) => {
        if (searchLower) {
          const hit =
            p.name.toLowerCase().includes(searchLower) ||
            p.code.toLowerCase().includes(searchLower) ||
            (p.description || '').toLowerCase().includes(searchLower);
          if (!hit) return false;
        }
        if (scopeFilter) {
          return p.assignments.some((a) => a.isActive && a.scopeType.toUpperCase() === scopeFilter);
        }
        return true;
      })
      .map((p) => {
        const activeAssigns = p.assignments.filter((a) => a.isActive);
        const affectedEmployeeCount =
          p.status !== 'ACTIVE'
            ? 0
            : activeEmployees.filter((emp) =>
                activeAssigns.some((a) => doesAssignmentMatchEmployee(a, emp, now)),
              ).length;
        const policyConflicts = allConflicts.filter((c) => c.policyIds.includes(p.id));
        const currentVersion =
          p.versions.find((v) => v.id === p.currentVersionId) ||
          p.versions.find((v) => v.status === 'ACTIVE') ||
          p.versions[0] ||
          null;
        return {
          ...p,
          currentVersion,
          activeAssignmentCount: activeAssigns.length,
          affectedEmployeeCount,
          conflictCount: policyConflicts.length,
          conflicts: policyConflicts,
        };
      });

    return {
      policies: items,
      conflicts: allConflicts,
      totalActiveEmployees: activeEmployees.length,
    };
  }

  async getPolicyDetail(actorId: string, workspaceId: string, policyId: string) {
    await this.assertPolicyReader(actorId, workspaceId);
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const policy = await this.prisma.attendancePolicy.findFirst({
      where: { id: policyId, workspaceId },
      include: {
        versions: { orderBy: { version: 'desc' } },
        assignments: { orderBy: [{ priority: 'asc' }, { createdAt: 'desc' }] },
        waivers: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!policy) {
      throw new NotFoundException({ code: 'POLICY_NOT_FOUND', message: 'Attendance policy not found.' });
    }
    const allAssigns = await this.prisma.attendancePolicyAssignment.findMany({
      where: { workspaceId, isActive: true, policy: { status: 'ACTIVE', archivedAt: null } },
      include: { policy: { select: { name: true } } },
    });
    const conflicts = detectAssignmentConflicts(
      allAssigns.map((a) => ({ ...a, policyName: a.policy?.name })),
    ).filter((c) => c.policyIds.includes(policy.id));

    return { ...policy, conflicts };
  }

  async listTemplates(actorId: string, workspaceId: string) {
    await this.assertPolicyReader(actorId, workspaceId);
    return ATTENDANCE_POLICY_TEMPLATES;
  }

  async getMetadataOptions(actorId: string, workspaceId: string) {
    await this.assertPolicyReader(actorId, workspaceId);
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const [
      wsMeta,
      departments,
      teams,
      hrmsTeams,
      branches,
      designations,
      categories,
      locations,
      employees,
      platformPolicy,
      assignments,
    ] = await Promise.all([
      this.reconciliation.getWorkspaceMeta(workspaceId),
      this.prisma.department.findMany({ where: { workspaceId, deletedAt: null, archivedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.team.findMany({ where: { workspaceId, archivedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } }),
      this.prisma.hrmsTeam.findMany({ where: { workspaceId, deletedAt: null }, select: { id: true, name: true }, orderBy: { name: 'asc' } }).catch(() => []),
      this.prisma.hrmsBranch.findMany({ where: { workspaceId, deletedAt: null }, select: { id: true, name: true, code: true }, orderBy: { name: 'asc' } }).catch(() => []),
      this.prisma.hrmsDesignation.findMany({ where: { workspaceId, deletedAt: null }, select: { id: true, name: true, code: true }, orderBy: { name: 'asc' } }).catch(() => []),
      this.prisma.hrmsEmployeeCategory.findMany({ where: { workspaceId }, select: { id: true, name: true, code: true }, orderBy: { name: 'asc' } }).catch(() => []),
      this.prisma.workspaceLocation.findMany({
        where: { workspaceId, archivedAt: null },
        select: { id: true, name: true, defaultRadiusMeters: true, geofenceEnabled: true, kind: true },
        orderBy: [{ geofenceEnabled: 'desc' }, { name: 'asc' }],
      }),
      this.prisma.employee.findMany({
        where: { workspaceId, deletedAt: null, archivedAt: null, status: 'ACTIVE' },
        select: {
          id: true,
          userId: true,
          employeeCode: true,
          fullName: true,
          departmentId: true,
          branchId: true,
          teamId: true,
          designation: true,
          designationId: true,
          categoryId: true,
          employmentType: true,
          workMode: true,
          workLocation: true,
        },
        orderBy: { fullName: 'asc' },
        take: 400,
      }),
      this.entitlements ? this.entitlements.getAttendancePlatformPolicy().catch(() => null) : Promise.resolve(null),
      this.prisma.attendancePolicyAssignment.findMany({
        where: { workspaceId, isActive: true, policy: { status: 'ACTIVE', archivedAt: null } },
        include: { policy: { select: { name: true } } },
      }),
    ]);

    const wsRulesRaw = parseJsonSafe<Record<string, any>>(wsMeta.settings?.attendanceRules, {});
    const scopePriorityOrder: PolicyScopeType[] = Array.isArray(wsRulesRaw.scopePriorityOrder)
      ? wsRulesRaw.scopePriorityOrder
      : DEFAULT_POLICY_SCOPE_PRIORITY;

    const mergedTeams = new Map<string, { id: string; name: string }>();
    for (const t of [...teams, ...hrmsTeams]) {
      mergedTeams.set(t.id, t);
    }

    const employmentTypes = Array.from(
      new Set(['FULL_TIME', 'PART_TIME', 'CONTRACT', 'INTERN', 'FREELANCE', ...employees.map((e) => e.employmentType).filter(Boolean)]),
    );
    const workModes = ['ON_SITE', 'HYBRID', 'REMOTE', 'FIELD'];
    const conflicts = detectAssignmentConflicts(assignments.map((a) => ({ ...a, policyName: a.policy?.name })));

    return {
      workspaceId,
      timezone: wsMeta.timezone,
      scopePriorityOrder,
      scopeTypes: POLICY_SCOPE_TYPES,
      departments,
      teams: Array.from(mergedTeams.values()),
      branches,
      designations,
      categories,
      locations,
      employees,
      employmentTypes,
      workModes,
      platformPolicy,
      conflicts,
      templates: ATTENDANCE_POLICY_TEMPLATES,
    };
  }

  private async assertRulesCompliantWithPlatform(workspaceId: string, rules: AttendancePolicyRuleSet) {
    const errors = validatePolicyRuleSet(rules);
    if (errors.length > 0) {
      throw new BadRequestException({
        code: 'INVALID_POLICY_RULES',
        message: errors.join(' '),
        errors,
      });
    }
    const effLimits =
      typeof (this.entitlements as any)?.getEffectiveAttendanceLimits === 'function'
        ? await this.entitlements!.getEffectiveAttendanceLimits(workspaceId).catch(() => null)
        : null;
    const platformPolicy =
      effLimits?.platformPolicy ??
      (typeof (this.entitlements as any)?.getAttendancePlatformPolicy === 'function'
        ? await this.entitlements!.getAttendancePlatformPolicy().catch(() => null)
        : null);
    if (platformPolicy) {
      const wsBlocked = new Set((effLimits?.restrictions?.disallowedMethods || []).map((m: string) => String(m).toUpperCase()));
      const platformAllowed = new Set(
        (Array.isArray(platformPolicy.allowedMethods) && platformPolicy.allowedMethods.length
          ? platformPolicy.allowedMethods
          : [...ATTENDANCE_PLATFORM_METHODS]
        )
          .map((m) => String(m).toUpperCase())
          .filter((m) => !wsBlocked.has(m)),
      );
      const disallowed = (rules.allowedMethods || []).filter((m) => !platformAllowed.has(String(m).toUpperCase()));
      if (disallowed.length > 0) {
        throw new BadRequestException({
          code: 'METHOD_DISALLOWED_BY_PLATFORM',
          message: `Methods disallowed by platform settings: ${disallowed.join(', ')}`,
          disallowedMethods: disallowed,
        });
      }
      const maxOffline = effLimits?.offlineMaxHours ?? platformPolicy.defaultOfflineMaxHours;
      if (maxOffline && rules.offlineMaxAgeHours > maxOffline) {
        throw new BadRequestException({
          code: 'OFFLINE_WINDOW_EXCEEDS_PLATFORM_MAX',
          message: `Offline sync max age (${rules.offlineMaxAgeHours}h) cannot exceed platform limit (${maxOffline}h).`,
        });
      }
      const maxSelfieRet = effLimits?.selfieRetentionDaysMax ?? platformPolicy.maxSelfieRetentionDays;
      if (maxSelfieRet && rules.selfieRetentionDays != null && rules.selfieRetentionDays > maxSelfieRet) {
        throw new BadRequestException({
          code: 'SELFIE_RETENTION_EXCEEDS_PLATFORM_MAX',
          message: `Selfie retention duration (${rules.selfieRetentionDays}d) cannot exceed platform maximum (${maxSelfieRet}d).`,
        });
      }
      const maxDevices = effLimits?.trustedDevicesPerEmployeeMax ?? (platformPolicy as any).maxTrustedDevicesPerEmployee;
      if (maxDevices && (rules as any).maxRegisteredDevicesPerEmployee > maxDevices) {
        throw new BadRequestException({
          code: 'DEVICE_LIMIT_EXCEEDS_PLATFORM_MAX',
          message: `Max registered trusted devices per employee (${(rules as any).maxRegisteredDevicesPerEmployee}) exceeds ceiling (${maxDevices}).`,
        });
      }
      if (((platformPolicy as any).enforceMockLocationBlock || effLimits?.restrictions?.forceMockLocationBlock) && rules.mockLocationPolicy && rules.mockLocationPolicy !== 'BLOCK') {
        throw new BadRequestException({
          code: 'MOCK_LOCATION_POLICY_LOCKED_BY_PLATFORM',
          message: 'Blocking mocked GPS locations is mandatory under current Platform security policy.',
        });
      }
      const dtFloor = ((effLimits?.restrictions?.minDeviceTrustMode || (platformPolicy as any).minDeviceTrustMode || 'OFF') as DeviceTrustFloorMode);
      if (rules.deviceTrustMode) {
        const reqRank = DEVICE_TRUST_FLOOR_RANK[rules.deviceTrustMode as DeviceTrustFloorMode] ?? 0;
        const floorRank = DEVICE_TRUST_FLOOR_RANK[dtFloor] ?? 0;
        if (reqRank < floorRank) {
          throw new BadRequestException({
            code: 'DEVICE_TRUST_FLOOR_VIOLATION',
            message: `Device trust mode "${rules.deviceTrustMode}" cannot be weaker than platform floor "${dtFloor}".`,
          });
        }
      }
      if ((platformPolicy as any).requireSelfieChallenge && rules.selfieChallengeRequired === false) {
        throw new BadRequestException({
          code: 'SELFIE_CHALLENGE_LOCKED_BY_PLATFORM',
          message: 'Live selfie capture challenge is mandatory under Platform security policy.',
        });
      }
      // Also verify that mandatory verificationCombinations cannot rely solely on restricted methods
      for (const [mode, combos] of Object.entries(rules.verificationCombinations || {})) {
        for (const combo of combos || []) {
          const disallowedInCombo = combo.filter((f) => {
            const up = String(f).toUpperCase();
            if (['NETWORK', 'DEVICE_TRUST'].includes(up)) return false;
            const mapped = up === 'BIOMETRIC' ? 'BIOMETRIC_WEBHOOK' : up;
            return !platformAllowed.has(mapped) && !platformAllowed.has(up);
          });
          if (disallowedInCombo.length > 0) {
            throw new BadRequestException({
              code: 'METHOD_DISALLOWED_BY_PLATFORM',
              message: `Verification combination for ${mode} includes platform-restricted method(s): ${disallowedInCombo.join(', ')}.`,
            });
          }
        }
      }
    }
  }

  async createPolicy(actorId: string, workspaceId: string, dto: CreateAttendancePolicyDto) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'settings');
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_policies');
      if (typeof (this.entitlements as any).assertCapacity === 'function') {
        await (this.entitlements as any).assertCapacity(workspaceId, 'attendance_policies_max', 1);
      }
    }
    const normalizedCode = dto.code.trim().toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    const tpl = dto.templateKey ? ATTENDANCE_POLICY_TEMPLATES.find((t) => t.key === dto.templateKey) : undefined;
    const baseRules = tpl ? tpl.rules : DEFAULT_ATTENDANCE_POLICY_RULESET;
    const rules = normalizePolicyRuleSet(dto.rules || {}, baseRules);
    await this.assertRulesCompliantWithPlatform(workspaceId, rules);

    const created = await this.runWithWorkspacePolicyLock(workspaceId, async (db) => {
      const dup = await db.attendancePolicy.findUnique({
        where: { workspaceId_code: { workspaceId, code: normalizedCode } },
      });
      if (dup) {
        throw new ConflictException({
          code: 'POLICY_CODE_EXISTS',
          message: `Attendance policy with code "${normalizedCode}" already exists.`,
        });
      }

      const now = new Date();
      const effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : null;
      const effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
      const shouldActivate = Boolean(dto.activateImmediately && (!effectiveFrom || effectiveFrom.getTime() <= now.getTime()));
      const initialStatus = shouldActivate ? 'ACTIVE' : dto.activateImmediately && effectiveFrom ? 'SCHEDULED' : 'DRAFT';

      if (dto.isDefault) {
        await db.attendancePolicy.updateMany({ where: { workspaceId, isDefault: true }, data: { isDefault: false } });
      }

      const policy = await db.attendancePolicy.create({
        data: {
          workspaceId,
          code: normalizedCode,
          name: dto.name.trim(),
          description: dto.description?.trim() || null,
          color: dto.color || tpl?.color || '#2563EB',
          status: initialStatus,
          isDefault: Boolean(dto.isDefault),
          templateKey: tpl?.key || null,
          latestVersionNumber: 1,
          activeEffectiveFrom: shouldActivate ? effectiveFrom : null,
          activeEffectiveTo: shouldActivate ? effectiveTo : null,
          createdById: actorId,
          updatedById: actorId,
        },
      });

      const version = await db.attendancePolicyVersion.create({
        data: {
          workspaceId,
          policyId: policy.id,
          version: 1,
          status: initialStatus,
          rules: rules as unknown as Prisma.InputJsonValue,
          changeReason: dto.changeReason?.trim() || 'Initial version created',
          effectiveFrom,
          effectiveTo,
          scheduledFor: initialStatus === 'SCHEDULED' ? effectiveFrom : null,
          activatedAt: shouldActivate ? now : null,
          activatedById: shouldActivate ? actorId : null,
          createdById: actorId,
        },
      });

      const finalPol = await db.attendancePolicy.update({
        where: { id: policy.id },
        data: { currentVersionId: shouldActivate ? version.id : null },
        include: { versions: true, assignments: true },
      });

      return finalPol;
    });

    await this.audit?.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance_policy.created',
      resourceType: 'attendance_policy',
      resourceId: created.id,
      newValues: { code: created.code, name: created.name, status: created.status },
    });

    return created;
  }

  async createFromTemplate(actorId: string, workspaceId: string, dto: CreatePolicyFromTemplateDto) {
    const tpl = ATTENDANCE_POLICY_TEMPLATES.find((t) => t.key === dto.templateKey);
    if (!tpl) {
      throw new NotFoundException({ code: 'TEMPLATE_NOT_FOUND', message: `Template "${dto.templateKey}" not found.` });
    }
    const suffix = Math.floor(100 + Math.random() * 900);
    return this.createPolicy(actorId, workspaceId, {
      code: (dto.code || `${tpl.key}_${suffix}`).toUpperCase(),
      name: dto.name?.trim() || tpl.name,
      description: tpl.description,
      color: tpl.color,
      templateKey: tpl.key,
      rules: tpl.rules as unknown as Record<string, unknown>,
      changeReason: `Initialized from template ${tpl.key}`,
      activateImmediately: dto.activateImmediately ?? false,
    });
  }

  async duplicatePolicy(actorId: string, workspaceId: string, policyId: string, dto: DuplicateAttendancePolicyDto) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'settings');
    const src = await this.prisma.attendancePolicy.findFirst({
      where: { id: policyId, workspaceId },
      include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
    });
    if (!src) throw new NotFoundException({ code: 'POLICY_NOT_FOUND', message: 'Source policy not found.' });
    const latestVer = src.versions[0];
    const suffix = Math.floor(100 + Math.random() * 900);
    return this.createPolicy(actorId, workspaceId, {
      code: (dto.code || `${src.code}_COPY_${suffix}`).toUpperCase(),
      name: dto.name?.trim() || `${src.name} (Copy)`,
      description: src.description || undefined,
      color: src.color,
      rules: parseJsonSafe<Record<string, unknown>>(latestVer?.rules, {}),
      changeReason: `Duplicated from ${src.name} (${src.code})`,
      activateImmediately: false,
    });
  }

  async updatePolicyMeta(actorId: string, workspaceId: string, policyId: string, dto: UpdateAttendancePolicyMetaDto) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'settings');
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
    }
    return this.runWithWorkspacePolicyLock(workspaceId, async (db) => {
      const existing = await db.attendancePolicy.findFirst({ where: { id: policyId, workspaceId } });
      if (!existing) throw new NotFoundException({ code: 'POLICY_NOT_FOUND', message: 'Attendance policy not found.' });
      if (dto.isDefault === true) {
        if (existing.status === 'ARCHIVED') {
          throw new BadRequestException({ code: 'CANNOT_DEFAULT_ARCHIVED', message: 'Activate the policy before marking it default.' });
        }
        await db.attendancePolicy.updateMany({ where: { workspaceId, isDefault: true }, data: { isDefault: false } });
      }
      const updated = await db.attendancePolicy.update({
        where: { id: policyId },
        data: {
          ...(dto.name !== undefined ? { name: dto.name.trim() } : {}),
          ...(dto.description !== undefined ? { description: dto.description?.trim() || null } : {}),
          ...(dto.color !== undefined ? { color: dto.color } : {}),
          ...(dto.isDefault !== undefined ? { isDefault: dto.isDefault } : {}),
          updatedById: actorId,
        },
      });
      await this.audit?.logEvent({
        userId: actorId,
        workspaceId,
        action: 'attendance_policy.meta_updated',
        resourceType: 'attendance_policy',
        resourceId: policyId,
        newValues: dto as unknown as Record<string, unknown>,
      });
      return updated;
    });
  }

  async archivePolicy(actorId: string, workspaceId: string, policyId: string) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'settings');
    return this.runWithWorkspacePolicyLock(workspaceId, async (db) => {
      const existing = await db.attendancePolicy.findFirst({ where: { id: policyId, workspaceId } });
      if (!existing) throw new NotFoundException({ code: 'POLICY_NOT_FOUND', message: 'Attendance policy not found.' });
      if (existing.isDefault) {
        throw new BadRequestException({
          code: 'CANNOT_ARCHIVE_DEFAULT_POLICY',
          message: 'Assign another policy as workspace default before archiving this policy.',
        });
      }
      const now = new Date();
      await db.attendancePolicyAssignment.updateMany({
        where: { workspaceId, policyId, isActive: true },
        data: { isActive: false },
      });
      const updated = await db.attendancePolicy.update({
        where: { id: policyId },
        data: { status: 'ARCHIVED', archivedAt: now, updatedById: actorId },
      });
      await this.audit?.logEvent({
        userId: actorId,
        workspaceId,
        action: 'attendance_policy.archived',
        resourceType: 'attendance_policy',
        resourceId: policyId,
      });
      return updated;
    });
  }

  async createDraftVersion(actorId: string, workspaceId: string, policyId: string, dto: CreateAttendancePolicyVersionDto) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'settings');
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
    }
    const rules = normalizePolicyRuleSet(dto.rules, DEFAULT_ATTENDANCE_POLICY_RULESET);
    await this.assertRulesCompliantWithPlatform(workspaceId, rules);

    const ver = await this.runWithWorkspacePolicyLock(workspaceId, async (db) => {
      const policy = await db.attendancePolicy.findFirst({ where: { id: policyId, workspaceId } });
      if (!policy) throw new NotFoundException({ code: 'POLICY_NOT_FOUND', message: 'Attendance policy not found.' });
      const nextVerNum = policy.latestVersionNumber + 1;
      const version = await db.attendancePolicyVersion.create({
        data: {
          workspaceId,
          policyId,
          version: nextVerNum,
          status: 'DRAFT',
          rules: rules as unknown as Prisma.InputJsonValue,
          changeReason: dto.changeReason?.trim() || `Policy updated to v${nextVerNum}`,
          effectiveFrom: dto.effectiveFrom ? new Date(dto.effectiveFrom) : null,
          effectiveTo: dto.effectiveTo ? new Date(dto.effectiveTo) : null,
          scheduledFor: dto.scheduledFor ? new Date(dto.scheduledFor) : null,
          createdById: actorId,
        },
      });
      await db.attendancePolicy.update({
        where: { id: policyId },
        data: { latestVersionNumber: nextVerNum, updatedById: actorId },
      });
      return version;
    });

    await this.audit?.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance_policy.version_drafted',
      resourceType: 'attendance_policy_version',
      resourceId: ver.id,
      newValues: { policyId, version: ver.version, changeReason: ver.changeReason },
    });

    if (dto.activateImmediately || dto.scheduledFor) {
      return this.activateVersion(actorId, workspaceId, policyId, ver.id, {
        effectiveFrom: dto.effectiveFrom ?? undefined,
        effectiveTo: dto.effectiveTo ?? undefined,
        scheduledFor: dto.scheduledFor ?? undefined,
        changeReason: dto.changeReason,
      });
    }

    return ver;
  }

  async activateVersion(
    actorId: string | null,
    workspaceId: string,
    policyId: string,
    versionId: string,
    dto: ActivateAttendancePolicyVersionDto = {},
  ) {
    if (actorId) {
      await assertAttendanceCapability(this.authz, actorId, workspaceId, 'settings');
      if (this.entitlements) {
        await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
      }
    }

    const res = await this.runWithWorkspacePolicyLock(workspaceId, async (db) => {
      const policy = await db.attendancePolicy.findFirst({ where: { id: policyId, workspaceId } });
      if (!policy) throw new NotFoundException({ code: 'POLICY_NOT_FOUND', message: 'Attendance policy not found.' });
      const version = await db.attendancePolicyVersion.findFirst({ where: { id: versionId, policyId, workspaceId } });
      if (!version) throw new NotFoundException({ code: 'POLICY_VERSION_NOT_FOUND', message: 'Policy version not found.' });

      const rules = normalizePolicyRuleSet(parseJsonSafe<Record<string, any>>(version.rules, {}));
      await this.assertRulesCompliantWithPlatform(workspaceId, rules);

      const now = new Date();
      const scheduledFor = dto.scheduledFor ? new Date(dto.scheduledFor) : version.scheduledFor;
      const effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : version.effectiveFrom || null;
      const effectiveTo = dto.effectiveTo !== undefined ? (dto.effectiveTo ? new Date(dto.effectiveTo) : null) : version.effectiveTo;

      if (scheduledFor && scheduledFor.getTime() > now.getTime() + 1000) {
        const scheduledVer = await db.attendancePolicyVersion.update({
          where: { id: version.id },
          data: {
            status: 'SCHEDULED',
            scheduledFor,
            effectiveFrom: effectiveFrom || scheduledFor,
            effectiveTo,
            changeReason: dto.changeReason?.trim() || version.changeReason,
          },
        });
        if (policy.status === 'DRAFT') {
          await db.attendancePolicy.update({
            where: { id: policyId },
            data: { status: 'SCHEDULED', updatedById: actorId ?? policy.updatedById },
          });
        }
        return { mode: 'SCHEDULED' as const, version: scheduledVer, policy };
      }

      // Conflict detection across active workspace assignments + this policy's active assignments
      const candidateAssignments = await db.attendancePolicyAssignment.findMany({
        where: {
          workspaceId,
          isActive: true,
          OR: [{ policyId }, { policy: { status: 'ACTIVE', archivedAt: null } }],
        },
        include: { policy: { select: { name: true } } },
      });
      const conflicts = detectAssignmentConflicts(
        candidateAssignments.map((a) => ({ ...a, policyName: a.policy?.name })),
      );
      const blocking = conflicts.filter((c) => c.severity === 'ERROR');
      if (blocking.length > 0) {
        throw new ConflictException({
          code: 'POLICY_ASSIGNMENT_CONFLICT',
          message: blocking[0].message,
          conflicts: blocking,
        });
      }

      // Supersede prior ACTIVE versions cleanly without mutating historical snapshots
      await db.attendancePolicyVersion.updateMany({
        where: { workspaceId, policyId, status: 'ACTIVE', id: { not: version.id } },
        data: { status: 'SUPERSEDED', supersededAt: now },
      });

      const activatedVer = await db.attendancePolicyVersion.update({
        where: { id: version.id },
        data: {
          status: 'ACTIVE',
          effectiveFrom,
          effectiveTo,
          scheduledFor: null,
          activatedAt: now,
          activatedById: actorId,
          changeReason: dto.changeReason?.trim() || version.changeReason,
        },
      });

      const updatedPolicy = await db.attendancePolicy.update({
        where: { id: policyId },
        data: {
          status: 'ACTIVE',
          archivedAt: null,
          currentVersionId: activatedVer.id,
          activeEffectiveFrom: effectiveFrom,
          activeEffectiveTo: effectiveTo,
          updatedById: actorId ?? policy.updatedById,
        },
      });

      return { mode: 'ACTIVATED' as const, version: activatedVer, policy: updatedPolicy };
    });

    await this.audit?.logEvent({
      userId: actorId ?? 'SYSTEM_SCHEDULER',
      workspaceId,
      action: res.mode === 'SCHEDULED' ? 'attendance_policy.version_scheduled' : 'attendance_policy.version_activated',
      resourceType: 'attendance_policy_version',
      resourceId: res.version.id,
      newValues: { policyId, version: res.version.version, status: res.version.status },
    });

    return res;
  }

  /**
   * Promotes any SCHEDULED AttendancePolicyVersion records whose scheduledFor <= now.
   */
  async processScheduledActivations(workspaceId?: string) {
    const now = new Date();
    const dueVersions = await this.prisma.attendancePolicyVersion.findMany({
      where: {
        ...(workspaceId ? { workspaceId } : {}),
        status: 'SCHEDULED',
        scheduledFor: { lte: now },
      },
      orderBy: [{ scheduledFor: 'asc' }, { version: 'asc' }],
      take: 50,
    });
    let activatedCount = 0;
    for (const v of dueVersions) {
      try {
        await this.activateVersion(null, v.workspaceId, v.policyId, v.id, {
          changeReason: v.changeReason || 'Activated automatically on scheduled effective date',
        });
        activatedCount++;
      } catch {
        // Conflict or validation issue logged safely without crashing batch scheduler
      }
    }
    return { checked: dueVersions.length, activated: activatedCount };
  }

  async listAssignments(actorId: string, workspaceId: string, policyId?: string) {
    await this.assertPolicyReader(actorId, workspaceId);
    const rows = await this.prisma.attendancePolicyAssignment.findMany({
      where: { workspaceId, ...(policyId ? { policyId } : {}) },
      include: { policy: { select: { id: true, name: true, code: true, status: true, color: true } } },
      orderBy: [{ isActive: 'desc' }, { priority: 'asc' }, { createdAt: 'desc' }],
    });
    return rows;
  }

  async upsertAssignment(actorId: string, workspaceId: string, policyId: string, dto: UpsertPolicyAssignmentDto, assignmentId?: string) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'settings');
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
    }

    const res = await this.runWithWorkspacePolicyLock(workspaceId, async (db) => {
      const policy = await db.attendancePolicy.findFirst({ where: { id: policyId, workspaceId } });
      if (!policy) throw new NotFoundException({ code: 'POLICY_NOT_FOUND', message: 'Attendance policy not found.' });

      const scopeType = dto.scopeType.toUpperCase() as PolicyScopeType;
      const scopeTargetId = scopeType === 'WORKSPACE' ? 'DEFAULT' : dto.scopeTargetId?.trim() || null;
      if (scopeType !== 'WORKSPACE' && !scopeTargetId) {
        throw new BadRequestException({ code: 'SCOPE_TARGET_REQUIRED', message: `Target ID/value is required for scope ${scopeType}.` });
      }

      const label = dto.scopeTargetLabel?.trim() || (await this.resolveScopeLabel(db, workspaceId, scopeType, scopeTargetId));
      const defaultRankIdx = DEFAULT_POLICY_SCOPE_PRIORITY.indexOf(scopeType);
      const priority = dto.priority ?? (defaultRankIdx >= 0 ? (defaultRankIdx + 1) * 100 : 500);
      const effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : null;
      const effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
      const isActive = dto.isActive !== undefined ? dto.isActive : true;

      if (effectiveFrom && effectiveTo && effectiveTo.getTime() < effectiveFrom.getTime()) {
        throw new BadRequestException({ code: 'INVALID_EFFECTIVE_DATES', message: 'effectiveTo must be after effectiveFrom.' });
      }

      const candidateRow = {
        id: assignmentId || '__NEW__',
        policyId,
        policyName: policy.name,
        scopeType,
        scopeTargetId,
        priority,
        effectiveFrom,
        effectiveTo,
        isActive,
      };

      if (isActive) {
        const existingActive = await db.attendancePolicyAssignment.findMany({
          where: {
            workspaceId,
            isActive: true,
            ...(assignmentId ? { id: { not: assignmentId } } : {}),
            OR: [{ policyId }, { policy: { status: 'ACTIVE', archivedAt: null } }],
          },
          include: { policy: { select: { name: true } } },
        });
        const conflicts = detectAssignmentConflicts([
          ...existingActive.map((a) => ({ ...a, policyName: a.policy?.name })),
          candidateRow,
        ]);
        const blocking = conflicts.filter((c) => c.severity === 'ERROR' && c.assignmentIds.includes(candidateRow.id));
        if (blocking.length > 0) {
          throw new ConflictException({
            code: 'POLICY_ASSIGNMENT_CONFLICT',
            message: blocking[0].message,
            conflicts: blocking,
          });
        }
      }

      if (assignmentId) {
        return db.attendancePolicyAssignment.update({
          where: { id: assignmentId },
          data: {
            scopeType,
            scopeTargetId,
            scopeTargetLabel: label,
            priority,
            effectiveFrom,
            effectiveTo,
            isActive,
            notes: dto.notes?.trim() || null,
          },
          include: { policy: { select: { id: true, name: true, code: true, status: true } } },
        });
      }

      return db.attendancePolicyAssignment.create({
        data: {
          workspaceId,
          policyId,
          scopeType,
          scopeTargetId,
          scopeTargetLabel: label,
          priority,
          effectiveFrom,
          effectiveTo,
          isActive,
          notes: dto.notes?.trim() || null,
          createdById: actorId,
        },
        include: { policy: { select: { id: true, name: true, code: true, status: true } } },
      });
    });

    await this.audit?.logEvent({
      userId: actorId,
      workspaceId,
      action: assignmentId ? 'attendance_policy.assignment_updated' : 'attendance_policy.assignment_created',
      resourceType: 'attendance_policy_assignment',
      resourceId: res.id,
      newValues: { policyId, scopeType: res.scopeType, scopeTargetId: res.scopeTargetId, priority: res.priority },
    });

    return res;
  }

  async deleteAssignment(actorId: string, workspaceId: string, assignmentId: string) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'settings');
    const row = await this.prisma.attendancePolicyAssignment.findFirst({ where: { id: assignmentId, workspaceId } });
    if (!row) throw new NotFoundException({ code: 'ASSIGNMENT_NOT_FOUND', message: 'Policy assignment not found.' });
    await this.prisma.attendancePolicyAssignment.delete({ where: { id: assignmentId } });
    await this.audit?.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance_policy.assignment_deleted',
      resourceType: 'attendance_policy_assignment',
      resourceId: assignmentId,
      newValues: { policyId: row.policyId, scopeType: row.scopeType, scopeTargetId: row.scopeTargetId },
    });
    return { deleted: true, id: assignmentId };
  }

  async updateScopePriorityOrder(actorId: string, workspaceId: string, scopePriorityOrder: PolicyScopeType[]) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'settings');
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
    }
    const clean = Array.from(new Set(scopePriorityOrder.filter((s) => POLICY_SCOPE_TYPES.includes(s) && s !== 'WORKSPACE')));
    for (const s of DEFAULT_POLICY_SCOPE_PRIORITY) {
      if (s !== 'WORKSPACE' && !clean.includes(s)) clean.push(s);
    }
    clean.push('WORKSPACE');

    await this.reconciliation.updateAttendanceSettings(actorId, workspaceId, {
      scopePriorityOrder: clean,
    });

    await this.audit?.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance_policy.priority_order_updated',
      resourceType: 'workspace_settings',
      resourceId: workspaceId,
      newValues: { scopePriorityOrder: clean },
    });
    return { scopePriorityOrder: clean };
  }

  async listWaivers(actorId: string, workspaceId: string, employeeId?: string) {
    await this.assertPolicyReader(actorId, workspaceId);
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    const visibleIds = await this.employeesService!.getVisibleEmployeeIdsForScope(actorId, workspaceId, scope);
    if (employeeId && visibleIds !== null && !visibleIds.includes(employeeId)) {
      throw new ForbiddenException({ code: 'ATTENDANCE_SCOPE_FORBIDDEN', message: 'Cannot view waivers outside your scope.' });
    }
    const waivers = await this.prisma.attendancePolicyWaiver.findMany({
      where: { workspaceId, ...(employeeId ? { employeeId } : visibleIds !== null ? { employeeId: { in: visibleIds } } : {}) },
      orderBy: [{ status: 'asc' }, { effectiveFrom: 'desc' }],
    });
    const empIds = Array.from(new Set(waivers.map((w) => w.employeeId)));
    const employees = empIds.length
      ? await this.prisma.employee.findMany({
          where: { workspaceId, id: { in: empIds } },
          select: { id: true, fullName: true, employeeCode: true, departmentId: true },
        })
      : [];
    const empMap = new Map(employees.map((e) => [e.id, e]));
    return waivers.map((w) => ({ ...w, employee: empMap.get(w.employeeId) || null }));
  }

  async createWaiver(actorId: string, workspaceId: string, dto: CreateAttendancePolicyWaiverDto) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'settings');
    const emp = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, workspaceId, deletedAt: null },
      select: { id: true, fullName: true, userId: true },
    });
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });

    const from = new Date(dto.effectiveFrom);
    const to = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
    if (to && to.getTime() < from.getTime()) {
      throw new BadRequestException({ code: 'INVALID_EFFECTIVE_DATES', message: 'effectiveTo must be after effectiveFrom.' });
    }

    const waiver = await this.prisma.attendancePolicyWaiver.create({
      data: {
        workspaceId,
        policyId: dto.policyId || null,
        employeeId: emp.id,
        waiverType: dto.waiverType || 'RULE_OVERRIDE',
        overrideRules: dto.overrideRules as Prisma.InputJsonValue,
        effectiveFrom: from,
        effectiveTo: to,
        reason: dto.reason.trim(),
        status: 'ACTIVE',
        approvedById: actorId,
        createdById: actorId,
      },
    });

    await this.audit?.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance_policy.waiver_created',
      resourceType: 'attendance_policy_waiver',
      resourceId: waiver.id,
      newValues: { employeeId: emp.id, waiverType: waiver.waiverType, effectiveFrom: from, effectiveTo: to },
    });

    return { ...waiver, employee: emp };
  }

  async revokeWaiver(actorId: string, workspaceId: string, waiverId: string) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'settings');
    const waiver = await this.prisma.attendancePolicyWaiver.findFirst({ where: { id: waiverId, workspaceId } });
    if (!waiver) throw new NotFoundException({ code: 'WAIVER_NOT_FOUND', message: 'Policy waiver not found.' });
    const updated = await this.prisma.attendancePolicyWaiver.update({
      where: { id: waiverId },
      data: { status: 'REVOKED' },
    });
    await this.audit?.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance_policy.waiver_revoked',
      resourceType: 'attendance_policy_waiver',
      resourceId: waiverId,
    });
    return updated;
  }

  async inspectEffectivePolicy(actorId: string, workspaceId: string, employeeId: string, dateKey?: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    const visibleEmpIds =
      typeof (this.employeesService as any).getVisibleEmployeeIdsForScope === 'function'
        ? await (this.employeesService as any).getVisibleEmployeeIdsForScope(actorId, workspaceId, scope)
        : null;
    if (visibleEmpIds !== null && !visibleEmpIds.includes(employeeId)) {
      throw new ForbiddenException({ code: 'ATTENDANCE_SCOPE_FORBIDDEN', message: 'Cannot inspect policy outside your scope.' });
    }

    const emp = await this.prisma.employee.findFirst({
      where: { id: employeeId, workspaceId, deletedAt: null },
      select: {
        id: true,
        userId: true,
        employeeCode: true,
        fullName: true,
        departmentId: true,
        branchId: true,
        teamId: true,
        designation: true,
        designationId: true,
        categoryId: true,
        employmentType: true,
        workMode: true,
        workLocation: true,
      },
    });
    if (!emp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });

    const wsMeta = await this.reconciliation.getWorkspaceMeta(workspaceId);
    const dk = (dateKey || formatDateKeyInTz(new Date(), wsMeta.timezone)).slice(0, 10);
    const refDate = dateKeyToUtcDate(dk);

    const [effectivePolicy, shiftRes] = await Promise.all([
      this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, refDate, wsMeta),
      this.reconciliation.resolveEffectiveShift(workspaceId, emp, dk, wsMeta),
    ]);

    return {
      dateKey: dk,
      employee: emp,
      shift: shiftRes.shift,
      effectivePolicy,
    };
  }

  /**
   * Employee self-service "My Attendance Policy & Allowances" view with monthly consumed vs remaining quotas.
   */
  async getMyPolicyAndAllowances(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }

    let emp = await this.prisma.employee.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: actorId } },
      select: {
        id: true,
        userId: true,
        employeeCode: true,
        fullName: true,
        departmentId: true,
        branchId: true,
        teamId: true,
        designation: true,
        designationId: true,
        categoryId: true,
        employmentType: true,
        workMode: true,
        workLocation: true,
      },
    });
    if (!emp) {
      return {
        workspaceTimezone: null,
        employee: null,
        effectivePolicy: null,
        policyMeta: null,
        authorizedLocations: [],
        shift: null,
        allowances: null,
      };
    }

    const wsMeta = await this.reconciliation.getWorkspaceMeta(workspaceId);
    const now = new Date();
    const todayKey = formatDateKeyInTz(now, wsMeta.timezone);
    const todayUtc = dateKeyToUtcDate(todayKey);
    const monthStart = dateKeyToUtcDate(`${todayKey.slice(0, 7)}-01`);
    const weekAgo = new Date(todayUtc.getTime() - 6 * 86_400_000);

    const [policy, shiftRes, monthRecords, monthRegCount, todayBreaks, compOffLedgers, workspaceLocations] = await Promise.all([
      this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, todayUtc, wsMeta),
      this.reconciliation.resolveEffectiveShift(workspaceId, emp, todayKey, wsMeta),
      this.prisma.attendanceRecord.findMany({
        where: { workspaceId, employeeId: emp.id, date: { gte: monthStart, lte: todayUtc } },
        select: { date: true, status: true, lateMinutes: true, overtimeMinutes: true, rawOvertimeMinutes: true, discrepancyCode: true },
      }),
      this.prisma.hrmsWorkforceRequest.count({
        where: {
          workspaceId,
          employeeId: emp.id,
          requestType: 'ATTENDANCE_REGULARIZATION',
          status: { in: ['PENDING', 'APPROVED'] },
          createdAt: { gte: monthStart },
        },
      }),
      this.prisma.attendanceSession.findMany({
        where: {
          workspaceId,
          employeeId: emp.id,
          sessionType: 'BREAK',
          startedAt: { gte: todayUtc },
        },
        select: { id: true, breakCategory: true, durationMinutes: true, isPaidBreak: true, startedAt: true, endedAt: true },
      }),
      this.prisma.hrmsLeaveLedger
        .findMany({
          where: {
            workspaceId,
            employeeId: emp.id,
            leaveType: { code: 'COMPENSATORY' },
          },
          select: {
            id: true,
            entryType: true,
            deltaDays: true,
            effectiveDate: true,
            expiresAt: true,
            expiredAt: true,
            attendanceRecordId: true,
            workforceRequestId: true,
          },
          orderBy: [{ effectiveDate: 'asc' }, { createdAt: 'asc' }],
        })
        .catch(() => []),
      (this.prisma as any).workspaceLocation
        ?.findMany?.({
          where: { workspaceId, archivedAt: null, status: 'ACTIVE', isRemoteAuthorized: false },
          select: {
            id: true,
            name: true,
            kind: true,
            defaultRadiusMeters: true,
            geofenceEnabled: true,
            address: true,
          },
          orderBy: [{ geofenceEnabled: 'desc' }, { name: 'asc' }],
          take: 50,
        })
        ?.catch(() => []) ?? Promise.resolve([]),
    ]);

    const policyRecord = policy.policyId
      ? await (this.prisma as any).attendancePolicy
          ?.findUnique?.({
            where: { id: policy.policyId },
            select: {
              id: true,
              name: true,
              description: true,
              effectiveFrom: true,
              effectiveTo: true,
              templateKey: true,
            },
          })
          ?.catch(() => null)
      : null;

    const allowedIds = Array.isArray((policy as any).allowedLocationIds)
      ? new Set(((policy as any).allowedLocationIds as string[]).filter(Boolean))
      : null;
    const authorizedLocations = (Array.isArray(workspaceLocations) ? workspaceLocations : []).filter(
      (loc: any) => !allowedIds || allowedIds.size === 0 || allowedIds.has(loc.id),
    );

    const lateCountThisMonth = monthRecords.filter((r) => (r.lateMinutes || 0) > 0 || r.status === 'LATE').length;
    const cumulativeLateMinutesThisMonth = monthRecords.reduce((s, r) => s + (r.lateMinutes || 0), 0);
    const monthlyOvertimeMinutes = monthRecords.reduce((s, r) => s + (r.overtimeMinutes || r.rawOvertimeMinutes || 0), 0);
    const weeklyOvertimeMinutes = monthRecords
      .filter((r) => r.date.getTime() >= weekAgo.getTime())
      .reduce((s, r) => s + (r.overtimeMinutes || r.rawOvertimeMinutes || 0), 0);

    const matchedWarning = [...(policy.progressiveWarningLevels || [])]
      .sort((a, b) => b.countThreshold - a.countThreshold)
      .find((w) => lateCountThisMonth >= w.countThreshold);

    const compOffFifo = evaluateCompOffLotsFifo({ entries: compOffLedgers as any[], asOfDate: now });
    const compOffDaysActive = compOffFifo.activeDays;
    const nextCompOffExpiry = compOffFifo.nextExpiryDate;

    return {
      dateKey: todayKey,
      workspaceTimezone: wsMeta.timezone,
      employee: emp,
      shift: shiftRes.shift,
      effectivePolicy: policy,
      policyMeta: policyRecord
        ? {
            id: policyRecord.id,
            name: policyRecord.name,
            description: policyRecord.description ?? null,
            templateKey: policyRecord.templateKey ?? null,
            effectiveFrom: policyRecord.effectiveFrom ?? null,
            effectiveTo: policyRecord.effectiveTo ?? null,
          }
        : null,
      authorizedLocations: authorizedLocations.map((loc: any) => ({
        id: loc.id,
        name: loc.name,
        kind: loc.kind,
        radiusMeters: loc.defaultRadiusMeters ?? 150,
        geofenceEnabled: Boolean(loc.geofenceEnabled),
        address: loc.address ?? null,
      })),
      allowances: {
        lateCountThisMonth,
        allowedLateOccurrencesPerPeriod: policy.allowedLateOccurrencesPerPeriod ?? null,
        remainingLateOccurrences:
          policy.allowedLateOccurrencesPerPeriod != null
            ? Math.max(0, policy.allowedLateOccurrencesPerPeriod - lateCountThisMonth)
            : null,
        cumulativeLateMinutesThisMonth,
        monthlyLateMinuteAllowance: policy.monthlyLateMinuteAllowance ?? null,
        remainingLateMinutes:
          policy.monthlyLateMinuteAllowance != null
            ? Math.max(0, policy.monthlyLateMinuteAllowance - cumulativeLateMinutesThisMonth)
            : null,
        progressiveWarningLevel: matchedWarning?.level || null,
        regularizationUsedThisMonth: monthRegCount,
        maxRegularizationRequestsPerMonth: policy.maxRegularizationRequestsPerMonth ?? null,
        remainingRegularizationsThisMonth:
          policy.maxRegularizationRequestsPerMonth != null
            ? Math.max(0, policy.maxRegularizationRequestsPerMonth - monthRegCount)
            : null,
        weeklyOvertimeMinutes,
        maxWeeklyOvertimeMinutes: policy.maxWeeklyOvertimeMinutes ?? null,
        monthlyOvertimeMinutes,
        maxMonthlyOvertimeMinutes: policy.maxMonthlyOvertimeMinutes ?? null,
        compOffDaysActive,
        nextCompOffExpiry,
        compOffNextExpiringDays: compOffFifo.nextExpiringDays,
        compOffExpiredUnprocessedDays: compOffFifo.expiredUnprocessedDays,
        todayBreaksUsedCount: todayBreaks.length,
        maxBreakCountPerDay: policy.maxBreakCountPerDay ?? null,
        paidBreakMinutesAllowance: policy.paidBreakMinutes ?? 0,
      },
    };
  }

  /**
   * Manager view of assigned employee policies, active waivers, and policy exceptions strictly scoped via RBAC.
   */
  async getTeamPolicyOverview(actorId: string, workspaceId: string) {
    await this.assertPolicyReader(actorId, workspaceId);
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    const visibleIds =
      typeof (this.employeesService as any).getVisibleEmployeeIdsForScope === 'function'
        ? await (this.employeesService as any).getVisibleEmployeeIdsForScope(actorId, workspaceId, scope)
        : null;

    if (visibleIds !== null && visibleIds.length === 0) {
      return { employees: [], summary: { totalEmployees: 0, openExceptions: 0, activeWaivers: 0 } };
    }

    const wsMeta = await this.reconciliation.getWorkspaceMeta(workspaceId);
    const now = new Date();
    const todayKey = formatDateKeyInTz(now, wsMeta.timezone);
    const todayUtc = dateKeyToUtcDate(todayKey);
    const since30d = new Date(todayUtc.getTime() - 30 * 86_400_000);

    const employees = await this.prisma.employee.findMany({
      where: {
        workspaceId,
        deletedAt: null,
        archivedAt: null,
        status: 'ACTIVE',
        ...(visibleIds !== null ? { id: { in: visibleIds } } : {}),
      },
      select: {
        id: true,
        userId: true,
        employeeCode: true,
        fullName: true,
        departmentId: true,
        branchId: true,
        teamId: true,
        designation: true,
        designationId: true,
        categoryId: true,
        employmentType: true,
        workMode: true,
        workLocation: true,
      },
      orderBy: { fullName: 'asc' },
      take: 150,
    });

    const empIds = employees.map((e) => e.id);
    const [recentRecs, activeWaivers] = await Promise.all([
      empIds.length
        ? this.prisma.attendanceRecord.findMany({
            where: { workspaceId, employeeId: { in: empIds }, date: { gte: since30d } },
            select: { employeeId: true, status: true, lateMinutes: true, discrepancyStatus: true, discrepancyCode: true, calculationMeta: true },
          })
        : Promise.resolve([]),
      empIds.length
        ? this.prisma.attendancePolicyWaiver.findMany({
            where: {
              workspaceId,
              employeeId: { in: empIds },
              status: 'ACTIVE',
              effectiveFrom: { lte: now },
              OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }],
            },
            select: { id: true, employeeId: true, waiverType: true, reason: true, effectiveTo: true },
          })
        : Promise.resolve([]),
    ]);

    const items = await Promise.all(
      employees.map(async (emp) => {
        const effPolicy = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, todayUtc, wsMeta);
        const empRecs = recentRecs.filter((r) => r.employeeId === emp.id);
        const empWaivers = activeWaivers.filter((w) => w.employeeId === emp.id);
        const openExceptions = empRecs.filter((r) => r.discrepancyStatus === 'OPEN').length;
        const lateDays30d = empRecs.filter((r) => (r.lateMinutes || 0) > 0 || r.status === 'LATE').length;
        const policyFlagCount = empRecs.reduce((acc, r) => {
          const flags = (r.calculationMeta as any)?.policyFlags;
          return acc + (Array.isArray(flags) ? flags.length : 0);
        }, 0);

        return {
          employee: {
            id: emp.id,
            employeeCode: emp.employeeCode,
            fullName: emp.fullName,
            designation: emp.designation,
            workMode: emp.workMode,
          },
          appliedPolicy: {
            policyId: effPolicy.policyId,
            policyCode: effPolicy.policyCode,
            policyName: effPolicy.policyName || 'Workspace Default Policy',
            policyVersion: effPolicy.policyVersion,
            scopeType: effPolicy.scopeType,
          },
          stats30d: {
            lateDays: lateDays30d,
            openExceptions,
            policyFlags: policyFlagCount,
          },
          activeWaivers: empWaivers,
        };
      }),
    );

    return {
      employees: items,
      summary: {
        totalEmployees: items.length,
        openExceptions: items.reduce((s, x) => s + x.stats30d.openExceptions, 0),
        activeWaivers: items.reduce((s, x) => s + x.activeWaivers.length, 0),
      },
    };
  }

  /**
   * Side-effect-free Policy Simulator: evaluates current effective policy vs optional proposed policy/version/rules
   * with ZERO database mutations, notifications, approvals, or payroll side effects.
   */
  async simulatePolicy(actorId: string, workspaceId: string, dto: SimulateAttendancePolicyDto) {
    await this.assertPolicyReader(actorId, workspaceId);
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const wsMeta = await this.reconciliation.getWorkspaceMeta(workspaceId);
    const dateKey = dto.date.slice(0, 10);
    const dateUtc = dateKeyToUtcDate(dateKey);

    let emp: EmployeeMatchProfile & { fullName?: string; employeeCode?: string } = {
      id: '__SIMULATED_EMPLOYEE__',
      workMode: dto.workMode || 'ON_SITE',
    };
    if (dto.employeeId) {
      const dbEmp = await this.prisma.employee.findFirst({
        where: { id: dto.employeeId, workspaceId, deletedAt: null },
        select: {
          id: true,
          fullName: true,
          employeeCode: true,
          departmentId: true,
          branchId: true,
          teamId: true,
          designation: true,
          designationId: true,
          categoryId: true,
          employmentType: true,
          workMode: true,
          workLocation: true,
        },
      });
      if (!dbEmp) throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });
      emp = dbEmp;
    }

    const [{ shift }, currentPolicy] = await Promise.all([
      this.reconciliation.resolveEffectiveShift(workspaceId, emp, dateKey, wsMeta),
      this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, dateUtc, wsMeta),
    ]);

    let proposedPolicy = null as typeof currentPolicy | null;
    if (dto.proposedRules || dto.proposedVersionId || dto.proposedPolicyId) {
      let overrideRules: Record<string, any> = dto.proposedRules || {};
      let polName = 'Proposed Policy Draft';
      let polCode = 'PROPOSED';
      let polId = dto.proposedPolicyId || currentPolicy.policyId || 'PROPOSED';
      let verId: string | null = dto.proposedVersionId || null;
      let verNum: number | null = null;

      if (dto.proposedVersionId) {
        const ver = await this.prisma.attendancePolicyVersion.findFirst({
          where: { id: dto.proposedVersionId, workspaceId },
          include: { policy: true },
        });
        if (!ver) throw new NotFoundException({ code: 'POLICY_VERSION_NOT_FOUND', message: 'Proposed policy version not found.' });
        overrideRules = { ...parseJsonSafe<Record<string, any>>(ver.rules, {}), ...(dto.proposedRules || {}) };
        polName = ver.policy.name;
        polCode = ver.policy.code;
        polId = ver.policyId;
        verNum = ver.version;
      } else if (dto.proposedPolicyId) {
        const pol = await this.prisma.attendancePolicy.findFirst({
          where: { id: dto.proposedPolicyId, workspaceId },
          include: { versions: { orderBy: { version: 'desc' }, take: 1 } },
        });
        if (!pol) throw new NotFoundException({ code: 'POLICY_NOT_FOUND', message: 'Proposed policy not found.' });
        const latest = pol.versions[0];
        overrideRules = { ...parseJsonSafe<Record<string, any>>(latest?.rules, {}), ...(dto.proposedRules || {}) };
        polName = pol.name;
        polCode = pol.code;
        verId = latest?.id ?? null;
        verNum = latest?.version ?? null;
      }

      proposedPolicy = await this.reconciliation.resolveEffectivePolicyForEmployee(workspaceId, emp, dateUtc, wsMeta, undefined, {
        explicitOverride: {
          policyId: polId,
          policyName: polName,
          policyCode: polCode,
          versionId: verId,
          versionNumber: verNum,
          rules: overrideRules,
          reason: 'Simulated what-if evaluation',
        },
      });
    }

    const checkInAt = dto.checkInAt ? new Date(dto.checkInAt) : null;
    const checkOutAt = dto.checkOutAt ? new Date(dto.checkOutAt) : null;
    const workMode = (dto.workMode || emp.workMode || 'ON_SITE').toUpperCase();
    const method = (dto.method || (dto.hasQr ? 'QR' : dto.hasSelfie ? 'SELFIE' : dto.hasValidCoords ? 'GPS' : 'WEB')).toUpperCase();

    const simSessions: Array<{
      sessionType: string;
      breakCategory?: string | null;
      startedAt: Date;
      endedAt: Date | null;
      workMode?: string | null;
    }> = [];
    if (checkInAt) {
      simSessions.push({ sessionType: workMode === 'REMOTE' ? 'REMOTE' : workMode === 'FIELD' ? 'FIELD' : 'WORK', startedAt: checkInAt, endedAt: checkOutAt, workMode });
    }
    for (const b of dto.breaks || []) {
      if (b.startedAt && b.endedAt) {
        simSessions.push({
          sessionType: 'BREAK',
          breakCategory: b.breakCategory || 'LUNCH',
          startedAt: new Date(b.startedAt),
          endedAt: new Date(b.endedAt),
          workMode,
        });
      }
    }

    const evaluateWith = (policy: typeof currentPolicy) => {
      const outcome = calculateAttendanceOutcomeWithPolicy({
        dateKey,
        timeZone: wsMeta.timezone,
        now: checkOutAt || checkInAt || dateUtc,
        rawCheckInAt: checkInAt,
        rawCheckOutAt: checkOutAt,
        effectiveCheckInAt: checkInAt,
        effectiveCheckOutAt: checkOutAt,
        sessions: simSessions,
        shift,
        policy,
        isHoliday: Boolean(dto.isHoliday),
        isWeeklyOff: Boolean(dto.isWeeklyOff),
        isWfhApproved: workMode === 'REMOTE',
        approvedOvertimeMinutes: dto.approvedOvertimeMinutes ?? null,
        workMode,
      });
      const verification = evaluateVerificationRequirements(policy, {
        workMode,
        method,
        hasValidCoords: Boolean(dto.hasValidCoords),
        accuracyMeters: dto.accuracyMeters ?? null,
        hasQr: Boolean(dto.hasQr),
        hasSelfie: Boolean(dto.hasSelfie),
      });
      return { policy, outcome, verification };
    };

    const baseline = evaluateWith(currentPolicy);
    const simulated = proposedPolicy ? evaluateWith(proposedPolicy) : null;

    return {
      dateKey,
      employee: emp,
      shift,
      baseline,
      simulated,
      diff: simulated
        ? {
            workMinutesDelta: simulated.outcome.workMinutes - baseline.outcome.workMinutes,
            lateMinutesDelta: simulated.outcome.lateMinutes - baseline.outcome.lateMinutes,
            overtimeMinutesDelta: simulated.outcome.overtimeMinutes - baseline.outcome.overtimeMinutes,
            payableUnitsDelta: roundDec(dec(simulated.outcome.payableUnits).minus(dec(baseline.outcome.payableUnits)), 4).toNumber(),
            statusChanged: simulated.outcome.status !== baseline.outcome.status,
          }
        : null,
    };
  }

  /**
   * Authorized unlocked-period impact preview & optional re-evaluation.
   * Strictly skips LOCKED AttendancePeriods and frozen payroll records.
   */
  async previewOrRecalculateUnlockedRange(actorId: string, workspaceId: string, dto: RecalculateUnlockedRangeDto) {
    await assertAttendanceCapability(this.authz, actorId, workspaceId, 'settings');
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE');
    }
    const keys = eachDateKey(dto.from.slice(0, 10), dto.to.slice(0, 10), 31);
    if (keys.length === 0) {
      throw new BadRequestException({ code: 'INVALID_DATE_RANGE', message: 'Invalid recalculation date range (max 31 days).' });
    }
    const startUtc = dateKeyToUtcDate(keys[0]);
    const endUtc = dateKeyToUtcDate(keys[keys.length - 1]);

    const [records, lockedPeriods] = await Promise.all([
      this.prisma.attendanceRecord.findMany({
        where: {
          workspaceId,
          date: { gte: startUtc, lte: endUtc },
          ...(dto.employeeIds?.length ? { employeeId: { in: dto.employeeIds } } : {}),
        },
        select: { id: true, employeeId: true, date: true, payrollLockedAt: true, periodLockedAt: true, status: true },
        take: 1000,
      }),
      typeof (this.prisma as any).hrmsAttendancePeriod?.findMany === 'function'
        ? (this.prisma as any).hrmsAttendancePeriod
            .findMany({ where: { workspaceId, status: 'LOCKED' }, select: { periodKey: true } })
            .catch(() => [])
        : Promise.resolve([]),
    ]);

    const lockedKeys = new Set<string>((lockedPeriods || []).map((p: any) => p.periodKey));
    const unlockedRecords = records.filter(
      (r) => !r.payrollLockedAt && !r.periodLockedAt && !lockedKeys.has(r.date.toISOString().slice(0, 7)),
    );
    const lockedCount = records.length - unlockedRecords.length;

    if (dto.dryRun !== false) {
      return {
        dryRun: true,
        range: { from: keys[0], to: keys[keys.length - 1] },
        totalRecordsInRange: records.length,
        unlockedEligibleCount: unlockedRecords.length,
        lockedSkippedCount: lockedCount,
      };
    }

    let recalculatedCount = 0;
    for (const r of unlockedRecords) {
      const res = await this.reconciliation.recalculateEmployeeDay(workspaceId, r.employeeId, r.date.toISOString().slice(0, 10), {
        actorId,
        useCurrentPolicyVersion: Boolean(dto.applyCurrentPolicyVersion),
      });
      if (res && !res.lockedByPayroll && !res.lockedByPeriod) recalculatedCount++;
    }

    await this.audit?.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance_policy.unlocked_range_recalculated',
      resourceType: 'attendance_record',
      resourceId: workspaceId,
      newValues: { from: keys[0], to: keys[keys.length - 1], recalculatedCount, lockedSkippedCount: lockedCount },
    });

    return {
      dryRun: false,
      range: { from: keys[0], to: keys[keys.length - 1] },
      recalculatedCount,
      lockedSkippedCount: lockedCount,
    };
  }

  private async resolveScopeLabel(db: any, workspaceId: string, scopeType: PolicyScopeType, targetId: string | null): Promise<string> {
    if (scopeType === 'WORKSPACE' || !targetId) return 'Entire Workspace';
    if (scopeType === 'EMPLOYMENT_TYPE' || scopeType === 'WORK_MODE') return targetId;
    try {
      if (scopeType === 'DEPARTMENT') {
        const row = await db.department.findFirst({ where: { id: targetId, workspaceId }, select: { name: true } });
        return row?.name || targetId;
      }
      if (scopeType === 'BRANCH') {
        const row = await db.hrmsBranch.findFirst({ where: { id: targetId, workspaceId }, select: { name: true } });
        return row?.name || targetId;
      }
      if (scopeType === 'LOCATION') {
        const row = await db.workspaceLocation.findFirst({ where: { id: targetId, workspaceId }, select: { name: true } });
        return row?.name || targetId;
      }
      if (scopeType === 'TEAM') {
        const row =
          (await db.hrmsTeam.findFirst({ where: { id: targetId, workspaceId }, select: { name: true } }).catch(() => null)) ||
          (await db.team.findFirst({ where: { id: targetId, workspaceId }, select: { name: true } }).catch(() => null));
        return row?.name || targetId;
      }
      if (scopeType === 'DESIGNATION') {
        const row = await db.hrmsDesignation.findFirst({ where: { id: targetId, workspaceId }, select: { name: true } }).catch(() => null);
        return row?.name || targetId;
      }
      if (scopeType === 'CATEGORY') {
        const row = await db.hrmsEmployeeCategory.findFirst({ where: { id: targetId, workspaceId }, select: { name: true } }).catch(() => null);
        return row?.name || targetId;
      }
      if (scopeType === 'EMPLOYEE') {
        const row = await db.employee.findFirst({ where: { id: targetId, workspaceId }, select: { fullName: true, employeeCode: true } });
        return row ? `${row.fullName} (${row.employeeCode})` : targetId;
      }
    } catch {
      // Fallback to targetId string
    }
    return targetId;
  }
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
