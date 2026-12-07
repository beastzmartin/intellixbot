'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  Choice,
  Drawer,
  Facts,
  Field,
  LoadState,
  PageHeader,
  Panel,
  PlainTable,
  Stat,
  Status,
  Tabs,
} from '@/components/admin/kit';
import { num, when } from '@/lib/admin/format';
import { platformNotificationsApi } from '@/lib/api/notifications.api';
import { saasApi } from '@/lib/api/saas.api';
import { Notice } from '@/components/auth/AuthShell';

type SectionKey =
  | 'overview'
  | 'channels'
  | 'smtp'
  | 'whatsapp'
  | 'push'
  | 'events'
  | 'templates'
  | 'workspace-policies'
  | 'usage'
  | 'queue'
  | 'deliveries'
  | 'failed'
  | 'system'
  | 'audit';

const SECTION_TABS: Array<[SectionKey, string]> = [
  ['overview', 'Overview'],
  ['channels', 'Notification Channels'],
  ['smtp', 'SMTP Configuration'],
  ['whatsapp', 'WhatsApp API'],
  ['push', 'Push Configuration'],
  ['events', 'Notification Events'],
  ['templates', 'Templates'],
  ['workspace-policies', 'Workspace Policies'],
  ['usage', 'Usage & Limits'],
  ['queue', 'Message Queue'],
  ['deliveries', 'Delivery Logs'],
  ['failed', 'Failed Notifications'],
  ['system', 'System Settings'],
  ['audit', 'Audit Logs'],
];

export function NotificationManagementPage() {
  const [section, setSection] = useState<SectionKey>('overview');
  const [banner, setBanner] = useState<{ tone: 'ok' | 'err' | 'info'; text: string } | null>(null);

  const flash = (tone: 'ok' | 'err' | 'info', text: string) => {
    setBanner({ tone, text });
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Notification Management"
        hint="Centralized SaaS control plane across In-App, SMTP Email, IntellixAPI WhatsApp, Web Push & Mobile Push."
      />
      {banner && (
        <Notice tone={banner.tone === 'ok' ? 'success' : banner.tone === 'err' ? 'error' : 'info'}>
          <div className="flex items-center justify-between gap-4">
            <span>{banner.text}</span>
            <button onClick={() => setBanner(null)} className="text-xs underline">
              Dismiss
            </button>
          </div>
        </Notice>
      )}
      <div className="overflow-x-auto pb-1">
        <Tabs tabs={SECTION_TABS} value={section} onChange={setSection} />
      </div>

      {section === 'overview' && <OverviewSection flash={flash} />}
      {section === 'channels' && <ChannelsSection flash={flash} />}
      {section === 'smtp' && <SmtpSection flash={flash} />}
      {section === 'whatsapp' && <WhatsAppSection flash={flash} />}
      {section === 'push' && <PushSection flash={flash} />}
      {section === 'events' && <EventsSection flash={flash} />}
      {section === 'templates' && <TemplatesSection flash={flash} />}
      {section === 'workspace-policies' && <WorkspacePoliciesSection flash={flash} />}
      {section === 'usage' && <UsageSection />}
      {section === 'queue' && <QueueSection flash={flash} />}
      {section === 'deliveries' && <DeliveriesSection flash={flash} failedOnly={false} />}
      {section === 'failed' && <DeliveriesSection flash={flash} failedOnly={true} />}
      {section === 'system' && <SystemSettingsSection flash={flash} />}
      {section === 'audit' && <AuditLogsSection />}
    </div>
  );
}

function OverviewSection({ flash }: { flash: (t: 'ok' | 'err' | 'info', m: string) => void }) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [filters, setFilters] = useState({ workspaceId: '', channel: '', eventKey: '', status: '', from: '', to: '' });

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const res = await platformNotificationsApi.getOverview(filters);
      setData(res);
    } catch (e: any) {
      setErr(e?.message || 'Failed to load notification overview');
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    void load();
  }, [load]);

  const s = data?.summary || {};
  const breakdownRows = Object.entries(data?.channelBreakdown || {}).map(([channel, stats]: [string, any]) => ({
    channel,
    ...stats,
  }));

  return (
    <LoadState loading={loading} error={err} has={Boolean(data)} onRetry={load}>
      <div className="space-y-4">
        <Panel
          title="Filters"
          actions={
            <button
              type="button"
              onClick={load}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
            >
              Refresh
            </button>
          }
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 md:grid-cols-3 xl:grid-cols-6">
            <Field name="Workspace ID" value={filters.workspaceId} onChange={(v) => setFilters({ ...filters, workspaceId: v })} placeholder="All workspaces" />
            <Choice
              name="Channel"
              value={filters.channel}
              onChange={(v) => setFilters({ ...filters, channel: v })}
              options={[
                ['', 'All Channels'],
                ['IN_APP', 'In-App'],
                ['EMAIL', 'Email'],
                ['WHATSAPP', 'WhatsApp'],
                ['WEB_PUSH', 'Web Push'],
                ['MOBILE_PUSH', 'Mobile Push'],
              ]}
            />
            <Field name="Event Key" value={filters.eventKey} onChange={(v) => setFilters({ ...filters, eventKey: v })} placeholder="e.g. task.assigned" />
            <Choice
              name="Status"
              value={filters.status}
              onChange={(v) => setFilters({ ...filters, status: v })}
              options={[
                ['', 'All Statuses'],
                ['PENDING', 'Pending'],
                ['SCHEDULED', 'Scheduled'],
                ['ACCEPTED', 'Accepted'],
                ['SENT', 'Sent'],
                ['DELIVERED', 'Delivered'],
                ['READ', 'Read'],
                ['FAILED', 'Failed'],
                ['RETRYING', 'Retrying'],
                ['SUPPRESSED', 'Suppressed'],
                ['UNKNOWN_OUTCOME', 'Outcome unknown'],
              ]}
            />
            <Field name="From Date" type="date" value={filters.from} onChange={(v) => setFilters({ ...filters, from: v })} />
            <Field name="To Date" type="date" value={filters.to} onChange={(v) => setFilters({ ...filters, to: v })} />
          </div>
        </Panel>

        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 lg:grid-cols-6">
          <Stat name="Total Generated" value={num(s.totalGenerated || 0)} />
          <Stat name="Total Sent / Accepted" value={num(s.totalSent || 0)} />
          <Stat name="Confirmed Delivered" value={num(s.confirmedDelivered || 0)} note="Via webhooks / in-app" />
          <Stat name="Failed" value={num(s.failed || 0)} />
          <Stat name="Pending" value={num(s.pending || 0)} />
          <Stat name="Scheduled" value={num(s.scheduled || 0)} />
          <Stat name="Retrying" value={num(s.retrying || 0)} />
          <Stat name="WhatsApp Sent" value={num(s.whatsappSent || 0)} />
          <Stat name="Emails Sent" value={num(s.emailsSent || 0)} />
          <Stat name="In-App Created" value={num(s.inAppCreated || 0)} />
          <Stat name="Push Sent" value={num(s.pushSent || 0)} />
          <Stat name="Active Workspaces" value={num(s.activeWorkspacesCount || 0)} />
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <Panel title="Channel-Wise Performance">
            <PlainTable
              empty="No deliveries recorded for the selected filters."
              rows={breakdownRows}
              columns={[
                { key: 'channel', name: 'Channel', render: (r) => <span className="font-medium">{r.channel}</span> },
                { key: 'total', name: 'Total', render: (r) => num(r.total) },
                { key: 'sent', name: 'Sent/Accepted', render: (r) => num(r.sent) },
                { key: 'delivered', name: 'Delivered', render: (r) => num(r.delivered) },
                { key: 'failed', name: 'Failed', render: (r) => num(r.failed) },
                { key: 'rate', name: 'Success %', render: (r) => `${r.successRatePct}%` },
              ]}
            />
          </Panel>

          <Panel
            title="Provider Health"
            actions={
              <button
                onClick={async () => {
                  await platformNotificationsApi.processQueueNow();
                  flash('info', 'Queue worker tick triggered manually.');
                  void load();
                }}
                className="rounded-md border px-2.5 py-1 text-xs font-medium hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                Run Queue Tick
              </button>
            }
          >
            <PlainTable
              empty="No configured providers found."
              rows={data?.providerHealth?.providers || []}
              columns={[
                { key: 'name', name: 'Provider', render: (p) => <div><div className="font-medium">{p.name}</div><div className="text-xs text-slate-500">{p.channel} · {p.providerType}</div></div> },
                { key: 'status', name: 'Health', render: (p) => <Status value={p.status} /> },
                { key: 'today', name: 'Sent Today', render: (p) => `${p.sentTodayCount || 0} / ${p.dailyLimit || '—'}` },
                { key: 'err', name: 'Failures', render: (p) => p.consecutiveFailures || 0 },
              ]}
            />
          </Panel>
        </div>
      </div>
    </LoadState>
  );
}

