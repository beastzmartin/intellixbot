'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowDown, ArrowUp, FileBarChart, RefreshCw, Search, SlidersHorizontal, X } from 'lucide-react';
import { errorText } from '@/components/ideas/IdeaShared';
import { isRequestAborted } from '@/lib/api/client';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import type {
  ChartPoint, DetailTable, Drill, FilterOptions, Insight, InsightOptions, InsightTable, InsightView, Metric, ReportCenterApi, ReportConfig, ReportTypeInfo,
} from '@/lib/api/report-center.api';
import {
  draftFromDrill, drillTitle, filterChips, formatCell, formatInstant, metricText, QUICK_PERIODS, reportFromView, setPrivateTasks, statusLabel, VIEW_LABELS, withDefaults, words,
} from '@/lib/reports/center-helpers';
import { cn } from '@/lib/utils';
import { AiInsightsPanel } from '../ai/AiInsightsPanel';
import { ChartCard } from './Charts';
import { CustomFieldFilterList, Field, Help, inputClass, MultiSelect, Notice } from './parts';
import type { BuilderStart } from './ReportBuilder';

const BASES: Partial<Record<InsightView, string[]>> = {
  time: ['SESSION', 'CREATED', 'DUE', 'COMPLETED'],
  approvals: ['APPROVAL_SUBMITTED', 'APPROVAL_DECIDED', 'CREATED', 'DUE', 'COMPLETED'],
  recurring: ['OCCURRENCE', 'CREATED', 'DUE', 'COMPLETED', 'UPDATED'],
};
const BASIS_LABEL: Record<string, string> = {
  CREATED: 'Created date', ASSIGNED: 'Assigned date', START: 'Start date', DUE: 'Due date', COMPLETED: 'Completed date', APPROVAL_SUBMITTED: 'Approval submission date',
  APPROVAL_DECIDED: 'Approval decision date', SESSION: 'Work session date', OCCURRENCE: 'Occurrence date', UPDATED: 'Last updated',
};
const TASK_BASES = ['CREATED', 'ASSIGNED', 'DUE', 'COMPLETED', 'APPROVAL_SUBMITTED', 'SESSION'];
const GROUPS = ['EMPLOYEE', 'DEPARTMENT', 'PROJECT', 'TASK', 'DAY', 'WEEK', 'MONTH'] as const;
const MINE_TABS: Array<[string, string, Drill]> = [
  ['to', 'Assigned to me', { relation: 'ASSIGNED_TO' }], ['by', 'Assigned by me', { relation: 'ASSIGNED_BY' }], ['created', 'Created by me', { relation: 'CREATED_BY' }],
  ['done', 'Completed', { relation: 'ASSIGNED_TO', metric: 'COMPLETED' }], ['late', 'Overdue', { relation: 'ASSIGNED_TO', metric: 'OVERDUE' }], ['private', 'Private tasks', { metric: 'PRIVATE' }],
];
const CHOICE = (keys: string[]) => keys.map((id) => ({ id, name: statusLabel(id) }));

export interface Preselect { employeeId?: string; departmentId?: string; projectId?: string }

