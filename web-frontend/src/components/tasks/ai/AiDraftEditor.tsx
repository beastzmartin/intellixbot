'use client';

import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, AlertTriangle, ChevronDown, Info, ListChecks, Loader2, Plus, RefreshCw, Undo2, Wand2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { AiTaskContext, AssistAction, DraftProof, DraftSection, DraftWarning, Priority, RecurrenceType, TaskDraft } from '@/lib/api/ai-tasks.api';
import { PROOF_KEYS } from '@/lib/api/ai-tasks.api';

const PROOF_OPTIONS = [
  ['photo', 'Photo'],
  ['beforeAfter', 'Before & after photos'],
  ['location', 'On-site location'],
  ['signature', 'Signature'],
  ['note', 'Written note'],
  ['approval', 'Manager approval'],
] as const;
const EMPTY_PROOF: DraftProof = { photo: false, beforeAfter: false, location: false, signature: false, note: false, approval: false };
import { SECTION_LABELS, TRANSLATE_TARGETS, priorityLabel } from '@/lib/tasks/ai-task-creator';
import { cn } from '@/lib/utils';

const inputCls =
  'h-9 w-full rounded-lg border border-border bg-input px-2.5 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const labelCls = 'mb-1 block text-xs font-medium text-muted-foreground';

export interface DraftEditorProps {
  draft: TaskDraft;
  ctx: AiTaskContext;
  others: TaskDraft[];
  busy: boolean;
  onChange: (next: TaskDraft, field?: string) => void;
  onAssist: (action: AssistAction, input: { text?: string; targetLanguage?: string }) => Promise<string | null>;
  onSuggest: (kind: 'checklist' | 'subtasks') => Promise<void>;
  onRegenerate: (sections: DraftSection[], feedback: string) => Promise<void>;
}

/** Small popover menu that closes on outside click and Escape. */
function Menu({ label, icon, children, align = 'right', disabled }: { label: string; icon: React.ReactNode; children: (close: () => void) => React.ReactNode; align?: 'left' | 'right'; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => !box.current?.contains(e.target as Node) && setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [open]);
  return (
    <div ref={box} className="relative">
      <button
        type="button"
        disabled={disabled}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground disabled:opacity-50"
      >
        {icon}
        {label}
        <ChevronDown className="h-3 w-3" strokeWidth={1.5} />
      </button>
      {open && (
        <div role="menu" className={cn('absolute top-8 z-30 min-w-[200px] rounded-xl border border-border bg-surface-elevated p-1 shadow-popover', align === 'right' ? 'right-0' : 'left-0')}>
          {children(() => setOpen(false))}
        </div>
      )}
    </div>
  );
}

const menuItem = 'flex w-full items-center rounded-lg px-2.5 py-1.5 text-left text-[13px] text-foreground hover:bg-surface-hover';

