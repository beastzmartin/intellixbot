import {
  Injectable,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { NotificationProviderService } from './notification-provider.service';
import { NotificationUsageService } from './notification-usage.service';

const WHATSAPP_STATUS_RANK: Record<string, number> = {
  PENDING: 1,
  ACCEPTED: 2,
  SENT: 3,
  DELIVERED: 4,
  READ: 5,
  FAILED: 4,
};

@Injectable()
export class NotificationWebhookService {
  private readonly logger = new Logger(NotificationWebhookService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly providers: NotificationProviderService,
    private readonly usage: NotificationUsageService,
  ) {}

  async verifyWhatsAppChallenge(params: {
    mode?: string;
    token?: string;
    challenge?: string;
  }): Promise<string> {
    const rt = await this.providers.getActiveWhatsAppRuntimeConfig();
    if (
      params.mode === 'subscribe' &&
      rt.webhookVerifyToken &&
      params.token &&
      crypto.timingSafeEqual(
        Buffer.from(String(params.token)),
        Buffer.from(String(rt.webhookVerifyToken)),
      )
    ) {
      return String(params.challenge || '');
    }
    throw new UnauthorizedException({
      code: 'WEBHOOK_VERIFICATION_FAILED',
      message: 'WhatsApp webhook verification token mismatch.',
    });
  }

  private verifyHmacSha256(secret: string, rawBody: Buffer | string | undefined, signatureHeader?: string): boolean {
    if (!secret) return true; // Only enforced when a signing secret is configured
    if (!rawBody || !signatureHeader) return false;
    const hex = signatureHeader.replace(/^sha256=/i, '').trim();
    if (!hex) return false;
    const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
    if (hex.length !== expected.length) return false;
    return crypto.timingSafeEqual(Buffer.from(hex, 'utf8'), Buffer.from(expected, 'utf8'));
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

            if ((isOptOut || isOptIn) && fromDigits.length >= 8) {
              const matchingUsers = await this.prisma.user.findMany({
                where: {
                  deletedAt: null,
                  phoneNumber: { endsWith: fromDigits.slice(-8) },
                },
                select: { id: true },
              });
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
                processingStatus: 'PROCESSED',
                payloadJson: JSON.stringify(msg),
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

  async handleEmailWebhook(params: { body: any; rawBody?: Buffer; signatureHeader?: string }) {
    const events = Array.isArray(params.body) ? params.body : [params.body];
    let processed = 0;

    for (const ev of events) {
      if (!ev) continue;
      const msgId = String(ev.messageId || ev.providerMessageId || ev['Message-ID'] || '').trim();
      const rawType = String(ev.event || ev.eventType || ev.type || '').toUpperCase();
      const extId = String(ev.eventId || `${msgId}:${rawType}:${ev.timestamp || Date.now()}`);

      const dup = await this.prisma.notificationWebhookEvent.findUnique({
        where: { providerKey_externalEventId: { providerKey: 'EMAIL_WEBHOOK', externalEventId: extId } },
      });
      if (dup) continue;

      const delivery = msgId
        ? await this.prisma.notificationDelivery.findFirst({
            where: { providerMessageId: msgId, channel: 'EMAIL' },
          })
        : null;

      let procStatus = 'UNMATCHED';
      if (delivery) {
        if (['DELIVERED', 'DELIVERY', 'OK'].includes(rawType)) {
          await this.prisma.notificationDelivery.update({
            where: { id: delivery.id },
            data: { status: 'DELIVERED', deliveredAt: new Date() },
          });
          await this.usage.recordOutcomeCounter(delivery.workspaceId, 'EMAIL', 'DELIVERED');
          procStatus = 'PROCESSED';
        } else if (['BOUNCE', 'BOUNCED', 'COMPLAINT', 'DROPPED', 'FAILED'].includes(rawType)) {
          await this.prisma.notificationDelivery.update({
            where: { id: delivery.id },
            data: {
              status: 'FAILED',
              failedAt: new Date(),
              errorCategory: 'PROVIDER_REJECTED',
              errorCode: rawType,
              errorMessage: String(ev.reason || ev.message || `Email provider reported ${rawType}`),
            },
          });
          await this.usage.recordOutcomeCounter(delivery.workspaceId, 'EMAIL', 'FAILED');
          procStatus = 'PROCESSED';
        }
      }

      await this.prisma.notificationWebhookEvent.create({
        data: {
          providerKey: 'EMAIL_WEBHOOK',
          channel: 'EMAIL',
          externalEventId: extId,
          providerMessageId: msgId || null,
          eventType: rawType || 'EMAIL_EVENT',
          status: rawType,
          signatureValid: true,
          processingStatus: procStatus,
          payloadJson: JSON.stringify(ev),
          processedAt: new Date(),
        },
      });
      processed++;
    }

    return { ok: true, processed };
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
    return { total, page, pageSize, items };
  }
}
