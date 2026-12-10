'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Database,
  Eye,
  EyeOff,
  HardDrive,
  History,
  KeyRound,
  MapPin,
  Plug,
  RefreshCw,
  ScrollText,
  Settings2,
  ShieldCheck,
  Sparkles,
  Wifi,
  XCircle,
} from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  Drawer,
  Facts,
  LoadState,
  PageHeader,
  Panel,
  PlainTable,
  Stat,
  Status,
  adminGet,
  adminSend,
  useAdmin,
} from '@/components/admin/kit';
import { useAdminAccess } from '@/components/admin/AdminShell';
import { Notice } from '@/components/auth/AuthShell';
import { label, when } from '@/lib/admin/format';
import {
  GOOGLE_MAPS_SERVICE_OPTIONS,
  IntegrationAuditLogEntry,
  ManagedIntegrationProvider,
  ManagedIntegrationsResponse,
  StorageStatus,
  buildWriteOnlyCredentialsPayload,
  deriveR2Endpoint,
  formatAllowedTypesText,
  parseAllowedTypesText,
} from '@/lib/admin/integrations';
import { cn } from '@/lib/utils';

type IntegrationTab = 'overview' | 'storage' | 'maps' | 'logs' | 'history';

const TAB_ITEMS: Array<{ id: IntegrationTab; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'storage', label: 'Storage Providers' },
  { id: 'maps', label: 'Maps & Location' },
  { id: 'logs', label: 'Integration Logs' },
  { id: 'history', label: 'Configuration History' },
];

function ProviderStatusBadge({ status }: { status: string }) {
  if (status === 'CONNECTED') {
    return (
      <Badge variant="success" className="gap-1">
        <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
        Connected
      </Badge>
    );
  }
  if (status === 'CONFIGURED') {
    return (
      <Badge variant="default" className="gap-1">
        <Settings2 className="h-3 w-3" aria-hidden="true" />
        Configured
      </Badge>
    );
  }
  if (status === 'FAILED') {
    return (
      <Badge variant="destructive" className="gap-1">
        <XCircle className="h-3 w-3" aria-hidden="true" />
        Failed
      </Badge>
    );
  }
  return <Badge variant="secondary">Disabled</Badge>;
}

function SecretInputField({
  id,
  name,
  labelText,
  value,
  onChange,
  hintMasked,
  hasStoredSecret,
  helpText,
  required,
}: {
  id: string;
  name: string;
  labelText: string;
  value: string;
  onChange: (next: string) => void;
  hintMasked?: string;
  hasStoredSecret?: boolean;
  helpText?: string;
  required?: boolean;
}) {
  const [revealed, setRevealed] = useState(false);
  const helpId = `${id}-help`;
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={id} className="block text-xs font-medium text-foreground">
          {labelText}{' '}
          {required && !hasStoredSecret && <span aria-hidden="true" className="text-destructive">*</span>}
        </label>
        {hasStoredSecret && hintMasked && (
          <span className="text-[11px] font-mono text-muted-foreground">
            Saved: {hintMasked}
          </span>
        )}
      </div>
      <div className="flex items-center gap-1.5">
        <input
          id={id}
          name={name}
          type={revealed ? 'text' : 'password'}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={hasStoredSecret ? 'Leave blank to keep existing encrypted key' : 'Enter secret value'}
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          aria-describedby={helpText ? helpId : undefined}
          required={required && !hasStoredSecret}
          className="h-9 w-full rounded-lg border border-border bg-input px-3 font-mono text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
        <button
          type="button"
          onClick={() => setRevealed((v) => !v)}
          aria-pressed={revealed}
          aria-label={`${revealed ? 'Hide' : 'Show'} ${labelText}`}
          className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-border bg-surface text-muted-foreground hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          {revealed ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
        </button>
      </div>
      {helpText && (
        <p id={helpId} className="text-[11px] text-muted-foreground">
          {helpText}
        </p>
      )}
    </div>
  );
}

