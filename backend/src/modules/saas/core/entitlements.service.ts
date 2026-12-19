import { AsyncLocalStorage } from 'async_hooks';
import { ForbiddenException, Injectable, Logger, Optional } from '@nestjs/common';
import { FeatureFlag } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { isDatabaseConnectionError, isLocalDevEnvironment } from '../../auth/auth.constants';
import { getModuleForPermissionKey } from '../../rbac/constants/permissions.constant';
import {
  ALWAYS_ALLOWED_MODULES,
  CATALOG_BY_KEY,
  PlanTerms,
  SubscriptionStatus,
  currentPeriod,
  parseJson,
} from './catalog';
import { AllowancesService } from './allowances.service';
import { PlatformSettingsService } from './platform-settings.service';
import { PERSONAL_PLAN, SubscriptionsService } from './subscriptions.service';
import { UnifiedEntitlementsService } from './unified-entitlements.service';
import { mirrorTerms } from '../commerce/entitlement-resolver';

export interface FlagRules {
  workspaceIds?: string[];
  excludeWorkspaceIds?: string[];
  planCodes?: string[];
  rolloutPercent?: number;
}
export type DeviceTrustFloorMode = 'OFF' | 'OPTIONAL_REGISTER' | 'REQUIRED_EXISTING' | 'REQUIRE_APPROVAL';

export const DEVICE_TRUST_FLOOR_RANK: Record<DeviceTrustFloorMode, number> = {
  OFF: 0,
  OPTIONAL_REGISTER: 1,
  REQUIRED_EXISTING: 2,
  REQUIRE_APPROVAL: 3,
};

export interface AttendanceWorkspaceRestrictions {
  suspended?: boolean;
  suspensionReason?: string | null;
  disallowedMethods?: string[];
  offlineMaxHours?: number | null;
  maxOfflineBatchSize?: number | null;
  maxBulkOperationRecords?: number | null;
  maxImportRows?: number | null;
  maxLocationRetentionDays?: number | null;
  maxSelfieRetentionDays?: number | null;
  maxTrustedDevicesPerEmployee?: number | null;
  forceMockLocationBlock?: boolean;
  forceLocationConsentRequired?: boolean;
  minDeviceTrustMode?: DeviceTrustFloorMode | null;
  notes?: string | null;
}

export interface PlanOverrides {
  grant?: string[];
  revoke?: string[];
  limits?: Record<string, number | null>;
  attendanceRestrictions?: AttendanceWorkspaceRestrictions;
}

export interface WorkspaceEntitlements {
  workspaceId: string;
  isPersonal: boolean;
  status: SubscriptionStatus | 'PERSONAL';
  /** FULL, READ_ONLY (expired/cancelled/unpaid), or BLOCKED (suspended by the platform). */
  access: 'FULL' | 'READ_ONLY' | 'BLOCKED';
  planCode: string;
  planName: string;
  modules: Set<string>;
  limits: Record<string, number | null>;
  /** Why a catalog key is not usable, for clear messages and the admin matrix. */
  denied: Record<string, 'NOT_IN_PLAN' | 'PLATFORM_OFF' | 'MAINTENANCE' | 'NOT_AVAILABLE'>;
  /** Modular billing only: entitlement key -> module codes whose seat unlocks it. */
  seatModules?: Map<string, string[]>;
  /** Modular billing only: module code -> users holding one of its seats. */
  seatHolders?: Map<string, Set<string>>;
  /** Modular billing only: module code -> module name, for messages. */
  seatNames?: Map<string, string>;
}

const READ_SUFFIX = new Set([
  'read',
  'view',
  'export',
  'view_reports',
  'view_own',
  'view_employee',
  'export_csv',
  'export_xlsx',
  'export_pdf',
  'view_audit_logs',
]);
/** Still allowed while read-only: paying, leaving, reducing usage, and revoking access. */
const READ_ONLY_EXCEPTIONS = new Set([
  'billing.manage',
  'workspace.archive',
  'workspace.delete',
  'workspace.transfer_ownership',
  'workspace.members.remove',
  'workspace.members.deactivate',
  'workspace.members.suspend',
  'invitation.revoke',
  'settings.security',
]);
const BLOCKED_ALLOWED = new Set(['billing.view', 'billing.manage', 'workspace.read', 'settings.security']);

/** Permissions that belong to a sellable feature rather than to a whole module. */
function featureFor(permission: string): string | null {
  if (
    (permission.startsWith('custom_field.') && permission !== 'custom_field.view') ||
    permission === 'task_settings.fields.manage'
  ) {
    return 'custom_fields';
  }
  if (permission === 'hrms.directory.view' || permission === 'hrms.employees.create' || permission === 'hrms.employees.edit' || permission === 'hrms.employees.archive') {
    return 'hrms_directory';
  }
  if (permission === 'hrms.employees.bulk') return 'hrms_bulk_ops';
  if (permission === 'hrms.confidential.view' || permission === 'hrms.confidential.edit') return 'hrms_confidential';
  if (permission === 'hrms.org.view' || permission === 'hrms.org.manage') return 'hrms_org_structure';
  if (permission === 'hrms.documents.view' || permission === 'hrms.documents.manage' || permission === 'hrms.documents.confidential') {
    return 'hrms_documents';
  }
  if (permission === 'hrms.audit.view') return 'hrms_audit';
  if (
    permission === 'hrms.leave.view' ||
    permission === 'hrms.leave.apply' ||
    permission === 'hrms.leave.approve' ||
    permission === 'hrms.leave.manage'
  ) {
    return 'hrms_leave';
  }
  if (
    permission === 'hrms.shifts.view' ||
    permission === 'hrms.shifts.manage' ||
    permission === 'hrms.workforce.request' ||
    permission === 'hrms.workforce.approve'
  ) {
    return 'hrms_shifts';
  }
  if (permission === 'hrms.policies.view' || permission === 'hrms.policies.manage') {
    return 'hrms_policies';
  }
  if (permission === 'hrms.attendance.sync') {
    return 'hrms_attendance_sync';
  }
  if (
    permission === 'hrms.payroll.view' ||
    permission === 'hrms.compensation.view' ||
    permission === 'hrms.compensation.manage' ||
    permission === 'hrms.payroll.prepare' ||
    permission === 'hrms.payroll.approve' ||
    permission === 'hrms.payroll.settings' ||
    permission === 'hrms.payroll.disburse'
  ) {
    return 'hrms_payroll';
  }
  if (
    permission === 'hrms.expenses.apply' ||
    permission === 'hrms.expenses.approve' ||
    permission === 'hrms.loans.manage'
  ) {
    return 'hrms_expenses';
  }
  if (permission === 'hrms.payslips.self') {
    return 'hrms_payslips';
  }
  if (permission === 'hrms.recruitment.view' || permission === 'hrms.recruitment.manage') {
    return 'hrms_recruitment';
  }
  if (permission === 'hrms.onboarding.view' || permission === 'hrms.onboarding.manage') {
    return 'hrms_onboarding';
  }
  if (permission === 'hrms.performance.view' || permission === 'hrms.performance.manage') {
    return 'hrms_performance';
  }
  if (permission === 'hrms.learning.view' || permission === 'hrms.learning.manage') {
    return 'hrms_learning';
  }
  if (permission === 'hrms.assets.view' || permission === 'hrms.assets.manage') {
    return 'hrms_assets';
  }
  if (
    permission === 'hrms.helpdesk.submit' ||
    permission === 'hrms.helpdesk.manage' ||
    permission === 'hrms.grievances.submit' ||
    permission === 'hrms.grievances.manage'
  ) {
    return 'hrms_helpdesk';
  }
  if (permission === 'hrms.offboarding.view' || permission === 'hrms.offboarding.manage') {
    return 'hrms_offboarding';
  }
  if (permission === 'hrms.analytics.view' || permission === 'hrms.analytics.export') {
    return 'hrms_analytics';
  }
  if (permission === 'hrms.automation.manage') {
    return 'hrms_automation';
  }
  if (permission === 'workplace.profile.view' || permission === 'workplace.profile.edit') {
    return 'hrms_directory';
  }
  if (permission === 'workplace.shifts.view') {
    return 'hrms_shifts';
  }
  if (permission === 'workplace.documents.view') {
    return 'hrms_documents';
  }
  if (permission === 'workplace.assets.view') {
    return 'hrms_assets';
  }
  if (permission === 'workplace.onboarding.view') {
    return 'hrms_onboarding';
  }
  if (permission === 'workplace.learning.view') {
    return 'hrms_learning';
  }
  if (permission === 'records.fields.manage') return 'records_custom_fields';
  if (permission === 'records.relationships.manage') return 'records_relationships';
  if (permission === 'records.merge') return 'records_deduplication';
  if (permission === 'records.import' || permission === 'inventory.import') return 'resource_bulk_import';
  if (permission === 'records.export' || permission === 'inventory.export') return 'resource_bulk_export';
  if (permission === 'inventory.variants.manage') return 'inventory_variants';
  if (permission === 'inventory.uoms.manage') return 'inventory_uoms';
  if (permission === 'inventory.locations.read' || permission === 'inventory.locations.manage') {
    return 'inventory_locations';
  }
  return null;
}

