'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Filter, RotateCcw, Search, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { TaskQueryFilter, TaskStatus } from '@/lib/api/tasks.api';
import { endOfLocalDay, fromIsoDay, sentence, startOfLocalDay } from '@/lib/tasks/filter-helpers';
import { FieldOption, filterOperators, isCheckbox, isNumeric, isSelect, parseKeys } from '@/lib/tasks/custom-fields';
import { cn } from '@/lib/utils';

export interface TaskAdvancedFilterDrawerProps {
  filters: TaskQueryFilter;
  onApply: (next: TaskQueryFilter) => void;
  onReset: () => void;
  statuses: TaskStatus[];
  members: Array<{ userId: string; user?: { id: string; displayName?: string; phoneNumber?: string } }>;
  departments: Array<{ id: string; name: string; code?: string }>;
  projects: Array<{ id: string; name: string; identifierPrefix?: string }>;
  labels: Array<{ id: string; name: string; color?: string }>;
  customFields: Array<{ id: string; name: string; fieldType: string; options?: FieldOption[] }>;
  isPersonalWorkspace?: boolean;
  /** How many tasks a set of filters would show, before it is applied. */
  countMatches?: (draft: TaskQueryFilter) => Promise<number>;
}

const PRIORITIES = ['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'];
const TASK_TYPES = ['TASK', 'BUG', 'FEATURE', 'STORY', 'MILESTONE', 'REQUEST'];
const APPROVAL_STATES = ['NONE', 'PENDING', 'SUBMITTED', 'IN_REVIEW', 'APPROVED', 'CHANGES_REQUESTED', 'REJECTED'];
const PRIORITY_COLORS: Record<string, string> = { URGENT: '#dc2626', HIGH: '#ea580c', MEDIUM: '#ca8a04', LOW: '#2563eb', NONE: '#94a3b8' };

export function countActiveAdvancedFilters(f: TaskQueryFilter): number {
  let c = 0;
  if (f.assigneeIds?.length) c++;
  if (f.assignedByIds?.length) c++;
  if (f.departmentIds?.length) c++;
  if (f.projectIds?.length) c++;
  if (f.statusIds?.length) c++;
  if (f.statusCategory) c++;
  if (f.priorities?.length) c++;
  if (f.taskTypes?.length) c++;
  if (f.labelIds?.length) c++;
  if (f.approvalStatuses?.length) c++;
  if (f.checklistProgress) c++;
  if (f.isRecurring !== undefined) c++;
  if (f.untilDone !== undefined) c++;
  if (f.proofStatus && f.proofStatus !== 'ANY') c++;
  if (f.requiresLocationVerification !== undefined) c++;
  if (f.isArchived !== undefined) c++;
  if (f.dueAfter || f.dueBefore) c++;
  if (f.createdAfter || f.createdBefore) c++;
  if (f.completedAfter || f.completedBefore) c++;
  if (f.customFieldFilters?.length) c++;
  return c;
}

type FieldRule = NonNullable<TaskQueryFilter['customFieldFilters']>[number];

