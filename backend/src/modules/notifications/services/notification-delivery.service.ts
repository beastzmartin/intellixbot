import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformSettingsService } from '../../saas/core/platform-settings.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { maskSecret } from '../../integrations/integration-crypto.util';
import { escapeHtmlText, sanitizeEmailUrl } from '../../../common/utils/html-sanitizer';
import { OutboxService } from '../../events/services/outbox.service';
import { RoutePlan, SenderMode, channelRouterRegistry } from '../../integrations-hub/core/channel-router.registry';
import { CentralWalletService } from '../../saas/core/central-wallet.service';
import { NotificationProviderService } from './notification-provider.service';
import { MobilePushMessage, PushTransportService } from './push-transport.service';
import { NotificationUsageService, QuotaCheckResult } from './notification-usage.service';
import { NotificationTemplateService } from './notification-template.service';
import { NotificationPolicyService } from './notification-policy.service';
import { NotificationAuditService } from './notification-audit.service';
import { NotificationEscalationService } from './notification-escalation.service';
import { NotificationRecipientService } from './notification-recipient.service';
import { NotificationDispatchGuardService } from './notification-dispatch-guard.service';
import { normalizeNotificationEventKey } from '../constants/notification-event-registry';
import {
  acquireSystemLease,
  createWorkerInstanceId,
  recordWorkerTelemetry,
  sanitizeWorkerError,
} from '../../../core/database/worker-lease.util';
import { NotificationChannelType, NotificationDispatchContext } from '../constants/notification.types';

export interface EnqueueDeliveryInput {
  notificationId?: string | null;
  workspaceId?: string | null;
  userId?: string | null;
  eventKey: string;
  eventId?: string | null;
  correlationId?: string | null;
  idempotencyKey: string;
  ruleId?: string | null;
  escalationId?: string | null;
  channel: NotificationChannelType;
  templateId?: string | null;
  templateVersion?: number | null;
  resourceType?: string | null;
  resourceId?: string | null;
  recipientAddress?: string | null;
  subject?: string | null;
  payload: Record<string, any>;
  priority?: string;
  scheduledFor?: Date | null;
  maxRetries?: number;
  fallbackFromDeliveryId?: string | null;
  isFailover?: boolean;
}

/** How one official send was authorized before dispatch (DEC-353). */
interface OfficialAuthorization {
  kind: 'FREE' | 'INCLUDED' | 'HOLD' | 'ALREADY_COMMITTED';
  /** Hold reference (HOLD), included-allowance reference (INCLUDED) or usage reference (FREE). */
  ref: string | null;
  amountMinor: number;
  currency: string | null;
}

interface DeliveryBilling {
  proceed: boolean;
  alreadySent?: boolean;
  heldRef: string | null;
  meterKey: string | null;
  billingMode: 'FREE' | 'INCLUDED' | 'WORKSPACE_OWNED' | 'PLATFORM_PROVIDED';
  /** The workspace's own account is the primary sender for this attempt. */
  isWorkspaceOwnedChannel: boolean;
  amountMinor: number;
  currency: string | null;
  /** The official sender may be used on this attempt (only true with an authorization in `officialAuth`). */
  allowPlatform: boolean;
  officialAuth: OfficialAuthorization | null;
  senderMode: SenderMode | null;
  /** Why an allowed official fallback was not authorized (wallet refused). */
  fallbackRefusal?: string;
  /** When quota was reserved for this attempt; released if nothing goes out. */
  quotaReservedAt?: Date | null;
}

interface SettledBilling {
  billingMode: string;
  isWorkspaceOwnedChannel: boolean;
  holdReference: string | null;
  billingAmountMinor: number;
  billingCurrency: string | null;
  walletTransactionRef: string | null;
  actualSender: 'INTELLIX_OFFICIAL' | 'WORKSPACE_OWN' | null;
  fallbackReason: string | null;
}

