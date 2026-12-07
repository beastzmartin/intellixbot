import { BadRequestException, Injectable } from '@nestjs/common';
import { Prisma, Wallet } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformSettingsService } from './platform-settings.service';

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
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PlatformSettingsService,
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
      return true;
    };
    return outer ? run(outer) : this.prisma.$transaction(run);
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
