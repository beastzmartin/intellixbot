import { Injectable, Logger } from '@nestjs/common';
import type { WhatsAppAssistantSend } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { CentralWalletService } from '../../saas/core/central-wallet.service';
import { AssistantChannelContext, AssistantReplyStatus } from './whatsapp-assistant.types';
import { WhatsAppAssistantQuotaService } from './whatsapp-assistant-quota.service';
import { monthOf, WhatsAppAssistantSettingsService } from './whatsapp-assistant-settings.service';

const METER = 'whatsapp_messages';
/** An unclear send keeps its reservation this long, then the money is free again and the row stays UNKNOWN. */
const HOLD_MS = 48 * 3600_000;

export interface DeliveryReceipt {
  providerMessageId: string;
  status: string;
  billable: boolean | null;
  category: string | null;
}

export type ReserveResult =
  { ok: true; send: WhatsAppAssistantSend } | { ok: false; code: string; duplicate?: boolean };

/**
 * Ledger for assistant replies: limit and money are reserved before a message leaves, and settled after.
 * Platform number: the workspace pays by the platform's own rate, through the same wallet rules as notifications.
 * Workspace number: the workspace pays Meta directly; nothing is charged here and the price is recorded as unknown.
 * A failed settlement never undoes a task or idea, and one reply has one row, so it is never charged twice.
 */
@Injectable()
export class WhatsAppAssistantBillingService {
  private readonly logger = new Logger(WhatsAppAssistantBillingService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly wallet: CentralWalletService,
    private readonly quota: WhatsAppAssistantQuotaService,
    private readonly settings: WhatsAppAssistantSettingsService,
  ) {}

