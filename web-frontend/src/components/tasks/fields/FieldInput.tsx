'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import {
  AlignLeft, AtSign, Calendar, CalendarClock, CheckSquare, ChevronDown, CircleDollarSign, CircleDot, Hash, Link2,
  ListChecks, Percent, Phone, Search, Type, UserRound, X,
} from 'lucide-react';
import { Avatar } from '@/components/ui/Avatar';
import { cn } from '@/lib/utils';
import type { FieldMember } from '@/lib/api/custom-fields.api';
import { FieldLike, isCheckbox, isNumeric, isSelect, parseKeys, toLocalInput } from '@/lib/tasks/custom-fields';

const ICONS: Record<string, React.ComponentType<{ className?: string }>> = {
  TEXT: Type,
  LONG_TEXT: AlignLeft,
  NUMBER: Hash,
  DECIMAL: Hash,
  SINGLE_SELECT: CircleDot,
  MULTI_SELECT: ListChecks,
  DATE: Calendar,
  DATETIME: CalendarClock,
  CHECKBOX: CheckSquare,
  BOOLEAN_YES_NO: CheckSquare,
  URL: Link2,
  EMAIL: AtSign,
  PHONE: Phone,
  CURRENCY: CircleDollarSign,
  PERCENTAGE: Percent,
  USER: UserRound,
};

export function FieldIcon({ type, className }: { type: string; className?: string }) {
  const Icon = ICONS[type] || Type;
  return <Icon className={cn('h-3.5 w-3.5 shrink-0', className)} aria-hidden="true" />;
}

export function OptionChip({ label, color, className }: { label: string; color?: string; className?: string }) {
  const c = color || '#64748b';
  return (
    <span
      className={cn('inline-flex max-w-full items-center gap-1.5 rounded-md border px-1.5 py-0.5 text-[11px] font-medium text-foreground', className)}
      style={{ borderColor: `${c}66`, backgroundColor: `${c}1a` }}
    >
      <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: c }} aria-hidden="true" />
      <span className="truncate">{label}</span>
    </span>
  );
}

export const fieldBox = (error?: boolean) =>
  cn(
    'w-full rounded-xl border bg-input px-3 text-sm text-foreground transition-colors placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/40 focus:border-primary disabled:cursor-not-allowed disabled:opacity-60',
    error ? 'border-destructive' : 'border-border',
  );

interface Choice {
  key: string;
  label: string;
  node: React.ReactNode;
}

