'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, Braces, Check, ChevronDown, Copy, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import type {
  ActionDef,
  ActionParam,
  Catalog,
  ConditionLeaf,
  EditorOptions,
  FieldDef,
  Issue,
  RuleAction,
  RuleDefinition,
  RuleSettings,
  Schedule,
  TestResult,
  TriggerDef,
} from '@/lib/api/automations.api';
import { issuesAt, operatorsFor, valueShape, variablesFor } from '@/lib/automations/quick-rules';
import { cn } from '@/lib/utils';
import { FieldLabel, MultiPick, Select, errorMessage, inputClass, textareaClass } from './shared';
import { CredentialSelect, HeadersInput, JsonBodyInput, PushToggle, TeamPicker, WhatsAppBubble, WhatsAppTemplateFields } from './message-parts';

// ------------------------------------------------------------------------------------------ conditions

function choicesFor(field: FieldDef | undefined, options: EditorOptions | null): Array<{ value: string; label: string }> | null {
  if (!field) return null;
  if (field.options) return field.options;
  if (field.type === 'user' || field.type === 'users') return (options?.members || []).map((m) => ({ value: m.id, label: m.name }));
  if (field.type === 'department') return (options?.departments || []).map((d) => ({ value: d.id, label: d.name }));
  return null;
}

