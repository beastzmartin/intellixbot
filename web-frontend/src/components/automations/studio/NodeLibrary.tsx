'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { ChevronDown, ChevronRight, Lock, PanelLeftClose, PanelLeftOpen, Search, Star } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Capability } from '@/lib/automations/studio';
import {
  LIBRARY_GROUPS,
  availabilityLink,
  availabilityText,
  chargeabilityOf,
  isListable,
  libraryGroupOf,
  moduleLabel,
  searchCapabilities,
  variantOf,
  type Chargeability,
} from '@/lib/automations/canvas';
import { VariantChip } from './StudioNode';

export const CHARGE_TEXT_CLASS: Record<Chargeability['tone'], string> = {
  free: 'text-muted-foreground',
  included: 'text-muted-foreground',
  metered: 'text-foreground',
  external: 'text-muted-foreground',
  blocked: 'text-destructive',
};

export function CapabilityRow({
  c,
  active,
  favourite,
  disabled,
  onPick,
  onToggleFavourite,
  draggable,
  id,
}: {
  c: Capability;
  active?: boolean;
  favourite?: boolean;
  disabled: boolean;
  onPick: () => void;
  onToggleFavourite?: () => void;
  draggable?: boolean;
  id?: string;
}) {
  const locked = c.availability.state !== 'AVAILABLE';
  const charge = chargeabilityOf(c);
  const reason = locked ? c.availability.reasons.map(availabilityText).join(' · ') : null;
  const link = locked ? c.availability.reasons.map(availabilityLink).find(Boolean) ?? null : null;
  return (
    <div
      id={id}
      role="option"
      aria-selected={active}
      aria-disabled={disabled || locked}
      className={cn('group relative flex items-start gap-2.5 rounded-lg px-2 py-2 transition-colors', active ? 'bg-surface-hover' : 'hover:bg-surface-hover')}
    >
      <button
        type="button"
        disabled={disabled || locked}
        draggable={!disabled && !locked && draggable}
        onDragStart={(e) => {
          e.dataTransfer.setData('application/x-automation-capability', c.id);
          e.dataTransfer.effectAllowed = 'copy';
        }}
        onClick={onPick}
        aria-label={`${c.title}${locked ? `, not available: ${reason}` : `, ${charge.label}`}`}
        title={locked ? `Not available: ${reason}` : `${c.description}`}
        className="flex min-w-0 flex-1 items-start gap-2.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed rounded-md"
      >
        <span className={cn(locked && 'opacity-60')}>
          <VariantChip variant={variantOf(c, c.kind)} size="sm" />
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-[13px] leading-5', locked ? 'text-muted-foreground' : 'text-foreground')}>{c.title}</span>
          <span className="flex items-center gap-1 text-[11px] leading-4 text-muted-foreground">
            {locked ? (
              <>
                <Lock className="h-3 w-3 shrink-0" strokeWidth={1.5} aria-hidden="true" />
                <span className="truncate">{reason}</span>
              </>
            ) : (
              <>
                <span className="truncate">{moduleLabel(c.ownerModule)}</span>
                <span aria-hidden="true">·</span>
                <span className={cn('shrink-0', CHARGE_TEXT_CLASS[charge.tone])} title={charge.detail}>{charge.label}</span>
              </>
            )}
          </span>
        </span>
      </button>
      {link && (
        <Link href={link.href} className="mt-0.5 shrink-0 text-[11px] text-muted-foreground underline underline-offset-2 hover:text-foreground">
          {link.label}
        </Link>
      )}
      {onToggleFavourite && !locked && (
        <button
          type="button"
          onClick={onToggleFavourite}
          aria-label={favourite ? `Remove ${c.title} from favourites` : `Add ${c.title} to favourites`}
          aria-pressed={favourite}
          className={cn(
            'mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-[opacity,color] hover:text-foreground focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
            favourite ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
          )}
        >
          <Star className={cn('h-3.5 w-3.5', favourite && 'fill-current text-foreground')} strokeWidth={1.5} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/**
 * Left panel: every step the server says this person may use, grouped by what it touches. Locked steps stay
 * listed with the server's reason (plan, integration, wallet contract); steps the person lacks permission for
 * are not sent by the server at all.
 */
export function NodeLibrary({
  caps,
  readOnly,
  collapsed,
  onToggleCollapsed,
  width,
  onResize,
  favourites,
  recents,
  onToggleFavourite,
  onPick,
  searchRef,
  hasTrigger,
}: {
  caps: Capability[];
  readOnly: boolean;
  collapsed: boolean;
  onToggleCollapsed: () => void;
  width: number;
  onResize: (w: number) => void;
  favourites: string[];
  recents: string[];
  onToggleFavourite: (id: string) => void;
  onPick: (c: Capability) => void;
  searchRef: React.MutableRefObject<HTMLInputElement | null>;
  hasTrigger: boolean;
}) {
  const [q, setQ] = useState('');
  const [module, setModule] = useState('');
  const [closed, setClosed] = useState<Set<string>>(() => new Set(hasTrigger ? ['Triggers'] : []));
  const resizing = useRef<{ sx: number; w: number } | null>(null);

  const listable = useMemo(() => caps.filter(isListable), [caps]);
  const modules = useMemo(() => Array.from(new Set(listable.map((c) => moduleLabel(c.ownerModule)))).sort(), [listable]);
  const filtered = useMemo(() => searchCapabilities(listable.filter((c) => !module || moduleLabel(c.ownerModule) === module), q), [listable, module, q]);
  const byId = useMemo(() => new Map(listable.map((c) => [c.id, c])), [listable]);
  const favs = favourites.map((id) => byId.get(id)).filter((c): c is Capability => Boolean(c));
  const recent = recents.map((id) => byId.get(id)).filter((c): c is Capability => Boolean(c) && !favourites.includes((c as Capability).id));
  const available = listable.filter((c) => c.availability.state === 'AVAILABLE').length;

  useEffect(() => {
    const move = (e: PointerEvent) => {
      if (!resizing.current) return;
      onResize(Math.min(400, Math.max(220, resizing.current.w + e.clientX - resizing.current.sx)));
    };
    const up = () => {
      resizing.current = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
  }, [onResize]);

  if (collapsed) {
    return (
      <aside aria-label="Steps you can add" className="flex h-full w-12 shrink-0 flex-col items-center border-r border-border bg-surface py-2">
        <button type="button" onClick={onToggleCollapsed} aria-label="Show the step library" title="Show the step library" className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <PanelLeftOpen className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
        </button>
      </aside>
    );
  }

  const section = (title: string, items: Capability[], key: string) => {
    if (!items.length) return null;
    const isClosed = closed.has(key) && !q;
    return (
      <section key={key} aria-label={title}>
        <button
          type="button"
          onClick={() => setClosed((s) => {
            const n = new Set(s);
            if (n.has(key)) n.delete(key);
            else n.add(key);
            return n;
          })}
          aria-expanded={!isClosed}
          className="flex w-full items-center gap-1 rounded-md px-2 pb-1 pt-3 text-left text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {isClosed ? <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" /> : <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />}
          <span className="flex-1">{title}{key === 'Triggers' && hasTrigger ? ' · replaces the current one' : ''}</span>
          <span className="font-mono text-[11px] tabular-nums">{items.length}</span>
        </button>
        {!isClosed && (
          <div role="listbox" aria-label={title} className="space-y-px">
            {items.map((c) => (
              <CapabilityRow key={`${key}-${c.id}`} c={c} disabled={readOnly} favourite={favourites.includes(c.id)} draggable onPick={() => onPick(c)} onToggleFavourite={() => onToggleFavourite(c.id)} />
            ))}
          </div>
        )}
      </section>
    );
  };

  return (
    <aside aria-label="Steps you can add" className="relative flex h-full shrink-0 flex-col border-r border-border bg-surface" style={{ width }}>
      <div className="flex items-center gap-2 px-3 pb-2 pt-3">
        <h2 className="flex-1 text-[13px] font-medium text-foreground">Steps</h2>
        <span className="font-mono text-[11px] tabular-nums text-muted-foreground" title="Available now / listed">{available}/{listable.length}</span>
        <button type="button" onClick={onToggleCollapsed} aria-label="Hide the step library" title="Hide the step library" className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
          <PanelLeftClose className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
        </button>
      </div>
      <div className="space-y-2 px-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
          <label htmlFor="studio-library-search" className="sr-only">Search steps</label>
          <input
            id="studio-library-search"
            ref={searchRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search"
            className="h-8 w-full rounded-lg border border-input-border bg-input pl-8 pr-10 text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring"
          />
          <kbd className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 rounded border border-border px-1 font-mono text-[10px] text-muted-foreground">/</kbd>
        </div>
        <label className="sr-only" htmlFor="studio-library-module">Module</label>
        <select id="studio-library-module" value={module} onChange={(e) => setModule(e.target.value)} className="h-8 w-full rounded-lg border border-input-border bg-input px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring">
          <option value="">All modules</option>
          {modules.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </div>
      <div className="mt-1 min-h-0 flex-1 overflow-y-auto px-1.5 pb-4">
        {!q && !module && section('Favourites', favs, 'fav')}
        {!q && !module && section('Recent', recent, 'recent')}
        {q || module ? (
          filtered.length ? (
            section(`${filtered.length} result${filtered.length === 1 ? '' : 's'}`, filtered, 'results')
          ) : (
            <p className="px-2 pt-4 text-xs text-muted-foreground">No step matches “{q}”. Steps you lack permission for are not listed.</p>
          )
        ) : (
          LIBRARY_GROUPS.map((g) => section(g, listable.filter((c) => libraryGroupOf(c) === g), g))
        )}
      </div>
      <p className="border-t border-border px-3 py-2 text-[11px] leading-4 text-muted-foreground">Drag onto the canvas, or click to add after the selected step.</p>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize the step library"
        tabIndex={0}
        onKeyDown={(e) => {
          if (e.key === 'ArrowLeft') onResize(Math.max(220, width - 16));
          if (e.key === 'ArrowRight') onResize(Math.min(400, width + 16));
        }}
        onPointerDown={(e) => {
          resizing.current = { sx: e.clientX, w: width };
        }}
        className="absolute -right-1 top-0 z-10 h-full w-2 cursor-col-resize focus-visible:bg-primary/30 focus-visible:outline-none hover:bg-primary/20"
      />
    </aside>
  );
}
