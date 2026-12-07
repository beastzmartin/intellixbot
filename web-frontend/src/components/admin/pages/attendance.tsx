'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { useAdminAccess } from '@/components/admin/AdminShell';
import { Check, Choice, Facts, Field, LoadState, PageHeader, Panel, PlainTable, Stat, Status, adminSend, useAdmin } from '@/components/admin/kit';
import { money, num } from '@/lib/admin/format';

interface AttendancePlatformOverview {
  config: {
    enabled: boolean;
    allowedMethods: string[];
    availableMethods: string[];
    defaultOfflineMaxHours: number;
    locationConsentRequired: boolean;
    maxLocationRetentionDays: number;
    expiredAccess: 'INHERIT' | 'READ_ONLY' | 'BLOCKED';
  };
  billingModule: {
    id: string;
    code: string;
    name: string;
    status: string;
    currency: string;
    baseMonthlyMinor: number | null;
    seatMonthlyMinor: number | null;
    entitlementKeys: string[];
    activeSubscriptions: number;
  } | null;
  flags: Array<{ id: string; key: string; name: string; mode: string; isModule: boolean }>;
  usageRates: Array<{ id: string; metric: string; currency: string; amountMinor: number; unitSize: number; isActive: boolean; restrictWhenEmpty: boolean }>;
  telemetry: {
    workspacesWithAttendance: number;
    activeDevices: number;
    punches30d: number;
    regularizations30d: number;
    outboxEvents30d: number;
    notifications30d: number;
  };
}

const METHOD_LABELS: Record<string, string> = {
  WEB: 'Web Clock-In',
  MOBILE: 'Mobile Check-In',
  GPS: 'GPS & Geofencing',
  QR: 'Office Kiosk QR',
  SELFIE: 'Selfie Proof',
  OFFLINE_SYNC: 'Offline Queue Sync',
  MANUAL: 'Manual Entry',
  BIOMETRIC_WEBHOOK: 'Biometric Device Webhooks',
};

