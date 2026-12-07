'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Capability, DefinitionNode, WorkflowDefinition } from '@/lib/automations/studio';
import { PORT_LABEL, bounds, edgePath, portsFor, zoomAt, type PlacedIssue, type Viewport } from '@/lib/automations/graph';
import { NODE_H, NODE_W, alignTo, chargeabilityOf, nodeHealth, nodesInRect, normRect, variantOf, VARIANT_META, type Guide, type RunState } from '@/lib/automations/canvas';
import { StudioNode } from './StudioNode';

const capId = (r: { key: string; version: number }) => `${r.key}@${r.version}`;
const SIDE_PORTS = new Set(['false', 'timeout', 'rejected', 'failed', 'fallback']);

export type CanvasSelection = { nodes: string[]; edge: string | null };
export type MenuTarget = { kind: 'node'; id: string } | { kind: 'edge'; id: string } | { kind: 'canvas'; world: { x: number; y: number } };

export interface StudioCanvasProps {
  canvasRef: React.MutableRefObject<HTMLDivElement | null>;
  def: WorkflowDefinition;
  caps: Map<string, Capability>;
  viewport: Viewport;
  setViewport: React.Dispatch<React.SetStateAction<Viewport>>;
  selection: CanvasSelection;
  setSelection: (s: CanvasSelection) => void;
  issues: PlacedIssue[];
  readOnly: boolean;
  showGrid: boolean;
  snapOn: boolean;
  runStates: Map<string, RunState>;
  titleOf: (n: DefinitionNode) => string;
  /** Live drag preview (no history entry per frame). `commit` closes the gesture into one undo step. */
  onMoveMany: (origin: Map<string, { x: number; y: number }>, dx: number, dy: number, phase: 'start' | 'move' | 'end') => void;
  onConnect: (from: string, port: string, to: string) => void;
  onNodeKey: (e: React.KeyboardEvent, n: DefinitionNode) => void;
  onDropCapability: (capabilityId: string, world: { x: number; y: number }) => void;
  onPortActivate: (nodeId: string, port: string, screen: { x: number; y: number }) => void;
  onEdgeInsert: (edgeId: string, screen: { x: number; y: number }) => void;
  onContextMenu: (target: MenuTarget, screen: { x: number; y: number }) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  emptyState?: React.ReactNode;
}

type Drag =
  | { kind: 'pan'; sx: number; sy: number; ox: number; oy: number; moved: boolean }
  | { kind: 'box'; sx: number; sy: number; wx: number; wy: number; moved: boolean; additive: string[] }
  | { kind: 'node'; id: string; sx: number; sy: number; origin: Map<string, { x: number; y: number }>; moved: boolean }
  | { kind: 'wire'; id: string; port: string; sx: number; sy: number; moved: boolean };

/**
 * The infinite canvas. Positions are layout only (the server's semantic hash ignores them). Plain drag on the
 * background pans, Shift-drag draws a selection box; Ctrl/⌘ + wheel zooms, wheel pans.
 */
