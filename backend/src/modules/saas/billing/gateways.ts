import { isLocalRuntime } from '../../../config/runtime-mode';
import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { Payment } from '@prisma/client';
import * as crypto from 'crypto';

export type ProviderKey = 'RAZORPAY' | 'STRIPE';

/** A verified statement from the provider about one payment or refund. */
export interface GatewayEvent {
  eventId: string;
  type: string;
  kind: 'PAID' | 'FAILED' | 'REFUND' | 'REFUND_FAILED' | 'OTHER';
  providerOrderId?: string;
  providerPaymentId?: string;
  providerRefundId?: string;
  amountMinor?: number;
  currency?: string;
  failureMessage?: string;
}

export interface PaymentGateway {
  key: ProviderKey;
  isConfigured(): boolean;
  webhookConfigured(): boolean;
  /** Hosted checkout: card and bank details never reach this server. */
  createCheckout(p: Payment, opts: { description: string; returnUrl: string }): Promise<{ providerOrderId: string; checkoutUrl: string }>;
  /** Throws when the signature is not valid. */
  parseWebhook(raw: Buffer, headers: Record<string, string | undefined>): GatewayEvent;
  fetchStatus(p: Payment): Promise<GatewayEvent | null>;
  refund(p: Payment, amountMinor: number, idempotencyKey: string): Promise<{ providerRefundId: string; status: 'SUCCEEDED' | 'PENDING' }>;
}

function baseUrl(envName: string, official: string): string {
  const override = process.env[envName];
  if (!override) return official;
  // Overrides exist for provider sandboxes and tests; production only ever talks to an HTTPS host
  if (!isLocalRuntime() && !override.startsWith('https://')) return official;
  return override.replace(/\/$/, '');
}

async function call(url: string, init: RequestInit): Promise<any> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, signal: AbortSignal.timeout(15_000) });
  } catch {
    throw new ServiceUnavailableException({
      code: 'PAYMENT_PROVIDER_UNAVAILABLE',
      message: 'The payment provider could not be reached. Nothing was charged. Please try again.',
    });
  }
  const body = await res.json().catch(() => null);
  if (!res.ok) {
    throw new BadRequestException({
      code: 'PAYMENT_PROVIDER_REJECTED',
      message: `The payment provider rejected the request: ${String(
        body?.error?.description || body?.error?.message || res.statusText,
      ).slice(0, 200)}`,
    });
  }
  return body;
}

