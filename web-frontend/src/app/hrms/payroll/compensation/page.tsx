'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Download, Eye, EyeOff, FileText, Pencil, RefreshCw, Search } from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { hrmsPayrollApi, type SalaryTemplate } from '@/lib/api/hrms-payroll.api';
import { EmployeeCodeTag, HrmsPageHeader } from '@/components/hrms/HrmsShell';
import { NativeModalDialog, PayrollSubNav, formatMoneyDisplay } from '@/components/hrms/PayrollSubNav';

export default function EmployeeCompensationPage() {
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const [items, setItems] = useState<any[]>([]);
  const [templates, setTemplates] = useState<SalaryTemplate[]>([]);
  const [reveal, setReveal] = useState(false);
  const [search, setSearch] = useState('');
  const [wageFilter, setWageFilter] = useState('ALL');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Revision / Assignment modal
  const [editingRow, setEditingRow] = useState<any | null>(null);
  const [form, setForm] = useState({
    templateId: '',
    wageType: 'MONTHLY',
    annualCtc: '1200000',
    variableAnnualTarget: '0',
    hourlyRate: '',
    dailyRate: '',
    taxRegime: 'NEW',
    pfApplicable: true,
    esiApplicable: true,
    ptApplicable: true,
    tdsApplicable: true,
    effectiveFrom: new Date().toISOString().slice(0, 10),
    revisionType: 'INCREMENT',
    revisionReason: '',
    computeArrears: true,
  });
  const [saving, setSaving] = useState(false);

  // History inspector
  const [detailData, setDetailData] = useState<any | null>(null);

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const [res, tpls] = await Promise.all([
        hrmsPayrollApi.listCompensations(activeWorkspaceId, {
          search: search.trim() || undefined,
          wageType: wageFilter,
          reveal,
        }),
        hrmsPayrollApi.listTemplates(activeWorkspaceId),
      ]);
      setItems(res.items || []);
      setTemplates(tpls);
    } catch (e: any) {
      setError(e?.message || 'Unable to load employee compensation directory');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, search, wageFilter, reveal]);

  useEffect(() => {
    void load();
  }, [load]);

  const openEditor = (row: any) => {
    setEditingRow(row);
    const comp = row.compensation;
    const rawCtc = comp?.annualCtc && !String(comp.annualCtc).includes('•') ? String(comp.annualCtc) : '1200000';
    setForm({
      templateId: comp?.template?.id || row.suggestedTemplate?.id || '',
      wageType: comp?.wageType || 'MONTHLY',
      annualCtc: rawCtc,
      variableAnnualTarget: comp?.variableAnnualTarget && !String(comp.variableAnnualTarget).includes('•') ? String(comp.variableAnnualTarget) : '0',
      hourlyRate: '',
      dailyRate: '',
      taxRegime: comp?.taxRegime || 'NEW',
      pfApplicable: comp?.statutoryConfig?.pfApplicable ?? true,
      esiApplicable: comp?.statutoryConfig?.esiApplicable ?? true,
      ptApplicable: comp?.statutoryConfig?.ptApplicable ?? true,
      tdsApplicable: comp?.statutoryConfig?.tdsApplicable ?? true,
      effectiveFrom: new Date().toISOString().slice(0, 10),
      revisionType: comp ? 'INCREMENT' : 'INITIAL',
      revisionReason: comp ? '' : 'Initial compensation assignment',
      computeArrears: true,
    });
  };

  const handleSaveComp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId || !editingRow) return;
    setSaving(true);
    setError(null);
    try {
      await hrmsPayrollApi.assignOrReviseCompensation(activeWorkspaceId, {
        employeeId: editingRow.employee.id,
        templateId: form.templateId || null,
        wageType: form.wageType,
        annualCtc: Number(form.annualCtc),
        variableAnnualTarget: Number(form.variableAnnualTarget) || 0,
        hourlyRate: form.wageType === 'HOURLY' && form.hourlyRate ? Number(form.hourlyRate) : null,
        dailyRate: form.wageType === 'DAILY' && form.dailyRate ? Number(form.dailyRate) : null,
        taxRegime: form.taxRegime,
        statutoryConfig: {
          pfApplicable: form.pfApplicable,
          esiApplicable: form.esiApplicable,
          ptApplicable: form.ptApplicable,
          tdsApplicable: form.tdsApplicable,
          taxRegime: form.taxRegime,
        },
        effectiveFrom: form.effectiveFrom,
        revisionType: form.revisionType,
        revisionReason: form.revisionReason.trim(),
        computeArrears: form.computeArrears,
      });
      setEditingRow(null);
      await load();
    } catch (e: any) {
      setError(e?.message || 'Unable to save compensation revision');
    } finally {
      setSaving(false);
    }
  };

  const openHistory = async (employeeId: string) => {
    if (!activeWorkspaceId) return;
    try {
      const det = await hrmsPayrollApi.getEmployeeCompensation(activeWorkspaceId, employeeId);
      setDetailData(det);
    } catch (e: any) {
      setError(e?.message || 'Unable to load compensation history');
    }
  };

  const canManage = hasPermission('hrms.compensation.manage');

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-6 py-6">
      <HrmsPageHeader
        title="Employee compensation"
        subtitle="Confidential CTC structures, revisions, retroactive arrears, and branded compensation letters"
        actions={
          <>
            <button
              type="button"
              onClick={() => setReveal((v) => !v)}
              aria-pressed={reveal}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-hover"
            >
              {reveal ? <EyeOff className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} /> : <Eye className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />}
              <span>{reveal ? 'Mask salaries' : 'Reveal salaries (audited)'}</span>
            </button>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-hover"
            >
              <RefreshCw className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
              <span>Refresh</span>
            </button>
          </>
        }
      />

      <PayrollSubNav />

      <search>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void load();
          }}
          className="flex flex-wrap items-center gap-3"
        >
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
            <input
              type="search"
              aria-label="Search employees"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search employee name or code"
              className="h-9 w-full rounded-lg border border-border bg-surface pl-9 pr-3 text-sm text-foreground"
            />
          </div>
          <select
            aria-label="Filter wage type"
            value={wageFilter}
            onChange={(e) => setWageFilter(e.target.value)}
            className="h-9 rounded-lg border border-border bg-surface px-3 text-sm text-foreground"
          >
            <option value="ALL">All wage structures</option>
            <option value="MONTHLY">Monthly</option>
            <option value="HOURLY">Hourly</option>
            <option value="DAILY">Daily</option>
          </select>
        </form>
      </search>

      {error && <div role="alert" className="rounded-xl border border-destructive/30 bg-surface p-4 text-sm text-destructive">{error}</div>}

      <section className="rounded-xl border border-border bg-surface">
        <div tabIndex={0} role="region" aria-label="Employee compensation table" className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="sticky top-0 bg-muted/40 text-muted-foreground">
              <tr className="border-b border-border">
                <th scope="col" className="px-5 py-3 font-medium">Employee</th>
                <th scope="col" className="px-4 py-3 font-medium">Wage / Regime</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Annual CTC</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Monthly gross</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Est. net</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Pending arrears</th>
                <th scope="col" className="px-5 py-3 text-right font-medium">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {loading ? (
                <tr><td colSpan={7} className="px-5 py-8 text-center text-muted-foreground">Loading compensation records...</td></tr>
              ) : items.length === 0 ? (
                <tr><td colSpan={7} className="px-5 py-8 text-center text-muted-foreground">No employee records match this filter.</td></tr>
              ) : (
                items.map((row) => {
                  const curr = row.compensation?.currency || 'INR';
                  return (
                    <tr key={row.employee.id} className="hover:bg-surface-hover/50">
                      <th scope="row" className="px-5 py-3 font-normal">
                        <div className="flex items-center gap-2">
                          <EmployeeCodeTag code={row.employee.employeeCode} />
                          <div>
                            <p className="font-medium text-foreground">{row.employee.fullName}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {row.employee.designation || 'Employee'} · {row.employee.department?.name || 'Unassigned'}
                            </p>
                          </div>
                        </div>
                      </th>
                      <td className="px-4 py-3 text-muted-foreground">
                        {row.compensation ? `${row.compensation.wageType} · ${row.compensation.taxRegime}` : 'Not configured'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-foreground tabular-nums">
                        {row.compensation ? formatMoneyDisplay(row.compensation.annualCtc, curr) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-foreground tabular-nums">
                        {row.compensation ? formatMoneyDisplay(row.compensation.monthlyGross, curr) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-muted-foreground tabular-nums">
                        {row.compensation ? formatMoneyDisplay(row.compensation.monthlyNetEstimate, curr) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono tabular-nums">
                        {row.pendingArrearsCount > 0 ? formatMoneyDisplay(row.pendingArrearsTotal, curr) : '—'}
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          {row.compensation && (
                            <>
                              <button
                                type="button"
                                onClick={() => void openHistory(row.employee.id)}
                                className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-[11px] text-foreground hover:bg-surface-hover"
                              >
                                <FileText className="h-3.5 w-3.5" strokeWidth={1.5} />
                                <span>History</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => activeWorkspaceId && void hrmsPayrollApi.downloadCompensationLetterPdf(activeWorkspaceId, row.employee.id)}
                                title="Download compensation letter PDF"
                                className="inline-flex h-7 items-center gap-1 rounded border border-border px-2 text-[11px] text-foreground hover:bg-surface-hover"
                              >
                                <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
                                <span>Letter</span>
                              </button>
                            </>
                          )}
                          {canManage && (
                            <button
                              type="button"
                              onClick={() => openEditor(row)}
                              className="inline-flex h-7 items-center gap-1 rounded bg-primary px-2.5 text-[11px] font-medium text-primary-foreground hover:bg-primary-hover"
                            >
                              <Pencil className="h-3 w-3" strokeWidth={1.5} />
                              <span>{row.compensation ? 'Revise' : 'Assign'}</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </section>

      <NativeModalDialog
        open={Boolean(editingRow)}
        title={editingRow?.compensation ? `Revise compensation — ${editingRow.employee.fullName}` : `Assign compensation — ${editingRow?.employee?.fullName || ''}`}
        subtitle="Effective-dated revisions automatically compute retroactive arrears against finalized past runs."
        onClose={() => setEditingRow(null)}
      >
        <form onSubmit={handleSaveComp} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ec-tpl" className="block text-xs font-medium text-foreground">Salary template</label>
              <select id="ec-tpl" value={form.templateId} onChange={(e) => setForm((f) => ({ ...f, templateId: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
                <option value="">Standard default components</option>
                {templates.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.wageType})</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="ec-eff" className="block text-xs font-medium text-foreground">Effective from *</label>
              <input id="ec-eff" type="date" required value={form.effectiveFrom} onChange={(e) => setForm((f) => ({ ...f, effectiveFrom: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" />
            </div>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-foreground">Wage structure &amp; tax regime</legend>
            <div className="flex flex-wrap gap-4 text-xs">
              {(['MONTHLY', 'HOURLY', 'DAILY'] as const).map((wt) => (
                <label key={wt} className="flex items-center gap-1.5">
                  <input type="radio" name="ecWage" checked={form.wageType === wt} onChange={() => setForm((f) => ({ ...f, wageType: wt }))} />
                  <span>{wt.charAt(0) + wt.slice(1).toLowerCase()}</span>
                </label>
              ))}
              <span className="text-border">|</span>
              {(['NEW', 'OLD'] as const).map((reg) => (
                <label key={reg} className="flex items-center gap-1.5">
                  <input type="radio" name="ecRegime" checked={form.taxRegime === reg} onChange={() => setForm((f) => ({ ...f, taxRegime: reg }))} />
                  <span>{reg === 'NEW' ? 'New tax regime' : 'Old tax regime'}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ec-ctc" className="block text-xs font-medium text-foreground">Annual CTC *</label>
              <input id="ec-ctc" type="text" inputMode="decimal" required value={form.annualCtc} onChange={(e) => setForm((f) => ({ ...f, annualCtc: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
            </div>
            <div>
              <label htmlFor="ec-var" className="block text-xs font-medium text-foreground">Annual variable target</label>
              <input id="ec-var" type="text" inputMode="decimal" value={form.variableAnnualTarget} onChange={(e) => setForm((f) => ({ ...f, variableAnnualTarget: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
            </div>
          </div>

          {form.wageType === 'HOURLY' && (
            <div>
              <label htmlFor="ec-hr" className="block text-xs font-medium text-foreground">Hourly rate</label>
              <input id="ec-hr" type="text" inputMode="decimal" value={form.hourlyRate} onChange={(e) => setForm((f) => ({ ...f, hourlyRate: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
            </div>
          )}
          {form.wageType === 'DAILY' && (
            <div>
              <label htmlFor="ec-dr" className="block text-xs font-medium text-foreground">Daily wage rate</label>
              <input id="ec-dr" type="text" inputMode="decimal" value={form.dailyRate} onChange={(e) => setForm((f) => ({ ...f, dailyRate: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
            </div>
          )}

          <fieldset className="rounded-lg border border-border p-3">
            <legend className="px-1 text-xs font-medium text-muted-foreground">Employee statutory eligibility</legend>
            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={form.pfApplicable} onChange={(e) => setForm((f) => ({ ...f, pfApplicable: e.target.checked }))} /><span>PF</span></label>
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={form.esiApplicable} onChange={(e) => setForm((f) => ({ ...f, esiApplicable: e.target.checked }))} /><span>ESI</span></label>
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={form.ptApplicable} onChange={(e) => setForm((f) => ({ ...f, ptApplicable: e.target.checked }))} /><span>Prof. tax</span></label>
              <label className="flex items-center gap-1.5"><input type="checkbox" checked={form.tdsApplicable} onChange={(e) => setForm((f) => ({ ...f, tdsApplicable: e.target.checked }))} /><span>TDS</span></label>
            </div>
          </fieldset>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ec-rev-type" className="block text-xs font-medium text-foreground">Revision type</label>
              <select id="ec-rev-type" value={form.revisionType} onChange={(e) => setForm((f) => ({ ...f, revisionType: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
                <option value="INITIAL">Initial assignment</option>
                <option value="INCREMENT">Annual increment</option>
                <option value="PROMOTION">Promotion</option>
                <option value="MARKET_CORRECTION">Market correction</option>
                <option value="RESTRUCTURE">Restructure</option>
              </select>
            </div>
            <div className="flex items-end pb-2">
              <label className="flex items-center gap-2 text-xs text-foreground">
                <input type="checkbox" checked={form.computeArrears} onChange={(e) => setForm((f) => ({ ...f, computeArrears: e.target.checked }))} />
                <span>Calculate retroactive arrears if backdated</span>
              </label>
            </div>
          </div>

          <div>
            <label htmlFor="ec-reason" className="block text-xs font-medium text-foreground">Revision reason *</label>
            <input id="ec-reason" required minLength={3} value={form.revisionReason} onChange={(e) => setForm((f) => ({ ...f, revisionReason: e.target.value }))} placeholder="FY appraisal increment effective April" className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setEditingRow(null)} className="h-9 rounded-lg border border-border px-3.5 text-sm font-medium text-foreground hover:bg-surface-hover">Cancel</button>
            <button type="submit" disabled={saving} className="h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50">
              {saving ? 'Saving...' : 'Save compensation'}
            </button>
          </div>
        </form>
      </NativeModalDialog>

      <NativeModalDialog
        open={Boolean(detailData)}
        title={detailData ? `Compensation history — ${detailData.employee.fullName}` : 'Compensation history'}
        subtitle="Effective-dated revisions, decrypted component structures, and retroactive arrears"
        onClose={() => setDetailData(null)}
        maxWidthClass="max-w-2xl"
      >
        {detailData && (
          <div className="space-y-5 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-mono text-muted-foreground">{detailData.employee.employeeCode}</span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => activeWorkspaceId && void hrmsPayrollApi.downloadCompensationLetterPdf(activeWorkspaceId, detailData.employee.id)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium text-foreground hover:bg-surface-hover"
                >
                  <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Compensation letter PDF</span>
                </button>
                <button
                  type="button"
                  onClick={() => activeWorkspaceId && void hrmsPayrollApi.downloadSalaryStatementPdf(activeWorkspaceId, detailData.employee.id)}
                  className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border px-2.5 text-xs font-medium text-foreground hover:bg-surface-hover"
                >
                  <Download className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Salary statement PDF</span>
                </button>
              </div>
            </div>

            <div className="space-y-2">
              <h2 className="font-medium text-foreground">Revision timeline</h2>
              {(detailData.revisions || []).map((r: any) => (
                <div key={r.id} className="flex items-center justify-between rounded-lg border border-border p-3">
                  <div>
                    <p className="font-medium text-foreground">{r.revisionType} · {String(r.effectiveFrom).slice(0, 10)}</p>
                    <p className="text-muted-foreground">{r.reason}</p>
                  </div>
                  <div className="text-right font-mono tabular-nums">
                    <p className="font-medium text-foreground">{formatMoneyDisplay(r.newAnnualCtc)}</p>
                    <p className="text-[11px] text-emerald-700 dark:text-emerald-400">
                      +{formatMoneyDisplay(r.incrementAmount)} ({Number(r.incrementPct).toFixed(1)}%)
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {(detailData.arrears || []).length > 0 && (
              <div className="space-y-2">
                <h2 className="font-medium text-foreground">Retroactive arrears</h2>
                {detailData.arrears.map((a: any) => (
                  <div key={a.id} className="flex items-center justify-between rounded-lg border border-border p-2.5 font-mono tabular-nums">
                    <span>{a.periodKey} · {a.status}</span>
                    <span className="font-medium text-foreground">{formatMoneyDisplay(a.netArrearAmount)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </NativeModalDialog>
    </div>
  );
}
