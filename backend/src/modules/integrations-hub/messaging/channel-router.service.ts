import { BadRequestException, Injectable, Logger, NotFoundException, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { IntegrationConnection } from '@prisma/client';
import { NotificationDeliveryService } from '../../notifications/services/notification-delivery.service';
import { IntegrationProviderKey } from '../catalog';
import {
  RouteDecision,
  RouteMeta,
  RoutePlan,
  SENDER_MODES,
  SenderMode,
  RoutedEmail,
  RoutedWhatsApp,
  WorkspaceChannelRouter,
  channelRouterRegistry,
} from '../core/channel-router.registry';
import { ConnectionsService } from '../core/connections.service';
import { HubCoreService } from '../core/hub-core.service';
import { HubActor, maskEmail, maskPhone, parseJson } from '../core/hub-util';
import { WhatsAppCloudService } from './whatsapp-cloud.service';
import { WorkspaceSmtpService } from './workspace-smtp.service';

/**
 * Decides, per workspace and message, whether the workspace's own channel carries it and whether the
 * platform channel may take over after a failure, following the platform fallback policy.
 */
@Injectable()
export class ChannelRouterService implements WorkspaceChannelRouter, OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ChannelRouterService.name);

  constructor(
    private readonly core: HubCoreService,
    private readonly connections: ConnectionsService,
    private readonly smtp: WorkspaceSmtpService,
    private readonly whatsapp: WhatsAppCloudService,
    private readonly deliveries: NotificationDeliveryService,
  ) {}

  onModuleInit() {
    channelRouterRegistry.router = this;
  }

  onModuleDestroy() {
    if (channelRouterRegistry.router === this) channelRouterRegistry.router = null;
  }

  private get prisma() {
    return this.core.prisma;
  }

  private async activeConnection(workspaceId: string, key: IntegrationProviderKey): Promise<IntegrationConnection | null> {
    return this.prisma.integrationConnection.findFirst({
      where: { workspaceId, providerKey: key, scope: 'WORKSPACE', status: { in: ['CONNECTED', 'ERROR'] }, isEnabled: true },
    });
  }

  /** Legacy rule for rows without an explicit sender mode: the connection's own fallback switch. */
  private legacyFallback(connection: IntegrationConnection | null): boolean {
    const cfg = connection ? parseJson<Record<string, any>>(connection.configJson, {}) : {};
    return cfg.fallbackToPlatform !== false;
  }

  private async storedMode(workspaceId: string, channel: 'EMAIL' | 'WHATSAPP'): Promise<SenderMode | null> {
    const row = await this.prisma.notificationWorkspaceSetting
      .findUnique({ where: { workspaceId }, select: { whatsappSenderMode: true, emailSenderMode: true } })
      .catch(() => null);
    const v = channel === 'EMAIL' ? row?.emailSenderMode : row?.whatsappSenderMode;
    return v && (SENDER_MODES as readonly string[]).includes(v) ? (v as SenderMode) : null;
  }

  /**
   * One deterministic routing decision, made before anything is sent (DEC-353):
   * - INTELLIX_OFFICIAL: the official sender carries it; the workspace connection is not used.
   * - WORKSPACE_OWN: only the workspace's own account; never the official sender.
   * - WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK: own account first; the official sender only after a failure, and only
   *   when the platform allows fallback (the wallet authorization is the delivery service's job).
   * Rows without a stored mode keep their old behaviour: own account first when connected, official fallback
   * unless the connection turned it off.
   */
  async resolveRoute(workspaceId: string, channel: 'EMAIL' | 'WHATSAPP'): Promise<RoutePlan> {
    const key: IntegrationProviderKey = channel === 'EMAIL' ? 'SMTP' : 'WHATSAPP_CLOUD';
    const policy = await this.core.policy(key);
    const available = await this.core.availability(key, workspaceId).catch(() => ({ available: false }) as { available: boolean });
    const connection = available.available ? await this.activeConnection(workspaceId, key) : null;
    const hasConn = Boolean(connection);
    const officialPermitted = !(policy.requireOwnCredentials && policy.isEnabled);
    const stored = await this.storedMode(workspaceId, channel);
    const modeSource: RoutePlan['modeSource'] = stored ? 'EXPLICIT' : 'DERIVED';
    const mode: SenderMode =
      stored ??
      (hasConn
        ? this.legacyFallback(connection) || policy.fallbackPolicy === 'ALWAYS_FALLBACK'
          ? 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK'
          : 'WORKSPACE_OWN'
        : 'INTELLIX_OFFICIAL');
    const label = channel === 'EMAIL' ? 'SMTP server' : 'WhatsApp Business number';
    const fallbackPermitted =
      mode === 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK' && officialPermitted && policy.fallbackPolicy !== 'NEVER_FALLBACK';

    let primary: RoutePlan['primary'];
    let blockedReason: string | undefined;
    if (mode === 'INTELLIX_OFFICIAL') {
      if (officialPermitted) primary = 'OFFICIAL';
      else if (hasConn) primary = 'WORKSPACE';
      else {
        primary = 'NONE';
        blockedReason = `This platform requires each workspace to connect its own ${label}.`;
      }
    } else if (hasConn) {
      primary = 'WORKSPACE';
    } else if (fallbackPermitted) {
      primary = 'OFFICIAL';
    } else {
      primary = 'NONE';
      blockedReason = officialPermitted
        ? `The workspace sends ${channel === 'EMAIL' ? 'email' : 'WhatsApp'} only through its own ${label}, which is not connected.`
        : `This platform requires each workspace to connect its own ${label}.`;
    }
    return {
      channel,
      mode,
      modeSource,
      hasWorkspaceConnection: hasConn,
      connectionId: connection?.id ?? null,
      connectionStatus: connection?.status ?? null,
      officialPermitted,
      primary,
      fallbackPermitted: primary === 'WORKSPACE' && fallbackPermitted,
      ...(blockedReason ? { blockedReason } : {}),
    };
  }

  async hasActiveWorkspaceConnection(workspaceId: string, channel: 'EMAIL' | 'WHATSAPP'): Promise<boolean> {
    const key: IntegrationProviderKey = channel === 'EMAIL' ? 'SMTP' : 'WHATSAPP_CLOUD';
    try {
      const available = await this.core.availability(key, workspaceId);
      if (!available.available) return false;
      const conn = await this.activeConnection(workspaceId, key);
      return Boolean(conn);
    } catch {
      return false;
    }
  }

  private async connectionFor(plan: RoutePlan): Promise<IntegrationConnection | null> {
    if (plan.primary !== 'WORKSPACE' || !plan.connectionId) return null;
    return this.prisma.integrationConnection.findUnique({ where: { id: plan.connectionId } });
  }

  async sendEmail(meta: RouteMeta, mail: RoutedEmail): Promise<RouteDecision> {
    try {
      const plan = await this.resolveRoute(meta.workspaceId, 'EMAIL');
      if (plan.primary === 'NONE') return { handled: false, allowFallback: false, platformBlocked: plan.blockedReason };
      const connection = await this.connectionFor(plan);
      if (!connection) return { handled: false, allowFallback: true };
      const res = await this.smtp.send(connection, mail, meta);
      const result = {
        success: res.success,
        status: res.status,
        providerKey: `WORKSPACE_SMTP:${connection.id}`,
        providerId: connection.id,
        providerMessageId: res.providerMessageId,
        smtpResponseCode: res.smtpResponseCode,
        errorCategory: res.errorCategory,
        errorMessage: res.errorMessage,
      };
      // A timeout leaves delivery unknown; sending again elsewhere could duplicate the email
      const allowFallback = !res.success && res.status !== 'TIMEOUT' && plan.fallbackPermitted;
      return { handled: true, result, allowFallback };
    } catch (err: any) {
      // Routing itself failed: send nothing rather than guess a sender (a paid official send needs a decision)
      this.logger.warn(`Workspace email routing failed: ${err.message}`);
      return { handled: false, allowFallback: false, platformBlocked: 'Email routing is unavailable right now; the message will be retried.', retryable: true };
    }
  }

  async sendWhatsApp(meta: RouteMeta, msg: RoutedWhatsApp): Promise<RouteDecision> {
    try {
      const plan = await this.resolveRoute(meta.workspaceId, 'WHATSAPP');
      if (plan.primary === 'NONE') return { handled: false, allowFallback: false, platformBlocked: plan.blockedReason };
      const connection = await this.connectionFor(plan);
      if (!connection) return { handled: false, allowFallback: true };
      const result = await this.whatsapp.send(connection, msg, meta);
      const optedOut = result.errorCode === 'RECIPIENT_OPTED_OUT';
      const allowFallback = !result.success && !optedOut && result.status !== 'TIMEOUT' && plan.fallbackPermitted;
      return { handled: true, result, allowFallback };
    } catch (err: any) {
      this.logger.warn(`Workspace WhatsApp routing failed: ${err.message}`);
      return { handled: false, allowFallback: false, platformBlocked: 'WhatsApp routing is unavailable right now; the message will be retried.', retryable: true };
    }
  }

  async recordPlatformFallback(meta: RouteMeta, channel: 'EMAIL' | 'WHATSAPP', recipient: string, ok: boolean, info: { subject?: string; template?: string; error?: string; providerMessageId?: string }) {
    const connection = await this.activeConnection(meta.workspaceId, channel === 'EMAIL' ? 'SMTP' : 'WHATSAPP_CLOUD').catch(() => null);
    if (!connection) return; // Workspaces without their own channel use the platform normally; nothing to record here
    await this.prisma.integrationMessageLog
      .create({
        data: {
          connectionId: connection.id,
          workspaceId: meta.workspaceId,
          channel,
          route: 'PLATFORM_FALLBACK',
          source: meta.source,
          deliveryId: meta.deliveryId || null,
          recipientMasked: channel === 'EMAIL' ? maskEmail(recipient) : maskPhone(recipient),
          subject: info.subject?.slice(0, 200) || null,
          templateName: info.template || null,
          status: ok ? 'ACCEPTED' : 'FAILED',
          providerMessageId: info.providerMessageId || null,
          errorMessage: info.error?.slice(0, 500) || null,
        },
      })
      .catch(() => undefined);
  }

  // ---- message history and retries ------------------------------------------------------------------------------

  async messages(actorId: string, workspaceId: string, q: { channel?: string; status?: string; connectionId?: string; page?: number; pageSize?: number }) {
    await this.core.assert(actorId, workspaceId, 'integrations.read');
    const pageSize = Math.min(100, Math.max(1, Number(q.pageSize) || 25));
    const page = Math.max(1, Number(q.page) || 1);
    const where: any = { workspaceId };
    if (q.channel) where.channel = q.channel;
    if (q.status) where.status = q.status;
    if (q.connectionId) where.connectionId = q.connectionId;
    const [items, total, byStatus] = await Promise.all([
      this.prisma.integrationMessageLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
      this.prisma.integrationMessageLog.count({ where }),
      this.prisma.integrationMessageLog.groupBy({ by: ['status'], where: { workspaceId, ...(q.channel ? { channel: q.channel } : {}), createdAt: { gte: new Date(Date.now() - 30 * 86_400_000) } }, _count: true }),
    ]);
    return {
      items: items.map((i) => ({ ...i, retryable: i.status === 'FAILED' && Boolean(i.deliveryId) })),
      total,
      page,
      pageSize,
      last30Days: Object.fromEntries(byStatus.map((b) => [b.status, b._count])),
    };
  }

  /** Re-queues a failed message. Only messages sent through the notification queue can be resent safely. */
  async retryMessage(actor: HubActor & { userId: string }, workspaceId: string, messageId: string) {
    await this.core.assert(actor.userId, workspaceId, 'integrations.manage');
    const log = await this.prisma.integrationMessageLog.findFirst({ where: { id: messageId, workspaceId } });
    if (!log) throw new NotFoundException({ code: 'MESSAGE_NOT_FOUND', message: 'Message not found.' });
    if (log.status !== 'FAILED') throw new BadRequestException({ code: 'NOT_FAILED', message: 'Only failed messages can be retried.' });
    if (!log.deliveryId) {
      throw new BadRequestException({
        code: 'NOT_RETRYABLE',
        message: 'This message was sent directly (for example an invitation or a test) and cannot be resent from here. Send it again from where it started.',
      });
    }
    const delivery = await this.prisma.notificationDelivery.findFirst({ where: { id: log.deliveryId, workspaceId } });
    if (!delivery) throw new NotFoundException({ code: 'DELIVERY_NOT_FOUND', message: 'The original notification no longer exists.' });
    const res = await this.deliveries.retryDelivery(log.deliveryId, { userId: actor.userId, label: actor.label, workspaceId }, 'Retried from the integrations hub');
    await this.core.log({
      providerKey: log.channel === 'EMAIL' ? 'SMTP' : 'WHATSAPP_CLOUD',
      workspaceId,
      connection: log.connectionId ? ({ id: log.connectionId, providerKey: log.channel === 'EMAIL' ? 'SMTP' : 'WHATSAPP_CLOUD', workspaceId, userId: null } as any) : null,
      actor,
      action: 'MESSAGE_RETRIED',
      status: 'INFO',
      summary: `Failed ${log.channel === 'EMAIL' ? 'email' : 'WhatsApp message'} to ${log.recipientMasked} queued again`,
    });
    return res;
  }
}
