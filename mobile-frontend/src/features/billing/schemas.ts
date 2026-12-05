/**
 * Workspace billing responses (read-only on mobile). Shapes from
 * saas/customer/portal.service.ts (`GET /billing`) and
 * saas/modular/modular-portal.service.ts (`GET /billing/modular`).
 * Unknown fields are dropped; provider costs, prices of other plans and
 * payment-method details are not read.
 */

import {z} from 'zod';

const str = z.string();
const nstr = z.string().nullable().optional();
const nnum = z.number().nullable().optional();

export const BillingPermissionsSchema = z.object({
  view: z.boolean(),
  manage: z.boolean(),
  subscription: z.boolean(),
  seats: z.boolean(),
  payments: z.boolean(),
  invoices: z.boolean(),
  details: z.boolean(),
  ai: z.boolean(),
});
export type BillingPermissions = z.infer<typeof BillingPermissionsSchema>;

const InvoiceSchema = z.object({
  id: str,
  invoiceNumber: nstr,
  amountCents: z.number(),
  currency: str,
  status: str,
  issuedAt: nstr,
  periodStart: nstr,
  periodEnd: nstr,
});
export type BillingInvoice = z.infer<typeof InvoiceSchema>;

export const PlanBillingSchema = z.object({
  personal: z.boolean().optional(),
  permissions: BillingPermissionsSchema.optional(),
  subscription: z
    .object({
      planName: nstr,
      status: str,
      access: nstr,
      currentPeriodEnd: nstr,
      trialDaysLeft: nnum,
      graceEndsAt: nstr,
      cancelAtPeriodEnd: z.boolean().optional(),
    })
    .nullable()
    .optional(),
  usage: z.array(z.object({key: str, name: str, monthly: z.boolean().optional(), used: z.number(), limit: z.number().nullable()})).default([]),
  modules: z.array(z.object({key: str, name: str, included: z.boolean(), reason: nstr})).default([]),
  wallets: z.array(z.object({kind: str, currency: str, balanceMinor: z.number()})).default([]),
  invoices: z.array(InvoiceSchema).default([]),
});
export type PlanBilling = z.infer<typeof PlanBillingSchema>;

export const ModularBillingSchema = z.object({
  billingMode: nstr,
  permissions: BillingPermissionsSchema.optional(),
  subscription: z.object({
    status: str,
    access: nstr,
    planName: nstr,
    billingCycle: nstr,
    currentPeriodEnd: nstr,
    trialDaysLeft: nnum,
    graceEndsAt: nstr,
    cancelAtPeriodEnd: z.boolean().optional(),
    members: nnum,
  }),
  items: z
    .array(z.object({code: str, name: str, status: str, seats: z.number(), assigned: z.number(), currency: str, cycleAmountMinor: z.number()}))
    .default([]),
  orders: z
    .array(z.object({id: str, purpose: nstr, provider: nstr, status: str, amountMinor: z.number(), currency: str, createdAt: str}))
    .default([]),
  invoices: z.array(InvoiceSchema).default([]),
  receipts: z.array(z.object({id: str, receiptNumber: nstr, amountMinor: nnum, currency: nstr, issuedAt: nstr})).default([]),
});
export type ModularBilling = z.infer<typeof ModularBillingSchema>;
