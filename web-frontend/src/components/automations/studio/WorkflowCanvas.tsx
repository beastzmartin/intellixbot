'use client';

/**
 * Automation Studio canvas on the Workflow Builder SDK (@workflowbuilder/sdk, Apache-2.0, DEC-272): the SDK provides
 * the palette, canvas, connections and selection; Studio provides node cards (our ports as handles), the inspector,
 * validation, pricing and runs. The engine definition stays authoritative: the SDK store mirrors it both ways.
 * Client-only (module singletons): load through `next/dynamic` with `ssr: false`.
 */
import React, { createContext, memo, useContext, useEffect, useMemo, useRef } from 'react';
import {
  WorkflowBuilder,
  defineNodeTemplate,
  getHandleId,
  getStoreEdges,
  getStoreNodes,
  setStoreEdges,
  setStoreNodes,
  useFitView,
  useSetSelection,
  useStore,
  useWorkflowBuilderActions,
  type WorkflowBuilderEdge,
  type WorkflowBuilderIsValidConnection,
  type WorkflowBuilderNode,
  type WorkflowNodeTemplateProps,
} from '@workflowbuilder/sdk';
import { Handle, Position } from '@xyflow/react';
import '@workflowbuilder/sdk/style.css';
import './workflow-builder.css';
import { Lock, Plus } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { Capability, DefinitionNode, WorkflowDefinition } from '@/lib/automations/studio';
import { PORT_LABEL, descendants, portsFor, type PlacedIssue } from '@/lib/automations/graph';
import { NODE_H, NODE_W, availabilityText, chargeabilityOf, isListable, nodeHealth, sameLayoutAndSemantics, variantOf, VARIANT_META, type RunState } from '@/lib/automations/canvas';
import { UNKNOWN_TYPE, defToWb, normalizeIds, variantForIcon, paletteFrom, studioOf, templateKeys, wbToDef } from '@/lib/automations/wb';
import { StudioNode, VariantChip } from './StudioNode';

const capId = (r: { key: string; version: number }) => `${r.key}@${r.version}`;
const SIDE_PORTS = new Set(['false', 'timeout', 'rejected', 'failed', 'fallback']);

type Ctx = {
  def: WorkflowDefinition;
  caps: Map<string, Capability>;
  issues: PlacedIssue[];
  runStates: Map<string, RunState>;
  readOnly: boolean;
  primary: string | null;
  titleOf: (n: DefinitionNode) => string;
  onPortActivate: (nodeId: string, port: string, screen: { x: number; y: number }) => void;
  onNodeKey: (e: React.KeyboardEvent, n: DefinitionNode) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
};
const StudioCtx = createContext<Ctx | null>(null);

const portX = (i: number, count: number) => (NODE_W * (i + 1)) / (count + 1);

