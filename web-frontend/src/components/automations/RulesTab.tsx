'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronDown, MoreHorizontal, Search, Zap } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { Dialog } from '@/components/ui/Dialog';
import { EmptyStatePanel } from '@/components/ui/EmptyIllustration';
import { Rule, RuleStats, automationsApi } from '@/lib/api/automations.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';
import { ConfirmDialog, Select, StatusPill, errorMessage, inputClass, relativeTime } from './shared';

const MODULES = ['Tasks', 'Ideas', 'Approvals', 'Schedule'];
type Pending = { kind: 'archive' | 'delete' | 'pause'; rule: Rule } | null;

export function RulesTab({ onHistory, onExamples }: { onHistory: (ruleId: string) => void; onExamples: () => void }) {
  const { activeWorkspaceId: ws, hasPermission } = useWorkspace();
  const router = useRouter();
  const [rules, setRules] = useState<Rule[] | null>(null);
  const [stats, setStats] = useState<RuleStats | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [module, setModule] = useState('');
  const [sort, setSort] = useState('updated');
  const [pending, setPending] = useState<Pending>(null);
  const [renaming, setRenaming] = useState<Rule | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [showMore, setShowMore] = useState(false);

  const load = useCallback(async () => {
    if (!ws) return;
    try {
      const res = await automationsApi.list(ws, { search: search || undefined, status: status || undefined, module: module || undefined, sort });
      setRules(res.rules);
      setStats(res.stats);
      setError(null);
    } catch (e) {
      setError(errorMessage(e, 'Could not load the rules.'));
      setRules([]);
    }
  }, [ws, search, status, module, sort]);

  useEffect(() => {
    const t = setTimeout(() => void load(), search ? 250 : 0);
    return () => clearTimeout(t);
  }, [load, search]);

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      setNotice(done);
      setPending(null);
      setRenaming(null);
      await load();
    } catch (e) {
      setNotice(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const can = {
    edit: hasPermission('automation.edit'),
    create: hasPermission('automation.create'),
    activate: hasPermission('automation.activate'),
    del: hasPermission('automation.delete'),
    test: hasPermission('automation.test'),
    history: hasPermission('automation.history'),
  };

  if (!ws) return null;
  return (
    <div className="space-y-5">
      {stats && (
        <section aria-label="Overview" className="rounded-xl border border-border bg-surface">
          <dl className="grid grid-cols-2 divide-border sm:grid-cols-3 lg:grid-cols-6 lg:divide-x">
            {[
              ['Rules', stats.total],
              ['On', stats.active],
              ['Off', stats.paused],
              ['Runs', stats.runs],
              ['Succeeded', stats.succeeded],
              ['Failed', stats.failed],
            ].map(([label, value]) => (
              <div key={label as string} className="px-4 py-3">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className={cn('mt-0.5 font-mono text-lg tabular-nums text-foreground', label === 'Failed' && Number(value) > 0 && 'text-destructive')}>{value}</dd>
              </div>
            ))}
          </dl>
          <button type="button" onClick={() => setShowMore((v) => !v)} aria-expanded={showMore} className="flex w-full items-center gap-1 border-t border-border-subtle px-4 py-2 text-xs text-muted-foreground hover:text-foreground">
            <ChevronDown className={cn('h-3.5 w-3.5 transition-transform', showMore && 'rotate-180')} aria-hidden />
            More figures
          </button>
          {showMore && (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-2 px-4 pb-3 text-xs sm:grid-cols-4">
              {[
                ['Drafts', stats.draft],
                ['Need attention', stats.error],
                ['Skipped runs', stats.skipped],
                ['In progress', stats.inProgress],
              ].map(([l, v]) => (
                <div key={l as string} className="flex justify-between gap-2">
                  <dt className="text-muted-foreground">{l}</dt>
                  <dd className="font-mono tabular-nums text-foreground">{v}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search rules" aria-label="Search rules" className={cn(inputClass, 'pl-9')} />
        </div>
        <Select ariaLabel="Module" value={module} onChange={setModule} placeholder="All modules" options={MODULES.map((m) => ({ value: m, label: m }))} className="w-auto" />
        <Select ariaLabel="Status" value={status} onChange={setStatus} placeholder="All statuses" options={[{ value: 'ACTIVE', label: 'On' }, { value: 'PAUSED', label: 'Off' }, { value: 'DRAFT', label: 'Draft' }, { value: 'ERROR', label: 'Needs attention' }, { value: 'ARCHIVED', label: 'Archived' }]} className="w-auto" />
        <Select ariaLabel="Sort" value={sort} onChange={setSort} options={[{ value: 'updated', label: 'Recently changed' }, { value: 'name', label: 'Name' }, { value: 'lastRun', label: 'Last run' }, { value: 'runs', label: 'Most runs' }]} className="w-auto" />
      </div>

      {notice && (
        <p role="status" className="rounded-lg border border-border bg-surface px-3 py-2 text-[13px] text-foreground">
          {notice}
          <button type="button" className="ml-3 text-xs text-muted-foreground hover:text-foreground" onClick={() => setNotice(null)}>Dismiss</button>
        </p>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}

      {rules === null ? (
        <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20 rounded-xl" />)}</div>
      ) : !rules.length ? (
        <EmptyStatePanel
          variant="automations"
          title={search || status || module ? 'No rules match' : 'No rules yet'}
          description={search || status || module ? 'Change the filters to see more.' : 'Start from an example or build a rule from scratch.'}
          action={!search && !status && !module ? (
            <div className="flex gap-2">
              <Button variant="outline" onClick={onExamples}>See examples</Button>
              {can.create && <Link href="/automations/new"><Button>New rule</Button></Link>}
            </div>
          ) : undefined}
        />
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-surface">
          {rules.map((r) => (
            <li key={r.id} className="flex items-start gap-4 px-4 py-3.5">
              <Zap className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <Link href={`/automations/${r.id}`} className="truncate text-[13px] font-medium text-foreground hover:underline">{r.name}</Link>
                  <StatusPill status={r.status} />
                </div>
                <p className="mt-0.5 line-clamp-2 text-[13px] text-muted-foreground">{r.summary}</p>
                {r.errorReason && <p className="mt-0.5 text-xs text-destructive">{r.errorReason}</p>}
                <p className="mt-1 text-xs text-muted-foreground">
                  {[r.triggerLabel || 'No trigger', r.actionLabels.length ? r.actionLabels.join(', ') : 'No actions'].join(' → ')}
                  <span className="mx-1.5">·</span>
                  <span className="font-mono tabular-nums">{r.totalRuns}</span> {r.totalRuns === 1 ? 'run' : 'runs'}
                  <span className="mx-1.5">·</span>
                  last {relativeTime(r.lastRunAt).toLowerCase()}
                  <span className="mx-1.5">·</span>
                  by {r.createdByName}, changed {relativeTime(r.updatedAt).toLowerCase()}
                </p>
              </div>
              <RowMenu
                label={`Actions for ${r.name}`}
                items={[
                  can.edit && { label: 'Edit', onClick: () => router.push(`/automations/${r.id}`) },
                  can.edit && { label: 'Rename', onClick: () => setRenaming(r) },
                  can.create && { label: 'Duplicate', onClick: () => act(() => automationsApi.duplicate(ws, r.id), `Made a copy of “${r.name}”.`) },
                  can.test && { label: 'Test', onClick: () => router.push(`/automations/${r.id}?test=1`) },
                  can.activate && r.status === 'ACTIVE' && { label: 'Turn off', onClick: () => setPending({ kind: 'pause', rule: r }) },
                  can.activate && (r.status === 'PAUSED' || r.status === 'ERROR') && r.publishedVersion && { label: 'Turn on', onClick: () => act(() => automationsApi.activate(ws, r.id), `“${r.name}” is on.`) },
                  can.activate && r.status === 'ARCHIVED' && can.del && { label: 'Restore', onClick: () => act(() => automationsApi.restore(ws, r.id), `Restored “${r.name}”.`) },
                  can.history && { label: 'Run history', onClick: () => onHistory(r.id) },
                  can.del && r.status !== 'ARCHIVED' && { label: 'Archive', onClick: () => setPending({ kind: 'archive', rule: r }), destructive: true },
                  can.del && r.totalRuns === 0 && { label: 'Delete', onClick: () => setPending({ kind: 'delete', rule: r }), destructive: true },
                ]}
              />
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        open={pending?.kind === 'pause'}
        title="Turn off this rule?"
        body="Runs waiting to start are cancelled. Actions that already happened stay as they are."
        confirmLabel="Turn off"
        busy={busy}
        onClose={() => setPending(null)}
        onConfirm={() => pending && act(() => automationsApi.pause(ws, pending.rule.id), `“${pending.rule.name}” is off.`)}
      />
      <ConfirmDialog
        open={pending?.kind === 'archive'}
        title="Archive this rule?"
        body="It stops running and leaves the list. Its run history stays, and you can restore it later."
        confirmLabel="Archive"
        destructive
        busy={busy}
        onClose={() => setPending(null)}
        onConfirm={() => pending && act(() => automationsApi.archive(ws, pending.rule.id), `Archived “${pending.rule.name}”.`)}
      />
      <ConfirmDialog
        open={pending?.kind === 'delete'}
        title="Delete this rule?"
        body="It has never run, so nothing else is lost. This cannot be undone."
        confirmLabel="Delete"
        destructive
        busy={busy}
        onClose={() => setPending(null)}
        onConfirm={() => pending && act(() => automationsApi.remove(ws, pending.rule.id), `Deleted “${pending.rule.name}”.`)}
      />
      <RenameDialog rule={renaming} busy={busy} onClose={() => setRenaming(null)} onSave={(name) => renaming && act(() => automationsApi.update(ws, renaming.id, { name, expectedRevision: renaming.draftRevision }), 'Renamed.')} />
    </div>
  );
}

function RenameDialog({ rule, busy, onClose, onSave }: { rule: Rule | null; busy: boolean; onClose: () => void; onSave: (name: string) => void }) {
  const [name, setName] = useState('');
  useEffect(() => setName(rule?.name || ''), [rule]);
  return (
    <Dialog open={Boolean(rule)} onClose={onClose} title="Rename rule">
      <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) onSave(name.trim()); }} className="space-y-4 px-5 py-4">
        <input autoFocus value={name} onChange={(e) => setName(e.target.value)} maxLength={120} aria-label="Rule name" className={inputClass} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy} disabled={!name.trim()}>Save</Button>
        </div>
      </form>
    </Dialog>
  );
}

type MenuEntry = { label: string; onClick: () => void; destructive?: boolean } | false | null | undefined | 0 | '';
function RowMenu({ label, items }: { label: string; items: MenuEntry[] }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const list = useMemo(() => items.filter(Boolean) as Array<{ label: string; onClick: () => void; destructive?: boolean }>, [items]);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);
  if (!list.length) return null;
  return (
    <div ref={ref} className="relative shrink-0">
      <Button variant="ghost" size="icon" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <MoreHorizontal className="h-4 w-4" aria-hidden />
      </Button>
      {open && (
        <div role="menu" className="absolute right-0 z-20 mt-1 w-44 rounded-lg border border-border bg-surface-elevated p-1 shadow-popover">
          {list.map((i) => (
            <button
              key={i.label}
              type="button"
              role="menuitem"
              onClick={() => { setOpen(false); i.onClick(); }}
              className={cn('block w-full rounded-md px-2.5 py-1.5 text-left text-[13px] hover:bg-surface-hover', i.destructive ? 'text-destructive' : 'text-foreground')}
            >
              {i.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
