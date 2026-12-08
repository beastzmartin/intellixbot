import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import {
  AutomationCapabilityRegistry,
  CapabilityDescriptor,
} from '../../automations/foundation/capability-registry';
import { AutomationExecutorRegistry, StepContext, StepResult } from '../../automations/runtime/runtime.types';
import { OutboxService } from '../../events/services/outbox.service';
import { formatDateKeyInTz } from '../../hrms/domain/workforce-calculator';
import {
  NotificationChannelType,
  NotificationPriority,
  NotificationRecipientType,
} from '../../notifications/constants/notification.types';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { AttendanceChannelsService } from './attendance-channels.service';
import { AttendanceReconciliationService } from './attendance-reconciliation.service';
import { AttendancePoliciesService } from './attendance-policies.service';
import { AttendanceVerificationService } from './attendance-verification.service';
import { AttendanceOperationsService } from './attendance-operations.service';

export const ATTENDANCE_CENTRAL_WALLET_POLICY_REF = 'attendance.central_wallet.v1';

const ATTENDANCE_REQUIRES = {
  permissions: [PermissionKey.AUTOMATION_MANAGE, PermissionKey.ATTENDANCE_MANAGE],
  module: 'attendance',
  features: ['attendance_automation'],
} as const;

const COMMON_ATT_OUTPUTS = [
  { name: 'employeeId', type: 'uuid', label: 'Employee ID' },
  { name: 'employeeCode', type: 'string', label: 'Employee Code' },
  { name: 'employeeName', type: 'string', label: 'Employee Name' },
  { name: 'userId', type: 'uuid', label: 'User ID' },
  { name: 'departmentId', type: 'uuid', label: 'Department ID' },
  { name: 'dateKey', type: 'string', label: 'Date' },
] as const;