/** AI actions on one text field, with undo of the last change. */
function TextActions({ value, onApply, onAssist, allowExpand, disabled }: { value: string; onApply: (v: string) => void; onAssist: DraftEditorProps['onAssist']; allowExpand: boolean; disabled: boolean }) {
  const [running, setRunning] = useState<string | null>(null);
  const [undo, setUndo] = useState<string | null>(null);
  const run = async (action: AssistAction, targetLanguage?: string) => {
    if (!value.trim()) return;
    setRunning(action);
    const before = value;
    const out = await onAssist(action, { text: value, targetLanguage });
    setRunning(null);
    if (out !== null && out !== before) {
      setUndo(before);
      onApply(out);
    }
  };
  return (
    <div className="flex items-center gap-0.5">
      {running && <Loader2 className="h-3.5 w-3.5 animate-spin text-muted-foreground" strokeWidth={1.5} aria-label="Working" />}
      {undo !== null && !running && (
        <button type="button" onClick={() => { onApply(undo); setUndo(null); }} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs text-muted-foreground hover:bg-surface-hover hover:text-foreground">
          <Undo2 className="h-3 w-3" strokeWidth={1.5} />
          Undo
        </button>
      )}
      <Menu label="AI" icon={<Wand2 className="h-3 w-3" strokeWidth={1.5} />} disabled={disabled || Boolean(running) || !value.trim()}>
        {(close) => (
          <>
            {(
              [
                ['improve', 'Improve'],
                ...(allowExpand ? [['expand', 'Expand']] : []),
                ['shorten', 'Shorten'],
                ['fix_grammar', 'Fix grammar'],
              ] as Array<[AssistAction, string]>
            ).map(([a, l]) => (
              <button key={a} type="button" role="menuitem" className={menuItem} onClick={() => { close(); void run(a); }}>
                {l}
              </button>
            ))}
            <div className="my-1 border-t border-border" />
            <p className="px-2.5 pb-1 pt-0.5 text-[11px] text-muted-foreground">Translate to</p>
            <div className="grid grid-cols-2 gap-0.5">
              {TRANSLATE_TARGETS.slice(0, 6).map((t) => (
                <button key={t} type="button" role="menuitem" className={menuItem} onClick={() => { close(); void run('translate', t); }}>
                  {t}
                </button>
              ))}
            </div>
          </>
        )}
      </Menu>
    </div>
  );
}

/** Editable list of short lines (objectives, deliverables, criteria, checklist). */
function ListEditor({ items, onChange, placeholder, max }: { items: string[]; onChange: (v: string[]) => void; placeholder: string; max: number }) {
  const [draft, setDraft] = useState('');
  const add = () => {
    const v = draft.trim();
    if (!v || items.length >= max) return;
    onChange([...items, v]);
    setDraft('');
  };
  return (
    <div className="space-y-1.5">
      {items.map((it, i) => (
        <div key={i} className="flex items-center gap-1.5">
          <input
            value={it}
            aria-label={`${placeholder} ${i + 1}`}
            onChange={(e) => onChange(items.map((x, j) => (j === i ? e.target.value : x)))}
            onBlur={(e) => !e.target.value.trim() && onChange(items.filter((_, j) => j !== i))}
            className={cn(inputCls, 'h-8')}
          />
          <button type="button" aria-label={`Remove ${it}`} onClick={() => onChange(items.filter((_, j) => j !== i))} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-hover hover:text-foreground">
            <X className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
        </div>
      ))}
      {items.length < max && (
        <div className="flex items-center gap-1.5">
          <input
            value={draft}
            placeholder={`Add ${placeholder.toLowerCase()}`}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                add();
              }
            }}
            className={cn(inputCls, 'h-8')}
          />
          <button type="button" aria-label={`Add ${placeholder.toLowerCase()}`} onClick={add} disabled={!draft.trim()} className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-surface-hover disabled:opacity-40">
            <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
          </button>
        </div>
      )}
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="border-t border-border pt-3">
      <div className="mb-2 flex min-h-7 items-center justify-between gap-2">
        <h4 className="text-[13px] font-medium text-foreground">{title}</h4>
        {action}
      </div>
      {children}
    </section>
  );
}

export function WarningList({ warnings }: { warnings: DraftWarning[] }) {
  if (!warnings.length) return null;
  const order = { error: 0, warning: 1, info: 2 } as const;
  return (
    <ul className="space-y-1" aria-label="Things to check">
      {[...warnings].sort((a, b) => order[a.severity] - order[b.severity]).map((w, i) => {
        const Icon = w.severity === 'error' ? AlertCircle : w.severity === 'warning' ? AlertTriangle : Info;
        return (
          <li key={`${w.code}-${i}`} className={cn('flex items-start gap-1.5 text-xs', w.severity === 'error' ? 'text-destructive' : w.severity === 'warning' ? 'text-warning' : 'text-muted-foreground')}>
            <Icon className="mt-px h-3.5 w-3.5 shrink-0" strokeWidth={1.5} aria-hidden />
            <span>
              <span className="sr-only">{w.severity === 'error' ? 'Must fix: ' : w.severity === 'warning' ? 'Check: ' : 'Note: '}</span>
              {w.message}
            </span>
          </li>
        );
      })}
    </ul>
  );
}

