import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { WhatsAppInboundEvent } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { HubJobsService } from '../core/hub-jobs.service';
import {
  parseJson,
  randomToken,
  sanitizeIntegrationError,
  sha256,
  WEB_URL,
} from '../core/hub-util';
import { ConversationKey, conversationId, enqueueConversation } from './whatsapp-conversation';
import {
  EventOutcome,
  WhatsAppAssistantConversationService,
} from './whatsapp-assistant-conversation.service';
import { REPLIES, routeMessage, STOP_WORDS } from './whatsapp-assistant-router';
import {
  AssistantChannelContext,
  AssistantInteractivePayload,
  AssistantReplyPurpose,
  TransientInboundError,
  TRUSTED_AUTHENTICITY,
  WHATSAPP_INBOUND_JOB,
} from './whatsapp-assistant.types';
import { WhatsAppAssistantPolicyService } from './whatsapp-assistant-policy.service';
import { WhatsAppAssistantReplyService } from './whatsapp-assistant-reply.service';
import { WhatsAppAssistantDraftingService } from './whatsapp-assistant-drafting.service';
import { WhatsAppAssistantQuotaService } from './whatsapp-assistant-quota.service';
import { dayOf, WhatsAppAssistantSettingsService } from './whatsapp-assistant-settings.service';
import { WhatsAppIdentityService } from './whatsapp-identity.service';

export const EVENT_LEASE_MS = 5 * 60_000;
export const MAX_EVENT_ATTEMPTS = 4;
/** After a long outage, old messages are closed instead of answered out of the blue. */
export const MAX_EVENT_AGE_MS = 60 * 60_000;
const MAX_CLOCK_SKEW_MS = 5 * 60_000;
const MAX_EVENTS_PER_RUN = 20;
const SWEEP_EVERY_MS = 60_000;
/** Conversations that may wait in memory for a free slot on this server. */
const MAX_WAITING = 100;
/** Hints to unknown senders, all together. Strangers must not be able to make the platform send without end. */
const MAX_GUIDES_PER_DAY = 200;

export function eventRetryDelayMs(attempt: number): number {
  // 10 s, 30 s, 90 s with up to 20 % jitter: someone is waiting for an answer
  return Math.round(10_000 * Math.pow(3, Math.max(0, attempt - 1)) * (1 + Math.random() * 0.2));
}

type Claim =
  | { type: 'EVENT'; event: WhatsAppInboundEvent }
  | { type: 'BUSY' }
  | { type: 'EMPTY'; nextAt: Date | null };

/**
 * Processes stored WhatsApp messages, one conversation at a time.
 *
 * RECEIVED -> PROCESSING -> PROCESSED | IGNORED | FAILED. A temporary failure returns the event to RECEIVED with
 * nextAttemptAt. The outcome and the reply text are saved together before the reply is sent, so a failed reply
 * never repeats the work. HubJobsService carries the jobs; a sweep re-queues anything a crash left behind.
 */
