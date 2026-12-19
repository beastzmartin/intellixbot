import { assertNotSimulated } from '../../../common/simulation/simulation-guard';
import { Injectable, Logger } from '@nestjs/common';
import { Prisma, WalletHold } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { CATALOG_BY_KEY } from './catalog';
import { EntitlementsService } from './entitlements.service';
import { WalletKind, WalletsService } from './wallets.service';
import { SpendCategory, WalletBucket } from '../commerce/commerce.constants';
import { HeldAmount, freeBalances } from '../commerce/wallet-policy';

/**
 * Central Wallet contract (PROPOSED, DEC-230). The only place that may decide and settle a charge for metered work:
 *
 *   quote -> reserve (hold) -> provider work -> commit(actual) | release | expire -> refund (policy)
 *
 * Balances change only through `WalletsService.debit/credit` inside the same transaction that locks every wallet of
 * the workspace (`lockAll`), so concurrent reservations, commits and refunds serialize per workspace. A hold reference
 * is the idempotency identity of one logical billable operation: repeating any call with the same reference returns
 * the first result.
 *
 * Rounding: integer minor units; price = ceil(quantity * unitPriceMinor / unitSize). A charge is never above what was
 * held; usage above the held quantity is recorded as `uncollectedMinor` and not charged.
 */
export const SPEND_SCOPES = ['NOTIFICATION'] as const;
/** Hold scope of an order's wallet part (DEC-497); never committed by usage code. */
export const ORDER_HOLD_SCOPE = 'ORDER';

/** Active holds of a workspace with the spend category of order holds, for bucket-aware availability. */
export async function activeHolds(
  tx: Prisma.TransactionClient,
  workspaceId: string,
  now = new Date(),
  excludeReference?: string,
): Promise<HeldAmount[]> {
  const rows = await tx.walletHold.findMany({
    where: { workspaceId, status: 'HELD', expiresAt: { gt: now }, ...(excludeReference ? { reference: { not: excludeReference } } : {}) },
    select: { amountMinor: true, scope: true, metadata: true },
  });
  return rows.map((h) => ({
    amountMinor: h.amountMinor,
    category: h.scope === ORDER_HOLD_SCOPE ? (((h.metadata || {}) as { category?: SpendCategory }).category ?? 'MODULE') : null,
  }));
}
export type SpendScope = (typeof SPEND_SCOPES)[number];
type Tx = Prisma.TransactionClient;

export type QuoteKind = 'FREE' | 'INCLUDED' | 'CHARGEABLE';
export interface Quote {
  kind: QuoteKind;
  meterKey: string;
  quantity: number;
  unitPriceMinor: number;
  unitSize: number;
  amountMinor: number;
  currency: string | null;
  /** When the price row last changed: a quote is only valid for the price it was made with. */
  priceVersion: string | null;
}

export type ReserveOutcome =
  | { status: 'HELD' | 'DUPLICATE'; hold: WalletHold }
  | {
      status:
        | 'INSUFFICIENT_FUNDS'
        | 'BUDGET_EXCEEDED'
        | 'SPEND_PAUSED'
        | 'CURRENCY_MISMATCH'
        | 'DAILY_LIMIT_EXCEEDED'
        | 'RUN_LIMIT_EXCEEDED'
        | 'RULE_BUDGET_EXCEEDED';
      hold: null;
      detail: string;
    };

export type CommitOutcome =
  | { status: 'COMMITTED' | 'RELEASED' | 'DUPLICATE'; hold: WalletHold }
  | { status: 'NOT_HELD' | 'NOT_FOUND' | 'INSUFFICIENT_AT_COMMIT'; hold: WalletHold | null };

export type RefundOutcome =
  | { status: 'REFUNDED' | 'DUPLICATE'; hold: WalletHold; refundedMinor: number }
  | {
      status: 'NOT_COMMITTED' | 'EXCEEDS_COMMITTED' | 'NOT_FOUND';
      hold: WalletHold | null;
      refundedMinor: 0;
    };

export interface ReconcileIssue {
  workspaceId: string;
  kind: 'BALANCE_LEDGER_MISMATCH' | 'HOLD_DEBIT_MISMATCH' | 'HOLD_REFUND_MISMATCH' | 'STALE_HOLD';
  reference: string;
  expected: number;
  actual: number;
}

