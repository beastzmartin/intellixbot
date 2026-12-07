import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import {
  getZonedParts,
  isValidTimeZone,
  zonedWallClockToUtc,
} from '../../../common/utils/timezone-date.util';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { CentralWalletService } from '../../saas/core/central-wallet.service';
import { capabilityModule } from './controls';
import {
  AutomationGovernanceService,
  GOVERNANCE_BLOCK_CODES,
} from './automation-governance.service';

const utc = (d: Date) => Prisma.sql`${d.toISOString()}::timestamp`;
const MAX_WINDOW_DAYS = 400;

export interface AnalyticsQuery {
  /** Local dates (YYYY-MM-DD) in `tz`, inclusive, or ISO instants. */
  from?: string;
  to?: string;
  tz?: string;
  ruleId?: string;
  module?: string;
}

interface Window {
  from: Date;
  to: Date;
  tz: string;
  fromLocal: string;
  toLocal: string;
}

/**
 * Automation history, metrics and reconciliation (Part 7, DEC-254). Every money figure comes from the central
 * records (`wallet_holds`, `wallet_transactions`); nothing is re-priced here. Money is shown only with billing.view;
 * without it the response names what was withheld in `restricted`.
 *
 * Definitions (see docs/architecture/AUTOMATION_STUDIO_GOVERNANCE.md §5):
 *   spent      = committed - refunded of holds reserved in the window (status COMMITTED)
 *   pending    = amount of holds still HELD (reserved, not settled): "pending reconciliation"
 *   review     = steps whose billing is under review (outcome unknown), held until an admin resolves them
 *   blocked    = runs that ended or paused on a governance or funds refusal (codes in GOVERNANCE_BLOCK_CODES)
 * Windows: run and hold timestamps are bucketed by local day in `tz`. Wallet budgets themselves are UTC
 * calendar day/month (central owner convention), reported separately under `budget`.
 */