const safeEqual = (a: string, b: string): boolean => {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

const badSignature = () =>
  new BadRequestException({ code: 'INVALID_SIGNATURE', message: 'Webhook signature is not valid.' });

@Injectable()
export class RazorpayGateway implements PaymentGateway {
  readonly key = 'RAZORPAY' as const;
  private id = () => process.env.RAZORPAY_KEY_ID || '';
  private secret = () => process.env.RAZORPAY_KEY_SECRET || '';
  private hook = () => process.env.RAZORPAY_WEBHOOK_SECRET || '';

  isConfigured(): boolean {
    return Boolean(this.id() && this.secret() && this.hook());
  }
  webhookConfigured(): boolean {
    return Boolean(this.hook());
  }
  private request(path: string, method: string, body?: object, headers: Record<string, string> = {}) {
    return call(`${baseUrl('RAZORPAY_API_URL', 'https://api.razorpay.com/v1')}${path}`, {
      method,
      headers: {
        Authorization: `Basic ${Buffer.from(`${this.id()}:${this.secret()}`).toString('base64')}`,
        'Content-Type': 'application/json',
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  }

  async createCheckout(p: Payment, o: { description: string; returnUrl: string }) {
    const link = await this.request('/payment_links', 'POST', {
      amount: p.amountMinor,
      currency: p.currency,
      reference_id: p.id,
      description: o.description.slice(0, 250),
      callback_url: o.returnUrl,
      callback_method: 'get',
      notify: { sms: false, email: false },
    });
    return { providerOrderId: link.id as string, checkoutUrl: link.short_url as string };
  }

  parseWebhook(raw: Buffer, headers: Record<string, string | undefined>): GatewayEvent {
    const expected = crypto.createHmac('sha256', this.hook()).update(raw).digest('hex');
    if (!this.hook() || !safeEqual(expected, headers['x-razorpay-signature'] || '')) throw badSignature();
    const b = JSON.parse(raw.toString('utf8'));
    const pay = b.payload?.payment?.entity;
    const link = b.payload?.payment_link?.entity;
    const refund = b.payload?.refund?.entity;
    const kind: GatewayEvent['kind'] =
      b.event === 'payment_link.paid'
        ? 'PAID'
        : b.event === 'payment.failed'
          ? 'FAILED'
          : b.event === 'refund.processed'
            ? 'REFUND'
            : b.event === 'refund.failed'
              ? 'REFUND_FAILED'
              : 'OTHER';
    return {
      eventId:
        headers['x-razorpay-event-id'] || crypto.createHash('sha256').update(raw).digest('hex'),
      type: String(b.event),
      kind,
      providerOrderId: link?.id,
      providerPaymentId: refund?.payment_id || pay?.id,
      providerRefundId: refund?.id,
      amountMinor: kind.startsWith('REFUND') ? refund?.amount : (pay?.amount ?? link?.amount_paid),
      currency: refund?.currency || pay?.currency || link?.currency,
      failureMessage: pay?.error_description,
    };
  }

  async fetchStatus(p: Payment): Promise<GatewayEvent | null> {
    if (!p.providerOrderId) return null;
    const link = await this.request(`/payment_links/${encodeURIComponent(p.providerOrderId)}`, 'GET');
    const paid = (link.payments || []).find((x: any) => x.status === 'captured');
    const base = { eventId: `reconcile:${p.id}:${link.status}`, type: `reconcile.${link.status}`, providerOrderId: link.id as string };
    if (link.status === 'paid' && paid) {
      return { ...base, kind: 'PAID', providerPaymentId: paid.payment_id, amountMinor: paid.amount, currency: link.currency };
    }
    return ['cancelled', 'expired'].includes(link.status)
      ? { ...base, kind: 'FAILED', failureMessage: `Payment link ${link.status}` }
      : null;
  }

  async refund(p: Payment, amountMinor: number, idempotencyKey: string) {
    const r = await this.request(
      `/payments/${encodeURIComponent(p.providerPaymentId || '')}/refund`,
      'POST',
      { amount: amountMinor, receipt: idempotencyKey },
      { 'X-Refund-Idempotency': idempotencyKey },
    );
    return { providerRefundId: r.id as string, status: r.status === 'processed' ? ('SUCCEEDED' as const) : ('PENDING' as const) };
  }
}

@Injectable()
export class StripeGateway implements PaymentGateway {
  readonly key = 'STRIPE' as const;
  private secret = () => process.env.STRIPE_SECRET_KEY || '';
  private hook = () => process.env.STRIPE_WEBHOOK_SECRET || '';

  isConfigured(): boolean {
    return Boolean(this.secret() && this.hook());
  }
  webhookConfigured(): boolean {
    return Boolean(this.hook());
  }
  private request(path: string, method: string, body?: Record<string, string>, idempotency?: string) {
    return call(`${baseUrl('STRIPE_API_URL', 'https://api.stripe.com/v1')}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.secret()}`,
        'Content-Type': 'application/x-www-form-urlencoded',
        ...(idempotency ? { 'Idempotency-Key': idempotency } : {}),
      },
      body: body ? new URLSearchParams(body).toString() : undefined,
    });
  }

  async createCheckout(p: Payment, o: { description: string; returnUrl: string }) {
    const s = await this.request(
      '/checkout/sessions',
      'POST',
      {
        mode: 'payment',
        client_reference_id: p.id,
        success_url: o.returnUrl,
        cancel_url: o.returnUrl,
        'line_items[0][quantity]': '1',
        'line_items[0][price_data][currency]': p.currency.toLowerCase(),
        'line_items[0][price_data][unit_amount]': String(p.amountMinor),
        'line_items[0][price_data][product_data][name]': o.description.slice(0, 250),
        'metadata[paymentId]': p.id,
      },
      `checkout-${p.id}`,
    );
    return { providerOrderId: s.id as string, checkoutUrl: s.url as string };
  }

  parseWebhook(raw: Buffer, headers: Record<string, string | undefined>): GatewayEvent {
    const parts = (headers['stripe-signature'] || '').split(',').map((x) => x.split('='));
    const t = parts.find(([k]) => k === 't')?.[1] || '';
    const expected = crypto.createHmac('sha256', this.hook()).update(`${t}.`).update(raw).digest('hex');
    const fresh = Math.abs(Date.now() / 1000 - Number(t)) < 300;
    if (!this.hook() || !fresh || !parts.some(([k, v]) => k === 'v1' && safeEqual(expected, v || ''))) {
      throw badSignature();
    }
    const b = JSON.parse(raw.toString('utf8'));
    const o = b.data?.object || {};
    if (b.type.startsWith('checkout.session.')) {
      const paid = o.payment_status === 'paid';
      return {
        eventId: b.id,
        type: b.type,
        kind: paid
          ? 'PAID'
          : ['checkout.session.expired', 'checkout.session.async_payment_failed'].includes(b.type)
            ? 'FAILED'
            : 'OTHER',
        providerOrderId: o.id,
        providerPaymentId: o.payment_intent || undefined,
        amountMinor: o.amount_total,
        currency: o.currency?.toUpperCase(),
        failureMessage: paid ? undefined : b.type,
      };
    }
    if (b.type.startsWith('refund.')) {
      return {
        eventId: b.id,
        type: b.type,
        kind: o.status === 'succeeded' ? 'REFUND' : o.status === 'failed' ? 'REFUND_FAILED' : 'OTHER',
        providerPaymentId: o.payment_intent,
        providerRefundId: o.id,
        amountMinor: o.amount,
        currency: o.currency?.toUpperCase(),
      };
    }
    return { eventId: b.id, type: b.type, kind: 'OTHER' };
  }

  async fetchStatus(p: Payment): Promise<GatewayEvent | null> {
    if (!p.providerOrderId) return null;
    const s = await this.request(`/checkout/sessions/${encodeURIComponent(p.providerOrderId)}`, 'GET');
    const base = { eventId: `reconcile:${p.id}:${s.status}:${s.payment_status}`, type: `reconcile.${s.payment_status}`, providerOrderId: s.id as string };
    if (s.payment_status === 'paid') {
      return { ...base, kind: 'PAID', providerPaymentId: s.payment_intent, amountMinor: s.amount_total, currency: s.currency?.toUpperCase() };
    }
    return s.status === 'expired' ? { ...base, kind: 'FAILED', failureMessage: 'Checkout expired' } : null;
  }

  async refund(p: Payment, amountMinor: number, idempotencyKey: string) {
    const r = await this.request(
      '/refunds',
      'POST',
      { payment_intent: p.providerPaymentId || '', amount: String(amountMinor) },
      idempotencyKey,
    );
    return { providerRefundId: r.id as string, status: r.status === 'succeeded' ? ('SUCCEEDED' as const) : ('PENDING' as const) };
  }
}
