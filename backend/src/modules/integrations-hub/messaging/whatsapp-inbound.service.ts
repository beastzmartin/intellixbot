import { ForbiddenException, Injectable, Logger, Optional } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { HubJobsService } from '../core/hub-jobs.service';
import { API_PUBLIC_URL } from '../core/hub-util';
import { ConversationKey, conversationId, enqueueConversation } from './whatsapp-conversation';
import { DeliveryReceipt, WhatsAppAssistantSendsService } from './whatsapp-assistant-sends.service';
import { WhatsAppAssistantSettingsService } from './whatsapp-assistant-settings.service';
import { WhatsAppAssistantPolicyService } from './whatsapp-assistant-policy.service';
import { InboundAuthenticity } from './whatsapp-assistant.types';
import { hmacSha256Matches, secretsMatch } from '../../../common/utils/constant-time.util';
import { guardedFetch, NetGuardError } from '../core/net-guard';

export interface ParsedInboundEvent {
  providerEventId: string;
  kind: 'MESSAGE' | 'STATUS';
  phoneNumberId: string | null;
  fromPhone: string | null;
  messageType: string | null;
  text: string | null;
  mediaId: string | null;
  contextMessageId: string | null;
  replyId: string | null;
  status: string | null;
  providerTime: Date | null;
}

const MAX_TEXT = 4096;
const MIN_URL_KEY_LENGTH = 32;
const MAX_EVENTS_PER_REQUEST = 500;

const providerTime = (ts: unknown): Date | null => {
  const n = Number(ts);
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : null;
};

const shortId = (v: unknown): string | null => (typeof v === 'string' && v ? v.slice(0, 256) : null);

/**
 * Pure parser for a WhatsApp Cloud API webhook payload (entry[].changes[].value). Ignores anything it does
 * not recognise, never throws, and caps the number of events so one request cannot flood the table.
 */
export function parseWhatsAppWebhook(payload: any, opts: { wabaId?: string | null } = {}): ParsedInboundEvent[] {
  const out: ParsedInboundEvent[] = [];
  for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
    // A workspace receiver only takes events of its own WhatsApp Business account
    if (opts.wabaId && entry?.id && String(entry.id) !== String(opts.wabaId)) continue;
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      const v = change?.value;
      if (!v || typeof v !== 'object') continue;
      const phoneNumberId = v?.metadata?.phone_number_id ? String(v.metadata.phone_number_id) : null;
      for (const m of Array.isArray(v.messages) ? v.messages : []) {
        if (!m?.id) continue;
        // Never an answer to ourselves: some providers forward what the business number sent as a message
        const own = String(v.metadata?.display_phone_number ?? '').replace(/\D/g, '');
        if (own && String(m.from ?? '').replace(/\D/g, '') === own) continue;
        const type = typeof m.type === 'string' ? m.type : null;
        const media = type ? m[type] : null;
        const text =
          m?.text?.body ?? m?.button?.text ?? m?.interactive?.button_reply?.title ?? m?.interactive?.list_reply?.title ?? media?.caption ?? null;
        out.push({
          providerEventId: `msg:${String(m.id)}`,
          kind: 'MESSAGE',
          phoneNumberId,
          fromPhone: m.from ? String(m.from).replace(/\D/g, '') || null : null,
          messageType: type,
          text: typeof text === 'string' ? text.slice(0, MAX_TEXT) : null,
          mediaId: media && typeof media === 'object' && media.id && type !== 'interactive' ? String(media.id) : null,
          contextMessageId: shortId(m?.context?.id),
          replyId: shortId(m?.interactive?.button_reply?.id ?? m?.interactive?.list_reply?.id ?? m?.button?.payload),
          status: null,
          providerTime: providerTime(m.timestamp),
        });
      }
      for (const s of Array.isArray(v.statuses) ? v.statuses : []) {
        if (!s?.id || typeof s.status !== 'string') continue;
        out.push({
          providerEventId: `status:${String(s.id)}:${s.status}`,
          kind: 'STATUS',
          phoneNumberId,
          fromPhone: s.recipient_id ? String(s.recipient_id).replace(/\D/g, '') || null : null,
          messageType: null,
          text: null,
          mediaId: null,
          replyId: null,
          contextMessageId: null,
          status: s.status,
          providerTime: providerTime(s.timestamp),
        });
      }
      if (out.length >= MAX_EVENTS_PER_REQUEST) return out.slice(0, MAX_EVENTS_PER_REQUEST);
    }
  }
  return out;
}

