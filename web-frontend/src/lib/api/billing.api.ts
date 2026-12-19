import { apiClient, apiFetch } from './client';

export type ModularCycle = 'MONTHLY' | 'YEARLY';
export type PayProvider = 'MANUAL' | 'ONLINE' | 'WALLET';

/** Server-decided checkout facts on every quote (unified checkout): the wallet part, what is still due, expiry and versions. */
export interface CheckoutFacts {
  wallet: { useWallet: boolean; eligibleMinor: number; contributionMinor: number; payableMinor: number; category: string | null };
  totalMinor: number;
  payableMinor: number;
  currency: string;
  pricingVersion: string;
  subscriptionVersion: number;
  expiresAt: string;
}
/** What a checkout may send besides the products. None of it sets a price; the server compares and refuses stale quotes. */
export interface PaymentChoice {
  useWallet?: boolean;
  expectedTotalMinor?: number;
  expectedSubscriptionVersion?: number;
}

export interface QuoteLine {
  description: string;
  quantity: number;
  unitMinor: number;
  amountMinor: number;
}
export interface ModularQuote {
  purpose: 'MODULAR';
  lines: QuoteLine[];
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  currency: string;
  taxDetails: Array<{ name: string; rateBps: number; amountMinor: number }>;
  modular: { mode: 'NEW' | 'CHANGE' | 'RENEW'; cycle: ModularCycle; periodStart: string; periodEnd: string; bundleCode: string | null; items: Array<{ code: string; seats: number }> };
  checkout?: CheckoutFacts;
}
export interface MarketModule {
  code: string;
  name: string;
  description: string | null;
  currency: string;
  baseMonthlyMinor: number;
  baseYearlyMinor: number;
  seatMonthlyMinor: number;
  seatYearlyMinor: number;
  discountBps: number;
  minSeats: number;
  includedSeats: number;
  maxSeats: number | null;
  trialEligible: boolean;
  owned: boolean;
  yearlySavingMinor: number;
  features: Array<{ key: string; name: string; available: boolean }>;
}
export interface OwnedItem {
  code: string;
  name: string;
  status: 'ACTIVE' | 'SCHEDULED_REMOVAL';
  seats: number;
  pendingSeats: number | null;
  assigned: number;
  includedSeats: number;
  minSeats: number;
  maxSeats: number | null;
  currency: string;
  cycleAmountMinor: number;
  negotiated: boolean;
  features: string[];
}
export interface PaymentMethod {
  id: string;
  type: 'UPI' | 'QR_CODE' | 'BANK_TRANSFER' | 'OTHER';
  label: string;
  instructions: string | null;
  details: Record<string, string>;
  currency: string | null;
  hasQr: boolean;
  isActive: boolean;
  sortOrder: number;
}
export interface Submission {
  id: string;
  paymentId: string;
  method: { id: string; type?: string; label?: string };
  reference: string;
  amountMinor: number;
  currency: string;
  paidAt: string;
  hasProof: boolean;
  proofName: string | null;
  note: string | null;
  status: 'SUBMITTED' | 'APPROVED' | 'REJECTED' | 'CORRECTION_REQUESTED';
  reviewNote: string | null;
  reviewedAt: string | null;
  createdAt: string;
}
export interface Order {
  id: string;
  purpose: string;
  provider: string;
  status: string;
  amountMinor: number;
  /** Part paid (or reserved) from the wallet; amountMinor is what is due externally. */
  walletMinor?: number;
  /** PENDING, FULFILLED or RECONCILIATION_REQUIRED */
  fulfillmentStatus?: string;
  refundedMinor: number;
  currency: string;
  checkoutUrl: string | null;
  failureMessage: string | null;
  expiresAt: string | null;
  createdAt: string;
  succeededAt: string | null;
  offlineReference: string | null;
  mode: 'NEW' | 'CHANGE' | 'RENEW' | null;
  cycle: ModularCycle | null;
  modules: Array<{ code: string; seats: number }>;
  lines: QuoteLine[];
  subtotalMinor: number;
  discountMinor: number;
  taxDetails: Array<{ name: string; rateBps: number; amountMinor: number }>;
}
export interface Invoice {
  id: string;
  invoiceNumber: string;
  amountCents: number;
  currency: string;
  status: 'OPEN' | 'PAID' | 'VOID' | 'REFUNDED';
  issuedAt: string;
  dueAt: string | null;
  paidAt: string | null;
  periodStart: string;
  periodEnd: string;
  paymentId: string | null;
}
export interface Receipt {
  id: string;
  receiptNumber: string;
  paymentId: string;
  amountMinor: number;
  currency: string;
  method: string;
  reference: string | null;
  issuedAt: string;
}
export interface ModularOverview {
  canManage: boolean;
  permissions?: BillingPermissions;
  billingMode: 'PLAN' | 'MODULAR';
  paymentOptions: { online: boolean; manual: boolean };
  subscription: {
    status: string;
    access: 'FULL' | 'READ_ONLY' | 'BLOCKED' | undefined;
    planName: string;
    billingCycle: ModularCycle;
    currentPeriodStart: string;
    currentPeriodEnd: string | null;
    trialEndsAt: string | null;
    trialDaysLeft: number | null;
    graceEndsAt: string | null;
    cancelAtPeriodEnd: boolean;
    complimentaryReason: string | null;
    pendingCycle: ModularCycle | null;
    members: number;
    cycleTotal: { amountMinor: number; bundleName: string | null; bundleDiscountMinor: number };
  };
  items: OwnedItem[];
  marketplace: MarketModule[];
  bundles: Array<{ code: string; name: string; description: string | null; moduleCodes: string[]; discountBps: number }>;
  trial: { available: boolean; days: number; memberLimit: number; used: boolean };
  methods: PaymentMethod[];
  orders: Order[];
  invoices: Invoice[];
  receipts: Receipt[];
  submissions: Submission[];
  details: { name: string; companyName: string | null; billingEmail: string | null; billingPhone: string | null; taxId: string | null; address: Record<string, string> | null } | null;
  tax: { mode: 'NONE' | 'GST' | 'FLAT'; rateBps: number };
}
export interface SeatsView {
  canManage: boolean;
  permissions?: BillingPermissions;
  modules: Array<{ code: string; name: string; seats: number; pendingSeats: number | null; assigned: number }>;
  members: Array<{ userId: string; name: string; email: string | null; avatarUrl: string | null; memberType: string; designation: string | null; seats: string[] }>;
}
export interface OrderResult {
  paymentId: string;
  status: string;
  provider: string;
  amountMinor: number;
  walletMinor?: number;
  totalMinor?: number;
  fulfillmentStatus?: string;
  currency: string;
  checkoutUrl: string | null;
  expiresAt: string | null;
  invoice?: { id: string; invoiceNumber: string; status: string; dueAt: string | null } | null;
}
export interface ModuleChoice {
  code: string;
  seats: number;
}

