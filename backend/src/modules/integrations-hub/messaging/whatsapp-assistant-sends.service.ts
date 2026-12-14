import { Injectable, Logger } from '@nestjs/common';
import type { WhatsAppAssistantSend } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AssistantChannelContext, AssistantReplyStatus } from './whatsapp-assistant.types';
import { WhatsAppAssistantQuotaService } from './whatsapp-assistant-quota.service';
import { monthOf, WhatsAppAssistantSettingsService } from './whatsapp-assistant-settings.service';

export interface DeliveryReceipt {
  providerMessageId: string;
  status: string;
  billable: boolean | null;
  category: string | null;
}

export type ReserveResult =
  { ok: true; send: WhatsAppAssistantSend } | { ok: false; code: string; duplicate?: boolean };

/**
 * One row per assistant reply, and the monthly limit. Replies are not charged to anybody: no price, wallet or plan
 * allowance is involved. One reply has one row, so it is never sent twice, also when Redis has forgotten it.
 */
@Injectable()
export class WhatsAppAssistantSendsService {
  private readonly logger = new Logger(WhatsAppAssistantSendsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly quota: WhatsAppAssistantQuotaService,
    private readonly settings: WhatsAppAssistantSettingsService,
  ) {}

  /** Before any AI work: could the answer be sent? Reserves nothing. */
  async repliesLeft(workspaceId: string): Promise<boolean> {
    return this.quota.repliesLeft(workspaceId, (await this.settings.limits()).repliesPerMonth);
  }

  async reserve(
    input: {
      logicalKey: string;
      channel: AssistantChannelContext;
      workspaceId: string | null;
      userId: string | null;
    },
    now = new Date(),
  ): Promise<ReserveResult> {
    const { channel, workspaceId } = input;
    const period = monthOf(now);
    let send: WhatsAppAssistantSend;
    try {
      send = await this.prisma.whatsAppAssistantSend.create({
        data: {
          logicalKey: input.logicalKey,
          workspaceId,
          userId: input.userId,
          channel: channel.kind,
          connectionId: channel.kind === 'WORKSPACE' ? channel.connectionId : null,
          billingOwner: channel.kind === 'WORKSPACE' ? 'WORKSPACE' : 'PLATFORM',
          status: 'RESERVED',
          authorization: 'NONE',
          priceStatus: 'NOT_CHARGED',
          period,
        },
      });
    } catch (err: any) {
      // Durable proof that this reply was already attempted, also when Redis has forgotten it
      if (err?.code === 'P2002') return { ok: false, code: 'ALREADY_ATTEMPTED', duplicate: true };
      throw err;
    }
    // Help for somebody without a workspace counts against nobody's limit
    if (!workspaceId) return { ok: true, send };
    const { repliesPerMonth } = await this.settings.limits();
    if (!(await this.quota.takeReply(workspaceId, repliesPerMonth, now))) {
      await this.update(send, { status: 'REFUSED', reason: 'REPLY_LIMIT' });
      return { ok: false, code: 'REPLY_LIMIT' };
    }
    return { ok: true, send };
  }

  async settle(
    send: WhatsAppAssistantSend,
    outcome: { status: AssistantReplyStatus; providerMessageId?: string; errorCode?: string },
  ): Promise<void> {
    try {
      if (outcome.status === 'ACCEPTED') {
        await this.update(send, {
          status: 'ACCEPTED',
          providerMessageId: outcome.providerMessageId ?? null,
        });
      } else if (outcome.status === 'UNKNOWN') {
        // It may have gone out, so it keeps counting against the limit
        await this.update(send, { status: 'UNKNOWN', reason: outcome.errorCode ?? null });
      } else {
        await this.giveBack(send);
        await this.update(send, {
          status: 'FAILED',
          reason: (outcome.errorCode ?? outcome.status).slice(0, 80),
        });
      }
    } catch (err) {
      this.logger.warn(`Assistant reply ${send.id} was not settled: ${(err as Error)?.message}`);
    }
  }

  /** Delivery receipts of authenticated webhooks. Each change happens once; a late receipt never moves back. */
  async applyReceipts(receipts: DeliveryReceipt[], connectionId: string | null): Promise<void> {
    if (!receipts.length) return;
    const sends = await this.prisma.whatsAppAssistantSend.findMany({
      where: {
        connectionId,
        providerMessageId: { in: [...new Set(receipts.map((r) => r.providerMessageId))] },
      },
    });
    for (const send of sends) {
      for (const r of receipts.filter((x) => x.providerMessageId === send.providerMessageId)) {
        const to = r.status.toUpperCase();
        const from = {
          SENT: ['ACCEPTED'],
          DELIVERED: ['ACCEPTED', 'SENT'],
          READ: ['ACCEPTED', 'SENT', 'DELIVERED'],
          FAILED: ['ACCEPTED', 'SENT'],
        }[to];
        if (r.billable !== null || r.category) {
          await this.prisma.whatsAppAssistantSend.update({
            where: { id: send.id },
            data: {
              ...(r.billable !== null ? { providerBillable: r.billable } : {}),
              ...(r.category ? { providerCategory: r.category } : {}),
            },
          });
        }
        if (!from) continue;
        const moved = await this.prisma.whatsAppAssistantSend.updateMany({
          where: { id: send.id, status: { in: from } },
          data: { status: to },
        });
        if (moved.count && to === 'FAILED') {
          await this.giveBack(send).catch((err) =>
            this.logger.warn(`Assistant reply ${send.id} was not given back: ${err?.message}`),
          );
        }
      }
    }
  }

  /** A reply that never arrived does not count. */
  private async giveBack(send: WhatsAppAssistantSend): Promise<void> {
    if (send.workspaceId) await this.quota.returnReply(send.workspaceId, send.period);
  }

  private update(
    send: WhatsAppAssistantSend,
    data: Partial<WhatsAppAssistantSend>,
  ): Promise<WhatsAppAssistantSend> {
    return this.prisma.whatsAppAssistantSend.update({ where: { id: send.id }, data });
  }
}
