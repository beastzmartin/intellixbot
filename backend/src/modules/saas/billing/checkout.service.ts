import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import * as crypto from 'crypto';
import { PrismaService } from '../../../core/database/prisma.service';
import { SpendCategory } from '../commerce/commerce.constants';
import { WalletLedgerEngine } from '../core/wallet-ledger.engine';
import { Intent, payableOf, walletPartOf } from './billing.service';

/** How long a quote shown to a customer is honoured before it must be priced again. */
export const QUOTE_TTL_MS = 15 * 60_000;

/** What the customer asked for, beyond the products themselves. Nothing here can set a price. */
export interface PaymentChoice {
  /** Pay as much as the eligible wallet balance covers. The server decides how much that is. */
  useWallet?: boolean;
  /** The total the customer saw. A different server total refuses the order with QUOTE_CHANGED. */
  expectedTotalMinor?: number;
  /** The subscription version the quote was made against. A change since refuses the order. */
  expectedSubscriptionVersion?: number;
}

export interface QuoteView {
  wallet: {
    useWallet: boolean;
    eligibleMinor: number;
    contributionMinor: number;
    payableMinor: number;
    category: SpendCategory | null;
  };
  totalMinor: number;
  payableMinor: number;
  currency: string;
  pricingVersion: string;
  subscriptionVersion: number;
  expiresAt: string;
}

/** Which wallet category pays for an order purpose (bucket eligibility, DEC-493). Wallet top-ups: none. */
export function categoryFor(purpose: Intent['purpose']): SpendCategory | null {
  switch (purpose) {
    case 'MODULAR':
      return 'MODULE';
    case 'SUBSCRIPTION':
    case 'SEATS':
      return 'SUBSCRIPTION';
    case 'ALLOWANCE':
      return 'ALLOWANCE';
    default:
      return null;
  }
}

/**
 * Unified checkout orchestration (DEC-497). Every purchase path (plan, seats, modules, bundles, allowances,
 * renewals) prices server-side, then passes through here: the wallet contribution is decided from the authoritative
 * eligible balance, the quote carries expiry and versions, and an order whose price or subscription changed since
 * the customer looked is refused instead of silently charging something else. One pipeline: BillingService creates
 * and fulfils every order.
 */
@Injectable()
export class CheckoutService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly ledger: WalletLedgerEngine,
  ) {}

  pricingVersion(intent: Intent): string {
    const basis = {
      purpose: intent.purpose,
      lines: intent.lines,
      subtotal: intent.subtotalMinor,
      discount: intent.discountMinor,
      tax: intent.taxMinor,
      total: intent.totalMinor,
      currency: intent.currency,
      coupon: intent.couponId ?? null,
    };
    return crypto.createHash('sha256').update(JSON.stringify(basis)).digest('hex').slice(0, 16);
  }

  /** Adds the wallet contribution to a freshly priced intent. Never trusts an amount from the client. */
  async withWallet(
    workspaceId: string,
    intent: Intent,
    useWallet: boolean,
  ): Promise<{ intent: Intent; eligibleMinor: number }> {
    const category = categoryFor(intent.purpose);
    if (useWallet && !category) {
      throw new BadRequestException({
        code: 'WALLET_CANNOT_PAY_TOPUP',
        message: 'A wallet recharge cannot be paid from the same wallet.',
      });
    }
    const eligibleMinor = category
      ? Math.max(0, await this.ledger.available(workspaceId, category))
      : 0;
    const contribution = useWallet && category ? Math.min(eligibleMinor, intent.totalMinor) : 0;
    return {
      intent: { ...intent, walletPayMinor: contribution, walletCategory: category ?? undefined },
      eligibleMinor,
    };
  }

  async view(
    workspaceId: string,
    intent: Intent,
    eligibleMinor: number,
    now = new Date(),
  ): Promise<QuoteView> {
    const sub = await this.prisma.workspaceSubscription.findUnique({
      where: { workspaceId },
      select: { version: true },
    });
    const contribution = walletPartOf(intent);
    return {
      wallet: {
        useWallet: contribution > 0,
        eligibleMinor,
        contributionMinor: contribution,
        payableMinor: payableOf(intent),
        category: categoryFor(intent.purpose),
      },
      totalMinor: intent.totalMinor,
      payableMinor: payableOf(intent),
      currency: intent.currency,
      pricingVersion: this.pricingVersion(intent),
      subscriptionVersion: sub?.version ?? 0,
      expiresAt: new Date(now.getTime() + QUOTE_TTL_MS).toISOString(),
    };
  }

  /** A quote for display: the priced intent plus wallet, expiry and versions. */
  async quote(workspaceId: string, intent: Intent, choice: PaymentChoice = {}) {
    const r = await this.withWallet(workspaceId, intent, Boolean(choice.useWallet));
    return { ...r.intent, checkout: await this.view(workspaceId, r.intent, r.eligibleMinor) };
  }

  /** Re-prices at order time and refuses a stale quote. Returns the intent to order. */
  async prepare(workspaceId: string, intent: Intent, choice: PaymentChoice = {}): Promise<Intent> {
    const r = await this.withWallet(workspaceId, intent, Boolean(choice.useWallet));
    const view = await this.view(workspaceId, r.intent, r.eligibleMinor);
    const totalChanged =
      choice.expectedTotalMinor !== undefined && choice.expectedTotalMinor !== intent.totalMinor;
    const subChanged =
      choice.expectedSubscriptionVersion !== undefined &&
      choice.expectedSubscriptionVersion !== view.subscriptionVersion;
    if (totalChanged || subChanged) {
      throw new ConflictException({
        code: 'QUOTE_CHANGED',
        message: subChanged
          ? 'Your subscription changed since this price was shown. Review the new price.'
          : 'The price changed since it was shown. Review the new price.',
        quote: { ...r.intent, checkout: view },
      });
    }
    return r.intent;
  }
}
