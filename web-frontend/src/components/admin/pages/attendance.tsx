'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  Database,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Wrench,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/auth/AuthShell';
import { useAdminAccess } from '@/components/admin/AdminShell';
import {
  ActionDialog,
  Check,
  Choice,
  DataTable,
  Drawer,
  Facts,
  Field,
  LoadState,
  Meter,
  PageHeader,
  Panel,
  PlainTable,
  Stat,
  Status,
  Tabs,
  adminSend,
  useAdmin,
} from '@/components/admin/kit';
import { day, label, money, num, when } from '@/lib/admin/format';

type GovTab = 'overview' | 'controls' | 'workspaces' | 'flags' | 'audit';

interface AttendancePlatformOverview {
  config: {
    enabled: boolean;
    allowedMethods: string[];
    availableMethods: string[];
    defaultOfflineMaxHours: number;
    maxOfflineBatchSize: number;
    locationConsentRequired: boolean;
    maxLocationRetentionDays: number;
    maxSelfieRetentionDays: number;
    maxSelfieSizeKb: number;
    maxTrustedDevicesPerEmployee: number;
    maxPoliciesPerWorkspace: number;
    maxShiftsPerWorkspace: number;
    maxLocationsPerWorkspace: number;
    maxBulkOperationRecords: number;
    maxImportRows: number;
    enforceMockLocationBlock: boolean;
    minDeviceTrustMode: 'OFF' | 'OPTIONAL_REGISTER' | 'REQUIRED_EXISTING' | 'REQUIRE_APPROVAL';
    requireSelfieChallenge: boolean;
    trustedProxyCidrs: string[];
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
  flags: Array<{
    key: string;
    name: string;
    mode: string;
    isModule: boolean;
    group?: string;
    rules?: Record<string, unknown>;
  }>;
  usageRates: Array<{
    id: string;
    metric: string;
    currency: string;
    amountMinor: number;
    unitSize: number;
    isActive: boolean;
    restrictWhenEmpty: boolean;
  }>;
  telemetry: {
    workspacesWithAttendance: number;
    activeDevices: number;
    punches30d: number;
    regularizations30d: number;
    outboxEvents30d: number;
    notifications30d: number;
  };
  metrics?: {
    totalOrgWorkspaces: number;
    workspacesWithAttendance: number;
    trialWorkspaces: number;
    activeSubscriptions: number;
    suspendedAttendanceWorkspaces: number;
    expiredReadOnlyWorkspaces: number;
    activeEmployeesTotal: number;
    policiesTotal: number;
    shiftsTotal: number;
    locationsTotal: number;
    activeGeofences: number;
    activeDevices: number;
    trustedDevicesTotal: number;
    pendingTrustedDevices: number;
    punches30d: number;
    offlineSync30d: number;
    flaggedPunches30d: number;
    conflictPunches30d: number;
    regularizations30d: number;
    outboxEvents30d: number;
    notifications30d: number;
    evidenceStorageBytes: number;
    expiredLocationBacklog: number;
  };
  integrations?: {
    hrmsWorkspaces: number;
    locationIntelWorkspaces: number;
    pendingWorkforceRequests: number;
    activeDeviceAdapters: number;
  };
  featureAdoption?: Array<{
    key: string;
    name: string;
    flagMode: string;
    ruleScopedWorkspaces: number;
    ruleScopedPlans: number;
  }>;
  alerts?: Array<{
    severity: 'info' | 'warning' | 'critical';
    code: string;
    title: string;
    detail: string;
  }>;
  recentAuditCount?: number;
}

const METHOD_LABELS: Record<string, string> = {
  WEB: 'Web Clock-In',
  MOBILE: 'Mobile App Check-In',
  GPS: 'GPS & Geofencing',
  QR: 'Office Kiosk QR',
  SELFIE: 'Selfie Verification',
  OFFLINE_SYNC: 'Offline Queue Sync',
  MANUAL: 'Manual Entry',
  BIOMETRIC_WEBHOOK: 'Biometric Device Webhooks',
};

function formatBytes(bytes: number): string {
  if (!bytes) return '0 MB';
  const mb = bytes / 1_048_576;
  if (mb < 1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${mb.toFixed(1)} MB`;
}

export function AttendanceAdminPage() {
  const me = useAdminAccess();
  const canManage = me.can('settings.manage');
  const canManageFlags = me.can('flags.manage');
  const ov = useAdmin<AttendancePlatformOverview>('/attendance/overview');

  const [tab, setTab] = useState<GovTab>('overview');
  const [selectedWsId, setSelectedWsId] = useState<string | null>(null);
  const [wsReloadKey, setWsReloadKey] = useState(0);
  const [flagEdit, setFlagEdit] = useState<{ key: string; name: string; mode: string } | null>(null);
  const [cacheDialog, setCacheDialog] = useState(false);

  // Global Platform Controls form state
  const [enabled, setEnabled] = useState(true);
  const [allowedMethods, setAllowedMethods] = useState<string[]>([]);
  const [offlineMaxHours, setOfflineMaxHours] = useState('72');
  const [maxOfflineBatchSize, setMaxOfflineBatchSize] = useState('200');
  const [consentRequired, setConsentRequired] = useState(true);
  const [locRetention, setLocRetention] = useState('90');
  const [selfieRetention, setSelfieRetention] = useState('90');
  const [maxSelfieSizeKb, setMaxSelfieSizeKb] = useState('2048');
  const [maxDevicesPerEmp, setMaxDevicesPerEmp] = useState('5');
  const [maxPolicies, setMaxPolicies] = useState('50');
  const [maxShifts, setMaxShifts] = useState('100');
  const [maxLocations, setMaxLocations] = useState('200');
  const [maxBulkRecords, setMaxBulkRecords] = useState('500');
  const [maxImportRows, setMaxImportRows] = useState('2000');
  const [enforceMockBlock, setEnforceMockBlock] = useState(false);
  const [minDeviceTrust, setMinDeviceTrust] = useState<'OFF' | 'OPTIONAL_REGISTER' | 'REQUIRED_EXISTING' | 'REQUIRE_APPROVAL'>('OFF');
  const [requireSelfieChallenge, setRequireSelfieChallenge] = useState(false);
  const [proxyCidrs, setProxyCidrs] = useState('127.0.0.1/32, ::1/128');
  const [expiredAccess, setExpiredAccess] = useState<'INHERIT' | 'READ_ONLY' | 'BLOCKED'>('INHERIT');
  const [reason, setReason] = useState('');
  const [reasonTouched, setReasonTouched] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const c = ov.data?.config;
    if (!c) return;
    setEnabled(c.enabled);
    setAllowedMethods(c.allowedMethods || []);
    setOfflineMaxHours(String(c.defaultOfflineMaxHours ?? 72));
    setMaxOfflineBatchSize(String(c.maxOfflineBatchSize ?? 200));
    setConsentRequired(Boolean(c.locationConsentRequired));
    setLocRetention(String(c.maxLocationRetentionDays ?? 90));
    setSelfieRetention(String(c.maxSelfieRetentionDays ?? 90));
    setMaxSelfieSizeKb(String(c.maxSelfieSizeKb ?? 2048));
    setMaxDevicesPerEmp(String(c.maxTrustedDevicesPerEmployee ?? 5));
    setMaxPolicies(String(c.maxPoliciesPerWorkspace ?? 50));
    setMaxShifts(String(c.maxShiftsPerWorkspace ?? 100));
    setMaxLocations(String(c.maxLocationsPerWorkspace ?? 200));
    setMaxBulkRecords(String(c.maxBulkOperationRecords ?? 500));
    setMaxImportRows(String(c.maxImportRows ?? 2000));
    setEnforceMockBlock(Boolean(c.enforceMockLocationBlock));
    setMinDeviceTrust(c.minDeviceTrustMode || 'OFF');
    setRequireSelfieChallenge(Boolean(c.requireSelfieChallenge));
    setProxyCidrs((c.trustedProxyCidrs || []).join(', '));
    setExpiredAccess(c.expiredAccess || 'INHERIT');
  }, [ov.data]);

  const toggleMethod = (method: string) => {
    setAllowedMethods((prev) => (prev.includes(method) ? prev.filter((m) => m !== method) : [...prev, method]));
  };

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    setReasonTouched(true);
    if (!canManage || reason.trim().length < 5) {
      setNotice('Please provide an audit reason (minimum 5 characters) explaining this global governance change.');
      return;
    }
    setSaving(true);
    setNotice(null);
    try {
      const updated = await adminSend<AttendancePlatformOverview>('PUT', '/attendance/config', {
        enabled,
        allowedMethods,
        defaultOfflineMaxHours: Math.max(1, Number(offlineMaxHours) || 72),
        maxOfflineBatchSize: Math.max(1, Number(maxOfflineBatchSize) || 200),
        locationConsentRequired: consentRequired,
        maxLocationRetentionDays: Math.max(1, Number(locRetention) || 90),
        maxSelfieRetentionDays: Math.max(1, Number(selfieRetention) || 90),
        maxSelfieSizeKb: Math.max(64, Number(maxSelfieSizeKb) || 2048),
        maxTrustedDevicesPerEmployee: Math.max(1, Number(maxDevicesPerEmp) || 5),
        maxPoliciesPerWorkspace: Math.max(1, Number(maxPolicies) || 50),
        maxShiftsPerWorkspace: Math.max(1, Number(maxShifts) || 100),
        maxLocationsPerWorkspace: Math.max(1, Number(maxLocations) || 200),
        maxBulkOperationRecords: Math.max(1, Number(maxBulkRecords) || 500),
        maxImportRows: Math.max(1, Number(maxImportRows) || 2000),
        enforceMockLocationBlock: enforceMockBlock,
        minDeviceTrustMode: minDeviceTrust,
        requireSelfieChallenge,
        trustedProxyCidrs: proxyCidrs
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean),
        expiredAccess,
        reason: reason.trim(),
      });
      ov.setData(updated);
      setReason('');
      setReasonTouched(false);
      setNotice('Global Attendance governance controls saved, audited, and active immediately.');
    } catch (err) {
      setNotice((err as Error).message || 'Failed to save Attendance governance settings.');
    } finally {
      setSaving(false);
    }
  };

  const d = ov.data;
  const m = d?.metrics;
  const availableMethods = d?.config?.availableMethods || Object.keys(METHOD_LABELS);
  const reasonInvalid = reasonTouched && reason.trim().length < 5;

  return (
    <>
      <PageHeader
        title="Attendance Governance"
        hint="Centralized Super Admin controls for Attendance availability, feature entitlements, non-overridable security floors, resource ceilings, workspace recovery, and audit trails."
        actions={
          <div className="flex flex-wrap gap-2">
            {canManage && (
              <Button size="sm" variant="secondary" onClick={() => setCacheDialog(true)}>
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden />
                Flush Global Cache
              </Button>
            )}
            <Link href="/super-admin/billing">
              <Button size="sm" variant="secondary">Billing &amp; Modules</Button>
            </Link>
          </div>
        }
      />

      <LoadState error={ov.error} loading={ov.loading} has={Boolean(d)} onRetry={ov.reload}>
        {d && (
          <div className="space-y-6">
            {notice && <Notice>{notice}</Notice>}

            <Tabs
              tabs={[
                ['overview', 'Overview & Health'],
                ['controls', 'Platform Controls & Limits'],
                ['workspaces', 'Workspaces & Diagnostics'],
                ['flags', 'Feature Flags & Billing'],
                ['audit', 'Audit History'],
              ]}
              value={tab}
              onChange={setTab}
            />

            {tab === 'overview' && (
              <div className="space-y-6" role="tabpanel" aria-label="Overview & Health">
                {(d.alerts || []).length > 0 && (
                  <div className="grid gap-2">
                    {d.alerts!.map((al) => (
                      <div
                        key={al.code}
                        className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${
                          al.severity === 'critical'
                            ? 'border-destructive/40 bg-destructive/10 text-foreground'
                            : al.severity === 'warning'
                              ? 'border-amber-500/40 bg-amber-500/10 text-foreground'
                              : 'border-border bg-surface text-foreground'
                        }`}
                      >
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                        <div className="min-w-0">
                          <div className="font-medium">{al.title}</div>
                          <div className="text-xs text-muted-foreground">{al.detail}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                  <Stat
                    name="Attendance Workspaces"
                    value={num(m?.workspacesWithAttendance ?? d.telemetry.workspacesWithAttendance)}
                    note={`${num(m?.trialWorkspaces ?? 0)} trial · ${num(m?.suspendedAttendanceWorkspaces ?? 0)} held`}
                  />
                  <Stat
                    name="Active Employees"
                    value={num(m?.activeEmployeesTotal ?? 0)}
                    note={`${num(m?.trustedDevicesTotal ?? 0)} trusted devices`}
                  />
                  <Stat
                    name="30d Punch Volume"
                    value={num(m?.punches30d ?? d.telemetry.punches30d)}
                    note={`${num(m?.offlineSync30d ?? 0)} offline synced`}
                  />
                  <Stat
                    name="Flags & Sync Conflicts"
                    value={num((m?.flaggedPunches30d ?? 0) + (m?.conflictPunches30d ?? 0))}
                    note={`${num(m?.conflictPunches30d ?? 0)} conflicts · ${num(d.telemetry.regularizations30d)} reg.`}
                  />
                  <Stat
                    name="Evidence & Resources"
                    value={formatBytes(m?.evidenceStorageBytes ?? 0)}
                    note={`${num(m?.policiesTotal ?? 0)} policies · ${num(m?.shiftsTotal ?? 0)} shifts`}
                  />
                </div>

                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                  <Panel title="Module & Integration Health" hint="Live cross-module health across HRMS, Location Intelligence, Approvals, and Hardware.">
                    <Facts
                      items={[
                        ['Platform Attendance', d.config.enabled ? 'Enabled globally' : 'Disabled globally'],
                        ['Expired Sub Mode', label(d.config.expiredAccess)],
                        ['HRMS Workspaces', `${num(d.integrations?.hrmsWorkspaces ?? 0)} with employee records`],
                        ['Location Intel Enabled', `${num(d.integrations?.locationIntelWorkspaces ?? 0)} active workspaces`],
                        ['Active Geofences', `${num(m?.activeGeofences ?? 0)} / ${num(m?.locationsTotal ?? 0)} locations`],
                        ['Pending Workforce Requests', num(d.integrations?.pendingWorkforceRequests ?? 0)],
                        ['Device / Biometric Adapters', num(d.integrations?.activeDeviceAdapters ?? d.telemetry.activeDevices)],
                        ['Pending Device Approvals', num(m?.pendingTrustedDevices ?? 0)],
                        ['Attendance Governance Audits (7d)', num(d.recentAuditCount ?? 0)],
                      ]}
                    />
                  </Panel>

                  <Panel title="Billing Module & Metered Usage Rates" hint="Pricing and billing lifecycle stay centralized under Billing > Modules and Central Wallet.">
                    <div className="space-y-4">
                      {d.billingModule ? (
                        <Facts
                          items={[
                            ['Module code', d.billingModule.code],
                            ['Publish status', d.billingModule.status],
                            ['Base monthly price', money(d.billingModule.baseMonthlyMinor, d.billingModule.currency)],
                            ['Per-seat price', money(d.billingModule.seatMonthlyMinor, d.billingModule.currency)],
                            ['Active module items', num(d.billingModule.activeSubscriptions)],
                            ['Included feature keys', num(d.billingModule.entitlementKeys.length)],
                          ]}
                        />
                      ) : (
                        <p className="text-sm text-muted-foreground">ATTENDANCE_MANAGEMENT billing module not seeded yet.</p>
                      )}
                      <PlainTable
                        rows={d.usageRates}
                        empty="No metered rates seeded."
                        columns={[
                          { key: 'metric', name: 'Metered metric', render: (r) => <span className="font-mono text-xs">{r.metric}</span> },
                          { key: 'rate', name: 'Unit price', right: true, render: (r) => money(r.amountMinor, r.currency) },
                          { key: 'active', name: 'State', render: (r) => <Status value={r.isActive ? 'ACTIVE' : 'DISABLED'} /> },
                        ]}
                      />
                    </div>
                  </Panel>
                </div>

                <Panel
                  title="Feature Adoption & Catalog Integration"
                  hint="Newly implemented Attendance 3.0 features are auto-synced with Feature Flags."
                >
                  <PlainTable
                    rows={d.featureAdoption || []}
                    empty="No Attendance features registered."
                    columns={[
                      { key: 'name', name: 'Feature' },
                      { key: 'key', name: 'Catalog key', render: (r) => <code className="text-xs text-muted-foreground">{r.key}</code> },
                      { key: 'flagMode', name: 'Flag mode', render: (r) => <Status value={r.flagMode} /> },
                      { key: 'ruleScopedWorkspaces', name: 'Scoped workspaces', right: true, render: (r) => num(r.ruleScopedWorkspaces) },
                      { key: 'ruleScopedPlans', name: 'Scoped plans', right: true, render: (r) => num(r.ruleScopedPlans) },
                    ]}
                  />
                </Panel>
              </div>
            )}

            {tab === 'controls' && (
              <form onSubmit={handleSaveConfig} className="space-y-6" role="tabpanel" aria-label="Platform Controls & Limits">
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                  <Panel title="Availability & Capture Channels" hint="Global kill switch, subscription expiration fallback, and permitted punch channels.">
                    <div className="space-y-4">
                      <Check
                        name="Enable Attendance Module Globally"
                        checked={enabled}
                        onChange={setEnabled}
                        disabled={!canManage}
                        hint="Turns off check-ins, corrections, and attendance operations across every workspace without erasing records."
                      />
                      <Choice
                        name="Expired Subscription Access Behavior"
                        value={expiredAccess}
                        onChange={(v) => setExpiredAccess(v as any)}
                        disabled={!canManage}
                        options={[
                          ['INHERIT', 'Inherit global billing.expiredAccess setting'],
                          ['READ_ONLY', 'Read-only history (blocks new punches, keeps past data)'],
                          ['BLOCKED', 'Fully blocked until renewed'],
                        ]}
                      />
                      <fieldset className="rounded-xl border border-border p-3 space-y-2">
                        <legend className="px-1 text-xs font-medium text-foreground">Platform-Allowed Channels & Methods</legend>
                        <div className="grid grid-cols-2 gap-2">
                          {availableMethods.map((method) => (
                            <label key={method} className="flex cursor-pointer items-center gap-2 text-xs">
                              <input
                                type="checkbox"
                                checked={allowedMethods.includes(method)}
                                onChange={() => toggleMethod(method)}
                                disabled={!canManage}
                              />
                              <span>{METHOD_LABELS[method] || method}</span>
                            </label>
                          ))}
                        </div>
                      </fieldset>
                    </div>
                  </Panel>

                  <Panel title="Non-Overridable Security & Privacy Floors" hint="Minimum platform floors enforced across every workspace & scoped policy.">
                    <div className="space-y-4">
                      <Check
                        name="Enforce Mandatory Location Consent"
                        checked={consentRequired}
                        onChange={setConsentRequired}
                        disabled={!canManage}
                        hint="Workspaces cannot capture raw GPS coordinates without explicit user disclosure consent."
                      />
                      <Check
                        name="Enforce Mandatory Mock Location Blocking"
                        checked={enforceMockBlock}
                        onChange={setEnforceMockBlock}
                        disabled={!canManage}
                        hint="Locks workspace & policy mockLocationPolicy to BLOCK across Web and Mobile."
                      />
                      <Check
                        name="Enforce Short-Lived Selfie Capture Challenge"
                        checked={requireSelfieChallenge}
                        onChange={setRequireSelfieChallenge}
                        disabled={!canManage}
                        hint="Requires one-time cryptographic challenge tokens on all selfie uploads."
                      />
                      <Choice
                        name="Minimum Device Trust Floor"
                        value={minDeviceTrust}
                        onChange={(v) => setMinDeviceTrust(v as any)}
                        disabled={!canManage}
                        options={[
                          ['OFF', 'No minimum floor (workspaces decide)'],
                          ['OPTIONAL_REGISTER', 'At least Optional Device Registration'],
                          ['REQUIRED_EXISTING', 'At least Require Registered Trusted Device'],
                          ['REQUIRE_APPROVAL', 'Strict: Admin-Approved Trusted Device Mandatory'],
                        ]}
                      />
                      <Field
                        name="Trusted Reverse Proxy CIDRs (comma separated)"
                        value={proxyCidrs}
                        onChange={setProxyCidrs}
                        disabled={!canManage}
                        hint="Used to verify X-Forwarded-For headers for workspace network allowlists."
                      />
                    </div>
                  </Panel>
                </div>

                <Panel title="Global Capacity, Batch & Retention Ceilings" hint="Hard upper limits; plan limits or workspace overrides can tighten further, never exceed these.">
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <Field name="Max Policies / Workspace" type="number" value={maxPolicies} onChange={setMaxPolicies} disabled={!canManage} hint="1 – 500" />
                    <Field name="Max Shifts / Workspace" type="number" value={maxShifts} onChange={setMaxShifts} disabled={!canManage} hint="1 – 500" />
                    <Field name="Max Locations / Workspace" type="number" value={maxLocations} onChange={setMaxLocations} disabled={!canManage} hint="1 – 2000" />
                    <Field name="Max Trusted Devices / Employee" type="number" value={maxDevicesPerEmp} onChange={setMaxDevicesPerEmp} disabled={!canManage} hint="1 – 25" />
                    <Field name="Max Offline Window (Hours)" type="number" value={offlineMaxHours} onChange={setOfflineMaxHours} disabled={!canManage} hint="1 – 720" />
                    <Field name="Max Offline Sync Batch (Events)" type="number" value={maxOfflineBatchSize} onChange={setMaxOfflineBatchSize} disabled={!canManage} hint="1 – 1000" />
                    <Field name="Max Bulk Operation Records" type="number" value={maxBulkRecords} onChange={setMaxBulkRecords} disabled={!canManage} hint="1 – 5000" />
                    <Field name="Max Import Rows / Batch" type="number" value={maxImportRows} onChange={setMaxImportRows} disabled={!canManage} hint="1 – 10000" />
                    <Field name="Max Raw GPS Retention (Days)" type="number" value={locRetention} onChange={setLocRetention} disabled={!canManage} hint="1 – 3650" />
                    <Field name="Max Selfie Retention (Days)" type="number" value={selfieRetention} onChange={setSelfieRetention} disabled={!canManage} hint="1 – 365" />
                    <Field name="Max Selfie Upload Size (KB)" type="number" value={maxSelfieSizeKb} onChange={setMaxSelfieSizeKb} disabled={!canManage} hint="64 – 10240 KB" />
                  </div>
                </Panel>

                <Panel title="Apply Global Governance Changes">
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                    <div className="flex-1">
                      <Field
                        name="Mandatory Audit Reason"
                        required
                        value={reason}
                        onChange={(v) => {
                          setReason(v);
                          if (!reasonTouched && v.length > 0) setReasonTouched(true);
                        }}
                        disabled={!canManage}
                        placeholder="e.g.Tighten mobile selfie security floor & reduce bulk batch ceiling"
                        hint={reasonInvalid ? 'Enter at least 5 characters explaining the change.' : 'Recorded immutably in the hash-chained Platform Audit Log.'}
                      />
                    </div>
                    <Button type="submit" disabled={!canManage || saving} loading={saving}>
                      <ShieldCheck className="mr-1.5 h-4 w-4" aria-hidden />
                      Save Governance Settings
                    </Button>
                  </div>
                </Panel>
              </form>
            )}

            {tab === 'workspaces' && (
              <div className="space-y-4" role="tabpanel" aria-label="Workspaces & Diagnostics">
                <p className="text-xs text-muted-foreground">
                  Personal workspaces and private employee identities are strictly excluded. Click any organization workspace to manage per-workspace Attendance overrides, suspension, limits, and safe maintenance recovery.
                </p>
                <DataTable
                  path="/attendance/workspaces"
                  reloadKey={wsReloadKey}
                  empty="No organization workspaces found."
                  onRow={(r) => setSelectedWsId(r.workspaceId)}
                  filters={[
                    {
                      key: 'health',
                      name: 'Health',
                      options: [
                        ['HEALTHY', 'Healthy'],
                        ['ATTENTION', 'Needs attention'],
                        ['SUSPENDED', 'Suspended / Disabled'],
                        ['UNSUBSCRIBED', 'Not subscribed'],
                      ],
                    },
                    {
                      key: 'billingMode',
                      name: 'Billing mode',
                      options: [
                        ['PLAN', 'Plan'],
                        ['MODULAR', 'Modular'],
                      ],
                    },
                  ]}
                  columns={[
                    {
                      key: 'workspaceName',
                      name: 'Workspace',
                      render: (r) => (
                        <div>
                          <div className="font-medium">{r.workspaceName}</div>
                          <div className="font-mono text-[11px] text-muted-foreground">{r.planName} · {label(r.billingMode)}</div>
                        </div>
                      ),
                    },
                    {
                      key: 'attendanceStatus',
                      name: 'Attendance Status',
                      render: (r) => <Status value={r.attendanceStatus} />,
                    },
                    {
                      key: 'subscriptionStatus',
                      name: 'Billing',
                      render: (r) => <Status value={r.subscriptionStatus} />,
                    },
                    {
                      key: 'activeEmployees',
                      name: 'Employees / Seats',
                      right: true,
                      render: (r) => `${num(r.activeEmployees)} / ${r.seatsLimit != null ? num(r.seatsLimit) : '∞'}`,
                    },
                    {
                      key: 'policiesCount',
                      name: 'Policies / Shifts / Locs',
                      right: true,
                      render: (r) => `${num(r.policiesCount)} · ${num(r.shiftsCount)} · ${num(r.locationsCount)}`,
                    },
                    {
                      key: 'punches30d',
                      name: '30d Punches',
                      right: true,
                      render: (r) => num(r.punches30d),
                    },
                    {
                      key: 'issues',
                      name: 'Flags / Conflicts',
                      right: true,
                      render: (r) => (
                        <span className={r.conflicts30d + r.highRisk30d > 0 ? 'text-amber-600 dark:text-amber-400 font-medium' : 'text-muted-foreground'}>
                          {num(r.highRisk30d)} / {num(r.conflicts30d)}
                        </span>
                      ),
                    },
                  ]}
                />
              </div>
            )}

            {tab === 'flags' && (
              <div className="space-y-6" role="tabpanel" aria-label="Feature Flags & Billing">
                <Panel
                  title="Auto-Integrated Attendance Feature Flags"
                  hint="Toggle global feature flags cleanly (`ON`, `OFF`, `MAINTENANCE`, or rule-scoped). Workspace overrides always take final precedence on the tenant level."
                >
                  <PlainTable
                    rows={d.flags}
                    empty="No attendance feature flags found."
                    columns={[
                      { key: 'name', name: 'Feature' },
                      { key: 'key', name: 'Catalog key', render: (r) => <code className="text-xs text-muted-foreground">{r.key}</code> },
                      { key: 'mode', name: 'Mode', render: (r) => <Status value={r.mode} /> },
                      {
                        key: 'actions',
                        name: 'Control',
                        right: true,
                        render: (r) =>
                          canManageFlags ? (
                            <Button
                              size="sm"
                              variant="secondary"
                              onClick={() => setFlagEdit({ key: r.key, name: r.name, mode: r.mode })}
                            >
                              Change Mode
                            </Button>
                          ) : (
                            <span className="text-xs text-muted-foreground">Read only</span>
                          ),
                      },
                    ]}
                  />
                </Panel>
              </div>
            )}

            {tab === 'audit' && (
              <div className="space-y-4" role="tabpanel" aria-label="Audit History">
                <DataTable
                  path="/attendance/audit-logs"
                  empty="No Attendance governance audit entries recorded yet."
                  columns={[
                    { key: 'createdAt', name: 'When', render: (r) => when(r.createdAt) },
                    { key: 'action', name: 'Action', render: (r) => <code className="text-xs">{r.action}</code> },
                    { key: 'adminLabel', name: 'Admin' },
                    { key: 'workspaceId', name: 'Scope / Target', render: (r) => r.workspaceId ? <code className="text-xs">{r.workspaceId}</code> : r.targetId || 'GLOBAL' },
                    { key: 'reason', name: 'Reason' },
                  ]}
                />
              </div>
            )}
          </div>
        )}
      </LoadState>

      {selectedWsId && (
        <WorkspaceAttendanceDrawer
          workspaceId={selectedWsId}
          canManage={canManage}
          onClose={() => setSelectedWsId(null)}
          onChanged={() => {
            setWsReloadKey((k) => k + 1);
            void ov.reload();
          }}
        />
      )}

      {flagEdit && (
        <ActionDialog
          title={`Update Flag: ${flagEdit.name}`}
          description="Applies immediately across entitlements and UI capability checks."
          confirm="Apply Flag Mode"
          onClose={() => setFlagEdit(null)}
          onConfirm={async (auditReason) => {
            await adminSend('PUT', `/flags/${flagEdit.key}`, { mode: flagEdit.mode, reason: auditReason });
            setFlagEdit(null);
            await ov.reload();
          }}
        >
          <Choice
            name="Feature Flag Mode"
            value={flagEdit.mode}
            onChange={(mode) => setFlagEdit((prev) => (prev ? { ...prev, mode } : null))}
            options={[
              ['ON', 'ON — Enabled per subscription plan'],
              ['MAINTENANCE', 'MAINTENANCE — Temporary maintenance hold'],
              ['OFF', 'OFF — Disabled across platform'],
            ]}
          />
        </ActionDialog>
      )}

      {cacheDialog && (
        <ActionDialog
          title="Flush Global Governance Caches"
          description="Invalidates cached workspace entitlements cleanly across all active Attendance workspaces without dropping user sessions or data."
          confirm="Flush Caches"
          onClose={() => setCacheDialog(false)}
          onConfirm={async (auditReason) => {
            await adminSend('POST', '/attendance/cache/invalidate', { reason: auditReason });
            setCacheDialog(false);
            setNotice('Global entitlement and governance caches flushed.');
          }}
        />
      )}
    </>
  );
}

