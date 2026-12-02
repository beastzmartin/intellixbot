'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Archive, ChevronDown, ChevronUp, Columns3, Copy, GripVertical, Pencil, Plus, RotateCcw } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { FieldIcon } from '@/components/tasks/fields/FieldInput';
import { CustomFieldContext, CustomFieldDefinition, FieldMember, customFieldsApi } from '@/lib/api/custom-fields.api';
import { WorkspaceTaskSettingsBundle } from '@/lib/api/task-settings.api';
import { projectsApi } from '@/lib/api/projects.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { tasksApi } from '@/lib/api/tasks.api';
import { fieldTypeLabel } from '@/lib/tasks/custom-fields';
import { cn } from '@/lib/utils';
import { FieldBuilder } from './FieldBuilder';

interface FieldsTabProps {
  workspaceId: string;
  bundle: WorkspaceTaskSettingsBundle;
  onStatusChange: (status: 'idle' | 'saving' | 'saved' | 'error', msg?: string) => void;
}
interface Named {
  id: string;
  name: string;
}

const iconButton =
  'inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-40';

export function FieldsTab({ workspaceId, onStatusChange }: FieldsTabProps) {
  const [fields, setFields] = useState<CustomFieldDefinition[] | null>(null);
  const [context, setContext] = useState<CustomFieldContext | null>(null);
  const [departments, setDepartments] = useState<Named[]>([]);
  const [projects, setProjects] = useState<Named[]>([]);
  const [members, setMembers] = useState<FieldMember[]>([]);
  const [failed, setFailed] = useState('');
  const [tab, setTab] = useState<'ACTIVE' | 'ARCHIVED'>('ACTIVE');
  const [editing, setEditing] = useState<CustomFieldDefinition | 'new' | null>(null);
  const [archiving, setArchiving] = useState<CustomFieldDefinition | null>(null);
  const [busy, setBusy] = useState('');
  const [dragged, setDragged] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [list, ctx] = await Promise.all([customFieldsApi.list(workspaceId, true), customFieldsApi.context(workspaceId)]);
      setFields(list);
      setContext(ctx);
      setFailed('');
    } catch (e) {
      setFailed((e as Error).message || 'Custom fields could not be loaded.');
    }
  }, [workspaceId]);

  useEffect(() => {
    setFields(null);
    setEditing(null);
    load();
    Promise.all([
      workspacesApi.getDepartments(workspaceId).catch(() => []),
      projectsApi.getProjects(workspaceId).catch(() => []),
      tasksApi.getCreateContext(workspaceId).catch(() => null),
    ]).then(([d, p, c]) => {
      setDepartments(d);
      setProjects(p as Named[]);
      setMembers(
        (c?.allWorkspaceMembers || []).map((m: { userId: string; user?: { displayName?: string; avatarUrl?: string } }) => ({
          id: m.userId,
          displayName: m.user?.displayName || null,
          avatarUrl: m.user?.avatarUrl || null,
        })),
      );
    });
  }, [workspaceId, load]);

  const run = async (id: string, action: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(id);
    onStatusChange('saving');
    try {
      await action();
      await load();
      onStatusChange('saved', done);
    } catch (e) {
      onStatusChange('error', (e as Error).message || 'Not saved. Try again.');
    } finally {
      setBusy('');
    }
  };

  const active = (fields || []).filter((f) => !f.isArchived);
  const archived = (fields || []).filter((f) => f.isArchived);
  const shown = tab === 'ACTIVE' ? active : archived;

  const move = (id: string, to: number) => {
    const moving = active.find((f) => f.id === id);
    if (!moving || active.indexOf(moving) === to || to < 0 || to >= active.length) return;
    const next = active.filter((f) => f.id !== id);
    next.splice(to, 0, moving);
    setFields([...next, ...archived]);
    run(id, () => customFieldsApi.reorder(workspaceId, [...next, ...archived].map((f) => f.id)), 'Order saved');
  };

  const scopeText = (f: CustomFieldDefinition) => {
    if (f.scopeType === 'WORKSPACE') return 'All tasks';
    const pool = f.scopeType === 'DEPARTMENT' ? departments : projects;
    const names = f.scopeType === 'TASK_TYPE' ? f.scopeIds : f.scopeIds.map((id) => pool.find((x) => x.id === id)?.name).filter(Boolean);
    const more = f.scopeIds.length - Math.min(names.length, 3);
    if (names.length === 0) return f.scopeIds.length ? `${f.scopeIds.length} ${f.scopeType === 'PROJECT' ? 'projects' : 'departments'}` : 'Nowhere: its departments or projects were deleted';
    return `${names.slice(0, 3).join(', ')}${more > 0 ? ` +${more}` : ''}`;
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-base font-bold text-foreground">Custom Fields</h2>
          <p className="mt-1 text-xs text-muted-foreground">Define custom fields that appear on tasks across your workspace.</p>
        </div>
        {context?.canCreate && (
          <Button onClick={() => setEditing('new')} className="shrink-0">
            <Plus className="h-4 w-4" aria-hidden="true" /> New Custom Field
          </Button>
        )}
      </div>

      {context?.onlyDepartmentIds && (context.canCreate || context.canUpdate) && (
        <p className="rounded-xl border border-border bg-muted/30 p-3 text-xs text-muted-foreground">You can manage fields of the departments you lead.</p>
      )}

      {archived.length > 0 && (
        <div role="tablist" aria-label="Custom fields" className="inline-flex rounded-xl border border-border p-0.5 text-xs font-medium">
          {([['ACTIVE', `Active (${active.length})`], ['ARCHIVED', `Archived (${archived.length})`]] as const).map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} className={cn('rounded-lg px-3 py-1.5', tab === id ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}>
              {label}
            </button>
          ))}
        </div>
      )}

      {failed ? (
        <div role="alert" className="rounded-2xl border border-border bg-card p-8 text-center text-sm">
          <p className="text-muted-foreground">{failed}</p>
          <Button variant="secondary" size="sm" className="mt-3" onClick={load}>Try again</Button>
        </div>
      ) : !fields || !context ? (
        <div className="space-y-2" aria-busy="true">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16 rounded-2xl" />)}</div>
      ) : shown.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border bg-card px-6 py-12 text-center">
          <Columns3 className="mx-auto h-7 w-7 text-muted-foreground" aria-hidden="true" />
          <p className="mt-3 text-sm font-semibold">{tab === 'ACTIVE' ? 'No custom fields yet' : 'No archived fields'}</p>
          {tab === 'ACTIVE' && (
            <>
              <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">Add the details your team needs on a task, such as a customer type, a budget or a reviewer.</p>
              {context.canCreate && (
                <Button className="mt-4" onClick={() => setEditing('new')}><Plus className="h-4 w-4" aria-hidden="true" /> New Custom Field</Button>
              )}
            </>
          )}
        </div>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-card">
          {shown.map((f, i) => {
            const sortable = tab === 'ACTIVE' && context.canReorder;
            const can = f.canManage;
            return (
              <li
                key={f.id}
                draggable={sortable}
                onDragStart={(e) => {
                  setDragged(f.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  if (!dragged) return;
                  e.preventDefault();
                  setOver(f.id);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  if (dragged) move(dragged, i);
                  setDragged(null);
                  setOver(null);
                }}
                onDragEnd={() => {
                  setDragged(null);
                  setOver(null);
                }}
                className={cn('flex flex-wrap items-center gap-3 px-3 py-3 sm:flex-nowrap sm:px-4', dragged === f.id && 'opacity-50', over === f.id && dragged !== f.id && 'bg-primary/5')}
              >
                {sortable && (
                  <span className="flex items-center">
                    <GripVertical className="hidden h-4 w-4 cursor-grab text-muted-foreground sm:block" aria-hidden="true" />
                    <span className="flex flex-col">
                      <button type="button" aria-label={`Move ${f.name} up`} disabled={i === 0 || Boolean(busy)} onClick={() => move(f.id, i - 1)} className="rounded p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30"><ChevronUp className="h-3.5 w-3.5" aria-hidden="true" /></button>
                      <button type="button" aria-label={`Move ${f.name} down`} disabled={i === shown.length - 1 || Boolean(busy)} onClick={() => move(f.id, i + 1)} className="rounded p-0.5 text-muted-foreground hover:text-foreground disabled:opacity-30"><ChevronDown className="h-3.5 w-3.5" aria-hidden="true" /></button>
                    </span>
                  </span>
                )}
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-muted text-muted-foreground"><FieldIcon type={f.fieldType} className="h-4 w-4" /></span>
                <div className="min-w-0 flex-1 basis-40">
                  <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
                    <span className="truncate">{f.name}</span>
                    <Badge variant={f.isRequired ? 'warning' : 'secondary'}>{f.isRequired ? 'Required' : 'Optional'}</Badge>
                    {f.isArchived && <Badge variant="secondary">Archived</Badge>}
                  </p>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    {fieldTypeLabel(f.fieldType)} · {scopeText(f)}
                    {context.valueCounts[f.id] ? ` · ${context.valueCounts[f.id]} task${context.valueCounts[f.id] === 1 ? '' : 's'}` : ''}
                  </p>
                </div>
                {can && (
                  <div className="ml-auto flex shrink-0 items-center gap-0.5">
                    {f.isArchived
                      ? context.canRestore && (
                          <Button size="sm" variant="secondary" loading={busy === f.id} onClick={() => run(f.id, () => customFieldsApi.restore(f.id), 'Field restored')}>
                            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" /> Restore
                          </Button>
                        )
                      : (
                        <>
                          {context.canUpdate && <button type="button" title="Edit" aria-label={`Edit ${f.name}`} onClick={() => setEditing(f)} className={iconButton}><Pencil className="h-4 w-4" aria-hidden="true" /></button>}
                          {context.canCreate && <button type="button" title="Duplicate" aria-label={`Duplicate ${f.name}`} disabled={Boolean(busy)} onClick={() => run(f.id, () => customFieldsApi.duplicate(f.id), 'Field duplicated')} className={iconButton}><Copy className="h-4 w-4" aria-hidden="true" /></button>}
                          {context.canArchive && <button type="button" title="Archive" aria-label={`Archive ${f.name}`} disabled={Boolean(busy)} onClick={() => setArchiving(f)} className={iconButton}><Archive className="h-4 w-4" aria-hidden="true" /></button>}
                        </>
                      )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {editing && context && (
        <FieldBuilder
          key={editing === 'new' ? 'new' : editing.id}
          workspaceId={workspaceId}
          field={editing === 'new' ? undefined : editing}
          context={context}
          departments={departments}
          projects={projects}
          members={members}
          onClose={() => setEditing(null)}
          onSaved={(message) => {
            setEditing(null);
            setTab('ACTIVE');
            load();
            onStatusChange('saved', message);
          }}
        />
      )}

      <Dialog isOpen={Boolean(archiving)} onClose={() => setArchiving(null)} ariaLabel="Archive field" className="max-w-sm">
        <div className="space-y-4 p-6">
          <p className="text-sm font-semibold">Archive “{archiving?.name}”?</p>
          <p className="text-xs text-muted-foreground">
            It disappears from task forms. {archiving && context?.valueCounts[archiving.id] ? `Answers on ${context.valueCounts[archiving.id]} tasks are kept` : 'Answers are kept'}, and you can restore it at any time.
          </p>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" size="sm" onClick={() => setArchiving(null)}>Cancel</Button>
            <Button
              size="sm"
              onClick={() => {
                const f = archiving!;
                setArchiving(null);
                run(f.id, () => customFieldsApi.archive(f.id), 'Field archived');
              }}
            >
              Archive
            </Button>
          </div>
        </div>
      </Dialog>
    </div>
  );
}
