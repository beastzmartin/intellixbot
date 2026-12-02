'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  AlarmClock, Building2, Check, ChevronDown, Clock, FileSpreadsheet, FileText, FileType, FolderKanban, Info, Globe, ListChecks, Lock, Plus, Repeat, RotateCcw, Search,
  ShieldCheck, User, Users, X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import type { ReportFormat, ReportStatus, ReportVisibility } from '@/lib/api/report-center.api';
import { cn } from '@/lib/utils';

export const inputClass =
  'h-9 w-full rounded-xl border border-border bg-input px-3 text-sm text-foreground placeholder:text-muted-foreground focus:outline-hidden focus:ring-2 focus:ring-primary/40 disabled:opacity-50';

export const TYPE_ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  TASK: ListChecks, TIME_LOG: Clock, APPROVAL: ShieldCheck, RECURRING: Repeat, OVERDUE: AlarmClock, PROJECT_TASK: FolderKanban,
  DEPARTMENT_TASK: Building2, MY_TASKS: User, UNTIL_DONE: RotateCcw, EMPLOYEE_SUMMARY: Users, DEPARTMENT_SUMMARY: Building2, PROJECT_SUMMARY: FolderKanban,
};
export const VISIBILITY: Record<ReportVisibility, { label: string; text: string; icon: React.ComponentType<{ className?: string }> }> = {
  PRIVATE: { label: 'Private', text: 'Only you can open it', icon: Lock },
  RESTRICTED: { label: 'Restricted', text: 'Only the people and roles you choose', icon: Users },
  WORKSPACE: { label: 'Workspace', text: 'Members who can already see all of its data', icon: Globe },
  DEPARTMENT: { label: 'Department', text: 'Members of the selected departments', icon: Building2 },
  PROJECT: { label: 'Project', text: 'Members of the selected projects', icon: FolderKanban },
};