/** One custom field in the filter list: how to compare, then a value fitting its type. */
function FieldFilter({
  field,
  members,
  value,
  onChange,
}: {
  field: { id: string; name: string; fieldType: string; options?: FieldOption[] };
  members: TaskAdvancedFilterDrawerProps['members'];
  value?: FieldRule;
  onChange: (rule: FieldRule | undefined) => void;
}) {
  const ops = filterOperators(field.fieldType);
  const op = ops.find((o) => o.id === value?.operator) || ops[0];
  const box = 'h-9 w-full rounded-xl border border-border bg-input px-3 text-sm text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40';
  const set = (operator: string, v: string) => {
    const needs = ops.find((o) => o.id === operator)?.needsValue;
    onChange(needs && !v ? undefined : { customFieldId: field.id, operator, ...(needs ? { value: v } : {}) });
  };
  const [chosen, setChosen] = useState(op.id);
  useEffect(() => {
    if (value?.operator) setChosen(value.operator);
  }, [value?.operator]);
  const current = ops.find((o) => o.id === chosen) || ops[0];
  const choices = isSelect(field.fieldType)
    ? (field.options || []).map((o) => ({ id: o.key, label: o.isActive === false ? `${o.label} (archived)` : o.label }))
    : field.fieldType === 'USER'
      ? members.map((m) => ({ id: m.userId, label: m.user?.displayName || 'Member' }))
      : isCheckbox(field.fieldType)
        ? [{ id: 'true', label: 'Yes' }, { id: 'false', label: 'No' }]
        : null;
  const picked = parseKeys(value?.value);
  return (
    <fieldset className="space-y-1.5">
      <legend className="mb-1 text-xs text-muted-foreground">{field.name}</legend>
      <div className="flex gap-2">
        <select
          aria-label={`Compare ${field.name}`}
          value={chosen}
          onChange={(e) => {
            setChosen(e.target.value);
            set(e.target.value, value?.value || '');
          }}
          className={cn(box, 'w-32 shrink-0')}
        >
          {ops.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
        {!current.needsValue ? (
          <button type="button" onClick={() => onChange(value ? undefined : { customFieldId: field.id, operator: current.id })} className={cn(box, 'text-left', value && 'border-primary text-primary')}>
            {value ? 'Applied' : 'Apply'}
          </button>
        ) : choices && !isCheckbox(field.fieldType) ? (
          <div className="max-h-32 w-full overflow-y-auto rounded-xl border border-border p-1.5">
            {choices.map((c) => (
              <label key={c.id} className="flex cursor-pointer items-center gap-2 rounded px-1.5 py-1 text-xs hover:bg-surface-hover">
                <input
                  type="checkbox"
                  checked={picked.includes(c.id)}
                  onChange={(e) => {
                    const next = e.target.checked ? [...picked, c.id] : picked.filter((k) => k !== c.id);
                    set(current.id, next.length ? JSON.stringify(next) : '');
                  }}
                />
                <span className="truncate">{c.label}</span>
              </label>
            ))}
          </div>
        ) : choices ? (
          <select aria-label={field.name} value={value?.value || ''} onChange={(e) => set(current.id, e.target.value)} className={box}>
            <option value="">Any</option>
            {choices.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
          </select>
        ) : (
          <input
            aria-label={field.name}
            type={['DATE', 'DATETIME'].includes(field.fieldType) ? 'date' : isNumeric(field.fieldType) ? 'number' : 'text'}
            step="any"
            value={value?.value || ''}
            onChange={(e) => set(current.id, e.target.value)}
            className={box}
          />
        )}
      </div>
    </fieldset>
  );
}

interface Opt {
  id: string;
  label: string;
  color?: string;
}
type ListKey = 'priorities' | 'statusIds' | 'taskTypes' | 'assigneeIds' | 'assignedByIds' | 'departmentIds' | 'projectIds' | 'labelIds' | 'approvalStatuses';
interface ListSection {
  key: ListKey;
  title: string;
  options: Opt[];
}

const field = 'h-9 w-full rounded-lg border border-border bg-input px-2.5 text-sm text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/30';

/** Filters in a panel from the right. The search box looks through every section at once. */
export function TaskAdvancedFilterDrawer({
  filters,
  onApply,
  onReset,
  statuses,
  members,
  departments,
  projects,
  labels,
  customFields,
  isPersonalWorkspace = false,
  countMatches,
}: TaskAdvancedFilterDrawerProps) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<TaskQueryFilter>(filters);
  const [q, setQ] = useState('');
  const [closed, setClosed] = useState<Record<string, boolean>>({});
  const [matches, setMatches] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);

  const openDrawer = () => {
    setDraft(filters);
    setQ('');
    setOpen(true);
  };

  // The newest answer wins, however the responses arrive
  const seq = useRef(0);
  const counter = useRef(countMatches);
  counter.current = countMatches;
  useEffect(() => {
    if (!open || !counter.current) return;
    const n = ++seq.current;
    setChecking(true);
    const t = setTimeout(() => {
      counter.current?.(draft).then(
        (total) => {
          if (n !== seq.current) return;
          setMatches(total);
          setChecking(false);
        },
        () => {
          if (n !== seq.current) return;
          setMatches(null);
          setChecking(false);
        },
      );
    }, 350);
    return () => clearTimeout(t);
  }, [open, draft]);

  const person = (m: TaskAdvancedFilterDrawerProps['members'][number]): Opt => ({
    id: m.userId,
    label: m.user?.displayName || m.user?.phoneNumber || 'Member',
  });
  const people = members.map(person);
  const sections: ListSection[] = (
    [
      { key: 'statusIds', title: 'Status', options: statuses.map((s) => ({ id: s.id, label: s.name, color: s.color })) },
      { key: 'priorities', title: 'Priority', options: PRIORITIES.map((p) => ({ id: p, label: sentence(p), color: PRIORITY_COLORS[p] })) },
      { key: 'assigneeIds', title: 'Assigned to', options: people },
      { key: 'assignedByIds', title: 'Assigned by', options: people },
      { key: 'projectIds', title: 'Project', options: projects.map((p) => ({ id: p.id, label: p.name })) },
      ...(isPersonalWorkspace ? [] : [{ key: 'departmentIds', title: 'Department', options: departments.map((d) => ({ id: d.id, label: d.name })) }]),
      { key: 'labelIds', title: 'Label', options: labels.map((l) => ({ id: l.id, label: l.name, color: l.color || '#4f46e5' })) },
      { key: 'taskTypes', title: 'Task type', options: TASK_TYPES.map((t) => ({ id: t, label: sentence(t) })) },
      { key: 'approvalStatuses', title: 'Approval', options: APPROVAL_STATES.map((a) => ({ id: a, label: sentence(a) })) },
    ] as ListSection[]
  ).filter((s) => s.options.length > 0);

  const term = q.trim().toLowerCase();
  const visible = term
    ? sections
        .map((s) => (s.title.toLowerCase().includes(term) ? s : { ...s, options: s.options.filter((o) => o.label.toLowerCase().includes(term)) }))
        .filter((s) => s.options.length > 0)
    : sections;

  const toggle = (key: ListKey, id: string) => {
    const now = draft[key] || [];
    const next = now.includes(id) ? now.filter((x) => x !== id) : [...now, id];
    setDraft({ ...draft, [key]: next.length ? next : undefined });
  };

  const chips = useMemo(
    () => sections.flatMap((s) => (draft[s.key] || []).map((id) => ({ key: s.key, id, label: `${s.title}: ${s.options.find((o) => o.id === id)?.label || 'Unknown'}` }))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [draft, statuses, members, projects, departments, labels],
  );

  const tri = (key: 'isRecurring' | 'untilDone' | 'requiresLocationVerification' | 'isArchived', title: string, any: string, yes: string, no?: string) => ({
    title,
    node: (
      <Pick
        key={key}
        title={title}
        value={draft[key] === undefined ? '' : String(draft[key])}
        onChange={(v) => setDraft({ ...draft, [key]: v === '' ? undefined : v === 'true' })}
        options={[['', any], ['true', yes], ...(no ? [['false', no] as [string, string]] : [])]}
      />
    ),
  });
  const rules = [
    {
      title: 'Checklist',
      node: <Pick key="cl" title="Checklist" value={draft.checklistProgress || ''} onChange={(v) => setDraft({ ...draft, checklistProgress: (v || undefined) as TaskQueryFilter['checklistProgress'] })} options={[['', 'Any'], ['NONE', 'No checklist'], ['NOT_STARTED', 'Not started'], ['IN_PROGRESS', 'In progress'], ['COMPLETED', 'Completed']]} />,
    },
    {
      title: 'Completion proof',
      node: <Pick key="pf" title="Completion proof" value={draft.proofStatus || 'ANY'} onChange={(v) => setDraft({ ...draft, proofStatus: v as TaskQueryFilter['proofStatus'] })} options={[['ANY', 'Any'], ['REQUIRED', 'Required'], ['SUBMITTED', 'Submitted'], ['MISSING', 'Missing']]} />,
    },
    tri('isRecurring', 'Repeating', 'Any', 'Repeating', 'Not repeating'),
    tri('untilDone', 'Until done', 'Any', 'Until done', 'Standard'),
    tri('requiresLocationVerification', 'Location check', 'Any', 'Required', 'Not required'),
    tri('isArchived', 'Archive', 'Active tasks', 'Archived tasks'),
  ].filter((r) => !term || r.title.toLowerCase().includes(term));

  const ranges: Array<[string, 'dueAfter' | 'createdAfter' | 'completedAfter', 'dueBefore' | 'createdBefore' | 'completedBefore']> = [
    ['Due', 'dueAfter', 'dueBefore'],
    ['Created', 'createdAfter', 'createdBefore'],
    ['Completed', 'completedAfter', 'completedBefore'],
  ];
  const shownRanges = ranges.filter(([t]) => !term || `${t} date`.toLowerCase().includes(term));
  const backwards = ranges.some(([, a, b]) => draft[a] && draft[b] && (draft[a] as string) > (draft[b] as string));
  const shownFields = customFields.filter((c) => !term || c.name.toLowerCase().includes(term));

  const activeCount = countActiveAdvancedFilters(filters);
  const draftCount = countActiveAdvancedFilters(draft);
  const nothing = !visible.length && !rules.length && !shownRanges.length && !shownFields.length;

  return (
    <>
      <Button type="button" variant="outline" size="sm" onClick={openDrawer} className={cn('h-8 gap-1.5 text-xs', activeCount > 0 && 'border-primary bg-primary/5 text-primary')}>
        <Filter className="h-3.5 w-3.5" />
        <span>Filters</span>
        {activeCount > 0 && (
          <Badge variant="default" className="h-4 px-1.5 text-[10px]">
            {activeCount}
          </Badge>
        )}
      </Button>

      <Dialog isOpen={open} onClose={() => setOpen(false)} variant="side" ariaLabel="Task filters" className="max-w-md">
        <div className="shrink-0 space-y-3 border-b border-border px-5 py-4">
          <div className="flex items-center justify-between">
            <h2 className="flex items-center gap-2 text-base font-bold">
              Filters
              {draftCount > 0 && <span className="text-sm font-normal text-muted-foreground">{draftCount} active</span>}
            </h2>
            <button type="button" aria-label="Close filters" onClick={() => setOpen(false)} className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover hover:text-foreground">
              <X className="h-5 w-5" />
            </button>
          </div>
          <label className="flex h-10 items-center gap-2 rounded-xl border border-border bg-input px-3 focus-within:border-primary focus-within:ring-2 focus-within:ring-primary/30">
            <Search className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search filters, people, projects" aria-label="Search filters" className="min-w-0 flex-1 bg-transparent text-sm outline-none" />
            {q && (
              <button type="button" aria-label="Clear search" onClick={() => setQ('')} className="text-muted-foreground hover:text-foreground">
                <X className="h-4 w-4" />
              </button>
            )}
          </label>
          {chips.length > 0 && (
            <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
              {chips.map((c) => (
                <button key={c.key + c.id} type="button" onClick={() => toggle(c.key, c.id)} aria-label={`Remove ${c.label}`} className="inline-flex max-w-full items-center gap-1 rounded-full bg-primary/10 py-0.5 pl-2.5 pr-1.5 text-xs text-primary hover:bg-primary/20">
                  <span className="truncate">{c.label}</span>
                  <X className="h-3 w-3 shrink-0" />
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5">
          {nothing && <p className="py-10 text-center text-sm text-muted-foreground">No filter matches “{q.trim()}”.</p>}
          {visible.map((s) => {
            const chosen = draft[s.key] || [];
            const isOpen = term ? true : !closed[s.key];
            return (
              <section key={s.key} className="border-b border-border py-3">
                <button type="button" aria-expanded={isOpen} onClick={() => setClosed({ ...closed, [s.key]: isOpen })} className="flex w-full items-center justify-between py-1 text-left text-sm font-semibold">
                  <span>
                    {s.title}
                    {chosen.length > 0 && <span className="ml-1.5 font-normal text-primary">{chosen.length}</span>}
                  </span>
                  <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform', isOpen && 'rotate-180')} aria-hidden />
                </button>
                {isOpen && (
                  <div className="mt-1 max-h-56 overflow-y-auto">
                    {s.options.map((o) => (
                      <label key={o.id} className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-hover">
                        <input type="checkbox" checked={chosen.includes(o.id)} onChange={() => toggle(s.key, o.id)} className="h-4 w-4 shrink-0 accent-[var(--primary)]" />
                        {o.color && <span className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ backgroundColor: o.color }} aria-hidden />}
                        <span className="truncate">{o.label}</span>
                      </label>
                    ))}
                  </div>
                )}
              </section>
            );
          })}

          {shownRanges.length > 0 && (
            <section className="space-y-3 border-b border-border py-4">
              <h3 className="text-sm font-semibold">Dates</h3>
              {shownRanges.map(([t, a, b]) => (
                <fieldset key={t}>
                  <legend className="mb-1 text-xs text-muted-foreground">{t}</legend>
                  <div className="grid grid-cols-2 gap-2">
                    <input type="date" aria-label={`${t} from`} value={fromIsoDay(draft[a])} onChange={(e) => setDraft({ ...draft, [a]: startOfLocalDay(e.target.value) })} className={field} />
                    <input type="date" aria-label={`${t} to`} value={fromIsoDay(draft[b])} onChange={(e) => setDraft({ ...draft, [b]: endOfLocalDay(e.target.value) })} className={field} />
                  </div>
                </fieldset>
              ))}
              {backwards && <p className="text-xs text-destructive">A “from” date is after its “to” date.</p>}
            </section>
          )}

          {rules.length > 0 && <section className="grid grid-cols-2 gap-3 border-b border-border py-4">{rules.map((r) => r.node)}</section>}

          {shownFields.length > 0 && (
            <section className="space-y-3 py-4">
              <h3 className="text-sm font-semibold">Custom fields</h3>
              {shownFields.map((cf) => (
                <FieldFilter
                  key={cf.id}
                  field={cf}
                  members={members}
                  value={draft.customFieldFilters?.find((x) => x.customFieldId === cf.id)}
                  onChange={(one) => {
                    const others = (draft.customFieldFilters || []).filter((x) => x.customFieldId !== cf.id);
                    const next = one ? [...others, one] : others;
                    setDraft({ ...draft, customFieldFilters: next.length ? next : undefined });
                  }}
                />
              ))}
            </section>
          )}
        </div>

        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-border bg-card px-5 py-3.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              onReset();
              setOpen(false);
            }}
          >
            <RotateCcw className="h-3.5 w-3.5" /> Clear all
          </Button>
          <Button
            type="button"
            size="md"
            disabled={backwards}
            onClick={() => {
              onApply(draft);
              setOpen(false);
            }}
          >
            {matches === null || checking ? 'Show tasks' : `Show ${matches} ${matches === 1 ? 'task' : 'tasks'}`}
          </Button>
        </div>
      </Dialog>
    </>
  );
}

function Pick({ title, value, onChange, options }: { title: string; value: string; onChange: (v: string) => void; options: Array<[string, string]> }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs text-muted-foreground">{title}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={field}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}
