'use client';

import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { CalendarDays, Columns3, LayoutGrid, List, Plus, Search, SlidersHorizontal, X } from 'lucide-react';
import dynamic from 'next/dynamic';
import { IdeaBoard } from '@/components/ideas/IdeaBoard';
import { IdeaCard } from '@/components/ideas/IdeaCard';
import type { IdeaFormDefaults } from '@/components/ideas/IdeaFormModal';
import { MenuItem, VISIBILITY, errorText, fieldClass } from '@/components/ideas/IdeaShared';
import { Button } from '@/components/ui/Button';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { Skeleton } from '@/components/ui/Skeleton';
import { Idea, IdeaBoardColumn, IdeaMeta, IdeaQuery, IdeaStats, IdeaVisibility, ideasApi } from '@/lib/api/ideas.api';
import {
  CONVERSION_LABELS, DEFAULT_VIEW_STATE, GroupBy, IdeaViewState, REVIEW_LABELS, monthGrid, moveCard, readViewState, titleCase,
} from '@/lib/ideas/helpers';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';
import { BoardSkeleton, ListSkeleton } from '@/components/workspace-ui/Skeletons';
import { PageHeader } from '@/components/workspace-ui/PageHeader';
import { StatStrip } from '@/components/workspace-ui/StatStrip';

// The board is the default view and stays in the page; the drawer, the form and the other views load on first use
const IdeaDrawer = dynamic(() => import('@/components/ideas/IdeaDrawer').then((m) => m.IdeaDrawer), { ssr: false });
const IdeaFormModal = dynamic(() => import('@/components/ideas/IdeaFormModal').then((m) => m.IdeaFormModal), { ssr: false });
const IdeaList = dynamic(() => import('@/components/ideas/IdeaViews').then((m) => m.IdeaList), { ssr: false, loading: () => <ListSkeleton rows={8} leading="none" /> });
const IdeaCalendar = dynamic(() => import('@/components/ideas/IdeaViews').then((m) => m.IdeaCalendar), { ssr: false, loading: () => <ListSkeleton rows={6} leading="none" /> });
const PromoteIdea = dynamic(() => import('@/components/ideas/PromoteIdea').then((m) => m.PromoteIdea), { ssr: false });
const StageManagerDialog = dynamic(() => import('@/components/ideas/StageManagerDialog').then((m) => m.StageManagerDialog), { ssr: false });

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

const SPACES: Array<[IdeaViewState['space'], string]> = [
  ['ALL', 'All Spaces'], ['SKETCHPAD', 'Sketchpad'], ['OPEN', 'Open Floor'], ['TEAM', 'Team Room'],
];
const SCOPES: Array<[IdeaViewState['scope'], string]> = [
  ['all', 'All Ideas'], ['mine', 'My Ideas'], ['trending', 'Trending'], ['rejected', 'Rejected'], ['archived', 'Archived'],
];
const VIEW_ICONS = [
  ['kanban', Columns3, 'Kanban'], ['list', List, 'List'], ['grid', LayoutGrid, 'Grid'], ['calendar', CalendarDays, 'Calendar'],
] as const;

export default function IdeasPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <IdeasScreen />
    </Suspense>
  );
}

function IdeasScreen() {
  const { activeWorkspaceId } = useWorkspace();
  if (!activeWorkspaceId) return <p className="py-16 text-center text-sm text-muted-foreground">Select a workspace to see its ideas.</p>;
  // A key per workspace keeps one workspace's ideas from ever showing in another
  return <IdeasWorkspace key={activeWorkspaceId} workspaceId={activeWorkspaceId} />;
}