interface HoldLedger {
  debits?: Partial<Record<WalletKind, number>>;
  refunds?: Partial<Record<WalletKind, number>>;
  refundKeys?: string[];
  uncollectedMinor?: number;
  [k: string]: unknown;
}

const SPEND_ORDER: WalletKind[] = ['PROMO', 'PREPAID', 'CASH'];
const REFUND_ORDER: WalletKind[] = ['CASH', 'PREPAID', 'PROMO'];
const period = (d: Date) => d.toISOString().slice(0, 7);
/** Raw SQL: columns are UTC `timestamp`, the session time zone may not be UTC. */
const utcSql = (d: Date) => Prisma.sql`${d.toISOString()}::timestamp`;
const monthStart = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

export function priceFor(quantity: number, unitPriceMinor: number, unitSize: number): number {
  if (quantity <= 0 || unitPriceMinor <= 0) return 0;
  return Math.ceil((quantity * unitPriceMinor) / Math.max(1, unitSize));
}

@Injectable()
export class CentralWalletService {
  private readonly logger = new Logger(CentralWalletService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly wallets: WalletsService,
    private readonly entitlements: EntitlementsService,
  ) {}

  /** Current price for a meter. Read-only: never reserves or charges. */
  async quote(
    workspaceId: string,
    meterKey: string,
    quantity: number,
    now = new Date(),
  ): Promise<Quote> {
    if (!Number.isInteger(quantity) || quantity <= 0)
      throw new Error('quantity must be a positive whole number');
    const rate = await this.prisma.usageRate.findUnique({ where: { metric: meterKey } });
    const base = {
      meterKey,
      quantity,
      currency: rate?.currency ?? null,
      priceVersion: rate?.updatedAt?.toISOString() ?? null,
    };
    if (
      await this.includedRemaining(workspaceId, meterKey, now).then(
        (r) => r !== null && r >= quantity,
      )
    ) {
      return { ...base, kind: 'INCLUDED', unitPriceMinor: 0, unitSize: 1, amountMinor: 0 };
    }
    if (!rate?.isActive || rate.amountMinor <= 0) {
      return { ...base, kind: 'FREE', unitPriceMinor: 0, unitSize: 1, amountMinor: 0 };
    }
    return {
      ...base,
      kind: 'CHARGEABLE',
      unitPriceMinor: rate.amountMinor,
      unitSize: rate.unitSize,
      amountMinor: priceFor(quantity, rate.amountMinor, rate.unitSize),
    };
  }

  /** Units of a meter's plan allowance left this period, or null when the plan includes none. */
  private async includedRemaining(
    workspaceId: string,
    meterKey: string,
    now: Date,
  ): Promise<number | null> {
    if (CATALOG_BY_KEY.get(meterKey)?.kind !== 'LIMIT') return null;
    const e = await this.entitlements.forWorkspace(workspaceId);
    const limit = e?.limits[meterKey];
    if (limit === null || limit === undefined) return null;
    const c = await this.prisma.usageCounter.findUnique({
      where: { workspaceId_metric_period: { workspaceId, metric: meterKey, period: period(now) } },
    });
    return Math.max(0, limit - (c?.value || 0));
  }

  /**
   * Consumes included allowance atomically (conditional counter update) for one operation. Idempotent by reference.
   * Returns false when the allowance no longer covers the quantity (another operation took it first).
   */
  async consumeIncluded(
    workspaceId: string,
    meterKey: string,
    quantity: number,
    reference: string,
    now = new Date(),
  ): Promise<boolean> {
    assertNotSimulated('wallet.consumeIncluded');
    const e = await this.entitlements.forWorkspace(workspaceId);
    const limit = e?.limits[meterKey];
    if (limit === null || limit === undefined) return false;
    return this.prisma.$transaction(async (tx) => {
      const seen = await tx.usageRecord.findUnique({ where: { reference: `incl:${reference}` } });
      if (seen) return true;
      const p = period(now);
      await tx.usageCounter.upsert({
        where: { workspaceId_metric_period: { workspaceId, metric: meterKey, period: p } },
        create: { workspaceId, metric: meterKey, period: p, value: 0 },
        update: {},
      });
      const n = await tx.$executeRaw`
        UPDATE "usage_counters" SET "value" = "value" + ${quantity}, "updated_at" = ${now.toISOString()}::timestamp
        WHERE "workspace_id" = ${workspaceId} AND "metric" = ${meterKey} AND "period" = ${p} AND "value" + ${quantity} <= ${limit}`;
      if (n !== 1) return false;
      await tx.usageRecord.create({
        data: { workspaceId, metric: meterKey, quantity, reference: `incl:${reference}` },
      });
      return true;
    });
  }

