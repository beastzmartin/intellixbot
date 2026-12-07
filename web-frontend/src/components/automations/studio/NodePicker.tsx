'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Search } from 'lucide-react';
import type { Capability } from '@/lib/automations/studio';
import { LIBRARY_GROUPS, isListable, libraryGroupOf, moduleLabel, searchCapabilities } from '@/lib/automations/canvas';
import { CapabilityRow } from './NodeLibrary';

export type PickerContext =
  | { mode: 'after'; nodeId: string; port: string; label: string }
  | { mode: 'edge'; edgeId: string; label: string }
  | { mode: 'at'; world: { x: number; y: number }; label: string }
  | { mode: 'trigger'; label: string }
  | { mode: 'free'; label: string };

/**
 * Quick picker: opens where the user clicked (a port, a connection, the canvas) or from the keyboard. Arrow keys move,
 * Enter adds. Unavailable steps stay visible with their reason but cannot be chosen.
 */
export function NodePicker({
  open,
  at,
  context,
  caps,
  recents,
  favourites,
  onPick,
  onClose,
}: {
  open: boolean;
  at: { x: number; y: number } | null;
  context: PickerContext | null;
  caps: Capability[];
  recents: string[];
  favourites: string[];
  onPick: (c: Capability) => void;
  onClose: () => void;
}) {
  const [q, setQ] = useState('');
  const [module, setModule] = useState('');
  const [active, setActive] = useState(0);
  const input = useRef<HTMLInputElement | null>(null);
  const panel = useRef<HTMLDivElement | null>(null);
  const restore = useRef<Element | null>(null);

  const wantTriggers = context?.mode === 'trigger';
  const pool = useMemo(
    () => caps.filter((c) => isListable(c) && (wantTriggers ? c.kind === 'TRIGGER' : context?.mode === 'free' || context?.mode === 'at' ? true : c.kind !== 'TRIGGER')),
    [caps, wantTriggers, context?.mode],
  );
  const modules = useMemo(() => Array.from(new Set(pool.map((c) => moduleLabel(c.ownerModule)))).sort(), [pool]);
  const list = useMemo(() => {
    const base = searchCapabilities(pool.filter((c) => !module || moduleLabel(c.ownerModule) === module), q);
    if (q || module) return base;
    // No query: favourites, then recents, then by group, available first within a group
    const first = [...favourites, ...recents.filter((r) => !favourites.includes(r))].map((id) => base.find((c) => c.id === id)).filter((c): c is Capability => Boolean(c));
    const rest = LIBRARY_GROUPS.flatMap((g) => base.filter((c) => libraryGroupOf(c) === g && !first.includes(c)).sort((a, b) => Number(a.availability.state !== 'AVAILABLE') - Number(b.availability.state !== 'AVAILABLE')));
    return [...first, ...rest];
  }, [pool, module, q, favourites, recents]);

  useEffect(() => {
    if (!open) return;
    restore.current = document.activeElement;
    setQ('');
    setModule('');
    setActive(0);
    setTimeout(() => input.current?.focus(), 0);
    return () => {
      const el = restore.current as HTMLElement | null;
      if (el && document.contains(el)) el.focus?.();
    };
  }, [open, context]);

  useEffect(() => setActive(0), [q, module]);

  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (panel.current && !panel.current.contains(e.target as Node)) onClose();
    };
    window.addEventListener('pointerdown', h, true);
    return () => window.removeEventListener('pointerdown', h, true);
  }, [open, onClose]);

  if (!open || !context || typeof document === 'undefined') return null;
  const W = 340;
  const H = 420;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const left = at ? Math.min(Math.max(8, at.x - 24), vw - W - 8) : (vw - W) / 2;
  const top = at ? (at.y + H + 12 > vh ? Math.max(8, at.y - H - 12) : at.y + 12) : Math.max(64, vh * 0.18);

  const pick = (c: Capability | undefined) => {
    if (!c || c.availability.state !== 'AVAILABLE') return;
    onPick(c);
  };

  return createPortal(
    <div
      ref={panel}
      role="dialog"
      aria-modal="false"
      aria-label={`Add a step: ${context.label}`}
      className="fixed z-[60] flex flex-col overflow-hidden rounded-xl border border-border bg-surface-elevated shadow-popover"
      style={{ left, top, width: W, maxHeight: Math.min(H, vh - 16) }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          onClose();
        } else if (e.key === 'ArrowDown') {
          e.preventDefault();
          setActive((a) => Math.min(list.length - 1, a + 1));
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          setActive((a) => Math.max(0, a - 1));
        } else if (e.key === 'Enter' && (e.target as HTMLElement).tagName === 'INPUT') {
          e.preventDefault();
          pick(list[active]);
        }
      }}
    >
      <div className="border-b border-border p-2">
        <p className="px-1 pb-1.5 text-[11px] text-muted-foreground">{context.label}</p>
        <div className="flex gap-1.5">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
            <input
              ref={input}
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={wantTriggers ? 'Search triggers' : 'Search steps'}
              aria-label="Search steps"
              role="combobox"
              aria-expanded="true"
              aria-controls="studio-picker-list"
              aria-activedescendant={list[active] ? `studio-pick-${active}` : undefined}
              className="h-8 w-full rounded-lg border border-input-border bg-input pl-8 pr-2 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
            />
          </div>
          <select aria-label="Module" value={module} onChange={(e) => setModule(e.target.value)} className="h-8 max-w-[112px] rounded-lg border border-input-border bg-input px-1.5 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring">
            <option value="">All</option>
            {modules.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
        </div>
      </div>
      <div id="studio-picker-list" role="listbox" aria-label="Steps" className="min-h-0 flex-1 overflow-y-auto p-1">
        {list.map((c, i) => (
          <div key={c.id} onPointerEnter={() => setActive(i)}>
            <CapabilityRow id={`studio-pick-${i}`} c={c} active={i === active} disabled={false} onPick={() => pick(c)} />
          </div>
        ))}
        {!list.length && <p className="px-3 py-6 text-center text-xs text-muted-foreground">Nothing matches. Steps you lack permission for are not listed.</p>}
      </div>
      <p className="flex items-center gap-3 border-t border-border px-3 py-1.5 text-[11px] text-muted-foreground">
        <span><kbd className="rounded border border-border px-1 font-mono text-[10px]">↑↓</kbd> move</span>
        <span><kbd className="rounded border border-border px-1 font-mono text-[10px]">Enter</kbd> add</span>
        <span><kbd className="rounded border border-border px-1 font-mono text-[10px]">Esc</kbd> close</span>
      </p>
    </div>,
    document.body,
  );
}
