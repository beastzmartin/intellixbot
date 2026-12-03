import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AiCreditAccount } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import { AiException } from '../core/ai-errors';
import { AiAlertsService } from './ai-alerts.service';
import { AiControlStore } from './ai-control-store.service';
import {
  BillingMode,
  CHARGED_MODES,
  CreditBuckets,
  customerCharge,
  effectivePricing,
  monthKey,
  parseRates,
  PricingRule,
  nanosToUsdNumber,
  splitCharge,
  totalCredits,
  usdToNanosExact,
} from './control.core';

type Tx = Prisma.TransactionClient;
export type CreditMode = BillingMode;
const MODES: CreditMode[] = ['CREDITS', 'BUDGET', 'USAGE', 'FREE'];

const lockKey = (workspaceId: string) => `ai-budget:${workspaceId}`;
const buckets = (
  a: Pick<AiCreditAccount, 'includedNanos' | 'trialNanos' | 'purchasedNanos'>,
): CreditBuckets => ({
  included: a.includedNanos,
  trial: a.trialNanos,
  purchased: a.purchasedNanos,
});

/**
 * AI credits. A workspace in CREDITS mode can only use the platform key while it has credit; every finished
 * request is debited once (unique request id in the ledger) at provider cost plus markup. All balance changes
 * take the same per-workspace advisory lock as budget reservations, so reservations and debits never race.
 */
@Injectable()
export class AiCreditsService {
  private readonly logger = new Logger(AiCreditsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly store: AiControlStore,
    private readonly entitlements: EntitlementsService,
    private readonly alerts: AiAlertsService,
  ) {}