@Injectable()
export class WhatsAppInboundWorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(WhatsAppInboundWorkerService.name);
  private timer: NodeJS.Timeout | null = null;
  private readonly running = new Set<Promise<unknown>>();
  private readonly line: ConversationKey[] = [];
  private stopping = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly jobs: HubJobsService,
    private readonly policy: WhatsAppAssistantPolicyService,
    private readonly identity: WhatsAppIdentityService,
    private readonly conversation: WhatsAppAssistantConversationService,
    private readonly replies: WhatsAppAssistantReplyService,
    private readonly drafting: WhatsAppAssistantDraftingService,
    private readonly settings: WhatsAppAssistantSettingsService,
    private readonly quota: WhatsAppAssistantQuotaService,
  ) {}

  onModuleInit() {
    this.jobs.register(WHATSAPP_INBOUND_JOB, async (_job, p) =>
      this.start({
        connectionId: typeof p.connectionId === 'string' ? p.connectionId : null,
        phoneNumberId: String(p.phoneNumberId || ''),
        fromPhone: String(p.fromPhone || ''),
      }),
    );
    if (process.env.NODE_ENV === 'test' || process.env.INTEGRATION_WORKER_ENABLED === 'false')
      return;
    this.timer = setInterval(
      () =>
        void this.sweep().catch((err) => this.logger.warn(`WhatsApp inbox sweep: ${err?.message}`)),
      SWEEP_EVERY_MS,
    );
    this.timer.unref?.();
  }

  async onModuleDestroy() {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await Promise.race([this.idle(), new Promise((r) => setTimeout(r, 10_000).unref())]);
  }

  /**
   * Hands a conversation to this server's own small pool and returns at once, so a slow voice note holds up neither
   * the other integration jobs nor other people. A short line waits in memory for the next free slot; beyond that
   * the conversation goes back to the queue. The database, not the job, remembers the work: if this process stops,
   * the sweep finds the messages again.
   */
  private async start(key: ConversationKey): Promise<{ started: boolean }> {
    if (this.running.size < this.policy.concurrency()) {
      this.run(key);
      return { started: true };
    }
    if (this.line.length < MAX_WAITING) this.line.push(key);
    else await enqueueConversation(this.jobs, key, 2_000);
    return { started: false };
  }

  private run(key: ConversationKey): void {
    const work: Promise<unknown> = this.processConversation(key)
      .catch((err) =>
        this.logger.warn(`WhatsApp conversation: ${err?.message}; the sweep will retry it`),
      )
      .finally(() => {
        this.running.delete(work);
        const next = this.stopping ? undefined : this.line.shift();
        if (next) this.run(next);
      });
    this.running.add(work);
  }

  /** Resolves when nothing is running or waiting here (shutdown and tests). */
  async idle(): Promise<void> {
    while (this.running.size) await Promise.allSettled([...this.running]);
  }

  /** Handles every due message of one conversation, oldest first. */
  async processConversation(key: ConversationKey): Promise<{ handled: number; busy?: boolean }> {
    if (!this.policy.getFlags().enabled || !key.phoneNumberId || !key.fromPhone)
      return { handled: 0 };
    if (await this.settings.paused()) return { handled: 0 };
    let handled = 0;
    for (; handled < MAX_EVENTS_PER_RUN; handled++) {
      const claim = await this.claimNext(key);
      // Whoever holds the conversation looks for more messages before letting go
      if (claim.type === 'BUSY') return { handled, busy: true };
      if (claim.type === 'EMPTY') {
        if (claim.nextAt)
          await enqueueConversation(
            this.jobs,
            key,
            Math.max(1_000, claim.nextAt.getTime() - Date.now()),
          );
        return { handled };
      }
      await this.processEvent(claim.event);
    }
    await enqueueConversation(this.jobs, key);
    return { handled };
  }

  /** The advisory lock makes "is anyone on this conversation?" and the claim one step, across servers. */
  private async claimNext(key: ConversationKey): Promise<Claim> {
    const token = randomToken(12);
    return this.prisma.$transaction(async (tx): Promise<Claim> => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`wa-inbound:${conversationId(key)}`}, 0))`;
      const now = new Date();
      const mine = {
        connectionId: key.connectionId,
        phoneNumberId: key.phoneNumberId,
        fromPhone: key.fromPhone,
        kind: 'MESSAGE',
      };
      const running = await tx.whatsAppInboundEvent.findFirst({
        where: {
          ...mine,
          processStatus: 'PROCESSING',
          lockedAt: { gt: new Date(now.getTime() - EVENT_LEASE_MS) },
        },
        select: { id: true },
      });
      if (running) return { type: 'BUSY' };
      const open = { ...mine, processStatus: 'RECEIVED' };
      const next = await tx.whatsAppInboundEvent.findFirst({
        where: { ...open, OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }] },
        orderBy: [{ providerTime: 'asc' }, { createdAt: 'asc' }],
        select: { id: true },
      });
      if (!next) {
        const later = await tx.whatsAppInboundEvent.findFirst({
          where: open,
          orderBy: { nextAttemptAt: 'asc' },
          select: { nextAttemptAt: true },
        });
        return { type: 'EMPTY', nextAt: later?.nextAttemptAt ?? null };
      }
      const event = await tx.whatsAppInboundEvent.update({
        where: { id: next.id },
        data: {
          processStatus: 'PROCESSING',
          lockedBy: token,
          lockedAt: now,
          attempts: { increment: 1 },
        },
      });
      return { type: 'EVENT', event };
    });
  }

  private async processEvent(event: WhatsAppInboundEvent): Promise<void> {
    let outcome: EventOutcome;
    let channel: AssistantChannelContext | null = null;
    let userId: string | null = null;
    try {
      const admitted = await this.admit(event);
      if (admitted.ok) {
        ({ channel, userId } = admitted);
        // Known before handling, so messages that wait for a choice can be tied to this person later
        await this.prisma.whatsAppInboundEvent.update({
          where: { id: event.id },
          data: { userId },
        });
        await this.replies.recordTrustedInboundTimestamp(
          channel,
          `+${event.fromPhone}`,
          event.providerTime!,
        );
        outcome = await this.conversation.handle({ ...event, userId }, channel, userId);
      } else {
        outcome = { status: 'IGNORED', note: admitted.note };
        if (admitted.channel && (await this.mayGuide(event, admitted.channel))) {
          channel = admitted.channel;
          const url = `${WEB_URL()}/login`;
          const text = REPLIES.unlinked(url);
          outcome.reply = {
            purpose: 'HELP',
            text,
            interactive: {
              kind: 'LINK',
              bodyText: text.replace(`\n${url}`, ''),
              link: { title: 'Open Intellix.Bot', url },
              options: [],
            },
          };
        }
      }
    } catch (err: any) {
      const code =
        err instanceof TransientInboundError
          ? err.message
          : `ERROR:${sanitizeIntegrationError(err)}`;
      if (event.attempts < MAX_EVENT_ATTEMPTS) {
        await this.settle(event, {
          processStatus: 'RECEIVED',
          processNote: `RETRY:${code}`.slice(0, 190),
          nextAttemptAt: new Date(Date.now() + eventRetryDelayMs(event.attempts)),
        });
        return;
      }
      this.logger.warn(
        `WhatsApp event ${event.id} failed after ${event.attempts} attempts: ${code}`,
      );
      outcome = {
        status: 'FAILED',
        note: code,
        reply: channel ? { purpose: 'ERROR', text: REPLIES.failed } : null,
      };
    }

    // A workspace's number also hears from its customers. Their words are not kept once we know they are not for us.
    const notForUs = event.connectionId !== null && outcome.status === 'IGNORED' && !outcome.reply;
    const saved = await this.settle(event, {
      processStatus: outcome.status,
      processNote: outcome.note.slice(0, 190),
      processedAt: new Date(),
      nextAttemptAt: null,
      workspaceId: outcome.workspaceId ?? event.workspaceId,
      replyText: outcome.reply?.text ?? null,
      replyInteractive: outcome.reply?.interactive
        ? JSON.stringify(outcome.reply.interactive)
        : null,
      replyPurpose: outcome.reply?.purpose ?? null,
      replyStatus: outcome.reply ? 'PENDING' : null,
      ...(notForUs ? { text: null, mediaId: null, replyId: null, contextMessageId: null } : {}),
    });
    if (saved && outcome.reply && channel) {
      await this.deliverReply(event.id, channel, userId).catch((err) =>
        this.logger.warn(`WhatsApp reply for event ${event.id}: ${err?.message}`),
      );
    }
  }

  /**
   * Somebody without a linked account gets one general hint a day, the same whatever the reason is. Only on the
   * platform's number: on a workspace's number this is most likely one of its customers.
   */
  private async mayGuide(
    event: WhatsAppInboundEvent,
    channel: AssistantChannelContext,
  ): Promise<boolean> {
    if (channel.kind !== 'PLATFORM' || !event.fromPhone) return false;
    if (!['text', 'audio', 'voice', 'interactive'].includes(event.messageType || '')) return false;
    if (['STOP', 'START', 'ACK'].includes(routeMessage(event.text).type)) return false;
    const day = dayOf(new Date());
    const who = `phone:${sha256(event.fromPhone).slice(0, 40)}`;
    return (
      (await this.quota.consume(who, 'GUIDE', day, 1)) &&
      this.quota.consume('platform', 'GUIDE', day, MAX_GUIDES_PER_DAY)
    );
  }

  /** Writes only while this worker still owns the event; a worker that lost its lease changes nothing. */
  private async settle(
    event: WhatsAppInboundEvent,
    data: Record<string, unknown>,
  ): Promise<boolean> {
    const r = await this.prisma.whatsAppInboundEvent.updateMany({
      where: { id: event.id, processStatus: 'PROCESSING', lockedBy: event.lockedBy },
      data: { ...data, lockedBy: null, lockedAt: null },
    });
    if (!r.count) this.logger.warn(`WhatsApp event ${event.id} was taken over by another worker.`);
    return r.count > 0;
  }

  /** Everything that must hold before a message may act for an account. Nothing here reads the message itself. */
  private async admit(
    event: WhatsAppInboundEvent,
  ): Promise<
    | { ok: true; channel: AssistantChannelContext; userId: string }
    | { ok: false; note: string; channel?: AssistantChannelContext }
  > {
    if (!(TRUSTED_AUTHENTICITY as readonly string[]).includes(event.authenticity || ''))
      return { ok: false, note: 'UNVERIFIED_SOURCE' };
    const sentAt = event.providerTime?.getTime();
    if (!sentAt || sentAt > Date.now() + MAX_CLOCK_SKEW_MS)
      return { ok: false, note: 'INVALID_TIMESTAMP' };
    // A STOP counts however late it is read: after a pause or an outage the wish is still the same
    if (sentAt < Date.now() - MAX_EVENT_AGE_MS && routeMessage(event.text).type !== 'STOP')
      return { ok: false, note: 'STALE' };
    const channel = await this.channelOf(event);
    if (!channel) return { ok: false, note: 'UNKNOWN_RECEIVER' };
    const sender = await this.identity.resolveSender(event.fromPhone || '');
    if (!sender.ok) return { ok: false, note: sender.reason, channel };
    // Across all channels, because it counts the phone number
    const recent = await this.prisma.whatsAppInboundEvent.count({
      where: {
        fromPhone: event.fromPhone,
        kind: 'MESSAGE',
        userId: sender.userId,
        id: { not: event.id },
        processedAt: { gte: new Date(Date.now() - 60_000) },
      },
    });
    if (recent >= this.policy.messagesPerMinute()) return { ok: false, note: 'RATE_LIMITED' };
    return { ok: true, channel, userId: sender.userId };
  }

  /** The receiving number decides the channel. A workspace event is bound to the connection that authenticated it. */
  private async channelOf(event: WhatsAppInboundEvent): Promise<AssistantChannelContext | null> {
    if (!event.phoneNumberId) return null;
    if (!event.connectionId) {
      const platformId = this.policy.platformPhoneNumberId();
      return platformId && event.phoneNumberId === platformId
        ? { kind: 'PLATFORM', receiverPhoneId: event.phoneNumberId }
        : null;
    }
    const c = await this.prisma.integrationConnection.findUnique({
      where: { id: event.connectionId },
    });
    if (
      !c ||
      c.providerKey !== 'WHATSAPP_CLOUD' ||
      c.scope !== 'WORKSPACE' ||
      !c.workspaceId ||
      c.workspaceId !== event.workspaceId
    )
      return null;
    if (!c.isEnabled || c.status !== 'CONNECTED') return null;
    const phoneNumberId = String(
      parseJson<Record<string, unknown>>(c.configJson, {}).phoneNumberId || '',
    );
    if (phoneNumberId !== event.phoneNumberId) return null;
    return {
      kind: 'WORKSPACE',
      receiverPhoneId: phoneNumberId,
      connectionId: c.id,
      workspaceId: c.workspaceId,
    };
  }

  /**
   * Sends the saved reply once. The reply service holds the 24-hour window, consent and duplicate checks. A refused
   * or unclear send is recorded and left alone: there is no automatic paid retry and no template.
   */
  private async deliverReply(
    eventId: string,
    channel: AssistantChannelContext,
    userId: string | null,
  ): Promise<void> {
    const e = await this.prisma.whatsAppInboundEvent.findUnique({ where: { id: eventId } });
    if (!e?.replyText || e.replyStatus !== 'PENDING' || !e.fromPhone) return;
    if (await this.settings.paused()) {
      await this.prisma.whatsAppInboundEvent.updateMany({
        where: { id: e.id, replyStatus: 'PENDING' },
        data: { replyStatus: 'SUPPRESSED:PAUSED' },
      });
      return;
    }
    const out = await this.replies.sendReply({
      logicalReplyKey: `${e.id}:reply`,
      channel,
      toPhone: `+${e.fromPhone}`,
      purpose: (e.replyPurpose as AssistantReplyPurpose) || 'STATUS',
      text: e.replyText,
      interactive:
        parseJson<AssistantInteractivePayload | null>(e.replyInteractive, null) ?? undefined,
      // The answer to a voice note shows which one it answers
      contextMessageId: ['audio', 'voice'].includes(e.messageType || '')
        ? e.providerEventId.replace(/^(?:ws:[^:]+:)?msg:/, '')
        : undefined,
      inboundTimestamp: e.providerTime,
      workspaceId: e.workspaceId,
      userId,
      correlationId: `wa-${e.id.slice(0, 8)}`,
    });
    await this.prisma.whatsAppInboundEvent.updateMany({
      where: { id: e.id, replyStatus: 'PENDING' },
      data: {
        replyStatus: out.errorCode ? `${out.status}:${out.errorCode}`.slice(0, 190) : out.status,
      },
    });
  }

  /** Recovers from crashes: lost jobs, abandoned claims and replies that were saved but not sent. */
  async sweep(now = new Date()): Promise<{ queued: number; expired: number; replies: number }> {
    if (!this.policy.getFlags().enabled) return { queued: 0, expired: 0, replies: 0 };
    if (await this.settings.paused()) return { queued: 0, expired: 0, replies: 0 };
    const ago = (ms: number) => new Date(now.getTime() - ms);
    // Also closes what was stored while the assistant was off, so switching it on answers nothing old
    const stops = await this.prisma.whatsAppInboundEvent.findMany({
      where: {
        kind: 'MESSAGE',
        processStatus: 'RECEIVED',
        authenticity: { in: [...TRUSTED_AUTHENTICITY] },
        OR: STOP_WORDS.map((word) => ({ text: { equals: word, mode: 'insensitive' as const } })),
      },
      select: { id: true },
      take: 500,
    });
    const { count: expired } = await this.prisma.whatsAppInboundEvent.updateMany({
      where: {
        kind: 'MESSAGE',
        processStatus: 'RECEIVED',
        createdAt: { lt: ago(MAX_EVENT_AGE_MS) },
        id: { notIn: stops.map((x) => x.id) },
      },
      data: {
        processStatus: 'IGNORED',
        processNote: 'STALE',
        processedAt: now,
        nextAttemptAt: null,
      },
    });
    await this.prisma.whatsAppInboundEvent.updateMany({
      where: {
        processStatus: 'PROCESSING',
        attempts: { gte: MAX_EVENT_ATTEMPTS },
        lockedAt: { lt: ago(EVENT_LEASE_MS) },
      },
      data: {
        processStatus: 'FAILED',
        processNote: 'WORKER_STOPPED',
        processedAt: now,
        lockedBy: null,
        lockedAt: null,
      },
    });
    await this.prisma.whatsAppInboundEvent.updateMany({
      where: { processStatus: 'PROCESSING', lockedAt: { lt: ago(EVENT_LEASE_MS) } },
      data: {
        processStatus: 'RECEIVED',
        processNote: 'RETRY:WORKER_STOPPED',
        nextAttemptAt: null,
        lockedBy: null,
        lockedAt: null,
      },
    });

    await this.drafting.sweep(now);

    const waiting = await this.prisma.whatsAppInboundEvent.findMany({
      where: {
        kind: 'MESSAGE',
        processStatus: 'RECEIVED',
        phoneNumberId: { not: null },
        fromPhone: { not: null },
        createdAt: { lt: ago(15_000) },
        OR: [{ nextAttemptAt: null }, { nextAttemptAt: { lte: now } }],
      },
      distinct: ['connectionId', 'phoneNumberId', 'fromPhone'],
      orderBy: { createdAt: 'asc' },
      select: { connectionId: true, phoneNumberId: true, fromPhone: true },
      take: 100,
    });
    for (const w of waiting) await enqueueConversation(this.jobs, w as ConversationKey);

    const unsent = await this.prisma.whatsAppInboundEvent.findMany({
      where: { replyStatus: 'PENDING', processedAt: { lt: ago(60_000) } },
      orderBy: { processedAt: 'asc' },
      take: 50,
    });
    let replies = 0;
    for (const e of unsent) {
      const channel = await this.channelOf(e);
      if (channel && e.userId && e.processedAt && e.processedAt > ago(MAX_EVENT_AGE_MS)) {
        await this.deliverReply(e.id, channel, e.userId);
        replies++;
      } else {
        await this.prisma.whatsAppInboundEvent.updateMany({
          where: { id: e.id, replyStatus: 'PENDING' },
          data: { replyStatus: 'SUPPRESSED:NOT_DELIVERED' },
        });
      }
    }
    return { queued: waiting.length, expired, replies };
  }
}