export function StudioCanvas(p: StudioCanvasProps) {
  const { canvasRef, def, caps, viewport, setViewport, selection } = p;
  const drag = useRef<Drag | null>(null);
  const [wire, setWire] = useState<{ from: string; port: string; x: number; y: number } | null>(null);
  const [box, setBox] = useState<{ x: number; y: number; w: number; h: number } | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [dropActive, setDropActive] = useState(false);
  const [hoverEdge, setHoverEdge] = useState<string | null>(null);
  const byId = useMemo(() => new Map(def.nodes.map((n) => [n.id, n])), [def.nodes]);
  const selected = useMemo(() => new Set(selection.nodes), [selection.nodes]);

  useEffect(() => {
    const el = canvasRef.current;
    if (!el) return;
    const h = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      if (e.ctrlKey || e.metaKey) setViewport((v) => zoomAt(v, Math.exp(-e.deltaY / 300), e.clientX - r.left, e.clientY - r.top));
      else setViewport((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY }));
    };
    el.addEventListener('wheel', h, { passive: false });
    return () => el.removeEventListener('wheel', h);
  }, [canvasRef, setViewport]);

  const toWorld = (clientX: number, clientY: number) => {
    const r = canvasRef.current?.getBoundingClientRect();
    return { x: (clientX - (r?.left ?? 0) - viewport.x) / viewport.zoom, y: (clientY - (r?.top ?? 0) - viewport.y) / viewport.zoom };
  };
  const toScreen = (x: number, y: number) => {
    const r = canvasRef.current?.getBoundingClientRect();
    return { x: (r?.left ?? 0) + viewport.x + x * viewport.zoom, y: (r?.top ?? 0) + viewport.y + y * viewport.zoom };
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) > 3) {
      d.moved = true;
      if (d.kind === 'node') p.onMoveMany(d.origin, 0, 0, 'start');
    }
    if (!d.moved) return;
    if (d.kind === 'pan') setViewport((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
    else if (d.kind === 'box') {
      const w = toWorld(e.clientX, e.clientY);
      const r = normRect({ x: d.wx, y: d.wy }, w);
      setBox(r);
      const hit = nodesInRect(def, r);
      p.setSelection({ nodes: Array.from(new Set([...d.additive, ...hit])), edge: null });
    } else if (d.kind === 'node') {
      const o = d.origin.get(d.id) as { x: number; y: number };
      const rawX = o.x + dx / viewport.zoom;
      const rawY = o.y + dy / viewport.zoom;
      if (p.snapOn && !e.altKey) {
        const a = alignTo(def, new Set(d.origin.keys()), rawX, rawY);
        setGuides(a.guides);
        p.onMoveMany(d.origin, a.x - o.x, a.y - o.y, 'move');
      } else {
        setGuides([]);
        p.onMoveMany(d.origin, rawX - o.x, rawY - o.y, 'move');
      }
    } else if (d.kind === 'wire') {
      const w = toWorld(e.clientX, e.clientY);
      setWire({ from: d.id, port: d.port, x: w.x, y: w.y });
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    setGuides([]);
    setBox(null);
    if (!d) return;
    if (d.kind === 'wire') {
      setWire(null);
      const target = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest('[data-node-id]') as HTMLElement | null;
      const to = target?.dataset.nodeId;
      if (to && to !== d.id) p.onConnect(d.id, d.port, to);
      else if (!d.moved) p.onPortActivate(d.id, d.port, { x: e.clientX, y: e.clientY });
    } else if (d.kind === 'node') {
      if (d.moved) p.onMoveMany(d.origin, 0, 0, 'end');
    } else if (d.kind === 'pan' && !d.moved) {
      p.setSelection({ nodes: [], edge: null });
    }
  };

  const startNode = (e: React.PointerEvent, n: DefinitionNode) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    const additive = e.shiftKey || e.metaKey || e.ctrlKey;
    let nodes = selection.nodes;
    if (additive) nodes = selected.has(n.id) ? nodes.filter((x) => x !== n.id) : [...nodes, n.id];
    else if (!selected.has(n.id)) nodes = [n.id];
    p.setSelection({ nodes, edge: null });
    if (p.readOnly || additive) return;
    const moving = selected.has(n.id) ? nodes : [n.id];
    const origin = new Map(moving.map((id) => {
      const m = byId.get(id);
      return [id, { x: m?.x ?? 0, y: m?.y ?? 0 }] as [string, { x: number; y: number }];
    }));
    drag.current = { kind: 'node', id: n.id, sx: e.clientX, sy: e.clientY, origin, moved: false };
    canvasRef.current?.setPointerCapture(e.pointerId);
  };

  const issuesFor = (id: string) => p.issues.filter((i) => i.nodeId === id);
  const b = bounds(def);
  const primary = selection.nodes.length === 1 ? selection.nodes[0] : null;

  return (
    <div className="relative h-full w-full">
      <div
        id="adv-canvas-surface"
        ref={canvasRef}
        role="application"
        aria-roledescription="workflow canvas"
        aria-label="Workflow canvas. Tab moves between steps; press / to add a step."
        className={cn(
          'relative h-full w-full touch-none select-none overflow-hidden bg-canvas outline-none [-webkit-user-select:none]',
          p.showGrid && '[background-image:radial-gradient(rgb(var(--border-rgb))_1px,transparent_1px)] [background-size:16px_16px]',
          dropActive && 'ring-2 ring-inset ring-primary/40',
        )}
        style={p.showGrid ? { backgroundPosition: `${viewport.x}px ${viewport.y}px`, backgroundSize: `${16 * viewport.zoom}px ${16 * viewport.zoom}px` } : undefined}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          if ((e.target as HTMLElement).closest('[data-node-id],[data-port],[data-edge],[data-canvas-ui]')) return;
          if (e.shiftKey) {
            const w = toWorld(e.clientX, e.clientY);
            drag.current = { kind: 'box', sx: e.clientX, sy: e.clientY, wx: w.x, wy: w.y, moved: false, additive: selection.nodes };
          } else {
            drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: viewport.x, oy: viewport.y, moved: false };
          }
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onContextMenu={(e) => {
          if ((e.target as HTMLElement).closest('[data-node-id],[data-edge],[data-canvas-ui]')) return;
          e.preventDefault();
          p.onContextMenu({ kind: 'canvas', world: toWorld(e.clientX, e.clientY) }, { x: e.clientX, y: e.clientY });
        }}
        onDragOver={(e) => {
          if (p.readOnly) return;
          if (e.dataTransfer.types.includes('application/x-automation-capability')) {
            e.preventDefault();
            e.dataTransfer.dropEffect = 'copy';
            if (!dropActive) setDropActive(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropActive(false);
        }}
        onDrop={(e) => {
          setDropActive(false);
          if (p.readOnly) return;
          const id = e.dataTransfer.getData('application/x-automation-capability');
          if (!id) return;
          e.preventDefault();
          p.onDropCapability(id, toWorld(e.clientX, e.clientY));
        }}
      >
        <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})` }}>
          <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width={1} height={1} aria-hidden="true">
            {def.edges.map((e) => {
              const from = byId.get(e.from);
              const to = byId.get(e.to);
              if (!from || !to) return null;
              const ports = portsFor(from, caps.get(capId(from.capability)));
              const idx = Math.max(0, ports.indexOf(e.port ?? 'next'));
              const g = edgePath(from, to, idx, ports.length);
              const isSel = selection.edge === e.id;
              const bad = p.issues.some((i) => i.edgeId === e.id && i.severity === 'ERROR');
              const port = e.port ?? 'next';
              const side = SIDE_PORTS.has(port);
              const ran = p.runStates.get(e.from) === 'completed' && p.runStates.has(e.to) && p.runStates.get(e.to) !== 'skipped';
              return (
                <g key={e.id}>
                  <path
                    d={g.d}
                    fill="none"
                    stroke="transparent"
                    strokeWidth={16}
                    className="pointer-events-auto cursor-pointer"
                    data-edge={e.id}
                    onPointerEnter={() => setHoverEdge(e.id)}
                    onPointerLeave={() => setHoverEdge((h) => (h === e.id ? null : h))}
                    onPointerDown={(ev) => {
                      ev.stopPropagation();
                      p.setSelection({ nodes: [], edge: e.id });
                    }}
                    onContextMenu={(ev) => {
                      ev.preventDefault();
                      ev.stopPropagation();
                      p.setSelection({ nodes: [], edge: e.id });
                      p.onContextMenu({ kind: 'edge', id: e.id }, { x: ev.clientX, y: ev.clientY });
                    }}
                  />
                  <path
                    d={g.d}
                    fill="none"
                    className={cn(
                      'transition-[stroke] duration-150',
                      bad ? 'stroke-destructive' : isSel ? 'stroke-primary' : ran ? 'stroke-success' : side ? 'stroke-muted-foreground/70' : 'stroke-foreground/35',
                    )}
                    strokeWidth={isSel ? 2 : 1.5}
                    strokeDasharray={side ? '5 4' : undefined}
                  />
                  <path d={`M ${g.tx - 4} ${g.ty - 6} L ${g.tx} ${g.ty} L ${g.tx + 4} ${g.ty - 6}`} fill="none" className={isSel ? 'stroke-primary' : 'stroke-foreground/45'} strokeWidth={1.5} strokeLinecap="round" strokeLinejoin="round" />
                  {port !== 'next' && (p.readOnly || Math.abs(g.ty - g.sy) > 110 || Math.abs(g.tx - g.sx) > 160) && (
                    <g transform={`translate(${g.mx}, ${g.my - 14})`}>
                      <rect x={-((PORT_LABEL[port] ?? port).length * 3.3 + 6)} y={-8} width={(PORT_LABEL[port] ?? port).length * 6.6 + 12} height={16} rx={4} className="fill-surface stroke-border" strokeWidth={1} />
                      <text textAnchor="middle" dominantBaseline="central" className="fill-muted-foreground font-mono text-[10px]">{PORT_LABEL[port] ?? port}</text>
                    </g>
                  )}
                </g>
              );
            })}
            {wire && byId.get(wire.from) && (() => {
              const from = byId.get(wire.from) as DefinitionNode;
              const ports = portsFor(from, caps.get(capId(from.capability)));
              const idx = Math.max(0, ports.indexOf(wire.port));
              const sx = (from.x ?? 0) + (NODE_W * (idx + 1)) / (ports.length + 1);
              const sy = (from.y ?? 0) + NODE_H;
              const dy = Math.max(30, Math.abs(wire.y - sy) / 2);
              return <path d={`M ${sx} ${sy} C ${sx} ${sy + dy}, ${wire.x} ${wire.y - dy}, ${wire.x} ${wire.y}`} className="stroke-primary" strokeWidth={1.5} strokeDasharray="4 3" fill="none" />;
            })()}
            {guides.map((g, i) =>
              g.axis === 'x' ? (
                <line key={i} x1={g.at} x2={g.at} y1={b.minY - 400} y2={b.maxY + 400} className="stroke-primary/50" strokeWidth={1 / viewport.zoom} strokeDasharray="3 3" />
              ) : (
                <line key={i} y1={g.at} y2={g.at} x1={b.minX - 400} x2={b.maxX + 400} className="stroke-primary/50" strokeWidth={1 / viewport.zoom} strokeDasharray="3 3" />
              ),
            )}
            {box && <rect x={box.x} y={box.y} width={box.w} height={box.h} className="fill-primary/5 stroke-primary/60" strokeWidth={1 / viewport.zoom} />}
          </svg>

          {/* Inline insert on a connection */}
          {!p.readOnly &&
            def.edges.map((e) => {
              if (hoverEdge !== e.id && selection.edge !== e.id) return null;
              const from = byId.get(e.from);
              const to = byId.get(e.to);
              if (!from || !to) return null;
              const ports = portsFor(from, caps.get(capId(from.capability)));
              const g = edgePath(from, to, Math.max(0, ports.indexOf(e.port ?? 'next')), ports.length);
              return (
                <button
                  key={`ins-${e.id}`}
                  type="button"
                  data-canvas-ui
                  aria-label="Insert a step on this connection"
                  title="Insert a step here"
                  onPointerEnter={() => setHoverEdge(e.id)}
                  onPointerDown={(ev) => ev.stopPropagation()}
                  onClick={(ev) => p.onEdgeInsert(e.id, { x: ev.clientX, y: ev.clientY })}
                  className="absolute flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-surface text-muted-foreground shadow-card transition-colors hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  style={{ left: g.mx, top: g.my + 10 }}
                >
                  <Plus className="h-3 w-3" strokeWidth={2} aria-hidden="true" />
                </button>
              );
            })}

          {def.nodes.map((n) => {
            const c = caps.get(capId(n.capability));
            const ports = portsFor(n, c);
            const v = variantOf(n.capability, n.kind);
            const mine = issuesFor(n.id);
            const charge = c ? chargeabilityOf(c) : null;
            const metered = charge?.tone === 'blocked' ? 'blocked' : c?.billing.mode === 'PER_USE' ? 'paid' : c?.billing.mode === 'SERVICE_METERED' ? 'metered' : null;
            const isSel = selected.has(n.id);
            return (
              <div key={n.id} className="absolute" style={{ left: n.x ?? 0, top: n.y ?? 0, width: NODE_W, height: NODE_H }}>
                <StudioNode
                  id={n.id}
                  variant={v}
                  kindLabel={n.kind === 'TRIGGER' ? 'When' : n.kind === 'CONDITION' ? 'If' : 'Do'}
                  title={p.titleOf(n)}
                  subtitle={n.kind === 'TRIGGER' ? 'When' : n.kind === 'CONDITION' ? 'If' : VARIANT_META[v].label}
                  health={nodeHealth(n, c, mine)}
                  issueCount={mine.filter((i) => i.severity === 'ERROR').length}
                  metered={metered}
                  runState={p.runStates.get(n.id) ?? null}
                  selected={isSel}
                  primary={primary === n.id}
                  readOnly={p.readOnly}
                  join={n.runtime?.join === 'ALL'}
                  onPointerDown={(e) => startNode(e, n)}
                  onKeyDown={(e) => p.onNodeKey(e, n)}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    if (!selected.has(n.id)) p.setSelection({ nodes: [n.id], edge: null });
                    p.onContextMenu({ kind: 'node', id: n.id }, { x: e.clientX, y: e.clientY });
                  }}
                  onDuplicate={n.kind !== 'TRIGGER' ? () => p.onDuplicate(n.id) : undefined}
                  onDelete={n.kind !== 'TRIGGER' ? () => p.onDelete(n.id) : undefined}
                />
                {!p.readOnly && (
                  <div className="absolute -bottom-2.5 left-0 h-5 w-full">
                    {ports.map((port, i) => {
                      const used = def.edges.some((e) => e.from === n.id && (e.port ?? 'next') === port);
                      return (
                        <button
                          key={port}
                          type="button"
                          data-port={port}
                          aria-label={`Add or connect a step after "${p.titleOf(n)}" (${PORT_LABEL[port] ?? port})`}
                          title={`${PORT_LABEL[port] ?? port}: drag to a step to connect, click to add one`}
                          onPointerDown={(e) => {
                            if (e.button !== 0) return;
                            e.stopPropagation();
                            drag.current = { kind: 'wire', id: n.id, port, sx: e.clientX, sy: e.clientY, moved: false };
                            canvasRef.current?.setPointerCapture(e.pointerId);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === 'Enter' || e.key === ' ') {
                              e.preventDefault();
                              const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
                              p.onPortActivate(n.id, port, { x: r.left, y: r.bottom });
                            }
                          }}
                          style={{ left: (NODE_W * (i + 1)) / (ports.length + 1) }}
                          className={cn(
                            'absolute flex h-5 min-w-5 -translate-x-1/2 items-center justify-center whitespace-nowrap rounded-full border bg-surface px-1 font-mono text-[10px] leading-none text-muted-foreground transition-colors hover:border-primary hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                            used ? 'border-border' : 'border-dashed border-border-strong',
                          )}
                        >
                          {port === 'next' ? <Plus className="h-3 w-3" strokeWidth={2} aria-hidden="true" /> : PORT_LABEL[port] ?? port}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {p.emptyState}
      </div>
      <Minimap def={def} viewport={viewport} canvasRef={canvasRef} setViewport={setViewport} selected={selected} runStates={p.runStates} toScreen={toScreen} />
    </div>
  );
}

function Minimap({
  def,
  viewport,
  canvasRef,
  setViewport,
  selected,
  runStates,
}: {
  def: WorkflowDefinition;
  viewport: Viewport;
  canvasRef: React.MutableRefObject<HTMLDivElement | null>;
  setViewport: React.Dispatch<React.SetStateAction<Viewport>>;
  selected: Set<string>;
  runStates: Map<string, RunState>;
  toScreen: (x: number, y: number) => { x: number; y: number };
}) {
  const W = 176;
  const H = 112;
  const el = canvasRef.current;
  const cw = el?.clientWidth || 800;
  const ch = el?.clientHeight || 560;
  const b = bounds(def);
  const vx0 = -viewport.x / viewport.zoom;
  const vy0 = -viewport.y / viewport.zoom;
  const vx1 = vx0 + cw / viewport.zoom;
  const vy1 = vy0 + ch / viewport.zoom;
  const minX = Math.min(b.minX, vx0) - 40;
  const minY = Math.min(b.minY, vy0) - 40;
  const maxX = Math.max(b.maxX, vx1) + 40;
  const maxY = Math.max(b.maxY, vy1) + 40;
  const s = Math.min(W / (maxX - minX), H / (maxY - minY));
  const moveTo = (e: React.PointerEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    const wx = (e.clientX - r.left) / s + minX;
    const wy = (e.clientY - r.top) / s + minY;
    setViewport((v) => ({ ...v, x: Math.round(cw / 2 - wx * v.zoom), y: Math.round(ch / 2 - wy * v.zoom) }));
  };
  return (
    <svg
      data-canvas-ui
      width={W}
      height={H}
      role="img"
      aria-label="Overview of the whole workflow. Click or drag to move the view."
      className="absolute bottom-3 right-3 hidden cursor-pointer rounded-lg border border-border bg-surface/95 shadow-card sm:block"
      onPointerDown={(e) => {
        e.stopPropagation();
        e.currentTarget.setPointerCapture(e.pointerId);
        moveTo(e);
      }}
      onPointerMove={(e) => {
        if (e.buttons === 1) moveTo(e);
      }}
    >
      {def.nodes.map((n) => {
        const rs = runStates.get(n.id);
        return (
          <rect
            key={n.id}
            x={((n.x ?? 0) - minX) * s}
            y={((n.y ?? 0) - minY) * s}
            width={Math.max(2, NODE_W * s)}
            height={Math.max(2, NODE_H * s)}
            rx={1.5}
            className={selected.has(n.id) ? 'fill-primary' : rs === 'failed' ? 'fill-destructive' : rs === 'completed' ? 'fill-success/70' : 'fill-muted-foreground/35'}
          />
        );
      })}
      <rect x={(vx0 - minX) * s} y={(vy0 - minY) * s} width={(vx1 - vx0) * s} height={(vy1 - vy0) * s} className="fill-foreground/[0.03] stroke-foreground/40" strokeWidth={1} rx={2} />
    </svg>
  );
}
