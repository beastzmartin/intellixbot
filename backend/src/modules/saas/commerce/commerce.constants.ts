/**
 * Unified commerce contracts (Master Prompt 01, DEC-491..489). Pure definitions shared by the resolver, the
 * composition service, the wallet ledger engine and the migration jobs. No I/O here.
 */

/** Where an entitlement comes from. Each source keeps its own quantity, validity and status. */
export const ENTITLEMENT_SOURCES = [
  'BASE_PLAN',
  'PAID_ADDON',
  'BUNDLE',
  'COMPLIMENTARY_GRANT',
  'TRIAL',
  'ALLOWANCE_GRANT',
  /** `workspace_subscriptions.overrides` grant/revoke set by a platform administrator (applied last). */
  'PLATFORM_OVERRIDE',
] as const;
export type EntitlementSource = (typeof ENTITLEMENT_SOURCES)[number];

/** Sources a module item (subscription_items.source) can carry. */
export const ITEM_SOURCES = ['PAID_ADDON', 'BUNDLE', 'COMPLIMENTARY_GRANT', 'TRIAL'] as const;
export type ItemSource = (typeof ITEM_SOURCES)[number];

/**
 * SUBSCRIPTION: the item lives and dies with the subscription lifecycle (legacy behaviour, co-terminus renewal).
 * OWN: the item is valid from startsAt until endsAt (null = open-ended), whatever the subscription does.
 */
export type ItemAnchor = 'SUBSCRIPTION' | 'OWN';

export const LIVE_ITEM_STATUSES = ['ACTIVE', 'SCHEDULED_REMOVAL'] as const;

/** Paid OWN-anchored items keep working this long after endsAt (renewal window). Trials and grants get none. */
export const PAID_OWN_GRACE_MS = 7 * 86_400_000;

/** Every subscription mutation names one explicit commercial intent. A missing module never means "remove it". */
export const COMMERCE_INTENTS = [
  'ADD_MODULE',
  'INCREASE_SEATS',
  'ASSIGN_BASE_PLAN',
  'CHANGE_BASE_PLAN',
  'GRANT_MODULE',
  'SCHEDULE_MODULE_REMOVAL',
  'CANCEL_SCHEDULED_REMOVAL',
  'RENEW_ENTITLEMENT',
] as const;
export type CommerceIntent = (typeof COMMERCE_INTENTS)[number];

export type EntitlementEngine = 'LEGACY' | 'UNIFIED';

/** Version of the backfill below; bump it when the backfill learns something new so it re-runs. */
export const COMMERCE_BACKFILL_VERSION = 1;

/**
 * Subscription lifecycle (commercial status only; platform suspension is workspace.status and separate).
 * `entitles`: whether subscription-anchored sources grant modules. `access`: the workspace access mode.
 * Open-ended (currentPeriodEnd = null) never lapses by date; only an explicit change ends it.
 */
export const LIFECYCLE: Record<
  string,
  { entitles: boolean; access: 'FULL' | 'READ_ONLY' | 'BLOCKED'; note: string }
> = {
  TRIAL: {
    entitles: true,
    access: 'FULL',
    note: 'Until trialEndsAt, then GRACE_PERIOD. Never becomes paid on its own.',
  },
  ACTIVE: {
    entitles: true,
    access: 'FULL',
    note: 'Paid period running; after currentPeriodEnd it reads PAST_DUE.',
  },
  COMPLIMENTARY: {
    entitles: true,
    access: 'FULL',
    note: 'Granted; open-ended when currentPeriodEnd is null; never extended by a payment of 0.',
  },
  PAST_DUE: { entitles: true, access: 'FULL', note: 'Renewal unpaid; until graceEndsAt.' },
  GRACE_PERIOD: { entitles: true, access: 'FULL', note: 'Until graceEndsAt, then EXPIRED.' },
  PENDING_PAYMENT: {
    entitles: true,
    access: 'READ_ONLY',
    note: 'First payment not received; data kept.',
  },
  EXPIRED: {
    entitles: true,
    access: 'READ_ONLY',
    note: 'Data kept; BLOCKED when billing.expiredAccess = BLOCKED.',
  },
  CANCELLED: { entitles: true, access: 'READ_ONLY', note: 'Cancelled at period end; data kept.' },
  SUSPENDED: {
    entitles: true,
    access: 'BLOCKED',
    note: 'Commercial suspension by the platform; billing stays reachable.',
  },
};

// ------------------------------------------------------------------------------------------------ Wallet

export type WalletBucket = 'PROMO' | 'PREPAID' | 'CASH';

/** What money is spent on. Bucket eligibility is decided per category. */
export const SPEND_CATEGORIES = [
  'NOTIFICATION_USAGE',
  'AI_USAGE',
  'SUBSCRIPTION',
  'MODULE',
  'ALLOWANCE',
  'AI_PACK',
] as const;
export type SpendCategory = (typeof SPEND_CATEGORIES)[number];

export interface BucketPolicy {
  /** How money enters the bucket. */
  fundedBy: string;
  /** Categories this bucket may pay for. */
  eligible: readonly SpendCategory[];
  /** Whether a balance can ever be paid back out as money. */
  refundableToCustomer: boolean;
  expires: boolean;
}

/**
 * PROMO and PREPAID credit was granted or bought for usage (today: notifications), so it stays usage-only; it
 * never becomes cash and never pays for subscriptions. Only CASH (verified recharges) pays for everything.
 */
export const BUCKET_POLICY: Record<WalletBucket, BucketPolicy> = {
  PROMO: {
    fundedBy: 'Coupons and platform promotions',
    eligible: ['NOTIFICATION_USAGE'],
    refundableToCustomer: false,
    expires: false,
  },
  PREPAID: {
    fundedBy: 'Purchased usage credit',
    eligible: ['NOTIFICATION_USAGE'],
    refundableToCustomer: false,
    expires: false,
  },
  CASH: {
    fundedBy: 'Verified wallet recharges',
    eligible: ['NOTIFICATION_USAGE', 'SUBSCRIPTION', 'MODULE', 'ALLOWANCE', 'AI_PACK'],
    refundableToCustomer: true,
    expires: false,
  },
};

/** Default spend priority; only eligible buckets take part. */
export const SPEND_PRIORITY: WalletBucket[] = ['PROMO', 'PREPAID', 'CASH'];

// ------------------------------------------------------------------------------------------------ AI

/**
 * What each AI credit bucket really is (USD nanos, ledger `ai_credit_entries`). None of them is wallet money:
 * they are never moved into wallets, never refunded as cash, and keep their own ledger (DEC-495).
 */
export const AI_BUCKET_CLASSIFICATION = {
  INCLUDED: {
    kind: 'ALLOWANCE',
    monetary: false,
    expires: 'Monthly (included_period)',
    refundable: false,
  },
  TRIAL: {
    kind: 'EXPIRING_TRIAL_CREDIT',
    monetary: false,
    expires: 'trial_expires_at',
    refundable: false,
  },
  PURCHASED: { kind: 'PREPAID_USAGE_CREDIT', monetary: true, expires: 'Never', refundable: false },
  POSTPAID: {
    kind: 'OUTSTANDING_LIABILITY',
    monetary: true,
    expires: 'Invoiced monthly',
    refundable: false,
  },
} as const;
