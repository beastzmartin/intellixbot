'use client';

import React from 'react';
import type { ConversionSettings } from '@/lib/api/ideas.api';
import { fieldClass } from './IdeaShared';

export interface ConversionDraft {
  mode: ConversionSettings['mode'];
  afterDays: string;
  at: string;
  confirmShare: boolean;
}

export const EMPTY_CONVERSION: ConversionDraft = { mode: 'MANUAL', afterDays: '7', at: '', confirmShare: false };

/** Returns a message when the chosen conversion settings are incomplete. */
export function conversionProblem(draft: ConversionDraft, isPrivate: boolean): string | null {
  if (draft.mode === 'MANUAL') return null;
  if (draft.mode === 'AFTER_DAYS') {
    const days = Number(draft.afterDays);
    if (!Number.isInteger(days) || days < 1 || days > 365) return 'Choose between 1 and 365 days.';
  }
  if (draft.mode === 'AT_DATETIME' && !(new Date(draft.at).getTime() > Date.now())) {
    return 'Choose a date and time in the future.';
  }
  if (isPrivate && !draft.confirmShare) return 'Confirm that this private idea may be shared through the task.';
  return null;
}

export function toConversionSettings(draft: ConversionDraft): ConversionSettings {
  return {
    mode: draft.mode,
    ...(draft.mode === 'AFTER_DAYS' ? { afterDays: Number(draft.afterDays) } : {}),
    ...(draft.mode === 'AT_DATETIME' ? { at: new Date(draft.at).toISOString() } : {}),
    ...(draft.confirmShare ? { confirmShare: true } : {}),
  };
}

export function ConversionFields({ value, onChange, isPrivate }: { value: ConversionDraft; onChange: (v: ConversionDraft) => void; isPrivate: boolean }) {
  const set = (patch: Partial<ConversionDraft>) => onChange({ ...value, ...patch });
  return (
    <div className="space-y-2">
      <select aria-label="Task conversion" className={fieldClass} value={value.mode}
        onChange={(e) => set({ mode: e.target.value as ConversionDraft['mode'] })}>
        <option value="MANUAL">Manual conversion</option>
        <option value="AFTER_DAYS">Convert after a number of days</option>
        <option value="AT_DATETIME">Convert on a date and time</option>
        <option value="AFTER_APPROVAL">Convert after approval</option>
      </select>
      {value.mode === 'AFTER_DAYS' && (
        <label className="flex items-center gap-2 text-xs text-muted-foreground">
          Convert after
          <input type="number" min={1} max={365} className={`${fieldClass} !w-24`} value={value.afterDays}
            onChange={(e) => set({ afterDays: e.target.value })} />
          days
        </label>
      )}
      {value.mode === 'AT_DATETIME' && (
        <input type="datetime-local" aria-label="Conversion date and time" className={fieldClass} value={value.at}
          onChange={(e) => set({ at: e.target.value })} />
      )}
      {value.mode === 'AFTER_APPROVAL' && (
        <p className="text-xs text-muted-foreground">The task is created as soon as a reviewer approves the idea.</p>
      )}
      {value.mode !== 'MANUAL' && isPrivate && (
        <label className="flex items-start gap-2 text-xs text-foreground">
          <input type="checkbox" className="mt-0.5" checked={value.confirmShare} onChange={(e) => set({ confirmShare: e.target.checked })} />
          Share this private idea&apos;s details through the task that gets created.
        </label>
      )}
    </div>
  );
}
