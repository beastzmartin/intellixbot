'use client';

import React, { useEffect, useMemo, useState } from 'react';
import { Download } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { approvalsApi, ReportData } from '@/lib/api/approvals.api';
import { projectsApi } from '@/lib/api/projects.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { ESCALATION_TEXT, STATUS_TEXT } from '@/lib/approvals/helpers';
import { cn } from '@/lib/utils';
import { Choice, field, Label, Note, Picker } from './shared';

const REPORTS = [['summary', 'Summary'], ['pending', 'Pending'], ['history', 'History'], ['departments', 'Departments'], ['projects', 'Projects'], ['approvers', 'Approver workload'], ['turnaround', 'Turnaround'], ['overdue', 'Overdue'], ['rework', 'Rejection and rework'], ['escalations', 'Escalations']] as const;
const PERIODS: Array<[string, number | null]> = [['Last 7 days', 7], ['Last 30 days', 30], ['Last 90 days', 90], ['Last 12 months', 365], ['All time', null]];
const num = (v: number | null | undefined, unit = '') => (v === null || v === undefined ? '–' : `${v.toLocaleString()}${unit}`);

export function ApprovalReports({ workspaceId, canExport }: { workspaceId: string; canExport: boolean }) {
  const [key, setKey] = useState<string>('summary');
  const [days, setDays] = useState<number | null>(30);
  const [f, setF] = useState({ departmentId: '', projectId: '', employeeId: '' });
  const [data, setData] = useState<ReportData | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [c, setC] = useState<{ departments: Choice[]; projects: Choice[]; members: Choice[] }>({ departments: [], projects: [], members: [] });
  const query = useMemo(() => ({ ...f, from: days ? new Date(new Date().setHours(0, 0, 0, 0) - (days - 1) * 86_400_000).toISOString() : undefined }), [f, days]);
  useEffect(() => {
    let live = true;
    setData(null);
    approvalsApi.report(workspaceId, key, query).then((d) => { if (live) { setData(d); setError(''); } }).catch((e) => live && setError(e.message));
    return () => { live = false; };
  }, [workspaceId, key, query]);
  useEffect(() => {
    Promise.all([workspacesApi.getDepartments(workspaceId).catch(() => []), projectsApi.getProjects(workspaceId).catch(() => []), workspacesApi.getMembers(workspaceId).catch(() => [])]).then(([d, p, m]) => setC({ departments: d.map((x: any) => ({ id: x.id, name: x.name })), projects: (p as any[]).map((x) => ({ id: x.id, name: x.name })), members: (m as any[]).map((x) => ({ id: x.userId || x.id, name: x.user?.displayName || x.displayName || 'Member' })) }));
  }, [workspaceId]);
  const s = data?.summary;
  const tiles: Array<[string, string, string?]> = s ? [['Requests', num(s.total)], ['Pending', num(s.pending)], ['Approved', num(s.approved)], ['Rejected', num(s.rejected)], ['Changes requested', num(s.changesRequested)], ['Overdue', num(s.overdue)], ['In time', num(s.slaCompliance, '%'), 'Levels with a deadline decided before it'], ['Average attempts', num(s.averageAttempts)], ['Review, average', num(s.averageHours, ' h'), 'From submission to the final decision'], ['Review, median', num(s.medianHours, ' h')], ['Work, average', num(s.averageWorkHours, ' h'), 'From the creation of the task to its submission. Not part of the review time.']] : [];
  const show = (k: string, v: unknown) => v === null || v === undefined || v === '' ? '–' : /At$|^at$/.test(k) ? new Date(String(v)).toLocaleString() : k === 'status' ? STATUS_TEXT[String(v)] || String(v) : k === 'action' ? ESCALATION_TEXT[String(v)] || String(v) : typeof v === 'number' ? v.toLocaleString() : String(v);
  const one = (k: keyof typeof f, label: string, list: Choice[]) => <Label text={label}><Picker label={label} multiple={false} options={list} value={f[k] ? [f[k]] : []} onChange={([v]) => setF({ ...f, [k]: v || '' })} placeholder="All" /></Label>;
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Label text="Report" htmlFor="r-key"><select id="r-key" className={field} value={key} onChange={(e) => setKey(e.target.value)}>{REPORTS.map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Label>
        <Label text="Period" htmlFor="r-days"><select id="r-days" className={field} value={days ?? ''} onChange={(e) => setDays(e.target.value ? Number(e.target.value) : null)}>{PERIODS.map(([t, d]) => <option key={t} value={d ?? ''}>{t}</option>)}</select></Label>
        {one('departmentId', 'Department', c.departments)}
        {one('projectId', 'Project', c.projects)}
        {one('employeeId', 'Employee', c.members)}
      </div>
      {error && <Note bad text={error} />}
      {!data && !error && <div className="space-y-3"><Skeleton className="h-20 w-full" /><Skeleton className="h-40 w-full" /></div>}
      {data && (
        <>
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 border-y border-border py-4 sm:grid-cols-4 lg:grid-cols-6">{tiles.map(([t, v, help]) => <div key={t} title={help}><dt className="text-xs text-muted-foreground">{t}</dt><dd className="mt-0.5 text-lg font-medium tabular-nums">{v}</dd></div>)}</dl>
          {data.bottleneck && <p className="text-sm">Slowest level: <span className="font-medium">{data.bottleneck.name}</span>, {data.bottleneck.averageHours} hours on average.</p>}
          {data.pendingPerApprover && data.pendingPerApprover.length > 0 && <p className="text-sm text-muted-foreground">Waiting per approver: {data.pendingPerApprover.map((p) => `${p.name} ${p.pending}`).join(', ')}</p>}
          <div className="flex items-center justify-between gap-3"><p className="text-xs text-muted-foreground">{data.rows.length} {data.rows.length === 1 ? 'row' : 'rows'}{data.truncated ? '. Only the latest 5,000 requests are included; choose a shorter period.' : ''}</p>{canExport && <Button size="sm" variant="outline" loading={busy} onClick={async () => { setBusy(true); try { await approvalsApi.reportCsv(workspaceId, key, query); } catch (e) { setError((e as Error).message); } setBusy(false); }}><Download className="h-4 w-4" aria-hidden /> CSV</Button>}</div>
          {data.rows.length === 0 ? <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">Nothing in this period.</p> : (
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead><tr className="border-b border-border text-left text-xs text-muted-foreground">{Object.entries(data.columns).map(([k, t]) => <th key={k} scope="col" className="whitespace-nowrap px-3 py-2 font-medium">{t}</th>)}</tr></thead>
                <tbody className="divide-y divide-border">{data.rows.slice(0, 200).map((r) => <tr key={r.id}>{Object.keys(data.columns).map((k) => <td key={k} className={cn('max-w-[20rem] truncate px-3 py-2', typeof r[k] === 'number' && 'tabular-nums')} title={String(r[k] ?? '')}>{show(k, r[k])}</td>)}</tr>)}</tbody>
              </table>
            </div>
          )}
          {data.rows.length > 200 && <p className="text-xs text-muted-foreground">The first 200 rows are shown. The file holds all of them.</p>}
        </>
      )}
    </div>
  );
}