export const ATTENDANCE_AUTOMATION_CAPABILITIES: readonly CapabilityDescriptor[] = [
  {
    kind: 'TRIGGER',
    key: 'attendance.employee_checked_in',
    version: 1,
    title: 'Employee checked in',
    description: 'Fires immediately when an employee records an attendance check-in.',
    ownerModule: 'HR',
    inputs: [],
    outputs: [
      ...COMMON_ATT_OUTPUTS,
      { name: 'workMode', type: 'string', label: 'Work Mode' },
      { name: 'method', type: 'string', label: 'Punch Method' },
      { name: 'geofenceStatus', type: 'string', label: 'Geofence Status' },
      { name: 'lateMinutes', type: 'integer', label: 'Late Minutes' },
    ],
    sourceEvents: ['attendance.checked_in'],
    requires: ATTENDANCE_REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'attendance.employee_checked_out',
    version: 1,
    title: 'Employee checked out',
    description: 'Fires when an employee completes an attendance check-out.',
    ownerModule: 'HR',
    inputs: [],
    outputs: [
      ...COMMON_ATT_OUTPUTS,
      { name: 'workMinutes', type: 'integer', label: 'Work Minutes' },
      { name: 'overtimeMinutes', type: 'integer', label: 'Overtime Minutes' },
      { name: 'earlyLeaveMinutes', type: 'integer', label: 'Early Leave Minutes' },
      { name: 'method', type: 'string', label: 'Punch Method' },
    ],
    sourceEvents: ['attendance.checked_out'],
    requires: ATTENDANCE_REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'attendance.late_or_early',
    version: 1,
    title: 'Late arrival or early departure',
    description: 'Fires when a check-in is late past shift grace period or check-out occurs early.',
    ownerModule: 'HR',
    inputs: [],
    outputs: [
      ...COMMON_ATT_OUTPUTS,
      { name: 'lateMinutes', type: 'integer', label: 'Late Minutes' },
      { name: 'earlyLeaveMinutes', type: 'integer', label: 'Early Leave Minutes' },
      { name: 'workMode', type: 'string', label: 'Work Mode' },
    ],
    sourceEvents: ['attendance.late_arrival', 'attendance.early_departure'],
    requires: ATTENDANCE_REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'attendance.missing_checkout_or_absent',
    version: 1,
    title: 'Missing checkout or employee absent',
    description: 'Fires when a shift misses its check-out deadline or an employee is marked absent.',
    ownerModule: 'HR',
    inputs: [],
    outputs: [...COMMON_ATT_OUTPUTS],
    sourceEvents: ['attendance.missing_checkout', 'attendance.absent'],
    requires: ATTENDANCE_REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'attendance.geofence_violated',
    version: 1,
    title: 'Attendance geofence violation',
    description: 'Fires when an attendance punch lands outside the authorized office/site geofence.',
    ownerModule: 'HR',
    inputs: [],
    outputs: [
      ...COMMON_ATT_OUTPUTS,
      { name: 'geofenceStatus', type: 'string', label: 'Geofence Status' },
      { name: 'distanceMeters', type: 'integer', label: 'Distance (m)' },
      { name: 'phase', type: 'string', label: 'Phase' },
    ],
    sourceEvents: ['attendance.geofence_violation'],
    requires: ATTENDANCE_REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'attendance.overtime_threshold_reached',
    version: 1,
    title: 'Overtime threshold reached',
    description: 'Fires when recorded working time crosses the overtime eligibility threshold.',
    ownerModule: 'HR',
    inputs: [],
    outputs: [
      ...COMMON_ATT_OUTPUTS,
      { name: 'overtimeMinutes', type: 'integer', label: 'Overtime Minutes' },
      { name: 'workMinutes', type: 'integer', label: 'Work Minutes' },
    ],
    sourceEvents: ['attendance.overtime_threshold_reached'],
    requires: ATTENDANCE_REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'attendance.regularization_event',
    version: 1,
    title: 'Regularization requested or decided',
    description: 'Fires when an attendance regularization request is submitted, approved, or rejected.',
    ownerModule: 'HR',
    inputs: [],
    outputs: [
      ...COMMON_ATT_OUTPUTS,
      { name: 'requestId', type: 'uuid', label: 'Request ID' },
      { name: 'decision', type: 'string', label: 'Decision' },
      { name: 'reason', type: 'text', label: 'Reason' },
    ],
    sourceEvents: [
      'attendance.regularization.requested',
      'attendance.regularization.approved',
      'attendance.regularization.rejected',
    ],
    requires: ATTENDANCE_REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'attendance.shift_starting_soon',
    version: 1,
    title: 'Shift starting soon',
    description: 'Scheduled trigger firing before an employee shift start window.',
    ownerModule: 'HR',
    inputs: [{ name: 'leadMinutes', type: 'integer', label: 'Reminder lead minutes' }],
    outputs: [
      ...COMMON_ATT_OUTPUTS,
      { name: 'shiftName', type: 'string', label: 'Shift Name' },
      { name: 'shiftStart', type: 'string', label: 'Shift Start Time' },
    ],
    sourceEvents: ['attendance.shift_starting_soon'],
    requires: ATTENDANCE_REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'attendance.period_lifecycle',
    version: 1,
    title: 'Monthly attendance closing or period state change',
    description: 'Fires when monthly attendance period closing starts, locks, or reopens.',
    ownerModule: 'HR',
    inputs: [],
    outputs: [
      { name: 'periodKey', type: 'string', label: 'Period (YYYY-MM)' },
      { name: 'version', type: 'integer', label: 'Snapshot Version' },
      { name: 'reason', type: 'text', label: 'Reason' },
    ],
    sourceEvents: [
      'attendance.period.closing',
      'attendance.period.locked',
      'attendance.period.reopened',
    ],
    requires: ATTENDANCE_REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'attendance.repeated_exceptions',
    version: 1,
    title: 'Repeated attendance exceptions',
    description: 'Fires when an employee crosses the repeated late/absent/discrepancy threshold.',
    ownerModule: 'HR',
    inputs: [
      { name: 'thresholdCount', type: 'integer', label: 'Exception threshold' },
      { name: 'windowDays', type: 'integer', label: 'Rolling window days' },
    ],
    outputs: [
      ...COMMON_ATT_OUTPUTS,
      { name: 'exceptionCount', type: 'integer', label: 'Exception Count' },
    ],
    sourceEvents: ['attendance.repeated_exceptions'],
    requires: ATTENDANCE_REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'attendance.field_work_mode_changed',
    version: 1,
    title: 'Field or office work mode transitioned',
    description: 'Fires when a checked-in employee transitions between Office, Field, Travel, Waiting, or Remote mode.',
    ownerModule: 'HR',
    inputs: [],
    outputs: [
      ...COMMON_ATT_OUTPUTS,
      { name: 'previousWorkMode', type: 'string', label: 'Previous Work Mode' },
      { name: 'workMode', type: 'string', label: 'New Work Mode' },
      { name: 'sessionType', type: 'string', label: 'Session Type' },
      { name: 'locationName', type: 'string', label: 'Location Name' },
    ],
    sourceEvents: ['attendance.field_work_mode_changed'],
    requires: ATTENDANCE_REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'attendance.field_visit_checked_in',
    version: 1,
    title: 'Field client visit checked in',
    description: 'Fires when a field employee confirms arrival / check-in at a scheduled client or project visit.',
    ownerModule: 'HR',
    inputs: [],
    outputs: [
      ...COMMON_ATT_OUTPUTS,
      { name: 'visitId', type: 'uuid', label: 'Field Visit ID' },
      { name: 'clientId', type: 'uuid', label: 'Client ID' },
      { name: 'projectId', type: 'uuid', label: 'Project ID' },
      { name: 'taskId', type: 'uuid', label: 'Task ID' },
      { name: 'insideGeofence', type: 'boolean', label: 'Inside Geofence' },
    ],
    sourceEvents: ['attendance.field_visit.checked_in'],
    requires: ATTENDANCE_REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'attendance.field_visit_completed',
    version: 1,
    title: 'Field client visit completed',
    description: 'Fires when a field employee completes a scheduled client visit with recorded outcome.',
    ownerModule: 'HR',
    inputs: [],
    outputs: [
      ...COMMON_ATT_OUTPUTS,
      { name: 'visitId', type: 'uuid', label: 'Field Visit ID' },
      { name: 'outcome', type: 'string', label: 'Outcome' },
      { name: 'durationMinutes', type: 'integer', label: 'Visit Duration (m)' },
    ],
    sourceEvents: ['attendance.field_visit.completed'],
    requires: ATTENDANCE_REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'TRIGGER',
    key: 'attendance.temporary_location_requested',
    version: 1,
    title: 'Temporary field location authorization requested',
    description: 'Fires when an employee or supervisor requests an approval-gated temporary or project-site geofence.',
    ownerModule: 'HR',
    inputs: [],
    outputs: [
      ...COMMON_ATT_OUTPUTS,
      { name: 'authorizationId', type: 'uuid', label: 'Authorization ID' },
      { name: 'label', type: 'string', label: 'Site Label' },
    ],
    sourceEvents: ['attendance.temporary_location.requested'],
    requires: ATTENDANCE_REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'ACTION',
    key: 'attendance.action.send_notification',
    version: 1,
    title: 'Send attendance notification',
    description:
      'Dispatches a multi-channel attendance notification (In-App, Push, Email, WhatsApp) with optional escalation and Central Wallet metering.',
    ownerModule: 'HR',
    inputs: [
      { name: 'eventKey', type: 'string', label: 'Notification Event Key', maxLength: 100 },
      { name: 'title', type: 'string', label: 'Title', allowVariables: true, maxLength: 160, required: true },
      { name: 'body', type: 'text', label: 'Message Body', allowVariables: true, maxLength: 2000, required: true },
      {
        name: 'recipients',
        type: 'enum[]',
        label: 'Recipients',
        enum: [
          'TARGET_USER',
          'REPORTING_MANAGER',
          'DEPARTMENT_MANAGER',
          'DEPARTMENT_HEADS',
          'WORKSPACE_ADMINS',
          'WORKSPACE_OWNER',
          'SELECTED_EMPLOYEES',
          'SPECIFIC_ROLES',
        ],
      },
      { name: 'recipientUserIds', type: 'uuid[]', label: 'Specific Recipient Users', entity: 'user' },
      {
        name: 'channels',
        type: 'enum[]',
        label: 'Channels',
        enum: ['IN_APP', 'EMAIL', 'WHATSAPP', 'WEB_PUSH', 'MOBILE_PUSH'],
      },
      { name: 'priority', type: 'enum', label: 'Priority', enum: ['LOW', 'MEDIUM', 'HIGH', 'URGENT'] },
    ],
    outputs: [
      { name: 'dispatched', type: 'integer', label: 'Dispatched Deliveries' },
      { name: 'suppressed', type: 'integer', label: 'Suppressed Deliveries' },
      { name: 'deliveryIds', type: 'string[]', label: 'Delivery IDs' },
    ],
    requires: ATTENDANCE_REQUIRES,
    billing: {
      mode: 'PER_USE',
      meterKey: 'attendance_automation_actions',
      chargeabilityPolicyRef: ATTENDANCE_CENTRAL_WALLET_POLICY_REF,
    },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
  {
    kind: 'ACTION',
    key: 'attendance.action.flag_exception',
    version: 1,
    title: 'Flag attendance exception for review',
    description: 'Marks an attendance record with a reviewable discrepancy code and audit log entry.',
    ownerModule: 'HR',
    inputs: [
      { name: 'discrepancyCode', type: 'string', label: 'Discrepancy Code', maxLength: 60 },
      { name: 'note', type: 'text', label: 'Review Note', allowVariables: true, maxLength: 500 },
    ],
    outputs: [
      { name: 'flagged', type: 'boolean', label: 'Flagged' },
      { name: 'recordId', type: 'uuid', label: 'Attendance Record ID' },
    ],
    requires: ATTENDANCE_REQUIRES,
    billing: { mode: 'RUN_METER', meterKey: 'automation_runs' },
    implementation: { state: 'IMPLEMENTED', executor: 'STUDIO_WORKER' },
  },
];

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
    @Optional() private readonly notifications?: NotificationEngineService,
    @Optional() private readonly capabilityRegistry?: AutomationCapabilityRegistry,
    @Optional() private readonly executorRegistry?: AutomationExecutorRegistry,
    @Optional() private readonly entitlements?: EntitlementsService,
    @Optional() private readonly policiesService?: AttendancePoliciesService,
    @Optional() private readonly channels?: AttendanceChannelsService,
    @Optional() private readonly verification?: AttendanceVerificationService,
    @Optional() private readonly attendanceOps?: AttendanceOperationsService,
  ) {}

  onModuleInit(): void {
    if (this.capabilityRegistry) {
      try {
        this.capabilityRegistry.registerChargeabilityPolicy({
          ref: ATTENDANCE_CENTRAL_WALLET_POLICY_REF,
          meterKey: 'attendance_automation_actions',
          // DEC-215: keep Central Wallet chargeability unverified until explicit owner contract approval.
          verified: false,
          quoteOwner: 'CentralWalletService',
          chargeOwner: 'CentralWalletService',
          receiptMeaning: 'Authoritative Central Wallet charge for Attendance automation action',
        });
      } catch (err: any) {
        if (!String(err?.message || '').includes('already registered')) {
          this.logger.warn(`Could not register attendance chargeability policy: ${err?.message}`);
        }
      }

      for (const cap of ATTENDANCE_AUTOMATION_CAPABILITIES) {
        try {
          this.capabilityRegistry.register(cap);
        } catch (err: any) {
          if (!String(err?.message || '').includes('already registered')) {
            this.logger.warn(`Could not register capability ${cap.key}: ${err?.message}`);
          }
        }
      }
    }

    if (this.executorRegistry) {
      this.registerExecutors();
    }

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

  private registerExecutors() {
    if (!this.executorRegistry) return;

    try {
      this.executorRegistry.register('attendance.action.send_notification', 1, {
        idempotentRetry: true,
        execute: async (ctx: StepContext): Promise<StepResult> => {
          if (!this.notifications) {
            return { output: { dispatched: 0, suppressed: 0, deliveryIds: [] } };
          }
          const run = await this.prisma.automationRun.findUnique({
            where: { id: ctx.runId },
            select: { context: true, resourceId: true, resourceType: true },
          });
          const rawCtx = (run?.context || {}) as Record<string, any>;
          const triggerVars = (rawCtx.trigger || {}) as Record<string, any>;
          const eventData = (rawCtx.event?.data || {}) as Record<string, any>;

          const channels = (
            Array.isArray(ctx.input.channels) && ctx.input.channels.length
              ? ctx.input.channels
              : ['IN_APP']
          ) as NotificationChannelType[];
          const recipientTypes = (
            Array.isArray(ctx.input.recipients) && ctx.input.recipients.length
              ? ctx.input.recipients
              : ['TARGET_USER']
          ) as NotificationRecipientType[];

          const specificUserIds = Array.isArray(ctx.input.recipientUserIds)
            ? ctx.input.recipientUserIds.map(String).filter(Boolean)
            : undefined;
          const targetUserId =
            (eventData.userId as string) ||
            (triggerVars['attendance.userId'] as string) ||
            ctx.principalId;

          const eventKey = String(ctx.input.eventKey || triggerVars['event.type'] || 'attendance.checked_in');
          const dispatchRes = await this.notifications.dispatch({
            eventKey,
            workspaceId: ctx.workspaceId,
            actorId: ctx.principalId,
            resourceType: (ctx.resource?.type || 'ATTENDANCE_RECORD').toUpperCase(),
            resourceId: ctx.resource?.id || ctx.stepId,
            occurrenceKey: ctx.operationKey,
            targetUserId,
            recipientUserIds: specificUserIds,
            departmentId: (eventData.departmentId as string) || (triggerVars['attendance.departmentId'] as string) || null,
            priority: (ctx.input.priority as NotificationPriority) || 'MEDIUM',
            variables: {
              title: String(ctx.input.title || 'Attendance Alert'),
              body: String(ctx.input.body || ''),
              user_name: String(eventData.employeeName || triggerVars['attendance.employeeName'] || 'Employee'),
              employee_code: String(eventData.employeeCode || triggerVars['attendance.employeeCode'] || ''),
              date_key: String(eventData.dateKey || triggerVars['attendance.dateKey'] || ''),
            },
            metadata: {
              overrideChannels: channels,
              overrideRecipientTypes: recipientTypes,
              ...(specificUserIds?.length ? { overrideSpecificUserIds: specificUserIds } : {}),
              title: String(ctx.input.title || 'Attendance Alert'),
              body: String(ctx.input.body || ''),
            },
          });

          return {
            output: {
              dispatched: dispatchRes.dispatched,
              suppressed: dispatchRes.suppressed,
              deliveryIds: dispatchRes.deliveryIds,
            },
          };
        },
      });
    } catch (err: any) {
      if (!String(err?.message || '').includes('already registered')) {
        this.logger.warn(`Failed registering send_notification executor: ${err?.message}`);
      }
    }

    try {
      this.executorRegistry.register('attendance.action.flag_exception', 1, {
        idempotentRetry: true,
        execute: async (ctx: StepContext): Promise<StepResult> => {
          const run = await this.prisma.automationRun.findUnique({
            where: { id: ctx.runId },
            select: { resourceType: true, resourceId: true, context: true },
          });
          const rawCtx = (run?.context || {}) as Record<string, any>;
          const eventData = (rawCtx.event?.data || {}) as Record<string, any>;
          const recordId =
            (eventData.attendanceRecordId as string) ||
            (ctx.resource?.type === 'attendance_record' ? ctx.resource.id : null);
          if (!recordId) {
            return { output: { flagged: false, recordId: null } };
          }
          const rec = await this.prisma.attendanceRecord.findFirst({
            where: { id: recordId, workspaceId: ctx.workspaceId },
          });
          if (!rec || rec.payrollLockedAt) {
            return { output: { flagged: false, recordId } };
          }
          const discrepancyCode = String(ctx.input.discrepancyCode || 'AUTOMATION_EXCEPTION').slice(0, 60);
          const note = ctx.input.note ? String(ctx.input.note).slice(0, 500) : 'Flagged by Attendance Automation rule';
          await this.prisma.attendanceRecord.update({
            where: { id: rec.id },
            data: {
              discrepancyCode,
              discrepancyStatus: 'OPEN',
              discrepancyResolutionNote: note,
            },
          });
          await this.audit.logEvent({
            userId: ctx.principalId,
            workspaceId: ctx.workspaceId,
            action: 'attendance.automation_exception_flagged',
            resourceType: 'attendance_record',
            resourceId: rec.id,
            newValues: { discrepancyCode, note },
          });
          return { output: { flagged: true, recordId: rec.id } };
        },
      });
    } catch (err: any) {
      if (!String(err?.message || '').includes('already registered')) {
        this.logger.warn(`Failed registering flag_exception executor: ${err?.message}`);
      }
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
      ? await this.attendanceOps.runApprovalSlaSweep(workspaceId, actorId).catch(() => ({ checked: 0, remindersSent: 0, escalatedCount: 0 }))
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

  private extractAttendanceTriggerKey(rule: {
    draftDefinition?: unknown;
    versions?: Array<{ triggerConfig?: string | null; definition?: unknown }>;
  }): string | null {
    const checkDef = (def: any): string | null => {
      const nodes = Array.isArray(def?.nodes) ? def.nodes : [];
      for (const n of nodes) {
        const key =
          typeof n?.capability?.key === 'string'
            ? n.capability.key
            : typeof n?.capabilityKey === 'string'
              ? n.capabilityKey
              : typeof n?.key === 'string'
                ? n.key
                : null;
        if (key && key.startsWith('attendance.')) return key;
      }
      const trigCap = def?.trigger?.capability?.key ?? def?.trigger?.capabilityKey;
      if (typeof trigCap === 'string' && trigCap.startsWith('attendance.')) {
        return trigCap;
      }
      return null;
    };
    const latest = rule.versions?.[0];
    if (latest?.definition) {
      const hit = checkDef(latest.definition);
      if (hit) return hit;
    }
    if (latest?.triggerConfig) {
      try {
        const tc = JSON.parse(latest.triggerConfig);
        if (typeof tc?.triggerType === 'string' && tc.triggerType.startsWith('attendance.')) return tc.triggerType;
      } catch {
        // ignore invalid json
      }
    }
    if (rule.draftDefinition) {
      return checkDef(rule.draftDefinition);
    }
    return null;
  }

  async getOverview(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const [allRules, recentOutbox] = await Promise.all([
      this.prisma.automationRule.findMany({
        where: {
          workspaceId,
          status: { not: 'ARCHIVED' },
        },
        select: {
          id: true,
          name: true,
          status: true,
          updatedAt: true,
          draftDefinition: true,
          versions: {
            orderBy: { version: 'desc' },
            take: 1,
            select: { triggerConfig: true, definition: true },
          },
        },
        orderBy: { updatedAt: 'desc' },
        take: 100,
      }),
      this.prisma.outboxEvent.findMany({
        where: { workspaceId, eventType: { startsWith: 'attendance.' } },
        orderBy: { createdAt: 'desc' },
        take: 25,
        select: { id: true, eventType: true, status: true, createdAt: true },
      }),
    ]);
    const rules = allRules
      .map((r) => {
        const triggerType = this.extractAttendanceTriggerKey(r);
        return triggerType
          ? { id: r.id, name: r.name, status: r.status, triggerType, updatedAt: r.updatedAt }
          : null;
      })
      .filter((r): r is NonNullable<typeof r> => Boolean(r));
    return {
      capabilities: ATTENDANCE_AUTOMATION_CAPABILITIES.map(({ validateConfig: _v, ...rest }) => rest),
      rules,
      recentEvents: recentOutbox,
    };
  }
}
