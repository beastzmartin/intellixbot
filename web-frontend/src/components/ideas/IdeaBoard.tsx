'use client';

/**
 * Kanban board. Dragging uses pointer events (mouse, pen and touch handle) with no extra library;
 * the card menu and Alt + arrow keys do the same moves without dragging.
 */
import React, { useEffect, useRef, useState } from 'react';
import { ChevronsLeftRight, ChevronsRightLeft, Plus } from 'lucide-react';
import type { Idea, IdeaBoardColumn } from '@/lib/api/ideas.api';
import { GroupBy, boardGroups, dropNeighbours, groupOf } from '@/lib/ideas/helpers';
import { cn } from '@/lib/utils';
import { IdeaCard } from './IdeaCard';
import { MenuItem } from './IdeaShared';

interface Props {
  columns: IdeaBoardColumn[];
  groupBy: GroupBy;
  collapsed: string[];
  onToggleCollapse: (stageId: string) => void;
  onOpen: (idea: Idea) => void;
  onVote: (idea: Idea) => void;
  menuFor: (idea: Idea) => MenuItem[];
  selected: Set<string>;
  onSelect: (id: string, on: boolean) => void;
  onMove: (idea: Idea, stageId: string, neighbours: { afterIdeaId?: string; beforeIdeaId?: string }) => void;
  onQuickAdd?: (stageId: string, title: string) => Promise<boolean>;
  onLoadMore: (stageId: string) => void;
}

interface Drag {
  idea: Idea;
  x: number;
  y: number;
  stageId: string | null;
  lane: string;
  index: number;
}

