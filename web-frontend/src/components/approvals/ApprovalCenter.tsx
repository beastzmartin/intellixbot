'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Bookmark, CheckCheck, Search, SlidersHorizontal, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { ApprovalItem, approvalsApi, Summary } from '@/lib/api/approvals.api';
import { apiClient } from '@/lib/api/client';
import { projectsApi } from '@/lib/api/projects.api';
import { tasksApi } from '@/lib/api/tasks.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { CHECKPOINT_SHORT } from '@/lib/approvals/helpers';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';
import { Choice, Confirm, Deadline, field, iconButton, Label, Note, People, Picker, Status } from './shared';
import { ReviewPanel } from './ReviewPanel';

const TABS: Array<[string, string]> = [
  ['AWAITING_MY_APPROVAL', 'Awaiting my approval'], ['SUBMITTED_BY_ME', 'Submitted by me'], ['MY_APPROVED', 'Approved by me'], ['CHANGES_REQUESTED', 'Changes requested'], ['REJECTED', 'Rejected'],
  ['OVERDUE', 'Overdue'], ['ESCALATED', 'Escalated'], ['DELEGATED', 'Delegated'], ['BLOCKED', 'Blocked'], ['ALL', 'All'], ['HISTORY', 'History'],
];
interface Filters { search: string; priority: string; departmentId: string; projectId: string; employeeId: string; level: string; status: string; from: string; to: string }
const NONE: Filters = { search: '', priority: '', departmentId: '', projectId: '', employeeId: '', level: '', status: '', from: '', to: '' };

