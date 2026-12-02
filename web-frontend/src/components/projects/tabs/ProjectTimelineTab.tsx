'use client';

import React, { useState, useMemo } from 'react';
import { Flag, Calendar, ChevronLeft, ChevronRight, ArrowLeft, ArrowRight } from 'lucide-react';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Project, ProjectMilestone, ProjectTaskGroup, projectsApi } from '@/lib/api/projects.api';
import { TaskItem, tasksApi } from '@/lib/api/tasks.api';
import { ProjectEmblem } from '@/components/projects/ProjectEmblem';

interface ProjectTimelineTabProps {
  project: Project;
  tasks: TaskItem[];
  groups: ProjectTaskGroup[];
  milestones: ProjectMilestone[];
  canReschedule: boolean;
  onSelectTask: (taskId: string) => void;
  onRefresh: () => void;
}

export function ProjectTimelineTab({
  project,
  tasks,
  groups,
  milestones,
  canReschedule,
  onSelectTask,
  onRefresh,
}: ProjectTimelineTabProps) {
  const [zoom, setZoom] = useState<'day' | 'week' | 'month'>('week');
  const [rangeStart, setRangeStart] = useState<string>(
    project.startDate ? project.startDate.split('T')[0] : new Date(Date.now() - 7 * 86400000).toISOString().split('T')[0],
  );
  const [rangeEnd, setRangeEnd] = useState<string>(
    project.dueDate ? project.dueDate.split('T')[0] : new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0],
  );

  const windowStartMs = useMemo(() => new Date(rangeStart).getTime(), [rangeStart]);
  const windowEndMs = useMemo(
    () => Math.max(windowStartMs + 86400000, new Date(rangeEnd).getTime()),
    [rangeEnd, windowStartMs],
  );
  const totalSpanMs = windowEndMs - windowStartMs;

  const shiftRange = (days: number) => {
    const s = new Date(windowStartMs + days * 86400000).toISOString().split('T')[0];
    const e = new Date(windowEndMs + days * 86400000).toISOString().split('T')[0];
    setRangeStart(s);
    setRangeEnd(e);
  };

  const applyZoomPreset = (mode: 'day' | 'week' | 'month') => {
    setZoom(mode);
    const center = Date.now();
    const halfDays = mode === 'day' ? 3 : mode === 'week' ? 14 : 45;
    setRangeStart(new Date(center - halfDays * 86400000).toISOString().split('T')[0]);
    setRangeEnd(new Date(center + halfDays * 86400000).toISOString().split('T')[0]);
  };

  const shiftTaskDates = async (task: TaskItem, deltaDays: number) => {
    if (!canReschedule) return;
    const baseStart = task.startDate ? new Date(task.startDate) : new Date();
    const baseDue = task.dueDate ? new Date(task.dueDate) : new Date(baseStart.getTime() + 2 * 86400000);
    await tasksApi.updateTask(task.id, {
      startDate: new Date(baseStart.getTime() + deltaDays * 86400000).toISOString(),
      dueDate: new Date(baseDue.getTime() + deltaDays * 86400000).toISOString(),
    });
    onRefresh();
  };

  const shiftMilestoneDate = async (ms: ProjectMilestone, deltaDays: number) => {
    if (!canReschedule) return;
    const target = new Date(new Date(ms.targetDate).getTime() + deltaDays * 86400000);
    await projectsApi.updateMilestone(project.id, ms.id, { targetDate: target.toISOString() });
    onRefresh();
  };

  const calcBar = (startIso?: string | null, endIso?: string | null) => {
    const s = startIso ? new Date(startIso).getTime() : endIso ? new Date(endIso).getTime() - 2 * 86400000 : windowStartMs;
    const e = endIso ? new Date(endIso).getTime() : s + 3 * 86400000;
    const clampedS = Math.max(windowStartMs, Math.min(windowEndMs, s));
    const clampedE = Math.max(clampedS + 86400000 * 0.4, Math.min(windowEndMs, e));
    const left = ((clampedS - windowStartMs) / totalSpanMs) * 100;
    const width = Math.max(4, ((clampedE - clampedS) / totalSpanMs) * 100);
    return { left, width };
  };

  const ticks = useMemo(() => {
    const count = zoom === 'day' ? 7 : zoom === 'week' ? 8 : 6;
    return Array.from({ length: count }).map((_, i) => {
      const ts = windowStartMs + (totalSpanMs * i) / (count - 1);
      return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    });
  }, [zoom, windowStartMs, totalSpanMs]);

  const now = new Date();

  return (
    <div className="rounded-xl border border-border bg-surface p-4 sm:p-5 space-y-4">
      {/* Controls */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-3">
        <div className="flex items-center gap-2">
          <Calendar className="w-4 h-4 text-primary" />
          <span className="text-xs font-semibold text-foreground">
            Interactive project timeline
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <div className="flex rounded-lg border border-border bg-muted/30 p-0.5">
            {(['day', 'week', 'month'] as const).map((z) => (
              <button
                key={z}
                type="button"
                onClick={() => applyZoomPreset(z)}
                className={`px-2.5 py-1 rounded-md capitalize font-semibold ${
                  zoom === z ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
                }`}
              >
                {z}
              </button>
            ))}
          </div>

          <input
            type="date"
            value={rangeStart}
            onChange={(e) => setRangeStart(e.target.value)}
            className="h-7 rounded-lg border border-border bg-input px-2 text-[11px]"
          />
          <span className="text-muted-foreground">to</span>
          <input
            type="date"
            value={rangeEnd}
            onChange={(e) => setRangeEnd(e.target.value)}
            className="h-7 rounded-lg border border-border bg-input px-2 text-[11px]"
          />

          <Button type="button" variant="outline" size="sm" onClick={() => shiftRange(-7)} className="h-7 w-7 p-0">
            <ChevronLeft className="w-3.5 h-3.5" />
          </Button>
          <Button type="button" variant="outline" size="sm" onClick={() => shiftRange(7)} className="h-7 w-7 p-0">
            <ChevronRight className="w-3.5 h-3.5" />
          </Button>
        </div>
      </div>

      {/* Time Scale Header */}
      <div className="flex items-center gap-4 text-[10px] font-mono text-muted-foreground">
        <div className="w-48 shrink-0">Item</div>
        <div className="flex-1 flex justify-between px-1 border-b border-border pb-1">
          {ticks.map((t, idx) => (
            <span key={idx}>{t}</span>
          ))}
        </div>
      </div>

      {/* Project Span Bar */}
      {(project.startDate || project.dueDate) && (
        <div className="flex items-center gap-4 text-xs">
          <div className="w-48 shrink-0 font-semibold flex items-center gap-2 min-w-0">
            <ProjectEmblem icon={project.icon} color={project.color} name={project.name} size="xs" />
            <span className="truncate">{project.name} (Span)</span>
          </div>
          <div className="flex-1 bg-muted/30 h-6 rounded relative overflow-hidden">
            {(() => {
              const { left, width } = calcBar(project.startDate, project.dueDate);
              return (
                <div
                  className="absolute top-1 bottom-1 rounded text-[10px] text-white px-2 flex items-center font-semibold"
                  style={{ left: `${left}%`, width: `${width}%`, backgroundColor: project.color || '#4f46e5' }}
                >
                  {Math.round(project.progress || 0)}%
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Milestones */}
      {milestones.length > 0 && (
        <div className="space-y-2 pt-2 border-t border-border">
          <div className="text-[10px] font-bold uppercase text-purple-500">Milestones</div>
          {milestones.map((ms) => {
            const { left } = calcBar(ms.startDate || ms.targetDate, ms.targetDate);
            return (
              <div key={ms.id} className="flex items-center gap-4 text-xs">
                <div className="w-48 shrink-0 flex items-center justify-between gap-1">
                  <span className="truncate font-semibold flex items-center gap-1">
                    <Flag className="w-3 h-3 text-purple-500 shrink-0" />
                    {ms.title}
                  </span>
                  {canReschedule && (
                    <div className="flex gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => shiftMilestoneDate(ms, -1)}
                        className="p-0.5 rounded hover:bg-muted"
                        title="Shift -1 day"
                      >
                        <ArrowLeft className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => shiftMilestoneDate(ms, 1)}
                        className="p-0.5 rounded hover:bg-muted"
                        title="Shift +1 day"
                      >
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>
                <div className="flex-1 bg-muted/20 h-6 rounded relative">
                  <div
                    className="absolute top-1 bottom-1 px-2 rounded bg-purple-600 text-white text-[10px] flex items-center font-semibold"
                    style={{ left: `${Math.min(88, left)}%` }}
                  >
                    {new Date(ms.targetDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Tasks grouped by Task Groups */}
      <div className="space-y-2 pt-2 border-t border-border">
        <div className="text-[10px] font-bold uppercase text-muted-foreground">Tasks Schedule</div>
        {tasks.length === 0 ? (
          <p className="text-xs text-muted-foreground py-4 text-center">No tasks scheduled yet.</p>
        ) : (
          tasks.map((t) => {
            const { left, width } = calcBar(t.startDate, t.dueDate);
            const isDone = t.status.category === 'DONE';
            const isOverdue = !isDone && t.dueDate && new Date(t.dueDate) < now;
            const barClass = isDone
              ? 'bg-emerald-500'
              : isOverdue
              ? 'bg-destructive'
              : 'bg-primary';
            const grp = groups.find((g) => g.id === t.taskGroupId);

            return (
              <div key={t.id} className="flex items-center gap-4 text-xs">
                <div className="w-48 shrink-0 flex items-center justify-between gap-1">
                  <button
                    type="button"
                    onClick={() => onSelectTask(t.id)}
                    className="truncate text-left hover:text-primary font-medium"
                  >
                    <span className="font-mono text-[10px] text-muted-foreground mr-1">{t.taskKey}</span>
                    {t.title}
                  </button>
                  {canReschedule && (
                    <div className="flex gap-0.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => shiftTaskDates(t, -1)}
                        className="p-0.5 rounded hover:bg-muted"
                        title="Shift -1 day"
                      >
                        <ArrowLeft className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => shiftTaskDates(t, 1)}
                        className="p-0.5 rounded hover:bg-muted"
                        title="Shift +1 day"
                      >
                        <ArrowRight className="w-3 h-3" />
                      </button>
                    </div>
                  )}
                </div>

                <div className="flex-1 bg-muted/30 h-6 rounded relative overflow-hidden">
                  <div
                    onClick={() => onSelectTask(t.id)}
                    className={`absolute top-1 bottom-1 rounded text-white text-[10px] px-2 flex items-center justify-between cursor-pointer hover:opacity-90 ${barClass}`}
                    style={{ left: `${left}%`, width: `${width}%` }}
                  >
                    <span className="truncate">{grp ? `${grp.name} · ` : ''}{t.taskKey}</span>
                    {t.dueDate && (
                      <span className="font-mono ml-1 hidden sm:inline">
                        {new Date(t.dueDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}