export type AllowanceKind = 'WORKSPACE' | 'MEMBER';
interface AllowancePeriod {
  /** Slots paid for in the current monthly period. */
  paid: number;
  periodEnd: string | null;
  payerWorkspaceId: string | null;
}
export interface AllowanceView {
  workspaces: AllowancePeriod & { free: number | null; extra: number; limit: number | null; owned: number; priceMinor: number; currency: string };
  members: AllowancePeriod & { free: number | null; extra: number; limit: number | null; used: number; priceMinor: number; currency: string };
  /** Set when unpaid monthly slots hold this workspace read-only. */
  overdue: 'MEMBERS' | 'WORKSPACES' | null;
}
export type AllowanceMode = 'ADD' | 'RENEW';
export interface AllowanceQuote {
  purpose: 'ALLOWANCE';
  allowance: { kind: AllowanceKind; quantity: number; mode: AllowanceMode; periodStart: string; periodEnd: string };
  lines: QuoteLine[];
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  currency: string;
  taxDetails: Array<{ name: string; rateBps: number; amountMinor: number }>;
}

const base = (w: string) => `/workspaces/${w}/billing/modular`;
const post = <T>(path: string, body: object = {}, key?: string): Promise<T> =>
  apiClient<T>(path, { method: 'POST', body: JSON.stringify(body), headers: key ? { 'Idempotency-Key': key } : undefined });

