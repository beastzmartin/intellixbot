import { Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  AutomationCapabilityRegistry,
  CapabilityDescriptor,
} from '../../automations/foundation/capability-registry';
import { NotificationDeliveryService } from '../../notifications/services/notification-delivery.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AttendanceReconciliationService } from '../../hr/services/attendance-reconciliation.service';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import { HrmsSchedulingService } from './hrms-scheduling.service';

export interface HrmsSweepDomainSummary {
  probationReminders: number;
  documentExpiryAlerts: number;
  certificationExpiryAlerts: number;
  celebrationMilestones: number;
  overdueApprovals: number;
  onboardingOverdueReminders: number;
  assetReturnReminders: number;
  performanceDeadlines: number;
  recurringTrainingReminders: number;
  policyAcknowledgmentsPending: number;
  missingPunchAlerts: number;
  scheduledPublicationsReleased: number;
  expiredSwapRequestsClosed: number;
  upcomingShiftReminders: number;
}

export const HRMS_AUTOMATION_CAPABILITIES: readonly CapabilityDescriptor[] = [
  {
    kind: 'TRIGGER',
    key: 'hrms.probation_ending',
    version: 1,
    title: 'HRMS probation period ending soon',
    description: 'Fires when an employee probation end date enters the configured reminder window.',
    ownerModule: 'HRMS',
    inputs: [{ name: 'daysBefore', type: 'integer', label: 'Days before probation end' }],
    outputs: [
      { name: 'employeeId', type: 'uuid', label: 'Employee ID' },
      { name: 'employeeName', type: 'string', label: 'Employee Name' },
      { name: 'daysRemaining', type: 'integer', label: 'Days Remaining' },
    ],
    sourceEvents: ['hrms.probation.reminder'],
    requires: { permissions: [PermissionKey.HRMS_AUTOMATION_MANAGE], module: 'HRMS', features: ['hrms_automation'] },
    billing: { mode: 'NONE' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'hrms.document_expiring',
    version: 1,
    title: 'HRMS document or certification expiring',
    description: 'Fires when an employee document or certification nears its expiry date.',
    ownerModule: 'HRMS',
    inputs: [{ name: 'daysBefore', type: 'integer', label: 'Reminder lead days' }],
    outputs: [
      { name: 'employeeId', type: 'uuid', label: 'Employee ID' },
      { name: 'documentTitle', type: 'string', label: 'Document Title' },
      { name: 'expiryDate', type: 'datetime', label: 'Expiry Date' },
    ],
    sourceEvents: ['hrms.document.expiring'],
    requires: { permissions: [PermissionKey.HRMS_AUTOMATION_MANAGE], module: 'HRMS', features: ['hrms_automation'] },
    billing: { mode: 'NONE' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'hrms.celebration_milestone',
    version: 1,
    title: 'HRMS birthday or work anniversary milestone',
    description: 'Fires on employee birthdays (without exposing birth year) or work anniversaries.',
    ownerModule: 'HRMS',
    inputs: [
      {
        name: 'milestoneType',
        type: 'enum',
        label: 'Milestone Type',
        enum: ['BIRTHDAY', 'WORK_ANNIVERSARY'],
      },
    ],
    outputs: [
      { name: 'employeeId', type: 'uuid', label: 'Employee ID' },
      { name: 'employeeName', type: 'string', label: 'Employee Name' },
      { name: 'milestoneLabel', type: 'string', label: 'Milestone Label' },
    ],
    sourceEvents: ['hrms.celebration.milestone'],
    requires: { permissions: [PermissionKey.HRMS_AUTOMATION_MANAGE], module: 'HRMS', features: ['hrms_automation'] },
    billing: { mode: 'NONE' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'hrms.onboarding_overdue',
    version: 1,
    title: 'HRMS onboarding task overdue',
    description: 'Fires when an onboarding checklist item passes its due date without completion.',
    ownerModule: 'HRMS',
    inputs: [],
    outputs: [
      { name: 'employeeId', type: 'uuid', label: 'Employee ID' },
      { name: 'taskTitle', type: 'string', label: 'Task Title' },
    ],
    sourceEvents: ['hrms.onboarding.overdue_reminder'],
    requires: { permissions: [PermissionKey.HRMS_AUTOMATION_MANAGE], module: 'HRMS', features: ['hrms_automation'] },
    billing: { mode: 'NONE' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'hrms.performance_deadline',
    version: 1,
    title: 'HRMS performance review deadline approaching',
    description: 'Fires when an active performance review self or manager assessment approaches its deadline.',
    ownerModule: 'HRMS',
    inputs: [],
    outputs: [
      { name: 'reviewId', type: 'uuid', label: 'Review ID' },
      { name: 'cycleName', type: 'string', label: 'Cycle Name' },
    ],
    sourceEvents: ['hrms.performance.deadline_reminder'],
    requires: { permissions: [PermissionKey.HRMS_AUTOMATION_MANAGE], module: 'HRMS', features: ['hrms_automation'] },
    billing: { mode: 'NONE' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'ACTION',
    key: 'hrms.notify_hr_milestone',
    version: 1,
    title: 'Send permission-safe HRMS milestone notification',
    description: 'Dispatches a deduplicated, permission-safe HR notification through the centralized Notification Engine.',
    ownerModule: 'HRMS',
    inputs: [
      { name: 'eventKey', type: 'string', label: 'Event Key', required: true },
      { name: 'title', type: 'string', label: 'Notification Title', allowVariables: true },
    ],
    outputs: [{ name: 'dispatched', type: 'boolean', label: 'Dispatched' }],
    requires: { permissions: [PermissionKey.HRMS_AUTOMATION_MANAGE], module: 'HRMS', features: ['hrms_automation'] },
    billing: { mode: 'NONE' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'hrms.roster_published',
    version: 1,
    title: 'HRMS roster schedule published',
    description: 'Fires when a drafted or scheduled roster version is published to affected employees.',
    ownerModule: 'HRMS',
    inputs: [],
    outputs: [
      { name: 'publicationId', type: 'uuid', label: 'Publication ID' },
      { name: 'version', type: 'integer', label: 'Version' },
    ],
    sourceEvents: ['hrms.roster.published'],
    requires: { permissions: [PermissionKey.HRMS_AUTOMATION_MANAGE], module: 'HRMS', features: ['hrms_automation'] },
    billing: { mode: 'NONE' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'hrms.staffing_below_requirement',
    version: 1,
    title: 'HRMS staffing coverage below minimum threshold',
    description: 'Fires when scheduled available employees fall below the configured minimum staffing threshold.',
    ownerModule: 'HRMS',
    inputs: [],
    outputs: [
      { name: 'shiftName', type: 'string', label: 'Shift Name' },
      { name: 'shortageCount', type: 'integer', label: 'Shortage Count' },
    ],
    sourceEvents: ['hrms.staffing.below_requirement'],
    requires: { permissions: [PermissionKey.HRMS_AUTOMATION_MANAGE], module: 'HRMS', features: ['hrms_automation'] },
    billing: { mode: 'NONE' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'hrms.leave_lifecycle',
    version: 1,
    title: 'HRMS leave submitted or decided',
    description: 'Fires when an employee submits a leave request or a manager/HR approves, rejects, or cancels it.',
    ownerModule: 'HRMS',
    inputs: [],
    outputs: [
      { name: 'employeeId', type: 'uuid', label: 'Employee ID' },
      { name: 'leaveType', type: 'string', label: 'Leave Type' },
      { name: 'days', type: 'number', label: 'Leave Days' },
      { name: 'status', type: 'string', label: 'Status' },
    ],
    sourceEvents: ['hrms.leave.submitted', 'hrms.leave.decided'],
    requires: { permissions: [PermissionKey.HRMS_AUTOMATION_MANAGE], module: 'HRMS', features: ['hrms_automation'] },
    billing: { mode: 'NONE' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'hrms.leave_conflict_detected',
    version: 1,
    title: 'HRMS leave and attendance conflict detected',
    description: 'Fires when a submitted leave request overlaps existing attendance punches, locked periods, or workforce requests.',
    ownerModule: 'HRMS',
    inputs: [],
    outputs: [
      { name: 'employeeId', type: 'uuid', label: 'Employee ID' },
      { name: 'conflictCount', type: 'integer', label: 'Conflict Count' },
      { name: 'payrollPeriodLocked', type: 'boolean', label: 'Locked Period Overlap' },
    ],
    sourceEvents: ['hrms.leave.conflict_detected'],
    requires: { permissions: [PermissionKey.HRMS_AUTOMATION_MANAGE], module: 'HRMS', features: ['hrms_automation'] },
    billing: { mode: 'NONE' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'hrms.compoff_lifecycle',
    version: 1,
    title: 'HRMS Comp-Off credited or expiring',
    description: 'Fires when compensatory off credits are awarded or FIFO comp-off expiry sweep identifies expiring lots.',
    ownerModule: 'HRMS',
    inputs: [],
    outputs: [
      { name: 'employeeId', type: 'uuid', label: 'Employee ID' },
      { name: 'days', type: 'number', label: 'Comp-Off Days' },
      { name: 'expiresAt', type: 'datetime', label: 'Expiry Date' },
    ],
    sourceEvents: ['hrms.compoff.credited', 'hrms.compoff.expiring'],
    requires: { permissions: [PermissionKey.HRMS_AUTOMATION_MANAGE], module: 'HRMS', features: ['hrms_automation'] },
    billing: { mode: 'NONE' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'hrms.attendance_period_integration',
    version: 1,
    title: 'HRMS attendance period readiness or lock state changed',
    description: 'Fires when a monthly closing period becomes ready, is blocked on readiness checks, or is locked for payroll.',
    ownerModule: 'HRMS',
    inputs: [],
    outputs: [
      { name: 'periodKey', type: 'string', label: 'Period (YYYY-MM)' },
      { name: 'readinessScore', type: 'integer', label: 'Readiness Score' },
      { name: 'blockerCount', type: 'integer', label: 'Blocker Count' },
    ],
    sourceEvents: [
      'hrms.attendance_period.ready',
      'hrms.attendance_period.locked',
      'hrms.payroll.readiness_blocked',
    ],
    requires: { permissions: [PermissionKey.HRMS_AUTOMATION_MANAGE], module: 'HRMS', features: ['hrms_automation'] },
    billing: { mode: 'NONE' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'hrms.payroll_lifecycle',
    version: 1,
    title: 'HRMS payroll run finalized or retro adjustment event',
    description: 'Fires when a payroll run is finalized or a post-lock retro payroll adjustment is created or decided.',
    ownerModule: 'HRMS',
    inputs: [],
    outputs: [
      { name: 'periodKey', type: 'string', label: 'Period (YYYY-MM)' },
      { name: 'runNumber', type: 'string', label: 'Run Number' },
      { name: 'employeeId', type: 'uuid', label: 'Employee ID' },
    ],
    sourceEvents: [
      'hrms.payroll.retro_created',
      'hrms.payroll.retro_decided',
      'hrms.payroll.finalized',
    ],
    requires: { permissions: [PermissionKey.HRMS_AUTOMATION_MANAGE], module: 'HRMS', features: ['hrms_automation'] },
    billing: { mode: 'NONE' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
];

@Injectable()
export class HrmsAutomationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(HrmsAutomationService.name);
  private timer: NodeJS.Timeout | null = null;
  private isSweeping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    @Optional() private readonly notifications?: NotificationEngineService,
    @Optional() private readonly delivery?: NotificationDeliveryService,
    @Optional() private readonly capabilityRegistry?: AutomationCapabilityRegistry,
    @Optional() private readonly attendanceReconciliation?: AttendanceReconciliationService,
    @Optional() private readonly scheduling?: HrmsSchedulingService,
  ) {}

  onModuleInit(): void {
    // 1. Register HRMS capabilities with Automation Studio registry (idempotent guard)
    if (this.capabilityRegistry) {
      for (const cap of HRMS_AUTOMATION_CAPABILITIES) {
        try {
          this.capabilityRegistry.register(cap);
        } catch (err: any) {
          if (!String(err?.message || '').includes('already registered')) {
            this.logger.warn(`Could not register capability ${cap.key}: ${err?.message}`);
          }
        }
      }
    }

    // 2. Start periodic DB-leased sweep in production/dev (skip under Jest/test workers)
    if (process.env.NODE_ENV === 'test' || process.env.JEST_WORKER_ID) {
      return;
    }

    this.timer = setInterval(() => {
      void this.sweepSubscribedWorkspaces();
    }, 15 * 60 * 1000);
    if (typeof this.timer.unref === 'function') {
      this.timer.unref();
    }
  }

  onModuleDestroy(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  /**
   * Periodic sweep across active organizational workspaces with HRMS settings.
   * Uses a DB-level cooldown check (hrmsAutomationRunLog within the last 14 minutes)
   * so horizontally scaled backend instances never double-sweep a workspace.
   */
  async sweepSubscribedWorkspaces(): Promise<{ workspacesSwept: number }> {
    if (this.isSweeping) return { workspacesSwept: 0 };
    this.isSweeping = true;
    let workspacesSwept = 0;

    try {
      const settingsList = await this.prisma.hrmsWorkspaceSettings.findMany({
        select: { workspaceId: true },
        take: 100,
      });

      const cooldownCutoff = new Date(Date.now() - 14 * 60 * 1000);
      for (const s of settingsList) {
        try {
          const recent = await this.prisma.hrmsAutomationRunLog.findFirst({
            where: {
              workspaceId: s.workspaceId,
              triggerMode: 'SCHEDULED',
              createdAt: { gte: cooldownCutoff },
            },
            select: { id: true },
          });
          if (recent) continue;

          const sub = await this.access.getSubscriptionState(s.workspaceId);
          if (!sub.available || sub.access !== 'FULL' || sub.isPersonal || !sub.features.automation) continue;

          await this.runWorkspaceSweepInternal(s.workspaceId, 'SCHEDULED', null);
          workspacesSwept += 1;
        } catch (err: any) {
          this.logger.warn(`HRMS scheduled sweep failed for workspace ${s.workspaceId}: ${err?.message}`);
        }
      }
    } finally {
      this.isSweeping = false;
    }

    return { workspacesSwept };
  }

  async runManualSweep(actorId: string, workspaceId: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_AUTOMATION_MANAGE, {
      write: true,
      feature: 'hrms_automation',
    });

    const result = await this.runWorkspaceSweepInternal(workspaceId, 'MANUAL', actorId);
    await this.audit.log({
      workspaceId,
      actorId,
      category: 'AUTOMATION',
      action: 'HRMS_AUTOMATION_SWEEP_TRIGGERED',
      resourceType: 'HrmsAutomationRunLog',
      resourceId: result.runLog.id,
      summary: 'Manual HRMS automation sweep triggered',
      metadata: {
        eventsEvaluated: result.runLog.eventsEvaluated,
        notificationsDispatched: result.runLog.notificationsDispatched,
        deduplicatedSkips: result.runLog.deduplicatedSkips,
      },
    });
    return result;
  }

  async getAutomationOverview(actorId: string, workspaceId: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_SETTINGS_MANAGE, {
      feature: 'hrms_automation',
    });

    const [settings, recentRuns, recentDeliveries, failedDeliveriesCount] = await Promise.all([
      this.prisma.hrmsWorkspaceSettings.findUnique({ where: { workspaceId } }),
      this.prisma.hrmsAutomationRunLog.findMany({
        where: { workspaceId },
        orderBy: { createdAt: 'desc' },
        take: 20,
      }),
      this.prisma.notificationDelivery
        .findMany({
          where: {
            workspaceId,
            eventKey: { startsWith: 'hrms.' },
          },
          orderBy: { createdAt: 'desc' },
          take: 30,
          select: {
            id: true,
            eventKey: true,
            channel: true,
            status: true,
            recipientMasked: true,
            subject: true,
            retryCount: true,
            maxRetries: true,
            errorCategory: true,
            errorMessage: true,
            sentAt: true,
            failedAt: true,
            createdAt: true,
          },
        })
        .catch(() => []),
      this.prisma.notificationDelivery
        .count({
          where: {
            workspaceId,
            eventKey: { startsWith: 'hrms.' },
            status: 'FAILED',
          },
        })
        .catch(() => 0),
    ]);

    return {
      notificationPreferences: (settings?.notificationPreferences as Record<string, any>) || {
        probationReminders: true,
        documentExpiryAlerts: true,
        birthdayWishes: true,
        workAnniversaries: true,
        overdueApprovals: true,
        onboardingOverdue: true,
        assetReturnReminders: true,
        performanceDeadlines: true,
        recurringTrainingReminders: true,
        policyAcknowledgmentReminders: true,
      },
      registeredCapabilities: HRMS_AUTOMATION_CAPABILITIES.map((c) => ({
        key: c.key,
        version: c.version,
        kind: c.kind,
        title: c.title,
        description: c.description,
      })),
      recentRuns,
      recentDeliveries,
      failedDeliveriesCount,
    };
  }

  async retryFailedDelivery(actorId: string, workspaceId: string, deliveryId: string, reason?: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_AUTOMATION_MANAGE, {
      write: true,
      feature: 'hrms_automation',
    });

    if (!this.delivery) {
      return { retried: false, message: 'NotificationDeliveryService is not wired in this runtime.' };
    }

    const updated = await this.delivery.retryDelivery(
      deliveryId,
      { userId: actorId, workspaceId },
      reason || 'Retried from HRMS Administration',
    );

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'AUTOMATION',
      action: 'HRMS_NOTIFICATION_DELIVERY_RETRIED',
      resourceType: 'NotificationDelivery',
      resourceId: deliveryId,
      summary: 'Manual retry of failed HRMS notification delivery',
      metadata: { reason: reason || 'Retried from HRMS Administration' },
    });

    return { retried: true, delivery: updated };
  }

  /**
   * Core sweep logic across all 7 HRMS reminder domains with deterministic `occurrenceKey`
   * deduplication and permission-safe variables (never leaks salary, bank, PAN, Aadhaar,
   * confidential grievances, or birth years).
   */
  async runWorkspaceSweepInternal(
    workspaceId: string,
    triggerMode: 'SCHEDULED' | 'MANUAL',
    triggeredById: string | null,
  ) {
    const startedAt = Date.now();
    const now = new Date();
    const dayTag = now.toISOString().slice(0, 10);
    const currentMonth = now.getUTCMonth() + 1;
    const currentDay = now.getUTCDate();
    const currentYear = now.getUTCFullYear();

    const settings = await this.prisma.hrmsWorkspaceSettings.findUnique({ where: { workspaceId } });
    const prefs = ((settings?.notificationPreferences as Record<string, any>) || {}) as Record<string, boolean>;
    const enabled = (key: string) => prefs[key] !== false;

    const hrAdmins = await this.findHrAdminUserIds(workspaceId);
    const summary: HrmsSweepDomainSummary = {
      probationReminders: 0,
      documentExpiryAlerts: 0,
      certificationExpiryAlerts: 0,
      celebrationMilestones: 0,
      overdueApprovals: 0,
      onboardingOverdueReminders: 0,
      assetReturnReminders: 0,
      performanceDeadlines: 0,
      recurringTrainingReminders: 0,
      policyAcknowledgmentsPending: 0,
      missingPunchAlerts: 0,
      scheduledPublicationsReleased: 0,
      expiredSwapRequestsClosed: 0,
      upcomingShiftReminders: 0,
    };

    let eventsEvaluated = 0;
    let notificationsDispatched = 0;
    let deduplicatedSkips = 0;
    let errorsCount = 0;

    const emitSafe = async (input: {
      eventKey: string;
      resourceType: string;
      resourceId: string;
      occurrenceKey: string;
      recipientUserIds: string[];
      variables: Record<string, string | number | boolean>;
      priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'URGENT';
    }): Promise<boolean> => {
      eventsEvaluated += 1;
      const recipients = Array.from(new Set(input.recipientUserIds.filter(Boolean)));
      if (!recipients.length) return false;

      // Deterministic occurrenceKey check in existing notifications/deliveries for idempotency
      const existingDelivery = await this.prisma.notificationDelivery
        .findFirst({
          where: {
            workspaceId,
            eventKey: input.eventKey,
            idempotencyKey: { contains: input.occurrenceKey },
          },
          select: { id: true },
        })
        .catch(() => null);

      if (existingDelivery) {
        deduplicatedSkips += 1;
        return false;
      }

      if (!this.notifications) {
        return false;
      }

      try {
        await this.notifications.dispatch({
          eventKey: input.eventKey,
          workspaceId,
          actorId: triggeredById,
          resourceType: input.resourceType,
          resourceId: input.resourceId,
          occurrenceKey: input.occurrenceKey,
          priority: input.priority || 'MEDIUM',
          recipientUserIds: recipients,
          variables: input.variables,
          suppressSelf: false,
        });
        notificationsDispatched += 1;
        return true;
      } catch (err: any) {
        errorsCount += 1;
        this.logger.warn(`Failed dispatching ${input.eventKey} (${input.occurrenceKey}): ${err?.message}`);
        return false;
      }
    };

    // Domain 1: Probation ending reminders (within next 14 days)
    if (enabled('probationReminders')) {
      const in14Days = new Date(now.getTime() + 14 * 86_400_000);
      const probationEmps = await this.prisma.employee.findMany({
        where: {
          workspaceId,
          deletedAt: null,
          status: 'PROBATION',
          probationEndDate: { gte: now, lte: in14Days },
        },
        select: {
          id: true,
          fullName: true,
          employeeCode: true,
          probationEndDate: true,
          primaryManagerEmployee: { select: { userId: true } },
        },
        take: 50,
      });

      for (const emp of probationEmps) {
        const daysRemaining = Math.max(
          0,
          Math.ceil(((emp.probationEndDate?.getTime() || now.getTime()) - now.getTime()) / 86_400_000),
        );
        const recipients = [...hrAdmins, ...(emp.primaryManagerEmployee?.userId ? [emp.primaryManagerEmployee.userId] : [])];
        const sent = await emitSafe({
          eventKey: 'hrms.probation.reminder',
          resourceType: 'HRMS_EMPLOYEE',
          resourceId: emp.id,
          occurrenceKey: `hrms:probation:${emp.id}:${dayTag}`,
          recipientUserIds: recipients,
          priority: daysRemaining <= 3 ? 'HIGH' : 'MEDIUM',
          variables: {
            employeeName: emp.fullName,
            employeeCode: emp.employeeCode,
            daysRemaining,
            probationEndDate: emp.probationEndDate ? emp.probationEndDate.toISOString().slice(0, 10) : dayTag,
          },
        });
        if (sent) summary.probationReminders += 1;
      }
    }

    // Domain 2: Document & Certification expiry alerts
    if (enabled('documentExpiryAlerts')) {
      const in30Days = new Date(now.getTime() + 30 * 86_400_000);
      const [expDocs, expCerts] = await Promise.all([
        this.prisma.hrmsEmployeeDocument.findMany({
          where: {
            workspaceId,
            deletedAt: null,
            expiryDate: { gte: now, lte: in30Days },
          },
          include: { employee: { select: { id: true, fullName: true, userId: true } } },
          take: 50,
        }),
        this.prisma.hrmsEmployeeCertification.findMany({
          where: {
            workspaceId,
            status: { in: ['ACTIVE', 'EXPIRING_SOON'] },
            expiryDate: { gte: now, lte: in30Days },
          },
          include: { employee: { select: { id: true, fullName: true, userId: true } } },
          take: 50,
        }),
      ]);

      for (const doc of expDocs) {
        const daysRemaining = Math.max(
          0,
          Math.ceil(((doc.expiryDate?.getTime() || now.getTime()) - now.getTime()) / 86_400_000),
        );
        if (daysRemaining > (doc.reminderDaysBefore || 30)) continue;
        const recipients = [
          ...hrAdmins,
          ...(!doc.isConfidential && doc.employee?.userId ? [doc.employee.userId] : []),
        ];
        const sent = await emitSafe({
          eventKey: 'hrms.document.expiring',
          resourceType: 'HRMS_DOCUMENT',
          resourceId: doc.id,
          occurrenceKey: `hrms:doc_expiry:${doc.id}:${dayTag}`,
          recipientUserIds: recipients,
          priority: daysRemaining <= 7 ? 'HIGH' : 'MEDIUM',
          variables: {
            documentTitle: doc.title,
            category: doc.category,
            employeeName: doc.employee?.fullName || 'Employee',
            expiryDate: doc.expiryDate ? doc.expiryDate.toISOString().slice(0, 10) : dayTag,
            daysRemaining,
          },
        });
        if (sent) summary.documentExpiryAlerts += 1;
      }

      for (const cert of expCerts) {
        const daysRemaining = Math.max(
          0,
          Math.ceil(((cert.expiryDate?.getTime() || now.getTime()) - now.getTime()) / 86_400_000),
        );
        if (daysRemaining > (cert.renewalReminderDays || 30)) continue;
        const recipients = [...hrAdmins, ...(cert.employee?.userId ? [cert.employee.userId] : [])];
        const sent = await emitSafe({
          eventKey: 'hrms.document.expiring',
          resourceType: 'HRMS_CERTIFICATION',
          resourceId: cert.id,
          occurrenceKey: `hrms:cert_expiry:${cert.id}:${dayTag}`,
          recipientUserIds: recipients,
          variables: {
            documentTitle: cert.name,
            category: 'CERTIFICATION',
            employeeName: cert.employee?.fullName || 'Employee',
            expiryDate: cert.expiryDate ? cert.expiryDate.toISOString().slice(0, 10) : dayTag,
            daysRemaining,
          },
        });
        if (sent) summary.certificationExpiryAlerts += 1;
      }
    }

    // Domain 3: Birthdays (NO birth year exposed) & Work Anniversaries
    if (enabled('birthdayWishes') || enabled('workAnniversaries')) {
      const activeEmps = await this.prisma.employee.findMany({
        where: { workspaceId, deletedAt: null, status: { in: ['ACTIVE', 'PROBATION'] } },
        select: {
          id: true,
          fullName: true,
          userId: true,
          joiningDate: true,
          personalInfo: true,
          primaryManagerEmployee: { select: { userId: true } },
        },
        take: 250,
      });

      for (const emp of activeEmps) {
        const recipients = [
          ...(emp.userId ? [emp.userId] : []),
          ...(emp.primaryManagerEmployee?.userId ? [emp.primaryManagerEmployee.userId] : []),
          ...hrAdmins,
        ];

        // Birthday check (month/day only — never include birth year or age!)
        if (enabled('birthdayWishes') && emp.personalInfo && typeof emp.personalInfo === 'object') {
          const dobRaw = (emp.personalInfo as Record<string, any>).dateOfBirth;
          if (typeof dobRaw === 'string' && /^\d{4}-\d{2}-\d{2}/.test(dobRaw)) {
            const m = Number(dobRaw.slice(5, 7));
            const d = Number(dobRaw.slice(8, 10));
            if (m === currentMonth && d === currentDay) {
              const sent = await emitSafe({
                eventKey: 'hrms.celebration.milestone',
                resourceType: 'HRMS_EMPLOYEE',
                resourceId: emp.id,
                occurrenceKey: `hrms:birthday:${emp.id}:${currentYear}`,
                recipientUserIds: recipients,
                priority: 'LOW',
                variables: {
                  employeeName: emp.fullName,
                  milestoneType: 'BIRTHDAY',
                  milestoneLabel: 'Birthday',
                },
              });
              if (sent) summary.celebrationMilestones += 1;
            }
          }
        }

        // Work anniversary check (at least 1 completed year)
        if (enabled('workAnniversaries') && emp.joiningDate) {
          const jm = emp.joiningDate.getUTCMonth() + 1;
          const jd = emp.joiningDate.getUTCDate();
          const years = currentYear - emp.joiningDate.getUTCFullYear();
          if (years >= 1 && jm === currentMonth && jd === currentDay) {
            const sent = await emitSafe({
              eventKey: 'hrms.celebration.milestone',
              resourceType: 'HRMS_EMPLOYEE',
              resourceId: emp.id,
              occurrenceKey: `hrms:anniversary:${emp.id}:${currentYear}`,
              recipientUserIds: recipients,
              priority: 'LOW',
              variables: {
                employeeName: emp.fullName,
                milestoneType: 'WORK_ANNIVERSARY',
                milestoneLabel: `${years}-year work anniversary`,
                yearsCompleted: years,
              },
            });
            if (sent) summary.celebrationMilestones += 1;
          }
        }
      }
    }

    // Domain 4: Overdue HRMS approval requests
    if (enabled('overdueApprovals')) {
      const overdueApprovals = await this.prisma.approvalRequest.findMany({
        where: {
          workspaceId,
          module: 'HRMS',
          status: { in: ['PENDING', 'IN_REVIEW'] },
          dueAt: { lt: now },
        },
        select: { id: true, title: true, entityType: true, delegatedToUserId: true, requestedById: true },
        take: 40,
      });

      for (const req of overdueApprovals) {
        const recipients = [...hrAdmins, ...(req.delegatedToUserId ? [req.delegatedToUserId] : [])];
        const sent = await emitSafe({
          eventKey: 'hrms.onboarding.overdue_reminder',
          resourceType: 'APPROVAL_REQUEST',
          resourceId: req.id,
          occurrenceKey: `hrms:overdue_approval:${req.id}:${dayTag}`,
          recipientUserIds: recipients,
          priority: 'HIGH',
          variables: {
            taskTitle: req.title || `Overdue ${req.entityType} approval`,
            itemKind: 'APPROVAL',
          },
        });
        if (sent) summary.overdueApprovals += 1;
      }
    }

    // Domain 5: Overdue onboarding tasks & pending asset returns
    if (enabled('onboardingOverdue')) {
      const overdueTasks = await this.prisma.hrmsOnboardingTask.findMany({
        where: {
          workspaceId,
          status: { in: ['PENDING', 'IN_PROGRESS'] },
          dueDate: { lt: now },
        },
        include: { employee: { select: { fullName: true, userId: true } } },
        take: 50,
      });

      for (const task of overdueTasks) {
        const recipients = [
          ...(task.assignedToUserId ? [task.assignedToUserId] : []),
          ...(task.assigneeRole === 'EMPLOYEE' && task.employee?.userId ? [task.employee.userId] : []),
          ...hrAdmins,
        ];
        const sent = await emitSafe({
          eventKey: 'hrms.onboarding.overdue_reminder',
          resourceType: 'HRMS_ONBOARDING_TASK',
          resourceId: task.id,
          occurrenceKey: `hrms:onboarding_overdue:${task.id}:${dayTag}`,
          recipientUserIds: recipients,
          variables: {
            employeeName: task.employee?.fullName || 'New hire',
            taskTitle: task.title,
            dueDate: task.dueDate ? task.dueDate.toISOString().slice(0, 10) : dayTag,
          },
        });
        if (sent) summary.onboardingOverdueReminders += 1;
      }
    }

    if (enabled('assetReturnReminders')) {
      const overdueAssets = await this.prisma.hrmsAssetAssignment.findMany({
        where: {
          workspaceId,
          returnedAt: null,
          expectedReturnDate: { lt: now },
        },
        include: {
          asset: { select: { assetTag: true, name: true } },
          employee: { select: { fullName: true, userId: true } },
        },
        take: 40,
      });

      for (const a of overdueAssets) {
        const recipients = [...hrAdmins, ...(a.employee?.userId ? [a.employee.userId] : [])];
        const sent = await emitSafe({
          eventKey: 'hrms.asset.return_reminder',
          resourceType: 'HRMS_ASSET_ASSIGNMENT',
          resourceId: a.id,
          occurrenceKey: `hrms:asset_return:${a.id}:${dayTag}`,
          recipientUserIds: recipients,
          priority: 'HIGH',
          variables: {
            assetTag: a.asset?.assetTag || 'ASSET',
            assetName: a.asset?.name || 'Assigned asset',
            employeeName: a.employee?.fullName || 'Employee',
            expectedReturnDate: a.expectedReturnDate ? a.expectedReturnDate.toISOString().slice(0, 10) : dayTag,
          },
        });
        if (sent) summary.assetReturnReminders += 1;
      }
    }

    // Domain 6: Performance review deadlines & recurring/overdue mandatory trainings
    if (enabled('performanceDeadlines')) {
      const in7Days = new Date(now.getTime() + 7 * 86_400_000);
      const pendingReviews = await this.prisma.hrmsPerformanceReview.findMany({
        where: {
          workspaceId,
          status: { in: ['PENDING_SELF', 'PENDING_MANAGER'] },
          cycle: { status: 'ACTIVE' },
        },
        include: {
          cycle: { select: { name: true, selfReviewDueDate: true, managerReviewDueDate: true } },
          employee: { select: { fullName: true, userId: true } },
          reviewer: { select: { userId: true } },
        },
        take: 50,
      });

      for (const rev of pendingReviews) {
        const dueDate =
          rev.status === 'PENDING_SELF' ? rev.cycle.selfReviewDueDate : rev.cycle.managerReviewDueDate;
        if (!dueDate || dueDate > in7Days) continue;
        const recipientIds =
          rev.status === 'PENDING_SELF'
            ? rev.employee?.userId
              ? [rev.employee.userId]
              : []
            : rev.reviewer?.userId
              ? [rev.reviewer.userId]
              : hrAdmins;
        const sent = await emitSafe({
          eventKey: 'hrms.performance.deadline_reminder',
          resourceType: 'HRMS_PERFORMANCE_REVIEW',
          resourceId: rev.id,
          occurrenceKey: `hrms:perf_deadline:${rev.id}:${rev.status}:${dayTag}`,
          recipientUserIds: recipientIds,
          variables: {
            cycleName: rev.cycle.name,
            employeeName: rev.employee?.fullName || 'Employee',
            stage: rev.status === 'PENDING_SELF' ? 'Self-Assessment' : 'Manager Review',
            dueDate: dueDate.toISOString().slice(0, 10),
          },
        });
        if (sent) summary.performanceDeadlines += 1;
      }
    }

    if (enabled('recurringTrainingReminders')) {
      const in7Days = new Date(now.getTime() + 7 * 86_400_000);
      const dueTrainings = await this.prisma.hrmsTrainingEnrollment.findMany({
        where: {
          workspaceId,
          isMandatory: true,
          status: { in: ['ASSIGNED', 'IN_PROGRESS', 'OVERDUE'] },
          dueDate: { lte: in7Days },
        },
        include: {
          program: { select: { title: true, code: true } },
          employee: { select: { fullName: true, userId: true } },
        },
        take: 50,
      });

      for (const enr of dueTrainings) {
        const recipients = [...(enr.employee?.userId ? [enr.employee.userId] : []), ...hrAdmins];
        const sent = await emitSafe({
          eventKey: 'hrms.learning.recurring_due',
          resourceType: 'HRMS_TRAINING_ENROLLMENT',
          resourceId: enr.id,
          occurrenceKey: `hrms:training_due:${enr.id}:${dayTag}`,
          recipientUserIds: recipients,
          variables: {
            programTitle: enr.program?.title || 'Mandatory Training',
            employeeName: enr.employee?.fullName || 'Employee',
            dueDate: enr.dueDate ? enr.dueDate.toISOString().slice(0, 10) : dayTag,
          },
        });
        if (sent) summary.recurringTrainingReminders += 1;
      }
    }

    // Domain 7: Pending mandatory policy acknowledgments
    if (enabled('policyAcknowledgmentReminders')) {
      const activePolicies = await this.prisma.hrmsWorkforcePolicy.findMany({
        where: { workspaceId, status: 'ACTIVE', requiresAcknowledgment: true },
        select: { id: true, title: true, version: true },
        take: 10,
      });

      if (activePolicies.length > 0) {
        const [activeEmps, acks] = await Promise.all([
          this.prisma.employee.findMany({
            where: { workspaceId, deletedAt: null, status: { in: ['ACTIVE', 'PROBATION'] }, userId: { not: null } },
            select: { id: true, userId: true, fullName: true },
            take: 100,
          }),
          this.prisma.hrmsPolicyAcknowledgment.findMany({
            where: { workspaceId, policyId: { in: activePolicies.map((p) => p.id) } },
            select: { policyId: true, policyVersion: true, employeeId: true },
          }),
        ]);
        const ackSet = new Set(acks.map((a) => `${a.policyId}:${a.policyVersion}:${a.employeeId}`));

        for (const policy of activePolicies) {
          for (const emp of activeEmps) {
            if (!emp.userId || ackSet.has(`${policy.id}:${policy.version}:${emp.id}`)) continue;
            const sent = await emitSafe({
              eventKey: 'hrms.onboarding.overdue_reminder',
              resourceType: 'HRMS_POLICY',
              resourceId: policy.id,
              occurrenceKey: `hrms:policy_ack:${policy.id}:v${policy.version}:${emp.id}:${dayTag}`,
              recipientUserIds: [emp.userId],
              priority: 'LOW',
              variables: {
                employeeName: emp.fullName,
                taskTitle: `Policy acknowledgment: ${policy.title}`,
              },
            });
            if (sent) summary.policyAcknowledgmentsPending += 1;
            if (summary.policyAcknowledgmentsPending >= 25) break;
          }
        }
      }
    }

    // Domain 8: Attendance missing-punch discrepancy sweep
    if (enabled('missingPunchAlerts') && this.attendanceReconciliation) {
      try {
        const sweepRes = await this.attendanceReconciliation.runMissingPunchSweep(workspaceId, 3, triggeredById);
        summary.missingPunchAlerts = sweepRes.flaggedMissingPunch;
      } catch (err: any) {
        errorsCount += 1;
        this.logger.warn(`Missing punch sweep failed for ${workspaceId}: ${err?.message}`);
      }
    }

    // Domain 9: Scheduling Lifecycle (release scheduled publications, close expired swaps/open shifts, remind tomorrow's shifts)
    try {
      if (this.scheduling) {
        const pubRes = await this.scheduling.processScheduledPublications(now);
        summary.scheduledPublicationsReleased = pubRes.publishedCount;
      }
      const [expSwapRes] = await Promise.all([
        (this.prisma.hrmsWorkforceRequest as any).updateMany({
          where: { workspaceId, status: 'PENDING', expiresAt: { lt: now } },
          data: { status: 'EXPIRED', reviewComment: 'Expired automatically after swap/claim window.' },
        }),
        (this.prisma as any).hrmsOpenShift
          ?.updateMany({
            where: { workspaceId, status: 'OPEN', expiresAt: { lt: now } },
            data: { status: 'EXPIRED' },
          })
          .catch(() => null),
      ]);
      summary.expiredSwapRequestsClosed = expSwapRes?.count ?? 0;

      if (enabled('upcomingShiftReminders')) {
        const tomorrow = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1, 0, 0, 0, 0));
        const tomorrowKey = tomorrow.toISOString().slice(0, 10);
        const upcomingEntries = await (this.prisma.hrmsShiftRosterEntry as any).findMany({
          where: {
            workspaceId,
            date: tomorrow,
            publishState: 'PUBLISHED',
            status: { in: ['SCHEDULED', 'MODIFIED', 'SWAPPED'] },
          },
          include: {
            employee: { select: { id: true, userId: true, fullName: true } },
            shift: { select: { id: true, name: true, startTime: true, endTime: true } },
          },
          take: 100,
        });
        for (const ent of upcomingEntries) {
          if (!ent.employee?.userId || !ent.shift) continue;
          const sent = await emitSafe({
            eventKey: 'hrms.shift.upcoming',
            resourceType: 'HRMS_SHIFT_ROSTER_ENTRY',
            resourceId: ent.id,
            occurrenceKey: `hrms:upcoming_shift:${ent.employeeId}:${tomorrowKey}:${ent.shift.id}`,
            recipientUserIds: [ent.employee.userId],
            priority: 'LOW',
            variables: {
              user_name: ent.employee.fullName,
              shift_name: `${ent.shift.name} (${ent.shift.startTime}–${ent.shift.endTime})`,
              date_range: tomorrowKey,
            },
          });
          if (sent) summary.upcomingShiftReminders += 1;
        }
      }
    } catch (err: any) {
      errorsCount += 1;
      this.logger.warn(`Scheduling sweep failed for ${workspaceId}: ${err?.message}`);
    }

    const durationMs = Date.now() - startedAt;
    const runLog = await this.prisma.hrmsAutomationRunLog.create({
      data: {
        workspaceId,
        triggerMode,
        triggeredById,
        eventsEvaluated,
        notificationsDispatched,
        deduplicatedSkips,
        errorsCount,
        summaryJson: summary as any,
        durationMs,
      },
    });

    return { runLog, summary };
  }

  private async findHrAdminUserIds(workspaceId: string): Promise<string[]> {
    const members = await this.prisma.workspaceMembership.findMany({
      where: {
        workspaceId,
        status: 'ACTIVE',
        OR: [
          { memberType: { in: ['OWNER', 'ADMIN'] } },
          { role: { key: { in: ['OWNER', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER'] } } },
        ],
      },
      select: { userId: true },
      take: 15,
    });
    return members.map((m: { userId: string }) => m.userId);
  }
}
