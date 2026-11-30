'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  CalendarDays,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Plus,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { AdvancedAddTaskModal } from '@/components/tasks/AdvancedAddTaskModal';
import { tasksApi, TaskItem } from '@/lib/api/tasks.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { cn } from '@/lib/utils';

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getPriorityColor(priority?: string): string {
  if (priority === 'URGENT') return 'border-l-rose-500 bg-rose-500/10 text-rose-700 dark:text-rose-300';
  if (priority === 'HIGH') return 'border-l-amber-500 bg-amber-500/10 text-amber-700 dark:text-amber-300';
  if (priority === 'MEDIUM') return 'border-l-sky-500 bg-sky-500/10 text-sky-700 dark:text-sky-300';
  return 'border-l-slate-400 bg-muted text-foreground';
}

export default function CalendarPage() {
  const { activeWorkspace, activeWorkspaceId, workspaceEpoch } = useWorkspace();

  const [cursorDate, setCursorDate] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [scope, setScope] = useState<'my' | 'workspace'>('workspace');
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [selectedDateStr, setSelectedDateStr] = useState<string | null>(null);

  const loadTasks = useCallback(async () => {
    if (!activeWorkspaceId) {
      setTasks([]);
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      if (scope === 'my') {
        const my = await tasksApi.getMyTasks('all', activeWorkspaceId).catch(() => []);
        setTasks(Array.isArray(my) ? my : []);
      } else {
        const res = await tasksApi
          .queryTasks({ workspaceId: activeWorkspaceId, limit: 250 })
          .catch(() => ({ data: [] }));
        const list = Array.isArray(res?.data) ? res.data : [];
        if (list.length > 0) {
          setTasks(list);
        } else {
          const my = await tasksApi.getMyTasks('all', activeWorkspaceId).catch(() => []);
          setTasks(Array.isArray(my) ? my : []);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, scope, workspaceEpoch]);

  useEffect(() => {
    void loadTasks();
  }, [loadTasks]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const onChanged = () => void loadTasks();
    window.addEventListener('task:created', onChanged);
    window.addEventListener('task:updated', onChanged);
    return () => {
      window.removeEventListener('task:created', onChanged);
      window.removeEventListener('task:updated', onChanged);
    };
  }, [loadTasks]);

  useRealtimeChannel(activeWorkspaceId ? `workspace:${activeWorkspaceId}` : null, {
    'task.created': () => void loadTasks(),
    'task.updated': () => void loadTasks(),
    'task.deleted': () => void loadTasks(),
    'task.status.changed': () => void loadTasks(),
    'checklist.updated': () => void loadTasks(),
  });

  const year = cursorDate.getFullYear();
  const month = cursorDate.getMonth();
  const monthLabel = cursorDate.toLocaleDateString(undefined, { month: 'long', year: 'numeric' });

  const calendarCells = useMemo(() => {
    const firstDayOfMonth = new Date(year, month, 1);
    const startOffset = firstDayOfMonth.getDay();
    const gridStart = new Date(year, month, 1 - startOffset);
    const cells: Date[] = [];
    for (let i = 0; i < 42; i++) {
      cells.push(new Date(gridStart.getFullYear(), gridStart.getMonth(), gridStart.getDate() + i));
    }
    return cells;
  }, [year, month]);

  const tasksByDate = useMemo(() => {
    const map = new Map<string, TaskItem[]>();
    for (const task of tasks) {
      const target = task.dueDate || task.startDate;
      if (!target) continue;
      const d = new Date(target);
      if (Number.isNaN(d.getTime())) continue;
      const key = formatDateKey(d);
      const existing = map.get(key) || [];
      existing.push(task);
      map.set(key, existing);
    }
    return map;
  }, [tasks]);

  const upcomingDeadlines = useMemo(() => {
    return tasks
      .filter((t) => Boolean(t.dueDate) && t.status?.category !== 'DONE')
      .sort((a, b) => new Date(a.dueDate || 0).getTime() - new Date(b.dueDate || 0).getTime())
      .slice(0, 8);
  }, [tasks]);

  const todayKey = formatDateKey(new Date());

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-extrabold tracking-tight text-foreground">
            <CalendarDays className="h-6 w-6 text-primary" />
            <span>Calendar & Deadlines</span>
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Schedule view for tasks and milestones in{' '}
            <span className="font-semibold text-foreground">{activeWorkspace?.name || 'workspace'}</span>.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-xl border border-border bg-surface p-0.5">
            <button
              type="button"
              onClick={() => setScope('workspace')}
              className={cn(
                'rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors',
                scope === 'workspace' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Workspace Tasks
            </button>
            <button
              type="button"
              onClick={() => setScope('my')}
              className={cn(
                'rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors',
                scope === 'my' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              My Tasks Only
            </button>
          </div>

          <Button
            size="sm"
            onClick={() => {
              setSelectedDateStr(todayKey);
              setAddModalOpen(true);
            }}
            className="gap-1.5"
          >
            <Plus className="h-4 w-4" />
            New Task
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-4">
        <Card className="xl:col-span-3">
          <CardHeader className="flex flex-row items-center justify-between border-b border-border p-4">
            <CardTitle className="text-base font-bold">{monthLabel}</CardTitle>
            <div className="flex items-center gap-1.5">
              <Button
                size="sm"
                variant="outline"
                onClick={() => setCursorDate(new Date(year, month - 1, 1))}
                aria-label="Previous month"
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <Button
                size="sm"
                variant="secondary"
                onClick={() => {
                  const now = new Date();
                  setCursorDate(new Date(now.getFullYear(), now.getMonth(), 1));
                }}
              >
                Today
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setCursorDate(new Date(year, month + 1, 1))}
                aria-label="Next month"
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>
          </CardHeader>

          <CardContent className="p-3">
            {loading ? (
              <Skeleton className="h-[460px] w-full rounded-xl" />
            ) : (
              <div>
                <div className="grid grid-cols-7 border-b border-border pb-2 text-center text-[11px] font-bold uppercase tracking-wider text-muted-foreground">
                  {WEEKDAYS.map((day) => (
                    <div key={day}>{day}</div>
                  ))}
                </div>
                <div className="mt-2 grid grid-cols-7 gap-1.5">
                  {calendarCells.map((cellDate) => {
                    const key = formatDateKey(cellDate);
                    const inMonth = cellDate.getMonth() === month;
                    const isToday = key === todayKey;
                    const dayTasks = tasksByDate.get(key) || [];
                    return (
                      <div
                        key={key}
                        className={cn(
                          'group min-h-[96px] rounded-xl border p-1.5 transition-colors',
                          inMonth ? 'border-border bg-background' : 'border-border/40 bg-muted/20 opacity-60',
                          isToday && 'border-primary/60 ring-1 ring-primary/30',
                        )}
                      >
                        <div className="flex items-center justify-between px-1">
                          <span
                            className={cn(
                              'inline-flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-[11px] font-semibold',
                              isToday ? 'bg-primary text-primary-foreground' : 'text-muted-foreground',
                            )}
                          >
                            {cellDate.getDate()}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedDateStr(key);
                              setAddModalOpen(true);
                            }}
                            className="rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:bg-surface-hover hover:text-foreground group-hover:opacity-100"
                            title={`Add task due ${key}`}
                          >
                            <Plus className="h-3 w-3" />
                          </button>
                        </div>

                        <div className="mt-1 space-y-1">
                          {dayTasks.slice(0, 3).map((task) => (
                            <Link
                              key={task.id}
                              href={`/tasks/${task.id}`}
                              className={cn(
                                'block truncate rounded border-l-2 px-1.5 py-0.5 text-[10px] font-medium hover:opacity-85',
                                getPriorityColor(task.priority),
                                task.status?.category === 'DONE' && 'line-through opacity-60',
                              )}
                              title={task.title}
                            >
                              {task.title}
                            </Link>
                          ))}
                          {dayTasks.length > 3 && (
                            <div className="px-1 text-[10px] font-medium text-muted-foreground">
                              +{dayTasks.length - 3} more
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="border-b border-border p-4">
            <CardTitle className="flex items-center gap-2 text-sm font-bold">
              <Clock className="h-4 w-4 text-primary" />
              <span>Upcoming Deadlines</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="p-4 space-y-2.5">
            {upcomingDeadlines.length === 0 ? (
              <div className="py-8 text-center text-xs text-muted-foreground">
                No pending deadlines scheduled in this workspace.
              </div>
            ) : (
              upcomingDeadlines.map((t) => {
                const overdue = t.dueDate && new Date(t.dueDate).getTime() < Date.now();
                return (
                  <Link
                    key={t.id}
                    href={`/tasks/${t.id}`}
                    className="block rounded-xl border border-border bg-background p-3 hover:bg-surface-hover transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="line-clamp-2 text-xs font-semibold text-foreground">{t.title}</span>
                      <Badge variant={overdue ? 'destructive' : 'secondary'} className="shrink-0 text-[10px]">
                        {t.priority}
                      </Badge>
                    </div>
                    <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{t.dueDate ? new Date(t.dueDate).toLocaleDateString() : 'No due date'}</span>
                      {t.status?.name && (
                        <span className="inline-flex items-center gap-1">
                          <CheckCircle2 className="h-3 w-3 text-primary" />
                          {t.status.name}
                        </span>
                      )}
                    </div>
                  </Link>
                );
              })
            )}
          </CardContent>
        </Card>
      </div>

      <AdvancedAddTaskModal
        isOpen={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        workspaceId={activeWorkspaceId || undefined}
        defaultDueDate={selectedDateStr}
        sourceModule="CALENDAR"
        onCreated={() => void loadTasks()}
      />
    </div>
  );
}
