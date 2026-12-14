import { API_CONFIG, apiClient } from './client';

export type Cycle = 'MONTHLY' | 'QUARTERLY' | 'YEARLY';
export interface PublicPlan {
  id: string;
  code: string;
  name: string;
  description: string | null;
  currency: string;
  isCustom: boolean;
  pricingModel: 'FIXED' | 'PER_SEAT';
  prices: Record<Cycle, number | null>;
  seatPrices: Record<Cycle, number | null>;
  includedSeats: number;
  minSeats: number;
  maxSeats: number | null;
  trialDays: number;
  supportLevel: string;
  modules: string[];
  limits: Record<string, number | null>;
}
export interface PublicPlans {
  plans: PublicPlan[];
  features: Array<{ key: string; name: string; group: string; kind: string; unit?: string }>;
}
export interface Site {
  appName: string;
  logoUrl: string;
  faviconUrl: string;
  primaryColor: string;
  loginHeadline: string;
  tagline: string;
  aboutText: string;
  supportEmail: string;
  contactPhone: string;
  contactAddress: string;
  socialLinks: Record<string, string>;
  privacyUrl: string;
  termsUrl: string;
  registrationEnabled: boolean;
  phoneOnlyRegistration?: boolean;
  affiliateEnabled: boolean;
  maintenance: { mode: 'OFF' | 'READ_ONLY' | 'FULL'; message: string; scheduledStart: string | null; scheduledEnd: string | null };
}
export interface Quote {
  purpose: string;
  lines: Array<{ description: string; quantity: number; unitMinor: number; amountMinor: number }>;
  subtotalMinor: number;
  discountMinor: number;
  taxMinor: number;
  totalMinor: number;
  currency: string;
  taxDetails?: Array<{ name: string; rateBps: number; amountMinor: number }>;
}
export interface Checkout {
  paymentId: string;
  status: string;
  amountMinor: number;
  currency: string;
  checkoutUrl: string | null;
}
export interface PlanChoice {
  planId: string;
  cycle: Cycle;
  seats?: number;
  coupon?: string;
}

const post = <T>(path: string, body: object = {}, key?: string): Promise<T> =>
  apiClient<T>(path, { method: 'POST', body: JSON.stringify(body), headers: key ? { 'Idempotency-Key': key } : undefined });
const get = <T>(path: string): Promise<T> => apiClient<T>(path, { method: 'GET' });

/** Public reads never wait for a session, so marketing pages render for visitors. */
async function open<T>(path: string): Promise<T> {
  const res = await fetch(`${API_CONFIG.baseUrl}${path}`, { cache: 'no-store' });
  if (!res.ok) throw new Error('Not available right now.');
  return (await res.json()).data as T;
}

let site: Promise<Site> | null = null;

export const saasApi = {
  invalidateSiteCache(): void {
    site = null;
  },
  site(fresh = false): Promise<Site> {
    if (fresh) site = null;
    site = site || open<Site>('/public/site').catch((e) => {
      site = null;
      throw e;
    });
    return site;
  },
  plans: () => open<PublicPlans>('/public/plans'),

  billing: (w: string) => get<any>(`/workspaces/${w}/billing`),
  personalBilling: (w: string) => get<any>(`/workspaces/${w}/billing/personal`),
  setPersonalConsent: (w: string, category: string, channel: string, on: boolean) =>
    apiClient<Array<{ channel: string; category: string; enabled: boolean }>>(`/workspaces/${w}/billing/personal/consents`, {
      method: 'PUT',
      body: JSON.stringify({ category, channel, state: on ? 'ON' : 'OFF' }),
    }),
  quote: (w: string, d: PlanChoice) => post<Quote>(`/workspaces/${w}/billing/quote`, d),
  checkout: (w: string, d: PlanChoice, key: string) => post<Checkout>(`/workspaces/${w}/billing/checkout`, d, key),
  seatQuote: (w: string, seats: number) => post<Quote>(`/workspaces/${w}/billing/seats/quote`, { seats }),
  seatCheckout: (w: string, seats: number, key: string) => post<Checkout>(`/workspaces/${w}/billing/seats/checkout`, { seats }, key),
  reduceSeats: (w: string, seats: number) => post<any>(`/workspaces/${w}/billing/seats/reduce`, { seats }),
  recharge: (w: string, amountMinor: number, key: string) => post<Checkout>(`/workspaces/${w}/billing/wallet/checkout`, { amountMinor }, key),
  change: (w: string, d: PlanChoice) => post<any>(`/workspaces/${w}/billing/change`, d),
  trial: (w: string, planId: string, coupon?: string) => post<any>(`/workspaces/${w}/billing/trial`, { planId, ...(coupon ? { coupon } : {}) }),
  cancel: (w: string, reason: string) => post<any>(`/workspaces/${w}/billing/cancel`, { reason }),
  resume: (w: string) => post<any>(`/workspaces/${w}/billing/resume`),
  details: (w: string, d: object) => apiClient<any>(`/workspaces/${w}/billing/details`, { method: 'PATCH', body: JSON.stringify(d) }),
  payment: (w: string, id: string) => get<Checkout>(`/workspaces/${w}/billing/payments/${id}`),
  ledger: (w: string) => get<any[]>(`/workspaces/${w}/billing/wallet`),
  spendControls: (w: string) => get<Record<'AUTOMATION' | 'NOTIFICATION', any>>(`/workspaces/${w}/billing/spend-controls`),
  updateSpendControl: (
    w: string,
    scope: 'AUTOMATION' | 'NOTIFICATION',
    body: { paused?: boolean; pausedReason?: string | null; monthlyBudgetMinor?: number | null },
  ) => apiClient<any>(`/workspaces/${w}/billing/spend-controls/${scope}`, { method: 'PUT', body: JSON.stringify(body) }),

  tickets: () => get<any[]>('/support/tickets'),
  ticket: (id: string) => get<any>(`/support/tickets/${id}`),
  openTicket: (d: object) => post<any>('/support/tickets', d),
  replyTicket: (id: string, body: string) => post<any>(`/support/tickets/${id}/messages`, { body }),
  grants: (w: string) => get<any[]>(`/workspaces/${w}/support/access`),
  decideGrant: (w: string, id: string, decision: string) => post<any[]>(`/workspaces/${w}/support/access/${id}`, { decision }),

  announcements: () => get<Array<{ id: string; type: string; title: string; body: string; actionUrl: string | null }>>('/me/announcements'),
  dismiss: (id: string) => post(`/me/announcements/${id}/dismiss`),
  consents: () => get<Array<{ channel: string; category: string; enabled: boolean }>>('/me/announcements/preferences'),
  setConsent: (category: string, channel: string, on: boolean) => post<Array<{ channel: string; category: string; enabled: boolean }>>('/me/announcements/preferences', { category, channel, state: on ? 'ON' : 'OFF' }),

  affiliate: () => get<any>('/affiliate'),
  joinAffiliate: () => post<any>('/affiliate/register'),
  payout: () => post<any>('/affiliate/payouts'),
  attribute: (code: string) => post<{ attributed: boolean }>('/affiliate/attribute', { code }),
};
