import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { Payment, Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { SPEND_CATEGORIES, SpendCategory, WalletBucket } from '../commerce/commerce.constants';
import { assertMinor } from '../commerce/money';
import { planSpend } from '../commerce/wallet-policy';
import {
  CentralWalletService,
  ORDER_HOLD_SCOPE,
  ReconcileIssue,
  activeHolds,
} from './central-wallet.service';
import { WalletsService } from './wallets.service';

type Tx = Prisma.TransactionClient;

export interface SpendRequest {
  /** The workspace that owns the wallet. */
  walletWorkspaceId: string;
  /** The workspace the spend is for; another workspace needs an explicit delegation. Defaults to the owner. */
  spenderWorkspaceId?: string;
  amountMinor: number;
  category: SpendCategory;
  /** Stable identity of this logical spend: a retry with the same key never debits twice. */
  idempotencyKey: string;
  reason: string;
  actorId?: string | null;
  correlationId?: string | null;
  relatedType?: string | null;
  relatedId?: string | null;
}

export type SpendOutcome =
  | {
      status: 'SPENT' | 'DUPLICATE';
      allocations: Array<{ bucket: WalletBucket; amountMinor: number }>;
    }
  | { status: 'INSUFFICIENT'; allocations: []; availableMinor: number };

export interface LedgerIssue {
  workspaceId: string;
  kind: string;
  reference: string;
  expected: number;
  actual: number;
}

/** How long an order reservation lasts when the order itself has no expiry (online checkout). */
export const ORDER_HOLD_MS = 48 * 3600_000;

const startOfUtcMonth = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1));

/**
 * The authoritative wallet ledger API (DEC-493). WalletsService stays the only code that writes a wallet row and
 * its ledger entry; this engine decides WHICH buckets may pay (eligibility + PROMO -> PREPAID -> CASH), WHO may
 * spend (workspace isolation, explicit delegation), and makes every spend idempotent. Holds stay in
 * CentralWalletService (reserve / commit / release / expire / refund), which uses the same locks.
 */
@Injectable()
export class WalletLedgerEngine {
  constructor(
    private readonly prisma: PrismaService,
    private readonly wallets: WalletsService,
    private readonly central: CentralWalletService,
  ) {}

  private spendRef(key: string, bucket: WalletBucket) {
    return `spend:${key}:${bucket}`;
  }

  /**
   * Who pays: the wallet's own workspace, or a workspace with an ACTIVE delegation from it under the same billing
   * customer, for an allowed category and within its monthly limit. Shared members or owners alone grant nothing.
   * Call with the owner's wallets locked (spend does), so the limit check and the debit are one serial step.
   */
  private async authorize(
    tx: Tx,
    req: SpendRequest,
    now: Date,
  ): Promise<{ billingOwnerId: string | null; attributed: string | null }> {
    const owner = await tx.workspace.findUnique({
      where: { id: req.walletWorkspaceId },
      select: { id: true, type: true, subscription: { select: { customerId: true } } },
    });
    if (!owner)
      throw new BadRequestException({
        code: 'WALLET_NOT_FOUND',
        message: 'That wallet does not exist.',
      });
    if (owner.type === 'PERSONAL') {
      throw new ForbiddenException({
        code: 'PERSONAL_WALLET_INELIGIBLE',
        message: 'Personal workspaces have no business wallet.',
      });
    }
    const billingOwnerId = owner.subscription?.customerId ?? null;
    const spender = req.spenderWorkspaceId || req.walletWorkspaceId;
    if (spender === req.walletWorkspaceId) return { billingOwnerId, attributed: null };

    const delegation = await tx.walletSpendDelegation.findFirst({
      where: {
        ownerWorkspaceId: req.walletWorkspaceId,
        spenderWorkspaceId: spender,
        status: 'ACTIVE',
      },
    });
    const spenderWs = await tx.workspace.findUnique({
      where: { id: spender },
      select: { type: true, subscription: { select: { customerId: true } } },
    });
    const categories = (delegation?.categories as string[] | null) || [];
    if (
      !delegation ||
      !spenderWs ||
      spenderWs.type === 'PERSONAL' ||
      !billingOwnerId ||
      delegation.billingCustomerId !== billingOwnerId ||
      spenderWs.subscription?.customerId !== billingOwnerId ||
      !categories.includes(req.category)
    ) {
      throw new ForbiddenException({
        code: 'WALLET_SPEND_NOT_AUTHORIZED',
        message: 'This workspace may not spend that wallet.',
      });
    }
    const spent = await tx.walletTransaction.aggregate({
      where: {
        workspaceId: req.walletWorkspaceId,
        attributedWorkspaceId: spender,
        direction: 'DEBIT',
        createdAt: { gte: startOfUtcMonth(now) },
      },
      _sum: { amountMinor: true },
    });
    if ((spent._sum.amountMinor || 0) + req.amountMinor > delegation.monthlyLimitMinor) {
      throw new ForbiddenException({
        code: 'DELEGATION_LIMIT_EXCEEDED',
        message: 'This spend would pass the monthly limit set for this workspace.',
      });
    }
    return { billingOwnerId, attributed: spender };
  }