export const billingApi = {
  overview: (w: string) => apiClient<ModularOverview>(base(w), { method: 'GET' }),
  quote: (w: string, d: { cycle: ModularCycle; modules: ModuleChoice[]; coupon?: string; useWallet?: boolean }) => post<ModularQuote>(`${base(w)}/quote`, d),
  checkout: (w: string, d: { cycle: ModularCycle; modules: ModuleChoice[]; coupon?: string; provider: PayProvider } & PaymentChoice, key: string) => post<OrderResult>(`${base(w)}/checkout`, d, key),
  renewalQuote: (w: string) => post<ModularQuote>(`${base(w)}/renewal/quote`),
  renew: (w: string, provider: PayProvider, key: string, choice: PaymentChoice = {}) => post<OrderResult>(`${base(w)}/renewal`, { provider, ...choice }, key),
  trial: (w: string, modules?: string[]) => post<ModularOverview>(`${base(w)}/trial`, modules?.length ? { modules } : {}),
  schedule: (w: string, d: { cycle?: ModularCycle; modules?: ModuleChoice[]; remove?: string[]; keep?: string[] }) => post<ModularOverview>(`${base(w)}/schedule`, d),
  seats: (w: string) => apiClient<SeatsView>(`${base(w)}/seats`, { method: 'GET' }),
  allowances: (w: string) => apiClient<AllowanceView>(`${base(w)}/allowances`, { method: 'GET' }),
  allowanceQuote: (w: string, d: { kind: AllowanceKind; quantity: number; mode?: AllowanceMode }) => post<AllowanceQuote>(`${base(w)}/allowances/quote`, d),
  allowanceCheckout: (w: string, d: { kind: AllowanceKind; quantity: number; mode?: AllowanceMode; provider: PayProvider } & PaymentChoice, key: string) => post<OrderResult>(`${base(w)}/allowances/checkout`, d, key),
  assign: (w: string, module: string, userIds: string[], assign: boolean) => post<SeatsView>(`${base(w)}/seats`, { module, userIds, assign }),
  cancelOrder: (w: string, paymentId: string) => post<ModularOverview>(`${base(w)}/orders/${paymentId}/cancel`),
  submit: (w: string, paymentId: string, d: { methodId: string; reference: string; amountMinor: number; paidAt: string; note?: string }, proof?: File | null) => {
    const f = new FormData();
    f.set('methodId', d.methodId);
    f.set('reference', d.reference);
    f.set('amountMinor', String(d.amountMinor));
    f.set('paidAt', d.paidAt);
    if (d.note) f.set('note', d.note);
    if (proof) f.set('proof', proof);
    return apiClient<Submission>(`${base(w)}/orders/${paymentId}/submissions`, { method: 'POST', body: f });
  },
  proofPath: (w: string, id: string) => `${base(w)}/submissions/${id}/proof`,
  qrPath: (w: string, methodId: string) => `${base(w)}/methods/${methodId}/qr`,
  receiptPath: (w: string, id: string) => `${base(w)}/receipts/${id}/pdf`,
};

/** Fetches a protected file into an object URL, so the session token never appears in an address. */
export async function protectedObjectUrl(path: string): Promise<{ url: string; type: string }> {
  const res = await apiFetch(path, { method: 'GET', timeoutMs: 60_000 });
  const blob = await res.blob();
  return { url: URL.createObjectURL(blob), type: blob.type };
}


export { billingCan } from '@/lib/billing/permissions';
export type { BillingAction, BillingPermissions } from '@/lib/billing/permissions';
import type { BillingPermissions } from '@/lib/billing/permissions';
