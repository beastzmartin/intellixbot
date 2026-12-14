import { apiClient } from '@/lib/api/client';

/** Notification Command Center (DEC-353). Every section can be null: the server leaves out what the caller may not see. */

export type SenderMode = 'INTELLIX_OFFICIAL' | 'WORKSPACE_OWN' | 'WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK';
export type ViewId = 'overview' | 'wallet' | 'channels' | 'policies' | 'automation' | 'templates' | 'deliveries' | 'analytics';

export interface Access {
  notifications: boolean;
  notificationsManage: boolean;
  logs: boolean;
  retry: boolean;
  billing: boolean;
  billingManage: boolean;
  integrations: boolean;
  integrationsManage: boolean;
}

export interface RoutePlan {
  channel: 'EMAIL' | 'WHATSAPP';
  mode: SenderMode;
  modeSource: 'EXPLICIT' | 'DERIVED';
  hasWorkspaceConnection: boolean;
  connectionId: string | null;
  connectionStatus: string | null;
  officialPermitted: boolean;
  primary: 'WORKSPACE' | 'OFFICIAL' | 'NONE';
  fallbackPermitted: boolean;
  blockedReason?: string;
}

export interface Rate {
  metric: string;
  amountMinor: number;
  unitSize: number;
  currency: string;
  isActive: boolean;
}

export interface Financial {
  currency: string | null;
  balances: { cashMinor: number; prepaidMinor: number; promoMinor: number; totalMinor: number };
  reservedMinor: number;
  activeHolds: number;
  availableMinor: number;
  notificationSpend: {
    paused: boolean;
    pausedReason: string | null;
    monthlyBudgetMinor: number | null;
    monthlyUsedMinor: number;
    monthlyRemainingMinor: number | null;
  } | null;
  allowances: Array<{ channel: string; metric: string; includedPerMonth: number | null; usedThisMonth: number; remaining: number | null }>;
  rates: Rate[];
  lowBalanceAlert: { enabled: boolean; thresholdMinor: number | null; state: 'OFF' | 'ARMED' | 'TRIGGERED'; lastAlertAt: string | null };
  runway: { days: number | null; basis: string; sampleDays: number };
}

export interface DeliveryHealth {
  windowDays: number;
  generated: number;
  queued: number;
  providerAccepted: number;
  confirmedDelivered: number;
  failed: number;
  suppressed: number;
  unknownOutcome: number;
  retried: number;
  successRate: { value: number; numerator: number; denominator: number } | null;
  externalTraffic: { official: number; workspaceOwned: number };
}

export interface ConnectionView {
  id: string;
  name: string;
  status: string;
  enabled: boolean;
  lastError: string | null;
  lastErrorAt: string | null;
  lastSyncAt: string | null;
}

export type WebhookState = 'VERIFICATION_PENDING' | 'VERIFIED' | 'RECENT_ACTIVITY' | 'NO_RECENT_ACTIVITY' | 'ERROR';

export interface ChannelHealth {
  whatsapp: {
    route: RoutePlan | null;
    official: { enabled: boolean; emergencyStopped: boolean; configured: boolean };
    workspace:
      | (ConnectionView & {
          displayPhone: string | null;
          templates: { approved: number; total: number };
          mappedEvents: number;
          webhook: { state: WebhookState; verifiedAt: string | null; lastEventAt: string | null; lastErrorAt: string | null; note: string | null };
        })
      | null;
  };
  email: { route: RoutePlan | null; official: { enabled: boolean; emergencyStopped: boolean; configured: boolean }; workspace: ConnectionView | null };
  webPush: { enabled: boolean; configured: boolean };
  mobilePush: { enabled: boolean; configured: boolean };
  inApp: { enabled: boolean };
}

export interface ActionItem {
  code: string;
  severity: 'critical' | 'warning' | 'info';
  title: string;
  detail: string;
  view: ViewId;
  query?: Record<string, string>;
}

