'use client';

import React from 'react';
import Link from 'next/link';
import { CalendarClock, ChevronUp, GripVertical, MessageSquare, MoreHorizontal, Paperclip, Sparkle } from 'lucide-react';
import type { Idea } from '@/lib/api/ideas.api';
import { CONVERSION_LABELS, REVIEW_LABELS, plainExcerpt } from '@/lib/ideas/helpers';
import { cn } from '@/lib/utils';
import { ActionMenu, Chip, MenuItem, People, PriorityMark, VisibilityMark, conversionTone, reviewTone } from './IdeaShared';

interface Props {
  idea: Idea;
  onOpen: (idea: Idea) => void;
  onVote: (idea: Idea) => void;
  menu: MenuItem[];
  selected?: boolean;
  onSelect?: (id: string, on: boolean) => void;
  dragging?: boolean;
  /** Board only: pointer dragging, and Alt + arrow keys as the keyboard alternative */
  drag?: {
    onPointerDown: (e: React.PointerEvent, idea: Idea, fromHandle: boolean) => void;
    onKeyMove: (idea: Idea, key: string) => void;
  };
}

export function IdeaCard({ idea, onOpen, onVote, menu, selected, onSelect, dragging, drag }: Props) {
  const movable = Boolean(drag && idea.capabilities.move);
  return (
    <article
      data-idea-id={idea.id}
      tabIndex={0}
      aria-label={`${idea.title}${movable ? '. Press Alt and an arrow key to move.' : ''}`}
      onClick={() => onOpen(idea)}
      onPointerDown={(e) => movable && drag!.onPointerDown(e, idea, false)}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter') onOpen(idea);
        else if (movable && e.altKey && e.key.startsWith('Arrow')) {
          e.preventDefault();
          drag!.onKeyMove(idea, e.key);
        }
      }}
      className={cn(
        'group cursor-pointer select-none space-y-2 rounded-xl border border-border bg-card p-3 text-left shadow-xs transition hover:border-primary/40 hover:shadow-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary/50',
        selected && 'border-primary ring-1 ring-primary',
        dragging && 'opacity-40',
      )}
    >
      <div className="flex items-start gap-1.5">
        {onSelect && (
          <input type="checkbox" aria-label={`Select ${idea.title}`} checked={Boolean(selected)}
            onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) => onSelect(idea.id, e.target.checked)}
            className={cn('mt-0.5 shrink-0', !selected && 'sm:opacity-0 sm:focus:opacity-100 sm:group-hover:opacity-100')} />
        )}
        <h3 className="min-w-0 flex-1 break-words text-sm font-semibold leading-snug text-foreground">{idea.title}</h3>
        {movable && (
          // Touch devices drag by this handle, so swiping the card still scrolls the board
          <span aria-hidden onPointerDown={(e) => { e.stopPropagation(); drag!.onPointerDown(e, idea, true); }}
            onClick={(e) => e.stopPropagation()}
            className="flex h-7 w-6 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground/60">
            <GripVertical className="h-4 w-4" />
          </span>
        )}
        <ActionMenu label={`Actions for ${idea.title}`} items={menu} className="shrink-0">
          <MoreHorizontal className="h-4 w-4" />
        </ActionMenu>
      </div>

      {idea.excerpt && <p className="line-clamp-2 break-words text-xs text-muted-foreground">{plainExcerpt(idea.excerpt)}</p>}

      <div className="flex flex-wrap items-center gap-1">
        <PriorityMark value={idea.priority} />
        {idea.department && <Chip>{idea.department.name}</Chip>}
        {idea.reviewStatus !== 'NONE' && <Chip tone={reviewTone(idea.reviewStatus)}>{REVIEW_LABELS[idea.reviewStatus]}</Chip>}
        {idea.tags.slice(0, 3).map((t) => <Chip key={t}>#{t}</Chip>)}
        {idea.tags.length > 3 && <Chip>+{idea.tags.length - 3}</Chip>}
      </div>

      {(idea.conversionScheduledAt && !idea.linkedTaskId) || ['BLOCKED', 'FAILED', 'WAITING_APPROVAL'].includes(idea.conversionState) ? (
        <Chip tone={conversionTone(idea.conversionState)}>
          <CalendarClock className="h-3 w-3" />
          {idea.conversionState === 'SCHEDULED' && idea.conversionScheduledAt
            ? new Date(idea.conversionScheduledAt).toLocaleDateString()
            : CONVERSION_LABELS[idea.conversionState]}
        </Chip>
      ) : null}
      {idea.linkedTask && (
        <Link href={`/tasks/${idea.linkedTask.id}`} onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}
          className="flex items-center gap-1.5 text-[11px] font-medium text-primary hover:underline">
          <Sparkle className="h-3 w-3" />
          {idea.linkedTask.taskKey} · {idea.linkedTask.statusName || 'Task'} · {idea.linkedTask.progress}%
        </Link>
      )}

      <div className="flex items-center gap-3 text-xs text-muted-foreground">
        <button type="button" disabled={!idea.capabilities.vote} aria-pressed={idea.voted}
          aria-label={`${idea.voted ? 'Remove vote' : 'Vote'}, ${idea.voteCount} votes`}
          onClick={(e) => { e.stopPropagation(); onVote(idea); }} onPointerDown={(e) => e.stopPropagation()}
          className={cn('inline-flex items-center gap-0.5 rounded-md border px-1.5 py-0.5 font-semibold disabled:opacity-50',
            idea.voted ? 'border-primary bg-primary/10 text-primary' : 'border-border hover:bg-surface-hover')}>
          <ChevronUp className="h-3.5 w-3.5" />{idea.voteCount}
        </button>
        <span className="inline-flex items-center gap-1" title={`${idea.suggestionCount} suggestions, ${idea.commentCount} comments`}>
          <MessageSquare className="h-3.5 w-3.5" />{idea.suggestionCount} / {idea.commentCount}
        </span>
        {idea.attachmentCount > 0 && (
          <span className="inline-flex items-center gap-1" title="Attachments"><Paperclip className="h-3.5 w-3.5" />{idea.attachmentCount}</span>
        )}
        <VisibilityMark value={idea.visibility} />
        <span className="ml-auto"><People idea={idea} /></span>
      </div>
    </article>
  );
}
