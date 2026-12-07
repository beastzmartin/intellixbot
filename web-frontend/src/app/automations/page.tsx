'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, Copy, MoreHorizontal, Pause, Play, Plus, Search, Archive, Trash2, Pencil } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge, type BadgeProps } from '@/components/ui/Badge';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { RunsChart } from '@/components/automations/RunsChart';
import { ModuleCoverage } from '@/components/automations/ModuleCoverage';
import { RunDetail } from '@/components/automations/RunDetail';
import { automationStudioApi, type CatalogPage, type Dashboard, type ExecutionRow } from '@/lib/api/automation-studio.api';
import { ApiError } from '@/lib/api/errors';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

const WINDOWS = [1, 7, 30, 90] as const;
const STATUS_TONE: Record<string, BadgeProps['variant']> = {
  ACTIVE: 'success',
  PAUSED: 'warning',
  DRAFT: 'secondary',
  DISABLED: 'secondary',
  ARCHIVED: 'outline',
};
const OUTCOME_TONE: Record<string, BadgeProps['variant']> = {
  SUCCEEDED: 'success',
  FAILED: 'destructive',
  PENDING: 'warning',
  OTHER: 'secondary',
};
const SELECT =
  'h-8 rounded-lg border border-input-border bg-input px-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring';
const label = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');
const when = (iso: string | null | undefined) =>
  iso ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso)) : '—';

