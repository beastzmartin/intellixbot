'use client';

/** List and calendar presentations of the same ideas the board shows. */
import React from 'react';
import { ChevronLeft, ChevronRight, ChevronUp, MoreHorizontal } from 'lucide-react';
import type { Idea, IdeaStage } from '@/lib/api/ideas.api';
import { CONVERSION_LABELS, REVIEW_LABELS, dayKey, monthGrid, timeAgo } from '@/lib/ideas/helpers';
import { cn } from '@/lib/utils';
import { ActionMenu, Chip, MenuItem, People, PriorityMark, VisibilityMark, conversionTone, reviewTone } from './IdeaShared';

interface ListProps {
  ideas: Idea[];
  stages: IdeaStage[];
  onOpen: (idea: Idea) => void;
  onVote: (idea: Idea) => void;
  menuFor: (idea: Idea) => MenuItem[];
  selected: Set<string>;
  onSelect: (id: string, on: boolean) => void;
}

export function IdeaList({ ideas, stages, onOpen, onVote, menuFor, selected, onSelect }: ListProps) {
  const stage = (id: string | null) => stages.find((s) => s.id === id);
  return (
    <div className="relative overflow-x-auto rounded-2xl border border-border bg-card">
      <table className="w-full min-w-[46rem] text-left text-sm">
        <thead className="border-b border-border text-xs text-muted-foreground">
          <tr>
            <th className="w-8 p-3">
              <input type="checkbox" aria-label="Select all on this page"
                checked={ideas.length > 0 && ideas.every((i) => selected.has(i.id))}
                onChange={(e) => ideas.forEach((i) => onSelect(i.id, e.target.checked))} />
            </th>
            {['Votes', 'Idea', 'Stage', 'Priority', 'People', 'Discussion', 'Activity', ''].map((h) => (
              <th key={h} className="p-3 font-semibold">{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {ideas.map((idea) => (
            <tr key={idea.id} className="border-b border-border last:border-0 hover:bg-surface-hover">
              <td className="p-3">
                <input type="checkbox" aria-label={`Select ${idea.title}`} checked={selected.has(idea.id)}
                  onChange={(e) => onSelect(idea.id, e.target.checked)} />
              </td>
              <td className="p-3">
                <button type="button" disabled={!idea.capabilities.vote} aria-pressed={idea.voted}
                  aria-label={`${idea.voted ? 'Remove vote' : 'Vote'}, ${idea.voteCount} votes`} onClick={() => onVote(idea)}
                  className={cn('inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 text-xs font-semibold disabled:opacity-50',
                    idea.voted ? 'border-primary bg-primary/10 text-primary' : 'border-border')}>
                  <ChevronUp className="h-3.5 w-3.5" />{idea.voteCount}
                </button>
              </td>
              <td className="max-w-sm p-3">
                <button type="button" onClick={() => onOpen(idea)} className="block max-w-full truncate text-left font-semibold hover:text-primary">
                  {idea.title}
                </button>
                <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                  <VisibilityMark value={idea.visibility} withLabel />
                  {idea.department && <span>· {idea.department.name}</span>}
                  {idea.reviewStatus !== 'NONE' && <Chip tone={reviewTone(idea.reviewStatus)}>{REVIEW_LABELS[idea.reviewStatus]}</Chip>}
                  {idea.conversionState !== 'NONE' && <Chip tone={conversionTone(idea.conversionState)}>{CONVERSION_LABELS[idea.conversionState]}</Chip>}
                </span>
              </td>
              <td className="p-3">
                <span className="inline-flex items-center gap-1.5 text-xs">
                  <span className="h-2 w-2 rounded-full" style={{ background: stage(idea.stageId)?.color }} />
                  {idea.archivedAt ? 'Archived' : stage(idea.stageId)?.name}
                </span>
              </td>
              <td className="p-3"><PriorityMark value={idea.priority} /></td>
              <td className="p-3"><People idea={idea} /></td>
              <td className="p-3 text-xs text-muted-foreground">{idea.suggestionCount} suggestions · {idea.commentCount} comments</td>
              <td className="whitespace-nowrap p-3 text-xs text-muted-foreground">{timeAgo(idea.lastActivityAt)}</td>
              <td className="p-3">
                <ActionMenu label={`Actions for ${idea.title}`} items={menuFor(idea)}><MoreHorizontal className="h-4 w-4" /></ActionMenu>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function IdeaCalendar({ ideas, month, onMonth, onOpen }: { ideas: Idea[]; month: Date; onMonth: (d: Date) => void; onOpen: (idea: Idea) => void }) {
  const days = monthGrid(month.getFullYear(), month.getMonth());
  const byDay = new Map<string, Idea[]>();
  for (const idea of ideas) {
    const when = idea.convertedAt || idea.conversionScheduledAt;
    if (!when) continue;
    const key = dayKey(new Date(when));
    byDay.set(key, [...(byDay.get(key) || []), idea]);
  }
  const shift = (by: number) => onMonth(new Date(month.getFullYear(), month.getMonth() + by, 1));
  const inMonth = days.filter((d) => d.getMonth() === month.getMonth() && byDay.has(dayKey(d)));
  const entry = (idea: Idea) => (
    <button key={idea.id} type="button" onClick={() => onOpen(idea)} title={idea.title}
      className="block w-full truncate rounded-md border border-primary/30 bg-primary/10 px-1.5 py-0.5 text-left text-[11px] font-medium text-primary">
      {idea.title}
    </button>
  );
  return (
    <div className="rounded-2xl border border-border bg-card p-3">
      <div className="mb-3 flex items-center justify-between">
        <h2 className="text-sm font-bold">{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h2>
        <div className="flex gap-1">
          <button type="button" aria-label="Previous month" onClick={() => shift(-1)} className="rounded-lg border border-border p-1.5"><ChevronLeft className="h-4 w-4" /></button>
          <button type="button" aria-label="Next month" onClick={() => shift(1)} className="rounded-lg border border-border p-1.5"><ChevronRight className="h-4 w-4" /></button>
        </div>
      </div>
      <div className="hidden grid-cols-7 gap-px overflow-hidden rounded-xl border border-border bg-border sm:grid">
        {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => (
          <div key={d} className="bg-card p-1.5 text-[11px] font-semibold text-muted-foreground">{d}</div>
        ))}
        {days.map((day) => (
          <div key={day.toISOString()} className={cn('min-h-20 min-w-0 space-y-1 bg-card p-1.5', day.getMonth() !== month.getMonth() && 'opacity-40')}>
            <span className={cn('text-[11px]', dayKey(day) === dayKey(new Date()) && 'rounded-full bg-primary px-1.5 font-bold text-primary-foreground')}>{day.getDate()}</span>
            {(byDay.get(dayKey(day)) || []).map(entry)}
          </div>
        ))}
      </div>
      <ul className="space-y-2 sm:hidden">
        {inMonth.map((day) => (
          <li key={day.toISOString()}>
            <p className="text-xs font-semibold text-muted-foreground">{day.toLocaleDateString()}</p>
            <div className="space-y-1">{byDay.get(dayKey(day))!.map(entry)}</div>
          </li>
        ))}
      </ul>
      {inMonth.length === 0 && <p className="py-3 text-center text-xs text-muted-foreground">No scheduled or completed conversions this month.</p>}
    </div>
  );
}
