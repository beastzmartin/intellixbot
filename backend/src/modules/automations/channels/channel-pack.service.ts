import { Injectable, Logger, NotFoundException, OnModuleInit, Type } from '@nestjs/common';
import { ModuleRef } from '@nestjs/core';
import { PrismaService } from '../../../core/database/prisma.service';
import { channelRouterRegistry } from '../../integrations-hub/core/channel-router.registry';
import { HubCoreService } from '../../integrations-hub/core/hub-core.service';
import { GoogleCalendarService } from '../../integrations-hub/google/google-calendar.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { CentralWalletService } from '../../saas/core/central-wallet.service';
import { AutomationCapabilityRegistry } from '../foundation/capability-registry';
import { JsonObject } from '../foundation/workflow-definition';
import {
  AutomationExecutorRegistry,
  StepContext,
  StepFailure,
  StepResult,
} from '../runtime/runtime.types';
import {
  ADAPTER_MATRIX,
  AUTOMATION_CHANNELS,
  AUTOMATION_MESSAGE_EVENT,
  AutomationChannel,
  CALENDAR_SYNC_ACTION,
  CHANNEL_PACK_VERSION,
  ChannelVerdict,
  channelDescriptors,
  channelVerdict,
  recipientPlan,
  SEND_MESSAGE_ACTION,
} from './channel-pack';

/** Delivery states a person can act on. Provider detail stays in the delivery log. */
const ACTIONABLE: Record<string, string> = {
  PENDING: 'QUEUED',
  PROCESSING: 'SENDING',
  SCHEDULED: 'WAITING_QUIET_HOURS',
  RETRYING: 'RETRYING',
  ACCEPTED: 'ACCEPTED_BY_PROVIDER',
  SENT: 'SENT',
  DELIVERED: 'DELIVERED',
  READ: 'READ',
  FAILED: 'FAILED',
  SUPPRESSED: 'NOT_SENT',
  CANCELLED: 'CANCELLED',
  EXPIRED: 'EXPIRED',
  UNKNOWN_OUTCOME: 'NEEDS_REVIEW',
};

/**
 * Part 6 channel adapters for Automation Studio: "Send a message" through the notification engine (recipient
 * resolution, preferences, quiet hours, delivery worker) and "Put the task on Google Calendar" through the
 * existing calendar sync. Automations never cause a platform charge (DEC-215): see `channelVerdict`.
 */
@Injectable()
export class ChannelPackService implements OnModuleInit {
  private readonly logger = new Logger(ChannelPackService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly registry: AutomationCapabilityRegistry,
    private readonly executors: AutomationExecutorRegistry,
    private readonly authz: AuthorizationService,
    private readonly moduleRef: ModuleRef,
  ) {}

  private lazy<T>(token: Type<T>): T | null {
    try {
      return this.moduleRef.get(token, { strict: false });
    } catch {
      return null;
    }
  }

  onModuleInit() {
    const has = {
      notifications: !!this.lazy(NotificationEngineService),
      calendar: !!this.lazy(GoogleCalendarService) && !!this.lazy(HubCoreService),
    };
    this.registry.registerMany(channelDescriptors(has));
    this.registry.registerIntegrationResolver('google_calendar', async (ws) => {
      const hub = this.lazy(HubCoreService);
      return !!hub && (await hub.availability('GOOGLE_CALENDAR', ws)).available;
    });
    if (has.notifications) {
      // Deliveries are keyed by the operation (occurrenceKey), so a re-send finds the same rows: idempotent
      this.executors.register(SEND_MESSAGE_ACTION, 1, {
        idempotentRetry: true,
        execute: (c) => this.sendMessage(c),
      });
    }
    if (has.calendar) {
      // A queued job per connection+task is replaced, never duplicated
      this.executors.register(CALENDAR_SYNC_ACTION, 1, {
        idempotentRetry: true,
        execute: (c) => this.syncCalendar(c),
      });
    }
  }

  // ---------------------------------------------------------------- send a message