export function IdeaBoard(props: Props) {
  const { columns, groupBy, collapsed, onMove } = props;
  const [drag, setDrag] = useState<Drag | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const scroller = useRef<HTMLDivElement>(null);
  const suppressClick = useRef(false);
  const cleanup = useRef<() => void>(() => undefined);
  useEffect(() => () => cleanup.current(), []);

  const items = columns.flatMap((c) => c.items);
  const lanes = boardGroups(items, groupBy);
  const cardsIn = (column: IdeaBoardColumn, lane: string) =>
    groupBy === 'none' ? column.items : column.items.filter((i) => groupOf(i, groupBy).key === lane);

  const targetAt = (x: number, y: number, movingId: string) => {
    const cell = (document.elementFromPoint(x, y) as HTMLElement | null)?.closest<HTMLElement>('[data-stage-id]');
    if (!cell) return { stageId: null, lane: '', index: 0 };
    const cards = Array.from(cell.querySelectorAll<HTMLElement>('[data-idea-id]')).filter((c) => c.dataset.ideaId !== movingId);
    const index = cards.findIndex((c) => {
      const box = c.getBoundingClientRect();
      return y < box.top + box.height / 2;
    });
    return { stageId: cell.dataset.stageId!, lane: cell.dataset.lane || '', index: index < 0 ? cards.length : index };
  };

  const startDrag = (e: React.PointerEvent, idea: Idea, fromHandle: boolean) => {
    if (e.button !== 0 || (e.pointerType === 'touch' && !fromHandle)) return;
    const origin = { x: e.clientX, y: e.clientY };
    let current: Drag | null = null;
    const move = (ev: PointerEvent) => {
      if (!current && Math.hypot(ev.clientX - origin.x, ev.clientY - origin.y) < 6) return;
      ev.preventDefault();
      const box = scroller.current?.getBoundingClientRect();
      if (box && ev.clientX > box.right - 48) scroller.current!.scrollLeft += 18;
      if (box && ev.clientX < box.left + 48) scroller.current!.scrollLeft -= 18;
      current = { idea, x: ev.clientX, y: ev.clientY, ...targetAt(ev.clientX, ev.clientY, idea.id) };
      setDrag(current);
    };
    const finish = (commit: boolean) => {
      cleanup.current();
      setDrag(null);
      if (!current) return;
      // The click that follows a drag must not open the card
      suppressClick.current = true;
      setTimeout(() => (suppressClick.current = false), 50);
      if (!commit || !current.stageId) return;
      if (groupBy !== 'none' && current.lane !== groupOf(idea, groupBy).key) return;
      const column = columns.find((c) => c.id === current!.stageId)!;
      const ids = cardsIn(column, current.lane).map((i) => i.id);
      const was = ids.indexOf(idea.id);
      if (column.id === idea.stageId && was === current.index) return;
      onMove(idea, column.id, dropNeighbours(ids, idea.id, current.index));
    };
    const up = () => finish(true);
    const cancel = () => finish(false);
    const key = (ev: KeyboardEvent) => ev.key === 'Escape' && finish(false);
    window.addEventListener('pointermove', move, { passive: false });
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key);
    cleanup.current = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', key);
    };
  };

  const keyMove = (idea: Idea, key: string) => {
    const at = columns.findIndex((c) => c.id === idea.stageId);
    if (at < 0) return;
    const lane = groupBy === 'none' ? '' : groupOf(idea, groupBy).key;
    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      const next = columns[at + (key === 'ArrowRight' ? 1 : -1)];
      if (next) onMove(idea, next.id, dropNeighbours(cardsIn(next, lane).map((i) => i.id), idea.id, 0));
      return;
    }
    const ids = cardsIn(columns[at], lane).map((i) => i.id);
    const index = ids.indexOf(idea.id) + (key === 'ArrowDown' ? 1 : -1);
    if (index >= 0 && index < ids.length) onMove(idea, columns[at].id, dropNeighbours(ids, idea.id, index));
  };

  const submitQuickAdd = async (stageId: string) => {
    const title = draft.trim();
    if (!title) return;
    setDraft('');
    if (!(await props.onQuickAdd!(stageId, title))) setDraft(title);
  };

  return (
    <div className="space-y-4" onClickCapture={(e) => { if (suppressClick.current) { e.stopPropagation(); e.preventDefault(); } }}>
      <div ref={scroller} className="relative max-h-[calc(100vh-14rem)] min-h-96 overflow-auto pb-2">
        <div className="flex w-max min-w-full gap-3">
          {columns.map((column) => {
            const folded = collapsed.includes(column.id);
            const over = column.wipLimit != null && column.wipCount > column.wipLimit;
            const full = column.wipLimit != null && column.wipCount >= column.wipLimit;
            return (
              <section key={column.id} aria-label={`${column.name}, ${column.total} ideas`}
                className={cn('flex shrink-0 flex-col rounded-2xl bg-muted/40 transition-[width]', folded ? 'w-12' : 'w-[17.5rem] max-sm:w-[82vw]')}>
                <header title={column.description || undefined}
                  className={cn('sticky top-0 z-10 rounded-t-2xl border-t-2 bg-surface/95 px-2.5 py-2 backdrop-blur', folded && 'h-full rounded-2xl')}
                  style={{ borderTopColor: column.color }}>
                  <div className={cn('flex items-center gap-2', folded && 'flex-col')}>
                    <button type="button" onClick={() => props.onToggleCollapse(column.id)} aria-expanded={!folded}
                      aria-label={`${folded ? 'Expand' : 'Collapse'} ${column.name}`}
                      className="rounded-md p-1 text-muted-foreground hover:bg-surface-hover">
                      {folded ? <ChevronsLeftRight className="h-3.5 w-3.5" /> : <ChevronsRightLeft className="h-3.5 w-3.5" />}
                    </button>
                    <h2 className={cn('truncate text-xs font-bold text-foreground', folded && '[writing-mode:vertical-rl]')}>{column.name}</h2>
                    <span className={cn('rounded-full px-1.5 text-[11px] font-semibold',
                      over ? 'bg-rose-500/15 text-rose-600' : full ? 'bg-amber-500/15 text-amber-600' : 'bg-muted text-muted-foreground')}
                      title={column.wipLimit ? `${column.wipCount} shared ideas, limit ${column.wipLimit}` : undefined}>
                      {column.total}{column.wipLimit ? ` · max ${column.wipLimit}` : ''}
                    </span>
                    {!folded && props.onQuickAdd && column.kind !== 'CONVERTED' && column.kind !== 'REVIEW' && (
                      <button type="button" aria-label={`Add an idea to ${column.name}`} onClick={() => { setAdding(column.id); setDraft(''); }}
                        className="ml-auto rounded-md p-1 text-muted-foreground hover:bg-surface-hover hover:text-foreground">
                        <Plus className="h-4 w-4" />
                      </button>
                    )}
                  </div>
                </header>
                {!folded && (
                  <div className="flex flex-1 flex-col gap-3 p-2">
                    {adding === column.id && (
                      <input autoFocus value={draft} maxLength={255} aria-label={`New idea in ${column.name}`} placeholder="Title, then Enter"
                        onChange={(e) => setDraft(e.target.value)}
                        onBlur={() => !draft.trim() && setAdding(null)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') submitQuickAdd(column.id);
                          if (e.key === 'Escape') setAdding(null);
                        }}
                        className="w-full rounded-xl border border-primary bg-card px-3 py-2 text-sm focus:outline-hidden" />
                    )}
                    {lanes.map((lane) => {
                      const cards = cardsIn(column, lane.key);
                      const target = drag && drag.stageId === column.id && drag.lane === lane.key ? drag.index : -1;
                      const others = cards.filter((c) => c.id !== drag?.idea.id);
                      return (
                        <div key={lane.key || 'all'} data-stage-id={column.id} data-lane={lane.key}
                          className={cn('flex min-h-16 flex-1 flex-col gap-2 rounded-xl', target >= 0 && 'bg-primary/5 outline-dashed outline-1 outline-primary/50')}>
                          {groupBy !== 'none' && <p className="px-1 text-[11px] font-semibold text-muted-foreground">{lane.label} ({cards.length})</p>}
                          {cards.map((idea) => (
                            <React.Fragment key={idea.id}>
                              {target >= 0 && others[target]?.id === idea.id && <div className="h-1 rounded bg-primary" />}
                              <IdeaCard idea={idea} onOpen={props.onOpen} onVote={props.onVote} menu={props.menuFor(idea)}
                                selected={props.selected.has(idea.id)} onSelect={props.onSelect}
                                dragging={drag?.idea.id === idea.id}
                                drag={{ onPointerDown: startDrag, onKeyMove: keyMove }} />
                            </React.Fragment>
                          ))}
                          {target >= 0 && target >= others.length && <div className="h-1 rounded bg-primary" />}
                          {cards.length === 0 && target < 0 && (
                            <p className="rounded-xl border border-dashed border-border p-3 text-center text-[11px] text-muted-foreground">
                              {column.kind === 'CONVERTED' ? 'Promoted ideas appear here' : 'No ideas here'}
                            </p>
                          )}
                        </div>
                      );
                    })}
                    {column.items.length < column.total && (
                      <button type="button" onClick={() => props.onLoadMore(column.id)}
                        className="rounded-lg py-1.5 text-xs font-medium text-primary hover:bg-surface-hover">
                        Show more ({column.total - column.items.length})
                      </button>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
      </div>
      {drag && (
        <div aria-hidden className="pointer-events-none fixed z-[70] w-60 rotate-1 rounded-xl border border-primary bg-card p-3 text-sm font-semibold shadow-2xl"
          style={{ left: drag.x + 8, top: drag.y + 8 }}>
          {drag.idea.title}
        </div>
      )}
    </div>
  );
}