  /**
   * Gives back included allowance that `consumeIncluded` took for an operation that did not happen (for example an
   * official-fallback authorization that was not needed because the workspace's own channel delivered). Idempotent
   * by reference: the release is its own usage record (`incl-rel:`), so a repeated call returns false and changes
   * nothing. The counter of the period the allowance was taken from is lowered, never below zero.
   */
  async restoreIncluded(
    workspaceId: string,
    meterKey: string,
    quantity: number,
    reference: string,
  ): Promise<boolean> {
    assertNotSimulated('wallet.restoreIncluded');
    try {
      return await this.prisma.$transaction(async (tx) => {
        const taken = await tx.usageRecord.findUnique({ where: { reference: `incl:${reference}` } });
        if (!taken || taken.workspaceId !== workspaceId) return false;
        if (await tx.usageRecord.findUnique({ where: { reference: `incl-rel:${reference}` } })) return false;
        await tx.usageRecord.create({
          data: { workspaceId, metric: meterKey, quantity: -quantity, reference: `incl-rel:${reference}` },
        });
        const p = period(taken.createdAt);
        await tx.$executeRaw`
          UPDATE "usage_counters" SET "value" = GREATEST(0, "value" - ${quantity}), "updated_at" = now()
          WHERE "workspace_id" = ${workspaceId} AND "metric" = ${meterKey} AND "period" = ${p}`;
        return true;
      });
    } catch (err) {
      if ((err as Prisma.PrismaClientKnownRequestError).code === 'P2002') return false; // A concurrent release won
      throw err;
    }
  }

  /** Records usage that was free or settled through a hold. Never charges. Idempotent by reference. */
  async recordUsage(
    workspaceId: string,
    meterKey: string,
    quantity: number,
    reference: string,
    now = new Date(),
  ): Promise<void> {
    assertNotSimulated('wallet.recordUsage');
    await this.prisma
      .$transaction(async (tx) => {
        await tx.usageRecord.create({
          data: { workspaceId, metric: meterKey, quantity, reference: `use:${reference}` },
        });
        const p = period(now);
        await tx.usageCounter.upsert({
          where: { workspaceId_metric_period: { workspaceId, metric: meterKey, period: p } },
          create: { workspaceId, metric: meterKey, period: p, value: quantity },
          update: { value: { increment: quantity } },
        });
      })
      .catch((err: Prisma.PrismaClientKnownRequestError) => {
        if (err.code !== 'P2002') throw err;
      });
  }

  async getControl(workspaceId: string, scope: SpendScope) {
    return (
      (await this.prisma.walletSpendControl.findUnique({
        where: { workspaceId_scope: { workspaceId, scope } },
      })) || {
        workspaceId,
        scope,
        paused: false,
        pausedReason: null,
        monthlyBudgetMinor: null,
        dailyLimitMinor: null,
        maxPerRunMinor: null,
        ruleBudgets: {},
        warnAtPercents: [] as number[],
        updatedById: null,
        createdAt: null,
        updatedAt: null,
      }
    );
  }

