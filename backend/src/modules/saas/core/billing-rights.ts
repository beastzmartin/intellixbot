import { ForbiddenException } from '@nestjs/common';
import { PermissionKey } from '../../rbac/constants/permissions.constant';

/**
 * Workspace billing actions and the permission each one needs.
 * `billing.manage` keeps allowing every action (backward compatible);
 * the granular keys let an owner hand out one action without the rest.
 * `billing.view` alone never allows a financial change.
 */
export type BillingAction = 'subscription' | 'seats' | 'payments' | 'invoices' | 'details' | 'ai';

export const BILLING_ACTION_PERMISSION: Record<BillingAction, PermissionKey> = {
  subscription: PermissionKey.BILLING_SUBSCRIPTION_MANAGE,
  seats: PermissionKey.BILLING_SEATS_MANAGE,
  payments: PermissionKey.BILLING_PAYMENTS_MAKE,
  invoices: PermissionKey.BILLING_INVOICES_DOWNLOAD,
  details: PermissionKey.BILLING_DETAILS_UPDATE,
  ai: PermissionKey.BILLING_AI_REQUEST,
};

const ACTION_LABEL: Record<BillingAction, string> = {
  subscription: 'change the subscription',
  seats: 'manage seats',
  payments: 'make payments',
  invoices: 'download invoices and receipts',
  details: 'update billing details',
  ai: 'request AI credits',
};

export type BillingRights = { view: boolean; manage: boolean } & Record<BillingAction, boolean>;

interface Authz {
  can(userId: string, permission: string, ctx: { workspaceId: string }): Promise<boolean>;
}

/** What this person may do in this workspace's billing. One call per key; results are cached by the authz service. */
export async function billingRights(authz: Authz, userId: string, workspaceId: string): Promise<BillingRights> {
  const ctx = { workspaceId };
  const actions = Object.keys(BILLING_ACTION_PERMISSION) as BillingAction[];
  const [view, manage, ...granular] = await Promise.all([
    authz.can(userId, PermissionKey.BILLING_VIEW, ctx).catch(() => false),
    authz.can(userId, PermissionKey.BILLING_MANAGE, ctx).catch(() => false),
    ...actions.map((a) => authz.can(userId, BILLING_ACTION_PERMISSION[a], ctx).catch(() => false)),
  ]);
  const rights = { view, manage } as BillingRights;
  actions.forEach((a, i) => {
    rights[a] = manage || granular[i];
  });
  return rights;
}

/** Throws 403 BILLING_ACTION_FORBIDDEN unless the person may perform `action`. */
export async function assertBillingAction(authz: Authz, userId: string, workspaceId: string, action: BillingAction): Promise<void> {
  const ctx = { workspaceId };
  const allowed =
    (await authz.can(userId, PermissionKey.BILLING_MANAGE, ctx).catch(() => false)) ||
    (await authz.can(userId, BILLING_ACTION_PERMISSION[action], ctx).catch(() => false));
  if (!allowed) {
    throw new ForbiddenException({
      code: 'BILLING_ACTION_FORBIDDEN',
      message: `You do not have permission to ${ACTION_LABEL[action]} in this workspace.`,
      action,
    });
  }
}
