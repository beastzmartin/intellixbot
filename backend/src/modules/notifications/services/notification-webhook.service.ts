import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { hmacSha256Matches, secretsMatch } from '../../../common/utils/constant-time.util';
import { NotificationProviderService } from './notification-provider.service';
import { NotificationUsageService } from './notification-usage.service';
import {
  ConfiguredEmailWebhookSecret,
  verifyEmailWebhookRequest,
} from './email-webhook-auth.util';
import { WhatsAppIdentityService } from '../../integrations-hub/messaging/whatsapp-identity.service';

const WHATSAPP_STATUS_RANK: Record<string, number> = {
  PENDING: 1,
  ACCEPTED: 2,
  SENT: 3,
  DELIVERED: 4,
  READ: 5,
  FAILED: 4,
};

const VALID_EMAIL_WEBHOOK_TYPES = new Set([
  'ACCEPTED',
  'PROCESSED',
  'SENT',
  'DELIVERED',
  'DELIVERY',
  'OK',
  'BOUNCE',
  'BOUNCED',
  'COMPLAINT',
  'DROPPED',
  'FAILED',
  'REJECTED',
]);

function sanitizeWebhookPayloadForLog(payload: unknown): Record<string, unknown> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return { rawType: typeof payload };
  }
  const redactKeys = /secret|token|signature|password|authorization|key/i;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload as Record<string, unknown>).slice(0, 32)) {
    out[k] = redactKeys.test(k) ? '[REDACTED]' : v;
  }
  return out;
}

function recipientMatchesMask(recipient: unknown, masked: string | null | undefined): boolean {
  if (typeof recipient !== 'string' || !recipient.trim()) return true;
  if (!masked || !masked.includes('@')) return true;
  const norm = recipient.trim().toLowerCase();
  const atIdx = norm.lastIndexOf('@');
  if (atIdx <= 0) return false;
  const [rLocal, rDom] = [norm.slice(0, atIdx), norm.slice(atIdx + 1)];
  const [mPrefix, mDom] = masked.toLowerCase().split('@');
  if (!mDom || rDom !== mDom) return false;
  const visiblePrefix = mPrefix.replace(/\*+$/, '');
  return visiblePrefix ? rLocal.startsWith(visiblePrefix) : true;
}

/** Kept for callers and tests that import it from here. */
export const verifyTokenMatches = secretsMatch;

@Injectable()
export class NotificationWebhookService {
  private readonly logger = new Logger(NotificationWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly providers: NotificationProviderService,
    private readonly usage: NotificationUsageService,
    @Optional() private readonly waIdentity?: WhatsAppIdentityService,
  ) {}

  async verifyWhatsAppChallenge(params: {
    mode?: string;
    token?: string;
    challenge?: string;
  }): Promise<string> {
    const rt = await this.providers.getActiveWhatsAppRuntimeConfig();
    if (
      params.mode === 'subscribe' &&
      typeof params.challenge === 'string' &&
      verifyTokenMatches(params.token, rt.webhookVerifyToken)
    ) {
      return params.challenge;
    }
    throw new UnauthorizedException({
      code: 'WEBHOOK_VERIFICATION_FAILED',
      message: 'WhatsApp webhook verification token mismatch.',
    });
  }

  private verifyHmacSha256(secret: string, rawBody: Buffer | string | undefined, signatureHeader?: string): boolean {
    if (!secret) return true; // Only enforced when a signing secret is configured
    if (!rawBody) return false;
    return hmacSha256Matches(secret, rawBody, signatureHeader);
  }