/** One page for every report view. Figures, charts, tables and lists all come from the same filters. */
export function InsightPage({
  api, view, options, types, preselect, onNavigate, onBuild,
}: {
  api: ReportCenterApi; view: InsightView; options: FilterOptions; types: ReportTypeInfo[]; preselect: Preselect;
  onNavigate: (view: InsightView, p: Preselect) => void; onBuild: (s: BuilderStart) => void;
}) {
  const bases = BASES[view] ?? TASK_BASES;
  const initial = useMemo(() => {
    const mine = options.preferences;
    const c = withDefaults({
      scope: {
        memberIds: preselect.employeeId ? [preselect.employeeId] : [],
        departmentIds: preselect.departmentId ? [preselect.departmentId] : [],
        projectIds: preselect.projectId ? [preselect.projectId] : [],
      },
      period: { preset: (view === 'mine' ? mine.period : undefined) ?? options.settings.defaultPeriod, basis: bases.includes(options.settings.defaultBasis) && !BASES[view] ? options.settings.defaultBasis : bases[0] },
      filters: {
        ...(view === 'mine' && mine.filters ? mine.filters : {}),
        ...(options.settings.includeArchived ? { archived: 'INCLUDE' as const } : {}),
        ...(options.settings.includeCancelled ? {} : { cancelled: 'EXCLUDE' as const }),
      },
    });
    if (options.workspace.personal) c.scope.includePrivateTasks = true;
    return c;
  }, [view, options, preselect, bases]);
  const [config, setConfig] = useState<ReportConfig>(initial);
  const [o, setO] = useState<InsightOptions>({ page: 1, pageSize: 25 });
  const [data, setData] = useState<Insight | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [drill, setDrill] = useState<{ drill: Drill; title: string } | null>(null);
  const [tab, setTab] = useState('to');
  const [search, setSearch] = useState('');
  const [version, setVersion] = useState(0);
  const sequence = useRef(0);

  useEffect(() => { setConfig(initial); setO({ page: 1, pageSize: 25 }); setData(null); setSearch(''); }, [initial]);
  useEffect(() => {
    const t = setTimeout(() => setO((x) => (x.search === (search.trim() || undefined) ? x : { ...x, search: search.trim() || undefined, page: 1 })), 300);
    return () => clearTimeout(t);
  }, [search]);

  const invalid = config.period.preset === 'CUSTOM' && (!config.period.startDate || !config.period.endDate);
  useEffect(() => {
    if (invalid) return;
    const ctrl = new AbortController();
    const mine = ++sequence.current;
    setBusy(true);
    // Typing in filters does not send a request per key
    const t = setTimeout(() => {
      api.insight(view, config, o, ctrl.signal)
        .then((d) => { if (mine === sequence.current) { setData(d); setError(''); } })
        .catch((e) => mine === sequence.current && !isRequestAborted(e) && setError(errorText(e)))
        .finally(() => mine === sequence.current && !ctrl.signal.aborted && setBusy(false));
    }, 200);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [api, view, config, o, version, invalid]);

  const set = <K extends 'scope' | 'filters' | 'period'>(key: K, patch: Partial<ReportConfig[K]>) => {
    setConfig((c) => ({ ...c, [key]: { ...c[key], ...patch } }));
    setO((x) => ({ ...x, page: 1 }));
  };
  const open = useCallback((d: Drill, title: string) => setDrill({ drill: d, title }), []);
  const build = reportFromView(view, config, types);
  const chips = filterChips(config, options);
  const active = chips.length + config.scope.projectIds.length + config.scope.departmentIds.length + config.scope.memberIds.length;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Reporting period" value={config.period.preset} onChange={(e) => set('period', { preset: e.target.value })} className={cn(inputClass, 'w-auto')}>
          {QUICK_PERIODS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
        </select>
        <select aria-label="Date used" disabled={config.period.preset === 'ALL_TIME'} value={config.period.basis} onChange={(e) => set('period', { basis: e.target.value })} className={cn(inputClass, 'w-auto')}>
          {bases.map((b) => <option key={b} value={b}>{BASIS_LABEL[b]}</option>)}
        </select>
        {config.period.preset === 'CUSTOM' && (
          <>
            <input type="date" aria-label="Start date" value={config.period.startDate || ''} max={config.period.endDate || undefined} onChange={(e) => set('period', { startDate: e.target.value || null })} className={cn(inputClass, 'w-auto')} />
            <input type="date" aria-label="End date" value={config.period.endDate || ''} min={config.period.startDate || undefined} onChange={(e) => set('period', { endDate: e.target.value || null })} className={cn(inputClass, 'w-auto')} />
          </>
        )}
        <Button variant="secondary" aria-expanded={showFilters} onClick={() => setShowFilters((s) => !s)}><SlidersHorizontal className="h-4 w-4" /> Filters{active ? ` (${active})` : ''}</Button>
        {view === 'mine' && !options.workspace.personal && (
          <label className="flex items-center gap-2 text-xs"><input type="checkbox" className="accent-primary" checked={config.scope.includePrivateTasks} onChange={(e) => { const on = e.target.checked; setConfig((c) => setPrivateTasks(c, on)); }} /> Include my private tasks</label>
        )}
        <span className="flex-1" />
        <Button variant="secondary" size="icon" aria-label="Refresh figures" onClick={() => setVersion((v) => v + 1)}><RefreshCw className={cn('h-4 w-4', busy && 'animate-spin')} /></Button>
        {build && options.formats.length > 0 && (
          <Button onClick={() => onBuild({ type: build.type, draft: build.draft, step: 4 })}><FileBarChart className="h-4 w-4" /> Generate Report</Button>
        )}
      </div>

      {(chips.length > 0 || config.scope.projectIds.length + config.scope.departmentIds.length + config.scope.memberIds.length > 0) && (
        <div className="flex flex-wrap items-center gap-2">
          {([['projectIds', options.projects], ['departmentIds', options.departments], ['memberIds', options.members]] as const).flatMap(([key, list]) =>
            config.scope[key].map((id) => (
              <Chip key={key + id} label={(list as Array<{ id: string; name: string | null }>).find((x) => x.id === id)?.name || 'Selected'} onClear={() => set('scope', { [key]: config.scope[key].filter((x) => x !== id) })} />
            )))}
          {chips.map((c) => <Chip key={c.label} label={c.label} onClear={() => { setConfig(c.clear); setO((x) => ({ ...x, page: 1 })); }} />)}
          <Button size="sm" variant="ghost" onClick={() => setConfig({ ...initial, scope: withDefaults().scope, filters: withDefaults().filters })}>Reset filters</Button>
        </div>
      )}
      {showFilters && <Filters options={options} view={view} config={config} set={set} />}

      {invalid && <p className="text-sm text-muted-foreground">Choose a start date and an end date.</p>}
      {error && <Notice bad text={error} />}
      {!data && !error && !invalid && <div className="space-y-4"><div className="grid grid-cols-2 gap-2 sm:grid-cols-4">{Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-20 rounded-2xl" />)}</div><Skeleton className="h-64 rounded-2xl" /></div>}

      {data && (
        <div className={cn('space-y-5', busy && 'opacity-70')} aria-busy={busy}>
          <p className="text-xs text-muted-foreground">Live figures, {data.period.label}, as of {formatInstant(data.asOf, data.period.timezone)} ({data.period.timezone})</p>
          {view === 'approvals' && <Link href="/reports/approvals" className="inline-block text-sm text-primary hover:underline">Approver workload, turnaround, rework and more</Link>}
          <MetricGrid metrics={data.metrics} onOpen={open} />
          <AiInsightsPanel workspaceId={options.workspace.id} source={{ kind: 'live', view, config }} compact />
          {data.charts.length > 0 && (
            <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
              {data.charts.map((c) => <ChartCard key={c.key} chart={c} onSelect={(p: ChartPoint, title) => p.drill && open(p.drill, title)} />)}
            </div>
          )}
          {data.charts.some((c) => c.key === 'trend') && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">Trend by
              <select value={o.trend || ''} onChange={(e) => setO((x) => ({ ...x, trend: (e.target.value || undefined) as InsightOptions['trend'] }))} className={cn(inputClass, 'h-8 w-auto text-xs')}>
                <option value="">Automatic</option><option value="day">Day</option><option value="week">Week</option><option value="month">Month</option>
              </select>
            </label>
          )}

          {view === 'time' && (
            <label className="flex items-center gap-2 text-sm">Group by
              <select value={o.groupBy || 'EMPLOYEE'} onChange={(e) => setO((x) => ({ ...x, groupBy: e.target.value as InsightOptions['groupBy'], page: 1 }))} className={cn(inputClass, 'w-auto')}>
                {GROUPS.map((g) => <option key={g} value={g}>{words(g)}</option>)}
              </select>
            </label>
          )}
          {view === 'recurring' && (
            <div className="flex flex-wrap gap-2">
              {([['occurrences', 'Occurrences'], ['templates', 'Templates'], ['until_done', 'Until-done tasks']] as const).map(([k, label]) => (
                <Button key={k} size="sm" variant={(o.section || 'occurrences') === k ? 'primary' : 'secondary'} aria-pressed={(o.section || 'occurrences') === k} onClick={() => setO((x) => ({ ...x, section: k, page: 1 }))}>{label}</Button>
              ))}
            </div>
          )}
          {data.table && (
            <EntityTable
              t={data.table} o={o} setO={setO} search={search} setSearch={setSearch} searchable={view !== 'time'} timezone={data.period.timezone}
              onOpen={open} onRow={(r) => r.link && onNavigate(r.link.view, { employeeId: r.link.employeeId, departmentId: r.link.departmentId, projectId: r.link.projectId })}
            />
          )}
          {data.detail && (
            <section aria-label="Records" className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Records</h3>
                <SearchBox value={search} onChange={setSearch} label="Search records" />
              </div>
              <DetailRows t={data.detail} timezone={data.period.timezone} page={o.page ?? 1} setPage={(page) => setO((x) => ({ ...x, page }))} />
            </section>
          )}
          {view === 'mine' && (
            <section aria-label="My tasks" className="space-y-3">
              <div role="tablist" aria-label="My tasks" className="flex gap-1 overflow-x-auto border-b border-border">
                {MINE_TABS.map(([k, label]) => (
                  <button key={k} type="button" role="tab" aria-selected={tab === k} onClick={() => setTab(k)} className={cn('shrink-0 border-b-2 px-3 py-2 text-sm', tab === k ? 'border-primary font-semibold text-primary' : 'border-transparent text-muted-foreground')}>{label}</button>
                ))}
              </div>
              <DrillList key={tab + version} api={api} view="mine" config={config} drill={MINE_TABS.find((t) => t[0] === tab)![2]} timezone={options.workspace.timezone} />
            </section>
          )}
          {data.notes?.map((n) => <p key={n} className="text-xs text-muted-foreground">{n}</p>)}
        </div>
      )}

      {drill && (
        <Dialog open variant="side" title={drillTitle(drill.drill, drill.title)} description={`${VIEW_LABELS[view]}, ${data?.period.label ?? ''}`} onClose={() => setDrill(null)} className="max-w-4xl">
          <div className="flex-1 space-y-4 overflow-y-auto p-4 sm:p-6">
            {(() => {
              const d = draftFromDrill(view, config, drill.drill);
              return d && options.formats.length > 0 ? (
                <Button variant="secondary" size="sm" onClick={() => { setDrill(null); onBuild({ type: view === 'mine' ? 'MY_TASKS' : 'TASK', draft: d, step: 4 }); }}><FileBarChart className="h-4 w-4" /> Generate a report of these tasks</Button>
              ) : null;
            })()}
            <DrillList api={api} view={view} config={config} drill={drill.drill} timezone={options.workspace.timezone} />
          </div>
        </Dialog>
      )}
    </div>
  );
}

function Chip({ label, onClear }: { label: string; onClear: () => void }) {
  return (
    <button type="button" onClick={onClear} aria-label={`Clear ${label}`} className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs text-primary hover:bg-primary/20">
      {label} <X className="h-3 w-3" aria-hidden />
    </button>
  );
}

function SearchBox({ value, onChange, label }: { value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div className="relative w-full sm:w-64">
      <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
      <input aria-label={label} placeholder={label} value={value} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'pl-8')} />
    </div>
  );
}