  /** Which requested channels this workspace may use from an automation right now, and why not. */
  async channelVerdicts(
    workspaceId: string,
    channels: AutomationChannel[],
    whatsappTemplate: string | null,
  ): Promise<ChannelVerdict[]> {
    const wallet = this.lazy(CentralWalletService);
    const router = channelRouterRegistry.router;
    const out: ChannelVerdict[] = [];
    for (const channel of channels) {
      const own =
        channel === 'EMAIL' || channel === 'WHATSAPP'
          ? !!(await router
              ?.hasActiveWorkspaceConnection?.(workspaceId, channel)
              .catch(() => false))
          : false;
      // Read-only quote: no allowance is consumed and nothing is reserved
      const pushQuote =
        (channel === 'MOBILE_PUSH' || channel === 'WEB_PUSH') && wallet
          ? ((await wallet.quote(workspaceId, 'platform_push_messages', 1).catch(() => null))
              ?.kind ?? null)
          : channel === 'MOBILE_PUSH' || channel === 'WEB_PUSH'
            ? 'FREE'
            : null;
      out.push(channelVerdict(channel, { ownConnection: own, pushQuote, whatsappTemplate }));
    }
    return out;
  }

  private async sendMessage(ctx: StepContext): Promise<StepResult> {
    const engine = this.lazy(NotificationEngineService);
    if (!engine)
      throw new StepFailure('SERVICE_UNAVAILABLE', 'Notifications are not deployed.', false);
    const requested = (Array.isArray(ctx.input.channels) ? ctx.input.channels : [])
      .map(String)
      .filter((c): c is AutomationChannel =>
        (AUTOMATION_CHANNELS as readonly string[]).includes(c),
      );
    const template =
      typeof ctx.input.whatsappTemplate === 'string' && ctx.input.whatsappTemplate
        ? ctx.input.whatsappTemplate
        : null;
    const verdicts = await this.channelVerdicts(ctx.workspaceId, [...new Set(requested)], template);
    const channels = verdicts.filter((v) => v.allowed).map((v) => v.channel);
    const refusedChannels = verdicts
      .filter((v): v is Extract<ChannelVerdict, { allowed: false }> => !v.allowed)
      .map((v) => ({ channel: v.channel, reason: v.reason }));
    if (!channels.length) {
      throw new StepFailure(
        'CHANNELS_UNAVAILABLE',
        `No requested channel can be used: ${refusedChannels.map((r) => `${r.channel} ${r.reason}`).join(', ')}`,
        false,
      );
    }
    // An explicit fallback is its own delivery and must pass the same check (it may differ in cost)
    let fallback: AutomationChannel | null = null;
    const fb = String(ctx.input.fallbackChannel || '') as AutomationChannel;
    if ((AUTOMATION_CHANNELS as readonly string[]).includes(fb) && !channels.includes(fb)) {
      const [v] = await this.channelVerdicts(ctx.workspaceId, [fb], template);
      if (v.allowed) fallback = fb;
      else refusedChannels.push({ channel: fb, reason: `FALLBACK_${v.reason}` });
    }
    const plan = recipientPlan(ctx.input);
    if (!plan.recipientTypes.length && !plan.specificUserIds.length) {
      throw new StepFailure(
        'RECIPIENTS_EMPTY',
        'No recipients were named or resolved from the trigger.',
        false,
      );
    }
    const res = await engine.dispatch({
      eventKey: AUTOMATION_MESSAGE_EVENT,
      workspaceId: ctx.workspaceId,
      actorId: ctx.principalId,
      resourceType: ctx.resource?.type ? ctx.resource.type.toUpperCase() : 'AUTOMATION_RUN',
      resourceId: ctx.resource?.id ?? ctx.runId,
      occurrenceKey: `auto:${ctx.operationKey}`,
      suppressSelf: false,
      variables: {
        title: String(ctx.input.title || '').slice(0, 200),
        message: String(ctx.input.message || '').slice(0, 2000),
      },
      metadata: {
        overrideChannels: channels,
        overrideRecipientTypes: plan.recipientTypes,
        overrideSpecificUserIds: plan.specificUserIds,
        overrideSpecificRoleKeys: plan.specificRoleKeys,
        overrideAudience: plan.audience,
        overrideFallbackChannel: fallback,
        // The delivery worker refuses any platform charge for these deliveries (DEC-215)
        platformChargeAllowed: false,
        providerTemplateName: template,
        automation: { runId: ctx.runId, nodeId: ctx.nodeId },
      },
    });
    return {
      output: {
        dispatched: res.dispatched,
        deferred: res.deferred,
        suppressed: res.suppressed,
        deliveryIds: res.deliveryIds,
        channels,
        refusedChannels: refusedChannels as unknown as JsonObject[],
      },
      providerOperationId: `auto:${ctx.operationKey}`,
    };
  }

  // ---------------------------------------------------------------- calendar