export interface Overview {
  generatedAt: string;
  access: Access;
  financial: Financial | null;
  delivery: DeliveryHealth | null;
  channels: ChannelHealth | null;
  quotas: Array<{ channel: string; sentThisMonth: number; monthlyLimit: number | null; percent: number | null; warnedAt: string | null; exhaustedAt: string | null }> | null;
  actions: ActionItem[];
}

export interface SenderModes {
  canManage: boolean;
  canAuthorizeCharges: boolean;
  whatsapp: ChannelModes;
  email: ChannelModes;
}
export interface ChannelModes {
  route: RoutePlan | null;
  officialRate: { amountMinor: number; unitSize: number; currency: string } | null;
  options: Array<{ mode: SenderMode; available: boolean; reason: string | null }>;
}

export interface WalletAlert {
  enabled: boolean;
  thresholdMinor: number | null;
  basis: 'TOTAL_BALANCE';
  recipientMode: 'OWNER_ONLY' | 'OWNER_AND_ADMINS' | 'SELECTED';
  recipientUserIds: string[];
  channels: Array<'IN_APP' | 'EMAIL' | 'WHATSAPP'>;
  state: 'OFF' | 'ARMED' | 'TRIGGERED';
  lastAlertAt: string | null;
  lastAlertBalanceMinor: number | null;
  alertCount: number;
  currency: string | null;
  totalBalanceMinor: number;
  updatedAt: string | null;
}

export interface DeliveryRow {
  id: string;
  eventKey: string;
  channel: string;
  status: string;
  recipientMasked: string;
  subject: string | null;
  providerKey: string | null;
  retryCount: number;
  errorCode: string | null;
  errorMessage: string | null;
  billingMode: string | null;
  billingAmountMinor: number | null;
  billingCurrency: string | null;
  isWorkspaceOwnedChannel: boolean;
  actualSender: 'INTELLIX_OFFICIAL' | 'WORKSPACE_OWN' | null;
  correlationId: string | null;
  createdAt: string;
  sentAt: string | null;
}

export interface DeliveryPage {
  total: number;
  page: number;
  pageSize: number;
  items: DeliveryRow[];
}

export interface DeliveryDetail {
  id: string;
  eventKey: string;
  channel: string;
  status: string;
  priority: string;
  recipient: string;
  subject: string | null;
  correlationId: string | null;
  createdAt: string;
  scheduledFor: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  failedAt: string | null;
  providerAccepted: boolean;
  deliveryConfirmed: boolean;
  route: {
    requestedSenderMode: SenderMode | null;
    actualSender: string | null;
    providerKey: string | null;
    fallbackReason: string | null;
    isFailover: boolean;
    failoverFrom: { id: string; channel: string; status: string; errorCode: string | null } | null;
    failoverTo: Array<{ id: string; channel: string; status: string }>;
  };
  template: { id: string | null; version: number | null };
  error: { category: string | null; code: string; message: string | null } | null;
  attempts: Array<{ number: number; status: string; providerKey: string | null; responseCode: string | null; errorCategory: string | null; errorMessage: string | null; durationMs: number | null; at: string }>;
  billing: {
    mode: string | null;
    amountMinor: number | null;
    currency: string | null;
    walletTransactionRef: string | null;
    authorization: { reference: string; status: string; heldMinor: number; committedMinor: number | null; settledAt: string | null } | null;
  } | null;
  actions: { retry: boolean; resolveUnknown: boolean };
}

export interface Analytics {
  windowDays: number;
  from: string;
  to: string;
  series: Array<{ date: string; delivered: number; accepted: number; failed: number; suppressed: number; queued: number; other: number }>;
  bySender: Array<{ channel: string; sender: string; billingMode: string; count: number; costMinor: number | null }>;
  fallbackCount: number;
  errors: Array<{ channel: string; errorCode: string; count: number }>;
  latency: Array<{ channel: string; medianSeconds: number | null; sample: number }>;
  reconciliation: {
    settledHoldsMinor: number;
    settledHolds: number;
    releasedHolds: number;
    deliveryChargesMinor: number;
    differenceMinor: number;
    note: string;
  } | null;
  costVisible: boolean;
}

