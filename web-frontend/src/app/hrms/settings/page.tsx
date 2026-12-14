'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  Bell,
  CreditCard,
  Play,
  Plus,
  RefreshCw,
  Save,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrmsApi, type HrmsOrgStructure, type HrmsSubscriptionState } from '@/lib/api/hrms.api';
import { hrmsPart05Api } from '@/lib/api/hrms-part05.api';
import { DOC_CATEGORY_LABELS, HrmsAccessBanner, HrmsPageHeader } from '@/components/hrms/HrmsShell';
import { MyWorkplaceAdminConfigCard } from '@/components/workplace/MyWorkplaceAdminConfigCard';
import { LifecycleStatusBadge } from '@/components/hrms/LifecycleSubNav';
import { cn } from '@/lib/utils';

type SettingsTab = 'general' | 'features' | 'fields' | 'roles' | 'exceptions' | 'automation' | 'audit';

const WORKSPACE_TOGGLE_CATALOG: Array<{ key: string; entitlementKey: keyof HrmsSubscriptionState['features']; label: string; desc: string }> = [
  { key: 'selfService', entitlementKey: 'selfService' as any, label: 'Employee self-service portal', desc: 'Allows employees to manage permitted profile fields, payslips, tax declarations, and requests.' },
  { key: 'analytics', entitlementKey: 'analytics' as any, label: 'HR analytics & custom report builder', desc: 'Enables workforce KPI dashboards and branded CSV/XLSX/PDF exports.' },
  { key: 'automation', entitlementKey: 'automation' as any, label: 'HR milestone & compliance automation', desc: 'Enables scheduled probation, expiry, birthday/anniversary, and compliance reminders.' },
  { key: 'recruitment', entitlementKey: 'recruitment' as any, label: 'Recruitment & ATS', desc: 'Job requisitions, candidate Kanban pipeline, interviews, offers, and public careers.' },
  { key: 'onboarding', entitlementKey: 'onboarding' as any, label: 'Onboarding & probation tracking', desc: 'Templates, checklists, pre-joining forms, and probation confirmation reviews.' },
  { key: 'performance', entitlementKey: 'performance' as any, label: 'Performance reviews & OKRs', desc: 'Goals, 360-degree reviews, recommendations, and PIP tracking.' },
  { key: 'learning', entitlementKey: 'learning' as any, label: 'Learning, skills & succession', desc: 'Training catalog, mandatory compliance, certifications, and succession plans.' },
  { key: 'assets', entitlementKey: 'assets' as any, label: 'Company asset tracking', desc: 'Asset registry, issue/transfer/return logs, and employee receipt acknowledgment.' },
  { key: 'helpdesk', entitlementKey: 'helpdesk' as any, label: 'HR helpdesk & confidential grievances', desc: 'Employee HR tickets and strictly isolated grievance case management.' },
  { key: 'offboarding', entitlementKey: 'offboarding' as any, label: 'Offboarding & exit clearance', desc: 'Resignations, multi-department clearance, task handovers, and F&F triggers.' },
];

const NOTIFICATION_PREF_ITEMS: Array<{ key: string; label: string }> = [
  { key: 'probationReminders', label: 'Probation completion reminders (14-day lead)' },
  { key: 'documentExpiryAlerts', label: 'Document & certification expiry alerts' },
  { key: 'birthdayWishes', label: 'Birthday milestones (birth year never exposed)' },
  { key: 'workAnniversaries', label: 'Work anniversary milestones' },
  { key: 'overdueApprovals', label: 'Overdue HRMS approval reminders' },
  { key: 'onboardingOverdue', label: 'Overdue onboarding checklist alerts' },
  { key: 'assetReturnReminders', label: 'Overdue assigned asset return reminders' },
  { key: 'performanceDeadlines', label: 'Performance review deadline reminders' },
  { key: 'recurringTrainingReminders', label: 'Mandatory & recurring training reminders' },
  { key: 'policyAcknowledgmentReminders', label: 'Pending mandatory policy acknowledgments' },
];