/** Delivery state and, where Meta includes it, whether the message is billable. */
export function parseDeliveryReceipts(payload: any): DeliveryReceipt[] {
  const out: DeliveryReceipt[] = [];
  for (const entry of Array.isArray(payload?.entry) ? payload.entry : []) {
    for (const change of Array.isArray(entry?.changes) ? entry.changes : []) {
      for (const s of Array.isArray(change?.value?.statuses) ? change.value.statuses : []) {
        if (!s?.id || typeof s.status !== 'string' || out.length >= MAX_EVENTS_PER_REQUEST) continue;
        out.push({
          providerMessageId: String(s.id),
          status: s.status,
          billable: typeof s.pricing?.billable === 'boolean' ? s.pricing.billable : null,
          category: typeof s.pricing?.category === 'string' ? s.pricing.category.slice(0, 40) : null,
        });
      }
    }
  }
  return out;
}

/**
 * Receiver for the platform WhatsApp number (IntellixAPI / Meta Cloud API). It authenticates the request,
 * stores each event once, queues the conversation for WhatsAppInboundWorkerService and returns. No media, AI
 * or other outbound call happens here (see docs/architecture/WHATSAPP_PHASE2_INBOUND_WORKER.md).
 */
@Injectable()
export class WhatsAppInboundService {
  private readonly logger = new Logger(WhatsAppInboundService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Optional() private readonly jobs?: HubJobsService,
    @Optional() private readonly policy?: WhatsAppAssistantPolicyService,
    @Optional() private readonly settings?: WhatsAppAssistantSettingsService,
    @Optional() private readonly sends?: WhatsAppAssistantSendsService,
  ) {}

  /** Meta's GET handshake. Returns the challenge only when the shared verify token matches. */
  verify(mode?: string, token?: string, challenge?: string): string {
    const expected = process.env.INTELLIX_WEBHOOK_VERIFY_TOKEN || '';
    if (mode === 'subscribe' && typeof challenge === 'string' && secretsMatch(token, expected)) return challenge;
    throw new ForbiddenException({ code: 'WEBHOOK_VERIFY_FAILED', message: 'Verification token does not match.' });
  }

  /**
   * IntellixAPI confirms a new webhook URL by calling GET ?echo=true&challange=<code> and expecting the code back.
   * It carries no secret, so it only reflects a short alphanumeric code as plain text; anything else is ignored
   * and the Meta handshake applies.
   */
  echoChallenge(echo?: string, code?: string): string | null {
    return echo === 'true' && typeof code === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(code) ? code : null;
  }

  /**
   * Fails closed by default. If a signature header is present, it must match INTELLIX_WEBHOOK_SIGNING_SECRET.
   * IntellixAPI relays Meta payloads without X-Hub-Signature-256, so unsigned POSTs are accepted only when
   * INTELLIX_WEBHOOK_ALLOW_UNSIGNED=true is explicitly set.
   */
  assertSignature(rawBody: Buffer | undefined, signature: string | undefined): InboundAuthenticity {
    if (!signature) {
      if (process.env.INTELLIX_WEBHOOK_ALLOW_UNSIGNED === 'true') return 'UNSIGNED';
      throw new ForbiddenException({ code: 'WEBHOOK_SIGNATURE_INVALID', message: 'Missing or invalid signature.' });
    }
    const secret = process.env.INTELLIX_WEBHOOK_SIGNING_SECRET || '';
    if (!secret || !rawBody || !hmacSha256Matches(secret, rawBody, signature)) {
      throw new ForbiddenException({ code: 'WEBHOOK_SIGNATURE_INVALID', message: 'Missing or invalid signature.' });
    }
    return 'SIGNED';
  }

  /**
   * IntellixAPI's webhook settings accept a URL and nothing else (no secret, signature or custom header), so the
   * secret is part of the URL registered with it. Without INTELLIX_WEBHOOK_URL_KEY the keyed route is closed.
   */
  assertUrlKey(key: string | undefined): void {
    const expected = process.env.INTELLIX_WEBHOOK_URL_KEY || '';
    if (expected.length < MIN_URL_KEY_LENGTH || !secretsMatch(key, expected)) {
      throw new ForbiddenException({ code: 'WEBHOOK_KEY_INVALID', message: 'Missing or invalid webhook key.' });
    }
  }

  /** Platform number. `urlKey` is set only by the keyed route, which is authenticated by the key itself. */
  async receive(
    rawBody: Buffer | undefined,
    signature: string | undefined,
    payload: unknown,
    urlKey?: string,
  ): Promise<{ stored: number; duplicates: number }> {
    let authenticity: InboundAuthenticity;
    if (urlKey !== undefined) {
      this.assertUrlKey(urlKey);
      authenticity = 'URL_KEY';
    } else {
      authenticity = this.assertSignature(rawBody, signature);
    }
    // An unsigned request may not change what a message cost
    if (authenticity !== 'UNSIGNED') await this.receipts(payload, null);
    return this.store(parseWhatsAppWebhook(payload), authenticity, null);
  }