  private assertSpendRequest(req: SpendRequest) {
    assertMinor(req.amountMinor);
    if (req.amountMinor <= 0)
      throw new BadRequestException({
        code: 'INVALID_AMOUNT',
        message: 'Enter an amount above zero.',
      });
    if (!(SPEND_CATEGORIES as readonly string[]).includes(req.category)) {
      throw new BadRequestException({
        code: 'INVALID_SPEND_CATEGORY',
        message: 'Unknown spend category.',
      });
    }
    if (!req.idempotencyKey?.trim())
      throw new BadRequestException({
        code: 'IDEMPOTENCY_KEY_REQUIRED',
        message: 'An idempotency key is required.',
      });
  }

  private async assertBusinessWallet(tx: Tx, workspaceId: string) {
    const ws = await tx.workspace.findUnique({
      where: { id: workspaceId },
      select: { type: true },
    });
    if (!ws)
      throw new BadRequestException({
        code: 'WALLET_NOT_FOUND',
        message: 'That wallet does not exist.',
      });
    if (ws.type === 'PERSONAL') {
      throw new ForbiddenException({
        code: 'PERSONAL_WALLET_INELIGIBLE',
        message: 'Personal workspaces have no business wallet.',
      });
    }
  }

  /** Spends from the eligible buckets in priority order, once per idempotency key, never into held money. */
  async spend(req: SpendRequest, now = new Date()): Promise<SpendOutcome> {
    this.assertSpendRequest(req);
    return this.prisma.$transaction((tx) => this.spendInTx(tx, req, now));
  }

  /** The same, inside the caller's transaction (order fulfilment pays and grants in one commit). */
  async spendInTx(
    tx: Tx,
    req: SpendRequest,
    now = new Date(),
    operationType = 'SPEND',
  ): Promise<SpendOutcome> {
    this.assertSpendRequest(req);
    await this.assertBusinessWallet(tx, req.walletWorkspaceId);
    const locked = await this.wallets.lockAll(tx, req.walletWorkspaceId);
    const prior = await tx.walletTransaction.findMany({
      where: { reference: { startsWith: `spend:${req.idempotencyKey}:` } },
      select: { reference: true, amountMinor: true, workspaceId: true },
    });
    if (prior.length) {
      if (prior.some((p) => p.workspaceId !== req.walletWorkspaceId)) {
        throw new BadRequestException({
          code: 'IDEMPOTENCY_KEY_REUSED',
          message: 'That key was used for another wallet.',
        });
      }
      return {
        status: 'DUPLICATE',
        allocations: prior.map((p) => ({
          bucket: p.reference.split(':').pop() as WalletBucket,
          amountMinor: p.amountMinor,
        })),
      };
    }
    // Who may spend is decided before anything about the balance is revealed
    const who = await this.authorize(tx, req, now);
    const balances = Object.fromEntries(locked.map((w) => [w.kind, w.balanceMinor])) as Record<
      WalletBucket,
      number
    >;
    const plan = planSpend(
      balances,
      req.amountMinor,
      req.category,
      await activeHolds(tx, req.walletWorkspaceId, now),
    );
    if (!plan.ok)
      return { status: 'INSUFFICIENT', allocations: [], availableMinor: plan.availableMinor };
    for (const a of plan.allocations) {
      await this.wallets.debit(
        req.walletWorkspaceId,
        {
          kind: a.bucket,
          amountMinor: a.amountMinor,
          category: 'USAGE',
          reason: req.reason,
          reference: this.spendRef(req.idempotencyKey, a.bucket),
          actorId: req.actorId,
          meta: {
            operationType,
            spendCategory: req.category,
            correlationId: req.correlationId,
            relatedType: req.relatedType,
            relatedId: req.relatedId,
            billingOwnerId: who.billingOwnerId,
            attributedWorkspaceId: who.attributed,
          },
        },
        tx,
        { respectHolds: true },
      );
    }
    return { status: 'SPENT', allocations: plan.allocations };
  }