  async setControl(
    workspaceId: string,
    scope: SpendScope,
    input: {
      paused?: boolean;
      pausedReason?: string | null;
      monthlyBudgetMinor?: number | null;
      dailyLimitMinor?: number | null;
      maxPerRunMinor?: number | null;
      ruleBudgets?: Record<string, number>;
      warnAtPercents?: number[];
    },
    actorId: string,
  ) {
    for (const k of ['monthlyBudgetMinor', 'dailyLimitMinor', 'maxPerRunMinor'] as const) {
      const v = input[k];
      if (v !== undefined && v !== null && (!Number.isInteger(v) || v < 0))
        throw new Error('INVALID_BUDGET');
    }
    if (
      input.ruleBudgets !== undefined &&
      (typeof input.ruleBudgets !== 'object' ||
        Object.keys(input.ruleBudgets).length > 500 ||
        Object.values(input.ruleBudgets).some((v) => !Number.isInteger(v) || v < 0))
    )
      throw new Error('INVALID_BUDGET');
    if (
      input.warnAtPercents !== undefined &&
      (!Array.isArray(input.warnAtPercents) ||
        input.warnAtPercents.length > 5 ||
        input.warnAtPercents.some((v) => !Number.isInteger(v) || v < 1 || v > 100))
    )
      throw new Error('INVALID_THRESHOLD');
    const limits = {
      ...(input.dailyLimitMinor !== undefined ? { dailyLimitMinor: input.dailyLimitMinor } : {}),
      ...(input.maxPerRunMinor !== undefined ? { maxPerRunMinor: input.maxPerRunMinor } : {}),
      ...(input.ruleBudgets !== undefined
        ? { ruleBudgets: input.ruleBudgets as Prisma.InputJsonValue }
        : {}),
      ...(input.warnAtPercents !== undefined
        ? { warnAtPercents: [...new Set(input.warnAtPercents)].sort((a, b) => a - b) }
        : {}),
    };
    return this.prisma.walletSpendControl.upsert({
      where: { workspaceId_scope: { workspaceId, scope } },
      create: {
        workspaceId,
        scope,
        paused: input.paused ?? false,
        pausedReason: input.paused ? (input.pausedReason ?? null) : null,
        monthlyBudgetMinor: input.monthlyBudgetMinor ?? null,
        ...limits,
        updatedById: actorId,
      },
      update: {
        ...(input.paused !== undefined
          ? {
              paused: input.paused,
              pausedReason: input.paused ? (input.pausedReason ?? null) : null,
            }
          : {}),
        ...(input.monthlyBudgetMinor !== undefined
          ? { monthlyBudgetMinor: input.monthlyBudgetMinor }
          : {}),
        ...limits,
        updatedById: actorId,
      },
    });
  }

  /** Read-only live limits and balances supported by the wallet for a workspace and spending scope. */
  async getSpendSummary(workspaceId: string, scope: SpendScope, now = new Date()) {
    const [control, wallets, heldAll, monthlyUsedMinor] = await Promise.all([
      this.getControl(workspaceId, scope),
      this.prisma.wallet.findMany({
        where: { workspaceId },
        select: { balanceMinor: true, currency: true },
      }),
      this.prisma.walletHold.aggregate({
        where: { workspaceId, status: 'HELD', expiresAt: { gt: now } },
        _sum: { amountMinor: true },
      }),
      this.scopeSpend(this.prisma, workspaceId, scope, now),
    ]);
    const walletBalanceMinor = wallets.reduce((n, w) => n + w.balanceMinor, 0);
    const walletHeldMinor = heldAll._sum.amountMinor || 0;
    const walletAvailableMinor = Math.max(0, walletBalanceMinor - walletHeldMinor);
    const walletCurrency = wallets[0]?.currency ?? null;
    const monthlyRemainingMinor =
      control.monthlyBudgetMinor !== null && control.monthlyBudgetMinor !== undefined
        ? Math.max(0, control.monthlyBudgetMinor - monthlyUsedMinor)
        : null;
    return {
      paused: control.paused,
      pausedReason: control.pausedReason,
      monthlyBudgetMinor: control.monthlyBudgetMinor,
      monthlyUsedMinor,
      monthlyRemainingMinor,
      walletBalanceMinor,
      walletHeldMinor,
      walletAvailableMinor,
      walletCurrency,
    };
  }

