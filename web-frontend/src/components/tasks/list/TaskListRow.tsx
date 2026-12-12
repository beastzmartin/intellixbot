'use client';

import React, { memo, useState } from 'react';
import { Check, FileCheck2, GitBranch, ListChecks, MapPin, MessageSquare, Paperclip, Repeat } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { TaskItem } from '@/lib/api/tasks.api';
import { humanize } from '@/lib/tasks/task-format';
import { TONE_CLASSES, priorityToken, taskCategoryToken } from '@/lib/ui/status-tokens';
import { AvatarStack } from '@/components/workspace-ui/AvatarStack';
import { DueLabel } from '@/components/workspace-ui/DueLabel';

export interface TaskListRowProps {
  task: TaskItem;
  timezone?: string | null;
  selected: boolean;
  /** Some row is selected: checkboxes stay visible on every row. */
  selecting: boolean;
  isPersonalWorkspace: boolean;
  onToggleSelect: (id: string) => void;
  /** Resolves true when the task ended up done (false if a gate stopped it or it failed). */
  onToggleComplete: (task: TaskItem) => Promise<boolean>;
  onOpen: (id: string) => void;
  onPrefetch?: (id: string) => void;
  /** The row's "…" menu. */
  actions?: React.ReactNode;
}

/**
 * One task in the Tasks list. Completing strikes the row through at once and settles when the server answers
 * (completion gates such as proof can still stop it, and then the row returns). Overdue rows get a thin
 * left accent rather than a red background.
 */