  /** Spendable for one category right now (eligible balances net of active holds). */
  async available(workspaceId: string, category: SpendCategory, now = new Date()): Promise<number> {
    return this.prisma.$transaction(async (tx) => {
      const rows = await tx.wallet.findMany({ where: { workspaceId } });
      const balances = Object.fromEntries(rows.map((w) => [w.kind, w.balanceMinor])) as Record<
        WalletBucket,
        number
      >;
      return planSpend(balances, 0, category, await activeHolds(tx, workspaceId, now))
        .availableMinor;
    });
  }

  // ------------------------------------------------------------------ Orders (DEC-497)

  orderHoldReference(paymentId: string) {
    return `order:${paymentId}`;
  }

  /**
   * Reserves the wallet part of an order inside the order-creation transaction. The reservation is cash-only for
   * purchases (bucket eligibility), lasts as long as the order, and is idempotent per order.
   */
  async reserveOrder(tx: Tx, p: Payment, now = new Date()): Promise<void> {
    if (p.walletMinor <= 0) return;
    const category = (p.walletCategory || 'MODULE') as SpendCategory;
    await this.assertBusinessWallet(tx, p.workspaceId);
    const locked = await this.wallets.lockAll(tx, p.workspaceId);
    const reference = this.orderHoldReference(p.id);
    if (await tx.walletHold.findUnique({ where: { reference } })) return;
    const balances = Object.fromEntries(locked.map((w) => [w.kind, w.balanceMinor])) as Record<
      WalletBucket,
      number
    >;
    const plan = planSpend(
      balances,
      p.walletMinor,
      category,
      await activeHolds(tx, p.workspaceId, now),
    );
    if (!plan.ok) {
      throw new ConflictException({
        code: 'WALLET_BALANCE_CHANGED',
        message: 'Your wallet no longer covers that amount. Review the payment and try again.',
        availableMinor: plan.availableMinor,
      });
    }
    await tx.walletHold.create({
      data: {
        workspaceId: p.workspaceId,
        reference,
        scope: ORDER_HOLD_SCOPE,
        meterKey: `order:${category}`,
        quantity: 1,
        unitPriceMinor: p.walletMinor,
        unitSize: 1,
        amountMinor: p.walletMinor,
        currency: p.currency,
        expiresAt:
          p.expiresAt && p.expiresAt > now ? p.expiresAt : new Date(now.getTime() + ORDER_HOLD_MS),
        metadata: { category, paymentId: p.id } as Prisma.InputJsonValue,
      },
    });
    await tx.payment.update({ where: { id: p.id }, data: { walletHoldReference: reference } });
  }

  /**
   * Settles the wallet part when the order is fulfilled (inside the fulfilment transaction). Commits the live
   * reservation; when it already expired or was released, spends directly if the money is still there. Returns
   * SHORTFALL when it is not: the caller must not grant anything and must flag the order for reconciliation.
   */
  async settleOrder(
    tx: Tx,
    p: Payment,
    now = new Date(),
  ): Promise<'NONE' | 'COMMITTED' | 'DIRECT' | 'SHORTFALL'> {
    if (p.walletMinor <= 0) return 'NONE';
    const category = (p.walletCategory || 'MODULE') as SpendCategory;
    const reference = this.orderHoldReference(p.id);
    const locked = await this.wallets.lockAll(tx, p.workspaceId);
    const settled = await tx.walletTransaction.count({
      where: {
        OR: [
          { reference: { startsWith: `hold:${reference}:` } },
          { reference: { startsWith: `spend:${reference}:` } },
        ],
      },
    });
    if (settled) return 'COMMITTED';
    const [hold] = await tx.$queryRaw<Array<{ id: string; status: string; expires_at: Date }>>`
      SELECT "id", "status", "expires_at" FROM "wallet_holds" WHERE "reference" = ${reference} FOR UPDATE`;
    if (hold && hold.status === 'HELD' && hold.expires_at > now) {
      const balances = Object.fromEntries(locked.map((w) => [w.kind, w.balanceMinor])) as Record<
        WalletBucket,
        number
      >;
      const plan = planSpend(
        balances,
        p.walletMinor,
        category,
        await activeHolds(tx, p.workspaceId, now, reference),
      );
      if (!plan.ok) return 'SHORTFALL';
      const debits: Partial<Record<WalletBucket, number>> = {};
      for (const a of plan.allocations) {
        await this.wallets.debit(
          p.workspaceId,
          {
            kind: a.bucket,
            amountMinor: a.amountMinor,
            category: 'USAGE',
            reason: `Order ${p.id.slice(0, 8)}`,
            reference: `hold:${reference}:${a.bucket}`,
            actorId: p.createdBy,
            meta: {
              operationType: 'HOLD_COMMIT',
              spendCategory: category,
              correlationId: p.id,
              relatedType: 'payment',
              relatedId: p.id,
              billingOwnerId: p.customerId,
            },
          },
          tx,
        );
        debits[a.bucket] = a.amountMinor;
      }
      await tx.walletHold.update({
        where: { id: hold.id },
        data: {
          status: 'COMMITTED',
          committedMinor: p.walletMinor,
          settledAt: now,
          metadata: { category, paymentId: p.id, debits } as Prisma.InputJsonValue,
        },
      });
      return 'COMMITTED';
    }
    // The reservation is gone (expired or released): pay now if the money is still free, never go below zero
    const r = await this.spendInTx(
      tx,
      {
        walletWorkspaceId: p.workspaceId,
        amountMinor: p.walletMinor,
        category,
        idempotencyKey: reference,
        reason: `Order ${p.id.slice(0, 8)}`,
        actorId: p.createdBy,
        correlationId: p.id,
        relatedType: 'payment',
        relatedId: p.id,
      },
      now,
      'ORDER_PAYMENT',
    );
    return r.status === 'INSUFFICIENT' ? 'SHORTFALL' : 'DIRECT';
  }

