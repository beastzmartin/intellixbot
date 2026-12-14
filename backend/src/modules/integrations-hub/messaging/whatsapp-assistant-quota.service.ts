import { Injectable } from '@nestjs/common';
import type { WhatsAppInboundEvent } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AssistantLimits, dayOf, monthOf } from './whatsapp-assistant-settings.service';

export type QuotaRefusal = {
  code: 'USER_TEXT_LIMIT' | 'USER_VOICE_LIMIT' | 'WORKSPACE_LIMIT';
  tell: boolean;
};

/** For counters that are only counted. The largest value the column holds. */
const NO_LIMIT = 2_147_483_647;

/**
 * Daily limits on AI work and the monthly limit on replies. A counter rises only while it is below its limit,
 * in one database statement, so simultaneous messages cannot slip past and the limits hold without Redis.
 */
@Injectable()
export class WhatsAppAssistantQuotaService {
  constructor(private readonly prisma: PrismaService) {}

  /** Adds one if that stays within the limit. */
  async consume(subject: string, metric: string, period: string, limit: number): Promise<boolean> {
    if (limit <= 0) return false;
    const rows = await this.prisma.$queryRaw<Array<{ value: number }>>`
      INSERT INTO "whatsapp_assistant_usage" AS u ("subject", "metric", "period", "value", "updated_at")
      VALUES (${subject}, ${metric}, ${period}, 1, (now() AT TIME ZONE 'utc'))
      ON CONFLICT ("subject", "metric", "period")
      DO UPDATE SET "value" = u."value" + 1, "updated_at" = EXCLUDED."updated_at" WHERE u."value" < ${limit}
      RETURNING u."value"`;
    return rows.length === 1;
  }

  async giveBack(subject: string, metric: string, period: string): Promise<void> {
    await this.prisma.whatsAppAssistantUsage.updateMany({
      where: { subject, metric, period, value: { gt: 0 } },
      data: { value: { decrement: 1 } },
    });
  }

  /**
   * Counts one message that is about to use AI. The person's limit spans all workspaces and numbers, so switching
   * does not help; the workspace limit protects the workspace. A message is counted once, however often it is retried.
   */
  async admitRequest(
    event: WhatsAppInboundEvent,
    userId: string,
    workspaceId: string,
    limits: AssistantLimits,
    voice: boolean,
    now = new Date(),
  ): Promise<QuotaRefusal | null> {
    const first = await this.prisma.whatsAppInboundEvent.updateMany({
      where: { id: event.id, meteredAt: null },
      data: { meteredAt: now },
    });
    if (!first.count) return null;
    const day = dayOf(now);
    const me = `user:${userId}`;
    const ws = `ws:${workspaceId}`;
    const metric = voice ? 'VOICE' : 'TEXT';
    const mine = voice ? limits.voicePerUserPerDay : limits.textPerUserPerDay;
    if (!(await this.consume(me, metric, day, mine))) {
      return {
        code: voice ? 'USER_VOICE_LIMIT' : 'USER_TEXT_LIMIT',
        tell: await this.consume(me, `LIMIT_NOTICE_${metric}`, day, 1),
      };
    }
    if (!(await this.consume(ws, 'REQUEST', day, limits.requestsPerDay))) {
      await this.giveBack(me, metric, day);
      return { code: 'WORKSPACE_LIMIT', tell: await this.consume(me, 'LIMIT_NOTICE_WS', day, 1) };
    }
    await this.consume(ws, metric, day, NO_LIMIT);
    return null;
  }

  takeReply(workspaceId: string, limit: number, now = new Date()): Promise<boolean> {
    return this.consume(`ws:${workspaceId}`, 'REPLY', monthOf(now), limit);
  }

  returnReply(workspaceId: string, period: string): Promise<void> {
    return this.giveBack(`ws:${workspaceId}`, 'REPLY', period);
  }

  async repliesLeft(workspaceId: string, limit: number, now = new Date()): Promise<boolean> {
    const row = await this.prisma.whatsAppAssistantUsage.findUnique({
      where: {
        subject_metric_period: {
          subject: `ws:${workspaceId}`,
          metric: 'REPLY',
          period: monthOf(now),
        },
      },
    });
    return (row?.value ?? 0) < limit;
  }
}
