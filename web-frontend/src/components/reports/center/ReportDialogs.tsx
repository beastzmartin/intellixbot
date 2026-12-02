'use client';

import React, { useEffect, useState } from 'react';
import { errorText } from '@/components/ideas/IdeaShared';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { AuditEntry, FilterOptions, ReportCenterApi, ReportDetail, ReportFormat, ReportPreferences, ReportSettings, ReportTypeInfo, ReportVisibility } from '@/lib/api/report-center.api';
import { emptyConfig, formatInstant, statusLabel, words } from '@/lib/reports/center-helpers';
import { cn } from '@/lib/utils';
import { Field, inputClass, MultiSelect, Notice, Toggle, VISIBILITY } from './parts';

export function ShareDialog({
  api, reportId, options, onClose, onDone,
}: {
  api: ReportCenterApi; reportId: string; options: FilterOptions; onClose: () => void; onDone: (text: string) => void;
}) {
  const [report, setReport] = useState<ReportDetail | null>(null);
  const [visibility, setVisibility] = useState<ReportVisibility>('RESTRICTED');
  const [userIds, setUserIds] = useState<string[]>([]);
  const [roleIds, setRoleIds] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    api.get(reportId)
      .then((r) => { setReport(r); setVisibility(r.visibility === 'PRIVATE' ? 'RESTRICTED' : r.visibility); })
      .catch((e) => setError(errorText(e)));
  }, [api, reportId]);
  const run = async (work: () => Promise<ReportDetail>, text: string, close: boolean) => {
    setBusy(true);
    setError('');
    try {
      setReport(await work());
      setUserIds([]);
      setRoleIds([]);
      if (close) onDone(text);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open onClose={onClose} title="Share report" description="Only people who can already see all of its data can open it">
      <div className="space-y-4 p-6">
        {error && <Notice bad text={error} />}
        {!report && !error && <Skeleton className="h-40" />}
        {report && (
          <>
            <Field label="Who can open it">
              <select aria-label="Who can open it" value={visibility} onChange={(e) => setVisibility(e.target.value as ReportVisibility)} className={inputClass}>
                {options.visibilities.map((v) => <option key={v} value={v}>{VISIBILITY[v].label}: {VISIBILITY[v].text}</option>)}
              </select>
            </Field>
            {visibility === 'RESTRICTED' && (
              <>
                <MultiSelect label="People" placeholder="Select people" options={options.recipients.members.map((m) => ({ ...m, note: m.role }))} value={userIds} onChange={setUserIds} />
                <MultiSelect label="Roles" placeholder="Select roles" options={options.recipients.roles} value={roleIds} onChange={setRoleIds} />
              </>
            )}
            {report.grants.length > 0 && (
              <Field label="Shared with">
                <ul className="divide-y divide-border rounded-xl border border-border">
                  {report.grants.map((g) => (
                    <li key={g.id} className="flex items-center justify-between px-3 py-2 text-sm">
                      <span>{g.name}{g.kind === 'ROLE' ? ' (role)' : ''}</span>
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => run(() => api.revoke(reportId, g.id), '', false)}>Remove</Button>
                    </li>
                  ))}
                </ul>
              </Field>
            )}
            <p className="text-xs text-muted-foreground">Files that were already downloaded cannot be taken back.</p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={onClose}>Close</Button>
              <Button
                loading={busy}
                disabled={visibility === 'RESTRICTED' && !userIds.length && !roleIds.length}
                onClick={() => run(() => api.share(reportId, { visibility, userIds, roleIds }), visibility === 'PRIVATE' ? 'The report is private again.' : 'Sharing updated.', true)}
              >
                {visibility === 'PRIVATE' ? 'Make private' : 'Share'}
              </Button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

export function SettingsDialog({ api, options, types, onClose, onSaved }: { api: ReportCenterApi; options: FilterOptions; types: ReportTypeInfo[]; onClose: () => void; onSaved: () => void }) {
  const [s, setS] = useState<ReportSettings | null>(null);
  const [p, setP] = useState<ReportPreferences | null>(null);
  const [tab, setTab] = useState<'personal' | 'workspace'>('personal');
  const [columns, setColumns] = useState<Array<{ id: string; name: string }>>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    Promise.all([api.settings(), api.preferences(), api.columns('TASK', 'DEFAULT')])
      .then(([x, y, c]) => { setS(x); setP(y); setColumns(c.columns.map((k) => ({ id: k.key, name: k.label }))); })
      .catch((e) => setError(errorText(e)));
  }, [api]);
  const save = async () => {
    setBusy(true);
    setError('');
    try {
      if (tab === 'personal') await api.savePreferences(p!);
      else {
        const { canManage: _c, ...rest } = s!;
        await api.saveSettings(rest);
      }
      onSaved();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  const number = (v: string, min: number, max: number) => Math.min(max, Math.max(min, Math.round(Number(v) || min)));
  const periods = options.periods.filter((x) => x.key !== 'CUSTOM');
  const pf = p?.filters;
  const prefFilter = (patch: Partial<NonNullable<ReportPreferences['filters']>>) => setP({ ...p!, filters: { ...emptyConfig().filters, ...p!.filters, ...patch } });
  const allowed = s?.allowedFormats ?? [];
  return (
    <Dialog open onClose={onClose} title="Report settings" description="Changes apply to new reports. Saved reports stay as they are." className="max-w-2xl">
      <div className="space-y-4 p-6">
        {error && <Notice bad text={error} />}
        {(!s || !p) && !error && <Skeleton className="h-40" />}
        {s && p && (
          <>
            {s.canManage && (
              <div role="tablist" className="flex gap-1 border-b border-border">
                {(['personal', 'workspace'] as const).map((t) => (
                  <button key={t} type="button" role="tab" aria-selected={tab === t} onClick={() => setTab(t)} className={cn('border-b-2 px-3 py-2 text-sm', tab === t ? 'border-primary font-semibold text-primary' : 'border-transparent text-muted-foreground')}>
                    {t === 'personal' ? 'My preferences' : 'Workspace'}
                  </button>
                ))}
              </div>
            )}
            {tab === 'personal' ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="My reporting period">
                  <select aria-label="My reporting period" value={p.period || ''} onChange={(e) => setP({ ...p, period: e.target.value || undefined })} className={inputClass}>
                    <option value="">Workspace default</option>{periods.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}
                  </select>
                </Field>
                <Field label="Preferred format">
                  <select aria-label="Preferred format" value={p.format || ''} onChange={(e) => setP({ ...p, format: (e.target.value || undefined) as ReportFormat | undefined })} className={inputClass}>
                    <option value="">Workspace default</option>{options.formats.map((f) => <option key={f} value={f}>{f}</option>)}
                  </select>
                </Field>
                <Field label="Open reports with">
                  <select aria-label="Open reports with" value={p.reportView || 'detailed'} onChange={(e) => setP({ ...p, reportView: e.target.value as 'summary' })} className={inputClass}>
                    <option value="detailed">Details</option><option value="summary">Summary</option>
                  </select>
                </Field>
                <MultiSelect label="Preferred task columns" placeholder="Workspace default" options={columns} value={p.columns ?? []} onChange={(c) => setP({ ...p, columns: c.length ? c : undefined })} />
                <MultiSelect label="My priority filter" options={['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'].map((id) => ({ id, name: words(id) }))} value={pf?.priorities ?? []} onChange={(priorities) => prefFilter({ priorities })} hint="Used in My Tasks Report." />
                <MultiSelect label="My status filter" options={options.statusKeys.map((id) => ({ id, name: statusLabel(id) }))} value={pf?.statusKeys ?? []} onChange={(statusKeys) => prefFilter({ statusKeys })} hint="Used in My Tasks Report." />
              </div>
            ) : (
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Default report type">
                  <select aria-label="Default report type" value={s.defaultType} onChange={(e) => setS({ ...s, defaultType: e.target.value })} className={inputClass}>{types.map((t) => <option key={t.key} value={t.key}>{t.label}</option>)}</select>
                </Field>
                <Field label="Default period">
                  <select aria-label="Default period" value={s.defaultPeriod} onChange={(e) => setS({ ...s, defaultPeriod: e.target.value })} className={inputClass}>{periods.map((x) => <option key={x.key} value={x.key}>{x.label}</option>)}</select>
                </Field>
                <Field label="Default date">
                  <select aria-label="Default date" value={s.defaultBasis} onChange={(e) => setS({ ...s, defaultBasis: e.target.value })} className={inputClass}>
                    {[['CREATED', 'Created date'], ['ASSIGNED', 'Assigned date'], ['DUE', 'Due date'], ['COMPLETED', 'Completed date'], ['UPDATED', 'Last updated']].map(([k, l]) => <option key={k} value={k}>{l}</option>)}
                  </select>
                </Field>
                <Field label="Default visibility">
                  <select aria-label="Default visibility" value={s.defaultVisibility} onChange={(e) => setS({ ...s, defaultVisibility: e.target.value as 'PRIVATE' })} className={inputClass}><option value="PRIVATE">Private</option><option value="WORKSPACE">Workspace</option></select>
                </Field>
                <Field label="Allowed formats">
                  <span className="flex gap-4 pt-2 text-sm">
                    {(['XLSX', 'CSV', 'PDF'] as ReportFormat[]).map((f) => (
                      <label key={f} className="flex items-center gap-1.5">
                        <input
                          type="checkbox" className="accent-primary" checked={allowed.includes(f)} disabled={allowed.length === 1 && allowed.includes(f)}
                          onChange={(e) => { const next = e.target.checked ? [...allowed, f] : allowed.filter((x) => x !== f); setS({ ...s, allowedFormats: next, defaultFormat: next.includes(s.defaultFormat) ? s.defaultFormat : next[0] }); }}
                        /> {f}
                      </label>
                    ))}
                  </span>
                </Field>
                <Field label="Default format">
                  <select aria-label="Default format" value={s.defaultFormat} onChange={(e) => setS({ ...s, defaultFormat: e.target.value as ReportFormat })} className={inputClass}>{allowed.map((f) => <option key={f} value={f}>{f}</option>)}</select>
                </Field>
                <MultiSelect label="Default task columns" placeholder="Recommended" options={columns} value={s.defaultColumns} onChange={(defaultColumns) => setS({ ...s, defaultColumns })} />
                <Field label="Week starts on">
                  <select aria-label="Week starts on" value={s.weekStartsOn} onChange={(e) => setS({ ...s, weekStartsOn: Number(e.target.value) })} className={inputClass}><option value={1}>Monday</option><option value={0}>Sunday</option><option value={6}>Saturday</option></select>
                </Field>
                <Field label="Keep reports for (days)"><input type="number" min={1} max={365} aria-label="Keep reports for (days)" value={s.retentionDays} onChange={(e) => setS({ ...s, retentionDays: number(e.target.value, 1, 365) })} className={inputClass} /></Field>
                <Field label="Notify before removal (days)" hint="0 turns the notice off."><input type="number" min={0} max={30} aria-label="Notify before removal (days)" value={s.expiryNoticeDays} onChange={(e) => setS({ ...s, expiryNoticeDays: number(e.target.value, 0, 30) })} className={inputClass} /></Field>
                <Toggle checked={s.includeArchived} onChange={(includeArchived) => setS({ ...s, includeArchived })} label="Include archived tasks by default" />
                <Toggle checked={s.includeCancelled} onChange={(includeCancelled) => setS({ ...s, includeCancelled })} label="Include cancelled tasks by default" />
                <Toggle checked={s.pdfBranding} onChange={(pdfBranding) => setS({ ...s, pdfBranding })} label="Workspace logo in PDF reports" text="Uses the uploaded workspace logo (PNG or JPEG)." />
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={onClose}>Cancel</Button>
              <Button loading={busy} onClick={save}>Save</Button>
            </div>
          </>
        )}
      </div>
    </Dialog>
  );
}

export function AuditDialog({ api, onClose }: { api: ReportCenterApi; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: AuditEntry[]; meta: { totalPages: number } } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api.audit(page).then(setData).catch((e) => setError(errorText(e))); }, [api, page]);
  return (
    <Dialog open onClose={onClose} title="Report activity" description="Private reports of other people are not listed" className="max-w-3xl">
      <div className="space-y-3 p-6">
        {error && <Notice bad text={error} />}
        {!data && !error && <Skeleton className="h-60" />}
        {data && !data.items.length && <p className="py-8 text-center text-sm text-muted-foreground">No report activity yet.</p>}
        {data && data.items.length > 0 && (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {data.items.map((x) => (
              <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                <span><strong>{x.actorName || 'System'}</strong> {words(x.action.replace(/^REPORT_/, ''))} {x.reportName && <span className="text-muted-foreground">{x.reportName}</span>}</span>
                <span className={cn('text-xs', x.result === 'FAILURE' ? 'text-destructive' : 'text-muted-foreground')}>
                  {x.result === 'FAILURE' ? 'Failed, ' : ''}{formatInstant(x.createdAt, Intl.DateTimeFormat().resolvedOptions().timeZone)}
                </span>
              </li>
            ))}
          </ul>
        )}
        {data && data.meta.totalPages > 1 && (
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
            <Button size="sm" variant="secondary" disabled={page >= data.meta.totalPages} onClick={() => setPage(page + 1)}>Next</Button>
          </div>
        )}
      </div>
    </Dialog>
  );
}
