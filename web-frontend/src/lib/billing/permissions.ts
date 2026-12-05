/** What the signed-in person may do in this workspace's billing (server decides; see backend billing-rights.ts). */
export type BillingAction = 'subscription' | 'seats' | 'payments' | 'invoices' | 'details' | 'ai';
export type BillingPermissions = { view: boolean; manage: boolean } & Record<BillingAction, boolean>;

export function billingCan(
  b: { canManage?: boolean; permissions?: Partial<BillingPermissions> | null } | null | undefined,
  action: BillingAction,
): boolean {
  if (!b) return false;
  return b.permissions ? Boolean(b.permissions[action]) : Boolean(b.canManage);
}