  /**
   * Workspace-owned number, called by WhatsAppCloudService after it verified the connection's own signature.
   * Messages are kept only while the assistant is on for this workspace: the number also receives the
   * workspace's customers, whose messages are none of our business. Receipts and STOP/START are handled there.
   */
  async storeWorkspaceMessages(
    connection: { id: string; workspaceId: string | null },
    config: { phoneNumberId?: unknown; wabaId?: unknown },
    payload: unknown,
  ): Promise<{ stored: number; duplicates: number }> {
    const phoneNumberId = String(config.phoneNumberId || '');
    await this.receipts(payload, connection.id);
    if (!connection.workspaceId || !phoneNumberId || !(await this.settings?.workspaceNumberOn(connection.workspaceId))) {
      return { stored: 0, duplicates: 0 };
    }
    const events = parseWhatsAppWebhook(payload, { wabaId: config.wabaId ? String(config.wabaId) : null })
      .filter((e) => e.kind === 'MESSAGE' && e.phoneNumberId === phoneNumberId)
      .map((e) => ({ ...e, providerEventId: `ws:${connection.id}:${e.providerEventId}` }));
    return this.store(events, 'SIGNED', { connectionId: connection.id, workspaceId: connection.workspaceId });
  }

  /** The ledger is bookkeeping: trouble there must not make the provider send the whole webhook again. */
  private async receipts(payload: unknown, connectionId: string | null): Promise<void> {
    await this.sends
      ?.applyReceipts(parseDeliveryReceipts(payload), connectionId)
      .catch((err) => this.logger.warn(`Delivery receipts were not recorded: ${err?.message}`));
  }

  private async store(
    events: ParsedInboundEvent[],
    authenticity: InboundAuthenticity,
    scope: { connectionId: string; workspaceId: string } | null,
  ): Promise<{ stored: number; duplicates: number }> {
    if (!events.length) return { stored: 0, duplicates: 0 };
    const now = new Date();
    const res = await this.prisma.whatsAppInboundEvent.createMany({
      data: events.map((e) => ({
        ...e,
        ...(scope || {}),
        authenticity,
        // Receipts never reach the assistant
        ...(e.kind === 'STATUS' ? { processStatus: 'PROCESSED', processNote: 'STATUS_RECEIPT', processedAt: now } : {}),
      })),
      skipDuplicates: true,
    });
    const duplicates = events.length - res.count;
    const confirmed = duplicates && authenticity !== 'UNSIGNED' ? await this.confirm(events, authenticity) : 0;
    this.logger.log(
      `WhatsApp webhook: ${res.count} stored, ${duplicates} duplicate(s)${confirmed ? `, ${confirmed} now verified` : ''}`,
    );
    if ((res.count || confirmed) && authenticity !== 'UNSIGNED') await this.queue(events, scope?.connectionId ?? null);
    return { stored: res.count, duplicates };
  }

  /**
   * The provider may deliver one message through two webhooks, and the unproven copy can arrive first. The proven
   * copy then replaces it completely, because the first one could say anything. Nothing was done with it until now:
   * unsigned events are never acted on, and a worker that holds one loses its claim and changes nothing.
   */
  private async confirm(events: ParsedInboundEvent[], authenticity: InboundAuthenticity): Promise<number> {
    let confirmed = 0;
    for (const e of events) {
      if (e.kind !== 'MESSAGE') continue;
      const r = await this.prisma.whatsAppInboundEvent.updateMany({
        where: { providerEventId: e.providerEventId, authenticity: 'UNSIGNED', connectionId: null },
        data: {
          ...e,
          authenticity,
          processStatus: 'RECEIVED',
          processNote: null,
          processedAt: null,
          attempts: 0,
          nextAttemptAt: null,
          lockedBy: null,
          lockedAt: null,
        },
      });
      confirmed += r.count;
    }
    return confirmed;
  }

  /** One job per conversation. Losing this step is safe: the worker's sweep finds stored events without a job. */
  private async queue(events: ParsedInboundEvent[], connectionId: string | null): Promise<void> {
    if (!this.jobs || !this.policy?.getFlags().enabled) return;
    const conversations = new Map<string, ConversationKey>();
    for (const e of events) {
      if (e.kind !== 'MESSAGE' || !e.fromPhone || !e.phoneNumberId) continue;
      const c = { connectionId, phoneNumberId: e.phoneNumberId, fromPhone: e.fromPhone };
      conversations.set(conversationId(c), c);
    }
    for (const c of conversations.values()) {
      await enqueueConversation(this.jobs, c).catch((err) =>
        this.logger.warn(`Could not queue a WhatsApp conversation; the sweep will: ${err?.message}`),
      );
    }
  }

