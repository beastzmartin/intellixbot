'use client';

import { cn } from '@/lib/utils';
import { Project } from '@/lib/api/projects.api';
import { ProjectEmblem, computeDeadlineState, formatCompactDate } from '@/components/projects/ProjectEmblem';
import type { ProjectsHub } from './useProjectsHub';

/** Timeline (Gantt-style) view with milestones. */
export function ProjectsTimelineView({ h }: { h: ProjectsHub }) {
  const { projects, setFormOpen, setEditingProject, router, filteredProjects } = h;
  return (
    <>
        <div className="rounded-xl border border-border bg-surface overflow-hidden">
          {(() => {
            const dated = filteredProjects
              .filter((p) => p.startDate || p.dueDate)
              .map((p) => {
                const start = p.startDate ? new Date(p.startDate).getTime() : new Date(p.dueDate!).getTime() - 14 * 86400000;
                const end = p.dueDate ? new Date(p.dueDate).getTime() : start + 21 * 86400000;
                return { p, s: Math.min(start, end), e: Math.max(start, end) };
              });
            const undated = filteredProjects.filter((p) => !p.startDate && !p.dueDate);

            if (dated.length === 0) {
              return (
                <div className="py-12 px-6 text-center space-y-2">
                  <p className="text-sm font-medium text-foreground">No scheduled project timelines yet</p>
                  <p className="text-xs text-muted-foreground">
                    Add start or due dates to your projects to plot schedules and milestones on this timeline.
                  </p>
                </div>
              );
            }

            const nowTs = Date.now();
            const minTs = Math.min(...dated.map((d) => d.s), nowTs - 7 * 86400000);
            const maxTs = Math.max(...dated.map((d) => d.e), nowTs + 14 * 86400000);
            const span = Math.max(maxTs - minTs, 7 * 86400000);
            const todayPct = Math.max(0, Math.min(100, ((nowTs - minTs) / span) * 100));

            const tickCount = 5;
            const ticks = Array.from({ length: tickCount }, (_, i) => {
              const ts = minTs + (span * i) / (tickCount - 1);
              return { pct: (i / (tickCount - 1)) * 100, label: formatCompactDate(new Date(ts).toISOString()) };
            });

            return (
              <div className="overflow-x-auto">
                <div className="min-w-[780px]">
                  {/* Calendar Axis Header */}
                  <div className="flex items-center border-b border-border bg-muted/25 px-4 py-2.5 text-[11px] font-medium text-muted-foreground">
                    <div className="w-60 shrink-0 pr-4">Project &amp; Schedule</div>
                    <div className="flex-1 relative h-5">
                      {ticks.map((tk) => (
                        <span
                          key={tk.pct}
                          style={{ left: `${tk.pct}%` }}
                          className="absolute top-0 -translate-x-1/2 font-mono tabular-nums whitespace-nowrap"
                        >
                          {tk.label}
                        </span>
                      ))}
                    </div>
                  </div>

                  {/* Tracks */}
                  <div className="divide-y divide-border-subtle">
                    {dated.map(({ p, s, e }) => {
                      const leftPct = Math.max(0, Math.min(92, ((s - minTs) / span) * 100));
                      const widthPct = Math.max(5, Math.min(100 - leftPct, ((e - s) / span) * 100));
                      const progress = Math.max(0, Math.min(100, p.progress ?? 0));
                      const deadline = computeDeadlineState(p);
                      const accent = p.color || '#4f46e5';

                      return (
                        <div key={p.id} className="flex items-center px-4 py-3 hover:bg-muted/20 transition-colors">
                          <div className="w-60 shrink-0 pr-4 min-w-0">
                            <button
                              type="button"
                              onClick={() => router.push(`/projects/${p.id}`)}
                              className="flex items-center gap-2 text-left w-full group"
                            >
                              <ProjectEmblem icon={p.icon} color={p.color} name={p.name} size="xs" />
                              <span className="truncate text-xs font-semibold text-foreground group-hover:text-primary">
                                {p.name}
                              </span>
                            </button>
                            <div className="flex items-center gap-2 mt-0.5 pl-8 text-[10.5px] font-mono tabular-nums text-muted-foreground">
                              <span>{p.identifierPrefix}</span>
                              <span className={cn(deadline.tone === 'overdue' && 'text-rose-600 dark:text-rose-400')}>
                                {deadline.label}
                              </span>
                            </div>
                          </div>

                          <div className="flex-1 relative h-9 rounded-lg bg-muted/30 border border-border-subtle">
                            {/* Today line */}
                            <span
                              title="Today"
                              style={{ left: `${todayPct}%` }}
                              className="absolute top-0 bottom-0 w-px bg-rose-500/70 z-10 pointer-events-none"
                            />

                            {/* Project Bar */}
                            <button
                              type="button"
                              onClick={() => router.push(`/projects/${p.id}`)}
                              title={`${p.name}: ${formatCompactDate(new Date(s).toISOString())} → ${formatCompactDate(new Date(e).toISOString())} (${progress}%)`}
                              style={{
                                left: `${leftPct}%`,
                                width: `${widthPct}%`,
                                backgroundColor: `color-mix(in srgb, ${accent} 18%, var(--surface))`,
                                borderColor: `color-mix(in srgb, ${accent} 45%, var(--border))`,
                              }}
                              className="absolute top-1.5 bottom-1.5 rounded-md border overflow-hidden flex items-center px-2 text-[11px] font-medium text-foreground cursor-pointer hover:brightness-95 transition-all"
                            >
                              <span
                                aria-hidden="true"
                                className="absolute left-0 top-0 bottom-0 opacity-25 pointer-events-none"
                                style={{ width: `${progress}%`, backgroundColor: accent }}
                              />
                              <span className="relative z-10 truncate font-mono tabular-nums">
                                {(p.taskCount ?? 0) > 0 ? `${progress}%` : 'Planned'}
                              </span>
                            </button>

                            {/* Milestone Diamond Markers */}
                            {(p.milestones || []).map((ms) => {
                              const msTs = new Date(ms.targetDate).getTime();
                              if (Number.isNaN(msTs)) return null;
                              const msPct = Math.max(1, Math.min(99, ((msTs - minTs) / span) * 100));
                              const done = ['COMPLETED', 'ACHIEVED'].includes(ms.status);
                              return (
                                <span
                                  key={ms.id}
                                  title={`Milestone: ${ms.title} (${formatCompactDate(ms.targetDate)})`}
                                  style={{ left: `${msPct}%` }}
                                  className={cn(
                                    'absolute top-1/2 -translate-y-1/2 -translate-x-1/2 h-2.5 w-2.5 rotate-45 border z-20',
                                    done
                                      ? 'bg-emerald-500 border-emerald-700'
                                      : ms.isOverdue
                                        ? 'bg-rose-500 border-rose-700'
                                        : 'bg-surface border-primary',
                                  )}
                                />
                              );
                            })}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {undated.length > 0 && (
                    <div className="border-t border-border bg-muted/15 px-4 py-3 flex items-center justify-between gap-3 flex-wrap text-xs">
                      <span className="text-muted-foreground">
                        {undated.length} unscheduled project{undated.length === 1 ? '' : 's'} without dates:
                      </span>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {undated.map((u) => (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() => {
                              setEditingProject(u);
                              setFormOpen(true);
                            }}
                            className="rounded-md border border-border bg-surface px-2 py-1 text-[11px] font-medium text-foreground hover:border-primary/40"
                          >
                            {u.name}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            );
          })()}
        </div>
    </>
  );
}