  async handleWhatsAppWebhook(params: {
    body: any;
    rawBody?: Buffer;
    signatureHeader?: string;
  }) {
    const rt = await this.providers.getActiveWhatsAppRuntimeConfig();
    const signatureValid = this.verifyHmacSha256(
      rt.webhookSigningSecret,
      params.rawBody || JSON.stringify(params.body || {}),
      params.signatureHeader,
    );

    // Fail closed: without a configured signing secret no callback can be trusted (delivery status drives billing)
    if (!rt.webhookSigningSecret || !signatureValid) {
      await this.prisma.notificationWebhookEvent.create({
        data: {
          providerKey: rt.providerKey,
          channel: 'WHATSAPP',
          externalEventId: `invalid_${Date.now()}_${crypto.randomUUID().slice(0, 8)}`,
          eventType: 'SIGNATURE_INVALID',
          signatureValid: false,
          processingStatus: 'REJECTED',
          payloadJson: JSON.stringify({ error: 'Invalid X-Hub-Signature-256' }),
          errorMessage: 'Webhook HMAC signature verification failed',
        },
      });
      throw new UnauthorizedException({
        code: 'INVALID_WEBHOOK_SIGNATURE',
        message: 'WhatsApp webhook signature verification failed.',
      });
    }

    const entries = Array.isArray(params.body?.entry) ? params.body.entry : [params.body];
    let processed = 0;
    let duplicates = 0;

    for (const entry of entries) {
      const changes = Array.isArray(entry?.changes) ? entry.changes : [{ value: entry }];
      for (const ch of changes) {
        const val = ch?.value || {};

        // 1. Handle delivery statuses (sent / delivered / read / failed)
        if (Array.isArray(val.statuses)) {
          for (const st of val.statuses) {
            const wamid = String(st.id || '').trim();
            const rawStatus = String(st.status || '').toUpperCase();
            const ts = String(st.timestamp || '');
            const extId = `${wamid}:${rawStatus}:${ts}`;

            const dup = await this.prisma.notificationWebhookEvent.findUnique({
              where: { providerKey_externalEventId: { providerKey: rt.providerKey, externalEventId: extId } },
            });
            if (dup) {
              duplicates++;
              continue;
            }

            const mappedStatus =
              rawStatus === 'SENT'
                ? 'SENT'
                : rawStatus === 'DELIVERED'
                ? 'DELIVERED'
                : rawStatus === 'READ'
                ? 'READ'
                : rawStatus === 'FAILED'
                ? 'FAILED'
                : null;

            const delivery = wamid
              ? await this.prisma.notificationDelivery.findFirst({
                  where: { providerMessageId: wamid, channel: 'WHATSAPP' },
                })
              : null;

            let procStatus = 'UNMATCHED';
            if (delivery && mappedStatus) {
              const curRank = WHATSAPP_STATUS_RANK[delivery.status] || 0;
              const nextRank = WHATSAPP_STATUS_RANK[mappedStatus] || 0;
              const occurred = ts && /^\d+$/.test(ts) ? new Date(Number(ts) * 1000) : new Date();

              // Monotonic progression; never regress READ -> DELIVERED -> SENT
              if (nextRank > curRank || (mappedStatus === 'FAILED' && curRank < 4)) {
                const errObj = Array.isArray(st.errors) ? st.errors[0] : null;
                await this.prisma.notificationDelivery.update({
                  where: { id: delivery.id },
                  data: {
                    status: mappedStatus,
                    sentAt: mappedStatus === 'SENT' && !delivery.sentAt ? occurred : delivery.sentAt,
                    deliveredAt:
                      (mappedStatus === 'DELIVERED' || mappedStatus === 'READ') && !delivery.deliveredAt
                        ? occurred
                        : delivery.deliveredAt,
                    readAt: mappedStatus === 'READ' ? occurred : delivery.readAt,
                    failedAt: mappedStatus === 'FAILED' ? occurred : delivery.failedAt,
                    errorCategory: mappedStatus === 'FAILED' ? 'PROVIDER_REJECTED' : delivery.errorCategory,
                    errorCode: mappedStatus === 'FAILED' && errObj?.code ? String(errObj.code) : delivery.errorCode,
                    errorMessage:
                      mappedStatus === 'FAILED' && (errObj?.message || errObj?.title)
                        ? String(errObj.message || errObj.title)
                        : delivery.errorMessage,
                  },
                });
                if (mappedStatus === 'DELIVERED') {
                  await this.usage.recordOutcomeCounter(delivery.workspaceId, 'WHATSAPP', 'DELIVERED');
                } else if (mappedStatus === 'FAILED') {
                  await this.usage.recordOutcomeCounter(delivery.workspaceId, 'WHATSAPP', 'FAILED');
                }
                procStatus = 'PROCESSED';
              } else {
                procStatus = 'IGNORED_OUT_OF_ORDER';
              }
            }

            await this.prisma.notificationWebhookEvent.create({
              data: {
                providerKey: rt.providerKey,
                channel: 'WHATSAPP',
                externalEventId: extId,
                providerMessageId: wamid || null,
                eventType: 'MESSAGE_STATUS',
                status: mappedStatus || rawStatus,
                signatureValid,
                processingStatus: procStatus,
                payloadJson: JSON.stringify(st),
                occurredAt: ts && /^\d+$/.test(ts) ? new Date(Number(ts) * 1000) : new Date(),
                processedAt: new Date(),
              },
            });
            processed++;
          }
        }

        // 2. Handle inbound STOP / UNSUBSCRIBE opt-out commands
        if (Array.isArray(val.messages)) {
          for (const msg of val.messages) {
            const msgId = String(msg.id || `msg_${Date.now()}`);
            const textBody = String(msg.text?.body || '').trim().toUpperCase();
            const fromDigits = String(msg.from || '').replace(/\D/g, '');
            const isOptOut = ['STOP', 'UNSUBSCRIBE', 'OPTOUT', 'OPT-OUT', 'CANCEL'].includes(textBody);
            const isOptIn = ['START', 'RESUME', 'OPTIN', 'OPT-IN'].includes(textBody);

            const dup = await this.prisma.notificationWebhookEvent.findUnique({
              where: { providerKey_externalEventId: { providerKey: rt.providerKey, externalEventId: msgId } },
            });
            if (dup) {
              duplicates++;
              continue;
            }

            let consentProcessingStatus: 'PROCESSED' | 'IGNORED_AMBIGUOUS' = 'PROCESSED';
            if ((isOptOut || isOptIn) && fromDigits.length >= 7) {
              const resolved = this.waIdentity
                ? await this.waIdentity.resolveConsentTarget(fromDigits, { requireVerified: true })
                : await WhatsAppIdentityService.resolveCanonicalUsersForConsent(
                    this.prisma,
                    fromDigits,
                    { requireVerified: true },
                  );
              if (!resolved.ok && resolved.reason === 'AMBIGUOUS_SENDER') {
                consentProcessingStatus = 'IGNORED_AMBIGUOUS';
                this.logger.warn(
                  `Platform WhatsApp consent skipped due to ambiguous phone association`,
                );
              }
              const matchingUsers = resolved.ok ? [{ id: resolved.userId }] : [];
              for (const u of matchingUsers) {
                await this.prisma.notificationConsent.upsert({
                  where: {
                    userId_scopeKey_channel_category: {
                      userId: u.id,
                      scopeKey: 'GLOBAL',
                      channel: 'WHATSAPP',
                      category: 'ALL',
                    },
                  },
                  update: {
                    status: isOptOut ? 'OPTED_OUT' : 'OPTED_IN',
                    source: 'WEBHOOK_STOP',
                    revokedAt: isOptOut ? new Date() : null,
                    consentedAt: isOptIn ? new Date() : undefined,
                  },
                  create: {
                    userId: u.id,
                    scopeKey: 'GLOBAL',
                    workspaceId: null,
                    channel: 'WHATSAPP',
                    category: 'ALL',
                    status: isOptOut ? 'OPTED_OUT' : 'OPTED_IN',
                    source: 'WEBHOOK_STOP',
                    revokedAt: isOptOut ? new Date() : null,
                    consentedAt: isOptIn ? new Date() : null,
                  },
                });
              }
            }

            await this.prisma.notificationWebhookEvent.create({
              data: {
                providerKey: rt.providerKey,
                channel: 'WHATSAPP',
                externalEventId: msgId,
                eventType: isOptOut ? 'OPT_OUT_STOP' : isOptIn ? 'OPT_IN_START' : 'INBOUND_MESSAGE',
                status: textBody.slice(0, 40),
                signatureValid,
                processingStatus: consentProcessingStatus,
                payloadJson: JSON.stringify(sanitizeWebhookPayloadForLog(msg)),
                processedAt: new Date(),
              },
            });
            processed++;
          }
        }
      }
    }

    return { ok: true, processed, duplicates };
  }