  /** Before any AI is paid for: could the answer be sent? Returns why not. Reserves nothing. */
  async replyBlocked(
    workspaceId: string,
    kind: AssistantChannelContext['kind'],
  ): Promise<string | null> {
    const s = await this.settings.forWorkspace(workspaceId);
    if (!s?.costsAcceptedAt) return 'COSTS_NOT_ACCEPTED';
    if (!(await this.quota.repliesLeft(workspaceId, s.repliesPerMonth))) return 'REPLY_LIMIT';
    if (kind === 'WORKSPACE') return null;
    const q = await this.wallet.quote(workspaceId, METER, 1);
    return q.kind === 'CHARGEABLE' && (await this.wallet.available(workspaceId)) < q.amountMinor
      ? 'INSUFFICIENT_FUNDS'
      : null;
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
          priceStatus: 'UNKNOWN',
          period,
        },
      });
    } catch (err: any) {
      // Durable proof that this reply was already attempted, also when Redis has forgotten it
      if (err?.code === 'P2002') return { ok: false, code: 'ALREADY_ATTEMPTED', duplicate: true };
      throw err;
    }
    // Help for somebody without a workspace: the platform's own message
    if (!workspaceId) return { ok: true, send: await this.update(send, { authorization: 'NONE' }) };

    const s = await this.settings.forWorkspace(workspaceId);
    if (!s?.costsAcceptedAt) return this.refuse(send, 'COSTS_NOT_ACCEPTED');
    if (!(await this.quota.takeReply(workspaceId, s.repliesPerMonth, now)))
      return this.refuse(send, 'REPLY_LIMIT');
    if (channel.kind === 'WORKSPACE')
      return { ok: true, send: await this.update(send, { authorization: 'NONE' }) };
    try {
      const a = await this.authorize(send, workspaceId, now);
      if (a.refused) {
        await this.quota.returnReply(workspaceId, period);
        return this.refuse(send, a.refused);
      }
      return { ok: true, send: await this.update(send, a.data!) };
    } catch (err) {
      await this.quota.returnReply(workspaceId, period);
      await this.refuse(send, 'AUTHORIZATION_ERROR');
      throw err;
    }
  }

  /** Included allowance first, then a wallet hold: the rules of NotificationDeliveryService (DEC-353). */
  private async authorize(
    send: WhatsAppAssistantSend,
    workspaceId: string,
    now: Date,
  ): Promise<{ refused?: string; data?: Partial<WhatsAppAssistantSend> }> {
    const ref = walletRef(send);
    const quote = await this.wallet.quote(workspaceId, METER, 1, now);
    const priced = { currency: quote.currency, priceVersion: quote.priceVersion };
    if (quote.kind === 'INCLUDED') {
      if (await this.wallet.consumeIncluded(workspaceId, METER, 1, ref, now)) {
        return {
          data: { ...priced, authorization: 'INCLUDED', priceStatus: 'CONFIGURED', amountMinor: 0 },
        };
      }
      // Somebody took the last one just now: ask again, which now prices it
      const again = await this.wallet.quote(workspaceId, METER, 1, now);
      if (again.kind === 'INCLUDED') return { refused: 'ALLOWANCE_BUSY' };
      Object.assign(quote, again);
    }
    // No rate is configured. That is an unknown price, not a free message.
    if (quote.kind !== 'CHARGEABLE')
      return {
        data: { ...priced, authorization: 'NO_RATE', priceStatus: 'UNKNOWN', amountMinor: null },
      };
    const r = await this.wallet.reserve(
      workspaceId,
      {
        reference: ref,
        quote,
        scope: 'NOTIFICATION',
        expiresAt: new Date(now.getTime() + HOLD_MS),
        metadata: { source: 'WHATSAPP_ASSISTANT', sendId: send.id },
      },
      now,
    );
    if (r.status !== 'HELD') return { refused: r.status };
    return {
      data: {
        ...priced,
        authorization: 'HOLD',
        priceStatus: 'CONFIGURED',
        amountMinor: quote.amountMinor,
      },
    };
  }

  async settle(
    send: WhatsAppAssistantSend,
    outcome: { status: AssistantReplyStatus; providerMessageId?: string; errorCode?: string },
  ): Promise<void> {
    try {
      if (outcome.status === 'ACCEPTED') {
        if (send.authorization === 'HOLD') await this.wallet.commit(walletRef(send), 1);
        if (send.authorization === 'NO_RATE' && send.workspaceId)
          await this.wallet.recordUsage(send.workspaceId, METER, 1, walletRef(send));
        await this.update(send, {
          status: 'ACCEPTED',
          providerMessageId: outcome.providerMessageId ?? null,
        });
      } else if (outcome.status === 'UNKNOWN') {
        // It may have gone out: nothing is given back and nothing is charged until somebody knows
        await this.update(send, { status: 'UNKNOWN', reason: outcome.errorCode ?? null });
      } else {
        await this.undo(send);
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
          await this.undo(send, true).catch((err) =>
            this.logger.warn(`Assistant reply ${send.id} was not refunded: ${err?.message}`),
          );
        }
      }
    }
  }

  private async undo(send: WhatsAppAssistantSend, committed = false): Promise<void> {
    if (!send.workspaceId) return;
    const ref = walletRef(send);
    if (send.authorization === 'INCLUDED')
      await this.wallet.restoreIncluded(send.workspaceId, METER, 1, ref);
    if (send.authorization === 'HOLD') {
      if (committed) {
        const hold = await this.wallet.getHold(ref);
        if (hold && hold.committedMinor > 0)
          await this.wallet.refund(
            ref,
            hold.committedMinor,
            `${ref}:undelivered`,
            'WhatsApp assistant reply was not delivered',
          );
      } else await this.wallet.release(ref);
    }
    await this.quota.returnReply(send.workspaceId, send.period);
  }

  private async refuse(
    send: WhatsAppAssistantSend,
    code: string,
  ): Promise<{ ok: false; code: string }> {
    await this.update(send, { status: 'REFUSED', reason: code });
    return { ok: false, code };
  }

  private update(
    send: WhatsAppAssistantSend,
    data: Partial<WhatsAppAssistantSend>,
  ): Promise<WhatsAppAssistantSend> {
    return this.prisma.whatsAppAssistantSend.update({ where: { id: send.id }, data });
  }
}

const walletRef = (send: WhatsAppAssistantSend): string => `wa-asst:${send.id}`;
