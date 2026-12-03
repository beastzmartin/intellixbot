'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Wand2, BarChart3, History, ListChecks, MoreHorizontal, Plus, RefreshCw, Settings, SlidersHorizontal, Star, LayoutTemplate, Search, User, Users, Download, Eye, ShieldCheck } from 'lucide-react';
import { ActionMenu, errorText, MenuItem } from '@/components/ideas/IdeaShared';
import { isRequestAborted } from '@/lib/api/client';
import { Button } from '@/components/ui/Button';
import { EmptyIllustration } from '@/components/ui/EmptyIllustration';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  FilterOptions, InsightView, newRequestKey, PageMeta, ReportCard, reportCenterApi, ReportDetail, ReportSummaryCounts, ReportTemplate, ReportTypeInfo,
} from '@/lib/api/report-center.api';
import { saasApi } from '@/lib/api/saas.api';
import { availablePresets, fileSize, formatInstant, PERSONAL_PRESETS, Preset, QUICK_PERIODS, REPORT_PRESETS, STAGES, VIEW_LABELS, withDefaults, words } from '@/lib/reports/center-helpers';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';
import { InsightPage, Preselect } from './InsightPage';
import { BuilderStart, ReportBuilder } from './ReportBuilder';
import { AuditDialog, SettingsDialog, ShareDialog } from './ReportDialogs';
import { ConfirmDialog, FormatIcon, inputClass, Notice, StatusMark, TextDialog, TYPE_ICONS, VISIBILITY, VisibilityMark } from './parts';
import { ReportViewer } from './ReportViewer';
import { AiReportRequest } from '../ai/AiReportRequest';

const TABS = [
  ['tasks', 'Task Reports', ListChecks], ['workload', 'Team Workload', Users], ['mine', 'My Tasks Report', User], ['templates', 'Saved Templates', LayoutTemplate],
  ['history', 'Report History', History],
] as const;
/** Pages inside Task Reports. "list" is the generator with its reports. */
const VIEWS: InsightView[] = ['overview', 'employees', 'departments', 'projects', 'time', 'approvals', 'recurring', 'deadlines'];
type Tab = (typeof TABS)[number][0];

const CARDS: Array<[keyof ReportSummaryCounts, string, Record<string, string>]> = [
  ['all', 'All Reports', {}], ['queued', 'Queued', { status: 'QUEUED' }], ['processing', 'Processing', { status: 'PROCESSING' }],
  ['completed', 'Completed', { status: 'COMPLETED' }], ['failed', 'Failed', { status: 'FAILED' }], ['cancelled', 'Cancelled', { status: 'CANCELLED' }],
  ['private', 'Private Reports', { visibility: 'PRIVATE' }], ['expired', 'Expired Reports', { status: 'EXPIRED' }],
  ['archived', 'Archived Reports', { archived: 'true' }],
];
const SORTS = [
  ['newest', 'Newest first'], ['oldest', 'Oldest first'], ['name_asc', 'Name A–Z'], ['name_desc', 'Name Z–A'], ['generated', 'Recently generated'],
  ['size', 'File size'], ['records', 'Record count'],
];
const EMPTY_FILTERS = { types: '', status: '', format: '', visibility: '', createdBy: '', period: '', projectId: '', departmentId: '', createdFrom: '', createdTo: '', favourite: '', archived: '' };