@Injectable()
export class NotificationDeliveryService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(NotificationDeliveryService.name);
  private readonly workerId = `worker-${process.pid}-${crypto.randomUUID().slice(0, 6)}`;
  private workerTimer: NodeJS.Timeout | null = null;
  private isTicking = false;
  private deferredDispatcher?: (ctx: NotificationDispatchContext, scheduleMeta?: any) => Promise<any>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly secretBox: SecretBoxService,
    private readonly outbox: OutboxService,
    private readonly providers: NotificationProviderService,
    private readonly pushTransport: PushTransportService,
    private readonly usage: NotificationUsageService,
    private readonly policy: NotificationPolicyService,
    private readonly audit: NotificationAuditService,
    private readonly escalation: NotificationEscalationService,
    @Optional() @Inject(PlatformSettingsService) private readonly platformSettings?: PlatformSettingsService,
    @Optional() private readonly recipients?: NotificationRecipientService,
    @Optional() private readonly centralWallet?: CentralWalletService,
    @Optional() private readonly dispatchGuard?: NotificationDispatchGuardService,
    @Optional() private readonly templates?: NotificationTemplateService,
  ) { }

  private meterKeyForChannel(channel: string): string | null {
    switch (channel) {
      case 'EMAIL':
        return 'platform_email_messages';
      case 'WHATSAPP':
        return 'whatsapp_messages';
      case 'WEB_PUSH':
      case 'MOBILE_PUSH':
        return 'platform_push_messages';
      default:
        return null;
    }
  }

  /**
   * Authorizes one official (Intellix.Bot) send before it is dispatched: free, included allowance, or a wallet hold.
   * Nothing is sent on the official sender without one of these (DEC-353). Idempotent by `holdRef`.
   */
  private async authorizeOfficial(
    row: any,
    meterKey: string,
    holdRef: string,
    metadata: Record<string, unknown>,
  ): Promise<
    | { ok: true; auth: OfficialAuthorization }
    | { ok: false; status: string; detail: string; currency: string | null }
  > {
    if (!this.centralWallet) {
      return { ok: true, auth: { kind: 'FREE', ref: null, amountMinor: 0, currency: null } };
    }
    const now = new Date();
    let effectiveRef = holdRef;
    if (this.prisma.walletHold && typeof (this.prisma.walletHold as any).findUnique === 'function') {
      const existing = await (this.prisma.walletHold as any)
        .findUnique({ where: { reference: holdRef } })
        .catch(() => null);
      if (existing) {
        if (existing.status === 'HELD' && existing.workspaceId === row.workspaceId) {
          if (existing.expiresAt && new Date(existing.expiresAt).getTime() > now.getTime()) {
            await this.centralWallet
              .extendHold(existing.reference, new Date(now.getTime() + 10 * 60_000))
              .catch(() => null);
            return {
              ok: true,
              auth: {
                kind: 'HOLD',
                ref: existing.reference,
                amountMinor: existing.amountMinor,
                currency: existing.currency,
              },
            };
          }
          await this.centralWallet.release(existing.reference).catch(() => null);
          effectiveRef = `${holdRef}:r${crypto.randomUUID().slice(0, 6)}`;
        } else if (existing.status === 'COMMITTED' && existing.workspaceId === row.workspaceId) {
          return {
            ok: true,
            auth: {
              kind: 'ALREADY_COMMITTED',
              ref: existing.reference,
              amountMinor: existing.committedMinor ?? existing.amountMinor,
              currency: existing.currency,
            },
          };
        } else if (existing.status === 'RELEASED' || existing.status === 'EXPIRED') {
          effectiveRef = `${holdRef}:r${crypto.randomUUID().slice(0, 6)}`;
        }
      }
    }

    let quote = await this.centralWallet.quote(row.workspaceId, meterKey, 1, now);
    if (quote.kind === 'INCLUDED') {
      const consumed = await this.centralWallet.consumeIncluded(row.workspaceId, meterKey, 1, effectiveRef, now);
      if (consumed) return { ok: true, auth: { kind: 'INCLUDED', ref: effectiveRef, amountMinor: 0, currency: quote.currency } };
      const rate = await this.prisma.usageRate.findUnique({ where: { metric: meterKey } });
      if (rate?.isActive && rate.amountMinor > 0) {
        quote = {
          ...quote,
          kind: 'CHARGEABLE',
          unitPriceMinor: rate.amountMinor,
          unitSize: rate.unitSize,
          amountMinor: Math.ceil(rate.amountMinor / Math.max(1, rate.unitSize)),
          currency: rate.currency,
          priceVersion: rate.updatedAt.toISOString(),
        };
      } else {
        quote = { ...quote, kind: 'FREE', unitPriceMinor: 0, unitSize: 1, amountMinor: 0 };
      }
    }
    if (quote.kind === 'FREE' || quote.amountMinor <= 0) {
      return { ok: true, auth: { kind: 'FREE', ref: effectiveRef, amountMinor: 0, currency: quote.currency } };
    }
    const res = await this.centralWallet.reserve(
      row.workspaceId,
      {
        reference: effectiveRef,
        quote,
        scope: 'NOTIFICATION',
        expiresAt: new Date(now.getTime() + 10 * 60_000),
        metadata: { deliveryId: row.id, eventKey: row.eventKey, channel: row.channel, meterKey, ...metadata },
      },
      now,
    );
    if (res.status === 'HELD' || (res.status === 'DUPLICATE' && res.hold.status === 'HELD')) {
      return { ok: true, auth: { kind: 'HOLD', ref: effectiveRef, amountMinor: quote.amountMinor, currency: quote.currency } };
    }
    if (res.status === 'DUPLICATE' && res.hold?.status === 'COMMITTED') {
      return {
        ok: true,
        auth: {
          kind: 'ALREADY_COMMITTED',
          ref: effectiveRef,
          amountMinor: res.hold.committedMinor ?? quote.amountMinor,
          currency: res.hold.currency ?? quote.currency,
        },
      };
    }
    return {
      ok: false,
      status: res.status === 'DUPLICATE' ? 'HOLD_ALREADY_SETTLED' : res.status,
      detail: (res as { detail?: string }).detail || `The wallet did not authorize this send (${res.status}).`,
      currency: quote.currency,
    };
  }

  /** Gives back an official authorization that was not used. Safe to call twice. */
  private async releaseOfficial(row: any, meterKey: string | null, auth: OfficialAuthorization | null): Promise<void> {
    if (!auth?.ref || !this.centralWallet) return;
    if (auth.kind === 'ALREADY_COMMITTED') return;
    if (auth.kind === 'HOLD') await this.centralWallet.release(auth.ref).catch(() => null);
    else if (auth.kind === 'INCLUDED' && meterKey && row.workspaceId) {
      await this.centralWallet.restoreIncluded(row.workspaceId, meterKey, 1, auth.ref).catch(() => null);
    }
  }

  /** Settles an official authorization for a message the official sender accepted. Exactly once per reference. */
  private async settleOfficial(row: any, meterKey: string | null, auth: OfficialAuthorization) {
    if ((auth.kind === 'HOLD' || auth.kind === 'ALREADY_COMMITTED') && auth.ref && this.centralWallet) {
      const c = auth.kind === 'HOLD' ? await this.centralWallet.commit(auth.ref, 1).catch(() => null) : null;
      const txn = row.workspaceId
        ? await this.prisma.walletTransaction
          .findFirst({ where: { workspaceId: row.workspaceId, reference: { startsWith: `hold:${auth.ref}` } }, select: { id: true } })
          .catch(() => null)
        : null;
      return {
        billingMode: 'PLATFORM_PROVIDED',
        holdReference: auth.ref,
        billingAmountMinor: (c as any)?.hold?.committedMinor ?? auth.amountMinor,
        billingCurrency: (c as any)?.hold?.currency ?? auth.currency,
        walletTransactionRef: txn?.id ?? auth.ref,
      };
    }
    if (auth.kind === 'FREE' && auth.ref && meterKey && this.centralWallet && row.workspaceId) {
      await this.centralWallet.recordUsage(row.workspaceId, meterKey, 1, auth.ref).catch(() => null);
    }
    return {
      billingMode: auth.kind === 'INCLUDED' ? 'INCLUDED' : 'FREE',
      holdReference: auth.ref,
      billingAmountMinor: 0,
      billingCurrency: auth.currency,
      walletTransactionRef: null,
    };
  }

  /**
   * Decides, before anything is sent, who may carry this attempt and authorizes the official sender when it may be
   * used (DEC-353, fixes the free-fallback bypass):
   * - Own channel first: no charge. The official sender is allowed only as an explicit fallback AND only when its
   *   authorization succeeded here. A refused authorization never stops the own-channel send.
   * - Official sender: authorized here or the attempt is suppressed (with the in-app copy, as before).
   * - Nobody may carry it (own-only mode without a connection, or the platform requires own credentials): fails.
   */
  private async prepareChannelBilling(row: any, payload: Record<string, any>, plan: RoutePlan | null): Promise<DeliveryBilling> {
    const meterKey = this.meterKeyForChannel(row.channel);
    const free = (extra: Partial<DeliveryBilling> = {}): DeliveryBilling => ({
      proceed: true,
      heldRef: null,
      meterKey: null,
      billingMode: 'FREE',
      isWorkspaceOwnedChannel: false,
      amountMinor: 0,
      currency: null,
      allowPlatform: true,
      officialAuth: null,
      senderMode: plan?.mode ?? null,
      ...extra,
    });
    if (!meterKey || !row.workspaceId || payload.bypassQuota) {
      return free();
    }
    const attempt = Number(row.retryCount || 0) + 1;

    if (plan?.primary === 'NONE') {
      await this.markDeliveryTerminal(row, 'FAILED', 'CONFIG', 'WORKSPACE_CHANNEL_REQUIRED', plan.blockedReason || 'No sender may carry this message.');
      return free({ proceed: false, meterKey });
    }

    if (plan?.primary === 'WORKSPACE') {
      const own: DeliveryBilling = {
        proceed: true,
        heldRef: null,
        meterKey,
        billingMode: 'WORKSPACE_OWNED',
        isWorkspaceOwnedChannel: true,
        amountMinor: 0,
        currency: null,
        allowPlatform: false,
        officialAuth: null,
        senderMode: plan.mode,
      };
      if (!plan.fallbackPermitted || payload.platformChargeAllowed === false) return own;
      // Fallback is allowed: authorize it now, before the own channel is tried, so it can never go out unpaid
      const fb = await this.authorizeOfficial(row, meterKey, `notif-fb:${row.id}:a${attempt}`, { fallback: true });
      if (!fb.ok) {
        this.logger.log(`Official fallback not authorized for delivery ${row.id} (${fb.status}); own channel only.`);
        return { ...own, fallbackRefusal: fb.status };
      }
      return { ...own, allowPlatform: true, officialAuth: fb.auth, heldRef: fb.auth.kind === 'HOLD' ? fb.auth.ref : null };
    }

    if (payload.platformChargeAllowed === false) {
      // Automation deliveries (DEC-215): only free platform use; never a hold, an allowance or a charge
      const q = this.centralWallet ? await this.centralWallet.quote(row.workspaceId, meterKey, 1).catch(() => null) : null;
      if (row.channel === 'EMAIL' || row.channel === 'WHATSAPP' || (q && q.kind !== 'FREE')) {
        await this.markDeliveryTerminal(row, 'SUPPRESSED', 'BILLING', 'PLATFORM_CHARGE_NOT_AUTHORIZED',
          'This automation may not use a paid platform channel; connect the workspace\'s own account.');
        return free({ proceed: false, meterKey });
      }
      return free({ meterKey, currency: q?.currency ?? null });
    }

    const defaultHoldRef = `notif:${row.id}:a${attempt}`;
    let candidateHoldRef = row.holdReference || defaultHoldRef;
    if (
      row.holdReference &&
      this.centralWallet &&
      typeof (this.prisma.walletHold as any)?.findUnique === 'function'
    ) {
      const existingHold = await (this.prisma.walletHold as any)
        .findUnique({ where: { reference: row.holdReference } })
        .catch(() => null);
      if (existingHold?.status === 'COMMITTED') {
        const priorAccepted =
          typeof (this.prisma as any).notificationDeliveryAttempt?.findFirst === 'function'
            ? await (this.prisma as any).notificationDeliveryAttempt
                .findFirst({ where: { deliveryId: row.id, status: 'ACCEPTED' }, select: { id: true, providerMessageId: true } })
                .catch(() => null)
            : null;
        if (priorAccepted) {
          const txn = await this.prisma.walletTransaction
            .findFirst({
              where: { workspaceId: row.workspaceId, reference: { startsWith: `hold:${existingHold.reference}` } },
              select: { id: true },
            })
            .catch(() => null);
          await this.prisma.notificationDelivery
            .update({
              where: { id: row.id },
              data: {
                status: 'ACCEPTED',
                providerMessageId: row.providerMessageId || priorAccepted.providerMessageId || null,
                billingMode: 'PLATFORM_PROVIDED',
                holdReference: existingHold.reference,
                billingAmountMinor: existingHold.committedMinor ?? existingHold.amountMinor,
                billingCurrency: existingHold.currency,
                walletTransactionRef: txn?.id ?? existingHold.reference,
                sentAt: row.sentAt || new Date(),
                lockedBy: null,
                lockedAt: null,
              },
            })
            .catch(() => null);
          return free({ proceed: false, alreadySent: true, heldRef: existingHold.reference, meterKey });
        }
      } else if (existingHold?.status === 'RELEASED' || existingHold?.status === 'EXPIRED') {
        candidateHoldRef = defaultHoldRef !== row.holdReference ? defaultHoldRef : `${defaultHoldRef}:r${crypto.randomUUID().slice(0, 6)}`;
      }
    }

    const res = await this.authorizeOfficial(row, meterKey, candidateHoldRef, {});
    if (res.ok) {
      const auth = res.auth;
      const persistedHoldRef = auth.ref || candidateHoldRef;
      if (auth.kind === 'HOLD' || auth.kind === 'ALREADY_COMMITTED') {
        await this.prisma.notificationDelivery
          .update({
            where: { id: row.id },
            data: {
              billingMode: 'PLATFORM_PROVIDED',
              isWorkspaceOwnedChannel: false,
              holdReference: persistedHoldRef,
              billingAmountMinor: auth.amountMinor,
              billingCurrency: auth.currency,
            },
          })
          .catch(() => null);
      }
      return {
        proceed: true,
        heldRef: persistedHoldRef,
        meterKey,
        billingMode: auth.kind === 'HOLD' || auth.kind === 'ALREADY_COMMITTED' ? 'PLATFORM_PROVIDED' : auth.kind,
        isWorkspaceOwnedChannel: false,
        amountMinor: auth.amountMinor,
        currency: auth.currency,
        allowPlatform: true,
        officialAuth: auth,
        senderMode: plan?.mode ?? null,
      };
    }

    await this.prisma.notificationDelivery
      .update({
        where: { id: row.id },
        data: {
          billingMode: 'PLATFORM_PROVIDED',
          isWorkspaceOwnedChannel: false,
          holdReference: candidateHoldRef,
          billingAmountMinor: 0,
          billingCurrency: res.currency,
          senderMode: plan?.mode ?? null,
        },
      })
      .catch(() => null);
    await this.markDeliveryTerminal(row, 'SUPPRESSED', 'BILLING', res.status, res.detail);

    // A billing block never leaves the recipient with nothing: the free in-app copy still goes out
    if (row.userId && row.workspaceId && !row.isFailover && payload.fallbackToInAppOnBillingBlock !== false) {
      const existingInApp = row.eventId
        ? await this.prisma.notificationDelivery
          .findFirst({
            where: {
              eventId: row.eventId,
              userId: row.userId,
              channel: 'IN_APP',
              status: { notIn: ['CANCELLED', 'SUPPRESSED'] },
            },
            select: { id: true },
          })
          .catch(() => null)
        : null;
      if (!existingInApp) {
        await this.triggerFallback(row, 'IN_APP', payload).catch(() => null);
      }
    }
    return free({ proceed: false, meterKey, billingMode: 'PLATFORM_PROVIDED', currency: res.currency });
  }

  /**
   * Settles one attempt exactly once. `usedWorkspaceChannel` is what the provider reported: true when the
   * workspace's own account carried (or refused) the message; false when the official sender did, or when nothing
   * was sent at all.
   */
  private async settleChannelBilling(
    row: any,
    billing: DeliveryBilling,
    outcome: 'SUCCESS' | 'FAIL' | 'RETRY',
    usedWorkspaceChannel?: boolean,
  ): Promise<SettledBilling> {
    if (outcome !== 'SUCCESS' && billing.quotaReservedAt && row.workspaceId) {
      // Nothing went out on this attempt: give its quota back (a retry reserves again)
      await this.usage.releaseQuota(row.workspaceId, row.channel, billing.quotaReservedAt).catch(() => null);
      billing.quotaReservedAt = null;
    }
    const auth = billing.officialAuth;

    if (billing.isWorkspaceOwnedChannel) {
      const officialCarried = usedWorkspaceChannel === false && billing.allowPlatform && Boolean(auth);
      if (!officialCarried || outcome !== 'SUCCESS') {
        await this.releaseOfficial(row, billing.meterKey, auth);
        return {
          billingMode: 'WORKSPACE_OWNED',
          isWorkspaceOwnedChannel: true,
          holdReference: null,
          billingAmountMinor: 0,
          billingCurrency: null,
          walletTransactionRef: null,
          actualSender: officialCarried ? 'INTELLIX_OFFICIAL' : 'WORKSPACE_OWN',
          fallbackReason: officialCarried ? 'WORKSPACE_CHANNEL_FAILED' : null,
        };
      }
      const settled = await this.settleOfficial(row, billing.meterKey, auth!);
      return { ...settled, isWorkspaceOwnedChannel: false, actualSender: 'INTELLIX_OFFICIAL', fallbackReason: 'WORKSPACE_CHANNEL_FAILED' };
    }

    if (usedWorkspaceChannel) {
      // Defensive: the router chose the own channel although billing planned the official one
      await this.releaseOfficial(row, billing.meterKey, auth);
      return {
        billingMode: 'WORKSPACE_OWNED',
        isWorkspaceOwnedChannel: true,
        holdReference: null,
        billingAmountMinor: 0,
        billingCurrency: null,
        walletTransactionRef: null,
        actualSender: 'WORKSPACE_OWN',
        fallbackReason: null,
      };
    }

    if (outcome === 'SUCCESS') {
      if (auth) {
        const settled = await this.settleOfficial(row, billing.meterKey, auth);
        return { ...settled, isWorkspaceOwnedChannel: false, actualSender: billing.meterKey ? 'INTELLIX_OFFICIAL' : null, fallbackReason: null };
      }
      return {
        billingMode: billing.billingMode,
        isWorkspaceOwnedChannel: false,
        holdReference: billing.heldRef,
        billingAmountMinor: 0,
        billingCurrency: billing.currency,
        walletTransactionRef: null,
        actualSender: billing.meterKey ? 'INTELLIX_OFFICIAL' : null,
        fallbackReason: null,
      };
    }

    await this.releaseOfficial(row, billing.meterKey, auth);
    return {
      billingMode: billing.billingMode,
      isWorkspaceOwnedChannel: billing.isWorkspaceOwnedChannel,
      holdReference: null,
      billingAmountMinor: 0,
      billingCurrency: billing.currency,
      walletTransactionRef: null,
      actualSender: null,
      fallbackReason: null,
    };
  }

  /**
   * The hold to keep when the provider's answer is unknown (timeout). An own-channel timeout keeps nothing: the
   * official fallback was not used, so its authorization is given back now.
   */
  private async holdForUnknownOutcome(row: any, billing: DeliveryBilling, usedWorkspaceChannel?: boolean): Promise<string | null> {
    if (billing.isWorkspaceOwnedChannel) {
      const officialCarried = usedWorkspaceChannel === false && billing.allowPlatform && Boolean(billing.officialAuth);
      if (!officialCarried) {
        await this.releaseOfficial(row, billing.meterKey, billing.officialAuth);
        return null;
      }
      return billing.officialAuth?.kind === 'HOLD' ? billing.officialAuth.ref : null;
    }
    return billing.heldRef;
  }

  registerDeferredDispatcher(fn: (ctx: NotificationDispatchContext, scheduleMeta?: any) => Promise<any>) {
    this.deferredDispatcher = fn;
  }

  onModuleInit(): void {
    const isTest = process.env.NODE_ENV === 'test' && process.env.NOTIFICATION_WORKER_IN_TESTS !== 'true';
    if (!isTest) {
      this.workerTimer = setInterval(() => {
        this.runWorkerTick().catch((err) => {
          this.logger.warn(`Delivery worker tick failed: ${err?.message}`);
        });
      }, 5000);
      this.workerTimer.unref?.();
    }
  }

  onModuleDestroy(): void {
    if (this.workerTimer) {
      clearInterval(this.workerTimer);
      this.workerTimer = null;
    }
  }

  private sealAddress(address: string | null | undefined, deliveryId: string): string | null {
    if (!address) return null;
    try {
      return this.secretBox.seal(address, `notif_addr:${deliveryId}`);
    } catch {
      return null;
    }
  }

  private openAddress(encrypted: string | null | undefined, deliveryId: string): string | null {
    if (!encrypted) return null;
    try {
      return this.secretBox.open(encrypted, `notif_addr:${deliveryId}`);
    } catch {
      return null;
    }
  }

  private maskAddress(channel: string, address?: string | null): string {
    if (!address) return channel === 'IN_APP' ? 'in-app-inbox' : channel === 'PUSH' ? 'device-tokens' : 'no-address';
    if (address.includes('@')) {
      const [local, dom] = address.split('@');
      return `${local.slice(0, 2)}***@${dom}`;
    }
    return maskSecret(address);
  }

  async enqueueDelivery(input: EnqueueDeliveryInput) {
    const canonicalEventKey = normalizeNotificationEventKey(input.eventKey) || input.eventKey;
    const existing = await this.prisma.notificationDelivery.findUnique({
      where: { idempotencyKey: input.idempotencyKey },
    });
    if (existing) return existing;

    // Cross-alias delivery deduplication by (logical event, recipient, channel)
    if (input.eventId && input.userId && !input.isFailover) {
      const dupByEventRecipientChannel = await this.prisma.notificationDelivery
        .findFirst({
          where: {
            eventId: input.eventId,
            userId: input.userId,
            channel: input.channel,
            status: { notIn: ['CANCELLED', 'SUPPRESSED'] },
          },
        })
        .catch(() => null);
      if (dupByEventRecipientChannel) return dupByEventRecipientChannel;
    }

    const now = new Date();
    const isFuture = input.scheduledFor && input.scheduledFor.getTime() > now.getTime() + 1000;
    const preId = crypto.randomUUID();

    try {
      return await this.prisma.notificationDelivery.create({
        data: {
          id: preId,
          notificationId: input.notificationId || null,
          workspaceId: input.workspaceId || null,
          userId: input.userId || null,
          eventKey: canonicalEventKey,
          eventId: input.eventId || null,
          correlationId: input.correlationId || null,
          idempotencyKey: input.idempotencyKey,
          ruleId: input.ruleId || null,
          escalationId: input.escalationId || null,
          channel: input.channel,
          templateId: input.templateId || null,
          templateVersion: input.templateVersion ?? null,
          resourceType: input.resourceType || null,
          resourceId: input.resourceId || null,
          recipientMasked: this.maskAddress(input.channel, input.recipientAddress),
          recipientAddressEncrypted: this.sealAddress(input.recipientAddress, preId),
          subject: input.subject || null,
          payloadJson: JSON.stringify(input.payload || {}),
          priority: input.priority || 'MEDIUM',
          status: isFuture ? 'SCHEDULED' : 'PENDING',
          scheduledFor: input.scheduledFor || now,
          maxRetries: input.maxRetries ?? 4,
          fallbackFromDeliveryId: input.fallbackFromDeliveryId || null,
          isFailover: Boolean(input.isFailover),
        },
      });
    } catch (err: any) {
      if (err?.code === 'P2002') {
        return this.prisma.notificationDelivery.findUnique({
          where: { idempotencyKey: input.idempotencyKey },
        });
      }
      throw err;
    }
  }

  async createSchedule(params: {
    workspaceId?: string | null;
    userId?: string | null;
    scheduleType: string;
    eventKey: string;
    resourceType?: string | null;
    resourceId?: string | null;
    payload: Record<string, any>;
    runAt: Date;
    idempotencyKey: string;
  }) {
    const existing = await this.prisma.notificationSchedule.findUnique({
      where: { idempotencyKey: params.idempotencyKey },
    });
    if (existing) return existing;

    return this.prisma.notificationSchedule.create({
      data: {
        workspaceId: params.workspaceId || null,
        userId: params.userId || null,
        scheduleType: params.scheduleType,
        eventKey: params.eventKey,
        resourceType: params.resourceType || null,
        resourceId: params.resourceId || null,
        payloadJson: JSON.stringify(params.payload),
        runAt: params.runAt,
        status: 'PENDING',
        idempotencyKey: params.idempotencyKey,
      },
    });
  }

  async cancelSchedulesForResource(workspaceId: string, resourceType: string, resourceId: string) {
    const [sRes, dRes] = await Promise.all([
      this.prisma.notificationSchedule.updateMany({
        where: { workspaceId, resourceType, resourceId, status: 'PENDING' },
        data: { status: 'CANCELLED' },
      }),
      this.prisma.notificationDelivery.updateMany({
        where: {
          workspaceId,
          resourceType,
          resourceId,
          status: { in: ['PENDING', 'SCHEDULED', 'RETRYING'] },
        },
        data: { status: 'CANCELLED', cancelledAt: new Date() },
      }),
    ]);
    return { schedulesCancelled: sRes.count, deliveriesCancelled: dRes.count };
  }

  /**
   * Executes one claimed delivery row against the live channel transport.
   */
  async executeSingleDelivery(deliveryId: string): Promise<void> {
    const now = new Date();
    const staleLockBefore = new Date(now.getTime() - 2 * 60_000);
    let previousStatus: string | null = null;

    if (typeof (this.prisma as any).$queryRaw === 'function') {
      const nowIso = now.toISOString();
      const staleLockBeforeIso = staleLockBefore.toISOString();
      const claimedRows = await (this.prisma as any).$queryRaw<Array<{ id: string; prev_status: string; channel: string }>>`
        WITH target AS (
          SELECT id, status AS prev_status, channel
          FROM notification_deliveries
          WHERE id = ${deliveryId}
            AND (
              status = 'PENDING'
              OR (status = 'SCHEDULED' AND scheduled_for <= (${nowIso})::timestamp)
              OR (status = 'RETRYING' AND next_retry_at <= (${nowIso})::timestamp)
              OR (status = 'PROCESSING' AND locked_at < (${staleLockBeforeIso})::timestamp)
            )
          FOR UPDATE SKIP LOCKED
        )
        UPDATE notification_deliveries d
        SET status = 'PROCESSING',
            locked_by = ${this.workerId},
            locked_at = (${nowIso})::timestamp,
            updated_at = (${nowIso})::timestamp
        FROM target
        WHERE d.id = target.id
        RETURNING target.id, target.prev_status, target.channel
      `;
      if (!Array.isArray(claimedRows) || claimedRows.length === 0) return;
      previousStatus = claimedRows[0].prev_status;
    } else {
      const previous = await this.prisma.notificationDelivery.findUnique({ where: { id: deliveryId }, select: { status: true, channel: true } });
      previousStatus = previous?.status || null;
      const claim = await this.prisma.notificationDelivery.updateMany({
        where: {
          id: deliveryId,
          OR: [
            { status: 'PENDING' },
            { status: 'SCHEDULED', scheduledFor: { lte: now } },
            { status: 'RETRYING', nextRetryAt: { lte: now } },
            { status: 'PROCESSING', lockedAt: { lt: staleLockBefore } },
          ],
        },
        data: {
          status: 'PROCESSING',
          lockedBy: this.workerId,
          lockedAt: now,
        },
      });
      if (claim.count === 0) return;
    }

    const row = await this.prisma.notificationDelivery.findUnique({ where: { id: deliveryId } });
    if (!row) return;

    // A worker stopped while this email/WhatsApp was in flight: the provider may have sent it. Never send again
    // blindly; keep any hold and wait for a callback or an admin decision.
    if (previousStatus === 'PROCESSING' && (row.channel === 'EMAIL' || row.channel === 'WHATSAPP')) {
      await this.markUnknownOutcome(
        row,
        row.holdReference,
        'WORKER_INTERRUPTED',
        'The sending worker stopped before the provider answered.',
      );
      return;
    }

    const payload = JSON.parse(row.payloadJson || '{}');
    const started = Date.now();

    // Final authorization re-check before scheduled, delayed, retried, or queued channel delivery
    let isPrivateResource = Boolean(payload.isPrivateResource);
    if (this.recipients && row.userId && String(row.resourceType || '').toUpperCase() !== 'SYSTEM') {
      const authCheck = await this.recipients.canUserAccessNotificationTarget({
        userId: row.userId,
        workspaceId: row.workspaceId,
        resourceType: row.resourceType || 'WORKSPACE',
        resourceId: row.resourceId || row.workspaceId || row.id,
        projectId: payload.projectId || null,
        eventKey: row.eventKey,
        allowExternalBypass: Boolean(payload.allowExternalBypass),
      });
      if (!authCheck.allowed) {
        await this.markDeliveryTerminal(
          row,
          'SUPPRESSED',
          'AUTHZ',
          authCheck.reason || 'ACCESS_REVOKED_BEFORE_DELIVERY',
          'Recipient no longer has access to the workspace or target resource.',
        );
        return;
      }
      isPrivateResource = isPrivateResource || authCheck.isPrivateResource;
    }

    // Engine V2: a person's mute of this task/project/discussion skips optional notifications.
    if (row.userId && row.workspaceId && row.resourceType && row.resourceId && !payload.isMandatory) {
      const muted = await this.prisma.notificationMute
        .findFirst({
          where: {
            userId: row.userId,
            workspaceId: row.workspaceId,
            resourceType: String(row.resourceType).toUpperCase(),
            resourceId: row.resourceId,
            OR: [{ mutedUntil: null }, { mutedUntil: { gt: now } }],
          },
          select: { id: true },
        })
        .catch(() => null);
      if (muted) {
        await this.markDeliveryTerminal(row, 'SUPPRESSED', 'PREFERENCE', 'RESOURCE_MUTED', 'The recipient muted this item.');
        return;
      }
    }

    // Part 5A: consent withdrawn while queued, or a reminder whose task/approval was finished or decided meanwhile.
    // Mandatory notices are not exempt: consent is a legal requirement and a stale reminder is never useful.
    if (this.dispatchGuard) {
      const verdict = await this.dispatchGuard.check(row, payload);
      if (!verdict.ok) {
        await this.markDeliveryTerminal(
          row,
          'SUPPRESSED',
          verdict.category,
          verdict.code,
          verdict.message,
        );
        return;
      }
    }

    const sysSettings = await this.policy.getSystemSettings();

    // Route first (DEC-353): who may carry this email/WhatsApp is decided before any limit, charge or send
    let plan: RoutePlan | null = null;
    if ((row.channel === 'EMAIL' || row.channel === 'WHATSAPP') && row.workspaceId) {
      const router = channelRouterRegistry.router;
      if (router?.resolveRoute) {
        plan = await router.resolveRoute(row.workspaceId, row.channel).catch(() => null);
        if (!plan) {
          await this.scheduleRetryOrFail(row, {
            errorCategory: 'NETWORK',
            errorCode: 'ROUTING_UNAVAILABLE',
            errorMessage: 'The sender could not be decided right now; retrying.',
            baseBackoffSec: sysSettings.retryBaseBackoffSeconds,
            durationMs: Date.now() - started,
          });
          return;
        }
      }
    }
    const ownRoute = plan?.primary === 'WORKSPACE';

    // Emergency kill switch: authoritative for every sender, the workspace's own included
    const platCh = await this.prisma.notificationChannelConfig.findUnique({
      where: { scopeKey_channel: { scopeKey: 'PLATFORM', channel: row.channel } },
    });
    if (platCh?.isForcedDisabled) {
      await this.markDeliveryTerminal(row, 'SUPPRESSED', 'CONFIG', 'CHANNEL_EMERGENCY_DISABLED',
        `${row.channel} is stopped by the platform emergency switch.`);
      return;
    }
    // The platform switching its own (official) sender off does not stop a workspace's own account (P0-4); it only
    // removes the official fallback for this attempt.
    const officialOff = !platCh || !platCh.isEnabled;
    if (officialOff) {
      if (ownRoute && plan) {
        plan = { ...plan, fallbackPermitted: false };
      } else {
        await this.markDeliveryTerminal(row, 'SUPPRESSED', 'CONFIG', 'CHANNEL_DISABLED_AT_DELIVERY',
          `${row.channel} is switched off on the platform.`);
        return;
      }
    }

    // Rate limits and quotas for external channels. A workspace's own account counts against the workspace's own
    // limits (and a separate rate bucket), never against the platform's official-sender limits.
    let quotaReservedAt: Date | null = null;
    if (row.channel !== 'IN_APP' && !payload.bypassQuota) {
      const wsCh = row.workspaceId
        ? await this.prisma.notificationChannelConfig.findUnique({
          where: { scopeKey_channel: { scopeKey: row.workspaceId, channel: row.channel } },
        })
        : null;
      const rateLimit = ownRoute
        ? wsCh?.rateLimitPerMinute ?? platCh?.rateLimitPerMinute ?? 120
        : platCh?.rateLimitPerMinute || 120;
      const rateOk = await this.usage.checkAndConsumeRateLimit(
        `${row.workspaceId || 'PLATFORM'}:${row.channel}${ownRoute ? ':own' : ''}`,
        rateLimit,
      );
      if (!rateOk) {
        await this.scheduleRetryOrFail(row, {
          errorCategory: 'RATE_LIMIT',
          errorCode: 'RATE_LIMIT_EXCEEDED',
          errorMessage: `Rate limit reached for ${row.channel}; rescheduling.`,
          baseBackoffSec: sysSettings.retryBaseBackoffSeconds,
          durationMs: Date.now() - started,
        });
        return;
      }

      const exhaustedAction = (wsCh?.quotaExhaustedAction || platCh?.quotaExhaustedAction || 'BLOCK') as
        | 'BLOCK'
        | 'FALLBACK_IN_APP'
        | 'NOTIFY_ADMIN';
      const reservedAt = new Date();
      const quota = await this.usage.checkAndReserveQuota({
        workspaceId: row.workspaceId,
        channel: row.channel,
        dailyLimit: ownRoute ? wsCh?.dailyLimit ?? null : wsCh?.dailyLimit ?? platCh?.dailyLimit ?? null,
        monthlyLimit: ownRoute ? wsCh?.monthlyLimit ?? null : wsCh?.monthlyLimit ?? platCh?.monthlyLimit ?? null,
        warningThresholdPct: wsCh?.quotaWarningThresholdPct ?? platCh?.quotaWarningThresholdPct ?? 80,
        exhaustedAction,
        now: reservedAt,
      });
      if (quota.warningTriggeredPct !== undefined && !payload.quotaAlert) {
        await this.notifyQuotaAdmins(row, 'WARNING', quota).catch(() => null);
      }
      if (!quota.allowed) {
        await this.markDeliveryTerminal(row, 'SUPPRESSED', 'QUOTA', 'QUOTA_EXHAUSTED', quota.reason || 'Quota exhausted');
        if (quota.exhaustedAction === 'NOTIFY_ADMIN' && quota.exhaustionAlertDue && !payload.quotaAlert) {
          await this.notifyQuotaAdmins(row, 'EXHAUSTED', quota).catch(() => null);
        }
        if (quota.exhaustedAction === 'FALLBACK_IN_APP' && row.userId && row.workspaceId) {
          await this.triggerFallback(row, 'IN_APP', payload);
        }
        return;
      }
      if (quota.reserved) quotaReservedAt = reservedAt;
    }

    const address = this.openAddress(row.recipientAddressEncrypted, row.id);
    const billing = await this.prepareChannelBilling(row, payload, plan);
    if (!billing.proceed) {
      if (quotaReservedAt && row.workspaceId) {
        await this.usage.releaseQuota(row.workspaceId, row.channel, quotaReservedAt).catch(() => null);
      }
      return;
    }
    billing.quotaReservedAt = quotaReservedAt;

    if (row.channel === 'IN_APP') {
      try {
        if (!row.userId || !row.workspaceId) {
          await this.markDeliveryTerminal(row, 'FAILED', 'RECIPIENT_INVALID', 'MISSING_USER_OR_WORKSPACE',
            'In-app notification requires userId and workspaceId.');
          return;
        }

        const dedupeKey = `inapp:${row.idempotencyKey}`;
        let notif = await this.prisma.notification.findUnique({ where: { deduplicationKey: dedupeKey } });
        if (!notif) {
          try {
            notif = await this.prisma.notification.create({
              data: {
                recipientUserId: row.userId,
                workspaceId: row.workspaceId,
                eventId: row.eventId || null,
                eventKey: row.eventKey,
                actorId: payload.actorId || null,
                actorName: payload.actorName || null,
                type: payload.legacyType || payload.category || row.eventKey.toUpperCase().replace(/\./g, '_'),
                category: payload.category || 'TASK_UPDATE',
                channel: 'IN_APP',
                resourceType: row.resourceType || 'SYSTEM',
                resourceId: row.resourceId || row.id,
                title: String(payload.title || row.subject || 'Notification'),
                body: String(payload.body || ''),
                deepLink: payload.deepLink || null,
                ruleId: row.ruleId || null,
                escalationId: row.escalationId || null,
                sourceModule: payload.module || null,
                isMandatory: Boolean(payload.isMandatory),
                requiresAck: Boolean(payload.requiresAck),
                priority: row.priority,
                metadata: JSON.stringify({
                  deepLink: payload.deepLink,
                  eventKey: row.eventKey,
                  variables: payload.safeVariables || {},
                }),
                deduplicationKey: dedupeKey,
              },
            });
          } catch (createErr: any) {
            if (createErr?.code !== 'P2002') throw createErr;
            notif = await this.prisma.notification.findUniqueOrThrow({ where: { deduplicationKey: dedupeKey } });
          }
        }

        await this.prisma.notificationDelivery.update({
          where: { id: row.id },
          data: {
            notificationId: notif.id,
            providerKey: 'PLATFORM_IN_APP',
            billingMode: 'FREE',
            isWorkspaceOwnedChannel: false,
            billingAmountMinor: 0,
            status: 'DELIVERED',
            sentAt: now,
            deliveredAt: now,
            lockedBy: null,
            lockedAt: null,
          },
        });
        await this.recordAttempt(row, 'SENT', 'PLATFORM_IN_APP', notif.id, '200', null, null, Date.now() - started);
        await this.usage.recordOutcomeCounter(row.workspaceId, 'IN_APP', 'DELIVERED');

        await this.outbox.recordEvent({
          eventType: 'notification.created',
          workspaceId: row.workspaceId,
          actorId: payload.actorId || null,
          resourceType: 'notification',
          resourceId: notif.id,
          resourceVersion: 1,
          correlationId: row.correlationId || undefined,
          data: {
            notificationId: notif.id,
            recipientUserId: row.userId,
            notification: notif,
          },
        });
      } catch (err: any) {
        await this.scheduleRetryOrFail(row, {
          errorCategory: 'NETWORK',
          errorCode: 'IN_APP_CREATE_FAILED',
          errorMessage: err?.message || 'Failed to persist in-app notification',
          baseBackoffSec: sysSettings.retryBaseBackoffSeconds,
          durationMs: Date.now() - started,
        });
      }
      return;
    }

    if (row.channel === 'EMAIL') {
      if (!address) {
        await this.settleChannelBilling(row, billing, 'FAIL');
        await this.markDeliveryTerminal(row, 'FAILED', 'RECIPIENT_INVALID', 'NO_EMAIL_ADDRESS',
          'Recipient user has no verified email address.');
        return;
      }

      const res = await this.providers.sendEmailViaConfiguredProviders({
        to: address,
        subject: row.subject || payload.subject || 'Notification',
        html: payload.html || undefined,
        text: payload.text || payload.body || '',
        headers: {
          'X-Idempotency-Key': `notif-${row.id}`,
          'X-Correlation-Id': row.correlationId || row.id,
          ...(payload.headers || {}),
        },
        workspaceId: row.workspaceId,
        source: 'NOTIFICATION',
        deliveryId: row.id,
        eventKey: row.eventKey,
        allowPlatform: billing.allowPlatform && payload.platformChargeAllowed !== false,
      });

      const attemptNum = row.retryCount + 1;
      await this.recordAttempt(
        row,
        res.success ? 'ACCEPTED' : res.status === 'TIMEOUT' ? 'TIMEOUT' : 'FAILED',
        res.providerKey || null,
        res.providerMessageId || null,
        res.smtpResponseCode ? String(res.smtpResponseCode) : null,
        res.errorCategory || null,
        res.errorMessage || null,
        Date.now() - started,
        res.providerId,
        attemptNum,
      );


      if (res.success) {
        const settled = await this.settleChannelBilling(row, billing, 'SUCCESS', res.usedWorkspaceChannel);
        // SMTP 250 OK means ACCEPTED by mail server — not confirmed inbox delivery
        await this.prisma.notificationDelivery.update({
          where: { id: row.id },
          data: {
            providerId: res.providerId || null,
            providerKey: res.providerKey || null,
            providerMessageId: res.providerMessageId || null,
            billingMode: settled.billingMode,
            isWorkspaceOwnedChannel: settled.isWorkspaceOwnedChannel,
            holdReference: settled.holdReference,
            billingAmountMinor: settled.billingAmountMinor,
            billingCurrency: settled.billingCurrency,
            walletTransactionRef: settled.walletTransactionRef,
            senderMode: billing.senderMode,
            actualSender: settled.actualSender,
            fallbackReason: settled.fallbackReason,
            status: 'ACCEPTED',
            sentAt: now,
            lockedBy: null,
            lockedAt: null,
          },
        });
      } else if (res.status === 'TIMEOUT') {
        await this.markUnknownOutcome(
          row,
          await this.holdForUnknownOutcome(row, billing, res.usedWorkspaceChannel),
          'PROVIDER_TIMEOUT',
          res.errorMessage || 'The mail server did not answer in time.',
          billing.isWorkspaceOwnedChannel,
        );
      } else {
        const isPermanent =
          res.status === 'CONFIGURATION_ERROR' ||
          ['CONFIG', 'AUTH', 'PROVIDER_REJECTED', 'RECIPIENT_INVALID', 'CONSENT'].includes(res.errorCategory || '');
        await this.settleChannelBilling(row, billing, isPermanent ? 'FAIL' : 'RETRY', res.usedWorkspaceChannel);
        if (isPermanent) {
          await this.markDeliveryTerminal(row, 'FAILED', res.errorCategory || 'CONFIG', res.errorCategory || 'SMTP_CONFIG',
            res.errorMessage || 'SMTP configuration/authentication failed.');
          await this.maybeTriggerFailover(row, payload);
        } else {
          await this.scheduleRetryOrFail(row, {
            errorCategory: res.errorCategory || 'NETWORK',
            errorCode: res.smtpResponseCode ? `SMTP_${res.smtpResponseCode}` : 'SMTP_ERROR',
            errorMessage: res.errorMessage || 'SMTP send failed.',
            baseBackoffSec: sysSettings.retryBaseBackoffSeconds,
            durationMs: Date.now() - started,
            skipAttemptInsert: true,
            payload,
          });
        }
      }
      return;
    }

    if (row.channel === 'WHATSAPP') {
      if (!address) {
        await this.settleChannelBilling(row, billing, 'FAIL');
        await this.markDeliveryTerminal(row, 'FAILED', 'RECIPIENT_INVALID', 'NO_PHONE_NUMBER',
          'Recipient user has no phone number.');
        return;
      }

      const res = await this.providers.sendWhatsAppTemplateViaProvider({
        toPhone: address,
        templateName: String(payload.providerTemplateName || payload.templateName || ''),
        languageCode: payload.providerLanguage || payload.languageCode || 'en',
        headerParameters: payload.headerParams || payload.headerParameters,
        bodyParameters: payload.bodyParams || payload.bodyParameters,
        buttonParameters: payload.buttonParams || payload.buttonParameters,
        correlationId: row.correlationId || row.id,
        workspaceId: row.workspaceId,
        source: 'NOTIFICATION',
        deliveryId: row.id,
        eventKey: row.eventKey,
        allowPlatform: billing.allowPlatform && payload.platformChargeAllowed !== false,
      });

      const attemptNum = row.retryCount + 1;
      await this.recordAttempt(
        row,
        res.success ? 'ACCEPTED' : res.status === 'TIMEOUT' ? 'TIMEOUT' : 'FAILED',
        res.providerKey || 'WHATSAPP_INTELLIX',
        res.providerMessageId || null,
        res.errorCode || (res.success ? '200' : null),
        res.errorCategory || null,
        res.errorMessage || null,
        Date.now() - started,
        res.providerId,
        attemptNum,
      );


      if (res.success) {
        const settled = await this.settleChannelBilling(row, billing, 'SUCCESS', res.usedWorkspaceChannel);
        await this.prisma.notificationDelivery.update({
          where: { id: row.id },
          data: {
            providerId: res.providerId || null,
            providerKey: res.providerKey || 'WHATSAPP_INTELLIX',
            providerMessageId: res.providerMessageId || null,
            billingMode: settled.billingMode,
            isWorkspaceOwnedChannel: settled.isWorkspaceOwnedChannel,
            holdReference: settled.holdReference,
            billingAmountMinor: settled.billingAmountMinor,
            billingCurrency: settled.billingCurrency,
            walletTransactionRef: settled.walletTransactionRef,
            senderMode: billing.senderMode,
            actualSender: settled.actualSender,
            fallbackReason: settled.fallbackReason,
            status: 'ACCEPTED',
            sentAt: now,
            lockedBy: null,
            lockedAt: null,
          },
        });
      } else if (res.status === 'TIMEOUT') {
        await this.markUnknownOutcome(
          row,
          await this.holdForUnknownOutcome(row, billing, res.usedWorkspaceChannel),
          'PROVIDER_TIMEOUT',
          res.errorMessage || 'WhatsApp did not answer in time.',
          billing.isWorkspaceOwnedChannel,
        );
      } else {
        const isPermanent =
          res.status === 'CONFIGURATION_ERROR' ||
          ['CONFIG', 'AUTH', 'PROVIDER_REJECTED', 'RECIPIENT_INVALID', 'CONSENT'].includes(res.errorCategory || '') ||
          res.errorCode === 'INVALID_PHONE';
        await this.settleChannelBilling(row, billing, isPermanent ? 'FAIL' : 'RETRY', res.usedWorkspaceChannel);
        if (isPermanent) {
          await this.markDeliveryTerminal(row, 'FAILED', res.errorCategory || 'CONFIG', res.errorCode || 'WA_CONFIG',
            res.errorMessage || 'WhatsApp template configuration missing or invalid phone.');
          await this.maybeTriggerFailover(row, payload);
        } else {
          await this.scheduleRetryOrFail(row, {
            errorCategory: res.errorCategory || 'NETWORK',
            errorCode: res.errorCode || 'WA_SEND_ERROR',
            errorMessage: res.errorMessage || 'IntellixAPI delivery error.',
            baseBackoffSec: sysSettings.retryBaseBackoffSeconds,
            durationMs: Date.now() - started,
            skipAttemptInsert: true,
            payload,
          });
        }
      }
      return;
    }

    if (row.channel === 'WEB_PUSH') {
      const cfg = await this.providers.getActiveWebPushRuntimeConfig();
      if (!cfg.isEnabled || !cfg.isConfigured) {
        await this.settleChannelBilling(row, billing, 'FAIL');
        await this.markDeliveryTerminal(row, 'SUPPRESSED', 'CONFIG', 'WEB_PUSH_DISABLED',
          'Web Push provider is disabled until VAPID credentials are configured.');
        return;
      }

      const tokens = row.userId
        ? await this.prisma.notificationDeviceToken.findMany({
          where: { userId: row.userId, platform: 'WEB', status: 'ACTIVE' },
        })
        : [];
      if (tokens.length === 0) {
        await this.settleChannelBilling(row, billing, 'FAIL');
        await this.markDeliveryTerminal(row, 'SUPPRESSED', 'RECIPIENT_INVALID', 'NO_WEB_PUSH_REGISTRATIONS',
          'Recipient has no active Web Push browser registration.');
        return;
      }

      let anyOk = false;
      let attemptedCount = 0;
      let expiredCount = 0;
      let lastErr = '';
      const pushTitle = isPrivateResource
        ? payload.minimalTitle || 'New private activity'
        : payload.title || row.subject || 'Notification';
      const pushBody = isPrivateResource
        ? payload.minimalBody || 'Open the app to view this update.'
        : payload.body || '';
      for (const t of tokens) {
        if (!t.endpoint || !t.p256dh || !t.authSecret) continue;
        attemptedCount++;
        const r = await this.pushTransport.sendWebPush(
          { subject: cfg.subject, publicKey: cfg.publicKey, privateKey: cfg.privateKey },
          { endpoint: t.endpoint, p256dh: t.p256dh, auth: t.authSecret },
          {
            title: pushTitle,
            body: pushBody,
            deepLink: payload.deepLink,
            data: {
              deliveryId: row.id,
              notificationId: row.notificationId || undefined,
              workspaceId: row.workspaceId || undefined,
              resourceType: row.resourceType || undefined,
              resourceId: row.resourceId || undefined,
            },
          },
        );
        if (r.success) anyOk = true;
        else {
          lastErr = r.errorMessage || 'Web Push error';
          if (r.status === 'EXPIRED') {
            expiredCount++;
            await this.prisma.notificationDeviceToken.update({ where: { id: t.id }, data: { status: 'EXPIRED' } });
          }
        }
      }

      if (anyOk) {
        const settled = await this.settleChannelBilling(row, billing, 'SUCCESS');
        await this.prisma.notificationDelivery.update({
          where: { id: row.id },
          data: {
            providerId: cfg.providerId || null,
            providerKey: cfg.providerKey,
            billingMode: settled.billingMode,
            isWorkspaceOwnedChannel: false,
            holdReference: settled.holdReference,
            billingAmountMinor: settled.billingAmountMinor,
            billingCurrency: settled.billingCurrency,
            walletTransactionRef: settled.walletTransactionRef,
            status: 'SENT',
            sentAt: now,
            lockedBy: null,
            lockedAt: null,
          },
        });
        // The push service accepted the message; device delivery is only confirmed by an app receipt.
      } else if (attemptedCount === 0 || expiredCount === attemptedCount) {
        await this.settleChannelBilling(row, billing, 'FAIL');
        await this.markDeliveryTerminal(
          row,
          'SUPPRESSED',
          'RECIPIENT_INVALID',
          'WEB_PUSH_REGISTRATIONS_EXPIRED',
          lastErr || 'All Web Push subscriptions expired.',
        );
      } else {
        await this.settleChannelBilling(row, billing, 'RETRY');
        await this.scheduleRetryOrFail(row, {
          errorCategory: 'NETWORK',
          errorCode: 'WEB_PUSH_FAILED',
          errorMessage: lastErr || 'All Web Push subscriptions failed.',
          baseBackoffSec: sysSettings.retryBaseBackoffSeconds,
          durationMs: Date.now() - started,
          payload,
        });
      }
      return;
    }

    if (row.channel === 'MOBILE_PUSH') {
      const cfg = await this.providers.getActiveMobilePushRuntimeConfig();
      if (!cfg.isEnabled || !cfg.isConfigured) {
        await this.settleChannelBilling(row, billing, 'FAIL');
        await this.markDeliveryTerminal(row, 'SUPPRESSED', 'CONFIG', 'MOBILE_PUSH_DISABLED',
          'Mobile Push provider is disabled until Firebase credentials are configured.');
        return;
      }

      const allTokens = row.userId
        ? await this.prisma.notificationDeviceToken.findMany({
          where: { userId: row.userId, platform: { in: ['ANDROID', 'IOS'] }, status: 'ACTIVE' },
          orderBy: { lastSeenAt: 'desc' },
          take: 20,
        })
        : [];
      // Raw APNs device tokens cannot be sent through FCM; only FCM registration tokens are used.
      const tokens = allTokens.filter((t) => t.providerType !== 'APNS');
      if (tokens.length === 0) {
        await this.settleChannelBilling(row, billing, 'FAIL');
        await this.markDeliveryTerminal(row, 'SUPPRESSED', 'RECIPIENT_INVALID',
          allTokens.length ? 'APNS_DIRECT_NOT_SUPPORTED' : 'NO_MOBILE_DEVICE_TOKENS',
          allTokens.length
            ? 'Recipient devices registered raw APNs tokens; iOS devices must register an FCM token.'
            : 'Recipient has no registered mobile push device tokens.');
        return;
      }

      const message = buildMobilePushMessage(row, payload, isPrivateResource, cfg);
      let accepted = 0;
      let retryableFailures = 0;
      let lastErr = '';
      let lastCode = '';
      let lastCategory = '';
      let lastMessageId: string | undefined;
      for (const t of tokens) {
        const r = await this.pushTransport.sendMobilePush(cfg, t.token, message);
        if (r.success) {
          accepted++;
          lastMessageId = r.providerMessageId || lastMessageId;
          continue;
        }
        lastErr = r.errorMessage || 'Mobile push error';
        lastCode = r.errorCode || 'MOBILE_PUSH_FAILED';
        lastCategory = r.errorCategory || 'NETWORK';
        if (r.status === 'EXPIRED') {
          await this.prisma.notificationDeviceToken.update({ where: { id: t.id }, data: { status: 'EXPIRED' } });
        } else if (r.retryable) {
          retryableFailures++;
        }
      }

      await this.recordAttempt(
        row,
        accepted > 0 ? 'ACCEPTED' : retryableFailures > 0 ? 'RETRYING' : 'FAILED',
        cfg.providerKey,
        lastMessageId || null,
        accepted > 0 ? '200' : lastCode,
        accepted > 0 ? null : lastCategory,
        accepted > 0 ? `${accepted}/${tokens.length} app instance(s) accepted` : lastErr,
        Date.now() - started,
        cfg.providerId,
        row.retryCount + 1,
      );

      if (accepted > 0) {
        const settled = await this.settleChannelBilling(row, billing, 'SUCCESS');
        // FCM accepted the message. DELIVERED is only set from an authenticated app receipt.
        await this.prisma.notificationDelivery.update({
          where: { id: row.id },
          data: {
            providerId: cfg.providerId || null,
            providerKey: cfg.providerKey,
            providerMessageId: lastMessageId || null,
            billingMode: settled.billingMode,
            isWorkspaceOwnedChannel: false,
            holdReference: settled.holdReference,
            billingAmountMinor: settled.billingAmountMinor,
            billingCurrency: settled.billingCurrency,
            walletTransactionRef: settled.walletTransactionRef,
            senderMode: billing.senderMode,
            actualSender: settled.actualSender,
            fallbackReason: settled.fallbackReason,
            status: 'ACCEPTED',
            sentAt: now,
            lockedBy: null,
            lockedAt: null,
          },
        });
      } else if (retryableFailures > 0) {
        await this.settleChannelBilling(row, billing, 'RETRY');
        await this.scheduleRetryOrFail(row, {
          errorCategory: lastCategory || 'NETWORK',
          errorCode: lastCode || 'MOBILE_PUSH_FAILED',
          errorMessage: lastErr || 'All mobile app instances failed.',
          baseBackoffSec: sysSettings.retryBaseBackoffSeconds,
          durationMs: Date.now() - started,
          skipAttemptInsert: true,
          payload,
        });
      } else {
        await this.settleChannelBilling(row, billing, 'FAIL');
        await this.markDeliveryTerminal(row, 'FAILED', lastCategory || 'PROVIDER_REJECTED', lastCode || 'MOBILE_PUSH_FAILED',
          lastErr || 'Firebase rejected the message for every app instance.');
        await this.maybeTriggerFailover(row, payload);
      }
      return;
    }
  }

  private async maybeTriggerFailover(row: any, payload: Record<string, any>) {
    const fb = payload.fallbackChannel as NotificationChannelType | undefined;
    if (fb && fb !== row.channel && !row.isFailover) {
      await this.triggerFallback(row, fb, payload);
    }
  }

  private async triggerFallback(row: any, fallbackChannel: NotificationChannelType, payload: Record<string, any>) {
    // Never chain failovers: a failover delivery does not fail over again, and never to its own channel
    if (row.isFailover && fallbackChannel !== 'IN_APP') return;
    if (fallbackChannel === row.channel) return;
    const fallbackAddress =
      fallbackChannel === 'IN_APP'
        ? 'in-app'
        : fallbackChannel === 'EMAIL'
          ? payload.fallbackEmail
          : fallbackChannel === 'WHATSAPP'
            ? payload.fallbackPhone
            : null;

    const rendered = await this.renderForFallback(row, fallbackChannel, payload);
    if (!rendered) {
      // The target channel has nothing valid to send (no template, missing values): do not send the wrong payload
      this.logger.warn(`Failover ${row.channel} -> ${fallbackChannel} for delivery ${row.id} skipped: no valid ${fallbackChannel} template.`);
      return;
    }

    await this.enqueueDelivery({
      workspaceId: row.workspaceId,
      userId: row.userId,
      eventKey: row.eventKey,
      eventId: row.eventId,
      correlationId: row.correlationId,
      idempotencyKey: `failover:${row.id}:${fallbackChannel}`,
      ruleId: row.ruleId,
      escalationId: row.escalationId,
      channel: fallbackChannel,
      templateId: rendered.templateId ?? null,
      templateVersion: rendered.templateVersion ?? null,
      resourceType: row.resourceType,
      resourceId: row.resourceId,
      recipientAddress: fallbackAddress,
      subject: rendered.subject || rendered.title || payload.fallbackSubject || row.subject,
      payload: rendered.payload,
      priority: row.priority,
      fallbackFromDeliveryId: row.id,
      isFailover: true,
    });
  }

  /**
   * Renders the failover channel's own template (P1-5): an email failover gets an email subject and HTML, a
   * WhatsApp failover gets its approved template and parameters. The failed channel's payload is never reused as
   * is. Returns null when the target channel cannot be rendered (for example a WhatsApp template without values).
   */
  private async renderForFallback(
    row: any,
    channel: NotificationChannelType,
    payload: Record<string, any>,
  ): Promise<{ payload: Record<string, any>; templateId?: string | null; templateVersion?: number | null; subject?: string; title?: string } | null> {
    // Fields that belong to the source channel and must not leak into the target channel
    const {
      html: _html,
      text: _text,
      subject: _subject,
      headers: _headers,
      providerTemplateName: _ptn,
      templateName: _tn,
      providerLanguage: _pl,
      languageCode: _lc,
      headerParams: _hp,
      bodyParams: _bp,
      buttonParams: _btp,
      headerParameters: _hp2,
      bodyParameters: _bp2,
      buttonParameters: _btp2,
      templateId: _tid,
      templateVersion: _tv,
      ...carry
    } = payload;
    const base = { ...carry, fallbackFromDeliveryId: row.id, sourceChannel: row.channel };
    if (!this.templates) {
      // Without the renderer only in-app is safe: it shows the title/body every payload carries
      return channel === 'IN_APP' ? { payload: base, title: payload.title } : null;
    }
    const vars: Record<string, unknown> = { ...(payload.safeVariables || {}) };
    if (payload.isPrivateResource && channel !== 'IN_APP') {
      vars.comment_preview = 'Sign in to view this comment.';
      vars.idea_summary = 'Sign in to view details.';
      vars.task_description = '';
    }
    const rendered: Record<string, any> = await this.templates.renderForDelivery({
      workspaceId: row.workspaceId,
      eventKey: row.eventKey,
      channel,
      variables: vars,
    });
    if (channel === 'WHATSAPP') {
      const name = rendered.providerTemplateName || rendered.templateName;
      if (!name) return null;
    }
    if (channel === 'EMAIL' && !rendered.subject && !rendered.title) return null;
    return {
      payload: { ...base, ...rendered },
      templateId: rendered.templateId ?? null,
      templateVersion: rendered.templateVersion ?? null,
      subject: rendered.subject,
      title: rendered.title,
    };
  }

  /** Tells the workspace's owner and admins about a channel quota (80 % warning or exhaustion). Once per period. */
  private async notifyQuotaAdmins(row: any, level: 'WARNING' | 'EXHAUSTED', quota: QuotaCheckResult): Promise<void> {
    if (!row.workspaceId || !this.deferredDispatcher) return;
    const ws = await this.prisma.workspace
      .findUnique({ where: { id: row.workspaceId }, select: { ownerId: true, name: true } })
      .catch(() => null);
    if (!ws) return;
    const adminIds = this.recipients
      ? await this.recipients.resolveWorkspaceAdminUserIds(row.workspaceId, ws.ownerId).catch(() => [] as string[])
      : [];
    const recipients = [...new Set([ws.ownerId, ...adminIds].filter(Boolean))] as string[];
    if (!recipients.length) return;
    const monthly = quota.monthlyLimit !== null && quota.monthlyUsed >= (quota.monthlyLimit || 0) * 0.5;
    const used = monthly ? quota.monthlyUsed : quota.dailyUsed;
    const limit = (monthly ? quota.monthlyLimit : quota.dailyLimit) ?? 0;
    const period = new Date().toISOString().slice(0, monthly ? 7 : 10);
    await this.deferredDispatcher({
      eventKey: level === 'WARNING' ? 'usage.limit_approaching' : 'usage.quota_exceeded',
      workspaceId: row.workspaceId,
      resourceType: 'WORKSPACE',
      resourceId: row.workspaceId,
      recipientUserIds: recipients,
      occurrenceKey: `quota:${row.workspaceId}:${row.channel}:${period}:${level}`,
      priority: level === 'WARNING' ? 'HIGH' : 'URGENT',
      suppressSelf: false,
      variables: {
        workspace_name: ws.name,
        channel_name: row.channel,
        metric_name: `${row.channel} notifications`,
        used_count: used,
        limit_count: limit,
        usage_percent: limit ? Math.floor((used / limit) * 100) : 100,
        action_url: '/alerts-wallet?view=policies',
      },
      metadata: { quotaAlert: true },
    });
  }

  private async recordAttempt(
    row: any,
    status: string,
    providerKey: string | null,
    providerMessageId: string | null,
    responseCode: string | null,
    errorCategory: string | null,
    errorMessage: string | null,
    durationMs: number,
    providerId?: string,
    attemptNumber?: number,
  ) {
    await this.prisma.notificationDeliveryAttempt.create({
      data: {
        deliveryId: row.id,
        attemptNumber: attemptNumber ?? row.retryCount + 1,
        providerId: providerId || null,
        providerKey,
        status,
        providerMessageId,
        responseCode,
        errorCategory,
        errorMessage: errorMessage ? errorMessage.slice(0, 500) : null,
        durationMs,
      },
    });
  }

  /**
   * The provider may or may not have sent the message (timeout, interrupted worker). Keep the hold (extended while
   * under review), do not retry and do not fail over: a second send could duplicate the message and the first could
   * go unbilled. Resolved by a status callback or by an admin (`resolveUnknownOutcome`).
   */
  private async markUnknownOutcome(
    row: { id: string; holdReference: string | null },
    heldRef: string | null,
    code: string,
    message: string,
    /** The attempt planned the own channel: never fall back to an older official hold reference. */
    exactHold = false,
  ) {
    if (heldRef && this.centralWallet) {
      await this.centralWallet
        .extendHold(heldRef, new Date(Date.now() + 90 * 86_400_000))
        .catch(() => null);
    }
    await this.prisma.notificationDelivery.update({
      where: { id: row.id },
      data: {
        status: 'UNKNOWN_OUTCOME',
        holdReference: exactHold ? heldRef : heldRef ?? row.holdReference ?? null,
        errorCategory: 'UNKNOWN_OUTCOME',
        errorCode: code,
        errorMessage: message.slice(0, 500),
        lockedBy: null,
        lockedAt: null,
      },
    });
  }

  /** Settles an UNKNOWN_OUTCOME delivery once: SENT commits its hold (if any); NOT_SENT releases it. */
  async resolveUnknownOutcome(
    deliveryId: string,
    workspaceId: string,
    outcome: 'SENT' | 'NOT_SENT',
  ) {
    const row = await this.prisma.notificationDelivery.findFirst({
      where: { id: deliveryId, workspaceId },
    });
    if (!row) return null;
    const claimed = await this.prisma.notificationDelivery.updateMany({
      where: { id: row.id, status: 'UNKNOWN_OUTCOME' },
      data:
        outcome === 'SENT'
          ? {
            status: 'ACCEPTED',
            sentAt: row.sentAt ?? new Date(),
            errorCategory: null,
            errorCode: null,
            errorMessage: null,
          }
          : {
            status: 'FAILED',
            failedAt: new Date(),
            errorCategory: 'RESOLVED',
            errorCode: 'RESOLVED_NOT_SENT',
          },
    });
    if (claimed.count === 0) return { id: row.id, status: row.status, changed: false };
    let walletTransactionRef: string | null = null;
    if (row.holdReference && this.centralWallet) {
      if (outcome === 'SENT') {
        await this.centralWallet.commit(row.holdReference, 1).catch(() => null);
        const tx = await this.prisma.walletTransaction
          .findFirst({
            where: { workspaceId, reference: { startsWith: `hold:${row.holdReference}` } },
            select: { id: true },
          })
          .catch(() => null);
        walletTransactionRef = tx?.id ?? null;
      } else {
        await this.centralWallet.release(row.holdReference).catch(() => null);
      }
      await this.prisma.notificationDelivery.update({
        where: { id: row.id },
        data: {
          walletTransactionRef,
          billingAmountMinor: outcome === 'SENT' ? row.billingAmountMinor : 0,
        },
      });
    }
    if (outcome === 'NOT_SENT')
      await this.usage
        .recordOutcomeCounter(row.workspaceId, row.channel, 'FAILED')
        .catch(() => null);
    return { id: row.id, status: outcome === 'SENT' ? 'ACCEPTED' : 'FAILED', changed: true };
  }

  private async markDeliveryTerminal(
    row: any,
    status: 'FAILED' | 'SUPPRESSED' | 'CANCELLED' | 'EXPIRED',
    errorCategory: string,
    errorCode: string,
    errorMessage: string,
  ) {
    await this.prisma.notificationDelivery.update({
      where: { id: row.id },
      data: {
        status,
        failedAt: status === 'FAILED' ? new Date() : row.failedAt,
        errorCategory,
        errorCode,
        errorMessage: errorMessage.slice(0, 500),
        lockedBy: null,
        lockedAt: null,
      },
    });
    if (status === 'FAILED') {
      await this.usage.recordOutcomeCounter(row.workspaceId, row.channel, 'FAILED');
    } else if (status === 'SUPPRESSED') {
      await this.usage.recordOutcomeCounter(row.workspaceId, row.channel, 'SUPPRESSED');
    }
  }

  private async scheduleRetryOrFail(
    row: any,
    info: {
      errorCategory: string;
      errorCode: string;
      errorMessage: string;
      baseBackoffSec: number;
      durationMs: number;
      skipAttemptInsert?: boolean;
      payload?: Record<string, any>;
    },
  ) {
    const nextRetry = row.retryCount + 1;
    if (!info.skipAttemptInsert) {
      await this.recordAttempt(
        row,
        nextRetry > row.maxRetries ? 'FAILED' : 'RETRYING',
        row.providerKey || null,
        null,
        info.errorCode,
        info.errorCategory,
        info.errorMessage,
        info.durationMs,
        row.providerId || undefined,
        nextRetry,
      );
    }

    if (nextRetry > row.maxRetries) {
      await this.prisma.notificationDelivery.update({
        where: { id: row.id },
        data: {
          retryCount: row.retryCount,
          status: 'FAILED',
          failedAt: new Date(),
          errorCategory: info.errorCategory,
          errorCode: info.errorCode,
          errorMessage: info.errorMessage.slice(0, 500),
          lockedBy: null,
          lockedAt: null,
        },
      });
      await this.usage.recordOutcomeCounter(row.workspaceId, row.channel, 'FAILED');
      if (info.payload) {
        await this.maybeTriggerFailover(row, info.payload);
      }
      return;
    }

    const backoffSec = info.baseBackoffSec * Math.pow(2, nextRetry - 1);
    const jitterMs = Math.floor(Math.random() * 5000);
    await this.prisma.notificationDelivery.update({
      where: { id: row.id },
      data: {
        retryCount: nextRetry,
        status: 'RETRYING',
        nextRetryAt: new Date(Date.now() + backoffSec * 1000 + jitterMs),
        errorCategory: info.errorCategory,
        errorCode: info.errorCode,
        errorMessage: info.errorMessage.slice(0, 500),
        lockedBy: null,
        lockedAt: null,
      },
    });
  }

  async runWorkerTick(): Promise<{ processedDeliveries: number; processedSchedules: number; processedEscalations: number }> {
    if (this.isTicking) {
      return { processedDeliveries: 0, processedSchedules: 0, processedEscalations: 0 };
    }
    this.isTicking = true;
    const tickStart = Date.now();
    const executionId = crypto.randomUUID();
    let processedDeliveries = 0;
    let processedSchedules = 0;
    let processedEscalations = 0;
    let failedCount = 0;
    let recoveredStaleCount = 0;
    let lastError: string | null = null;

    try {
      const sys = await this.policy.getSystemSettings();
      const now = new Date();
      const staleLock = new Date(now.getTime() - 2 * 60_000);
      const batchLimit = Math.max(1, Math.min(200, Number(sys.maxQueueBatchSize || 50)));

      // 1. Due deliveries (PENDING, due SCHEDULED, due RETRYING, or stale PROCESSING recovery) with progressive sweeps
      const seenDeliveryIds = new Set<string>();
      const maxDeliveriesPerTick = Math.max(batchLimit * 4, 200);
      while (processedDeliveries < maxDeliveriesPerTick) {
        const candidates = await this.prisma.notificationDelivery.findMany({
          where: {
            ...(seenDeliveryIds.size > 0 ? { id: { notIn: Array.from(seenDeliveryIds) } } : {}),
            OR: [
              { status: 'PENDING' },
              { status: 'SCHEDULED', scheduledFor: { lte: now } },
              { status: 'RETRYING', nextRetryAt: { lte: now } },
              { status: 'PROCESSING', lockedAt: { lt: staleLock } },
            ],
          },
          orderBy: [{ priority: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }],
          take: batchLimit,
          select: { id: true, status: true },
        });
        if (!candidates.length) break;

        for (const c of candidates) {
          seenDeliveryIds.add(c.id);
          if (c.status === 'PROCESSING') recoveredStaleCount++;
          await this.executeSingleDelivery(c.id).catch((err) => {
            failedCount++;
            lastError = sanitizeWorkerError(err);
            this.logger.warn(`Delivery execution error for ${c.id}: ${sanitizeWorkerError(err)}`);
          });
          processedDeliveries++;
        }
        if (candidates.length < batchLimit) break;
      }

      // 2. Due deferred schedules (QUIET_HOURS_DEFERRED, RULE_DELAYED, DIGEST_*)
      // Recover stale schedule locks left by a crashed worker before claiming
      const staleScheduleReset = await this.prisma.notificationSchedule
        .updateMany({
          where: { status: 'PROCESSING', lockedAt: { lt: staleLock } },
          data: { status: 'PENDING', lockedBy: null, lockedAt: null },
        })
        .catch(() => ({ count: 0 }));
      recoveredStaleCount += Number((staleScheduleReset as any)?.count || 0);

      for (let pass = 0; pass < 4; pass++) {
        let claimedSchedules: any[] = [];
        if (typeof (this.prisma as any).$queryRaw === 'function') {
          const runNowIso = now.toISOString();
          claimedSchedules = await (this.prisma as any).$queryRaw<any[]>`
            WITH next_schedules AS (
              SELECT id
              FROM notification_schedules
              WHERE status = 'PENDING'
                AND run_at <= (${runNowIso})::timestamp
              ORDER BY run_at ASC, id ASC
              LIMIT 30
              FOR UPDATE SKIP LOCKED
            )
            UPDATE notification_schedules s
            SET status = 'PROCESSING',
                locked_by = ${this.workerId},
                locked_at = (${runNowIso})::timestamp,
                attempts = s.attempts + 1,
                updated_at = (${runNowIso})::timestamp
            FROM next_schedules
            WHERE s.id = next_schedules.id
            RETURNING s.id,
                      s.workspace_id AS "workspaceId",
                      s.user_id AS "userId",
                      s.schedule_type AS "scheduleType",
                      s.event_key AS "eventKey",
                      s.resource_type AS "resourceType",
                      s.resource_id AS "resourceId",
                      s.payload_json AS "payloadJson",
                      s.run_at AS "runAt",
                      s.status,
                      s.attempts,
                      s.idempotency_key AS "idempotencyKey"
          `;
        } else {
          const dueSchedules = await this.prisma.notificationSchedule.findMany({
            where: { status: 'PENDING', runAt: { lte: now } },
            orderBy: { runAt: 'asc' },
            take: 30,
          });
          for (const s of dueSchedules) {
            const claimed = await this.prisma.notificationSchedule.updateMany({
              where: { id: s.id, status: 'PENDING' },
              data: { status: 'PROCESSING', lockedBy: this.workerId, lockedAt: now, attempts: s.attempts + 1 },
            });
            if (claimed.count > 0) claimedSchedules.push(s);
          }
        }
        if (claimedSchedules.length === 0) break;

        for (const s of claimedSchedules) {
          try {
            if (s.scheduleType === 'DIGEST_DAILY' || s.scheduleType === 'DIGEST_WEEKLY') {
              await this.processDigestSchedule(s);
            } else if (this.deferredDispatcher) {
              const payload = JSON.parse(s.payloadJson || '{}');
              await this.deferredDispatcher(payload.context || payload, { scheduleId: s.id, scheduleType: s.scheduleType });
            }
            await this.prisma.notificationSchedule.updateMany({
              where: { id: s.id, status: 'PROCESSING', lockedBy: this.workerId },
              data: { status: 'COMPLETED', lockedBy: null, lockedAt: null },
            });
            processedSchedules++;
          } catch (err: any) {
            failedCount++;
            lastError = sanitizeWorkerError(err);
            await this.prisma.notificationSchedule.updateMany({
              where: { id: s.id, status: 'PROCESSING', lockedBy: this.workerId },
              data: {
                status: 'FAILED',
                lastError: (sanitizeWorkerError(err) || 'Schedule error').slice(0, 500),
                lockedBy: null,
                lockedAt: null,
              },
            });
          }
        }
        if (claimedSchedules.length < 30) break;
      }

      // 3. Multi-level escalations
      if (this.deferredDispatcher) {
        processedEscalations = await this.escalation.processDueEscalations(async ({ state, policy, step, levelIndex, attempt }) => {
          const descEventKey =
            state.resourceType === 'APPROVAL' ? 'approval.escalated' : 'task.escalated';
          await this.deferredDispatcher!(
            {
              eventKey: descEventKey,
              workspaceId: state.workspaceId,
              resourceType: state.resourceType,
              resourceId: state.resourceId,
              occurrenceKey: `esc:${state.id}:L${levelIndex}:A${attempt}`,
              priority: step.priorityOverride || 'URGENT',
              suppressSelf: false,
              bypassQuietHours: true,
              variables: {
                escalation_policy: policy.name,
                escalation_level: levelIndex + 1,
                escalation_attempt: attempt,
              },
              metadata: {
                escalationId: policy.id,
                overrideRecipientTypes: step.recipientTypes,
                overrideSpecificUserIds: step.specificUserIds,
                overrideSpecificRoleKeys: step.specificRoleKeys,
                overrideChannels: step.channels,
                overrideTemplateId: step.templateId,
              },
            },
            { scheduleType: 'ESCALATION' },
          );
        });
      }

      // 4. Periodic deadline & overdue sweep (distributed cooldown across replicas)
      if (this.deferredDispatcher) {
        await this.deferredDispatcher(
          { eventKey: 'system.deadline_sweep', resourceType: 'SYSTEM', resourceId: 'sweep' },
          { scheduleType: 'DEADLINE_SWEEP' },
        ).catch(() => null);
      }

      return {
        processedDeliveries,
        processedSchedules,
        processedEscalations,
      };
    } finally {
      await recordWorkerTelemetry(this.prisma, {
        workerKey: 'notifications',
        instanceId: this.workerId,
        executionId,
        lastRunAt: new Date().toISOString(),
        lastDurationMs: Date.now() - tickStart,
        lastSuccessAt: lastError ? null : new Date().toISOString(),
        lastError,
        claimedCount: processedDeliveries + processedSchedules + processedEscalations,
        processedCount: processedDeliveries + processedSchedules + processedEscalations - failedCount,
        failedCount,
        recoveredStaleCount,
      });
      this.isTicking = false;
    }
  }

  private async processDigestSchedule(schedule: any) {
    if (!schedule.userId) return;
    const payload = JSON.parse(schedule.payloadJson || '{}');
    const rawItems = Array.isArray(payload.items) ? payload.items : [];
    if (rawItems.length === 0) return;

    if (this.recipients && schedule.workspaceId) {
      const wsCheck = await this.recipients.canUserAccessNotificationTarget({
        userId: schedule.userId,
        workspaceId: schedule.workspaceId,
        resourceType: 'WORKSPACE',
        resourceId: schedule.workspaceId,
        eventKey: 'system.digest_summary',
      });
      if (!wsCheck.allowed) {
        await this.prisma.notificationSchedule
          .update({
            where: { id: schedule.id },
            data: { status: 'CANCELLED', lockedBy: null, lockedAt: null },
          })
          .catch(() => null);
        return;
      }
    }

    const items: any[] = [];
    for (const it of rawItems) {
      if (this.recipients && (it.resourceId || it.projectId) && schedule.workspaceId) {
        const itemAccess = await this.recipients.canUserAccessNotificationTarget({
          userId: schedule.userId,
          workspaceId: schedule.workspaceId,
          resourceType: it.resourceType || 'WORKSPACE',
          resourceId: it.resourceId || schedule.workspaceId,
          projectId: it.projectId || null,
          eventKey: it.eventKey || null,
        });
        if (!itemAccess.allowed) continue;
        if (itemAccess.isPrivateResource) {
          items.push({
            ...it,
            body: 'Open the app to view details.',
          });
          continue;
        }
      }
      items.push(it);
    }
    if (items.length === 0) {
      await this.prisma.notificationSchedule
        .update({
          where: { id: schedule.id },
          data: { status: 'CANCELLED', lockedBy: null, lockedAt: null },
        })
        .catch(() => null);
      return;
    }

    const user = await this.prisma.user.findUnique({
      where: { id: schedule.userId },
      select: { email: true, displayName: true, status: true, deletedAt: true },
    });
    if (!user?.email || user.deletedAt || user.status !== 'ACTIVE') return;

    const ws = schedule.workspaceId
      ? await this.prisma.workspace.findUnique({ where: { id: schedule.workspaceId }, select: { name: true } })
      : null;

    const summaryLines = items
      .map((it: any, idx: number) => `${idx + 1}. ${it.title}${it.body ? ` — ${it.body}` : ''}`)
      .join('\n');

    const digestBaseUrl = (process.env.APP_WEB_URL || 'http://localhost:3000').replace(/\/$/, '');
    const htmlRows = items
      .map((it: any) => {
        const title = escapeHtmlText(it?.title ?? '');
        const body = it?.body
          ? `<div style="color:#475569;font-size:13px;">${escapeHtmlText(it.body)}</div>`
          : '';
        const trimmedDeepLink = typeof it?.deepLink === 'string' ? it.deepLink.trim() : '';
        const rawLink = trimmedDeepLink
          ? /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmedDeepLink)
            ? trimmedDeepLink
            : `${digestBaseUrl}${trimmedDeepLink.startsWith('/') ? '' : '/'}${trimmedDeepLink}`
          : '';
        const safeLink = sanitizeEmailUrl(rawLink);
        const heading = safeLink
          ? `<a href="${escapeHtmlText(safeLink)}" style="color:#0f172a;text-decoration:none;"><strong>${title}</strong></a>`
          : `<strong>${title}</strong>`;
        return `<li style="margin-bottom:8px;">${heading}${body}</li>`;
      })
      .join('');

    const rawBrand = await this.platformSettings?.get('branding.appName').catch(() => null);
    const siteName = typeof rawBrand === 'string' && rawBrand.trim() ? rawBrand.trim() : 'IntellixBot';
    const digestBrand = String(ws?.name || siteName).replace(/[\r\n]+/g, ' ').trim();
    const safeDigestBrand = escapeHtmlText(digestBrand);
    const safeDisplayName = escapeHtmlText(user.displayName || 'there');

    const delivery = await this.enqueueDelivery({
      workspaceId: schedule.workspaceId,
      userId: schedule.userId,
      eventKey: 'system.digest_summary',
      idempotencyKey: `digest:${schedule.id}`,
      channel: 'EMAIL',
      resourceType: 'SYSTEM',
      resourceId: schedule.id,
      recipientAddress: user.email,
      subject: `[${digestBrand}] Your ${schedule.scheduleType === 'DIGEST_WEEKLY' ? 'Weekly' : 'Daily'} Notification Digest (${items.length} updates)`,
      payload: {
        html: `<div style="font-family:sans-serif;max-width:600px;margin:0 auto;padding:24px;"><h2>${safeDigestBrand} Notification Digest</h2><p>Hi ${safeDisplayName}, here are ${items.length} update(s):</p><ul>${htmlRows}</ul></div>`,
        text: `Here are ${items.length} update(s):\n\n${summaryLines}`,
        category: 'DIGEST',
      },
    });
    if (delivery) {
      await this.executeSingleDelivery(delivery.id);
    }
  }

  async getOverviewAnalytics(params?: {
    workspaceId?: string;
    channel?: string;
    eventKey?: string;
    status?: string;
    from?: string;
    to?: string;
  }) {
    const where: any = {};
    if (params?.workspaceId) where.workspaceId = params.workspaceId;
    if (params?.channel) where.channel = params.channel;
    if (params?.eventKey) where.eventKey = params.eventKey;
    if (params?.status) where.status = params.status;
    if (params?.from || params?.to) {
      where.createdAt = {};
      if (params.from) where.createdAt.gte = new Date(params.from);
      if (params.to) where.createdAt.lte = new Date(params.to);
    }

    const [
      statusCounts,
      channelCounts,
      inAppCreatedCount,
      activeWorkspacesRows,
      recentDeliveries,
    ] = await Promise.all([
      this.prisma.notificationDelivery.groupBy({
        by: ['status'],
        where,
        _count: { _all: true },
      }),
      this.prisma.notificationDelivery.groupBy({
        by: ['channel', 'status'],
        where,
        _count: { _all: true },
      }),
      this.prisma.notification.count({
        where: {
          ...(params?.workspaceId ? { workspaceId: params.workspaceId } : {}),
          ...(where.createdAt ? { createdAt: where.createdAt } : {}),
        },
      }),
      this.prisma.notificationDelivery.groupBy({
        by: ['workspaceId'],
        where: { ...where, workspaceId: { not: null } },
      }),
      this.prisma.notificationDelivery.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: 10,
      }),
    ]);

    const byStatus: Record<string, number> = {};
    let totalGenerated = 0;
    for (const s of statusCounts) {
      byStatus[s.status] = s._count._all;
      totalGenerated += s._count._all;
    }

    const channelBreakdown: Record<string, { total: number; sent: number; delivered: number; failed: number; pending: number; successRatePct: number }> = {};
    for (const row of channelCounts) {
      const ch = row.channel;
      if (!channelBreakdown[ch]) {
        channelBreakdown[ch] = { total: 0, sent: 0, delivered: 0, failed: 0, pending: 0, successRatePct: 0 };
      }
      const c = row._count._all;
      channelBreakdown[ch].total += c;
      if (['ACCEPTED', 'SENT'].includes(row.status)) channelBreakdown[ch].sent += c;
      if (['DELIVERED', 'READ'].includes(row.status)) channelBreakdown[ch].delivered += c;
      if (row.status === 'FAILED') channelBreakdown[ch].failed += c;
      if (['PENDING', 'SCHEDULED', 'RETRYING', 'PROCESSING'].includes(row.status)) channelBreakdown[ch].pending += c;
    }
    for (const ch of Object.keys(channelBreakdown)) {
      const b = channelBreakdown[ch];
      const settled = b.sent + b.delivered + b.failed;
      b.successRatePct = settled > 0 ? Math.round(((b.sent + b.delivered) / settled) * 1000) / 10 : 100;
    }

    const providerHealth = await this.providers.getProviderHealthSummary();

    return {
      summary: {
        totalGenerated,
        totalSent: (byStatus.ACCEPTED || 0) + (byStatus.SENT || 0) + (byStatus.DELIVERED || 0) + (byStatus.READ || 0),
        confirmedDelivered: (byStatus.DELIVERED || 0) + (byStatus.READ || 0),
        failed: byStatus.FAILED || 0,
        pending: byStatus.PENDING || 0,
        scheduled: byStatus.SCHEDULED || 0,
        retrying: byStatus.RETRYING || 0,
        suppressed: byStatus.SUPPRESSED || 0,
        whatsappSent:
          (channelBreakdown.WHATSAPP?.sent || 0) + (channelBreakdown.WHATSAPP?.delivered || 0),
        emailsSent: (channelBreakdown.EMAIL?.sent || 0) + (channelBreakdown.EMAIL?.delivered || 0),
        inAppCreated: inAppCreatedCount,
        pushSent:
          (channelBreakdown.WEB_PUSH?.sent || 0) +
          (channelBreakdown.WEB_PUSH?.delivered || 0) +
          (channelBreakdown.MOBILE_PUSH?.sent || 0) +
          (channelBreakdown.MOBILE_PUSH?.delivered || 0),
        activeWorkspacesCount: activeWorkspacesRows.length,
      },
      channelBreakdown,
      providerHealth,
      recentDeliveries,
    };
  }

  async listDeliveries(filter: {
    workspaceId?: string;
    channel?: string;
    status?: string;
    eventKey?: string;
    userId?: string;
    search?: string;
    from?: string;
    to?: string;
    page?: number;
    pageSize?: number;
    actualSender?: string;
    billingMode?: string;
    errorCode?: string;
    eventPrefix?: string;
    correlationId?: string;
  }) {
    const page = Math.max(1, Number(filter.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(filter.pageSize || 25)));
    const where: any = {};
    if (filter.workspaceId) where.workspaceId = filter.workspaceId;
    if (filter.channel) where.channel = filter.channel;
    if (filter.status) where.status = filter.status;
    if (filter.eventKey) where.eventKey = filter.eventKey;
    if (filter.userId) where.userId = filter.userId;
    if (filter.billingMode) where.billingMode = filter.billingMode;
    if (filter.errorCode) where.errorCode = filter.errorCode;
    if (filter.correlationId) where.correlationId = filter.correlationId;
    if (filter.eventPrefix && !filter.eventKey) where.eventKey = { startsWith: filter.eventPrefix };
    if (filter.actualSender === 'WORKSPACE_OWN') {
      where.AND = [{ OR: [{ actualSender: 'WORKSPACE_OWN' }, { actualSender: null, isWorkspaceOwnedChannel: true }] }];
    } else if (filter.actualSender === 'INTELLIX_OFFICIAL') {
      where.AND = [{ channel: { in: ['EMAIL', 'WHATSAPP'] } }, { OR: [{ actualSender: 'INTELLIX_OFFICIAL' }, { actualSender: null, isWorkspaceOwnedChannel: false }] }];
    }
    if (filter.search?.trim()) {
      where.OR = [
        { recipientMasked: { contains: filter.search.trim(), mode: 'insensitive' } },
        { eventKey: { contains: filter.search.trim(), mode: 'insensitive' } },
        { subject: { contains: filter.search.trim(), mode: 'insensitive' } },
        { providerMessageId: { contains: filter.search.trim(), mode: 'insensitive' } },
      ];
    }
    if (filter.from || filter.to) {
      where.createdAt = {};
      if (filter.from) where.createdAt.gte = new Date(filter.from);
      if (filter.to) where.createdAt.lte = new Date(filter.to);
    }

    const [total, items] = await Promise.all([
      this.prisma.notificationDelivery.count({ where }),
      this.prisma.notificationDelivery.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        include: {
          attempts: { orderBy: { attemptNumber: 'desc' }, take: 5 },
        },
      }),
    ]);

    return {
      total,
      page,
      pageSize,
      // Message bodies and template values stay out of lists; the detail view shows what is safe to show
      items: items.map(({ recipientAddressEncrypted: _enc, payloadJson: _payload, ...safe }) => safe),
    };
  }

  async listQueue(filter: { workspaceId?: string; channel?: string; page?: number; pageSize?: number }) {
    const page = Math.max(1, Number(filter.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(filter.pageSize || 25)));
    const where: any = {
      status: { in: ['PENDING', 'SCHEDULED', 'RETRYING', 'PROCESSING'] },
      ...(filter.workspaceId ? { workspaceId: filter.workspaceId } : {}),
      ...(filter.channel ? { channel: filter.channel } : {}),
    };

    const [total, items, schedules] = await Promise.all([
      this.prisma.notificationDelivery.count({ where }),
      this.prisma.notificationDelivery.findMany({
        where,
        orderBy: [{ scheduledFor: 'asc' }, { createdAt: 'asc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      this.prisma.notificationSchedule.findMany({
        where: {
          status: { in: ['PENDING', 'PROCESSING'] },
          ...(filter.workspaceId ? { workspaceId: filter.workspaceId } : {}),
        },
        orderBy: { runAt: 'asc' },
        take: 25,
      }),
    ]);

    return {
      total,
      page,
      pageSize,
      items: items.map(({ recipientAddressEncrypted: _enc, ...safe }) => safe),
      scheduledJobs: schedules,
    };
  }

  async retryDelivery(
    deliveryId: string,
    actor: { userId?: string | null; label?: string | null; workspaceId?: string },
    reason?: string,
  ) {
    const existing = await this.prisma.notificationDelivery.findFirst({
      where: {
        id: deliveryId,
        ...(actor.workspaceId ? { workspaceId: actor.workspaceId } : {}),
      },
    });
    if (!existing) throw new NotFoundException({ code: 'DELIVERY_NOT_FOUND', message: 'Delivery record not found.' });

    // Only messages that certainly did not go out may be sent again. ACCEPTED/SENT/DELIVERED would duplicate;
    // UNKNOWN_OUTCOME may already have been sent and needs a decision instead; suppressions for access, consent or
    // preference reasons must stay suppressed.
    const blockedCategories = ['AUTHZ', 'CONSENT', 'PREFERENCE'];
    const retryable =
      ['FAILED', 'EXPIRED'].includes(existing.status) ||
      (existing.status === 'SUPPRESSED' && !blockedCategories.includes(String(existing.errorCategory || '')));
    if (!retryable) {
      throw new BadRequestException({
        code: existing.status === 'UNKNOWN_OUTCOME' ? 'OUTCOME_UNKNOWN' : 'NOT_RETRYABLE',
        message:
          existing.status === 'UNKNOWN_OUTCOME'
            ? 'The provider may already have sent this message. Mark it as sent or not sent instead of retrying.'
            : `A ${existing.status.toLowerCase()} delivery cannot be retried.`,
      });
    }

    // Conditional claim: two admins (or an admin and the worker) cannot both re-queue it. retryCount is kept so the
    // next attempt gets fresh hold references (notif:<id>:a<n>) and never collides with a settled hold.
    const claimed = await this.prisma.notificationDelivery.updateMany({
      where: { id: existing.id, status: existing.status },
      data: {
        status: 'PENDING',
        maxRetries: Number(existing.retryCount || 0) + Math.max(1, Number(existing.maxRetries || 4)),
        nextRetryAt: null,
        holdReference: null,
        errorCategory: null,
        errorCode: null,
        errorMessage: null,
        lockedBy: null,
        lockedAt: null,
      },
    });
    if (claimed.count === 0) {
      throw new BadRequestException({ code: 'ALREADY_RETRIED', message: 'This delivery was already queued again.' });
    }
    const updated = await this.prisma.notificationDelivery.findUniqueOrThrow({ where: { id: existing.id } });

    await this.audit.record({
      scope: actor.workspaceId ? 'WORKSPACE' : 'PLATFORM',
      workspaceId: existing.workspaceId,
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'DELIVERY_MANUAL_RETRY',
      targetType: 'notification_delivery',
      targetId: existing.id,
      after: { channel: existing.channel, eventKey: existing.eventKey },
      reason: reason || 'Manual retry requested',
    });

    await this.executeSingleDelivery(existing.id);
    return this.prisma.notificationDelivery.findUnique({
      where: { id: updated.id },
      include: { attempts: true },
    });
  }

  async bulkRetryFailed(
    filter: { workspaceId?: string; channel?: string; limit?: number },
    actor: { userId?: string | null; label?: string | null },
  ) {
    const limit = Math.min(100, Math.max(1, Number(filter.limit || 25)));
    const blockedCategories = ['AUTHZ', 'CONSENT', 'PREFERENCE'];
    const rows = await this.prisma.notificationDelivery.findMany({
      where: {
        status: 'FAILED',
        OR: [
          { errorCategory: null },
          { errorCategory: { notIn: blockedCategories } },
        ],
        ...(filter.workspaceId ? { workspaceId: filter.workspaceId } : {}),
        ...(filter.channel ? { channel: filter.channel } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
    });

    let retried = 0;
    const claimedIds: string[] = [];
    for (const r of rows) {
      // Keep retryCount incremental so the next attempt uses a distinct hold reference (notif:<id>:a<n>).
      const claimed = await this.prisma.notificationDelivery.updateMany({
        where: { id: r.id, status: 'FAILED' },
        data: {
          status: 'PENDING',
          maxRetries: Number(r.retryCount || 0) + Math.max(1, Number(r.maxRetries || 4)),
          nextRetryAt: null,
          holdReference: null,
          errorCategory: null,
          errorCode: null,
          errorMessage: null,
          lockedBy: null,
          lockedAt: null,
        },
      });
      if (claimed.count === 0) continue;
      retried++;
      claimedIds.push(r.id);
    }

    for (const id of claimedIds) {
      await this.executeSingleDelivery(id).catch((err) => {
        this.logger.warn(`Bulk retry execution error for ${id}: ${sanitizeWorkerError(err)}`);
      });
    }

    await this.audit.record({
      scope: filter.workspaceId ? 'WORKSPACE' : 'PLATFORM',
      workspaceId: filter.workspaceId || null,
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'DELIVERIES_BULK_RETRIED',
      targetType: 'notification_delivery',
      targetId: filter.workspaceId || 'PLATFORM',
      after: { retried, channel: filter.channel || 'ALL' },
      reason: 'Bulk retry of failed notifications',
    });

    return { retried };
  }

  async cancelDelivery(deliveryId: string, actor: { userId?: string | null; label?: string | null }, reason?: string) {
    const existing = await this.prisma.notificationDelivery.findUnique({ where: { id: deliveryId } });
    if (!existing) throw new NotFoundException({ code: 'DELIVERY_NOT_FOUND', message: 'Delivery record not found.' });

    const updated = await this.prisma.notificationDelivery.update({
      where: { id: deliveryId },
      data: { status: 'CANCELLED', cancelledAt: new Date(), errorMessage: reason || 'Cancelled by administrator' },
    });
    await this.audit.record({
      scope: 'PLATFORM',
      workspaceId: existing.workspaceId,
      actorUserId: actor.userId,
      actorLabel: actor.label,
      action: 'DELIVERY_CANCELLED',
      targetType: 'notification_delivery',
      targetId: deliveryId,
      reason,
    });
    return updated;
  }

  async purgeExpiredByRetention(): Promise<{ deletedDeliveries: number; deletedNotifications: number }> {
    const sys = await this.policy.getSystemSettings();
    const cutoff = new Date(Date.now() - sys.defaultRetentionDays * 86_400_000);
    const [dRes, nRes] = await Promise.all([
      this.prisma.notificationDelivery.deleteMany({
        where: { createdAt: { lt: cutoff }, status: { in: ['DELIVERED', 'READ', 'SENT', 'ACCEPTED', 'SUPPRESSED', 'CANCELLED', 'EXPIRED'] } },
      }),
      this.prisma.notification.deleteMany({
        where: { createdAt: { lt: cutoff }, isMandatory: false },
      }),
    ]);
    // Firebase treats registrations inactive for ~2 months as stale; stop targeting them.
    const staleBefore = new Date(Date.now() - STALE_DEVICE_DAYS * 86_400_000);
    await this.prisma.notificationDeviceToken
      .updateMany({ where: { status: 'ACTIVE', lastSeenAt: { lt: staleBefore } }, data: { status: 'EXPIRED' } })
      .catch(() => null);
    return { deletedDeliveries: dRes.count, deletedNotifications: nRes.count };
  }
}

const PUSH_PRIORITY_HIGH = new Set(['HIGH', 'URGENT']);
export const STALE_DEVICE_DAYS = 60;

/** Delivery status for a send whose result the provider never reported (see markUnknownOutcome). */
export const UNKNOWN_OUTCOME_STATUS = 'UNKNOWN_OUTCOME';

/**
 * Builds the privacy-safe FCM message for one delivery row. Exported for tests.
 * - Private resources get a generic title/body; the app fetches the real
 *   content over the authenticated API using the ids in `data`.
 * - `data` carries routing ids only (never message text).
 * - Related updates collapse per resource; TTL follows the notification expiry.
 */
export function buildMobilePushMessage(
  row: { id: string; notificationId?: string | null; workspaceId?: string | null; resourceType?: string | null; resourceId?: string | null; eventKey: string; priority?: string | null; subject?: string | null },
  payload: Record<string, any>,
  isPrivateResource: boolean,
  cfg: { androidChannelId?: string; defaultTtlSeconds?: number },
): MobilePushMessage {
  const title = isPrivateResource ? payload.minimalTitle || 'New activity' : payload.title || row.subject || 'Notification';
  const body = isPrivateResource ? payload.minimalBody || 'Open the app to view this update.' : payload.body || '';
  let ttlSeconds = cfg.defaultTtlSeconds ?? 86_400;
  if (payload.expiresAt) {
    const left = Math.floor((new Date(payload.expiresAt).getTime() - Date.now()) / 1000);
    if (Number.isFinite(left)) ttlSeconds = Math.max(0, Math.min(ttlSeconds, left));
  }
  const priority = String(row.priority || payload.priority || 'MEDIUM').toUpperCase();
  const resKey = row.resourceType && row.resourceId ? `${row.resourceType}:${row.resourceId}` : row.eventKey;
  return {
    title: String(title).slice(0, 120),
    body: String(body).slice(0, 240),
    deepLink: payload.deepLink,
    priority: PUSH_PRIORITY_HIGH.has(priority) ? 'HIGH' : 'NORMAL',
    ttlSeconds,
    collapseKey: crypto.createHash('sha256').update(resKey).digest('hex').slice(0, 32),
    threadId: row.workspaceId || undefined,
    androidChannelId: PUSH_PRIORITY_HIGH.has(priority) ? 'important' : cfg.androidChannelId || 'general',
    sound: payload.soundEnabled === false ? null : 'default',
    badge: typeof payload.badgeCount === 'number' ? payload.badgeCount : null,
    actionCategory: payload.actionCategory || undefined,
    data: {
      deliveryId: row.id,
      notificationId: row.notificationId || undefined,
      workspaceId: row.workspaceId || undefined,
      resourceType: row.resourceType || undefined,
      resourceId: row.resourceId || undefined,
      eventKey: row.eventKey,
    },
  };
}