export function ConditionRow({ catalog, trig, options, cond, index, count, issues, incompatible, onChange, onRemove, onDuplicate, onMove }: {
  catalog: Catalog;
  trig: TriggerDef | undefined;
  options: EditorOptions | null;
  cond: ConditionLeaf;
  index: number;
  count: number;
  issues: Issue[];
  incompatible: boolean;
  onChange: (c: ConditionLeaf) => void;
  onRemove: () => void;
  onDuplicate: () => void;
  onMove: (dir: -1 | 1) => void;
}) {
  const field = trig?.fields.find((f) => f.key === cond.field);
  const ops = operatorsFor(catalog, trig, field);
  const shape = valueShape(cond.operator);
  const choices = choicesFor(field, options);
  const setField = (key: string) => {
    const f = trig?.fields.find((x) => x.key === key);
    const nextOps = operatorsFor(catalog, trig, f);
    onChange({ id: cond.id, field: key, operator: nextOps[0] || '', value: undefined });
  };
  const setOp = (op: string) => {
    const keep = valueShape(op) === shape;
    onChange({ ...cond, operator: op, value: keep ? cond.value : undefined });
  };
  const n = (v: unknown) => (v === '' || v === undefined || v === null ? undefined : Number(v));
  const dateInput = (v: unknown, set: (x: string) => void, label: string) => (
    <div className="flex gap-1">
      <input type="date" aria-label={label} value={typeof v === 'string' && v !== 'TODAY' ? v.slice(0, 10) : ''} onChange={(e) => set(e.target.value)} className={inputClass} />
      <Button type="button" size="sm" variant={v === 'TODAY' ? 'secondary' : 'ghost'} onClick={() => set('TODAY')}>Today</Button>
    </div>
  );

  let valueEl: React.ReactNode = null;
  if (shape === 'one') {
    if (choices) valueEl = <Select ariaLabel="Value" value={String(cond.value ?? '')} onChange={(v) => onChange({ ...cond, value: v })} placeholder="Choose" options={choices} />;
    else if (field?.type === 'number') valueEl = <input type="number" aria-label="Value" value={String(cond.value ?? '')} onChange={(e) => onChange({ ...cond, value: n(e.target.value) })} className={inputClass} />;
    else if (field?.type === 'date') valueEl = dateInput(cond.value, (x) => onChange({ ...cond, value: x }), 'Date');
    else valueEl = <input aria-label="Value" value={String(cond.value ?? '')} onChange={(e) => onChange({ ...cond, value: e.target.value })} className={inputClass} placeholder="Value" />;
  } else if (shape === 'many') {
    const list = Array.isArray(cond.value) ? (cond.value as string[]) : [];
    valueEl = choices ? (
      <MultiPick ariaLabel="Values" value={list} onChange={(v) => onChange({ ...cond, value: v })} options={choices} />
    ) : (
      <input aria-label="Values" value={list.join(', ')} onChange={(e) => onChange({ ...cond, value: e.target.value.split(',').map((x) => x.trim()).filter(Boolean) })} className={inputClass} placeholder="Comma-separated values" />
    );
  } else if (shape === 'range') {
    const [lo, hi] = Array.isArray(cond.value) ? (cond.value as unknown[]) : [undefined, undefined];
    valueEl = field?.type === 'date' ? (
      <div className="grid gap-1 sm:grid-cols-2">
        {dateInput(lo, (x) => onChange({ ...cond, value: [x, hi] }), 'From')}
        {dateInput(hi, (x) => onChange({ ...cond, value: [lo, x] }), 'To')}
      </div>
    ) : (
      <div className="flex items-center gap-2">
        <input type="number" aria-label="From" value={String(lo ?? '')} onChange={(e) => onChange({ ...cond, value: [n(e.target.value), hi] })} className={inputClass} />
        <span className="text-xs text-muted-foreground">and</span>
        <input type="number" aria-label="To" value={String(hi ?? '')} onChange={(e) => onChange({ ...cond, value: [lo, n(e.target.value)] })} className={inputClass} />
      </div>
    );
  } else if (shape === 'days') {
    valueEl = (
      <div className="flex items-center gap-2">
        <input type="number" min={1} aria-label="Days" value={String(cond.value ?? '')} onChange={(e) => onChange({ ...cond, value: n(e.target.value) })} className={cn(inputClass, 'w-24')} />
        <span className="text-xs text-muted-foreground">days</span>
      </div>
    );
  }

  return (
    <div className={cn('rounded-lg border bg-surface p-2.5', incompatible ? 'border-warning/60' : 'border-border')}>
      <div className="grid gap-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1.2fr)_auto] xl:items-start">
        <Select ariaLabel={`Condition ${index + 1} field`} value={cond.field} onChange={setField} placeholder="Field" options={[
          ...(field || !cond.field ? [] : [{ value: cond.field, label: `${cond.field} (not available)`, disabled: true }]),
          ...(trig?.fields || []).map((f) => ({ value: f.key, label: f.label })),
        ]} />
        <Select ariaLabel={`Condition ${index + 1} operator`} value={cond.operator} onChange={setOp} disabled={!field} options={ops.map((o) => ({ value: o, label: catalog.operatorLabels[o] || o }))} />
        <div>{valueEl}</div>
        <div className="flex justify-end gap-0.5">
          <Button type="button" variant="ghost" size="icon" aria-label="Move up" disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp className="h-3.5 w-3.5" /></Button>
          <Button type="button" variant="ghost" size="icon" aria-label="Move down" disabled={index === count - 1} onClick={() => onMove(1)}><ArrowDown className="h-3.5 w-3.5" /></Button>
          <Button type="button" variant="ghost" size="icon" aria-label="Duplicate condition" onClick={onDuplicate}><Copy className="h-3.5 w-3.5" /></Button>
          <Button type="button" variant="ghost" size="icon" aria-label="Remove condition" onClick={onRemove}><Trash2 className="h-3.5 w-3.5" /></Button>
        </div>
      </div>
      {incompatible && <p className="mt-1.5 text-xs text-warning-foreground">This field does not exist for the new trigger. Change it or remove the condition; it is kept until you do.</p>}
      {issues.map((i, k) => <p key={k} className={cn('mt-1.5 text-xs', i.severity === 'ERROR' ? 'text-destructive' : 'text-muted-foreground')}>{i.message}</p>)}
    </div>
  );
}

// ------------------------------------------------------------------------------------------ variables

