import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { IntegrationConnection } from '@prisma/client';
import * as crypto from 'crypto';
import { RedisService } from '../../../core/cache/redis.service';
import { PrismaService } from '../../../core/database/prisma.service';
import { IntellixService } from '../../auth/providers/intellix/intellix.service';
import { PhoneService } from '../../auth/services/phone.service';
import { MessageLogService } from '../../saas/core/message-log.service';
import { parseJson } from '../core/hub-util';
import {
  AssistantTransportFlags,
  DEFAULT_MAX_CLOCK_SKEW_MS,
  DispatchPolicyEvaluation,
  WhatsAppAssistantPolicyService,
} from './whatsapp-assistant-policy.service';
import {
  AssistantChannelContext,
  AssistantOutboundIntent,
  AssistantSendOutcome,
  Phase2ReplyTransport,
  TRUSTED_AUTHENTICITY,
} from './whatsapp-assistant.types';
import { WhatsAppAssistantSendsService } from './whatsapp-assistant-sends.service';
import { WhatsAppCloudService } from './whatsapp-cloud.service';
import { INTERACTIVE_REFUSED, INTERACTIVE_UNSUPPORTED, toInteractive } from './whatsapp-message';

const WINDOW_TTL_SECONDS = 48 * 3600;
const REPLY_LOCK_TTL_SECONDS = 24 * 3600;

interface StoredReplyRecord {
  status: 'IN_FLIGHT' | 'ACCEPTED' | 'UNKNOWN_RECONCILE';
  claimToken?: string;
  providerMessageId?: string;
}

/**
 * Channel-aware Phase 1 outbound reply service.
 * - Routes PLATFORM replies exclusively through IntellixService.sendTextMessage
 * - Routes WORKSPACE replies exclusively through WhatsAppCloudService.sendSessionText pinned to the verified connection
 * - Enforces monotonic customer-service windows, consent, kill switches, and logical-reply idempotency
 * - Never falls back across tenants/numbers and never sends automatic templates
 */
