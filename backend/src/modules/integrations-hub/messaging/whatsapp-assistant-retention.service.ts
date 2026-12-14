import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';

export const CONTENT_MAX_DAYS = 90;
/** Rows without content stay this long, so a repeated provider message is still recognised as old. */
export const TOMBSTONE_DAYS = 120;
const COUNTER_DAYS = 400;
const BATCH = 500;
const DAY = 86_400_000;

export interface AssistantRetentionResult {
  eventsCleared: number;
  draftsCleared: number;
  eventsDeleted: number;
  draftsDeleted: number;
  countersDeleted: number;
}

/**
 * Removes what people wrote to the assistant. Two steps: text, media ids and phone numbers go after the workspace's
 * own period (90 days at most), the empty rows later. Tasks, ideas, the send ledger (no content) and wallet records
 * are never touched. A workspace under legal hold keeps everything.
 */
@Injectable()
export class WhatsAppAssistantRetentionService {
  constructor(private readonly prisma: PrismaService) {}

  async run(now: Date, mode: 'REPORT' | 'APPLY'): Promise<AssistantRetentionResult> {
    const ago = (days: number) =>
      Prisma.sql`${new Date(now.getTime() - days * DAY).toISOString()}::timestamp`;
    // The workspace's period; sooner when the person or the workspace is gone
    const due = (row: string) => Prisma.sql`
      LEFT JOIN "workspaces" w ON w."id" = ${Prisma.raw(row)}."workspace_id"
      LEFT JOIN "users" u ON u."id" = ${Prisma.raw(row)}."user_id"
      LEFT JOIN "whatsapp_assistant_settings" s ON s."workspace_id" = ${Prisma.raw(row)}."workspace_id"
      LEFT JOIN "workspace_data_retention_settings" h ON h."workspace_id" = ${Prisma.raw(row)}."workspace_id"
      WHERE COALESCE(h."legal_hold", false) = false
        AND (
          ${Prisma.raw(row)}."created_at" < ${new Date(now.getTime()).toISOString()}::timestamp
            - make_interval(days => LEAST(${CONTENT_MAX_DAYS}::int, GREATEST(7, COALESCE(s."retention_days", ${CONTENT_MAX_DAYS}::int))))
          OR w."status" = 'DELETED' OR (${Prisma.raw(row)}."workspace_id" IS NOT NULL AND w."id" IS NULL)
          OR u."status" = 'DELETED' OR u."deleted_at" IS NOT NULL
        )`;
    // Never a message or draft somebody is still working on
    const events = Prisma.sql`SELECT e."id" FROM "whatsapp_inbound_events" e ${due('e')}
      AND e."content_purged_at" IS NULL AND e."process_status" <> 'PROCESSING' AND COALESCE(e."reply_status", '') <> 'PENDING'`;
    const drafts = Prisma.sql`SELECT a."id" FROM "whatsapp_assistant_actions" a ${due('a')}
      AND a."content_purged_at" IS NULL AND a."state" NOT IN ('NEEDS_INPUT', 'AWAITING_CONFIRMATION', 'EXECUTING')`;
    const oldEvents = Prisma.sql`SELECT e."id" FROM "whatsapp_inbound_events" e WHERE e."content_purged_at" IS NOT NULL AND e."created_at" < ${ago(TOMBSTONE_DAYS)}`;
    const oldDrafts = Prisma.sql`SELECT a."id" FROM "whatsapp_assistant_actions" a WHERE a."content_purged_at" IS NOT NULL AND a."created_at" < ${ago(TOMBSTONE_DAYS)}`;
    const counters = { updatedAt: { lt: new Date(now.getTime() - COUNTER_DAYS * DAY) } };

    if (mode === 'REPORT') {
      const count = async (q: Prisma.Sql) =>
        Number(
          (await this.prisma.$queryRaw<Array<{ n: bigint }>>`SELECT count(*) AS n FROM (${q}) x`)[0]
            .n,
        );
      return {
        eventsCleared: await count(events),
        draftsCleared: await count(drafts),
        eventsDeleted: await count(oldEvents),
        draftsDeleted: await count(oldDrafts),
        countersDeleted: await this.prisma.whatsAppAssistantUsage.count({ where: counters }),
      };
    }
    const stamp = Prisma.sql`${now.toISOString()}::timestamp`;
    return {
      eventsCleared: await this.drain(
        (n) => this.prisma.$executeRaw`
        UPDATE "whatsapp_inbound_events" SET "text" = NULL, "normalized_text" = NULL, "reply_text" = NULL, "reply_interactive" = NULL, "context_message_id" = NULL, "media_id" = NULL,
          "reply_id" = NULL, "from_phone" = NULL, "content_purged_at" = ${stamp}
        WHERE "id" IN (${events} LIMIT ${n})`,
      ),
      draftsCleared: await this.drain(
        (n) => this.prisma.$executeRaw`
        UPDATE "whatsapp_assistant_actions" SET "instruction" = '', "draft_json" = '{}', "choice_json" = NULL, "prompt" = '', "prompt_interactive" = NULL,
          "result_title" = NULL, "error" = NULL, "content_purged_at" = ${stamp}
        WHERE "id" IN (${drafts} LIMIT ${n})`,
      ),
      eventsDeleted: await this.drain(
        (n) =>
          this.prisma
            .$executeRaw`DELETE FROM "whatsapp_inbound_events" WHERE "id" IN (${oldEvents} LIMIT ${n})`,
      ),
      draftsDeleted: await this.drain(
        (n) =>
          this.prisma
            .$executeRaw`DELETE FROM "whatsapp_assistant_actions" WHERE "id" IN (${oldDrafts} LIMIT ${n})`,
      ),
      countersDeleted: (await this.prisma.whatsAppAssistantUsage.deleteMany({ where: counters }))
        .count,
    };
  }

  /** Small batches, each its own transaction: an interruption loses nothing and the next run continues. */
  private async drain(step: (n: number) => Promise<number>): Promise<number> {
    let total = 0;
    for (;;) {
      const n = await step(BATCH);
      total += n;
      if (n < BATCH) return total;
    }
  }
}
