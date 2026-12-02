import { BadRequestException, Injectable } from '@nestjs/common';
import { Coupon, Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { parseJson } from '../core/catalog';

type Tx = Prisma.TransactionClient;

@Injectable()
export class CouponsService {
  constructor(private readonly prisma: PrismaService) {}

  private fail(message: string): never {
    throw new BadRequestException({ code: 'COUPON_NOT_VALID', message });
  }

  /** Every rule is checked here, on the server, for quotes and again at redemption. */
  async validate(
    code: string,
    ctx: { customerId: string; planId: string | null; subtotalMinor: number; currency: string; moduleCodes?: string[] },
    tx: Tx = this.prisma,
  ): Promise<{ coupon: Coupon; discountMinor: number }> {
    const coupon = await tx.coupon.findUnique({ where: { code: code.trim().toUpperCase() } });
    const now = new Date();
    if (!coupon || !coupon.isActive) this.fail('This code is not valid.');
    if (coupon.startsAt && coupon.startsAt > now) this.fail('This code is not active yet.');
    if (coupon.endsAt && coupon.endsAt <= now) this.fail('This code has expired.');
    if (coupon.maxRedemptions !== null && coupon.redeemedCount >= coupon.maxRedemptions) {
      this.fail('This code has been fully redeemed.');
    }
    const plans = parseJson<string[] | null>(coupon.planIds, null);
    if (plans?.length && (!ctx.planId || !plans.includes(ctx.planId))) {
      this.fail('This code does not apply to the selected plan.');
    }
    const modules = parseJson<string[] | null>(coupon.moduleCodes, null);
    if (modules?.length && !(ctx.moduleCodes || []).some((c) => modules.includes(c))) {
      this.fail('This code does not apply to the selected modules.');
    }
    const customers = parseJson<string[] | null>(coupon.customerIds, null);
    if (customers?.length && !customers.includes(ctx.customerId)) {
      this.fail('This code is not available for your account.');
    }
    if (ctx.subtotalMinor < coupon.minimumMinor) this.fail('The purchase is below the minimum for this code.');
    const used = await tx.couponRedemption.count({ where: { couponId: coupon.id, customerId: ctx.customerId } });
    if (used >= coupon.perCustomerLimit) this.fail('You have already used this code.');
    if (coupon.firstPurchaseOnly) {
      const paid = await tx.payment.count({
        where: { customerId: ctx.customerId, status: { in: ['SUCCEEDED', 'PARTIALLY_REFUNDED', 'REFUNDED'] }, amountMinor: { gt: 0 } },
      });
      if (paid) this.fail('This code is for first purchases only.');
    }
    if (coupon.type === 'FIXED' && coupon.currency && coupon.currency !== ctx.currency) {
      this.fail('This code uses a different currency.');
    }
    const discountMinor =
      coupon.type === 'FIXED'
        ? Math.min(coupon.value, ctx.subtotalMinor)
        : coupon.type === 'PERCENT'
          ? Math.floor((ctx.subtotalMinor * Math.min(coupon.value, 100)) / 100)
          : 0;
    return { coupon, discountMinor };
  }

  /** Claims one use atomically. Two buyers can never share the last redemption. */
  async redeem(
    coupon: Coupon,
    r: { customerId: string; workspaceId: string; paymentId: string | null; discountMinor: number },
    tx: Tx,
  ): Promise<boolean> {
    await tx.$queryRaw`SELECT 1 FROM "coupons" WHERE "id" = ${coupon.id} FOR UPDATE`;
    if (r.paymentId && (await tx.couponRedemption.findUnique({ where: { paymentId: r.paymentId } }))) return true;
    const fresh = await tx.coupon.findUniqueOrThrow({ where: { id: coupon.id } });
    const used = await tx.couponRedemption.count({ where: { couponId: coupon.id, customerId: r.customerId } });
    if (
      (fresh.maxRedemptions !== null && fresh.redeemedCount >= fresh.maxRedemptions) ||
      used >= fresh.perCustomerLimit
    ) {
      return false;
    }
    await tx.coupon.update({ where: { id: coupon.id }, data: { redeemedCount: { increment: 1 } } });
    await tx.couponRedemption.create({ data: { couponId: coupon.id, ...r } });
    return true;
  }
}
