import { BadRequestException, Injectable, Logger, Optional } from '@nestjs/common';
import { Prisma, Wallet } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { deterministicUuid } from '../../events/deterministic-id';
import { OutboxService } from '../../events/services/outbox.service';
import { PlatformSettingsService } from './platform-settings.service';

/** Producer tag of low-balance `billing.alert` events raised by wallet changes (consumed by WalletAlertService). */
export const WALLET_ALERT_PRODUCER = 'saas.wallet';

export type WalletKind = 'CASH' | 'PREPAID' | 'PROMO';
export const WALLET_KINDS: WalletKind[] = ['CASH', 'PREPAID', 'PROMO'];
type Tx = Prisma.TransactionClient;

export interface WalletEntry {
  kind: WalletKind;
  amountMinor: number;
  category: 'RECHARGE' | 'USAGE' | 'ADJUSTMENT' | 'PROMOTION' | 'REFUND' | 'REVERSAL';
  reason: string;
  /** The same reference is applied at most once, however often it is retried. */
  reference: string;
  actorId?: string | null;
}

/** The only code that changes a wallet. Every change is one ledger row and one balance update. */
@Injectable()
export class WalletsService {
  private readonly logger = new Logger(WalletsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PlatformSettingsService,
    @Optional() private readonly outbox?: OutboxService,
  ) {}

  async list(workspaceId: string): Promise<Wallet[]> {
    return this.prisma.wallet.findMany({ where: { workspaceId }, orderBy: { kind: 'asc' } });
  }

  private async open(tx: Tx, workspaceId: string, kind: WalletKind): Promise<Wallet> {
    const currency = await this.settings.get('branding.defaultCurrency');
    await tx.$executeRaw`
      INSERT INTO "wallets" ("id","workspace_id","kind","currency","balance_minor","updated_at")
      VALUES (gen_random_uuid()::text, ${workspaceId}, ${kind}, ${currency}, 0, now())
      ON CONFLICT ("workspace_id","kind") DO NOTHING`;
    // Row lock: concurrent changes to one wallet are applied one after another
    await tx.$queryRaw`SELECT 1 FROM "wallets" WHERE "workspace_id" = ${workspaceId} AND "kind" = ${kind} FOR UPDATE`;
    return tx.wallet.findUniqueOrThrow({ where: { workspaceId_kind: { workspaceId, kind } } });
  }

  /**
   * Opens (if needed) and row-locks every wallet kind of a workspace in one fixed order, so concurrent money
   * operations on the workspace serialize instead of deadlocking. Use inside a transaction.
   */
  async lockAll(tx: Tx, workspaceId: string): Promise<Wallet[]> {
    const out: Wallet[] = [];
    for (const kind of ['PROMO', 'PREPAID', 'CASH'] as WalletKind[]) {
      out.push(await this.open(tx, workspaceId, kind));
    }
    return out;
  }

  credit(workspaceId: string, entry: WalletEntry, tx?: Tx): Promise<boolean> {
    return this.apply(workspaceId, entry, 'CREDIT', tx);
  }

  debit(workspaceId: string, entry: WalletEntry, tx?: Tx): Promise<boolean> {
    return this.apply(workspaceId, entry, 'DEBIT', tx);
  }

  private async apply(
    workspaceId: string,
    e: WalletEntry,
    direction: 'CREDIT' | 'DEBIT',
    outer?: Tx,
  ): Promise<boolean> {
    if (!Number.isInteger(e.amountMinor) || e.amountMinor <= 0) {
      throw new BadRequestException({
        code: 'INVALID_AMOUNT',
        message: 'Enter an amount above zero.',
      });
    }
    const run = async (tx: Tx): Promise<boolean> => {
      const wallet = await this.open(tx, workspaceId, e.kind);
      if (await tx.walletTransaction.findUnique({ where: { reference: e.reference } }))
        return false;
      const balance =
        wallet.balanceMinor + (direction === 'CREDIT' ? e.amountMinor : -e.amountMinor);
      if (balance < 0) {
        throw new BadRequestException({
          code: 'INSUFFICIENT_BALANCE',
          message: 'The wallet does not hold enough for this.',
        });
      }
      await tx.wallet.update({
        where: { id: wallet.id },
        data: {
          balanceMinor: balance,
          ...(wallet.alertMinor !== null && balance > wallet.alertMinor ? { alertedAt: null } : {}),
        },
      });
      await tx.walletTransaction.create({
        data: {
          walletId: wallet.id,
          workspaceId,
          direction,
          amountMinor: e.amountMinor,
          balanceAfterMinor: balance,
          category: e.category,
          reason: e.reason,
          reference: e.reference,
          actorId: e.actorId,
        },
      });
      if (e.kind === 'CASH') {
        await tx.workspaceSubscription.updateMany({
          where: { workspaceId },
          data: { walletBalanceCents: balance, walletCurrency: wallet.currency },
        });
      }
      await this.checkLowBalance(tx, workspaceId, wallet, balance, direction);
      return true;
    };
    return outer ? run(outer) : this.prisma.$transaction(run);
  }

