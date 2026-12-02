'use client';

import React from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { Condition, ConditionGroup, FieldInfo, RuleOptions } from '@/lib/api/approvals.api';
import { isGroup, NO_VALUE, OPERATOR_TEXT, patchCondition } from '@/lib/approvals/helpers';
import { cn } from '@/lib/utils';
import { Choice, field, iconButton, Picker } from './shared';

const choices = (f: FieldInfo): Choice[] => (f.options || []).map((o) => ({ id: o.value, name: o.label }));

function Value({ f, c, onChange }: { f: FieldInfo; c: Condition; onChange: (c: Condition) => void }) {
  if (NO_VALUE.includes(c.operator)) return null;
  const many = ['any_of', 'none_of'].includes(c.operator);
  if (f.options && (f.type === 'option' || f.type === 'options'))
    return <Picker label={`${f.label} value`} multiple={many} options={choices(f)} value={many ? ((c.value as string[]) || []) : c.value ? [String(c.value)] : []} onChange={(v) => onChange({ ...c, value: many ? v : v[0] })} />;
  const type = f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text';
  const input = (k: 'value' | 'value2', label: string) => (
    <input type={type} aria-label={label} className={field} value={String((type === 'date' ? String(c[k] ?? '').slice(0, 10) : c[k]) ?? '')} onChange={(e) => onChange({ ...c, [k]: type === 'number' ? (e.target.value === '' ? '' : Number(e.target.value)) : e.target.value })} />
  );
  if (c.operator === 'between') return <span className="flex items-center gap-2">{input('value', 'From')}<span className="text-xs text-muted-foreground">and</span>{input('value2', 'To')}</span>;
  if (many) return <input className={field} aria-label={`${f.label} values`} placeholder="Separate with commas" value={((c.value as string[]) || []).join(', ')} onChange={(e) => onChange({ ...c, value: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} />;
  return input('value', `${f.label} value`);
}

function Group({ group, path, depth, o, onChange }: { group: ConditionGroup; path: number[]; depth: number; o: RuleOptions; onChange: (path: number[], next: Condition | ConditionGroup | null) => void }) {
  const fields = new Map(o.fields.map((f) => [f.key, f]));
  const add = (c: Condition | ConditionGroup) => onChange(path, { ...group, items: [...group.items, c] });
  const fresh = (): Condition => ({ field: 'priority', operator: 'equals', value: '' });
  return (
    <fieldset className={cn('space-y-2', depth > 1 && 'rounded-xl border border-border bg-surface p-3')}>
      <legend className="sr-only">Condition group</legend>
      <div className="flex items-center justify-between gap-2">
        <label className="inline-flex items-center gap-2 text-xs text-muted-foreground">
          Match
          <select className={cn(field, 'h-8 w-auto')} value={group.op} onChange={(e) => onChange(path, { ...group, op: e.target.value as 'AND' | 'OR' })}>
            <option value="AND">all of these</option>
            <option value="OR">any of these</option>
          </select>
        </label>
        {depth > 1 && <button type="button" className={iconButton} aria-label="Remove group" onClick={() => onChange(path, null)}><X className="h-4 w-4" /></button>}
      </div>
      {group.items.map((c, i) => {
        const at = [...path, i];
        if (isGroup(c)) return <Group key={i} group={c} path={at} depth={depth + 1} o={o} onChange={onChange} />;
        const f = fields.get(c.field);
        const ops = o.operators[f?.type || 'text'] || [];
        return (
          <div key={i} className="grid items-start gap-2 sm:grid-cols-[1fr_10rem_1fr_auto]">
            <Picker label="Field" multiple={false} options={o.fields.map((x) => ({ id: x.key, name: x.label, note: x.key.startsWith('cf:') ? 'Custom field' : undefined }))} value={c.field ? [c.field] : []} onChange={([key]) => { const n = fields.get(key); onChange(at, { field: key || '', operator: o.operators[n?.type || 'text'][0], value: '' }); }} placeholder="Choose a field" />
            <select className={field} aria-label="Comparison" value={c.operator} onChange={(e) => onChange(at, { field: c.field, operator: e.target.value, value: ['any_of', 'none_of'].includes(e.target.value) ? [] : '' })}>{ops.map((x) => <option key={x} value={x}>{OPERATOR_TEXT[x]}</option>)}</select>
            <div className="min-w-0">{f && <Value f={f} c={c} onChange={(n) => onChange(at, n)} />}</div>
            <button type="button" className={iconButton} aria-label="Remove condition" onClick={() => onChange(at, null)}><X className="h-4 w-4" /></button>
          </div>
        );
      })}
      <div className="flex gap-2">
        <Button type="button" size="sm" variant="ghost" onClick={() => add(fresh())}><Plus className="h-3.5 w-3.5" aria-hidden /> Condition</Button>
        {depth < 5 && <Button type="button" size="sm" variant="ghost" onClick={() => add({ op: 'OR', items: [fresh()] })}><Plus className="h-3.5 w-3.5" aria-hidden /> Group</Button>}
      </div>
    </fieldset>
  );
}

export function ConditionBuilder({ value, onChange, options, empty = 'No conditions: it always applies.' }: { value: ConditionGroup | null | undefined; onChange: (v: ConditionGroup | null) => void; options: RuleOptions; empty?: string }) {
  if (!value?.items?.length)
    return (
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-muted-foreground">{empty}</p>
        <Button type="button" size="sm" variant="outline" onClick={() => onChange({ op: 'AND', items: [{ field: 'priority', operator: 'equals', value: '' }] })}><Plus className="h-3.5 w-3.5" aria-hidden /> Add condition</Button>
      </div>
    );
  return <Group group={value} path={[]} depth={1} o={options} onChange={(path, next) => { const v = path.length ? patchCondition(value, path, next) : (next as ConditionGroup); onChange(v?.items?.length ? v : null); }} />;
}
