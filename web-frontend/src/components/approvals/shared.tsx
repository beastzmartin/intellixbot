'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Search, X } from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import type { LevelView, Person } from '@/lib/api/approvals.api';
import { deadline, MODE_TEXT, STATUS_TEXT, Tone, toneOf } from '@/lib/approvals/helpers';
import { cn } from '@/lib/utils';

export const field =
  'h-9 w-full rounded-xl border border-border bg-input px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/40 disabled:opacity-50';
export const area =
  'w-full rounded-xl border border-border bg-input px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/40 disabled:opacity-50';
export const iconButton =
  'inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40';

const TONE: Record<Tone, string> = {
  neutral: 'border-border bg-muted text-muted-foreground',
  info: 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  good: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  warn: 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  bad: 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300',
};
export function Status({ value, className }: { value: string; className?: string }) {
  return <span className={cn('inline-flex shrink-0 rounded-md border px-1.5 py-0.5 text-[11px] font-medium', TONE[toneOf(value)], className)}>{STATUS_TEXT[value] || value}</span>;
}

export function Deadline({ at, done }: { at: string | null | undefined; done?: boolean }) {
  const d = done ? null : deadline(at);
  if (!at) return null;
  const full = new Date(at).toLocaleString();
  if (!d) return <span className="text-xs text-muted-foreground" title={full}>{new Date(at).toLocaleDateString()}</span>;
  return <span title={full} className={cn('text-xs', d.late ? 'font-medium text-rose-600 dark:text-rose-400' : d.soon ? 'text-amber-700 dark:text-amber-300' : 'text-muted-foreground')}>{d.text}</span>;
}

export function People({ list, empty = 'Nobody' }: { list: Person[]; empty?: string }) {
  if (!list.length) return <span className="text-sm text-muted-foreground">{empty}</span>;
  return (
    <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
      {list.slice(0, 6).map((p) => (
        <span key={p.id} className="inline-flex min-w-0 items-center gap-1.5 text-sm">
          <Avatar name={p.displayName || 'Member'} src={p.avatarUrl || undefined} size="sm" />
          <span className="truncate">{p.displayName || 'Member'}</span>
        </span>
      ))}
      {list.length > 6 && <span className="text-xs text-muted-foreground">and {list.length - 6} more</span>}
    </span>
  );
}