/** Searchable list of variables; inserts {{key}} into the focused text field. */
export function VariablePicker({ vars, onInsert }: { vars: Array<FieldDef & { group: string }>; onInsert: (key: string) => void }) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === 'Escape' : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    return () => { document.removeEventListener('mousedown', close); document.removeEventListener('keydown', close); };
  }, [open]);
  const shown = vars.filter((v) => `${v.label} ${v.key} ${v.group}`.toLowerCase().includes(q.toLowerCase()));
  const groups = Array.from(new Set(shown.map((v) => v.group)));
  return (
    <div ref={ref} className="relative">
      <Button type="button" size="sm" variant="ghost" aria-haspopup="listbox" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Braces className="h-3.5 w-3.5" aria-hidden />
        Insert value
      </Button>
      {open && (
        <div className="absolute right-0 z-30 mt-1 w-72 rounded-lg border border-border bg-surface-elevated p-1.5 shadow-popover">
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search values" aria-label="Search values" className={cn(inputClass, 'h-8')} />
          <div className="mt-1 max-h-64 overflow-y-auto" role="listbox" aria-label="Values">
            {!shown.length && <p className="px-2 py-2 text-xs text-muted-foreground">No values match.</p>}
            {groups.map((g) => (
              <div key={g} className="py-1">
                <p className="px-2 pb-0.5 text-[11px] text-muted-foreground">{g}</p>
                {shown.filter((v) => v.group === g).map((v) => (
                  <button key={v.key} type="button" role="option" aria-selected={false} onMouseDown={(e) => e.preventDefault()} onClick={() => { onInsert(v.key); setOpen(false); }}
                    className="flex w-full items-center justify-between gap-2 rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-surface-hover">
                    <span className="truncate">{v.label}</span>
                    <code className="shrink-0 font-mono text-[11px] text-muted-foreground">{v.key.split('.').slice(-1)[0]}</code>
                  </button>
                ))}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** Text field that shows {{variables}} as readable chips below it and accepts inserts at the cursor. */
function TemplatedInput({ id, value, onChange, multiline, vars }: { id: string; value: string; onChange: (v: string) => void; multiline?: boolean; vars: Array<FieldDef & { group: string }> }) {
  const ref = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const insert = (key: string) => {
    const el = ref.current;
    const token = `{{${key}}}`;
    if (!el) return onChange(`${value}${token}`);
    const start = el.selectionStart ?? value.length;
    const end = el.selectionEnd ?? value.length;
    onChange(value.slice(0, start) + token + value.slice(end));
    requestAnimationFrame(() => { el.focus(); el.setSelectionRange(start + token.length, start + token.length); });
  };
  const used = Array.from(value.matchAll(/\{\{\s*([a-zA-Z0-9_.-]+)\s*\}\}/g)).map((m) => m[1]);
  const known = new Map(vars.map((v) => [v.key, v.label]));
  return (
    <div className="space-y-1.5">
      <div className="flex items-start gap-1">
        {multiline ? (
          <textarea id={id} ref={ref} rows={3} value={value} onChange={(e) => onChange(e.target.value)} className={textareaClass} />
        ) : (
          <input id={id} ref={ref} value={value} onChange={(e) => onChange(e.target.value)} className={inputClass} />
        )}
        <VariablePicker vars={vars} onInsert={insert} />
      </div>
      {used.length > 0 && (
        <div className="flex flex-wrap gap-1">
          {Array.from(new Set(used)).map((k) => (
            <span key={k} className={cn('rounded-md border px-1.5 py-0.5 text-[11px]', known.has(k) ? 'border-border text-muted-foreground' : 'border-destructive/40 text-destructive')}>
              {known.get(k) || `${k} (not available)`}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------ actions

function ParamInput({ p, value, onChange, options, vars, id }: { p: ActionParam; value: unknown; onChange: (v: unknown) => void; options: EditorOptions | null; vars: Array<FieldDef & { group: string }>; id: string }) {
  const members = (options?.members || []).map((m) => ({ value: m.id, label: m.name }));
  switch (p.type) {
    case 'text':
    case 'longtext':
      return p.templated
        ? <TemplatedInput id={id} value={String(value ?? '')} onChange={onChange} multiline={p.type === 'longtext'} vars={vars} />
        : p.type === 'longtext'
          ? <textarea id={id} rows={3} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} className={textareaClass} />
          : <input id={id} value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} className={inputClass} />;
    case 'number':
    case 'duration':
      return <input id={id} type="number" min={p.type === 'duration' ? 1 : undefined} value={value === undefined || value === null ? '' : String(value)} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} className={cn(inputClass, 'w-40')} />;
    case 'enum':
    case 'recipient':
      return <Select id={id} value={String(value ?? '')} onChange={onChange} placeholder="Choose" options={p.options || []} />;
    case 'user':
      return <Select id={id} value={String(value ?? '')} onChange={onChange} placeholder="Choose a person" options={members} />;
    case 'users':
      return <MultiPick ariaLabel={p.label} value={Array.isArray(value) ? (value as string[]) : []} onChange={onChange} options={members} emptyText="No members" />;
    case 'status':
      return <Select id={id} value={String(value ?? '')} onChange={onChange} placeholder="Choose a status" options={(options?.statuses || []).map((s) => ({ value: s.id, label: s.name }))} />;
    case 'tasklist':
      return <Select id={id} value={String(value ?? '')} onChange={onChange} placeholder="Choose a task list" options={(options?.taskLists || []).map((l) => ({ value: l.id, label: l.name }))} />;
    case 'department':
      return <Select id={id} value={String(value ?? '')} onChange={onChange} placeholder="Choose a department" options={(options?.departments || []).map((d) => ({ value: d.id, label: d.name }))} />;
    case 'stringlist': {
      const text = Array.isArray(value) ? (value as string[]).join('\n') : String(value ?? '');
      return <textarea id={id} rows={4} value={text} onChange={(e) => onChange(e.target.value.split('\n'))} className={textareaClass} />;
    }
    case 'date':
      return <input id={id} type="datetime-local" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} className={inputClass} />;
    case 'team':
      return <TeamPicker id={id} value={String(value ?? '')} onChange={onChange} options={options} />;
    case 'channels':
      return <PushToggle value={value} onChange={onChange} />;
    case 'url':
      return <input id={id} type="url" inputMode="url" placeholder="https://" value={String(value ?? '')} onChange={(e) => onChange(e.target.value)} className={cn(inputClass, 'font-mono text-xs')} />;
    case 'http_method':
      return <Select id={id} value={String(value ?? 'POST')} onChange={onChange} options={p.options || []} className="w-32" />;
    case 'headers':
      return <HeadersInput value={value} onChange={onChange} />;
    case 'credential':
      return <CredentialSelect id={id} value={String(value ?? '')} onChange={onChange} />;
    case 'json':
      return <JsonBodyInput id={id} value={String(value ?? '')} onChange={onChange} vars={vars} />;
    default:
      return null;
  }
}

export function ActionCard({ catalog, def, options, action, index, count, issues, open, onToggle, onChange, onRemove, onDuplicate, onMove }: {
  catalog: Catalog;
  def: RuleDefinition;
  options: EditorOptions | null;
  action: RuleAction;
  index: number;
  count: number;
  issues: Issue[];
  open: boolean;
  onToggle: () => void;
  onChange: (a: RuleAction) => void;
  onRemove: () => void;
  onDuplicate: () => void;
  onMove: (dir: -1 | 1) => void;
}) {
  const ad: ActionDef | undefined = catalog.actions.find((a) => a.key === action.key);
  const vars = useMemo(() => variablesFor(catalog, def, index), [catalog, def, index]);
  const errors = issues.filter((i) => i.severity === 'ERROR');
  const set = (k: string, v: unknown) => onChange({ ...action, config: { ...action.config, [k]: v } });
  const isMessage = ['notify.in_app', 'notify.email', 'notify.whatsapp'].includes(action.key);
  const hidden = (k: string) =>
    (isMessage && k === 'userIds' && action.config.recipient !== 'USERS') ||
    (isMessage && k === 'teamId' && action.config.recipient !== 'TEAM') ||
    k === 'template' || k === 'params';
  return (
    <div className={cn('rounded-xl border bg-surface', errors.length ? 'border-destructive/40' : 'border-border')}>
      <div className="flex items-center gap-2 px-3 py-2.5">
        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-canvas font-mono text-xs text-muted-foreground">{index + 1}</span>
        <button type="button" onClick={onToggle} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-left">
          <span className="truncate text-[13px] font-medium text-foreground">{ad?.label || action.key}</span>
          {errors.length > 0 && !open && <span className="text-xs text-destructive">{errors.length} to fix</span>}
          <ChevronDown className={cn('ml-auto h-4 w-4 shrink-0 text-muted-foreground transition-transform', open && 'rotate-180')} aria-hidden />
        </button>
        <div className="flex shrink-0 gap-0.5">
          <Button type="button" variant="ghost" size="icon" aria-label="Move action up" disabled={index === 0} onClick={() => onMove(-1)}><ArrowUp className="h-3.5 w-3.5" /></Button>
          <Button type="button" variant="ghost" size="icon" aria-label="Move action down" disabled={index === count - 1} onClick={() => onMove(1)}><ArrowDown className="h-3.5 w-3.5" /></Button>
          <Button type="button" variant="ghost" size="icon" aria-label="Duplicate action" onClick={onDuplicate}><Copy className="h-3.5 w-3.5" /></Button>
          <Button type="button" variant="ghost" size="icon" aria-label="Remove action" onClick={onRemove}><Trash2 className="h-3.5 w-3.5" /></Button>
        </div>
      </div>
      {open && (
        <div className="space-y-3 border-t border-border-subtle px-3 py-3">
          {ad && <p className="text-xs text-muted-foreground">{ad.description}</p>}
          {(ad?.params || []).filter((p) => !hidden(p.key)).map((p) => {
            const id = `${action.id}-${p.key}`;
            const err = issuesAt(issues, `actions.${index}.${p.key}`)[0]?.message;
            if (p.type === 'whatsapp_sender') {
              const tErr = [...issuesAt(issues, `actions.${index}.template`), ...issuesAt(issues, `actions.${index}.params`)].map((i) => i.message);
              return (
                <div key={p.key} className="space-y-1.5">
                  <WhatsAppTemplateFields id={id} config={action.config} set={(patch) => onChange({ ...action, config: { ...action.config, ...patch } })} options={options} vars={vars} />
                  {tErr.map((m, k) => <p key={k} className="text-xs text-destructive">{m}</p>)}
                </div>
              );
            }
            return (
              <FieldLabel key={p.key} label={`${p.label}${p.required ? '' : ' (optional)'}`} htmlFor={id} hint={p.help} error={err}>
                <ParamInput id={id} p={p} value={action.config[p.key]} onChange={(v) => set(p.key, v)} options={options} vars={vars} />
              </FieldLabel>
            );
          })}
          {issues.filter((i) => i.path === `actions.${index}`).map((i, k) => (
            <p key={k} className={cn('text-xs', i.severity === 'ERROR' ? 'text-destructive' : 'text-muted-foreground')}>{i.message}</p>
          ))}
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------------------------------ trigger config

const DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export function ScheduleEditor({ value, timezone, onChange }: { value: Schedule | undefined; timezone: string; onChange: (s: Schedule) => void }) {
  const s: Schedule = value || { kind: 'DAILY', time: '09:00', timezone };
  const set = (patch: Partial<Schedule>) => onChange({ ...s, ...patch });
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <FieldLabel label="How often" htmlFor="sched-kind">
        <Select id="sched-kind" value={s.kind} onChange={(k) => set({ kind: k as Schedule['kind'], ...(k === 'WEEKLY' && !s.days?.length ? { days: [1] } : {}), ...(k === 'MONTHLY' && !s.dayOfMonth ? { dayOfMonth: 1 } : {}), ...(k !== 'ONCE' && !s.time ? { time: '09:00' } : {}) })}
          options={[{ value: 'ONCE', label: 'Once' }, { value: 'DAILY', label: 'Every day' }, { value: 'WEEKLY', label: 'Every week' }, { value: 'MONTHLY', label: 'Every month' }]} />
      </FieldLabel>
      {s.kind === 'ONCE' ? (
        <FieldLabel label="Date and time" htmlFor="sched-at" hint={`Time zone: ${s.timezone}`}>
          <input id="sched-at" type="datetime-local" value={s.at ? toLocalInput(s.at) : ''} onChange={(e) => set({ at: e.target.value ? new Date(e.target.value).toISOString() : undefined })} className={inputClass} />
        </FieldLabel>
      ) : (
        <FieldLabel label="Time" htmlFor="sched-time" hint={`Time zone: ${s.timezone}`}>
          <input id="sched-time" type="time" value={s.time || ''} onChange={(e) => set({ time: e.target.value })} className={inputClass} />
        </FieldLabel>
      )}
      {s.kind === 'WEEKLY' && (
        <div className="sm:col-span-2">
          <p className="mb-1.5 text-xs font-medium text-foreground">Days</p>
          <div className="flex flex-wrap gap-1" role="group" aria-label="Days">
            {DAYS.map((d, i) => {
              const on = s.days?.includes(i + 1);
              return (
                <button key={d} type="button" aria-pressed={on} onClick={() => set({ days: on ? s.days!.filter((x) => x !== i + 1) : [...(s.days || []), i + 1].sort() })}
                  className={cn('h-8 w-11 rounded-lg border text-xs', on ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-surface-hover')}>
                  {d}
                </button>
              );
            })}
          </div>
        </div>
      )}
      {s.kind === 'MONTHLY' && (
        <FieldLabel label="Day of month" htmlFor="sched-dom" hint="Past the end of a month, the last day is used.">
          <input id="sched-dom" type="number" min={1} max={31} value={s.dayOfMonth ?? ''} onChange={(e) => set({ dayOfMonth: Number(e.target.value) })} className={cn(inputClass, 'w-24')} />
        </FieldLabel>
      )}
    </div>
  );
}
const toLocalInput = (iso: string) => {
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

// ------------------------------------------------------------------------------------------ settings

export function SettingsPanel({ value, onChange, issues }: { value: RuleSettings; onChange: (s: RuleSettings) => void; issues: Issue[] }) {
  const set = (patch: Partial<RuleSettings>) => onChange({ ...value, ...patch });
  const num = (v: string) => (v === '' ? null : Number(v));
  const err = (k: string) => issuesAt(issues, `settings.${k}`)[0]?.message;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <FieldLabel label="Start the actions" htmlFor="set-delay" hint="Minutes after the trigger. 0 runs them straight away." error={err('delayMinutes')}>
        <input id="set-delay" type="number" min={0} value={value.delayMinutes} onChange={(e) => set({ delayMinutes: Number(e.target.value) || 0 })} className={cn(inputClass, 'w-32')} />
      </FieldLabel>
      <FieldLabel label="If an action fails" htmlFor="set-fail">
        <Select id="set-fail" value={value.onFailure} onChange={(v) => set({ onFailure: v as RuleSettings['onFailure'] })} options={[{ value: 'STOP', label: 'Stop the remaining actions' }, { value: 'CONTINUE', label: 'Carry on with the next action' }]} />
      </FieldLabel>
      <FieldLabel label="Retries for temporary errors" htmlFor="set-retry" hint="0 to 5. Finished actions are never repeated." error={err('maxRetries')}>
        <input id="set-retry" type="number" min={0} max={5} value={value.maxRetries} onChange={(e) => set({ maxRetries: Number(e.target.value) || 0 })} className={cn(inputClass, 'w-32')} />
      </FieldLabel>
      <FieldLabel label="Cooldown per record (minutes)" htmlFor="set-cool" hint="Do not run again for the same task, idea or approval within this time." error={err('cooldownMinutes')}>
        <input id="set-cool" type="number" min={0} value={value.cooldownMinutes} onChange={(e) => set({ cooldownMinutes: Number(e.target.value) || 0 })} className={cn(inputClass, 'w-32')} />
      </FieldLabel>
      <FieldLabel label="Most runs per hour" htmlFor="set-hour" hint="Empty for no hourly limit." error={err('maxRunsPerHour')}>
        <input id="set-hour" type="number" min={1} value={value.maxRunsPerHour ?? ''} onChange={(e) => set({ maxRunsPerHour: num(e.target.value) })} className={cn(inputClass, 'w-32')} />
      </FieldLabel>
      <FieldLabel label="Most runs per day" htmlFor="set-day" hint="Empty for no daily limit." error={err('maxRunsPerDay')}>
        <input id="set-day" type="number" min={1} value={value.maxRunsPerDay ?? ''} onChange={(e) => set({ maxRunsPerDay: num(e.target.value) })} className={cn(inputClass, 'w-32')} />
      </FieldLabel>
      <FieldLabel label="Stop running after (optional)" htmlFor="set-exp" hint="The rule turns itself off at this time." error={err('expiresAt')}>
        <input id="set-exp" type="datetime-local" value={value.expiresAt ? toLocalInput(value.expiresAt) : ''} onChange={(e) => set({ expiresAt: e.target.value ? new Date(e.target.value).toISOString() : null })} className={inputClass} />
      </FieldLabel>
    </div>
  );
}

// ------------------------------------------------------------------------------------------ test

export function TestDialog({ open, onClose, trig, def, run }: {
  open: boolean;
  onClose: () => void;
  trig: TriggerDef | undefined;
  def: RuleDefinition;
  run: (body: { resourceId?: string; sample?: Record<string, unknown>; changed?: string[]; definition: RuleDefinition }) => Promise<TestResult>;
}) {
  const [mode, setMode] = useState<'sample' | 'record' | 'json'>('sample');
  const [sample, setSample] = useState<Record<string, unknown>>({});
  const [json, setJson] = useState('{}');
  const [resourceId, setResourceId] = useState('');
  const [result, setResult] = useState<TestResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fields = (trig?.fields || []).filter((f) => f.type !== 'users');

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      let body: Parameters<typeof run>[0] = { definition: def };
      if (mode === 'record') body = { ...body, resourceId: resourceId.trim() };
      else if (mode === 'json') {
        const parsed = JSON.parse(json);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Use a JSON object such as {"task.priority": "HIGH"}.');
        body = { ...body, sample: parsed };
      } else body = { ...body, sample };
      setResult(await run(body));
    } catch (e) {
      setError(e instanceof SyntaxError ? 'That is not valid JSON.' : errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onClose={onClose} variant="side" title="Test this rule" description="A dry run: nothing is sent, created or changed." className="max-w-xl">
      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-[13px]">
        <div className="flex gap-1" role="tablist" aria-label="Test data">
          {(['sample', ...(trig?.resourceType !== 'none' ? ['record'] : []), 'json'] as Array<typeof mode>).map((m) => (
            <button key={m} type="button" role="tab" aria-selected={mode === m} onClick={() => setMode(m)}
              className={cn('h-8 rounded-lg px-3 text-xs', mode === m ? 'bg-surface-active text-foreground' : 'text-muted-foreground hover:bg-surface-hover')}>
              {m === 'sample' ? 'Sample values' : m === 'record' ? `A real ${trig?.resourceType}` : 'JSON'}
            </button>
          ))}
        </div>
        {mode === 'sample' && (
          <div className="grid gap-3 sm:grid-cols-2">
            {fields.map((f) => (
              <FieldLabel key={f.key} label={f.label} htmlFor={`t-${f.key}`}>
                {f.options ? (
                  <Select id={`t-${f.key}`} value={String(sample[f.key] ?? '')} onChange={(v) => setSample({ ...sample, [f.key]: v || undefined })} placeholder="Empty" options={f.options} />
                ) : f.type === 'boolean' ? (
                  <Select id={`t-${f.key}`} value={sample[f.key] === undefined ? '' : String(sample[f.key])} onChange={(v) => setSample({ ...sample, [f.key]: v === '' ? undefined : v === 'true' })} placeholder="Empty" options={[{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]} />
                ) : (
                  <input id={`t-${f.key}`} type={f.type === 'date' ? 'date' : f.type === 'number' ? 'number' : 'text'} value={String(sample[f.key] ?? '')} onChange={(e) => setSample({ ...sample, [f.key]: e.target.value || undefined })} className={inputClass} />
                )}
              </FieldLabel>
            ))}
            {!fields.length && <p className="text-muted-foreground">This trigger has no values to set.</p>}
          </div>
        )}
        {mode === 'record' && (
          <FieldLabel label={`${trig?.resourceType === 'task' ? 'Task' : trig?.resourceType === 'idea' ? 'Idea' : 'Approval'} ID`} htmlFor="t-record" hint="Read only. The rule sees the record as it is now.">
            <input id="t-record" value={resourceId} onChange={(e) => setResourceId(e.target.value)} className={cn(inputClass, 'font-mono text-xs')} placeholder="00000000-0000-0000-0000-000000000000" />
          </FieldLabel>
        )}
        {mode === 'json' && (
          <FieldLabel label="Values as JSON" htmlFor="t-json" hint="Keys are field names, for example task.priority.">
            <textarea id="t-json" rows={6} value={json} onChange={(e) => setJson(e.target.value)} className={cn(textareaClass, 'font-mono text-xs')} spellCheck={false} />
          </FieldLabel>
        )}
        <Button onClick={go} loading={busy}>Run test</Button>
        {error && <p className="text-destructive">{error}</p>}
        {result && (
          <div className="space-y-4 border-t border-border pt-4">
            <p className="text-xs text-muted-foreground">Simulated. Nothing was sent, created or charged.{result.runId ? ' Saved to Run history as a test run.' : ''}</p>
            <p className={cn('font-medium', result.matched ? 'text-foreground' : 'text-muted-foreground')}>{result.summary}</p>
            {result.conditions.length > 0 && (
              <ul className="space-y-1">
                {result.conditions.map((c, i) => (
                  <li key={`${c.id}${i}`} className="flex gap-2">
                    {c.passed ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" aria-label="Passed" /> : <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" aria-label="Did not pass" />}
                    <span>{c.reason}</span>
                  </li>
                ))}
              </ul>
            )}
            <ol className="space-y-2">
              {result.actions.map((a, i) => (
                <li key={a.id} className="rounded-lg border border-border p-2.5">
                  <p className="font-medium">{i + 1}. {a.label} <span className="font-normal text-muted-foreground">· {a.wouldRun ? 'would run (simulated)' : 'would not run'}</span></p>
                  {a.recipients !== null && <p className="text-xs text-muted-foreground">{a.recipients} {a.recipients === 1 ? 'person' : 'people'} would receive it{a.usage ? ` · ${a.usage.channel}: about ${a.usage.messages} message${a.usage.messages === 1 ? '' : 's'}${a.usage.withPhone !== undefined && a.usage.withPhone < a.recipients ? ` (${a.recipients - a.usage.withPhone} without a phone number are skipped)` : ''} · platform charge: ${a.usage.platformCharge.toLowerCase()}` : ''}</p>}
                  {a.preview && <div className="mt-2"><WhatsAppBubble body={a.preview} values={[]} /></div>}
                  {Object.entries(a.filled).filter(([k, v]) => typeof v === 'string' && v && !['recipient', 'mode', 'taskListId', 'statusId', 'priority', 'connectionId', 'credentialId', 'teamId', 'method'].includes(k)).map(([k, v]) => (
                    <p key={k} className="mt-0.5 text-xs"><span className="text-muted-foreground">{k}: </span>{String(v)}</p>
                  ))}
                  {a.missingVariables.length > 0 && <p className="mt-0.5 text-xs text-warning-foreground">Empty values: {a.missingVariables.join(', ')}</p>}
                  {a.problems.map((p, k) => <p key={k} className="mt-0.5 text-xs text-destructive">{p}</p>)}
                </li>
              ))}
            </ol>
          </div>
        )}
      </div>
    </Dialog>
  );
}
