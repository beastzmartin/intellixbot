'use client';

import React from 'react';
import { Columns3 } from 'lucide-react';
import { Skeleton } from '@/components/ui/Skeleton';
import type { CustomFieldDefinition, FieldMember } from '@/lib/api/custom-fields.api';
import { FieldIcon, FieldInput } from './FieldInput';
import { FieldValue } from './FieldValue';

/** The custom fields section of the task form. Nothing is shown when no field applies. */
export function TaskFormFields({
  fields, values, errors, members, timezone, loading, failed, onRetry, onChange, disabled,
}: {
  fields: CustomFieldDefinition[];
  values: Record<string, string>;
  errors: Record<string, string>;
  members: FieldMember[];
  timezone: string;
  loading: boolean;
  failed: boolean;
  onRetry: () => void;
  onChange: (id: string, value: string) => void;
  disabled?: boolean;
}) {
  if (failed)
    return (
      <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 p-3 text-xs text-destructive">
        Custom fields could not be loaded.{' '}
        <button type="button" onClick={onRetry} className="font-semibold underline">
          Try again
        </button>
      </p>
    );
  if (loading && fields.length === 0) return <Skeleton className="h-14" />;
  if (fields.length === 0) return null;
  return (
    <section aria-label="Custom fields" aria-busy={loading} className="space-y-3">
      <h3 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
        <Columns3 className="h-3.5 w-3.5 text-primary" aria-hidden="true" /> Custom fields
      </h3>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {fields.map((f) => {
          const id = `cf-${f.id}`;
          const error = errors[f.id];
          const notes = [f.description && `${id}-help`, error && `${id}-error`].filter(Boolean).join(' ') || undefined;
          return (
            <div key={f.id} className={f.fieldType === 'LONG_TEXT' ? 'sm:col-span-2' : undefined}>
              <label htmlFor={id} className="mb-1 flex items-center gap-1.5 text-xs font-medium text-foreground">
                <FieldIcon type={f.fieldType} className="text-muted-foreground" />
                <span className="truncate">{f.name}</span>
                {f.isRequired && <span className="text-destructive" aria-label="required">*</span>}
              </label>
              {f.canEdit === false ? (
                <p className="min-h-9 rounded-xl border border-border bg-muted/40 px-3 py-2 text-sm">
                  <FieldValue field={f} value={values[f.id]} members={members} timezone={timezone} />
                </p>
              ) : (
                <FieldInput
                  id={id}
                  field={f}
                  value={values[f.id] ?? ''}
                  onChange={(v) => onChange(f.id, v)}
                  members={members}
                  timezone={timezone}
                  disabled={disabled}
                  error={Boolean(error)}
                  describedBy={notes}
                />
              )}
              {f.description && <p id={`${id}-help`} className="mt-1 text-[11px] text-muted-foreground">{f.description}</p>}
              {error && <p id={`${id}-error`} role="alert" className="mt-1 text-[11px] font-medium text-destructive">{error}</p>}
            </div>
          );
        })}
      </div>
    </section>
  );
}