function WorkspaceAttendanceDrawer({
  workspaceId,
  canManage,
  onClose,
  onChanged,
}: {
  workspaceId: string;
  canManage: boolean;
  onClose: () => void;
  onChanged: () => void;
}) {
  const { data, error, loading, reload } = useAdmin<any>(`/attendance/workspaces/${workspaceId}`);
  const [subTab, setSubTab] = useState<'health' | 'controls' | 'limits' | 'maintenance'>('health');
  const [suspended, setSuspended] = useState(false);
  const [suspensionReason, setSuspensionReason] = useState('');
  const [disallowedMethods, setDisallowedMethods] = useState<string[]>([]);
  const [revokedFeatures, setRevokedFeatures] = useState<string[]>([]);
  const [offlineMaxHours, setOfflineMaxHours] = useState('');
  const [maxBulkRecords, setMaxBulkRecords] = useState('');
  const [maxImportRows, setMaxImportRows] = useState('');
  const [maxDevicesPerEmp, setMaxDevicesPerEmp] = useState('');
  const [forceMockBlock, setForceMockBlock] = useState(false);
  const [saveReason, setSaveReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [drawerNotice, setDrawerNotice] = useState<string | null>(null);
  const [maintDialog, setMaintDialog] = useState<{
    action: 'INVALIDATE_GOVERNANCE_CACHE' | 'RECOMPUTE_ATTENDANCE_SUMMARIES' | 'PURGE_EXPIRED_EVIDENCE' | 'REPAIR_STALE_OUTBOX_MARKERS';
    title: string;
    description: string;
  } | null>(null);

  const gov = data?.governance;
  const diag = data?.diagnostics;

  useEffect(() => {
    if (!gov) return;
    const r = gov.overrides?.attendanceRestrictions || {};
    setSuspended(Boolean(r.suspended));
    setSuspensionReason(r.suspensionReason || '');
    setDisallowedMethods(r.disallowedMethods || []);
    setRevokedFeatures(gov.overrides?.revoke || []);
    setOfflineMaxHours(r.offlineMaxHours != null ? String(r.offlineMaxHours) : '');
    setMaxBulkRecords(r.maxBulkOperationRecords != null ? String(r.maxBulkOperationRecords) : '');
    setMaxImportRows(r.maxImportRows != null ? String(r.maxImportRows) : '');
    setMaxDevicesPerEmp(r.maxTrustedDevicesPerEmployee != null ? String(r.maxTrustedDevicesPerEmployee) : '');
    setForceMockBlock(Boolean(r.forceMockLocationBlock));
  }, [gov]);

  const toggleArr = (arr: string[], setArr: (v: string[]) => void, val: string) => {
    setArr(arr.includes(val) ? arr.filter((x) => x !== val) : [...arr, val]);
  };

  const handleSaveWorkspaceGovernance = async () => {
    if (saveReason.trim().length < 5) {
      setDrawerNotice('Enter an audit reason (minimum 5 characters) before saving workspace overrides.');
      return;
    }
    setSaving(true);
    setDrawerNotice(null);
    try {
      await adminSend('PUT', `/attendance/workspaces/${workspaceId}/governance`, {
        revoke: revokedFeatures,
        attendanceRestrictions: {
          suspended,
          suspensionReason: suspended ? suspensionReason.trim() || 'Suspended by Platform Administration' : null,
          disallowedMethods,
          offlineMaxHours: offlineMaxHours.trim() ? Number(offlineMaxHours) : null,
          maxBulkOperationRecords: maxBulkRecords.trim() ? Number(maxBulkRecords) : null,
          maxImportRows: maxImportRows.trim() ? Number(maxImportRows) : null,
          maxTrustedDevicesPerEmployee: maxDevicesPerEmp.trim() ? Number(maxDevicesPerEmp) : null,
          forceMockLocationBlock: forceMockBlock,
        },
        reason: saveReason.trim(),
      });
      setSaveReason('');
      setDrawerNotice('Workspace Attendance governance saved and active immediately.');
      await reload();
      onChanged();
    } catch (err) {
      setDrawerNotice((err as Error).message || 'Failed to update workspace governance.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      title={gov?.workspaceName || 'Workspace Attendance Governance'}
      subtitle={
        gov && (
          <>
            <Status value={gov.available ? 'ACTIVE' : gov.readOnly ? 'READ_ONLY' : 'SUSPENDED'} />
            <span>{gov.subscription?.planName || 'No Plan'}</span>
            <Status value={gov.subscription?.status} />
          </>
        )
      }
      onClose={onClose}
    >
      <LoadState error={error} loading={loading} has={Boolean(gov)} onRetry={reload}>
        {gov && (
          <div className="space-y-4">
            {drawerNotice && <Notice>{drawerNotice}</Notice>}
            {gov.unavailableReason && <Notice tone="info">{gov.unavailableReason}</Notice>}

            <Tabs
              tabs={[
                ['health', 'Diagnostics'],
                ['controls', 'Overrides & Channels'],
                ['limits', 'Limit Meters'],
                ['maintenance', 'Safe Maintenance'],
              ]}
              value={subTab}
              onChange={setSubTab}
            />

            {subTab === 'health' && (
              <div className="space-y-4">
                <Facts
                  items={[
                    ['Web Check-In', gov.channels?.webEnabled ? 'Allowed' : 'Disabled'],
                    ['Mobile Check-In', gov.channels?.mobileEnabled ? 'Allowed' : 'Disabled'],
                    ['Open Live Sessions', num(diag?.openSessionsCount ?? 0)],
                    ['30d Punches (Offline)', `${num(diag?.punches30d ?? 0)} (${num(diag?.offlinePunches30d ?? 0)})`],
                    ['30d High Risk / Conflicts', `${num(diag?.flaggedPunches30d ?? 0)} / ${num(diag?.conflictPunches30d ?? 0)}`],
                    ['Locked Payroll Records', num(diag?.lockedRecordsCount ?? 0)],
                    ['HRMS Unlinked / Active', `${num(gov.integrationHealth?.hrms?.unlinkedEmployees ?? 0)} / ${num(gov.integrationHealth?.hrms?.activeEmployees ?? 0)}`],
                    ['Location Intel / Consent', `${gov.integrationHealth?.locationIntelligence?.trackingEnabled ? 'Active' : 'Off'} (${num(gov.integrationHealth?.locationIntelligence?.consentedEmployees ?? 0)} consented)`],
                    ['Expired Raw Locs Ready', num(diag?.expiredLocationsReadyToPurge ?? 0)],
                    ['Failed Attendance Outbox', num(diag?.failedOutboxCount ?? 0)],
                  ]}
                />
                <Panel title="Feature Entitlement Breakdown">
                  <PlainTable
                    rows={gov.features || []}
                    empty="No features evaluated."
                    columns={[
                      { key: 'name', name: 'Feature' },
                      { key: 'enabled', name: 'State', render: (r) => <Status value={r.enabled ? 'ACTIVE' : 'DISABLED'} /> },
                      { key: 'reason', name: 'Source / Reason', render: (r) => r.reason || label(r.source) },
                    ]}
                  />
                </Panel>
              </div>
            )}

            {subTab === 'controls' && (
              <div className="space-y-4">
                <Check
                  name="Suspend Attendance Module for This Workspace"
                  checked={suspended}
                  onChange={setSuspended}
                  disabled={!canManage}
                  hint="Preserves all historical records and open sessions while blocking Attendance access."
                />
                {suspended && (
                  <Field
                    name="Customer-Visible Suspension Notice"
                    value={suspensionReason}
                    onChange={setSuspensionReason}
                    disabled={!canManage}
                    placeholder="e.g. Pending workspace compliance review"
                  />
                )}
                <Check
                  name="Force Mock Location Block (Tighter Floor)"
                  checked={forceMockBlock}
                  onChange={setForceMockBlock}
                  disabled={!canManage}
                />

                <fieldset className="rounded-xl border border-border p-3 space-y-2">
                  <legend className="px-1 text-xs font-medium">Block Specific Channels / Methods in This Workspace</legend>
                  <div className="grid grid-cols-2 gap-2">
                    {Object.keys(METHOD_LABELS).map((method) => (
                      <label key={method} className="flex cursor-pointer items-center gap-2 text-xs">
                        <input
                          type="checkbox"
                          checked={disallowedMethods.includes(method)}
                          onChange={() => toggleArr(disallowedMethods, setDisallowedMethods, method)}
                          disabled={!canManage}
                        />
                        <span>Block {METHOD_LABELS[method]}</span>
                      </label>
                    ))}
                  </div>
                </fieldset>

                <fieldset className="rounded-xl border border-border p-3 space-y-2">
                  <legend className="px-1 text-xs font-medium">Revoke Granular Attendance Features</legend>
                  <div className="grid grid-cols-2 gap-2 max-h-48 overflow-y-auto">
                    {(gov.features || [])
                      .filter((f: any) => f.key !== 'attendance')
                      .map((f: any) => (
                        <label key={f.key} className="flex cursor-pointer items-center gap-2 text-xs">
                          <input
                            type="checkbox"
                            checked={revokedFeatures.includes(f.key)}
                            onChange={() => toggleArr(revokedFeatures, setRevokedFeatures, f.key)}
                            disabled={!canManage}
                          />
                          <span className="truncate">{f.name}</span>
                        </label>
                      ))}
                  </div>
                </fieldset>

                <div className="grid grid-cols-2 gap-3">
                  <Field name="Offline Window Cap (hrs)" type="number" value={offlineMaxHours} onChange={setOfflineMaxHours} disabled={!canManage} placeholder={`Global (${gov.platformFloors?.defaultOfflineMaxHours})`} />
                  <Field name="Trusted Devices / Emp Cap" type="number" value={maxDevicesPerEmp} onChange={setMaxDevicesPerEmp} disabled={!canManage} placeholder={`Global (${gov.platformFloors?.maxTrustedDevicesPerEmployee})`} />
                  <Field name="Max Bulk Records Cap" type="number" value={maxBulkRecords} onChange={setMaxBulkRecords} disabled={!canManage} placeholder={`Global (${gov.platformFloors?.maxBulkOperationRecords})`} />
                  <Field name="Max Import Rows Cap" type="number" value={maxImportRows} onChange={setMaxImportRows} disabled={!canManage} placeholder={`Global (${gov.platformFloors?.maxImportRows})`} />
                </div>

                {canManage && (
                  <div className="space-y-3 border-t border-border pt-3">
                    <Field
                      name="Mandatory Audit Reason"
                      required
                      value={saveReason}
                      onChange={setSaveReason}
                      placeholder="Explain override or suspension reason (min 5 chars)"
                    />
                    <Button onClick={handleSaveWorkspaceGovernance} loading={saving} disabled={saving}>
                      Apply Workspace Overrides
                    </Button>
                  </div>
                )}
              </div>
            )}

            {subTab === 'limits' && (
              <div className="space-y-3">
                {(gov.limits || []).map((l: any) => (
                  <div key={l.key} className="rounded-xl border border-border p-3 space-y-1.5">
                    {l.used !== null ? (
                      <Meter name={l.label} used={l.used} limit={l.limit} />
                    ) : (
                      <div className="flex items-center justify-between text-xs">
                        <span className="font-medium">{l.label}</span>
                        <span className="font-mono tabular-nums text-foreground">
                          {l.limit != null ? `${num(l.limit)} ${l.unit}` : 'Unlimited'}
                        </span>
                      </div>
                    )}
                    <div className="text-[11px] text-muted-foreground">Source: {label(l.source)}</div>
                  </div>
                ))}
              </div>
            )}

            {subTab === 'maintenance' && (
              <div className="space-y-3">
                <p className="text-xs text-muted-foreground">
                  All maintenance tools are non-destructive and idempotent: payroll-locked records, closed periods, and open active sessions are preserved untouched.
                </p>
                <div className="grid gap-2">
                  <Button
                    variant="secondary"
                    disabled={!canManage}
                    onClick={() =>
                      setMaintDialog({
                        action: 'INVALIDATE_GOVERNANCE_CACHE',
                        title: 'Refresh Entitlement & RBAC Cache',
                        description: 'Evicts stale permission and Attendance Command Center caches for this workspace immediately.',
                      })
                    }
                  >
                    <RefreshCw className="mr-2 h-4 w-4" aria-hidden />
                    Invalidate Workspace Entitlement &amp; UI Cache
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={!canManage}
                    onClick={() =>
                      setMaintDialog({
                        action: 'RECOMPUTE_ATTENDANCE_SUMMARIES',
                        title: 'Recompute Unlocked Attendance Summaries (Last 14d)',
                        description: 'Safely recalculates unlocked attendance records from punch events. Payroll-locked records and closed periods are automatically skipped.',
                      })
                    }
                  >
                    <Activity className="mr-2 h-4 w-4" aria-hidden />
                    Recompute Unlocked Summaries (Skips Locked Payroll)
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={!canManage}
                    onClick={() =>
                      setMaintDialog({
                        action: 'PURGE_EXPIRED_EVIDENCE',
                        title: 'Purge Expired GPS Coordinates & Selfies',
                        description: 'Redacts raw GPS coordinates and soft-deletes selfies strictly older than the effective platform/workspace retention window.',
                      })
                    }
                  >
                    <Database className="mr-2 h-4 w-4" aria-hidden />
                    Purge Expired GPS &amp; Selfie Evidence ({num((diag?.expiredLocationsReadyToPurge ?? 0) + (diag?.expiredSelfiesReadyToPurge ?? 0))} eligible)
                  </Button>
                  <Button
                    variant="secondary"
                    disabled={!canManage}
                    onClick={() =>
                      setMaintDialog({
                        action: 'REPAIR_STALE_OUTBOX_MARKERS',
                        title: 'Repair Stale Attendance Outbox Events',
                        description: 'Re-queues stuck processing events and clears stale failed markers older than 7 days.',
                      })
                    }
                  >
                    <Wrench className="mr-2 h-4 w-4" aria-hidden />
                    Repair Stale Outbox Markers ({num(diag?.failedOutboxCount ?? 0)} failed)
                  </Button>
                </div>
                <Panel title="Recent Workspace Governance Audit">
                  <PlainTable
                    rows={data?.recentAudit || []}
                    empty="No governance actions recorded for this workspace."
                    columns={[
                      { key: 'createdAt', name: 'When', render: (r) => when(r.createdAt) },
                      { key: 'action', name: 'Action', render: (r) => <code className="text-xs">{r.action}</code> },
                      { key: 'adminLabel', name: 'Admin' },
                      { key: 'reason', name: 'Reason' },
                    ]}
                  />
                </Panel>
              </div>
            )}
          </div>
        )}
      </LoadState>

      {maintDialog && (
        <ActionDialog
          title={maintDialog.title}
          description={maintDialog.description}
          confirm="Run Safe Maintenance"
          onClose={() => setMaintDialog(null)}
          onConfirm={async (auditReason) => {
            const res = await adminSend<any>('POST', `/attendance/workspaces/${workspaceId}/maintenance`, {
              action: maintDialog.action,
              lookbackDays: 14,
              reason: auditReason,
            });
            setMaintDialog(null);
            setDrawerNotice(
              `Maintenance ${res.action} completed cleanly: ${res.affectedCount} updated, ${res.skippedLockedCount} locked skipped.`,
            );
            await reload();
            onChanged();
          }}
        />
      )}
    </Drawer>
  );
}