  private async syncCalendar(ctx: StepContext): Promise<StepResult> {
    const cal = this.lazy(GoogleCalendarService);
    if (!cal)
      throw new StepFailure('SERVICE_UNAVAILABLE', 'Google Calendar is not deployed.', false);
    if (ctx.resource?.type !== 'task')
      throw new StepFailure('ACTION_NEEDS_TASK', 'This step needs a task.', false);
    const task = await this.prisma.task.findFirst({
      where: { id: ctx.resource.id, workspaceId: ctx.workspaceId, deletedAt: null },
      select: { id: true },
    });
    if (!task) throw new StepFailure('TASK_NOT_FOUND', 'The task is gone.', false);
    const queued = await cal.onTaskChanged(task.id, ctx.workspaceId);
    return { output: { queuedConnections: queued } };
  }

  // ---------------------------------------------------------------- status shapes (web + mobile)

  /**
   * Deliveries of one "Send a message" step. Needs automation.read; cost fields (billing mode, amounts, hold and
   * ledger references) only for people with billing.view in that workspace.
   */
  async stepDeliveries(userId: string, runId: string, stepId: string) {
    const run = await this.prisma.automationRun.findUnique({ where: { id: runId } });
    if (!run)
      throw new NotFoundException({ code: 'RUN_NOT_FOUND', message: 'The run does not exist.' });
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_READ, {
      workspaceId: run.workspaceId,
    });
    const step = await this.prisma.automationStepRun.findFirst({ where: { id: stepId, runId } });
    if (!step)
      throw new NotFoundException({ code: 'STEP_NOT_FOUND', message: 'The step does not exist.' });
    const canSeeCost = await this.authz.can(userId, PermissionKey.BILLING_VIEW, {
      workspaceId: run.workspaceId,
    });
    const rows = await this.prisma.notificationDelivery.findMany({
      where: {
        workspaceId: run.workspaceId,
        idempotencyKey: { contains: `:auto:${step.operationKey}:` },
      },
      orderBy: { createdAt: 'asc' },
      take: 500,
    });
    const users = await this.prisma.user.findMany({
      where: {
        id: { in: [...new Set(rows.map((r) => r.userId).filter((x): x is string => !!x))] },
      },
      select: { id: true, displayName: true },
    });
    const name = new Map(users.map((u) => [u.id, u.displayName]));
    return {
      packVersion: CHANNEL_PACK_VERSION,
      runId,
      stepId,
      costVisible: canSeeCost,
      deliveries: rows.map((r) => ({
        id: r.id,
        channel: r.channel,
        recipient: r.userId ? { userId: r.userId, name: name.get(r.userId) ?? null } : null,
        state: ACTIONABLE[r.status] ?? r.status,
        status: r.status,
        isFallback: Boolean(r.isFailover),
        errorCode: r.errorCode ?? null,
        attempts: r.retryCount,
        sentAt: r.sentAt,
        deliveredAt: r.deliveredAt,
        ...(canSeeCost
          ? {
              billing: {
                mode: r.billingMode ?? null,
                workspaceOwnedChannel: Boolean(r.isWorkspaceOwnedChannel),
                amountMinor: r.billingAmountMinor ?? 0,
                currency: r.billingCurrency ?? null,
                holdReference: r.holdReference ?? null,
                ledgerReference: r.walletTransactionRef ?? null,
              },
            }
          : {}),
      })),
    };
  }

  /** Adapter matrix; provider pricing detail only for billing.view. */
  async adapterMatrix(userId: string, workspaceId: string) {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_READ, { workspaceId });
    const canSeeCost = await this.authz.can(userId, PermissionKey.BILLING_VIEW, { workspaceId });
    return {
      packVersion: CHANNEL_PACK_VERSION,
      costVisible: canSeeCost,
      rows: ADAPTER_MATRIX.map((r) => ({
        adapter: r.adapter,
        capabilityKey: r.capabilityKey,
        classification: r.classification,
        service: r.service,
        idempotency: r.idempotency,
        acceptanceSignal: r.acceptanceSignal,
        retryFallback: r.retryFallback,
        dependency: r.deferred ?? null,
        ...(canSeeCost
          ? {
              billingAuthority: r.billingAuthority,
              pricingUnit: r.pricingUnit,
              usageSource: r.usageSource,
              lookup: r.lookup,
              preDispatch: r.preDispatch,
              finalUsageSignal: r.finalUsageSignal,
              reconciliation: r.reconciliation,
            }
          : {}),
      })),
    };
  }
}