function ChannelsSection({ flash }: { flash: (t: 'ok' | 'err' | 'info', m: string) => void }) {
  const [channels, setChannels] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      setChannels(await platformNotificationsApi.listChannels());
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);

  const updateField = async (ch: any, patch: Record<string, any>) => {
    try {
      await platformNotificationsApi.updateChannel(ch.channel, patch);
      flash('ok', `Updated global policy for ${ch.channel}.`);
      void load();
    } catch (e: any) {
      flash('err', e?.message || `Failed updating ${ch.channel}`);
    }
  };

  return (
    <Panel title="Global Channel Availability, Quotas & Emergency Kill Switches" hint="Changes here immediately govern all workspaces and users across the platform.">
      <LoadState loading={loading} error={null} has={channels.length > 0} onRetry={load}>
        <div className="space-y-3">
          {channels.map((ch) => (
            <div key={ch.channel} className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-semibold">{ch.channel}</span>
                    <Status value={ch.isForcedDisabled ? 'FAILED' : ch.isEnabled ? 'ACTIVE' : 'DISABLED'} />
                    {ch.isForcedDisabled && (
                      <span className="rounded bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-700">
                        EMERGENCY KILL SWITCH ACTIVE
                      </span>
                    )}
                  </div>
                  <p className="mt-1 text-xs text-slate-500">
                    Active providers: {ch.enabledProvidersCount || 0} / {ch.providersCount || 0} · Routing: {ch.routingMode}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Check
                    name="Globally Enabled"
                    checked={ch.isEnabled}
                    onChange={(v) => void updateField(ch, { isEnabled: v })}
                  />
                  <Check
                    name="Allow Workspaces"
                    checked={ch.isAvailableToWorkspace}
                    onChange={(v) => void updateField(ch, { isAvailableToWorkspace: v })}
                  />
                  <button
                    onClick={async () => {
                      const next = !ch.isForcedDisabled;
                      await platformNotificationsApi.toggleKillSwitch(
                        ch.channel,
                        next,
                        next ? 'Emergency shutdown by Super Admin' : 'Cleared emergency kill switch',
                      );
                      flash(next ? 'err' : 'ok', `${ch.channel} emergency kill switch ${next ? 'ENGAGED' : 'CLEARED'}.`);
                      void load();
                    }}
                    className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                      ch.isForcedDisabled
                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                        : 'bg-red-600 text-white hover:bg-red-700'
                    }`}
                  >
                    {ch.isForcedDisabled ? 'Restore Channel' : 'Emergency Disable'}
                  </button>
                </div>
              </div>

              <div className="mt-3 grid grid-cols-1 gap-3 md:grid-cols-4">
                <Field
                  name="Daily Platform Limit"
                  type="number"
                  value={String(ch.dailyLimit ?? '')}
                  onChange={(v) => void updateField(ch, { dailyLimit: v ? Number(v) : null })}
                />
                <Field
                  name="Monthly Limit"
                  type="number"
                  value={String(ch.monthlyLimit ?? '')}
                  onChange={(v) => void updateField(ch, { monthlyLimit: v ? Number(v) : null })}
                />
                <Field
                  name="Rate Limit / Min"
                  type="number"
                  value={String(ch.rateLimitPerMinute ?? '')}
                  onChange={(v) => void updateField(ch, { rateLimitPerMinute: v ? Number(v) : null })}
                />
                <Choice
                  name="Quota Exhausted Action"
                  value={ch.quotaExhaustedAction || 'BLOCK'}
                  onChange={(v) => void updateField(ch, { quotaExhaustedAction: v })}
                  options={[
                    ['BLOCK', 'Block delivery'],
                    ['FALLBACK_IN_APP', 'Fallback to In-App'],
                    ['NOTIFY_ADMIN', 'Notify Admin'],
                  ]}
                />
              </div>
            </div>
          ))}
        </div>
      </LoadState>
    </Panel>
  );
}

function SmtpSection({ flash }: { flash: (t: 'ok' | 'err' | 'info', m: string) => void }) {
  const [siteName, setSiteName] = useState('IntellixBot');
  const [providers, setProviders] = useState<any[]>([]);
  const [failures, setFailures] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [testEmailTarget, setTestEmailTarget] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState({
    name: '',
    host: '',
    port: '587',
    encryptionMode: 'STARTTLS',
    username: '',
    password: '',
    senderEmail: '',
    senderName: 'IntellixBot Notifications',
    replyToEmail: '',
    timeoutMs: '10000',
    rateLimitPerMinute: '120',
    dailyLimit: '10000',
    isPrimary: true,
    isFallback: false,
    isEnabled: true,
  });

  const load = async () => {
    setLoading(true);
    try {
      const [list, ov, site] = await Promise.all([
        platformNotificationsApi.listProviders('EMAIL'),
        platformNotificationsApi.getOverview({ channel: 'EMAIL', status: 'FAILED' }),
        saasApi.site().catch(() => null),
      ]);
      if (site?.appName) {
        setSiteName(site.appName);
        setForm((prev) =>
          !prev.senderName || prev.senderName === 'IntellixBot Notifications'
            ? { ...prev, senderName: `${site.appName} Notifications` }
            : prev,
        );
      }
      setProviders(list);
      setFailures(ov?.providerHealth?.recentFailures?.filter((f: any) => f.channel === 'EMAIL') || []);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);

  const resetForm = () => {
    setEditingId(null);
    setForm({
      name: '',
      host: '',
      port: '587',
      encryptionMode: 'STARTTLS',
      username: '',
      password: '',
      senderEmail: '',
      senderName: `${siteName} Notifications`,
      replyToEmail: '',
      timeoutMs: '10000',
      rateLimitPerMinute: '120',
      dailyLimit: '10000',
      isPrimary: false,
      isFallback: false,
      isEnabled: true,
    });
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (editingId) {
        await platformNotificationsApi.updateProvider(editingId, {
          name: form.name,
          isEnabled: form.isEnabled,
          rateLimitPerMinute: Number(form.rateLimitPerMinute || 120),
          dailyLimit: Number(form.dailyLimit || 10000),
          config: {
            host: form.host,
            port: Number(form.port || 587),
            encryptionMode: form.encryptionMode,
            username: form.username,
            senderEmail: form.senderEmail,
            senderName: form.senderName,
            replyToEmail: form.replyToEmail,
            timeoutMs: Number(form.timeoutMs || 10000),
          },
          ...(form.password ? { credentials: { password: form.password } } : {}),
        });
        flash('ok', `Updated SMTP configuration "${form.name}".`);
      } else {
        await platformNotificationsApi.createSmtpProvider({
          name: form.name || 'Custom SMTP Server',
          host: form.host,
          port: Number(form.port || 587),
          encryptionMode: form.encryptionMode,
          username: form.username,
          password: form.password || undefined,
          senderEmail: form.senderEmail,
          senderName: form.senderName,
          replyToEmail: form.replyToEmail,
          timeoutMs: Number(form.timeoutMs || 10000),
          rateLimitPerMinute: Number(form.rateLimitPerMinute || 120),
          dailyLimit: Number(form.dailyLimit || 10000),
          isPrimary: form.isPrimary,
          isFallback: form.isFallback,
          isEnabled: form.isEnabled,
        });
        flash('ok', 'Added new SMTP configuration.');
      }
      resetForm();
      void load();
    } catch (e: any) {
      flash('err', e?.message || 'Failed saving SMTP configuration');
    }
  };

  return (
    <div className="space-y-4">
      <Panel title="Configured SMTP Providers (Primary & Failover)">
        <LoadState loading={loading} error={null} has={providers.length >= 0} onRetry={load}>
          <div className="space-y-3">
            {providers.map((p) => (
              <div key={p.id} className="rounded-xl border border-slate-200 p-4 dark:border-slate-800">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-sm">{p.name}</span>
                      <Status value={p.status} />
                      {p.isPrimary && <span className="rounded bg-indigo-100 px-2 py-0.5 text-xs font-medium text-indigo-700">PRIMARY</span>}
                      {p.isFallback && <span className="rounded bg-amber-100 px-2 py-0.5 text-xs font-medium text-amber-700">FALLBACK</span>}
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Host: {p.config?.host || 'not set'}:{p.config?.port || 587} ({p.config?.encryptionMode || 'STARTTLS'}) · From: {p.config?.senderEmail || '—'} · Stored Secret: {p.credentialHints?.password || 'Not set'}
                    </p>
                    {p.lastError && <p className="mt-1 text-xs text-red-600">Last Error: {p.lastError}</p>}
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      onClick={() => {
                        setEditingId(p.id);
                        setForm({
                          name: p.name,
                          host: p.config?.host || '',
                          port: String(p.config?.port || 587),
                          encryptionMode: p.config?.encryptionMode || 'STARTTLS',
                          username: p.config?.username || '',
                          password: '',
                          senderEmail: p.config?.senderEmail || '',
                          senderName: p.config?.senderName || '',
                          replyToEmail: p.config?.replyToEmail || '',
                          timeoutMs: String(p.config?.timeoutMs || 10000),
                          rateLimitPerMinute: String(p.rateLimitPerMinute || 120),
                          dailyLimit: String(p.dailyLimit || 10000),
                          isPrimary: p.isPrimary,
                          isFallback: p.isFallback,
                          isEnabled: p.isEnabled,
                        });
                      }}
                      className="rounded border px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
                    >
                      Edit / Rotate Credentials
                    </button>
                    <button
                      onClick={async () => {
                        const r = await platformNotificationsApi.testProviderConnection(p.id);
                        flash(r.ok ? 'ok' : 'err', r.message || (r.ok ? 'SMTP connection succeeded' : 'SMTP handshake failed'));
                        void load();
                      }}
                      className="rounded border px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
                    >
                      Test Connection
                    </button>
                    <button
                      onClick={async () => {
                        const r = await platformNotificationsApi.verifySmtpSender(p.id);
                        flash(r.verified ? 'ok' : 'info', r.message);
                      }}
                      className="rounded border px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
                    >
                      Verify Sender DNS
                    </button>
                    <button
                      onClick={async () => {
                        await platformNotificationsApi.toggleProvider(p.id, !p.isEnabled);
                        flash('ok', `${p.name} ${p.isEnabled ? 'disabled' : 'enabled'}.`);
                        void load();
                      }}
                      className="rounded border px-2.5 py-1 text-xs font-medium hover:bg-slate-50"
                    >
                      {p.isEnabled ? 'Disable' : 'Enable'}
                    </button>
                    {!p.isPrimary && (
                      <button
                        onClick={async () => {
                          await platformNotificationsApi.setProviderRole(p.id, 'PRIMARY');
                          flash('ok', `${p.name} set as Primary SMTP provider.`);
                          void load();
                        }}
                        className="rounded border px-2.5 py-1 text-xs font-medium text-indigo-600"
                      >
                        Set Primary
                      </button>
                    )}
                    {!p.isFallback && !p.isPrimary && (
                      <button
                        onClick={async () => {
                          await platformNotificationsApi.setProviderRole(p.id, 'FALLBACK');
                          flash('ok', `${p.name} set as Fallback SMTP provider.`);
                          void load();
                        }}
                        className="rounded border px-2.5 py-1 text-xs font-medium text-amber-600"
                      >
                        Set Fallback
                      </button>
                    )}
                  </div>
                </div>

                <div className="mt-3 flex flex-wrap items-end gap-2 border-t pt-3 dark:border-slate-800">
                  <Field
                    name="Send Test Email To"
                    value={testEmailTarget}
                    onChange={setTestEmailTarget}
                    placeholder="qa@example.com"
                  />
                  <button
                    onClick={async () => {
                      if (!testEmailTarget.trim()) return flash('err', 'Enter recipient email first.');
                      const r = await platformNotificationsApi.sendTestEmail(p.id, testEmailTarget.trim());
                      flash(r.success ? 'ok' : 'err', r.success ? `Accepted by SMTP (${r.providerMessageId || '250 OK'})` : r.errorMessage || 'Test send failed');
                      void load();
                    }}
                    className="rounded-lg bg-slate-900 px-3 py-2 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    Send Test Email
                  </button>
                </div>
              </div>
            ))}
          </div>
        </LoadState>
      </Panel>

      <Panel title={editingId ? 'Edit / Rotate SMTP Provider Credentials' : 'Add SMTP Configuration'}>
        <form onSubmit={handleSave} className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Field name="Configuration Name" value={form.name} onChange={(v) => setForm({ ...form, name: v })} required />
          <Field name="SMTP Host" value={form.host} onChange={(v) => setForm({ ...form, host: v })} placeholder="smtp.mailgun.org" required />
          <Field name="SMTP Port" type="number" value={form.port} onChange={(v) => setForm({ ...form, port: v })} required />
          <Choice
            name="Encryption Mode"
            value={form.encryptionMode}
            onChange={(v) => setForm({ ...form, encryptionMode: v })}
            options={[
              ['SSL_TLS', 'SSL / TLS (Port 465)'],
              ['STARTTLS', 'STARTTLS (Port 587)'],
              ['NONE', 'Plain / Local Dev (Port 1025/2525)'],
            ]}
          />
          <Field name="SMTP Username" value={form.username} onChange={(v) => setForm({ ...form, username: v })} />
          <Field
            name={editingId ? 'New SMTP Password (leave blank to keep current)' : 'SMTP Password'}
            type="password"
            value={form.password}
            onChange={(v) => setForm({ ...form, password: v })}
            placeholder="Encrypted at rest via AES-256-GCM"
          />
          <Field name="Sender Email Address" value={form.senderEmail} onChange={(v) => setForm({ ...form, senderEmail: v })} required />
          <Field name="Sender Display Name" value={form.senderName} onChange={(v) => setForm({ ...form, senderName: v })} />
          <Field name="Reply-To Email Address" value={form.replyToEmail} onChange={(v) => setForm({ ...form, replyToEmail: v })} />
          <Field name="Connection Timeout (ms)" type="number" value={form.timeoutMs} onChange={(v) => setForm({ ...form, timeoutMs: v })} />
          <Field name="Max Rate / Min" type="number" value={form.rateLimitPerMinute} onChange={(v) => setForm({ ...form, rateLimitPerMinute: v })} />
          <Field name="Daily Limit" type="number" value={form.dailyLimit} onChange={(v) => setForm({ ...form, dailyLimit: v })} />
          <div className="col-span-full flex flex-wrap items-center gap-4 pt-2">
            <Check name="Enabled" checked={form.isEnabled} onChange={(v) => setForm({ ...form, isEnabled: v })} />
            {!editingId && (
              <>
                <Check name="Set as Primary" checked={form.isPrimary} onChange={(v) => setForm({ ...form, isPrimary: v })} />
                <Check name="Set as Fallback" checked={form.isFallback} onChange={(v) => setForm({ ...form, isFallback: v })} />
              </>
            )}
            <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-700">
              {editingId ? 'Save Updated Configuration' : 'Save New SMTP Configuration'}
            </button>
            {editingId && (
              <button type="button" onClick={resetForm} className="rounded-lg border px-3 py-2 text-xs">
                Cancel Edit
              </button>
            )}
          </div>
        </form>
      </Panel>

      <Panel title="Recent Email Provider Failures">
        <PlainTable
          empty="No recent email failures."
          rows={failures}
          columns={[
            { key: 'event', name: 'Event', render: (r) => r.eventKey },
            { key: 'code', name: 'Category/Code', render: (r) => `${r.errorCategory || ''} ${r.errorCode || ''}` },
            { key: 'msg', name: 'Error', render: (r) => r.errorMessage },
            { key: 'at', name: 'When', render: (r) => when(r.createdAt) },
          ]}
        />
      </Panel>
    </div>
  );
}

function WhatsAppSection({ flash }: { flash: (t: 'ok' | 'err' | 'info', m: string) => void }) {
  const [provider, setProvider] = useState<any>(null);
  const [webhooks, setWebhooks] = useState<any[]>([]);
  const [syncedTemplates, setSyncedTemplates] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [form, setForm] = useState<any>({});
  const [creds, setCreds] = useState({ accessToken: '', webhookVerifyToken: '', webhookSigningSecret: '' });
  const [testSend, setTestSend] = useState({ toPhone: '', templateName: '', languageCode: 'en', bodyParams: '' });

  const load = async () => {
    setLoading(true);
    try {
      const [list, wh] = await Promise.all([
        platformNotificationsApi.listProviders('WHATSAPP'),
        platformNotificationsApi.listWebhooks({ channel: 'WHATSAPP' }),
      ]);
      const p = list[0];
      setProvider(p);
      setWebhooks(wh?.items || []);
      if (p) {
        setForm({
          name: p.name,
          isEnabled: p.isEnabled,
          rateLimitPerMinute: String(p.rateLimitPerMinute || 60),
          dailyLimit: String(p.dailyLimit || 5000),
          apiBaseUrl: p.config?.apiBaseUrl || 'https://crmapi.intellixapi.com/api/meta',
          apiVersion: p.config?.apiVersion || 'v19.0',
          phoneNumberId: p.config?.phoneNumberId || '',
          wabaId: p.config?.wabaId || '',
          businessId: p.config?.businessId || '',
          senderPhone: p.config?.senderPhone || '',
          defaultLanguage: p.config?.defaultLanguage || 'en',
          timeoutMs: String(p.config?.timeoutMs || 10000),
        });
      }
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);

  const saveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!provider) return;
    try {
      const credentials: Record<string, string> = {};
      if (creds.accessToken.trim()) credentials.accessToken = creds.accessToken.trim();
      if (creds.webhookVerifyToken.trim()) credentials.webhookVerifyToken = creds.webhookVerifyToken.trim();
      if (creds.webhookSigningSecret.trim()) credentials.webhookSigningSecret = creds.webhookSigningSecret.trim();

      await platformNotificationsApi.updateProvider(provider.id, {
        name: form.name,
        isEnabled: form.isEnabled,
        rateLimitPerMinute: Number(form.rateLimitPerMinute || 60),
        dailyLimit: Number(form.dailyLimit || 5000),
        config: {
          apiBaseUrl: form.apiBaseUrl,
          apiVersion: form.apiVersion,
          phoneNumberId: form.phoneNumberId,
          wabaId: form.wabaId,
          businessId: form.businessId,
          senderPhone: form.senderPhone,
          defaultLanguage: form.defaultLanguage,
          timeoutMs: Number(form.timeoutMs || 10000),
        },
        ...(Object.keys(credentials).length ? { credentials } : {}),
      });
      setCreds({ accessToken: '', webhookVerifyToken: '', webhookSigningSecret: '' });
      flash('ok', 'Saved WhatsApp IntellixAPI configuration.');
      void load();
    } catch (err: any) {
      flash('err', err?.message || 'Failed updating WhatsApp config');
    }
  };

  return (
    <LoadState loading={loading} error={null} has={Boolean(provider)} onRetry={load}>
      <div className="space-y-4">
        <Panel
          title="IntellixAPI WhatsApp Business Configuration"
          hint="Authentication OTPs remain isolated on authentication_template; optional workspace notifications never impair OTP sign-in."
          actions={
            provider && (
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={async () => {
                    const r = await platformNotificationsApi.testProviderConnection(provider.id);
                    flash(r.ok ? 'ok' : 'err', r.message);
                    void load();
                  }}
                  className="rounded border px-3 py-1.5 text-xs font-medium"
                >
                  Test API Connection
                </button>
                <button
                  onClick={async () => {
                    const r = await platformNotificationsApi.syncWhatsAppTemplates();
                    setSyncedTemplates(r.templates || []);
                    flash(r.supported ? 'ok' : 'info', r.message);
                  }}
                  className="rounded border px-3 py-1.5 text-xs font-medium"
                >
                  Synchronize Templates
                </button>
              </div>
            )
          }
        >
          <form onSubmit={saveConfig} className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <Field name="Provider Name" value={form.name || ''} onChange={(v) => setForm({ ...form, name: v })} />
            <Field name="API Base URL" value={form.apiBaseUrl || ''} onChange={(v) => setForm({ ...form, apiBaseUrl: v })} />
            <Field name="API Version" value={form.apiVersion || ''} onChange={(v) => setForm({ ...form, apiVersion: v })} />
            <Field name="Phone Number ID" value={form.phoneNumberId || ''} onChange={(v) => setForm({ ...form, phoneNumberId: v })} />
            <Field name="WhatsApp Business Account ID" value={form.wabaId || ''} onChange={(v) => setForm({ ...form, wabaId: v })} />
            <Field name="Business ID" value={form.businessId || ''} onChange={(v) => setForm({ ...form, businessId: v })} />
            <Field name="Sender Phone Number" value={form.senderPhone || ''} onChange={(v) => setForm({ ...form, senderPhone: v })} />
            <Field name="Default Language" value={form.defaultLanguage || 'en'} onChange={(v) => setForm({ ...form, defaultLanguage: v })} />
            <Field name="Request Timeout (ms)" type="number" value={form.timeoutMs || '10000'} onChange={(v) => setForm({ ...form, timeoutMs: v })} />
            <Field name="Rate Limit / Min" type="number" value={form.rateLimitPerMinute || '60'} onChange={(v) => setForm({ ...form, rateLimitPerMinute: v })} />
            <Field name="Daily Message Limit" type="number" value={form.dailyLimit || '5000'} onChange={(v) => setForm({ ...form, dailyLimit: v })} />
            <Field
              name={`Rotate Bearer Access Token (${provider?.credentialHints?.accessToken || 'not set'})`}
              type="password"
              value={creds.accessToken}
              onChange={(v) => setCreds({ ...creds, accessToken: v })}
              placeholder="Leave blank to keep stored secret"
            />
            <Field
              name={`Webhook Verify Token (${provider?.credentialHints?.webhookVerifyToken || 'not set'})`}
              type="password"
              value={creds.webhookVerifyToken}
              onChange={(v) => setCreds({ ...creds, webhookVerifyToken: v })}
            />
            <Field
              name={`Webhook Signing Secret (${provider?.credentialHints?.webhookSigningSecret || 'not set'})`}
              type="password"
              value={creds.webhookSigningSecret}
              onChange={(v) => setCreds({ ...creds, webhookSigningSecret: v })}
            />
            <div className="col-span-full flex flex-wrap items-center gap-4 pt-2">
              <Check name="Enable WhatsApp Notifications" checked={Boolean(form.isEnabled)} onChange={(v) => setForm({ ...form, isEnabled: v })} />
              <button type="submit" className="rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white">
                Save WhatsApp Configuration
              </button>
            </div>
          </form>
        </Panel>

        <Panel title="Send Test Approved WhatsApp Template">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
            <Field name="Recipient E.164 Phone" value={testSend.toPhone} onChange={(v) => setTestSend({ ...testSend, toPhone: v })} placeholder="919876543210" />
            <Field name="Approved Template Name" value={testSend.templateName} onChange={(v) => setTestSend({ ...testSend, templateName: v })} placeholder="task_notification_utility" />
            <Field name="Language" value={testSend.languageCode} onChange={(v) => setTestSend({ ...testSend, languageCode: v })} />
            <Field name="Body Params (comma separated)" value={testSend.bodyParams} onChange={(v) => setTestSend({ ...testSend, bodyParams: v })} placeholder="John, PROJ-101" />
          </div>
          <button
            onClick={async () => {
              const r = await platformNotificationsApi.sendTestWhatsAppTemplate({
                toPhone: testSend.toPhone,
                templateName: testSend.templateName,
                languageCode: testSend.languageCode,
                bodyParams: testSend.bodyParams ? testSend.bodyParams.split(',').map((s) => s.trim()) : [],
              });
              flash(r.success ? 'ok' : 'err', r.success ? `Accepted (${r.providerMessageId || 'OK'})` : r.errorMessage || 'Failed');
            }}
            className="mt-3 rounded-lg bg-slate-900 px-3 py-2 text-xs font-semibold text-white"
          >
            Send Test Template Message
          </button>
        </Panel>

        {syncedTemplates.length > 0 && (
          <Panel title="Synced Provider Templates">
            <PlainTable
              empty="No synced templates."
              rows={syncedTemplates}
              columns={[
                { key: 'name', name: 'Template Name', render: (r) => r.name },
                { key: 'lang', name: 'Lang', render: (r) => r.language },
                { key: 'cat', name: 'Category', render: (r) => r.category },
                { key: 'status', name: 'Approval', render: (r) => <Status value={r.status} /> },
              ]}
            />
          </Panel>
        )}

        <Panel title="Inbound WhatsApp Webhook Events (Delivery Status & Opt-Outs)">
          <PlainTable
            empty="No WhatsApp webhook callbacks recorded yet."
            rows={webhooks}
            columns={[
              { key: 'type', name: 'Event', render: (r) => r.eventType },
              { key: 'status', name: 'Message Status', render: (r) => <Status value={r.status || 'INFO'} /> },
              { key: 'mid', name: 'Provider ID', render: (r) => r.providerMessageId || '—' },
              { key: 'proc', name: 'Processing', render: (r) => <Status value={r.processingStatus} /> },
              { key: 'at', name: 'Received', render: (r) => when(r.createdAt) },
            ]}
          />
        </Panel>
      </div>
    </LoadState>
  );
}

function PushSection({ flash }: { flash: (t: 'ok' | 'err' | 'info', m: string) => void }) {
  const [providers, setProviders] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [webForm, setWebForm] = useState({ subject: 'mailto:support@taskflow.local', publicKey: '', privateKey: '', isEnabled: false });
  const [mobileForm, setMobileForm] = useState({
    credentialMode: 'SERVICE_ACCOUNT',
    environment: 'production',
    projectId: '',
    serviceAccountEmail: '',
    serviceAccountJson: '',
    androidChannelId: 'general',
    defaultTtlSeconds: '86400',
    isEnabled: false,
  });
  const [mobileBusy, setMobileBusy] = useState<'' | 'save' | 'verify' | 'test'>('');
  const [testResults, setTestResults] = useState<Array<{ deviceId: string; platform: string; deviceName: string | null; ok: boolean; message?: string }>>([]);

  const load = async () => {
    setLoading(true);
    try {
      const [webList, mobList] = await Promise.all([
        platformNotificationsApi.listProviders('WEB_PUSH'),
        platformNotificationsApi.listProviders('MOBILE_PUSH'),
      ]);
      const all = [...webList, ...mobList];
      setProviders(all);
      const wp = webList[0];
      if (wp) {
        setWebForm({ subject: wp.config?.subject || '', publicKey: wp.config?.publicKey || '', privateKey: '', isEnabled: wp.isEnabled });
      }
      const mp = mobList[0];
      if (mp) {
        setMobileForm({
          credentialMode: mp.config?.credentialMode || 'SERVICE_ACCOUNT',
          environment: mp.config?.environment || 'production',
          projectId: mp.config?.projectId || '',
          serviceAccountEmail: mp.config?.serviceAccountEmail || '',
          serviceAccountJson: '',
          androidChannelId: mp.config?.androidChannelId || 'general',
          defaultTtlSeconds: String(mp.config?.defaultTtlSeconds ?? 86400),
          isEnabled: mp.isEnabled,
        });
      }
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(); }, []);

  const wp = providers.find((p) => p.channel === 'WEB_PUSH');
  const mp = providers.find((p) => p.channel === 'MOBILE_PUSH');

  return (
    <LoadState loading={loading} error={null} has={providers.length > 0} onRetry={load}>
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Panel
          title="Web Push (VAPID RFC 8291/8292)"
          hint="Stays disabled until VAPID keys and client browser push registrations are configured."
          actions={
            <button
              onClick={async () => {
                const res = await platformNotificationsApi.generateVapidKeys();
                flash('ok', `Generated new VAPID P-256 keypair (Public: ${res.publicKey?.slice(0, 18)}...)`);
                void load();
              }}
              className="rounded border px-2.5 py-1 text-xs font-medium"
            >
              Generate VAPID Keypair
            </button>
          }
        >
          <div className="space-y-3">
            <Facts items={[['Status', wp?.status || 'DISABLED'], ['Private Key', wp?.credentialHints?.privateKey || 'Not set']]} />
            <Field name="VAPID Subject (mailto: or https://)" value={webForm.subject} onChange={(v) => setWebForm({ ...webForm, subject: v })} />
            <Field name="VAPID Public Key" value={webForm.publicKey} onChange={(v) => setWebForm({ ...webForm, publicKey: v })} />
            <Field name="VAPID Private Key (leave blank to keep)" type="password" value={webForm.privateKey} onChange={(v) => setWebForm({ ...webForm, privateKey: v })} />
            <Check name="Enable Web Push Channel" checked={webForm.isEnabled} onChange={(v) => setWebForm({ ...webForm, isEnabled: v })} />
            <button
              onClick={async () => {
                if (!wp) return;
                await platformNotificationsApi.updateProvider(wp.id, {
                  isEnabled: webForm.isEnabled,
                  config: { subject: webForm.subject, publicKey: webForm.publicKey },
                  ...(webForm.privateKey ? { credentials: { privateKey: webForm.privateKey } } : {}),
                });
                flash('ok', 'Saved Web Push configuration.');
                void load();
              }}
              className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white"
            >
              Save Web Push Config
            </button>
          </div>
        </Panel>

        <Panel
          title="Firebase Cloud Messaging"
          hint="Android and iOS apps (and Chrome) receive push through FCM. iOS needs your APNs key uploaded in the Firebase console."
        >
          <div className="space-y-3">
            <Facts
              items={[
                ['Status', mp?.status || 'DISABLED'],
                ['Private key', mp?.credentialHints?.privateKeyPem || 'Not set'],
                ['Last check', mp?.lastTestedAt ? `${mp.lastTestStatus === 'SUCCESS' ? 'Passed' : 'Failed'} ${new Date(mp.lastTestedAt).toLocaleString()}` : 'Never'],
              ]}
            />
            {mp?.lastError && <p className="rounded bg-red-50 px-2 py-1 text-xs text-red-700 dark:bg-red-950 dark:text-red-300">{mp.lastError}</p>}
            <Choice
              name="Credentials"
              value={mobileForm.credentialMode}
              onChange={(v) => setMobileForm({ ...mobileForm, credentialMode: v })}
              options={[['SERVICE_ACCOUNT', 'Service account key'], ['ADC_METADATA', 'Application Default Credentials (Google Cloud host)']]}
            />
            <Choice
              name="Environment"
              value={mobileForm.environment}
              onChange={(v) => setMobileForm({ ...mobileForm, environment: v })}
              options={[['production', 'Production'], ['staging', 'Staging'], ['development', 'Development']]}
            />
            <Field name="Firebase project ID" value={mobileForm.projectId} onChange={(v) => setMobileForm({ ...mobileForm, projectId: v })} />
            {mobileForm.credentialMode === 'SERVICE_ACCOUNT' && (
              <>
                <Field name="Service account email" value={mobileForm.serviceAccountEmail} onChange={(v) => setMobileForm({ ...mobileForm, serviceAccountEmail: v })} />
                <label className="block text-xs">
                  <span className="mb-1 block font-medium">Service account key file (JSON) — paste to replace the stored key</span>
                  <textarea
                    value={mobileForm.serviceAccountJson}
                    onChange={(e) => setMobileForm({ ...mobileForm, serviceAccountJson: e.target.value })}
                    rows={3}
                    aria-label="Service account key file (JSON)"
                    autoComplete="off"
                    spellCheck={false}
                    placeholder='{"type": "service_account", ...}'
                    className="w-full rounded border border-slate-300 px-2 py-1 font-mono text-[11px] dark:border-slate-700 dark:bg-slate-900"
                  />
                  <span className="mt-1 block text-[11px] text-slate-500">The key is encrypted on the server and never shown again.</span>
                </label>
              </>
            )}
            <Field name="Default Android channel" value={mobileForm.androidChannelId} onChange={(v) => setMobileForm({ ...mobileForm, androidChannelId: v })} />
            <Field name="Default time to live (seconds)" value={mobileForm.defaultTtlSeconds} onChange={(v) => setMobileForm({ ...mobileForm, defaultTtlSeconds: v })} />
            <Check name="Enable mobile push" checked={mobileForm.isEnabled} onChange={(v) => setMobileForm({ ...mobileForm, isEnabled: v })} />
            <div className="flex flex-wrap gap-2">
              <button
                disabled={!mp || mobileBusy !== ''}
                onClick={async () => {
                  if (!mp) return;
                  setMobileBusy('save');
                  try {
                    await platformNotificationsApi.updateProvider(mp.id, {
                      isEnabled: mobileForm.isEnabled,
                      config: {
                        providerType: 'FCM',
                        credentialMode: mobileForm.credentialMode,
                        environment: mobileForm.environment,
                        projectId: mobileForm.projectId.trim(),
                        serviceAccountEmail: mobileForm.serviceAccountEmail.trim(),
                        androidChannelId: mobileForm.androidChannelId.trim(),
                        defaultTtlSeconds: Number(mobileForm.defaultTtlSeconds) || 86400,
                      },
                      ...(mobileForm.serviceAccountJson.trim() ? { credentials: { serviceAccountJson: mobileForm.serviceAccountJson.trim() } } : {}),
                    });
                    flash('ok', 'Saved Firebase settings.');
                    void load();
                  } catch (e: any) {
                    flash('err', e?.message || 'Firebase settings could not be saved.');
                  } finally {
                    setMobileBusy('');
                  }
                }}
                className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white disabled:opacity-60"
              >
                {mobileBusy === 'save' ? 'Saving…' : 'Save'}
              </button>
              <button
                disabled={!mp || mobileBusy !== ''}
                onClick={async () => {
                  if (!mp) return;
                  setMobileBusy('verify');
                  try {
                    const r = await platformNotificationsApi.testProviderConnection(mp.id);
                    flash(r.ok ? 'ok' : 'err', r.message || (r.ok ? 'Firebase accepted the credentials.' : 'Firebase rejected the credentials.'));
                    void load();
                  } catch (e: any) {
                    flash('err', e?.message || 'Connection check failed.');
                  } finally {
                    setMobileBusy('');
                  }
                }}
                className="rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-60"
              >
                {mobileBusy === 'verify' ? 'Checking…' : 'Check connection'}
              </button>
              <button
                disabled={!mp || mobileBusy !== ''}
                onClick={async () => {
                  if (!mp) return;
                  setMobileBusy('test');
                  try {
                    const r = await platformNotificationsApi.sendTestPush(mp.id);
                    setTestResults(r.results || []);
                    flash(r.ok ? 'ok' : 'err', r.message);
                  } catch (e: any) {
                    flash('err', e?.message || 'Test push failed.');
                  } finally {
                    setMobileBusy('');
                  }
                }}
                className="rounded-lg border px-3 py-2 text-xs font-medium disabled:opacity-60"
              >
                {mobileBusy === 'test' ? 'Sending…' : 'Send test to my devices'}
              </button>
            </div>
            {testResults.length > 0 && (
              <ul className="space-y-1 text-xs">
                {testResults.map((t) => (
                  <li key={t.deviceId} className="flex justify-between gap-2">
                    <span>{t.deviceName || t.platform}</span>
                    <span className={t.ok ? 'text-emerald-600' : 'text-red-600'}>{t.message || (t.ok ? 'Accepted' : 'Failed')}</span>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-[11px] text-slate-500">
              "Accepted" means Firebase took the message. A push counts as delivered only when the app confirms it arrived.
            </p>
          </div>
        </Panel>
      </div>
    </LoadState>
  );
}

function EventsSection({ flash }: { flash: (t: 'ok' | 'err' | 'info', m: string) => void }) {
  const [events, setEvents] = useState<any[]>([]);
  const [moduleFilter, setModuleFilter] = useState('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setEvents(await platformNotificationsApi.listEvents({ module: moduleFilter, search }));
    } finally {
      setLoading(false);
    }
  }, [moduleFilter, search]);

  useEffect(() => { void load(); }, [load]);

  return (
    <Panel title="Global Notification Event Registry">
      <div className="mb-3 grid grid-cols-1 gap-3 md:grid-cols-3">
        <Field name="Search Events" value={search} onChange={setSearch} placeholder="Search event key or title..." />
        <Choice
          name="Module"
          value={moduleFilter}
          onChange={setModuleFilter}
          options={[
            ['', 'All Modules'],
            ['TASKS', 'Tasks'],
            ['APPROVALS', 'Approvals'],
            ['PROJECTS', 'Projects'],
            ['DEPARTMENTS_EMPLOYEES', 'Departments & Employees'],
            ['IDEAS', 'Ideas'],
            ['REPORTS', 'Reports'],
            ['WORKSPACE_ACCOUNT', 'Workspace & Account'],
          ]}
        />
      </div>
      <LoadState loading={loading} error={null} has={events.length > 0} onRetry={load}>
        <PlainTable
          empty="No events match filter."
          rows={events}
          columns={[
            { key: 'name', name: 'Event', render: (e) => <div><div className="font-medium">{e.displayName}</div><div className="text-xs text-slate-500">{e.eventKey} · {e.module}</div></div> },
            { key: 'prio', name: 'Default Priority', render: (e) => <Status value={e.defaultPriority} /> },
            { key: 'enabled', name: 'Global Active', render: (e) => <Check name="" checked={e.isPlatformEnabled} onChange={async (v) => { await platformNotificationsApi.updateEvent(e.eventKey, { isPlatformEnabled: v }); flash('ok', `${e.eventKey} ${v ? 'enabled' : 'disabled'}.`); void load(); }} /> },
            { key: 'mand', name: 'Mandatory', render: (e) => <Check name="" checked={e.isPlatformMandatory} onChange={async (v) => { await platformNotificationsApi.updateEvent(e.eventKey, { isPlatformMandatory: v, classification: v ? 'MANDATORY' : 'OPTIONAL' }); flash('ok', `${e.eventKey} mandatory set to ${v}.`); void load(); }} /> },
          ]}
        />
      </LoadState>
    </Panel>
  );
}

function TemplatesSection({ flash }: { flash: (t: 'ok' | 'err' | 'info', m: string) => void }) {
  const [templates, setTemplates] = useState<any[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [preview, setPreview] = useState<any>(null);
  const [form, setForm] = useState({
    eventKey: 'task.assigned',
    channel: 'EMAIL',
    language: 'en',
    name: 'Task Assigned Template',
    subject: '[{{workspace_name}}] Assigned to {{task_key}}: {{task_title}}',
    titleTemplate: 'Assigned: {{task_title}}',
    bodyTemplate: '{{actor_name}} assigned you to {{task_key}}: {{task_title}}.',
    htmlBody: '',
    providerTemplateName: '',
    providerCategory: 'UTILITY',
    providerApprovalStatus: 'APPROVED',
    isLocked: false,
  });

  const load = async () => {
    const [t, ev] = await Promise.all([
      platformNotificationsApi.listTemplates({ scopeKey: 'PLATFORM' }),
      platformNotificationsApi.listEvents(),
    ]);
    setTemplates(t);
    setEvents(ev);
  };
  useEffect(() => { void load(); }, []);

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      <Panel title="Create / Update Global Template">
        <div className="space-y-3">
          <Choice
            name="Notification Event"
            value={form.eventKey}
            onChange={(v) => setForm({ ...form, eventKey: v })}
            options={events.map((e) => [e.eventKey, `${e.displayName} (${e.eventKey})`])}
          />
          <div className="grid grid-cols-2 gap-3">
            <Choice
              name="Channel"
              value={form.channel}
              onChange={(v) => setForm({ ...form, channel: v })}
              options={[
                ['EMAIL', 'Email (SMTP HTML/Text)'],
                ['WHATSAPP', 'WhatsApp (Approved Template)'],
                ['IN_APP', 'In-App Inbox'],
                ['WEB_PUSH', 'Web Push'],
                ['MOBILE_PUSH', 'Mobile Push'],
              ]}
            />
            <Field name="Language" value={form.language} onChange={(v) => setForm({ ...form, language: v })} />
          </div>
          <Field name="Template Name" value={form.name} onChange={(v) => setForm({ ...form, name: v })} />
          {form.channel === 'EMAIL' && (
            <>
              <Field name="Email Subject" value={form.subject} onChange={(v) => setForm({ ...form, subject: v })} />
              <Field name="Custom HTML Body (optional)" rows={3} value={form.htmlBody} onChange={(v) => setForm({ ...form, htmlBody: v })} />
            </>
          )}
          {form.channel === 'WHATSAPP' && (
            <>
              <Field name="IntellixAPI Approved Template Name" value={form.providerTemplateName} onChange={(v) => setForm({ ...form, providerTemplateName: v })} placeholder="e.g. task_assigned_utility" />
              <Check name="Lock Body Against Workspace Overrides" checked={form.isLocked} onChange={(v) => setForm({ ...form, isLocked: v })} />
            </>
          )}
          <Field name="Title / Header Template" value={form.titleTemplate} onChange={(v) => setForm({ ...form, titleTemplate: v })} />
          <Field name="Body Template" rows={3} value={form.bodyTemplate} onChange={(v) => setForm({ ...form, bodyTemplate: v })} />
          <div className="flex flex-wrap gap-2">
            <button
              onClick={async () => {
                try {
                  await platformNotificationsApi.upsertTemplate(form);
                  flash('ok', 'Saved global template (version snapshot archived).');
                  void load();
                } catch (e: any) {
                  flash('err', e?.message || 'Failed saving template');
                }
              }}
              className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white"
            >
              Save Template
            </button>
            <button
              onClick={async () => {
                const res = await platformNotificationsApi.previewTemplate({ eventKey: form.eventKey, channel: form.channel, language: form.language });
                setPreview(res);
              }}
              className="rounded-lg border px-3 py-2 text-xs font-medium"
            >
              Render Sample Preview
            </button>
          </div>
        </div>
      </Panel>

      <div className="space-y-4">
        <Panel title="Existing Global Templates">
          <PlainTable
            empty="No custom platform templates saved yet (registry defaults active)."
            rows={templates}
            columns={[
              { key: 'name', name: 'Template', render: (t) => <div><div className="font-medium">{t.name}</div><div className="text-xs text-slate-500">{t.eventKey} · {t.channel} ({t.language})</div></div> },
              { key: 'ver', name: 'Version', render: (t) => `v${t.activeVersion}` },
              { key: 'load', name: '', render: (t) => <button onClick={() => setForm({ ...form, ...t })} className="text-xs text-indigo-600 underline">Edit</button> },
            ]}
          />
        </Panel>
        {preview && (
          <Panel title="Rendered Preview">
            <Facts items={[['Subject', preview.subject || '—'], ['Title', preview.title || '—'], ['Body', preview.body || '—'], ['Deep Link', preview.deepLink || '—']]} />
          </Panel>
        )}
      </div>
    </div>
  );
}

function WorkspacePoliciesSection({ flash }: { flash: (t: 'ok' | 'err' | 'info', m: string) => void }) {
  const [data, setData] = useState<any>(null);
  const [search, setSearch] = useState('');
  const [selectedWs, setSelectedWs] = useState<any>(null);
  const [ov, setOv] = useState({ channel: 'WHATSAPP', isAvailableToWorkspace: true, isForcedDisabled: false, dailyLimit: '', monthlyLimit: '' });

  const load = useCallback(async () => {
    setData(await platformNotificationsApi.listWorkspacePolicies({ search }));
  }, [search]);
  useEffect(() => { void load(); }, [load]);

  return (
    <Panel title="Per-Workspace Notification Channel Policies & Overrides">
      <div className="mb-3 max-w-sm">
        <Field name="Search Workspaces" value={search} onChange={setSearch} placeholder="Filter by workspace name..." />
      </div>
      <PlainTable
        empty="No workspaces found."
        rows={data?.items || []}
        onRow={(r) => setSelectedWs(r)}
        columns={[
          { key: 'ws', name: 'Workspace', render: (r) => <div><div className="font-medium">{r.workspace.name}</div><div className="text-xs text-slate-500">{r.workspace.timezone} · {r.workspace.status}</div></div> },
          { key: 'ov', name: 'Overrides', render: (r) => (r.channelConfigs || []).map((c: any) => `${c.channel}:${c.isForcedDisabled ? 'LOCKED' : c.isAvailableToWorkspace ? 'OK' : 'RESTRICTED'}`).join(', ') || 'Platform defaults' },
          { key: 'act', name: '', render: (r) => <button onClick={() => setSelectedWs(r)} className="text-xs text-indigo-600 underline">Configure</button> },
        ]}
      />
      {selectedWs && (
        <Drawer title={`Workspace Policy: ${selectedWs.workspace.name}`} onClose={() => setSelectedWs(null)}>
          <div className="space-y-3">
            <Choice
              name="Channel"
              value={ov.channel}
              onChange={(v) => setOv({ ...ov, channel: v })}
              options={[['EMAIL', 'Email'], ['WHATSAPP', 'WhatsApp'], ['IN_APP', 'In-App'], ['WEB_PUSH', 'Web Push'], ['MOBILE_PUSH', 'Mobile Push']]}
            />
            <Check name="Available to Workspace" checked={ov.isAvailableToWorkspace} onChange={(v) => setOv({ ...ov, isAvailableToWorkspace: v })} />
            <Check name="Force Lock Channel Disabled" checked={ov.isForcedDisabled} onChange={(v) => setOv({ ...ov, isForcedDisabled: v })} />
            <Field name="Daily Workspace Quota Override" type="number" value={ov.dailyLimit} onChange={(v) => setOv({ ...ov, dailyLimit: v })} />
            <Field name="Monthly Workspace Quota Override" type="number" value={ov.monthlyLimit} onChange={(v) => setOv({ ...ov, monthlyLimit: v })} />
            <button
              onClick={async () => {
                await platformNotificationsApi.updateWorkspacePolicy(selectedWs.workspace.id, {
                  channel: ov.channel,
                  isAvailableToWorkspace: ov.isAvailableToWorkspace,
                  isForcedDisabled: ov.isForcedDisabled,
                  dailyLimit: ov.dailyLimit ? Number(ov.dailyLimit) : null,
                  monthlyLimit: ov.monthlyLimit ? Number(ov.monthlyLimit) : null,
                });
                flash('ok', `Saved ${ov.channel} policy for ${selectedWs.workspace.name}.`);
                setSelectedWs(null);
                void load();
              }}
              className="rounded-lg bg-indigo-600 px-3 py-2 text-xs font-semibold text-white"
            >
              Save Workspace Override
            </button>
          </div>
        </Drawer>
      )}
    </Panel>
  );
}

function UsageSection() {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    void platformNotificationsApi.getUsage().then(setData);
  }, []);
  return (
    <Panel title="Daily & Monthly Usage Counters Across Channels & Workspaces">
      <PlainTable
        empty="No usage counters recorded yet."
        rows={data?.rows || []}
        columns={[
          { key: 'scope', name: 'Workspace / Scope', render: (r) => r.workspace?.name || r.scopeKey },
          { key: 'period', name: 'Period', render: (r) => `${r.periodType} (${r.periodKey})` },
          { key: 'channel', name: 'Channel', render: (r) => r.channel },
          { key: 'sent', name: 'Sent', render: (r) => num(r.sentCount) },
          { key: 'deliv', name: 'Delivered', render: (r) => num(r.deliveredCount) },
          { key: 'fail', name: 'Failed', render: (r) => num(r.failedCount) },
          { key: 'limit', name: 'Limit', render: (r) => (r.limitValue !== null ? num(r.limitValue) : 'Unlimited') },
        ]}
      />
    </Panel>
  );
}

function QueueSection({ flash }: { flash: (t: 'ok' | 'err' | 'info', m: string) => void }) {
  const [data, setData] = useState<any>(null);
  const load = async () => {
    setData(await platformNotificationsApi.listQueue());
  };
  useEffect(() => { void load(); }, []);

  return (
    <div className="space-y-4">
      <Panel
        title="Pending, Scheduled & Retrying Queue"
        actions={
          <button
            onClick={async () => {
              const r = await platformNotificationsApi.processQueueNow();
              flash('ok', `Processed ${r.processedDeliveries} deliveries, ${r.processedSchedules} schedules, ${r.processedEscalations} escalations.`);
              void load();
            }}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white"
          >
            Process Queue Now
          </button>
        }
      >
        <PlainTable
          empty="Notification queue is empty."
          rows={data?.items || []}
          columns={[
            { key: 'ev', name: 'Event', render: (r) => `${r.eventKey} · ${r.channel}` },
            { key: 'dest', name: 'Recipient', render: (r) => r.recipientMasked },
            { key: 'status', name: 'Status', render: (r) => <Status value={r.status} /> },
            { key: 'retry', name: 'Retries', render: (r) => `${r.retryCount}/${r.maxRetries}` },
            { key: 'sched', name: 'Next Run', render: (r) => when(r.nextRetryAt || r.scheduledFor || r.createdAt) },
            { key: 'act', name: '', render: (r) => (
              <div className="flex gap-2">
                <button onClick={async () => { await platformNotificationsApi.retryDelivery(r.id); void load(); }} className="text-xs text-indigo-600 underline">Send Now</button>
                <button onClick={async () => { await platformNotificationsApi.cancelDelivery(r.id, 'Cancelled from Queue view'); void load(); }} className="text-xs text-red-600 underline">Cancel</button>
              </div>
            ) },
          ]}
        />
      </Panel>
    </div>
  );
}

function DeliveriesSection({ flash, failedOnly }: { flash: (t: 'ok' | 'err' | 'info', m: string) => void; failedOnly: boolean }) {
  const [data, setData] = useState<any>(null);
  const [selected, setSelected] = useState<any>(null);
  const [filters, setFilters] = useState({ channel: '', status: failedOnly ? 'FAILED' : '', search: '' });

  const load = useCallback(async () => {
    setData(await platformNotificationsApi.listDeliveries({ ...filters, ...(failedOnly ? { status: 'FAILED' } : {}) }));
  }, [filters, failedOnly]);
  useEffect(() => { void load(); }, [load]);

  return (
    <Panel
      title={failedOnly ? 'Failed Notifications & Dead-Letter Recovery' : 'Global Notification Delivery Logs'}
      actions={
        failedOnly && (
          <button
            onClick={async () => {
              const r = await platformNotificationsApi.bulkRetryFailed({ channel: filters.channel || undefined });
              flash('ok', `Bulk retried ${r.retried} failed deliveries.`);
              void load();
            }}
            className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white"
          >
            Bulk Retry Failed
          </button>
        )
      }
    >
      <div className="mb-3 grid grid-cols-1 gap-3 md:grid-cols-3">
        <Field name="Search Masked Recipient / Message ID / Event" value={filters.search} onChange={(v) => setFilters({ ...filters, search: v })} />
        <Choice
          name="Channel"
          value={filters.channel}
          onChange={(v) => setFilters({ ...filters, channel: v })}
          options={[['', 'All'], ['IN_APP', 'In-App'], ['EMAIL', 'Email'], ['WHATSAPP', 'WhatsApp'], ['WEB_PUSH', 'Web Push'], ['MOBILE_PUSH', 'Mobile Push']]}
        />
        {!failedOnly && (
          <Choice
            name="Status"
            value={filters.status}
            onChange={(v) => setFilters({ ...filters, status: v })}
            options={[['', 'All'], ['ACCEPTED', 'Accepted (SMTP/API)'], ['SENT', 'Sent'], ['DELIVERED', 'Delivered'], ['READ', 'Read'], ['FAILED', 'Failed'], ['RETRYING', 'Retrying'], ['SUPPRESSED', 'Suppressed'], ['UNKNOWN_OUTCOME', 'Outcome unknown']]}
          />
        )}
      </div>

      <PlainTable
        empty={failedOnly ? 'No failed deliveries! All channels healthy.' : 'No delivery records match filters.'}
        rows={data?.items || []}
        onRow={(r) => setSelected(r)}
        columns={[
          { key: 'ev', name: 'Event & Channel', render: (r) => <div><div className="font-medium">{r.eventKey}</div><div className="text-xs text-slate-500">{r.channel} · {r.recipientMasked}</div></div> },
          { key: 'status', name: 'Status', render: (r) => <Status value={r.status} /> },
          { key: 'err', name: 'Message / Error', render: (r) => r.errorMessage || r.providerMessageId || '—' },
          { key: 'at', name: 'Created', render: (r) => when(r.createdAt) },
          { key: 'act', name: '', render: (r) => (
            <button onClick={async (e) => { e.stopPropagation(); await platformNotificationsApi.retryDelivery(r.id); flash('ok', 'Retried delivery.'); void load(); }} className="text-xs text-indigo-600 underline">
              Retry
            </button>
          ) },
        ]}
      />

      {selected && (
        <Drawer title={`Delivery ${selected.id.slice(0, 8)}`} subtitle={`${selected.eventKey} · ${selected.channel}`} onClose={() => setSelected(null)}>
          <div className="space-y-4">
            <Facts
              items={[
                ['Status', <Status key="s" value={selected.status} />],
                ['Recipient (Masked)', selected.recipientMasked],
                ['Provider Key', selected.providerKey || '—'],
                ['Provider Message ID', selected.providerMessageId || '—'],
                ['Error Category', selected.errorCategory || '—'],
                ['Error Detail', selected.errorMessage || '—'],
                ['Sent At', selected.sentAt ? when(selected.sentAt) : '—'],
                ['Delivered At', selected.deliveredAt ? when(selected.deliveredAt) : '—'],
              ]}
            />
            <Panel title="Delivery Attempts">
              <PlainTable
                empty="No external provider attempts recorded."
                rows={selected.attempts || []}
                columns={[
                  { key: 'n', name: '#', render: (a) => a.attemptNumber },
                  { key: 'st', name: 'Outcome', render: (a) => <Status value={a.status} /> },
                  { key: 'code', name: 'Code', render: (a) => a.responseCode || '—' },
                  { key: 'dur', name: 'Duration', render: (a) => (a.durationMs ? `${a.durationMs}ms` : '—') },
                ]}
              />
            </Panel>
          </div>
        </Drawer>
      )}
    </Panel>
  );
}

function SystemSettingsSection({ flash }: { flash: (t: 'ok' | 'err' | 'info', m: string) => void }) {
  const [s, setS] = useState<any>(null);

  useEffect(() => {
    void platformNotificationsApi.getSystemSettings().then(setS);
  }, []);

  if (!s) return <div className="text-xs text-slate-500">Loading settings...</div>;

  return (
    <Panel
      title="Global System Retention, Retry, Quiet Hours & Consent Rules"
      actions={
        <button
          onClick={async () => {
            const res = await platformNotificationsApi.purgeRetention();
            flash('ok', `Purged ${res.deletedDeliveries} settled delivery logs & ${res.deletedNotifications} expired notifications.`);
          }}
          className="rounded border px-3 py-1.5 text-xs font-medium"
        >
          Run Retention Purge Now
        </button>
      }
    >
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <Field name="Log Retention (Days)" type="number" value={String(s.defaultRetentionDays)} onChange={(v) => setS({ ...s, defaultRetentionDays: Number(v) })} />
        <Field name="Max Queue Batch Size" type="number" value={String(s.maxQueueBatchSize)} onChange={(v) => setS({ ...s, maxQueueBatchSize: Number(v) })} />
        <Field name="Max Retry Attempts" type="number" value={String(s.maxRetryAttempts)} onChange={(v) => setS({ ...s, maxRetryAttempts: Number(v) })} />
        <Field name="Base Backoff (Seconds)" type="number" value={String(s.retryBaseBackoffSeconds)} onChange={(v) => setS({ ...s, retryBaseBackoffSeconds: Number(v) })} />
        <Field name="Max Quiet Hours Defer (Hours)" type="number" value={String(s.quietHoursMaxDeferHours)} onChange={(v) => setS({ ...s, quietHoursMaxDeferHours: Number(v) })} />
        <Field name="Default Digest Send Time (HH:mm)" value={s.defaultDigestTime} onChange={(v) => setS({ ...s, defaultDigestTime: v })} />
      </div>
      <div className="mt-4 space-y-2">
        <Check name="Enforce WhatsApp Consent / Opt-Out Preferences" checked={Boolean(s.requireWhatsAppConsent)} onChange={(v) => setS({ ...s, requireWhatsAppConsent: v })} />
        <Check name="Include Email Preference / Unsubscribe Footer Links" checked={Boolean(s.includeEmailUnsubscribeLink)} onChange={(v) => setS({ ...s, includeEmailUnsubscribeLink: v })} />
        <Check name="Allow Workspaces to Customize Email & In-App Templates" checked={Boolean(s.allowWorkspaceTemplates)} onChange={(v) => setS({ ...s, allowWorkspaceTemplates: v })} />
      </div>
      <button
        onClick={async () => {
          await platformNotificationsApi.updateSystemSettings(s);
          flash('ok', 'Saved global notification system settings.');
        }}
        className="mt-4 rounded-lg bg-indigo-600 px-4 py-2 text-xs font-semibold text-white"
      >
        Save System Settings
      </button>
    </Panel>
  );
}

function AuditLogsSection() {
  const [data, setData] = useState<any>(null);
  useEffect(() => {
    void platformNotificationsApi.listAuditLogs().then(setData);
  }, []);
  return (
    <Panel title="Notification System Configuration Audit Trail">
      <PlainTable
        empty="No configuration audit logs recorded yet."
        rows={data?.items || []}
        columns={[
          { key: 'act', name: 'Action', render: (r) => <div><div className="font-medium">{r.action}</div><div className="text-xs text-slate-500">{r.scope} · {r.targetType}:{r.targetId}</div></div> },
          { key: 'actor', name: 'Actor', render: (r) => r.actorLabel || r.actorUserId || 'System' },
          { key: 'reason', name: 'Reason', render: (r) => r.reason || '—' },
          { key: 'at', name: 'Timestamp', render: (r) => when(r.createdAt) },
        ]}
      />
    </Panel>
  );
}
