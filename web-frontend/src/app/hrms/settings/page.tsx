'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { CreditCard, Plus, Save, ShieldCheck, Trash2 } from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrmsApi, type HrmsOrgStructure, type HrmsSubscriptionState } from '@/lib/api/hrms.api';
import { HrmsAccessBanner, HrmsPageHeader } from '@/components/hrms/HrmsShell';
import { cn } from '@/lib/utils';

type SettingsTab = 'general' | 'fields' | 'roles' | 'audit';

export default function HrmsSettingsPage() {
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const [tab, setTab] = useState<SettingsTab>('general');
  const [subState, setSubState] = useState<HrmsSubscriptionState | null>(null);
  const [settings, setSettings] = useState<Record<string, any> | null>(null);
  const [rolePresets, setRolePresets] = useState<any[]>([]);
  const [structure, setStructure] = useState<HrmsOrgStructure | null>(null);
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

  const canManage = subState?.access === 'FULL' && hasPermission('hrms.settings.manage');

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const st = await hrmsApi.getStatus(activeWorkspaceId);
      setSubState(st);
      if (st.isPersonal || !st.available || st.access === 'BLOCKED') return;
      const [res, org] = await Promise.all([
        hrmsApi.getSettings(activeWorkspaceId),
        hrmsApi.getStructure(activeWorkspaceId).catch(() => null),
      ]);
      setSettings(res.settings);
      setRolePresets(res.rolePresets || []);
      setStructure(org);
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
      });
      setSettings(res.settings);
      setNotice('HR settings saved.');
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

  return (
    <div className="mx-auto max-w-[1440px] space-y-5 px-6 py-6">
      <HrmsPageHeader
        title="HR settings"
        subtitle="Employee numbering, custom fields, categories, HR role field permissions, and sensitive access audits"
        actions={
          <Link
            href="/billing"
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-hover"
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
                { key: 'general', label: 'Policies & numbering' },
                { key: 'fields', label: 'Custom fields & categories' },
                { key: 'roles', label: 'HR roles & field permissions' },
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
            <form onSubmit={handleSaveGeneral} className="max-w-3xl space-y-6 rounded-xl border border-border bg-surface p-6">
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-muted-foreground">Employee ID prefix</label>
                  <input
                    disabled={!canManage}
                    value={settings.employeeCodePrefix || 'EMP-'}
                    onChange={(e) => setSettings({ ...settings, employeeCodePrefix: e.target.value })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 font-mono text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-muted-foreground">Numeric padding</label>
                  <input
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
                  <label className="block text-xs font-medium text-muted-foreground">Default probation (days)</label>
                  <input
                    type="number"
                    min={0}
                    max={730}
                    disabled={!canManage}
                    value={settings.defaultProbationDays ?? 90}
                    onChange={(e) => setSettings({ ...settings, defaultProbationDays: Number(e.target.value) })}
                    className="mt-1 h-9 w-full rounded-lg border border-input-border bg-input px-3 font-mono text-sm"
                  />
                </div>
              </div>

              <div className="space-y-2.5 text-sm">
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
              </div>

              {canManage && (
                <div className="flex justify-end border-t border-border pt-4">
                  <button type="submit" disabled={busy} className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">
                    <Save className="h-4 w-4" strokeWidth={1.5} />
                    <span>Save settings</span>
                  </button>
                </div>
              )}
            </form>
          ) : tab === 'fields' ? (
            <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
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
                        <Plus className="h-3.5 w-3.5" />
                        <span>Add field</span>
                      </button>
                    </div>
                  </form>
                )}
                <ul className="divide-y divide-border text-xs">
                  {(structure?.customFields || []).length === 0 ? (
                    <li className="py-4 text-muted-foreground">No custom fields defined yet.</li>
                  ) : (
                    (structure?.customFields || []).map((cf: any) => (
                      <li key={cf.id} className="flex items-center justify-between py-2.5">
                        <div>
                          <span className="font-medium text-foreground">{cf.label}</span>
                          <span className="ml-2 font-mono text-[11px] text-muted-foreground">{cf.key}</span>
                          <span className="ml-2 text-muted-foreground">· {cf.fieldType}</span>
                        </div>
                        {canManage && (
                          <button type="button" onClick={() => activeWorkspaceId && void hrmsApi.deleteCustomField(activeWorkspaceId, cf.id).then(load)} className="text-muted-foreground hover:text-destructive">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </li>
                    ))
                  )}
                </ul>
              </section>

              <section className="rounded-xl border border-border bg-surface p-5 space-y-4">
                <h2 className="text-sm font-medium text-foreground">Employee categories</h2>
                {canManage && (
                  <form onSubmit={handleAddCategory} className="flex gap-2 border-b border-border pb-4">
                    <input required value={catName} onChange={(e) => setCatName(e.target.value)} placeholder="Category name (e.g. Field Operations, Executive)" className="h-9 flex-1 rounded-lg border border-input-border bg-input px-3 text-sm" />
                    <button type="submit" disabled={busy} className="inline-flex h-9 items-center gap-1 rounded-lg bg-primary px-3.5 text-xs font-medium text-primary-foreground">
                      <Plus className="h-3.5 w-3.5" />
                      <span>Add</span>
                    </button>
                  </form>
                )}
                <ul className="divide-y divide-border text-xs">
                  {(structure?.categories || []).length === 0 ? (
                    <li className="py-4 text-muted-foreground">No categories defined yet.</li>
                  ) : (
                    (structure?.categories || []).map((c: any) => (
                      <li key={c.id} className="flex items-center justify-between py-2.5">
                        <span className="font-medium text-foreground">{c.name}</span>
                        {canManage && (
                          <button type="button" onClick={() => activeWorkspaceId && void hrmsApi.deleteOrgUnit(activeWorkspaceId, 'categories', c.id).then(load)} className="text-muted-foreground hover:text-destructive">
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </li>
                    ))
                  )}
                </ul>
              </section>
            </div>
          ) : tab === 'roles' && settings ? (
            <form onSubmit={handleSaveGeneral} className="space-y-4">
              <div className="flex items-center justify-between rounded-xl border border-border bg-surface p-4 text-xs">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <ShieldCheck className="h-4 w-4 text-primary-ink" strokeWidth={1.5} />
                  <span>
                    Configure section-level visibility and editing across built-in HR roles. Assign roles to members in{' '}
                    <Link href="/people" className="font-medium text-primary-ink hover:underline">Members & Roles</Link>.
                  </span>
                </div>
                {canManage && (
                  <button type="submit" disabled={busy} className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground">
                    <Save className="h-3.5 w-3.5" />
                    <span>Save matrix</span>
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
                                    <input
                                      type="checkbox"
                                      disabled={!canManage}
                                      checked={Boolean(cell.view)}
                                      onChange={() => toggleRoleSection(preset.key, sec, 'view')}
                                    />
                                    <span>View</span>
                                  </label>
                                  <label className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                                    <input
                                      type="checkbox"
                                      disabled={!canManage}
                                      checked={Boolean(cell.edit)}
                                      onChange={() => toggleRoleSection(preset.key, sec, 'edit')}
                                    />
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
            </form>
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