  /**
   * Part 7 limits (DEC-252), checked under the same wallet locks as the monthly budget: today's spend (UTC day), the
   * spend of one run (`metadata.runId`) and the monthly spend of one workflow (`metadata.ruleId`). Spend = settled
   * net of refunds plus live holds, like the monthly budget.
   */
  private async limitRefusal(
    tx: Tx,
    workspaceId: string,
    input: { scope: SpendScope; quote: Quote; metadata?: Record<string, unknown> },
    control: {
      dailyLimitMinor?: number | null;
      maxPerRunMinor?: number | null;
      ruleBudgets?: unknown;
    } | null,
    now: Date,
  ): Promise<{
    status: 'DAILY_LIMIT_EXCEEDED' | 'RUN_LIMIT_EXCEEDED' | 'RULE_BUDGET_EXCEEDED';
    detail: string;
  } | null> {
    if (!control) return null;
    const amount = input.quote.amountMinor;
    const spent = async (extra: Prisma.Sql, since: Date | null) => {
      const rows = await tx.$queryRaw<Array<{ n: bigint | null }>>`
        SELECT COALESCE(SUM(CASE WHEN "status" = 'HELD' THEN "amount_minor"
                                 ELSE "committed_minor" - "refunded_minor" END), 0) AS n
        FROM "wallet_holds"
        WHERE "workspace_id" = ${workspaceId} AND "scope" = ${input.scope}
          AND ("status" = 'COMMITTED' OR ("status" = 'HELD' AND "expires_at" > ${utcSql(now)}))
          ${since ? Prisma.sql`AND "created_at" >= ${utcSql(since)}` : Prisma.empty}
          ${extra}`;
      return Number(rows[0]?.n ?? 0);
    };
    if (control.dailyLimitMinor !== null && control.dailyLimitMinor !== undefined) {
      const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      const used = await spent(Prisma.empty, day);
      if (used + amount > control.dailyLimitMinor)
        return {
          status: 'DAILY_LIMIT_EXCEEDED',
          detail: `${used} of ${control.dailyLimitMinor} used today (UTC).`,
        };
    }
    const runId = typeof input.metadata?.runId === 'string' ? input.metadata.runId : null;
    if (runId && control.maxPerRunMinor !== null && control.maxPerRunMinor !== undefined) {
      const used = await spent(Prisma.sql`AND "metadata"->>'runId' = ${runId}`, null);
      if (used + amount > control.maxPerRunMinor)
        return {
          status: 'RUN_LIMIT_EXCEEDED',
          detail: `This run has used ${used} of ${control.maxPerRunMinor}.`,
        };
    }
    const ruleId = typeof input.metadata?.ruleId === 'string' ? input.metadata.ruleId : null;
    const budgets = (control.ruleBudgets || {}) as Record<string, number>;
    if (ruleId && Number.isInteger(budgets[ruleId])) {
      const used = await spent(Prisma.sql`AND "metadata"->>'ruleId' = ${ruleId}`, monthStart(now));
      if (used + amount > budgets[ruleId])
        return {
          status: 'RULE_BUDGET_EXCEEDED',
          detail: `This workflow has used ${used} of its ${budgets[ruleId]} monthly budget.`,
        };
    }
    return null;
  }

  /** Spent (committed minus refunded) this month plus still-held amounts, for one scope. */
  private async scopeSpend(tx: Tx, workspaceId: string, scope: string, now: Date): Promise<number> {
    const [settled, held] = await Promise.all([
      tx.walletHold.aggregate({
        where: { workspaceId, scope, status: 'COMMITTED', settledAt: { gte: monthStart(now) } },
        _sum: { committedMinor: true, refundedMinor: true },
      }),
      tx.walletHold.aggregate({
        where: { workspaceId, scope, status: 'HELD', expiresAt: { gt: now } },
        _sum: { amountMinor: true },
      }),
    ]);
    return (
      (settled._sum.committedMinor || 0) -
      (settled._sum.refundedMinor || 0) +
      (held._sum.amountMinor || 0)
    );
  }

