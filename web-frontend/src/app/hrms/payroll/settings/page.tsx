'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Plus, RefreshCw, ShieldAlert, ShieldCheck } from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  hrmsPayrollApi,
  type PayrollSettings,
  type StatutoryReadiness,
  type StatutoryRuleSet,
} from '@/lib/api/hrms-payroll.api';
import { HrmsPageHeader } from '@/components/hrms/HrmsShell';
import { NativeModalDialog, PayrollStatusBadge, PayrollSubNav } from '@/components/hrms/PayrollSubNav';

export default function PayrollSettingsPage() {
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const [settings, setSettings] = useState<PayrollSettings | null>(null);
  const [readiness, setReadiness] = useState<StatutoryReadiness | null>(null);
  const [rules, setRules] = useState<StatutoryRuleSet[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Verify rule modal
  const [verifyRule, setVerifyRule] = useState<StatutoryRuleSet | null>(null);
  const [verifyNotes, setVerifyNotes] = useState('');

  // Custom / Edit rule modal
  const [editRuleOpen, setEditRuleOpen] = useState(false);
  const [ruleForm, setRuleForm] = useState({
    id: '',
    jurisdiction: 'IN',
    ruleType: 'PF',
    code: '',
    name: '',
    effectiveFrom: new Date().toISOString().slice(0, 10),
    configJson: '{\n  "employeeRatePct": 12,\n  "employerEpfRatePct": 3.67,\n  "employerEpsRatePct": 8.33,\n  "wageCeiling": 15000,\n  "restrictToCeilingDefault": true\n}',
  });

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const [sRes, rRes] = await Promise.all([
        hrmsPayrollApi.getSettings(activeWorkspaceId),
        hrmsPayrollApi.listStatutoryRules(activeWorkspaceId),
      ]);
      setSettings(sRes.settings);
      setReadiness(rRes.readiness);
      setRules(rRes.items);
    } catch (e: any) {
      setError(e?.message || 'Unable to load payroll settings');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !settings) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await hrmsPayrollApi.updateSettings(activeWorkspaceId, {
        currency: settings.currency,
        cycleFrequency: settings.cycleFrequency,
        attendanceCutoffDay: Number(settings.attendanceCutoffDay),
        payDayOfMonth: Number(settings.payDayOfMonth),
        lopDayBasis: settings.lopDayBasis,
        standardWorkingDays: Number(settings.standardWorkingDays),
        standardDailyHours: Number(settings.standardDailyHours),
        roundingMode: settings.roundingMode,
        fiscalYearStartMonth: Number(settings.fiscalYearStartMonth),
        jurisdiction: settings.jurisdiction,
        statutoryEnabled: settings.statutoryEnabled,
        requireStatutoryVerification: settings.requireStatutoryVerification,
        requireSeparateApprover: settings.requireSeparateApprover,
        varianceAlertThresholdPct: Number(settings.varianceAlertThresholdPct),
        weekendOvertimeMultiplier: Number(settings.weekendOvertimeMultiplier ?? 1.75),
        holidayOvertimeMultiplier: Number(settings.holidayOvertimeMultiplier ?? 2.0),
        nightOvertimeMultiplier: Number(settings.nightOvertimeMultiplier ?? 1.5),
        overtimePayWithCompOffAllowed: Boolean(settings.overtimePayWithCompOffAllowed),
        autoPublishPayslipsOnFinalize: settings.autoPublishPayslipsOnFinalize,
        bankExportFormat: settings.bankExportFormat,
      });
      setNotice('Payroll settings saved.');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Unable to save payroll settings');
    } finally {
      setSaving(false);
    }
  };

  const handleSeedIndia = async () => {
    if (!activeWorkspaceId) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const res = await hrmsPayrollApi.seedIndianStatutoryRules(activeWorkspaceId);
      setNotice(res.notice);
      await load();
    } catch (e: any) {
      setError(e?.message || 'Failed to seed Indian starter templates');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    setSaving(true);
    setError(null);
    try {
      const parsedConfig = JSON.parse(ruleForm.configJson);
      await hrmsPayrollApi.upsertStatutoryRule(activeWorkspaceId, {
        id: ruleForm.id || undefined,
        jurisdiction: ruleForm.jurisdiction,
        ruleType: ruleForm.ruleType,
        code: ruleForm.code,
        name: ruleForm.name,
        effectiveFrom: ruleForm.effectiveFrom,
        config: parsedConfig,
      });
      setEditRuleOpen(false);
      setNotice('Saved statutory rule set in DRAFT status. Authorized verification is required before production use.');
      await load();
    } catch (e: any) {
      setError(e?.message || 'Invalid JSON configuration or unable to save rule set');
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !verifyRule) return;
    setSaving(true);
    setError(null);
    try {
      await hrmsPayrollApi.verifyStatutoryRule(activeWorkspaceId, verifyRule.id, verifyNotes);
      setVerifyRule(null);
      setVerifyNotes('');
      setNotice(`Verified ${verifyRule.code} v${verifyRule.version} for production payroll.`);
      await load();
    } catch (e: any) {
      setError(e?.message || 'Unable to verify statutory rule set');
    } finally {
      setSaving(false);
    }
  };

  const canVerify = hasPermission('hrms.payroll.approve');

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-6 py-6">
      <HrmsPageHeader
        title="Payroll settings &amp; statutory rules"
        subtitle="Configure pay cycles, cut-offs, LOP proration, maker-checker governance, and effective-dated jurisdiction statutory rules"
        actions={
          <button type="button" onClick={() => void load()} className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-hover">
            <RefreshCw className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
            <span>Refresh</span>
          </button>
        }
      />

      <PayrollSubNav />

      {error && <div role="alert" className="rounded-xl border border-destructive/30 bg-surface p-4 text-sm text-destructive">{error}</div>}
      {notice && (
        <div role="status" className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/5 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-400">
          <CheckCircle2 className="h-4 w-4" strokeWidth={1.5} />
          <span>{notice}</span>
        </div>
      )}

      {!loading && settings && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Cycle & Security Policy Form */}
          <form onSubmit={handleSaveSettings} className="space-y-4 rounded-xl border border-border bg-surface p-6 lg:col-span-5">
            <h2 className="text-sm font-medium text-foreground">Cycle, proration &amp; governance</h2>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ps-curr" className="block text-xs font-medium text-foreground">Currency</label>
                <input id="ps-curr" value={settings.currency} onChange={(e) => setSettings({ ...settings, currency: e.target.value.toUpperCase() })} autoCorrect="off" spellCheck={false} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
              </div>
              <div>
                <label htmlFor="ps-jur" className="block text-xs font-medium text-foreground">Jurisdiction</label>
                <input id="ps-jur" value={settings.jurisdiction} onChange={(e) => setSettings({ ...settings, jurisdiction: e.target.value.toUpperCase() })} autoCorrect="off" spellCheck={false} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ps-cutoff" className="block text-xs font-medium text-foreground">Attendance cut-off day</label>
                <input id="ps-cutoff" type="text" inputMode="numeric" value={String(settings.attendanceCutoffDay)} onChange={(e) => setSettings({ ...settings, attendanceCutoffDay: Number(e.target.value) || 25 })} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
              </div>
              <div>
                <label htmlFor="ps-payday" className="block text-xs font-medium text-foreground">Pay day of month</label>
                <input id="ps-payday" type="text" inputMode="numeric" value={String(settings.payDayOfMonth)} onChange={(e) => setSettings({ ...settings, payDayOfMonth: Number(e.target.value) || 1 })} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ps-lop" className="block text-xs font-medium text-foreground">LOP day basis</label>
                <select id="ps-lop" value={settings.lopDayBasis} onChange={(e) => setSettings({ ...settings, lopDayBasis: e.target.value })} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm">
                  <option value="CALENDAR_DAYS">Calendar days</option>
                  <option value="WORKING_DAYS">Working days</option>
                  <option value="FIXED_30_DAYS">Fixed 30 days</option>
                </select>
              </div>
              <div>
                <label htmlFor="ps-round" className="block text-xs font-medium text-foreground">Rounding rule</label>
                <select id="ps-round" value={settings.roundingMode} onChange={(e) => setSettings({ ...settings, roundingMode: e.target.value })} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm">
                  <option value="NEAREST_UNIT">Nearest whole unit</option>
                  <option value="TWO_DECIMALS">Exact 2 decimals</option>
                  <option value="CEIL_UNIT">Round up unit</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="ps-workdays" className="block text-xs font-medium text-foreground">Standard working days</label>
                <input id="ps-workdays" type="number" step="0.5" min={1} max={31} value={String(settings.standardWorkingDays ?? 26)} onChange={(e) => setSettings({ ...settings, standardWorkingDays: e.target.value })} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm tabular-nums" />
              </div>
              <div>
                <label htmlFor="ps-dailyhrs" className="block text-xs font-medium text-foreground">Standard daily hours</label>
                <input id="ps-dailyhrs" type="number" step="0.5" min={1} max={24} value={String(settings.standardDailyHours ?? 8)} onChange={(e) => setSettings({ ...settings, standardDailyHours: e.target.value })} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm tabular-nums" />
              </div>
            </div>

            <div className="grid grid-cols-3 gap-3">
              <div>
                <label htmlFor="ps-ot-wknd" className="block text-xs font-medium text-foreground">Weekend OT (×)</label>
                <input id="ps-ot-wknd" type="number" step="0.25" min={1} max={5} value={String(settings.weekendOvertimeMultiplier ?? 1.75)} onChange={(e) => setSettings({ ...settings, weekendOvertimeMultiplier: e.target.value })} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm tabular-nums" />
              </div>
              <div>
                <label htmlFor="ps-ot-hol" className="block text-xs font-medium text-foreground">Holiday OT (×)</label>
                <input id="ps-ot-hol" type="number" step="0.25" min={1} max={5} value={String(settings.holidayOvertimeMultiplier ?? 2.0)} onChange={(e) => setSettings({ ...settings, holidayOvertimeMultiplier: e.target.value })} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm tabular-nums" />
              </div>
              <div>
                <label htmlFor="ps-ot-night" className="block text-xs font-medium text-foreground">Night OT (×)</label>
                <input id="ps-ot-night" type="number" step="0.25" min={1} max={5} value={String(settings.nightOvertimeMultiplier ?? 1.5)} onChange={(e) => setSettings({ ...settings, nightOvertimeMultiplier: e.target.value })} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm tabular-nums" />
              </div>
            </div>

            <div>
              <label htmlFor="ps-bank" className="block text-xs font-medium text-foreground">Bank transfer advice export format</label>
              <select id="ps-bank" value={settings.bankExportFormat} onChange={(e) => setSettings({ ...settings, bankExportFormat: e.target.value })} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2.5 text-sm">
                <option value="CSV_GENERIC">Generic CSV advice</option>
                <option value="INDIA_NEFT">India NEFT / RTGS CSV</option>
                <option value="ACH_BATCH">ACH batch CSV</option>
              </select>
            </div>

            <fieldset className="space-y-2 rounded-lg border border-border p-3 text-xs">
              <legend className="px-1 font-medium text-muted-foreground">Security &amp; compliance controls</legend>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={settings.statutoryEnabled} onChange={(e) => setSettings({ ...settings, statutoryEnabled: e.target.checked })} />
                <span>Enable statutory tax &amp; contribution deductions</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={settings.requireStatutoryVerification} onChange={(e) => setSettings({ ...settings, requireStatutoryVerification: e.target.checked })} />
                <span>Require authorized statutory verification before production runs</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={settings.requireSeparateApprover} onChange={(e) => setSettings({ ...settings, requireSeparateApprover: e.target.checked })} />
                <span>Enforce maker-checker (preparer cannot self-approve)</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={settings.autoPublishPayslipsOnFinalize} onChange={(e) => setSettings({ ...settings, autoPublishPayslipsOnFinalize: e.target.checked })} />
                <span>Auto-publish payslips to employees upon run finalization</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={Boolean(settings.overtimePayWithCompOffAllowed)} onChange={(e) => setSettings({ ...settings, overtimePayWithCompOffAllowed: e.target.checked })} />
                <span>Allow double claim (overtime pay together with comp-off credit on the same day)</span>
              </label>
            </fieldset>

            <button type="submit" disabled={saving} className="h-9 w-full rounded-lg bg-primary text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50">
              {saving ? 'Saving...' : 'Save payroll settings'}
            </button>
          </form>

          {/* Statutory Rule Sets Manager */}
          <section className="space-y-4 rounded-xl border border-border bg-surface p-6 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-medium text-foreground">Jurisdiction statutory rule sets</h2>
                <p className="text-xs text-muted-foreground">Effective-dated, configurable PF, ESI, PT, TDS, and custom statutory rules</p>
              </div>
              <div className="flex gap-2">
                <button type="button" disabled={saving} onClick={() => void handleSeedIndia()} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium text-foreground hover:bg-surface-hover">
                  <span>Load India starter drafts</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setRuleForm({
                      id: '',
                      jurisdiction: settings.jurisdiction || 'IN',
                      ruleType: 'PF',
                      code: '',
                      name: '',
                      effectiveFrom: new Date().toISOString().slice(0, 10),
                      configJson: '{\n  "employeeRatePct": 12,\n  "employerEpfRatePct": 3.67,\n  "employerEpsRatePct": 8.33,\n  "wageCeiling": 15000,\n  "restrictToCeilingDefault": true\n}',
                    });
                    setEditRuleOpen(true);
                  }}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
                >
                  <Plus className="h-3.5 w-3.5" strokeWidth={1.5} /><span>Add rule set</span>
                </button>
              </div>
            </div>

            {readiness && (
              <div className={`flex items-start gap-2 rounded-lg border px-3.5 py-2.5 text-xs ${readiness.ready ? 'border-emerald-500/30 bg-emerald-500/5 text-emerald-700 dark:text-emerald-400' : 'border-amber-500/40 bg-amber-500/5 text-amber-700 dark:text-amber-400'}`}>
                {readiness.ready ? <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} /> : <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={1.5} />}
                <span>{readiness.message}</span>
              </div>
            )}

            <div className="divide-y divide-border rounded-lg border border-border">
              {rules.length === 0 ? (
                <p className="p-6 text-center text-xs text-muted-foreground">
                  No statutory rules configured yet. Load configurable India starter drafts or create a custom jurisdiction rule set.
                </p>
              ) : (
                rules.map((r) => (
                  <div key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-4 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-medium text-foreground">{r.code} v{r.version}</span>
                        <PayrollStatusBadge status={r.status} />
                      </div>
                      <p className="font-medium text-foreground">{r.name}</p>
                      <p className="text-muted-foreground">
                        {r.jurisdiction} · {r.ruleType} · Effective {String(r.effectiveFrom).slice(0, 10)}
                        {r.verifiedAt && <> · Verified {String(r.verifiedAt).slice(0, 10)}</>}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setRuleForm({
                            id: r.id,
                            jurisdiction: r.jurisdiction,
                            ruleType: r.ruleType,
                            code: r.code,
                            name: r.name,
                            effectiveFrom: String(r.effectiveFrom).slice(0, 10),
                            configJson: JSON.stringify(r.config, null, 2),
                          });
                          setEditRuleOpen(true);
                        }}
                        className="h-7 rounded border border-border px-2.5 text-xs text-foreground hover:bg-surface-hover"
                      >
                        Edit JSON
                      </button>
                      {canVerify && r.status === 'DRAFT' && (
                        <button
                          type="button"
                          onClick={() => setVerifyRule(r)}
                          className="h-7 rounded bg-emerald-600 px-2.5 text-xs font-medium text-white hover:bg-emerald-700"
                        >
                          Verify for production
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          </section>
        </div>
      )}

      <NativeModalDialog open={editRuleOpen} title="Configure statutory rule set" subtitle="Editing a verified rule automatically creates a new DRAFT version requiring re-verification." onClose={() => setEditRuleOpen(false)} maxWidthClass="max-w-2xl">
        <form onSubmit={handleSaveRule} className="space-y-4">
          <div className="grid grid-cols-3 gap-3">
            <div><label htmlFor="sr-jur" className="block text-xs font-medium">Jurisdiction *</label><input id="sr-jur" required value={ruleForm.jurisdiction} onChange={(e) => setRuleForm((f) => ({ ...f, jurisdiction: e.target.value.toUpperCase() }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" /></div>
            <div>
              <label htmlFor="sr-type" className="block text-xs font-medium">Rule type</label>
              <select id="sr-type" value={ruleForm.ruleType} onChange={(e) => setRuleForm((f) => ({ ...f, ruleType: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-2 text-sm">
                <option value="PF">PF</option>
                <option value="ESI">ESI</option>
                <option value="PT">Professional Tax</option>
                <option value="TDS">Income Tax (TDS)</option>
                <option value="LWF">LWF</option>
                <option value="CUSTOM_STATUTORY">Custom statutory</option>
              </select>
            </div>
            <div><label htmlFor="sr-eff" className="block text-xs font-medium">Effective from *</label><input id="sr-eff" type="date" required value={ruleForm.effectiveFrom} onChange={(e) => setRuleForm((f) => ({ ...f, effectiveFrom: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" /></div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div><label htmlFor="sr-code" className="block text-xs font-medium">Rule code *</label><input id="sr-code" required value={ruleForm.code} onChange={(e) => setRuleForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} autoCorrect="off" spellCheck={false} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" /></div>
            <div><label htmlFor="sr-name" className="block text-xs font-medium">Rule name *</label><input id="sr-name" required value={ruleForm.name} onChange={(e) => setRuleForm((f) => ({ ...f, name: e.target.value }))} className="mt-1 h-9 w-full rounded-lg border border-border bg-background px-3 text-sm" /></div>
          </div>
          <div>
            <label htmlFor="sr-json" className="block text-xs font-medium">Rule configuration (JSON) *</label>
            <textarea id="sr-json" required rows={10} value={ruleForm.configJson} onChange={(e) => setRuleForm((f) => ({ ...f, configJson: e.target.value }))} spellCheck={false} className="mt-1 w-full rounded-lg border border-border bg-background p-3 font-mono text-xs" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" onClick={() => setEditRuleOpen(false)} className="h-9 rounded-lg border border-border px-3.5 text-sm font-medium">Cancel</button>
            <button type="submit" disabled={saving} className="h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">Save draft rule</button>
          </div>
        </form>
      </NativeModalDialog>

      <NativeModalDialog open={Boolean(verifyRule)} title={`Verify ${verifyRule?.code || ''} v${verifyRule?.version || ''}`} subtitle="Confirm that statutory rates, ceilings, state slabs, and effective dates have been audited for production payroll." onClose={() => setVerifyRule(null)}>
        <form onSubmit={handleVerifyRule} className="space-y-4">
          <div>
            <label htmlFor="vr-notes" className="block text-xs font-medium text-foreground">Verification sign-off notes *</label>
            <textarea id="vr-notes" required minLength={3} rows={3} value={verifyNotes} onChange={(e) => setVerifyNotes(e.target.value)} placeholder="Verified against FY statutory notification and CA audit" className="mt-1 w-full rounded-lg border border-border bg-background p-3 text-sm" />
          </div>
          <div className="flex justify-end gap-2">
            <button type="button" autoFocus onClick={() => setVerifyRule(null)} className="h-9 rounded-lg border border-border px-3.5 text-sm font-medium">Cancel</button>
            <button type="submit" disabled={saving} className="h-9 rounded-lg bg-emerald-600 px-4 text-sm font-medium text-white hover:bg-emerald-700">Approve &amp; verify</button>
          </div>
        </form>
      </NativeModalDialog>
    </div>
  );
}
