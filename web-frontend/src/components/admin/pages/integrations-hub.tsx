'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ActionDialog, Check, Choice, Drawer, Field, LoadState, PageHeader, Panel, PlainTable, Tabs, adminGet, adminSend, useAdmin, type Row } from '@/components/admin/kit';
import { useAdminAccess } from '@/components/admin/AdminShell';
import { BrandMark, StatusLamp, when } from '@/components/integrations/kit';
import { Button } from '@/components/ui/Button';
import { apiDownloadBlob } from '@/lib/api/client';
import type { Health, ProviderKey } from '@/lib/api/integrations.api';
import { LIMITS, LIMIT_KEYS, parseLimits, type AssistantLimits, type LimitKey } from '@/lib/integrations/assistant-settings';
import { cn } from '@/lib/utils';

interface Provider {
  key: ProviderKey;
  name: string;
  scope: 'PERSONAL' | 'WORKSPACE';
  summary: string;
  policy: {
    isEnabled: boolean;
    allowWorkspaceConnections: boolean;
    fallbackPolicy: string;
    requireOwnCredentials: boolean;
    maxConnectionsPerWorkspace: number;
    monthlyCallLimit: number | null;
    unitCostMicros: number;
    costCurrency: string;
    allowedPlanCodes: string[];
    requiredModule: string | null;
    config: Record<string, any>;
    updatedAt: string;
  };
  setup: { configured: boolean; redirectUri: string; source?: 'PLATFORM' | 'ENVIRONMENT' | 'NONE' } | null;
}
interface Policies {
  plans: Array<{ code: string; name: string }>;
  modules: Array<{ key: string; name: string }>;
  providers: Provider[];
}
interface Overview {
  days: number;
  providers: Array<{ key: ProviderKey; name: string; enabled: boolean; connections: number; active: number; health: Partial<Record<Health, number>>; calls: number; errors: number; costMicros: number; currency: string }>;
  daily: Array<{ day: string; calls: number; errors: number }>;
  jobs: Record<string, number>;
  messages: Array<{ channel: string; status: string; count: number }>;
  toolCalls: Array<{ direction: string; status: string; count: number }>;
  recentErrors: Array<{ id: string; providerKey: string; workspaceId: string | null; summary: string; createdAt: string }>;
}

const money = (micros: number, currency: string) => new Intl.NumberFormat(undefined, { style: 'currency', currency, maximumFractionDigits: 2 }).format(micros / 1_000_000);
const num = (n: number) => n.toLocaleString();