export function ApprovalCenter({ defaultModule }: { defaultModule?: string } = {}) {
  const { activeWorkspaceId: ws } = useWorkspace();
  const router = useRouter();
  const path = usePathname();
  const params = useSearchParams();
  const tab = TABS.some(([k]) => k === params.get('view')) ? params.get('view')! : 'AWAITING_MY_APPROVAL';
  const selected = params.get('request');
  const [summary, setSummary] = useState<Summary | null>(null);
  const [data, setData] = useState<{ items: ApprovalItem[]; meta: { page: number; total: number; totalPages: number } } | null>(null);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [filters, setFilters] = useState<Filters>(NONE);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState('');
  const [page, setPage] = useState(1);
  const [more, setMore] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [bulk, setBulk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [choices, setChoices] = useState<{ departments: Choice[]; projects: Choice[]; members: Choice[] }>({ departments: [], projects: [], members: [] });
  const [saved, setSaved] = useState<any[]>([]);
  const [naming, setNaming] = useState(false);

  const go = (q: Record<string, string | null>) => {
    const next = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(q)) v === null ? next.delete(k) : next.set(k, v);
    router.replace(`${path}?${next}`, { scroll: false });
  };
  const load = useCallback(async () => {
    if (!ws) return;
    try {
      const [s, l] = await Promise.all([approvalsApi.summary(ws), approvalsApi.list(ws, { tab, ...(defaultModule ? { module: defaultModule } : {}), ...filters, sort, page })]);
      setSummary(s);
      setData(l);
      setError('');
      setPicked((p) => p.filter((id) => l.items.some((i) => i.id === id && i.bulkAllowed)));
    } catch (e) {
      setError((e as Error).message);
      setData((d) => d || { items: [], meta: { page: 1, total: 0, totalPages: 1 } });
    }
  }, [ws, tab, filters, sort, page]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { setPage(1); setPicked([]); setData(null); }, [tab, filters, sort]);
  useEffect(() => {
    const id = setTimeout(() => setFilters((f) => (f.search === search ? f : { ...f, search })), 300);
    return () => clearTimeout(id);
  }, [search]);
  const loadSaved = useCallback(async () => {
    if (!ws) return;
    setSaved(await apiClient<any[]>(`/workspaces/${ws}/views?viewType=APPROVALS`).catch(() => []));
  }, [ws]);
  useEffect(() => {
    if (!ws) return;
    loadSaved();
    Promise.all([workspacesApi.getDepartments(ws).catch(() => []), projectsApi.getProjects(ws).catch(() => []), workspacesApi.getMembers(ws).catch(() => [])]).then(([d, p, m]) => setChoices({
      departments: d.map((x: any) => ({ id: x.id, name: x.name })), projects: (p as any[]).map((x) => ({ id: x.id, name: x.name })), members: (m as any[]).map((x) => ({ id: x.userId || x.id, name: x.user?.displayName || x.displayName || 'Member' })),
    }));
  }, [ws, loadSaved]);
  useRealtimeChannel(ws ? `workspace:${ws}` : '', { 'approval.requested': load, 'approval.level_activated': load, 'approval.approved': load, 'approval.rejected': load, 'approval.changes_requested': load, 'approval.resubmitted': load, 'approval.withdrawn': load, 'approval.reassigned': load, 'approval.escalated': load, 'approval.overdue': load } as any);

  const p = summary?.permissions;
  const tabs = TABS.filter(([k]) => (k === 'ALL' ? p?.viewAll || p?.viewDepartment || p?.manage : k === 'BLOCKED' ? p?.reassign || p?.override : true));
  const m = summary?.metrics;
  const cards: Array<[string, number | undefined, string]> = [['Waiting for me', m?.awaitingMyApproval, 'AWAITING_MY_APPROVAL'], ['Overdue', m?.overdueApprovals, 'OVERDUE'], ['Approved today', m?.approvedToday, 'HISTORY'], ['Changes requested', m?.changesRequested, 'CHANGES_REQUESTED'], ['Escalated', m?.escalated, 'ESCALATED']];
  const active = useMemo(() => Object.entries(filters).filter(([k, v]) => k !== 'search' && v).length, [filters]);
  const set = (k: keyof Filters) => (v: string) => setFilters((f) => ({ ...f, [k]: v }));
  const allowed = data?.items.filter((i) => i.bulkAllowed) || [];

  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {cards.map(([label, value, view]) => (
          <button key={label} type="button" onClick={() => go({ view })} className="rounded-xl border border-border bg-surface px-4 py-3 text-left transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-xl font-medium tabular-nums">{value ?? <Skeleton className="h-6 w-8" />}</dd>
          </button>
        ))}
      </dl>

      <div className="-mx-1 flex gap-1 overflow-x-auto px-1 pb-1" role="tablist" aria-label="Approval views">
        {tabs.map(([k, label]) => (
          <button key={k} role="tab" aria-selected={tab === k} type="button" onClick={() => go({ view: k })} className={cn('h-9 shrink-0 rounded-lg px-3 text-[13px] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', tab === k ? 'bg-surface-active font-medium text-foreground' : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground')}>{label}</button>
        ))}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[12rem] flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
          <input className={cn(field, 'pl-9')} placeholder="Search task, ID or person" aria-label="Search approvals" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <select className={cn(field, 'w-auto')} aria-label="Sort" value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="">Most urgent</option>
          <option value="dueAt">Approval deadline</option>
          <option value="-requestedAt">Newest</option>
          <option value="requestedAt">Oldest</option>
          <option value="title">Title</option>
        </select>
        <Button variant="outline" onClick={() => setMore(!more)} aria-expanded={more}><SlidersHorizontal className="h-4 w-4" aria-hidden /> Filters{active ? ` (${active})` : ''}</Button>
      </div>
      {more && (
        <div className="grid gap-3 rounded-xl border border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4">
          {choices.departments.length > 0 && <Label text="Department"><Picker label="Department" multiple={false} options={choices.departments} value={filters.departmentId ? [filters.departmentId] : []} onChange={(v) => set('departmentId')(v[0] || '')} placeholder="All" /></Label>}
          <Label text="Project"><Picker label="Project" multiple={false} options={choices.projects} value={filters.projectId ? [filters.projectId] : []} onChange={(v) => set('projectId')(v[0] || '')} placeholder="All" /></Label>
          <Label text="Employee"><Picker label="Employee" multiple={false} options={choices.members} value={filters.employeeId ? [filters.employeeId] : []} onChange={(v) => set('employeeId')(v[0] || '')} placeholder="All" /></Label>
          <Label text="Priority" htmlFor="f-priority"><select id="f-priority" className={field} value={filters.priority} onChange={(e) => set('priority')(e.target.value)}><option value="">All</option>{['URGENT', 'HIGH', 'MEDIUM', 'LOW'].map((x) => <option key={x} value={x}>{x[0] + x.slice(1).toLowerCase()}</option>)}</select></Label>
          <Label text="Level" htmlFor="f-level"><input id="f-level" type="number" min={1} max={15} className={field} value={filters.level} onChange={(e) => set('level')(e.target.value)} /></Label>
          <Label text="Status" htmlFor="f-status"><select id="f-status" className={field} value={filters.status} onChange={(e) => set('status')(e.target.value)}><option value="">All</option>{[['PENDING', 'Pending'], ['IN_REVIEW', 'In progress'], ['APPROVED', 'Approved'], ['CHANGES_REQUESTED', 'Changes requested'], ['REJECTED', 'Rejected'], ['WITHDRAWN', 'Withdrawn'], ['CANCELLED', 'Cancelled']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Label>
          <Label text="Submitted from" htmlFor="f-from"><input id="f-from" type="date" className={field} value={filters.from.slice(0, 10)} onChange={(e) => set('from')(e.target.value ? new Date(`${e.target.value}T00:00`).toISOString() : '')} /></Label>
          <Label text="Submitted until" htmlFor="f-to"><input id="f-to" type="date" className={field} value={filters.to.slice(0, 10)} onChange={(e) => set('to')(e.target.value ? new Date(`${e.target.value}T23:59:59`).toISOString() : '')} /></Label>
          <div className="flex flex-wrap items-center gap-2 sm:col-span-2 lg:col-span-4">
            <Button size="sm" variant="ghost" onClick={() => { setFilters(NONE); setSearch(''); }}>Clear filters</Button>
            <Button size="sm" variant="ghost" disabled={!active && !filters.search} onClick={() => setNaming(true)}><Bookmark className="h-3.5 w-3.5" aria-hidden /> Save filter</Button>
            {saved.map((v) => (
              <span key={v.id} className="inline-flex items-center rounded-lg border border-border">
                <button type="button" className="h-8 px-2 text-xs hover:text-primary" onClick={() => { try { const f = { ...NONE, ...(typeof v.filters === 'string' ? JSON.parse(v.filters) : v.filters) }; setFilters(f); setSearch(f.search); } catch { /* an unreadable filter changes nothing */ } }}>{v.name}</button>
                <button type="button" className={cn(iconButton, 'h-7 w-7')} aria-label={`Delete filter ${v.name}`} onClick={async () => { await tasksApi.deleteSavedView(v.id).catch((e: Error) => setError(e.message)); loadSaved(); }}><Trash2 className="h-3.5 w-3.5" /></button>
              </span>
            ))}
          </div>
        </div>
      )}

      {error && <Note bad text={error} onClose={() => setError('')} />}
      {note && <Note text={note} onClose={() => setNote('')} />}

      {p?.bulk && tab === 'AWAITING_MY_APPROVAL' && allowed.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <label className="inline-flex items-center gap-2"><input type="checkbox" checked={picked.length === allowed.length} onChange={(e) => setPicked(e.target.checked ? allowed.map((i) => i.id) : [])} /> Select all that allow it</label>
          <Button size="sm" disabled={!picked.length} onClick={() => setBulk(true)}><CheckCheck className="h-4 w-4" aria-hidden /> Approve {picked.length || ''}</Button>
        </div>
      )}

      {!data ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20 w-full" />)}</div>
      ) : data.items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border px-4 py-12 text-center text-sm text-muted-foreground">{tab === 'AWAITING_MY_APPROVAL' && !active && !filters.search ? 'Nothing waits for your approval.' : 'No approvals here.'}</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
          {data.items.map((i) => (
            <li key={i.id} className="flex items-start gap-3 px-4 py-3 hover:bg-surface-hover">
              {p?.bulk && tab === 'AWAITING_MY_APPROVAL' && allowed.length > 0 && <input type="checkbox" className="mt-1.5" aria-label={`Select ${i.title}`} disabled={!i.bulkAllowed} title={i.bulkAllowed ? undefined : 'Has to be reviewed one by one'} checked={picked.includes(i.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, i.id] : picked.filter((x) => x !== i.id))} />}
              <button type="button" onClick={() => go({ request: i.id })} className="grid min-w-0 flex-1 gap-x-4 gap-y-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:grid-cols-[1fr_auto]">
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{i.task ? <><span className="text-muted-foreground">{i.task.taskKey}</span> {i.task.title}</> : i.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">{[i.requester?.displayName, CHECKPOINT_SHORT[i.checkpoint], i.department?.name, i.project?.name, i.submissionVersion > 1 ? `attempt ${i.submissionVersion}` : ''].filter(Boolean).join(', ')}</span>
                </span>
                <span className="flex flex-wrap items-center gap-2 sm:justify-end"><Status value={i.displayStatus} />{['PENDING', 'IN_REVIEW'].includes(i.status) && <span className="text-xs text-muted-foreground">Level {i.currentStage} of {i.totalStages}</span>}<Deadline at={i.dueAt} done={!['PENDING', 'IN_REVIEW'].includes(i.status)} /></span>
                {i.currentApprovers.length > 0 && tab !== 'AWAITING_MY_APPROVAL' && <span className="sm:col-span-2"><People list={i.currentApprovers} /></span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {data && data.meta.totalPages > 1 && (
        <nav className="flex items-center justify-between text-sm" aria-label="Pages">
          <span className="text-muted-foreground">{data.meta.total} approvals, page {data.meta.page} of {data.meta.totalPages}</span>
          <span className="flex gap-2"><Button size="sm" variant="outline" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={page >= data.meta.totalPages} onClick={() => setPage(page + 1)}>Next</Button></span>
        </nav>
      )}

      {ws && <ReviewPanel requestId={selected} workspaceId={ws} onClose={() => go({ request: null })} onChanged={load} />}
      <Confirm open={bulk} title={`Approve ${picked.length} requests`} text="Each one is checked again on the server. Requests that need an individual review are left out." action="Approve" reason="optional" busy={busy} onClose={() => setBulk(false)} onConfirm={async (comment) => {
        if (!ws) return;
        setBusy(true);
        try {
          const r = await approvalsApi.bulk(ws, { requestIds: picked, action: 'APPROVE', comment: comment || undefined });
          setNote(`${r.successful.length} approved.${r.failed.length ? ` ${r.failed.length} not approved: ${Array.from(new Set(r.failed.map((f) => f.error))).join(' ')}` : ''}`);
        } catch (e) { setError((e as Error).message); }
        setBusy(false); setBulk(false); setPicked([]); load();
      }} />
      <Confirm open={naming} title="Save this filter" text="Write its name." action="Save" reason="required" onClose={() => setNaming(false)} onConfirm={async (name) => {
        setNaming(false);
        if (!ws) return;
        try { await tasksApi.createSavedView(ws, { name: name.slice(0, 60), viewType: 'APPROVALS', filters, shareScope: 'PERSONAL' } as any); await loadSaved(); } catch (e) { setError((e as Error).message); }
      }} />
    </div>
  );
}