  /**
   * Reserves the quoted amount. All checks (pause, budget, currency, available funds net of other holds) and the
   * insert happen under the workspace wallet locks, so two concurrent reservations cannot both pass on funds or a
   * budget that covers only one.
   */
  async reserve(
    workspaceId: string,
    input: {
      reference: string;
      quote: Quote;
      scope: SpendScope;
      expiresAt: Date;
      metadata?: Record<string, unknown>;
    },
    now = new Date(),
  ): Promise<ReserveOutcome> {
    assertNotSimulated('wallet.reserve');
    const q = input.quote;
    if (q.kind !== 'CHARGEABLE' || q.amountMinor <= 0)
      throw new Error('Only chargeable quotes are reserved');
    return this.prisma.$transaction(async (tx) => {
      const wallets = await this.wallets.lockAll(tx, workspaceId);
      const existing = await tx.walletHold.findUnique({ where: { reference: input.reference } });
      if (existing) return { status: 'DUPLICATE', hold: existing };
      const control = await tx.walletSpendControl.findUnique({
        where: { workspaceId_scope: { workspaceId, scope: input.scope } },
      });
      if (control?.paused)
        return {
          status: 'SPEND_PAUSED',
          hold: null,
          detail: control.pausedReason || 'Spending is paused.',
        };
      const currency = wallets[0]?.currency;
      if (q.currency && currency && q.currency !== currency) {
        return {
          status: 'CURRENCY_MISMATCH',
          hold: null,
          detail: `Price is in ${q.currency}, wallet is in ${currency}.`,
        };
      }
      if (control?.monthlyBudgetMinor !== null && control?.monthlyBudgetMinor !== undefined) {
        const spent = await this.scopeSpend(tx, workspaceId, input.scope, now);
        if (spent + q.amountMinor > control.monthlyBudgetMinor) {
          return {
            status: 'BUDGET_EXCEEDED',
            hold: null,
            detail: `${spent} of ${control.monthlyBudgetMinor} used this month.`,
          };
        }
      }
      const limit = await this.limitRefusal(tx, workspaceId, input, control, now);
      if (limit) return { ...limit, hold: null };
      // Usage may only draw on what order reservations (cash-only, DEC-497) and other holds leave free
      const free = freeBalances(
        Object.fromEntries(wallets.map((w) => [w.kind, w.balanceMinor])) as Record<WalletBucket, number>,
        await activeHolds(tx, workspaceId, now),
      );
      if (free.PROMO + free.PREPAID + free.CASH < q.amountMinor) {
        return {
          status: 'INSUFFICIENT_FUNDS',
          hold: null,
          detail: 'The wallet does not hold enough for this.',
        };
      }
      const hold = await tx.walletHold.create({
        data: {
          workspaceId,
          reference: input.reference,
          scope: input.scope,
          meterKey: q.meterKey,
          quantity: q.quantity,
          unitPriceMinor: q.unitPriceMinor,
          unitSize: q.unitSize,
          amountMinor: q.amountMinor,
          currency: currency || q.currency || 'INR',
          expiresAt: input.expiresAt,
          metadata: {
            ...(input.metadata || {}),
            priceVersion: q.priceVersion,
          } as Prisma.InputJsonValue,
        },
      });
      return { status: 'HELD', hold };
    });
  }

  /** Settles a hold for the usage that actually happened (0 releases it). */
  async commit(
    reference: string,
    actualQuantity: number,
    now = new Date(),
  ): Promise<CommitOutcome> {
    assertNotSimulated('wallet.commit');
    const head = await this.prisma.walletHold.findUnique({ where: { reference } });
    if (!head) return { status: 'NOT_FOUND', hold: null };
    return this.prisma.$transaction(async (tx) => {
      const wallets = await this.wallets.lockAll(tx, head.workspaceId);
      const hold = await tx.walletHold.findUniqueOrThrow({ where: { reference } });
      if (hold.status === 'COMMITTED' || hold.status === 'RELEASED')
        return { status: 'DUPLICATE', hold };
      if (hold.status !== 'HELD') return { status: 'NOT_HELD', hold };
      // Order reservations settle only through WalletLedgerEngine (eligible buckets, order fulfilment)
      if (hold.scope === ORDER_HOLD_SCOPE) return { status: 'NOT_HELD', hold };
      const wanted = priceFor(actualQuantity, hold.unitPriceMinor, hold.unitSize);
      const amount = Math.min(hold.amountMinor, wanted);
      const ledger = (hold.metadata || {}) as HoldLedger;
      if (amount <= 0) {
        const released = await tx.walletHold.update({
          where: { id: hold.id },
          data: { status: 'RELEASED', settledAt: now },
        });
        return { status: 'RELEASED', hold: released };
      }
      const byKind = new Map(wallets.map((w) => [w.kind as WalletKind, w.balanceMinor]));
      if ([...byKind.values()].reduce((a, b) => a + b, 0) < amount)
        return { status: 'INSUFFICIENT_AT_COMMIT', hold };
      const debits: Partial<Record<WalletKind, number>> = {};
      let left = amount;
      for (const kind of SPEND_ORDER) {
        const take = Math.min(left, byKind.get(kind) || 0);
        if (take <= 0) continue;
        await this.wallets.debit(
          hold.workspaceId,
          {
            kind,
            amountMinor: take,
            category: 'USAGE',
            reason: `${hold.meterKey} usage`,
            reference: `hold:${reference}:${kind}`,
          },
          tx,
        );
        debits[kind] = take;
        left -= take;
      }
      const committed = await tx.walletHold.update({
        where: { id: hold.id },
        data: {
          status: 'COMMITTED',
          committedMinor: amount,
          settledAt: now,
          metadata: {
            ...ledger,
            debits,
            uncollectedMinor: Math.max(0, wanted - amount),
          } as Prisma.InputJsonValue,
        },
      });
      return { status: 'COMMITTED', hold: committed };
    });
  }