export function MetricGrid({ metrics, onOpen }: { metrics: Metric[]; onOpen?: (d: Drill, title: string) => void }) {
  return (
    <section aria-label="Figures" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-cols-6">
      {metrics.map((m) => {
        const text = metricText(m);
        const can = Boolean(m.drill && onOpen && m.value);
        return (
          <div key={m.key} className={cn('relative rounded-2xl border border-border bg-surface p-3', can && 'hover:border-primary')}>
            <p className="flex items-center gap-1 text-xs text-muted-foreground">{m.label} {m.help && <span className="relative z-10"><Help text={m.help} /></span>}</p>
            {can ? (
              <button type="button" aria-label={`${m.label}: ${text}. Show tasks`} onClick={() => onOpen!(m.drill!, m.label)} className="text-xl font-bold tabular-nums after:absolute after:inset-0 after:rounded-2xl hover:text-primary">{text}</button>
            ) : (
              <p className={cn('font-bold tabular-nums', m.value === null ? 'text-sm text-muted-foreground' : 'text-xl')}>{text}</p>
            )}
          </div>
        );
      })}
    </section>
  );
}

function Filters({ options: op, view, config, set }: { options: FilterOptions; view: InsightView; config: ReportConfig; set: <K extends 'scope' | 'filters' | 'period'>(k: K, p: Partial<ReportConfig[K]>) => void }) {
  const f = config.filters;
  const s = config.scope;
  const people = op.members.map((m) => ({ id: m.id, name: m.id === op.currentUserId ? `${m.name || 'Member'} (you)` : m.name || 'Member', note: m.department || m.role }));
  return (
    <div className="grid gap-4 rounded-2xl border border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4">
      <MultiSelect label="Project" options={op.projects.filter((p) => p.status !== 'ARCHIVED')} value={s.projectIds} onChange={(projectIds) => set('scope', { projectIds })} />
      {op.departments.length > 0 && <MultiSelect label="Department" options={op.departments} value={s.departmentIds} onChange={(departmentIds) => set('scope', { departmentIds })} />}
      {view !== 'mine' && people.length > 1 && <MultiSelect label={view === 'time' ? 'Members' : 'Assigned to'} options={people} value={s.memberIds} onChange={(memberIds) => set('scope', { memberIds })} />}
      {people.length > 1 && view !== 'time' && <MultiSelect label="Assigned by" options={people} value={f.assignedByIds} onChange={(assignedByIds) => set('filters', { assignedByIds })} />}
      {people.length > 1 && view !== 'time' && <MultiSelect label="Created by" options={people} value={f.createdByIds} onChange={(createdByIds) => set('filters', { createdByIds })} />}
      <MultiSelect label="Status" options={CHOICE(op.statusKeys.filter((k) => k !== 'ARCHIVED'))} value={f.statusKeys} onChange={(statusKeys) => set('filters', { statusKeys })} />
      <MultiSelect label="Workspace status" options={op.statuses} value={f.statusIds} onChange={(statusIds) => set('filters', { statusIds })} />
      <MultiSelect label="Priority" options={CHOICE(['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'])} value={f.priorities} onChange={(priorities) => set('filters', { priorities })} />
      <MultiSelect label="Task type" options={CHOICE(['REGULAR', 'RECURRING', 'UNTIL_DONE', 'APPROVAL_REQUIRED', 'SELF_ASSIGNED', 'PARENT', 'SUBTASK', 'UNASSIGNED'])} value={f.kinds} onChange={(kinds) => set('filters', { kinds })} />
      {op.labels.length > 0 && <MultiSelect label="Tags" options={op.labels} value={f.labelIds} onChange={(labelIds) => set('filters', { labelIds })} />}
      <MultiSelect label="Approval status" options={CHOICE(['PENDING', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'CHANGES_REQUESTED'])} value={f.approvalStatuses} onChange={(approvalStatuses) => set('filters', { approvalStatuses })} />
      <CustomFieldFilterList
        compact
        fields={op.customFields}
        rules={f.customFields}
        onChange={(customFields) => set('filters', { customFields })}
      />
      <Field label="Archived tasks">
        <select aria-label="Archived tasks" value={f.archived} onChange={(e) => set('filters', { archived: e.target.value as 'EXCLUDE' })} className={inputClass}>
          <option value="EXCLUDE">Leave out</option><option value="INCLUDE">Include</option><option value="ONLY">Only archived</option>
        </select>
      </Field>
      <Field label="Cancelled tasks">
        <select aria-label="Cancelled tasks" value={f.cancelled} onChange={(e) => set('filters', { cancelled: e.target.value as 'INCLUDE' })} className={inputClass}>
          <option value="INCLUDE">Include</option><option value="EXCLUDE">Leave out</option>
        </select>
      </Field>
    </div>
  );
}