  private async lock(tx: Tx, workspaceId: string) {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${lockKey(workspaceId)}))`;
  }

  async planCode(workspaceId: string): Promise<string | null> {
    const e = await this.entitlements.forWorkspace(workspaceId).catch(() => null);
    return e?.planCode ?? null;
  }

  async allowance(planCode: string | null) {
    if (!planCode) return null;
    return this.prisma.aiPlanAllowance.findUnique({ where: { planCode } });
  }

  async mode(workspaceId: string, account?: AiCreditAccount | null): Promise<CreditMode> {
    const acc =
      account === undefined
        ? await this.prisma.aiCreditAccount.findUnique({ where: { workspaceId } })
        : account;
    if (acc?.modeOverride && MODES.includes(acc.modeOverride as CreditMode))
      return acc.modeOverride as CreditMode;
    const allowance = await this.allowance(await this.planCode(workspaceId));
    return allowance?.enforceCredits ? 'CREDITS' : 'BUDGET';
  }

  /** The workspace's pricing: platform defaults with the workspace's custom markup, fee and feature rates. */
  async pricing(account: AiCreditAccount | null): Promise<PricingRule> {
    const cfg = await this.store.config();
    return effectivePricing(cfg, {
      markupBps: account?.markupBpsOverride ?? null,
      fixedFeeNanos: account?.fixedFeeNanosOverride ?? null,
      featureRates: parseRates(account?.featureRatesJson),
    });
  }

  /**
   * Brings an account up to date under the lock: creates it, starts this month's included credits (expiring last
   * month's leftover), grants the trial once and expires it when its time is up. Every step is idempotent.
   */
  async refreshAccount(tx: Tx, workspaceId: string, now = new Date()): Promise<AiCreditAccount> {
    let acc = await tx.aiCreditAccount.findUnique({ where: { workspaceId } });
    if (!acc) acc = await tx.aiCreditAccount.create({ data: { workspaceId } });
    const allowance = await this.allowance(await this.planCode(workspaceId));
    const month = monthKey(now);
    if (acc.includedPeriod !== month) {
      if (acc.includedNanos > 0n) {
        acc = await this.write(
          tx,
          acc,
          { included: 0n },
          {
            entryType: 'INCLUDED_EXPIRY',
            amountNanos: -acc.includedNanos,
            bucket: 'INCLUDED',
            idempotencyKey: `included-expiry:${workspaceId}:${acc.includedPeriod}`,
            reason: `Unused included credits of ${acc.includedPeriod} expired`,
          },
        );
      }
      const grant = allowance?.monthlyIncludedNanos ?? 0n;
      if (grant > 0n) {
        acc = await this.write(
          tx,
          acc,
          { included: grant },
          {
            entryType: 'INCLUDED_GRANT',
            amountNanos: grant,
            bucket: 'INCLUDED',
            idempotencyKey: `included:${workspaceId}:${month}`,
            reason: `Included AI credits for ${month} (${allowance?.planCode} plan)`,
          },
        );
      }
      acc = await tx.aiCreditAccount.update({
        where: { workspaceId },
        data: { includedPeriod: month },
      });
    } else if (allowance && allowance.monthlyIncludedNanos > 0n) {
      // The plan's allowance was raised during the month: grant the difference (never claws back a reduction)
      const granted = await tx.aiCreditEntry.aggregate({
        where: {
          workspaceId,
          entryType: 'INCLUDED_GRANT',
          idempotencyKey: { startsWith: `included:${workspaceId}:${month}` },
        },
        _sum: { amountNanos: true },
      });
      const missing = allowance.monthlyIncludedNanos - (granted._sum.amountNanos ?? 0n);
      if (missing > 0n) {
        acc = await this.write(
          tx,
          acc,
          { included: acc.includedNanos + missing },
          {
            entryType: 'INCLUDED_GRANT',
            amountNanos: missing,
            bucket: 'INCLUDED',
            idempotencyKey: `included:${workspaceId}:${month}:${allowance.monthlyIncludedNanos}`,
            reason: `Included AI credits for ${month} raised to ${nanosToUsdNumber(allowance.monthlyIncludedNanos)} USD (${allowance.planCode} plan)`,
          },
        );
      }
    }
    if (!acc.trialGrantedAt && allowance && allowance.trialNanos > 0n) {
      const expires = new Date(now.getTime() + Math.max(1, allowance.trialDays) * 86_400_000);
      acc = await this.write(
        tx,
        acc,
        { trial: acc.trialNanos + allowance.trialNanos },
        {
          entryType: 'TRIAL_GRANT',
          amountNanos: allowance.trialNanos,
          bucket: 'TRIAL',
          idempotencyKey: `trial:${workspaceId}`,
          reason: `Trial AI credits until ${expires.toISOString().slice(0, 10)}`,
        },
      );
      acc = await tx.aiCreditAccount.update({
        where: { workspaceId },
        data: { trialGrantedAt: now, trialExpiresAt: expires },
      });
    }
    if (acc.trialExpiresAt && acc.trialExpiresAt <= now && acc.trialNanos > 0n) {
      acc = await this.write(
        tx,
        acc,
        { trial: 0n },
        {
          entryType: 'TRIAL_EXPIRY',
          amountNanos: -acc.trialNanos,
          bucket: 'TRIAL',
          idempotencyKey: `trial-expiry:${workspaceId}`,
          reason: 'Unused trial credits expired',
        },
      );
    }
    return acc;
  }

  /** Updates the buckets and appends the ledger entry in the same transaction. */
  private async write(
    tx: Tx,
    acc: AiCreditAccount,
    next: Partial<CreditBuckets>,
    entry: Omit<Prisma.AiCreditEntryUncheckedCreateInput, 'workspaceId' | 'balanceAfterNanos'>,
  ): Promise<AiCreditAccount> {
    const after: CreditBuckets = { ...buckets(acc), ...next };
    await tx.aiCreditEntry.create({
      data: { ...entry, workspaceId: acc.workspaceId, balanceAfterNanos: totalCredits(after) },
    });
    return tx.aiCreditAccount.update({
      where: { workspaceId: acc.workspaceId },
      data: {
        includedNanos: after.included,
        trialNanos: after.trial,
        purchasedNanos: after.purchased,
      },
    });
  }

  /** Inside the reservation transaction: refuses when a CREDITS workspace cannot cover this request. */
  async checkBeforeRequest(
    tx: Tx,
    workspaceId: string,
    estimateNanos: bigint,
    feature = '*',
  ): Promise<void> {
    const acc = await this.refreshAccount(tx, workspaceId);
    if (acc.unlimited || (await this.mode(workspaceId, acc)) !== 'CREDITS') return;
    const rule = await this.pricing(acc);
    // Running requests are reserved at their own features' rates
    const pending = await tx.$queryRaw<Array<{ feature: string; total: bigint | null }>>`
      SELECT feature, COALESCE(SUM(GREATEST(cost_nanos, estimated_cost_nanos)), 0)::bigint AS total
      FROM ai_requests WHERE workspace_id = ${workspaceId} AND status = 'PENDING' AND key_source = 'PLATFORM'
      GROUP BY feature`;
    const reserved = pending.reduce(
      (sum, p) => sum + customerCharge(BigInt(p.total ?? 0), rule, p.feature, true).chargeNanos,
      0n,
    );
    const balance = totalCredits(buckets(acc));
    const need = customerCharge(estimateNanos, rule, feature, true).chargeNanos;
    if (balance - reserved < need || balance <= 0n) {
      await this.alerts.raise({
        kind: 'CREDITS_EXHAUSTED',
        severity: 'CRITICAL',
        workspaceId,
        dedupeKey: `credits-exhausted:${workspaceId}`,
        message: 'AI credits ran out; AI requests are refused until credits are added.',
        data: { balanceUsd: nanosToUsdNumber(balance) },
      });
      throw new AiException(
        'AI_CREDITS_EXHAUSTED',
        'This workspace has no AI credits left. A workspace owner can request an AI add-on in AI settings.',
        { balanceUsd: nanosToUsdNumber(balance), requiredUsd: nanosToUsdNumber(need) },
      );
    }
  }

  /**
   * Charges a finished platform-key request once: works out the customer charge (cost + markup + fee, by feature
   * rate), stores it on the request, and writes one USAGE ledger entry. CREDITS workspaces pay from their buckets;
   * USAGE (postpaid) workspaces get a POSTPAID entry that leaves the prepaid balance alone and is billed on a usage
   * invoice; BUDGET and FREE workspaces are not charged. The ledger's unique request id makes a second charge
   * impossible, and retried attempts inside one request are one request.
   */
  async debitRequest(requestId: string): Promise<'DEBITED' | 'SKIPPED' | 'DUPLICATE'> {
    const req = await this.prisma.aiRequest.findUnique({ where: { id: requestId } });
    if (!req || !req.workspaceId || req.keySource !== 'PLATFORM') return 'SKIPPED';
    if (!['SUCCESS', 'FAILED'].includes(req.status)) return 'SKIPPED';
    const workspaceId = req.workspaceId;
    try {
      const outcome = await this.prisma.$transaction(async (tx) => {
        await this.lock(tx, workspaceId);
        if (await tx.aiCreditEntry.findUnique({ where: { requestId } }))
          return 'DUPLICATE' as const;
        const acc = await this.refreshAccount(tx, workspaceId);
        const mode = await this.mode(workspaceId, acc);
        const rule = await this.pricing(acc);
        const charge = CHARGED_MODES.includes(mode)
          ? customerCharge(req.costNanos, rule, req.feature, req.status === 'SUCCESS')
          : { chargeNanos: 0n, rateBps: 10_000, fixedFeeNanos: 0n };
        await tx.aiRequest.update({
          where: { id: requestId },
          data: { chargedNanos: charge.chargeNanos, billingMode: mode },
        });
        if (charge.chargeNanos <= 0n) return 'SKIPPED' as const;
        const common = {
          entryType: 'USAGE',
          requestId,
          costNanos: req.costNanos,
          markupBps: rule.markupBps,
          fixedFeeNanos: charge.fixedFeeNanos,
          rateBps: charge.rateBps,
          reference: `${req.feature} · ${req.model || req.requestedModel || 'model'}`,
        };
        if (mode === 'USAGE') {
          await tx.aiCreditEntry.create({
            data: {
              ...common,
              workspaceId,
              amountNanos: -charge.chargeNanos,
              bucket: 'POSTPAID',
              balanceAfterNanos: totalCredits(buckets(acc)),
            },
          });
          return 'DEBITED' as const;
        }
        const split = splitCharge(buckets(acc), charge.chargeNanos);
        await this.write(tx, acc, split.after, {
          ...common,
          amountNanos: -split.charged,
          bucket: split.bucket,
          reason:
            split.shortfall > 0n ? `Not covered: ${nanosToUsdNumber(split.shortfall)} USD` : null,
        });
        return 'DEBITED' as const;
      });
      if (outcome === 'DEBITED') await this.checkLowBalance(workspaceId);
      return outcome;
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
        return 'DUPLICATE';
      throw err;
    }
  }

  /**
   * After a cost was reconciled from OpenRouter's records, corrects the debit by the difference (one adjustment
   * per final cost, so running this again changes nothing).
   */
  async resettle(requestId: string): Promise<'ADJUSTED' | 'UNCHANGED' | 'SKIPPED'> {
    const req = await this.prisma.aiRequest.findUnique({ where: { id: requestId } });
    const entry = await this.prisma.aiCreditEntry.findUnique({ where: { requestId } });
    if (!req || !entry || !req.workspaceId) return 'SKIPPED';
    if (entry.costNanos === req.costNanos) return 'UNCHANGED';
    const markup = entry.markupBps ?? 0;
    // Re-price with the rule the original charge used (a later price change never rewrites history)
    const rule: PricingRule = {
      markupBps: markup,
      fixedFeeNanos: entry.fixedFeeNanos ?? 0n,
      featureRates: { '*': entry.rateBps ?? 10_000 },
    };
    const postpaid = entry.bucket === 'POSTPAID';
    const already = -entry.amountNanos;
    const adjustments = await this.prisma.aiCreditEntry.findMany({
      where: {
        workspaceId: req.workspaceId,
        entryType: 'ADJUSTMENT',
        idempotencyKey: { startsWith: `adj:${requestId}:` },
      },
    });
    const adjusted = adjustments.reduce((s, a) => s - a.amountNanos, 0n);
    const target = customerCharge(req.costNanos, rule, req.feature, req.status === 'SUCCESS');
    const diff = target.chargeNanos - (already + adjusted);
    if (diff === 0n) return 'UNCHANGED';
    const key = `adj:${requestId}:${req.costNanos}`;
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.lock(tx, req.workspaceId as string);
        const acc = await this.refreshAccount(tx, req.workspaceId as string);
        await tx.aiRequest.update({
          where: { id: requestId },
          data: { chargedNanos: target.chargeNanos },
        });
        if (postpaid) {
          await tx.aiCreditEntry.create({
            data: {
              workspaceId: req.workspaceId as string,
              entryType: 'ADJUSTMENT',
              amountNanos: -diff,
              bucket: 'POSTPAID',
              balanceAfterNanos: totalCredits(buckets(acc)),
              idempotencyKey: key,
              costNanos: req.costNanos,
              markupBps: markup,
              reference: `Cost correction for request ${requestId.slice(0, 8)}`,
              reason:
                diff > 0n
                  ? 'OpenRouter recorded a higher cost than estimated'
                  : 'OpenRouter recorded a lower cost than estimated',
            },
          });
        } else if (diff > 0n) {
          const split = splitCharge(buckets(acc), diff);
          await this.write(tx, acc, split.after, {
            entryType: 'ADJUSTMENT',
            amountNanos: -split.charged,
            bucket: split.bucket,
            idempotencyKey: key,
            costNanos: req.costNanos,
            markupBps: markup,
            reference: `Cost correction for request ${requestId.slice(0, 8)}`,
            reason: 'OpenRouter recorded a higher cost than estimated',
          });
        } else {
          const back = -diff;
          const to =
            entry.bucket === 'INCLUDED' || entry.bucket === 'TRIAL' ? entry.bucket : 'PURCHASED';
          const b = buckets(acc);
          await this.write(
            tx,
            acc,
            to === 'INCLUDED'
              ? { included: b.included + back }
              : to === 'TRIAL'
                ? { trial: b.trial + back }
                : { purchased: b.purchased + back },
            {
              entryType: 'ADJUSTMENT',
              amountNanos: back,
              bucket: to,
              idempotencyKey: key,
              costNanos: req.costNanos,
              markupBps: markup,
              reference: `Cost correction for request ${requestId.slice(0, 8)}`,
              reason: 'OpenRouter recorded a lower cost than estimated',
            },
          );
        }
      });
      return 'ADJUSTED';
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
        return 'UNCHANGED';
      throw err;
    }
  }

  async checkLowBalance(workspaceId: string) {
    const acc = await this.prisma.aiCreditAccount.findUnique({ where: { workspaceId } });
    if (!acc) return;
    const cfg = await this.store.config();
    const threshold = acc.lowBalanceNanos ?? usdToNanosExact(cfg.lowCreditUsd);
    const balance = totalCredits(buckets(acc));
    if (balance <= 0n) {
      await this.alerts.raise({
        kind: 'CREDITS_EXHAUSTED',
        severity: 'CRITICAL',
        workspaceId,
        dedupeKey: `credits-exhausted:${workspaceId}`,
        message: 'AI credits ran out; AI requests are refused until credits are added.',
        data: { balanceUsd: 0 },
      });
    } else if (balance < threshold) {
      await this.alerts.raise({
        kind: 'LOW_CREDITS',
        severity: 'WARNING',
        workspaceId,
        dedupeKey: `low-credits:${workspaceId}`,
        message: `AI credits are low: ${nanosToUsdNumber(balance).toFixed(4)} USD left.`,
        data: { balanceUsd: nanosToUsdNumber(balance), thresholdUsd: nanosToUsdNumber(threshold) },
      });
    } else {
      await this.alerts.resolve(`low-credits:${workspaceId}`);
      await this.alerts.resolve(`credits-exhausted:${workspaceId}`);
    }
  }

  // ---- reading ---------------------------------------------------------------------------------------------

  async summary(workspaceId: string) {
    const acc = await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, workspaceId);
      return this.refreshAccount(tx, workspaceId);
    });
    const mode = await this.mode(workspaceId, acc);
    const planCode = await this.planCode(workspaceId);
    const allowance = await this.allowance(planCode);
    const rate = await this.store.currentRate();
    const cfg = await this.store.config();
    const bal = totalCredits(buckets(acc));
    return {
      workspaceId,
      mode,
      modeOverride: acc.modeOverride,
      planCode,
      balanceUsd: nanosToUsdNumber(bal),
      balanceInr: rate ? Math.round(nanosToUsdNumber(bal) * rate.rate * 100) / 100 : null,
      buckets: {
        includedUsd: nanosToUsdNumber(acc.includedNanos),
        trialUsd: nanosToUsdNumber(acc.trialNanos),
        purchasedUsd: nanosToUsdNumber(acc.purchasedNanos),
      },
      includedPeriod: acc.includedPeriod,
      trialExpiresAt: acc.trialExpiresAt,
      monthlyIncludedUsd: nanosToUsdNumber(allowance?.monthlyIncludedNanos ?? 0n),
      lowBalanceUsd: nanosToUsdNumber(acc.lowBalanceNanos ?? usdToNanosExact(cfg.lowCreditUsd)),
      unlimited: acc.unlimited,
      usdInrRate: rate?.rate ?? null,
    };
  }

  /** Summary plus the pricing rule; for platform administrators only (markup is internal). */
  async adminSummary(workspaceId: string) {
    const base = await this.summary(workspaceId);
    const acc = await this.prisma.aiCreditAccount.findUnique({ where: { workspaceId } });
    const cfg = await this.store.config();
    const rule = await this.pricing(acc);
    return {
      ...base,
      markupBps: rule.markupBps,
      fixedFeeUsd: nanosToUsdNumber(rule.fixedFeeNanos),
      featureRates: rule.featureRates,
      overrides: {
        markupBps: acc?.markupBpsOverride ?? null,
        fixedFeeUsd:
          acc?.fixedFeeNanosOverride === null || acc?.fixedFeeNanosOverride === undefined
            ? null
            : nanosToUsdNumber(acc.fixedFeeNanosOverride),
        featureRates: parseRates(acc?.featureRatesJson),
        pricingNote: acc?.pricingNote ?? null,
      },
      platformDefaults: {
        markupBps: cfg.defaultMarkupBps,
        fixedFeeUsd: cfg.fixedFeeUsd,
        featureRates: cfg.featureRates,
      },
    };
  }

  async entries(
    workspaceId: string,
    q: {
      page?: number;
      limit?: number;
      type?: string;
      from?: string;
      to?: string;
      internal?: boolean;
    },
  ) {
    const limit = Math.min(100, Math.max(1, q.limit || 25));
    const page = Math.max(1, q.page || 1);
    const where: Prisma.AiCreditEntryWhereInput = {
      workspaceId,
      ...(q.type ? { entryType: q.type } : {}),
      ...(q.from || q.to
        ? {
            createdAt: {
              ...(q.from ? { gte: new Date(q.from) } : {}),
              ...(q.to ? { lt: new Date(new Date(q.to).getTime() + 86_400_000) } : {}),
            },
          }
        : {}),
    };
    const [total, rows] = await Promise.all([
      this.prisma.aiCreditEntry.count({ where }),
      this.prisma.aiCreditEntry.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return {
      items: rows.map((r) => ({
        id: r.id,
        entryType: r.entryType,
        amountUsd: nanosToUsdNumber(r.amountNanos),
        balanceAfterUsd: nanosToUsdNumber(r.balanceAfterNanos),
        bucket: r.bucket,
        requestId: r.requestId,
        refundOf: r.refundOf,
        // Provider cost and markup are internal: only platform administrators see them
        ...(q.internal
          ? {
              costUsd: r.costNanos === null ? null : nanosToUsdNumber(r.costNanos),
              markupBps: r.markupBps,
              fixedFeeUsd: r.fixedFeeNanos === null ? null : nanosToUsdNumber(r.fixedFeeNanos),
              rateBps: r.rateBps,
            }
          : {}),
        reference: r.reference,
        reason: r.reason,
        createdBy: r.createdBy,
        createdAt: r.createdAt,
      })),
      meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  // ---- administration --------------------------------------------------------------------------------------

  /** Manual credit or debit by a platform administrator. Idempotent per key. */
  async adjust(
    workspaceId: string,
    amountUsd: number,
    reason: string,
    userId: string,
    idempotencyKey: string,
  ) {
    const amount = usdToNanosExact(amountUsd);
    if (amount === 0n)
      throw new BadRequestException({
        code: 'AI_CREDIT_INVALID',
        message: 'Enter an amount other than zero.',
      });
    const ws = await this.prisma.workspace.findUnique({
      where: { id: workspaceId },
      select: { id: true },
    });
    if (!ws)
      throw new NotFoundException({ code: 'WORKSPACE_NOT_FOUND', message: 'Workspace not found.' });
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.lock(tx, workspaceId);
        const acc = await this.refreshAccount(tx, workspaceId);
        const b = buckets(acc);
        if (amount > 0n) {
          await this.write(
            tx,
            acc,
            { purchased: b.purchased + amount },
            {
              entryType: 'ADJUSTMENT',
              amountNanos: amount,
              bucket: 'PURCHASED',
              idempotencyKey: `manual:${idempotencyKey}`,
              reason,
              createdBy: userId,
            },
          );
        } else {
          const split = splitCharge(b, -amount);
          if (split.shortfall > 0n)
            throw new BadRequestException({
              code: 'AI_CREDIT_INSUFFICIENT',
              message: `The balance is only ${nanosToUsdNumber(totalCredits(b))} USD.`,
            });
          await this.write(tx, acc, split.after, {
            entryType: 'ADJUSTMENT',
            amountNanos: -split.charged,
            bucket: split.bucket,
            idempotencyKey: `manual:${idempotencyKey}`,
            reason,
            createdBy: userId,
          });
        }
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
        return { duplicate: true, ...(await this.summary(workspaceId)) };
      throw err;
    }
    await this.checkLowBalance(workspaceId);
    return { duplicate: false, ...(await this.summary(workspaceId)) };
  }

  async setAccountOptions(
    workspaceId: string,
    o: {
      modeOverride?: CreditMode | null;
      lowBalanceUsd?: number | null;
      unlimited?: boolean;
      markupBps?: number | null;
      fixedFeeUsd?: number | null;
      featureRates?: Record<string, number> | null;
      pricingNote?: string | null;
    },
  ) {
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, workspaceId);
      await this.refreshAccount(tx, workspaceId);
      await tx.aiCreditAccount.update({
        where: { workspaceId },
        data: {
          ...(o.modeOverride !== undefined ? { modeOverride: o.modeOverride } : {}),
          ...(o.lowBalanceUsd !== undefined
            ? {
                lowBalanceNanos: o.lowBalanceUsd === null ? null : usdToNanosExact(o.lowBalanceUsd),
              }
            : {}),
          ...(o.unlimited !== undefined ? { unlimited: o.unlimited } : {}),
          ...(o.markupBps !== undefined ? { markupBpsOverride: o.markupBps } : {}),
          ...(o.fixedFeeUsd !== undefined
            ? {
                fixedFeeNanosOverride:
                  o.fixedFeeUsd === null ? null : usdToNanosExact(o.fixedFeeUsd),
              }
            : {}),
          ...(o.featureRates !== undefined
            ? { featureRatesJson: JSON.stringify(parseRates(o.featureRates || {})) }
            : {}),
          ...(o.pricingNote !== undefined ? { pricingNote: o.pricingNote || null } : {}),
        },
      });
    });
    return this.adminSummary(workspaceId);
  }

  async accounts(q: { search?: string; page?: number; limit?: number }) {
    const limit = Math.min(100, Math.max(1, q.limit || 25));
    const page = Math.max(1, q.page || 1);
    const where: Prisma.AiCreditAccountWhereInput = q.search
      ? { workspace: { name: { contains: q.search, mode: 'insensitive' } } }
      : {};
    const [total, rows] = await Promise.all([
      this.prisma.aiCreditAccount.count({ where }),
      this.prisma.aiCreditAccount.findMany({
        where,
        include: { workspace: { select: { name: true } } },
        orderBy: { updatedAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
      }),
    ]);
    return {
      items: rows.map((a) => ({
        workspaceId: a.workspaceId,
        workspaceName: a.workspace.name,
        modeOverride: a.modeOverride,
        unlimited: a.unlimited,
        customPricing:
          a.markupBpsOverride !== null ||
          a.fixedFeeNanosOverride !== null ||
          Object.keys(parseRates(a.featureRatesJson)).length > 0,
        balanceUsd: nanosToUsdNumber(totalCredits(buckets(a))),
        includedUsd: nanosToUsdNumber(a.includedNanos),
        trialUsd: nanosToUsdNumber(a.trialNanos),
        purchasedUsd: nanosToUsdNumber(a.purchasedNanos),
        trialExpiresAt: a.trialExpiresAt,
        updatedAt: a.updatedAt,
      })),
      meta: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
    };
  }

  /**
   * Refunds one charged request in full, once (the ledger's unique `refund_of` makes a second refund
   * impossible). Prepaid charges go back to the bucket they came from (mixed charges to purchased); postpaid
   * charges are credited against the usage bill.
   */
  async refund(entryId: string, reason: string, userId: string) {
    const entry = await this.prisma.aiCreditEntry.findUnique({ where: { id: entryId } });
    if (!entry || entry.entryType !== 'USAGE')
      throw new NotFoundException({
        code: 'AI_CREDIT_ENTRY_NOT_FOUND',
        message: 'Only a usage charge can be refunded.',
      });
    try {
      await this.prisma.$transaction(async (tx) => {
        await this.lock(tx, entry.workspaceId);
        const acc = await this.refreshAccount(tx, entry.workspaceId);
        // Corrections after the charge count too: refund what the workspace actually paid for this request
        const adj = entry.requestId
          ? await tx.aiCreditEntry.aggregate({
              where: {
                workspaceId: entry.workspaceId,
                entryType: 'ADJUSTMENT',
                idempotencyKey: { startsWith: `adj:${entry.requestId}:` },
              },
              _sum: { amountNanos: true },
            })
          : null;
        const back = -(entry.amountNanos + (adj?._sum.amountNanos ?? 0n));
        if (back <= 0n)
          throw new BadRequestException({
            code: 'AI_REFUND_NOTHING',
            message: 'Nothing was charged for this request.',
          });
        const base = {
          entryType: 'REFUND',
          amountNanos: back,
          refundOf: entry.id,
          idempotencyKey: `refund:${entry.id}`,
          reference: entry.reference ? `Refund: ${entry.reference}` : 'Refund',
          reason,
          createdBy: userId,
        };
        if (entry.bucket === 'POSTPAID') {
          await tx.aiCreditEntry.create({
            data: {
              ...base,
              workspaceId: entry.workspaceId,
              bucket: 'POSTPAID',
              balanceAfterNanos: totalCredits(buckets(acc)),
            },
          });
          return;
        }
        const b = buckets(acc);
        const to =
          entry.bucket === 'INCLUDED' || entry.bucket === 'TRIAL' ? entry.bucket : 'PURCHASED';
        await this.write(
          tx,
          acc,
          to === 'INCLUDED'
            ? { included: b.included + back }
            : to === 'TRIAL'
              ? { trial: b.trial + back }
              : { purchased: b.purchased + back },
          { ...base, bucket: to },
        );
      });
    } catch (err) {
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002')
        throw new ConflictException({
          code: 'AI_REFUND_DUPLICATE',
          message: 'This charge was already refunded.',
        });
      throw err;
    }
    await this.checkLowBalance(entry.workspaceId);
    return this.adminSummary(entry.workspaceId);
  }

  /** One-time credit for an approved workspace request, inside the caller's transaction. */
  async grantInTx(
    tx: Tx,
    workspaceId: string,
    amount: bigint,
    o: { key: string; reference: string; reason: string; userId: string },
  ) {
    await this.lock(tx, workspaceId);
    const acc = await this.refreshAccount(tx, workspaceId);
    await this.write(
      tx,
      acc,
      { purchased: acc.purchasedNanos + amount },
      {
        entryType: 'REQUEST_GRANT',
        amountNanos: amount,
        bucket: 'PURCHASED',
        idempotencyKey: o.key,
        reference: o.reference,
        reason: o.reason,
        createdBy: o.userId,
      },
    );
  }

  // ---- add-ons ---------------------------------------------------------------------------------------------

  async requestAddon(
    workspaceId: string,
    addonPlanId: string,
    userId: string,
    note?: string | null,
  ) {
    const plan = await this.prisma.aiAddonPlan.findUnique({ where: { id: addonPlanId } });
    if (!plan || plan.status !== 'PUBLISHED')
      throw new NotFoundException({
        code: 'AI_ADDON_NOT_FOUND',
        message: 'This AI add-on is not available.',
      });
    const open = await this.prisma.aiAddonOrder.count({
      where: { workspaceId, status: 'PENDING' },
    });
    if (open >= 3)
      throw new ConflictException({
        code: 'AI_ADDON_PENDING',
        message: 'This workspace already has add-on requests waiting for approval.',
      });
    return this.prisma.aiAddonOrder.create({
      data: {
        workspaceId,
        addonPlanId: plan.id,
        planCode: plan.code,
        planName: plan.name,
        creditsNanos: plan.creditsNanos,
        priceMinor: plan.priceMinor,
        currency: plan.currency,
        requestedBy: userId,
        note: note || null,
      },
    });
  }

  /** Approves once: the status change and the credit grant happen together, and a second approval does nothing. */
  async decideAddon(
    orderId: string,
    decision: 'APPROVED' | 'REJECTED',
    userId: string,
    note: string,
  ) {
    const order = await this.prisma.aiAddonOrder.findUnique({ where: { id: orderId } });
    if (!order)
      throw new NotFoundException({
        code: 'AI_ADDON_ORDER_NOT_FOUND',
        message: 'Order not found.',
      });
    await this.prisma.$transaction(async (tx) => {
      await this.lock(tx, order.workspaceId);
      const changed = await tx.aiAddonOrder.updateMany({
        where: { id: orderId, status: 'PENDING' },
        data: { status: decision, decidedBy: userId, decidedAt: new Date(), decisionNote: note },
      });
      if (changed.count !== 1)
        throw new ConflictException({
          code: 'AI_ADDON_DECIDED',
          message: 'This request was already decided.',
        });
      if (decision === 'APPROVED') {
        const acc = await this.refreshAccount(tx, order.workspaceId);
        await this.write(
          tx,
          acc,
          { purchased: acc.purchasedNanos + order.creditsNanos },
          {
            entryType: 'ADDON_GRANT',
            amountNanos: order.creditsNanos,
            bucket: 'PURCHASED',
            idempotencyKey: `addon:${orderId}`,
            reference: `${order.planName} (${(order.priceMinor / 100).toFixed(2)} ${order.currency})`,
            reason: note,
            createdBy: userId,
          },
        );
      }
    });
    if (decision === 'APPROVED') await this.checkLowBalance(order.workspaceId);
    return this.prisma.aiAddonOrder.findUnique({ where: { id: orderId } });
  }

  async cancelAddon(workspaceId: string, orderId: string, userId: string) {
    const r = await this.prisma.aiAddonOrder.updateMany({
      where: { id: orderId, workspaceId, status: 'PENDING' },
      data: { status: 'CANCELLED', decidedBy: userId, decidedAt: new Date() },
    });
    if (!r.count)
      throw new NotFoundException({
        code: 'AI_ADDON_ORDER_NOT_FOUND',
        message: 'No pending request to cancel.',
      });
    return { cancelled: true };
  }

  logError(context: string, err: unknown) {
    this.logger.warn(`${context}: ${(err as Error)?.message}`);
  }
}
