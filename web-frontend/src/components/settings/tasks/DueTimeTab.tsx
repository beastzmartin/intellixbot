'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Clock, Globe, Loader2, User } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { fieldBox } from '@/components/tasks/fields/FieldInput';
import { DueTimeSettings, taskSettingsApi } from '@/lib/api/task-settings.api';
import { DUE_TIME_CHOICES, dueSourceLabel, timeLabel } from '@/lib/tasks/custom-fields';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';

type Status = 'idle' | 'saving' | 'saved' | 'error';

/** The choices of one setting. `null` is "Same as workspace". */
function TimeChoice({
  label, value, inherit, disabled, saving, onPick, onDirty,
}: {
  label: string;
  value: string | null;
  inherit?: string;
  disabled?: boolean;
  saving?: boolean;
  onPick: (time: string | null) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const custom = value !== null && !DUE_TIME_CHOICES.includes(value);
  const [open, setOpen] = useState(custom);
  const [draft, setDraft] = useState(value || '');
  const group = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setOpen(value !== null && !DUE_TIME_CHOICES.includes(value));
    setDraft(value || '');
  }, [value]);
  const waiting = open && draft !== (value || '');
  useEffect(() => onDirty(waiting), [waiting, onDirty]);

  const choices: Array<{ id: string; text: string; on: boolean; pick: () => void }> = [
    ...(inherit === undefined ? [] : [{ id: 'same', text: 'Same as workspace', on: value === null && !open, pick: () => onPick(null) }]),
    ...DUE_TIME_CHOICES.map((t) => ({ id: t, text: timeLabel(t), on: value === t && !open, pick: () => onPick(t) })),
    {
      id: 'custom',
      text: custom && !waiting ? `Custom, ${timeLabel(value)}` : 'Custom',
      on: open,
      pick: () => {
        setOpen(true);
        setDraft(value || inherit || '');
      },
    },
  ];
  const arrows = (e: React.KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    e.preventDefault();
    const all = Array.from(group.current?.querySelectorAll<HTMLButtonElement>('[role="radio"]:not([disabled])') || []);
    all[(all.indexOf(document.activeElement as HTMLButtonElement) + step + all.length) % all.length]?.focus();
  };

  return (
    <div className="space-y-3">
      <div ref={group} role="radiogroup" aria-label={label} onKeyDown={arrows} className="flex flex-wrap gap-2">
        {choices.map((c) => (
          <button
            key={c.id}
            type="button"
            role="radio"
            aria-checked={c.on}
            disabled={disabled || saving}
            onClick={() => {
              if (c.id !== 'custom') setOpen(false);
              if (c.id === 'custom' || !c.on) c.pick();
            }}
            className={cn(
              'h-9 rounded-xl border px-3.5 text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed',
              c.on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-surface text-foreground hover:bg-surface-hover disabled:hover:bg-surface',
              disabled && !c.on && 'opacity-60',
            )}
          >
            {c.text}
          </button>
        ))}
      </div>
      {open && !disabled && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (draft && waiting) onPick(draft);
          }}
        >
          <input type="time" aria-label={`Custom time, ${label}`} required value={draft} onChange={(e) => setDraft(e.target.value)} className={cn(fieldBox(), 'h-9 w-36')} />
          <Button type="submit" size="md" disabled={!draft || !waiting} loading={saving}>Save</Button>
        </form>
      )}
    </div>
  );
}