  /** Releases an order's reservation when it is cancelled, expires or fails. Harmless when there is none. */
  async releaseOrder(tx: Tx, paymentId: string, now = new Date()): Promise<boolean> {
    const r = await tx.walletHold.updateMany({
      where: { reference: this.orderHoldReference(paymentId), status: 'HELD' },
      data: { status: 'RELEASED', settledAt: now },
    });
    return r.count === 1;
  }

  /**
   * Full ledger check: the central checks (balance = credits - debits, hold debits/refunds, stale holds) plus the
   * last running balance, the legacy CASH mirror, and active holds never exceeding the money behind them.
   */
  async reconcile(
    workspaceId?: string,
    now = new Date(),
  ): Promise<Array<LedgerIssue | ReconcileIssue>> {
    const issues: Array<LedgerIssue | ReconcileIssue> = [
      ...(await this.central.reconcile(workspaceId, now)),
    ];
    const where = workspaceId ? { workspaceId } : {};
    const wallets = await this.prisma.wallet.findMany({ where });
    for (const w of wallets) {
      const last = await this.prisma.walletTransaction.findFirst({
        where: { walletId: w.id },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: { balanceAfterMinor: true },
      });
      if (last && last.balanceAfterMinor !== w.balanceMinor) {
        issues.push({
          workspaceId: w.workspaceId,
          kind: 'LAST_BALANCE_MISMATCH',
          reference: `wallet:${w.id}`,
          expected: last.balanceAfterMinor,
          actual: w.balanceMinor,
        });
      }
    }
    const byWs = new Map<string, { total: number; cash: number | null }>();
    for (const w of wallets) {
      const e = byWs.get(w.workspaceId) || { total: 0, cash: null };
      e.total += w.balanceMinor;
      if (w.kind === 'CASH') e.cash = w.balanceMinor;
      byWs.set(w.workspaceId, e);
    }
    const ids = [...byWs.keys()];
    if (ids.length) {
      const [subs, held] = await Promise.all([
        this.prisma.workspaceSubscription.findMany({
          where: { workspaceId: { in: ids } },
          select: { workspaceId: true, walletBalanceCents: true },
        }),
        this.prisma.walletHold.groupBy({
          by: ['workspaceId'],
          where: { workspaceId: { in: ids }, status: 'HELD', expiresAt: { gt: now } },
          _sum: { amountMinor: true },
        }),
      ]);
      for (const s of subs) {
        const cash = byWs.get(s.workspaceId)?.cash;
        if (cash !== null && cash !== undefined && s.walletBalanceCents !== cash) {
          issues.push({
            workspaceId: s.workspaceId,
            kind: 'LEGACY_CASH_MIRROR_MISMATCH',
            reference: `subscription:${s.workspaceId}`,
            expected: cash,
            actual: s.walletBalanceCents,
          });
        }
      }
      for (const h of held) {
        const total = byWs.get(h.workspaceId)?.total || 0;
        if ((h._sum.amountMinor || 0) > total) {
          issues.push({
            workspaceId: h.workspaceId,
            kind: 'HOLDS_EXCEED_BALANCE',
            reference: `holds:${h.workspaceId}`,
            expected: total,
            actual: h._sum.amountMinor || 0,
          });
        }
      }
    }
    return issues;
  }
}
