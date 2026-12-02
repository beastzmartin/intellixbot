'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Archive, Loader2, Pencil } from 'lucide-react';
import { Skeleton } from '@/components/ui/Skeleton';
import { TaskFieldForm, customFieldsApi, fieldIssues } from '@/lib/api/custom-fields.api';
import { isCheckbox, isSelect, validateField } from '@/lib/tasks/custom-fields';
import { FieldIcon, FieldInput } from './FieldInput';
import { FieldValue } from './FieldValue';

/** Custom fields of an open task: read, edit in place, and earlier answers of fields that no longer apply. */
export function TaskFieldsCard({ taskId, version, onSaved }: { taskId: string; version?: number; onSaved?: () => void }) {
  const [form, setForm] = useState<TaskFieldForm | null>(null);
  const [failed, setFailed] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState<string | null>(null);
  const asked = useRef(0);

  const load = useCallback(async () => {
    const n = ++asked.current;
    try {
      const next = await customFieldsApi.taskForm(taskId);
      if (n !== asked.current) return;
      setForm(next);
      setFailed('');
    } catch (e) {
      if (n === asked.current) setFailed((e as Error).message || 'Custom fields could not be loaded.');
    }
  }, [taskId]);

  useEffect(() => {
    setForm(null);
    setEditing(null);
  }, [taskId]);
  useEffect(() => {
    load();
  }, [load, version]);

  const save = async (id: string, value: string) => {
    const f = form?.fields.find((x) => x.id === id);
    if (!f || saving) return;
    if (value === f.value) {
      setEditing(null);
      return;
    }
    const problem = validateField(f, value, f.value);
    if (problem) {
      setError(problem);
      return;
    }
    setSaving(id);
    setError('');
    try {
      asked.current++;
      setForm(await customFieldsApi.saveTaskValues(taskId, [{ customFieldId: id, value }]));
      setEditing(null);
      onSaved?.();
    } catch (e) {
      setError(fieldIssues(e)[id] || (e as Error).message || 'Not saved. Try again.');
      setEditing(id);
      setDraft(value);
    } finally {
      setSaving(null);
    }
  };

  if (failed && !form)
    return (
      <div role="alert" className="rounded-xl border border-border bg-card p-4 text-xs text-muted-foreground">
        {failed}{' '}
        <button type="button" onClick={load} className="font-semibold text-primary hover:underline">
          Try again
        </button>
      </div>
    );
  if (!form) return <Skeleton className="h-24 rounded-xl" />;
  if (form.fields.length === 0 && form.history.length === 0) return null;

  return (
    <section aria-label="Custom fields" className="space-y-3 rounded-xl border border-border bg-card p-4">
      <h3 className="border-b border-border pb-2 text-xs font-bold uppercase tracking-wider text-muted-foreground">Custom fields</h3>
      <dl className="space-y-3">
        {form.fields.map((f) => {
          const open = editing === f.id;
          const quick = isCheckbox(f.fieldType) || isSelect(f.fieldType) || f.fieldType === 'USER';
          const id = `task-cf-${f.id}`;
          const start = () => {
            setEditing(f.id);
            setDraft(f.value);
            setError('');
          };
          return (
            <div key={f.id}>
              <dt className="mb-1 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
                <FieldIcon type={f.fieldType} />
                <label htmlFor={id} className="truncate">{f.name}</label>
                {f.isRequired && <span className="text-destructive" aria-label="required">*</span>}
                {saving === f.id && <Loader2 className="h-3 w-3 animate-spin" aria-label="Saving" />}
              </dt>
              <dd className="text-sm">
                {f.canEdit && (open || quick) ? (
                  <div
                    onKeyDown={(e) => {
                      if (e.key === 'Escape' && !e.defaultPrevented && open) {
                        e.preventDefault();
                        e.stopPropagation();
                        setEditing(null);
                        setError('');
                      }
                    }}
                  >
                    <FieldInput
                      id={id}
                      field={f}
                      value={open ? draft : f.value}
                      onChange={(v) => {
                        setEditing(f.id);
                        setDraft(v);
                        setError('');
                      }}
                      onCommit={(v) => save(f.id, v)}
                      members={form.members}
                      timezone={form.timezone}
                      disabled={saving === f.id}
                      error={open && Boolean(error)}
                      describedBy={open && error ? `${id}-error` : undefined}
                      autoFocus={open && !quick}
                    />
                    {open && error && <p id={`${id}-error`} role="alert" className="mt-1 text-[11px] font-medium text-destructive">{error}</p>}
                  </div>
                ) : f.canEdit ? (
                  <div className="group flex min-h-8 items-center justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <FieldValue
                        field={f}
                        value={f.value}
                        display={f.display}
                        members={form.members}
                        timezone={form.timezone}
                        empty={f.isRequired ? 'Required, not filled in' : 'Not set'}
                      />
                    </div>
                    <button
                      type="button"
                      id={id}
                      onClick={start}
                      aria-label={`Edit ${f.name}`}
                      className="shrink-0 rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  </div>
                ) : (
                  <div id={id}><FieldValue field={f} value={f.value} display={f.display} members={form.members} timezone={form.timezone} /></div>
                )}
                {f.description && open && <p className="mt-1 text-[11px] text-muted-foreground">{f.description}</p>}
              </dd>
            </div>
          );
        })}
      </dl>
      {form.history.length > 0 && (
        <details className="border-t border-border pt-2 text-xs">
          <summary className="flex cursor-pointer items-center gap-1.5 text-muted-foreground">
            <Archive className="h-3.5 w-3.5" aria-hidden="true" /> Earlier answers ({form.history.length})
          </summary>
          <dl className="mt-2 space-y-1.5">
            {form.history.map((h) => (
              <div key={h.id} className="flex items-baseline justify-between gap-3">
                <dt className="truncate text-muted-foreground">
                  {h.name} <span className="text-[10px]">({h.reason === 'ARCHIVED' ? 'archived field' : 'does not apply now'})</span>
                </dt>
                <dd className="max-w-[55%] truncate text-foreground" title={h.display}>{h.display}</dd>
              </div>
            ))}
          </dl>
        </details>
      )}
    </section>
  );
}
