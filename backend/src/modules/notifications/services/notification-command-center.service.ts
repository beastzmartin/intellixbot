import { BadRequestException, ForbiddenException, Injectable, NotFoundException, Optional } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import {
  RoutePlan,
  SENDER_MODES,
  SenderMode,
  channelRouterRegistry,
} from '../../integrations-hub/core/channel-router.registry';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { CentralWalletService } from '../../saas/core/central-wallet.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { NotificationProviderService } from './notification-provider.service';

type Channel = 'EMAIL' | 'WHATSAPP';
const METERS: Record<string, string> = {
  WHATSAPP: 'whatsapp_messages',
  EMAIL: 'platform_email_messages',
  PUSH: 'platform_push_messages',
};
const QUEUED = ['PENDING', 'SCHEDULED', 'RETRYING', 'PROCESSING'];
const ACCEPTED = ['ACCEPTED', 'SENT'];
const DELIVERED = ['DELIVERED', 'READ'];
const DAY = 86_400_000;

export interface CommandCenterAccess {
  notifications: boolean;
  notificationsManage: boolean;
  logs: boolean;
  retry: boolean;
  billing: boolean;
  billingManage: boolean;
  integrations: boolean;
  integrationsManage: boolean;
}

export interface ActionItem {
  code: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
  view: 'overview' | 'wallet' | 'channels' | 'policies' | 'automation' | 'templates' | 'deliveries' | 'analytics';
  query?: Record<string, string>;
}

/**
 * Read models and the sender-mode setting for the workspace Notification Command Center (DEC-353).
 *
 * Every section is computed only for people allowed to see it: a notifications administrator without billing
 * rights gets no balances, prices paid or costs; someone without delivery-log rights gets no delivery numbers.
 * All figures come from stored records (deliveries, holds, wallets, counters); nothing is estimated except the
 * wallet runway, which is left out when there is not enough history.
 */