export function ReportCenter({
  workspaceId, workspaceName, analyticsHref, canAudit, canManageTemplates, client,
}: {
  workspaceId: string; workspaceName: string; analyticsHref?: string; canAudit?: boolean; canManageTemplates?: boolean; client?: boolean;
}) {
  const api = useMemo(() => reportCenterApi(workspaceId), [workspaceId]);
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const { registerUnsavedGuard } = useWorkspace();
  const wanted: Tab = (TABS.find((t) => t[0] === params.get('tab'))?.[0] ?? 'tasks') as Tab;
  const asked = params.get('view') as InsightView | null;
  const openId = params.get('report');

  const [types, setTypes] = useState<ReportTypeInfo[] | null>(null);
  const [options, setOptions] = useState<FilterOptions | null>(null);
  // A link to a page this person does not have opens Task Reports instead
  const tab: Tab = (wanted === 'workload' || wanted === 'mine') && options && !options.views.includes(wanted) ? 'tasks' : wanted;
  const [denied, setDenied] = useState('');
  const [list, setList] = useState<{ items: ReportCard[]; meta: PageMeta } | null>(null);
  const [counts, setCounts] = useState<ReportSummaryCounts | null>(null);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [view, setView] = useState<'all' | 'mine' | 'shared' | 'recent'>('all');
  const [sort, setSort] = useState('newest');
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [page, setPage] = useState(1);
  const [showFilters, setShowFilters] = useState(false);
  const [version, setVersion] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null);
  const [builder, setBuilder] = useState<BuilderStart | null>(null);
  const [asking, setAsking] = useState(false);
  const [renaming, setRenaming] = useState<ReportCard | null>(null);
  const [templating, setTemplating] = useState<ReportCard | null>(null);
  const [deleting, setDeleting] = useState<ReportCard | null>(null);
  const [sharing, setSharing] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'settings' | 'audit' | null>(null);
  const [busy, setBusy] = useState(false);
  const [siteName, setSiteName] = useState('IntellixBot');
  const [draft, setDraft] = useState<BuilderStart | null>(null);
  const sequence = useRef(0);
  const { user } = useAuth();
  const draftKey = `atmp_report_draft_${workspaceId}_${user?.id || ''}`;

  useEffect(() => {
    let live = true;
    saasApi.site(version > 0).then((s) => {
      if (live && s?.appName) setSiteName(s.appName);
    }, () => undefined);
    return () => { live = false; };
  }, [workspaceId, version]);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const fail = useCallback((e: unknown) => setNotice({ text: errorText(e), bad: true }), []);
  const go = useCallback((next: { tab?: string; view?: string; pre?: Preselect; report?: string | null }) => {
    const p = new URLSearchParams(params.toString());
    if (next.tab || next.view) {
      ['report', 'view', 'employeeId', 'departmentId', 'projectId'].forEach((k) => p.delete(k));
      p.set('tab', next.tab ?? 'tasks');
      if (next.view && next.view !== 'list') p.set('view', next.view);
      Object.entries(next.pre ?? {}).forEach(([k, v]) => v && p.set(k, v));
    }
    if (next.report !== undefined) { if (next.report) p.set('report', next.report); else p.delete('report'); }
    const s = p.toString();
    router.replace(s ? `${pathname}?${s}` : pathname, { scroll: false });
  }, [params, pathname, router]);
  const onDirty = useCallback((dirty: boolean) => registerUnsavedGuard('report-builder', dirty), [registerUnsavedGuard]);

  const readDraft = useCallback(() => {
    try {
      const raw = sessionStorage.getItem(draftKey);
      const d = raw ? JSON.parse(raw) : null;
      setDraft(d?.config ? { draft: d.config, type: d.config.reportType, step: Math.min(Number(d.step) || 0, 5) } : null);
    } catch {
      setDraft(null);
    }
  }, [draftKey]);
  useEffect(readDraft, [readDraft]);

  const loadOptions = useCallback(() => {
    Promise.all([api.types(), api.options()])
      .then(([t, o]) => { setTypes(t); setOptions(o); setDenied(''); })
      .catch((e) => e?.code !== 'REQUEST_TIMEOUT' && setDenied(errorText(e)));
  }, [api]);
  useEffect(loadOptions, [loadOptions]);

  useEffect(() => {
    const t = setTimeout(() => { setDebounced(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const views = options?.views ?? [];
  const taskViews = VIEWS.filter((v) => views.includes(v));
  const page_: InsightView | null =
    tab === 'workload' ? (views.includes('workload') ? 'workload' : null) : tab === 'mine' ? (views.includes('mine') ? 'mine' : null)
      : tab === 'tasks' && asked && taskViews.includes(asked) ? asked : null;
  const listing = tab === 'history' || (tab === 'tasks' && !page_);
  const [employeeId, departmentId, projectId] = ['employeeId', 'departmentId', 'projectId'].map((k) => params.get(k) || undefined);
  const preselect = useMemo(() => {
    const within = (id: string | undefined, list?: Array<{ id: string }>) => (id && list?.some((x) => x.id === id) ? id : undefined);
    return { employeeId: within(employeeId, options?.members), departmentId: within(departmentId, options?.departments), projectId: within(projectId, options?.projects) };
  }, [employeeId, departmentId, projectId, options]);

  const context = useMemo(() => {
    if (tab === 'history') return { view };
    return {};
  }, [tab, view]);
  const query = useMemo(() => ({
    ...filters, ...context,
    search: debounced || undefined, sort: tab === 'history' && view === 'recent' ? 'opened' : sort, page, pageSize: 20,
  }), [filters, context, debounced, sort, page, tab, view]);

  useEffect(() => {
    if (!types || !listing) return;
    const ctrl = new AbortController();
    const mine = ++sequence.current;
    Promise.all([
      api.list(query, ctrl.signal),
      api.summary({ ...context, archived: filters.archived || undefined }, ctrl.signal),
    ])
      .then(([l, c]) => { if (mine === sequence.current) { setList(l); setCounts(c); setLoadError(''); } })
      .catch((e) => {
        if (mine === sequence.current && !isRequestAborted(e) && e?.code !== 'REQUEST_TIMEOUT') {
          setLoadError(errorText(e));
        }
      });
    return () => ctrl.abort();
  }, [api, types, query, context, filters.archived, listing, version]);
  useEffect(() => { setList(null); setPage(1); }, [tab, view]);

  // Real progress from the worker, only while something is running
  const active = list?.items.some((r) => r.status === 'QUEUED' || r.status === 'PROCESSING');
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => document.visibilityState === 'visible' && refresh(), 2500);
    return () => clearInterval(t);
  }, [active, refresh]);

  const run = async (work: () => Promise<unknown>, text?: string) => {
    if (busy) return;
    setBusy(true);
    try {
      await work();
      if (text) setNotice({ text });
      refresh();
    } catch (e) {
      fail(e);
    } finally {
      setBusy(false);
    }
  };

  const fromPreset = (p: Preset) => setBuilder({ draft: p.draft, type: p.type, step: p.key === 'employee' ? 1 : 0 });
  const queued = (r: ReportDetail) => {
    setBuilder(null);
    readDraft();
    setNotice({ text: `${r.name} is being generated. You can keep working.` });
    if (tab === 'templates') go({ tab: 'history' });
    refresh();
  };
  const regenerate = (r: Pick<ReportCard, 'id'>) => run(async () => queued(await api.regenerate(r.id, newRequestKey())));

  const menu = (r: ReportCard): MenuItem[] => {
    const can = (a: string) => r.actions.includes(a as ReportCard['actions'][number]);
    const items: Array<MenuItem | false> = [
      can('favourite') && { label: r.isFavourite ? 'Remove from favourites' : 'Add to favourites', onSelect: () => run(() => api.favourite(r.id, !r.isFavourite)) },
      can('rename') && { label: 'Rename', onSelect: () => setRenaming(r) },
      can('duplicate') && { label: 'Duplicate configuration', onSelect: () => { if (!busy) void run(async () => { const { config } = await api.duplicate(r.id); setBuilder({ draft: config, step: 6 }); }); } },
      can('regenerate') && { label: 'Regenerate', onSelect: () => regenerate(r) },
      can('regenerate') && { label: 'Edit and regenerate', onSelect: () => { if (!busy) void run(async () => { const { config } = await api.duplicate(r.id); setBuilder({ draft: { ...config, output: { ...config.output, name: '' } }, regenerateId: r.id, step: 0 }); }); } },
      can('template') && { label: 'Save configuration as template', onSelect: () => setTemplating(r) },
      can('share') && { label: 'Share', onSelect: () => setSharing(r.id) },
      can('cancel') && { label: 'Cancel generation', onSelect: () => run(() => api.act(r.id, 'cancel'), 'The report is being cancelled.') },
      can('retry') && { label: 'Retry', onSelect: () => run(() => api.act(r.id, 'retry')) },
      can('archive') && { label: 'Archive', onSelect: () => run(() => api.act(r.id, 'archive'), 'Archived. Find it with the archived filter.') },
      can('restore') && { label: 'Restore', onSelect: () => run(() => api.act(r.id, 'restore'), 'Restored.') },
      can('delete') && { label: 'Delete', danger: true, onSelect: () => setDeleting(r) },
    ];
    return items.filter((x): x is MenuItem => Boolean(x));
  };

  if (denied) {
    return (
      <div className="mx-auto max-w-md py-20 text-center">
        <ShieldCheck className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden />
        <h1 className="mt-4 text-lg font-bold">Reports are not available</h1>
        <p className="mt-2 text-sm text-muted-foreground">{denied}</p>
        <Button className="mt-6" variant="secondary" onClick={loadOptions}>Try again</Button>
      </div>
    );
  }

  const tabs = TABS.filter(([k]) => (k !== 'workload' || views.includes('workload')) && (k !== 'mine' || views.includes('mine')));
  const filterCount = Object.values(filters).filter(Boolean).length;
  const setFilter = (patch: Partial<typeof EMPTY_FILTERS>) => { setFilters((f) => ({ ...f, ...patch })); setPage(1); };
  const canGenerate = Boolean(options?.formats.length && types?.length);

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-muted-foreground">{siteName} · {workspaceName}</p>
          <h1 className="text-2xl font-bold">Reports & Analytics</h1>
          <p className="mt-1 text-sm text-muted-foreground">Generate, customize, analyze and download reports from your workspace.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {analyticsHref && <Link href={analyticsHref} className="inline-flex h-9 items-center gap-2 rounded-xl border border-border bg-surface px-4 text-sm font-medium hover:bg-surface-hover"><BarChart3 className="h-4 w-4" aria-hidden /> Live analytics</Link>}
          <Button variant="secondary" size="icon" aria-label="Refresh" onClick={() => { refresh(); loadOptions(); }}><RefreshCw className="h-4 w-4" /></Button>
          {canAudit && <Button variant="secondary" size="icon" aria-label="Report activity" onClick={() => setDialog('audit')}><History className="h-4 w-4" /></Button>}
          {options && !client && <Button variant="secondary" size="icon" aria-label="Report settings" onClick={() => setDialog('settings')}><Settings className="h-4 w-4" /></Button>}
          {!client && canGenerate && (
            <Button variant="secondary" onClick={() => setAsking(true)} title="Describe the report in your own words or by voice">
              <Wand2 className="h-4 w-4" strokeWidth={1.5} /><span className="hidden sm:inline">Ask AI</span>
            </Button>
          )}
          <Button disabled={!canGenerate} title={options && !options.formats.length ? 'You may open reports but not generate them' : undefined} onClick={() => setBuilder({ draft: {}, type: tab === 'mine' ? 'MY_TASKS' : options?.settings.defaultType })}><Plus className="h-4 w-4" /> New Report</Button>
        </div>
      </header>

      <nav aria-label="Report sections" className="flex gap-1 overflow-x-auto border-b border-border">
        {tabs.map(([key, label, Icon]) => (
          <button
            key={key} type="button" aria-current={tab === key ? 'page' : undefined} onClick={() => go({ tab: key })}
            className={cn('flex shrink-0 items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-medium', tab === key ? 'border-primary text-primary' : 'border-transparent text-muted-foreground hover:text-foreground')}
          >
            <Icon className="h-4 w-4" aria-hidden /> {label}
          </button>
        ))}
      </nav>

      {notice && <Notice text={notice.text} bad={notice.bad} onClose={() => setNotice(null)} />}
      {draft && !builder && canGenerate && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm">
          <span className="flex-1">You have an unfinished report.</span>
          <Button size="sm" onClick={() => setBuilder(draft)}>Continue</Button>
          <Button size="sm" variant="ghost" onClick={() => { try { sessionStorage.removeItem(draftKey); } catch { /* storage may be off */ } setDraft(null); }}>Discard</Button>
        </div>
      )}

      {tab === 'templates' ? (
        <Templates api={api} canGenerate={canGenerate} canAdd={Boolean(canManageTemplates)} onEdit={(t) => setBuilder({ draft: t.config, templateId: t.id, step: 0 })} onUse={(t) => setBuilder({ draft: t.config, step: 6 })} onQueued={queued} onError={fail} version={version} />
      ) : null}
      {tab === 'tasks' && taskViews.length > 0 && (
        <nav aria-label="Report pages" className="flex gap-2 overflow-x-auto pb-1">
          {(['list', ...taskViews] as const).map((v) => {
            const on = v === 'list' ? !page_ : page_ === v;
            return <Button key={v} size="sm" variant={on ? 'primary' : 'secondary'} aria-current={on ? 'page' : undefined} className="shrink-0" onClick={() => go({ view: v })}>{v === 'list' ? 'Create & manage' : VIEW_LABELS[v]}</Button>;
          })}
        </nav>
      )}
      {page_ && options && types && (
        <InsightPage key={page_} api={api} view={page_} options={options} types={types} preselect={preselect} onNavigate={(v, pre) => go({ view: v, pre })} onBuild={setBuilder} />
      )}
      {tab === 'mine' && canGenerate && types && (
        <section aria-labelledby="mine-quick" className="space-y-2">
          <h2 id="mine-quick" className="text-sm font-semibold">Quick reports</h2>
          <div className="flex gap-2 overflow-x-auto pb-1">
            {availablePresets(PERSONAL_PRESETS, types).map((p) => <Button key={p.key} size="sm" variant="secondary" className="shrink-0" onClick={() => fromPreset(p)}>{p.label}</Button>)}
          </div>
        </section>
      )}
      {listing && (
        <>
          {canGenerate && tab === 'tasks' && types && (
            <section aria-labelledby="quick" className="space-y-3">
              <h2 id="quick" className="text-sm font-semibold">Quick Reports</h2>
              <div className="flex gap-2 overflow-x-auto pb-1">
                {QUICK_PERIODS.map(([preset, label]) => (
                  <button
                    key={preset} type="button"
                    onClick={() => setBuilder({ draft: { period: { preset } }, type: options?.settings.defaultType, step: preset === 'CUSTOM' ? 3 : 0 })}
                    className="shrink-0 rounded-full border border-border bg-surface px-3 py-1.5 text-xs hover:border-primary hover:text-primary"
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
                {availablePresets(REPORT_PRESETS, types).filter((p) => p.key !== 'employee' || (options?.members.length ?? 0) > 1).map((p) => {
                  const Icon = TYPE_ICONS[p.type];
                  return (
                    <button key={p.key} type="button" onClick={() => fromPreset(p)} className="flex items-start gap-2 rounded-xl border border-border bg-surface p-3 text-left hover:border-primary">
                      {Icon && <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" />}
                      <span><span className="block text-xs font-semibold">{p.label}</span>{p.hint && <span className="block text-[11px] text-muted-foreground">{p.hint}</span>}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          )}

          <section aria-label="Report counts" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-5 xl:grid-cols-9">
            {CARDS.map(([key, label, patch]) => {
              const on = key === 'all' ? !filters.status && !filters.visibility && !filters.archived : Object.entries(patch).every(([k, v]) => filters[k as keyof typeof filters] === v);
              return (
                <button
                  key={key} type="button" aria-pressed={on}
                  onClick={() => setFilter({ status: '', visibility: '', archived: '', ...(on && key !== 'all' ? {} : patch) })}
                  className={cn('rounded-2xl border bg-surface p-3 text-left transition-colors', on ? 'border-primary ring-1 ring-primary' : 'border-border hover:border-border-strong')}
                >
                  <span className="block text-xs text-muted-foreground">{label}</span>
                  <span className="block text-xl font-bold tabular-nums">{counts ? counts[key] : '–'}</span>
                </button>
              );
            })}
          </section>

          <section aria-label="Reports" className="space-y-3">
            {tab === 'history' && (
              <div className="flex flex-wrap gap-2">
                {([['all', 'All'], ['mine', 'Generated by me'], ['shared', 'Shared with me'], ['recent', 'Recently opened']] as const).map(([k, label]) => (
                  <Button key={k} size="sm" variant={view === k ? 'primary' : 'secondary'} aria-pressed={view === k} onClick={() => setView(k)}>{label}</Button>
                ))}
                <Button size="sm" variant={filters.favourite ? 'primary' : 'secondary'} aria-pressed={Boolean(filters.favourite)} onClick={() => setFilter({ favourite: filters.favourite ? '' : 'true' })}><Star className="h-3.5 w-3.5" /> Favourites</Button>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-52 flex-1 sm:max-w-sm">
                <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
                <input aria-label="Search reports" placeholder="Search by report or file name" value={search} onChange={(e) => setSearch(e.target.value)} className={cn(inputClass, 'pl-8')} />
              </div>
              <Button variant="secondary" aria-expanded={showFilters} onClick={() => setShowFilters((s) => !s)}><SlidersHorizontal className="h-4 w-4" /> Filters{filterCount ? ` (${filterCount})` : ''}</Button>
              <select aria-label="Sort" value={sort} onChange={(e) => { setSort(e.target.value); setPage(1); }} className={cn(inputClass, 'w-auto')}>
                {SORTS.map(([k, label]) => <option key={k} value={k}>{label}</option>)}
              </select>
            </div>
            {showFilters && options && (
              <div className="grid gap-3 rounded-2xl border border-border bg-surface p-4 sm:grid-cols-2 lg:grid-cols-4">
                <Select label="Report type" value={filters.types} onChange={(v) => setFilter({ types: v })} options={(types || []).map((t) => [t.key, t.label])} />
                <Select label="Status" value={filters.status} onChange={(v) => setFilter({ status: v })} options={['QUEUED', 'PROCESSING', 'COMPLETED', 'FAILED', 'CANCELLED', 'EXPIRED'].map((k) => [k, words(k)])} />
                <Select label="Format" value={filters.format} onChange={(v) => setFilter({ format: v })} options={[['XLSX', 'Excel (XLSX)'], ['CSV', 'CSV'], ['PDF', 'PDF']]} />
                {!client && <Select label="Visibility" value={filters.visibility} onChange={(v) => setFilter({ visibility: v })} options={Object.entries(VISIBILITY).map(([k, v]) => [k, v.label])} />}
                {!client && <Select label="Created by" value={filters.createdBy} onChange={(v) => setFilter({ createdBy: v })} options={options.members.map((m) => [m.id, m.id === options.currentUserId ? 'Me' : m.name || 'Member'])} />}
                <Select label="Reporting period" value={filters.period} onChange={(v) => setFilter({ period: v })} options={options.periods.map((p) => [p.key, p.label])} />
                <Select label="Project" value={filters.projectId} onChange={(v) => setFilter({ projectId: v })} options={options.projects.map((p) => [p.id, p.name])} />
                {options.departments.length > 0 && <Select label="Department" value={filters.departmentId} onChange={(v) => setFilter({ departmentId: v })} options={options.departments.map((d) => [d.id, d.name])} />}
                <label className="space-y-1 text-xs font-semibold">Created from<input type="date" value={filters.createdFrom} onChange={(e) => setFilter({ createdFrom: e.target.value })} className={cn(inputClass, 'mt-1 font-normal')} /></label>
                <label className="space-y-1 text-xs font-semibold">Created to<input type="date" value={filters.createdTo} onChange={(e) => setFilter({ createdTo: e.target.value })} className={cn(inputClass, 'mt-1 font-normal')} /></label>
                <Select label="Favourites" value={filters.favourite} onChange={(v) => setFilter({ favourite: v })} options={[['true', 'Only favourites']]} />
                <Select label="Archive" value={filters.archived} onChange={(v) => setFilter({ archived: v })} options={[['true', 'Archived reports']]} none="Not archived" />
                <div className="flex items-end"><Button variant="ghost" disabled={!filterCount} onClick={() => { setFilters(EMPTY_FILTERS); setPage(1); }}>Reset filters</Button></div>
              </div>
            )}

            {loadError && <Notice bad text={loadError} />}
            {!list && !loadError && <Skeleton className="h-64 rounded-xl" />}
            {list && !list.items.length && (
              <div className="rounded-xl border border-dashed border-border py-14 text-center">
                <EmptyIllustration variant="reports" className="mx-auto h-24 w-36" />
                <p className="mt-3 text-sm font-medium">{filterCount || debounced ? 'No report matches' : 'No reports yet'}</p>
                <p className="mt-1 text-sm text-muted-foreground">{filterCount || debounced ? 'Change or reset the filters.' : 'Reports you generate, and reports shared with you, appear here.'}</p>
              </div>
            )}
            {list && list.items.length > 0 && <ReportRows reports={list.items} menu={menu} onOpen={(r) => go({ report: r.id })} onDownload={(r) => run(() => api.download(r.id))} busy={busy} />}
            {list && list.meta.totalPages > 1 && (
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{list.meta.total} reports, page {list.meta.page} of {list.meta.totalPages}</span>
                <span className="flex gap-2">
                  <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
                  <Button size="sm" variant="secondary" disabled={page >= list.meta.totalPages} onClick={() => setPage(page + 1)}>Next</Button>
                </span>
              </div>
            )}
          </section>
        </>
      )}

      {builder && types && options && (
        <ReportBuilder
          key={JSON.stringify(builder)}
          api={api} draftKey={draftKey} types={types} options={options} start={builder} canManageTemplates={Boolean(canManageTemplates)}
          onClose={() => { setBuilder(null); readDraft(); }} onQueued={queued} onTemplateSaved={refresh} onDirty={onDirty}
        />
      )}
      {asking && (
        <AiReportRequest open workspaceId={workspaceId} onClose={() => setAsking(false)}
          onOpenBuilder={(config) => { setAsking(false); setBuilder({ draft: config, step: 6 }); }} />
      )}
      {openId && <ReportViewer key={openId} api={api} reportId={openId} workspaceId={client ? undefined : workspaceId} links={!client} defaultView={options?.preferences.reportView} fallbackSiteName={siteName} fallbackWorkspaceName={workspaceName} onClose={() => { go({ report: null }); refresh(); }} onRegenerate={(r) => { go({ report: null }); regenerate(r); }} />}
      {sharing && options && <ShareDialog api={api} reportId={sharing} options={options} onClose={() => { setSharing(null); refresh(); }} onDone={(text) => { setSharing(null); setNotice({ text }); refresh(); }} />}
      {dialog === 'settings' && options && types && <SettingsDialog api={api} options={options} types={types} onClose={() => setDialog(null)} onSaved={() => { setDialog(null); setNotice({ text: 'Settings saved.' }); loadOptions(); }} />}
      {dialog === 'audit' && <AuditDialog api={api} onClose={() => setDialog(null)} />}
      <TextDialog
        open={Boolean(renaming)} title="Rename report" label="Name" initial={renaming?.name || ''} action="Rename" busy={busy}
        onSave={(name) => { const r = renaming!; setRenaming(null); run(() => api.rename(r.id, name)); }} onClose={() => setRenaming(null)}
      />
      <TextDialog
        open={Boolean(templating)} title="Save as template" label="Template name" initial={templating?.name || ''} action="Save" busy={busy}
        onSave={(name) => {
          const r = templating!;
          setTemplating(null);
          run(async () => api.saveTemplate({ name, config: withDefaults((await api.duplicate(r.id)).config) }), 'Template saved.');
        }}
        onClose={() => setTemplating(null)}
      />
      <ConfirmDialog
        open={Boolean(deleting)} title="Delete report?" text={`${deleting?.name || ''} and its file are removed for everyone it is shared with. Downloaded copies remain.`} action="Delete" danger busy={busy}
        onConfirm={() => { const r = deleting!; setDeleting(null); run(() => api.remove(r.id), 'Report deleted.'); }} onClose={() => setDeleting(null)}
      />
    </div>
  );
}

function Select({ label, value, onChange, options, none = 'Any' }: { label: string; value: string; onChange: (v: string) => void; options: string[][]; none?: string }) {
  return (
    <label className="text-xs font-semibold">
      {label}
      <select value={value} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'mt-1 font-normal')}>
        <option value="">{none}</option>
        {options.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
    </label>
  );
}

function Progress({ r }: { r: ReportCard }) {
  if (r.status !== 'PROCESSING' && r.status !== 'QUEUED') {
    return r.failureMessage && r.status === 'FAILED' ? <span className="block text-xs text-destructive">{r.failureMessage}</span> : null;
  }
  return (
    <span className="block">
      <span className="text-xs text-muted-foreground">{STAGES[r.stage || 'QUEUED'] || 'Working'}{r.status === 'PROCESSING' ? `, ${r.progress}%` : ''}</span>
      <span role="progressbar" aria-label={`Progress of ${r.name}`} aria-valuenow={r.progress} aria-valuemin={0} aria-valuemax={100} className="mt-1 block h-1.5 w-full overflow-hidden rounded-full bg-muted">
        <span className="block h-full bg-primary transition-[width]" style={{ width: `${r.progress}%` }} />
      </span>
    </span>
  );
}

function ReportRows({ reports, menu, onOpen, onDownload, busy }: { reports: ReportCard[]; menu: (r: ReportCard) => MenuItem[]; onOpen: (r: ReportCard) => void; onDownload: (r: ReportCard) => void; busy: boolean }) {
  const name = (r: ReportCard) => (
    <span className="flex min-w-0 items-start gap-2">
      <FormatIcon value={r.format} className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0">
        <button type="button" disabled={!r.actions.includes('open')} onClick={() => onOpen(r)} className="block max-w-full text-left font-semibold [overflow-wrap:anywhere] enabled:hover:text-primary enabled:hover:underline">
          {r.name}
        </button>
        <span className="text-xs text-muted-foreground">
          {r.reportTypeLabel}, {r.format}{r.versionNumber > 1 ? `, version ${r.versionNumber}` : ''}
          {r.isFavourite && <Star className="ml-1 inline h-3 w-3 fill-amber-400 text-amber-500" aria-label="Favourite" />}
        </span>
        {r.notice && <span className="block text-xs text-amber-700 dark:text-amber-400">{r.notice}</span>}
      </span>
    </span>
  );
  const actions = (r: ReportCard) => (
    <span className="flex items-center justify-end gap-0.5">
      {r.actions.includes('open') && <button type="button" aria-label={`Open ${r.name}`} onClick={() => onOpen(r)} className="rounded-lg p-2 text-muted-foreground hover:bg-surface-hover hover:text-foreground"><Eye className="h-4 w-4" /></button>}
      {r.actions.includes('download') && <button type="button" aria-label={`Download ${r.name}`} disabled={busy} onClick={() => onDownload(r)} className="rounded-lg p-2 text-muted-foreground hover:bg-surface-hover hover:text-foreground disabled:opacity-40"><Download className="h-4 w-4" /></button>}
      <ActionMenu label={`Actions for ${r.name}`} items={menu(r)}><MoreHorizontal className="h-4 w-4" /></ActionMenu>
    </span>
  );
  const when = (r: ReportCard) => formatInstant(r.completedAt || r.createdAt, r.timezone);
  return (
    <>
      <div className="hidden overflow-x-auto rounded-2xl border border-border bg-surface lg:block">
        <table className="w-full text-left text-sm">
          <thead className="bg-muted text-xs text-muted-foreground">
            <tr>{['Report', 'Period', 'Generated', 'Visibility', 'Records', 'Status', 'Expires', ''].map((h, i) => <th key={i} scope="col" className="px-4 py-2.5 font-semibold">{h || <span className="sr-only">Actions</span>}</th>)}</tr>
          </thead>
          <tbody>
            {reports.map((r) => (
              <tr key={r.id} className="border-t border-border align-top">
                <td className="max-w-sm px-4 py-3">{name(r)}</td>
                <td className="max-w-40 px-4 py-3 text-xs">{r.periodLabel}</td>
                <td className="px-4 py-3 text-xs"><span className="block whitespace-nowrap">{when(r)}</span><span className="text-muted-foreground">{r.isMine ? 'You' : r.createdBy.name}</span></td>
                <td className="px-4 py-3 text-xs"><VisibilityMark value={r.visibility} /></td>
                <td className="px-4 py-3 text-xs tabular-nums"><span className="block">{r.recordCount === null ? '–' : r.recordCount.toLocaleString()}</span><span className="text-muted-foreground">{fileSize(r.fileSizeBytes)}</span></td>
                <td className="min-w-36 max-w-56 space-y-1 px-4 py-3"><StatusMark value={r.status} /><Progress r={r} /></td>
                <td className="whitespace-nowrap px-4 py-3 text-xs text-muted-foreground">{r.expiresAt && r.status === 'COMPLETED' ? formatInstant(r.expiresAt, r.timezone, false) : '–'}</td>
                <td className="px-2 py-2">{actions(r)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ul className="space-y-3 lg:hidden">
        {reports.map((r) => (
          <li key={r.id} className="space-y-3 rounded-2xl border border-border bg-surface p-4 text-sm">
            <div className="flex items-start justify-between gap-2">{name(r)}<StatusMark value={r.status} /></div>
            <Progress r={r} />
            <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>{r.periodLabel}</span><span>{when(r)}</span><span>{r.isMine ? 'You' : r.createdBy.name}</span><VisibilityMark value={r.visibility} />
              {r.recordCount !== null && <span>{r.recordCount.toLocaleString()} records</span>}
              {r.fileSizeBytes !== null && <span>{fileSize(r.fileSizeBytes)}</span>}
              {r.expiresAt && r.status === 'COMPLETED' && <span>Expires {formatInstant(r.expiresAt, r.timezone, false)}</span>}
            </p>
            {actions(r)}
          </li>
        ))}
      </ul>
    </>
  );
}

function Templates({
  api, canGenerate, canAdd, onEdit, onUse, onQueued, onError, version,
}: {
  api: ReturnType<typeof reportCenterApi>; canGenerate: boolean; canAdd: boolean; onEdit: (t: ReportTemplate) => void; onUse: (t: ReportTemplate) => void;
  onQueued: (r: ReportDetail) => void; onError: (e: unknown) => void; version: number;
}) {
  const [items, setItems] = useState<ReportTemplate[] | null>(null);
  const [own, setOwn] = useState(0);
  const [busy, setBusy] = useState('');
  const [renaming, setRenaming] = useState<ReportTemplate | null>(null);
  const [deleting, setDeleting] = useState<ReportTemplate | null>(null);
  useEffect(() => { api.templates().then(setItems).catch(onError); }, [api, version, own, onError]);
  const run = async (id: string, work: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(id);
    try { await work(); setOwn((n) => n + 1); } catch (e) { onError(e); } finally { setBusy(''); }
  };
  if (!items) return <Skeleton className="h-48 rounded-xl" />;
  if (!items.length) {
    return (
      <div className="rounded-xl border border-dashed border-border py-14 text-center">
        <EmptyIllustration variant="templates" className="mx-auto h-24 w-36" />
        <p className="mt-3 text-sm font-medium">No templates yet</p>
        <p className="mt-1 text-sm text-muted-foreground">Save a configuration at the last step of a new report.</p>
      </div>
    );
  }
  return (
    <>
      <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {items.map((t) => {
          const Icon = TYPE_ICONS[t.reportType];
          return (
            <li key={t.id} className="flex flex-col gap-3 rounded-2xl border border-border bg-surface p-4">
              <div className="flex items-start gap-2">
                {Icon && <Icon className="mt-0.5 h-5 w-5 shrink-0 text-primary" />}
                <div className="min-w-0 flex-1">
                  <p className="font-semibold [overflow-wrap:anywhere]">{t.name}</p>
                  {t.description && <p className="text-xs text-muted-foreground">{t.description}</p>}
                  <p className="mt-1 text-xs text-muted-foreground">{t.reportTypeLabel}, {t.periodLabel}, {t.columnCount} columns, {t.format}</p>
                  <p className="text-xs text-muted-foreground">{t.scope === 'WORKSPACE' ? 'Workspace template' : 'Personal'} by {t.isMine ? 'you' : t.ownerName}</p>
                </div>
                <button type="button" aria-pressed={t.isFavourite} aria-label={t.isFavourite ? `Remove ${t.name} from favourites` : `Add ${t.name} to favourites`} onClick={() => run(t.id, () => api.favouriteTemplate(t.id, !t.isFavourite))} className="rounded p-1">
                  <Star className={cn('h-4 w-4', t.isFavourite ? 'fill-amber-400 text-amber-500' : 'text-muted-foreground')} />
                </button>
              </div>
              <div className="mt-auto flex items-center gap-2">
                <Button size="sm" disabled={!canGenerate} loading={busy === t.id} onClick={() => run(t.id, async () => onQueued(await api.generateTemplate(t.id, newRequestKey())))}>Generate</Button>
                <Button size="sm" variant="secondary" disabled={!canGenerate} onClick={() => onUse(t)}>Review first</Button>
                <span className="flex-1" />
                <ActionMenu
                  label={`Actions for ${t.name}`}
                  items={[
                    ...(t.canEdit ? [{ label: 'Edit', onSelect: () => onEdit(t) }, { label: 'Rename', onSelect: () => setRenaming(t) }] : []),
                    { label: 'Duplicate', onSelect: () => run(t.id, () => api.duplicateTemplate(t.id)) },
                    ...(t.isMine && canAdd && !t.config.scope.includePrivateTasks
                      ? [{ label: t.scope === 'WORKSPACE' ? 'Make personal' : 'Offer to the workspace', onSelect: () => run(t.id, () => api.updateTemplate(t.id, { scope: t.scope === 'WORKSPACE' ? 'PERSONAL' : 'WORKSPACE' })) }]
                      : []),
                    ...(t.canEdit ? [{ label: 'Delete', danger: true, onSelect: () => setDeleting(t) }] : []),
                  ]}
                >
                  <MoreHorizontal className="h-4 w-4" />
                </ActionMenu>
              </div>
            </li>
          );
        })}
      </ul>
      <TextDialog open={Boolean(renaming)} title="Rename template" label="Name" initial={renaming?.name || ''} action="Rename" onSave={(name) => { const t = renaming!; setRenaming(null); run(t.id, () => api.updateTemplate(t.id, { name })); }} onClose={() => setRenaming(null)} />
      <ConfirmDialog open={Boolean(deleting)} title="Delete template?" text="Reports generated from it are kept." action="Delete" danger onConfirm={() => { const t = deleting!; setDeleting(null); run(t.id, () => api.removeTemplate(t.id)); }} onClose={() => setDeleting(null)} />
    </>
  );
}
