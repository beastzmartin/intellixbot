/**
 * Repo unit 14 — pure rules for search, My Work, saved views, dashboard
 * layouts and activity (no I/O except the injected storage; unit-tested).
 */

import type {DeepLinkTarget} from '../../infrastructure/deep-linking';

import type {ActivityItem, LayoutSlot, MyWork, SearchResults, WidgetDef} from './schemas';

// ------------------------------------------------------------ search

export const MIN_QUERY_LENGTH = 2;
export const SEARCH_DEBOUNCE_MS = 300;

export const normalizeQuery = (q: string): string => q.replace(/\s+/g, ' ').trim().slice(0, 100);

/**
 * Input that must never be stored in "recent searches": emails, phone
 * numbers, one-time codes, long opaque tokens (link tokens, ids pasted by
 * accident) and anything that looks like a password-ish secret.
 */
export function isSensitiveQuery(q: string): boolean {
  const s = q.trim();
  return (
    /[^\s@]+@[^\s@]+\.[^\s@]+/.test(s) ||
    /\+?\d[\d\s().-]{6,}\d/.test(s) ||
    /^\d{4,8}$/.test(s) ||
    /^[A-Za-z0-9._~-]{24,}$/.test(s) ||
    /(password|passcode|otp|token|secret)\s*[:=]/i.test(s)
  );
}

export interface KeyValueStore {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem(key: string): Promise<void>;
}

const RECENT_MAX = 8;
/** Under a prefix that sign-out / lock wipes (cacheStore ACCOUNT_DATA_PREFIXES.recentSearch). */
export const recentKey = (accountId: string, workspaceId: string): string => `@atmp/recent_search/v1/${accountId}/${workspaceId}`;

/** Recent queries live on the device, per account and workspace, sensitive ones excluded. */
export class RecentSearches {
  constructor(private readonly store: KeyValueStore) {}

  async list(accountId: string, workspaceId: string): Promise<string[]> {
    try {
      const raw = await this.store.getItem(recentKey(accountId, workspaceId));
      const parsed: unknown = raw != null ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string').slice(0, RECENT_MAX) : [];
    } catch {
      return [];
    }
  }

  async add(accountId: string, workspaceId: string, q: string): Promise<string[]> {
    const query = normalizeQuery(q);
    const current = await this.list(accountId, workspaceId);
    if (query.length < MIN_QUERY_LENGTH || isSensitiveQuery(query)) {
      return current;
    }
    const next = [query, ...current.filter(x => x.toLowerCase() !== query.toLowerCase())].slice(0, RECENT_MAX);
    await this.store.setItem(recentKey(accountId, workspaceId), JSON.stringify(next)).catch(() => undefined);
    return next;
  }

  async clear(accountId: string, workspaceId: string): Promise<void> {
    await this.store.removeItem(recentKey(accountId, workspaceId)).catch(() => undefined);
  }
}

export type SearchStatus = 'idle' | 'loading' | 'ready' | 'error';

/**
 * Debounced, cancellable search for one screen. A new keystroke cancels the
 * pending timer and aborts the request in flight; answers for an older query
 * or an older workspace (epoch) are dropped.
 */
export class SearchRunner<T> {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private ctl: AbortController | null = null;
  private seq = 0;

  constructor(
    private readonly fetcher: (q: string, signal: AbortSignal) => Promise<{ok: true; data: T} | {ok: false; message: string} | null>,
    private readonly onResult: (r: {query: string; status: SearchStatus; data: T | null; message: string | null}) => void,
    private readonly debounceMs = SEARCH_DEBOUNCE_MS,
  ) {}