/** Node card for every Studio step: our visual states, our exits as named handles. */
const StepTemplate = defineNodeTemplate(
  memo(function StepTemplate({ id, data, selected, label, icon }: WorkflowNodeTemplateProps) {
    const ctx = useContext(StudioCtx);
    const studio = data ? studioOf({ data }) : null;
    const node = ctx?.def.nodes.find((n) => n.id === id) ?? null;
    // Palette previews render the template without a diagram node
    if (!ctx || !studio || !node) {
      const v = studio ? variantOf(studio.capability, studio.kind) : variantForIcon(String(icon)) ?? 'flow';
      return (
        <div className="flex w-[216px] items-center gap-3 rounded-2xl border border-border bg-surface px-3 py-2.5 shadow-card">
          <VariantChip variant={v} />
          <span className="truncate text-[13px] font-medium text-foreground">{label}</span>
        </div>
      );
    }
    const c = ctx.caps.get(capId(node.capability));
    const v = variantOf(node.capability, node.kind);
    const mine = ctx.issues.filter((i) => i.nodeId === id);
    const charge = c ? chargeabilityOf(c) : null;
    const ports = portsFor(node, c);
    const used = new Set(ctx.def.edges.filter((e) => e.from === id).map((e) => e.port ?? 'next'));
    return (
      <div className="relative" style={{ width: NODE_W, height: NODE_H }}>
        {node.kind !== 'TRIGGER' && (
          <Handle type="target" id={getHandleId({ handleType: 'target' })} position={Position.Top} isConnectable={!ctx.readOnly} className="studio-handle studio-handle-target" />
        )}
        <StudioNode
          id={id}
          variant={v}
          kindLabel={node.kind === 'TRIGGER' ? 'When' : node.kind === 'CONDITION' ? 'If' : 'Do'}
          title={ctx.titleOf(node)}
          subtitle={node.kind === 'TRIGGER' ? 'Trigger' : node.kind === 'CONDITION' ? 'Condition' : VARIANT_META[v].label}
          health={nodeHealth(node, c, mine)}
          issueCount={mine.filter((i) => i.severity === 'ERROR').length}
          metered={charge?.tone === 'blocked' ? 'blocked' : c?.billing.mode === 'PER_USE' ? 'paid' : c?.billing.mode === 'SERVICE_METERED' ? 'metered' : null}
          runState={ctx.runStates.get(id) ?? null}
          selected={Boolean(selected)}
          primary={ctx.primary === id}
          readOnly={ctx.readOnly}
          join={node.runtime?.join === 'ALL'}
          onPointerDown={() => undefined}
          onKeyDown={(e) => ctx.onNodeKey(e, node)}
          onContextMenu={() => undefined}
          onDuplicate={node.kind !== 'TRIGGER' ? () => ctx.onDuplicate(id) : undefined}
          onDelete={node.kind !== 'TRIGGER' ? () => ctx.onDelete(id) : undefined}
        />
        {ports.map((port, i) => (
          <React.Fragment key={port}>
            <Handle
              type="source"
              id={port}
              position={Position.Bottom}
              isConnectable={!ctx.readOnly}
              style={{ left: portX(i, ports.length) }}
              className={cn('studio-handle', SIDE_PORTS.has(port) ? 'studio-handle-side' : 'studio-handle-main')}
            />
            {port !== 'next' && (
              <span className="pointer-events-none absolute -bottom-6 -translate-x-1/2 rounded-md border border-border bg-surface px-1.5 font-mono text-[10px] leading-4 text-muted-foreground" style={{ left: portX(i, ports.length) }}>
                {PORT_LABEL[port] ?? port}
              </span>
            )}
            {!ctx.readOnly && !used.has(port) && (
              <button
                type="button"
                aria-label={`Add a step after "${ctx.titleOf(node)}"${port !== 'next' ? ` (${PORT_LABEL[port] ?? port})` : ''}`}
                title="Add a step, or drag the dot to connect"
                onClick={(e) => {
                  e.stopPropagation();
                  ctx.onPortActivate(id, port, { x: e.clientX, y: e.clientY });
                }}
                className="nodrag nopan absolute flex h-6 w-6 -translate-x-1/2 items-center justify-center rounded-full border border-dashed border-border-strong bg-surface text-muted-foreground opacity-70 shadow-card transition-[opacity,color,border-color] duration-150 hover:border-primary hover:text-primary hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                style={{ left: portX(i, ports.length), top: NODE_H + (port !== 'next' ? 30 : 14) }}
              >
                <Plus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
              </button>
            )}
          </React.Fragment>
        ))}
      </div>
    );
  }),
);

export interface WorkflowCanvasHandle {
  select: (nodeIds: string[], edgeIds?: string[]) => void;
  fit: () => void;
}

export interface WorkflowCanvasProps {
  def: WorkflowDefinition;
  caps: Map<string, Capability>;
  issues: PlacedIssue[];
  runStates: Map<string, RunState>;
  readOnly: boolean;
  timezone?: string;
  titleOf: (n: DefinitionNode) => string;
  /** The canvas changed the graph (drag, connect, drop, delete). */
  onChange: (next: WorkflowDefinition) => void;
  onSelection: (nodeIds: string[], edgeIds: string[]) => void;
  onPortActivate: (nodeId: string, port: string, screen: { x: number; y: number }) => void;
  onNodeKey: (e: React.KeyboardEvent, n: DefinitionNode) => void;
  onDuplicate: (id: string) => void;
  onDelete: (id: string) => void;
  onSaveRequest: () => Promise<boolean>;
  apiRef: React.MutableRefObject<WorkflowCanvasHandle | null>;
  primary: string | null;
  overlay?: React.ReactNode;
}