const ACTIVE_STATUSES = new Set(['TRIAL', 'ACTIVE', 'PAST_DUE', 'GRACE_PERIOD', 'COMPLIMENTARY']);

/**
 * Effective access = platform availability + subscription entitlement + workspace configuration +
 * user permissions. This service owns the first two; AuthorizationService combines all four.
 */
@Injectable()
export class EntitlementsService {
  private readonly logger = new Logger(EntitlementsService.name);
  private readonly cache = new Map<string, { at: number; value: WorkspaceEntitlements | null }>();
  private flags: { at: number; rows: FeatureFlag[] } | null = null;
  private readonly owners = new Map<string, string>();
  private static readonly TTL = 15_000;
  private readonly storageCheckQueue = new Map<string, Promise<void>>();
  private readonly inFlightStorageBytes = new Map<string, number>();
  private readonly activeStorageReservations = new AsyncLocalStorage<Set<string>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
    private readonly settings: PlatformSettingsService,
    @Optional() private readonly allowances?: AllowancesService,
    @Optional() private readonly unified?: UnifiedEntitlementsService,
  ) {
    this.subscriptions.onChange((id) => this.invalidate(id));
  }

  private readonly attendanceSuspensions = new Map<string, string | null>();
  private readonly invalidated: Array<(workspaceId?: string) => void> = [];

  onInvalidate(fn: (workspaceId?: string) => void): void {
    this.invalidated.push(fn);
  }

  invalidate(workspaceId?: string): void {
    this.invalidated.forEach((fn) => fn(workspaceId));
    if (workspaceId) {
      this.cache.delete(workspaceId);
      this.attendanceSuspensions.delete(workspaceId);
    } else {
      this.cache.clear();
      this.attendanceSuspensions.clear();
      this.flags = null;
    }
  }

  /** Null only when there is nothing to evaluate (unknown workspace, or offline local development). */
  async forWorkspace(workspaceId: string): Promise<WorkspaceEntitlements | null> {
    const hit = this.cache.get(workspaceId);
    if (hit && Date.now() - hit.at < EntitlementsService.TTL) return hit.value;
    let value: WorkspaceEntitlements | null;
    try {
      value = await this.load(workspaceId);
    } catch (err) {
      if (isLocalDevEnvironment() && isDatabaseConnectionError(err)) return null;
      throw err;
    }
    if (this.cache.size > 5000) this.cache.clear();
    // An unknown id may be a workspace that is being created right now
    if (value) this.cache.set(workspaceId, { at: Date.now(), value });
    return value;
  }

  private async load(workspaceId: string): Promise<WorkspaceEntitlements | null> {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true, type: true, status: true },
    });
    if (!ws) return null;
    const isPersonal = ws.type === 'PERSONAL';
    let terms: PlanTerms;
    let status: WorkspaceEntitlements['status'] = 'PERSONAL';
    let overrides: PlanOverrides = {};
    let extraSeats = 0;
    let modular: Pick<WorkspaceEntitlements, 'seatModules' | 'seatHolders' | 'seatNames'> = {};

    if (isPersonal) {
      const plan = await this.prisma.subscriptionPlan.findUnique({
        where: { code: PERSONAL_PLAN },
        include: { entitlements: true },
      });
      terms = plan ? this.subscriptions.terms(plan) : this.subscriptions.legacyTerms(1);
    } else {
      const sub = await this.subscriptions.ensure(workspaceId);
      if (!sub) return null;
      status = this.subscriptions.effectiveStatus(sub);
      overrides = parseJson<PlanOverrides>(sub.overrides, {});
      if (sub.entitlementEngine === 'UNIFIED' && this.unified) {
        // DEC-491: base plan + module sources resolved together; extra plan seats are already in the limits
        const { resolved, base } = await this.unified.resolve(sub);
        terms = mirrorTerms(resolved, base, sub.walletCurrency);
        terms.limits = resolved.limits;
        modular = {
          seatModules: resolved.seatModules,
          seatNames: resolved.seatNames,
          seatHolders: await this.loadSeatHolders(workspaceId, [...resolved.seatNames.keys()]),
        };
      } else {
        terms = parseJson<PlanTerms | null>(sub.terms, null) || this.subscriptions.legacyTerms(sub.memberLimit);
        extraSeats = sub.seats;
        if (sub.billingMode === 'MODULAR') modular = await this.loadSeats(workspaceId);
      }
    }

    const granted = new Set(terms.modules);
    (overrides.grant || []).forEach((k) => granted.add(k));
    (overrides.revoke || []).forEach((k) => granted.delete(k));
    const revokedSet = new Set(overrides.revoke || []);
    const autoInherited = new Set<string>();
    if (!isPersonal && granted.has('attendance')) {
      for (const k of [
        'attendance_policies',
        'attendance_shifts',
        'attendance_calendar',
        'attendance_manual',
        'attendance_bulk_import',
        'attendance_field',
      ]) {
        if (!revokedSet.has(k) && !granted.has(k)) {
          granted.add(k);
          autoInherited.add(k);
        }
      }
    }
    if (isPersonal) {
      for (const k of [...granted]) {
        if (
          k === 'hrms' ||
          k.startsWith('hrms_') ||
          k === 'attendance' ||
          k.startsWith('attendance_') ||
          k === 'leave' ||
          k === 'hr_reports' ||
          k === 'fingerprint_devices' ||
          k === 'inventory' ||
          k.startsWith('inventory_')
        ) {
          granted.delete(k);
        }
      }
    }
    const limits = { ...terms.limits };
    if (limits.seats !== null && limits.seats !== undefined) limits.seats += extraSeats;
    // Platform member allowance (free members + bought member slots) applies where the plan sets no member cap
    if (!isPersonal && (limits.seats === null || limits.seats === undefined) && this.allowances) {
      const members = await this.allowances.members(workspaceId);
      if (members.limit !== null) limits.seats = members.limit;
    }
    Object.assign(limits, overrides.limits || {});

    const denied: WorkspaceEntitlements['denied'] = {};
    const modules = new Set<string>();
    const flags = await this.loadFlags();
    const attendancePlatformEnabled = await this.settings.get('attendance.platform.enabled').catch(() => true);
    const attendanceWorkspaceSuspended = Boolean(overrides.attendanceRestrictions?.suspended);
    if (attendanceWorkspaceSuspended) {
      this.attendanceSuspensions.set(workspaceId, overrides.attendanceRestrictions?.suspensionReason || null);
    } else {
      this.attendanceSuspensions.delete(workspaceId);
    }
    for (const key of CATALOG_BY_KEY.keys()) {
      const def = CATALOG_BY_KEY.get(key)!;
      if (def.kind === 'LIMIT') continue;
      if (!def.available) denied[key] = 'NOT_AVAILABLE';
      else if (
        (attendancePlatformEnabled === false || attendanceWorkspaceSuspended) &&
        (key === 'attendance' || key.startsWith('attendance_') || key === 'fingerprint_devices' || key === 'hr_reports')
      ) {
        denied[key] = 'PLATFORM_OFF';
      } else {
        const flag = this.evaluate(flags.find((x) => x.key === key), workspaceId, terms.planCode);
        if (flag === 'OFF') denied[key] = 'PLATFORM_OFF';
        else if (flag === 'MAINTENANCE') denied[key] = 'MAINTENANCE';
        else if (!granted.has(key)) denied[key] = 'NOT_IN_PLAN';
        else modules.add(key);
      }
    }

    const expiredBlocked =
      (status === 'EXPIRED' || status === 'CANCELLED') && (await this.settings.get('billing.expiredAccess')) === 'BLOCKED';
    // Monthly extra workspaces / member slots that were not renewed (after the grace period) hold the workspace read-only
    const allowanceOverdue = !isPersonal && this.allowances ? await this.allowances.overdue(workspaceId) : null;
    const access =
      ws.status === 'SUSPENDED' || status === 'SUSPENDED' || expiredBlocked
        ? 'BLOCKED'
        : (isPersonal || ACTIVE_STATUSES.has(status)) && !allowanceOverdue
          ? 'FULL'
          : 'READ_ONLY';
    return {
      workspaceId,
      isPersonal,
      status,
      access,
      planCode: terms.planCode,
      planName: terms.planName,
      modules,
      limits,
      denied,
      ...modular,
    };
  }

  /** Seat holders per module. Only active members count; a removed member's seat no longer grants anything. */
  private async loadSeats(workspaceId: string): Promise<Pick<WorkspaceEntitlements, 'seatModules' | 'seatHolders' | 'seatNames'>> {
    const [items, seats, active] = await Promise.all([
      this.prisma.subscriptionItem.findMany({
        where: { workspaceId, status: { in: ['ACTIVE', 'SCHEDULED_REMOVAL'] } },
        select: { moduleCode: true, moduleName: true, terms: true },
      }),
      this.prisma.moduleSeatAssignment.findMany({ where: { workspaceId }, select: { moduleCode: true, userId: true } }),
      this.prisma.workspaceMembership.findMany({ where: { workspaceId, status: 'ACTIVE' }, select: { userId: true } }),
    ]);
    const members = new Set(active.map((m) => m.userId));
    const seatModules = new Map<string, string[]>();
    const seatHolders = new Map<string, Set<string>>();
    const seatNames = new Map<string, string>();
    for (const i of items) {
      seatNames.set(i.moduleCode, i.moduleName);
      seatHolders.set(i.moduleCode, new Set());
      for (const k of parseJson<{ entitlementKeys?: string[] }>(i.terms, {}).entitlementKeys || []) {
        seatModules.set(k, [...(seatModules.get(k) || []), i.moduleCode]);
      }
    }
    for (const s of seats) if (members.has(s.userId)) seatHolders.get(s.moduleCode)?.add(s.userId);
    return { seatModules, seatHolders, seatNames };
  }

  /** Active members holding a seat in each of these modules (a removed member's seat grants nothing). */
  private async loadSeatHolders(workspaceId: string, codes: string[]): Promise<Map<string, Set<string>>> {
    const holders = new Map<string, Set<string>>(codes.map((c) => [c, new Set<string>()]));
    if (!codes.length) return holders;
    const [seats, active] = await Promise.all([
      this.prisma.moduleSeatAssignment.findMany({ where: { workspaceId, moduleCode: { in: codes } }, select: { moduleCode: true, userId: true } }),
      this.prisma.workspaceMembership.findMany({ where: { workspaceId, status: 'ACTIVE' }, select: { userId: true } }),
    ]);
    const members = new Set(active.map((m) => m.userId));
    for (const s of seats) if (members.has(s.userId)) holders.get(s.moduleCode)?.add(s.userId);
    return holders;
  }

  /** Modular billing: the module codes a person would need a seat in to use this permission, or null if none is needed. */
  seatDenial(e: WorkspaceEntitlements, permission: string, userId?: string | null): string[] | null {
    if (!userId || !e.seatModules || !e.seatHolders) return null;
    const key = featureFor(permission) || getModuleForPermissionKey(permission);
    if (!key) return null;
    const codes = e.seatModules.get(key);
    if (!codes?.length) return null;
    return codes.some((c) => e.seatHolders!.get(c)?.has(userId)) ? null : codes;
  }

  /** Whether one person holds a seat that unlocks this entitlement key (true when no seat is needed). */
  hasSeatFor(e: WorkspaceEntitlements, key: string, userId: string): boolean {
    const codes = e.seatModules?.get(key);
    return !codes?.length || codes.some((c) => e.seatHolders?.get(c)?.has(userId));
  }

  private async loadFlags(): Promise<FeatureFlag[]> {
    if (!this.flags || Date.now() - this.flags.at > EntitlementsService.TTL) {
      this.flags = { at: Date.now(), rows: await this.prisma.featureFlag.findMany() };
    }
    return this.flags.rows;
  }

  evaluate(
    flag: Pick<FeatureFlag, 'key' | 'mode' | 'rules'> | undefined,
    workspaceId: string,
    planCode: string,
  ): 'ON' | 'OFF' | 'MAINTENANCE' {
    if (!flag || flag.mode === 'ON') return 'ON';
    if (flag.mode === 'OFF') return 'OFF';
    if (flag.mode === 'MAINTENANCE') return 'MAINTENANCE';
    const r = parseJson<FlagRules>(flag.rules, {});
    if (r.excludeWorkspaceIds?.includes(workspaceId)) return 'OFF';
    if (r.workspaceIds?.includes(workspaceId)) return 'ON';
    if (r.planCodes?.length && !r.planCodes.includes(planCode)) return 'OFF';
    if (typeof r.rolloutPercent === 'number') {
      const bucket =
        crypto.createHash('sha256').update(`${flag.key}:${workspaceId}`).digest().readUInt32BE(0) % 100;
      return bucket < r.rolloutPercent ? 'ON' : 'OFF';
    }
    // A targeted rule with neither plans nor rollout means "only the listed workspaces"
    return r.planCodes?.length ? 'ON' : 'OFF';
  }

  // ------------------------------------------------------------ Permissions

  allowsPermission(e: WorkspaceEntitlements, permission: string, userId?: string | null): boolean {
    return this.permissionDenial(e, permission, userId) === null;
  }

  private permissionDenial(e: WorkspaceEntitlements, permission: string, userId?: string | null): string | null {
    if (e.access === 'BLOCKED' && !BLOCKED_ALLOWED.has(permission)) return 'WORKSPACE_SUSPENDED';
    const module = getModuleForPermissionKey(permission);
    const feature = featureFor(permission);
    if (module && !ALWAYS_ALLOWED_MODULES.includes(module) && !e.modules.has(module)) {
      return 'FEATURE_NOT_AVAILABLE';
    }
    if (feature && !e.modules.has(feature)) return 'FEATURE_NOT_AVAILABLE';
    if (this.seatDenial(e, permission, userId)) return 'SEAT_REQUIRED';
    if (e.access === 'READ_ONLY' && !READ_ONLY_EXCEPTIONS.has(permission)) {
      const last = permission.slice(permission.lastIndexOf('.') + 1);
      if (!READ_SUFFIX.has(last)) return 'WORKSPACE_READ_ONLY';
    }
    return null;
  }

  /** Turns a plan-based denial into an error the customer can act on. */
  async explain(workspaceId: string, permission: string, userId?: string | null): Promise<void> {
    const e = await this.forWorkspace(workspaceId);
    const reason = e && this.permissionDenial(e, permission, userId);
    if (!e || !reason) return;
    const key = featureFor(permission) || getModuleForPermissionKey(permission);
    if (reason === 'SEAT_REQUIRED') {
      const codes = this.seatDenial(e, permission, userId) || [];
      const names = codes.map((c) => e.seatNames?.get(c) || c).join(' or ');
      throw new ForbiddenException({
        code: 'SEAT_REQUIRED',
        message: `You do not have a ${names} seat in this workspace. Ask a workspace admin to assign you one.`,
        workspaceId: e.workspaceId,
        feature: key,
        modules: codes,
        upgradeRequired: false,
      });
    }
    throw this.error(e, reason, key);
  }

  private error(e: WorkspaceEntitlements, code: string, key: string | null): ForbiddenException {
    const isAttKey =
      key === 'attendance' ||
      Boolean(key && key.startsWith('attendance_')) ||
      key === 'fingerprint_devices' ||
      key === 'hr_reports';
    if (code === 'FEATURE_NOT_AVAILABLE' && isAttKey && this.attendanceSuspensions.has(e.workspaceId)) {
      const suspReason = this.attendanceSuspensions.get(e.workspaceId);
      return new ForbiddenException({
        code: 'ATTENDANCE_WORKSPACE_SUSPENDED',
        message:
          suspReason ||
          'Attendance module is temporarily suspended for this workspace by Platform Administration.',
        workspaceId: e.workspaceId,
        feature: key,
        planCode: e.planCode,
        upgradeRequired: false,
      });
    }
    const name = (key && CATALOG_BY_KEY.get(key)?.name) || 'This feature';
    const why = key ? e.denied[key] : undefined;
    const message =
      code === 'WORKSPACE_SUSPENDED'
        ? 'This workspace is suspended. Contact support to restore access. Your data is kept.'
        : code === 'WORKSPACE_READ_ONLY'
          ? 'This workspace is read-only because its subscription is not active. Your data is kept. Renew or choose a plan to continue.'
          : why === 'MAINTENANCE'
            ? `${name} is under maintenance right now. Please try again later.`
            : why === 'NOT_IN_PLAN'
              ? `${name} is not included in the ${e.planName} plan.`
              : `${name} is not available right now.`;
    return new ForbiddenException({
      code,
      message,
      workspaceId: e.workspaceId,
      feature: key,
      planCode: e.planCode,
      upgradeRequired: why === 'NOT_IN_PLAN' || code === 'WORKSPACE_READ_ONLY',
    });
  }

  async assertFeature(workspaceId: string, key: string): Promise<void> {
    const e = await this.forWorkspace(workspaceId);
    if (e && !e.modules.has(key)) throw this.error(e, 'FEATURE_NOT_AVAILABLE', key);
  }

  async hasFeature(workspaceId: string, key: string): Promise<boolean> {
    const e = await this.forWorkspace(workspaceId);
    return !e || e.modules.has(key);
  }

  /** Effective Super Admin policy defaults and floors for Attendance across workspaces. */
  async getAttendancePlatformPolicy() {
    const [
      enabled,
      allowedMethods,
      defaultOfflineMaxHours,
      maxOfflineBatchSize,
      locationConsentRequired,
      maxLocationRetentionDays,
      maxSelfieRetentionDays,
      maxSelfieSizeKb,
      maxTrustedDevicesPerEmployee,
      maxPoliciesPerWorkspace,
      maxShiftsPerWorkspace,
      maxLocationsPerWorkspace,
      maxBulkOperationRecords,
      maxImportRows,
      enforceMockLocationBlock,
      minDeviceTrustMode,
      requireSelfieChallenge,
      trustedProxyCidrs,
      expiredAccess,
    ] = await Promise.all([
      this.settings.get('attendance.platform.enabled'),
      this.settings.get('attendance.platform.allowedMethods'),
      this.settings.get('attendance.platform.defaultOfflineMaxHours'),
      this.settings.get('attendance.platform.maxOfflineBatchSize'),
      this.settings.get('attendance.platform.locationConsentRequired'),
      this.settings.get('attendance.platform.maxLocationRetentionDays'),
      this.settings.get('attendance.platform.maxSelfieRetentionDays'),
      this.settings.get('attendance.platform.maxSelfieSizeKb'),
      this.settings.get('attendance.platform.maxTrustedDevicesPerEmployee'),
      this.settings.get('attendance.platform.maxPoliciesPerWorkspace'),
      this.settings.get('attendance.platform.maxShiftsPerWorkspace'),
      this.settings.get('attendance.platform.maxLocationsPerWorkspace'),
      this.settings.get('attendance.platform.maxBulkOperationRecords'),
      this.settings.get('attendance.platform.maxImportRows'),
      this.settings.get('attendance.platform.enforceMockLocationBlock'),
      this.settings.get('attendance.platform.minDeviceTrustMode'),
      this.settings.get('attendance.platform.requireSelfieChallenge'),
      this.settings.get('attendance.platform.trustedProxyCidrs'),
      this.settings.get('attendance.platform.expiredAccess'),
    ]);
    return {
      enabled,
      allowedMethods: Array.isArray(allowedMethods) ? allowedMethods : [],
      defaultOfflineMaxHours,
      maxOfflineBatchSize,
      locationConsentRequired,
      maxLocationRetentionDays,
      maxSelfieRetentionDays,
      maxSelfieSizeKb,
      maxTrustedDevicesPerEmployee,
      maxPoliciesPerWorkspace,
      maxShiftsPerWorkspace,
      maxLocationsPerWorkspace,
      maxBulkOperationRecords,
      maxImportRows,
      enforceMockLocationBlock: Boolean(enforceMockLocationBlock),
      minDeviceTrustMode: (minDeviceTrustMode || 'OFF') as DeviceTrustFloorMode,
      requireSelfieChallenge: Boolean(requireSelfieChallenge),
      trustedProxyCidrs: Array.isArray(trustedProxyCidrs) ? trustedProxyCidrs : [],
      expiredAccess,
    };
  }

  /** Reads per-workspace Attendance overrides and restrictions directly from WorkspaceSubscription. */
  async getWorkspaceAttendanceOverrides(workspaceId: string): Promise<PlanOverrides> {
    const sub =
      typeof this.prisma?.workspaceSubscription?.findUnique === 'function'
        ? await this.prisma.workspaceSubscription
            .findUnique({ where: { workspaceId }, select: { overrides: true } })
            .catch(() => null)
        : null;
    return parseJson<PlanOverrides>(sub?.overrides ?? null, {});
  }

  /** Computes effective ceiling for an Attendance resource limit key combining plan limits, workspace restrictions, and platform caps. */
  async getEffectiveAttendanceLimits(workspaceId: string) {
    const [e, policy, overrides] = await Promise.all([
      this.forWorkspace(workspaceId),
      this.getAttendancePlatformPolicy(),
      this.getWorkspaceAttendanceOverrides(workspaceId),
    ]);
    const restrictions = overrides.attendanceRestrictions || {};
    const pickMin = (...vals: Array<number | null | undefined>): number | null => {
      const nums = vals.filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0);
      return nums.length ? Math.min(...nums) : null;
    };

    const subLimit = (key: string): number | null => {
      const raw = e?.limits?.[key];
      return typeof raw === 'number' && Number.isFinite(raw) ? raw : null;
    };

    return {
      seats: subLimit('seats'),
      employeesMax: subLimit('hrms_employees_max'),
      policiesMax: pickMin(subLimit('attendance_policies_max'), policy.maxPoliciesPerWorkspace) ?? 50,
      shiftsMax: pickMin(subLimit('attendance_shifts_max'), policy.maxShiftsPerWorkspace) ?? 100,
      locationsMax: pickMin(subLimit('attendance_locations_max'), policy.maxLocationsPerWorkspace) ?? 200,
      deviceAdaptersMax: subLimit('attendance_devices'),
      trustedDevicesPerEmployeeMax:
        pickMin(
          subLimit('attendance_trusted_devices_per_employee_max'),
          restrictions.maxTrustedDevicesPerEmployee,
          policy.maxTrustedDevicesPerEmployee,
        ) ?? 5,
      offlineMaxHours: pickMin(restrictions.offlineMaxHours, policy.defaultOfflineMaxHours) ?? 72,
      offlineBatchSizeMax: pickMin(restrictions.maxOfflineBatchSize, policy.maxOfflineBatchSize) ?? 200,
      bulkRecordsMax:
        pickMin(
          subLimit('attendance_bulk_records_max'),
          restrictions.maxBulkOperationRecords,
          policy.maxBulkOperationRecords,
        ) ?? 500,
      importRowsMax:
        pickMin(subLimit('attendance_import_rows_max'), restrictions.maxImportRows, policy.maxImportRows) ?? 2000,
      locationRetentionDaysMax: pickMin(restrictions.maxLocationRetentionDays, policy.maxLocationRetentionDays) ?? 90,
      selfieRetentionDaysMax: pickMin(restrictions.maxSelfieRetentionDays, policy.maxSelfieRetentionDays) ?? 90,
      selfieSizeKbMax: policy.maxSelfieSizeKb ?? 2048,
      storageMb: subLimit('storage_mb'),
      restrictions,
      platformPolicy: policy,
    };
  }

  /**
   * Authoritative server-side Attendance access gate: enforces platform switch, workspace suspension/restrictions,
   * expired subscription policy, client channel (`WEB`/`MOBILE`), base `attendance` module (or HRMS attendance sync),
   * and an optional sub-feature key (e.g., `attendance_qr`, `attendance_policies`, `attendance_manual`).
   */
  async assertAttendanceAccess(
    workspaceId: string,
    mode: 'READ' | 'WRITE',
    featureKey?: string,
    opts?: { clientChannel?: 'WEB' | 'MOBILE'; method?: string },
  ): Promise<void> {
    const [e, policy, overrides] = await Promise.all([
      this.forWorkspace(workspaceId),
      this.getAttendancePlatformPolicy(),
      this.getWorkspaceAttendanceOverrides(workspaceId),
    ]);
    if (!e) return;
    if (e.isPersonal) {
      throw this.error(e, 'FEATURE_NOT_AVAILABLE', featureKey || 'attendance');
    }
    if (!policy.enabled) {
      throw this.error(e, 'FEATURE_NOT_AVAILABLE', featureKey || 'attendance');
    }
    if (overrides.attendanceRestrictions?.suspended) {
      throw new ForbiddenException({
        code: 'ATTENDANCE_WORKSPACE_SUSPENDED',
        message:
          overrides.attendanceRestrictions.suspensionReason ||
          'Attendance module is temporarily suspended for this workspace by Platform Administration.',
        feature: featureKey || 'attendance',
      });
    }
    if (e.access === 'BLOCKED') {
      throw this.error(e, 'WORKSPACE_SUSPENDED', featureKey || 'attendance');
    }
    if (e.status === 'EXPIRED' || e.status === 'CANCELLED') {
      if (policy.expiredAccess === 'BLOCKED') {
        throw this.error(e, 'WORKSPACE_SUSPENDED', featureKey || 'attendance');
      }
      if (mode === 'WRITE') {
        throw this.error(e, 'WORKSPACE_READ_ONLY', featureKey || 'attendance');
      }
    } else if (mode === 'WRITE' && e.access === 'READ_ONLY') {
      throw this.error(e, 'WORKSPACE_READ_ONLY', featureKey || 'attendance');
    }
    if (!e.modules.has('attendance') && !e.modules.has('hrms_attendance_sync')) {
      throw this.error(e, 'FEATURE_NOT_AVAILABLE', 'attendance');
    }
    if (featureKey && !e.modules.has(featureKey)) {
      throw this.error(e, 'FEATURE_NOT_AVAILABLE', featureKey);
    }

    const platformAllowed = new Set((policy.allowedMethods || []).map((m) => String(m).toUpperCase()));
    const workspaceBlocked = new Set(
      (overrides.attendanceRestrictions?.disallowedMethods || []).map((m) => String(m).toUpperCase()),
    );
    if (opts?.clientChannel) {
      const ch = opts.clientChannel.toUpperCase();
      if (!platformAllowed.has(ch) || workspaceBlocked.has(ch)) {
        throw new ForbiddenException({
          code: ch === 'MOBILE' ? 'MOBILE_ATTENDANCE_DISABLED' : 'WEB_ATTENDANCE_DISABLED',
          message: `${ch === 'MOBILE' ? 'Mobile' : 'Web'} attendance is disabled by ${!platformAllowed.has(ch) ? 'platform' : 'workspace'} governance policy.`,
          channel: ch,
        });
      }
    }
    if (opts?.method) {
      const m = opts.method.toUpperCase();
      if (!platformAllowed.has(m) || workspaceBlocked.has(m)) {
        throw new ForbiddenException({
          code: 'ATTENDANCE_METHOD_DISABLED',
          message: `Attendance method ${m} is disabled by ${!platformAllowed.has(m) ? 'platform' : 'workspace'} governance policy.`,
          method: m,
        });
      }
    }
  }

  /** Coarse request gate: blocks suspended workspaces, and writes to read-only ones. */
  async assertRequest(workspaceId: string, method: string, path: string): Promise<void> {
    const e = await this.forWorkspace(workspaceId);
    if (!e || e.access === 'FULL') return;
    const billing = /\/(subscription|billing|payments|support|auth-policy\/status|leave|preference)(\/|$)/.test(path);
    if (billing) return;
    if (e.access === 'BLOCKED') throw this.error(e, 'WORKSPACE_SUSPENDED', null);
    if (['GET', 'HEAD', 'OPTIONS'].includes(method)) return;
    // Removing people, revoking invitations, archiving and deleting stay possible
    if (method === 'DELETE' || /\/(archive|revoke|suspend|deactivate|remove|transfer-ownership)(\/|$)/.test(path)) {
      return;
    }
    // Reading can be a POST too
    if (/\/(search|query|export|read|read-all|mark-read|run)(\/|$)/.test(path)) return;
    throw this.error(e, 'WORKSPACE_READ_ONLY', null);
  }

  /** The workspace that owns a task or project, for routes that do not carry a workspace id. */
  async workspaceOf(kind: 'task' | 'project', id: string): Promise<string | null> {
    const key = `${kind}:${id}`;
    const known = this.owners.get(key);
    if (known) return known;
    try {
      const row =
        kind === 'task'
          ? await this.prisma.task.findUnique({ where: { id }, select: { workspaceId: true } })
          : await this.prisma.project.findUnique({ where: { id }, select: { workspaceId: true } });
      if (!row) return null;
      if (this.owners.size > 20_000) this.owners.clear();
      this.owners.set(key, row.workspaceId);
      return row.workspaceId;
    } catch (err) {
      if (isLocalDevEnvironment()) return null;
      throw err;
    }
  }

  // ----------------------------------------------------------------- Limits

  async currentUsage(workspaceId: string, key: string): Promise<number> {
    const p = this.prisma;
    switch (key) {
      case 'seats':
        return p.workspaceMembership.count({
          where: { workspaceId, status: { in: ['ACTIVE', 'INVITED'] } },
        });
      case 'hrms_employees_max':
        return p.employee.count({
          where: {
            workspaceId,
            deletedAt: null,
            archivedAt: null,
            status: { notIn: ['RESIGNED', 'TERMINATED', 'DEACTIVATED'] },
          },
        });
      case 'clients_max':
        return p.client.count({ where: { workspaceId, deletedAt: null } });
      case 'projects_max':
        return p.project.count({ where: { workspaceId, deletedAt: null } });
      case 'automations_max':
        return p.automationRule.count({ where: { workspaceId, status: { not: 'ARCHIVED' } } });
      case 'automations_active_max':
        return p.automationRule.count({ where: { workspaceId, status: 'ACTIVE' } });
      case 'custom_fields_max':
        return p.customField.count({ where: { workspaceId, isArchived: false } });
      case 'storage_mb':
        return Math.ceil((await this.storageBytes(workspaceId)) / 1_048_576);
      case 'api_requests':
        return 0;
      case 'attendance_devices':
        return p.attendanceDeviceAdapter.count({ where: { workspaceId, isActive: true } });
      case 'attendance_policies_max':
        return (p as any).attendancePolicy?.count
          ? (p as any).attendancePolicy.count({ where: { workspaceId, status: { not: 'ARCHIVED' } } }).catch(() => 0)
          : 0;
      case 'attendance_shifts_max':
        return (p as any).hrmsShiftDefinition?.count
          ? (p as any).hrmsShiftDefinition
              .count({ where: { workspaceId, deletedAt: null, status: { not: 'ARCHIVED' } } })
              .catch(() => 0)
          : 0;
      case 'attendance_locations_max':
        return p.workspaceLocation?.count
          ? p.workspaceLocation.count({ where: { workspaceId, archivedAt: null } }).catch(() => 0)
          : 0;
      case 'records_types_max':
        return (p as any).resourceRecordType?.count
          ? (p as any).resourceRecordType.count({ where: { workspaceId, status: { not: 'ARCHIVED' } } }).catch(() => 0)
          : 0;
      case 'records_max':
        return (p as any).resourceRecord?.count
          ? (p as any).resourceRecord.count({ where: { workspaceId, status: { notIn: ['ARCHIVED', 'MERGED'] } } }).catch(() => 0)
          : 0;
      case 'records_custom_fields_max':
        return (p as any).resourceFieldDefinition?.count
          ? (p as any).resourceFieldDefinition.count({ where: { workspaceId, status: { not: 'ARCHIVED' } } }).catch(() => 0)
          : 0;
      case 'inventory_items_max':
        return (p as any).inventoryItem?.count
          ? (p as any).inventoryItem.count({ where: { workspaceId, status: { not: 'ARCHIVED' } } }).catch(() => 0)
          : 0;
      case 'inventory_variants_max':
        return (p as any).inventoryVariant?.count
          ? (p as any).inventoryVariant.count({ where: { workspaceId, status: { not: 'ARCHIVED' } } }).catch(() => 0)
          : 0;
      case 'inventory_locations_max':
        return (p as any).resourceLocation?.count
          ? (p as any).resourceLocation.count({ where: { workspaceId, status: { not: 'ARCHIVED' } } }).catch(() => 0)
          : 0;
      default:
        return (
          (
            await p.usageCounter.findUnique({
              where: {
                workspaceId_metric_period: { workspaceId, metric: key, period: currentPeriod() },
              },
            })
          )?.value || 0
        );
    }
  }

  async storageBytes(workspaceId: string): Promise<number> {
    const now = new Date();
    const [t, pr, att] = await Promise.all([
      this.prisma.taskAttachment.aggregate({
        where: { workspaceId, deletedAt: null },
        _sum: { sizeBytes: true },
      }),
      this.prisma.projectAttachment.aggregate({
        where: { workspaceId, deletedAt: null },
        _sum: { sizeBytes: true },
      }),
      (this.prisma as any).storedFileAsset?.aggregate
        ? (this.prisma as any).storedFileAsset
            .aggregate({
              where: {
                workspaceId,
                entityType: { notIn: ['TASK_ATTACHMENT', 'PROJECT_ATTACHMENT'] },
                deletedAt: null,
                OR: [{ expiresAt: null }, { expiresAt: { gt: now } }],
              },
              _sum: { sizeBytes: true },
            })
            .catch(() => ({ _sum: { sizeBytes: 0 } }))
        : Promise.resolve({ _sum: { sizeBytes: 0 } }),
    ]);
    return (t._sum.sizeBytes || 0) + (pr._sum.sizeBytes || 0) + (att?._sum?.sizeBytes || 0);
  }

  /** Computes effective usage/limit pair, factoring in Attendance platform ceilings where applicable. */
  async remaining(workspaceId: string, key: string): Promise<{ limit: number | null; used: number }> {
    const e = await this.forWorkspace(workspaceId);
    const planLimit = e ? (e.limits[key] ?? null) : null;

    let platformCap: number | null = null;
    if (
      key === 'attendance_policies_max' ||
      key === 'attendance_shifts_max' ||
      key === 'attendance_locations_max' ||
      key === 'attendance_trusted_devices_per_employee_max' ||
      key === 'attendance_bulk_records_max' ||
      key === 'attendance_import_rows_max'
    ) {
      const limits = await this.getEffectiveAttendanceLimits(workspaceId);
      if (key === 'attendance_policies_max') platformCap = limits.policiesMax;
      else if (key === 'attendance_shifts_max') platformCap = limits.shiftsMax;
      else if (key === 'attendance_locations_max') platformCap = limits.locationsMax;
      else if (key === 'attendance_trusted_devices_per_employee_max') platformCap = limits.trustedDevicesPerEmployeeMax;
      else if (key === 'attendance_bulk_records_max') platformCap = limits.bulkRecordsMax;
      else if (key === 'attendance_import_rows_max') platformCap = limits.importRowsMax;
    }

    const candidates = [planLimit, platformCap].filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0,
    );
    const limit = candidates.length ? Math.min(...candidates) : null;
    return { limit, used: limit === null ? 0 : await this.currentUsage(workspaceId, key) };
  }

  /** Authoritative Attendance governance, feature breakdown (with denial reasons), limits, and integration health for a workspace. */
  async getWorkspaceAttendanceGovernance(workspaceId: string) {
    const [workspace, e, effLimits, subRow, hrmsEmpCount, linkedEmpCount, devicesCount, evidenceBytes, activeGeofences, consentCount, pendingApprovals, hrmsFlagRow, locFlagRow, locConfig] =
      await Promise.all([
        this.prisma.workspace.findUnique({
          where: { id: workspaceId },
          select: { id: true, name: true, type: true, createdAt: true },
        }),
        this.forWorkspace(workspaceId),
        this.getEffectiveAttendanceLimits(workspaceId),
        this.prisma.workspaceSubscription
          .findUnique({
            where: { workspaceId },
            select: {
              id: true,
              status: true,
              billingMode: true,
              trialEndsAt: true,
              currentPeriodStart: true,
              currentPeriodEnd: true,
              overrides: true,
              plan: { select: { code: true, name: true } },
            },
          })
          .catch(() => null),
        this.prisma.employee
          .count({
            where: {
              workspaceId,
              deletedAt: null,
              archivedAt: null,
              status: { notIn: ['RESIGNED', 'TERMINATED', 'DEACTIVATED'] },
            },
          })
          .catch(() => 0),
        this.prisma.employee
          .count({
            where: { workspaceId, deletedAt: null, archivedAt: null, userId: { not: null } },
          })
          .catch(() => 0),
        (this.prisma as any).attendanceTrustedDevice?.count
          ? (this.prisma as any).attendanceTrustedDevice
              .count({ where: { workspaceId, status: { in: ['TRUSTED', 'PENDING'] } } })
              .catch(() => 0)
          : Promise.resolve(0),
        (this.prisma as any).storedFileAsset?.aggregate
          ? (this.prisma as any).storedFileAsset
              .aggregate({
                where: { workspaceId, entityType: 'ATTENDANCE_SELFIE', deletedAt: null },
                _sum: { sizeBytes: true },
              })
              .then((r: any) => Number(r?._sum?.sizeBytes || 0))
              .catch(() => 0)
          : Promise.resolve(0),
        this.prisma.workspaceLocation
          .count({ where: { workspaceId, archivedAt: null, geofenceEnabled: true } })
          .catch(() => 0),
        (this.prisma as any).locationConsent?.count
          ? (this.prisma as any).locationConsent.count({ where: { workspaceId, status: 'GRANTED' } }).catch(() => 0)
          : Promise.resolve(0),
        (this.prisma as any).hrmsWorkforceRequest?.count
          ? (this.prisma as any).hrmsWorkforceRequest
              .count({ where: { workspaceId, status: { in: ['PENDING', 'SUBMITTED'] } } })
              .catch(() => 0)
          : Promise.resolve(0),
        this.prisma.featureFlag.findUnique({ where: { key: 'hrms' } }).catch(() => null),
        this.prisma.featureFlag.findUnique({ where: { key: 'location_intelligence' } }).catch(() => null),
        (this.prisma as any).locationWorkspaceConfig?.findUnique
          ? (this.prisma as any).locationWorkspaceConfig
              .findUnique({ where: { workspaceId }, select: { enabled: true, disclosureVersion: true } })
              .catch(() => null)
          : Promise.resolve(null),
      ]);

    const overrides = parseJson<PlanOverrides>(subRow?.overrides ?? null, {});
    const restrictions = effLimits.restrictions;
    const platformPolicy = effLimits.platformPolicy;
    const isPersonal = workspace?.type === 'PERSONAL' || Boolean(e?.isPersonal);

    const platformAllowed = new Set((platformPolicy.allowedMethods || []).map((m) => String(m).toUpperCase()));
    const workspaceDisallowed = new Set((restrictions.disallowedMethods || []).map((m) => String(m).toUpperCase()));
    const effectiveAllowedMethods = (platformPolicy.allowedMethods || []).filter(
      (m) => !workspaceDisallowed.has(String(m).toUpperCase()),
    );

    const isExpiredSub = Boolean(e && (e.status === 'EXPIRED' || e.status === 'CANCELLED'));
    const expiredReadOnly = Boolean(
      isExpiredSub && platformPolicy.expiredAccess !== 'BLOCKED' && e?.access !== 'BLOCKED',
    );
    const expiredBlocked = Boolean(isExpiredSub && (platformPolicy.expiredAccess === 'BLOCKED' || e?.access === 'BLOCKED'));

    let unavailableCode: string | null = null;
    let unavailableReason: string | null = null;
    if (isPersonal) {
      unavailableCode = 'PERSONAL_WORKSPACE_EXCLUDED';
      unavailableReason = 'Attendance and Workforce modules are available on organization/company workspaces only.';
    } else if (!platformPolicy.enabled) {
      unavailableCode = 'ATTENDANCE_PLATFORM_DISABLED';
      unavailableReason = 'Attendance is globally disabled by the Platform Administrator.';
    } else if (restrictions.suspended) {
      unavailableCode = 'ATTENDANCE_WORKSPACE_SUSPENDED';
      unavailableReason =
        restrictions.suspensionReason || 'Attendance is suspended for this workspace by Platform Administration.';
    } else if (e?.access === 'BLOCKED' || expiredBlocked) {
      unavailableCode = 'WORKSPACE_SUSPENDED';
      unavailableReason = 'Attendance writes and workspace access are suspended due to billing or admin status.';
    } else if (!e?.modules.has('attendance') && !e?.modules.has('hrms_attendance_sync')) {
      const deniedWhy = e?.denied?.['attendance'];
      unavailableCode = deniedWhy || 'NOT_IN_PLAN';
      unavailableReason =
        deniedWhy === 'MAINTENANCE'
          ? 'Attendance is currently in scheduled maintenance mode.'
          : deniedWhy === 'PLATFORM_OFF'
            ? 'Attendance feature flag is disabled on this platform.'
            : 'The Attendance Management module is not included in the active plan or modular subscription.';
    }

    const grantedSet = new Set<string>(overrides.grant || []);
    const revokedSet = new Set<string>(overrides.revoke || []);
    const reasonTextFor = (key: string, denial: string | undefined): string | null => {
      if (isPersonal) return 'Excluded on Personal workspaces';
      if (!platformPolicy.enabled) return 'Disabled globally by Platform Administrator';
      if (restrictions.suspended) return restrictions.suspensionReason || 'Suspended for this workspace';
      if (!denial) return null;
      if (denial === 'MAINTENANCE') return 'Temporarily under platform maintenance';
      if (denial === 'PLATFORM_OFF') return revokedSet.has(key) ? 'Disabled via workspace override' : 'Disabled via platform feature flag';
      if (denial === 'NOT_AVAILABLE') return 'Feature unavailable in this edition';
      if (revokedSet.has(key)) return 'Explicitly revoked for this workspace';
      return 'Not included in current subscription plan or Attendance module';
    };

    const featureKeys = [
      'attendance',
      'attendance_policies',
      'attendance_shifts',
      'attendance_calendar',
      'attendance_manual',
      'attendance_bulk_import',
      'attendance_field',
      'attendance_corrections',
      'attendance_geofencing',
      'attendance_qr',
      'attendance_selfie',
      'attendance_offline',
      'attendance_overtime',
      'attendance_automation',
      'hr_reports',
      'fingerprint_devices',
    ];

    const features = featureKeys.map((key) => {
      const def = CATALOG_BY_KEY.get(key);
      const enabled = Boolean(e?.modules.has(key) && !restrictions.suspended && platformPolicy.enabled && !isPersonal);
      const denial = e?.denied?.[key];
      let source: string = enabled ? 'PLAN' : denial || 'NOT_IN_PLAN';
      if (enabled && subRow?.billingMode === 'MODULAR') source = 'MODULAR';
      if (enabled && grantedSet.has(key)) source = 'OVERRIDE';
      if (!enabled && revokedSet.has(key)) source = 'REVOKED';
      return {
        key,
        name: def?.name || key,
        enabled,
        source,
        reason: enabled ? null : reasonTextFor(key, denial),
      };
    });

    const [seatsUsed, policiesUsed, shiftsUsed, locationsUsed, adaptersUsed, storageUsedMb] = await Promise.all([
      this.currentUsage(workspaceId, 'seats'),
      this.currentUsage(workspaceId, 'attendance_policies_max'),
      this.currentUsage(workspaceId, 'attendance_shifts_max'),
      this.currentUsage(workspaceId, 'attendance_locations_max'),
      this.currentUsage(workspaceId, 'attendance_devices'),
      this.currentUsage(workspaceId, 'storage_mb'),
    ]);

    const mkLimit = (
      key: string,
      label: string,
      unit: string,
      used: number | null,
      limit: number | null,
      source: string,
    ) => ({
      key,
      label,
      unit,
      used,
      limit,
      source,
      utilizationPct: used != null && limit != null && limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : null,
    });

    const limits = [
      mkLimit('seats', 'Workspace Members / Seats', 'members', seatsUsed, effLimits.seats, effLimits.seats != null ? 'PLAN' : 'UNLIMITED'),
      mkLimit('hrms_employees_max', 'Employee Profiles', 'employees', hrmsEmpCount, effLimits.employeesMax, effLimits.employeesMax != null ? 'PLAN' : 'UNLIMITED'),
      mkLimit('attendance_policies_max', 'Attendance Policies', 'policies', policiesUsed, effLimits.policiesMax, 'PLATFORM_OR_PLAN'),
      mkLimit('attendance_shifts_max', 'Shift Definitions', 'shifts', shiftsUsed, effLimits.shiftsMax, 'PLATFORM_OR_PLAN'),
      mkLimit('attendance_locations_max', 'Authorized Locations', 'locations', locationsUsed, effLimits.locationsMax, 'PLATFORM_OR_PLAN'),
      mkLimit('attendance_devices', 'Device / Biometric Adapters', 'adapters', adaptersUsed, effLimits.deviceAdaptersMax, effLimits.deviceAdaptersMax != null ? 'PLAN' : 'UNLIMITED'),
      mkLimit('attendance_trusted_devices_per_employee_max', 'Trusted Devices / Employee', 'devices', null, effLimits.trustedDevicesPerEmployeeMax, restrictions.maxTrustedDevicesPerEmployee != null ? 'WORKSPACE_RESTRICTION' : 'PLATFORM_FLOOR'),
      mkLimit('attendance_bulk_records_max', 'Bulk Action Batch Ceiling', 'records', null, effLimits.bulkRecordsMax, restrictions.maxBulkOperationRecords != null ? 'WORKSPACE_RESTRICTION' : 'PLATFORM_CEILING'),
      mkLimit('attendance_import_rows_max', 'Import Rows Ceiling', 'rows', null, effLimits.importRowsMax, restrictions.maxImportRows != null ? 'WORKSPACE_RESTRICTION' : 'PLATFORM_CEILING'),
      mkLimit('attendance_offline_max_hours', 'Offline Sync Max Window', 'hours', null, effLimits.offlineMaxHours, restrictions.offlineMaxHours != null ? 'WORKSPACE_RESTRICTION' : 'PLATFORM_CEILING'),
      mkLimit('attendance_offline_batch_max', 'Offline Sync Batch Max', 'events', null, effLimits.offlineBatchSizeMax, restrictions.maxOfflineBatchSize != null ? 'WORKSPACE_RESTRICTION' : 'PLATFORM_CEILING'),
      mkLimit('attendance_location_retention_days', 'Location Retention Ceiling', 'days', null, effLimits.locationRetentionDaysMax, restrictions.maxLocationRetentionDays != null ? 'WORKSPACE_RESTRICTION' : 'PLATFORM_CEILING'),
      mkLimit('attendance_selfie_retention_days', 'Selfie Retention Ceiling', 'days', null, effLimits.selfieRetentionDaysMax, restrictions.maxSelfieRetentionDays != null ? 'WORKSPACE_RESTRICTION' : 'PLATFORM_CEILING'),
      mkLimit('storage_mb', 'Total Workspace Storage', 'MB', storageUsedMb, effLimits.storageMb, effLimits.storageMb != null ? 'PLAN' : 'UNLIMITED'),
    ];

    const platformRank = DEVICE_TRUST_FLOOR_RANK[platformPolicy.minDeviceTrustMode] ?? 0;
    const wsRank = restrictions.minDeviceTrustMode ? (DEVICE_TRUST_FLOOR_RANK[restrictions.minDeviceTrustMode] ?? 0) : 0;
    const effectiveMinDeviceTrustMode = (
      Object.entries(DEVICE_TRUST_FLOOR_RANK).find(([, r]) => r === Math.max(platformRank, wsRank))?.[0] || 'OFF'
    ) as DeviceTrustFloorMode;

    return {
      workspaceId,
      workspaceName: isPersonal ? 'Personal Workspace' : workspace?.name || 'Workspace',
      workspaceType: workspace?.type || 'ORGANIZATION',
      isPersonal,
      available: !unavailableCode,
      readOnly: Boolean(unavailableCode ? expiredReadOnly : e?.access === 'READ_ONLY' || expiredReadOnly),
      unavailableCode,
      unavailableReason,
      subscription: {
        status: e?.status || subRow?.status || 'NONE',
        billingMode: subRow?.billingMode || 'PLAN',
        access: e?.access || 'READ_ONLY',
        planCode: e?.planCode || subRow?.plan?.code || null,
        planName: e?.planName || subRow?.plan?.name || null,
        trialEndsAt: subRow?.trialEndsAt || null,
        currentPeriodEnd: subRow?.currentPeriodEnd || null,
        expiredAccessPolicy: platformPolicy.expiredAccess,
        expiredReadOnlyPreserved: expiredReadOnly,
      },
      channels: {
        webEnabled: platformAllowed.has('WEB') && !workspaceDisallowed.has('WEB') && !unavailableCode,
        mobileEnabled: platformAllowed.has('MOBILE') && !workspaceDisallowed.has('MOBILE') && !unavailableCode,
        allowedMethods: platformPolicy.allowedMethods,
        workspaceDisallowedMethods: restrictions.disallowedMethods || [],
        effectiveAllowedMethods,
      },
      platformFloors: {
        enabled: platformPolicy.enabled,
        locationConsentRequired: Boolean(platformPolicy.locationConsentRequired || restrictions.forceLocationConsentRequired),
        enforceMockLocationBlock: Boolean(platformPolicy.enforceMockLocationBlock || restrictions.forceMockLocationBlock),
        minDeviceTrustMode: effectiveMinDeviceTrustMode,
        requireSelfieChallenge: Boolean(platformPolicy.requireSelfieChallenge),
        defaultOfflineMaxHours: effLimits.offlineMaxHours,
        maxOfflineBatchSize: effLimits.offlineBatchSizeMax,
        maxLocationRetentionDays: effLimits.locationRetentionDaysMax,
        maxSelfieRetentionDays: effLimits.selfieRetentionDaysMax,
        maxSelfieSizeKb: effLimits.selfieSizeKbMax,
        maxTrustedDevicesPerEmployee: effLimits.trustedDevicesPerEmployeeMax,
        maxPoliciesPerWorkspace: effLimits.policiesMax,
        maxShiftsPerWorkspace: effLimits.shiftsMax,
        maxLocationsPerWorkspace: effLimits.locationsMax,
        maxBulkOperationRecords: effLimits.bulkRecordsMax,
        maxImportRows: effLimits.importRowsMax,
        trustedProxyCidrs: platformPolicy.trustedProxyCidrs,
        expiredAccess: platformPolicy.expiredAccess,
      },
      overrides: {
        grant: overrides.grant || [],
        revoke: overrides.revoke || [],
        limits: overrides.limits || {},
        attendanceRestrictions: restrictions,
      },
      features,
      limits,
      usage: {
        seatsUsed,
        activeEmployees: hrmsEmpCount,
        linkedEmployees: linkedEmpCount,
        unlinkedEmployees: Math.max(0, hrmsEmpCount - linkedEmpCount),
        policiesCount: policiesUsed,
        shiftsCount: shiftsUsed,
        locationsCount: locationsUsed,
        deviceAdaptersCount: adaptersUsed,
        trustedDevicesCount: devicesCount,
        evidenceStorageBytes: evidenceBytes,
        storageUsedMb,
      },
      integrationHealth: {
        hrms: {
          enabled: Boolean(e?.modules.has('hrms') && (!hrmsFlagRow || hrmsFlagRow.mode !== 'OFF')),
          flagMode: hrmsFlagRow?.mode || 'ON',
          activeEmployees: hrmsEmpCount,
          linkedEmployees: linkedEmpCount,
          unlinkedEmployees: Math.max(0, hrmsEmpCount - linkedEmpCount),
        },
        locationIntelligence: {
          enabled: !locFlagRow || locFlagRow.mode !== 'OFF',
          flagMode: locFlagRow?.mode || 'ON',
          trackingEnabled: Boolean(locConfig?.enabled),
          disclosureVersion: locConfig?.disclosureVersion ?? 1,
          activeGeofences,
          consentedEmployees: consentCount,
        },
        approvals: {
          enabled: Boolean(e?.modules.has('approvals')),
          pendingWorkforceRequests: pendingApprovals,
        },
      },
    };
  }

  /** Refuses new usage above the plan or platform ceiling. Existing records are never touched. */
  async assertCapacity(workspaceId: string, key: string, adding = 1): Promise<void> {
    let r: { limit: number | null; used: number };
    try {
      r = await this.remaining(workspaceId, key);
    } catch (err) {
      if (isLocalDevEnvironment() && isDatabaseConnectionError(err)) return;
      throw err;
    }
    if (r.limit === null || r.used + adding <= r.limit) return;
    const e = await this.forWorkspace(workspaceId);
    const def = CATALOG_BY_KEY.get(key);
    throw new ForbiddenException({
      code: 'PLAN_LIMIT_REACHED',
      message: `${def?.name || 'Plan'} limit reached: ${r.used} of ${r.limit} ${def?.unit || ''} used (${e?.planName || 'Workspace'} / platform governance). Nothing was removed. Upgrade plan limits or contact platform admin to add more.`,
      workspaceId,
      feature: key,
      limit: r.limit,
      used: r.used,
      upgradeRequired: true,
    });
  }

  private getInFlightStorageBytes(workspaceId: string): number {
    return this.inFlightStorageBytes.get(workspaceId) || 0;
  }

  async assertStorage(workspaceId: string, bytes: number): Promise<void> {
    let e: Awaited<ReturnType<EntitlementsService['forWorkspace']>>;
    let usedBytes = 0;
    try {
      e = await this.forWorkspace(workspaceId);
      const rawLimit = e?.limits?.storage_mb ?? null;
      if (rawLimit === null || !Number.isFinite(rawLimit) || rawLimit < 0) return;
      usedBytes = await this.storageBytes(workspaceId);
    } catch (err) {
      if (isLocalDevEnvironment() && isDatabaseConnectionError(err)) return;
      throw err;
    }

    const planLimitMb = e!.limits.storage_mb as number;
    const limitBytes = planLimitMb * 1_048_576;
    const inFlight = this.getInFlightStorageBytes(workspaceId);
    const totalPending = Math.max(0, bytes) + inFlight;
    if (usedBytes + totalPending <= limitBytes) return;

    const usedMb = Math.round(((usedBytes + inFlight) / 1_048_576) * 100) / 100;
    const def = CATALOG_BY_KEY.get('storage_mb');
    throw new ForbiddenException({
      code: 'PLAN_LIMIT_REACHED',
      message: `${def?.name || 'Storage'} limit reached: ${usedMb} of ${planLimitMb} ${def?.unit || 'MB'} used (${e?.planName || 'Workspace'} / platform governance). Nothing was removed. Upgrade plan limits or contact platform admin to add more.`,
      workspaceId,
      feature: 'storage_mb',
      limit: planLimitMb,
      used: usedMb,
      upgradeRequired: true,
    });
  }

  /**
   * Serializes per-workspace quota verification and reserves `bytes` in-flight across concurrent
   * upload requests until `work()` persists the record or fails, preventing quota races and leaks.
   */
  async withStorageReservation<T>(
    workspaceId: string,
    bytes: number,
    work: () => Promise<T>,
  ): Promise<T> {
    const existingStore = this.activeStorageReservations.getStore();
    if (existingStore?.has(workspaceId)) {
      return await work();
    }

    const normalizedBytes = Math.max(0, Math.floor(bytes));
    const prev = this.storageCheckQueue.get(workspaceId) || Promise.resolve();
    let releaseQueue!: () => void;
    const gate = new Promise<void>((resolve) => {
      releaseQueue = resolve;
    });
    const tail = prev.then(() => gate, () => gate);
    this.storageCheckQueue.set(workspaceId, tail);

    try {
      await prev;
      await this.assertStorage(workspaceId, normalizedBytes);
      if (normalizedBytes > 0) {
        this.inFlightStorageBytes.set(
          workspaceId,
          (this.inFlightStorageBytes.get(workspaceId) || 0) + normalizedBytes,
        );
      }
    } catch (err) {
      releaseQueue();
      if (this.storageCheckQueue.get(workspaceId) === tail) {
        this.storageCheckQueue.delete(workspaceId);
      }
      throw err;
    }

    releaseQueue();
    if (this.storageCheckQueue.get(workspaceId) === tail) {
      this.storageCheckQueue.delete(workspaceId);
    }

    const nextStore = new Set(existingStore || []);
    nextStore.add(workspaceId);

    try {
      return await this.activeStorageReservations.run(nextStore, work);
    } finally {
      if (normalizedBytes > 0) {
        const next = Math.max(0, (this.inFlightStorageBytes.get(workspaceId) || 0) - normalizedBytes);
        if (next === 0) {
          this.inFlightStorageBytes.delete(workspaceId);
        } else {
          this.inFlightStorageBytes.set(workspaceId, next);
        }
      }
    }
  }
}