@Injectable()
export class WhatsAppAssistantReplyService implements Phase2ReplyTransport {
  private readonly logger = new Logger(WhatsAppAssistantReplyService.name);
  private readonly memoryWindows = new Map<string, number>();
  private readonly interactiveOffUntil = new Map<string, number>();
  private readonly refusedInARow = new Map<string, number>();
  private readonly memoryReplies = new Map<string, StoredReplyRecord>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService,
    private readonly intellix: IntellixService,
    private readonly whatsappCloud: WhatsAppCloudService,
    private readonly policy: WhatsAppAssistantPolicyService,
    @Optional() private readonly phoneService?: PhoneService,
    @Optional() private readonly redis?: RedisService,
    @Optional() private readonly messageLog?: MessageLogService,
    @Optional() private readonly sends?: WhatsAppAssistantSendsService,
  ) {}

  async recordTrustedInboundTimestamp(
    channel: AssistantChannelContext,
    senderPhone: string,
    inboundTimestamp: Date,
    now: Date = new Date(),
  ): Promise<Date | null> {
    const digits = this.canonicalDigits(senderPhone);
    if (!digits) return null;

    const existing = await this.lastInboundFor(channel, digits);
    const merged = this.policy.pickMonotonicInboundTimestamp(existing, inboundTimestamp, now);
    if (!merged) return existing;

    const key = this.windowKey(channel, digits);
    this.memoryWindows.set(key, merged.getTime());

    if (this.redis) {
      await this.redis.set(key, String(merged.getTime()), WINDOW_TTL_SECONDS);
    }
    return merged;
  }

  async getLastTrustedInboundTimestamp(
    channel: AssistantChannelContext,
    senderPhone: string,
  ): Promise<Date | null> {
    const digits = this.canonicalDigits(senderPhone);
    return digits ? this.lastInboundFor(channel, digits) : null;
  }

  /** `digits` is already canonical. It must not be normalized again: bare digits would get a second country code. */
  private async lastInboundFor(
    channel: AssistantChannelContext,
    digits: string,
  ): Promise<Date | null> {
    const key = this.windowKey(channel, digits);
    let bestMs = this.memoryWindows.get(key) ?? null;

    if (this.redis) {
      const raw = await this.redis.get(key);
      const parsed = raw ? Number(raw) : NaN;
      if (Number.isFinite(parsed) && parsed > 0) {
        bestMs = bestMs === null ? parsed : Math.max(bestMs, parsed);
      }
    }

    // Fall back to the durable inbox: authenticated MESSAGE rows of this very channel (never STATUS receipts).
    const row = await this.prisma.whatsAppInboundEvent
      ?.findFirst({
        where: {
          kind: 'MESSAGE',
          phoneNumberId: channel.receiverPhoneId,
          connectionId: channel.kind === 'WORKSPACE' ? channel.connectionId : null,
          fromPhone: digits,
          authenticity: { in: [...TRUSTED_AUTHENTICITY] },
          providerTime: { not: null, lte: new Date(Date.now() + DEFAULT_MAX_CLOCK_SKEW_MS) },
        },
        orderBy: { providerTime: 'desc' },
        select: { providerTime: true },
      })
      .catch(() => null);
    if (row?.providerTime) {
      const dbMs = row.providerTime.getTime();
      bestMs = bestMs === null ? dbMs : Math.max(bestMs, dbMs);
    }

    if (bestMs === null) return null;
    this.memoryWindows.set(key, bestMs);
    return new Date(bestMs);
  }

  async sendReply(
    intent: AssistantOutboundIntent,
    flagOverrides?: Partial<AssistantTransportFlags>,
  ): Promise<AssistantSendOutcome> {
    const now = intent.now ?? new Date();
    const digits = this.canonicalDigits(intent.toPhone);
    if (!digits) {
      return {
        sent: false,
        status: 'REJECTED',
        dispatchDecision: 'SUPPRESS_POLICY',
        logicalReplyKey: intent.logicalReplyKey,
        errorCode: 'INVALID_PHONE',
        errorMessage: 'Recipient phone number is invalid.',
        templateCount: 0,
      };
    }

    const flags = this.policy.getFlags(flagOverrides);
    const bodyText = typeof intent.text === 'string' ? intent.text.trim() : '';
    if (!bodyText || bodyText.length > flags.maxTextLength) {
      return {
        sent: false,
        status: 'REJECTED',
        dispatchDecision: 'SUPPRESS_POLICY',
        logicalReplyKey: intent.logicalReplyKey,
        errorCode: bodyText ? 'TEXT_TOO_LONG' : 'EMPTY_TEXT',
        errorMessage: bodyText
          ? `Reply text exceeds ${flags.maxTextLength} characters.`
          : 'Reply text must be non-empty.',
        templateCount: 0,
      };
    }

    // 1. Resolve monotonic inbound timestamp from trusted source (never Date.now()).
    const storedInbound = await this.lastInboundFor(intent.channel, digits);
    const lastInboundAt = this.policy.pickMonotonicInboundTimestamp(
      storedInbound,
      intent.inboundTimestamp,
      now,
    );
    if (lastInboundAt && (!storedInbound || lastInboundAt.getTime() > storedInbound.getTime())) {
      await this.recordTrustedInboundTimestamp(intent.channel, `+${digits}`, lastInboundAt, now);
    }

    // 2. Check channel integrity, consent, and policy BEFORE claiming idempotency lock.
    const channelCheck = await this.verifyChannelConnection(intent.channel);
    const optedOut = await this.isRecipientOptedOut(
      digits,
      intent.channel.kind === 'WORKSPACE' ? intent.channel.workspaceId : intent.workspaceId,
    );

    const initialPolicy = this.policy.evaluateDispatchPolicy({
      channel: intent.channel,
      lastInboundAt,
      now,
      consentOptedOut: optedOut,
      connectionValid: channelCheck.valid,
      connectionReason: channelCheck.reason,
      budgetAllowed: intent.budgetAllowed,
      wantsInteractive: Boolean(intent.interactive),
      featureFlags: flagOverrides,
    });

    if (
      initialPolicy.decision !== 'SESSION_TEXT' &&
      initialPolicy.decision !== 'SESSION_INTERACTIVE'
    ) {
      return {
        sent: false,
        status: 'SUPPRESSED',
        dispatchDecision: initialPolicy.decision,
        logicalReplyKey: intent.logicalReplyKey,
        errorCode: initialPolicy.reasonCode,
        errorMessage: initialPolicy.reason,
        templateCount: 0,
      };
    }

    // 3. Claim logical reply key atomically with an ownership token so duplicate or stalled workers never collide.
    const existingOrAcquired = await this.acquireReplyClaim(intent.logicalReplyKey);
    if (existingOrAcquired.duplicate) {
      const prev = existingOrAcquired.record;
      return {
        sent: false,
        status: 'DUPLICATE_SUPPRESSED',
        dispatchDecision: initialPolicy.decision,
        logicalReplyKey: intent.logicalReplyKey,
        providerMessageId: prev?.providerMessageId,
        errorCode:
          prev?.status === 'UNKNOWN_RECONCILE'
            ? 'RECONCILIATION_REQUIRED'
            : 'DUPLICATE_LOGICAL_REPLY',
        errorMessage:
          prev?.status === 'UNKNOWN_RECONCILE'
            ? 'Previous send outcome is unknown; awaiting reconciliation rather than re-sending.'
            : 'Logical reply already claimed or dispatched.',
        templateCount: 0,
      };
    }

    // 4. Recheck connection validity & window immediately before HTTP dispatch (e.g. after queue delay).
    const dispatchClock = intent.now ?? new Date();
    const recheckChannel = await this.verifyChannelConnection(intent.channel);
    const recheckPolicy = this.policy.evaluateDispatchPolicy({
      channel: intent.channel,
      lastInboundAt,
      now: dispatchClock,
      consentOptedOut: optedOut,
      connectionValid: recheckChannel.valid,
      connectionReason: recheckChannel.reason,
      budgetAllowed: intent.budgetAllowed,
      wantsInteractive: Boolean(intent.interactive),
      featureFlags: flagOverrides,
    });

    if (
      recheckPolicy.decision !== 'SESSION_TEXT' &&
      recheckPolicy.decision !== 'SESSION_INTERACTIVE'
    ) {
      await this.releaseReplyClaim(intent.logicalReplyKey, existingOrAcquired.claimToken);
      return {
        sent: false,
        status: 'SUPPRESSED',
        dispatchDecision: recheckPolicy.decision,
        logicalReplyKey: intent.logicalReplyKey,
        errorCode: recheckPolicy.reasonCode,
        errorMessage: recheckPolicy.reason,
        templateCount: 0,
      };
    }

    // 5. Count it against the monthly limit before anything leaves
    const reserved = await this.sends
      ?.reserve({
        logicalKey: intent.logicalReplyKey,
        channel: intent.channel,
        workspaceId:
          intent.channel.kind === 'WORKSPACE'
            ? intent.channel.workspaceId
            : (intent.workspaceId ?? null),
        userId: intent.userId ?? null,
      })
      .catch(async (err) => {
        await this.releaseReplyClaim(intent.logicalReplyKey, existingOrAcquired.claimToken);
        throw err;
      });
    if (reserved && !reserved.ok) {
      if (!reserved.duplicate) {
        await this.releaseReplyClaim(intent.logicalReplyKey, existingOrAcquired.claimToken);
      }
      return {
        sent: false,
        status: reserved.duplicate ? 'DUPLICATE_SUPPRESSED' : 'SUPPRESSED',
        dispatchDecision: reserved.duplicate ? recheckPolicy.decision : 'SUPPRESS_BUDGET',
        logicalReplyKey: intent.logicalReplyKey,
        errorCode: reserved.code,
        errorMessage: 'The reply was not authorized.',
        templateCount: 0,
      };
    }

    // Buttons and lists only while the platform has them enabled, and not to a number that just refused them
    const rich =
      recheckPolicy.decision === 'SESSION_INTERACTIVE' &&
      intent.interactive &&
      (this.interactiveOffUntil.get(intent.channel.receiverPhoneId) ?? 0) < Date.now()
        ? toInteractive(intent.interactive)
        : null;
    const send = (interactive: Record<string, unknown> | null) =>
      this.dispatch(
        intent,
        recheckChannel.connection,
        digits,
        bodyText,
        flags,
        recheckPolicy,
        interactive,
      );
    let outcome = await send(rich);
    if (rich && outcome.status !== 'ACCEPTED' && INTERACTIVE_REFUSED.has(outcome.errorCode || '')) {
      // A definite refusal: nothing went out, so say the same as text. One refusal may be about that one message;
      // an unknown type, or the third refusal in a row, turns buttons off for a while.
      const from = intent.channel.receiverPhoneId;
      const refused = (this.refusedInARow.get(from) ?? 0) + 1;
      const off = refused >= 3 || INTERACTIVE_UNSUPPORTED.has(outcome.errorCode || '');
      this.refusedInARow.set(from, off ? 0 : refused);
      if (off) this.interactiveOffUntil.set(from, Date.now() + 3600_000);
      this.logger.warn(
        `Interactive message (${String(rich.type)}) refused (${outcome.errorCode}); sent as text${off ? ', and text only for an hour' : ''}.`,
      );
      outcome = await send(null);
    } else if (rich && outcome.status === 'ACCEPTED')
      this.refusedInARow.delete(intent.channel.receiverPhoneId);

    if (reserved?.ok) await this.sends!.settle(reserved.send, outcome);

    // 6. Persist claim outcome: ACCEPTED and UNKNOWN lock against duplicate sends; definitive REJECTED/SUPPRESSED releases.
    if (outcome.status === 'ACCEPTED') {
      await this.finalizeReplyClaim(
        intent.logicalReplyKey,
        { status: 'ACCEPTED', providerMessageId: outcome.providerMessageId },
        existingOrAcquired.claimToken,
      );
    } else if (outcome.status === 'UNKNOWN') {
      await this.finalizeReplyClaim(
        intent.logicalReplyKey,
        { status: 'UNKNOWN_RECONCILE' },
        existingOrAcquired.claimToken,
      );
    } else {
      await this.releaseReplyClaim(intent.logicalReplyKey, existingOrAcquired.claimToken);
    }

    return outcome;
  }

  /** One provider call. Platform replies leave from the number the person wrote to, workspace replies from theirs. */
  private async dispatch(
    intent: AssistantOutboundIntent,
    connection: IntegrationConnection | undefined,
    digits: string,
    text: string,
    flags: AssistantTransportFlags,
    policy: DispatchPolicyEvaluation,
    interactive: Record<string, unknown> | null,
  ): Promise<AssistantSendOutcome> {
    const shared = {
      previewUrl: intent.previewUrl,
      maxLength: flags.maxTextLength,
      ...(interactive ? { interactive } : {}),
      // Quoting is part of the same provider capability, so it follows the same switch
      ...(flags.interactiveEnabled && intent.contextMessageId
        ? { contextMessageId: intent.contextMessageId }
        : {}),
    };
    if (intent.channel.kind === 'PLATFORM') {
      const res = await this.intellix.sendTextMessage(`+${digits}`, text, {
        correlationId: intent.correlationId || 'wa-assistant',
        phoneNumberId: intent.channel.receiverPhoneId,
        ...shared,
      });
      await this.messageLog
        ?.record({
          channel: 'WHATSAPP',
          category: 'ASSISTANT_SESSION',
          recipient: digits,
          template: 'session_text',
          status: res.status === 'REJECTED' ? 'FAILED' : res.status,
          providerMessageId: res.providerMessageId,
          errorCode: res.errorCode,
          errorMessage: res.errorMessage,
          workspaceId: intent.workspaceId ?? null,
          settled: true, // Assistant replies are never charged or metered
        })
        .catch(() => undefined);
      return this.mapProviderResult(
        intent.logicalReplyKey,
        policy.decision,
        res.success,
        res.status,
        res.providerMessageId,
        res.errorCode,
        res.errorMessage,
      );
    }
    const res = await this.whatsappCloud.sendSessionText(connection!, {
      toPhone: digits,
      text,
      workspaceId: intent.channel.workspaceId,
      ...shared,
    });
    const status = res.success
      ? 'ACCEPTED'
      : res.status === 'TIMEOUT'
        ? 'UNKNOWN'
        : res.status === 'CONFIGURATION_ERROR'
          ? 'CONFIGURATION_ERROR'
          : 'REJECTED';
    return this.mapProviderResult(
      intent.logicalReplyKey,
      policy.decision,
      res.success,
      status,
      res.providerMessageId,
      res.errorCode,
      res.errorMessage,
    );
  }

  private mapProviderResult(
    logicalReplyKey: string,
    decision: AssistantSendOutcome['dispatchDecision'],
    success: boolean,
    status: 'ACCEPTED' | 'REJECTED' | 'UNKNOWN' | 'CONFIGURATION_ERROR',
    providerMessageId?: string,
    errorCode?: string,
    errorMessage?: string,
  ): AssistantSendOutcome {
    if (success && status === 'ACCEPTED') {
      return {
        sent: true,
        status: 'ACCEPTED',
        dispatchDecision: decision,
        logicalReplyKey,
        providerMessageId,
        templateCount: 0,
      };
    }

    // Provider window rejection (Meta 131047 / outside 24h window) -> suppress cleanly; never retry with template.
    if (
      errorCode === 'META_131047' ||
      (errorMessage && /24[\s-]*hour|re-?engagement/i.test(errorMessage))
    ) {
      this.logger.warn(
        `Provider reported outside customer-service window (${errorCode || 'WINDOW'}); suppressing without template fallback.`,
      );
      return {
        sent: false,
        status: 'SUPPRESSED',
        dispatchDecision: 'SUPPRESS_WINDOW',
        logicalReplyKey,
        errorCode: errorCode || 'PROVIDER_WINDOW_REJECTED',
        errorMessage: errorMessage || 'Provider rejected reply outside customer-service window.',
        templateCount: 0,
      };
    }

    return {
      sent: false,
      status,
      dispatchDecision: decision,
      logicalReplyKey,
      errorCode,
      errorMessage,
      templateCount: 0,
    };
  }

  private async verifyChannelConnection(channel: AssistantChannelContext): Promise<{
    valid: boolean;
    reason?: string;
    connection?: IntegrationConnection;
  }> {
    if (channel.kind === 'PLATFORM') {
      const configuredPhoneId = this.policy.platformPhoneNumberId();
      if (!channel.receiverPhoneId?.trim()) {
        return { valid: false, reason: 'Platform receiverPhoneId is missing.' };
      }
      if (configuredPhoneId && channel.receiverPhoneId !== configuredPhoneId) {
        return {
          valid: false,
          reason: 'Platform receiverPhoneId does not match configured platform sender.',
        };
      }
      return { valid: true };
    }

    const conn = await this.prisma.integrationConnection
      .findUnique({ where: { id: channel.connectionId } })
      .catch(() => null);

    if (!conn) {
      return { valid: false, reason: 'Workspace WhatsApp connection not found.' };
    }
    if (conn.providerKey !== 'WHATSAPP_CLOUD' || conn.scope !== 'WORKSPACE') {
      return { valid: false, reason: 'Connection is not a workspace WhatsApp Cloud channel.' };
    }
    if (conn.workspaceId !== channel.workspaceId) {
      return {
        valid: false,
        reason: 'Workspace WhatsApp connection belongs to a different tenant.',
      };
    }
    if (!conn.isEnabled || conn.status !== 'CONNECTED') {
      return { valid: false, reason: `Workspace WhatsApp connection status is ${conn.status}.` };
    }

    const cfg = parseJson<Record<string, any>>(conn.configJson, {});
    if (String(cfg.phoneNumberId || '') !== channel.receiverPhoneId) {
      return {
        valid: false,
        reason: 'Workspace connection phoneNumberId does not match receiving number.',
      };
    }

    return { valid: true, connection: conn };
  }

  private async isRecipientOptedOut(digits: string, workspaceId?: string | null): Promise<boolean> {
    const scopeKeys = workspaceId ? ['GLOBAL', workspaceId] : ['GLOBAL'];
    const row = await this.prisma.notificationConsent
      ?.findFirst({
        where: {
          channel: 'WHATSAPP',
          status: 'OPTED_OUT',
          scopeKey: { in: scopeKeys },
          user: { phoneNumber: { in: [`+${digits}`, digits] } },
        },
        select: { id: true },
      })
      .catch(() => null);
    return Boolean(row);
  }

  private canonicalDigits(rawPhone: string): string | null {
    if (!rawPhone || typeof rawPhone !== 'string') return null;
    try {
      if (this.phoneService) {
        // WhatsApp reports senders as full international digits without "+"; PhoneService would read those as a
        // national number and prefix the default country code again.
        const bare = rawPhone.trim();
        const e164 = this.phoneService.normalizeToE164(
          /^[1-9]\d{10,14}$/.test(bare) ? `+${bare}` : bare,
        );
        return this.phoneService.formatForIntellix(e164);
      }
    } catch {
      return null;
    }
    const cleaned = rawPhone.trim().replace(/[\s\-().]/g, '');
    const digits = cleaned.startsWith('+')
      ? cleaned.slice(1).replace(/\D/g, '')
      : cleaned.startsWith('00')
        ? cleaned.slice(2).replace(/\D/g, '')
        : cleaned.replace(/\D/g, '');
    if (digits.length < 7 || digits.length > 15) return null;
    return digits;
  }

  private windowKey(channel: AssistantChannelContext, digits: string): string {
    const senderHash = crypto.createHash('sha256').update(digits).digest('hex').slice(0, 24);
    const scope =
      channel.kind === 'PLATFORM'
        ? `platform:${channel.receiverPhoneId}`
        : `workspace:${channel.connectionId}:${channel.receiverPhoneId}`;
    return `wa:cs-window:${scope}:${senderHash}`;
  }

  private replyClaimKey(logicalReplyKey: string): string {
    const hash = crypto.createHash('sha256').update(logicalReplyKey).digest('hex').slice(0, 32);
    return `wa:reply-claim:${hash}`;
  }

  private async acquireReplyClaim(
    logicalReplyKey: string,
  ): Promise<{ duplicate: boolean; record?: StoredReplyRecord; claimToken?: string }> {
    const key = this.replyClaimKey(logicalReplyKey);
    const claimToken = crypto.randomUUID();
    const initial: StoredReplyRecord = { status: 'IN_FLIGHT', claimToken };
    const serialized = JSON.stringify(initial);

    if (this.redis?.isReady()) {
      const res = await this.redis.acquireLock(key, serialized, REPLY_LOCK_TTL_SECONDS);
      if (res.redisAvailable) {
        if (res.acquired) {
          this.rememberMemoryReply(key, initial);
          return { duplicate: false, claimToken: serialized };
        }
        const parsed = res.existingValue
          ? parseJson<StoredReplyRecord>(res.existingValue, { status: 'IN_FLIGHT' })
          : { status: 'IN_FLIGHT' as const };
        return { duplicate: true, record: parsed };
      }
    }

    const mem = this.memoryReplies.get(key);
    if (mem) {
      return { duplicate: true, record: mem };
    }
    this.rememberMemoryReply(key, initial);
    return { duplicate: false, claimToken: serialized };
  }

  private rememberMemoryReply(key: string, record: StoredReplyRecord): void {
    if (this.memoryReplies.size >= 10_000) {
      const oldestKey = this.memoryReplies.keys().next().value;
      if (oldestKey) this.memoryReplies.delete(oldestKey);
    }
    this.memoryReplies.set(key, record);
  }

  private async finalizeReplyClaim(
    logicalReplyKey: string,
    record: StoredReplyRecord,
    expectedClaimToken?: string,
  ): Promise<void> {
    const key = this.replyClaimKey(logicalReplyKey);
    const mem = this.memoryReplies.get(key);
    if (!expectedClaimToken || !mem || JSON.stringify(mem) === expectedClaimToken) {
      this.rememberMemoryReply(key, record);
    }
    if (this.redis?.isReady()) {
      const nextSerialized = JSON.stringify(record);
      if (expectedClaimToken) {
        await this.redis.replaceLockValue(
          key,
          expectedClaimToken,
          nextSerialized,
          REPLY_LOCK_TTL_SECONDS,
        );
      } else {
        await this.redis.set(key, nextSerialized, REPLY_LOCK_TTL_SECONDS);
      }
    }
  }

  private async releaseReplyClaim(
    logicalReplyKey: string,
    expectedClaimToken?: string,
  ): Promise<void> {
    const key = this.replyClaimKey(logicalReplyKey);
    const mem = this.memoryReplies.get(key);
    if (!expectedClaimToken || (mem && JSON.stringify(mem) === expectedClaimToken)) {
      this.memoryReplies.delete(key);
    }
    if (this.redis?.isReady()) {
      if (expectedClaimToken) {
        await this.redis.releaseLock(key, expectedClaimToken);
      }
    }
  }
}