/** A list of choices that opens under its button; arrows, Enter and Escape work. */
function Picker({
  id, choices, selected, many, onChange, placeholder, disabled, error, describedBy, label,
}: {
  id: string;
  choices: Choice[];
  selected: string[];
  many?: boolean;
  onChange: (keys: string[]) => void;
  placeholder: string;
  disabled?: boolean;
  error?: boolean;
  describedBy?: string;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [at, setAt] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const shown = choices.filter((c) => c.label.toLowerCase().includes(q.trim().toLowerCase()));

  useEffect(() => {
    if (!open) return;
    setQ('');
    setAt(0);
    const away = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false);
    document.addEventListener('mousedown', away);
    return () => document.removeEventListener('mousedown', away);
  }, [open]);

  const pick = (key: string) => {
    if (many) onChange(selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key]);
    else {
      onChange([key]);
      setOpen(false);
      button.current?.focus();
    }
  };
  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
      button.current?.focus();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      setAt((i) => Math.max(0, Math.min(shown.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (shown[at]) pick(shown[at].key);
    }
  };
  const chosen = selected.map((k) => choices.find((c) => c.key === k)).filter(Boolean) as Choice[];

  return (
    <div ref={root} className="relative">
      <button
        ref={button}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-invalid={error || undefined}
        aria-describedby={describedBy}
        onClick={() => setOpen((o) => !o)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' && !open) {
            e.preventDefault();
            setOpen(true);
          }
        }}
        className={cn(fieldBox(error), 'flex min-h-9 items-center justify-between gap-2 py-1.5 text-left')}
      >
        <span className="flex min-w-0 flex-1 flex-wrap items-center gap-1">
          {chosen.length === 0 ? <span className="text-muted-foreground">{placeholder}</span> : chosen.map((c) => <React.Fragment key={c.key}>{c.node}</React.Fragment>)}
        </span>
        <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      </button>
      {selected.length > 0 && !disabled && (
        <button
          type="button"
          aria-label={`Clear ${label}`}
          onClick={() => onChange([])}
          className="absolute right-9 top-1/2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      )}
      {open && (
        <div className="absolute z-40 mt-1 w-full min-w-[200px] overflow-hidden rounded-xl border border-border bg-card shadow-xl" onKeyDown={onKey}>
          <div className="flex items-center gap-2 border-b border-border px-3">
            <Search className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
            <input
              autoFocus
              aria-label={`Search ${label}`}
              aria-controls={`${id}-list`}
              aria-activedescendant={shown[at] ? `${id}-${at}` : undefined}
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setAt(0);
              }}
              placeholder="Search"
              className="h-9 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground"
            />
          </div>
          <ul id={`${id}-list`} role="listbox" aria-multiselectable={many || undefined} aria-label={label} className="max-h-56 overflow-y-auto p-1">
            {shown.map((c, i) => {
              const on = selected.includes(c.key);
              return (
                <li key={c.key} id={`${id}-${i}`} role="option" aria-selected={on}>
                  <button
                    type="button"
                    tabIndex={-1}
                    onMouseEnter={() => setAt(i)}
                    onClick={() => pick(c.key)}
                    className={cn('flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm', i === at && 'bg-surface-hover')}
                  >
                    {many && <input type="checkbox" readOnly tabIndex={-1} checked={on} aria-hidden="true" className="h-3.5 w-3.5" />}
                    <span className="min-w-0 flex-1 truncate">{c.node}</span>
                  </button>
                </li>
              );
            })}
            {shown.length === 0 && <li className="px-2 py-3 text-center text-xs text-muted-foreground">Nothing found</li>}
          </ul>
        </div>
      )}
    </div>
  );
}