@Injectable()
export class AutomationAnalyticsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly wallet: CentralWalletService,
    private readonly governance: AutomationGovernanceService,
  ) {}

  window(q: AnalyticsQuery, fallbackTz: string, now = new Date()): Window {
    const tz = q.tz ?? fallbackTz;
    if (!isValidTimeZone(tz))
      throw new BadRequestException({
        code: 'TIMEZONE_INVALID',
        message: 'Use an IANA time zone such as Asia/Kolkata.',
      });
    const local = (s: string | undefined, end: boolean): Date | null => {
      if (!s) return null;
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
      if (m) {
        const start = zonedWallClockToUtc(+m[1], +m[2], +m[3], 0, 0, 0, tz);
        if (!end) return start;
        const p = getZonedParts(new Date(start.getTime() + 36 * 3_600_000), tz);
        return zonedWallClockToUtc(p.year, p.month, p.day, 0, 0, 0, tz);
      }
      const d = new Date(s);
      if (Number.isNaN(d.getTime()))
        throw new BadRequestException({
          code: 'WINDOW_INVALID',
          message: 'Use YYYY-MM-DD dates or ISO times.',
        });
      return d;
    };
    const to = local(q.to, true) ?? now;
    const from = local(q.from, false) ?? new Date(to.getTime() - 30 * 86_400_000);
    if (from >= to)
      throw new BadRequestException({
        code: 'WINDOW_INVALID',
        message: 'The start must be before the end.',
      });
    if (to.getTime() - from.getTime() > MAX_WINDOW_DAYS * 86_400_000)
      throw new BadRequestException({
        code: 'WINDOW_TOO_LONG',
        message: `Choose at most ${MAX_WINDOW_DAYS} days.`,
      });
    const fmt = (d: Date) => {
      const p = getZonedParts(d, tz);
      return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
    };
    return { from, to, tz, fromLocal: fmt(from), toLocal: fmt(new Date(to.getTime() - 1)) };
  }

  private async tzOf(workspaceId: string) {
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { timezone: true },
    });
    return ws?.timezone || 'UTC';
  }

  // ---------------------------------------------------------------- history

  async history(
    userId: string,
    workspaceId: string,
    q: AnalyticsQuery & { status?: string; triggerKind?: string; cursor?: string; limit?: number },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_READ, { workspaceId });
    const money = await this.authz.can(userId, PermissionKey.BILLING_VIEW, { workspaceId });
    const w = this.window(q, await this.tzOf(workspaceId));
    const take = Math.min(Math.max(q.limit || 25, 1), 100);
    let cursor: { createdAt: Date; id: string } | null = null;
    if (q.cursor) {
      try {
        const [t, id] = Buffer.from(q.cursor, 'base64url').toString().split('|');
        cursor = { createdAt: new Date(t), id };
        if (Number.isNaN(cursor.createdAt.getTime())) throw new Error();
      } catch {
        throw new BadRequestException({
          code: 'CURSOR_INVALID',
          message: 'Start again from the first page.',
        });
      }
    }
    const runs = await this.prisma.automationRun.findMany({
      where: {
        workspaceId,
        createdAt: { gte: w.from, lt: w.to },
        ...(q.ruleId ? { ruleId: q.ruleId } : {}),
        ...(q.status ? { status: q.status } : {}),
        ...(q.triggerKind ? { triggerKind: q.triggerKind } : {}),
        ...(q.module ? { steps: { some: { capabilityKey: { startsWith: `${q.module}.` } } } } : {}),
        ...(cursor
          ? {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { lt: cursor.id } },
              ],
            }
          : {}),
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      include: {
        rule: { select: { name: true } },
        version: { select: { version: true } },
        steps: {
          select: {
            id: true,
            status: true,
            attemptCount: true,
            capabilityKey: true,
            billingState: true,
            holdReference: true,
            failureCode: true,
          },
        },
      },
    });
    const page = runs.slice(0, take);
    const principals = await this.prisma.user.findMany({
      where: { id: { in: [...new Set(page.map((r) => r.principalId))] } },
      select: { id: true, displayName: true },
    });
    const holds = money
      ? await this.prisma.walletHold.findMany({
          where: {
            reference: {
              in: page.flatMap((r) =>
                r.steps.map((s) => s.holdReference).filter((x): x is string => !!x),
              ),
            },
          },
        })
      : [];
    const txs =
      money && holds.length
        ? await this.prisma.walletTransaction.findMany({
            where: {
              workspaceId,
              OR: holds.map((h) => ({ reference: { startsWith: `hold:${h.reference}:` } })),
            },
            select: { id: true, reference: true, direction: true, amountMinor: true },
          })
        : [];
    const next = runs.length > take ? page[page.length - 1] : null;
    return {
      window: { from: w.from, to: w.to, tz: w.tz },
      retentionCutoff: await this.governance.retentionCutoff(new Date()),
      billingVisible: money,
      restricted: money ? [] : ['charges', 'transactions'],
      nextCursor: next
        ? Buffer.from(`${next.createdAt.toISOString()}|${next.id}`).toString('base64url')
        : null,
      runs: page.map((r) => {
        const refs = new Set(r.steps.map((s) => s.holdReference).filter(Boolean));
        const rh = holds.filter((h) => refs.has(h.reference));
        return {
          id: r.id,
          ruleId: r.ruleId,
          ruleName: r.rule.name,
          version: r.version.version,
          triggerKind: r.triggerKind,
          ranAs: {
            userId: r.principalId,
            name: principals.find((p) => p.id === r.principalId)?.displayName ?? null,
          },
          status: r.status,
          failureCode: r.failureCode,
          pausedReason: r.pausedReason,
          createdAt: r.createdAt,
          startedAt: r.startedAt,
          finishedAt: r.finishedAt,
          durationMs:
            r.startedAt && r.finishedAt ? r.finishedAt.getTime() - r.startedAt.getTime() : null,
          steps: {
            total: r.steps.length,
            failed: r.steps.filter((s) => ['FAILED', 'DEAD_LETTER'].includes(s.status)).length,
            skipped: r.steps.filter((s) => s.status === 'SKIPPED').length,
            retries: r.steps.reduce((n, s) => n + Math.max(0, s.attemptCount - 1), 0),
            modules: [...new Set(r.steps.map((s) => capabilityModule(s.capabilityKey)))].sort(),
          },
          billing: {
            status: r.billingStatus,
            ...(money
              ? {
                  charges: this.sumByCurrency(rh),
                  transactions: txs
                    .filter((t) => rh.some((h) => t.reference.startsWith(`hold:${h.reference}:`)))
                    .map((t) => ({
                      id: t.id,
                      direction: t.direction,
                      amountMinor: t.amountMinor,
                      link: `/billing?transaction=${t.id}`,
                    })),
                }
              : {}),
          },
          link: `/automations/runs/${r.id}`,
        };
      }),
    };
  }

  private sumByCurrency(
    holds: Array<{
      status: string;
      currency: string;
      amountMinor: number;
      committedMinor: number;
      refundedMinor: number;
    }>,
  ) {
    const m = new Map<
      string,
      { currency: string; spentMinor: number; pendingMinor: number; refundedMinor: number }
    >();
    for (const h of holds) {
      const row = m.get(h.currency) ?? {
        currency: h.currency,
        spentMinor: 0,
        pendingMinor: 0,
        refundedMinor: 0,
      };
      if (h.status === 'COMMITTED') {
        row.spentMinor += h.committedMinor - h.refundedMinor;
        row.refundedMinor += h.refundedMinor;
      } else if (h.status === 'HELD') row.pendingMinor += h.amountMinor;
      m.set(h.currency, row);
    }
    return [...m.values()];
  }

  // ---------------------------------------------------------------- metrics

  async metrics(userId: string, workspaceId: string, q: AnalyticsQuery) {
    await this.authz.assertPermission(userId, PermissionKey.AUTOMATION_READ, { workspaceId });
    const money = await this.authz.can(userId, PermissionKey.BILLING_VIEW, { workspaceId });
    const w = this.window(q, await this.tzOf(workspaceId));
    const runFilter = Prisma.sql`r."workspace_id" = ${workspaceId} AND r."created_at" >= ${utc(w.from)} AND r."created_at" < ${utc(w.to)}
      ${q.ruleId ? Prisma.sql`AND r."rule_id" = ${q.ruleId}` : Prisma.empty}
      ${q.module ? Prisma.sql`AND EXISTS (SELECT 1 FROM "automation_step_runs" m WHERE m."run_id" = r."id" AND m."capability_key" LIKE ${`${q.module}.%`})` : Prisma.empty}`;
    const day = Prisma.sql`to_char((r."created_at" AT TIME ZONE 'UTC') AT TIME ZONE ${w.tz}, 'YYYY-MM-DD')`;

    const [perf] = await this.prisma.$queryRaw<Array<Record<string, number | null>>>`
      SELECT count(*)::int AS total,
        count(*) FILTER (WHERE r."status" = 'SUCCEEDED')::int AS succeeded,
        count(*) FILTER (WHERE r."status" = 'FAILED')::int AS failed,
        count(*) FILTER (WHERE r."status" = 'CANCELLED')::int AS cancelled,
        count(*) FILTER (WHERE r."status" = 'EXPIRED')::int AS expired,
        count(*) FILTER (WHERE r."status" IN ('QUEUED','RUNNING','WAITING','PAUSED'))::int AS open,
        count(*) FILTER (WHERE r."status" = 'PAUSED')::int AS paused,
        count(*) FILTER (WHERE r."failure_code" = ANY(${[...GOVERNANCE_BLOCK_CODES]}) OR r."paused_reason" = ANY(${[...GOVERNANCE_BLOCK_CODES]}))::int AS blocked,
        percentile_cont(0.5) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (r."finished_at" - r."started_at")) * 1000)
          FILTER (WHERE r."finished_at" IS NOT NULL AND r."started_at" IS NOT NULL) AS p50,
        percentile_cont(0.95) WITHIN GROUP (ORDER BY EXTRACT(EPOCH FROM (r."finished_at" - r."started_at")) * 1000)
          FILTER (WHERE r."finished_at" IS NOT NULL AND r."started_at" IS NOT NULL) AS p95
      FROM "automation_runs" r WHERE ${runFilter}`;
    const [rel] = await this.prisma.$queryRaw<Array<Record<string, number>>>`
      SELECT count(s.*)::int AS steps,
        count(s.*) FILTER (WHERE s."attempt_count" > 1)::int AS retried,
        COALESCE(sum(GREATEST(s."attempt_count" - 1, 0)), 0)::int AS retries,
        count(s.*) FILTER (WHERE s."status" = 'DEAD_LETTER')::int AS dead_letter,
        count(s.*) FILTER (WHERE s."status" = 'FAILED')::int AS failed,
        count(s.*) FILTER (WHERE s."status" = 'HELD')::int AS held,
        count(s.*) FILTER (WHERE s."billing_state" = 'REVIEW')::int AS review
      FROM "automation_runs" r JOIN "automation_step_runs" s ON s."run_id" = r."id" WHERE ${runFilter}`;
    const failures = await this.prisma.$queryRaw<Array<{ code: string; n: number }>>`
      SELECT COALESCE(r."failure_code", r."paused_reason") AS code, count(*)::int AS n
      FROM "automation_runs" r WHERE ${runFilter} AND (r."failure_code" IS NOT NULL OR r."paused_reason" IS NOT NULL)
      GROUP BY 1 ORDER BY n DESC LIMIT 20`;
    const daily = await this.prisma.$queryRaw<
      Array<{ day: string; runs: number; failed: number; blocked: number }>
    >`
      SELECT ${day} AS day, count(*)::int AS runs,
        count(*) FILTER (WHERE r."status" = 'FAILED')::int AS failed,
        count(*) FILTER (WHERE r."failure_code" = ANY(${[...GOVERNANCE_BLOCK_CODES]}) OR r."paused_reason" = ANY(${[...GOVERNANCE_BLOCK_CODES]}))::int AS blocked
      FROM "automation_runs" r WHERE ${runFilter} GROUP BY 1 ORDER BY 1`;
    const modules = await this.prisma.$queryRaw<
      Array<{ module: string; steps: number; failed: number; succeeded: number }>
    >`
      SELECT split_part(s."capability_key", '.', 1) AS module, count(*)::int AS steps,
        count(*) FILTER (WHERE s."status" IN ('FAILED','DEAD_LETTER'))::int AS failed,
        count(*) FILTER (WHERE s."status" = 'SUCCEEDED')::int AS succeeded
      FROM "automation_runs" r JOIN "automation_step_runs" s ON s."run_id" = r."id" WHERE ${runFilter}
      GROUP BY 1 ORDER BY steps DESC`;
    const perRule = await this.prisma.$queryRaw<
      Array<{
        rule_id: string;
        name: string;
        runs: number;
        failed: number;
        steps: number;
        avg_ms: number | null;
      }>
    >`
      SELECT r."rule_id", ar."name", count(*)::int AS runs,
        count(*) FILTER (WHERE r."status" = 'FAILED')::int AS failed,
        COALESCE(sum((SELECT count(*) FROM "automation_step_runs" s WHERE s."run_id" = r."id")), 0)::int AS steps,
        avg(EXTRACT(EPOCH FROM (r."finished_at" - r."started_at")) * 1000) FILTER (WHERE r."finished_at" IS NOT NULL) AS avg_ms
      FROM "automation_runs" r JOIN "automation_rules" ar ON ar."id" = r."rule_id" WHERE ${runFilter}
      GROUP BY r."rule_id", ar."name" ORDER BY runs DESC LIMIT 100`;

    const total = Number(perf?.total ?? 0);
    const out: Record<string, unknown> = {
      window: {
        from: w.from,
        to: w.to,
        tz: w.tz,
        fromLocal: w.fromLocal,
        toLocal: w.toLocal,
        walletWindow: 'UTC',
      },
      retentionCutoff: await this.governance.retentionCutoff(new Date()),
      filters: { ruleId: q.ruleId ?? null, module: q.module ?? null },
      performance: {
        runs: total,
        succeeded: perf?.succeeded ?? 0,
        failed: perf?.failed ?? 0,
        cancelled: perf?.cancelled ?? 0,
        expired: perf?.expired ?? 0,
        open: perf?.open ?? 0,
        successRate: total ? Number(perf?.succeeded ?? 0) / total : null,
        durationMs: {
          p50: perf?.p50 === null ? null : Math.round(Number(perf?.p50)),
          p95: perf?.p95 === null ? null : Math.round(Number(perf?.p95)),
        },
      },
      reliability: {
        steps: rel?.steps ?? 0,
        retriedSteps: rel?.retried ?? 0,
        retries: rel?.retries ?? 0,
        failedSteps: rel?.failed ?? 0,
        deadLetters: rel?.dead_letter ?? 0,
        heldSteps: rel?.held ?? 0,
        billingReviews: rel?.review ?? 0,
      },
      blocked: { runs: perf?.blocked ?? 0, pausedRuns: perf?.paused ?? 0 },
      failures,
      daily,
      modules,
      perWorkflow: perRule.map((r) => ({
        ruleId: r.rule_id,
        name: r.name,
        runs: r.runs,
        failed: r.failed,
        stepsPerRun: r.runs ? Number(r.steps) / r.runs : 0,
        avgDurationMs: r.avg_ms === null ? null : Math.round(Number(r.avg_ms)),
      })),
      perRun: { stepsPerRun: total ? Number(rel?.steps ?? 0) / total : 0 },
      links: {
        history: '/automations/history',
        billing: '/billing',
        recharge: '/billing?action=recharge',
        transactions: '/billing?tab=transactions',
        aiUsage: '/ai/usage',
      },
      billingVisible: money,
      restricted: money
        ? []
        : ['spend', 'budget', 'allowances', 'perWorkflow.spend', 'modules.spend', 'perRun.spend'],
    };
    if (!money) return out;
    return {
      ...out,
      ...(await this.moneyMetrics(
        workspaceId,
        w,
        q,
        perRule.map((r) => r.rule_id),
      )),
    };
  }

  /** Spend from wallet_holds of scope AUTOMATION reserved in the window, per currency. */
  private async moneyMetrics(workspaceId: string, w: Window, q: AnalyticsQuery, ruleIds: string[]) {
    const holdFilter = Prisma.sql`h."workspace_id" = ${workspaceId} AND h."scope" = 'AUTOMATION'
      AND h."created_at" >= ${utc(w.from)} AND h."created_at" < ${utc(w.to)}
      ${q.ruleId ? Prisma.sql`AND h."metadata"->>'ruleId' = ${q.ruleId}` : Prisma.empty}
      ${q.module ? Prisma.sql`AND EXISTS (SELECT 1 FROM "automation_step_runs" m WHERE m."id" = h."metadata"->>'stepId' AND m."capability_key" LIKE ${`${q.module}.%`})` : Prisma.empty}`;
    const spent = Prisma.sql`CASE WHEN h."status" = 'COMMITTED' THEN h."committed_minor" - h."refunded_minor" ELSE 0 END`;
    const totals = await this.prisma.$queryRaw<
      Array<{
        currency: string;
        spent: number;
        refunded: number;
        pending: number;
        released: number;
        holds: number;
      }>
    >`
      SELECT h."currency", COALESCE(sum(${spent}), 0)::int AS spent,
        COALESCE(sum(h."refunded_minor"), 0)::int AS refunded,
        COALESCE(sum(CASE WHEN h."status" = 'HELD' THEN h."amount_minor" ELSE 0 END), 0)::int AS pending,
        count(*) FILTER (WHERE h."status" IN ('RELEASED','EXPIRED'))::int AS released,
        count(*)::int AS holds
      FROM "wallet_holds" h WHERE ${holdFilter} GROUP BY 1 ORDER BY 1`;
    const daily = await this.prisma.$queryRaw<
      Array<{ day: string; currency: string; spent: number; pending: number }>
    >`
      SELECT to_char((h."created_at" AT TIME ZONE 'UTC') AT TIME ZONE ${w.tz}, 'YYYY-MM-DD') AS day, h."currency",
        COALESCE(sum(${spent}), 0)::int AS spent,
        COALESCE(sum(CASE WHEN h."status" = 'HELD' THEN h."amount_minor" ELSE 0 END), 0)::int AS pending
      FROM "wallet_holds" h WHERE ${holdFilter} GROUP BY 1, 2 ORDER BY 1, 2`;
    const monthly = await this.prisma.$queryRaw<
      Array<{ month: string; currency: string; spent: number }>
    >`
      SELECT to_char((h."created_at" AT TIME ZONE 'UTC') AT TIME ZONE ${w.tz}, 'YYYY-MM') AS month, h."currency",
        COALESCE(sum(${spent}), 0)::int AS spent
      FROM "wallet_holds" h WHERE ${holdFilter} GROUP BY 1, 2 ORDER BY 1, 2`;
    const byRule = await this.prisma.$queryRaw<
      Array<{ rule_id: string; currency: string; spent: number; pending: number }>
    >`
      SELECT h."metadata"->>'ruleId' AS rule_id, h."currency", COALESCE(sum(${spent}), 0)::int AS spent,
        COALESCE(sum(CASE WHEN h."status" = 'HELD' THEN h."amount_minor" ELSE 0 END), 0)::int AS pending
      FROM "wallet_holds" h WHERE ${holdFilter} GROUP BY 1, 2`;
    const byModule = await this.prisma.$queryRaw<
      Array<{ module: string; currency: string; spent: number }>
    >`
      SELECT split_part(s."capability_key", '.', 1) AS module, h."currency", COALESCE(sum(${spent}), 0)::int AS spent
      FROM "wallet_holds" h JOIN "automation_step_runs" s ON s."id" = h."metadata"->>'stepId'
      WHERE ${holdFilter} GROUP BY 1, 2`;
    const [runs] = await this.prisma.$queryRaw<Array<{ n: number }>>`
      SELECT count(DISTINCT h."metadata"->>'runId')::int AS n FROM "wallet_holds" h WHERE ${holdFilter}`;
    const [review] = await this.prisma.$queryRaw<Array<{ n: number }>>`
      SELECT count(*)::int AS n FROM "automation_step_runs" s JOIN "automation_runs" r ON r."id" = s."run_id"
      WHERE r."workspace_id" = ${workspaceId} AND s."billing_state" = 'REVIEW'`;
    const summary = await this.wallet.getSpendSummary(workspaceId, 'AUTOMATION');
    const ctl = (await this.wallet.getControl(workspaceId, 'AUTOMATION')) as {
      ruleBudgets?: unknown;
      dailyLimitMinor?: number | null;
      maxPerRunMinor?: number | null;
    };
    const ruleBudgets = (ctl.ruleBudgets || {}) as Record<string, number>;
    return {
      spend: {
        totals,
        daily,
        monthly,
        pendingReconciliation: {
          heldMinorByCurrency: totals.map((t) => ({
            currency: t.currency,
            amountMinor: t.pending,
          })),
          stepsInReview: review?.n ?? 0,
          explanation:
            'Held amounts are reserved for steps whose provider result has not settled yet; they become spend or are released. Steps in review need an administrator to confirm whether the provider performed the work.',
        },
      },
      perWorkflowSpend: byRule.map((r) => ({
        ruleId: r.rule_id,
        currency: r.currency,
        spentMinor: r.spent,
        pendingMinor: r.pending,
        budgetMinor: Number.isInteger(ruleBudgets[r.rule_id]) ? ruleBudgets[r.rule_id] : null,
        inWindow: ruleIds.includes(r.rule_id),
      })),
      moduleSpend: byModule,
      perRunSpend: totals.map((t) => ({
        currency: t.currency,
        avgMinor: runs?.n ? Math.round(t.spent / runs.n) : 0,
        billedRuns: runs?.n ?? 0,
      })),
      budget: {
        window: 'UTC month',
        paused: summary.paused,
        monthlyBudgetMinor: summary.monthlyBudgetMinor,
        monthlyUsedMinor: summary.monthlyUsedMinor,
        monthlyRemainingMinor: summary.monthlyRemainingMinor,
        utilization: summary.monthlyBudgetMinor
          ? summary.monthlyUsedMinor / summary.monthlyBudgetMinor
          : null,
        dailyLimitMinor: ctl.dailyLimitMinor ?? null,
        maxPerRunMinor: ctl.maxPerRunMinor ?? null,
        currency: summary.walletCurrency,
      },
      allowances: {
        automationRuns: summary.runAllowance,
        wallet: {
          balanceMinor: summary.walletBalanceMinor,
          heldMinor: summary.walletHeldMinor,
          availableMinor: summary.walletAvailableMinor,
          currency: summary.walletCurrency,
        },
      },
    };
  }

  // ---------------------------------------------------------------- reconciliation

  /**
   * Dashboard totals against the ledger for the same holds: for every automation hold reserved in the window, the
   * committed amount must equal its ledger debits and the refunded amount its refund credits. `matches` is true only
   * when every currency agrees and the central reconciler reports no issue for these holds.
   */
  async reconciliation(userId: string, workspaceId: string, q: AnalyticsQuery) {
    await this.authz.assertPermission(userId, PermissionKey.BILLING_VIEW, { workspaceId });
    const w = this.window(q, await this.tzOf(workspaceId));
    const holds = await this.prisma.walletHold.findMany({
      where: { workspaceId, scope: 'AUTOMATION', createdAt: { gte: w.from, lt: w.to } },
    });
    const refs = holds.map((h) => h.reference);
    const debits = refs.length
      ? await this.prisma.walletTransaction.findMany({
          where: {
            workspaceId,
            OR: refs.map((r) => ({ reference: { startsWith: `hold:${r}:` } })),
          },
          select: { reference: true, direction: true, amountMinor: true },
        })
      : [];
    const refundRefs = holds.flatMap((h) =>
      (((h.metadata || {}) as { refundKeys?: string[] }).refundKeys ?? []).flatMap((k) =>
        ['CASH', 'PREPAID', 'PROMO'].map((kind) => `refund:${k}:${kind}`),
      ),
    );
    const credits = refundRefs.length
      ? await this.prisma.walletTransaction.findMany({
          where: { workspaceId, reference: { in: refundRefs } },
          select: { reference: true, amountMinor: true },
        })
      : [];
    const byCurrency = new Map<
      string,
      {
        currency: string;
        dashboardSpentMinor: number;
        ledgerDebitMinor: number;
        ledgerRefundMinor: number;
        pendingMinor: number;
      }
    >();
    for (const h of holds) {
      const row = byCurrency.get(h.currency) ?? {
        currency: h.currency,
        dashboardSpentMinor: 0,
        ledgerDebitMinor: 0,
        ledgerRefundMinor: 0,
        pendingMinor: 0,
      };
      if (h.status === 'COMMITTED') row.dashboardSpentMinor += h.committedMinor - h.refundedMinor;
      if (h.status === 'HELD') row.pendingMinor += h.amountMinor;
      row.ledgerDebitMinor += debits
        .filter((t) => t.reference.startsWith(`hold:${h.reference}:`) && t.direction === 'DEBIT')
        .reduce((n, t) => n + t.amountMinor, 0);
      const keys = ((h.metadata || {}) as { refundKeys?: string[] }).refundKeys ?? [];
      row.ledgerRefundMinor += credits
        .filter((t) => keys.some((k) => t.reference.startsWith(`refund:${k}:`)))
        .reduce((n, t) => n + t.amountMinor, 0);
      byCurrency.set(h.currency, row);
    }
    const currencies = [...byCurrency.values()].map((r) => ({
      ...r,
      ledgerNetMinor: r.ledgerDebitMinor - r.ledgerRefundMinor,
      matches: r.dashboardSpentMinor === r.ledgerDebitMinor - r.ledgerRefundMinor,
    }));
    const issues = (await this.wallet.reconcile(workspaceId)).filter(
      (i) => i.kind === 'BALANCE_LEDGER_MISMATCH' || refs.includes(i.reference),
    );
    return {
      window: { from: w.from, to: w.to, tz: w.tz },
      holds: holds.length,
      currencies,
      issues,
      matches:
        currencies.every((c) => c.matches) &&
        issues.filter((i) => i.kind !== 'STALE_HOLD').length === 0,
      query:
        "Per hold: wallet_holds.committed_minor = SUM(wallet_transactions DEBIT WHERE reference LIKE 'hold:<ref>:%'); refunded_minor = SUM(CREDIT WHERE reference IN refund:<key>:<kind>).",
    };
  }
}
