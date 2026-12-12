'use client';

import React, { useMemo, useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { TaskItem, tasksApi } from '@/lib/api/tasks.api';

interface TaskCalendarViewProps {
  tasks: TaskItem[];
  /** Controlled month (0-based). When given, the parent loads that month's tasks. */
  month?: { year: number; month: number };
  onMonthChange?: (next: { year: number; month: number }) => void;
  onSelectTask: (task: TaskItem) => void;
  onQuickCreateForDate?: (dateIso: string) => void;
  onTaskChanged: () => void;
  onNotify: (msg: string) => void;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function TaskCalendarView({
  tasks,
  month: controlledMonth,
  onMonthChange,
  onSelectTask,
  onQuickCreateForDate,
  onTaskChanged,
  onNotify,
}: TaskCalendarViewProps) {
  const [ownCursor, setOwnCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const cursor = controlledMonth ? new Date(controlledMonth.year, controlledMonth.month, 1) : ownCursor;
  const setCursor = (next: Date | ((prev: Date) => Date)) => {
    const value = typeof next === 'function' ? next(cursor) : next;
    if (onMonthChange) onMonthChange({ year: value.getFullYear(), month: value.getMonth() });
    if (!controlledMonth) setOwnCursor(value);
  };
  const [draggedTask, setDraggedTask] = useState<TaskItem | null>(null);

  const year = cursor.getFullYear();
  const month = cursor.getMonth();

  const daysGrid = useMemo(() => {
    const firstDayOfWeek = new Date(year, month, 1).getDay();
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const cells: Array<{ dateKey: string; dayNum: number | null; isToday: boolean }> = [];
    const todayKey = new Date().toISOString().slice(0, 10);

    for (let i = 0; i < firstDayOfWeek; i++) {
      cells.push({ dateKey: `pad-start-${i}`, dayNum: null, isToday: false });
    }
    for (let day = 1; day <= daysInMonth; day++) {
      const mm = String(month + 1).padStart(2, '0');
      const dd = String(day).padStart(2, '0');
      const dateKey = `${year}-${mm}-${dd}`;
      cells.push({ dateKey, dayNum: day, isToday: dateKey === todayKey });
    }
    return cells;
  }, [year, month]);

  const tasksByDate = useMemo(() => {
    const map = new Map<string, TaskItem[]>();
    const unscheduled: TaskItem[] = [];
    for (const t of tasks) {
      if (!t.dueDate) {
        unscheduled.push(t);
        continue;
      }
      const key = new Date(t.dueDate).toISOString().slice(0, 10);
      const bucket = map.get(key) || [];
      bucket.push(t);
      map.set(key, bucket);
    }
    return { map, unscheduled };
  }, [tasks]);

  const handleDropOnDate = async (dateKey: string) => {
    if (!draggedTask || dateKey.startsWith('pad-')) return;
    const t = draggedTask;
    setDraggedTask(null);
    try {
      await tasksApi.updateTask(t.id, { dueDate: dateKey, expectedVersion: t.version });
      onTaskChanged();
    } catch (err: any) {
      onNotify(err?.detail || err?.message || 'Failed to reschedule task.');
    }
  };

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
      {/* Monthly Grid */}
      <div className="xl:col-span-9 rounded-2xl border border-border bg-card overflow-hidden">
        <div className="flex items-center justify-between px-4 py-3 border-b border-border bg-muted/20">
          <div className="flex items-center gap-2">
            <Calendar className="h-4 w-4 text-primary" />
            <h3 className="text-sm font-bold text-foreground">
              {cursor.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
            </h3>
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setCursor(new Date(year, month - 1, 1))}
              className="h-7 px-2"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => {
                const n = new Date();
                setCursor(new Date(n.getFullYear(), n.getMonth(), 1));
              }}
              className="h-7 px-2.5 text-xs"
            >
              Today
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => setCursor(new Date(year, month + 1, 1))}
              className="h-7 px-2"
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </Button>
          </div>
        </div>

        <div className="grid grid-cols-7 border-b border-border bg-muted/40 text-[11px] font-bold uppercase text-muted-foreground text-center">
          {WEEKDAYS.map((d) => (
            <div key={d} className="py-2 border-r border-border/40 last:border-r-0">
              {d}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 auto-rows-[minmax(108px,auto)]">
          {daysGrid.map((cell) => {
            if (!cell.dayNum) {
              return <div key={cell.dateKey} className="border-r border-b border-border/40 bg-muted/15" />;
            }
            const dayTasks = tasksByDate.map.get(cell.dateKey) || [];
            return (
              <div
                key={cell.dateKey}
                onDragOver={(e) => e.preventDefault()}
                onDrop={() => handleDropOnDate(cell.dateKey)}
                className={`border-r border-b border-border/50 p-1.5 space-y-1 transition-colors ${
                  cell.isToday ? 'bg-primary/5' : 'hover:bg-muted/20'
                }`}
              >
                <div className="flex items-center justify-between px-0.5">
                  <span
                    className={`text-[11px] font-semibold ${
                      cell.isToday
                        ? 'px-1.5 py-0.5 rounded-full bg-primary text-primary-foreground'
                        : 'text-muted-foreground'
                    }`}
                  >
                    {cell.dayNum}
                  </span>
                  {onQuickCreateForDate && (
                    <button
                      type="button"
                      onClick={() => onQuickCreateForDate(cell.dateKey)}
                      className="p-0.5 rounded hover:bg-muted text-muted-foreground hover:text-primary"
                      title={`Add task due ${cell.dateKey}`}
                    >
                      <Plus className="h-3 w-3" />
                    </button>
                  )}
                </div>

                <div className="space-y-1 max-h-24 overflow-y-auto">
                  {dayTasks.map((t) => {
                    const isDone = t.status?.category === 'DONE';
                    return (
                      <div
                        key={t.id}
                        draggable
                        onDragStart={() => setDraggedTask(t)}
                        onClick={() => onSelectTask(t)}
                        className={`px-1.5 py-1 rounded text-[10px] font-medium truncate cursor-pointer border ${
                          isDone
                            ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 line-through'
                            : t.priority === 'URGENT'
                              ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
                              : 'border-border bg-background text-foreground hover:border-primary/40'
                        }`}
                        title={`${t.taskKey}: ${t.title}`}
                      >
                        <span className="font-mono text-[9px] mr-1 opacity-70">{t.taskKey}</span>
                        {t.title}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* Unscheduled Drawer Tray */}
      <div className="xl:col-span-3 rounded-2xl border border-border bg-card p-3 space-y-2.5 max-h-[680px] flex flex-col">
        <div className="flex items-center justify-between border-b border-border pb-2">
          <span className="text-xs font-bold text-foreground">Unscheduled Tasks</span>
          <Badge variant="outline" className="text-[10px]">
            {tasksByDate.unscheduled.length}
          </Badge>
        </div>
        <p className="text-[11px] text-muted-foreground">Drag onto any calendar date to schedule a deadline.</p>
        <div className="space-y-1.5 overflow-y-auto flex-1 pr-0.5">
          {tasksByDate.unscheduled.length === 0 ? (
            <p className="text-xs text-muted-foreground italic py-6 text-center">All filtered tasks have dates.</p>
          ) : (
            tasksByDate.unscheduled.map((t) => (
              <div
                key={t.id}
                draggable
                onDragStart={() => setDraggedTask(t)}
                onClick={() => onSelectTask(t)}
                className="p-2 rounded-xl border border-border bg-background hover:border-primary/40 cursor-pointer text-xs space-y-1"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="font-mono text-[10px] text-muted-foreground">{t.taskKey}</span>
                  <Badge variant="outline" className="text-[9px]">
                    {t.priority}
                  </Badge>
                </div>
                <p className="font-medium text-foreground truncate">{t.title}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
