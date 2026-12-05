'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Code2, Layers, Plus, RefreshCw } from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  hrmsPayrollApi,
  type SalaryComponent,
  type SalaryTemplate,
} from '@/lib/api/hrms-payroll.api';
import { HrmsPageHeader } from '@/components/hrms/HrmsShell';
import { NativeModalDialog, PayrollSubNav, formatMoneyDisplay } from '@/components/hrms/PayrollSubNav';

export default function SalaryStructuresPage() {
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const [tab, setTab] = useState<'components' | 'templates'>('components');
  const [components, setComponents] = useState<SalaryComponent[]>([]);
  const [templates, setTemplates] = useState<SalaryTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Component modal state
  const [compModalOpen, setCompModalOpen] = useState(false);
  const [compForm, setCompForm] = useState({
    code: '',
    name: '',
    componentType: 'EARNING',
    subCategory: 'ALLOWANCE',
    payNature: 'FIXED',
    calcMethod: 'PERCENT_OF_BASIC',
    defaultValue: '10',
    formulaExpression: '',
    isTaxable: true,
    isPfWageEligible: false,
    isEsiWageEligible: true,
    isProratedOnLop: true,
  });
  const [formulaPreview, setFormulaPreview] = useState<{ result?: string; vars?: string[]; err?: string } | null>(null);
  const [saving, setSaving] = useState(false);

  // Template modal state
  const [tplModalOpen, setTplModalOpen] = useState(false);
  const [tplForm, setTplForm] = useState({
    code: '',
    name: '',
    wageType: 'MONTHLY',
    scopeType: 'WORKSPACE',
    employmentType: '',
    defaultAnnualCtc: '1200000',
    basicPct: '40',
    hraPctOfBasic: '50',
  });

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const [comps, tpls] = await Promise.all([
        hrmsPayrollApi.listComponents(activeWorkspaceId),
        hrmsPayrollApi.listTemplates(activeWorkspaceId),
      ]);
      setComponents(comps);
      setTemplates(tpls);
    } catch (e: any) {
      setError(e?.message || 'Unable to load salary structures');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleTestFormula = async () => {
    if (!activeWorkspaceId || !compForm.formulaExpression.trim()) return;
    setFormulaPreview(null);
    try {
      const res = await hrmsPayrollApi.previewFormula(activeWorkspaceId, compForm.formulaExpression);
      setFormulaPreview({ result: res.evaluatedResult, vars: res.referencedVariables });
    } catch (e: any) {
      setFormulaPreview({ err: e?.message || 'Formula validation failed' });
    }
  };

  const handleSaveComponent = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    setSaving(true);
    setError(null);
    try {
      await hrmsPayrollApi.upsertComponent(activeWorkspaceId, {
        ...compForm,
        defaultValue: Number(compForm.defaultValue) || 0,
        formulaExpression: compForm.calcMethod === 'FORMULA' ? compForm.formulaExpression : null,
      });
      setCompModalOpen(false);
      await load();
    } catch (e: any) {
      setError(e?.message || 'Failed to save salary component');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspaceId) return;
    setSaving(true);
    setError(null);
    try {
      await hrmsPayrollApi.upsertTemplate(activeWorkspaceId, {
        code: tplForm.code,
        name: tplForm.name,
        wageType: tplForm.wageType,
        scopeType: tplForm.scopeType,
        employmentType: tplForm.scopeType === 'EMPLOYMENT_TYPE' ? tplForm.employmentType : null,
        defaultAnnualCtc: Number(tplForm.defaultAnnualCtc) || null,
        components: [
          { code: 'BASIC', name: 'Basic Salary', calcMethod: 'PERCENT_OF_CTC', value: Number(tplForm.basicPct) || 40 },
          { code: 'HRA', name: 'House Rent Allowance', calcMethod: 'PERCENT_OF_BASIC', value: Number(tplForm.hraPctOfBasic) || 50 },
          { code: 'SPECIAL_ALLOWANCE', name: 'Special Allowance', calcMethod: 'FORMULA', value: 0, formulaExpression: 'MAX(0, GROSS - BASIC - HRA)' },
        ],
      });
      setTplModalOpen(false);
      await load();
    } catch (e: any) {
      setError(e?.message || 'Failed to save salary template');
    } finally {
      setSaving(false);
    }
  };

  const canManage = hasPermission('hrms.compensation.manage');

  return (
    <div className="mx-auto max-w-[1440px] space-y-6 px-6 py-6">
      <HrmsPageHeader
        title="Salary structures"
        subtitle="Configurable earnings, deductions, employer contributions, restricted formulas, and scoped wage templates"
        actions={
          <>
            <button
              type="button"
              onClick={() => void load()}
              className="inline-flex h-9 items-center gap-2 rounded-lg border border-border bg-surface px-3 text-sm font-medium text-foreground hover:bg-surface-hover"
            >
              <RefreshCw className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} />
              <span>Refresh</span>
            </button>
            {canManage && tab === 'components' && (
              <button
                type="button"
                onClick={() => {
                  setFormulaPreview(null);
                  setCompModalOpen(true);
                }}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
              >
                <Plus className="h-4 w-4" strokeWidth={1.5} />
                <span>New component</span>
              </button>
            )}
            {canManage && tab === 'templates' && (
              <button
                type="button"
                onClick={() => setTplModalOpen(true)}
                className="inline-flex h-9 items-center gap-2 rounded-lg bg-primary px-3.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
              >
                <Plus className="h-4 w-4" strokeWidth={1.5} />
                <span>New template</span>
              </button>
            )}
          </>
        }
      />

      <PayrollSubNav />

      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => setTab('components')}
          className={`inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors ${
            tab === 'components' ? 'border-foreground bg-foreground text-background' : 'border-border bg-surface text-muted-foreground hover:text-foreground'
          }`}
        >
          <Code2 className="h-4 w-4" strokeWidth={1.5} />
          <span>Salary components ({components.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setTab('templates')}
          className={`inline-flex h-8 items-center gap-2 rounded-lg border px-3 text-xs font-medium transition-colors ${
            tab === 'templates' ? 'border-foreground bg-foreground text-background' : 'border-border bg-surface text-muted-foreground hover:text-foreground'
          }`}
        >
          <Layers className="h-4 w-4" strokeWidth={1.5} />
          <span>Salary templates ({templates.length})</span>
        </button>
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-destructive/30 bg-surface p-4 text-sm text-destructive">
          {error}
        </div>
      )}

      {!loading && tab === 'components' && (
        <section className="rounded-xl border border-border bg-surface">
          <div tabIndex={0} role="region" aria-label="Salary components" className="overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead className="sticky top-0 bg-muted/40 text-muted-foreground">
                <tr className="border-b border-border">
                  <th scope="col" className="px-5 py-3 font-medium">Code</th>
                  <th scope="col" className="px-4 py-3 font-medium">Name</th>
                  <th scope="col" className="px-4 py-3 font-medium">Type</th>
                  <th scope="col" className="px-4 py-3 font-medium">Calculation</th>
                  <th scope="col" className="px-4 py-3 font-medium">Formula / Value</th>
                  <th scope="col" className="px-4 py-3 font-medium">Statutory flags</th>
                  <th scope="col" className="px-5 py-3 font-medium">LOP proration</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {components.map((c) => (
                  <tr key={c.id} className="hover:bg-surface-hover/50">
                    <th scope="row" className="px-5 py-3 font-mono font-medium text-foreground">{c.code}</th>
                    <td className="px-4 py-3 font-medium text-foreground">{c.name}</td>
                    <td className="px-4 py-3 text-muted-foreground">{c.componentType.replace(/_/g, ' ')}</td>
                    <td className="px-4 py-3 text-muted-foreground">{c.calcMethod.replace(/_/g, ' ')}</td>
                    <td className="px-4 py-3 font-mono text-foreground tabular-nums">
                      {c.formulaExpression || String(c.defaultValue)}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {[c.isTaxable && 'Taxable', c.isPfWageEligible && 'PF', c.isEsiWageEligible && 'ESI', c.isPtWageEligible && 'PT']
                        .filter(Boolean)
                        .join(' · ') || 'None'}
                    </td>
                    <td className="px-5 py-3 text-muted-foreground">{c.isProratedOnLop ? 'Prorated' : 'Fixed'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {!loading && tab === 'templates' && (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {templates.length === 0 ? (
            <div className="col-span-full rounded-xl border border-dashed border-border bg-surface p-8 text-center text-sm text-muted-foreground">
              No salary templates yet. Create templates scoped by designation, grade, department, employment type, or workspace.
            </div>
          ) : (
            templates.map((t) => (
              <div key={t.id} className="rounded-xl border border-border bg-surface p-5">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-xs text-muted-foreground">{t.code}</p>
                    <h3 className="mt-0.5 text-sm font-medium text-foreground">{t.name}</h3>
                  </div>
                  <span className="rounded border border-border bg-muted/40 px-2 py-0.5 text-[11px] text-muted-foreground">
                    {t.wageType}
                  </span>
                </div>
                <div className="mt-3 flex items-center justify-between text-xs text-muted-foreground">
                  <span>Scope: {t.scopeType}</span>
                  <span className="font-mono text-foreground tabular-nums">
                    {t.defaultAnnualCtc ? formatMoneyDisplay(t.defaultAnnualCtc, t.currency) : 'Variable CTC'}
                  </span>
                </div>
                <ul className="mt-3 space-y-1 border-t border-border pt-3 text-xs">
                  {(t.components || []).map((line) => (
                    <li key={line.code} className="flex items-center justify-between text-muted-foreground">
                      <span className="font-mono text-foreground">{line.code}</span>
                      <span className="font-mono tabular-nums">{line.formulaExpression || `${line.value} (${line.calcMethod})`}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </div>
      )}

      <NativeModalDialog
        open={compModalOpen}
        title="Configure salary component"
        subtitle="Formulas are parsed by a restricted AST engine (MIN, MAX, ROUND, FLOOR, CEIL, IF, CLAMP)."
        onClose={() => setCompModalOpen(false)}
      >
        <form onSubmit={handleSaveComponent} className="space-y-4">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="comp-code" className="block text-xs font-medium text-foreground">Component code *</label>
              <input
                id="comp-code"
                required
                value={compForm.code}
                onChange={(e) => setCompForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
                autoCorrect="off"
                autoCapitalize="none"
                spellCheck={false}
                placeholder="CONVEYANCE"
                className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm text-foreground"
              />
            </div>
            <div>
              <label htmlFor="comp-name" className="block text-xs font-medium text-foreground">Display name *</label>
              <input
                id="comp-name"
                required
                value={compForm.name}
                onChange={(e) => setCompForm((f) => ({ ...f, name: e.target.value }))}
                placeholder="Conveyance Allowance"
                className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="comp-type" className="block text-xs font-medium text-foreground">Category</label>
              <select
                id="comp-type"
                value={compForm.componentType}
                onChange={(e) => setCompForm((f) => ({ ...f, componentType: e.target.value }))}
                className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground"
              >
                <option value="EARNING">Earning</option>
                <option value="DEDUCTION">Deduction</option>
                <option value="EMPLOYER_CONTRIBUTION">Employer contribution</option>
                <option value="REIMBURSEMENT">Reimbursement</option>
                <option value="BENEFIT">Benefit</option>
              </select>
            </div>
            <div>
              <label htmlFor="comp-method" className="block text-xs font-medium text-foreground">Calculation method</label>
              <select
                id="comp-method"
                value={compForm.calcMethod}
                onChange={(e) => setCompForm((f) => ({ ...f, calcMethod: e.target.value }))}
                className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm text-foreground"
              >
                <option value="FLAT_AMOUNT">Flat amount</option>
                <option value="PERCENT_OF_CTC">Percent of CTC</option>
                <option value="PERCENT_OF_BASIC">Percent of Basic</option>
                <option value="PERCENT_OF_GROSS">Percent of Gross</option>
                <option value="FORMULA">Restricted formula</option>
                <option value="HOURLY_RATE">Hourly rate</option>
                <option value="DAILY_RATE">Daily rate</option>
              </select>
            </div>
          </div>

          {compForm.calcMethod === 'FORMULA' ? (
            <div className="space-y-2">
              <label htmlFor="comp-formula" className="block text-xs font-medium text-foreground">
                Formula expression *
              </label>
              <div className="flex gap-2">
                <input
                  id="comp-formula"
                  required
                  value={compForm.formulaExpression}
                  onChange={(e) => setCompForm((f) => ({ ...f, formulaExpression: e.target.value }))}
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="MIN(15000, BASIC * 0.12)"
                  className="h-10 flex-1 rounded-lg border border-border bg-background px-3 font-mono text-sm text-foreground"
                />
                <button
                  type="button"
                  onClick={() => void handleTestFormula()}
                  className="inline-flex h-10 items-center rounded-lg border border-border bg-surface px-3 text-xs font-medium text-foreground hover:bg-surface-hover"
                >
                  Validate
                </button>
              </div>
              {formulaPreview?.result && (
                <p className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" strokeWidth={1.5} />
                  <span>Valid AST · Sample result: <span className="font-mono tabular-nums">{formulaPreview.result}</span></span>
                </p>
              )}
              {formulaPreview?.err && <p className="text-xs text-destructive">{formulaPreview.err}</p>}
            </div>
          ) : (
            <div>
              <label htmlFor="comp-val" className="block text-xs font-medium text-foreground">Default value / percentage</label>
              <input
                id="comp-val"
                type="text"
                inputMode="decimal"
                value={compForm.defaultValue}
                onChange={(e) => setCompForm((f) => ({ ...f, defaultValue: e.target.value }))}
                className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm text-foreground"
              />
            </div>
          )}

          <fieldset className="space-y-2 rounded-lg border border-border p-3">
            <legend className="px-1 text-xs font-medium text-muted-foreground">Eligibility &amp; proration</legend>
            <div className="grid grid-cols-2 gap-2 text-xs">
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={compForm.isTaxable} onChange={(e) => setCompForm((f) => ({ ...f, isTaxable: e.target.checked }))} />
                <span>Taxable earning</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={compForm.isPfWageEligible} onChange={(e) => setCompForm((f) => ({ ...f, isPfWageEligible: e.target.checked }))} />
                <span>PF wage eligible</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={compForm.isEsiWageEligible} onChange={(e) => setCompForm((f) => ({ ...f, isEsiWageEligible: e.target.checked }))} />
                <span>ESI wage eligible</span>
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" checked={compForm.isProratedOnLop} onChange={(e) => setCompForm((f) => ({ ...f, isProratedOnLop: e.target.checked }))} />
                <span>Prorate on LOP</span>
              </label>
            </div>
          </fieldset>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setCompModalOpen(false)} className="h-9 rounded-lg border border-border px-3.5 text-sm font-medium text-foreground hover:bg-surface-hover">
              Cancel
            </button>
            <button type="submit" disabled={saving} className="h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50">
              {saving ? 'Saving...' : 'Save component'}
            </button>
          </div>
        </form>
      </NativeModalDialog>

      <NativeModalDialog
        open={tplModalOpen}
        title="Create salary template"
        subtitle="Templates match employees automatically by scope precedence."
        onClose={() => setTplModalOpen(false)}
      >
        <form onSubmit={handleSaveTemplate} className="space-y-4">
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="tpl-code" className="block text-xs font-medium text-foreground">Template code *</label>
              <input id="tpl-code" required value={tplForm.code} onChange={(e) => setTplForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))} autoCorrect="off" spellCheck={false} placeholder="ENG_STANDARD" className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
            </div>
            <div>
              <label htmlFor="tpl-name" className="block text-xs font-medium text-foreground">Name *</label>
              <input id="tpl-name" required value={tplForm.name} onChange={(e) => setTplForm((f) => ({ ...f, name: e.target.value }))} placeholder="Engineering Monthly" className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm" />
            </div>
          </div>

          <fieldset className="space-y-2">
            <legend className="text-xs font-medium text-foreground">Wage structure</legend>
            <div className="flex flex-wrap gap-4 text-xs">
              {(['MONTHLY', 'HOURLY', 'DAILY'] as const).map((wt) => (
                <label key={wt} className="flex items-center gap-1.5">
                  <input type="radio" name="wageType" checked={tplForm.wageType === wt} onChange={() => setTplForm((f) => ({ ...f, wageType: wt }))} />
                  <span>{wt.charAt(0) + wt.slice(1).toLowerCase()}</span>
                </label>
              ))}
            </div>
          </fieldset>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="tpl-scope" className="block text-xs font-medium text-foreground">Scope</label>
              <select id="tpl-scope" value={tplForm.scopeType} onChange={(e) => setTplForm((f) => ({ ...f, scopeType: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 text-sm">
                <option value="WORKSPACE">Workspace default</option>
                <option value="EMPLOYMENT_TYPE">Employment type</option>
                <option value="DEPARTMENT">Department</option>
                <option value="DESIGNATION">Designation</option>
                <option value="JOB_GRADE">Job grade</option>
              </select>
            </div>
            <div>
              <label htmlFor="tpl-ctc" className="block text-xs font-medium text-foreground">Default annual CTC</label>
              <input id="tpl-ctc" type="text" inputMode="decimal" value={tplForm.defaultAnnualCtc} onChange={(e) => setTplForm((f) => ({ ...f, defaultAnnualCtc: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div>
              <label htmlFor="tpl-basic" className="block text-xs font-medium text-foreground">Basic (% of CTC)</label>
              <input id="tpl-basic" type="text" inputMode="decimal" value={tplForm.basicPct} onChange={(e) => setTplForm((f) => ({ ...f, basicPct: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
            </div>
            <div>
              <label htmlFor="tpl-hra" className="block text-xs font-medium text-foreground">HRA (% of Basic)</label>
              <input id="tpl-hra" type="text" inputMode="decimal" value={tplForm.hraPctOfBasic} onChange={(e) => setTplForm((f) => ({ ...f, hraPctOfBasic: e.target.value }))} className="mt-1 h-10 w-full rounded-lg border border-border bg-background px-3 font-mono text-sm" />
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={() => setTplModalOpen(false)} className="h-9 rounded-lg border border-border px-3.5 text-sm font-medium text-foreground hover:bg-surface-hover">Cancel</button>
            <button type="submit" disabled={saving} className="h-9 rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-50">
              {saving ? 'Saving...' : 'Save template'}
            </button>
          </div>
        </form>
      </NativeModalDialog>
    </div>
  );
}