function UsageChart({ daily: raw, days }: { daily: Overview['daily']; days: number }) {
  if (!raw.length) return <p className="py-10 text-center text-sm text-muted-foreground">No API calls in this period.</p>;
  // Every day of the period, so quiet days read as zero instead of being skipped
  const byDay = new Map(raw.map((d) => [d.day, d]));
  const daily = Array.from({ length: days }, (_, i) => {
    const day = new Date(Date.now() - (days - 1 - i) * 86_400_000).toISOString().slice(0, 10);
    return byDay.get(day) || { day, calls: 0, errors: 0 };
  });
  const max = Math.max(1, ...daily.map((d) => d.calls));
  const w = 720;
  const h = 160;
  const step = w / Math.max(1, daily.length - 1);
  const y = (v: number) => h - 8 - (v / max) * (h - 24);
  const line = daily.map((d, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)},${y(d.calls).toFixed(1)}`).join(' ');
  const errLine = daily.map((d, i) => `${i === 0 ? 'M' : 'L'}${(i * step).toFixed(1)},${y(d.errors).toFixed(1)}`).join(' ');
  return (
    <figure>
      <svg viewBox={`0 0 ${w} ${h}`} className="h-40 w-full" role="img" aria-label="API calls and errors per day">
        {[0.25, 0.5, 0.75, 1].map((f) => (
          <line key={f} x1="0" x2={w} y1={y(max * f)} y2={y(max * f)} stroke="currentColor" className="text-border" strokeWidth="1" />
        ))}
        <path d={`${line} L${w},${h} L0,${h} Z`} fill="var(--primary)" opacity="0.08" />
        <path d={line} fill="none" stroke="var(--primary)" strokeWidth="2" strokeLinejoin="round" />
        <path d={errLine} fill="none" stroke="var(--destructive)" strokeWidth="1.5" strokeDasharray="4 3" />
      </svg>
      <figcaption className="mt-2 flex justify-between font-mono text-[11px] text-muted-foreground">
        <span>{daily[0].day}</span>
        <span className="flex gap-4">
          <span>Calls, peak {num(max)}</span>
          <span className="text-destructive">Errors</span>
        </span>
        <span>{daily[daily.length - 1].day}</span>
      </figcaption>
    </figure>
  );
}

function PolicyDrawer({ provider, data, onClose, onSaved }: { provider: Provider; data: Policies; onClose: () => void; onSaved: () => void }) {
  const p = provider.policy;
  const [f, setF] = useState({
    isEnabled: p.isEnabled,
    allowWorkspaceConnections: p.allowWorkspaceConnections,
    fallbackPolicy: p.fallbackPolicy,
    requireOwnCredentials: p.requireOwnCredentials,
    maxConnectionsPerWorkspace: String(p.maxConnectionsPerWorkspace),
    monthlyCallLimit: p.monthlyCallLimit === null ? '' : String(p.monthlyCallLimit),
    unitCost: String(p.unitCostMicros / 1_000_000),
    costCurrency: p.costCurrency,
    allowedPlanCodes: p.allowedPlanCodes,
    requiredModule: p.requiredModule || '',
    redirectUri: String(p.config.redirectUri || ''),
  });
  const [confirm, setConfirm] = useState(false);
  const set = (k: string) => (v: any) => setF((x) => ({ ...x, [k]: v }));
  const messaging = provider.key === 'SMTP' || provider.key === 'WHATSAPP_CLOUD';
  return (
    <Drawer title={provider.name} subtitle={<span>Platform policy</span>} onClose={onClose}>
      <div className="flex items-start gap-3">
        <BrandMark provider={provider.key} size={40} />
        <p className="text-sm text-muted-foreground">{provider.summary}</p>
      </div>
      {provider.setup && (
        <div className={cn('rounded-lg border px-3 py-2 text-sm', provider.setup.configured ? 'border-border text-muted-foreground' : 'border-warning/30 bg-warning/5 text-foreground')}>
          {provider.setup.configured ? 'Uses the separate Google Calendar OAuth client set on the Policies tab.' : 'The Google Calendar OAuth client is not set up yet. Add it at the top of the Policies tab.'} Its redirect URI:
          <code className="mt-1 block break-all font-mono text-xs text-foreground">{f.redirectUri || provider.setup.redirectUri}</code>
        </div>
      )}
      <Panel title="Availability">
        <div className="space-y-3">
          <Check name="Enabled on the platform" checked={f.isEnabled} onChange={set('isEnabled')} hint="Off: hidden behind an explanation everywhere and never used for sending" />
          {provider.scope === 'WORKSPACE' && <Check name="Workspaces may connect their own" checked={f.allowWorkspaceConnections} onChange={set('allowWorkspaceConnections')} />}
          <Choice name="Required module" value={f.requiredModule} onChange={set('requiredModule')} options={[['', 'None'], ...data.modules.map((m) => [m.key, m.name] as [string, string])]} hint="The workspace's plan must include it and the workspace must have it switched on" />
          <div>
            <div className="mb-1 text-sm font-medium">Plans</div>
            <div className="flex flex-wrap gap-1.5">
              {data.plans.map((pl) => {
                const on = f.allowedPlanCodes.includes(pl.code);
                return (
                  <button key={pl.code} type="button" aria-pressed={on} onClick={() => set('allowedPlanCodes')(on ? f.allowedPlanCodes.filter((c) => c !== pl.code) : [...f.allowedPlanCodes, pl.code])} className={cn('h-7 rounded-md border px-2.5 text-xs', on ? 'border-primary bg-primary/10' : 'border-border text-muted-foreground hover:bg-surface-hover')}>
                    {pl.name}
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{f.allowedPlanCodes.length ? 'Only the selected plans' : 'None selected: every plan'}</p>
          </div>
        </div>
      </Panel>
      {messaging && (
        <Panel title="Fallback and credentials">
          <div className="space-y-3">
            <Choice
              name="When a workspace sender fails"
              value={f.fallbackPolicy}
              onChange={set('fallbackPolicy')}
              options={[
                ['WORKSPACE_CHOICE', 'Workspace decides'],
                ['ALWAYS_FALLBACK', 'Always use the platform sender'],
                ['NEVER_FALLBACK', 'Never use the platform sender'],
              ]}
            />
            <Check name="Require workspaces to use their own credentials" checked={f.requireOwnCredentials} onChange={set('requireOwnCredentials')} hint="Workspaces without their own sender then send nothing on this channel" />
          </div>
        </Panel>
      )}
      <Panel title="Limits and cost">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field name={provider.key === 'MCP_SERVER' ? 'Active tokens per workspace' : 'Connections per workspace'} type="number" value={f.maxConnectionsPerWorkspace} onChange={set('maxConnectionsPerWorkspace')} />
          <Field name="Monthly calls per workspace" type="number" value={f.monthlyCallLimit} onChange={set('monthlyCallLimit')} placeholder="Unlimited" />
          <Field name="Cost per call" type="number" value={f.unitCost} onChange={set('unitCost')} hint="What one API call costs the platform, for reporting" />
          <Field name="Currency" value={f.costCurrency} onChange={(v) => set('costCurrency')(v.toUpperCase())} />
        </div>
      </Panel>
      {provider.key === 'GOOGLE_CALENDAR' && (
        <Panel title="OAuth redirect">
          <Field name="Redirect URI override" value={f.redirectUri} onChange={set('redirectUri')} placeholder={provider.setup?.redirectUri} hint="Leave empty to use the API's public URL" />
        </Panel>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button onClick={() => setConfirm(true)}>Save policy</Button>
      </div>
      {confirm && (
        <ActionDialog
          title={`Change the ${provider.name} policy`}
          description="Takes effect for every workspace within seconds."
          confirm="Save"
          onClose={() => setConfirm(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `/integrations-hub/policies/${provider.key}`, {
              isEnabled: f.isEnabled,
              allowWorkspaceConnections: f.allowWorkspaceConnections,
              fallbackPolicy: f.fallbackPolicy,
              requireOwnCredentials: messaging ? f.requireOwnCredentials : undefined,
              maxConnectionsPerWorkspace: Number(f.maxConnectionsPerWorkspace) || 1,
              monthlyCallLimit: f.monthlyCallLimit.trim() ? Number(f.monthlyCallLimit) : null,
              unitCostMicros: Math.round((Number(f.unitCost) || 0) * 1_000_000),
              costCurrency: f.costCurrency,
              allowedPlanCodes: f.allowedPlanCodes,
              requiredModule: f.requiredModule || null,
              config: provider.key === 'GOOGLE_CALENDAR' ? { redirectUri: f.redirectUri } : undefined,
              reason,
            });
            onSaved();
            onClose();
          }}
        />
      )}
    </Drawer>
  );
}

interface ManagedClient {
  key: string;
  isEnabled: boolean;
  isConfigured: boolean;
  status: string;
  config: { clientId?: string; redirectUri?: string };
  credentialHints: Record<string, string>;
  lastTestedAt: string | null;
  lastTestStatus: string | null;
  lastError: string | null;
  updatedAt: string;
}

/**
 * The Google Calendar OAuth client, kept apart from Google sign-in: its own client ID, secret and redirect URI.
 * Stored through the platform credential store: the secret is encrypted, never returned, masked to its last
 * characters, every change is audited and needs a recent sign-in.
 */
function CalendarClientPanel({ defaultRedirect, source, canManage, onSaved }: { defaultRedirect: string; source?: string; canManage: boolean; onSaved: () => void }) {
  const KEY = 'GOOGLE_CALENDAR_OAUTH';
  const { data, error, loading, reload } = useAdmin<ManagedClient>(`/integrations/managed/${KEY}`);
  const [clientId, setClientId] = useState('');
  const [secret, setSecret] = useState('');
  const [redirect, setRedirect] = useState('');
  const [enabled, setEnabled] = useState(true);
  const [confirm, setConfirm] = useState(false);
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!data) return;
    setClientId(data.config.clientId || '');
    setRedirect(data.config.redirectUri || '');
    setEnabled(data.isEnabled || !data.isConfigured);
  }, [data]);

  const redirectShown = redirect.trim() || defaultRedirect;
  const changedClient = Boolean(data && (clientId.trim() !== (data.config.clientId || '') || secret));
  const savedSecret = data?.credentialHints?.clientSecret;
  const copy = (v: string) => void navigator.clipboard.writeText(v).catch(() => undefined);

  return (
    <Panel
      title="Google Calendar OAuth client"
      hint="Separate from Google sign-in. Users who connect their calendar see this client's consent screen."
      actions={
        <span className={cn('text-xs', data?.isEnabled && data.isConfigured ? 'text-success' : 'text-muted-foreground')}>
          {data?.isEnabled && data.isConfigured ? 'In use' : source === 'ENVIRONMENT' ? 'Using environment variables' : 'Not set up'}
        </span>
      }
    >
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        <div className="space-y-4">
          <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground">
            <li>In Google Cloud, enable the Google Calendar API for your project.</li>
            <li>Under APIs &amp; Services &gt; Credentials, create an OAuth client ID of type Web application, separate from the sign-in client.</li>
            <li>Add the redirect URI below to that client, and the scope calendar.app.created to its consent screen.</li>
            <li>Paste the client ID and secret here, save, then test.</li>
          </ol>
          <div>
            <div className="mb-1 text-sm font-medium">Authorized redirect URI</div>
            <div className="flex items-center gap-2">
              <code className="min-w-0 flex-1 truncate rounded-lg border border-border bg-background px-3 py-2 font-mono text-xs">{redirectShown}</code>
              <Button size="sm" variant="ghost" onClick={() => copy(redirectShown)}>Copy</Button>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field name="Client ID" value={clientId} onChange={setClientId} placeholder="…apps.googleusercontent.com" disabled={!canManage} />
            <Field
              name={savedSecret ? 'Replace client secret' : 'Client secret'}
              type="password"
              value={secret}
              onChange={setSecret}
              disabled={!canManage}
              hint={savedSecret ? `Saved ${savedSecret}. Leave empty to keep it.` : 'Stored encrypted. It is never shown again.'}
            />
          </div>
          <Field name="Redirect URI override" value={redirect} onChange={setRedirect} placeholder={defaultRedirect} disabled={!canManage} hint="Leave empty to use the API's public address" />
          <Check name="Use this client for Google Calendar" checked={enabled} onChange={setEnabled} disabled={!canManage} hint="Off: the GOOGLE_CALENDAR_CLIENT_ID and GOOGLE_CALENDAR_CLIENT_SECRET variables are used if set, otherwise Google Calendar cannot be connected" />
          {changedClient && data?.isConfigured && (
            <p className="rounded-lg border border-warning/30 bg-warning/5 px-3 py-2 text-sm">
              Changing the client signs out every connected calendar. People will be asked to reconnect Google Calendar.
            </p>
          )}
          {data?.lastTestedAt && !result && (
            <p className={cn('text-xs', data.lastTestStatus === 'SUCCESS' ? 'text-muted-foreground' : 'text-destructive')}>
              Last test {when(data.lastTestedAt).toLowerCase()}: {data.lastTestStatus === 'SUCCESS' ? 'passed' : data.lastError || 'failed'}
            </p>
          )}
          {result && <p className={cn('text-sm', result.ok ? 'text-success' : 'text-destructive')}>{result.text}</p>}
          {canManage && (
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="outline"
                loading={testing}
                disabled={!data?.isConfigured}
                onClick={async () => {
                  setTesting(true);
                  setResult(null);
                  try {
                    const r = await adminSend<{ ok: boolean; message: string }>('POST', `/integrations/managed/${KEY}/test`);
                    setResult({ ok: r.ok, text: r.message });
                    await reload();
                  } catch (e) {
                    setResult({ ok: false, text: (e as Error).message });
                  } finally {
                    setTesting(false);
                  }
                }}
              >
                Test with Google
              </Button>
              <Button onClick={() => setConfirm(true)} disabled={!clientId.trim()}>
                Save client
              </Button>
            </div>
          )}
        </div>
      </LoadState>
      {confirm && (
        <ActionDialog
          title="Save the Google Calendar OAuth client"
          description="The secret is encrypted before it is stored. This change is written to the audit log."
          confirm="Save"
          onClose={() => setConfirm(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `/integrations/managed/${KEY}`, {
              isEnabled: enabled,
              config: { clientId: clientId.trim(), redirectUri: redirect.trim() },
              ...(secret ? { credentials: { clientSecret: secret.trim() } } : {}),
              reason,
            });
            setSecret('');
            setResult(null);
            await reload();
            onSaved();
          }}
        />
      )}
    </Panel>
  );
}

function ConnectionsTab({ canManage }: { canManage: boolean }) {
  const [provider, setProvider] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: Row[]; total: number; pageSize: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pause, setPause] = useState<Row | null>(null);
  const load = useCallback(async () => {
    const q = new URLSearchParams({ page: String(page), ...(provider ? { providerKey: provider } : {}), ...(search.trim() ? { search: search.trim() } : {}) });
    try {
      setData(await adminGet(`/integrations-hub/connections?${q}`));
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, [page, provider, search]);
  useEffect(() => {
    const t = setTimeout(() => void load(), 250);
    return () => clearTimeout(t);
  }, [load]);
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1;
  return (
    <Panel>
      <div className="mb-4 grid gap-3 sm:grid-cols-[220px_1fr]">
        <Choice name="Integration" value={provider} onChange={(v) => { setPage(1); setProvider(v); }} options={[['', 'All'], ['GOOGLE_CALENDAR', 'Google Calendar'], ['WHATSAPP_CLOUD', 'WhatsApp Business'], ['SMTP', 'SMTP email'], ['MCP_CLIENT', 'MCP servers']]} />
        <Field name="Search" value={search} onChange={(v) => { setPage(1); setSearch(v); }} placeholder="Workspace, account or name" />
      </div>
      <LoadState error={error} loading={!data} has={Boolean(data)} onRetry={() => void load()}>
        <PlainTable
          empty="No connections."
          rows={data?.items || []}
          columns={[
            { key: 'name', name: 'Connection', render: (r) => <span className="flex items-center gap-2"><BrandMark provider={r.providerKey} size={24} />{r.name}</span> },
            { key: 'workspaceName', name: 'Workspace', render: (r) => r.workspaceName || (r.scope === 'PERSONAL' ? `Personal · ${r.ownerName || 'member'}` : '—') },
            { key: 'externalAccount', name: 'Account', render: (r) => r.externalAccount || '—' },
            { key: 'health', name: 'Health', render: (r) => <StatusLamp health={r.health} /> },
            { key: 'lastSuccessAt', name: 'Last success', render: (r) => when(r.lastSuccessAt) },
            { key: 'lastError', name: 'Last error', render: (r) => (r.lastError ? <span className="line-clamp-2 text-xs text-destructive">{r.lastError}</span> : '—') },
            {
              key: 'act',
              name: '',
              render: (r) => (canManage && r.isEnabled ? <Button size="sm" variant="ghost" onClick={() => setPause(r)}>Pause</Button> : null),
            },
          ]}
        />
      </LoadState>
      {pages > 1 && (
        <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
          <span>
            Page {page} of {pages}
          </span>
          <div className="flex gap-2">
            <Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
            <Button size="sm" variant="outline" disabled={page >= pages} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        </div>
      )}
      {pause && (
        <ActionDialog
          title={`Pause ${pause.name}`}
          description="The workspace sees the reason and can resume it later. Messages fall back to the platform where its policy allows."
          confirm="Pause connection"
          danger
          onClose={() => setPause(null)}
          onConfirm={async (reason) => {
            await adminSend('POST', `/integrations-hub/connections/${pause.id}/pause`, { reason });
            await load();
          }}
        />
      )}
    </Panel>
  );
}

function JobsTab({ canRetry }: { canRetry: boolean }) {
  const { data, error, loading, reload } = useAdmin<Row[]>('/integrations-hub/jobs');
  return (
    <Panel title="Queue" hint="Waiting, running, retrying and failed integration jobs. Finished jobs are not listed.">
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        <PlainTable
          empty="The queue is empty."
          rows={data || []}
          columns={[
            { key: 'kind', name: 'Job', render: (r) => <span className="font-mono text-xs">{r.kind}</span> },
            { key: 'status', name: 'Status', render: (r) => r.status.charAt(0) + r.status.slice(1).toLowerCase() },
            { key: 'attempts', name: 'Attempts', right: true, render: (r) => `${r.attempts} / ${r.maxAttempts}` },
            { key: 'lastError', name: 'Last error', render: (r) => <span className="line-clamp-2 text-xs text-muted-foreground">{r.lastError || '—'}</span> },
            { key: 'runAfter', name: 'Next run', render: (r) => (r.status === 'DEAD' ? '—' : new Date(r.runAfter).toLocaleString()) },
            {
              key: 'act',
              name: '',
              render: (r) =>
                canRetry && (r.status === 'DEAD' || r.status === 'FAILED') ? (
                  <Button size="sm" variant="ghost" onClick={async () => { await adminSend('POST', `/integrations-hub/jobs/${r.id}/retry`); await reload(); }}>
                    Retry
                  </Button>
                ) : null,
            },
          ]}
        />
      </LoadState>
    </Panel>
  );
}

function MediaCell({ mediaId, messageType }: { mediaId: string; messageType?: string | null }) {
  const [src, setSrc] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const load = async () => {
    setBusy(true);
    try {
      const { blob } = await apiDownloadBlob(`/platform/integrations-hub/whatsapp-inbound/media/${mediaId}`);
      setSrc(URL.createObjectURL(blob));
    } finally {
      setBusy(false);
    }
  };
  if (src && messageType === 'audio') return <audio controls autoPlay className="h-8 max-w-[220px]" src={src} />;
  if (src) return <a className="text-xs text-primary underline" href={src} download={`whatsapp-${mediaId}`}>Download</a>;
  return (
    <Button size="sm" variant="ghost" disabled={busy} onClick={() => void load()}>
      {busy ? 'Loading…' : messageType === 'audio' ? 'Play audio' : `Load ${messageType || 'media'}`}
    </Button>
  );
}

function WhatsAppWebhookTab() {
  const { data, error, loading, reload } = useAdmin<{
    webhookUrl: string;
    verifyTokenConfigured: boolean;
    signingSecretConfigured: boolean;
    total: number;
    last24h: number;
    events: Row[];
  }>('/integrations-hub/whatsapp-inbound');
  return (
    <Panel title="Platform WhatsApp webhook" hint="Register this URL with IntellixAPI / Meta. Messages and delivery receipts sent to the platform number appear below (newest first). What people with an account wrote is hidden.">
      <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
        {data && (
          <div className="space-y-4">
            <div>
              <div className="mb-1 text-xs font-medium text-muted-foreground">Callback URL</div>
              <div className="flex items-center gap-2">
                <code className="block flex-1 overflow-x-auto rounded-lg border border-border bg-surface px-3 py-2 text-xs">{data.webhookUrl}</code>
                <Button size="sm" variant="ghost" onClick={() => void navigator.clipboard?.writeText(data.webhookUrl)}>Copy</Button>
                <Button size="sm" variant="ghost" onClick={() => void reload()}>Refresh</Button>
              </div>
            </div>
            <ul className="flex flex-wrap gap-x-6 gap-y-1 text-sm">
              <li>Verify token: <b>{data.verifyTokenConfigured ? 'set' : 'not set'}</b></li>
              <li>Signing secret: <b>{data.signingSecretConfigured ? 'set' : 'not set (events are refused)'}</b></li>
              <li>Events: <b>{data.total}</b> total, <b>{data.last24h}</b> in the last 24 hours</li>
            </ul>
            <PlainTable
              empty="No events received yet."
              rows={data.events}
              columns={[
                { key: 'createdAt', name: 'Received', render: (r) => new Date(r.createdAt).toLocaleString() },
                { key: 'kind', name: 'Kind', render: (r) => (r.kind === 'STATUS' ? `Receipt: ${r.status}` : `Message (${r.messageType || '?'})`) },
                { key: 'from', name: 'Phone', render: (r) => <span className="font-mono text-xs">{r.from || '—'}</span> },
                {
                  key: 'text',
                  name: 'Text / Media',
                  render: (r) => (
                    <div className="space-y-1">
                      {r.text && <span className="line-clamp-2 block text-xs">{r.text}</span>}
                      {r.mediaId && <MediaCell mediaId={r.mediaId} messageType={r.messageType} />}
                      {!r.text && !r.mediaId && <span className="text-xs text-muted-foreground">{r.redacted ? 'Hidden' : '—'}</span>}
                    </div>
                  ),
                },
                { key: 'processStatus', name: 'State', render: (r) => r.processStatus },
              ]}
            />
          </div>
        )}
      </LoadState>
    </Panel>
  );
}

interface AssistantOverview {
  state: 'DISABLED' | 'PAUSED' | 'HEALTHY' | 'DEGRADED';
  warnings: string[];
  switches: Record<'enabled' | 'drafting' | 'platformText' | 'workspaceText' | 'platformVoice' | 'workspaceVoice' | 'interactive', boolean>;
  workspacesEnabled: number;
  limits: AssistantLimits;
  inbound: { outcomes: Array<{ status: string; code: string | null; count: number }> };
  queue: { waiting: number; oldestSeconds: number | null; retrying: number };
  secondsToAnswer: { p50: number | null; p95: number | null };
  drafts: { created: number; byState: Array<{ type: string; state: string; count: number }> };
  replies: { sent: number; perCreatedItem: number | null; byStatus: Array<{ channel: string; status: string; reason: string | null; count: number }> };
  retention: { mode: 'REPORT' | 'APPLY'; at: string; eventsCleared: number; draftsCleared: number } | null;
}

const ASSISTANT_WARNINGS: Record<string, string> = {
  PAUSED: 'Paused. Messages are stored but not handled, and older than one hour they are dropped.',
  QUEUE_LAG: 'The oldest message has waited more than five minutes. Check the AI provider.',
  ABANDONED_WORK: 'A server stopped in the middle of a message. It is picked up again within a minute.',
  UNSETTLED_CREATIONS: 'A confirmed draft has no result after ten minutes. It is settled automatically by looking the item up.',
  FAILED_MESSAGES: 'Some messages failed after four attempts. See the outcomes below.',
  UNCLEAR_SENDS: 'The provider did not say whether some replies were sent. Compare with the provider; do not send them again.',
  UNSIGNED_WEBHOOKS: 'The old webhook address is still receiving messages. They are never acted on.',
  TEMPLATES: 'A template was sent or is allowed. The assistant must never send one.',
};
const ASSISTANT_SWITCHES: Array<[keyof AssistantOverview['switches'], string]> = [
  ['enabled', 'Assistant'],
  ['drafting', 'Creating tasks and ideas'],
  ['platformText', 'Text on the platform number'],
  ['platformVoice', 'Voice on the platform number'],
  ['workspaceText', 'Text on workspace numbers'],
  ['workspaceVoice', 'Voice on workspace numbers'],
  ['interactive', 'Buttons and lists'],
];

/** Health of the WhatsApp assistant, and the stop that needs no restart. Counts only, never what people wrote. */
function WhatsAppAssistantTab({ canManage }: { canManage: boolean }) {
  const [days, setDays] = useState('7');
  const { data: d, error, loading, reload } = useAdmin<AssistantOverview>(`/integrations-hub/whatsapp-assistant?days=${days}`);
  const [asking, setAsking] = useState(false);
  const [limiting, setLimiting] = useState(false);
  const paused = d?.state === 'PAUSED';
  const seconds = (v: number | null | undefined) => (v === null || v === undefined ? '—' : `${v} s`);
  return (
    <LoadState error={error} loading={loading} has={Boolean(d)} onRetry={reload}>
      {d && (
        <div className="space-y-5">
          <Panel
            title={{ DISABLED: 'Switched off on this server', PAUSED: 'Paused', HEALTHY: 'Running normally', DEGRADED: 'Running, needs attention' }[d.state]}
            hint={`${num(d.workspacesEnabled)} workspace${d.workspacesEnabled === 1 ? ' has' : 's have'} switched the assistant on`}
            actions={
              <div className="flex gap-2">
                <select aria-label="Period" value={days} onChange={(e) => setDays(e.target.value)} className="h-9 rounded-lg border border-border bg-surface px-2 text-sm">
                  <option value="1">Last day</option>
                  <option value="7">Last 7 days</option>
                  <option value="30">Last 30 days</option>
                </select>
                {canManage && (
                  <Button variant={paused ? 'primary' : 'outline'} onClick={() => setAsking(true)}>
                    {paused ? 'Resume' : 'Pause everywhere'}
                  </Button>
                )}
              </div>
            }
          >
            {d.warnings.length > 0 && (
              <ul className="mb-4 space-y-1.5 text-sm">
                {d.warnings.map((w) => (
                  <li key={w} className="rounded-lg border border-warning/25 bg-warning/5 px-3 py-2">{ASSISTANT_WARNINGS[w] || w}</li>
                ))}
              </ul>
            )}
            <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              {ASSISTANT_SWITCHES.map(([k, name]) => (
                <div key={k} className="flex justify-between gap-3"><dt className="text-muted-foreground">{name}</dt><dd>{d.switches[k] ? 'On' : 'Off'}</dd></div>
              ))}
            </dl>
            <p className="mt-3 text-xs text-muted-foreground">These switches are set on the server. Pausing works at once and does not affect login codes or notifications.</p>
          </Panel>

          <Panel
            title="Limits"
            hint="The same for every workspace. Customers do not see them; at a limit they are only told to try again later. Days and months are in UTC."
            actions={canManage ? <Button variant="outline" onClick={() => setLimiting(true)}>Change limits</Button> : undefined}
          >
            <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
              {LIMIT_KEYS.map((k) => (
                <div key={k} className="flex justify-between gap-3"><dt className="text-muted-foreground">{LIMITS[k].label}</dt><dd className="font-mono tabular-nums">{num(d.limits[k])}</dd></div>
              ))}
            </dl>
          </Panel>

          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            {[
              ['Created items', num(d.drafts.created)],
              ['Replies sent', num(d.replies.sent), d.replies.perCreatedItem === null ? undefined : `${d.replies.perCreatedItem} per created item`],
              ['Time to answer', seconds(d.secondsToAnswer.p50), `95% within ${seconds(d.secondsToAnswer.p95)}`],
              ['Waiting now', num(d.queue.waiting), d.queue.oldestSeconds === null ? undefined : `oldest ${seconds(d.queue.oldestSeconds)}`],
            ].map(([k, v, note]) => (
              <div key={k as string} className="rounded-xl border border-border bg-surface px-4 py-3">
                <dt className="text-xs text-muted-foreground">{k}</dt>
                <dd className="mt-1 font-mono text-xl tabular-nums">{v}</dd>
                {note && <dd className="mt-0.5 text-xs text-muted-foreground">{note}</dd>}
              </div>
            ))}
          </dl>

          <div className="grid gap-5 lg:grid-cols-2">
            <Panel title="What happened to messages">
              <PlainTable
                empty="No messages in this period."
                rows={d.inbound.outcomes.map((o, i) => ({ id: String(i), ...o })) as unknown as Row[]}
                columns={[
                  { key: 'code', name: 'Outcome', render: (r) => words(r.code || r.status) },
                  { key: 'status', name: 'State', render: (r) => words(r.status) },
                  { key: 'count', name: 'Messages', right: true, render: (r) => num(r.count) },
                ]}
              />
            </Panel>
            <Panel title="Replies">
              <PlainTable
                empty="No replies in this period."
                rows={d.replies.byStatus.map((s, i) => ({ id: String(i), ...s })) as unknown as Row[]}
                columns={[
                  { key: 'status', name: 'Reply', render: (r) => (r.reason ? `${words(r.status)}: ${words(r.reason)}` : words(r.status)) },
                  { key: 'channel', name: 'Number', render: (r) => (r.channel === 'PLATFORM' ? 'Platform' : 'Workspace') },
                  { key: 'count', name: 'Count', right: true, render: (r) => num(r.count) },
                ]}
              />
            </Panel>
          </div>
          <p className="text-xs text-muted-foreground">
            {!d.retention
              ? 'Old message text has not been checked yet.'
              : d.retention.mode === 'APPLY'
                ? `Old message text was last removed ${when(d.retention.at)}: ${num(d.retention.eventsCleared + d.retention.draftsCleared)} entries.`
                : `Data retention only reports for now: ${num(d.retention.eventsCleared + d.retention.draftsCleared)} old entries would be cleared. Switch data retention to apply to remove them.`}
          </p>
        </div>
      )}
      {limiting && d && <AssistantLimitsDialog current={d.limits} onClose={() => setLimiting(false)} onDone={reload} />}
      {asking && (
        <ActionDialog
          title={paused ? 'Resume the WhatsApp assistant?' : 'Pause the WhatsApp assistant everywhere?'}
          description={paused ? 'Messages from the last hour are handled now. Older ones are dropped.' : 'It stops for every workspace within about ten seconds. Messages are stored; open drafts cannot be confirmed until you resume.'}
          confirm={paused ? 'Resume' : 'Pause everywhere'}
          danger={!paused}
          onClose={() => setAsking(false)}
          onConfirm={async (reason) => {
            await adminSend('PUT', '/integrations-hub/whatsapp-assistant/pause', { paused: !paused, reason });
            await reload();
          }}
        />
      )}
    </LoadState>
  );
}

function AssistantLimitsDialog({ current, onClose, onDone }: { current: AssistantLimits; onClose: () => void; onDone: () => Promise<unknown> | void }) {
  const [text, setText] = useState(() => Object.fromEntries(LIMIT_KEYS.map((k) => [k, String(current[k])])) as Record<LimitKey, string>);
  const limits = parseLimits(text);
  return (
    <ActionDialog
      title="WhatsApp assistant limits"
      description="Applies to every workspace within about ten seconds."
      confirm="Save limits"
      disabled={!limits}
      onClose={onClose}
      onConfirm={async (reason) => {
        await adminSend('PUT', '/integrations-hub/whatsapp-assistant/limits', { ...limits, reason });
        await onDone();
      }}
    >
      {LIMIT_KEYS.map((k) => (
        <Field key={k} name={LIMITS[k].label} type="number" value={text[k]} onChange={(v) => setText((t) => ({ ...t, [k]: v }))} hint={`${num(LIMITS[k].min)} to ${num(LIMITS[k].max)}`} />
      ))}
    </ActionDialog>
  );
}

const OUTCOME_NAMES: Record<string, string> = {
  HANDED_OFF: 'Drafted or answered',
  UNVERIFIED_SOURCE: 'Not authenticated',
  NO_ELIGIBLE_WORKSPACE: 'No workspace with the assistant',
  STALE: 'Too old',
  REPLY_LIMIT: 'Monthly reply limit',
};
const words = (code: string): string => {
  if (OUTCOME_NAMES[code]) return OUTCOME_NAMES[code];
  const t = code.replace(/_/g, ' ').toLowerCase();
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export function IntegrationsHubPage() {
  const { can } = useAdminAccess();
  const [tab, setTab] = useState<'overview' | 'policies' | 'connections' | 'jobs' | 'assistant' | 'whatsapp'>('overview');
  const [days, setDays] = useState('30');
  const overview = useAdmin<Overview>(`/integrations-hub/overview?days=${days}`);
  const policies = useAdmin<Policies>('/integrations-hub/policies');
  const [editing, setEditing] = useState<Provider | null>(null);
  const calendarSetup = policies.data?.providers.find((p) => p.key === 'GOOGLE_CALENDAR')?.setup || null;
  const o = overview.data;
  const totals = o ? o.providers.reduce((s, p) => ({ calls: s.calls + p.calls, errors: s.errors + p.errors, active: s.active + p.active }), { calls: 0, errors: 0, active: 0 }) : null;
  const cost = o ? o.providers.reduce((m, p) => ({ ...m, [p.currency]: (m[p.currency] || 0) + p.costMicros }), {} as Record<string, number>) : {};

  return (
    <div>
      <PageHeader
        title="Integrations Hub"
        hint="Google Calendar, workspace-owned WhatsApp and SMTP, MCP connections and the Intellix.Bot MCP server across every workspace."
        actions={tab === 'overview' ? <select aria-label="Period" value={days} onChange={(e) => setDays(e.target.value)} className="h-9 rounded-lg border border-border bg-surface px-2 text-sm"><option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option></select> : undefined}
      />
      <div className="mb-5">
        <Tabs tabs={[['overview', 'Overview'], ['policies', 'Policies'], ['connections', 'Connections'], ['jobs', 'Queue'], ['assistant', 'WhatsApp assistant'], ['whatsapp', 'WhatsApp webhook']]} value={tab} onChange={setTab} />
      </div>

      {tab === 'overview' && (
        <LoadState error={overview.error} loading={overview.loading} has={Boolean(o)} onRetry={overview.reload}>
          {o && totals && (
            <div className="space-y-5">
              <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                {[
                  ['Active connections', num(totals.active)],
                  ['API calls', num(totals.calls)],
                  ['Errors', num(totals.errors), totals.calls ? `${((totals.errors / totals.calls) * 100).toFixed(1)}% of calls` : undefined],
                  ['Measured cost', Object.entries(cost).map(([c, v]) => money(v, c)).join(' · ') || money(0, 'INR')],
                ].map(([k, v, note]) => (
                  <div key={k as string} className="rounded-xl border border-border bg-surface px-4 py-3">
                    <dt className="text-xs text-muted-foreground">{k}</dt>
                    <dd className="mt-1 font-mono text-xl tabular-nums">{v}</dd>
                    {note && <dd className="mt-0.5 text-xs text-muted-foreground">{note}</dd>}
                  </div>
                ))}
              </dl>
              <Panel title="API calls per day">
                <UsageChart daily={o.daily} days={o.days} />
              </Panel>
              <div className="grid gap-5 lg:grid-cols-[1.4fr_1fr]">
                <Panel title="By integration">
                  <PlainTable
                    empty="No integrations."
                    rows={o.providers as unknown as Row[]}
                    columns={[
                      { key: 'name', name: 'Integration', render: (r) => <span className="flex items-center gap-2"><BrandMark provider={r.key} size={24} />{r.name}{!r.enabled && <span className="text-xs text-muted-foreground">off</span>}</span> },
                      { key: 'active', name: 'Active', right: true, render: (r) => `${r.active} / ${r.connections}` },
                      { key: 'health', name: 'Failing', right: true, render: (r) => (r.health.FAILING || 0) + (r.health.NEEDS_ATTENTION || 0) },
                      { key: 'calls', name: 'Calls', right: true, render: (r) => num(r.calls) },
                      { key: 'errors', name: 'Errors', right: true, render: (r) => num(r.errors) },
                      { key: 'cost', name: 'Cost', right: true, render: (r) => money(r.costMicros, r.currency) },
                    ]}
                  />
                </Panel>
                <Panel title="Recent errors">
                  {o.recentErrors.length === 0 ? (
                    <p className="py-6 text-center text-sm text-muted-foreground">No recent errors.</p>
                  ) : (
                    <ul className="space-y-3">
                      {o.recentErrors.map((e) => (
                        <li key={e.id} className="flex gap-3 text-sm">
                          <BrandMark provider={e.providerKey as ProviderKey} size={24} />
                          <div className="min-w-0">
                            <p className="break-words text-foreground">{e.summary}</p>
                            <p className="text-xs text-muted-foreground">{when(e.createdAt)}</p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </Panel>
              </div>
              <div className="grid gap-5 sm:grid-cols-3">
                <Panel title="Queue">
                  <dl className="space-y-1 text-sm">
                    {['PENDING', 'PROCESSING', 'FAILED', 'DEAD'].map((s) => (
                      <div key={s} className="flex justify-between"><dt className="text-muted-foreground">{s === 'DEAD' ? 'Gave up' : s.charAt(0) + s.slice(1).toLowerCase()}</dt><dd className="font-mono tabular-nums">{o.jobs[s] || 0}</dd></div>
                    ))}
                  </dl>
                </Panel>
                <Panel title="Workspace messages">
                  <dl className="space-y-1 text-sm">
                    {['EMAIL', 'WHATSAPP'].map((ch) => {
                      const rows = o.messages.filter((m) => m.channel === ch);
                      const failed = rows.filter((m) => m.status === 'FAILED').reduce((s, m) => s + m.count, 0);
                      return <div key={ch} className="flex justify-between"><dt className="text-muted-foreground">{ch === 'EMAIL' ? 'Email' : 'WhatsApp'}</dt><dd className="font-mono tabular-nums">{num(rows.reduce((s, m) => s + m.count, 0))} <span className="text-muted-foreground">({failed} failed)</span></dd></div>;
                    })}
                  </dl>
                </Panel>
                <Panel title="MCP tool calls">
                  <dl className="space-y-1 text-sm">
                    {['OUTBOUND', 'INBOUND'].map((d) => {
                      const rows = o.toolCalls.filter((m) => m.direction === d);
                      const blocked = rows.filter((m) => m.status === 'BLOCKED').reduce((s, m) => s + m.count, 0);
                      return <div key={d} className="flex justify-between"><dt className="text-muted-foreground">{d === 'OUTBOUND' ? 'To connected servers' : 'Into Intellix.Bot'}</dt><dd className="font-mono tabular-nums">{num(rows.reduce((s, m) => s + m.count, 0))} <span className="text-muted-foreground">({blocked} blocked)</span></dd></div>;
                    })}
                  </dl>
                </Panel>
              </div>
            </div>
          )}
        </LoadState>
      )}

      {tab === 'assistant' && <WhatsAppAssistantTab canManage={can('integrations.manage')} />}

      {tab === 'policies' && (
        <LoadState error={policies.error} loading={policies.loading} has={Boolean(policies.data)} onRetry={policies.reload}>
          {calendarSetup && (
            <div className="mb-5">
              <CalendarClientPanel defaultRedirect={calendarSetup.redirectUri} source={calendarSetup.source} canManage={can('integrations.manage')} onSaved={() => void policies.reload()} />
            </div>
          )}
          <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
            {policies.data?.providers.map((p) => (
              <li key={p.key} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
                <div className="flex min-w-0 items-center gap-3">
                  <BrandMark provider={p.key} size={36} />
                  <div className="min-w-0">
                    <div className="text-sm font-medium">{p.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {p.policy.isEnabled ? 'Enabled' : 'Disabled'}
                      {p.scope === 'WORKSPACE' && !p.policy.allowWorkspaceConnections && ' · workspace connections off'}
                      {p.policy.allowedPlanCodes.length > 0 && ` · ${p.policy.allowedPlanCodes.length} plan${p.policy.allowedPlanCodes.length === 1 ? '' : 's'}`}
                      {p.policy.requiredModule && ` · needs ${p.policy.requiredModule}`}
                      {p.policy.monthlyCallLimit && ` · ${num(p.policy.monthlyCallLimit)} calls a month`}
                      {p.setup && !p.setup.configured && ' · Google Calendar client not set up'}
                    </div>
                  </div>
                </div>
                <Button size="sm" variant="outline" onClick={() => setEditing(p)} disabled={!can('integrations.manage')}>
                  Edit policy
                </Button>
              </li>
            ))}
          </ul>
          {editing && policies.data && <PolicyDrawer provider={editing} data={policies.data} onClose={() => setEditing(null)} onSaved={() => { void policies.reload(); void overview.reload(); }} />}
        </LoadState>
      )}

      {tab === 'connections' && <ConnectionsTab canManage={can('integrations.manage')} />}
      {tab === 'whatsapp' && <WhatsAppWebhookTab />}
      {tab === 'jobs' && <JobsTab canRetry={can('jobs.manage')} />}
    </div>
  );
}