export interface DeliveryFilters {
  page?: number;
  pageSize?: number;
  channel?: string;
  status?: string;
  actualSender?: string;
  billingMode?: string;
  errorCode?: string;
  eventPrefix?: string;
  correlationId?: string;
  search?: string;
  from?: string;
  to?: string;
}

const ws = (w: string) => `/workspaces/${w}`;
const json = (method: string, body?: unknown): RequestInit => ({ method, body: body === undefined ? undefined : JSON.stringify(body) });

export const commandCenterApi = {
  overview: (w: string) => apiClient<Overview>(`${ws(w)}/notifications/alerts-wallet-overview`),
  senderModes: (w: string) => apiClient<SenderModes>(`${ws(w)}/notifications/sender-modes`),
  setSenderMode: (w: string, body: { channel: 'EMAIL' | 'WHATSAPP'; mode: SenderMode; acknowledgeCharges?: boolean }) =>
    apiClient<SenderModes>(`${ws(w)}/notifications/sender-modes`, json('PUT', body)),
  walletAlert: (w: string) => apiClient<WalletAlert>(`${ws(w)}/billing/wallet/alert`),
  setWalletAlert: (w: string, body: { thresholdMinor?: number | null; recipientMode?: string; recipientUserIds?: string[]; channels?: string[] }) =>
    apiClient<WalletAlert>(`${ws(w)}/billing/wallet/alert`, json('PUT', body)),
  setNotificationSpend: (w: string, body: { paused?: boolean; pausedReason?: string | null; monthlyBudgetMinor?: number | null }) =>
    apiClient<unknown>(`${ws(w)}/billing/notification-spend`, json('PUT', body)),
  deliveries: (w: string, f: DeliveryFilters) => {
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();
    return apiClient<DeliveryPage>(`${ws(w)}/notifications/deliveries${qs ? `?${qs}` : ''}`);
  },
  delivery: (w: string, id: string) => apiClient<DeliveryDetail>(`${ws(w)}/notifications/deliveries/${id}`),
  retry: (w: string, id: string) => apiClient<unknown>(`${ws(w)}/notifications/deliveries/${id}/retry`, json('POST', { reason: 'Retried from the Notification Command Center' })),
  resolve: (w: string, id: string, outcome: 'SENT' | 'NOT_SENT') => apiClient<unknown>(`${ws(w)}/notifications/deliveries/${id}/resolve`, json('POST', { outcome })),
  analytics: (w: string, days: number) => apiClient<Analytics>(`${ws(w)}/notifications/analytics?days=${days}`),
};

/** Integer minor units only; never rounds money through floats for anything but display. */
export function money(minor: number | null | undefined, currency: string | null | undefined = 'INR'): string {
  if (minor === null || minor === undefined) return '—';
  const c = currency || 'INR';
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: c }).format(minor / 100);
  } catch {
    return `${c} ${(minor / 100).toFixed(2)}`;
  }
}

/** Parses a typed amount ("250", "250.5") into minor units without float drift. Returns null when invalid. */
export function toMinor(text: string): number | null {
  const t = text.trim();
  if (!/^\d{1,9}(\.\d{0,2})?$/.test(t)) return null;
  const [whole, frac = ''] = t.split('.');
  return Number(whole) * 100 + Number((frac + '00').slice(0, 2));
}

export const num = (n: number | null | undefined) => (n === null || n === undefined ? '—' : new Intl.NumberFormat().format(n));

export const SENDER_LABEL: Record<SenderMode, string> = {
  INTELLIX_OFFICIAL: 'Intellix.Bot official',
  WORKSPACE_OWN: 'Your own account only',
  WORKSPACE_OWN_WITH_OFFICIAL_FALLBACK: 'Your account, official as fallback',
};