export function AttendanceAdminPage() {
  const me = useAdminAccess();
  const canManage = me.can('settings.manage');
  const ov = useAdmin<AttendancePlatformOverview>('/attendance/overview');

  const [enabled, setEnabled] = useState(true);
  const [allowedMethods, setAllowedMethods] = useState<string[]>([]);
  const [offlineMaxHours, setOfflineMaxHours] = useState('72');
  const [consentRequired, setConsentRequired] = useState(true);
  const [maxRetentionDays, setMaxRetentionDays] = useState('90');
  const [expiredAccess, setExpiredAccess] = useState<'INHERIT' | 'READ_ONLY' | 'BLOCKED'>('INHERIT');
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!ov.data) return;
    const c = ov.data.config;
    setEnabled(Boolean(c.enabled));
    setAllowedMethods(c.allowedMethods || c.availableMethods || []);
    setOfflineMaxHours(String(c.defaultOfflineMaxHours ?? 72));
    setConsentRequired(Boolean(c.locationConsentRequired));
    setMaxRetentionDays(String(c.maxLocationRetentionDays ?? 90));
    setExpiredAccess(c.expiredAccess || 'INHERIT');
  }, [ov.data]);

  const toggleMethod = (m: string) => {
    setAllowedMethods((prev) => (prev.includes(m) ? prev.filter((x) => x !== m) : [...prev, m]));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManage) return;
    if (reason.trim().length < 5) {
      setErr('Enter an audit reason (at least 5 characters) before saving platform controls.');
      return;
    }
    setErr(null);
    setMsg(null);
    setSaving(true);
    try {
      await adminSend('PUT', '/attendance/config', {
        enabled,
        allowedMethods,
        defaultOfflineMaxHours: Number(offlineMaxHours),
        locationConsentRequired: consentRequired,
        maxLocationRetentionDays: Number(maxRetentionDays),
        expiredAccess,
        reason: reason.trim(),
      });
      setReason('');
      setMsg('Platform Attendance 2.0 configuration updated and audited.');
      await ov.reload();
    } catch (e: any) {
      setErr(e?.detail || e?.message || 'Unable to save platform attendance configuration.');
    } finally {
      setSaving(false);
    }
  };

  const available = ov.data?.config.availableMethods || Object.keys(METHOD_LABELS);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Attendance 2.0 Platform Controls"
        hint="Manage global Attendance availability, supported verification methods, privacy floors, subscription packaging, and metered automation/channel rates."
        actions={
          <div className="flex flex-wrap gap-2">
            <Link href="/super-admin/billing/modules">
              <Button size="sm" variant="secondary">Billing Modules</Button>
            </Link>
            <Link href="/super-admin/wallets">
              <Button size="sm" variant="secondary">Usage Rates & Wallets</Button>
            </Link>
          </div>
        }
      />

      {err && (
        <div role="alert" aria-live="assertive">
          <Notice tone="error">{err}</Notice>
        </div>
      )}
      {msg && (
        <div role="status" aria-live="polite">
          <Notice tone="success">{msg}</Notice>
        </div>
      )}

      <LoadState error={ov.error} loading={ov.loading} has={Boolean(ov.data)} onRetry={ov.reload}>
        {ov.data && (
          <div className="space-y-6">
            <section className="rounded-2xl border border-border bg-surface px-5 py-3">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-2 md:grid-cols-6">
                <Stat name="Workspaces Enabled" value={num(ov.data.telemetry.workspacesWithAttendance)} />
                <Stat name="Active Sub Items" value={num(ov.data.billingModule?.activeSubscriptions ?? 0)} />
                <Stat name="Hardware Adapters" value={num(ov.data.telemetry.activeDevices)} />
                <Stat name="Punches (30d)" value={num(ov.data.telemetry.punches30d)} />
                <Stat name="Regularizations (30d)" value={num(ov.data.telemetry.regularizations30d)} />
                <Stat name="Notif Deliveries (30d)" value={num(ov.data.telemetry.notifications30d)} />
              </dl>
            </section>

            <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
              <Panel title="Global Controls & Privacy Floor" hint="Server-enforced boundaries respected across every workspace">
                <form onSubmit={handleSave} className="space-y-4">
                  <Check
                    name="Enable Attendance 2.0 globally across platform"
                    hint="Disabling pauses attendance writes everywhere without deleting historical attendance or payroll snapshots."
                    checked={enabled}
                    disabled={!canManage}
                    onChange={setEnabled}
                  />

                  <fieldset className="space-y-2 rounded-xl border border-border p-3">
                    <legend className="px-1 text-xs font-medium text-muted-foreground">Supported Attendance Capture Methods</legend>
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {available.map((m) => (
                        <label key={m} htmlFor={`att-method-${m}`} className="flex items-center gap-2 text-xs text-foreground cursor-pointer">
                          <input
                            id={`att-method-${m}`}
                            type="checkbox"
                            disabled={!canManage}
                            checked={allowedMethods.includes(m)}
                            onChange={() => toggleMethod(m)}
                          />
                          <span>{METHOD_LABELS[m] || m}</span>
                        </label>
                      ))}
                    </div>
                  </fieldset>

                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <Field
                      name="Max Offline Sync Window (hours)"
                      type="number"
                      value={offlineMaxHours}
                      disabled={!canManage}
                      onChange={setOfflineMaxHours}
                      hint="Upper cap (1–720 hours)"
                    />
                    <Field
                      name="Max Coordinate Retention (days)"
                      type="number"
                      value={maxRetentionDays}
                      disabled={!canManage}
                      onChange={setMaxRetentionDays}
                      hint="Raw GPS coordinates purged after this ceiling"
                    />
                  </div>

                  <Check
                    name="Require employee location consent globally"
                    hint="Prevents raw GPS coordinates from being stored without explicit employee consent."
                    checked={consentRequired}
                    disabled={!canManage}
                    onChange={setConsentRequired}
                  />

                  <Choice
                    name="Expired Subscription Access Policy"
                    value={expiredAccess}
                    disabled={!canManage}
                    onChange={(v) => setExpiredAccess(v as any)}
                    options={[
                      ['INHERIT', 'Inherit global billing policy'],
                      ['READ_ONLY', 'Read-only (preserve history & exports)'],
                      ['BLOCKED', 'Blocked until renewal'],
                    ]}
                  />

                  {canManage && (
                    <>
                      <Field
                        name="Audit Reason"
                        required
                        value={reason}
                        onChange={setReason}
                        placeholder="Document why platform attendance rules changed (min 5 chars)"
                      />
                      <Button type="submit" loading={saving}>Save Platform Controls</Button>
                    </>
                  )}
                </form>
              </Panel>

              <div className="space-y-6">
                <Panel
                  title="Sellable Attendance Billing Module"
                  hint="Pricing, included seats, and feature bundle sold through Modular Billing"
                  actions={<Link href="/super-admin/billing/modules"><Button size="sm" variant="ghost">Configure Pricing</Button></Link>}
                >
                  {ov.data.billingModule ? (
                    <Facts
                      items={[
                        ['Code', ov.data.billingModule.code],
                        ['Status', <Status key="bm-s" value={ov.data.billingModule.status} />],
                        ['Monthly Base', money(ov.data.billingModule.baseMonthlyMinor, ov.data.billingModule.currency)],
                        ['Per-Seat Monthly', money(ov.data.billingModule.seatMonthlyMinor, ov.data.billingModule.currency)],
                        ['Entitlements Included', `${ov.data.billingModule.entitlementKeys.length} keys (${ov.data.billingModule.entitlementKeys.join(', ')})`],
                      ]}
                    />
                  ) : (
                    <p className="text-xs text-muted-foreground">Attendance module product not seeded yet.</p>
                  )}
                </Panel>

                <Panel
                  title="Central Wallet Metered Rates"
                  hint="Platform-provided notification channels and chargeable automation action executions (workspace-owned SMTP/WhatsApp bypass Intellix.Bot fees)"
                  actions={<Link href="/super-admin/wallets"><Button size="sm" variant="ghost">Edit Rates</Button></Link>}
                >
                  <PlainTable
                    empty="No usage rates configured."
                    rows={ov.data.usageRates}
                    columns={[
                      { key: 'metric', name: 'Service Meter', render: (r) => <span className="font-mono text-xs">{r.metric}</span> },
                      { key: 'rate', name: 'Rate', right: true, render: (r) => <span className="tabular-nums">{money(r.amountMinor, r.currency)} / {r.unitSize}</span> },
                      { key: 'active', name: 'Billing', render: (r) => <Status value={r.isActive ? 'ACTIVE' : 'DISABLED'} /> },
                    ]}
                  />
                </Panel>
              </div>
            </div>

            <Panel
              title="Attendance Feature Flags & Entitlements"
              hint="Per-feature rollout switches managed under Platform Feature Flags"
              actions={<Link href="/super-admin/flags"><Button size="sm" variant="ghost">Open Feature Flags</Button></Link>}
            >
              <PlainTable
                empty="No attendance flags registered."
                rows={ov.data.flags}
                columns={[
                  { key: 'name', name: 'Capability', render: (f) => <span className="font-medium">{f.name}</span> },
                  { key: 'key', name: 'Entitlement Key', render: (f) => <span className="font-mono text-xs text-muted-foreground">{f.key}</span> },
                  { key: 'kind', name: 'Type', render: (f) => (f.isModule ? 'Module' : 'Feature') },
                  { key: 'mode', name: 'Global Flag', render: (f) => <Status value={f.mode} /> },
                ]}
              />
            </Panel>
          </div>
        )}
      </LoadState>
    </div>
  );
}
