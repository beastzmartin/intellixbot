import React from 'react';
import { CalendarClock } from 'lucide-react';
import { cn } from '@/lib/utils';
import { dueState, formatDue } from '@/lib/tasks/task-format';
import { TONE_CLASSES, dueTone } from '@/lib/ui/status-tokens';

/**
 * Relative due date ("Today", "Tomorrow", "12 Jan") that turns warning on the day and danger once overdue.
 * Uses the same rules as the task table so every surface agrees.
 */
export function DueLabel({
  dueDate,
  statusCategory,
  timeZone,
  className,
}: {
  dueDate: string | null | undefined;
  statusCategory?: string | null;
  timeZone?: string | null;
  className?: string;
}) {
  if (!dueDate) return null;
  const state = dueState({ dueDate, status: statusCategory ? { category: statusCategory } : null }, timeZone);
  const tone = dueTone(state);
  const text = formatDue(dueDate, timeZone);
  return (
    <span
      className={cn('inline-flex items-center gap-1 text-xs tabular-nums', tone === 'neutral' ? 'text-muted-foreground' : TONE_CLASSES[tone].text, className)}
      title={state === 'overdue' ? `Overdue · ${text}` : `Due ${text}`}
    >
      <CalendarClock aria-hidden className="h-3.5 w-3.5" strokeWidth={1.5} />
      {state === 'overdue' && <span className="sr-only">Overdue,</span>}
      {text}
    </span>
  );
}