function IdeasWorkspace({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const openId = useSearchParams().get('idea');

  const [meta, setMeta] = useState<IdeaMeta | null>(null);
  const [stats, setStats] = useState<IdeaStats | null>(null);
  const [view, setView] = useState<IdeaViewState | null>(null);
  const [columns, setColumns] = useState<IdeaBoardColumn[] | null>(null);
  const [ideas, setIdeas] = useState<Idea[] | null>(null);
  const [pageInfo, setPageInfo] = useState({ page: 1, totalPages: 1, total: 0 });
  const [page, setPage] = useState(1);
  const [month, setMonth] = useState(() => new Date(new Date().getFullYear(), new Date().getMonth(), 1));
  const [search, setSearch] = useState('');
  const [debounced, setDebounced] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [form, setForm] = useState<{ idea?: Idea; defaults?: IdeaFormDefaults } | null>(null);
  const [promoteId, setPromoteId] = useState<string | null>(null);
  const [managingStages, setManagingStages] = useState(false);
  const [version, setVersion] = useState(0);
  const [notice, setNotice] = useState<{ text: string; bad?: boolean } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [capture, setCapture] = useState('');
  const [captureVisibility, setCaptureVisibility] = useState<IdeaVisibility>('PRIVATE');
  const [captureDepartment, setCaptureDepartment] = useState('');
  const [capturing, setCapturing] = useState(false);
  const captureRef = useRef<HTMLInputElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const sequence = useRef(0);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const fail = useCallback((err: unknown) => setNotice({ text: errorText(err), bad: true }), []);
  const openIdea = useCallback(
    (id: string | null) => router.replace(id ? `${pathname}?idea=${id}` : pathname, { scroll: false }),
    [router, pathname],
  );

  useEffect(() => {
    ideasApi.preferences(workspaceId)
      .then((r) => setView(readViewState(r.preferences)))
      .catch(() => setView(DEFAULT_VIEW_STATE));
  }, [workspaceId]);

  const change = (patch: Partial<IdeaViewState>) => {
    setView((current) => {
      const next = { ...(current || DEFAULT_VIEW_STATE), ...patch };
      clearTimeout(saveTimer.current);
      saveTimer.current = setTimeout(() => ideasApi.savePreferences(workspaceId, next).catch(() => null), 600);
      return next;
    });
    if (!('collapsed' in patch) && !('groupBy' in patch)) {
      setPage(1);
      setSelected(new Set());
    }
  };

  useEffect(() => {
    const t = setTimeout(() => { setDebounced(search.trim()); setPage(1); }, 300);
    return () => clearTimeout(t);
  }, [search]);

  const query: IdeaQuery = useMemo(() => {
    if (!view) return {};
    const filters: Record<string, any> = { ...view.filters };
    if (filters.minVotes) filters.minVotes = Number(filters.minVotes);
    return { ...filters, space: view.space, scope: view.scope, search: debounced || undefined, sort: view.sort || undefined };
  }, [view?.filters, view?.space, view?.scope, view?.sort, debounced]);

  // The board shows live stages only; trending, rejected and archived read better as a grid
  const effectiveView = view?.view === 'kanban' && view.scope !== 'all' && view.scope !== 'mine' ? 'grid' : view?.view;

  useEffect(() => {
    ideasApi.meta(workspaceId)
      .then((m) => { setMeta(m); setLoadError(''); })
      .catch((e) => e?.name !== 'AbortError' && setLoadError(errorText(e)));
    ideasApi.stats(workspaceId).then(setStats).catch(() => null);
  }, [workspaceId, version]);

  const viewReady = Boolean(view);
  useEffect(() => {
    if (!viewReady) return;
    const mine = ++sequence.current;
    const current = () => mine === sequence.current;
    const onError = (e: any) => current() && e?.name !== 'AbortError' && setLoadError(errorText(e));
    if (effectiveView === 'kanban') {
      ideasApi.board(workspaceId, query)
        .then((r) => current() && (setColumns(r.stages), setLoadError('')))
        .catch(onError);
      return;
    }
    const days = monthGrid(month.getFullYear(), month.getMonth());
    const listQuery: IdeaQuery = effectiveView === 'calendar'
      ? {
          ...query,
          sort: 'created',
          scheduledFrom: days[0].toISOString(),
          scheduledTo: new Date(days[41].getTime() + 86_399_000).toISOString(),
          limit: 100,
        }
      : { ...query, page, limit: 24 };
    ideasApi.list(workspaceId, listQuery)
      .then((r) => current() && (setIdeas(r.items), setPageInfo(r.meta), setLoadError('')))
      .catch(onError);
  }, [workspaceId, viewReady, query, effectiveView, page, month, version]);

  // Realtime events only say that something changed; data is refetched through the API
  const realtimeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useRealtimeChannel(`workspace:${workspaceId}`, {
    'idea.changed': () => {
      clearTimeout(realtimeTimer.current);
      realtimeTimer.current = setTimeout(refresh, 500);
    },
  });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      if (target.closest('input,textarea,select,[contenteditable]') || document.querySelector('[role=dialog]')) return;
      if (e.key === 'n' && meta?.permissions.create) { e.preventDefault(); setForm({}); }
      else if (e.key === 'i') { e.preventDefault(); captureRef.current?.focus(); }
      else if (e.key === '/') { e.preventDefault(); searchRef.current?.focus(); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [meta]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), notice.bad ? 8000 : 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const quickCreate = async (input: { title: string; visibility: IdeaVisibility; departmentIds?: string[]; stageId?: string }) => {
    try {
      await ideasApi.create(workspaceId, input);
      refresh();
      return true;
    } catch (err) {
      fail(err);
      return false;
    }
  };

  const submitCapture = async () => {
    const title = capture.trim();
    if (!title || capturing) return;
    if (captureVisibility === 'DEPARTMENTS' && !captureDepartment) return setNotice({ text: 'Choose a department.', bad: true });
    setCapturing(true);
    const ok = await quickCreate({
      title,
      visibility: captureVisibility,
      ...(captureVisibility === 'DEPARTMENTS' ? { departmentIds: [captureDepartment] } : {}),
    });
    setCapturing(false);
    if (ok) {
      setCapture('');
      setNotice({ text: 'Idea saved.' });
      captureRef.current?.focus();
    }
  };

  const patchIdea = (id: string, patch: Partial<Idea>) => {
    setIdeas((list) => list && list.map((i) => (i.id === id ? { ...i, ...patch } : i)));
    setColumns((cols) => cols && cols.map((c) => ({ ...c, items: c.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) })));
  };

  // Optimistic updates: apply at once, restore if the server refuses
  const vote = async (idea: Idea) => {
    patchIdea(idea.id, { voted: !idea.voted, voteCount: idea.voteCount + (idea.voted ? -1 : 1) });
    try {
      await ideasApi.vote(workspaceId, idea.id, !idea.voted);
      refresh();
    } catch (err) {
      patchIdea(idea.id, { voted: idea.voted, voteCount: idea.voteCount });
      fail(err);
    }
  };

  const move = async (idea: Idea, stageId: string, neighbours: { afterIdeaId?: string; beforeIdeaId?: string } = {}) => {
    const target = meta?.stages.find((s) => s.id === stageId);
    // Entering "Converted" always means creating the task
    if (target?.kind === 'CONVERTED' && !idea.linkedTaskId) {
      if (idea.capabilities.promote) setPromoteId(idea.id);
      else fail({ message: 'You cannot promote this idea to a task.' });
      return;
    }
    const before = columns;
    if (columns) setColumns(moveCard(columns, idea.id, stageId, neighbours));
    try {
      await ideasApi.move(workspaceId, idea.id, { stageId, ...neighbours });
      refresh();
    } catch (err) {
      setColumns(before);
      fail(err);
      refresh();
    }
  };

  const act = async (action: () => Promise<unknown>, done: string) => {
    try {
      await action();
      setNotice({ text: done });
      refresh();
    } catch (err) {
      fail(err);
    }
  };

  const menuFor = (idea: Idea): MenuItem[] => {
    const can = idea.capabilities;
    const items: MenuItem[] = [{ label: 'Open', onSelect: () => openIdea(idea.id) }];
    if (can.edit) items.push({ label: can.share ? 'Edit and share' : 'Edit', onSelect: () => setForm({ idea }) });
    if (can.promote) items.push({ label: 'Promote to Task', onSelect: () => setPromoteId(idea.id) });
    if (can.move) {
      items.push({ label: 'Move to', heading: true, onSelect: () => undefined });
      for (const stage of meta?.stages || []) {
        if (stage.id !== idea.stageId) items.push({ label: stage.name, onSelect: () => move(idea, stage.id) });
      }
    }
    if (can.archive || can.delete) items.push({ label: 'Manage', heading: true, onSelect: () => undefined });
    if (can.archive) {
      items.push(
        idea.archivedAt
          ? { label: 'Restore', onSelect: () => act(() => ideasApi.restore(workspaceId, idea.id), 'Idea restored.') }
          : { label: 'Archive', onSelect: () => act(() => ideasApi.archive(workspaceId, idea.id), 'Idea archived.') },
      );
    }
    if (can.delete) {
      items.push({
        label: 'Delete',
        danger: true,
        onSelect: () => {
          if (!window.confirm(`Delete "${idea.title}"?`)) return;
          act(async () => {
            await ideasApi.remove(workspaceId, idea.id);
            if (openId === idea.id) openIdea(null);
          }, 'Idea deleted.');
        },
      });
    }
    return items;
  };

  const bulk = async (action: string, extra: { stageId?: string; priority?: string } = {}) => {
    if (action === 'DELETE' && !window.confirm(`Delete ${selected.size} ideas?`)) return;
    try {
      const result = await ideasApi.bulk(workspaceId, { ideaIds: Array.from(selected), action, ...extra });
      setNotice(result.failures.length
        ? { text: `${result.succeeded} updated, ${result.failures.length} skipped: ${result.failures[0].message}`, bad: true }
        : { text: `${result.succeeded} ideas updated.` });
      setSelected(new Set());
      refresh();
    } catch (err) {
      fail(err);
    }
  };

  const select = (id: string, on: boolean) =>
    setSelected((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const loadMore = async (stageId: string) => {
    const column = columns?.find((c) => c.id === stageId);
    if (!column) return;
    // A board column holds up to 100 cards; beyond that the paged list is the better view
    if (column.items.length >= 100) return change({ view: 'list', filters: { ...view!.filters, stageId } });
    try {
      const result = await ideasApi.list(workspaceId, {
        ...query, stageId, sort: view?.sort || 'position', limit: Math.min(column.items.length + 30, 100), page: 1,
      });
      setColumns((cols) => cols && cols.map((c) => (c.id === stageId ? { ...c, items: result.items } : c)));
    } catch (err) {
      fail(err);
    }
  };

  if (loadError && !meta) {
    return (
      <div className="py-16 text-center">
        <p role="alert" className="text-sm text-destructive">{loadError}</p>
        <Button variant="secondary" className="mt-3" onClick={refresh}>Try Again</Button>
      </div>
    );
  }
  if (!meta || !view) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-10 w-60" />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 xl:grid-cols-8">
          {Array.from({ length: 8 }, (_, i) => <Skeleton key={i} className="h-16" />)}
        </div>
        <Skeleton className="h-96" />
      </div>
    );
  }

  const figures: Array<{ key: string; label: string; value: number | string | undefined; target: Partial<IdeaViewState> | null }> = [
    { key: 'total', label: 'All ideas', value: stats?.total, target: { scope: 'all', filters: {} } },
    { key: 'mine', label: 'My ideas', value: stats?.mine, target: { scope: 'mine', filters: {} } },
    { key: 'review', label: 'Awaiting review', value: stats?.awaitingReview, target: { scope: 'all', view: 'list', filters: { review: 'PENDING' } } },
    { key: 'scheduled', label: 'Scheduled to convert', value: stats?.scheduled, target: { scope: 'all', view: 'list', filters: { conversion: 'SCHEDULED' } } },
    { key: 'converted', label: 'Converted to tasks', value: stats?.converted, target: { scope: 'all', view: 'list', filters: { conversion: 'CONVERTED' } } },
    { key: 'rate', label: 'Conversion rate', value: stats ? `${stats.conversionRate}%` : undefined, target: null },
  ];
  const onlyFilter = Object.keys(view.filters).length === 1 ? Object.entries(view.filters)[0] : null;
  const selectedFigure =
    onlyFilter?.[0] === 'review' && onlyFilter[1] === 'PENDING'
      ? 'review'
      : onlyFilter?.[0] === 'conversion' && onlyFilter[1] === 'SCHEDULED'
        ? 'scheduled'
        : onlyFilter?.[0] === 'conversion' && onlyFilter[1] === 'CONVERTED'
          ? 'converted'
          : Object.keys(view.filters).length === 0 && view.scope === 'mine'
            ? 'mine'
            : Object.keys(view.filters).length === 0 && view.scope === 'all'
              ? 'total'
              : null;
  const filterSelect = (key: string, label: string, options: Array<[string, string]>) => (
    <select aria-label={label} className={`${fieldClass} !h-8 !text-xs`} value={view.filters[key] || ''}
      onChange={(e) => {
        const filters = { ...view.filters };
        if (e.target.value) filters[key] = e.target.value;
        else delete filters[key];
        change({ filters });
      }}>
      <option value="">{label}</option>
      {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
    </select>
  );
  const people = meta.members.map((m) => [m.id, m.displayName || 'Member'] as [string, string]);
  const filterCount = Object.keys(view.filters).length;
  const loading = effectiveView === 'kanban' ? !columns : !ideas;
  const empty = !loading && effectiveView !== 'calendar' && effectiveView !== 'kanban' && ideas!.length === 0;
  const writableDepartments = meta.departments.filter((d) => d.canShare);

  const quickAddInColumn = (stageId: string, title: string) => {
    // A card added inside a space belongs to that space
    const teamDepartment = view.filters.departmentId || writableDepartments[0]?.id;
    const visibility: IdeaVisibility =
      view.space === 'SKETCHPAD' ? 'PRIVATE'
        : view.space === 'OPEN' ? 'WORKSPACE'
          : view.space === 'TEAM' ? 'DEPARTMENTS'
            : captureVisibility === 'WORKSPACE' ? 'WORKSPACE' : 'PRIVATE';
    return quickCreate({
      title, stageId, visibility,
      ...(visibility === 'DEPARTMENTS' && teamDepartment ? { departmentIds: [teamDepartment] } : {}),
    });
  };

  return (
    <div className="min-w-0 space-y-4">
      <PageHeader
        title="Ideas"
        context={
          <span className="tabular-nums">
            {stats ? [plural(stats.total, 'idea'), plural(stats.votes, 'vote'), plural(stats.suggestions, 'suggestion')].join(' · ') : 'Capture, discuss and turn ideas into work'}
          </span>
        }
        actions={
          <>
            {meta.permissions.manageStages && <Button variant="outline" size="sm" onClick={() => setManagingStages(true)}>Columns</Button>}
            {meta.permissions.create && (
              <Button onClick={() => setForm({})} title="New idea (N). Write it roughly or say it; AI can shape it inside the form" className="gap-1.5">
                <Plus className="h-4 w-4" strokeWidth={1.75} />New idea
              </Button>
            )}
          </>
        }
      />

      {/* Headline figures double as filters; votes and suggestions are in the header line */}
      <StatStrip
        label="Idea overview"
        loading={!stats}
        selected={selectedFigure}
        onSelect={(key) => change((figures.find((f) => f.key === (key ?? 'total')) ?? figures[0]).target!)}
        items={figures.map((f) => ({ key: f.key, label: f.label, value: f.value ?? null, readOnly: !f.target }))}
      />

      {meta.permissions.create && (
        <form onSubmit={(e) => { e.preventDefault(); submitCapture(); }} className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-2">
          <input ref={captureRef} value={capture} maxLength={255} aria-label="Quick idea" placeholder="Capture an idea and press Enter"
            onChange={(e) => setCapture(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                e.preventDefault();
                setForm({ defaults: { title: capture, visibility: captureVisibility, departmentIds: captureDepartment ? [captureDepartment] : [] } });
                setCapture('');
              }
              if (e.key === 'Escape') { setCapture(''); e.currentTarget.blur(); }
            }}
            className="h-9 min-w-48 flex-1 bg-transparent px-2 text-sm placeholder:text-muted-foreground focus:outline-hidden" />
          <select aria-label="Visibility of the new idea" className={`${fieldClass} !w-auto`} value={captureVisibility}
            onChange={(e) => setCaptureVisibility(e.target.value as IdeaVisibility)}>
            <option value="PRIVATE">{VISIBILITY.PRIVATE.label}</option>
            {meta.permissions.share && <option value="WORKSPACE">{VISIBILITY.WORKSPACE.label}</option>}
            {meta.permissions.share && writableDepartments.length > 0 && <option value="DEPARTMENTS">{VISIBILITY.DEPARTMENTS.label}</option>}
          </select>
          {captureVisibility === 'DEPARTMENTS' && (
            <select aria-label="Department" className={`${fieldClass} !w-auto`} value={captureDepartment} onChange={(e) => setCaptureDepartment(e.target.value)}>
              <option value="">Choose department</option>
              {writableDepartments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          )}
          <Button type="submit" variant="secondary" loading={capturing} disabled={!capture.trim()}>Save</Button>
          <span className="hidden w-full px-2 text-[11px] text-muted-foreground lg:block">
            I focuses this box · Enter saves · Ctrl or ⌘ + Enter adds details · N new idea · / search
          </span>
        </form>
      )}

      <nav aria-label="Idea spaces" className="flex gap-1 overflow-x-auto overflow-y-hidden border-b border-border [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {SPACES.map(([key, label]) => (
          <button key={key} type="button" aria-current={view.space === key ? 'page' : undefined} onClick={() => change({ space: key })}
            className={cn('-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold',
              view.space === key ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground')}>
            {label}
          </button>
        ))}
      </nav>

      <div className="flex flex-wrap items-center gap-2">
        <select aria-label="Show" className={`${fieldClass} !h-8 !w-auto !text-xs font-semibold`} value={view.scope}
          onChange={(e) => change({ scope: e.target.value as IdeaViewState['scope'] })}>
          {SCOPES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </select>
        <div className="relative min-w-40 flex-1 sm:max-w-xs">
          <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" aria-hidden />
          <input ref={searchRef} aria-label="Search ideas" placeholder="Search ideas" value={search} onChange={(e) => setSearch(e.target.value)}
            className={`${fieldClass} !h-8 !pl-8 !text-xs`} />
        </div>
        <Button size="sm" variant={filterCount ? 'primary' : 'secondary'} aria-expanded={showFilters} onClick={() => setShowFilters((s) => !s)}>
          <SlidersHorizontal className="h-3.5 w-3.5" />Filters{filterCount ? ` (${filterCount})` : ''}
        </Button>
        {view.scope !== 'trending' && effectiveView !== 'calendar' && (
          <select aria-label="Sort" className={`${fieldClass} !h-8 !w-auto !text-xs`} value={view.sort} onChange={(e) => change({ sort: e.target.value })}>
            <option value="">{effectiveView === 'kanban' ? 'Board order' : 'Recent activity'}</option>
            {effectiveView === 'kanban' && <option value="recent">Recent activity</option>}
            <option value="popular">Most popular</option>
            <option value="discussed">Most discussed</option>
            <option value="created">Newest</option>
            <option value="priority">Priority</option>
            <option value="title">Title</option>
          </select>
        )}
        {effectiveView === 'kanban' && (
          <select aria-label="Group by" className={`${fieldClass} !h-8 !w-auto !text-xs`} value={view.groupBy} onChange={(e) => change({ groupBy: e.target.value as GroupBy })}>
            <option value="none">No grouping</option>
            {['department', 'assignee', 'priority', 'category'].map((g) => <option key={g} value={g}>By {g}</option>)}
          </select>
        )}
        <div role="group" aria-label="View" className="ml-auto flex rounded-lg border border-border p-0.5">
          {VIEW_ICONS.map(([key, Icon, label]) => (
            <button key={key} type="button" aria-pressed={view.view === key} title={label} aria-label={`${label} view`}
              onClick={() => change({ view: key, sort: '' })}
              className={cn('rounded-md px-2 py-1', view.view === key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:bg-surface-hover')}>
              <Icon className="h-4 w-4" />
            </button>
          ))}
        </div>
      </div>

      {showFilters && (
        <div className="grid grid-cols-2 gap-2 rounded-xl border border-border bg-card p-3 sm:grid-cols-3 lg:grid-cols-5">
          {filterSelect('departmentId', 'Any department', meta.departments.map((d) => [d.id, d.name]))}
          {filterSelect('creatorId', 'Any creator', people)}
          {filterSelect('assigneeId', 'Any assignee', people)}
          {filterSelect('stageId', 'Any stage', meta.stages.map((s) => [s.id, s.name]))}
          {filterSelect('tag', 'Any tag', meta.tags.map((t) => [t, t]))}
          {filterSelect('priority', 'Any priority', ['URGENT', 'HIGH', 'MEDIUM', 'LOW'].map((p) => [p, titleCase(p)]))}
          {filterSelect('category', 'Any category', meta.categories.map((c) => [c, titleCase(c)]))}
          {filterSelect('minVotes', 'Any votes', [['1', '1+ votes'], ['5', '5+ votes'], ['10', '10+ votes'], ['25', '25+ votes']])}
          {filterSelect('review', 'Any review status', Object.entries(REVIEW_LABELS))}
          {filterSelect('conversion', 'Any conversion status', [
            ['NOT_CONVERTED', 'Not converted'], ['SCHEDULED', 'Scheduled'], ['BLOCKED', CONVERSION_LABELS.BLOCKED],
            ['FAILED', CONVERSION_LABELS.FAILED], ['CONVERTED', 'Converted'],
          ])}
          {filterCount > 0 && <Button size="sm" variant="ghost" onClick={() => change({ filters: {} })}>Clear filters</Button>}
        </div>
      )}

      {selected.size > 0 && (
        <div role="region" aria-label="Bulk actions" className="sticky top-2 z-20 flex flex-wrap items-center gap-2 rounded-xl border border-primary bg-surface p-2 text-xs shadow-popover">
          <span className="px-1 font-semibold">{selected.size} selected</span>
          <select aria-label="Move selected to" className={`${fieldClass} !h-8 !w-auto !text-xs`} value=""
            onChange={(e) => e.target.value && bulk('MOVE', { stageId: e.target.value })}>
            <option value="">Move to…</option>
            {meta.stages.filter((s) => s.kind !== 'CONVERTED').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select aria-label="Set priority of selected" className={`${fieldClass} !h-8 !w-auto !text-xs`} value=""
            onChange={(e) => e.target.value && bulk('PRIORITY', { priority: e.target.value })}>
            <option value="">Priority…</option>
            {['URGENT', 'HIGH', 'MEDIUM', 'LOW'].map((p) => <option key={p} value={p}>{titleCase(p)}</option>)}
          </select>
          <Button size="sm" variant="secondary" onClick={() => bulk(view.scope === 'archived' ? 'RESTORE' : 'ARCHIVE')}>
            {view.scope === 'archived' ? 'Restore' : 'Archive'}
          </Button>
          <Button size="sm" variant="destructive" onClick={() => bulk('DELETE')}>Delete</Button>
          <button type="button" aria-label="Clear selection" onClick={() => setSelected(new Set())} className="ml-auto rounded-lg p-1.5">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {loadError && <p role="alert" className="text-sm text-destructive">{loadError}</p>}
      {view.view === 'kanban' && effectiveView !== 'kanban' && <p className="text-xs text-muted-foreground">This selection is shown as a grid.</p>}

      {loading ? (
        <div role="status" aria-busy="true">
          <span className="sr-only">Loading ideas</span>
          <BoardSkeleton />
        </div>
      ) : empty ? (
        <EmptyStatePanel
          variant="ideas"
          title={debounced || filterCount ? 'No ideas match' : view.scope === 'trending' ? 'Nothing is trending this week' : 'No ideas here yet'}
          description={debounced || filterCount ? 'Change the search or clear the filters.' : view.scope === 'all' ? 'Capture the first idea above.' : 'Switch the selection to see other ideas.'}
        />
      ) : effectiveView === 'kanban' ? (
        <IdeaBoard columns={columns!} groupBy={view.groupBy} collapsed={view.collapsed}
          onToggleCollapse={(id) => change({ collapsed: view.collapsed.includes(id) ? view.collapsed.filter((x) => x !== id) : [...view.collapsed, id] })}
          onOpen={(i) => openIdea(i.id)} onVote={vote} menuFor={menuFor} selected={selected} onSelect={select}
          // A sorted board ignores manual positions, so only the column change is sent
          onMove={(idea, stageId, neighbours) => {
            if (view.sort && idea.stageId === stageId) return setNotice({ text: 'Switch to Board order to reorder cards.', bad: true });
            move(idea, stageId, view.sort ? {} : neighbours);
          }}
          onQuickAdd={meta.permissions.create ? quickAddInColumn : undefined}
          onLoadMore={loadMore} />
      ) : effectiveView === 'list' ? (
        <IdeaList ideas={ideas!} stages={meta.stages} onOpen={(i) => openIdea(i.id)} onVote={vote} menuFor={menuFor} selected={selected} onSelect={select} />
      ) : effectiveView === 'grid' ? (
        <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {ideas!.map((i) => (
            <IdeaCard key={i.id} idea={i} onOpen={(x) => openIdea(x.id)} onVote={vote} menu={menuFor(i)} selected={selected.has(i.id)} onSelect={select} />
          ))}
        </div>
      ) : (
        <IdeaCalendar ideas={ideas!} month={month} onMonth={setMonth} onOpen={(i) => openIdea(i.id)} />
      )}

      {(effectiveView === 'list' || effectiveView === 'grid') && pageInfo.totalPages > 1 && (
        <div className="flex items-center justify-center gap-3 text-xs">
          <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => setPage(page - 1)}>Previous</Button>
          <span>Page {page} of {pageInfo.totalPages} · {pageInfo.total} ideas</span>
          <Button size="sm" variant="secondary" disabled={page >= pageInfo.totalPages} onClick={() => setPage(page + 1)}>Next</Button>
        </div>
      )}

      {openId && (
        <IdeaDrawer workspaceId={workspaceId} ideaId={openId} meta={meta} version={version} onClose={() => openIdea(null)} onChanged={refresh}
          onEdit={(idea) => setForm({ idea })} onPromote={setPromoteId} menuFor={menuFor} onOpenIdea={(id) => openIdea(id)} />
      )}
      {form && (
        <IdeaFormModal open workspaceId={workspaceId} meta={meta} idea={form.idea} defaults={form.defaults} onClose={() => setForm(null)}
          onSaved={(_, warning) => { setNotice(warning ? { text: warning, bad: true } : { text: 'Idea saved.' }); refresh(); }} />
      )}
      {promoteId && (
        <PromoteIdea workspaceId={workspaceId} ideaId={promoteId} onClose={() => { setPromoteId(null); refresh(); }}
          onConverted={(text) => { setNotice({ text }); refresh(); }} />
      )}
      {managingStages && (
        <StageManagerDialog workspaceId={workspaceId} stages={meta.stages} onClose={() => setManagingStages(false)} onChanged={refresh} />
      )}
      {notice && (
        <div role="status" className={cn('fixed bottom-4 left-1/2 z-[80] w-max max-w-[90vw] -translate-x-1/2 rounded-xl border bg-surface px-4 py-2.5 text-sm shadow-popover',
          notice.bad ? 'border-destructive text-destructive' : 'border-border')}>
          {notice.text}
        </div>
      )}
    </div>
  );
}