function TaskListRowImpl({ task, timezone, selected, selecting, isPersonalWorkspace, onToggleSelect, onToggleComplete, onOpen, onPrefetch, actions }: TaskListRowProps) {
  const [pending, setPending] = useState<boolean | null>(null);
  const serverDone = task.status?.category === 'DONE';
  const done = pending ?? serverDone;
  const overdue = !done && Boolean(task.dueDate) && new Date(task.dueDate as string).getTime() < Date.now();

  const checklistItems = (task.checklists || []).flatMap((cl) => (cl.items || []).filter((i) => !i.isArchived));
  const checklistDone = checklistItems.filter((i) => i.isCompleted).length;
  const deptNames = isPersonalWorkspace
    ? []
    : task.departments && task.departments.length > 0
      ? task.departments.map((d) => d.department?.name).filter((n): n is string => Boolean(n))
      : task.department?.name
        ? [task.department.name]
        : [];
  const prio = priorityToken(task.priority);
  const status = taskCategoryToken(task.status?.category);
  const people = (task.assignments || []).map((a) => ({ id: a.userId, name: a.user?.displayName || 'Member', avatarUrl: a.user?.avatarUrl }));
  const counts = (task as { _count?: { subtasks?: number; comments?: number; attachments?: number } })._count;

  const toggleComplete = async () => {
    if (pending !== null) return;
    const target = !serverDone;
    setPending(target);
    const ended = await onToggleComplete(task).catch(() => serverDone);
    // Hold the new look until the refreshed task arrives; snap back if the change did not happen
    if (ended !== target) setPending(null);
  };

  // Once the list refreshes with the server's answer, follow it again
  if (pending !== null && pending === serverDone) setPending(null);

  return (
    <div
      onMouseEnter={() => onPrefetch?.(task.id)}
      onFocus={() => onPrefetch?.(task.id)}
      className={cn(
        'group relative flex min-h-[52px] items-center gap-3 border-b border-border px-4 py-2 transition-colors duration-150 last:border-b-0 hover:bg-surface-hover focus-within:bg-surface-hover',
        selected && 'bg-primary/5 hover:bg-primary/5',
        overdue && 'shadow-[inset_2px_0_0_rgb(var(--destructive-rgb))]',
      )}
    >
      <input
        type="checkbox"
        checked={selected}
        onChange={() => onToggleSelect(task.id)}
        aria-label={`Select ${task.title}`}
        className={cn(
          'relative z-10 h-4 w-4 shrink-0 cursor-pointer rounded border-border accent-[var(--primary)] transition-opacity',
          selecting || selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-sm:opacity-100',
        )}
      />

      <button
        type="button"
        onClick={toggleComplete}
        aria-pressed={done}
        aria-label={done ? `Reopen ${task.title}` : `Complete ${task.title}`}
        className={cn(
          'relative z-10 inline-flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-full border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
          done ? 'border-success bg-success text-success-foreground' : 'border-border-strong hover:border-primary',
        )}
      >
        {done && <Check className="h-3 w-3" strokeWidth={2.5} aria-hidden />}
      </button>

      <div className={cn('flex min-w-0 flex-1 flex-col transition-opacity duration-200', done && 'opacity-60')}>
        <div className="flex min-w-0 items-center gap-2">
          {prio.tone !== 'neutral' && <span title={`${prio.label} priority`} aria-label={`${prio.label} priority`} className={cn('h-1.5 w-1.5 shrink-0 rounded-full', TONE_CLASSES[prio.tone].dot)} />}
          {/* The whole row opens the task; the title button carries the accessible name */}
          <button type="button" data-row-open onClick={() => onOpen(task.id)} className="min-w-0 truncate rounded-sm text-left text-[13px] font-medium text-foreground after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring">
            <span className={cn(done && 'text-muted-foreground line-through decoration-muted-foreground/60')}>{task.title}</span>
          </button>
          {task.taskKey && <span className="hidden shrink-0 font-mono text-[11px] text-muted-foreground lg:inline">{task.taskKey}</span>}
          {task.recurrenceRule && <Repeat className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-label="Repeats" />}
          {task.requiresLocationVerification && <MapPin className="h-3.5 w-3.5 shrink-0 text-muted-foreground" strokeWidth={1.5} aria-label="On-site check required" />}
          {task.approvalStatus && task.approvalStatus !== 'NONE' && (
            <span className="inline-flex shrink-0 items-center gap-1 text-[11px] text-muted-foreground">
              <FileCheck2 className="h-3 w-3" strokeWidth={1.5} aria-hidden />
              {humanize(task.approvalStatus)}
            </span>
          )}
        </div>
        <div className="mt-0.5 flex min-w-0 items-center gap-2 text-xs text-muted-foreground">
          <span className="inline-flex shrink-0 items-center gap-1.5">
            <span aria-hidden className={cn('h-1.5 w-1.5 rounded-full', TONE_CLASSES[status.tone].dot)} />
            {task.status?.name || status.label}
          </span>
          {task.project?.name && <span className="truncate">· {task.project.name}</span>}
          {deptNames.slice(0, 1).map((n) => (
            <span key={n} className="hidden truncate sm:inline">· {n}</span>
          ))}
          {(task.labels || []).slice(0, 2).map((rel) => {
            const lbl = rel.label || (rel as unknown as { id?: string; name?: string });
            return (
              <span key={rel.labelId || lbl?.id} className="hidden shrink-0 rounded border border-border px-1 text-[11px] md:inline">
                {lbl?.name}
              </span>
            );
          })}
        </div>
      </div>

      <div className="relative z-10 hidden shrink-0 items-center gap-3 text-xs text-muted-foreground sm:flex">
        {checklistItems.length > 0 && (
          <span className="inline-flex items-center gap-1 tabular-nums" title="Checklist">
            <ListChecks className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
            {checklistDone}/{checklistItems.length}
          </span>
        )}
        {(counts?.subtasks || 0) > 0 && (
          <span className="inline-flex items-center gap-1 tabular-nums" title="Subtasks">
            <GitBranch className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
            {counts?.subtasks}
          </span>
        )}
        {(counts?.comments || 0) > 0 && (
          <span className="hidden items-center gap-1 tabular-nums lg:inline-flex" title="Comments">
            <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
            {counts?.comments}
          </span>
        )}
        {(counts?.attachments || 0) > 0 && (
          <span className="hidden items-center gap-1 tabular-nums lg:inline-flex" title="Files">
            <Paperclip className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
            {counts?.attachments}
          </span>
        )}
        <DueLabel dueDate={task.dueDate} statusCategory={done ? 'DONE' : task.status?.category} timeZone={task.dueTimezone || timezone} />
        <AvatarStack people={people} />
      </div>

      {actions && <div className="relative z-10 shrink-0 opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 max-sm:opacity-100">{actions}</div>}
    </div>
  );
}

export const TaskListRow = memo(TaskListRowImpl);