  async release(reference: string, now = new Date()): Promise<CommitOutcome> {
    return this.prisma.$transaction(async (tx) => {
      const hold = await tx.walletHold.findUnique({ where: { reference } });
      if (!hold) return { status: 'NOT_FOUND', hold: null };
      const n = await tx.walletHold.updateMany({
        where: { id: hold.id, status: 'HELD' },
        data: { status: 'RELEASED', settledAt: now },
      });
      const after = await tx.walletHold.findUniqueOrThrow({ where: { id: hold.id } });
      return n.count === 1
        ? { status: 'RELEASED', hold: after }
        : { status: after.status === 'RELEASED' ? 'DUPLICATE' : 'NOT_HELD', hold: after };
    });
  }

  /** Returns money for a committed hold, newest money first. `refundKey` makes a retried refund harmless. */
  async refund(
    reference: string,
    amountMinor: number,
    refundKey: string,
    reason: string,
  ): Promise<RefundOutcome> {
    assertNotSimulated('wallet.refund');
    if (!Number.isInteger(amountMinor) || amountMinor <= 0) throw new Error('INVALID_AMOUNT');
    const head = await this.prisma.walletHold.findUnique({ where: { reference } });
    if (!head) return { status: 'NOT_FOUND', hold: null, refundedMinor: 0 };
    return this.prisma.$transaction(async (tx) => {
      await this.wallets.lockAll(tx, head.workspaceId);
      const hold = await tx.walletHold.findUniqueOrThrow({ where: { reference } });
      const ledger = (hold.metadata || {}) as HoldLedger;
      if ((ledger.refundKeys || []).includes(refundKey))
        return { status: 'DUPLICATE', hold, refundedMinor: amountMinor };
      if (hold.status !== 'COMMITTED') return { status: 'NOT_COMMITTED', hold, refundedMinor: 0 };
      if (hold.refundedMinor + amountMinor > hold.committedMinor)
        return { status: 'EXCEEDS_COMMITTED', hold, refundedMinor: 0 };
      const refunds = { ...(ledger.refunds || {}) };
      let left = amountMinor;
      for (const kind of REFUND_ORDER) {
        const room = (ledger.debits?.[kind] || 0) - (refunds[kind] || 0);
        const give = Math.min(left, room);
        if (give <= 0) continue;
        await this.wallets.credit(
          hold.workspaceId,
          {
            kind,
            amountMinor: give,
            category: 'REFUND',
            reason,
            reference: `refund:${refundKey}:${kind}`,
          },
          tx,
        );
        refunds[kind] = (refunds[kind] || 0) + give;
        left -= give;
      }
      const updated = await tx.walletHold.update({
        where: { id: hold.id },
        data: {
          refundedMinor: hold.refundedMinor + amountMinor,
          metadata: {
            ...ledger,
            refunds,
            refundKeys: [...(ledger.refundKeys || []), refundKey],
          } as Prisma.InputJsonValue,
        },
      });
      return { status: 'REFUNDED', hold: updated, refundedMinor: amountMinor };
    });
  }

  /** Spendable balance net of active holds. */
  available(workspaceId: string): Promise<number> {
    return this.wallets.available(workspaceId);
  }

  async getHold(reference: string): Promise<WalletHold | null> {
    return this.prisma.walletHold.findUnique({ where: { reference } });
  }

  /**
   * Keeps a hold alive while a person confirms what the provider did. A hold under review must not expire on its own:
   * that would silently drop a charge the provider may have incurred.
   */
  async extendHold(reference: string, until: Date): Promise<boolean> {
    const r = await this.prisma.walletHold.updateMany({
      where: { reference, status: 'HELD', expiresAt: { lt: until } },
      data: { expiresAt: until },
    });
    return r.count === 1;
  }

  /** Releases holds whose time ran out. Returns how many expired. */
  async expireHolds(now = new Date()): Promise<number> {
    const r = await this.prisma.walletHold.updateMany({
      where: { status: 'HELD', expiresAt: { lte: now } },
      data: { status: 'EXPIRED', settledAt: now },
    });
    return r.count;
  }

