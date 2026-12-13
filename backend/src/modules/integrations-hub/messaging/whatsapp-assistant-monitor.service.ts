import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { WhatsAppAssistantPolicyService } from './whatsapp-assistant-policy.service';
import { WhatsAppAssistantSettingsService } from './whatsapp-assistant-settings.service';

const num = (v: unknown): number => Number(v ?? 0);

/** Health and figures for platform staff. Counts and codes only: no text, names or phone numbers. */
@Injectable()
export class WhatsAppAssistantMonitorService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly policy: WhatsAppAssistantPolicyService,
    private readonly settings: WhatsAppAssistantSettingsService,
  ) {}

  async overview(days: number) {
    const now = new Date();
    const since = new Date(now.getTime() - days * 86_400_000);
    const from = since.toISOString();
    const [
      paused,
      workspaces,
      sources,
      notes,
      lag,
      latency,
      drafts,
      sends,
      stuckDrafts,
      cleanup,
      templates,
    ] = await Promise.all([
      this.settings.paused(),
      this.prisma.whatsAppAssistantSettings.count({ where: { enabled: true } }),
      this.prisma.whatsAppInboundEvent.groupBy({
        by: ['authenticity'],
        where: { kind: 'MESSAGE', createdAt: { gte: since } },
        _count: true,
      }),
      this.prisma.$queryRaw<Array<{ status: string; note: string | null; n: bigint }>>`
        SELECT "process_status" AS status, split_part(COALESCE("process_note", ''), ':', 1) AS note, count(*) AS n
        FROM "whatsapp_inbound_events" WHERE "kind" = 'MESSAGE' AND "created_at" >= ${from}::timestamp GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 60`,
      this.prisma.$queryRaw<
        Array<{ waiting: bigint; oldest: number | null; retrying: bigint; abandoned: bigint }>
      >`
        SELECT count(*) FILTER (WHERE "process_status" = 'RECEIVED') AS waiting,
          EXTRACT(EPOCH FROM (${now.toISOString()}::timestamp - min("created_at") FILTER (WHERE "process_status" = 'RECEIVED')))::float8 AS oldest,
          count(*) FILTER (WHERE "process_status" = 'RECEIVED' AND "attempts" > 0) AS retrying,
          count(*) FILTER (WHERE "process_status" = 'PROCESSING' AND "locked_at" < ${new Date(now.getTime() - 5 * 60_000).toISOString()}::timestamp) AS abandoned
        FROM "whatsapp_inbound_events"
        WHERE "kind" = 'MESSAGE' AND "process_status" IN ('RECEIVED', 'PROCESSING') AND "authenticity" IN ('SIGNED', 'URL_KEY')`,
      this.prisma.$queryRaw<Array<{ p50: number | null; p95: number | null; p99: number | null }>>`
        SELECT percentile_cont(0.5) WITHIN GROUP (ORDER BY s) AS p50, percentile_cont(0.95) WITHIN GROUP (ORDER BY s) AS p95, percentile_cont(0.99) WITHIN GROUP (ORDER BY s) AS p99
        FROM (SELECT EXTRACT(EPOCH FROM ("processed_at" - "created_at"))::float8 AS s FROM "whatsapp_inbound_events"
          WHERE "kind" = 'MESSAGE' AND "process_status" = 'PROCESSED' AND "user_id" IS NOT NULL AND "created_at" >= ${from}::timestamp) x`,
      this.prisma.whatsAppAssistantAction.groupBy({
        by: ['type', 'state'],
        where: { createdAt: { gte: since } },
        _count: true,
      }),
      this.prisma.whatsAppAssistantSend.groupBy({
        by: ['channel', 'status', 'reason', 'priceStatus', 'currency'],
        where: { createdAt: { gte: since } },
        _count: true,
        _sum: { amountMinor: true },
      }),
      this.prisma.whatsAppAssistantAction.count({
        where: { state: 'EXECUTING', updatedAt: { lt: new Date(now.getTime() - 10 * 60_000) } },
      }),
      this.prisma.systemSetting.findUnique({ where: { key: 'retention.whatsapp.lastRun' } }),
      // Must stay 0: the assistant never sends templates
      this.prisma.messageDelivery.count({
        where: {
          category: 'ASSISTANT_SESSION',
          NOT: { template: 'session_text' },
          createdAt: { gte: since },
        },
      }),
    ]);
    const flags = this.policy.getFlags();
    const queue = {
      waiting: num(lag[0]?.waiting),
      oldestSeconds: lag[0]?.oldest === null ? null : Math.round(num(lag[0]?.oldest)),
      retrying: num(lag[0]?.retrying),
      abandoned: num(lag[0]?.abandoned),
    };
    const failed = notes.filter((n) => n.status === 'FAILED').reduce((s, n) => s + num(n.n), 0);
    const created = drafts
      .filter((d) => ['CREATED', 'APPROVAL_PENDING'].includes(d.state))
      .reduce((s, d) => s + d._count, 0);
    const out = sends
      .filter((s) => !['REFUSED', 'FAILED', 'RESERVED'].includes(s.status))
      .reduce((n, s) => n + s._count, 0);
    const unsigned = sources.find((s) => s.authenticity === 'UNSIGNED')?._count ?? 0;
    const warnings = [
      paused && 'PAUSED',
      flags.enabled && (queue.oldestSeconds ?? 0) > 300 && 'QUEUE_LAG',
      queue.abandoned > 0 && 'ABANDONED_WORK',
      stuckDrafts > 0 && 'UNSETTLED_CREATIONS',
      failed > 0 && 'FAILED_MESSAGES',
      sends.some((s) => s.status === 'UNKNOWN') && 'UNCLEAR_SENDS',
      unsigned > 0 && 'UNSIGNED_WEBHOOKS',
      (flags.templateFallbackEnabled || templates > 0) && 'TEMPLATES',
    ].filter(Boolean);
    return {
      days,
      state: !flags.enabled
        ? 'DISABLED'
        : paused
          ? 'PAUSED'
          : warnings.length
            ? 'DEGRADED'
            : 'HEALTHY',
      warnings,
      switches: {
        enabled: flags.enabled,
        drafting: this.policy.draftingEnabled(),
        platformText: flags.platformTextEnabled,
        workspaceText: flags.workspaceTextEnabled,
        platformVoice: this.policy.voiceEnabled('PLATFORM'),
        workspaceVoice: this.policy.voiceEnabled('WORKSPACE'),
      },
      workspacesEnabled: workspaces,
      inbound: {
        bySource: sources.map((s) => ({
          source: s.authenticity ?? 'NOT_RECORDED',
          count: s._count,
        })),
        outcomes: notes.map((n) => ({ status: n.status, code: n.note || null, count: num(n.n) })),
      },
      queue,
      secondsToAnswer: {
        p50: round(latency[0]?.p50),
        p95: round(latency[0]?.p95),
        p99: round(latency[0]?.p99),
      },
      drafts: {
        byState: drafts.map((d) => ({ type: d.type, state: d.state, count: d._count })),
        created,
        unsettled: stuckDrafts,
      },
      replies: {
        sent: out,
        // A complete request normally takes two: the draft and the result
        perCreatedItem: created ? Math.round((out / created) * 10) / 10 : null,
        templates,
        byStatus: sends.map((s) => ({
          channel: s.channel,
          status: s.status,
          reason: s.reason,
          priceStatus: s.priceStatus,
          currency: s.currency,
          count: s._count,
          amountMinor: s.priceStatus === 'CONFIGURED' ? (s._sum.amountMinor ?? 0) : null,
        })),
      },
      retention: cleanup ? JSON.parse(cleanup.value) : null,
    };
  }
}

const round = (v: number | null | undefined): number | null =>
  v === null || v === undefined ? null : Math.round(Number(v) * 10) / 10;