  update(raw: string): void {
    const query = normalizeQuery(raw);
    this.cancel();
    const seq = ++this.seq;
    if (query.length < MIN_QUERY_LENGTH) {
      this.onResult({query, status: 'idle', data: null, message: null});
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      const ctl = new AbortController();
      this.ctl = ctl;
      this.onResult({query, status: 'loading', data: null, message: null});
      void this.fetcher(query, ctl.signal).then(r => {
        if (seq !== this.seq || ctl.signal.aborted) {
          return;
        }
        if (r == null) {
          return; // scope changed: the screen is being replaced
        }
        this.onResult(r.ok ? {query, status: 'ready', data: r.data, message: null} : {query, status: 'error', data: null, message: r.message});
      });
    }, this.debounceMs);
  }

  cancel(): void {
    if (this.timer != null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    this.ctl?.abort();
    this.ctl = null;
  }

  dispose(): void {
    this.seq++;
    this.cancel();
  }
}

export type SearchGroup = 'tasks' | 'projects' | 'taskLists' | 'ideas' | 'employees' | 'departments' | 'clients' | 'files';
export const SEARCH_GROUP_LABELS: Readonly<Record<SearchGroup, string>> = {
  tasks: 'Tasks',
  projects: 'Projects',
  taskLists: 'Lists',
  ideas: 'Ideas',
  employees: 'People',
  departments: 'Departments',
  clients: 'Clients',
  files: 'Files',
};

export interface SearchRow {
  group: SearchGroup;
  id: string;
  title: string;
  detail: string | null;
  target: DeepLinkTarget | null;
}

/** Flattens grouped results into rows with an in-app destination where one exists. */
export function searchRows(r: SearchResults, workspaceId: string): SearchRow[] {
  const ws = workspaceId;
  return [
    ...r.tasks.map(t => ({group: 'tasks' as const, id: t.id, title: t.title, detail: [t.taskKey, t.status?.name, t.project?.name].filter(Boolean).join(' · ') || null, target: {kind: 'task' as const, workspaceId: ws, taskId: t.id}})),
    ...r.projects.map(p => ({group: 'projects' as const, id: p.id, title: p.name, detail: p.status ?? null, target: {kind: 'project' as const, workspaceId: ws, projectId: p.id}})),
    ...r.taskLists.map(l => ({group: 'taskLists' as const, id: l.id, title: l.name, detail: null, target: l.projectId != null ? {kind: 'project' as const, workspaceId: ws, projectId: l.projectId} : null})),
    ...r.ideas.map(i => ({group: 'ideas' as const, id: i.id, title: i.title, detail: null, target: {kind: 'idea' as const, workspaceId: ws, ideaId: i.id}})),
    ...r.employees.map(e => ({group: 'employees' as const, id: e.id, title: e.fullName ?? 'Person', detail: e.designation ?? null, target: null})),
    ...r.departments.map(d => ({group: 'departments' as const, id: d.id, title: d.name, detail: null, target: null})),
    ...r.clients.map(c => ({group: 'clients' as const, id: c.id, title: c.name ?? c.companyName ?? 'Client', detail: c.companyName ?? null, target: null})),
    ...r.files.map(f => ({
      group: 'files' as const,
      id: f.id,
      title: f.originalFileName,
      detail: f.taskId != null ? 'Task file' : f.projectId != null ? 'Project file' : null,
      target: f.taskId != null ? {kind: 'task' as const, workspaceId: ws, taskId: f.taskId, tab: 'files' as const} : f.projectId != null ? {kind: 'project' as const, workspaceId: ws, projectId: f.projectId, tab: 'files' as const} : null,
    })),
  ];
}

// ------------------------------------------------------------ My Work

export interface MyWorkGroup {
  workspaceId: string;
  workspaceName: string;
  isActive: boolean;
  items: MyWork['items'];
}

/** Rows grouped by workspace; the active workspace first, then by name. */
export function groupMyWork(work: MyWork, activeWorkspaceId: string): MyWorkGroup[] {
  const names = new Map(work.workspaces.map(w => [w.id, w.name]));
  const groups = new Map<string, MyWorkGroup>();
  for (const item of work.items) {
    const id = item.workspace?.id ?? 'unknown';
    const g = groups.get(id) ?? {workspaceId: id, workspaceName: item.workspace?.name ?? names.get(id) ?? 'Workspace', isActive: id === activeWorkspaceId, items: []};
    groups.set(id, {...g, items: [...g.items, item]});
  }
  return [...groups.values()].sort((a, b) => (a.isActive !== b.isActive ? (a.isActive ? -1 : 1) : a.workspaceName.localeCompare(b.workspaceName)));
}