/** The input of one field type. Values are the same text the server stores. */
export function FieldInput({
  field, value, onChange, onCommit, members = [], timezone = 'UTC', disabled, error, id: given, describedBy, autoFocus,
}: {
  field: FieldLike & { placeholder?: string | null };
  value: string;
  onChange: (value: string) => void;
  /** Called when an inline edit is finished: on blur for typing, at once for picking */
  onCommit?: (value: string) => void;
  members?: FieldMember[];
  timezone?: string;
  disabled?: boolean;
  error?: boolean;
  id?: string;
  describedBy?: string;
  autoFocus?: boolean;
}) {
  const auto = useId();
  const id = given || auto;
  const c = field.config || {};
  const type = field.fieldType;
  const now = (v: string) => {
    onChange(v);
    onCommit?.(v);
  };
  const common = {
    id,
    disabled,
    autoFocus,
    'aria-invalid': error || undefined,
    'aria-describedby': describedBy,
    'aria-required': field.isRequired || undefined,
    placeholder: field.placeholder || undefined,
    value,
    onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(e.target.value),
    onBlur: () => onCommit?.(value),
    onKeyDown: (e: React.KeyboardEvent<HTMLInputElement>) => {
      if (onCommit && e.key === 'Enter') {
        e.preventDefault();
        onCommit(value);
      }
    },
  };

  if (type === 'FORMULA') return <p className="rounded-xl border border-border bg-muted px-3 py-2 text-sm text-muted-foreground">{value || 'Calculated'}</p>;

  if (isSelect(type)) {
    const picked = type === 'MULTI_SELECT' ? parseKeys(value) : value ? [value] : [];
    const options = (field.options || []).filter((o) => o.isActive !== false || picked.includes(o.key));
    return (
      <Picker
        id={id}
        label={field.name}
        many={type === 'MULTI_SELECT'}
        disabled={disabled}
        error={error}
        describedBy={describedBy}
        placeholder={field.placeholder || 'Select'}
        selected={picked}
        choices={options.map((o) => ({
          key: o.key,
          label: o.label,
          node: <OptionChip label={o.isActive === false ? `${o.label} (archived)` : o.label} color={o.color} />,
        }))}
        onChange={(keys) => now(type === 'MULTI_SELECT' ? (keys.length ? JSON.stringify(keys) : '') : keys[0] || '')}
      />
    );
  }
  if (type === 'USER') {
    const known = members.some((m) => m.id === value) || !value;
    return (
      <Picker
        id={id}
        label={field.name}
        disabled={disabled}
        error={error}
        describedBy={describedBy}
        placeholder={field.placeholder || 'Select a person'}
        selected={value ? [value] : []}
        choices={[
          ...members.map((m) => ({
            key: m.id,
            label: m.displayName || 'Member',
            node: (
              <span className="inline-flex items-center gap-1.5">
                <Avatar name={m.displayName || 'Member'} src={m.avatarUrl || undefined} size="sm" className="h-5 w-5" />
                <span className="truncate">{m.displayName || 'Member'}</span>
              </span>
            ),
          })),
          ...(known ? [] : [{ key: value, label: 'Former member', node: <span>Former member</span> }]),
        ]}
        onChange={(keys) => now(keys[0] || '')}
      />
    );
  }
  if (isCheckbox(type)) {
    // "Must be ticked" is one box; a question needs a visible difference between "no" and "not answered"
    if (c.requiredRule === 'CHECKED' || (!field.isRequired && type === 'CHECKBOX')) {
      return (
        <label className={cn('flex min-h-9 items-center gap-2.5 text-sm', disabled ? 'opacity-60' : 'cursor-pointer')}>
          <input
            id={id}
            type="checkbox"
            disabled={disabled}
            checked={value === 'true'}
            aria-invalid={error || undefined}
            aria-describedby={describedBy}
            onChange={(e) => now(e.target.checked ? 'true' : 'false')}
            className="h-4 w-4 rounded border-border"
          />
          <span>{value === 'true' ? 'Yes' : 'No'}</span>
        </label>
      );
    }
    return (
      <div id={id} role="radiogroup" aria-label={field.name} aria-invalid={error || undefined} aria-describedby={describedBy} className="flex gap-2">
        {[['true', 'Yes'], ['false', 'No']].map(([v, label]) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value === v}
            disabled={disabled}
            onClick={() => now(value === v && !field.isRequired ? '' : v)}
            className={cn(
              'h-9 flex-1 rounded-xl border px-3 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60',
              value === v ? 'border-primary bg-primary/10 text-primary' : error ? 'border-destructive' : 'border-border hover:bg-surface-hover',
            )}
          >
            {label}
          </button>
        ))}
      </div>
    );
  }
  if (type === 'LONG_TEXT') {
    const { onKeyDown: _skip, ...area } = common;
    return <textarea {...area} rows={3} maxLength={c.maxLength ?? 10000} className={cn(fieldBox(error), 'min-h-[76px] resize-y py-2')} />;
  }
  if (isNumeric(type)) {
    const mark = type === 'CURRENCY' ? c.currency || c.symbol : type === 'PERCENTAGE' ? '%' : type === 'DURATION' ? 'min' : '';
    return (
      <div className="relative">
        {mark && type === 'CURRENCY' && <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs font-medium text-muted-foreground">{mark}</span>}
        <input
          {...common}
          type="text"
          inputMode="decimal"
          autoComplete="off"
          className={cn(fieldBox(error), 'h-9', mark && type === 'CURRENCY' && 'pl-12', mark && type !== 'CURRENCY' && 'pr-10')}
        />
        {mark && type !== 'CURRENCY' && <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-xs text-muted-foreground">{mark}</span>}
      </div>
    );
  }
  if (type === 'DATE' || type === 'DATETIME') {
    return (
      <input
        {...common}
        type={type === 'DATE' ? 'date' : 'datetime-local'}
        value={type === 'DATE' ? value.slice(0, 10) : toLocalInput(value, timezone)}
        min={c.minDate ? (type === 'DATE' ? c.minDate : `${c.minDate}T00:00`) : undefined}
        max={c.maxDate ? (type === 'DATE' ? c.maxDate : `${c.maxDate}T23:59`) : undefined}
        className={cn(fieldBox(error), 'h-9')}
      />
    );
  }
  return (
    <input
      {...common}
      type={type === 'EMAIL' ? 'email' : type === 'PHONE' ? 'tel' : type === 'URL' ? 'url' : 'text'}
      maxLength={type === 'TEXT' ? c.maxLength ?? 500 : 2048}
      className={cn(fieldBox(error), 'h-9')}
    />
  );
}
