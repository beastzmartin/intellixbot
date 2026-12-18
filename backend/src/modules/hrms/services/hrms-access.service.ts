import { ForbiddenException, Injectable, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuthorizationService, UserWorkspaceSecurityContext } from '../../rbac/services/authorization.service';
import { PermissionKey, PermissionScope } from '../../rbac/constants/permissions.constant';
import {
  MyWorkplaceFeatureKey,
  MyWorkplaceWorkspaceConfig,
  parseMyWorkplaceConfig,
  resolveMyWorkplaceFeatures,
} from '../../rbac/constants/my-workplace.constant';
import { EntitlementsService, WorkspaceEntitlements } from '../../saas/core/entitlements.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { LIVE_ITEM } from '../../saas/modular/modular-subscription.service';
import { resolveVisibleEmployeeUserIds } from '../../hr/services/employee-scope.helper';
import {
  resolveManagedAndMemberDepartmentIds,
  resolvePrimaryEmployeeSubtreeIds,
} from '../../hr/hierarchy-graph.helper';
import {
  HRMS_SEAT_COUNTED_STATUSES,
  HrmsDocumentPolicyMap,
  HrmsFieldPolicyMap,
  defaultDocumentPermissions,
  defaultFieldPermissions,
} from '../constants/hrms.constants';

export interface HrmsSubscriptionState {
  available: boolean;
  isPersonal: boolean;
  status: string;
  access: 'FULL' | 'READ_ONLY' | 'RESTRICTED_SELF_SERVICE' | 'BLOCKED';
  expiredPolicy: string;
  billingMode: string;
  seatLimit: number | null;
  seatsUsed: number;
  memberSeatsAssigned: number;
  trialDaysLeft: number | null;
  features: {
    directory: boolean;
    orgStructure: boolean;
    documents: boolean;
    customFields: boolean;
    bulkOps: boolean;
    confidential: boolean;
    audit: boolean;
    leave: boolean;
    shifts: boolean;
    policies: boolean;
    attendanceSync: boolean;
    attendanceModuleSubscribed: boolean;
    payroll: boolean;
    expenses: boolean;
    payslips: boolean;
    recruitment: boolean;
    onboarding: boolean;
    performance: boolean;
    learning: boolean;
    assets: boolean;
    helpdesk: boolean;
    offboarding: boolean;
    selfService: boolean;
    analytics: boolean;
    automation: boolean;
    tasksModuleSubscribed: boolean;
  };
  workspaceToggles?: Record<string, boolean>;
  reason: string | null;
}

/**
 * Single authorization, entitlement, seat-limit and field/document policy gate for the HRMS module.
 * - Personal workspaces are always free & unaffected; HRMS is refused for personal workspaces.
 * - Expired subscriptions preserve all employee data and restrict actions per billing.hrms.expiredPolicy / billing.expiredAccess.
 */
