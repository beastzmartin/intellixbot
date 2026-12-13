'use client';

import React from 'react';
import Link from 'next/link';
import { CalendarClock, ChevronUp, GripVertical, MessageSquare, MoreHorizontal, Paperclip, Sparkle } from 'lucide-react';
import type { Idea } from '@/lib/api/ideas.api';
import { CONVERSION_LABELS, plainExcerpt, timeAgo } from '@/lib/ideas/helpers';
import { TONE_CLASSES, ideaReviewToken, priorityToken } from '@/lib/ui/status-tokens';
import { StatusPill } from '@/components/workspace-ui/StatusPill';
import { cn } from '@/lib/utils';
import { ActionMenu, Chip, MenuItem, People, VisibilityMark, conversionTone } from './IdeaShared';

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
        'group cursor-pointer select-none rounded-xl border border-border bg-surface p-3 text-left transition-colors duration-150 hover:border-border-strong focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring',
        selected && 'border-primary/50 bg-primary/5',
        dragging && 'opacity-40',
      )}
    >
      <div className="flex gap-3">
        {/* Votes lead: the number people scan first */}
        <button type="button" disabled={!idea.capabilities.vote} aria-pressed={idea.voted}
          aria-label={`${idea.voted ? 'Remove vote' : 'Vote'}, ${idea.voteCount} votes`}
          onClick={(e) => { e.stopPropagation(); onVote(idea); }} onPointerDown={(e) => e.stopPropagation()}
          className={cn(
            'flex h-12 w-10 shrink-0 flex-col items-center justify-center rounded-lg border text-xs font-semibold tabular-nums transition-colors duration-150 disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            idea.voted ? 'border-primary/40 bg-primary/10 text-primary-ink' : 'border-border text-foreground hover:bg-surface-hover',
          )}>
          <ChevronUp className="h-4 w-4" strokeWidth={2} aria-hidden />
          {idea.voteCount}
        </button>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-start gap-1.5">
            {onSelect && (
              <input type="checkbox" aria-label={`Select ${idea.title}`} checked={Boolean(selected)}
                onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}
                onChange={(e) => onSelect(idea.id, e.target.checked)}
                className={cn('mt-0.5 shrink-0 accent-[var(--primary)]', !selected && 'sm:opacity-0 sm:focus:opacity-100 sm:group-hover:opacity-100')} />
            )}
            <h3 className="min-w-0 flex-1 break-words text-[13px] font-semibold leading-snug text-foreground">{idea.title}</h3>
            {movable && (
              // Touch devices drag by this handle, so swiping the card still scrolls the board
              <span aria-hidden onPointerDown={(e) => { e.stopPropagation(); drag!.onPointerDown(e, idea, true); }}
                onClick={(e) => e.stopPropagation()}
                className="flex h-6 w-5 shrink-0 cursor-grab touch-none items-center justify-center text-muted-foreground/60">
                <GripVertical className="h-4 w-4" />
              </span>
            )}
            <ActionMenu label={`Actions for ${idea.title}`} items={menu} className="shrink-0">
              <MoreHorizontal className="h-4 w-4" />
            </ActionMenu>
          </div>

          {idea.excerpt && <p className="line-clamp-2 break-words text-xs leading-relaxed text-muted-foreground">{plainExcerpt(idea.excerpt)}</p>}

          <div className="flex flex-wrap items-center gap-1.5">
            {idea.reviewStatus !== 'NONE' && (() => {
              const r = ideaReviewToken(idea.reviewStatus);
              return <StatusPill tone={r.tone} label={r.label} />;
            })()}
            {(idea.priority === 'URGENT' || idea.priority === 'HIGH') && (
              <span className={cn('text-[11px] font-medium', TONE_CLASSES[priorityToken(idea.priority).tone].text)}>{priorityToken(idea.priority).label}</span>
            )}
            {idea.department && <span className="text-[11px] text-muted-foreground">{idea.department.name}</span>}
            {idea.tags.slice(0, 2).map((t) => <span key={t} className="text-[11px] text-muted-foreground">#{t}</span>)}
            {idea.tags.length > 2 && <span className="text-[11px] text-muted-foreground">+{idea.tags.length - 2}</span>}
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
              className="inline-flex items-center gap-1.5 rounded-md border border-success/25 bg-success/10 px-1.5 py-0.5 text-[11px] font-medium text-success-ink hover:underline">
              <Sparkle className="h-3 w-3" aria-hidden />
              Converted · {idea.linkedTask.taskKey} · {idea.linkedTask.progress}%
            </Link>
          )}

          <div className="flex items-center gap-3 pt-0.5 text-[11px] text-muted-foreground">
            <People idea={idea} />
            <span className="truncate">
              {idea.author?.displayName ? `${idea.author.displayName} · ` : ''}
              {timeAgo(idea.lastActivityAt || idea.createdAt)}
            </span>
            <span className="ml-auto inline-flex shrink-0 items-center gap-2.5">
              {(idea.commentCount > 0 || idea.suggestionCount > 0) && (
                <span className="inline-flex items-center gap-1 tabular-nums" title={`${idea.suggestionCount} suggestions, ${idea.commentCount} comments`}>
                  <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />
                  {idea.commentCount + idea.suggestionCount}
                </span>
              )}
              {idea.attachmentCount > 0 && (
                <span className="inline-flex items-center gap-1 tabular-nums" title="Attachments"><Paperclip className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden />{idea.attachmentCount}</span>
              )}
              <VisibilityMark value={idea.visibility} />
            </span>
          </div>
        </div>
      </div>
    </article>
  );
}
