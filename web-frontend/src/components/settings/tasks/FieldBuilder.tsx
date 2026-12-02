'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Archive, ChevronDown, ChevronUp, GripVertical, Plus, RotateCcw, Search, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Input } from '@/components/ui/Input';
import { FieldIcon, FieldInput, fieldBox } from '@/components/tasks/fields/FieldInput';
import { CustomFieldContext, CustomFieldDefinition, CustomFieldPayload, customFieldsApi } from '@/lib/api/custom-fields.api';
import {
  CURRENCIES, FIELD_TYPES, FieldConfig, OPTION_COLORS, SAFE_TYPE_CHANGES, fieldTypeLabel, isCheckbox, isNumeric, isSelect, parseKeys, validateField,
} from '@/lib/tasks/custom-fields';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

interface Option {
  key: string;
  label: string;
  color: string;
  isActive: boolean;
  isNew?: boolean;
}
interface Draft {
  name: string;
  fieldType: string;
  placeholder: string;
  description: string;
  config: FieldConfig;
  options: Option[];
  defaultValue: string;
  isRequired: boolean;
  scopeType: string;
  scopeIds: string[];
  visibility: string;
  includeInExports: boolean;
  showInTaskCard: boolean;
  showInQuickCreate: boolean;
}

const newKey = () => (typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `o${Date.now()}${Math.random().toString(36).slice(2)}`);

const emptyDraft = (departmentIds: string[] | null): Draft => ({
  name: '',
  fieldType: 'TEXT',
  placeholder: '',
  description: '',
  config: {},
  options: [],
  defaultValue: '',
  isRequired: false,
  scopeType: departmentIds ? 'DEPARTMENT' : 'WORKSPACE',
  scopeIds: [],
  visibility: 'INTERNAL',
  includeInExports: true,
  showInTaskCard: false,
  showInQuickCreate: true,
});

const draftOf = (f: CustomFieldDefinition): Draft => ({
  name: f.name,
  fieldType: f.fieldType,
  placeholder: f.placeholder || '',
  description: f.description || '',
  config: { ...f.config },
  options: f.options.map((o, i) => ({ key: o.key, label: o.label, color: o.color || OPTION_COLORS[i % OPTION_COLORS.length], isActive: o.isActive !== false })),
  defaultValue: f.defaultValue || '',
  isRequired: f.isRequired,
  scopeType: f.scopeType,
  scopeIds: [...f.scopeIds],
  visibility: f.visibility,
  includeInExports: f.includeInExports,
  showInTaskCard: f.showInTaskCard,
  showInQuickCreate: f.showInQuickCreate,
});

const num = (v: string) => (v.trim() === '' ? undefined : Number(v));