@Injectable()
export class HrmsAccessService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly entitlements?: EntitlementsService,
    @Optional() private readonly settings?: PlatformSettingsService,
  ) {}

  async getWorkspaceType(workspaceId: string): Promise<string> {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { type: true },
    });
    return (ws?.type || 'TEAM').toUpperCase();
  }

  /**
   * Computes the workspace's live HRMS subscription, seat capacity, and expiry enforcement posture.
   */
  async getSubscriptionState(workspaceId: string): Promise<HrmsSubscriptionState> {
    const wsType = await this.getWorkspaceType(workspaceId);
    if (wsType === 'PERSONAL') {
      return {
        available: false,
        isPersonal: true,
        status: 'PERSONAL',
        access: 'BLOCKED',
        expiredPolicy: 'BLOCKED',
        billingMode: 'PERSONAL',
        seatLimit: 0,
        seatsUsed: 0,
        memberSeatsAssigned: 0,
        trialDaysLeft: null,
        features: {
          directory: false,
          orgStructure: false,
          documents: false,
          customFields: false,
          bulkOps: false,
          confidential: false,
          audit: false,
          leave: false,
          shifts: false,
          policies: false,
          attendanceSync: false,
          attendanceModuleSubscribed: false,
          payroll: false,
          expenses: false,
          payslips: false,
          recruitment: false,
          onboarding: false,
          performance: false,
          learning: false,
          assets: false,
          helpdesk: false,
          offboarding: false,
          selfService: false,
          analytics: false,
          automation: false,
          tasksModuleSubscribed: false,
        },
        workspaceToggles: {},
        reason: 'HRMS is designed for organizational workspaces. Personal workspaces remain free and unaffected.',
      };
    }

    const [ent, sub, hrmsItem, seatsUsed, memberSeatsAssigned, expiredPolicySetting, hrmsSettingsRow, wsEnabledRow] = await Promise.all([
      this.entitlements?.forWorkspace(workspaceId) ?? Promise.resolve(null),
      this.prisma.workspaceSubscription.findUnique({ where: { workspaceId } }),
      this.prisma.subscriptionItem.findFirst({
        where: { workspaceId, moduleCode: 'HRMS', status: { in: LIVE_ITEM } },
      }),
      this.prisma.employee.count({
        where: {
          workspaceId,
          deletedAt: null,
          archivedAt: null,
          status: { in: [...HRMS_SEAT_COUNTED_STATUSES] },
        },
      }),
      this.prisma.moduleSeatAssignment.count({
        where: {
          workspaceId,
          moduleCode: 'HRMS',
          user: { workspaceMemberships: { some: { workspaceId, status: 'ACTIVE' } } },
        },
      }),
      this.settings?.get('billing.hrms.expiredPolicy') ?? Promise.resolve('INHERIT'),
      this.prisma.hrmsWorkspaceSettings
        ?.findUnique({ where: { workspaceId }, select: { workspaceFeatureToggles: true } })
        .catch(() => null) ?? Promise.resolve(null),
      this.prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: {
          enabledModules: true,
          workspaceSettings: { select: { enabledModules: true } },
        },
      }),
    ]);

    const rawEnabledModules =
      wsEnabledRow?.enabledModules ?? (wsEnabledRow as any)?.workspaceSettings?.enabledModules;
    let wsEnabledSet: Set<string> | null = null;
    if (rawEnabledModules) {
      try {
        const parsed = JSON.parse(rawEnabledModules);
        if (Array.isArray(parsed)) wsEnabledSet = new Set(parsed.map((x) => String(x).toLowerCase()));
      } catch {
        wsEnabledSet = null;
      }
    }

    const hrmsModuleEnabled = !wsEnabledSet || wsEnabledSet.has('hrms');
    const hrmsModuleGranted = (ent ? ent.modules.has('hrms') : true) && hrmsModuleEnabled;
    const status = ent?.status || sub?.status || 'ACTIVE';
    const isExpiredOrCancelled = status === 'EXPIRED' || status === 'CANCELLED';

    let effectiveAccess: HrmsSubscriptionState['access'] = ent?.access || 'FULL';
    if (isExpiredOrCancelled && expiredPolicySetting && expiredPolicySetting !== 'INHERIT') {
      effectiveAccess = expiredPolicySetting as HrmsSubscriptionState['access'];
    }

    // Seat limit resolution:
    // 1. Explicit hrms_employees_max limit override on subscription/plan
    // 2. Modular HRMS subscription item purchased seats
    // 3. Plan seats limit if set (for plan-based workspaces)
    let seatLimit: number | null = null;
    if (ent?.limits?.hrms_employees_max !== undefined && ent.limits.hrms_employees_max !== null) {
      seatLimit = ent.limits.hrms_employees_max;
    } else if (sub?.billingMode === 'MODULAR' && hrmsItem) {
      seatLimit = hrmsItem.seats;
    } else if (ent?.limits?.seats !== undefined && ent.limits.seats !== null) {
      seatLimit = ent.limits.seats;
    }

    const trialDaysLeft =
      status === 'TRIAL' && sub?.trialEndsAt
        ? Math.max(0, Math.ceil((sub.trialEndsAt.getTime() - Date.now()) / 86_400_000))
        : null;

    const hasKey = (k: string) => (ent ? ent.modules.has(k) : true);
    const toggles = ((hrmsSettingsRow?.workspaceFeatureToggles as Record<string, boolean> | null) || {});
    const isAllowedFeature = (saasKey: string, toggleKey?: string) =>
      hrmsModuleGranted && hasKey(saasKey) && (!toggleKey || toggles[toggleKey] !== false);

    return {
      available: hrmsModuleGranted,
      isPersonal: false,
      status,
      access: effectiveAccess,
      expiredPolicy: expiredPolicySetting || 'INHERIT',
      billingMode: sub?.billingMode || 'PLAN',
      seatLimit,
      seatsUsed,
      memberSeatsAssigned,
      trialDaysLeft,
      features: {
        directory: isAllowedFeature('hrms_directory'),
        orgStructure: isAllowedFeature('hrms_org_structure', 'orgStructure'),
        documents: isAllowedFeature('hrms_documents', 'documents'),
        customFields: isAllowedFeature('hrms_custom_fields', 'customFields'),
        bulkOps: isAllowedFeature('hrms_bulk_ops', 'bulkOps'),
        confidential: isAllowedFeature('hrms_confidential'),
        audit: isAllowedFeature('hrms_audit'),
        leave: isAllowedFeature('hrms_leave', 'leave'),
        shifts: isAllowedFeature('hrms_shifts', 'shifts'),
        policies: isAllowedFeature('hrms_policies', 'policies'),
        attendanceSync: isAllowedFeature('hrms_attendance_sync', 'attendanceSync'),
        attendanceModuleSubscribed: hasKey('attendance') && (!wsEnabledSet || wsEnabledSet.has('attendance')),
        payroll: isAllowedFeature('hrms_payroll', 'payroll'),
        expenses: isAllowedFeature('hrms_expenses', 'expenses'),
        payslips: isAllowedFeature('hrms_payslips', 'payslips'),
        recruitment: isAllowedFeature('hrms_recruitment', 'recruitment'),
        onboarding: isAllowedFeature('hrms_onboarding', 'onboarding'),
        performance: isAllowedFeature('hrms_performance', 'performance'),
        learning: isAllowedFeature('hrms_learning', 'learning'),
        assets: isAllowedFeature('hrms_assets', 'assets'),
        helpdesk: isAllowedFeature('hrms_helpdesk', 'helpdesk'),
        offboarding: isAllowedFeature('hrms_offboarding', 'offboarding'),
        selfService: isAllowedFeature('hrms_self_service', 'selfService'),
        analytics: isAllowedFeature('hrms_analytics', 'analytics'),
        automation: isAllowedFeature('hrms_automation', 'automation'),
        tasksModuleSubscribed: hasKey('tasks'),
      },
      workspaceToggles: toggles,
      reason: !hrmsModuleEnabled
        ? 'HRMS is turned off in Workspace Settings. Enable the HRMS module to use HR records.'
        : !hrmsModuleGranted
          ? 'HRMS is not active on this workspace subscription. Subscribe to HRMS in Billing to unlock it.'
        : effectiveAccess === 'BLOCKED'
          ? 'HRMS access is restricted because the workspace subscription has expired or is suspended. Employee records are safely preserved.'
          : effectiveAccess === 'READ_ONLY'
            ? 'HRMS is in read-only mode because the subscription is inactive. Employee data is preserved; renew in Billing to make changes.'
            : effectiveAccess === 'RESTRICTED_SELF_SERVICE'
              ? 'HRMS is restricted to employee self-service read access until the subscription is renewed. All records are preserved.'
              : null,
    };
  }

  /**
   * Asserts workspace is organizational, HRMS is subscribed/entitled, expiry policy allows the action,
   * and the actor holds the requested RBAC permission + HRMS seat (if modular).
   */
  async assertAccess(
    actorId: string,
    workspaceId: string,
    permission: PermissionKey,
    options?: {
      write?: boolean;
      feature?: string;
      allowSelfServiceWhenRestricted?: boolean;
    },
  ): Promise<{ state: HrmsSubscriptionState; scope: PermissionScope; roleKey: string | null; isOwner: boolean }> {
    const state = await this.getSubscriptionState(workspaceId);
    if (state.isPersonal) {
      throw new ForbiddenException({
        code: 'HRMS_PERSONAL_UNSUPPORTED',
        message: 'HRMS is available for organizational workspaces only. Personal workspaces remain free and unaffected.',
        workspaceId,
      });
    }
    if (!state.available) {
      throw new ForbiddenException({
        code: 'HRMS_SUBSCRIPTION_REQUIRED',
        message: state.reason || 'HRMS subscription is required for this workspace.',
        workspaceId,
        feature: 'hrms',
        upgradeRequired: true,
      });
    }
    if (state.access === 'BLOCKED') {
      throw new ForbiddenException({
        code: 'HRMS_SUBSCRIPTION_EXPIRED',
        message: state.reason || 'HRMS access is blocked until the subscription is renewed. Employee data is preserved.',
        workspaceId,
        feature: 'hrms',
        upgradeRequired: true,
      });
    }
    if (options?.write && (state.access === 'READ_ONLY' || state.access === 'RESTRICTED_SELF_SERVICE')) {
      throw new ForbiddenException({
        code: 'HRMS_READ_ONLY',
        message: state.reason || 'HRMS is in read-only mode until the subscription is renewed. Employee data is preserved.',
        workspaceId,
        feature: 'hrms',
        upgradeRequired: true,
      });
    }
    if (state.access === 'RESTRICTED_SELF_SERVICE' && !options?.allowSelfServiceWhenRestricted) {
      throw new ForbiddenException({
        code: 'HRMS_SELF_SERVICE_ONLY',
        message: 'Subscription expired: only employee self-service viewing is permitted until renewed.',
        workspaceId,
        feature: 'hrms',
        upgradeRequired: true,
      });
    }
    if (options?.feature && this.entitlements) {
      await this.entitlements.assertFeature(workspaceId, options.feature);
    }
    this.assertWorkspaceFeatureToggle(state, options?.feature);

    const preSecCtx = await this.authz.resolveUserSecurityContext(actorId, workspaceId);
    this.assertActorHrmsModuleAccess(preSecCtx, workspaceId);

    await this.authz.assertPermission(actorId, permission, { workspaceId });
    const [scope, secCtx] = await Promise.all([
      this.authz.getEffectiveScope(actorId, permission, { workspaceId }),
      Promise.resolve(preSecCtx),
    ]);

    return {
      state,
      scope: state.access === 'RESTRICTED_SELF_SERVICE' ? PermissionScope.OWN : scope,
      roleKey: secCtx?.role?.key || null,
      isOwner: Boolean(secCtx?.isOwner),
    };
  }

  /**
   * Like assertAccess, but accepts any one of the candidate permissions (allowing seamless reuse of
   * existing `leave.*` / `attendance.*` / `approval.*` grants alongside `hrms.*` permissions).
   */
  async assertAnyAccess(
    actorId: string,
    workspaceId: string,
    permissions: PermissionKey[],
    options?: {
      write?: boolean;
      feature?: string;
      allowSelfServiceWhenRestricted?: boolean;
    },
  ): Promise<{ state: HrmsSubscriptionState; scope: PermissionScope; roleKey: string | null; isOwner: boolean; matchedPermission: PermissionKey }> {
    const state = await this.getSubscriptionState(workspaceId);
    if (state.isPersonal) {
      throw new ForbiddenException({
        code: 'HRMS_PERSONAL_UNSUPPORTED',
        message: 'HRMS is available for organizational workspaces only. Personal workspaces remain free and unaffected.',
        workspaceId,
      });
    }
    if (!state.available) {
      throw new ForbiddenException({
        code: 'HRMS_SUBSCRIPTION_REQUIRED',
        message: state.reason || 'HRMS subscription is required for this workspace.',
        workspaceId,
        feature: 'hrms',
        upgradeRequired: true,
      });
    }
    if (state.access === 'BLOCKED') {
      throw new ForbiddenException({
        code: 'HRMS_SUBSCRIPTION_EXPIRED',
        message: state.reason || 'HRMS access is blocked until the subscription is renewed. Employee data is preserved.',
        workspaceId,
        feature: 'hrms',
        upgradeRequired: true,
      });
    }
    if (options?.write && (state.access === 'READ_ONLY' || state.access === 'RESTRICTED_SELF_SERVICE')) {
      throw new ForbiddenException({
        code: 'HRMS_READ_ONLY',
        message: state.reason || 'HRMS is in read-only mode until the subscription is renewed. Employee data is preserved.',
        workspaceId,
        feature: 'hrms',
        upgradeRequired: true,
      });
    }
    if (state.access === 'RESTRICTED_SELF_SERVICE' && !options?.allowSelfServiceWhenRestricted) {
      throw new ForbiddenException({
        code: 'HRMS_SELF_SERVICE_ONLY',
        message: 'Subscription expired: only employee self-service viewing is permitted until renewed.',
        workspaceId,
        feature: 'hrms',
        upgradeRequired: true,
      });
    }
    if (options?.feature && this.entitlements) {
      await this.entitlements.assertFeature(workspaceId, options.feature);
    }
    this.assertWorkspaceFeatureToggle(state, options?.feature);

    const preSecCtx = await this.authz.resolveUserSecurityContext(actorId, workspaceId);
    this.assertActorHrmsModuleAccess(preSecCtx, workspaceId);

    let matched: PermissionKey | null = null;
    for (const perm of permissions) {
      if (await this.authz.can(actorId, perm, { workspaceId })) {
        matched = perm;
        break;
      }
    }
    if (!matched) {
      await this.authz.assertPermission(actorId, permissions[0], { workspaceId });
      matched = permissions[0];
    }

    const [scope, secCtx] = await Promise.all([
      this.authz.getEffectiveScope(actorId, matched, { workspaceId }),
      Promise.resolve(preSecCtx),
    ]);

    return {
      state,
      scope: state.access === 'RESTRICTED_SELF_SERVICE' ? PermissionScope.OWN : scope,
      roleKey: secCtx?.role?.key || null,
      isOwner: Boolean(secCtx?.isOwner),
      matchedPermission: matched,
    };
  }

  /**
   * Strict payroll authorization gate: enforces subscribed organizational HRMS workspace,
   * feature entitlement, and explicit payroll/compensation permissions (never implicit ADMIN/MANAGER bypass).
   */
  async assertPayrollAccess(
    actorId: string,
    workspaceId: string,
    permission: PermissionKey | PermissionKey[],
    options?: {
      write?: boolean;
      feature?: 'hrms_payroll' | 'hrms_expenses' | 'hrms_payslips';
      allowSelfServiceWhenRestricted?: boolean;
    },
  ): Promise<{
    state: HrmsSubscriptionState;
    scope: PermissionScope;
    roleKey: string | null;
    isOwner: boolean;
    matchedPermission: PermissionKey;
  }> {
    const perms = Array.isArray(permission) ? permission : [permission];
    return this.assertAnyAccess(actorId, workspaceId, perms, {
      write: options?.write,
      feature: options?.feature || 'hrms_payroll',
      allowSelfServiceWhenRestricted: options?.allowSelfServiceWhenRestricted,
    });
  }

  async lockAndReassertAccess(
    tx: { $queryRaw?: (query: any) => Promise<unknown> },
    actorId: string,
    workspaceId: string,
    permission: PermissionKey,
    options?: {
      write?: boolean;
      feature?: string;
      allowSelfServiceWhenRestricted?: boolean;
    },
  ): Promise<{ state: HrmsSubscriptionState; scope: PermissionScope; roleKey: string | null; isOwner: boolean }> {
    if (
      typeof tx?.$queryRaw === 'function' &&
      typeof (this.authz as any)?.lockActorAuthority === 'function'
    ) {
      await this.authz.lockActorAuthority(tx as any, actorId, { workspaceId });
    }
    return this.assertAccess(actorId, workspaceId, permission, options);
  }

  /**
   * Locks the actor's live workspace/organization membership and role rows inside an active
   * PostgreSQL transaction, evicts local caches, and re-asserts payroll permissions against
   * committed data so concurrent permission revocation or membership suspension cannot slip
   * past a financial decision boundary (PHX-025 CT-09).
   */
  async lockAndReassertPayrollAccess(
    tx: { $queryRaw?: (query: any) => Promise<unknown> },
    actorId: string,
    workspaceId: string,
    permission: PermissionKey | PermissionKey[],
    options?: {
      write?: boolean;
      feature?: 'hrms_payroll' | 'hrms_expenses' | 'hrms_payslips';
      allowSelfServiceWhenRestricted?: boolean;
    },
  ): Promise<{
    state: HrmsSubscriptionState;
    scope: PermissionScope;
    roleKey: string | null;
    isOwner: boolean;
    matchedPermission: PermissionKey;
  }> {
    if (
      typeof tx?.$queryRaw === 'function' &&
      typeof (this.authz as any)?.lockActorAuthority === 'function'
    ) {
      await this.authz.lockActorAuthority(tx as any, actorId, { workspaceId });
    }
    return this.assertPayrollAccess(actorId, workspaceId, permission, options);
  }

  /** Whether one of the permissions is held in a scope that includes this employee. */
  async findScopeCovering(actorId: string, workspaceId: string, permissions: PermissionKey[], employeeId: string): Promise<PermissionKey | null> {
    for (const permission of permissions) {
      if (!(await this.authz.can(actorId, permission, { workspaceId }))) continue;
      const scope = await this.authz.getEffectiveScope(actorId, permission, { workspaceId });
      const visible = await this.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
      if (visible === null || visible.includes(employeeId)) return permission;
    }
    return null;
  }

  /** Payroll, pay and tax records follow the scope of the permission that opened them, and the person's own record. */
  async assertEmployeeInScope(
    actorId: string,
    workspaceId: string,
    scope: PermissionScope,
    employee: { id: string; userId?: string | null },
    code = 'EMPLOYEE_SCOPE_FORBIDDEN',
  ): Promise<void> {
    if (employee.userId && employee.userId === actorId) return;
    const visible = await this.resolveVisibleEmployeeIds(actorId, workspaceId, scope);
    if (visible !== null && !visible.includes(employee.id)) {
      throw new ForbiddenException({ code, message: 'This employee is outside your authorized scope.' });
    }
  }

  async hasPermission(actorId: string, workspaceId: string, permission: PermissionKey): Promise<boolean> {
    try {
      const [secCtx, ws] = await Promise.all([
        this.authz.resolveUserSecurityContext(actorId, workspaceId).catch(() => null),
        this.prisma.workspace
          .findUnique({
            where: { id: workspaceId },
            select: {
              type: true,
              enabledModules: true,
              workspaceSettings: { select: { enabledModules: true } },
            },
          })
          .catch(() => null),
      ]);
      if (ws) {
        if ((ws.type || '').toUpperCase() === 'PERSONAL') {
          return false;
        }
        const rawEnabled =
          ws.enabledModules ?? (ws as any)?.workspaceSettings?.enabledModules;
        if (rawEnabled) {
          try {
            const parsed = JSON.parse(rawEnabled);
            if (Array.isArray(parsed) && !parsed.map((x) => String(x).toLowerCase()).includes('hrms')) {
              return false;
            }
          } catch {
            // ignore malformed JSON
          }
        }
      }
      if (secCtx && !secCtx.isOwner) {
        if (
          ['GUEST', 'EXTERNAL_CLIENT'].includes((secCtx.memberType || '').toUpperCase()) ||
          (secCtx.role?.key || '').toUpperCase() === 'GUEST' ||
          secCtx.memberModuleAccess?.hrms === false
        ) {
          return false;
        }
      }
      return await this.authz.can(actorId, permission, { workspaceId });
    } catch {
      return false;
    }
  }

  private assertActorHrmsModuleAccess(
    secCtx: { isOwner?: boolean; memberType?: string | null; role?: { key?: string | null } | null; memberModuleAccess?: Record<string, boolean> | null } | null,
    workspaceId: string,
  ): void {
    if (!secCtx || secCtx.isOwner) return;
    const memberType = (secCtx.memberType || '').toUpperCase();
    const roleKey = (secCtx.role?.key || '').toUpperCase();
    if (memberType === 'GUEST' || memberType === 'EXTERNAL_CLIENT' || roleKey === 'GUEST') {
      throw new ForbiddenException({
        code: 'HRMS_GUEST_FORBIDDEN',
        message: 'External guests cannot access internal HRMS records.',
        workspaceId,
        feature: 'hrms',
      });
    }
    if (secCtx.memberModuleAccess?.hrms === false) {
      throw new ForbiddenException({
        code: 'HRMS_MODULE_ACCESS_REVOKED',
        message: 'HRMS access is disabled for your account in this workspace.',
        workspaceId,
        feature: 'hrms',
      });
    }
  }

  private assertWorkspaceFeatureToggle(state: HrmsSubscriptionState, featureKey?: string): void {
    if (!featureKey || !state.workspaceToggles) return;
    const map: Record<string, string> = {
      hrms_org_structure: 'orgStructure',
      hrms_documents: 'documents',
      hrms_custom_fields: 'customFields',
      hrms_bulk_ops: 'bulkOps',
      hrms_leave: 'leave',
      hrms_shifts: 'shifts',
      hrms_policies: 'policies',
      hrms_attendance_sync: 'attendanceSync',
      hrms_payroll: 'payroll',
      hrms_expenses: 'expenses',
      hrms_payslips: 'payslips',
      hrms_recruitment: 'recruitment',
      hrms_onboarding: 'onboarding',
      hrms_performance: 'performance',
      hrms_learning: 'learning',
      hrms_assets: 'assets',
      hrms_helpdesk: 'helpdesk',
      hrms_offboarding: 'offboarding',
      hrms_self_service: 'selfService',
      hrms_analytics: 'analytics',
      hrms_automation: 'automation',
    };
    const toggleKey = map[featureKey];
    if (toggleKey && state.workspaceToggles[toggleKey] === false) {
      throw new ForbiddenException({
        code: 'HRMS_FEATURE_DISABLED_BY_ADMIN',
        message: 'This HRMS feature has been turned off by your workspace HR administrator in HR Settings.',
        feature: featureKey,
      });
    }
  }

  /**
   * Resolves & authorizes a single My Workplace employee self-service feature independently
   * of administrative HRMS visibility (`hrms.view` or `memberModuleAccess.hrms`).
   * Enforces active org membership, non-guest/non-client isolation, workspace module/SaaS entitlement,
   * workspace admin config toggles, and granular self-service permission + override checks.
   */
  async assertWorkplaceSelfServiceAccess(
    actorId: string,
    workspaceId: string,
    featureKey: MyWorkplaceFeatureKey | null,
    options?: {
      write?: boolean;
      requiredAnyPermissions?: readonly PermissionKey[];
    },
  ): Promise<{
    secCtx: UserWorkspaceSecurityContext;
    workplaceAvailable: boolean;
    features: Record<MyWorkplaceFeatureKey, boolean>;
    config: MyWorkplaceWorkspaceConfig;
    permSet: Set<string>;
    isOwner: boolean;
    roleKey: string | null;
  }> {
    const secCtx = await this.authz.resolveUserSecurityContext(actorId, workspaceId);
    const wsStatus = String(secCtx.workspaceStatus || '').toUpperCase();
    const wsType = String(secCtx.workspaceType || '').toUpperCase();
    const mType = String(secCtx.memberType || '').toUpperCase();
    const roleKey = secCtx.role?.key || null;

    if (wsStatus === 'NOT_FOUND' || wsStatus === 'DELETED') {
      throw new ForbiddenException({
        code: 'WORKSPACE_ACCESS_DENIED',
        message: 'Workspace not found or inaccessible.',
      });
    }
    if (wsStatus === 'FORBIDDEN' || (!secCtx.isOwner && secCtx.membershipStatus !== 'ACTIVE')) {
      throw new ForbiddenException({
        code: 'WORKSPACE_MEMBERSHIP_REQUIRED',
        message: 'Active workspace membership is required to access My Workplace.',
      });
    }
    if (wsType === 'PERSONAL') {
      throw new ForbiddenException({
        code: 'MY_WORKPLACE_PERSONAL_EXCLUDED',
        message: 'My Workplace self-service is available only in organization and team workspaces.',
      });
    }
    if (mType === 'GUEST' || roleKey?.toUpperCase() === 'GUEST' || ['CLIENT', 'EXTERNAL_CLIENT', 'CLIENT_EXTERNAL'].includes(mType)) {
      throw new ForbiddenException({
        code: 'MY_WORKPLACE_MEMBER_EXCLUDED',
        message: 'My Workplace is restricted to internal workspace members.',
      });
    }
    if (wsStatus === 'SUSPENDED' || (options?.write && wsStatus === 'ARCHIVED')) {
      throw new ForbiddenException({
        code: 'WORKSPACE_READ_ONLY',
        message: 'Workspace is not active for this My Workplace operation.',
      });
    }

    const subAccess = String(secCtx.featureEntitlements?.access || 'FULL').toUpperCase();
    if (subAccess === 'BLOCKED' || (options?.write && subAccess === 'READ_ONLY')) {
      throw new ForbiddenException({
        code: 'SUBSCRIPTION_ACCESS_RESTRICTED',
        message: 'Subscription status restricts this My Workplace operation.',
      });
    }

    const [wsSettings, hrmsSettings] = await Promise.all([
      typeof (this.prisma as any).workspaceSettings?.findUnique === 'function'
        ? (this.prisma as any).workspaceSettings
            .findUnique({ where: { workspaceId }, select: { accessPolicy: true } })
            .catch(() => null)
        : null,
      typeof (this.prisma as any).hrmsWorkspaceSettings?.findUnique === 'function'
        ? (this.prisma as any).hrmsWorkspaceSettings
            .findUnique({ where: { workspaceId }, select: { workspaceFeatureToggles: true } })
            .catch(() => null)
        : null,
    ]);

    const config = parseMyWorkplaceConfig(wsSettings?.accessPolicy || secCtx.myWorkplaceConfig);
    const hrmsToggles = (hrmsSettings?.workspaceFeatureToggles as Record<string, boolean> | null) || null;
    const permSet = new Set<string>([
      ...(secCtx.effectivePermissions || []),
      ...(secCtx.workplacePermissions || []),
    ]);

    const resolved = resolveMyWorkplaceFeatures({
      workspaceType: wsType,
      workspaceStatus: wsStatus,
      subscriptionAccess: subAccess,
      isOwner: secCtx.isOwner,
      memberType: mType,
      enabledModules: secCtx.enabledModules,
      memberModuleAccess: secCtx.memberModuleAccess,
      effectivePermissions: secCtx.effectivePermissions,
      workplacePermissions: secCtx.workplacePermissions,
      entitledFeatures: secCtx.featureEntitlements?.features || secCtx.enabledModules,
      config,
      hrmsWorkspaceToggles: hrmsToggles,
    });

    if (!resolved.workplaceAvailable) {
      throw new ForbiddenException({
        code: 'MY_WORKPLACE_UNAVAILABLE',
        message: 'No My Workplace self-service features are authorized or enabled for your account in this workspace.',
      });
    }

    if (featureKey && !resolved.features[featureKey]) {
      throw new ForbiddenException({
        code: 'MY_WORKPLACE_FEATURE_DENIED',
        feature: featureKey,
        message: `Access to "${featureKey}" in My Workplace is not enabled or authorized for your account.`,
      });
    }

    if (options?.requiredAnyPermissions?.length && !secCtx.isOwner) {
      const ok = options.requiredAnyPermissions.some((p) => permSet.has(p));
      if (!ok) {
        throw new ForbiddenException({
          code: 'MY_WORKPLACE_PERMISSION_DENIED',
          feature: featureKey || undefined,
          message: 'You lack the required self-service permission to perform this action.',
        });
      }
    }

    return {
      secCtx,
      workplaceAvailable: resolved.workplaceAvailable,
      features: resolved.features,
      config,
      permSet,
      isOwner: secCtx.isOwner,
      roleKey,
    };
  }

  /**
   * Resolves the signed-in user's own Employee record in the workspace (used for strict self-service isolation).
   */
  async resolveActorEmployee(actorId: string, workspaceId: string) {
    return this.prisma.employee.findFirst({
      where: { workspaceId, userId: actorId, deletedAt: null },
      select: {
        id: true,
        employeeCode: true,
        fullName: true,
        departmentId: true,
        branchId: true,
        designationId: true,
        jobGradeId: true,
        legalEntityId: true,
        employmentType: true,
        status: true,
        userId: true,
      },
    });
  }

  /**
   * Enforces per-employee seat limits when creating or reactivating seat-counted employee records.
   * When invoked inside a transaction locked with `acquireHierarchyLock(tx, workspaceId)`, re-counts
   * active seat-holding employees against `tx` to eliminate concurrent seat-limit races.
   */
  async assertEmployeeSeatCapacity(
    workspaceId: string,
    adding = 1,
    tx?: Prisma.TransactionClient,
  ): Promise<void> {
    if (adding <= 0) return;
    const state = await this.getSubscriptionState(workspaceId);
    if (state.seatLimit === null) return;
    let seatsUsed = state.seatsUsed;
    if (tx && typeof (tx as any).employee?.count === 'function') {
      seatsUsed = await (tx as any).employee.count({
        where: {
          workspaceId,
          deletedAt: null,
          archivedAt: null,
          status: { in: [...HRMS_SEAT_COUNTED_STATUSES] },
        },
      });
    }
    if (seatsUsed + adding > state.seatLimit) {
      throw new ForbiddenException({
        code: 'HRMS_SEAT_LIMIT_REACHED',
        message: `HRMS employee seat limit reached (${seatsUsed} of ${state.seatLimit} active employee records). Add more HRMS seats in Billing to onboard additional employees.`,
        workspaceId,
        feature: 'hrms',
        limit: state.seatLimit,
        used: seatsUsed,
        upgradeRequired: true,
      });
    }
  }

  /**
   * Resolves employee IDs visible to the actor for a given permission scope,
   * supporting BOTH employees with login accounts and employees without login accounts
   * (via department membership, primaryManagerEmployeeId, secondaryManagerEmployeeId, and legacy reportingManagerId).
   */
  async resolveVisibleEmployeeIds(
    actorId: string,
    workspaceId: string,
    scope: PermissionScope,
  ): Promise<string[] | null> {
    if (scope === PermissionScope.ALL) {
      return null;
    }
    if (scope === PermissionScope.NO_ACCESS) {
      return [];
    }

    const actorEmployee = await this.prisma.employee.findFirst({
      where: { workspaceId, userId: actorId, deletedAt: null },
      select: { id: true },
    });

    // A project scope names no employees, so it reaches only the person's own record
    if (scope === PermissionScope.OWN || scope === PermissionScope.ASSIGNED || scope === PermissionScope.SELECTED_PROJECTS) {
      return actorEmployee ? [actorEmployee.id] : [];
    }

    const [visibleUserIds, subtreeEmployeeIds, directSecondary, deptScope] = await Promise.all([
      resolveVisibleEmployeeUserIds(this.prisma, actorId, workspaceId, scope),
      actorEmployee
        ? resolvePrimaryEmployeeSubtreeIds(this.prisma, workspaceId, actorEmployee.id)
        : Promise.resolve([]),
      actorEmployee
        ? this.prisma.employee.findMany({
            where: {
              workspaceId,
              deletedAt: null,
              secondaryManagerEmployeeId: actorEmployee.id,
            },
            select: { id: true },
          })
        : Promise.resolve([]),
      resolveManagedAndMemberDepartmentIds(this.prisma, workspaceId, actorId),
    ]);

    const empIds = new Set<string>();
    if (actorEmployee) empIds.add(actorEmployee.id);
    subtreeEmployeeIds.forEach((id) => empIds.add(id));
    directSecondary.forEach((e) => empIds.add(e.id));

    if (visibleUserIds && visibleUserIds.length > 0) {
      const linked = await this.prisma.employee.findMany({
        where: { workspaceId, deletedAt: null, userId: { in: visibleUserIds } },
        select: { id: true },
      });
      linked.forEach((e) => empIds.add(e.id));
    }

    const managedDeptIds = deptScope.managedDepartmentIds;
    if (scope === PermissionScope.DEPARTMENT && managedDeptIds.length > 0) {
      const inDept = await this.prisma.employee.findMany({
        where: { workspaceId, deletedAt: null, departmentId: { in: managedDeptIds } },
        select: { id: true },
      });
      inDept.forEach((e) => empIds.add(e.id));
    }

    return Array.from(empIds);
  }

  /**
   * Resolves effective field-level access for an actor viewing/editing a target employee.
   */
  async getFieldAccess(
    actorId: string,
    workspaceId: string,
    roleKey: string | null,
    isOwner: boolean,
    isSelf: boolean,
  ) {
    const [canConfidentialView, canConfidentialEdit, canCompensationView, canCompensationManage, canHrEdit, settingsRow] = await Promise.all([
      this.authz.can(actorId, PermissionKey.HRMS_CONFIDENTIAL_VIEW, { workspaceId }),
      this.authz.can(actorId, PermissionKey.HRMS_CONFIDENTIAL_EDIT, { workspaceId }),
      this.authz.can(actorId, PermissionKey.HRMS_COMPENSATION_VIEW, { workspaceId }),
      this.authz.can(actorId, PermissionKey.HRMS_COMPENSATION_MANAGE, { workspaceId }),
      this.authz.can(actorId, PermissionKey.HRMS_EMPLOYEES_EDIT, { workspaceId }),
      this.prisma.hrmsWorkspaceSettings.findUnique({
        where: { workspaceId },
        select: { fieldPermissions: true },
      }),
    ]);

    const defaults = defaultFieldPermissions();
    const custom = (settingsRow?.fieldPermissions as HrmsFieldPolicyMap | null) || {};
    const rk = isOwner ? 'HR_ADMIN' : (roleKey || 'MEMBER').toUpperCase();
    const explicitPolicy = custom[rk] || defaults[rk];
    const hasExplicitPolicy = Boolean(explicitPolicy);
    const permissionFallbackKey = isOwner
      ? 'HR_ADMIN'
      : canConfidentialEdit && canHrEdit
        ? 'HR_ADMIN'
        : canHrEdit
          ? 'HR_EXECUTIVE'
          : canCompensationView || canCompensationManage
            ? 'PAYROLL_MANAGER'
            : 'MEMBER';
    const policy = explicitPolicy || defaults[permissionFallbackKey] || defaults.MEMBER;

    return {
      employment: {
        view: isOwner || isSelf || Boolean(policy.employment?.view),
        edit: isOwner || canHrEdit && (hasExplicitPolicy ? Boolean(policy.employment?.edit) : true),
      },
      personal: {
        view: isOwner || isSelf || Boolean(policy.personal?.view),
        edit: isOwner || (isSelf && Boolean(defaults.MEMBER.personal.edit)) || Boolean(policy.personal?.edit),
      },
      emergency: {
        view: isOwner || isSelf || Boolean(policy.emergency?.view),
        edit: isOwner || (isSelf && Boolean(defaults.MEMBER.emergency.edit)) || Boolean(policy.emergency?.edit),
      },
      qualifications: {
        view: isOwner || isSelf || Boolean(policy.qualifications?.view),
        edit: isOwner || (isSelf && Boolean(defaults.MEMBER.qualifications.edit)) || Boolean(policy.qualifications?.edit),
      },
      bank: {
        view: isOwner || (canConfidentialView && (hasExplicitPolicy ? Boolean(policy.bank?.view) : true)),
        edit: isOwner || (canConfidentialEdit && (hasExplicitPolicy ? Boolean(policy.bank?.edit) : true)),
      },
      confidential: {
        view: isOwner || (canConfidentialView && (hasExplicitPolicy ? Boolean(policy.confidential?.view) : true)),
        edit: isOwner || (canConfidentialEdit && (hasExplicitPolicy ? Boolean(policy.confidential?.edit) : true)),
      },
      compensation: {
        view: isOwner || canCompensationView || isSelf,
        edit: isOwner || canCompensationManage,
      },
    };
  }

  /**
   * Checks strict document-level authorization (category policy + visibility + confidentiality + scope).
   */
  async canAccessDocument(params: {
    actorId: string;
    workspaceId: string;
    roleKey: string | null;
    isOwner: boolean;
    document: {
      category: string;
      visibility: string;
      isConfidential: boolean;
      employeeId: string;
    };
    employeeUserId: string | null;
    isDirectOrSecondaryManager: boolean;
  }): Promise<boolean> {
    const { actorId, workspaceId, roleKey, isOwner, document, employeeUserId, isDirectOrSecondaryManager } = params;
    if (isOwner) return true;

    const isSelf = Boolean(employeeUserId && employeeUserId === actorId);
    const rk = (roleKey || 'MEMBER').toUpperCase();

    const [canConfidentialDocs, canUploadDocs, settingsRow] = await Promise.all([
      this.authz.can(actorId, PermissionKey.HRMS_DOCUMENTS_CONFIDENTIAL, { workspaceId }),
      this.authz.can(actorId, PermissionKey.HRMS_DOCUMENTS_MANAGE, { workspaceId }),
      this.prisma.hrmsWorkspaceSettings.findUnique({
        where: { workspaceId },
        select: { documentPermissions: true },
      }),
    ]);

    if (document.isConfidential || document.visibility === 'CONFIDENTIAL_HR_ONLY') {
      if (!canConfidentialDocs) return false;
      return true;
    }

    const defaults = defaultDocumentPermissions();
    const custom = (settingsRow?.documentPermissions as HrmsDocumentPolicyMap | null) || {};
    const catPolicy = custom[document.category] || defaults[document.category] || defaults.OTHER;

    if (isSelf) {
      if (document.visibility === 'ALL_HR' || document.visibility === 'CONFIDENTIAL_HR_ONLY') {
        return false;
      }
      return Boolean(catPolicy.employeeSelfView);
    }

    if (catPolicy.rolesAllowed.includes(rk) || canConfidentialDocs || canUploadDocs) {
      if (['DEPARTMENT_HEAD', 'REPORTING_MANAGER', 'MANAGER'].includes(rk) && !canUploadDocs) {
        return document.visibility === 'MANAGER_AND_HR' && Boolean(catPolicy.managerView);
      }
      return true;
    }

    if (isDirectOrSecondaryManager && document.visibility === 'MANAGER_AND_HR' && catPolicy.managerView) {
      return true;
    }

    return false;
  }
}