  /** For the platform admin test page: the URL to register, whether secrets are set, and recent events. */
  async adminOverview() {
    const since = new Date(Date.now() - 24 * 3600 * 1000);
    const [events, total, last24h] = await Promise.all([
      this.prisma.whatsAppInboundEvent.findMany({ where: { connectionId: null }, orderBy: { createdAt: 'desc' }, take: 50 }),
      this.prisma.whatsAppInboundEvent.count({ where: { connectionId: null } }),
      this.prisma.whatsAppInboundEvent.count({ where: { connectionId: null, createdAt: { gte: since } } }),
    ]);
    return {
      webhookUrl: `${API_PUBLIC_URL()}/integrations/webhooks/whatsapp`,
      verifyTokenConfigured: Boolean(process.env.INTELLIX_WEBHOOK_VERIFY_TOKEN),
      signingSecretConfigured: Boolean(process.env.INTELLIX_WEBHOOK_SIGNING_SECRET),
      urlKeyConfigured: (process.env.INTELLIX_WEBHOOK_URL_KEY || '').length >= MIN_URL_KEY_LENGTH,
      allowsUnsigned: process.env.INTELLIX_WEBHOOK_ALLOW_UNSIGNED === 'true',
      total,
      last24h,
      events: events.map((e) => ({
        id: e.id,
        kind: e.kind,
        from: maskDigits(e.fromPhone),
        messageType: e.messageType,
        // What a known person wrote is theirs and their workspace's; staff see that there was text, not the text
        text: e.userId ? null : e.text ? e.text.slice(0, 200) : null,
        redacted: Boolean(e.userId && (e.text || e.mediaId)),
        mediaId: e.userId ? null : e.mediaId,
        status: e.status,
        processStatus: e.processStatus,
        processNote: e.processNote,
        authenticity: e.authenticity,
        providerTime: e.providerTime,
        createdAt: e.createdAt,
      })),
    };
  }

  /** Proxies a WhatsApp media item from IntellixAPI so admins can play/download it in the test tab. */
  async fetchMedia(mediaId: string): Promise<{ buffer: Buffer; contentType: string }> {
    const cleanId = String(mediaId || '').replace(/[^A-Za-z0-9_-]/g, '');
    if (!cleanId) throw new ForbiddenException({ code: 'INVALID_MEDIA_ID', message: 'Invalid media ID.' });
    const token = process.env.INTELLIX_ACCESS_TOKEN || '';
    const base = (process.env.INTELLIX_API_URL || 'https://crmapi.intellixapi.com/api/meta').replace(/\/+$/, '');
    const ver = (process.env.INTELLIX_API_VERSION || 'v19.0').replace(/[^A-Za-z0-9._-]/g, '');
    if (!token) throw new ForbiddenException({ code: 'INTELLIX_ACCESS_TOKEN_MISSING', message: 'INTELLIX_ACCESS_TOKEN is not configured.' });

    try {
      const metaRes = await guardedFetch(`${base}/${ver}/${cleanId}`, {
        headers: { Authorization: `Bearer ${token}`, Accept: 'application/json' },
        timeoutMs: 10000,
        maxBytes: 256 * 1024,
      });
      if (!metaRes.ok) throw new ForbiddenException({ code: 'MEDIA_LOOKUP_FAILED', message: `Media lookup failed (${metaRes.status}).` });
      const meta: any = await metaRes.json();
      if (!meta?.url) throw new ForbiddenException({ code: 'MEDIA_URL_MISSING', message: 'Media URL not returned by provider.' });

      const binRes = await guardedFetch(String(meta.url), {
        headers: { Authorization: `Bearer ${token}` },
        timeoutMs: 20000,
        maxBytes: 16 * 1024 * 1024,
      });
      if (!binRes.ok) throw new ForbiddenException({ code: 'MEDIA_DOWNLOAD_FAILED', message: `Media download failed (${binRes.status}).` });
      const contentType = binRes.headers.get('content-type') || meta.mime_type || 'application/octet-stream';
      return { buffer: await binRes.bytes(), contentType };
    } catch (err) {
      if (err instanceof ForbiddenException) throw err;
      if (err instanceof NetGuardError) {
        throw new ForbiddenException({ code: 'MEDIA_URL_BLOCKED', message: `Media download blocked (${err.code}).` });
      }
      throw new ForbiddenException({ code: 'MEDIA_DOWNLOAD_FAILED', message: (err as Error)?.message || 'Media download failed.' });
    }
  }
}

/** 919876543210 → +91••••••3210: admins can tell senders apart without seeing full numbers. */
export function maskDigits(d: string | null): string | null {
  if (!d) return null;
  return d.length <= 4 ? '••••' : `${d.slice(0, 2)}${'•'.repeat(Math.max(2, d.length - 6))}${d.slice(-4)}`;
}