  /**
   * Compares central records: each wallet balance with its ledger, each settled hold with its debits and refunds,
   * and lists holds past their expiry that are still HELD.
   */
  async reconcile(workspaceId?: string, now = new Date()): Promise<ReconcileIssue[]> {
    const issues: ReconcileIssue[] = [];
    const scopeFilter = workspaceId ? { workspaceId } : {};
    const wallets = await this.prisma.wallet.findMany({
      where: scopeFilter,
    });
    if (wallets.length > 0) {
      const grouped = await this.prisma.walletTransaction.groupBy({
        by: ['walletId', 'direction'],
        where: { walletId: { in: wallets.map((w) => w.id) } },
        _sum: { amountMinor: true },
      });
      const totalsByWallet = new Map<string, { credit: number; debit: number }>();
      for (const row of grouped) {
        const entry = totalsByWallet.get(row.walletId) || { credit: 0, debit: 0 };
        const sum = row._sum.amountMinor || 0;
        if (row.direction === 'CREDIT') entry.credit += sum;
        else if (row.direction === 'DEBIT') entry.debit += sum;
        totalsByWallet.set(row.walletId, entry);
      }
      for (const w of wallets) {
        const t = totalsByWallet.get(w.id) || { credit: 0, debit: 0 };
        if (t.credit - t.debit !== w.balanceMinor) {
          issues.push({
            workspaceId: w.workspaceId,
            kind: 'BALANCE_LEDGER_MISMATCH',
            reference: `wallet:${w.id}`,
            expected: t.credit - t.debit,
            actual: w.balanceMinor,
          });
        }
      }
    }

    const holds = await this.prisma.walletHold.findMany({
      where: {
        ...scopeFilter,
        OR: [{ status: 'COMMITTED' }, { status: 'HELD', expiresAt: { lte: now } }],
      },
    });
    const committedHolds = holds.filter((h) => h.status !== 'HELD');
    const batchedRefConditions: Array<{ reference: { startsWith?: string; in?: string[] } }> = [];
    for (const h of committedHolds) {
      batchedRefConditions.push({ reference: { startsWith: `hold:${h.reference}:` } });
      const refs = this.refundRefs(h);
      if (refs.length > 0) batchedRefConditions.push({ reference: { in: refs } });
    }
    const allHoldTxs =
      batchedRefConditions.length > 0
        ? await this.prisma.walletTransaction.findMany({
            where: { ...scopeFilter, OR: batchedRefConditions },
            select: { reference: true, direction: true, amountMinor: true },
          })
        : [];

    for (const h of holds) {
      if (h.status === 'HELD') {
        issues.push({
          workspaceId: h.workspaceId,
          kind: 'STALE_HOLD',
          reference: h.reference,
          expected: 0,
          actual: h.amountMinor,
        });
        continue;
      }
      const holdPrefix = `hold:${h.reference}:`;
      const refundSet = new Set(this.refundRefs(h));
      const matchedTxs = allHoldTxs.filter(
        (t) => t.reference.startsWith(holdPrefix) || refundSet.has(t.reference),
      );
      const debited = matchedTxs
        .filter((t) => t.direction === 'DEBIT')
        .reduce((n, t) => n + t.amountMinor, 0);
      const refunded = matchedTxs
        .filter((t) => t.direction === 'CREDIT')
        .reduce((n, t) => n + t.amountMinor, 0);
      if (debited !== h.committedMinor) {
        issues.push({
          workspaceId: h.workspaceId,
          kind: 'HOLD_DEBIT_MISMATCH',
          reference: h.reference,
          expected: h.committedMinor,
          actual: debited,
        });
      }
      if (refunded !== h.refundedMinor) {
        issues.push({
          workspaceId: h.workspaceId,
          kind: 'HOLD_REFUND_MISMATCH',
          reference: h.reference,
          expected: h.refundedMinor,
          actual: refunded,
        });
      }
    }
    if (issues.length) this.logger.warn(`Wallet reconciliation found ${issues.length} issue(s)`);
    return issues;
  }

  private refundRefs(h: WalletHold): string[] {
    const keys = ((h.metadata || {}) as HoldLedger).refundKeys || [];
    return keys.flatMap((k) => REFUND_ORDER.map((kind) => `refund:${k}:${kind}`));
  }
}
