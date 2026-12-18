/**
 * Workspace AI Usage & Billing (read-only). The server removes provider costs, prices and markups from every
 * answer; the only writes are requests for more credits or a higher limit.
 */
import { apiClient, apiDownloadBlob } from '@/lib/api/client';
import { queryString } from '@/lib/admin/format';

export interface AiBillingLimit {
  id: string;
  name: string;
  metric: string;
  period: string;
  featureRule: string | null;
  enforcement: 'HARD' | 'SOFT';
  limit: number;
  used: number;
  remaining: number;
  percent: number;
  resetsAt: string;
}

export interface AiCredentialGovernance {
  effectiveOwnership: 'PLATFORM' | 'WORKSPACE' | 'DISABLED' | 'UNAVAILABLE';
  platformFallbackAllowed: boolean;
  byokAllowed: boolean;
  requireOwnKey: boolean;
  voiceProcessing: 'CLOUD' | 'DEVICE_ONLY';
  providerPreference: 'AUTO' | 'OPENROUTER' | 'GROQ';
  providers: Array<{
    provider: 'OPENROUTER' | 'GROQ';
    label: string;
    providerEnabled: boolean;
    effectiveOwnership: 'PLATFORM' | 'WORKSPACE' | 'DISABLED' | 'UNAVAILABLE';
    workspaceKeyConfigured: boolean;
    workspaceKeyDisabled: boolean;
  }>;
}

export interface AiBillingOverview {
  rights: { canRequest: boolean; canDownloadInvoices: boolean };
  plan: { code: string; name: string } | null;
  billing: { mode: string; modeLabel: string; unlimited: boolean; monthlyIncludedUsd: number; trialUsd: number; trialExpiresAt: string | null };
  credits: { balanceUsd: number; balanceInr: number | null; includedUsd: number; trialUsd: number; purchasedUsd: number; lowBalanceUsd: number };
  thisMonth: { requests: number; succeeded: number; failed: number; inputTokens: number; outputTokens: number; audioMinutes: number; chargedUsd: number; chargedInr: number | null };
  limits: AiBillingLimit[];
  requestsRemaining: number | null;
  voice: { usedMinutes: number; remainingMinutes: number | null };
  nextResetAt: string | null;
  features: Array<{ key: string; label: string; features: Array<{ key: string; label: string; available: boolean; reason: string | null }> }>;
  pendingRequests: number;
  usdInrRate: number | null;
  credentialGovernance?: AiCredentialGovernance;
}

export interface AiUsageRow {
  key: string;
  label: string;
  requests: number;
  succeeded: number;
  failed: number;
  retried: number;
  promptTokens: number;
  completionTokens: number;
  audioMinutes: number;
  chargedUsd: number;
  chargedInr: number | null;
}

export interface AiBillingRequest {
  id: string;
  kind: 'CREDITS' | 'LIMIT_INCREASE';
  status: string;
  message: string;
  creditsUsd: number | null;
  limit: { id: string; name: string; metric: string; period: string; current: number } | null;
  requestedLimitValue: number | null;
  paymentReference: string | null;
  requestedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  grantedCreditsUsd: number | null;
  createdAt: string;
}

export interface UsageFilter {
  from: string;
  to: string;
  userId?: string;
  feature?: string;
}

const base = (ws: string) => `/workspaces/${ws}/ai/billing`;
const q = (f: object) => queryString(f as Record<string, string | number | undefined>);

export const aiBillingApi = {
  overview: (ws: string) => apiClient<AiBillingOverview>(base(ws)),
  usage: (ws: string, f: UsageFilter) =>
    apiClient<{ totals: AiUsageRow; byFeature: AiUsageRow[]; byMember: AiUsageRow[]; byDay: AiUsageRow[] }>(`${base(ws)}/usage${q(f)}`),
  activity: (ws: string, f: UsageFilter & { page: number }) =>
    apiClient<{ items: any[]; meta: { total: number; page: number; totalPages: number } }>(`${base(ws)}/activity${q({ ...f, limit: 25 })}`),
  credits: (ws: string, f: { from?: string; to?: string; page: number }) =>
    apiClient<{ items: any[]; meta: { total: number; page: number; totalPages: number } }>(`${base(ws)}/credits${q({ ...f, limit: 25 })}`),
  invoices: (ws: string) => apiClient<{ canDownload: boolean; items: any[] }>(`${base(ws)}/invoices`),
  requests: (ws: string) => apiClient<AiBillingRequest[]>(`${base(ws)}/requests`),
  createRequest: (ws: string, body: { kind: 'CREDITS' | 'LIMIT_INCREASE'; message: string; creditsUsd?: number; limitId?: string; requestedLimitValue?: number; paymentReference?: string }) =>
    apiClient<AiBillingRequest>(`${base(ws)}/requests`, { method: 'POST', body: JSON.stringify(body) }),
  cancelRequest: (ws: string, id: string) => apiClient(`${base(ws)}/requests/${id}/cancel`, { method: 'POST' }),
  addons: (ws: string) => apiClient<{ plans: any[]; orders: any[] }>(`/workspaces/${ws}/ai/control/addons`),
  requestAddon: (ws: string, addonPlanId: string, note?: string) =>
    apiClient(`/workspaces/${ws}/ai/control/addons/request`, { method: 'POST', body: JSON.stringify({ addonPlanId, note }) }),
};

/** Saves a protected file (CSV export, invoice PDF) without putting the session token in an address. */
export async function saveProtectedFile(path: string, filename: string) {
  const { blob } = await apiDownloadBlob(path);
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2_000);
}

export const exportPath = (ws: string, dataset: 'requests' | 'members' | 'features' | 'credits', f: UsageFilter) => `${base(ws)}/export${q({ ...f, dataset })}`;