/** Picks the soonest open dated item across workspaces for My Work top focus. */
export function pickNextDatedItem(items: MyWork['items']): MyWork['items'][number] | null {
  let best: MyWork['items'][number] | null = null;
  let bestTs = Number.POSITIVE_INFINITY;
  for (const item of items) {
    const cat = item.status?.category;
    if (cat === 'DONE' || cat === 'CANCELLED' || item.dueDate == null) {
      continue;
    }
    const ts = Date.parse(item.dueDate);
    if (!Number.isFinite(ts)) {
      continue;
    }
    if (ts < bestTs) {
      best = item;
      bestTs = ts;
    }
  }
  return best;
}

// ------------------------------------------------------------ ordering (views, workspaces, layout)

export function moveItem<T>(list: ReadonlyArray<T>, index: number, direction: -1 | 1): T[] {
  const to = index + direction;
  if (index < 0 || index >= list.length || to < 0 || to >= list.length) {
    return [...list];
  }
  const next = [...list];
  const [item] = next.splice(index, 1);
  if (item !== undefined) {
    next.splice(to, 0, item);
  }
  return next;
}

// ------------------------------------------------------------ dashboard layout

/** Widget ids this app can draw (dashboard-widget-registry.constant.ts). Others show a safe placeholder. */
export const RENDERABLE_WIDGETS: ReadonlySet<string> = new Set([
  'workspace_kpis',
  'smart_action_center',
  'task_completion_trend',
  'status_distribution',
  'project_health_list',
  'team_workload_table',
  'approval_review_queue',
  'recent_activity',
  'upcoming_deadlines',
  'priority_breakdown',
]);

export const isRenderableWidget = (widgetId: string): boolean => RENDERABLE_WIDGETS.has(widgetId);

export function removeSlot(slots: ReadonlyArray<LayoutSlot>, instanceId: string): LayoutSlot[] {
  return slots.filter(s => s.instanceId !== instanceId);
}

/** Adds a widget from the catalog with a unique instance id; refuses duplicates when the widget allows one. */
export function addSlot(slots: ReadonlyArray<LayoutSlot>, def: WidgetDef): LayoutSlot[] | null {
  const existing = slots.filter(s => s.widgetId === def.id);
  if (existing.length > 0 && def.allowMultiple !== true) {
    return null;
  }
  let n = existing.length + 1;
  let instanceId = `${def.id}__m${n}`;
  while (slots.some(s => s.instanceId === instanceId)) {
    n += 1;
    instanceId = `${def.id}__m${n}`;
  }
  const colSpan = [4, 6, 8, 12].includes(def.defaultColSpan) ? def.defaultColSpan : 12;
  return [...slots, {instanceId, widgetId: def.id, title: def.title, colSpan, size: null, rowOrder: slots.length}];
}

export function sameLayout(a: ReadonlyArray<LayoutSlot>, b: ReadonlyArray<LayoutSlot>): boolean {
  return a.length === b.length && a.every((s, i) => s.instanceId === b[i]?.instanceId && s.colSpan === b[i]?.colSpan);
}

// ------------------------------------------------------------ activity

export function activityTarget(a: Pick<ActivityItem, 'entityType' | 'entityId'>, workspaceId: string): DeepLinkTarget | null {
  if (a.entityId == null) {
    return null;
  }
  switch (a.entityType) {
    case 'task':
      return {kind: 'task', workspaceId, taskId: a.entityId};
    case 'project':
      return {kind: 'project', workspaceId, projectId: a.entityId};
    default:
      return null;
  }
}

/** activity-query.dto.ts ActivityDatePreset values (lower-case on the wire). */
export const DATE_PRESETS: ReadonlyArray<{value: string; label: string}> = [
  {value: 'today', label: 'Today'},
  {value: 'yesterday', label: 'Yesterday'},
  {value: 'last7days', label: '7 days'},
  {value: 'last30days', label: '30 days'},
];
