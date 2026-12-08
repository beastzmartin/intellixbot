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

export interface FlagRules {
  workspaceIds?: string[];
  excludeWorkspaceIds?: string[];
  planCodes?: string[];
  rolloutPercent?: number;
}
export interface PlanOverrides {
  grant?: string[];
  revoke?: string[];
  limits?: Record<string, number | null>;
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

  constructor(
    private readonly prisma: PrismaService,
    private readonly subscriptions: SubscriptionsService,
    private readonly settings: PlatformSettingsService,
    @Optional() private readonly allowances?: AllowancesService,
  ) {
    this.subscriptions.onChange((id) => this.invalidate(id));
  }

  private readonly invalidated: Array<(workspaceId?: string) => void> = [];

  onInvalidate(fn: (workspaceId?: string) => void): void {
    this.invalidated.push(fn);
  }

  invalidate(workspaceId?: string): void {
    this.invalidated.forEach((fn) => fn(workspaceId));
    if (workspaceId) this.cache.delete(workspaceId);
    else {
      this.cache.clear();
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
      terms = parseJson<PlanTerms | null>(sub.terms, null) || this.subscriptions.legacyTerms(sub.memberLimit);
      status = this.subscriptions.effectiveStatus(sub);
      overrides = parseJson<PlanOverrides>(sub.overrides, {});
      extraSeats = sub.seats;
      if (sub.billingMode === 'MODULAR') modular = await this.loadSeats(workspaceId);
    }

    const granted = new Set(terms.modules);
    (overrides.grant || []).forEach((k) => granted.add(k));
    (overrides.revoke || []).forEach((k) => granted.delete(k));
    if (isPersonal) {
      for (const k of [...granted]) {
        if (
          k === 'hrms' ||
          k.startsWith('hrms_') ||
          k === 'attendance' ||
          k.startsWith('attendance_') ||
          k === 'leave' ||
          k === 'hr_reports' ||
          k === 'fingerprint_devices'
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
    for (const key of CATALOG_BY_KEY.keys()) {
      const def = CATALOG_BY_KEY.get(key)!;
      if (def.kind === 'LIMIT') continue;
      if (!def.available) denied[key] = 'NOT_AVAILABLE';
      else if (
        attendancePlatformEnabled === false &&
        (key === 'attendance' || key.startsWith('attendance_') || key === 'fingerprint_devices')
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

  /** Effective Super Admin policy defaults for Attendance 2.0 across workspaces. */
  async getAttendancePlatformPolicy() {
    const [
      enabled,
      allowedMethods,
      defaultOfflineMaxHours,
      locationConsentRequired,
      maxLocationRetentionDays,
      expiredAccess,
    ] = await Promise.all([
      this.settings.get('attendance.platform.enabled'),
      this.settings.get('attendance.platform.allowedMethods'),
      this.settings.get('attendance.platform.defaultOfflineMaxHours'),
      this.settings.get('attendance.platform.locationConsentRequired'),
      this.settings.get('attendance.platform.maxLocationRetentionDays'),
      this.settings.get('attendance.platform.expiredAccess'),
    ]);
    return {
      enabled,
      allowedMethods: Array.isArray(allowedMethods) ? allowedMethods : [],
      defaultOfflineMaxHours,
      locationConsentRequired,
      maxLocationRetentionDays,
      expiredAccess,
    };
  }

  /**
   * Authoritative server-side Attendance access gate: enforces platform switch, expired subscription policy,
   * base `attendance` module (or HRMS attendance sync), and an optional sub-feature key (e.g., `attendance_qr`).
   */
  async assertAttendanceAccess(
    workspaceId: string,
    mode: 'READ' | 'WRITE',
    featureKey?: string,
  ): Promise<void> {
    const [e, policy] = await Promise.all([
      this.forWorkspace(workspaceId),
      this.getAttendancePlatformPolicy(),
    ]);
    if (!e) return;
    if (e.isPersonal) {
      throw this.error(e, 'FEATURE_NOT_AVAILABLE', featureKey || 'attendance');
    }
    if (!policy.enabled) {
      throw this.error(e, 'FEATURE_NOT_AVAILABLE', featureKey || 'attendance');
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
    const [t, pr] = await Promise.all([
      this.prisma.taskAttachment.aggregate({
        where: { workspaceId, deletedAt: null },
        _sum: { sizeBytes: true },
      }),
      this.prisma.projectAttachment.aggregate({
        where: { workspaceId, deletedAt: null },
        _sum: { sizeBytes: true },
      }),
    ]);
    return (t._sum.sizeBytes || 0) + (pr._sum.sizeBytes || 0);
  }

  async remaining(workspaceId: string, key: string): Promise<{ limit: number | null; used: number }> {
    const e = await this.forWorkspace(workspaceId);
    const limit = e ? (e.limits[key] ?? null) : null;
    return { limit, used: limit === null ? 0 : await this.currentUsage(workspaceId, key) };
  }

  /** Refuses new usage above the plan. Existing records are never touched. */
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
      message: `${def?.name || 'Plan'} limit reached: ${r.used} of ${r.limit} ${def?.unit || ''} used on the ${e?.planName} plan. Nothing was removed. Upgrade or free up space to add more.`,
      workspaceId,
      feature: key,
      limit: r.limit,
      used: r.used,
      upgradeRequired: true,
    });
  }

  async assertStorage(workspaceId: string, bytes: number): Promise<void> {
    await this.assertCapacity(workspaceId, 'storage_mb', Math.max(0, bytes) / 1_048_576);
  }
}