export default function AutomationsPage() {
  const router = useRouter();
  const { activeWorkspaceId, workspaceEpoch, hasPermission } = useWorkspace();
  const canManage = hasPermission('automation.manage');

  const [days, setDays] = useState<number>(7);
  const [dash, setDash] = useState<Dashboard | null>(null);
  const [page, setPage] = useState<CatalogPage | null>(null);
  const [recent, setRecent] = useState<ExecutionRow[]>([]);
  const [openRun, setOpenRun] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [menu, setMenu] = useState<string | null>(null);

  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('');
  const [moduleKey, setModuleKey] = useState('');
  const [ownerId, setOwnerId] = useState('');
  const [pageNo, setPageNo] = useState(1);
  const pageSize = 20;
  const loadSeq = useRef(0);

  useEffect(() => {
    const t = setTimeout(() => {
      setQuery(search);
      setPageNo(1);
    }, 250);
    return () => clearTimeout(t);
  }, [search]);

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    setError(null);
    try {
      const [d, p, r] = await Promise.all([
        automationStudioApi.dashboard(activeWorkspaceId, days),
        automationStudioApi.catalog(activeWorkspaceId, { search: query, status, module: moduleKey, ownerId, page: pageNo, pageSize }),
        automationStudioApi.executions(activeWorkspaceId, { days, pageSize: 8 }),
      ]);
      if (seq !== loadSeq.current) return;
      setDash(d);
      setPage(p);
      setRecent(r.items);
    } catch (err) {
      if (seq !== loadSeq.current) return;
      if (err instanceof ApiError && err.status === 0) return;
      setError(err instanceof Error ? err.message : 'Automations could not be loaded');
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [activeWorkspaceId, days, query, status, moduleKey, ownerId, pageNo]);

  useEffect(() => {
    void load();
  }, [load, workspaceEpoch]);

  // A workspace switch starts from a clean slate
  useEffect(() => {
    setPageNo(1);
    setStatus('');
    setModuleKey('');
    setOwnerId('');
    setSearch('');
    setNotice(null);
    setDash(null);
    setPage(null);
  }, [activeWorkspaceId]);

  const filtered = Boolean(query || status || moduleKey || ownerId);
  const firstUse = !loading && !error && page && page.total === 0 && !filtered;

  const act = async (id: string, fn: () => Promise<unknown>, done: string) => {
    setBusy(id);
    setMenu(null);
    setNotice(null);
    try {
      await fn();
      setNotice(done);
      await load();
    } catch (err) {
      setNotice(err instanceof Error ? err.message : 'That did not work');
    } finally {
      setBusy(null);
    }
  };

  const rate = useMemo(() => {
    if (!dash) return null;
    return dash.successRate === null ? '—' : `${dash.successRate.toFixed(1)}%`;
  }, [dash]);

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-border pb-4 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-xl font-medium tracking-tight text-foreground">Automations</h1>
          <p className="mt-1 text-sm text-muted-foreground">Rules that move tasks forward when something happens</p>
        </div>
        <div className="flex items-center gap-2">
          <div role="group" aria-label="Time window" className="flex rounded-lg border border-border bg-surface p-0.5">
            {WINDOWS.map((w) => (
              <button
                key={w}
                type="button"
                onClick={() => setDays(w)}
                aria-pressed={days === w}
                className={cn(
                  'h-7 rounded-md px-2.5 text-xs tabular-nums transition-colors',
                  days === w ? 'bg-surface-active text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {w === 1 ? '24 h' : `${w} days`}
              </button>
            ))}
          </div>
          <nav aria-label="Automation tools" className="flex items-center gap-1">
            {[
              ['/automations/templates', 'Templates'],
              ['/automations/history', 'History'],
              ['/automations/settings', 'Settings'],
            ].map(([href, text]) => (
              <Link key={href} href={href} className="inline-flex h-8 items-center rounded-lg px-2.5 text-xs text-muted-foreground hover:bg-muted hover:text-foreground">
                {text}
              </Link>
            ))}
          </nav>
          {canManage && (
            <Button size="sm" onClick={() => router.push('/automations/new')}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              New automation
            </Button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <span className="flex items-center gap-2">
            <AlertCircle className="h-4 w-4" aria-hidden="true" />
            {error}
          </span>
          <Button variant="outline" size="sm" onClick={() => void load()}>
            Try again
          </Button>
        </div>
      )}
      {notice && (
        <div role="status" className="rounded-xl border border-border bg-surface px-4 py-2.5 text-sm text-foreground">
          {notice}
        </div>
      )}

      {firstUse ? (
        <EmptyStatePanel
          variant="automations"
          title="No automations yet"
          description="An automation watches for something in your tasks, checks your conditions and then acts: moves a status, assigns someone, posts a comment or notifies people."
          action={
            canManage ? (
              <Button size="sm" onClick={() => router.push('/automations/new')}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Create your first automation
              </Button>
            ) : undefined
          }
        />
      ) : (
        <>
          <section aria-label="Totals" className="grid grid-cols-2 gap-3 md:grid-cols-5">
            {loading && !dash
              ? Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-[84px] rounded-xl" />)
              : dash && (
                  <>
                    <Stat name="Active rules" value={`${dash.rules.active}`} note={`of ${dash.rules.total}`} />
                    <Stat name="Runs" value={`${dash.executions.executions}`} note={windowNote(dash.window.days)} />
                    <Stat name="Success rate" value={rate ?? '—'} note={dash.successRateDenominator ? `of ${dash.successRateDenominator} finished` : 'no finished runs'} strong />
                    <Stat name="Failed" value={`${dash.executions.failed}`} note={windowNote(dash.window.days)} tone={dash.executions.failed ? 'bad' : undefined} />
                    <Stat name="In progress" value={`${dash.executions.pending}`} note="running, waiting or paused" />
                  </>
                )}
          </section>

          <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <div className="rounded-xl border border-border bg-surface p-5 lg:col-span-2">
              <div className="flex items-baseline justify-between">
                <h2 className="text-sm font-medium text-foreground">Runs per day</h2>
                <span className="text-xs text-muted-foreground">{dash ? dash.window.timezone : ''}</span>
              </div>
              <div className="mt-4">{dash ? <RunsChart series={dash.series} /> : <Skeleton className="h-40 rounded-lg" />}</div>
            </div>
            <div className="rounded-xl border border-border bg-surface p-5">
              <h2 className="text-sm font-medium text-foreground">Latest runs</h2>
              <ul className="mt-3 divide-y divide-border">
                {recent.length === 0 && <li className="py-6 text-center text-xs text-muted-foreground">No runs in this window</li>}
                {recent.map((r) => (
                  <li key={`${r.engine}-${r.id}`} className="flex items-center justify-between gap-3 py-2">
                    <div className="min-w-0">
                      {r.engine === 'STUDIO_V1' ? (
                        <button type="button" className="truncate text-left text-[13px] text-foreground underline-offset-2 hover:underline" onClick={() => setOpenRun(r.id)}>
                          {r.ruleName || 'Automation'}
                        </button>
                      ) : (
                        <p className="truncate text-[13px] text-foreground">{r.ruleName || 'Automation'}</p>
                      )}
                      <p className="font-mono text-[11px] text-muted-foreground tabular-nums">{when(r.startedAt)}</p>
                    </div>
                    <Badge variant={OUTCOME_TONE[r.outcome]}>{label(r.status)}</Badge>
                  </li>
                ))}
              </ul>
            </div>
          </section>

          <section aria-label="Rules" className="rounded-xl border border-border bg-surface">
            <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
              <div className="relative min-w-[200px] flex-1">
                <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" aria-hidden="true" />
                <input
                  aria-label="Search rules"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search"
                  className="h-8 w-full rounded-lg border border-input-border bg-input pl-8 pr-2.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring"
                />
              </div>
              <select aria-label="Status" className={SELECT} value={status} onChange={(e) => { setStatus(e.target.value); setPageNo(1); }}>
                <option value="">Any status</option>
                {['ACTIVE', 'PAUSED', 'DRAFT', 'ARCHIVED'].map((s) => (
                  <option key={s} value={s}>{label(s)}</option>
                ))}
              </select>
              <select aria-label="Module" className={SELECT} value={moduleKey} onChange={(e) => { setModuleKey(e.target.value); setPageNo(1); }}>
                <option value="">Any module</option>
                {(page?.modules || []).map((m) => (
                  <option key={m} value={m}>{label(m)}</option>
                ))}
              </select>
              <select aria-label="Owner" className={SELECT} value={ownerId} onChange={(e) => { setOwnerId(e.target.value); setPageNo(1); }}>
                <option value="">Any owner</option>
                {(page?.owners || []).map((o) => (
                  <option key={o.id} value={o.id}>{o.displayName || 'Member'}</option>
                ))}
              </select>
            </div>

            {loading && !page ? (
              <div className="space-y-2 p-3">
                {Array.from({ length: 4 }).map((_, i) => <Skeleton key={i} className="h-12 rounded-lg" />)}
              </div>
            ) : page && page.items.length === 0 ? (
              <div className="px-6 py-10 text-center">
                <p className="text-sm text-foreground">No rules match these filters</p>
                <Button variant="ghost" size="sm" className="mt-2" onClick={() => { setSearch(''); setStatus(''); setModuleKey(''); setOwnerId(''); }}>
                  Clear filters
                </Button>
              </div>
            ) : (
              <table className="w-full text-left text-[13px]">
                <thead>
                  <tr className="border-b border-border text-xs text-muted-foreground">
                    <th className="px-4 py-2 font-normal">Rule</th>
                    <th className="hidden px-4 py-2 font-normal md:table-cell">When</th>
                    <th className="px-4 py-2 font-normal">Status</th>
                    <th className="hidden px-4 py-2 font-normal lg:table-cell">Last run</th>
                    <th className="w-10 px-2 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {page?.items.map((r) => (
                    <tr key={r.id} className="border-b border-border last:border-0 hover:bg-surface-hover">
                      <td className="px-4 py-2.5">
                        <Link href={`/automations/${r.id}`} className="font-medium text-foreground hover:underline">
                          {r.name}
                        </Link>
                        <div className="mt-0.5 flex items-center gap-2 text-xs text-muted-foreground">
                          <span className="font-mono tabular-nums" title="Published version">{r.activeVersion > 0 ? `v${r.activeVersion}` : 'unpublished'}</span>
                          {r.hasUnpublishedDraft && r.activeVersion > 0 && <span>· draft changes</span>}
                          <span>· {r.steps} {r.steps === 1 ? 'step' : 'steps'}</span>
                          {r.engine === 'LEGACY' && <span>· classic</span>}
                        </div>
                      </td>
                      <td className="hidden px-4 py-2.5 text-muted-foreground md:table-cell">{r.trigger?.title ?? '—'}</td>
                      <td className="px-4 py-2.5">
                        <Badge variant={STATUS_TONE[r.status]}>{label(r.status)}</Badge>
                      </td>
                      <td className="hidden px-4 py-2.5 lg:table-cell">
                        {r.lastRun ? (
                          <span className="text-xs text-muted-foreground">
                            {label(r.lastRun.status)} · <span className="font-mono tabular-nums">{when(r.lastRun.at)}</span>
                          </span>
                        ) : (
                          <span className="text-xs text-muted-foreground">Never</span>
                        )}
                      </td>
                      <td className="relative px-2 py-2.5 text-right">
                        {canManage && (
                          <>
                            <Button variant="ghost" size="icon" aria-label={`Actions for ${r.name}`} aria-expanded={menu === r.id} loading={busy === r.id} onClick={() => setMenu(menu === r.id ? null : r.id)}>
                              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                            </Button>
                            {menu === r.id && (
                              <div role="menu" className="absolute right-2 top-11 z-20 w-44 rounded-xl border border-border bg-surface p-1 text-left shadow-sm">
                                <MenuItem icon={Pencil} onClick={() => router.push(`/automations/${r.id}`)}>Edit</MenuItem>
                                {r.status === 'ACTIVE' ? (
                                  <MenuItem icon={Pause} onClick={() => act(r.id, () => automationStudioApi.setStatus(r.id, 'PAUSED', r.status), `${r.name} paused`)}>Pause</MenuItem>
                                ) : r.status !== 'ARCHIVED' && r.activeVersion > 0 ? (
                                  <MenuItem icon={Play} onClick={() => act(r.id, () => automationStudioApi.setStatus(r.id, 'ACTIVE', r.status), `${r.name} is active`)}>Activate</MenuItem>
                                ) : null}
                                <MenuItem icon={Copy} onClick={() => act(r.id, async () => { const c = await automationStudioApi.duplicate(r.id); router.push(`/automations/${c.id}`); }, 'Copied to a new draft')}>Duplicate</MenuItem>
                                {r.status !== 'ARCHIVED' && (
                                  <MenuItem icon={Archive} onClick={() => act(r.id, () => automationStudioApi.setStatus(r.id, 'ARCHIVED', r.status), `${r.name} archived`)}>Archive</MenuItem>
                                )}
                                {r.activeVersion === 0 && !r.lastRun && (
                                  <MenuItem icon={Trash2} danger onClick={() => { if (window.confirm(`Delete ${r.name}? It has never run.`)) void act(r.id, () => automationStudioApi.remove(r.id), `${r.name} deleted`); }}>Delete</MenuItem>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {page && page.total > page.pageSize && (
              <div className="flex items-center justify-between border-t border-border px-4 py-2 text-xs text-muted-foreground">
                <span className="tabular-nums">
                  {(page.page - 1) * page.pageSize + 1}–{Math.min(page.total, page.page * page.pageSize)} of {page.total}
                </span>
                <div className="flex gap-1">
                  <Button variant="ghost" size="sm" disabled={page.page <= 1} onClick={() => setPageNo(page.page - 1)}>Previous</Button>
                  <Button variant="ghost" size="sm" disabled={page.page * page.pageSize >= page.total} onClick={() => setPageNo(page.page + 1)}>Next</Button>
                </div>
              </div>
            )}
          </section>
          {activeWorkspaceId && <ModuleCoverage workspaceId={activeWorkspaceId} />}
          <RunDetail runId={openRun} onClose={() => setOpenRun(null)} />
        </>
      )}
    </div>
  );
}

function windowNote(days: number) {
  return days === 1 ? 'last 24 h' : `last ${days} days`;
}

function Stat({ name, value, note, strong, tone }: { name: string; value: string; note: string; strong?: boolean; tone?: 'bad' }) {
  return (
    <div className="rounded-xl border border-border bg-surface px-4 py-3">
      <p className="text-xs text-muted-foreground">{name}</p>
      <p className={cn('mt-1 text-2xl tabular-nums', strong ? 'font-medium text-primary-ink' : 'text-foreground', tone === 'bad' && 'text-destructive')}>{value}</p>
      <p className="mt-0.5 text-[11px] text-muted-foreground">{note}</p>
    </div>
  );
}

function MenuItem({ icon: Icon, children, onClick, danger }: { icon: typeof Pencil; children: React.ReactNode; onClick: () => void; danger?: boolean }) {
  return (
    <button
      type="button"
      role="menuitem"
      onClick={onClick}
      className={cn('flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-[13px] transition-colors hover:bg-surface-hover', danger ? 'text-destructive' : 'text-foreground')}
    >
      <Icon className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
      {children}
    </button>
  );
}
