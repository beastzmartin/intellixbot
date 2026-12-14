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
  RefreshCw,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyIllustration } from '@/components/ui/EmptyIllustration';
import { tasksApi, TaskItem } from '@/lib/api/tasks.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { formatDue, priorityLabel } from '@/lib/tasks/task-format';
import { cn } from '@/lib/utils';
import dynamic from 'next/dynamic';

// The task form is large; it loads the first time it is opened, not with this page
const AdvancedAddTaskModal = dynamic(() => import('@/components/tasks/AdvancedAddTaskModal').then((m) => m.AdvancedAddTaskModal), { ssr: false });

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getPriorityTone(priority?: string): string {
  if (priority === 'URGENT') return 'border-l-destructive bg-destructive/8 text-foreground';
  if (priority === 'HIGH') return 'border-l-warning bg-warning/10 text-foreground';
  if (priority === 'MEDIUM') return 'border-l-primary bg-primary/8 text-foreground';
  return 'border-l-border-strong bg-muted/60 text-muted-foreground';
}

export default function CalendarPage() {
  const { activeWorkspace, activeWorkspaceId, workspaceEpoch, hasResolvedContext, isModuleEnabled, hasPermission } = useWorkspace();
  const canCreateTask = hasResolvedContext && isModuleEnabled('tasks') && hasPermission('task.create');

  const [cursorDate, setCursorDate] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });
  const [scope, setScope] = useState<'my' | 'workspace'>('workspace');
  const [tasks, setTasks] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [selectedDateStr, setSelectedDateStr] = useState<string | null>(null);

  const loadTasks = useCallback(async () => {
    if (!activeWorkspaceId) {
      setTasks([]);
      setError(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      if (scope === 'my') {
        const my = await tasksApi.getMyTasks('all', activeWorkspaceId);
        setTasks(Array.isArray(my) ? my : []);
      } else {
        const res = await tasksApi.queryTasks({ workspaceId: activeWorkspaceId, limit: 250 });
        const list = Array.isArray(res?.data) ? res.data : [];
        if (list.length > 0) {
          setTasks(list);
        } else {
          const my = await tasksApi.getMyTasks('all', activeWorkspaceId).catch(() => []);
          setTasks(Array.isArray(my) ? my : []);
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to load calendar schedule');
      setTasks([]);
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
    <div className="mx-auto w-full max-w-[1440px] space-y-6">
      <header className="flex flex-col gap-3 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-medium tracking-tight text-foreground">
            <CalendarDays className="h-5 w-5 text-primary" strokeWidth={1.5} aria-hidden />
            <span>Calendar</span>
          </h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Due dates and deadlines in <span className="font-medium text-foreground">{activeWorkspace?.name || 'workspace'}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Calendar scope" className="inline-flex rounded-lg border border-border bg-surface p-0.5">
            <button
              type="button"
              aria-pressed={scope === 'workspace'}
              onClick={() => setScope('workspace')}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                scope === 'workspace' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Workspace
            </button>
            <button
              type="button"
              aria-pressed={scope === 'my'}
              onClick={() => setScope('my')}
              className={cn(
                'rounded-md px-3 py-1 text-xs font-medium transition-colors',
                scope === 'my' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              Assigned to me
            </button>
          </div>

          {canCreateTask && (
            <Button
              size="sm"
              onClick={() => {
                setSelectedDateStr(todayKey);
                setAddModalOpen(true);
              }}
            >
              <Plus className="h-4 w-4" strokeWidth={1.5} />
              <span>New task</span>
            </Button>
          )}
        </div>
      </header>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/30 bg-destructive/5 px-4 py-3 text-xs text-destructive"
        >
          <span>{error}</span>
          <Button size="sm" variant="outline" onClick={() => void loadTasks()}>
            <RefreshCw className="h-3.5 w-3.5" strokeWidth={1.5} />
            Retry
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 xl:grid-cols-4">
        <Card className="xl:col-span-3">
          <CardHeader className="flex flex-row items-center justify-between border-b border-border px-4 py-3">
            <CardTitle className="text-sm font-medium text-foreground">{monthLabel}</CardTitle>
            <div className="flex items-center gap-1.5">
              <Button
                size="icon"
                variant="outline"
                onClick={() => setCursorDate(new Date(year, month - 1, 1))}
                aria-label="Previous month"
              >
                <ChevronLeft className="h-4 w-4" strokeWidth={1.5} />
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
                size="icon"
                variant="outline"
                onClick={() => setCursorDate(new Date(year, month + 1, 1))}
                aria-label="Next month"
              >
                <ChevronRight className="h-4 w-4" strokeWidth={1.5} />
              </Button>
            </div>
          </CardHeader>

          <CardContent className="p-3">
            {loading ? (
              <Skeleton className="h-[460px] w-full rounded-xl" />
            ) : (
              <div>
                <div className="grid grid-cols-7 border-b border-border pb-2 text-center text-xs font-medium text-muted-foreground">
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
                          'group min-h-[92px] rounded-lg border p-1.5 transition-colors duration-150',
                          inMonth ? 'border-border bg-background' : 'border-border-subtle bg-muted/25 opacity-60',
                          isToday && 'border-primary/60',
                        )}
                      >
                        <div className="flex items-center justify-between px-0.5">
                          <span
                            className={cn(
                              'inline-flex h-5 min-w-5 items-center justify-center rounded-md px-1 font-mono text-xs tabular-nums',
                              isToday ? 'bg-primary font-medium text-primary-foreground' : 'text-muted-foreground',
                            )}
                          >
                            {cellDate.getDate()}
                          </span>
                          {canCreateTask && (
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedDateStr(key);
                                setAddModalOpen(true);
                              }}
                              aria-label={`Add task due ${key}`}
                              className="rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:bg-surface-hover hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring group-hover:opacity-100"
                              title={`Add task due ${key}`}
                            >
                              <Plus className="h-3.5 w-3.5" strokeWidth={1.5} />
                            </button>
                          )}
                        </div>

                        <div className="mt-1 space-y-1">
                          {dayTasks.slice(0, 3).map((task) => (
                            <Link
                              key={task.id}
                              href={`/tasks/${task.id}`}
                              className={cn(
                                'block truncate rounded border-l-2 px-1.5 py-0.5 text-xs transition-opacity hover:opacity-85',
                                getPriorityTone(task.priority),
                                task.status?.category === 'DONE' && 'line-through opacity-60',
                              )}
                              title={task.title}
                            >
                              {task.title}
                            </Link>
                          ))}
                          {dayTasks.length > 3 && (
                            <div className="px-1 font-mono text-xs tabular-nums text-muted-foreground">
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
          <CardHeader className="border-b border-border px-4 py-3">
            <CardTitle className="flex items-center gap-2 text-sm font-medium text-foreground">
              <Clock className="h-4 w-4 text-primary" strokeWidth={1.5} aria-hidden />
              <span>Upcoming deadlines</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2.5 p-3">
            {upcomingDeadlines.length === 0 ? (
              <div className="py-8 text-center">
                <EmptyIllustration variant="calendar" className="h-14 w-20" />
                <p className="mt-3 text-xs text-muted-foreground">
                  No pending deadlines in this workspace
                </p>
              </div>
            ) : (
              upcomingDeadlines.map((t) => {
                const overdue = t.dueDate && new Date(t.dueDate).getTime() < Date.now();
                return (
                  <Link
                    key={t.id}
                    href={`/tasks/${t.id}`}
                    className="block rounded-lg border border-border bg-background p-3 transition-colors duration-150 hover:bg-surface-hover"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="line-clamp-2 text-xs font-medium text-foreground">{t.title}</span>
                      <span
                        className={cn(
                          'shrink-0 text-xs',
                          overdue ? 'text-destructive font-medium' : 'text-muted-foreground',
                        )}
                      >
                        {priorityLabel(t.priority)}
                      </span>
                    </div>
                    <div className="mt-2 flex items-center justify-between text-xs text-muted-foreground">
                      <span className="font-mono tabular-nums">
                        {t.dueDate ? formatDue(t.dueDate, activeWorkspace?.timezone) : 'No due date'}
                      </span>
                      {t.status?.name && (
                        <span className="inline-flex items-center gap-1">
                          <CheckCircle2 className="h-3 w-3 text-primary" strokeWidth={1.5} aria-hidden />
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
