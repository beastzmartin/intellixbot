'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { LayoutGrid, Maximize, Minus, Plus, Redo2, Trash2, Undo2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import type { GraphEdge, GraphNode, Level, RuleIssue, RuleOptions } from '@/lib/api/approvals.api';
import { autoLayout, closesCircle, emptyLevel, History, historyOf, newId, NODE_GROUPS, NODE_TEXT, portOf, ports, push, redo, undo } from '@/lib/approvals/helpers';
import { cn } from '@/lib/utils';
import { ConditionBuilder } from './ConditionBuilder';
import { Approvers, LevelForm } from './LevelEditor';
import { area, field, iconButton, Label, Picker } from './shared';

interface Graph { nodes: GraphNode[]; edges: GraphEdge[] }
const W = 190;
const HEAD = 46;
const ROW = 22;
const heightOf = (n: GraphNode) => HEAD + Math.max(0, ports(n).length) * ROW;
const outAt = (n: GraphNode, port: string) => ({ x: (n.x || 0) + W, y: (n.y || 0) + HEAD + Math.max(0, ports(n).findIndex((p) => p.id === port)) * ROW + ROW / 2 });
const inAt = (n: GraphNode) => ({ x: n.x || 0, y: (n.y || 0) + HEAD / 2 });
const curve = (a: { x: number; y: number }, b: { x: number; y: number }) => {
  const k = Math.max(40, Math.abs(b.x - a.x) / 2);
  return `M${a.x},${a.y} C${a.x + k},${a.y} ${b.x - k},${b.y} ${b.x},${b.y}`;
};
const DOT: Record<string, string> = { START: 'bg-emerald-600', END: 'bg-emerald-600', APPROVAL: 'bg-sky-600', PARALLEL_APPROVAL: 'bg-sky-600', CONDITION: 'bg-amber-500', BRANCH: 'bg-amber-500', REQUEST_CHANGES: 'bg-rose-600' };