export function Note({ text, bad, onClose }: { text: string; bad?: boolean; onClose?: () => void }) {
  return (
    <div role={bad ? 'alert' : 'status'} className={cn('flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm', bad ? TONE.bad : 'border-border bg-surface text-foreground')}>
      <span className="min-w-0 break-words">{text}</span>
      {onClose && (
        <button type="button" aria-label="Close message" onClick={onClose} className="shrink-0 opacity-70 hover:opacity-100">
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

export function Label({ text, hint, children, htmlFor }: { text: string; hint?: string; children: React.ReactNode; htmlFor?: string }) {
  return (
    <div className="min-w-0 space-y-1.5">
      <label htmlFor={htmlFor} className="block text-xs font-medium text-foreground">{text}</label>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Toggle({ checked, onChange, label, hint, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; disabled?: boolean }) {
  return (
    <label className={cn('flex cursor-pointer items-start gap-3 py-1.5', disabled && 'cursor-not-allowed opacity-60')}>
      <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span className="min-w-0">
        <span className="block text-sm text-foreground">{label}</span>
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
    </label>
  );
}

export interface Choice { id: string; name: string; note?: string | null }
/** Searchable choice of one or several entries. */
export function Picker({ options, value, onChange, multiple = true, placeholder = 'Choose', label, disabled }: { options: Choice[]; value: string[]; onChange: (ids: string[]) => void; multiple?: boolean; placeholder?: string; label: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const shown = useMemo(() => options.filter((o) => `${o.name} ${o.note || ''}`.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 100), [options, q]);
  const names = new Map(options.map((o) => [o.id, o.name]));
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', off);
    return () => document.removeEventListener('mousedown', off);
  }, [open]);
  useEffect(() => setAt(0), [q, open]);
  const pick = (o: Choice) => {
    if (multiple) onChange(value.includes(o.id) ? value.filter((v) => v !== o.id) : [...value, o.id]);
    else {
      onChange([o.id]);
      setOpen(false);
    }
  };
  const key = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setAt((i) => Math.max(0, Math.min(shown.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))));
    } else if (e.key === 'Enter' && shown[at]) {
      e.preventDefault();
      pick(shown[at]);
    }
  };
  return (
    <div ref={box} className="relative min-w-0">
      <button type="button" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-label={label} onClick={() => setOpen(!open)} className={cn(field, 'flex h-auto min-h-9 items-center justify-between gap-2 py-1.5 text-left')}>
        <span className="flex min-w-0 flex-wrap gap-1">
          {value.length === 0 && <span className="text-muted-foreground">{placeholder}</span>}
          {!multiple && value[0] && <span className="truncate">{names.get(value[0]) || 'Removed'}</span>}
          {multiple && value.slice(0, 5).map((v) => <span key={v} className="max-w-[12rem] truncate rounded-md border border-border bg-surface-active px-1.5 text-xs">{names.get(v) || 'Removed'}</span>)}
          {multiple && value.length > 5 && <span className="text-xs text-muted-foreground">+{value.length - 5}</span>}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {open && (
        <div className="absolute left-0 right-0 z-30 mt-1 min-w-[14rem] rounded-xl border border-border bg-surface-elevated shadow-popover">
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="h-4 w-4 text-muted-foreground" aria-hidden />
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} placeholder="Search" aria-label={`Search ${label}`} aria-controls={id} className="h-9 w-full bg-transparent text-sm outline-none" />
          </div>
          <ul id={id} role="listbox" aria-label={label} aria-multiselectable={multiple} className="max-h-56 overflow-y-auto p-1">
            {shown.map((o, i) => (
              <li key={o.id} role="option" aria-selected={value.includes(o.id)}>
                <button type="button" onClick={() => pick(o)} onMouseEnter={() => setAt(i)} className={cn('flex min-h-9 w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left text-sm', i === at && 'bg-surface-hover')}>
                  <span className="min-w-0">
                    <span className="block truncate">{o.name}</span>
                    {o.note && <span className="block truncate text-xs text-muted-foreground">{o.note}</span>}
                  </span>
                  {value.includes(o.id) && <Check className="h-4 w-4 shrink-0 text-primary" aria-hidden />}
                </button>
              </li>
            ))}
            {!shown.length && <li className="px-2 py-3 text-center text-sm text-muted-foreground">Nothing found</li>}
          </ul>
          {!multiple && value.length > 0 && (
            <button type="button" className="w-full border-t border-border px-3 py-2 text-left text-xs text-muted-foreground hover:text-foreground" onClick={() => { onChange([]); setOpen(false); }}>
              Clear the choice
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Asks once more, with an optional reason. */
export function Confirm({ open, title, text, action, danger, reason, busy, onClose, onConfirm, children }: { open: boolean; title: string; text?: string; action: string; danger?: boolean; reason?: 'optional' | 'required'; busy?: boolean; onClose: () => void; onConfirm: (reason: string) => void; children?: React.ReactNode }) {
  const [value, setValue] = useState('');
  useEffect(() => { if (open) setValue(''); }, [open]);
  return (
    <Dialog open={open} onClose={onClose} title={title}>
      <form className="space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); onConfirm(value.trim()); }}>
        {text && <p className="text-sm text-muted-foreground">{text}</p>}
        {children}
        {reason && (
          <Label text={reason === 'required' ? 'Reason' : 'Reason (optional)'} htmlFor="confirm-reason">
            <textarea id="confirm-reason" rows={3} className={area} value={value} onChange={(e) => setValue(e.target.value)} maxLength={1000} />
          </Label>
        )}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant={danger ? 'destructive' : 'primary'} loading={busy} disabled={reason === 'required' && !value.trim()}>{action}</Button>
        </div>
      </form>
    </Dialog>
  );
}

const DOT: Record<string, string> = {
  APPROVED: 'border-emerald-600 bg-emerald-600 text-white', ACTIVE: 'border-sky-600 bg-sky-600/10 text-sky-700 dark:text-sky-300', BLOCKED: 'border-rose-600 bg-rose-600/10 text-rose-700 dark:text-rose-300',
  REJECTED: 'border-rose-600 bg-rose-600 text-white', CHANGES_REQUESTED: 'border-amber-600 bg-amber-600/10 text-amber-700 dark:text-amber-300', SKIPPED: 'border-border bg-muted text-muted-foreground',
};
/** The levels of a request, one under the other, with who decides and who decided. */
export function LevelList({ levels }: { levels: LevelView[] }) {
  return (
    <ol className="space-y-0" aria-label="Approval levels">
      {levels.map((l, i) => (
        <li key={l.nodeId} className="relative flex gap-3 pb-4 last:pb-0">
          {i < levels.length - 1 && <span className="absolute left-[13px] top-7 h-[calc(100%-1.75rem)] w-px bg-border" aria-hidden />}
          <span className={cn('z-10 flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-xs font-medium', DOT[l.status] || 'border-border bg-surface text-muted-foreground')} aria-hidden>
            {l.status === 'APPROVED' ? <Check className="h-4 w-4" /> : l.levelNumber}
          </span>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium">{l.name}</span>
              <Status value={l.status} />
              {l.status === 'ACTIVE' && <Deadline at={l.dueAt} />}
              {l.carriedOver && <span className="text-xs text-muted-foreground">kept from the earlier submission</span>}
            </div>
            <p className="text-xs text-muted-foreground">{l.mode === 'MIN_COUNT' ? `${l.minApprovals || 1} approvals needed` : MODE_TEXT[l.mode]}</p>
            {l.blockedReason && <p className="text-sm text-rose-700 dark:text-rose-300">{l.blockedReason}</p>}
            {l.approvers.length > 0 ? (
              <ul className="space-y-1">
                {l.approvers.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-sm">
                    <Avatar name={a.user?.displayName || 'Member'} src={a.user?.avatarUrl || undefined} size="sm" />
                    <span>{a.user?.displayName || 'Member'}</span>
                    <span className="text-xs text-muted-foreground">
                      {a.reason || a.sourceLabel}
                      {a.originalName ? ` for ${a.originalName}` : ''}
                    </span>
                    <span className="text-xs text-muted-foreground">{SEAT[a.status] || a.status}{a.respondedAt ? ` ${new Date(a.respondedAt).toLocaleString()}` : ''}</span>
                  </li>
                ))}
              </ul>
            ) : (
              l.expected.length > 0 && <p className="text-sm text-muted-foreground">{l.expected.join(', ')}</p>
            )}
          </div>
        </li>
      ))}
    </ol>
  );
}
const SEAT: Record<string, string> = { PENDING: 'waiting', APPROVED: 'approved', REJECTED: 'rejected', CHANGES_REQUESTED: 'asked for changes', PROOF_REQUESTED: 'asked for proof', REASSIGNED: 'handed over', DELEGATED: 'delegated', INELIGIBLE: 'no longer available', CLOSED: 'not needed any more' };

export function Progress({ levels }: { levels: Array<{ nodeId: string; name: string; status: string }> }) {
  if (!levels.length) return null;
  const done = levels.filter((l) => ['APPROVED', 'SKIPPED'].includes(l.status)).length;
  return (
    <div role="progressbar" aria-valuemin={0} aria-valuemax={levels.length} aria-valuenow={done} aria-label="Approval progress" className="flex gap-1">
      {levels.map((l) => (
        <span key={l.nodeId} title={`${l.name}: ${STATUS_TEXT[l.status] || l.status}`} className={cn('h-1.5 flex-1 rounded-full', l.status === 'APPROVED' ? 'bg-emerald-600' : l.status === 'SKIPPED' ? 'bg-muted-foreground/40' : ['ACTIVE'].includes(l.status) ? 'bg-sky-500' : ['REJECTED', 'BLOCKED'].includes(l.status) ? 'bg-rose-600' : l.status === 'CHANGES_REQUESTED' ? 'bg-amber-500' : 'bg-border')} />
      ))}
    </div>
  );
}

export function Timeline({ items }: { items: Array<{ id: string; at: string; text: string; actor: { displayName: string | null }; notes: string | null }> }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, 8);
  return (
    <div className="space-y-3">
      <ol className="space-y-3">
        {shown.map((t) => (
          <li key={t.id} className="flex gap-3 text-sm">
            <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-border-strong" aria-hidden />
            <div className="min-w-0">
              <p>
                {/^[a-z]/.test(t.text) ? <><span className="font-medium">{t.actor?.displayName || 'Somebody'}</span> {t.text}</> : t.text}
              </p>
              {t.notes && <p className="break-words text-muted-foreground">{t.notes}</p>}
              <time dateTime={t.at} className="text-xs text-muted-foreground">{new Date(t.at).toLocaleString()}</time>
            </div>
          </li>
        ))}
      </ol>
      {items.length > 8 && <Button variant="ghost" size="sm" onClick={() => setAll(!all)}>{all ? 'Show less' : `Show all ${items.length}`}</Button>}
    </div>
  );
}