export function DueTimeTab({ workspaceId, onStatusChange }: { workspaceId: string; onStatusChange: (s: Status, msg?: string) => void }) {
  const { registerUnsavedGuard } = useWorkspace();
  const [data, setData] = useState<DueTimeSettings | null>(null);
  const [failed, setFailed] = useState('');
  const [saving, setSaving] = useState<'workspace' | 'personal' | null>(null);
  const dirty = useRef({ workspace: false, personal: false });

  const load = useCallback(async () => {
    try {
      setData(await taskSettingsApi.getDueTime(workspaceId));
      setFailed('');
    } catch (e) {
      setFailed((e as Error).message || 'The due time could not be loaded.');
    }
  }, [workspaceId]);
  useEffect(() => {
    setData(null);
    load();
  }, [load]);

  const mark = useCallback(
    (which: 'workspace' | 'personal', on: boolean) => {
      dirty.current[which] = on;
      registerUnsavedGuard('default_due_time', dirty.current.workspace || dirty.current.personal);
    },
    [registerUnsavedGuard],
  );
  const markWorkspace = useCallback((on: boolean) => mark('workspace', on), [mark]);
  const markPersonal = useCallback((on: boolean) => mark('personal', on), [mark]);
  useEffect(() => () => registerUnsavedGuard('default_due_time', false), [registerUnsavedGuard]);

  const save = async (which: 'workspace' | 'personal', optimistic: (d: DueTimeSettings) => DueTimeSettings, request: () => Promise<DueTimeSettings>) => {
    if (!data || saving) return;
    const before = data;
    setData(optimistic(data));
    setSaving(which);
    onStatusChange('saving');
    try {
      setData(await request());
      onStatusChange('saved', 'Due time saved');
    } catch (e) {
      setData(before);
      onStatusChange('error', (e as Error).message || 'The due time was not saved.');
    } finally {
      setSaving(null);
    }
  };
  /** The preview follows the choice at once; the server's answer replaces it. */
  const effective = (d: DueTimeSettings): DueTimeSettings => ({
    ...d,
    effective:
      d.personal.time && d.workspace.allowPersonal
        ? { time: d.personal.time, source: 'PERSONAL' }
        : { time: d.workspace.time, source: 'WORKSPACE' },
  });

  if (failed)
    return (
      <div role="alert" className="rounded-2xl border border-border bg-card p-8 text-center text-sm">
        <p className="text-muted-foreground">{failed}</p>
        <Button variant="secondary" size="sm" className="mt-3" onClick={load}>Try again</Button>
      </div>
    );
  if (!data)
    return (
      <div className="max-w-3xl space-y-4" aria-busy="true">
        <Skeleton className="h-12" />
        <Skeleton className="h-36 rounded-2xl" />
        <Skeleton className="h-36 rounded-2xl" />
      </div>
    );

  const card = 'space-y-4 rounded-2xl border border-border bg-card p-5';
  return (
    <div className="max-w-3xl space-y-5">
      <div>
        <h2 className="text-base font-bold text-foreground">Default due time</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          When a due date is picked without a time, the task is due at this time. Existing tasks don’t change.
        </p>
      </div>

      <section className={card} aria-label="Workspace due time">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <h3 className="flex items-center gap-2 text-sm font-bold"><Globe className="h-4 w-4 text-primary" aria-hidden="true" /> Workspace <span className="font-normal text-muted-foreground">For everyone</span></h3>
          <span className="text-xs text-muted-foreground">Time zone: {data.timezone}</span>
        </div>
        <TimeChoice
          label="Workspace due time"
          value={data.workspace.time}
          disabled={!data.workspace.canManage}
          saving={saving === 'workspace'}
          onDirty={markWorkspace}
          onPick={(time) =>
            time &&
            save('workspace', (d) => effective({ ...d, workspace: { ...d.workspace, time } }), () => taskSettingsApi.setWorkspaceDueTime(workspaceId, { time }))
          }
        />
        {data.workspace.canManage ? (
          <label className="flex cursor-pointer items-center gap-2 border-t border-border pt-3 text-xs">
            <input
              type="checkbox"
              checked={data.workspace.allowPersonal}
              disabled={Boolean(saving)}
              onChange={(e) => {
                const allowPersonal = e.target.checked;
                save('workspace', (d) => effective({ ...d, workspace: { ...d.workspace, allowPersonal } }), () => taskSettingsApi.setWorkspaceDueTime(workspaceId, { allowPersonal }));
              }}
            />
            Let people set their own time
          </label>
        ) : (
          <p className="text-xs text-muted-foreground">Owners and administrators can change this.</p>
        )}
        {data.workspace.updatedBy && data.workspace.updatedAt && (
          <p className="text-[11px] text-muted-foreground">Last changed by {data.workspace.updatedBy}, {new Date(data.workspace.updatedAt).toLocaleDateString()}</p>
        )}
      </section>

      <section className={card} aria-label="Your due time">
        <h3 className="flex items-center gap-2 text-sm font-bold"><User className="h-4 w-4 text-primary" aria-hidden="true" /> Just me <span className="font-normal text-muted-foreground">Overrides the workspace</span></h3>
        <TimeChoice
          label="Your due time"
          value={data.personal.time}
          inherit={data.workspace.time}
          disabled={!data.workspace.allowPersonal}
          saving={saving === 'personal'}
          onDirty={markPersonal}
          onPick={(time) => save('personal', (d) => effective({ ...d, personal: { ...d.personal, time } }), () => taskSettingsApi.setPersonalDueTime(workspaceId, time))}
        />
        <p className="text-xs text-muted-foreground">
          {data.workspace.allowPersonal ? 'Only for tasks you create in this workspace.' : 'An administrator has turned off personal times in this workspace.'}
        </p>
      </section>

      <p role="status" className="flex items-center gap-2 rounded-2xl border border-primary/20 bg-primary/5 px-5 py-4 text-sm">
        {saving ? <Loader2 className="h-4 w-4 animate-spin text-primary" aria-hidden="true" /> : <Clock className="h-4 w-4 text-primary" aria-hidden="true" />}
        <span>
          Your new tasks are due at <strong>{timeLabel(data.effective.time)}</strong> · {dueSourceLabel(data.effective.source)}.
        </span>
      </p>
    </div>
  );
}