export default function HrmsSettingsPage() {
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const [tab, setTab] = useState<SettingsTab>('general');
  const [subState, setSubState] = useState<HrmsSubscriptionState | null>(null);
  const [settings, setSettings] = useState<Record<string, any> | null>(null);
  const [rolePresets, setRolePresets] = useState<any[]>([]);
  const [structure, setStructure] = useState<HrmsOrgStructure | null>(null);
  const [customForms, setCustomForms] = useState<any[]>([]);
  const [policyExceptions, setPolicyExceptions] = useState<any[]>([]);
  const [automationOverview, setAutomationOverview] = useState<any>(null);
  const [auditLogs, setAuditLogs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Custom field form
  const [cfKey, setCfKey] = useState('');
  const [cfLabel, setCfLabel] = useState('');
  const [cfType, setCfType] = useState('TEXT');
  const [cfSection, setCfSection] = useState('EMPLOYMENT');
  const [cfConfidential, setCfConfidential] = useState(false);

  // Category form
  const [catName, setCatName] = useState('');

  // Custom form builder
  const [formCode, setFormCode] = useState('');
  const [formTitle, setFormTitle] = useState('');
  const [formType, setFormType] = useState<'ONBOARDING' | 'EXIT' | 'SURVEY' | 'DECLARATION' | 'GENERAL'>('GENERAL');
  const [formFieldsCsv, setFormFieldsCsv] = useState('response_note:Additional Notes');

  // Policy exception form
  const [excCode, setExcCode] = useState('');
  const [excTitle, setExcTitle] = useState('');
  const [excArea, setExcArea] = useState<'LEAVE' | 'ATTENDANCE' | 'SHIFT' | 'PROBATION' | 'EXPENSE' | 'NOTICE_PERIOD' | 'DOCUMENT' | 'CUSTOM'>('LEAVE');
  const [excScope, setExcScope] = useState<'DEPARTMENT' | 'EMPLOYEE'>('DEPARTMENT');
  const [excDeptId, setExcDeptId] = useState('');
  const [excReason, setExcReason] = useState('');

  const canManage = subState?.access === 'FULL' && hasPermission('hrms.settings.manage');
  const canManageAutomation = subState?.access === 'FULL' && hasPermission('hrms.automation.manage');

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const st = await hrmsApi.getStatus(activeWorkspaceId);
      setSubState(st);
      if (st.isPersonal || !st.available || st.access === 'BLOCKED') return;
      const [res, org, forms, exceptions, autoOv] = await Promise.all([
        hrmsApi.getSettings(activeWorkspaceId),
        hrmsApi.getStructure(activeWorkspaceId).catch(() => null),
        hrmsPart05Api.listCustomForms(activeWorkspaceId).catch(() => []),
        hrmsPart05Api.listPolicyExceptions(activeWorkspaceId).catch(() => []),
        hrmsPart05Api.getAutomationOverview(activeWorkspaceId).catch(() => null),
      ]);
      setSettings(res.settings);
      setRolePresets(res.rolePresets || []);
      setStructure(org);
      setCustomForms(Array.isArray(forms) ? forms : []);
      setPolicyExceptions(Array.isArray(exceptions) ? exceptions : []);
      setAutomationOverview(autoOv);
      if (hasPermission('hrms.audit.view')) {
        const audit = await hrmsApi.getAuditLogs(activeWorkspaceId, { limit: 60 }).catch(() => ({ items: [] }));
        setAuditLogs(audit.items || []);
      }
    } catch (e: any) {
      setError(e?.message || 'Unable to load HR settings');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, hasPermission]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveGeneral = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !settings) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await hrmsApi.updateSettings(activeWorkspaceId, {
        employeeCodePrefix: settings.employeeCodePrefix,
        employeeCodePadding: Number(settings.employeeCodePadding),
        defaultProbationDays: Number(settings.defaultProbationDays),
        requireAcknowledgmentContracts: Boolean(settings.requireAcknowledgmentContracts),
        autoLinkMembersByContact: Boolean(settings.autoLinkMembersByContact),
        fieldPermissions: settings.fieldPermissions,
        documentPermissions: settings.documentPermissions,
        workspaceFeatureToggles: settings.workspaceFeatureToggles,
        numberingFormats: settings.numberingFormats,
        notificationPreferences: settings.notificationPreferences,
        retentionAndExportPolicy: settings.retentionAndExportPolicy,
        employeeRetentionMonths: Number(settings.employeeRetentionMonths || 84),
        careersPortalEnabled: Boolean(settings.careersPortalEnabled),
      } as any);
      setSettings(res.settings);
      setNotice('HR administration settings saved.');
    } catch (err: any) {
      setError(err?.message || 'Failed to save HR settings');
    } finally {
      setBusy(false);
    }
  };

  const handleAddField = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !cfKey.trim() || !cfLabel.trim()) return;
    setBusy(true);
    setError(null);
    try {
      await hrmsApi.saveCustomField(activeWorkspaceId, {
        key: cfKey.trim(),
        label: cfLabel.trim(),
        fieldType: cfType,
        section: cfSection,
        isConfidential: cfConfidential,
      });
      setCfKey('');
      setCfLabel('');
      setCfConfidential(false);
      setNotice('Custom employee field created.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Failed to create field');
    } finally {
      setBusy(false);
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !catName.trim()) return;
    setBusy(true);
    try {
      await hrmsApi.saveOrgUnit(activeWorkspaceId, 'categories', { name: catName.trim() });
      setCatName('');
      setNotice('Employee category added.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Failed to create category');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateCustomForm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !formCode.trim() || !formTitle.trim()) return;
    setBusy(true);
    try {
      const fields = formFieldsCsv
        .split(',')
        .map((pair) => pair.trim())
        .filter(Boolean)
        .map((pair) => {
          const [key, label] = pair.split(':').map((s) => s.trim());
          return { key: key || 'field', label: label || key || 'Field', type: 'TEXT', required: true };
        });
      await hrmsPart05Api.upsertCustomForm(activeWorkspaceId, {
        code: formCode.trim().toUpperCase(),
        title: formTitle.trim(),
        formType,
        fieldsJson: fields,
        isActive: true,
      });
      setFormCode('');
      setFormTitle('');
      setNotice('Custom HR form saved.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Failed to save custom form');
    } finally {
      setBusy(false);
    }
  };

  const handleCreateException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !excCode.trim() || !excTitle.trim()) return;
    setBusy(true);
    try {
      await hrmsPart05Api.upsertPolicyException(activeWorkspaceId, {
        code: excCode.trim().toUpperCase(),
        title: excTitle.trim(),
        policyArea: excArea,
        scopeType: excScope,
        departmentId: excScope === 'DEPARTMENT' ? excDeptId || undefined : undefined,
        overrideRulesJson: { configuredViaAdmin: true },
        reason: excReason.trim() || 'Authorized policy exception',
        effectiveFrom: new Date().toISOString().slice(0, 10),
        status: 'ACTIVE',
      });
      setExcCode('');
      setExcTitle('');
      setExcReason('');
      setNotice('Policy exception saved.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Failed to save policy exception');
    } finally {
      setBusy(false);
    }
  };

  const handleRunSweep = async () => {
    if (!activeWorkspaceId) return;
    setBusy(true);
    setError(null);
    try {
      const res = await hrmsPart05Api.runAutomationSweep(activeWorkspaceId);
      setNotice(
        `Sweep completed: ${res.runLog?.eventsEvaluated ?? 0} evaluated, ${res.runLog?.notificationsDispatched ?? 0} dispatched, ${res.runLog?.deduplicatedSkips ?? 0} deduplicated.`,
      );
      await load();
    } catch (err: any) {
      setError(err?.message || 'Automation sweep failed');
    } finally {
      setBusy(false);
    }
  };

  const handleRetryDelivery = async (deliveryId: string) => {
    if (!activeWorkspaceId) return;
    setBusy(true);
    try {
      await hrmsPart05Api.retryFailedDelivery(activeWorkspaceId, deliveryId, 'Retried from HR Settings');
      setNotice('Delivery queued for retry.');
      await load();
    } catch (err: any) {
      setError(err?.message || 'Could not retry delivery');
    } finally {
      setBusy(false);
    }
  };

  const toggleRoleSection = (roleKey: string, section: string, kind: 'view' | 'edit') => {
    if (!settings) return;
    const fp = { ...(settings.fieldPermissions || {}) };
    const rolePolicy = { ...(fp[roleKey] || {}) };
    const current = { ...(rolePolicy[section] || { view: false, edit: false }) };
    current[kind] = !current[kind];
    if (kind === 'edit' && current.edit) current.view = true;
    if (kind === 'view' && !current.view) current.edit = false;
    rolePolicy[section] = current;
    fp[roleKey] = rolePolicy;
    setSettings({ ...settings, fieldPermissions: fp });
  };

  const toggleDocCategoryFlag = (category: string, flag: 'employeeSelfView' | 'managerView') => {
    if (!settings) return;
    const dp = { ...(settings.documentPermissions || {}) };
    const cur = { ...(dp[category] || { rolesAllowed: ['OWNER', 'ADMIN', 'HR_ADMIN', 'HR_MANAGER'], employeeSelfView: true, managerView: false }) };
    cur[flag] = !cur[flag];
    dp[category] = cur;
    setSettings({ ...settings, documentPermissions: dp });
  };

  const toggleWorkspaceFeature = (key: string) => {
    if (!settings) return;
    const current = { ...(settings.workspaceFeatureToggles || {}) };
    current[key] = current[key] === false ? true : false;
    setSettings({ ...settings, workspaceFeatureToggles: current });
  };

  const toggleNotificationPref = (key: string) => {
    if (!settings) return;
    const current = { ...(settings.notificationPreferences || {}) };
    current[key] = current[key] === false ? true : false;
    setSettings({ ...settings, notificationPreferences: current });
  };

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-6">
      <HrmsPageHeader
        title="Centralized HR administration"
        subtitle="Subscription-aware feature toggles, numbering formats, custom fields & forms, field and document permissions, policy exceptions, automation sweeps, and audits."
        actions={
          <Link
            href="/billing"
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground transition-colors hover:bg-surface-hover"
          >
            <CreditCard className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
            <span>Manage HRMS subscription</span>
          </Link>
        }
      />

      <HrmsAccessBanner state={subState} />

      {error && <div className="rounded-lg border border-destructive/30 bg-surface px-4 py-3 text-sm text-destructive">{error}</div>}
      {notice && <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 px-4 py-2.5 text-sm text-emerald-700 dark:text-emerald-400">{notice}</div>}

      {subState?.available && subState.access !== 'BLOCKED' && (
        <>
          <div className="border-b border-border">
            <div role="tablist" aria-label="HR settings sections" className="flex gap-1 overflow-x-auto">
              {([
                { key: 'general', label: 'Numbering & retention' },
                { key: 'features', label: 'Feature toggles' },
                { key: 'fields', label: 'Custom fields, categories & forms' },
                { key: 'roles', label: 'Field & document permissions' },
                { key: 'exceptions', label: `Policy exceptions (${policyExceptions.length})` },
                { key: 'automation', label: 'Automation & notifications' },
                { key: 'audit', label: `Audit trail (${auditLogs.length})` },
              ] as const).map((t) => {
                const selected = tab === t.key;
                return (
                  <button
                    key={t.key}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    onClick={() => setTab(t.key)}
                    className={cn(
                      'relative shrink-0 px-3.5 py-2.5 text-sm font-medium transition-colors',
                      selected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {t.label}
                    {selected && <span aria-hidden="true" className="absolute inset-x-0 bottom-0 border-b-2 border-primary" />}
                  </button>
                );
              })}
            </div>
          </div>

          {loading ? (
            <div className="h-48 rounded-xl border border-border bg-surface p-6" />
          ) : tab === 'general' && settings ? (
            <form onSubmit={handleSaveGeneral} className="max-w-4xl space-y-6 rounded-xl border border-border bg-surface p-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                <div>
                  <label htmlFor="st-prefix" className="block text-xs font-medium text-muted-foreground">Employee ID prefix</label>
                  <input
                    id="st-prefix"
                    disabled={!canManage}
                    value={settings.employeeCodePrefix || 'EMP-'}
                    onChange={(e) => setSettings({ ...settings, employeeCodePrefix: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 font-mono text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="st-pad" className="block text-xs font-medium text-muted-foreground">Numeric padding</label>
                  <input
                    id="st-pad"
                    type="number"
                    min={2}
                    max={8}
                    disabled={!canManage}
                    value={settings.employeeCodePadding ?? 4}
                    onChange={(e) => setSettings({ ...settings, employeeCodePadding: Number(e.target.value) })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 font-mono text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="st-prob" className="block text-xs font-medium text-muted-foreground">Default probation (days)</label>
                  <input
                    id="st-prob"
                    type="number"
                    min={0}
                    max={730}
                    disabled={!canManage}
                    value={settings.defaultProbationDays ?? 90}
                    onChange={(e) => setSettings({ ...settings, defaultProbationDays: Number(e.target.value) })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 font-mono text-sm"
                  />
                </div>
                <div>
                  <label htmlFor="st-ret" className="block text-xs font-medium text-muted-foreground">Data retention (months)</label>
                  <input
                    id="st-ret"
                    type="number"
                    min={12}
                    max={240}
                    disabled={!canManage}
                    value={settings.employeeRetentionMonths ?? 84}
                    onChange={(e) => setSettings({ ...settings, employeeRetentionMonths: Number(e.target.value) })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 font-mono text-sm"
                  />
                </div>
              </div>

              <div className="border-t border-border pt-4">
                <h3 className="text-xs font-semibold text-foreground mb-3">Entity numbering prefixes</h3>
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  {[
                    { key: 'requisitionPrefix', label: 'Requisitions', def: 'REQ-' },
                    { key: 'offerPrefix', label: 'Offers', def: 'OFR-' },
                    { key: 'ticketPrefix', label: 'HR Tickets', def: 'HRD-' },
                    { key: 'transferPrefix', label: 'Transfers', def: 'TRF-' },
                  ].map((nf) => (
                    <div key={nf.key}>
                      <label className="block text-[11px] text-muted-foreground">{nf.label}</label>
                      <input
                        disabled={!canManage}
                        value={settings.numberingFormats?.[nf.key] || nf.def}
                        onChange={(e) =>
                          setSettings({
                            ...settings,
                            numberingFormats: { ...(settings.numberingFormats || {}), [nf.key]: e.target.value },
                          })
                        }
                        className="mt-1 h-8 w-full rounded-lg border border-input-border bg-input px-2.5 font-mono text-xs"
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5 border-t border-border pt-4 text-sm">
                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={Boolean(settings.requireAcknowledgmentContracts)}
                    onChange={(e) => setSettings({ ...settings, requireAcknowledgmentContracts: e.target.checked })}
                  />
                  <span className="text-foreground">Require employee acknowledgment for employment contracts and offer letters</span>
                </label>
                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={Boolean(settings.autoLinkMembersByContact)}
                    onChange={(e) => setSettings({ ...settings, autoLinkMembersByContact: e.target.checked })}
                  />
                  <span className="text-foreground">Suggest linking existing workspace members by matching email or phone</span>
                </label>
                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={Boolean(settings.careersPortalEnabled)}
                    onChange={(e) => setSettings({ ...settings, careersPortalEnabled: e.target.checked })}
                  />
                  <span className="text-foreground">Enable public careers portal for published external job openings</span>
                </label>
                <label className="flex items-center gap-2.5">
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={settings.retentionAndExportPolicy?.watermarkExports !== false}
                    onChange={(e) =>
                      setSettings({
                        ...settings,
                        retentionAndExportPolicy: {
                          ...(settings.retentionAndExportPolicy || {}),
                          watermarkExports: e.target.checked,
                        },
                      })
                    }
                  />
                  <span className="text-foreground">Watermark & audit-log all HR analytics and confidential exports</span>
                </label>
              </div>

              {canManage && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      if (!activeWorkspaceId) return;
                      setBusy(true);
                      setError(null);
                      void hrmsApi
                        .syncWorkspaceEmployees(activeWorkspaceId, 30)
                        .then((r) =>
                          setNotice(
                            `Workspace sync completed: ${r.createdCount} employee(s) created, ${r.linkedCount} linked, ${r.reconciledAttendanceCount} attendance days reconciled.`,
                          ),
                        )
                        .catch((err: any) => setError(err?.message || 'Workspace sync failed'))
                        .finally(() => setBusy(false));
                    }}
                    className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3.5 text-xs font-medium text-foreground hover:bg-surface-hover"
                  >
                    <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
                    <span>Sync workspace members &amp; attendance</span>
                  </button>
                  <button type="submit" disabled={busy} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">
                    <Save className="h-4 w-4" strokeWidth={1.5} />
                    <span>Save settings</span>
                  </button>
                </div>
              )}
            </form>
          ) : tab === 'features' && settings ? (
            <div className="space-y-6">
              <form onSubmit={handleSaveGeneral} className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface p-4 text-xs">
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <SlidersHorizontal className="h-4 w-4" />
                    <span>
                      Workspace HR admins can disable subscribed HRMS capabilities for their organization, but cannot enable modules restricted by Super Admin plan entitlements.
                    </span>
                  </div>
                  {canManage && (
                    <button type="submit" disabled={busy} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground">
                      <Save className="h-3.5 w-3.5" /> Save toggles
                    </button>
                  )}
                </div>

                <div className="grid gap-3 md:grid-cols-2">
                  {WORKSPACE_TOGGLE_CATALOG.map((item) => {
                    const superAdminEntitled = Boolean((subState?.features as any)?.[item.entitlementKey]);
                    const wsEnabled = settings.workspaceFeatureToggles?.[item.key] !== false;
                    return (
                      <div key={item.key} className="flex items-start justify-between gap-4 rounded-xl border border-border bg-surface p-4">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <p className="text-sm font-medium text-foreground">{item.label}</p>
                            <span className={cn('rounded px-1.5 py-0.5 text-[10px] font-medium', superAdminEntitled ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400' : 'bg-muted text-muted-foreground')}>
                              {superAdminEntitled ? 'Entitled by plan' : 'Locked by Super Admin'}
                            </span>
                          </div>
                          <p className="text-xs text-muted-foreground">{item.desc}</p>
                        </div>
                        <input
                          type="checkbox"
                          aria-label={`Toggle ${item.label}`}
                          disabled={!canManage || !superAdminEntitled}
                          checked={superAdminEntitled && wsEnabled}
                          onChange={() => toggleWorkspaceFeature(item.key)}
                          className="mt-1 h-4 w-4"
                        />
                      </div>
                    );
                  })}
                </div>
              </form>
              {activeWorkspaceId && canManage && (
                <MyWorkplaceAdminConfigCard workspaceId={activeWorkspaceId} />
              )}
            </div>
          ) : tab === 'fields' ? (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
              <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
                <h2 className="text-sm font-medium text-foreground">Custom employee fields</h2>
                {canManage && (
                  <form onSubmit={handleAddField} className="space-y-3 border-b border-border pb-4">
                    <div className="grid grid-cols-2 gap-2">
                      <input required value={cfLabel} onChange={(e) => setCfLabel(e.target.value)} placeholder="Label (e.g. T-shirt size)" className="h-9 rounded-lg border border-input-border bg-input px-3 text-sm" />
                      <input required value={cfKey} onChange={(e) => setCfKey(e.target.value)} placeholder="Key (e.g. tshirt_size)" className="h-9 rounded-lg border border-input-border bg-input px-3 font-mono text-sm" />
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <select value={cfType} onChange={(e) => setCfType(e.target.value)} className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-xs">
                        <option value="TEXT">Text</option>
                        <option value="NUMBER">Number</option>
                        <option value="DATE">Date</option>
                        <option value="SELECT">Select</option>
                        <option value="BOOLEAN">Yes/No</option>
                      </select>
                      <select value={cfSection} onChange={(e) => setCfSection(e.target.value)} className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-xs">
                        <option value="EMPLOYMENT">Employment</option>
                        <option value="PERSONAL">Personal</option>
                        <option value="CONFIDENTIAL">Confidential</option>
                      </select>
                      <label className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                        <input type="checkbox" checked={cfConfidential} onChange={(e) => setCfConfidential(e.target.checked)} />
                        <span>Confidential</span>
                      </label>
                      <button type="submit" disabled={busy} className="ml-auto inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground">
                        <Plus className="h-3.5 w-3.5" /> Add field
                      </button>
                    </div>
                  </form>
                )}
                <ul className="divide-y divide-border text-xs">
                  {(structure?.customFields || []).map((cf: any) => (
                    <li key={cf.id} className="flex items-center justify-between py-2.5">
                      <div>
                        <span className="font-medium text-foreground">{cf.label}</span>
                        <span className="ml-2 font-mono text-[11px] text-muted-foreground">{cf.key}</span>
                      </div>
                      {canManage && (
                        <button type="button" onClick={() => activeWorkspaceId && void hrmsApi.deleteCustomField(activeWorkspaceId, cf.id).then(load)} className="text-muted-foreground hover:text-destructive">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>

              <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
                <h2 className="text-sm font-medium text-foreground">Employee categories</h2>
                {canManage && (
                  <form onSubmit={handleAddCategory} className="flex gap-2 border-b border-border pb-4">
                    <input required value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="Category name (e.g. Executive)" className="h-9 flex-1 rounded-lg border border-input-border bg-input px-3 text-sm" />
                    <button type="submit" disabled={busy} className="inline-flex h-9 items-center gap-1 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground">
                      <Plus className="h-3.5 w-3.5" /> Add
                    </button>
                  </form>
                )}
                <ul className="divide-y divide-border text-xs">
                  {(structure?.categories || []).map((c: any) => (
                    <li key={c.id} className="flex items-center justify-between py-2.5">
                      <span className="font-medium text-foreground">{c.name}</span>
                      {canManage && (
                        <button type="button" onClick={() => activeWorkspaceId && void hrmsApi.deleteOrgUnit(activeWorkspaceId, 'categories', c.id).then(load)} className="text-muted-foreground hover:text-destructive">
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </section>

              <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
                <h2 className="text-sm font-medium text-foreground">Custom HR forms</h2>
                {canManage && (
                  <form onSubmit={handleCreateCustomForm} className="space-y-2.5 border-b border-border pb-4">
                    <div className="grid grid-cols-2 gap-2">
                      <input required value={formCode} onChange={(e) => setFormCode(e.target.value)} placeholder="Code (e.g. WFH_DECL)" className="h-9 rounded-lg border border-input-border bg-input px-3 font-mono text-xs" />
                      <select value={formType} onChange={(e) => setFormType(e.target.value as any)} className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-xs">
                        <option value="GENERAL">General</option>
                        <option value="ONBOARDING">Onboarding</option>
                        <option value="DECLARATION">Declaration</option>
                        <option value="SURVEY">Survey</option>
                        <option value="EXIT">Exit</option>
                      </select>
                    </div>
                    <input required value={formTitle} onChange={(e) => setFormTitle(e.target.value)} placeholder="Form title" className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm" />
                    <input value={formFieldsCsv} onChange={(e) => setFormFieldsCsv(e.target.value)} placeholder="key:Label, key2:Label 2" className="h-9 w-full rounded-lg border border-input-border bg-input px-3 font-mono text-xs" />
                    <button type="submit" disabled={busy} className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground">
                      <Plus className="h-3.5 w-3.5" /> Save form
                    </button>
                  </form>
                )}
                <ul className="divide-y divide-border text-xs">
                  {customForms.map((f) => (
                    <li key={f.id} className="py-2.5">
                      <p className="font-medium text-foreground">{f.title}</p>
                      <p className="font-mono text-[11px] text-muted-foreground">{f.code} · {f.formType}</p>
                    </li>
                  ))}
                </ul>
              </section>
            </div>
          ) : tab === 'roles' && settings ? (
            <form onSubmit={handleSaveGeneral} className="space-y-6">
              <div className="flex items-center justify-between rounded-xl border border-border bg-surface p-4 text-xs">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <ShieldCheck className="h-4 w-4 text-primary-ink" strokeWidth={1.5} />
                  <span>
                    Configure section-level field access and document-category visibility across HR roles. Assign roles in{' '}
                    <Link href="/people" className="font-medium text-primary-ink hover:underline">Members & Roles</Link>.
                  </span>
                </div>
                {canManage && (
                  <button type="submit" disabled={busy} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground">
                    <Save className="h-3.5 w-3.5" /> Save permissions
                  </button>
                )}
              </div>

              <div tabIndex={0} role="region" aria-label="HR role field permissions matrix" className="overflow-x-auto rounded-xl border border-border bg-surface">
                <table className="w-full min-w-[780px] border-collapse text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 font-medium text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-4 py-3">HR role</th>
                      <th scope="col" className="px-3 py-3">Scope</th>
                      {(['employment', 'personal', 'emergency', 'qualifications', 'bank', 'confidential'] as const).map((sec) => (
                        <th key={sec} scope="col" className="px-3 py-3 capitalize">{sec}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {rolePresets.map((preset) => {
                      const row = settings.fieldPermissions?.[preset.key] || {};
                      return (
                        <tr key={preset.key}>
                          <th scope="row" className="px-4 py-3 font-normal">
                            <p className="font-medium text-foreground">{preset.label}</p>
                            <p className="text-[11px] text-muted-foreground">{preset.description}</p>
                          </th>
                          <td className="px-3 py-3 font-mono text-[11px] text-muted-foreground">{preset.scope}</td>
                          {(['employment', 'personal', 'emergency', 'qualifications', 'bank', 'confidential'] as const).map((sec) => {
                            const cell = row[sec] || { view: false, edit: false };
                            return (
                              <td key={sec} className="px-3 py-3">
                                <div className="flex flex-col gap-1">
                                  <label className="inline-flex items-center gap-1 text-[11px]">
                                    <input type="checkbox" disabled={!canManage} checked={Boolean(cell.view)} onChange={() => toggleRoleSection(preset.key, sec, 'view')} />
                                    <span>View</span>
                                  </label>
                                  <label className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                                    <input type="checkbox" disabled={!canManage} checked={Boolean(cell.edit)} onChange={() => toggleRoleSection(preset.key, sec, 'edit')} />
                                    <span>Edit</span>
                                  </label>
                                </div>
                              </td>
                            );
                          })}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="overflow-x-auto rounded-xl border border-border bg-surface">
                <table className="w-full min-w-[600px] border-collapse text-left text-xs">
                  <thead className="border-b border-border bg-muted/40 font-medium text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-4 py-3">Document category</th>
                      <th scope="col" className="px-4 py-3">Employee self-view</th>
                      <th scope="col" className="px-4 py-3">Reporting manager view</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {Object.entries(DOC_CATEGORY_LABELS).map(([catKey, label]) => {
                      const rule = settings.documentPermissions?.[catKey] || { employeeSelfView: true, managerView: false };
                      return (
                        <tr key={catKey}>
                          <td className="px-4 py-2.5 font-medium text-foreground">{label}</td>
                          <td className="px-4 py-2.5">
                            <input
                              type="checkbox"
                              disabled={!canManage}
                              checked={Boolean(rule.employeeSelfView)}
                              onChange={() => toggleDocCategoryFlag(catKey, 'employeeSelfView')}
                            />
                          </td>
                          <td className="px-4 py-2.5">
                            <input
                              type="checkbox"
                              disabled={!canManage}
                              checked={Boolean(rule.managerView)}
                              onChange={() => toggleDocCategoryFlag(catKey, 'managerView')}
                            />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </form>
          ) : tab === 'exceptions' ? (
            <div className="grid gap-5 lg:grid-cols-3">
              {canManage && (
                <form onSubmit={handleCreateException} className="rounded-xl border border-border bg-surface p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-foreground">Create policy exception</h3>
                  <input required value={excCode} onChange={(e) => setExcCode(e.target.value)} placeholder="Code (e.g. ENG-WFH-2026)" className="h-9 w-full rounded-lg border border-input-border bg-input px-3 font-mono text-xs" />
                  <input required value={excTitle} onChange={(e) => setExcTitle(e.target.value)} placeholder="Exception title" className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-sm" />
                  <div className="grid grid-cols-2 gap-2">
                    <select value={excArea} onChange={(e) => setExcArea(e.target.value as any)} className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-xs">
                      <option value="LEAVE">Leave</option>
                      <option value="ATTENDANCE">Attendance</option>
                      <option value="SHIFT">Shift</option>
                      <option value="PROBATION">Probation</option>
                      <option value="EXPENSE">Expense</option>
                      <option value="NOTICE_PERIOD">Notice period</option>
                      <option value="DOCUMENT">Document</option>
                    </select>
                    <select value={excScope} onChange={(e) => setExcScope(e.target.value as any)} className="h-9 rounded-lg border border-input-border bg-input px-2.5 text-xs">
                      <option value="DEPARTMENT">Department</option>
                      <option value="EMPLOYEE">Employee</option>
                    </select>
                  </div>
                  {excScope === 'DEPARTMENT' && (
                    <select value={excDeptId} onChange={(e) => setExcDeptId(e.target.value)} className="h-9 w-full rounded-lg border border-input-border bg-input px-2.5 text-xs">
                      <option value="">Select department</option>
                      {(structure?.departments || []).map((d) => (
                        <option key={d.id} value={d.id}>{d.name}</option>
                      ))}
                    </select>
                  )}
                  <textarea rows={2} required value={excReason} onChange={(e) => setExcReason(e.target.value)} placeholder="Reason & override summary" className="w-full rounded-lg border border-input-border bg-input p-2.5 text-xs" />
                  <button type="submit" disabled={busy} className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground">
                    <Plus className="h-3.5 w-3.5" /> Add exception
                  </button>
                </form>
              )}

              <section className="rounded-xl border border-border bg-surface p-5 space-y-3 lg:col-span-2">
                <h3 className="text-sm font-semibold text-foreground">Active department & employee overrides</h3>
                {policyExceptions.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No policy exceptions configured.</p>
                ) : (
                  <div className="divide-y divide-border">
                    {policyExceptions.map((ex) => (
                      <div key={ex.id} className="flex items-center justify-between gap-3 py-3 text-xs">
                        <div>
                          <p className="font-medium text-foreground">{ex.title} <span className="font-mono text-[11px] text-muted-foreground">({ex.code})</span></p>
                          <p className="text-muted-foreground">{ex.policyArea} · {ex.scopeType} · {ex.reason}</p>
                        </div>
                        <LifecycleStatusBadge status={ex.status} />
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          ) : tab === 'automation' && settings ? (
            <div className="space-y-6">
              <form onSubmit={handleSaveGeneral} className="rounded-xl border border-border bg-surface p-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
                      <Bell className="h-4 w-4 text-muted-foreground" /> Automated HR alerts & reminders
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      Runs every 15 minutes via DB-leased scheduler with deterministic deduplication and permission-safe payloads.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    {canManageAutomation && (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRunSweep()}
                        className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-xs font-medium hover:bg-surface-hover"
                      >
                        <Play className="h-3.5 w-3.5" /> Run sweep now
                      </button>
                    )}
                    {canManage && (
                      <button type="submit" disabled={busy} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground">
                        <Save className="h-3.5 w-3.5" /> Save preferences
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid gap-2.5 sm:grid-cols-2">
                  {NOTIFICATION_PREF_ITEMS.map((item) => (
                    <label key={item.key} className="flex items-center gap-2.5 rounded-lg border border-border bg-card px-3 py-2 text-xs">
                      <input
                        type="checkbox"
                        disabled={!canManage}
                        checked={settings.notificationPreferences?.[item.key] !== false}
                        onChange={() => toggleNotificationPref(item.key)}
                      />
                      <span className="text-foreground">{item.label}</span>
                    </label>
                  ))}
                </div>
              </form>

              <div className="grid gap-5 lg:grid-cols-2">
                <section className="rounded-xl border border-border bg-surface p-5 space-y-3">
                  <h3 className="text-sm font-semibold text-foreground">Recent sweep runs</h3>
                  {(automationOverview?.recentRuns || []).length === 0 ? (
                    <p className="text-xs text-muted-foreground">No sweeps executed yet.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-border text-muted-foreground">
                          <tr>
                            <th className="pb-2 font-medium">Mode</th>
                            <th className="pb-2 font-medium">Evaluated</th>
                            <th className="pb-2 font-medium">Dispatched</th>
                            <th className="pb-2 font-medium">Deduped</th>
                            <th className="pb-2 font-medium">Time</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-border">
                          {automationOverview.recentRuns.map((r: any) => (
                            <tr key={r.id}>
                              <td className="py-2 font-mono">{r.triggerMode}</td>
                              <td className="py-2 tabular-nums">{r.eventsEvaluated}</td>
                              <td className="py-2 tabular-nums">{r.notificationsDispatched}</td>
                              <td className="py-2 tabular-nums">{r.deduplicatedSkips}</td>
                              <td className="py-2 tabular-nums text-muted-foreground">{new Date(r.createdAt).toLocaleString()}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </section>

                <section className="rounded-xl border border-border bg-surface p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-foreground">HRMS notification delivery logs</h3>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      Failed: {automationOverview?.failedDeliveriesCount ?? 0}
                    </span>
                  </div>
                  {(automationOverview?.recentDeliveries || []).length === 0 ? (
                    <p className="text-xs text-muted-foreground">No HRMS notification deliveries logged yet.</p>
                  ) : (
                    <div className="divide-y divide-border text-xs">
                      {automationOverview.recentDeliveries.slice(0, 12).map((d: any) => (
                        <div key={d.id} className="flex items-center justify-between gap-2 py-2.5">
                          <div className="min-w-0">
                            <p className="truncate font-mono text-[11px] font-medium text-foreground">{d.eventKey}</p>
                            <p className="text-[11px] text-muted-foreground">{d.channel} · {d.recipientMasked}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <LifecycleStatusBadge status={d.status} />
                            {d.status === 'FAILED' && canManageAutomation && (
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleRetryDelivery(d.id)}
                                className="inline-flex h-6 items-center gap-1 rounded border border-border px-2 text-[11px] hover:bg-surface-hover"
                              >
                                <RefreshCw className="h-3 w-3" /> Retry
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          ) : (
            <div className="rounded-xl border border-border bg-surface">
              {auditLogs.length === 0 ? (
                <p className="p-8 text-center text-sm text-muted-foreground">No HR audit trail events recorded yet.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {auditLogs.map((log) => (
                    <li key={log.id} className="flex flex-col gap-1 px-5 py-3 text-xs sm:flex-row sm:items-center sm:justify-between">
                      <div>
                        <span className="rounded border border-border bg-muted/60 px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                          {log.category}
                        </span>
                        <span className="ml-2 font-medium text-foreground">{log.summary}</span>
                        {log.actor?.displayName && (
                          <span className="ml-2 text-muted-foreground">by {log.actor.displayName}</span>
                        )}
                      </div>
                      <span className="font-mono text-muted-foreground tabular-nums">
                        {new Date(log.createdAt).toLocaleString()}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}