@Injectable()
export class NotificationCommandCenterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly providers: NotificationProviderService,
    @Optional() private readonly centralWallet?: CentralWalletService,
    @Optional() private readonly entitlements?: EntitlementsService,
    @Optional() private readonly auditLog?: AuditService,
  ) {}

  async access(userId: string, workspaceId: string): Promise<CommandCenterAccess> {
    const can = (p: PermissionKey) => this.authz.can(userId, p, { workspaceId }).catch(() => false);
    const [nv, nm, logs, retry, bv, bm, ir, im] = await Promise.all([
      can(PermissionKey.NOTIFICATIONS_VIEW),
      can(PermissionKey.NOTIFICATIONS_MANAGE),
      can(PermissionKey.NOTIFICATIONS_LOGS_VIEW),
      can(PermissionKey.NOTIFICATIONS_RETRY),
      can(PermissionKey.BILLING_VIEW),
      can(PermissionKey.BILLING_MANAGE),
      can(PermissionKey.INTEGRATIONS_READ),
      can(PermissionKey.INTEGRATIONS_MANAGE),
    ]);
    return {
      notifications: nv || nm,
      notificationsManage: nm,
      logs,
      retry,
      billing: bv || bm,
      billingManage: bm,
      integrations: ir || im,
      integrationsManage: im,
    };
  }

  private async requireAny(userId: string, workspaceId: string): Promise<CommandCenterAccess> {
    const a = await this.access(userId, workspaceId);
    if (!a.notifications && !a.billing && !a.integrations && !a.logs) {
      throw new ForbiddenException({
        code: 'PERMISSION_DENIED',
        message: 'You need notification, billing or integration administration rights for this workspace.',
      });
    }
    return a;
  }

  // ---- overview ---------------------------------------------------------------------------------------------

  async overview(userId: string, workspaceId: string) {
    const access = await this.requireAny(userId, workspaceId);
    const now = new Date();
    const [financial, delivery, channels] = await Promise.all([
      access.billing ? this.financial(workspaceId, now) : Promise.resolve(null),
      access.logs ? this.deliveryHealth(workspaceId, now) : Promise.resolve(null),
      access.notifications || access.integrations ? this.channelHealth(workspaceId, now, access) : Promise.resolve(null),
    ]);
    const quotas = access.notifications || access.logs ? await this.quotaState(workspaceId, now) : null;
    return {
      generatedAt: now.toISOString(),
      access,
      financial,
      delivery,
      channels,
      quotas,
      actions: this.actions({ financial, delivery, channels, quotas, access }),
    };
  }

  private async financial(workspaceId: string, now: Date) {
    const [wallets, holds, alertCfg, rates, ent] = await Promise.all([
      this.prisma.wallet.findMany({ where: { workspaceId }, select: { kind: true, balanceMinor: true, currency: true } }),
      this.prisma.walletHold.aggregate({
        where: { workspaceId, status: 'HELD', expiresAt: { gt: now } },
        _sum: { amountMinor: true },
        _count: { _all: true },
      }),
      this.prisma.walletAlertConfig.findUnique({ where: { workspaceId } }),
      this.prisma.usageRate.findMany({ where: { metric: { in: Object.values(METERS) } } }),
      this.entitlements?.forWorkspace(workspaceId).catch(() => null),
    ]);
    const kind = (k: string) => wallets.find((w) => w.kind === k)?.balanceMinor ?? 0;
    const total = wallets.reduce((n, w) => n + w.balanceMinor, 0);
    const reserved = holds._sum.amountMinor || 0;
    const spend = this.centralWallet ? await this.centralWallet.getSpendSummary(workspaceId, 'NOTIFICATION', now).catch(() => null) : null;

    // Included allowances for the notification meters this month
    const period = now.toISOString().slice(0, 7);
    const counters = await this.prisma.usageCounter.findMany({
      where: { workspaceId, period, metric: { in: Object.values(METERS) } },
      select: { metric: true, value: true },
    });
    const allowances = Object.entries(METERS).map(([channel, metric]) => {
      const limit = ent?.limits?.[metric];
      const used = counters.find((c) => c.metric === metric)?.value ?? 0;
      return {
        channel,
        metric,
        includedPerMonth: limit === undefined ? null : limit,
        usedThisMonth: used,
        remaining: limit === null || limit === undefined ? null : Math.max(0, limit - used),
      };
    });

    // Runway: only with at least 7 days of settled notification spend in the last 14 days
    const since = new Date(now.getTime() - 14 * DAY);
    const settled = await this.prisma.walletHold.findMany({
      where: { workspaceId, scope: 'NOTIFICATION', status: 'COMMITTED', settledAt: { gte: since } },
      select: { committedMinor: true, settledAt: true },
    });
    const days = new Set(settled.map((h) => h.settledAt?.toISOString().slice(0, 10)).filter(Boolean));
    const spent14 = settled.reduce((n, h) => n + (h.committedMinor || 0), 0);
    const available = Math.max(0, total - reserved);
    const runway =
      days.size >= 7 && spent14 > 0
        ? { days: Math.floor(available / (spent14 / 14)), basis: 'Average settled notification spend over the last 14 days', sampleDays: days.size }
        : { days: null, basis: 'Not enough history: needs settled notification spend on at least 7 of the last 14 days.', sampleDays: days.size };

    return {
      currency: wallets[0]?.currency ?? spend?.walletCurrency ?? null,
      balances: { cashMinor: kind('CASH'), prepaidMinor: kind('PREPAID'), promoMinor: kind('PROMO'), totalMinor: total },
      reservedMinor: reserved,
      activeHolds: holds._count._all,
      availableMinor: available,
      notificationSpend: spend
        ? {
            paused: spend.paused,
            pausedReason: spend.pausedReason,
            monthlyBudgetMinor: spend.monthlyBudgetMinor,
            monthlyUsedMinor: spend.monthlyUsedMinor,
            monthlyRemainingMinor: spend.monthlyRemainingMinor,
          }
        : null,
      allowances,
      rates: rates.map((r) => ({
        metric: r.metric,
        amountMinor: r.amountMinor,
        unitSize: r.unitSize,
        currency: r.currency,
        isActive: r.isActive,
      })),
      lowBalanceAlert: {
        enabled: alertCfg?.thresholdMinor !== null && alertCfg?.thresholdMinor !== undefined,
        thresholdMinor: alertCfg?.thresholdMinor ?? null,
        state: alertCfg?.thresholdMinor === null || alertCfg?.thresholdMinor === undefined ? 'OFF' : alertCfg.alertedAt ? 'TRIGGERED' : 'ARMED',
        lastAlertAt: alertCfg?.lastAlertAt?.toISOString() ?? null,
      },
      runway,
    };
  }

  private async deliveryHealth(workspaceId: string, now: Date) {
    const since = new Date(now.getTime() - 30 * DAY);
    const where = { workspaceId, createdAt: { gte: since } };
    const [byStatus, retried, bySender] = await Promise.all([
      this.prisma.notificationDelivery.groupBy({ by: ['status'], where, _count: { _all: true } }),
      this.prisma.notificationDelivery.count({ where: { ...where, retryCount: { gt: 0 } } }),
      this.prisma.notificationDelivery.groupBy({
        by: ['channel', 'actualSender', 'isWorkspaceOwnedChannel'],
        where: { ...where, channel: { in: ['EMAIL', 'WHATSAPP'] }, status: { in: [...ACCEPTED, ...DELIVERED, 'UNKNOWN_OUTCOME'] } },
        _count: { _all: true },
      }),
    ]);
    const n = (list: string[]) => byStatus.filter((r) => list.includes(r.status)).reduce((a, r) => a + r._count._all, 0);
    const generated = byStatus.reduce((a, r) => a + r._count._all, 0);
    const queued = n(QUEUED);
    const accepted = n(ACCEPTED);
    const delivered = n(DELIVERED);
    const failed = n(['FAILED', 'EXPIRED']);
    const suppressed = n(['SUPPRESSED', 'CANCELLED']);
    const unknown = n(['UNKNOWN_OUTCOME']);
    // Success = handed to the provider or delivered, out of everything that reached a final transport outcome
    const denominator = accepted + delivered + failed + unknown;
    const traffic = { official: 0, workspaceOwned: 0 };
    for (const r of bySender) {
      const own = r.actualSender ? r.actualSender === 'WORKSPACE_OWN' : r.isWorkspaceOwnedChannel;
      if (own) traffic.workspaceOwned += r._count._all;
      else traffic.official += r._count._all;
    }
    return {
      windowDays: 30,
      generated,
      queued,
      providerAccepted: accepted,
      confirmedDelivered: delivered,
      failed,
      suppressed,
      unknownOutcome: unknown,
      retried,
      successRate: denominator ? { value: (accepted + delivered) / denominator, numerator: accepted + delivered, denominator } : null,
      externalTraffic: traffic,
    };
  }

  private async webhookStatus(connectionId: string, now: Date) {
    const logs = await this.prisma.integrationActivityLog.findMany({
      where: { connectionId, action: { in: ['WEBHOOK_VERIFY', 'WEBHOOK'] } },
      orderBy: { createdAt: 'desc' },
      take: 50,
      select: { action: true, status: true, createdAt: true },
    });
    const verified = logs.find((l) => l.action === 'WEBHOOK_VERIFY' && l.status === 'SUCCESS');
    const lastOk = logs.find((l) => l.action === 'WEBHOOK' && l.status === 'SUCCESS');
    const lastBad = logs.find((l) => (l.action === 'WEBHOOK' || l.action === 'WEBHOOK_VERIFY') && l.status === 'FAILED');
    let state: 'VERIFICATION_PENDING' | 'VERIFIED' | 'RECENT_ACTIVITY' | 'NO_RECENT_ACTIVITY' | 'ERROR';
    if (lastBad && (!lastOk || lastBad.createdAt > lastOk.createdAt) && (!verified || lastBad.createdAt > verified.createdAt)) state = 'ERROR';
    else if (lastOk && now.getTime() - lastOk.createdAt.getTime() < 7 * DAY) state = 'RECENT_ACTIVITY';
    else if (lastOk) state = 'NO_RECENT_ACTIVITY';
    else if (verified) state = 'VERIFIED';
    else state = 'VERIFICATION_PENDING';
    return {
      state,
      verifiedAt: verified?.createdAt.toISOString() ?? null,
      lastEventAt: lastOk?.createdAt.toISOString() ?? null,
      lastErrorAt: lastBad?.createdAt.toISOString() ?? null,
      // Quiet is not broken: Meta only calls when there is something to report
      note: state === 'NO_RECENT_ACTIVITY' ? 'No callbacks in the last 7 days. This is normal when few messages were sent.' : null,
    };
  }

  private async plan(workspaceId: string, channel: Channel): Promise<RoutePlan | null> {
    const router = channelRouterRegistry.router;
    if (!router?.resolveRoute) return null;
    return router.resolveRoute(workspaceId, channel).catch(() => null);
  }

  private async channelHealth(workspaceId: string, now: Date, access: CommandCenterAccess) {
    const [waPlan, emailPlan, platform, conns, webPush, mobilePush, waOfficial] = await Promise.all([
      this.plan(workspaceId, 'WHATSAPP'),
      this.plan(workspaceId, 'EMAIL'),
      this.prisma.notificationChannelConfig.findMany({ where: { scopeKey: 'PLATFORM' } }),
      this.prisma.integrationConnection.findMany({
        where: { workspaceId, scope: 'WORKSPACE', providerKey: { in: ['WHATSAPP_CLOUD', 'SMTP'] }, status: { not: 'DISCONNECTED' } },
        select: { id: true, providerKey: true, name: true, status: true, isEnabled: true, lastError: true, lastErrorAt: true, lastSyncAt: true, configJson: true },
        orderBy: { createdAt: 'desc' },
      }),
      this.providers.getActiveWebPushRuntimeConfig().catch(() => null),
      this.providers.getActiveMobilePushRuntimeConfig().catch(() => null),
      this.providers.getActiveWhatsAppRuntimeConfig().catch(() => null),
    ]);
    const plat = (ch: string) => platform.find((p) => p.channel === ch);
    const official = (ch: string, configured: boolean) => {
      const p = plat(ch);
      return {
        enabled: Boolean(p?.isEnabled && !p.isForcedDisabled && p.isAvailableToWorkspace),
        emergencyStopped: Boolean(p?.isForcedDisabled),
        configured,
      };
    };
    const conn = (key: string) => conns.find((c) => c.providerKey === key) || null;
    const wa = conn('WHATSAPP_CLOUD');
    const smtp = conn('SMTP');
    const waTemplates = wa
      ? await this.prisma.integrationWhatsAppTemplate.groupBy({ by: ['status'], where: { connectionId: wa.id }, _count: { _all: true } })
      : [];
    const waCfg = wa ? safeJson(wa.configJson) : {};
    const connectionView = (c: typeof wa) =>
      c
        ? {
            id: c.id,
            name: c.name,
            status: c.status,
            enabled: c.isEnabled,
            // Errors are stored sanitized by the hub; still cut to a short line
            lastError: c.lastError ? String(c.lastError).slice(0, 240) : null,
            lastErrorAt: c.lastErrorAt?.toISOString() ?? null,
            lastSyncAt: c.lastSyncAt?.toISOString() ?? null,
          }
        : null;
    return {
      whatsapp: {
        route: waPlan,
        official: official('WHATSAPP', Boolean(waOfficial?.isEnabled && waOfficial?.isConfigured)),
        workspace: wa
          ? {
              ...connectionView(wa),
              displayPhone: access.integrations ? waCfg.displayPhoneNumber || null : null,
              templates: {
                approved: waTemplates.find((t) => t.status === 'APPROVED')?._count._all ?? 0,
                total: waTemplates.reduce((a, t) => a + t._count._all, 0),
              },
              mappedEvents: Object.keys(waCfg.templateMap || {}).length,
              webhook: await this.webhookStatus(wa.id, now),
            }
          : null,
      },
      email: {
        route: emailPlan,
        official: official('EMAIL', true),
        workspace: connectionView(smtp),
      },
      webPush: { enabled: Boolean(plat('WEB_PUSH')?.isEnabled && !plat('WEB_PUSH')?.isForcedDisabled), configured: Boolean(webPush?.isEnabled && webPush?.isConfigured) },
      mobilePush: {
        enabled: Boolean(plat('MOBILE_PUSH')?.isEnabled && !plat('MOBILE_PUSH')?.isForcedDisabled),
        configured: Boolean((mobilePush as { isConfigured?: boolean } | null)?.isConfigured),
      },
      inApp: { enabled: Boolean(plat('IN_APP')?.isEnabled ?? true) },
    };
  }

  private async quotaState(workspaceId: string, now: Date) {
    const month = now.toISOString().slice(0, 7);
    const rows = await this.prisma.notificationUsage.findMany({
      where: { scopeKey: workspaceId, periodType: 'MONTHLY', periodKey: month },
      select: { channel: true, sentCount: true, limitValue: true, alerted80At: true, alerted100At: true },
    });
    return rows.map((r) => ({
      channel: r.channel,
      sentThisMonth: r.sentCount,
      monthlyLimit: r.limitValue,
      percent: r.limitValue ? Math.floor((r.sentCount / r.limitValue) * 100) : null,
      warnedAt: r.alerted80At?.toISOString() ?? null,
      exhaustedAt: r.alerted100At?.toISOString() ?? null,
    }));
  }

  private actions(input: {
    financial: Awaited<ReturnType<NotificationCommandCenterService['financial']>> | null;
    delivery: Awaited<ReturnType<NotificationCommandCenterService['deliveryHealth']>> | null;
    channels: Awaited<ReturnType<NotificationCommandCenterService['channelHealth']>> | null;
    quotas: Awaited<ReturnType<NotificationCommandCenterService['quotaState']>> | null;
    access: CommandCenterAccess;
  }): ActionItem[] {
    const out: ActionItem[] = [];
    const f = input.financial;
    if (f) {
      if (f.lowBalanceAlert.state === 'TRIGGERED') {
        out.push({ code: 'LOW_BALANCE', severity: 'critical', title: 'Wallet balance is below your alert level', detail: 'Paid official messages stop when the wallet cannot cover them. In-app notifications continue.', view: 'wallet' });
      }
      const s = f.notificationSpend;
      if (s?.paused) out.push({ code: 'SPEND_PAUSED', severity: 'warning', title: 'Notification spending is paused', detail: s.pausedReason || 'Official email and WhatsApp messages that cost money are not sent.', view: 'wallet' });
      if (s?.monthlyBudgetMinor && s.monthlyUsedMinor >= s.monthlyBudgetMinor * 0.8) {
        out.push({
          code: 'BUDGET_NEAR_LIMIT',
          severity: s.monthlyUsedMinor >= s.monthlyBudgetMinor ? 'critical' : 'warning',
          title: s.monthlyUsedMinor >= s.monthlyBudgetMinor ? 'Monthly notification budget used up' : 'Monthly notification budget almost used',
          detail: `${Math.floor((s.monthlyUsedMinor / s.monthlyBudgetMinor) * 100)} % of this month's budget is used.`,
          view: 'wallet',
        });
      }
      if (!f.lowBalanceAlert.enabled && input.access.billingManage) {
        out.push({ code: 'LOW_BALANCE_ALERT_OFF', severity: 'info', title: 'No low-balance alert set', detail: 'Get told before the wallet runs out.', view: 'wallet' });
      }
    }
    const c = input.channels;
    if (c) {
      const wa = c.whatsapp.workspace;
      if (wa && ['ERROR', 'NEEDS_REAUTH'].includes(String(wa.status))) {
        out.push({ code: 'WHATSAPP_CREDENTIALS', severity: 'critical', title: 'Your WhatsApp connection needs attention', detail: wa.lastError || 'Meta refused the stored credentials. Replace the access token.', view: 'channels' });
      }
      if (wa?.webhook.state === 'ERROR') out.push({ code: 'WEBHOOK_ERROR', severity: 'warning', title: 'WhatsApp webhook calls are failing', detail: 'Delivery receipts may not arrive. Check the callback URL and app secret in Meta.', view: 'channels' });
      if (wa && wa.webhook.state === 'VERIFICATION_PENDING') out.push({ code: 'WEBHOOK_PENDING', severity: 'info', title: 'WhatsApp webhook not verified yet', detail: 'Paste the callback URL and verify token into your Meta app.', view: 'channels' });
      if (wa && wa.templates.approved > 0 && wa.mappedEvents === 0) out.push({ code: 'TEMPLATES_UNMAPPED', severity: 'warning', title: 'No WhatsApp templates are mapped', detail: 'Map approved templates to notifications so your number can send them.', view: 'templates' });
      if (c.whatsapp.route?.primary === 'NONE') out.push({ code: 'WHATSAPP_NO_SENDER', severity: 'critical', title: 'No WhatsApp sender can be used', detail: c.whatsapp.route.blockedReason || 'Connect your number or choose the official sender.', view: 'channels' });
      if (c.email.route?.primary === 'NONE') out.push({ code: 'EMAIL_NO_SENDER', severity: 'critical', title: 'No email sender can be used', detail: c.email.route.blockedReason || 'Connect your SMTP server or choose the official sender.', view: 'channels' });
      const smtp = c.email.workspace;
      if (smtp && ['ERROR', 'NEEDS_REAUTH'].includes(String(smtp.status))) out.push({ code: 'SMTP_ERROR', severity: 'warning', title: 'Your SMTP server is failing', detail: smtp.lastError || 'Test the connection and update the password.', view: 'channels' });
      if (c.whatsapp.official.emergencyStopped || c.email.official.emergencyStopped) out.push({ code: 'PLATFORM_STOP', severity: 'info', title: 'The platform paused a channel', detail: 'An emergency stop is active for email or WhatsApp. Messages on that channel are held back.', view: 'channels' });
    }
    const d = input.delivery;
    if (d && d.failed > 0) out.push({ code: 'FAILED_DELIVERIES', severity: d.failed > 20 ? 'warning' : 'info', title: `${d.failed} notification${d.failed === 1 ? '' : 's'} failed in 30 days`, detail: 'Open the delivery log to see the reasons and retry the safe ones.', view: 'deliveries', query: { status: 'FAILED' } });
    if (d && d.unknownOutcome > 0) out.push({ code: 'UNKNOWN_OUTCOMES', severity: 'warning', title: `${d.unknownOutcome} send${d.unknownOutcome === 1 ? ' has' : 's have'} an unknown result`, detail: 'The provider did not answer in time. Resolve them so held funds are charged or released.', view: 'deliveries', query: { status: 'UNKNOWN_OUTCOME' } });
    for (const q of input.quotas || []) {
      if (q.percent !== null && q.percent >= 80) {
        out.push({ code: `QUOTA_${q.channel}`, severity: q.percent >= 100 ? 'critical' : 'warning', title: `${q.channel} quota ${q.percent >= 100 ? 'used up' : `at ${q.percent} %`}`, detail: `${q.sentThisMonth} of ${q.monthlyLimit} this month.`, view: 'policies' });
      }
    }
    const rank = { critical: 0, warning: 1, info: 2 };
    return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
  }

  // ---- sender modes -----------------------------------------------------------------------------------------

  async senderModes(userId: string, workspaceId: string) {
    const access = await this.requireAny(userId, workspaceId);
    const [wa, email, rates] = await Promise.all([
      this.plan(workspaceId, 'WHATSAPP'),
      this.plan(workspaceId, 'EMAIL'),
      this.prisma.usageRate.findMany({ where: { metric: { in: [METERS.WHATSAPP, METERS.EMAIL] } } }),
    ]);
    const rate = (m: string) => {
      const r = rates.find((x) => x.metric === m);
      return r && r.isActive && r.amountMinor > 0 ? { amountMinor: r.amountMinor, unitSize: r.unitSize, currency: r.currency } : null;
    };
    return {
      canManage: access.notificationsManage,
      canAuthorizeCharges: access.billingManage,
      whatsapp: { route: wa, officialRate: rate(METERS.WHATSAPP), options: await this.modeOptions(workspaceId, 'WHATSAPP') },
      email: { route: email, officialRate: rate(METERS.EMAIL), options: await this.modeOptions(workspaceId, 'EMAIL') },
    };
  }

  /** Which modes this workspace may pick, and why not when it may not. */
  private async modeOptions(workspaceId: string, channel: Channel) {
    const key = channel === 'EMAIL' ? 'SMTP' : 'WHATSAPP_CLOUD';
    const [policy, conn] = await Promise.all([
      this.prisma.integrationProviderPolicy.findUnique({ where: { providerKey: key } }),
      this.prisma.integrationConnection.findFirst({
        where: { workspaceId, providerKey: key, scope: 'WORKSPACE', status: { in: ['CONNECTED', 'ERROR'] }, isEnabled: true },
        select: { id: true },
      }),
    ]);
    const ownAllowed = Boolean(policy?.isEnabled !== false && policy?.allowWorkspaceConnections !== false);
    const officialAllowed = !(policy?.requireOwnCredentials && policy?.isEnabled);
    const label = channel === 'EMAIL' ? 'SMTP server' : 'WhatsApp Business number';
    return SENDER_MODES.map((mode) => {
      let reason: string | null = null;
      if (mode === 'INTELLIX_OFFICIAL' && !officialAllowed) reason = `This platform requires your own ${label}.`;
      if (mode !== 'INTELLIX_OFFICIAL' && !ownAllowed) reason = `The platform does not allow workspaces to connect their own ${label}.`;
      else if (mode !== 'INTELLIX_OFFICIAL' && !conn) reason = `Connect your ${label} first.`;
      if (mode === 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK' && !reason) {
        if (!officialAllowed) reason = 'The platform does not allow the official sender for this workspace.';
        else if (policy?.fallbackPolicy === 'NEVER_FALLBACK') reason = 'The platform does not allow falling back to the official sender.';
      }
      return { mode, available: reason === null, reason };
    });
  }

  async updateSenderMode(
    userId: string,
    workspaceId: string,
    dto: { channel: Channel; mode: SenderMode; acknowledgeCharges?: boolean },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.NOTIFICATIONS_MANAGE, { workspaceId });
    if (!['EMAIL', 'WHATSAPP'].includes(dto.channel) || !SENDER_MODES.includes(dto.mode)) {
      throw new BadRequestException({ code: 'VALIDATION_FAILED', message: 'Choose a channel and a sender mode.' });
    }
    const option = (await this.modeOptions(workspaceId, dto.channel)).find((o) => o.mode === dto.mode)!;
    if (!option.available) {
      throw new BadRequestException({
        code: dto.mode === 'INTELLIX_OFFICIAL' ? 'OFFICIAL_SENDER_NOT_ALLOWED' : 'SENDER_MODE_NOT_AVAILABLE',
        message: option.reason,
        fieldIssues: [{ field: 'mode', message: option.reason }],
      });
    }
    // A mode that may use the paid official sender needs someone who can authorize spending, and an explicit
    // acknowledgement of the price shown to them (never enabled silently)
    if (dto.mode !== 'WORKSPACE_OWN') {
      const rate = await this.prisma.usageRate.findUnique({ where: { metric: METERS[dto.channel] } });
      const chargeable = Boolean(rate?.isActive && rate.amountMinor > 0);
      if (chargeable) {
        const canPay = await this.authz.can(userId, PermissionKey.BILLING_MANAGE, { workspaceId }).catch(() => false);
        if (!canPay) {
          throw new ForbiddenException({
            code: 'BILLING_AUTHORIZATION_REQUIRED',
            message: 'This sender can charge the wallet. Ask someone with billing management rights to turn it on.',
          });
        }
        if (dto.acknowledgeCharges !== true) {
          throw new BadRequestException({
            code: 'CHARGES_NOT_ACKNOWLEDGED',
            message: `Official messages cost ${rate!.amountMinor} ${rate!.currency} minor units per ${rate!.unitSize} message(s) after included allowance. Confirm to continue.`,
            rate: { amountMinor: rate!.amountMinor, unitSize: rate!.unitSize, currency: rate!.currency },
          });
        }
      }
    }
    const field = dto.channel === 'EMAIL' ? 'emailSenderMode' : 'whatsappSenderMode';
    const before = await this.prisma.notificationWorkspaceSetting.findUnique({ where: { workspaceId } });
    await this.prisma.notificationWorkspaceSetting.upsert({
      where: { workspaceId },
      create: { workspaceId, [field]: dto.mode, updatedBy: userId },
      update: { [field]: dto.mode, updatedBy: userId },
    });
    await this.auditLog
      ?.logEvent({
        userId,
        workspaceId,
        action: 'NOTIFICATION_SENDER_MODE_CHANGED',
        resourceType: 'notification_sender_mode',
        resourceId: `${workspaceId}:${dto.channel}`,
        previousValues: { mode: (before as Record<string, unknown> | null)?.[field] ?? null },
        newValues: { mode: dto.mode, chargesAcknowledged: dto.acknowledgeCharges === true },
      })
      .catch(() => undefined);
    return this.senderModes(userId, workspaceId);
  }

  // ---- analytics --------------------------------------------------------------------------------------------

  async analytics(userId: string, workspaceId: string, rawDays?: number) {
    const access = await this.access(userId, workspaceId);
    if (!access.logs) {
      throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'You need permission to view notification logs.' });
    }
    const days = Math.min(90, Math.max(7, Number(rawDays) || 30));
    const now = new Date();
    const since = new Date(now.getTime() - days * DAY);
    const sinceSql = Prisma.sql`${since.toISOString()}::timestamp`;
    const [trend, bySender, errors, latency, fallbacks] = await Promise.all([
      this.prisma.$queryRaw<Array<{ day: Date; status: string; n: bigint }>>`
        SELECT date_trunc('day', created_at) AS day, status, count(*)::bigint AS n
        FROM notification_deliveries
        WHERE workspace_id = ${workspaceId} AND created_at >= ${sinceSql}
        GROUP BY 1, 2 ORDER BY 1`,
      this.prisma.notificationDelivery.groupBy({
        by: ['channel', 'actualSender', 'isWorkspaceOwnedChannel', 'billingMode'],
        where: { workspaceId, createdAt: { gte: since }, status: { in: [...ACCEPTED, ...DELIVERED, 'UNKNOWN_OUTCOME'] } },
        _count: { _all: true },
        _sum: { billingAmountMinor: true },
      }),
      this.prisma.notificationDelivery.groupBy({
        by: ['channel', 'errorCode'],
        where: { workspaceId, createdAt: { gte: since }, status: { in: ['FAILED', 'SUPPRESSED', 'UNKNOWN_OUTCOME'] }, errorCode: { not: null } },
        _count: { _all: true },
        orderBy: { _count: { errorCode: 'desc' } },
        take: 12,
      }),
      this.prisma.$queryRaw<Array<{ channel: string; p50: number | null; n: bigint }>>`
        SELECT channel, percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (sent_at - created_at))) AS p50, count(*)::bigint AS n
        FROM notification_deliveries
        WHERE workspace_id = ${workspaceId} AND created_at >= ${sinceSql} AND sent_at IS NOT NULL AND sent_at >= created_at
          AND scheduled_for IS NULL
        GROUP BY channel`,
      this.prisma.notificationDelivery.count({ where: { workspaceId, createdAt: { gte: since }, fallbackReason: { not: null } } }),
    ]);

    const dayMap = new Map<string, Record<string, number>>();
    for (const r of trend) {
      const k = new Date(r.day).toISOString().slice(0, 10);
      const bucket = dayMap.get(k) || { delivered: 0, accepted: 0, failed: 0, suppressed: 0, queued: 0, other: 0 };
      const n = Number(r.n);
      if (DELIVERED.includes(r.status)) bucket.delivered += n;
      else if (ACCEPTED.includes(r.status)) bucket.accepted += n;
      else if (['FAILED', 'EXPIRED'].includes(r.status)) bucket.failed += n;
      else if (['SUPPRESSED', 'CANCELLED'].includes(r.status)) bucket.suppressed += n;
      else if (QUEUED.includes(r.status)) bucket.queued += n;
      else bucket.other += n;
      dayMap.set(k, bucket);
    }
    const series = [];
    for (let t = since.getTime(); t <= now.getTime(); t += DAY) {
      const k = new Date(t).toISOString().slice(0, 10);
      series.push({ date: k, ...(dayMap.get(k) || { delivered: 0, accepted: 0, failed: 0, suppressed: 0, queued: 0, other: 0 }) });
    }

    const senderRows = bySender.map((r) => {
      const own = r.actualSender ? r.actualSender === 'WORKSPACE_OWN' : r.isWorkspaceOwnedChannel;
      return {
        channel: r.channel,
        sender: own ? 'WORKSPACE_OWN' : r.channel === 'EMAIL' || r.channel === 'WHATSAPP' ? 'INTELLIX_OFFICIAL' : 'PLATFORM',
        billingMode: r.billingMode || 'UNRECORDED',
        count: r._count._all,
        costMinor: access.billing ? r._sum.billingAmountMinor || 0 : null,
      };
    });

    // Reconciliation: delivery-recorded charges against settled NOTIFICATION holds over the same window
    let reconciliation = null;
    if (access.billing) {
      const holds = await this.prisma.walletHold.aggregate({
        where: { workspaceId, scope: 'NOTIFICATION', status: 'COMMITTED', settledAt: { gte: since } },
        _sum: { committedMinor: true },
        _count: { _all: true },
      });
      const released = await this.prisma.walletHold.count({ where: { workspaceId, scope: 'NOTIFICATION', status: { in: ['RELEASED', 'EXPIRED'] }, settledAt: { gte: since } } });
      const recorded = await this.prisma.notificationDelivery.aggregate({
        where: { workspaceId, billingMode: 'PLATFORM_PROVIDED', walletTransactionRef: { not: null }, sentAt: { gte: since } },
        _sum: { billingAmountMinor: true },
      });
      const fromHolds = holds._sum.committedMinor || 0;
      const fromDeliveries = recorded._sum.billingAmountMinor || 0;
      reconciliation = {
        settledHoldsMinor: fromHolds,
        settledHolds: holds._count._all,
        releasedHolds: released,
        deliveryChargesMinor: fromDeliveries,
        differenceMinor: fromHolds - fromDeliveries,
        // Window edges can differ by a hold settled just before/after its delivery row; small gaps are expected
        note: 'Settled holds are the authoritative charge. Deliveries settled around the window edge can make a small difference.',
      };
    }

    return {
      windowDays: days,
      from: since.toISOString(),
      to: now.toISOString(),
      series,
      bySender: senderRows,
      fallbackCount: fallbacks,
      errors: errors.map((e) => ({ channel: e.channel, errorCode: e.errorCode, count: e._count._all })),
      latency: latency.map((l) => ({ channel: l.channel, medianSeconds: l.p50 === null ? null : Math.round(Number(l.p50) * 10) / 10, sample: Number(l.n) })),
      reconciliation,
      costVisible: access.billing,
    };
  }

  // ---- delivery detail --------------------------------------------------------------------------------------

  async deliveryDetail(userId: string, workspaceId: string, deliveryId: string) {
    const access = await this.access(userId, workspaceId);
    if (!access.logs) throw new ForbiddenException({ code: 'PERMISSION_DENIED', message: 'You need permission to view notification logs.' });
    const row = await this.prisma.notificationDelivery.findFirst({
      where: { id: deliveryId, workspaceId },
      include: { attempts: { orderBy: { attemptNumber: 'asc' } } },
    });
    if (!row) throw new NotFoundException({ code: 'DELIVERY_NOT_FOUND', message: 'Delivery not found.' });
    const hold = access.billing && row.holdReference ? await this.prisma.walletHold.findUnique({ where: { reference: row.holdReference } }) : null;
    const failover = row.fallbackFromDeliveryId
      ? await this.prisma.notificationDelivery.findFirst({ where: { id: row.fallbackFromDeliveryId, workspaceId }, select: { id: true, channel: true, status: true, errorCode: true } })
      : null;
    const failoverChildren = await this.prisma.notificationDelivery.findMany({
      where: { fallbackFromDeliveryId: row.id, workspaceId },
      select: { id: true, channel: true, status: true },
    });
    const own = row.actualSender ? row.actualSender === 'WORKSPACE_OWN' : row.isWorkspaceOwnedChannel;
    const retryable = ['FAILED', 'EXPIRED'].includes(row.status);
    return {
      id: row.id,
      eventKey: row.eventKey,
      channel: row.channel,
      status: row.status,
      priority: row.priority,
      recipient: row.recipientMasked,
      subject: row.subject ? row.subject.slice(0, 200) : null,
      correlationId: row.correlationId,
      createdAt: row.createdAt.toISOString(),
      scheduledFor: row.scheduledFor?.toISOString() ?? null,
      sentAt: row.sentAt?.toISOString() ?? null,
      deliveredAt: row.deliveredAt?.toISOString() ?? null,
      failedAt: row.failedAt?.toISOString() ?? null,
      // Provider acceptance is not delivery: only a receipt moves a message to DELIVERED/READ
      providerAccepted: Boolean(row.sentAt) || ['ACCEPTED', 'SENT', 'DELIVERED', 'READ'].includes(row.status),
      deliveryConfirmed: ['DELIVERED', 'READ'].includes(row.status),
      route: {
        requestedSenderMode: row.senderMode,
        actualSender: row.channel === 'EMAIL' || row.channel === 'WHATSAPP' ? (row.actualSender ?? (own ? 'WORKSPACE_OWN' : row.sentAt ? 'INTELLIX_OFFICIAL' : null)) : 'PLATFORM',
        providerKey: row.providerKey,
        fallbackReason: row.fallbackReason,
        isFailover: row.isFailover,
        failoverFrom: failover,
        failoverTo: failoverChildren,
      },
      template: { id: row.templateId, version: row.templateVersion },
      error: row.errorCode ? { category: row.errorCategory, code: row.errorCode, message: row.errorMessage ? String(row.errorMessage).slice(0, 300) : null } : null,
      attempts: row.attempts.map((a) => ({
        number: a.attemptNumber,
        status: a.status,
        providerKey: a.providerKey,
        responseCode: a.responseCode,
        errorCategory: a.errorCategory,
        errorMessage: a.errorMessage ? String(a.errorMessage).slice(0, 300) : null,
        durationMs: a.durationMs,
        at: a.createdAt.toISOString(),
      })),
      billing: access.billing
        ? {
            mode: row.billingMode,
            amountMinor: row.billingAmountMinor,
            currency: row.billingCurrency,
            walletTransactionRef: row.walletTransactionRef,
            authorization: hold
              ? { reference: hold.reference, status: hold.status, heldMinor: hold.amountMinor, committedMinor: hold.committedMinor, settledAt: hold.settledAt?.toISOString() ?? null }
              : null,
          }
        : null,
      actions: {
        // Retry only failed messages; an unknown outcome needs a decision instead (it may have been sent)
        retry: access.retry && retryable,
        resolveUnknown: access.retry && row.status === 'UNKNOWN_OUTCOME',
      },
    };
  }
}

function safeJson(v: string | null | undefined): Record<string, any> {
  try {
    return v ? JSON.parse(v) : {};
  } catch {
    return {};
  }
}