  /**
   * Low-balance detection, in the same transaction as the balance change, so every debit path (central-wallet
   * commits, metering charges, admin adjustments) is covered (P0-3, DEC-353). Exactly one alert per crossing:
   * the conditional update on `alerted_at` lets one transaction win; the `billing.alert` event is written to the
   * outbox in that same transaction and its id comes from the crossing, so a replay is the same event.
   *
   * Recovery: the alert re-arms when the total balance rises above the threshold again (a recharge or credit).
   * The workspace threshold (customer-managed, total of all wallet kinds) replaces the older per-wallet-kind
   * threshold (Super Admin) for that workspace; without a workspace threshold the per-kind one still works.
   */
  private async checkLowBalance(tx: Tx, workspaceId: string, wallet: Wallet, balanceAfter: number, direction: 'CREDIT' | 'DEBIT') {
    const now = new Date();
    const cfg = await tx.walletAlertConfig.findUnique({ where: { workspaceId } });
    if (cfg && cfg.thresholdMinor !== null) {
      const agg = await tx.wallet.aggregate({ where: { workspaceId }, _sum: { balanceMinor: true } });
      const total = agg._sum.balanceMinor || 0;
      if (direction === 'DEBIT' && total <= cfg.thresholdMinor) {
        const won = await tx.walletAlertConfig.updateMany({
          where: { id: cfg.id, alertedAt: null },
          data: { alertedAt: now, lastAlertAt: now, lastAlertBalanceMinor: total, alertCount: { increment: 1 } },
        });
        if (won.count === 1) await this.emitLowBalance(tx, workspaceId, `ws:${cfg.id}:${now.getTime()}`, 'TOTAL_BALANCE');
      } else if (total > cfg.thresholdMinor && cfg.alertedAt) {
        await tx.walletAlertConfig.updateMany({ where: { id: cfg.id, alertedAt: { not: null } }, data: { alertedAt: null } });
      }
      return;
    }
    if (direction !== 'DEBIT' || wallet.alertMinor === null || balanceAfter > wallet.alertMinor || wallet.alertedAt) return;
    const won = await tx.wallet.updateMany({ where: { id: wallet.id, alertedAt: null }, data: { alertedAt: now } });
    if (won.count === 1) await this.emitLowBalance(tx, workspaceId, `kind:${wallet.id}:${now.getTime()}`, 'WALLET_KIND', wallet.kind);
  }

  private async emitLowBalance(tx: Tx, workspaceId: string, crossingKey: string, basis: 'TOTAL_BALANCE' | 'WALLET_KIND', kind?: string) {
    if (!this.outbox) {
      this.logger.warn(`Low-balance alert for ${workspaceId} not queued: no outbox.`);
      return;
    }
    // A signal only (no amounts, no spending authority); the consumer reads balances itself
    await this.outbox.recordEvent(
      {
        eventId: deterministicUuid(`billing.alert:low:${crossingKey}`),
        eventType: 'billing.alert',
        workspaceId,
        actorId: null,
        resourceType: 'workspace',
        resourceId: workspaceId,
        data: {
          _producer: WALLET_ALERT_PRODUCER,
          alertType: 'LOW_BALANCE',
          title: 'Wallet balance is low',
          basis,
          ...(kind ? { walletKind: kind } : {}),
        },
      },
      tx,
    );
  }

  /** Spends promotional credits first, then prepaid, then money. All or nothing. */
  async charge(
    workspaceId: string,
    amountMinor: number,
    reason: string,
    reference: string,
  ): Promise<'CHARGED' | 'DUPLICATE' | 'INSUFFICIENT'> {
    return this.prisma.$transaction(async (tx) => {
      const wallets: Wallet[] = [];
      for (const kind of ['PROMO', 'PREPAID', 'CASH'] as WalletKind[]) {
        wallets.push(await this.open(tx, workspaceId, kind));
      }
      const seen = await tx.walletTransaction.findFirst({
        where: { reference: { in: wallets.map((w) => `${reference}:${w.kind}`) } },
      });
      if (seen) return 'DUPLICATE';
      if (wallets.reduce((n, w) => n + w.balanceMinor, 0) < amountMinor) return 'INSUFFICIENT';
      let left = amountMinor;
      for (const w of wallets) {
        const take = Math.min(left, w.balanceMinor);
        if (take <= 0) continue;
        await this.apply(
          workspaceId,
          {
            kind: w.kind as WalletKind,
            amountMinor: take,
            category: 'USAGE',
            reason,
            reference: `${reference}:${w.kind}`,
          },
          'DEBIT',
          tx,
        );
        left -= take;
      }
      return 'CHARGED';
    });
  }

  /** Spendable now: all wallet balances minus active holds (central wallet reservations). */
  async available(workspaceId: string): Promise<number> {
    const [r, held] = await Promise.all([
      this.prisma.wallet.aggregate({ where: { workspaceId }, _sum: { balanceMinor: true } }),
      this.prisma.walletHold.aggregate({
        where: { workspaceId, status: 'HELD', expiresAt: { gt: new Date() } },
        _sum: { amountMinor: true },
      }),
    ]);
    return (r._sum.balanceMinor || 0) - (held._sum.amountMinor || 0);
  }
}