const STATUS: Record<ReportStatus, [string, string]> = {
  QUEUED: ['Queued', 'border-slate-400/40 bg-slate-500/10 text-slate-600 dark:text-slate-300'],
  PROCESSING: ['Processing', 'border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300'],
  COMPLETED: ['Completed', 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'],
  FAILED: ['Failed', 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300'],
  CANCELLED: ['Cancelled', 'border-border bg-muted text-muted-foreground'],
  EXPIRED: ['Expired', 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300'],
};

export function StatusMark({ value }: { value: ReportStatus }) {
  return <span className={cn('inline-flex rounded-md border px-1.5 py-0.5 text-[11px] font-medium', STATUS[value][1])}>{STATUS[value][0]}</span>;
}

export function VisibilityMark({ value }: { value: ReportVisibility }) {
  const v = VISIBILITY[value];
  return (
    <span className="inline-flex items-center gap-1 text-muted-foreground" title={v.text}>
      <v.icon className="h-3.5 w-3.5" aria-hidden /> {v.label}
    </span>
  );
}

export function FormatIcon({ value, className }: { value: ReportFormat; className?: string }) {
  const Icon = value === 'XLSX' ? FileSpreadsheet : value === 'PDF' ? FileType : FileText;
  return <Icon className={className} aria-hidden />;
}

export function Notice({ text, bad, onClose }: { text: string; bad?: boolean; onClose?: () => void }) {
  return (
    <div
      role={bad ? 'alert' : 'status'}
      className={cn(
        'flex items-start justify-between gap-3 rounded-xl border px-4 py-3 text-sm',
        bad ? 'border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300' : 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
      )}
    >
      <span>{text}</span>
      {onClose && (
        <button type="button" aria-label="Dismiss" onClick={onClose} className="shrink-0 opacity-70 hover:opacity-100">
          <X className="h-4 w-4" />
        </button>
      )}
    </div>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <span className="block text-xs font-semibold text-foreground">{label}</span>
      {children}
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function Toggle({ checked, onChange, label, text, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; text?: string; disabled?: boolean }) {
  return (
    <label className={cn('flex cursor-pointer items-start gap-3 rounded-xl border border-border p-3', disabled && 'cursor-not-allowed opacity-60')}>
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 h-4 w-4 accent-primary" />
      <span>
        <span className="block text-sm font-medium">{label}</span>
        {text && <span className="mt-0.5 block text-xs text-muted-foreground">{text}</span>}
      </span>
    </label>
  );
}

export interface SelectOption { id: string; name: string; note?: string; group?: string }

/** Searchable multi-select. The list opens in the flow of the page, so it works the same on a phone. */
export function MultiSelect({
  label, options, value, onChange, placeholder = 'Any', disabled, hint,
}: {
  label: string; options: SelectOption[]; value: string[]; onChange: (v: string[]) => void; placeholder?: string; disabled?: boolean; hint?: string;
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const box = useRef<HTMLDivElement>(null);
  const id = useId();
  const chosen = new Set(value);
  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return q ? options.filter((o) => `${o.name} ${o.note || ''}`.toLowerCase().includes(q)) : options;
  }, [options, search]);

  useEffect(() => {
    if (!open) return;
    const away = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const names = value.map((v) => options.find((o) => o.id === v)?.name).filter(Boolean);
  const toggle = (v: string) => onChange(chosen.has(v) ? value.filter((x) => x !== v) : [...value, v]);

  return (
    <div
      ref={box}
      className="relative space-y-1"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.preventDefault(); // Closes the list, not the dialog around it
          setOpen(false);
        }
      }}
    >
      <span id={`${id}-l`} className="block text-xs font-semibold text-foreground">{label}</span>
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-labelledby={`${id}-l ${id}-v`}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className={cn(inputClass, 'flex items-center justify-between gap-2 text-left')}
      >
        <span id={`${id}-v`} className={cn('truncate', !value.length && 'text-muted-foreground')}>
          {value.length ? (names.length > 2 ? `${names.slice(0, 2).join(', ')} +${value.length - 2}` : names.join(', ') || `${value.length} selected`) : placeholder}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
      </button>
      {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
      {open && (
        <div className="absolute left-0 right-0 z-30 mt-1 rounded-xl border border-border bg-popover p-2 shadow-xl">
          <div className="relative mb-1">
            <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" aria-hidden />
            <input autoFocus aria-label={`Search ${label}`} value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" className={cn(inputClass, 'pl-8')} />
          </div>
          <div className="flex justify-between px-1 pb-1 text-xs">
            <button type="button" className="text-primary hover:underline" onClick={() => onChange(Array.from(new Set([...value, ...shown.map((o) => o.id)])))}>Select shown</button>
            <button type="button" className="text-muted-foreground hover:underline" onClick={() => onChange([])}>Clear</button>
          </div>
          <div role="listbox" aria-multiselectable aria-label={label} className="max-h-56 overflow-y-auto">
            {shown.length === 0 && <p className="px-2 py-3 text-center text-xs text-muted-foreground">Nothing found</p>}
            {shown.slice(0, 300).map((o) => (
              <button
                key={o.id}
                type="button"
                role="option"
                aria-selected={chosen.has(o.id)}
                onClick={() => toggle(o.id)}
                className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm hover:bg-surface-hover focus:bg-surface-hover focus:outline-hidden"
              >
                <span className={cn('flex h-4 w-4 shrink-0 items-center justify-center rounded border', chosen.has(o.id) ? 'border-primary bg-primary text-primary-foreground' : 'border-border-strong')}>
                  {chosen.has(o.id) && <Check className="h-3 w-3" aria-hidden />}
                </span>
                <span className="min-w-0 flex-1 truncate">{o.name}</span>
                {o.note && <span className="shrink-0 truncate text-xs text-muted-foreground">{o.note}</span>}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function ConfirmDialog({
  open, title, text, action, danger, busy, onConfirm, onClose,
}: {
  open: boolean; title: string; text: string; action: string; danger?: boolean; busy?: boolean; onConfirm: () => void; onClose: () => void;
}) {
  return (
    <Dialog open={open} onClose={onClose} title={title}>
      <div className="space-y-5 p-6">
        <p className="text-sm text-muted-foreground">{text}</p>
        <div className="flex justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>Back</Button>
          <Button variant={danger ? 'destructive' : 'primary'} loading={busy} onClick={onConfirm}>{action}</Button>
        </div>
      </div>
    </Dialog>
  );
}

export function TextDialog({
  open, title, label, initial, action, extra, busy, error, onSave, onClose,
}: {
  open: boolean; title: string; label: string; initial: string; action: string; extra?: React.ReactNode; busy?: boolean; error?: string;
  onSave: (v: string) => void; onClose: () => void;
}) {
  const [value, setValue] = useState(initial);
  useEffect(() => { if (open) setValue(initial); }, [open, initial]);
  return (
    <Dialog open={open} onClose={onClose} title={title}>
      <form
        className="space-y-4 p-6"
        onSubmit={(e) => {
          e.preventDefault();
          if (value.trim()) onSave(value.trim());
        }}
      >
        <Field label={label}>
          <input autoFocus aria-label={label} maxLength={120} value={value} onChange={(e) => setValue(e.target.value)} className={inputClass} />
        </Field>
        {extra}
        {error && <Notice bad text={error} />}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="secondary" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy} disabled={!value.trim()}>{action}</Button>
        </div>
      </form>
    </Dialog>
  );
}

/** Explains a figure on hover, focus or tap. */
export function Help({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <span className="relative inline-block align-middle">
      <button
        type="button" aria-label="How this is counted" aria-describedby={open ? id : undefined}
        onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)} onFocus={() => setOpen(true)} onBlur={() => setOpen(false)}
        onClick={(e) => { e.stopPropagation(); setOpen(true); }}
        className="inline-flex h-4 w-4 items-center justify-center rounded-full text-muted-foreground hover:text-foreground"
      >
        <Info className="h-3.5 w-3.5" aria-hidden />
      </button>
      {open && <span id={id} role="tooltip" className="absolute left-1/2 top-5 z-40 w-56 -translate-x-1/2 rounded-lg border border-border bg-popover p-2 text-xs font-normal text-foreground shadow-xl">{text}</span>}
    </span>
  );
}

export interface CustomFieldFilterRule {
  fieldId: string;
  operator: string;
  value: string;
}

/** Supports adding, editing, and removing multiple custom field filter rules uniformly across insights and builder. */
export function CustomFieldFilterList({
  fields,
  rules,
  onChange,
  compact = false,
}: {
  fields: Array<{ id: string; name: string }>;
  rules: CustomFieldFilterRule[];
  onChange: (next: CustomFieldFilterRule[]) => void;
  compact?: boolean;
}) {
  if (!fields.length) return null;
  const rows: CustomFieldFilterRule[] = rules.length ? rules : [{ fieldId: '', operator: 'CONTAINS', value: '' }];
  const updateAt = (idx: number, patch: Partial<CustomFieldFilterRule>) => {
    const next = rows.map((r, i) => (i === idx ? { ...r, ...patch } : r)).filter((r) => r.fieldId);
    onChange(next);
  };
  const removeAt = (idx: number) => onChange(rows.filter((_, i) => i !== idx && Boolean(_.fieldId)));
  const addRule = () => {
    const unused = fields.find((f) => !rules.some((r) => r.fieldId === f.id)) || fields[0];
    onChange([...rules, { fieldId: unused.id, operator: 'CONTAINS', value: '' }]);
  };

  return (
    <Field label={rows.length > 1 ? 'Custom fields' : 'Custom field'}>
      <div className="space-y-2">
        {rows.map((cf, idx) => (
          <div key={idx} className={cn('grid gap-2 items-center', compact ? 'grid-cols-[1fr_1fr_auto]' : 'grid-cols-[1fr_auto_1fr_auto]')}>
            <select
              aria-label={`Custom field ${idx + 1}`}
              value={cf.fieldId}
              onChange={(e) => {
                const fieldId = e.target.value;
                if (!fieldId) removeAt(idx);
                else if (idx < rules.length) updateAt(idx, { fieldId });
                else onChange([...rules, { fieldId, operator: cf.operator || 'CONTAINS', value: cf.value || '' }]);
              }}
              className={inputClass}
            >
              <option value="">Any</option>
              {fields.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
            {!compact && (
              <select
                aria-label={`Comparison ${idx + 1}`}
                disabled={!cf.fieldId}
                value={cf.operator || 'CONTAINS'}
                onChange={(e) => updateAt(idx, { operator: e.target.value })}
                className={inputClass}
              >
                <option value="CONTAINS">contains</option>
                <option value="EQUALS">is</option>
                <option value="NOT_EMPTY">is filled</option>
                <option value="GT">above</option>
                <option value="LT">below</option>
              </select>
            )}
            <input
              aria-label={`Custom field value ${idx + 1}`}
              disabled={!cf.fieldId || cf.operator === 'NOT_EMPTY'}
              placeholder={compact ? 'contains' : 'value'}
              maxLength={200}
              value={cf.value || ''}
              onChange={(e) => updateAt(idx, { value: e.target.value })}
              className={inputClass}
            />
            {rules.length > 0 && cf.fieldId && (
              <button
                type="button"
                aria-label={`Remove custom field filter ${idx + 1}`}
                onClick={() => removeAt(idx)}
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-hover hover:text-foreground"
              >
                <X className="h-3.5 w-3.5" aria-hidden />
              </button>
            )}
          </div>
        ))}
        {rules.length > 0 && rules.length < Math.min(10, fields.length) && (
          <button
            type="button"
            onClick={addRule}
            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden /> Add custom field filter
          </button>
        )}
      </div>
    </Field>
  );
}