function Labeled({ label, hint, error, children, htmlFor }: { label: string; hint?: string; error?: string; children: React.ReactNode; htmlFor?: string }) {
  return (
    <div>
      <label htmlFor={htmlFor} className="mb-1 block text-xs font-semibold text-foreground">{label}</label>
      {children}
      {error ? <p role="alert" className="mt-1 text-xs font-medium text-destructive">{error}</p> : hint ? <p className="mt-1 text-[11px] text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

function Toggle({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className="flex w-full items-center justify-between gap-4 rounded-xl py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
    >
      <span>
        <span className="block text-sm font-medium text-foreground">{label}</span>
        {hint && <span className="block text-[11px] text-muted-foreground">{hint}</span>}
      </span>
      <span aria-hidden="true" className={cn('relative h-5 w-9 shrink-0 rounded-full border transition-colors', checked ? 'border-primary bg-primary' : 'border-border-strong bg-surface-active')}>
        <span className={cn('absolute top-px h-4 w-4 rounded-full bg-white shadow transition-[left]', checked ? 'left-[17px]' : 'left-px')} />
      </span>
    </button>
  );
}

function ScopePicker({ label, items, value, onChange, error }: { label: string; items: Array<{ id: string; name: string }>; value: string[]; onChange: (ids: string[]) => void; error?: string }) {
  const [q, setQ] = useState('');
  const shown = items.filter((i) => i.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className={cn('overflow-hidden rounded-xl border', error ? 'border-destructive' : 'border-border')}>
      <div className="flex items-center gap-2 border-b border-border px-3">
        <Search className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" />
        <input aria-label={`Search ${label}`} value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${label}`} className="h-9 w-full bg-transparent text-sm outline-none placeholder:text-muted-foreground" />
        <span className="whitespace-nowrap text-[11px] text-muted-foreground">{value.length} selected</span>
      </div>
      <ul className="max-h-44 overflow-y-auto p-1">
        {shown.map((i) => (
          <li key={i.id}>
            <label className="flex cursor-pointer items-center gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-surface-hover">
              <input type="checkbox" checked={value.includes(i.id)} onChange={(e) => onChange(e.target.checked ? [...value, i.id] : value.filter((x) => x !== i.id))} />
              <span className="truncate">{i.name}</span>
            </label>
          </li>
        ))}
        {shown.length === 0 && <li className="px-2 py-3 text-center text-xs text-muted-foreground">{items.length ? 'Nothing found' : `No ${label} yet`}</li>}
      </ul>
    </div>
  );
}

export function FieldBuilder({
  workspaceId, field, context, departments, projects, members, onClose, onSaved,
}: {
  workspaceId: string;
  /** The field being edited; undefined creates one */
  field?: CustomFieldDefinition;
  context: CustomFieldContext;
  departments: Array<{ id: string; name: string }>;
  projects: Array<{ id: string; name: string }>;
  members: Array<{ id: string; displayName: string | null; avatarUrl: string | null }>;
  onClose: () => void;
  onSaved: (message: string) => void;
}) {
  const start = useMemo(() => (field ? draftOf(field) : emptyDraft(context.onlyDepartmentIds)), [field, context.onlyDepartmentIds]);
  const [d, setD] = useState<Draft>(start);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [failure, setFailure] = useState('');
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [newOption, setNewOption] = useState('');
  const [dragged, setDragged] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const { registerUnsavedGuard } = useWorkspace();

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => setD((x) => ({ ...x, [key]: value }));
  const conf = (patch: Partial<FieldConfig>) => setD((x) => ({ ...x, config: { ...x.config, ...patch } }));
  const dirty = JSON.stringify(d) !== JSON.stringify(start) || newOption.trim() !== '';
  const used = field ? context.valueCounts[field.id] || 0 : 0;
  const types = field
    ? FIELD_TYPES.filter((t) => t.id === field.fieldType || used === 0 || (SAFE_TYPE_CHANGES[field.fieldType] || []).includes(t.id))
    : FIELD_TYPES;
  const live = d.options.filter((o) => o.isActive);
  const gone = d.options.filter((o) => !o.isActive);

  useEffect(() => {
    registerUnsavedGuard('custom_field', dirty);
    return () => registerUnsavedGuard('custom_field', false);
  }, [dirty, registerUnsavedGuard]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const changeType = (fieldType: string) =>
    setD((x) => ({
      ...x,
      fieldType,
      config: isCheckbox(fieldType) ? { requiredRule: 'ANSWER' } : fieldType === 'CURRENCY' ? { currency: 'INR', precision: 2 } : {},
      defaultValue: '',
    }));

  const addOption = () => {
    const label = newOption.trim();
    if (!label) return;
    if (live.some((o) => o.label.toLowerCase() === label.toLowerCase())) {
      setErrors((e) => ({ ...e, options: `"${label}" is already in the list.` }));
      return;
    }
    setErrors(({ options: _o, ...rest }) => rest);
    set('options', [...live, { key: newKey(), label, color: OPTION_COLORS[d.options.length % OPTION_COLORS.length], isActive: true, isNew: true }, ...gone]);
    setNewOption('');
  };
  const patchOption = (key: string, patch: Partial<Option>) => set('options', d.options.map((o) => (o.key === key ? { ...o, ...patch } : o)));
  const moveOption = (key: string, to: number) => {
    const list = live.filter((o) => o.key !== key);
    const moving = live.find((o) => o.key === key);
    if (!moving) return;
    list.splice(Math.max(0, Math.min(list.length, to)), 0, moving);
    set('options', [...list, ...gone]);
  };
  const dropOption = (o: Option) => {
    // Only an option that was never saved can simply vanish
    const keys = parseKeys(d.defaultValue).filter((k) => k !== o.key);
    setD((x) => ({
      ...x,
      options: o.isNew ? x.options.filter((y) => y.key !== o.key) : x.options.map((y) => (y.key === o.key ? { ...y, isActive: false } : y)),
      defaultValue: x.fieldType === 'MULTI_SELECT' ? (keys.length ? JSON.stringify(keys) : '') : x.defaultValue === o.key ? '' : x.defaultValue,
    }));
  };

  const check = (): Record<string, string> => {
    const e: Record<string, string> = {};
    if (!d.name.trim()) e.name = 'Enter a field label.';
    if (isSelect(d.fieldType)) {
      if (live.length === 0) e.options = 'Add at least one option.';
      const seen = new Set<string>();
      for (const o of live) {
        const label = o.label.trim().toLowerCase();
        if (!label) e.options = 'Every option needs a name.';
        else if (seen.has(label)) e.options = `"${o.label.trim()}" is listed twice.`;
        seen.add(label);
      }
    }
    const { min, max, minLength, maxLength, minDate, maxDate } = d.config;
    if ([min, max].some((n) => n !== undefined && !Number.isFinite(n))) e.range = 'Enter numbers only.';
    else if (min !== undefined && max !== undefined && min > max) e.range = 'Minimum cannot be larger than maximum.';
    if (minLength !== undefined && maxLength !== undefined && minLength > maxLength) e.length = 'Minimum cannot be larger than maximum.';
    if (minDate && maxDate && minDate > maxDate) e.dates = 'The earliest date cannot be after the latest.';
    if (d.config.format === 'MASK' && !d.config.mask?.trim()) e.mask = 'Enter a pattern.';
    if ((d.scopeType === 'DEPARTMENT' || d.scopeType === 'PROJECT') && d.scopeIds.length === 0)
      e.scope = d.scopeType === 'DEPARTMENT' ? 'Choose at least one department.' : 'Choose at least one project.';
    if (d.defaultValue && d.defaultValue !== 'TODAY') {
      const problem = validateField({ name: d.name, fieldType: d.fieldType, config: { ...d.config, requiredRule: undefined }, options: live }, d.defaultValue);
      if (problem) e.defaultValue = problem;
    }
    return e;
  };

  const submit = async (ev: React.FormEvent) => {
    ev.preventDefault();
    if (saving) return;
    const e = check();
    setErrors(e);
    if (Object.keys(e).length) {
      requestAnimationFrame(() => body.current?.querySelector('[role="alert"]')?.scrollIntoView({ block: 'center', behavior: 'smooth' }));
      return;
    }
    setSaving(true);
    setFailure('');
    const payload: CustomFieldPayload = {
      name: d.name.trim(),
      fieldType: d.fieldType,
      placeholder: d.placeholder.trim(),
      description: d.description.trim(),
      config: d.config,
      defaultValue: d.defaultValue,
      isRequired: d.isRequired,
      scopeType: d.scopeType,
      scopeIds: d.scopeType === 'WORKSPACE' ? [] : d.scopeIds,
      visibility: d.visibility,
      includeInExports: d.includeInExports,
      showInTaskCard: d.showInTaskCard,
      showInQuickCreate: d.showInQuickCreate,
      ...(isSelect(d.fieldType)
        ? { options: [...live, ...gone].map((o) => ({ key: o.key, label: o.label.trim(), color: o.color, isActive: o.isActive })) }
        : {}),
    };
    try {
      if (field) await customFieldsApi.update(field.id, payload);
      else await customFieldsApi.create(workspaceId, payload);
      onSaved(field ? 'Field saved.' : 'Field created.');
    } catch (err) {
      const { code, message } = err as { code?: string; message: string };
      if (code === 'FIELD_NAME_EXISTS') setErrors({ name: message });
      else if (code === 'INVALID_DEFAULT_VALUE') setErrors({ defaultValue: message });
      else setFailure(message || 'The field was not saved. Try again.');
    } finally {
      setSaving(false);
    }
  };

  const leave = () => (dirty && !saving ? setLeaving(true) : onClose());
  const scopeChoices = context.onlyDepartmentIds
    ? [{ id: 'DEPARTMENT', label: 'Chosen departments' }]
    : [
        { id: 'WORKSPACE', label: 'All tasks' },
        { id: 'DEPARTMENT', label: 'Chosen departments' },
        { id: 'PROJECT', label: 'Chosen projects' },
        ...(d.scopeType === 'TASK_TYPE' ? [{ id: 'TASK_TYPE', label: 'Task types' }] : []),
      ];
  const offered = context.onlyDepartmentIds ? departments.filter((x) => context.onlyDepartmentIds!.includes(x.id)) : departments;

  return (
    <>
      <Dialog isOpen onClose={leave} variant="side" ariaLabel={field ? `Edit ${field.name}` : 'New custom field'} className="max-w-xl">
        <form onSubmit={submit} className="flex h-full min-h-0 flex-col" noValidate>
          <header className="flex shrink-0 items-center justify-between border-b border-border px-5 py-4">
            <h2 className="text-base font-bold">{field ? 'Edit custom field' : 'New custom field'}</h2>
            <button type="button" aria-label="Close" onClick={leave} className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover hover:text-foreground">
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </header>

          <div ref={body} className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
            {failure && <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">{failure}</p>}

            <section className="space-y-4">
              <Input id="cf-name" label="Field label" value={d.name} maxLength={60} autoFocus onChange={(e) => set('name', e.target.value)} error={errors.name} placeholder="For example, Customer type" aria-required="true" />
              <Labeled label="Field type" hint={field && used > 0 ? `Answered on ${used} task${used === 1 ? '' : 's'}, so only compatible types are offered.` : undefined}>
                <div role="radiogroup" aria-label="Field type" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  {!types.some((t) => t.id === d.fieldType) && (
                    <span className="flex items-center gap-2 rounded-xl border border-primary bg-primary/5 px-3 py-2 text-xs font-medium">
                      <FieldIcon type={d.fieldType} /> {fieldTypeLabel(d.fieldType)}
                    </span>
                  )}
                  {types.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      role="radio"
                      aria-checked={d.fieldType === t.id}
                      onClick={() => d.fieldType !== t.id && changeType(t.id)}
                      className={cn(
                        'flex items-center gap-2 rounded-xl border px-3 py-2 text-left text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                        d.fieldType === t.id ? 'border-primary bg-primary/5' : 'border-border hover:bg-surface-hover',
                      )}
                    >
                      <FieldIcon type={t.id} className={d.fieldType === t.id ? 'text-primary' : 'text-muted-foreground'} />
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-foreground">{t.label}</span>
                        <span className="block truncate text-[10px] text-muted-foreground">{t.hint}</span>
                      </span>
                    </button>
                  ))}
                </div>
              </Labeled>
              {!isCheckbox(d.fieldType) && (
                <Input id="cf-placeholder" label="Placeholder (optional)" value={d.placeholder} maxLength={120} onChange={(e) => set('placeholder', e.target.value)} placeholder="Example shown in the empty field" />
              )}
              <Input id="cf-help" label="Help text (optional)" value={d.description} maxLength={255} onChange={(e) => set('description', e.target.value)} placeholder="What people should enter" />
            </section>

            {isSelect(d.fieldType) && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold">Options</h3>
                <ul className="space-y-1.5">
                  {live.map((o, i) => (
                    <li
                      key={o.key}
                      draggable
                      onDragStart={() => setDragged(o.key)}
                      onDragOver={(e) => e.preventDefault()}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (dragged) moveOption(dragged, i);
                        setDragged(null);
                      }}
                      onDragEnd={() => setDragged(null)}
                      className={cn('flex items-center gap-1.5 rounded-xl border border-border bg-card px-2 py-1.5', dragged === o.key && 'opacity-50')}
                    >
                      <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-muted-foreground" aria-hidden="true" />
                      <input type="color" aria-label={`Color of ${o.label || 'option'}`} value={o.color} onChange={(e) => patchOption(o.key, { color: e.target.value })} className="h-6 w-7 shrink-0 cursor-pointer rounded border border-border bg-transparent p-0.5" />
                      <input aria-label={`Option ${i + 1}`} value={o.label} maxLength={80} onChange={(e) => patchOption(o.key, { label: e.target.value })} className="h-8 min-w-0 flex-1 rounded-lg border border-transparent bg-transparent px-2 text-sm hover:border-border focus:border-primary focus:outline-none" />
                      <button type="button" aria-label={`Move ${o.label} up`} disabled={i === 0} onClick={() => moveOption(o.key, i - 1)} className="rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-30"><ChevronUp className="h-3.5 w-3.5" aria-hidden="true" /></button>
                      <button type="button" aria-label={`Move ${o.label} down`} disabled={i === live.length - 1} onClick={() => moveOption(o.key, i + 1)} className="rounded p-1 text-muted-foreground hover:text-foreground disabled:opacity-30"><ChevronDown className="h-3.5 w-3.5" aria-hidden="true" /></button>
                      <button type="button" aria-label={o.isNew ? `Remove ${o.label}` : `Archive ${o.label}`} title={o.isNew ? 'Remove' : 'Archive: tasks keep it, new answers cannot use it'} onClick={() => dropOption(o)} className="rounded p-1 text-muted-foreground hover:text-destructive">
                        {o.isNew ? <Trash2 className="h-3.5 w-3.5" aria-hidden="true" /> : <Archive className="h-3.5 w-3.5" aria-hidden="true" />}
                      </button>
                    </li>
                  ))}
                </ul>
                <div className="flex gap-2">
                  <input
                    aria-label="New option"
                    value={newOption}
                    maxLength={80}
                    onChange={(e) => setNewOption(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        addOption();
                      }
                    }}
                    placeholder="Add an option and press Enter"
                    className={cn(fieldBox(Boolean(errors.options)), 'h-9')}
                  />
                  <Button type="button" variant="secondary" onClick={addOption}><Plus className="h-4 w-4" aria-hidden="true" /> Add</Button>
                </div>
                {errors.options && <p role="alert" className="text-xs font-medium text-destructive">{errors.options}</p>}
                {gone.length > 0 && (
                  <details className="text-xs text-muted-foreground">
                    <summary className="cursor-pointer">Archived options ({gone.length})</summary>
                    <ul className="mt-2 space-y-1">
                      {gone.map((o) => (
                        <li key={o.key} className="flex items-center justify-between gap-2">
                          <span className="truncate">{o.label}</span>
                          <button type="button" onClick={() => patchOption(o.key, { isActive: true })} className="inline-flex items-center gap-1 text-primary hover:underline"><RotateCcw className="h-3 w-3" aria-hidden="true" /> Restore</button>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}
              </section>
            )}

            {isNumeric(d.fieldType) && (
              <section className="space-y-3">
                <h3 className="text-xs font-semibold">Rules</h3>
                <div className="grid grid-cols-2 gap-3">
                  {d.fieldType === 'CURRENCY' && (
                    <Labeled label="Currency" htmlFor="cf-currency">
                      <select id="cf-currency" value={d.config.currency || ''} onChange={(e) => conf({ currency: e.target.value })} className={cn(fieldBox(), 'h-9')}>
                        {Array.from(new Set([...CURRENCIES, ...(d.config.currency ? [d.config.currency] : [])])).map((c) => <option key={c} value={c}>{c}</option>)}
                      </select>
                    </Labeled>
                  )}
                  <Labeled label="Decimal places" htmlFor="cf-precision">
                    <select id="cf-precision" value={d.config.precision ?? ''} onChange={(e) => conf({ precision: num(e.target.value) })} className={cn(fieldBox(), 'h-9')}>
                      <option value="">{d.fieldType === 'CURRENCY' ? 'Standard (2)' : 'Any'}</option>
                      {[0, 1, 2, 3, 4, 6].map((n) => <option key={n} value={n}>{n === 0 ? 'None, whole numbers' : n}</option>)}
                    </select>
                  </Labeled>
                  <Labeled label="Minimum" htmlFor="cf-min"><input id="cf-min" type="number" step="any" value={d.config.min ?? ''} onChange={(e) => conf({ min: num(e.target.value) })} placeholder={d.fieldType === 'PERCENTAGE' ? '0' : 'None'} className={cn(fieldBox(Boolean(errors.range)), 'h-9')} /></Labeled>
                  <Labeled label="Maximum" htmlFor="cf-max"><input id="cf-max" type="number" step="any" value={d.config.max ?? ''} onChange={(e) => conf({ max: num(e.target.value) })} placeholder={d.fieldType === 'PERCENTAGE' ? '100' : 'None'} className={cn(fieldBox(Boolean(errors.range)), 'h-9')} /></Labeled>
                </div>
                {errors.range && <p role="alert" className="text-xs font-medium text-destructive">{errors.range}</p>}
              </section>
            )}

            {(d.fieldType === 'TEXT' || d.fieldType === 'LONG_TEXT') && (
              <section className="space-y-3">
                <h3 className="text-xs font-semibold">Rules</h3>
                <div className="grid grid-cols-2 gap-3">
                  <Labeled label="Minimum characters" htmlFor="cf-minlen"><input id="cf-minlen" type="number" min={0} value={d.config.minLength ?? ''} onChange={(e) => conf({ minLength: num(e.target.value) })} placeholder="None" className={cn(fieldBox(Boolean(errors.length)), 'h-9')} /></Labeled>
                  <Labeled label="Maximum characters" htmlFor="cf-maxlen"><input id="cf-maxlen" type="number" min={1} value={d.config.maxLength ?? ''} onChange={(e) => conf({ maxLength: num(e.target.value) })} placeholder={d.fieldType === 'TEXT' ? '500' : '10000'} className={cn(fieldBox(Boolean(errors.length)), 'h-9')} /></Labeled>
                  <Labeled label="Format" htmlFor="cf-format">
                    <select id="cf-format" value={d.config.format || 'NONE'} onChange={(e) => conf({ format: e.target.value === 'NONE' ? undefined : e.target.value, mask: undefined })} className={cn(fieldBox(), 'h-9')}>
                      <option value="NONE">Any text</option>
                      <option value="LETTERS">Letters only</option>
                      <option value="DIGITS">Digits only</option>
                      <option value="ALPHANUMERIC">Letters and numbers</option>
                      <option value="UPPERCASE_CODE">Code (A-Z, 0-9, - and _)</option>
                      <option value="MASK">A pattern</option>
                    </select>
                  </Labeled>
                  {d.config.format === 'MASK' && (
                    <Labeled label="Pattern" htmlFor="cf-mask" hint="A letter, 9 digit, * either" error={errors.mask}><input id="cf-mask" value={d.config.mask || ''} maxLength={40} onChange={(e) => conf({ mask: e.target.value })} placeholder="AA-9999" className={cn(fieldBox(Boolean(errors.mask)), 'h-9')} /></Labeled>
                  )}
                </div>
                {errors.length && <p role="alert" className="text-xs font-medium text-destructive">{errors.length}</p>}
              </section>
            )}

            {(d.fieldType === 'DATE' || d.fieldType === 'DATETIME') && (
              <section className="space-y-3">
                <h3 className="text-xs font-semibold">Rules</h3>
                <div className="grid grid-cols-2 gap-3">
                  <Labeled label="Earliest date" htmlFor="cf-mind"><input id="cf-mind" type="date" value={d.config.minDate || ''} onChange={(e) => conf({ minDate: e.target.value || undefined })} className={cn(fieldBox(Boolean(errors.dates)), 'h-9')} /></Labeled>
                  <Labeled label="Latest date" htmlFor="cf-maxd"><input id="cf-maxd" type="date" value={d.config.maxDate || ''} onChange={(e) => conf({ maxDate: e.target.value || undefined })} className={cn(fieldBox(Boolean(errors.dates)), 'h-9')} /></Labeled>
                </div>
                {errors.dates && <p role="alert" className="text-xs font-medium text-destructive">{errors.dates}</p>}
              </section>
            )}

            <section className="space-y-2">
              <h3 className="text-xs font-semibold">Default value (optional)</h3>
              {d.fieldType === 'DATE' && (
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={d.defaultValue === 'TODAY'} onChange={(e) => set('defaultValue', e.target.checked ? 'TODAY' : '')} /> The day the task is created</label>
              )}
              {isCheckbox(d.fieldType) ? (
                <select aria-label="Default value" value={d.defaultValue} onChange={(e) => set('defaultValue', e.target.value)} className={cn(fieldBox(), 'h-9')}>
                  <option value="">Not answered</option>
                  <option value="true">Checked</option>
                  <option value="false">Unchecked</option>
                </select>
              ) : (
                d.defaultValue !== 'TODAY' && (
                  <FieldInput
                    field={{ name: 'Default value', fieldType: d.fieldType, config: d.config, options: live, placeholder: isSelect(d.fieldType) || d.fieldType === 'USER' ? 'No default' : '' }}
                    value={d.defaultValue}
                    onChange={(v) => set('defaultValue', v)}
                    members={members}
                    timezone={context.timezone}
                    error={Boolean(errors.defaultValue)}
                  />
                )
              )}
              {errors.defaultValue && <p role="alert" className="text-xs font-medium text-destructive">{errors.defaultValue}</p>}
              <p className="text-[11px] text-muted-foreground">Used for new tasks only.</p>
            </section>

            <section className="space-y-3 rounded-xl border border-border p-4">
              <Toggle label="Required field" hint="A task cannot be created without it. Existing tasks are not affected." checked={d.isRequired} onChange={(v) => set('isRequired', v)} />
              {d.isRequired && isCheckbox(d.fieldType) && (
                <div role="radiogroup" aria-label="What counts as answered" className="space-y-1.5 text-sm">
                  {([['ANSWER', 'Yes or no must be chosen'], ['CHECKED', 'The box must be ticked']] as const).map(([id, label]) => (
                    <label key={id} className="flex items-center gap-2"><input type="radio" name="cf-rule" checked={(d.config.requiredRule || 'ANSWER') === id} onChange={() => conf({ requiredRule: id })} /> {label}</label>
                  ))}
                </div>
              )}
            </section>

            <section className="space-y-3">
              <h3 className="text-xs font-semibold">Applies to</h3>
              <div role="radiogroup" aria-label="Applies to" className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                {scopeChoices.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    role="radio"
                    aria-checked={d.scopeType === s.id}
                    onClick={() => d.scopeType !== s.id && setD((x) => ({ ...x, scopeType: s.id, scopeIds: [] }))}
                    className={cn('rounded-xl border px-3 py-2 text-left text-xs font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', d.scopeType === s.id ? 'border-primary bg-primary/5 text-primary' : 'border-border hover:bg-surface-hover')}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              {d.scopeType === 'DEPARTMENT' && <ScopePicker label="departments" items={offered} value={d.scopeIds} onChange={(ids) => set('scopeIds', ids)} error={errors.scope} />}
              {d.scopeType === 'PROJECT' && <ScopePicker label="projects" items={projects} value={d.scopeIds} onChange={(ids) => set('scopeIds', ids)} error={errors.scope} />}
              {d.scopeType === 'TASK_TYPE' && <p className="text-xs text-muted-foreground">{d.scopeIds.join(', ')}</p>}
              {errors.scope && <p role="alert" className="text-xs font-medium text-destructive">{errors.scope}</p>}
            </section>

            <details className="rounded-xl border border-border p-4">
              <summary className="cursor-pointer text-xs font-semibold">More options</summary>
              <div className="mt-3 space-y-3">
                <Toggle label="Show when creating a task" hint={d.isRequired ? 'Always on for required fields' : undefined} checked={d.isRequired || d.showInQuickCreate} disabled={d.isRequired} onChange={(v) => set('showInQuickCreate', v)} />
                <Toggle label="Show on task cards" checked={d.showInTaskCard} onChange={(v) => set('showInTaskCard', v)} />
                <Toggle label="Include in reports and exports" checked={d.includeInExports} onChange={(v) => set('includeInExports', v)} />
                <Toggle label="Share with clients and guests" hint="Off: people inside the workspace only" checked={d.visibility === 'CLIENT_SHARED'} onChange={(v) => set('visibility', v ? 'CLIENT_SHARED' : 'INTERNAL')} />
              </div>
            </details>
          </div>

          <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-5 py-3.5">
            <Button type="button" variant="ghost" onClick={leave} disabled={saving}>Cancel</Button>
            <Button type="submit" loading={saving} disabled={!dirty}>{field ? 'Save changes' : 'Create field'}</Button>
          </footer>
        </form>
      </Dialog>

      <Dialog isOpen={leaving} onClose={() => setLeaving(false)} ariaLabel="Discard changes" className="max-w-sm">
        <div className="space-y-4 p-6">
          <p className="flex items-center gap-2 text-sm font-semibold"><AlertTriangle className="h-4 w-4 text-warning" aria-hidden="true" /> Discard your changes?</p>
          <p className="text-xs text-muted-foreground">What you entered has not been saved.</p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setLeaving(false)}>Keep editing</Button>
            <Button variant="destructive" size="sm" onClick={onClose}>Discard</Button>
          </div>
        </div>
      </Dialog>
    </>
  );
}
