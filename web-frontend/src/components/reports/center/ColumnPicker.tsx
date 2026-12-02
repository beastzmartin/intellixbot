'use client';

import React, { useMemo, useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, GripVertical, Search, ShieldAlert, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { ColumnCatalog, ReportConfig, ReportTemplate } from '@/lib/api/report-center.api';
import { keepAllowedColumns, move, words } from '@/lib/reports/center-helpers';
import { cn } from '@/lib/utils';
import { inputClass } from './parts';

type Columns = ReportConfig['columns'];

export function ColumnPicker({
  catalog, value, onChange, presets, onSavePreset,
}: {
  catalog: ColumnCatalog; value: Columns; onChange: (v: Columns) => void; presets: ReportTemplate[]; onSavePreset: () => void;
}) {
  const [search, setSearch] = useState('');
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const [dragging, setDragging] = useState<number | null>(null);
  const [announce, setAnnounce] = useState('');
  const byKey = useMemo(() => new Map(catalog.columns.map((c) => [c.key, c])), [catalog]);
  const chosen = new Set(value.map((c) => c.key));
  const q = search.trim().toLowerCase();
  const matches = catalog.columns.filter((c) => !q || `${c.label} ${c.description} ${c.group}`.toLowerCase().includes(q));

  const toggle = (key: string) => onChange(chosen.has(key) ? value.filter((c) => c.key !== key) : [...value, { key, label: null }]);
  const add = (keys: string[]) => onChange([...value, ...keys.filter((k) => !chosen.has(k)).map((key) => ({ key, label: null }))]);
  const only = (keys: string[]) => onChange(keys.map((key) => ({ key, label: null })));
  const shift = (from: number, to: number) => {
    if (to < 0 || to >= value.length) return;
    onChange(move(value, from, to));
    setAnnounce(`${byKey.get(value[from].key)?.label} moved to position ${to + 1} of ${value.length}`);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-sm font-semibold" aria-live="polite">Columns: {value.length} of {catalog.columns.length} selected</p>
        <Button size="sm" variant="secondary" onClick={() => add(catalog.columns.map((c) => c.key))}>Select all</Button>
        <Button size="sm" variant="secondary" onClick={() => onChange([])}>Deselect all</Button>
        <Button size="sm" variant="secondary" onClick={() => only(catalog.recommended)}>Recommended</Button>
        <Button size="sm" variant="secondary" onClick={() => only(catalog.columns.filter((c) => c.defaultOn).map((c) => c.key))}>Defaults</Button>
        <Button size="sm" variant="ghost" disabled={!value.length} onClick={onSavePreset}>Save preset</Button>
        {presets.length > 0 && (
          <select
            aria-label="Restore a column preset"
            value=""
            onChange={(e) => {
              const p = presets.find((x) => x.id === e.target.value);
              if (p) onChange(keepAllowedColumns(p.config.columns, catalog.columns, catalog.recommended));
            }}
            className={cn(inputClass, 'h-8 w-auto text-xs')}
          >
            <option value="">Restore preset</option>
            {presets.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <section aria-label="Available columns" className="rounded-2xl border border-border">
          <div className="relative border-b border-border p-3">
            <Search className="absolute left-5 top-3 h-4 w-4 translate-y-2.5 text-muted-foreground" aria-hidden />
            <input aria-label="Search columns" placeholder="Search columns" value={search} onChange={(e) => setSearch(e.target.value)} className={cn(inputClass, 'pl-9')} />
          </div>
          <div className="max-h-[26rem] overflow-y-auto p-2">
            {catalog.groups.map((g) => {
              const list = matches.filter((c) => c.group === g);
              if (!list.length) return null;
              const all = list.every((c) => chosen.has(c.key));
              const open = Boolean(q) || !closed.has(g);
              return (
                <div key={g} className="mb-1">
                  <div className="flex items-center gap-1 rounded-lg px-1 py-1 hover:bg-surface-hover">
                    <button
                      type="button"
                      aria-expanded={open}
                      onClick={() => setClosed((s) => { const n = new Set(s); if (n.has(g)) n.delete(g); else n.add(g); return n; })}
                      className="flex flex-1 items-center gap-1 text-left text-xs font-semibold text-muted-foreground"
                    >
                      {open ? <ChevronDown className="h-4 w-4" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />}
                      {g} ({list.filter((c) => chosen.has(c.key)).length}/{list.length})
                    </button>
                    <button
                      type="button"
                      className="px-1 text-xs text-primary hover:underline"
                      onClick={() => (all ? onChange(value.filter((c) => !list.some((x) => x.key === c.key))) : add(list.map((c) => c.key)))}
                    >
                      {all ? 'Remove group' : 'Add group'}
                    </button>
                  </div>
                  {open && list.map((c) => (
                    <label key={c.key} title={c.description} className="flex cursor-pointer items-center gap-2 rounded-lg py-1 pl-6 pr-2 text-sm hover:bg-surface-hover">
                      <input type="checkbox" className="h-4 w-4 accent-primary" checked={chosen.has(c.key)} onChange={() => toggle(c.key)} />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate">{c.label}</span>
                        <span className="block truncate text-xs text-muted-foreground">{c.description}</span>
                      </span>
                      {c.sensitive && <span title="Sensitive: shown only to people with this right"><ShieldAlert className="h-4 w-4 text-amber-600" aria-label="Sensitive" /></span>}
                      <span className="text-[11px] text-muted-foreground">{words(c.type)}</span>
                    </label>
                  ))}
                </div>
              );
            })}
            {!matches.length && <p className="py-8 text-center text-sm text-muted-foreground">No column matches.</p>}
          </div>
        </section>

        <section aria-label="Selected columns, in report order" className="rounded-2xl border border-border">
          <p className="border-b border-border p-3 text-xs text-muted-foreground">Drag to reorder, or use the arrows. The label becomes the heading in the file.</p>
          <ol className="max-h-[26rem] overflow-y-auto p-2">
            {value.map((c, i) => {
              const info = byKey.get(c.key);
              if (!info) return null;
              return (
                <li
                  key={c.key}
                  draggable
                  onDragStart={(e) => { setDragging(i); e.dataTransfer.effectAllowed = 'move'; }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => { e.preventDefault(); if (dragging !== null) shift(dragging, i); setDragging(null); }}
                  onDragEnd={() => setDragging(null)}
                  className={cn('flex items-center gap-1.5 rounded-lg px-1 py-1 hover:bg-surface-hover', dragging === i && 'opacity-40')}
                >
                  <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-muted-foreground" aria-hidden />
                  <span className="w-6 text-right text-xs tabular-nums text-muted-foreground">{i + 1}</span>
                  <input
                    aria-label={`Heading for ${info.label}`}
                    maxLength={80}
                    value={c.label ?? ''}
                    placeholder={info.label}
                    onChange={(e) => onChange(value.map((x, n) => (n === i ? { ...x, label: e.target.value || null } : x)))}
                    className={cn(inputClass, 'h-8 flex-1')}
                  />
                  <button type="button" aria-label={`Move ${info.label} up`} disabled={i === 0} onClick={() => shift(i, i - 1)} className="rounded p-1 hover:bg-surface-active disabled:opacity-30"><ArrowUp className="h-4 w-4" /></button>
                  <button type="button" aria-label={`Move ${info.label} down`} disabled={i === value.length - 1} onClick={() => shift(i, i + 1)} className="rounded p-1 hover:bg-surface-active disabled:opacity-30"><ArrowDown className="h-4 w-4" /></button>
                  <button type="button" aria-label={`Remove ${info.label}`} onClick={() => toggle(c.key)} className="rounded p-1 hover:bg-surface-active"><X className="h-4 w-4" /></button>
                </li>
              );
            })}
            {!value.length && <p className="py-8 text-center text-sm text-muted-foreground">Select at least one column.</p>}
          </ol>
        </section>
      </div>
      <p className="sr-only" role="status">{announce}</p>
    </div>
  );
}