function MemberPicker({ value, onChange, members, canAssign }: { value: string[]; onChange: (v: string[]) => void; members: AiTaskContext['members']; canAssign: boolean }) {
  const [q, setQ] = useState('');
  const options = members.filter((m) => (canAssign || m.isSelf) && m.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div>
      <div className="mb-1.5 flex flex-wrap gap-1">
        {value.map((id) => {
          const m = members.find((x) => x.id === id);
          return (
            <span key={id} className="inline-flex h-7 items-center gap-1 rounded-md border border-border bg-surface px-2 text-xs text-foreground">
              {m?.name || 'Unknown member'}
              <button type="button" aria-label={`Remove ${m?.name || 'member'}`} onClick={() => onChange(value.filter((x) => x !== id))} className="text-muted-foreground hover:text-foreground">
                <X className="h-3 w-3" strokeWidth={1.5} />
              </button>
            </span>
          );
        })}
        {!value.length && <span className="text-xs text-muted-foreground">Nobody yet</span>}
      </div>
      <Menu label="Add people" icon={<Plus className="h-3 w-3" strokeWidth={1.5} />} align="left">
        {(close) => (
          <div className="w-64">
            <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search members" className={cn(inputCls, 'mb-1 h-8')} />
            <div className="max-h-56 overflow-y-auto">
              {options.map((m) => {
                const on = value.includes(m.id);
                return (
                  <button
                    key={m.id}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={on}
                    className={cn(menuItem, 'justify-between gap-2')}
                    onClick={() => onChange(on ? value.filter((x) => x !== m.id) : [...value, m.id])}
                  >
                    <span className="min-w-0">
                      <span className="block truncate">{m.name}{m.isSelf ? ' (you)' : ''}</span>
                      {m.detail && <span className="block truncate text-[11px] text-muted-foreground">{m.detail}</span>}
                    </span>
                    {on && <span className="text-xs text-primary">Added</span>}
                  </button>
                );
              })}
              {!options.length && <p className="px-2.5 py-2 text-xs text-muted-foreground">No matching members.</p>}
            </div>
            <div className="mt-1 border-t border-border pt-1 text-right">
              <button type="button" className="rounded-md px-2 py-1 text-xs text-muted-foreground hover:text-foreground" onClick={close}>
                Done
              </button>
            </div>
          </div>
        )}
      </Menu>
    </div>
  );
}

