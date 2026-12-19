/** The Billing Console: one place for every money page. Paths are the existing ones, so bookmarks keep working. */
export const BILLING_CONSOLE: Array<{ name: string; paths: Array<[string, string, string]> }> = [
  { name: 'Overview', paths: [['billing', 'Overview', 'analytics.read'], ['billing/revenue', 'Revenue', 'analytics.read']] },
  { name: 'Catalog', paths: [['plans', 'Plans', 'plans.read'], ['billing/modules', 'Modules & pricing', 'plans.read']] },
  { name: 'Subscriptions', paths: [['subscriptions', 'Subscriptions', 'subscriptions.read']] },
  { name: 'Wallets & usage', paths: [['wallets', 'Wallets & credits', 'wallets.read'], ['usage', 'Usage & limits', 'usage.read'], ['ai/billing', 'AI credits', 'ai.read']] },
  { name: 'Orders & invoices', paths: [['payments', 'Orders & payments', 'payments.read'], ['invoices', 'Invoices', 'payments.read']] },
  { name: 'Verifications', paths: [['billing/verifications', 'Payment verification', 'payments.read']] },
  { name: 'Coupons', paths: [['coupons', 'Coupons', 'coupons.read'], ['affiliates', 'Affiliates', 'affiliates.read']] },
  { name: 'Reconciliation', paths: [['billing/reconciliation', 'Reconciliation & audit', 'payments.read']] },
  { name: 'Configuration', paths: [['billing/methods', 'Payment methods', 'payments.read'], ['billing/settings', 'Billing settings', 'settings.read']] },
];
export const BILLING_CONSOLE_PATHS = new Set(BILLING_CONSOLE.flatMap((g) => g.paths.map((p) => p[0])));

