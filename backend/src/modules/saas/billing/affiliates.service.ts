import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { Payment, Prisma, User } from '@prisma/client';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { PlatformSettingsService } from '../core/platform-settings.service';

type Tx = Prisma.TransactionClient;
const ATTRIBUTION_WINDOW_MS = 7 * 86_400_000;

@Injectable()
export class AffiliatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: PlatformSettingsService,
  ) {}

  private async assertEnabled(): Promise<void> {
    if (!(await this.settings.get('affiliate.enabled'))) {
      throw new ForbiddenException({ code: 'AFFILIATES_DISABLED', message: 'The affiliate program is not open right now.' });
    }
  }

  async mine(userId: string) {
    const enabled = await this.settings.get('affiliate.enabled');
    const account = await this.prisma.affiliateAccount.findUnique({ where: { userId } });
    if (!account) return { enabled, account: null };
    const [referrals, totals, payouts] = await Promise.all([
      this.prisma.referral.groupBy({ by: ['status'], where: { affiliateId: account.id }, _count: true }),
      this.prisma.affiliateCommission.groupBy({
        by: ['status', 'currency'],
        where: { affiliateId: account.id },
        _sum: { amountMinor: true },
        _count: true,
      }),
      this.prisma.affiliatePayout.findMany({ where: { affiliateId: account.id }, orderBy: { createdAt: 'desc' }, take: 50 }),
    ]);
    return { enabled, account, referrals, totals, payouts, minimumPayoutMinor: await this.settings.get('affiliate.minimumPayoutMinor') };
  }

  async register(userId: string) {
    await this.assertEnabled();
    const existing = await this.prisma.affiliateAccount.findUnique({ where: { userId } });
    if (existing) return existing;
    return this.prisma.affiliateAccount.create({
      data: { userId, code: crypto.randomBytes(5).toString('hex').toUpperCase() },
    });
  }

  /** New accounts only, once, never by the affiliate themself, and never after a purchase. */
  async attribute(user: User, code: string): Promise<{ attributed: boolean }> {
    if (!(await this.settings.get('affiliate.enabled'))) return { attributed: false };
    const affiliate = await this.prisma.affiliateAccount.findUnique({ where: { code: code.trim().toUpperCase() } });
    if (!affiliate || affiliate.status !== 'APPROVED' || affiliate.userId === user.id) return { attributed: false };
    if (Date.now() - new Date(user.createdAt).getTime() > ATTRIBUTION_WINDOW_MS) return { attributed: false };
    const paid = await this.prisma.payment.count({
      where: { customer: { primaryUserId: user.id }, status: 'SUCCEEDED' },
    });
    if (paid) return { attributed: false };
    try {
      await this.prisma.referral.create({ data: { affiliateId: affiliate.id, referredUserId: user.id } });
      return { attributed: true };
    } catch {
      return { attributed: false }; // Already attributed
    }
  }

  /** Called inside payment fulfilment, so a commission exists only for a verified payment. */
  async onPaid(payment: Payment, netMinor: number, tx: Tx): Promise<void> {
    const s = await this.settings.all();
    if (!s['affiliate.enabled'] || !payment.customerId || netMinor <= 0 || payment.purpose === 'WALLET') return;
    const customer = await tx.billingCustomer.findUnique({ where: { id: payment.customerId } });
    const referral =
      customer &&
      (await tx.referral.findUnique({ where: { referredUserId: customer.primaryUserId }, include: { affiliate: true } }));
    if (!referral || referral.status === 'REJECTED' || referral.affiliate.status !== 'APPROVED') return;
    const rateBps = referral.affiliate.commissionBps ?? s['affiliate.defaultCommissionBps'];
    const amountMinor = Math.floor((netMinor * rateBps) / 10_000);
    if (amountMinor <= 0) return;
    await tx.affiliateCommission.create({
      data: {
        affiliateId: referral.affiliateId,
        referredUserId: referral.referredUserId,
        paymentId: payment.id,
        baseMinor: netMinor,
        amountMinor,
        currency: payment.currency,
        rateBps,
        eligibleAt: new Date(Date.now() + s['affiliate.holdDays'] * 86_400_000),
      },
    });
    if (referral.status === 'REGISTERED') {
      await tx.referral.update({ where: { id: referral.id }, data: { status: 'CONVERTED', convertedAt: new Date() } });
    }
  }

  /** A refund of any size reverses an unpaid commission; a paid one is flagged for an administrator. */
  async onRefunded(paymentId: string, tx: Tx): Promise<void> {
    const c = await tx.affiliateCommission.findUnique({ where: { paymentId } });
    if (!c || c.status === 'REVERSED') return;
    await tx.affiliateCommission.update({
      where: { id: c.id },
      data:
        c.status === 'PAID'
          ? { reversalReason: 'Refunded after payout: recover manually' }
          : { status: 'REVERSED', reversalReason: 'Payment refunded', payoutId: null },
    });
    if (c.payoutId && c.status !== 'PAID') {
      // An open payout must never include money that was reversed
      const left = await tx.affiliateCommission.aggregate({ where: { payoutId: c.payoutId }, _sum: { amountMinor: true } });
      const amountMinor = left._sum.amountMinor || 0;
      await tx.affiliatePayout.updateMany({
        where: { id: c.payoutId, status: { in: ['REQUESTED', 'APPROVED'] } },
        data: amountMinor ? { amountMinor, note: 'Reduced after a refund' } : { status: 'REJECTED', note: 'Every commission was refunded' },
      });
    }
  }

  async requestPayout(userId: string) {
    await this.assertEnabled();
    const account = await this.prisma.affiliateAccount.findUnique({ where: { userId } });
    if (!account || account.status !== 'APPROVED') throw new NotFoundException('Affiliate account not found.');
    const minimum = await this.settings.get('affiliate.minimumPayoutMinor');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "affiliate_accounts" WHERE "id" = ${account.id} FOR UPDATE`;
      const open = await tx.affiliateCommission.findMany({
        where: { affiliateId: account.id, status: 'APPROVED', payoutId: null },
        orderBy: { createdAt: 'asc' },
      });
      const currency = open[0]?.currency;
      const mine = open.filter((c) => c.currency === currency);
      const total = mine.reduce((n, c) => n + c.amountMinor, 0);
      if (!currency || total <= 0 || total < minimum) {
        throw new BadRequestException({ code: 'PAYOUT_NOT_AVAILABLE', message: 'Your approved balance is below the minimum payout.' });
      }
      const payout = await tx.affiliatePayout.create({ data: { affiliateId: account.id, amountMinor: total, currency } });
      await tx.affiliateCommission.updateMany({ where: { id: { in: mine.map((c) => c.id) } }, data: { payoutId: payout.id } });
      return payout;
    });
  }
}