function Pager({ meta, page, setPage }: { meta: { total: number; totalPages: number }; page: number; setPage: (p: number) => void }) {
  return (
    <div className="flex items-center justify-between px-1 text-xs text-muted-foreground">
      <span aria-live="polite">{meta.total.toLocaleString()} {meta.total === 1 ? 'entry' : 'entries'}{meta.totalPages > 1 ? `, page ${page} of ${meta.totalPages}` : ''}</span>
      {meta.totalPages > 1 && (
        <span className="flex gap-2">
          <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <Button size="sm" variant="secondary" disabled={page >= meta.totalPages} onClick={() => setPage(page + 1)}>Next</Button>
        </span>
      )}
    </div>
  );
}

function EntityTable({
  t, o, setO, search, setSearch, searchable, timezone, onOpen, onRow,
}: {
  t: InsightTable; o: InsightOptions; setO: React.Dispatch<React.SetStateAction<InsightOptions>>; search: string; setSearch: (s: string) => void; searchable: boolean; timezone: string;
  onOpen: (d: Drill, title: string) => void; onRow: (r: InsightTable['rows'][number]) => void;
}) {
  const sort = (key: string) => setO((x) => ({ ...x, page: 1, sort: key, direction: x.sort === key && x.direction === 'desc' ? 'asc' : 'desc' }));
  const value = (r: InsightTable['rows'][number], i: number) => {
    const c = t.columns[i];
    const text = formatCell(r.cells[i], c.type, timezone, c.key);
    const d = r.drills[i];
    if (text === '') return <span className="text-muted-foreground" title="Not available">–</span>;
    return d ? <button type="button" className="font-semibold text-primary hover:underline" aria-label={`${r.label}, ${c.label}: ${text}. Show tasks`} onClick={() => onOpen(d, `${r.label}: ${c.label}`)}>{text}</button> : <>{text}</>;
  };
  const label = (r: InsightTable['rows'][number]) => (
    <span className="flex items-center gap-2">
      {r.avatarUrl !== undefined && t.labelHeading === 'Person' && <Avatar size="sm" src={r.avatarUrl} name={r.label} className="h-7 w-7 text-[10px]" />}
      <span className="min-w-0">
        {r.link ? <button type="button" onClick={() => onRow(r)} className="block max-w-full truncate text-left font-semibold hover:text-primary hover:underline">{r.label}</button> : <span className="font-semibold">{r.label}</span>}
        {r.note && <span className="block truncate text-xs text-muted-foreground">{r.note}</span>}
      </span>
    </span>
  );
  return (
    <section aria-label={t.title} className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t.title}</h3>
        {searchable && <SearchBox value={search} onChange={setSearch} label={`Search ${t.labelHeading.toLowerCase()}`} />}
      </div>
      <div className="hidden max-h-[32rem] overflow-auto rounded-2xl border border-border bg-surface md:block">
        <table className="w-full text-left text-xs">
          <thead>
            <tr>
              {[{ key: 'label', label: t.labelHeading, help: undefined as string | undefined }, ...t.columns].map((c, i) => (
                <th key={c.key} scope="col" aria-sort={o.sort === c.key ? (o.direction === 'asc' ? 'ascending' : 'descending') : 'none'} className={cn('sticky top-0 whitespace-nowrap bg-muted px-3 py-2 font-semibold', i === 0 ? 'left-0 z-20' : 'z-10')}>
                  <span className="inline-flex items-center gap-1">
                    <button type="button" disabled={!searchable} onClick={() => sort(c.key)} className="inline-flex items-center gap-1 enabled:hover:text-primary">
                      {c.label}{o.sort === c.key && (o.direction === 'asc' ? <ArrowUp className="h-3 w-3" aria-hidden /> : <ArrowDown className="h-3 w-3" aria-hidden />)}
                    </button>
                    {c.help && <Help text={c.help} />}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {t.rows.map((r) => (
              <tr key={r.id} className="group border-t border-border">
                <td className="sticky left-0 z-[5] max-w-56 bg-surface px-3 py-2 group-hover:bg-surface-hover">{label(r)}</td>
                {t.columns.map((c, i) => <td key={c.key} className={cn('px-3 py-2 group-hover:bg-surface-hover', c.type !== 'text' && 'whitespace-nowrap tabular-nums')}>{value(r, i)}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-3 md:hidden">
        {t.rows.map((r) => (
          <li key={r.id} className="space-y-2 rounded-2xl border border-border bg-surface p-3 text-sm">
            {label(r)}
            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
              {t.columns.map((c, i) => <div key={c.key} className="flex justify-between gap-2"><dt className="text-muted-foreground">{c.label}</dt><dd className="text-right">{value(r, i)}</dd></div>)}
            </dl>
          </li>
        ))}
      </ul>
      {!t.rows.length && <p className="rounded-2xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground">Nothing matches these filters.</p>}
      <Pager meta={t.meta} page={o.page ?? 1} setPage={(page) => setO((x) => ({ ...x, page }))} />
    </section>
  );
}

function DetailRows({ t, timezone, page, setPage }: { t: DetailTable; timezone: string; page: number; setPage: (p: number) => void }) {
  const titleAt = Math.max(0, t.columns.findIndex((c) => c.key === 'title'));
  const cell = (r: DetailTable['rows'][number], i: number) => {
    const text = formatCell(r.cells[i], t.columns[i].type, timezone, t.columns[i].key);
    if (!text) return <span className="text-muted-foreground" title="Not available">–</span>;
    return i === titleAt && r.taskId ? <Link href={`/tasks/${r.taskId}`} className="font-medium hover:text-primary hover:underline">{text}</Link> : <>{text}</>;
  };
  if (!t.rows.length) return <p className="rounded-2xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground">Nothing matches these filters.</p>;
  return (
    <div className="space-y-2">
      <div className="hidden max-h-[32rem] overflow-auto rounded-2xl border border-border bg-surface md:block">
        <table className="w-full text-left text-xs">
          <thead><tr>{t.columns.map((c) => <th key={c.key} scope="col" className="sticky top-0 z-10 whitespace-nowrap bg-muted px-3 py-2 font-semibold">{c.label}</th>)}</tr></thead>
          <tbody>{t.rows.map((r, n) => <tr key={n} className="border-t border-border hover:bg-surface-hover">{t.columns.map((c, i) => <td key={c.key} className="max-w-72 px-3 py-2 align-top [overflow-wrap:anywhere]">{cell(r, i)}</td>)}</tr>)}</tbody>
        </table>
      </div>
      <ul className="space-y-3 md:hidden">
        {t.rows.map((r, n) => (
          <li key={n} className="space-y-1 rounded-2xl border border-border bg-surface p-3 text-sm">
            <p>{cell(r, titleAt)}</p>
            <dl className="space-y-1 text-xs">{t.columns.map((c, i) => i !== titleAt && <div key={c.key} className="flex justify-between gap-4"><dt className="text-muted-foreground">{c.label}</dt><dd className="text-right">{cell(r, i)}</dd></div>)}</dl>
          </li>
        ))}
      </ul>
      <Pager meta={t.meta} page={page} setPage={setPage} />
    </div>
  );
}

function DrillList({ api, view, config, drill, timezone }: { api: ReportCenterApi; view: InsightView; config: ReportConfig; drill: Drill; timezone: string }) {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [data, setData] = useState<DetailTable | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { const t = setTimeout(() => { setDebounced(search.trim()); setPage(1); }, 300); return () => clearTimeout(t); }, [search]);
  useEffect(() => { setPage(1); }, [config, drill]);
  useEffect(() => {
    const ctrl = new AbortController();
    let live = true;
    api.drill(view, config, drill, { page, pageSize: 25, search: debounced || undefined }, ctrl.signal)
      .then((d) => { if (live) { setData(d); setError(''); } })
      .catch((e) => live && !isRequestAborted(e) && setError(errorText(e)));
    return () => {
      live = false;
      ctrl.abort();
    };
  }, [api, view, config, drill, page, debounced]);
  return (
    <div className="space-y-3">
      <SearchBox value={search} onChange={setSearch} label="Search tasks" />
      {error && <Notice bad text={error} />}
      {!data && !error && <Skeleton className="h-40 rounded-2xl" />}
      {data && <DetailRows t={data} timezone={timezone} page={page} setPage={setPage} />}
    </div>
  );
}