  async handleEmailWebhook(params: {
    body: any;
    rawBody?: Buffer;
    signatureHeader?: string;
    headers?: Record<string, string | string[] | undefined>;
  }) {
    const secrets: ConfiguredEmailWebhookSecret[] =
      typeof (this.providers as any)?.getActiveEmailWebhookSigningSecrets === 'function'
        ? await this.providers.getActiveEmailWebhookSigningSecrets()
        : process.env.EMAIL_WEBHOOK_SIGNING_SECRET &&
            process.env.EMAIL_WEBHOOK_SIGNING_SECRET.trim().length >= 16
          ? [
              {
                key: 'PLATFORM_EMAIL_WEBHOOK',
                providerType: 'PLATFORM_ENV',
                secret: process.env.EMAIL_WEBHOOK_SIGNING_SECRET.trim(),
              },
            ]
          : [];

    const auth = verifyEmailWebhookRequest({
      rawBody: params.rawBody,
      headers: params.headers,
      signatureHeader: params.signatureHeader,
      secrets,
    });

    if (!auth.valid) {
      await this.prisma.notificationWebhookEvent
        ?.create({
          data: {
            providerKey: 'EMAIL_WEBHOOK',
            channel: 'EMAIL',
            externalEventId: null,
            eventType: 'AUTH_REJECTED',
            signatureValid: false,
            processingStatus: 'REJECTED',
            payloadJson: JSON.stringify({ reason: auth.reason }),
            errorMessage: `Email webhook authentication rejected (${auth.reason || 'INVALID'})`,
          },
        })
        .catch(() => null);
      throw new ForbiddenException({
        code: 'EMAIL_WEBHOOK_AUTH_FAILED',
        message: 'Email webhook authentication failed or signing is not configured.',
      });
    }

    if (params.body === null || typeof params.body !== 'object') {
      throw new BadRequestException({
        code: 'INVALID_WEBHOOK_PAYLOAD',
        message: 'Email webhook payload must be a JSON object or array of event objects.',
      });
    }

    const events = Array.isArray(params.body) ? params.body : [params.body];
    if (events.length === 0 || events.length > 100) {
      throw new BadRequestException({
        code: 'INVALID_WEBHOOK_PAYLOAD',
        message: 'Email webhook batch must contain between 1 and 100 events.',
      });
    }

    let processed = 0;
    let duplicates = 0;
    let rejected = 0;
    const svixIdHeader =
      typeof params.headers?.['svix-id'] === 'string'
        ? params.headers['svix-id']
        : undefined;
    const webhookIdHeader =
      typeof params.headers?.['x-webhook-id'] === 'string'
        ? params.headers['x-webhook-id']
        : undefined;

    for (const ev of events) {
      if (!ev || typeof ev !== 'object' || Array.isArray(ev)) {
        throw new BadRequestException({
          code: 'INVALID_WEBHOOK_PAYLOAD',
          message: 'Each email webhook event must be an object.',
        });
      }

      const msgId = String(ev.messageId || ev.providerMessageId || ev['Message-ID'] || '').trim();
      const rawType = String(ev.event || ev.eventType || ev.type || '').trim().toUpperCase();
      if (!rawType || !VALID_EMAIL_WEBHOOK_TYPES.has(rawType) || !msgId || msgId.length > 256) {
        throw new BadRequestException({
          code: 'INVALID_WEBHOOK_EVENT',
          message: 'Email webhook event requires a valid eventType and messageId.',
        });
      }

      const eventProviderKey =
        auth.matchedProviderKey && auth.matchedProviderKey !== 'PLATFORM_EMAIL_WEBHOOK'
          ? auth.matchedProviderKey
          : ev.providerKey
            ? String(ev.providerKey).trim()
            : 'EMAIL_WEBHOOK';

      const explicitId = String(ev.eventId || ev.id || svixIdHeader || webhookIdHeader || '').trim();
      const deterministicSuffix = crypto
        .createHash('sha256')
        .update(`${eventProviderKey}|${msgId}|${rawType}|${String(ev.timestamp ?? ev.occurredAt ?? '')}`)
        .digest('hex')
        .slice(0, 32);
      const extId = explicitId || `det:${deterministicSuffix}`;

      let occurredAt = auth.occurredAt ?? new Date();
      if (ev.timestamp || ev.occurredAt) {
        const parsedTs =
          typeof ev.timestamp === 'number'
            ? new Date(ev.timestamp > 1e12 ? ev.timestamp : ev.timestamp * 1000)
            : new Date(String(ev.timestamp || ev.occurredAt));
        if (Number.isNaN(parsedTs.getTime())) {
          throw new BadRequestException({
            code: 'INVALID_WEBHOOK_TIMESTAMP',
            message: 'Malformed email webhook event timestamp.',
          });
        }
        occurredAt = parsedTs;
      }

      const isDeliveredEvent = ['DELIVERED', 'DELIVERY', 'OK'].includes(rawType);
      const isFailureEvent = ['BOUNCE', 'BOUNCED', 'COMPLAINT', 'DROPPED', 'FAILED', 'REJECTED'].includes(rawType);
      const isSentEvent = ['SENT', 'PROCESSED'].includes(rawType);

      let outcomeToRecord: 'DELIVERED' | 'FAILED' | null = null;
      let outcomeWorkspaceId: string | null = null;
      let resultStatus = 'UNMATCHED';

      await this.prisma.$transaction(async (tx) => {
        try {
          await tx.notificationWebhookEvent.create({
            data: {
              providerKey: eventProviderKey,
              channel: 'EMAIL',
              externalEventId: extId,
              providerMessageId: msgId,
              eventType: rawType,
              status: rawType,
              signatureValid: true,
              processingStatus: 'RECEIVED',
              occurredAt,
              payloadJson: JSON.stringify(sanitizeWebhookPayloadForLog(ev)),
            },
          });
        } catch (createErr: any) {
          if (createErr?.code === 'P2002') {
            resultStatus = 'IGNORED_DUPLICATE';
            return;
          }
          throw createErr;
        }

        const delivery = await tx.notificationDelivery.findFirst({
          where: { providerMessageId: msgId, channel: 'EMAIL' },
        });

        if (!delivery) {
          resultStatus = 'UNMATCHED';
          await tx.notificationWebhookEvent.update({
            where: { providerKey_externalEventId: { providerKey: eventProviderKey, externalEventId: extId } },
            data: { processingStatus: 'UNMATCHED', processedAt: new Date() },
          });
          return;
        }

        // Cross-check workspace, provider key, and masked recipient when supplied
        if (ev.workspaceId && delivery.workspaceId !== String(ev.workspaceId)) {
          resultStatus = 'REJECTED';
          await tx.notificationWebhookEvent.update({
            where: { providerKey_externalEventId: { providerKey: eventProviderKey, externalEventId: extId } },
            data: {
              processingStatus: 'REJECTED',
              errorMessage: 'Workspace ownership mismatch for email delivery.',
              processedAt: new Date(),
            },
          });
          return;
        }
        if (
          auth.matchedProviderKey &&
          auth.matchedProviderKey !== 'PLATFORM_EMAIL_WEBHOOK' &&
          delivery.providerKey &&
          delivery.providerKey !== auth.matchedProviderKey
        ) {
          resultStatus = 'REJECTED';
          await tx.notificationWebhookEvent.update({
            where: { providerKey_externalEventId: { providerKey: eventProviderKey, externalEventId: extId } },
            data: {
              processingStatus: 'REJECTED',
              errorMessage: 'Provider identity mismatch for email delivery.',
              processedAt: new Date(),
            },
          });
          return;
        }
        if (ev.providerKey && delivery.providerKey && String(ev.providerKey) !== delivery.providerKey) {
          resultStatus = 'REJECTED';
          await tx.notificationWebhookEvent.update({
            where: { providerKey_externalEventId: { providerKey: eventProviderKey, externalEventId: extId } },
            data: {
              processingStatus: 'REJECTED',
              errorMessage: 'Payload providerKey mismatch.',
              processedAt: new Date(),
            },
          });
          return;
        }
        if ((ev.recipient || ev.email) && !recipientMatchesMask(ev.recipient || ev.email, delivery.recipientMasked)) {
          resultStatus = 'REJECTED';
          await tx.notificationWebhookEvent.update({
            where: { providerKey_externalEventId: { providerKey: eventProviderKey, externalEventId: extId } },
            data: {
              processingStatus: 'REJECTED',
              errorMessage: 'Recipient mismatch for email delivery.',
              processedAt: new Date(),
            },
          });
          return;
        }

        let applied = false;
        if (isDeliveredEvent) {
          const updated = await tx.notificationDelivery.updateMany({
            where: {
              id: delivery.id,
              status: { in: ['PENDING', 'PROCESSING', 'ACCEPTED', 'SENT'] },
            },
            data: { status: 'DELIVERED', deliveredAt: occurredAt },
          });
          if (updated.count === 1) {
            applied = true;
            outcomeToRecord = 'DELIVERED';
            outcomeWorkspaceId = delivery.workspaceId;
          }
        } else if (isFailureEvent) {
          const updated = await tx.notificationDelivery.updateMany({
            where: {
              id: delivery.id,
              status: { in: ['PENDING', 'PROCESSING', 'ACCEPTED', 'SENT'] },
            },
            data: {
              status: 'FAILED',
              failedAt: occurredAt,
              errorCategory: 'PROVIDER_REJECTED',
              errorCode: rawType,
              errorMessage: String(ev.reason || ev.message || `Email provider reported ${rawType}`).slice(0, 500),
            },
          });
          if (updated.count === 1) {
            applied = true;
            outcomeToRecord = 'FAILED';
            outcomeWorkspaceId = delivery.workspaceId;
          }
        } else if (isSentEvent) {
          const updated = await tx.notificationDelivery.updateMany({
            where: {
              id: delivery.id,
              status: { in: ['PENDING', 'PROCESSING', 'ACCEPTED'] },
            },
            data: { status: 'SENT', sentAt: delivery.sentAt ?? occurredAt },
          });
          if (updated.count === 1) {
            applied = true;
          }
        } else if (rawType === 'ACCEPTED') {
          applied = delivery.status === 'PENDING' || delivery.status === 'PROCESSING';
          if (applied) {
            await tx.notificationDelivery.updateMany({
              where: { id: delivery.id, status: { in: ['PENDING', 'PROCESSING'] } },
              data: { status: 'ACCEPTED', sentAt: delivery.sentAt ?? occurredAt },
            });
          }
        }

        resultStatus = applied ? 'PROCESSED' : 'IGNORED_OUT_OF_ORDER';
        await tx.notificationWebhookEvent.update({
          where: { providerKey_externalEventId: { providerKey: eventProviderKey, externalEventId: extId } },
          data: { processingStatus: resultStatus, processedAt: new Date() },
        });
      });

      if (resultStatus === 'IGNORED_DUPLICATE') {
        duplicates++;
      } else if (resultStatus === 'REJECTED') {
        rejected++;
      } else {
        if (outcomeToRecord && outcomeWorkspaceId) {
          await this.usage
            .recordOutcomeCounter(outcomeWorkspaceId, 'EMAIL', outcomeToRecord)
            .catch(() => null);
        }
        processed++;
      }
    }

    return { ok: true, processed, duplicates, rejected };
  }

  async listWebhookEvents(filter?: {
    channel?: string;
    processingStatus?: string;
    page?: number;
    pageSize?: number;
  }) {
    const page = Math.max(1, Number(filter?.page || 1));
    const pageSize = Math.min(100, Math.max(1, Number(filter?.pageSize || 25)));
    const where: any = {};
    if (filter?.channel) where.channel = filter.channel;
    if (filter?.processingStatus) where.processingStatus = filter.processingStatus;

    const [total, items] = await Promise.all([
      this.prisma.notificationWebhookEvent.count({ where }),
      this.prisma.notificationWebhookEvent.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      total,
      page,
      pageSize,
      items: items.map((item) => {
        let parsedPayload: unknown = {};
        try {
          parsedPayload = JSON.parse(item.payloadJson || '{}');
        } catch {
          parsedPayload = {};
        }
        return {
          ...item,
          payloadJson: JSON.stringify(sanitizeWebhookPayloadForLog(parsedPayload)),
        };
      }),
    };
  }
}