export default function WorkflowCanvas(p: WorkflowCanvasProps) {
  const capList = useMemo(() => Array.from(p.caps.values()), [p.caps]);
  const nodeTypes = useMemo(() => paletteFrom(capList, p.timezone), [capList, p.timezone]);
  const nodeTemplates = useMemo(() => Object.fromEntries(templateKeys(capList).map((k) => [k, StepTemplate])), [capList]);
  const initial = useMemo(() => defToWb(p.def, p.caps), [p.caps]); // eslint-disable-line react-hooks/exhaustive-deps
  const defRef = useRef(p.def);
  defRef.current = p.def;
  const saveRef = useRef(p.onSaveRequest);
  saveRef.current = p.onSaveRequest;

  // Stable references, as the SDK requires
  const isValidConnection = useMemo<WorkflowBuilderIsValidConnection>(
    () => ({ connection, targetNode }) => {
      if (!connection.source || !connection.target || connection.source === connection.target) return false;
      if (studioOf(targetNode)?.kind === 'TRIGGER') return false;
      return !descendants(defRef.current, connection.target).has(connection.source);
    },
    [],
  );
  const integration = useMemo(
    () => ({ strategy: 'props' as const, onDataSave: async () => ((await saveRef.current()) ? ('success' as const) : ('error' as const)) }),
    [],
  );
  const reactFlowProps = useMemo(() => ({ minZoom: 0.3, maxZoom: 2, snapToGrid: true, snapGrid: [16, 16] as [number, number], zoomOnDoubleClick: false }), []);

  const ctx: Ctx = { def: p.def, caps: p.caps, issues: p.issues, runStates: p.runStates, readOnly: p.readOnly, primary: p.primary, titleOf: p.titleOf, onPortActivate: p.onPortActivate, onNodeKey: p.onNodeKey, onDuplicate: p.onDuplicate, onDelete: p.onDelete };
  const locked = capList.filter((c) => isListable(c) && c.availability.state !== 'AVAILABLE');

  return (
    <StudioCtx.Provider value={ctx}>
      <div className="studio-wb flex h-full min-h-0 w-full">
        <WorkflowBuilder.Root
          nodeTypes={nodeTypes}
          nodeTemplates={nodeTemplates}
          integration={integration}
          initialNodes={initial.nodes}
          initialEdges={initial.edges}
          layoutDirection="DOWN"
          isValidConnection={isValidConnection}
          reactFlowProps={reactFlowProps}
        >
          <Bridge {...p} />
          <div className="flex h-full min-h-0 w-full">
            <aside aria-label="Steps you can add" className="studio-wb-palette hidden w-[280px] shrink-0 flex-col border-r border-border bg-surface md:flex">
              <div className="min-h-0 flex-1 overflow-y-auto">
                <WorkflowBuilder.Palette />
              </div>
              {locked.length > 0 && (
                <details className="border-t border-border px-3 py-2">
                  <summary className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground hover:text-foreground">
                    <Lock className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
                    {locked.length} locked step{locked.length === 1 ? '' : 's'}
                  </summary>
                  <ul className="mt-2 max-h-48 space-y-1.5 overflow-y-auto">
                    {locked.map((c) => (
                      <li key={c.id} className="text-[11px] leading-4">
                        <span className="block text-foreground">{c.title}</span>
                        <span className="block text-muted-foreground">{c.availability.reasons.map(availabilityText).join(' · ')}</span>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </aside>
            <main className="relative min-w-0 flex-1">
              <WorkflowBuilder.Canvas />
              {p.overlay}
            </main>
          </div>
        </WorkflowBuilder.Root>
      </div>
    </StudioCtx.Provider>
  );
}

/** Keeps the SDK store and the Studio definition in step, plus theme, read-only and selection. */
function Bridge(p: WorkflowCanvasProps) {
  const nodes = useStore((s) => s.nodes);
  const edges = useStore((s) => s.edges);
  const selectedNodes = useStore((s) => s.selectedNodesIds);
  const selectedEdges = useStore((s) => s.selectedEdgesIds);
  const actions = useWorkflowBuilderActions();
  const setSelection = useSetSelection();
  const fit = useFitView();
  const pushing = useRef(false);
  // The store starts empty; nothing flows from canvas to definition until the store holds this definition
  const seeded = useRef(false);

  p.apiRef.current = { select: (nodeIds, edgeIds = []) => setSelection({ nodeIds, edgeIds }), fit };

  // Canvas → definition
  useEffect(() => {
    if (pushing.current) {
      pushing.current = false;
      return;
    }
    if (!seeded.current) {
      const ids = new Set((nodes as WorkflowBuilderNode[]).map((n) => n.id));
      if (p.def.nodes.length && !p.def.nodes.every((n) => ids.has(n.id))) return;
      seeded.current = true;
    }
    // New steps from the SDK get engine-valid ids first; the store update re-runs this effect
    const renamed = normalizeIds(nodes as WorkflowBuilderNode[], edges as WorkflowBuilderEdge[]);
    if (renamed) {
      setStoreNodes(renamed.nodes);
      setStoreEdges(renamed.edges);
      return;
    }
    const next = wbToDef(nodes as WorkflowBuilderNode[], edges as WorkflowBuilderEdge[], p.def, p.caps);
    // Never let the canvas drop the trigger or empty a workflow: the trigger is not deletable, so this is a sync glitch
    if (p.def.nodes.some((n) => n.kind === 'TRIGGER') && !next.nodes.some((n) => n.kind === 'TRIGGER')) return;
    if (!sameLayoutAndSemantics(next, p.def)) p.onChange(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nodes, edges]);

  // Seed the store with the definition once it is mounted (initial props may be applied late or not at all)
  useEffect(() => {
    if (seeded.current) return;
    const t = setTimeout(() => {
      if (seeded.current) return;
      const expected = defToWb(p.def, p.caps);
      pushing.current = true;
      setStoreNodes(expected.nodes);
      setStoreEdges(expected.edges);
      seeded.current = true;
      setTimeout(fit, 50);
    }, 0);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Definition → canvas (inspector edits, undo, picker inserts, paste)
  useEffect(() => {
    if (!seeded.current) return;
    const current = wbToDef(getStoreNodes(), getStoreEdges(), p.def, p.caps);
    const expected = defToWb(p.def, p.caps);
    const labelsOff = getStoreEdges().some((e) => {
      const want = expected.edges.find((x) => x.id === e.id);
      return want && (want.data?.label ?? '') !== (e.data?.label ?? '');
    });
    if (sameLayoutAndSemantics(current, p.def) && !labelsOff) return;
    const keep = new Map(getStoreNodes().map((n) => [n.id, n]));
    pushing.current = true;
    setStoreNodes(expected.nodes.map((n) => ({ ...n, selected: keep.get(n.id)?.selected, measured: keep.get(n.id)?.measured })));
    setStoreEdges(expected.edges);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p.def]);

  useEffect(() => {
    p.onSelection(selectedNodes, selectedEdges);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedNodes, selectedEdges]);

  useEffect(() => actions.setReadOnly(p.readOnly), [actions, p.readOnly]);

  // The palette is our step library: keep it open
  useEffect(() => {
    useStore.getState().toggleSidebar(true);
  }, []);

  // Follow the app theme (class or data-theme on <html>)
  useEffect(() => {
    const el = document.documentElement;
    const apply = () => actions.setTheme(el.classList.contains('dark') || el.dataset.theme === 'dark' ? 'dark' : 'light');
    apply();
    const mo = new MutationObserver(apply);
    mo.observe(el, { attributes: true, attributeFilter: ['class', 'data-theme'] });
    return () => mo.disconnect();
  }, [actions]);

  return null;
}

export { UNKNOWN_TYPE };