export function WorkflowCanvas({ graph, onChange, options, issues, allowClient }: { graph: Graph; onChange: (g: Graph) => void; options: RuleOptions; issues: RuleIssue[]; allowClient?: boolean }) {
  const start = useMemo(() => (graph.nodes.some((n) => n.x === undefined) ? { ...graph, nodes: autoLayout(graph.nodes, graph.edges) } : graph), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [h, setH] = useState<History<Graph>>(historyOf(start));
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [link, setLink] = useState<{ from: string; port: string; x: number; y: number } | null>(null);
  const [hint, setHint] = useState('');
  const [ghost, setGhost] = useState<{ id: string; x: number; y: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const drag = useRef<null | { kind: 'pan' | 'node'; id?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean }>(null);
  const g = h.now;
  const byId = useMemo(() => new Map(g.nodes.map((n) => [n.id, ghost?.id === n.id ? { ...n, x: ghost.x, y: ghost.y } : n])), [g, ghost]);
  const bad = useMemo(() => new Set(issues.filter((i) => i.severity === 'ERROR').map((i) => i.path.replace(/^node:/, '').split('.')[0].split('[')[0])), [issues]);

  const commit = useCallback((next: Graph) => setH((x) => push(x, next)), []);
  useEffect(() => { onChange(g); }, [g]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.closest('input,textarea,select,[role=dialog]') && !box.current?.contains(e.target as Node)) return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        setH(e.shiftKey ? redo : undo);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selected && box.current?.contains(document.activeElement)) {
        e.preventDefault();
        remove(selected);
      }
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const at = (e: { clientX: number; clientY: number }) => {
    const r = box.current!.getBoundingClientRect();
    return { x: (e.clientX - r.left - view.x) / view.k, y: (e.clientY - r.top - view.y) / view.k };
  };
  const add = (type: string, p?: { x: number; y: number }) => {
    const r = box.current!.getBoundingClientRect();
    const pos = p || { x: (r.width / 2 - view.x) / view.k - W / 2, y: (r.height / 2 - view.y) / view.k - HEAD / 2 };
    const level = { ...emptyLevel(1), name: NODE_TEXT[type] };
    const config: Record<string, any> = type.includes('APPROVAL') ? { ...level, ...(type === 'PARALLEL_APPROVAL' ? { mode: 'EVERYONE' } : {}) } : type === 'BRANCH' ? { branches: [{ id: newId('branch'), name: 'Branch 1', conditions: null }] } : type === 'WAIT' ? { minutes: 60 } : type === 'END' ? { outcome: 'APPROVED' } : type === 'ESCALATION' || type === 'REASSIGN' ? { approvers: [{ type: 'WORKSPACE_ADMIN' }] } : {};
    const n: GraphNode = { id: newId(type.toLowerCase().replace('_', '-')), type, name: NODE_TEXT[type], x: Math.round(pos.x), y: Math.round(pos.y), config };
    commit({ ...g, nodes: [...g.nodes, n] });
    setSelected(n.id);
  };
  const remove = (id: string) => {
    if (g.edges.some((e) => e.id === id)) commit({ ...g, edges: g.edges.filter((e) => e.id !== id) });
    else if (g.nodes.find((n) => n.id === id)?.type !== 'START') commit({ nodes: g.nodes.filter((n) => n.id !== id), edges: g.edges.filter((e) => e.from !== id && e.to !== id) });
    setSelected(null);
  };
  const connect = (from: string, port: string, to: string) => {
    const target = byId.get(to);
    setHint('');
    if (!target || from === to || target.type === 'START') return;
    if (closesCircle(g.edges, from, to)) return setHint('Steps may not form a loop. Use "Request changes" to send work back.');
    if (g.edges.some((e) => e.from === from && e.to === to && portOf(e, byId.get(from)) === port)) return;
    commit({ ...g, edges: [...g.edges, { id: newId('edge'), from, to, port }] });
  };
  const down = (e: React.PointerEvent, kind: 'pan' | 'node', n?: GraphNode) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    box.current!.setPointerCapture(e.pointerId);
    drag.current = { kind, id: n?.id, sx: e.clientX, sy: e.clientY, ox: n ? n.x || 0 : view.x, oy: n ? n.y || 0 : view.y, moved: false };
    if (n) setSelected(n.id);
    else setSelected(null);
  };
  const moveTo = (e: React.PointerEvent) => {
    if (link) {
      const p = at(e);
      setLink({ ...link, ...p });
      return;
    }
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (d.kind === 'pan') setView((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
    else if (d.moved) setGhost({ id: d.id!, x: Math.round(d.ox + dx / view.k), y: Math.round(d.oy + dy / view.k) });
  };
  const up = (e: React.PointerEvent) => {
    if (link) {
      const p = at(e);
      const hit = g.nodes.find((n) => p.x >= (n.x || 0) - 12 && p.x <= (n.x || 0) + W && p.y >= (n.y || 0) - 6 && p.y <= (n.y || 0) + heightOf(n));
      if (hit) connect(link.from, link.port, hit.id);
      setLink(null);
    } else if (ghost) {
      commit({ ...g, nodes: g.nodes.map((n) => (n.id === ghost.id ? { ...n, x: ghost.x, y: ghost.y } : n)) });
      setGhost(null);
    }
    drag.current = null;
  };
  const zoom = (f: number) => setView((v) => ({ ...v, k: Math.min(2, Math.max(0.3, v.k * f)) }));
  const fit = () => {
    const r = box.current!.getBoundingClientRect();
    const xs = g.nodes.map((n) => n.x || 0);
    const ys = g.nodes.map((n) => n.y || 0);
    const w = Math.max(...xs) - Math.min(...xs) + W + 80;
    const t = Math.max(...ys) - Math.min(...ys) + 160;
    const k = Math.min(1.2, Math.max(0.3, Math.min(r.width / w, r.height / t)));
    setView({ k, x: -(Math.min(...xs) - 40) * k, y: -(Math.min(...ys) - 40) * k });
  };
  useEffect(() => { fit(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const node = editing ? g.nodes.find((n) => n.id === editing) : null;
  const patch = (n: GraphNode) => commit({ ...g, nodes: g.nodes.map((x) => (x.id === n.id ? n : x)) });
  const sel = selected ? g.nodes.find((n) => n.id === selected) || null : null;

  return (
    <div className="grid gap-3 lg:grid-cols-[11rem_1fr]">
      <div className="space-y-3" aria-label="Steps">
        {NODE_GROUPS.map(([title, types]) => (
          <div key={title}>
            <p className="mb-1 text-xs text-muted-foreground">{title}</p>
            <div className="flex flex-wrap gap-1 lg:flex-col">
              {types.map((t) => <button key={t} type="button" draggable onDragStart={(e) => e.dataTransfer.setData('text/node', t)} onClick={() => add(t)} className="rounded-lg border border-border bg-surface px-2 py-1.5 text-left text-xs hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{NODE_TEXT[t]}</button>)}
            </div>
          </div>
        ))}
      </div>
      <div className="min-w-0 space-y-2">
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" className={iconButton} aria-label="Undo" disabled={!h.past.length} onClick={() => setH(undo)}><Undo2 className="h-4 w-4" /></button>
          <button type="button" className={iconButton} aria-label="Redo" disabled={!h.future.length} onClick={() => setH(redo)}><Redo2 className="h-4 w-4" /></button>
          <button type="button" className={iconButton} aria-label="Zoom out" onClick={() => zoom(0.85)}><Minus className="h-4 w-4" /></button>
          <span className="w-10 text-center text-xs tabular-nums text-muted-foreground">{Math.round(view.k * 100)}%</span>
          <button type="button" className={iconButton} aria-label="Zoom in" onClick={() => zoom(1.18)}><Plus className="h-4 w-4" /></button>
          <button type="button" className={iconButton} aria-label="Fit to view" onClick={fit}><Maximize className="h-4 w-4" /></button>
          <button type="button" className={iconButton} aria-label="Arrange automatically" onClick={() => commit({ ...g, nodes: autoLayout(g.nodes, g.edges) })}><LayoutGrid className="h-4 w-4" /></button>
          {selected && <button type="button" className={iconButton} aria-label="Delete selection" onClick={() => remove(selected)}><Trash2 className="h-4 w-4" /></button>}
          {sel && <Button type="button" size="sm" variant="outline" onClick={() => setEditing(sel.id)}>Edit step</Button>}
          {sel && ports(sel).length > 0 && (
            <select className={cn(field, 'h-8 w-auto text-xs')} aria-label="Connect this step to" value="" onChange={(e) => { const [port, to] = e.target.value.split('|'); connect(sel.id, port, to); }}>
              <option value="">Connect to</option>
              {ports(sel).flatMap((p) => g.nodes.filter((n) => n.id !== sel.id && n.type !== 'START').map((n) => <option key={`${p.id}|${n.id}`} value={`${p.id}|${n.id}`}>{p.label ? `${p.label}: ` : ''}{n.name || NODE_TEXT[n.type]}</option>))}
            </select>
          )}
        </div>
        {hint && <p role="alert" className="text-sm text-rose-700 dark:text-rose-300">{hint}</p>}
        <div
          ref={box}
          role="application"
          aria-label="Workflow"
          className="relative h-[32rem] touch-none select-none overflow-hidden rounded-xl border border-border bg-background"
          style={{ backgroundImage: 'radial-gradient(var(--border) 1px, transparent 1px)', backgroundSize: `${20 * view.k}px ${20 * view.k}px`, backgroundPosition: `${view.x}px ${view.y}px` }}
          onPointerDown={(e) => down(e, 'pan')}
          onPointerMove={moveTo}
          onPointerUp={up}
          onWheel={(e) => { if (e.ctrlKey || e.metaKey) zoom(e.deltaY > 0 ? 0.92 : 1.08); else setView((v) => ({ ...v, x: v.x - e.deltaX, y: v.y - e.deltaY })); }}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => { const t = e.dataTransfer.getData('text/node'); if (NODE_TEXT[t]) { const p = at(e); add(t, { x: p.x - W / 2, y: p.y - HEAD / 2 }); } }}
        >
          <div className="absolute left-0 top-0 origin-top-left" style={{ transform: `translate(${view.x}px, ${view.y}px) scale(${view.k})` }}>
            <svg className="pointer-events-none absolute left-0 top-0 overflow-visible" width="1" height="1" aria-hidden>
              <defs><marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto"><path d="M0,0 L8,4 L0,8 z" className="fill-muted-foreground" /></marker></defs>
              {g.edges.map((e) => {
                const a = byId.get(e.from);
                const b = byId.get(e.to);
                if (!a || !b) return null;
                const d = curve(outAt(a, portOf(e, a)), inAt(b));
                return (
                  <g key={e.id} className="pointer-events-auto cursor-pointer" onPointerDown={(x) => { x.stopPropagation(); setSelected(e.id); }}>
                    <path d={d} fill="none" stroke="transparent" strokeWidth={14} />
                    <path d={d} fill="none" strokeWidth={selected === e.id ? 2.5 : 1.5} className={selected === e.id ? 'stroke-primary' : portOf(e, a) === 'rejected' || portOf(e, a) === 'no' ? 'stroke-rose-500' : 'stroke-muted-foreground'} markerEnd="url(#arrow)" />
                  </g>
                );
              })}
              {link && byId.get(link.from) && <path d={curve(outAt(byId.get(link.from)!, link.port), link)} fill="none" strokeDasharray="4 4" strokeWidth={1.5} className="stroke-primary" />}
            </svg>
            {g.nodes.map((raw) => {
              const n = byId.get(raw.id)!;
              return (
                <div
                  key={n.id}
                  tabIndex={0}
                  role="button"
                  aria-label={`${NODE_TEXT[n.type]}: ${n.name || ''}`}
                  onFocus={() => setSelected(n.id)}
                  onPointerDown={(e) => down(e, 'node', n)}
                  onDoubleClick={() => setEditing(n.id)}
                  onKeyDown={(e) => { if (e.key === 'Enter' && e.target === e.currentTarget) setEditing(n.id); const s = { ArrowLeft: [-20, 0], ArrowRight: [20, 0], ArrowUp: [0, -20], ArrowDown: [0, 20] }[e.key]; if (s) { e.preventDefault(); patch({ ...raw, x: (raw.x || 0) + s[0], y: (raw.y || 0) + s[1] }); } }}
                  className={cn('absolute cursor-grab rounded-xl border bg-surface-elevated shadow-xs outline-none focus-visible:ring-2 focus-visible:ring-ring', selected === n.id ? 'border-primary' : 'border-border', bad.has(n.id) && 'ring-2 ring-rose-500')}
                  style={{ left: n.x, top: n.y, width: W }}
                >
                  <div className="truncate px-3 py-1.5" style={{ height: HEAD }}>
                    <span className="flex items-center gap-1.5 truncate text-[11px] text-muted-foreground"><span className={cn('h-1.5 w-1.5 shrink-0 rounded-full', DOT[n.type] || 'bg-border-strong')} aria-hidden />{NODE_TEXT[n.type]}</span>
                    <span className="block truncate text-[13px] font-medium">{n.type === 'END' ? (n.config?.outcome === 'REJECTED' ? 'Rejected' : 'Approved') : n.type === 'START' ? 'Submission' : n.name || NODE_TEXT[n.type]}</span>
                  </div>
                  {ports(n).map((p) => (
                    <div key={p.id} className="relative flex items-center justify-end border-t border-border px-3 text-[11px] text-muted-foreground" style={{ height: ROW }}>
                      {p.label}
                      <span role="presentation" title="Drag to connect" onPointerDown={(e) => { e.stopPropagation(); box.current!.setPointerCapture(e.pointerId); setLink({ from: n.id, port: p.id, ...at(e) }); }} className="absolute -right-[7px] h-3.5 w-3.5 cursor-crosshair rounded-full border-2 border-primary bg-surface-elevated" />
                    </div>
                  ))}
                  {n.type !== 'START' && <span className="absolute -left-[7px] h-3 w-3 rounded-full border-2 border-muted-foreground bg-surface-elevated" style={{ top: HEAD / 2 - 6 }} aria-hidden />}
                </div>
              );
            })}
          </div>
        </div>
        <p className="text-xs text-muted-foreground">Drag a step onto the canvas, then drag from its outlet to another step. Double-click a step to edit it. Hold Ctrl or Cmd to zoom with the wheel.</p>
      </div>
      <Dialog open={Boolean(node)} onClose={() => setEditing(null)} variant="side" title={node ? NODE_TEXT[node.type] : ''} className="sm:max-w-xl">
        {node && <div className="min-h-0 flex-1 overflow-y-auto p-5"><NodeForm key={node.id} node={node} graph={g} onChange={patch} options={options} allowClient={allowClient} /></div>}
        <div className="flex shrink-0 justify-end border-t border-border px-5 py-3"><Button type="button" onClick={() => setEditing(null)}>Done</Button></div>
      </Dialog>
    </div>
  );
}

function NodeForm({ node, graph, onChange, options, allowClient }: { node: GraphNode; graph: Graph; onChange: (n: GraphNode) => void; options: RuleOptions; allowClient?: boolean }) {
  const c = node.config || {};
  const set = (n: Record<string, any>) => onChange({ ...node, config: { ...c, ...n } });
  const opts = (key: string) => options.fields.find((f) => f.key === key)?.options?.map((x) => ({ id: x.value, name: x.label })) || [];
  const name = <Label text="Name"><input className={field} value={node.name || ''} maxLength={80} onChange={(e) => onChange({ ...node, name: e.target.value })} /></Label>;
  switch (node.type) {
    case 'APPROVAL':
    case 'PARALLEL_APPROVAL':
      return <LevelForm level={{ ...(c as Level), id: node.id, name: node.name || '' }} onChange={(l) => onChange({ ...node, name: l.name, config: l as unknown as Record<string, any> })} options={options} allowClient={allowClient} />;
    case 'CONDITION':
      return <div className="space-y-4">{name}<Label text="Continue with Yes when"><ConditionBuilder value={c.conditions} onChange={(conditions) => set({ conditions })} options={options} empty="Add a condition." /></Label></div>;
    case 'BRANCH':
      return (
        <div className="space-y-4">
          {name}
          {(c.branches || []).map((b: any, i: number) => (
            <div key={b.id} className="space-y-3 rounded-xl border border-border p-3">
              <div className="flex gap-2"><input className={field} aria-label={`Branch ${i + 1} name`} value={b.name || ''} onChange={(e) => set({ branches: c.branches.map((x: any) => (x.id === b.id ? { ...x, name: e.target.value } : x)) })} /><button type="button" className={iconButton} aria-label="Remove branch" onClick={() => set({ branches: c.branches.filter((x: any) => x.id !== b.id) })}><Trash2 className="h-4 w-4" /></button></div>
              <ConditionBuilder value={b.conditions} onChange={(conditions) => set({ branches: c.branches.map((x: any) => (x.id === b.id ? { ...x, conditions } : x)) })} options={options} empty="Add a condition." />
            </div>
          ))}
          <Button type="button" size="sm" variant="outline" onClick={() => set({ branches: [...(c.branches || []), { id: newId('branch'), name: `Branch ${(c.branches?.length || 0) + 1}`, conditions: null }] })}>Add branch</Button>
        </div>
      );
    case 'WAIT':
      return <div className="space-y-4">{name}<Label text="Wait (minutes)"><input type="number" min={1} className={field} value={c.minutes || ''} onChange={(e) => set({ minutes: Number(e.target.value) || 0 })} /></Label><label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={Boolean(c.businessHours)} onChange={(e) => set({ businessHours: e.target.checked })} /> Count only business hours</label></div>;
    case 'END':
      return <Label text="Outcome"><select className={field} value={c.outcome || 'APPROVED'} onChange={(e) => set({ outcome: e.target.value })}><option value="APPROVED">Approved</option><option value="REJECTED">Rejected</option></select></Label>;
    case 'ESCALATION':
    case 'REASSIGN':
      return (
        <div className="space-y-4">
          {name}
          {node.type === 'REASSIGN' && <Label text="Approval step to reassign"><Picker label="Approval step" multiple={false} options={graph.nodes.filter((n) => n.type.includes('APPROVAL')).map((n) => ({ id: n.id, name: n.name || 'Approval' }))} value={c.targetNodeId ? [c.targetNodeId] : []} onChange={([targetNodeId]) => set({ targetNodeId })} /></Label>}
          <Label text={node.type === 'REASSIGN' ? 'New approver' : 'Who is told'}><Approvers label="Person" value={c.approvers || []} onChange={(approvers) => set({ approvers })} options={options} /></Label>
        </div>
      );
    case 'NOTIFY':
    case 'REMINDER':
      return <div className="space-y-4">{name}{node.type === 'NOTIFY' && <Label text="To"><select className={field} value={c.to || 'SUBMITTER'} onChange={(e) => set({ to: e.target.value })}><option value="SUBMITTER">The submitter</option><option value="PERFORMERS">Everybody who did the work</option><option value="CREATOR">The task creator</option><option value="APPROVERS">The current approvers</option></select></Label>}<Label text="Message"><textarea rows={3} className={area} value={c.message || ''} onChange={(e) => set({ message: e.target.value })} maxLength={500} /></Label></div>;
    case 'REQUEST_CHANGES':
      return <div className="space-y-4">{name}<Label text="Message to the employee"><textarea rows={3} className={area} value={c.message || ''} onChange={(e) => set({ message: e.target.value })} maxLength={500} /></Label></div>;
    case 'UPDATE_STATUS':
      return <div className="space-y-4">{name}<Label text="Status"><Picker label="Status" multiple={false} options={opts('status')} value={c.statusId ? [c.statusId] : []} onChange={([statusId]) => set({ statusId })} /></Label></div>;
    case 'ADD_TAG':
      return <div className="space-y-4">{name}<Label text="Tag"><Picker label="Tag" multiple={false} options={opts('tags')} value={c.labelId ? [c.labelId] : []} onChange={([labelId]) => set({ labelId })} /></Label></div>;
    case 'ADD_COMMENT':
      return <div className="space-y-4">{name}<Label text="Comment" hint="{{task_title}}, {{task_key}} and {{attempt}} are filled in"><textarea rows={4} className={area} value={c.content || ''} onChange={(e) => set({ content: e.target.value })} maxLength={2000} /></Label></div>;
    case 'UPDATE_FIELD':
      return <div className="space-y-4">{name}<Label text="Custom field"><Picker label="Custom field" multiple={false} options={options.fields.filter((f) => f.key.startsWith('cf:')).map((f) => ({ id: f.key.slice(3), name: f.label }))} value={c.customFieldId ? [c.customFieldId] : []} onChange={([customFieldId]) => set({ customFieldId })} /></Label><Label text="Value"><input className={field} value={c.value || ''} onChange={(e) => set({ value: e.target.value })} /></Label></div>;
    case 'TRIGGER_AUTOMATION':
      return <div className="space-y-4">{name}<Label text="Automation"><Picker label="Automation" multiple={false} options={options.automations} value={c.ruleId ? [c.ruleId] : []} onChange={([ruleId]) => set({ ruleId })} placeholder={options.automations.length ? 'Choose' : 'There is no active automation'} /></Label></div>;
    default:
      return <div className="space-y-4">{name}{node.type === 'COMPLETE_TASK' && <p className="text-sm text-muted-foreground">The task is completed after the final approval, wherever this step stands.</p>}</div>;
  }
}