function ConfirmDialog({
  title,
  description,
  confirmLabel,
  danger,
  busy,
  onConfirm,
  onClose,
}: {
  title: string;
  description: string;
  confirmLabel: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: (reason: string) => Promise<void>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const reasonId = useId();
  const [reason, setReason] = useState('');

  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
    return () => {
      if (d?.open) {
        d.returnValue = '';
        d.close();
      }
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      className="m-auto w-full max-w-md rounded-2xl border border-border bg-surface p-0 text-foreground shadow-2xl backdrop:bg-black/55"
    >
      <form
        className="space-y-4 p-6"
        onSubmit={async (e) => {
          e.preventDefault();
          await onConfirm(reason.trim());
        }}
      >
        <h1 id={titleId} className="text-base font-bold text-foreground">
          {title}
        </h1>
        <p className="text-sm text-muted-foreground">{description}</p>
        <div className="space-y-1">
          <label htmlFor={reasonId} className="block text-xs font-medium text-foreground">
            Audit reason (min 5 chars) <span aria-hidden="true" className="text-destructive">*</span>
          </label>
          <input
            id={reasonId}
            name="reason"
            required
            minLength={5}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g., Switch default storage to Cloudflare R2"
            className="h-9 w-full rounded-lg border border-border bg-input px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="secondary" autoFocus onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            variant={danger ? 'destructive' : 'primary'}
            loading={busy}
            disabled={reason.trim().length < 5}
          >
            {confirmLabel}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

export function IntegrationsPage() {
  const { can } = useAdminAccess();
  const canManage = can('integrations.manage');

  const [tab, setTab] = useState<IntegrationTab>('overview');
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [confirmAction, setConfirmAction] = useState<{
    kind: 'default' | 'toggle';
    provider: ManagedIntegrationProvider;
    enabled?: boolean;
    force?: boolean;
  } | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [bannerMsg, setBannerMsg] = useState<{ tone: 'success' | 'error' | 'info'; text: string } | null>(null);

  const managed = useAdmin<ManagedIntegrationsResponse>('/integrations/managed');
  const envIntegrations = useAdmin<any[]>('/integrations');
  const logs = useAdmin<{ items: IntegrationAuditLogEntry[] }>('/integrations/audit/logs?limit=40');
  const storageStatus = useAdmin<StorageStatus>('/integrations/storage/status');

  const reloadAll = useCallback(() => {
    void managed.reload();
    void envIntegrations.reload();
    void logs.reload();
    void storageStatus.reload();
  }, [managed, envIntegrations, logs, storageStatus]);

  const providers = managed.data?.providers || [];
  const r2Provider = providers.find((p) => p.key === 'CLOUDFLARE_R2');
  const localStorageProvider = providers.find((p) => p.key === 'LOCAL_STORAGE');
  const mapsProvider = providers.find((p) => p.key === 'GOOGLE_MAPS');

  const testConnectionLogs = useMemo(
    () => (logs.data?.items || []).filter((l) => l.action === 'CONNECTION_TESTED'),
    [logs.data],
  );
  const configHistoryLogs = useMemo(
    () => (logs.data?.items || []).filter((l) => l.action !== 'CONNECTION_TESTED'),
    [logs.data],
  );

  const handleTest = async (key: string) => {
    setTestingKey(key);
    setBannerMsg(null);
    try {
      const res = await adminSend<{ ok: boolean; message: string }>('POST', `/integrations/managed/${key}/test`, {});
      setBannerMsg({
        tone: res.ok ? 'success' : 'error',
        text: res.message || (res.ok ? 'Connection test succeeded.' : 'Connection test failed.'),
      });
      reloadAll();
    } catch (e: any) {
      setBannerMsg({ tone: 'error', text: e?.message || 'Unable to execute connection test.' });
    } finally {
      setTestingKey(null);
    }
  };

  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const handleTabKeyDown = (idx: number, e: React.KeyboardEvent) => {
    let nextIdx = idx;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TAB_ITEMS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TAB_ITEMS.length) % TAB_ITEMS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TAB_ITEMS.length - 1;
    else return;
    e.preventDefault();
    const nextTab = TAB_ITEMS[nextIdx];
    setTab(nextTab.id);
    const btn = tabRefs.current[nextIdx];
    btn?.focus();
    btn?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };

  const editingProvider = providers.find((p) => p.key === editingKey) || null;

  return (
    <>
      <PageHeader
        title="Integrations & API Management"
        hint="Centralized platform-level API credentials, storage providers, and external service diagnostics. Secrets are encrypted at rest and never returned via APIs."
        actions={
          <Button type="button" variant="secondary" size="sm" onClick={reloadAll}>
            <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
            Refresh
          </Button>
        }
      />

      {bannerMsg && (
        <div className="mb-5" role="status" aria-live="polite">
          <Notice tone={bannerMsg.tone}>{bannerMsg.text}</Notice>
        </div>
      )}

      {storageStatus.data && !storageStatus.data.uploadsAvailable && (
        <div className="mb-5">
          <Notice tone="error">
            <strong>File uploads are failing.</strong> No storage provider can take new files: Cloudflare R2 is not
            enabled or not completely configured, and local uploads are switched off. Fix the Cloudflare R2 settings
            (or enable Local Server Storage temporarily) to restore uploads.
          </Notice>
        </div>
      )}

      {storageStatus.data && storageStatus.data.uploadsAvailable && (
        <div className="mb-5">
          <Notice tone="info">
            New uploads go to{' '}
            <strong>{storageStatus.data.uploadTarget === 'CLOUDFLARE_R2' ? 'Cloudflare R2' : 'the server disk'}</strong>.
            {' '}Local uploads are {storageStatus.data.localUploadsAllowed ? 'allowed' : 'switched off'}.
            {storageStatus.data.filesStillOnLocalDisk > 0 && (
              <>
                {' '}
                {storageStatus.data.filesStillOnLocalDisk} file record(s) still live on the server disk; they stay
                downloadable and can be moved with <code>storage:migrate-local-to-r2</code>.
              </>
            )}
          </Notice>
        </div>
      )}

      {!canManage && (
        <div className="mb-5">
          <Notice tone="info">
            Read-only view. Platform permission <code>integrations.manage</code> and recent two-factor authentication are required to edit credentials or switch providers.
          </Notice>
        </div>
      )}

      {/* Single-row scrollable accessible tablist */}
      <div
        role="tablist"
        aria-label="Integrations & API Management sections"
        className="mb-6 flex overflow-x-auto border-b border-border"
      >
        {TAB_ITEMS.map((item, idx) => {
          const selected = tab === item.id;
          return (
            <button
              key={item.id}
              ref={(el) => {
                tabRefs.current[idx] = el;
              }}
              type="button"
              role="tab"
              id={`tab-${item.id}`}
              aria-selected={selected}
              tabIndex={selected ? 0 : -1}
              onClick={(e) => {
                setTab(item.id);
                e.currentTarget.scrollIntoView({ block: 'nearest', inline: 'nearest' });
              }}
              onKeyDown={(e) => handleTabKeyDown(idx, e)}
              className={cn(
                'flex-none whitespace-nowrap border-b-2 px-4 py-2.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-primary',
                selected
                  ? 'border-primary font-semibold text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <LoadState error={managed.error} loading={managed.loading} has={Boolean(managed.data)} onRetry={reloadAll}>
        {managed.data && (
          <>
            {/* Overview */}
            <div role="tabpanel" aria-labelledby="tab-overview" hidden={tab !== 'overview'}>
              <div className="space-y-6">
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 rounded-2xl border border-border bg-surface px-5 py-2">
                  <Stat
                    name="Active Default Storage"
                    value={managed.data.summary.defaultStorageProviderName}
                    note="New file uploads target this provider"
                  />
                  <Stat
                    name="Enabled Integrations"
                    value={`${managed.data.summary.totalEnabled} / ${providers.length}`}
                    note="Active platform connectors"
                  />
                  <Stat
                    name="Verified Connections"
                    value={`${managed.data.summary.totalConnected}`}
                    note="Passed live connection test"
                  />
                  <Stat
                    name="Configured Credentials"
                    value={`${managed.data.summary.totalConfigured}`}
                    note="Complete required config & keys"
                  />
                </div>

                <div className="grid gap-5 lg:grid-cols-3">
                  {[r2Provider, localStorageProvider, mapsProvider]
                    .filter((x): x is ManagedIntegrationProvider => Boolean(x))
                    .map((p) => (
                      <Panel
                        key={p.key}
                        title={p.name}
                        hint={p.category === 'STORAGE' ? 'Object Storage Provider' : 'Maps & Geolocation APIs'}
                        actions={<ProviderStatusBadge status={p.status} />}
                      >
                        <div className="space-y-3 text-sm">
                          <Facts
                            items={[
                              ['Default', p.isDefault ? <Badge variant="success">Active Default</Badge> : 'No'],
                              ['Completeness', `${p.completenessPercent}%`],
                              ['Last Tested', p.lastTestedAt ? when(p.lastTestedAt) : 'Never tested'],
                              ['Last Connected', p.lastConnectedAt ? when(p.lastConnectedAt) : '—'],
                            ]}
                          />
                          {p.lastError && (
                            <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                              {p.lastError}
                            </p>
                          )}
                          <div className="flex flex-wrap gap-2 pt-1">
                            {canManage && p.key !== 'LOCAL_STORAGE' && (
                              <Button type="button" size="sm" onClick={() => setEditingKey(p.key)}>
                                Configure
                              </Button>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              loading={testingKey === p.key}
                              disabled={!canManage}
                              onClick={() => void handleTest(p.key)}
                            >
                              <Wifi className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                              Test Connection
                            </Button>
                          </div>
                        </div>
                      </Panel>
                    ))}
                </div>

                <Panel
                  title="Environment-Managed Platform Services"
                  hint="Messaging, email, OAuth, and payment gateway integrations configured via server environment variables."
                >
                  <PlainTable
                    rows={envIntegrations.data || []}
                    empty="No environment connectors found."
                    columns={[
                      { key: 'name', name: 'Service' },
                      { key: 'status', name: 'Status', render: (r) => <Status value={r.configured ? 'ACTIVE' : 'OFF'} /> },
                      {
                        key: 'missing',
                        name: 'Missing Server Env',
                        render: (r) =>
                          r.missing?.length ? (
                            <code className="whitespace-normal text-xs">{r.missing.join(', ')}</code>
                          ) : r.configured ? (
                            'None'
                          ) : (
                            r.requires?.join(', ')
                          ),
                      },
                      {
                        key: 'webhookPath',
                        name: 'Webhook',
                        render: (r) => (r.webhookPath ? <code className="text-xs">{r.webhookPath}</code> : '—'),
                      },
                    ]}
                  />
                </Panel>
              </div>
            </div>

            {/* Storage Providers */}
            <div role="tabpanel" aria-labelledby="tab-storage" hidden={tab !== 'storage'}>
              <div className="space-y-6">
                <div className="grid gap-5 lg:grid-cols-2">
                  {providers
                    .filter((p) => p.category === 'STORAGE')
                    .map((p) => (
                      <Panel
                        key={p.key}
                        title={p.name}
                        hint={p.key === 'CLOUDFLARE_R2' ? 'S3-Compatible Object Storage (Private by Default)' : 'Built-in Server Disk Storage'}
                        actions={
                          <div className="flex items-center gap-2">
                            {p.isDefault && <Badge variant="success">Default Storage</Badge>}
                            <ProviderStatusBadge status={p.status} />
                          </div>
                        }
                      >
                        <div className="space-y-4">
                          <Facts
                            items={[
                              ['Active Files Referencing', `${p.activeFileCount} file(s)`],
                              ['Completeness', `${p.completenessPercent}%`],
                              ['Endpoint', p.config?.endpoint ? <code className="text-xs break-all">{p.config.endpoint}</code> : 'Local uploads/ directory'],
                              ['Bucket / Region', p.key === 'CLOUDFLARE_R2' ? `${p.config?.bucketName || 'Unset'} (${p.config?.region || 'auto'})` : 'Local disk'],
                              ['Signed URL Expiry', `${p.config?.signedUrlExpirationSeconds || 900}s`],
                              ['Credential Version', `v${p.credentialVersion}`],
                              ['Last Tested', p.lastTestedAt ? when(p.lastTestedAt) : 'Never'],
                              ['Last Successful', p.lastConnectedAt ? when(p.lastConnectedAt) : '—'],
                            ]}
                          />
                          {p.missingFields.length > 0 && (
                            <p className="text-xs text-warning">
                              Missing required fields: <code>{p.missingFields.join(', ')}</code>
                            </p>
                          )}
                          {p.lastError && (
                            <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                              {p.lastError}
                            </p>
                          )}
                          <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                            {canManage && (
                              <Button type="button" size="sm" onClick={() => setEditingKey(p.key)}>
                                <Settings2 className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                                Configure
                              </Button>
                            )}
                            <Button
                              type="button"
                              size="sm"
                              variant="secondary"
                              loading={testingKey === p.key}
                              disabled={!canManage}
                              onClick={() => void handleTest(p.key)}
                            >
                              <Wifi className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                              Test Connection
                            </Button>
                            {canManage && !p.isDefault && (
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                disabled={!p.isEnabled || !p.isConfigured}
                                onClick={() => setConfirmAction({ kind: 'default', provider: p })}
                              >
                                <Database className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                                Set as Default
                              </Button>
                            )}
                            {canManage && !p.isDefault && (
                              <Button
                                type="button"
                                size="sm"
                                variant={p.isEnabled ? 'outline' : 'secondary'}
                                onClick={() =>
                                  setConfirmAction({
                                    kind: 'toggle',
                                    provider: p,
                                    enabled: !p.isEnabled,
                                    force: p.isEnabled && p.activeFileCount > 0,
                                  })
                                }
                              >
                                {p.isEnabled ? 'Disable' : 'Enable'}
                              </Button>
                            )}
                          </div>
                        </div>
                      </Panel>
                    ))}
                </div>

                {/* Future-ready Storage Providers */}
                <Panel
                  title="Future-Ready Storage Connectors"
                  hint="Architectural slots reserved for multi-provider expansion. Only Local Storage and Cloudflare R2 are active in this release."
                >
                  <div className="grid gap-4 md:grid-cols-2">
                    {managed.data.futureStorageProviders.map((fp) => (
                      <div key={fp.key} className="rounded-xl border border-dashed border-border p-4">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-2 font-medium text-sm">
                            <HardDrive className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                            {fp.name}
                          </div>
                          <Badge variant="secondary">Future-Ready</Badge>
                        </div>
                        <p className="mt-1.5 text-xs text-muted-foreground">{fp.description}</p>
                      </div>
                    ))}
                  </div>
                </Panel>

                {/* Cloudflare R2 Setup Instructions */}
                <Panel title="Cloudflare R2 Setup Guide">
                  <ol className="list-decimal space-y-1.5 pl-5 text-xs text-muted-foreground">
                    <li>Create a private R2 bucket in the Cloudflare dashboard (keep public access disabled by default).</li>
                    <li>Generate an R2 API Token with <strong>Object Read &amp; Write</strong> scoped exclusively to that bucket.</li>
                    <li>Enter your Account ID (endpoint defaults to <code>https://&lt;ACCOUNT_ID&gt;.r2.cloudflarestorage.com</code>), Access Key ID, Secret Access Key, and Region (<code>auto</code>).</li>
                    <li>Save settings, run <strong>Test Connection</strong> (uploads, reads, and deletes an isolated temporary probe object), then click <strong>Set as Default</strong>. Existing local files remain accessible automatically.</li>
                  </ol>
                </Panel>
              </div>
            </div>

            {/* Maps & Location */}
            <div role="tabpanel" aria-labelledby="tab-maps" hidden={tab !== 'maps'}>
              <div className="space-y-6">
                {mapsProvider && (
                  <Panel
                    title={mapsProvider.name}
                    hint="Centralized Google Maps credential store for future location capabilities."
                    actions={<ProviderStatusBadge status={mapsProvider.status} />}
                  >
                    <div className="space-y-4">
                      <Notice tone="info">
                        <strong>Scope Notice (Future / Not Implemented):</strong> Location-based task creation, GPS check-in/out proof, employee location tracking, geofencing, and map task UIs are intentionally NOT enabled in this phase. Only Super Admin configuration, key separation, and connection testing are active.
                      </Notice>
                      <Facts
                        items={[
                          ['Google Cloud Project ID', mapsProvider.config?.projectId || 'Not specified'],
                          ['Enabled Services', (mapsProvider.config?.enabledServices || []).length ? mapsProvider.config.enabledServices.join(', ') : 'None'],
                          ['Server-Side API Key', mapsProvider.hasCredentials?.serverApiKey ? `Saved (${mapsProvider.credentialHints?.serverApiKey})` : 'Not set'],
                          ['Browser API Key', mapsProvider.hasCredentials?.browserApiKey ? `Saved (${mapsProvider.credentialHints?.browserApiKey})` : 'Optional / Not set'],
                          ['Android API Key', mapsProvider.hasCredentials?.androidApiKey ? `Saved (${mapsProvider.credentialHints?.androidApiKey})` : 'Optional / Not set'],
                          ['iOS API Key', mapsProvider.hasCredentials?.iosApiKey ? `Saved (${mapsProvider.credentialHints?.iosApiKey})` : 'Optional / Not set'],
                          ['Last Tested', mapsProvider.lastTestedAt ? when(mapsProvider.lastTestedAt) : 'Never'],
                          ['Last Connected', mapsProvider.lastConnectedAt ? when(mapsProvider.lastConnectedAt) : '—'],
                        ]}
                      />
                      {mapsProvider.lastError && (
                        <p className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                          {mapsProvider.lastError}
                        </p>
                      )}
                      <div className="flex flex-wrap gap-2 border-t border-border pt-3">
                        {canManage && (
                          <Button type="button" size="sm" onClick={() => setEditingKey(mapsProvider.key)}>
                            <KeyRound className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                            Configure Keys &amp; APIs
                          </Button>
                        )}
                        <Button
                          type="button"
                          size="sm"
                          variant="secondary"
                          loading={testingKey === mapsProvider.key}
                          disabled={!canManage}
                          onClick={() => void handleTest(mapsProvider.key)}
                        >
                          <Wifi className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                          Test API Connection
                        </Button>
                        {canManage && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              setConfirmAction({
                                kind: 'toggle',
                                provider: mapsProvider,
                                enabled: !mapsProvider.isEnabled,
                              })
                            }
                          >
                            {mapsProvider.isEnabled ? 'Disable' : 'Enable'}
                          </Button>
                        )}
                      </div>
                    </div>
                  </Panel>
                )}

                <Panel title="Google Maps Key Restriction Security Best Practices">
                  <ul className="list-disc space-y-1.5 pl-5 text-xs text-muted-foreground">
                    <li><strong>Server API Key:</strong> Restrict by server IP address in Google Cloud Console and enable only Geocoding/Places/Routes APIs. Never returned to frontend clients.</li>
                    <li><strong>Browser API Key:</strong> Restrict by HTTP referrer (your web app origins) and allow only Maps JavaScript API / Places JS.</li>
                    <li><strong>Android &amp; iOS Keys:</strong> Restrict separately by package name + SHA-1 fingerprint (Android) and bundle identifier (iOS).</li>
                  </ul>
                </Panel>
              </div>
            </div>

            {/* Integration Logs */}
            <div role="tabpanel" aria-labelledby="tab-logs" hidden={tab !== 'logs'}>
              <Panel
                title="Integration Connection Test Logs"
                hint="Sanitized history of provider connection tests. Credentials and signatures are never logged."
              >
                <PlainTable
                  rows={testConnectionLogs}
                  empty="No connection tests recorded yet."
                  columns={[
                    { key: 'createdAt', name: 'Tested At', render: (r) => when(r.createdAt) },
                    { key: 'integrationKey', name: 'Provider', render: (r) => label(r.integrationKey) },
                    { key: 'status', name: 'Result', render: (r) => <Status value={r.status} /> },
                    { key: 'summary', name: 'Details' },
                    { key: 'actorLabel', name: 'Triggered By' },
                  ]}
                />
              </Panel>
            </div>

            {/* Configuration History */}
            <div role="tabpanel" aria-labelledby="tab-history" hidden={tab !== 'history'}>
              <Panel
                title="Configuration & Credential Rotation History"
                hint="Immutable administrator change trail across storage providers and Maps keys."
              >
                <PlainTable
                  rows={configHistoryLogs}
                  empty="No configuration changes recorded yet."
                  columns={[
                    { key: 'createdAt', name: 'Changed At', render: (r) => when(r.createdAt) },
                    { key: 'integrationKey', name: 'Provider', render: (r) => label(r.integrationKey) },
                    { key: 'action', name: 'Action', render: (r) => <Badge variant="secondary">{label(r.action)}</Badge> },
                    { key: 'summary', name: 'Summary' },
                    { key: 'actorLabel', name: 'Administrator' },
                  ]}
                />
              </Panel>
            </div>
          </>
        )}
      </LoadState>

      {editingProvider && (
        <ConfigureIntegrationDrawer
          provider={editingProvider}
          onClose={() => setEditingKey(null)}
          onSaved={(msg) => {
            setEditingKey(null);
            setBannerMsg({ tone: 'success', text: msg });
            reloadAll();
          }}
        />
      )}

      {confirmAction && (
        <ConfirmDialog
          title={
            confirmAction.kind === 'default'
              ? `Set ${confirmAction.provider.name} as default storage?`
              : `${confirmAction.enabled ? 'Enable' : 'Disable'} ${confirmAction.provider.name}?`
          }
          description={
            confirmAction.kind === 'default'
              ? confirmAction.provider.key === 'LOCAL_STORAGE'
                ? 'New uploads across tasks, projects, employees, avatars, and workspace branding will be written to the server disk. Existing files stay intact and downloadable on their original provider.'
                : 'New uploads across tasks, projects, employees, avatars, and workspace branding will use this provider immediately, and local-disk uploads are switched off (no silent fallback). Existing files stay intact and downloadable on their original provider.'
              : confirmAction.provider.key === 'LOCAL_STORAGE' && !confirmAction.enabled
                ? 'New files will no longer be written to the server disk. Files already stored there stay downloadable. If the default provider fails, uploads will be refused instead of falling back to disk.'
              : confirmAction.provider.activeFileCount > 0 && !confirmAction.enabled
                ? `Warning: ${confirmAction.provider.activeFileCount} active file record(s) still reference ${confirmAction.provider.name}. Disabling may prevent downloading those historical files until re-enabled.`
                : `Confirm updating enabled state for ${confirmAction.provider.name}.`
          }
          confirmLabel={
            confirmAction.kind === 'default'
              ? 'Set Default Provider'
              : confirmAction.enabled
                ? 'Enable Integration'
                : 'Disable Integration'
          }
          danger={!confirmAction.enabled && confirmAction.kind === 'toggle'}
          busy={actionBusy}
          onClose={() => setConfirmAction(null)}
          onConfirm={async (reason) => {
            setActionBusy(true);
            try {
              if (confirmAction.kind === 'default') {
                await adminSend('POST', `/integrations/managed/${confirmAction.provider.key}/default-storage`, { reason });
                setBannerMsg({ tone: 'success', text: `${confirmAction.provider.name} is now the active default storage provider.` });
              } else {
                await adminSend('PATCH', `/integrations/managed/${confirmAction.provider.key}/toggle`, {
                  enabled: confirmAction.enabled,
                  force: Boolean(confirmAction.force),
                  reason,
                });
                setBannerMsg({ tone: 'success', text: `${confirmAction.provider.name} ${confirmAction.enabled ? 'enabled' : 'disabled'}.` });
              }
              setConfirmAction(null);
              reloadAll();
            } catch (e: any) {
              setBannerMsg({ tone: 'error', text: e?.message || 'Operation could not be completed.' });
              setConfirmAction(null);
            } finally {
              setActionBusy(false);
            }
          }}
        />
      )}
    </>
  );
}

function ConfigureIntegrationDrawer({
  provider,
  onClose,
  onSaved,
}: {
  provider: ManagedIntegrationProvider;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const isR2 = provider.key === 'CLOUDFLARE_R2';
  const isMaps = provider.key === 'GOOGLE_MAPS';
  const isLocal = provider.key === 'LOCAL_STORAGE';

  const [name, setName] = useState(provider.name);
  const [isEnabled, setIsEnabled] = useState(provider.isEnabled);
  const [rotateCredentials, setRotateCredentials] = useState(false);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Cloudflare R2 fields
  const [accountId, setAccountId] = useState(String(provider.config?.accountId || ''));
  const [bucketName, setBucketName] = useState(String(provider.config?.bucketName || ''));
  const [endpoint, setEndpoint] = useState(String(provider.config?.endpoint || ''));
  const [region, setRegion] = useState(String(provider.config?.region || 'auto'));
  const [publicUrl, setPublicUrl] = useState(String(provider.config?.publicUrl || ''));
  const [pathPrefix, setPathPrefix] = useState(String(provider.config?.pathPrefix || 'atmp'));
  const [maxUploadSizeMb, setMaxUploadSizeMb] = useState(String(provider.config?.maxUploadSizeMb || 25));
  const [allowedTypesText, setAllowedTypesText] = useState(formatAllowedTypesText(provider.config?.allowedFileTypes));
  const [signedUrlExpiry, setSignedUrlExpiry] = useState(String(provider.config?.signedUrlExpirationSeconds || 900));
  const [accessKeyId, setAccessKeyId] = useState('');
  const [secretAccessKey, setSecretAccessKey] = useState('');

  // Google Maps fields
  const [projectId, setProjectId] = useState(String(provider.config?.projectId || ''));
  const [enabledServices, setEnabledServices] = useState<string[]>(
    Array.isArray(provider.config?.enabledServices) ? provider.config.enabledServices : [],
  );
  const [serverApiKey, setServerApiKey] = useState('');
  const [browserApiKey, setBrowserApiKey] = useState('');
  const [androidApiKey, setAndroidApiKey] = useState('');
  const [iosApiKey, setIosApiKey] = useState('');

  const handleAccountChange = (nextAccountId: string) => {
    const prevDerived = deriveR2Endpoint(accountId);
    setAccountId(nextAccountId);
    if (!endpoint.trim() || endpoint.trim() === prevDerived) {
      setEndpoint(deriveR2Endpoint(nextAccountId));
    }
  };

  const toggleService = (serviceKey: string) => {
    setEnabledServices((prev) =>
      prev.includes(serviceKey) ? prev.filter((s) => s !== serviceKey) : [...prev, serviceKey],
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const config = isR2
        ? {
            accountId: accountId.trim(),
            bucketName: bucketName.trim(),
            endpoint: endpoint.trim() || deriveR2Endpoint(accountId),
            region: region.trim() || 'auto',
            publicUrl: publicUrl.trim(),
            pathPrefix: pathPrefix.trim(),
            maxUploadSizeMb: Number(maxUploadSizeMb || 25),
            allowedFileTypes: parseAllowedTypesText(allowedTypesText),
            signedUrlExpirationSeconds: Number(signedUrlExpiry || 900),
          }
        : isMaps
          ? {
              integrationName: name.trim(),
              projectId: projectId.trim(),
              enabledServices,
            }
          : {
              pathPrefix: pathPrefix.trim() || 'uploads',
              maxUploadSizeMb: Number(maxUploadSizeMb || 25),
              allowedFileTypes: parseAllowedTypesText(allowedTypesText),
              signedUrlExpirationSeconds: Number(signedUrlExpiry || 900),
            };

      const credentials = isR2
        ? buildWriteOnlyCredentialsPayload({ accessKeyId, secretAccessKey })
        : isMaps
          ? buildWriteOnlyCredentialsPayload({ serverApiKey, browserApiKey, androidApiKey, iosApiKey })
          : {};

      await adminSend('PUT', `/integrations/managed/${provider.key}`, {
        name: name.trim(),
        isEnabled,
        config,
        credentials,
        rotateCredentials,
        reason: reason.trim(),
      });
      onSaved(`Saved ${name.trim()} configuration securely.`);
    } catch (err: any) {
      setError(err?.message || 'Unable to save integration configuration.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer title={`Configure ${provider.name}`} subtitle={provider.key} onClose={onClose}>
      {error && <Notice tone="error">{error}</Notice>}
      <form className="space-y-4" onSubmit={handleSubmit}>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="int-name" className="mb-1 block text-xs font-medium">
              {isMaps ? 'Integration name' : 'Provider name'}
            </label>
            <input
              id="int-name"
              name="name"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="h-9 w-full rounded-lg border border-border bg-input px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          </div>
          <div className="flex items-end pb-1">
            <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="isEnabled"
                checked={isEnabled}
                disabled={provider.isDefault && isEnabled}
                onChange={(e) => setIsEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-border accent-primary"
              />
              <span>Integration enabled</span>
            </label>
          </div>
        </div>

        {isR2 && (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="r2-account-id" className="mb-1 block text-xs font-medium">
                  Cloudflare Account ID *
                </label>
                <input
                  id="r2-account-id"
                  name="accountId"
                  required
                  value={accountId}
                  onChange={(e) => handleAccountChange(e.target.value)}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="32-char Cloudflare account ID"
                  className="h-9 w-full rounded-lg border border-border bg-input px-3 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              <div>
                <label htmlFor="r2-bucket" className="mb-1 block text-xs font-medium">
                  Bucket name *
                </label>
                <input
                  id="r2-bucket"
                  name="bucketName"
                  required
                  value={bucketName}
                  onChange={(e) => setBucketName(e.target.value)}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="e.g. taskflow-prod-files"
                  className="h-9 w-full rounded-lg border border-border bg-input px-3 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label htmlFor="r2-endpoint" className="mb-1 block text-xs font-medium">
                  S3-compatible endpoint *
                </label>
                <input
                  id="r2-endpoint"
                  name="endpoint"
                  type="url"
                  required
                  value={endpoint}
                  onChange={(e) => setEndpoint(e.target.value)}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="https://<ACCOUNT_ID>.r2.cloudflarestorage.com"
                  className="h-9 w-full rounded-lg border border-border bg-input px-3 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              <div>
                <label htmlFor="r2-region" className="mb-1 block text-xs font-medium">
                  Region
                </label>
                <input
                  id="r2-region"
                  name="region"
                  value={region}
                  onChange={(e) => setRegion(e.target.value)}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="auto"
                  className="h-9 w-full rounded-lg border border-border bg-input px-3 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            </div>

            <SecretInputField
              id="r2-access-key-id"
              name="accessKeyId"
              labelText="Access Key ID"
              value={accessKeyId}
              onChange={setAccessKeyId}
              hasStoredSecret={Boolean(provider.hasCredentials?.accessKeyId)}
              hintMasked={provider.credentialHints?.accessKeyId}
              required
            />
            <SecretInputField
              id="r2-secret-access-key"
              name="secretAccessKey"
              labelText="Secret Access Key"
              value={secretAccessKey}
              onChange={setSecretAccessKey}
              hasStoredSecret={Boolean(provider.hasCredentials?.secretAccessKey)}
              hintMasked={provider.credentialHints?.secretAccessKey}
              helpText="Encrypted with AES-256-GCM at rest and never returned by APIs."
              required
            />

            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor="r2-public-url" className="mb-1 block text-xs font-medium">
                  Custom domain / public URL (optional)
                </label>
                <input
                  id="r2-public-url"
                  name="publicUrl"
                  type="url"
                  value={publicUrl}
                  onChange={(e) => setPublicUrl(e.target.value)}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="https://files.example.com"
                  className="h-9 w-full rounded-lg border border-border bg-input px-3 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
              <div>
                <label htmlFor="r2-prefix" className="mb-1 block text-xs font-medium">
                  Storage path prefix
                </label>
                <input
                  id="r2-prefix"
                  name="pathPrefix"
                  value={pathPrefix}
                  onChange={(e) => setPathPrefix(e.target.value)}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="atmp"
                  className="h-9 w-full rounded-lg border border-border bg-input px-3 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
                />
              </div>
            </div>
          </>
        )}

        {(isR2 || isLocal) && (
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="storage-max-size" className="mb-1 block text-xs font-medium">
                Maximum upload size (MB)
              </label>
              <input
                id="storage-max-size"
                name="maxUploadSizeMb"
                type="number"
                min={1}
                max={500}
                value={maxUploadSizeMb}
                onChange={(e) => setMaxUploadSizeMb(e.target.value)}
                className="h-9 w-full rounded-lg border border-border bg-input px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <div>
              <label htmlFor="storage-signed-expiry" className="mb-1 block text-xs font-medium">
                Signed URL expiration (seconds)
              </label>
              <input
                id="storage-signed-expiry"
                name="signedUrlExpirationSeconds"
                type="number"
                min={60}
                max={604800}
                value={signedUrlExpiry}
                onChange={(e) => setSignedUrlExpiry(e.target.value)}
                className="h-9 w-full rounded-lg border border-border bg-input px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="storage-allowed-types" className="mb-1 block text-xs font-medium">
                Allowed file types (comma-separated MIME types or extensions; empty = all safe non-executable files)
              </label>
              <textarea
                id="storage-allowed-types"
                name="allowedFileTypes"
                rows={2}
                value={allowedTypesText}
                onChange={(e) => setAllowedTypesText(e.target.value)}
                className="w-full rounded-lg border border-border bg-input p-2.5 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
          </div>
        )}

        {isMaps && (
          <>
            <div>
              <label htmlFor="maps-project-id" className="mb-1 block text-xs font-medium">
                Google Cloud Project ID (optional)
              </label>
              <input
                id="maps-project-id"
                name="projectId"
                value={projectId}
                onChange={(e) => setProjectId(e.target.value)}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="my-gcp-project-id"
                className="h-9 w-full rounded-lg border border-border bg-input px-3 font-mono text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>

            <SecretInputField
              id="maps-server-key"
              name="serverApiKey"
              labelText="Server-side API key"
              value={serverApiKey}
              onChange={setServerApiKey}
              hasStoredSecret={Boolean(provider.hasCredentials?.serverApiKey)}
              hintMasked={provider.credentialHints?.serverApiKey}
              helpText="Used strictly on backend (Geocoding/Routes/Places). Never returned to browsers."
              required
            />
            <SecretInputField
              id="maps-browser-key"
              name="browserApiKey"
              labelText="Browser API key (optional)"
              value={browserApiKey}
              onChange={setBrowserApiKey}
              hasStoredSecret={Boolean(provider.hasCredentials?.browserApiKey)}
              hintMasked={provider.credentialHints?.browserApiKey}
              helpText="HTTP-referrer restricted key prepared for future Maps JavaScript API UI."
            />
            <div className="grid gap-3 sm:grid-cols-2">
              <SecretInputField
                id="maps-android-key"
                name="androidApiKey"
                labelText="Android API key (optional)"
                value={androidApiKey}
                onChange={setAndroidApiKey}
                hasStoredSecret={Boolean(provider.hasCredentials?.androidApiKey)}
                hintMasked={provider.credentialHints?.androidApiKey}
              />
              <SecretInputField
                id="maps-ios-key"
                name="iosApiKey"
                labelText="iOS API key (optional)"
                value={iosApiKey}
                onChange={setIosApiKey}
                hasStoredSecret={Boolean(provider.hasCredentials?.iosApiKey)}
                hintMasked={provider.credentialHints?.iosApiKey}
              />
            </div>

            <fieldset className="space-y-2 rounded-xl border border-border p-3.5">
              <legend className="px-1 text-xs font-semibold text-foreground">
                Enabled Google Maps Services
              </legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {GOOGLE_MAPS_SERVICE_OPTIONS.map((svc) => (
                  <label key={svc.key} className="flex cursor-pointer items-start gap-2 rounded-lg p-1.5 hover:bg-surface-hover">
                    <input
                      type="checkbox"
                      checked={enabledServices.includes(svc.key)}
                      onChange={() => toggleService(svc.key)}
                      className="mt-0.5 h-4 w-4 rounded border-border accent-primary"
                    />
                    <span className="text-xs">
                      <span className="block font-medium text-foreground">{svc.label}</span>
                      <span className="block text-[11px] text-muted-foreground">{svc.description}</span>
                    </span>
                  </label>
                ))}
              </div>
            </fieldset>
          </>
        )}

        {!isLocal && (
          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={rotateCredentials}
              onChange={(e) => setRotateCredentials(e.target.checked)}
              className="h-4 w-4 rounded border-border accent-primary"
            />
            <span>Record as explicit credential rotation (increments credential version)</span>
          </label>
        )}

        <div>
          <label htmlFor="int-audit-reason" className="mb-1 block text-xs font-medium">
            Audit reason (min 5 chars) *
          </label>
          <input
            id="int-audit-reason"
            name="reason"
            required
            minLength={5}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="e.g., Initial Cloudflare R2 configuration"
            className="h-9 w-full rounded-lg border border-border bg-input px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </div>

        <div className="flex justify-end gap-2 border-t border-border pt-4">
          <Button type="button" variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={saving} disabled={reason.trim().length < 5}>
            Save Configuration
          </Button>
        </div>
      </form>
    </Drawer>
  );
}