function CustomFieldInput({ field, value, onChange }: { field: AiTaskContext['customFields'][number]; value: string; onChange: (v: string) => void }) {
  const id = `cf-${field.id}`;
  const label = (
    <label htmlFor={id} className={labelCls}>
      {field.name}
      {field.isRequired && <span className="text-destructive"> *</span>}
    </label>
  );
  switch (field.fieldType) {
    case 'SINGLE_SELECT':
      return (
        <div>
          {label}
          <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
            <option value="">Not set</option>
            {field.options.map((o) => (
              <option key={o.key} value={o.key}>{o.label}</option>
            ))}
          </select>
        </div>
      );
    case 'MULTI_SELECT': {
      let picked: string[] = [];
      try {
        picked = value ? JSON.parse(value) : [];
      } catch {
        picked = [];
      }
      return (
        <fieldset>
          <legend className={labelCls}>{field.name}{field.isRequired && <span className="text-destructive"> *</span>}</legend>
          <div className="flex flex-wrap gap-1">
            {field.options.map((o) => {
              const on = picked.includes(o.key);
              return (
                <button key={o.key} type="button" aria-pressed={on} onClick={() => {
                  const next = on ? picked.filter((k) => k !== o.key) : [...picked, o.key];
                  onChange(next.length ? JSON.stringify(next) : '');
                }} className={cn('h-7 rounded-md border px-2 text-xs', on ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-surface-hover')}>
                  {o.label}
                </button>
              );
            })}
          </div>
        </fieldset>
      );
    }
    case 'CHECKBOX':
    case 'BOOLEAN_YES_NO':
      return (
        <div>
          {label}
          <select id={id} value={value} onChange={(e) => onChange(e.target.value)} className={inputCls}>
            <option value="">Not set</option>
            <option value="true">Yes</option>
            <option value="false">No</option>
          </select>
        </div>
      );
    case 'DATE':
      return <div>{label}<input id={id} type="date" value={value} onChange={(e) => onChange(e.target.value)} className={inputCls} /></div>;
    case 'NUMBER':
    case 'DECIMAL':
    case 'CURRENCY':
    case 'PERCENTAGE':
    case 'RATING':
    case 'DURATION':
      return <div>{label}<input id={id} type="number" inputMode="decimal" value={value} onChange={(e) => onChange(e.target.value)} className={inputCls} /></div>;
    default:
      return <div>{label}<input id={id} value={value} onChange={(e) => onChange(e.target.value)} className={inputCls} /></div>;
  }
}

/** Everything a person can change about one drafted task before it is created. */
export function AiDraftEditor({ draft: d, ctx, others, busy, onChange, onAssist, onSuggest, onRegenerate }: DraftEditorProps) {
  const set = <K extends keyof TaskDraft>(key: K, value: TaskDraft[K], field: string = String(key)) => onChange({ ...d, [key]: value }, field);
  const [regenSections, setRegenSections] = useState<DraftSection[]>([]);
  const [feedback, setFeedback] = useState('');
  const [suggesting, setSuggesting] = useState<'checklist' | 'subtasks' | null>(null);
  const [newTag, setNewTag] = useState('');
  const fieldValue = (id: string) => d.customFieldValues.find((v) => v.customFieldId === id)?.value || '';
  const setFieldValue = (id: string, value: string) =>
    onChange({ ...d, customFieldValues: [...d.customFieldValues.filter((v) => v.customFieldId !== id), ...(value.trim() ? [{ customFieldId: id, value }] : [])] }, `customField:${id}`);
  const suggest = async (kind: 'checklist' | 'subtasks') => {
    setSuggesting(kind);
    await onSuggest(kind);
    setSuggesting(null);
  };
  const canImprove = ctx.features?.improve?.available !== false;
  const canBreakdown = ctx.features?.breakdown?.available !== false;
  const errorsFor = (field: string) => d.warnings.some((w) => w.field === field && w.severity === 'error');

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-end gap-1">
        <Menu label="Regenerate" icon={<RefreshCw className="h-3 w-3" strokeWidth={1.5} />} disabled={busy}>
          {(close) => (
            <div className="w-72 p-1.5">
              <p className="mb-1.5 text-xs text-muted-foreground">Write these parts again. Everything else stays as it is.</p>
              <div className="space-y-0.5">
                {(Object.keys(SECTION_LABELS) as DraftSection[]).map((s) => (
                  <label key={s} className="flex cursor-pointer items-center gap-2 rounded-md px-1.5 py-1 text-[13px] hover:bg-surface-hover">
                    <input type="checkbox" checked={regenSections.includes(s)} onChange={(e) => setRegenSections(e.target.checked ? [...regenSections, s] : regenSections.filter((x) => x !== s))} />
                    {SECTION_LABELS[s]}
                  </label>
                ))}
              </div>
              <input value={feedback} onChange={(e) => setFeedback(e.target.value)} maxLength={500} placeholder="What should change? (optional)" className={cn(inputCls, 'mt-2 h-8')} />
              <Button
                type="button"
                size="sm"
                className="mt-2 w-full"
                disabled={!regenSections.length}
                onClick={() => {
                  close();
                  void onRegenerate(regenSections, feedback).then(() => {
                    setRegenSections([]);
                    setFeedback('');
                  });
                }}
              >
                Regenerate {regenSections.length ? regenSections.length : ''} part{regenSections.length === 1 ? '' : 's'}
              </Button>
            </div>
          )}
        </Menu>
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between">
          <label htmlFor={`title-${d.ref}`} className="text-xs font-medium text-muted-foreground">Title</label>
          {canImprove && <TextActions value={d.title} onApply={(v) => set('title', v.replace(/\s+/g, ' ').slice(0, 255))} onAssist={onAssist} allowExpand={false} disabled={busy} />}
        </div>
        <input id={`title-${d.ref}`} value={d.title} maxLength={255} onChange={(e) => set('title', e.target.value)} aria-invalid={errorsFor('title')} className={cn(inputCls, errorsFor('title') && 'border-destructive')} />
      </div>

      <div>
        <div className="mb-1 flex items-center justify-between">
          <label htmlFor={`desc-${d.ref}`} className="text-xs font-medium text-muted-foreground">Description</label>
          {canImprove && <TextActions value={d.description} onApply={(v) => set('description', v.slice(0, 8000))} onAssist={onAssist} allowExpand disabled={busy} />}
        </div>
        <textarea id={`desc-${d.ref}`} value={d.description} maxLength={8000} rows={4} onChange={(e) => set('description', e.target.value)} className={cn(inputCls, 'h-auto py-2 leading-relaxed')} />
      </div>

      <Section title="Objectives, deliverables and acceptance criteria">
        <div className="grid gap-3 md:grid-cols-3">
          <div><p className={labelCls}>Objectives</p><ListEditor items={d.objectives} onChange={(v) => set('objectives', v)} placeholder="Objective" max={8} /></div>
          <div><p className={labelCls}>Deliverables</p><ListEditor items={d.deliverables} onChange={(v) => set('deliverables', v)} placeholder="Deliverable" max={8} /></div>
          <div><p className={labelCls}>Acceptance criteria</p><ListEditor items={d.acceptanceCriteria} onChange={(v) => set('acceptanceCriteria', v)} placeholder="Criterion" max={10} /></div>
        </div>
      </Section>

      <Section title="People and place">
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <p className={labelCls}>Assignees</p>
            <MemberPicker value={d.assigneeIds} onChange={(v) => set('assigneeIds', v)} members={ctx.members} canAssign={ctx.capabilities.canAssign} />
          </div>
          <div>
            <label htmlFor={`project-${d.ref}`} className={labelCls}>Project</label>
            <select id={`project-${d.ref}`} value={d.projectId || ''} onChange={(e) => set('projectId', e.target.value || null)} className={cn(inputCls, errorsFor('projectId') && 'border-destructive')}>
              <option value="">No project (My tasks)</option>
              {ctx.projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={`dept-${d.ref}`} className={labelCls}>Department</label>
            <select id={`dept-${d.ref}`} value={d.departmentId || ''} onChange={(e) => set('departmentId', e.target.value || null)} className={inputCls}>
              <option value="">No department</option>
              {ctx.departments.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            </select>
          </div>
        </div>
      </Section>

      <Section title="Schedule and priority">
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <div>
            <label htmlFor={`prio-${d.ref}`} className={labelCls}>Priority</label>
            <select id={`prio-${d.ref}`} value={d.priority} onChange={(e) => set('priority', e.target.value as Priority)} className={inputCls}>
              {ctx.priorities.map((p) => <option key={p} value={p}>{priorityLabel(p)}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={`type-${d.ref}`} className={labelCls}>Type</label>
            <select id={`type-${d.ref}`} value={d.taskType} onChange={(e) => set('taskType', e.target.value)} className={inputCls}>
              {ctx.taskTypes.map((t) => <option key={t} value={t}>{t.charAt(0) + t.slice(1).toLowerCase()}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor={`start-${d.ref}`} className={labelCls}>Start</label>
            <input id={`start-${d.ref}`} type="date" value={d.startDate || ''} onChange={(e) => set('startDate', e.target.value || null)} className={cn(inputCls, errorsFor('startDate') && 'border-destructive')} />
          </div>
          <div>
            <label htmlFor={`due-${d.ref}`} className={labelCls}>Deadline</label>
            <input id={`due-${d.ref}`} type="date" value={d.dueDate || ''} onChange={(e) => onChange({ ...d, dueDate: e.target.value || null, dueTime: e.target.value ? d.dueTime : null }, 'dueDate')} className={cn(inputCls, errorsFor('dueDate') && 'border-destructive')} />
          </div>
          <div>
            <label htmlFor={`time-${d.ref}`} className={labelCls}>Time</label>
            <input id={`time-${d.ref}`} type="time" value={d.dueTime || ''} disabled={!d.dueDate} onChange={(e) => set('dueTime', e.target.value || null)} className={inputCls} />
            {d.dueDate && !d.dueTime && <p className="mt-1 text-[11px] text-muted-foreground">Default {ctx.defaultDueTime}</p>}
          </div>
          <div>
            <label htmlFor={`est-${d.ref}`} className={labelCls}>Estimate (hours)</label>
            <input
              id={`est-${d.ref}`}
              type="number"
              min={0}
              step={0.25}
              value={d.estimatedMinutes ? String(Math.round((d.estimatedMinutes / 60) * 100) / 100) : ''}
              onChange={(e) => {
                const h = Number(e.target.value);
                set('estimatedMinutes', e.target.value && h > 0 ? Math.min(10080, Math.max(5, Math.round(h * 60))) : null);
              }}
              className={inputCls}
            />
          </div>
          <div className="col-span-2">
            <label htmlFor={`repeat-${d.ref}`} className={labelCls}>Repeat</label>
            <div className="flex gap-1.5">
              <select
                id={`repeat-${d.ref}`}
                value={d.recurrence?.type || ''}
                onChange={(e) =>
                  set('recurrence', e.target.value ? { type: e.target.value as RecurrenceType, interval: d.recurrence?.interval || 1, daysOfWeek: d.recurrence?.daysOfWeek || [], dayOfMonth: d.recurrence?.dayOfMonth ?? null, endDate: d.recurrence?.endDate ?? null, count: d.recurrence?.count ?? null } : null)
                }
                className={inputCls}
              >
                <option value="">Does not repeat</option>
                {ctx.recurrenceTypes.map((t) => <option key={t} value={t}>{{ DAILY: 'Daily', WEEKDAYS: 'Every weekday', WEEKLY: 'Weekly', MONTHLY: 'Monthly', YEARLY: 'Yearly' }[t]}</option>)}
              </select>
              {d.recurrence && d.recurrence.type !== 'WEEKDAYS' && (
                <input aria-label="Repeat every" type="number" min={1} max={365} value={d.recurrence.interval} onChange={(e) => set('recurrence', { ...d.recurrence!, interval: Math.min(365, Math.max(1, Number(e.target.value) || 1)) })} className={cn(inputCls, 'w-20')} />
              )}
            </div>
          </div>
        </div>
        {d.recurrence?.type === 'WEEKLY' && (
          <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Repeat on">
            {ctx.weekdays.map((w) => {
              const on = d.recurrence!.daysOfWeek.includes(w);
              return (
                <button key={w} type="button" aria-pressed={on} onClick={() => set('recurrence', { ...d.recurrence!, daysOfWeek: on ? d.recurrence!.daysOfWeek.filter((x) => x !== w) : [...d.recurrence!.daysOfWeek, w] })} className={cn('h-7 w-11 rounded-md border text-xs', on ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-surface-hover')}>
                  {w.charAt(0) + w.slice(1).toLowerCase()}
                </button>
              );
            })}
          </div>
        )}
        {d.recurrence && (
          <div className="mt-2 grid grid-cols-2 gap-3 md:grid-cols-4">
            <div>
              <label htmlFor={`until-${d.ref}`} className={labelCls}>Until</label>
              <input id={`until-${d.ref}`} type="date" value={d.recurrence.endDate || ''} onChange={(e) => set('recurrence', { ...d.recurrence!, endDate: e.target.value || null, count: e.target.value ? null : d.recurrence!.count })} className={inputCls} />
            </div>
            <div>
              <label htmlFor={`count-${d.ref}`} className={labelCls}>Or times</label>
              <input id={`count-${d.ref}`} type="number" min={1} max={500} value={d.recurrence.count || ''} onChange={(e) => set('recurrence', { ...d.recurrence!, count: e.target.value ? Math.min(500, Math.max(1, Number(e.target.value))) : null, endDate: e.target.value ? null : d.recurrence!.endDate })} className={inputCls} />
            </div>
          </div>
        )}
      </Section>

      <Section
        title="Checklist"
        action={
          canBreakdown ? (
          <button type="button" onClick={() => suggest('checklist')} disabled={busy || Boolean(suggesting) || !d.title.trim()} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-surface-hover hover:text-foreground disabled:opacity-50">
            {suggesting === 'checklist' ? <Loader2 className="h-3 w-3 animate-spin" strokeWidth={1.5} /> : <ListChecks className="h-3 w-3" strokeWidth={1.5} />}
            Generate checklist
          </button>
          ) : undefined
        }
      >
        <ListEditor items={d.checklist} onChange={(v) => set('checklist', v)} placeholder="Checklist item" max={30} />
      </Section>

      <Section
        title="Subtasks"
        action={
          canBreakdown ? (
          <button type="button" onClick={() => suggest('subtasks')} disabled={busy || Boolean(suggesting) || !d.title.trim()} className="inline-flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-muted-foreground hover:bg-surface-hover hover:text-foreground disabled:opacity-50">
            {suggesting === 'subtasks' ? <Loader2 className="h-3 w-3 animate-spin" strokeWidth={1.5} /> : <Wand2 className="h-3 w-3" strokeWidth={1.5} />}
            Generate subtasks
          </button>
          ) : undefined
        }
      >
        <div className="space-y-2">
          {d.subtasks.map((s, i) => {
            const patch = (p: Partial<TaskDraft['subtasks'][number]>) => set('subtasks', d.subtasks.map((x, j) => (j === i ? { ...x, ...p } : x)));
            return (
              <div key={i} className="grid grid-cols-[1fr_auto] gap-1.5 rounded-lg border border-border p-2 sm:grid-cols-[1fr_150px_130px_110px_auto]">
                <input value={s.title} aria-label={`Subtask ${i + 1}`} maxLength={200} onChange={(e) => patch({ title: e.target.value })} className={cn(inputCls, 'h-8')} />
                <button type="button" aria-label={`Remove subtask ${s.title}`} onClick={() => set('subtasks', d.subtasks.filter((_, j) => j !== i))} className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface-hover sm:order-last">
                  <X className="h-3.5 w-3.5" strokeWidth={1.5} />
                </button>
                <select aria-label="Subtask assignee" value={s.assigneeId || ''} onChange={(e) => patch({ assigneeId: e.target.value || null })} className={cn(inputCls, 'h-8')}>
                  <option value="">Unassigned</option>
                  {ctx.members.filter((m) => ctx.capabilities.canAssign || m.isSelf).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                </select>
                <input aria-label="Subtask deadline" type="date" value={s.dueDate || ''} onChange={(e) => patch({ dueDate: e.target.value || null })} className={cn(inputCls, 'h-8')} />
                <select aria-label="Subtask priority" value={s.priority} onChange={(e) => patch({ priority: e.target.value as Priority })} className={cn(inputCls, 'h-8')}>
                  {ctx.priorities.map((p) => <option key={p} value={p}>{priorityLabel(p)}</option>)}
                </select>
              </div>
            );
          })}
          {d.subtasks.length < 15 && (
            <button type="button" onClick={() => set('subtasks', [...d.subtasks, { title: '', assigneeId: null, dueDate: null, priority: 'MEDIUM' }])} className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-muted-foreground hover:bg-surface-hover hover:text-foreground">
              <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
              Add subtask
            </button>
          )}
        </div>
      </Section>

      <Section title="Proof of completion">
        <div className="flex flex-wrap gap-2" role="group" aria-label="Proof of completion">
          {PROOF_OPTIONS.map(([key, label]) => {
            const on = Boolean(d.proof?.[key]);
            return (
              <button
                key={key}
                type="button"
                aria-pressed={on}
                onClick={() => {
                  const next = { ...EMPTY_PROOF, ...(d.proof || {}), [key]: !on } as DraftProof;
                  onChange({ ...d, proof: PROOF_KEYS.some((k) => next[k]) ? next : null }, 'proof');
                }}
                className={`rounded-lg border px-2.5 py-1 text-xs ${on ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground hover:text-foreground'}`}
              >
                {label}
              </button>
            );
          })}
        </div>
        {!d.proof ? <p className="mt-1 text-[11px] text-muted-foreground">No proof needed to complete.</p> : null}
      </Section>

      <Section title="Tags">
        <div className="flex flex-wrap gap-1">
          {ctx.labels.map((l) => {
            const on = d.labelIds.includes(l.id);
            return (
              <button key={l.id} type="button" aria-pressed={on} onClick={() => set('labelIds', on ? d.labelIds.filter((x) => x !== l.id) : [...d.labelIds, l.id])} className={cn('h-7 rounded-md border px-2 text-xs', on ? 'border-primary bg-primary/10 text-foreground' : 'border-border text-muted-foreground hover:bg-surface-hover')}>
                {l.name}
              </button>
            );
          })}
          {d.newTags.map((t) => (
            <span key={t} className="inline-flex h-7 items-center gap-1 rounded-md border border-dashed border-primary px-2 text-xs text-foreground">
              {t} <span className="text-muted-foreground">new</span>
              <button type="button" aria-label={`Remove new tag ${t}`} onClick={() => set('newTags', d.newTags.filter((x) => x !== t))} className="text-muted-foreground hover:text-foreground">
                <X className="h-3 w-3" strokeWidth={1.5} />
              </button>
            </span>
          ))}
          {!ctx.labels.length && !d.newTags.length && <span className="text-xs text-muted-foreground">No tags in this workspace yet.</span>}
        </div>
        {ctx.capabilities.canCreateLabels && d.newTags.length < 5 && (
          <div className="mt-2 flex max-w-xs gap-1.5">
            <input
              value={newTag}
              maxLength={30}
              placeholder="New tag"
              onChange={(e) => setNewTag(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                e.preventDefault();
                const v = newTag.trim();
                const existing = ctx.labels.find((l) => l.name.toLowerCase() === v.toLowerCase());
                if (existing) set('labelIds', d.labelIds.includes(existing.id) ? d.labelIds : [...d.labelIds, existing.id]);
                else if (v && !d.newTags.some((t) => t.toLowerCase() === v.toLowerCase())) set('newTags', [...d.newTags, v]);
                setNewTag('');
              }}
              className={cn(inputCls, 'h-8')}
            />
          </div>
        )}
      </Section>

      {others.length > 0 && (
        <Section title="Waits for">
          <div className="space-y-1">
            {others.map((o) => (
              <label key={o.ref} className="flex cursor-pointer items-center gap-2 text-[13px]">
                <input type="checkbox" checked={d.dependsOn.includes(o.ref)} onChange={(e) => set('dependsOn', e.target.checked ? [...d.dependsOn, o.ref] : d.dependsOn.filter((r) => r !== o.ref))} />
                <span className="font-mono text-xs text-muted-foreground">{o.ref}</span>
                <span className="truncate">{o.title || 'Untitled task'}</span>
              </label>
            ))}
          </div>
        </Section>
      )}

      {ctx.customFields.length > 0 && (
        <Section title="Custom fields">
          <div className="grid gap-3 sm:grid-cols-2">
            {ctx.customFields.map((f) => <CustomFieldInput key={f.id} field={f} value={fieldValue(f.id)} onChange={(v) => setFieldValue(f.id, v)} />)}
          </div>
        </Section>
      )}
    </div>
  );
}
