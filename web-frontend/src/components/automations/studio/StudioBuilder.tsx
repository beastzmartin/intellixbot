'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ChevronRight,
  CircleDashed,
  Cloud,
  CloudOff,
  Copy,
  FlaskConical,
  Grid3x3,
  History as HistoryIcon,
  Keyboard,
  LayoutTemplate,
  Library,
  Magnet,
  Maximize2,
  Minus,
  MoreHorizontal,
  Network,
  Pause,
  Play,
  Plus,
  Redo2,
  SlidersHorizontal,
  Trash2,
  Undo2,
  X,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { ApiError } from '@/lib/api/errors';
import { automationStudioApi, type AdapterMatrix, type CatalogItem, type Estimate, type Issue, type PublishCheck, type RuleDefinitionView } from '@/lib/api/automation-studio.api';
import { MANUAL_KEY, type Capability, type DefinitionNode, type JsonValue, type WorkflowDefinition } from '@/lib/automations/studio';
import {
  NODE_H,
  NODE_W,
  PORT_LABEL,
  addNode,
  autoLayout,
  connect,
  defaultConfig,
  disconnect,
  emptyAdvancedDefinition,
  emptyHistory,
  fitViewport,
  moveNode,
  parseRecovery,
  placeIssues,
  portsFor,
  record,
  recoveryKey,
  redo as redoHistory,
  sameDefinition,
  undo as undoHistory,
  updateNode,
  zoomAt,
  type History,
  type PlacedIssue,
  type Recovery,
  type Viewport,
} from '@/lib/automations/graph';
import {
  canAutosave,
  copySelection,
  duplicateNodes,
  libraryStorageKey,
  moveNodesFrom,
  parseClipboard,
  parseIdList,
  pasteClipboard,
  pushRecent,
  removeNodes,
  semanticKey,
  spliceIntoEdge,
  toggleFavourite,
  type Clipboard,
  type RunState,
  type SaveState,
} from '@/lib/automations/canvas';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';
import type { Pickers } from '../AutomationBuilder';
import { StudioCanvas, type CanvasSelection, type MenuTarget } from './StudioCanvas';
import { NodeLibrary } from './NodeLibrary';
import { NodePicker, type PickerContext } from './NodePicker';
import { EdgeInspector, NodeInspector, WorkflowSettings, type Change } from './Inspector';
import { CostBox, VersionsPanel } from './Panels';
import { ExecutionConsole, type ConsoleTab } from './ExecutionConsole';
import { SimpleFlow } from './SimpleFlow';
import { PublishReview } from './PublishReview';
import { runStateText } from './StudioNode';

const capId = (r: { key: string; version: number }) => `${r.key}@${r.version}`;
const humanize = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
const NO_SELECTION: CanvasSelection = { nodes: [], edge: null };
const AUTOSAVE_MS = 1800;

type Mode = 'simple' | 'canvas';
type Banner = { tone: 'error' | 'info' | 'success' | 'conflict'; text: string; link?: { href: string; label: string } } | null;

const ICON_BTN = 'inline-flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-40';

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="inline-flex h-5 min-w-5 items-center justify-center rounded border border-border bg-surface px-1 font-mono text-[10px] text-muted-foreground">{children}</kbd>;
}

const SHORTCUTS: Array<[string, string]> = [
  ['/', 'Add a step (after the selected one)'],
  ['Enter', 'Open the focused step in the inspector'],
  ['Arrows', 'Move the focused step (Shift: larger steps)'],
  ['C', 'Connect the focused step'],
  ['Ctrl/⌘ C · V · D', 'Copy · paste · duplicate'],
  ['Ctrl/⌘ A', 'Select every step'],
  ['Delete', 'Delete the selection'],
  ['Ctrl/⌘ Z · Shift Z', 'Undo · redo'],
  ['Ctrl/⌘ S', 'Save the draft now'],
  ['F · L · G', 'Fit · arrange · grid'],
  ['+ · −', 'Zoom'],
  ['Shift + drag', 'Select with a box'],
  ['Alt + drag', 'Move without snapping'],
  ['?', 'This list'],
];

/**
 * Full-screen Automation Studio editor. One definition, two views (simple and canvas); the server validates, prices,
 * publishes and runs it. Layout (positions, names, viewport) is saved with the draft but never changes what runs.
 */
export function StudioBuilder({ ruleId, initialMode, legacyFallback }: { ruleId: string | null; initialMode: Mode; legacyFallback?: React.ReactNode }) {
  const router = useRouter();
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const canManage = hasPermission('automation.manage');

  const [mode, setModeState] = useState<Mode>(initialMode);
  const [caps, setCaps] = useState<Map<string, Capability>>(new Map());
  const [pickers, setPickers] = useState<Pickers>({ task_status: [], user: [], department: [], project: [], task_list: [], report: [] });
  const [callable, setCallable] = useState<CatalogItem[]>([]);
  const [view, setView] = useState<RuleDefinitionView | null>(null);
  const [name, setName] = useState('');
  const [def, setDef] = useState<WorkflowDefinition | null>(null);
  const [dirty, setDirty] = useState(false);
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [history, setHistory] = useState<History>(emptyHistory());
  const [selection, setSelection] = useState<CanvasSelection>(NO_SELECTION);
  const [viewport, setViewport] = useState<Viewport>({ x: 40, y: 40, zoom: 1 });
  const [issues, setIssues] = useState<PlacedIssue[]>([]);
  const [banner, setBanner] = useState<Banner>(null);
  const [loading, setLoading] = useState(true);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [estimateError, setEstimateError] = useState<string | null>(null);
  const [matrix, setMatrix] = useState<AdapterMatrix | null>(null);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [announce, setAnnounce] = useState('');
  const [picker, setPicker] = useState<{ context: PickerContext; at: { x: number; y: number } | null } | null>(null);
  const [menu, setMenu] = useState<{ target: MenuTarget; at: { x: number; y: number } } | null>(null);
  const [runStates, setRunStates] = useState<Map<string, RunState>>(new Map());
  const [runLabel, setRunLabel] = useState<string | null>(null);
  const [showGrid, setShowGrid] = useState(true);
  const [snapOn, setSnapOn] = useState(true);
  const [favourites, setFavourites] = useState<string[]>([]);
  const [recents, setRecents] = useState<string[]>([]);
  const [libraryCollapsed, setLibraryCollapsed] = useState(false);
  const [libraryWidth, setLibraryWidth] = useState(272);
  const [rightTab, setRightTab] = useState<'inspect' | 'cost'>('inspect');
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [consoleTab, setConsoleTab] = useState<ConsoleTab>('problems');
  const [consoleHeight, setConsoleHeight] = useState(280);
  const [smallPanel, setSmallPanel] = useState<'library' | 'inspector' | null>(null);
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const [review, setReview] = useState<{ checking: boolean; check: PublishCheck | null; placed: PlacedIssue[]; error: string | null; publishing: boolean; publishError: { text: string; link?: { href: string; label: string } } | null } | null>(null);
  const [statusBusy, setStatusBusy] = useState(false);

  const canvasRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const loadedFor = useRef<string | null>(null);
  const lastKeyMove = useRef<{ id: string; t: number } | null>(null);
  const editSeq = useRef(0);
  const revisionRef = useRef(0);
  const clip = useRef<Clipboard | null>(null);
  const dragging = useRef(false);

  const readOnly = !canManage || view?.engine === 'LEGACY';
  // Phones get a fitted preview of the graph (editing happens in simple mode); tablets and up edit the canvas
  const [isPhone, setIsPhone] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia('(max-width: 639px)');
    const set = () => setIsPhone(mq.matches);
    set();
    mq.addEventListener('change', set);
    return () => mq.removeEventListener('change', set);
  }, []);
  const capList = useMemo(() => Array.from(caps.values()), [caps]);

  // ----- load
  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    setBanner(null);
    try {
      const [contract, statuses, members, departments, projects, catalog, d] = await Promise.all([
        automationStudioApi.capabilities(activeWorkspaceId),
        automationStudioApi.statuses(activeWorkspaceId).catch(() => []),
        automationStudioApi.members(activeWorkspaceId).catch(() => []),
        automationStudioApi.departments(activeWorkspaceId).catch(() => []),
        automationStudioApi.projects(activeWorkspaceId).catch(() => []),
        automationStudioApi.catalog(activeWorkspaceId, { pageSize: 100 }).catch(() => null),
        ruleId ? automationStudioApi.definition(ruleId) : Promise.resolve(null),
      ]);
      const capMap = new Map(contract.capabilities.map((c) => [c.id, c]));
      setCaps(capMap);
      const [taskLists, reports] = await Promise.all([automationStudioApi.taskLists(projects).catch(() => []), automationStudioApi.reports(activeWorkspaceId).catch(() => [])]);
      setPickers({ task_status: statuses, user: members, department: departments, project: projects, task_list: taskLists, report: reports });
      setCallable((catalog?.items || []).filter((i) => i.engine === 'STUDIO_V1' && i.activeVersion > 0 && i.trigger?.key === MANUAL_KEY && i.id !== ruleId));
      automationStudioApi.adapterMatrix(activeWorkspaceId).then(setMatrix).catch(() => setMatrix(null));
      if (d && d.workspaceId !== activeWorkspaceId) {
        setBanner({ tone: 'info', text: 'This automation belongs to another workspace. Switch back to it to edit.', link: { href: '/automations', label: 'Back to automations' } });
        setDef(null);
        return;
      }
      const source =
        d?.draft?.definition ??
        d?.published?.definition ??
        emptyAdvancedDefinition(capMap.get('automations.trigger.manual@1') ?? Array.from(capMap.values()).find((c) => c.kind === 'TRIGGER'), activeWorkspace?.timezone || undefined);
      const unplaced = source.nodes.every((n) => n.x === undefined && n.y === undefined) || (source.nodes.length > 1 && source.nodes.every((n) => (n.x ?? 0) === 0 && (n.y ?? 0) === 0));
      const placed = unplaced ? autoLayout(source) : source;
      setView(d);
      setName(d?.name ?? '');
      revisionRef.current = d?.draft?.revision ?? 0;
      setDef(placed);
      setHistory(emptyHistory());
      setSelection(NO_SELECTION);
      setIssues(placeIssues(placed, (d?.draft?.issues || []) as Issue[]));
      setRunStates(new Map());
      setRunLabel(null);
      setDirty(false);
      setSaveState(d ? 'saved' : 'idle');
      setSavedAt(d?.draft?.updatedAt ? new Date(d.draft.updatedAt) : null);
      const vp = isObj(source.presentation?.viewport) ? (source.presentation?.viewport as unknown as Viewport) : null;
      const el = canvasRef.current;
      setViewport(vp && typeof vp.zoom === 'number' && window.innerWidth >= 1024 ? vp : fitViewport(placed, el?.clientWidth || window.innerWidth, el?.clientHeight || window.innerHeight - 120, window.innerWidth < 640 ? 64 : 96));
      loadedFor.current = activeWorkspaceId;
      try {
        const r = parseRecovery(window.localStorage.getItem(recoveryKey(ruleId, activeWorkspaceId)));
        setRecovery(r && !sameDefinition(r.definition, source) ? r : null);
        setFavourites(parseIdList(window.localStorage.getItem(libraryStorageKey(activeWorkspaceId, 'favourite'))));
        setRecents(parseIdList(window.localStorage.getItem(libraryStorageKey(activeWorkspaceId, 'recent'))));
      } catch {
        setRecovery(null);
      }
    } catch (err) {
      setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'The automation could not be loaded' });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, activeWorkspace?.timezone, ruleId]);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (loadedFor.current && activeWorkspaceId && loadedFor.current !== activeWorkspaceId) router.push('/automations');
  }, [activeWorkspaceId, router]);

  // Local recovery copy (crash / closed tab) and the leave guard
  useEffect(() => {
    if (!dirty || !def || !activeWorkspaceId) return;
    const t = setTimeout(() => {
      try {
        const copy: Recovery = { ruleId, baseRevision: revisionRef.current, savedAt: new Date().toISOString(), name, definition: def };
        window.localStorage.setItem(recoveryKey(ruleId, activeWorkspaceId), JSON.stringify(copy));
      } catch {
        /* storage unavailable */
      }
    }, 600);
    return () => clearTimeout(t);
  }, [dirty, def, name, ruleId, activeWorkspaceId]);
  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);
  const clearRecovery = useCallback(() => {
    try {
      if (activeWorkspaceId) window.localStorage.removeItem(recoveryKey(ruleId, activeWorkspaceId));
    } catch {
      /* ignore */
    }
    setRecovery(null);
  }, [activeWorkspaceId, ruleId]);

  // Estimate (preview only; approves no spending)
  useEffect(() => {
    if (!activeWorkspaceId || !def || !def.nodes.some((n) => n.kind === 'ACTION')) {
      setEstimate(null);
      return;
    }
    const t = setTimeout(() => {
      automationStudioApi
        .estimate(activeWorkspaceId, def)
        .then((e) => {
          setEstimate(e);
          setEstimateError(null);
        })
        .catch((err) => setEstimateError(err instanceof Error ? err.message : 'Estimate unavailable'));
    }, 600);
    return () => clearTimeout(t);
  }, [activeWorkspaceId, def]);

  // ----- editing with undo
  const change: Change = useCallback(
    (fn, message, coalesceKey) => {
      if (readOnly) return;
      setDef((current) => {
        if (!current) return current;
        const next = fn(current);
        if (next === current) return current;
        const now = Date.now();
        const merge = coalesceKey && lastKeyMove.current?.id === coalesceKey && now - lastKeyMove.current.t < 1200;
        if (!merge) setHistory((h) => record(h, current));
        lastKeyMove.current = coalesceKey ? { id: coalesceKey, t: now } : null;
        return next;
      });
      editSeq.current++;
      setDirty(true);
      setSaveState((s) => (s === 'conflict' ? s : 'dirty'));
      if (message) setAnnounce(message);
    },
    [readOnly],
  );
  const markEdited = () => {
    editSeq.current++;
    setDirty(true);
    setSaveState((s) => (s === 'conflict' ? s : 'dirty'));
  };
  const undo = useCallback(() => {
    if (!def) return;
    const r = undoHistory(history, def);
    if (!r) return;
    setHistory(r.h);
    setDef(r.def);
    markEdited();
    setAnnounce('Undone');
  }, [def, history]);
  const redo = useCallback(() => {
    if (!def) return;
    const r = redoHistory(history, def);
    if (!r) return;
    setHistory(r.h);
    setDef(r.def);
    markEdited();
    setAnnounce('Redone');
  }, [def, history]);

  const titleOf = useCallback((n: DefinitionNode) => n.name || caps.get(capId(n.capability))?.title || n.capability.key, [caps]);
  const nodeById = (id: string) => def?.nodes.find((n) => n.id === id);

  const centerWorld = () => {
    const el = canvasRef.current;
    return { x: ((el?.clientWidth || 800) / 2 - viewport.x) / viewport.zoom - NODE_W / 2, y: ((el?.clientHeight || 500) / 2 - viewport.y) / viewport.zoom - NODE_H / 2 };
  };
  const firstFreePort = (d: WorkflowDefinition, nodeId: string) => {
    const n = d.nodes.find((x) => x.id === nodeId);
    if (!n) return null;
    const ports = portsFor(n, caps.get(capId(n.capability)));
    const free = ports.find((p) => !d.edges.some((e) => e.from === nodeId && (e.port ?? 'next') === p)) ?? ports[0];
    return { nodeId, port: free };
  };
  const selectNode = (id: string, openPanel = true) => {
    setSelection({ nodes: [id], edge: null });
    setRightTab('inspect');
    if (openPanel) setSmallPanel((p) => (p === 'library' ? null : p));
    if (openPanel && typeof window !== 'undefined' && window.innerWidth < 1024) setSmallPanel('inspector');
  };

  const rememberRecent = (id: string) => {
    setRecents((r) => {
      const next = pushRecent(r, id);
      try {
        if (activeWorkspaceId) window.localStorage.setItem(libraryStorageKey(activeWorkspaceId, 'recent'), JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };
  const flipFavourite = (id: string) => {
    setFavourites((f) => {
      const next = toggleFavourite(f, id);
      try {
        if (activeWorkspaceId) window.localStorage.setItem(libraryStorageKey(activeWorkspaceId, 'favourite'), JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  /** Adds a capability in the given context and opens it in the inspector. */
  const insert = (c: Capability, context: PickerContext) => {
    if (!def || readOnly || c.availability.state !== 'AVAILABLE') return;
    rememberRecent(c.id);
    setPicker(null);
    const tz = activeWorkspace?.timezone || undefined;
    if (c.kind === 'TRIGGER') {
      const t = def.nodes.find((n) => n.kind === 'TRIGGER');
      if (t) {
        change((d) => updateNode(d, t.id, { capability: { key: c.key, version: c.version }, config: defaultConfig(c, tz) }), `Trigger changed to ${c.title}`);
        selectNode(t.id);
        return;
      }
    }
    let next: WorkflowDefinition;
    let created: string;
    if (context.mode === 'edge') {
      const r = addNode(def, c, { at: { x: 0, y: 0 }, timezone: tz });
      const sp = spliceIntoEdge(r.def, context.edgeId, r.id);
      if ('error' in sp) {
        setBanner({ tone: 'info', text: sp.error });
        return;
      }
      next = sp.def;
      created = r.id;
    } else {
      const anchor = context.mode === 'after' ? { nodeId: context.nodeId, port: context.port } : context.mode === 'free' && selection.nodes.length === 1 ? firstFreePort(def, selection.nodes[0]) : null;
      const r = addNode(def, c, anchor ? { after: anchor, timezone: tz } : { at: context.mode === 'at' ? context.world : centerWorld(), timezone: tz });
      next = mode === 'simple' ? autoLayout(r.def) : r.def;
      created = r.id;
    }
    change(() => next, `Added ${c.title}${context.mode === 'after' ? ` after ${PORT_LABEL[context.port] ?? context.port}` : ''}`);
    selectNode(created);
    setTimeout(() => document.getElementById(`adv-node-${created}`)?.focus(), 0);
  };

  const openPicker = (context: PickerContext, at: { x: number; y: number } | null) => {
    if (readOnly) return;
    setMenu(null);
    setPicker({ context, at });
  };
  const pickFromLibrary = (c: Capability) => {
    insert(c, { mode: 'free', label: '' });
    setSmallPanel(null);
  };

  const doConnect = (from: string, port: string, to: string) => {
    if (!def) return;
    const r = connect(def, from, port, to);
    if ('error' in r) {
      setAnnounce(r.error);
      setBanner({ tone: 'info', text: r.error });
      return;
    }
    change(() => r.def, `Connected ${PORT_LABEL[port] ?? port} to ${titleOf(nodeById(to) as DefinitionNode)}`);
  };

  const deleteSelection = (ids?: string[]) => {
    if (!def) return;
    if (!ids && selection.edge) {
      change((d) => disconnect(d, selection.edge as string), 'Connection removed');
      setSelection(NO_SELECTION);
      return;
    }
    const list = (ids ?? selection.nodes).filter((id) => nodeById(id)?.kind !== 'TRIGGER');
    if (!list.length) return;
    change((d) => removeNodes(d, list), `Deleted ${list.length} step${list.length === 1 ? '' : 's'}. Undo with Ctrl+Z.`);
    setSelection(NO_SELECTION);
  };
  const duplicate = (ids?: string[]) => {
    if (!def) return;
    const r = duplicateNodes(def, ids ?? selection.nodes);
    if (!r.ids.length) return;
    change(() => r.def, 'Duplicated');
    setSelection({ nodes: r.ids, edge: null });
  };
  const copy = () => {
    if (!def) return;
    const c = copySelection(def, selection.nodes);
    if (!c) return;
    clip.current = c;
    navigator.clipboard?.writeText(JSON.stringify(c)).catch(() => undefined);
    setAnnounce(`Copied ${c.nodes.length} step${c.nodes.length === 1 ? '' : 's'}`);
  };
  const paste = async () => {
    let c: Clipboard | null = null;
    try {
      c = parseClipboard(await navigator.clipboard?.readText());
    } catch {
      c = null;
    }
    c = c ?? clip.current;
    if (!c || !def) return;
    const r = pasteClipboard(def, c);
    change(() => r.def, `Pasted ${c.nodes.length} step${c.nodes.length === 1 ? '' : 's'}`);
    setSelection({ nodes: r.ids, edge: null });
  };

  const fit = useCallback(() => {
    if (!def) return;
    const el = canvasRef.current;
    setViewport(fitViewport(def, el?.clientWidth || 900, el?.clientHeight || 560, 96));
  }, [def]);
  // Refit when the canvas changes size a lot (rotation, panels opening, window resize)
  const lastWidth = useRef(0);
  useEffect(() => {
    const el = canvasRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      if (lastWidth.current && Math.abs(w - lastWidth.current) > 120) fit();
      lastWidth.current = w;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fit, mode, loading]);
  const zoomBy = (factor: number) => {
    const el = canvasRef.current;
    setViewport((v) => zoomAt(v, factor, (el?.clientWidth || 800) / 2, (el?.clientHeight || 500) / 2));
  };
  const layout = () => {
    change((d) => autoLayout(d), 'Arranged. Only positions changed.');
    setTimeout(fit, 0);
  };

  const setMode = (m: Mode) => {
    setModeState(m);
    setSelection(NO_SELECTION);
    if (ruleId) window.history.replaceState(window.history.state, '', m === 'canvas' ? `/automations/${ruleId}/advanced` : `/automations/${ruleId}`);
    if (m === 'canvas') setTimeout(fit, 0);
  };

  // ----- save, check, publish
  const issuesOf = (err: unknown): Issue[] => {
    if (!(err instanceof ApiError)) return [];
    const e = err.errors as { fieldIssues?: Issue[] } | undefined;
    return Array.isArray(e?.fieldIssues) ? e.fieldIssues : [];
  };
  const withViewport = (d: WorkflowDefinition): WorkflowDefinition => ({ ...d, presentation: { ...(d.presentation || {}), builder: (d.presentation?.builder as JsonValue) ?? 'WEB', viewport: { x: viewport.x, y: viewport.y, zoom: viewport.zoom } } });

  const save = async (kind: 'manual' | 'auto'): Promise<{ id: string; revision: number } | null> => {
    if (!activeWorkspaceId || !def) return null;
    if (!name.trim()) {
      if (kind === 'manual') {
        setBanner({ tone: 'error', text: 'Name the automation to save it' });
        document.getElementById('adv-name')?.focus();
      }
      return null;
    }
    const seq = editSeq.current;
    const snapshot = def;
    setSaveState('saving');
    setSaveError(null);
    try {
      if (!ruleId) {
        const created = await automationStudioApi.create(activeWorkspaceId, { name: name.trim(), definition: withViewport(snapshot) });
        setDirty(false);
        clearRecovery();
        router.replace(mode === 'canvas' ? `/automations/${created.ruleId}/advanced` : `/automations/${created.ruleId}`);
        return { id: created.ruleId, revision: created.draft?.revision ?? 1 };
      }
      const r = await automationStudioApi.saveDraft(ruleId, withViewport(snapshot), revisionRef.current, { name: name.trim() });
      revisionRef.current = r.draft?.revision ?? revisionRef.current + 1;
      setIssues(placeIssues(snapshot, r.issues || []));
      setSavedAt(new Date());
      if (editSeq.current === seq) {
        setDirty(false);
        setSaveState('saved');
        clearRecovery();
      } else setSaveState('dirty');
      return { id: ruleId, revision: revisionRef.current };
    } catch (err) {
      if (err instanceof ApiError && err.code === 'AUTOMATION_DRAFT_CONFLICT') {
        setSaveState('conflict');
        setBanner({ tone: 'conflict', text: 'Someone else saved this automation after you opened it. Autosave is paused; your changes are still here.' });
      } else {
        setSaveState('error');
        const msg = err instanceof Error ? err.message : 'The draft was not saved';
        setSaveError(msg);
        const placed = placeIssues(snapshot, issuesOf(err));
        if (placed.length) setIssues(placed);
        if (kind === 'manual') setBanner({ tone: 'error', text: msg });
      }
      return null;
    }
  };

  // Autosave: a named, saved draft writes itself shortly after the last change
  useEffect(() => {
    if (!canAutosave({ ruleId, name, dirty, state: saveState, readOnly }) || dragging.current) return;
    const t = setTimeout(() => void save('auto'), AUTOSAVE_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [def, name, dirty, saveState, ruleId, readOnly]);

  const onCheck = async () => {
    if (!def || !activeWorkspaceId) return;
    try {
      const r = ruleId ? await automationStudioApi.publishCheck(ruleId, def) : await automationStudioApi.validate(activeWorkspaceId, def, 'PUBLISH');
      setIssues(placeIssues(def, r.issues));
      setConsoleTab('problems');
      setConsoleOpen(true);
      const errors = r.issues.filter((i) => i.severity !== 'WARNING').length;
      setAnnounce(r.valid ? 'Ready to publish' : `${errors} problems to fix`);
      if (r.valid) setBanner({ tone: 'success', text: `Ready to publish${r.issues.length ? `, with ${r.issues.length} note${r.issues.length === 1 ? '' : 's'}` : ''}` });
    } catch (err) {
      setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'The check failed' });
    }
  };

  const openReview = async () => {
    if (!def) return;
    setReview({ checking: true, check: null, placed: [], error: null, publishing: false, publishError: null });
    const saved = dirty || !ruleId || revisionRef.current === 0 ? await save('manual') : { id: ruleId, revision: revisionRef.current };
    if (!saved) {
      setReview((r) => r && { ...r, checking: false, error: saveState === 'conflict' ? 'Resolve the save conflict first.' : 'Save the draft before publishing.' });
      return;
    }
    if (!ruleId) return; // navigating to the new automation; publish from there
    try {
      const check = await automationStudioApi.publishCheck(saved.id);
      const placed = placeIssues(def, check.issues);
      setIssues(placed);
      setReview((r) => r && { ...r, checking: false, check, placed });
    } catch (err) {
      setReview((r) => r && { ...r, checking: false, error: err instanceof Error ? err.message : 'The publish check failed' });
    }
  };

  const publish = async () => {
    if (!ruleId || !def) return;
    setReview((r) => r && { ...r, publishing: true, publishError: null });
    try {
      if (dirty) {
        const s = await save('manual');
        if (!s) throw new Error('The draft could not be saved.');
      }
      const r = await automationStudioApi.publish(ruleId, revisionRef.current);
      setReview(null);
      await load();
      setBanner({ tone: 'success', text: `Published as v${r.version}. Runs already in progress keep their version.${r.warnings.length ? ` ${r.warnings.map((w) => w.message).join(' ')}` : ''}` });
    } catch (err) {
      const placed = placeIssues(def, issuesOf(err));
      if (placed.length) setIssues(placed);
      const e = err instanceof ApiError ? err : null;
      setReview((r) => r && { ...r, publishing: false, placed: placed.length ? placed : r.placed, publishError: { text: `${err instanceof Error ? err.message : 'Publishing failed.'} Nothing was published; your draft is kept.`, ...(e?.code === 'AUTOMATION_ACTIVE_LIMIT_REACHED' ? { link: { href: '/billing', label: 'Review your plan' } } : {}) } });
    }
  };

  const keepMine = async () => {
    if (!ruleId) return;
    const latest = await automationStudioApi.definition(ruleId);
    revisionRef.current = latest.draft?.revision ?? 0;
    setSaveState('dirty');
    setBanner({ tone: 'info', text: 'You now edit on top of the latest saved version. Autosave will save your changes over it.' });
  };

  const restoreRecovery = () => {
    if (!recovery || !def) return;
    setHistory((h) => record(h, def));
    setDef(recovery.definition);
    if (recovery.name) setName(recovery.name);
    revisionRef.current = recovery.baseRevision;
    markEdited();
    setRecovery(null);
    setBanner({ tone: 'info', text: recovery.baseRevision === (view?.draft?.revision ?? 0) ? 'Unsaved changes restored.' : 'Unsaved changes restored. Someone saved since; saving will ask whose version to keep.' });
  };

  const setStatus = async (status: 'ACTIVE' | 'PAUSED') => {
    if (!ruleId || !view) return;
    setStatusBusy(true);
    try {
      await automationStudioApi.setStatus(ruleId, status, view.status);
      setView({ ...view, status });
      setBanner({ tone: 'success', text: status === 'PAUSED' ? 'Paused. New events will not start runs.' : 'Resumed' });
    } catch (err) {
      setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'The status did not change' });
    } finally {
      setStatusBusy(false);
      setOverflowOpen(false);
    }
  };
  const duplicateRule = async () => {
    if (!ruleId) return;
    setOverflowOpen(false);
    try {
      const r = await automationStudioApi.duplicate(ruleId);
      router.push(`/automations/${r.id}/advanced`);
    } catch (err) {
      setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'Not duplicated' });
    }
  };

  // ----- focus a problem
  const centerOn = (id: string) => {
    const n = nodeById(id);
    const el = canvasRef.current;
    if (n && el) setViewport((v) => ({ ...v, x: Math.round(el.clientWidth / 2 - ((n.x ?? 0) + NODE_W / 2) * v.zoom), y: Math.round(el.clientHeight / 2 - ((n.y ?? 0) + NODE_H / 2) * v.zoom) }));
  };
  const focusNode = (id: string) => {
    selectNode(id);
    if (mode === 'canvas') centerOn(id);
  };
  const focusIssue = (i: PlacedIssue) => {
    setReview(null);
    if (i.nodeId) {
      focusNode(i.nodeId);
      setTimeout(() => {
        const target = (i.field && (document.getElementById(`adv-${i.nodeId}-${i.field.replace('runtime.', 'rt-')}`) || document.getElementById(`adv-${i.nodeId}-${i.field}`))) || document.getElementById(`adv-node-${i.nodeId}`);
        target?.focus();
      }, 60);
    } else if (i.edgeId) {
      if (mode !== 'canvas') setMode('canvas');
      setSelection({ nodes: [], edge: i.edgeId });
    } else {
      setSelection(NO_SELECTION);
      setRightTab('inspect');
      setTimeout(() => (document.getElementById(i.field?.startsWith('scope') ? 'adv-scope' : 'adv-failure-policy') as HTMLElement | null)?.focus(), 60);
    }
  };

  const onRunStates = useCallback((m: Map<string, RunState>, label: string | null) => {
    setRunStates(m);
    setRunLabel(label);
  }, []);

  // ----- keyboard
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const root = document.getElementById('studio-builder');
      if (!root || (!root.contains(document.activeElement) && document.activeElement !== document.body)) return;
      if (picker || review || versionsOpen || shortcutsOpen) return;
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      const typing = ['input', 'textarea', 'select'].includes(tag) || (document.activeElement as HTMLElement | null)?.isContentEditable;
      const mod = e.metaKey || e.ctrlKey;
      const k = e.key.toLowerCase();
      if (mod && k === 's') {
        e.preventDefault();
        if (!readOnly) void save('manual');
        return;
      }
      if (typing) return;
      if (mod && k === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && k === 'y') {
        e.preventDefault();
        redo();
      } else if (mod && k === 'c' && selection.nodes.length) {
        e.preventDefault();
        copy();
      } else if (mod && k === 'v' && !readOnly) {
        e.preventDefault();
        void paste();
      } else if (mod && k === 'd' && selection.nodes.length && !readOnly) {
        e.preventDefault();
        duplicate();
      } else if (mod && k === 'a' && def && mode === 'canvas') {
        e.preventDefault();
        setSelection({ nodes: def.nodes.map((n) => n.id), edge: null });
      } else if (!mod) {
        if (e.key === '/' || (k === 'a' && !e.shiftKey)) {
          e.preventDefault();
          const one = selection.nodes.length === 1 && def ? firstFreePort(def, selection.nodes[0]) : null;
          openPicker(one ? { mode: 'after', nodeId: one.nodeId, port: one.port, label: `After ${titleOf(nodeById(one.nodeId) as DefinitionNode)} · ${PORT_LABEL[one.port] ?? one.port}` } : { mode: 'free', label: 'Add a step' }, null);
        } else if (e.key === '?') setShortcutsOpen(true);
        else if (mode !== 'canvas') return;
        else if (k === 'f') fit();
        else if (k === 'l' && !readOnly) layout();
        else if (k === 'g') setShowGrid((g) => !g);
        else if (e.key === '+' || e.key === '=') zoomBy(1.2);
        else if (e.key === '-') zoomBy(1 / 1.2);
        else if ((e.key === 'Delete' || e.key === 'Backspace') && !readOnly && (selection.nodes.length > 1 || selection.edge)) {
          e.preventDefault();
          deleteSelection();
        } else if (e.key === 'Escape') {
          setSelection(NO_SELECTION);
          setMenu(null);
        }
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  const nodeKeys = (e: React.KeyboardEvent, n: DefinitionNode) => {
    const step = e.shiftKey ? 64 : 16;
    const d = ({ ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] } as Record<string, number[]>)[e.key];
    if (d && !readOnly) {
      e.preventDefault();
      change((x) => {
        const cur = x.nodes.find((m) => m.id === n.id);
        return cur ? moveNode(x, n.id, (cur.x ?? 0) + d[0], (cur.y ?? 0) + d[1]) : x;
      }, undefined, `move:${n.id}`);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && !readOnly && n.kind !== 'TRIGGER') {
      e.preventDefault();
      deleteSelection(selection.nodes.includes(n.id) && selection.nodes.length > 1 ? selection.nodes : [n.id]);
    } else if (e.key.toLowerCase() === 'c' && !e.metaKey && !e.ctrlKey && !readOnly) {
      e.preventDefault();
      selectNode(n.id);
      setTimeout(() => document.getElementById(`adv-connect-${n.id}`)?.focus(), 50);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      selectNode(n.id);
    } else if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
      e.preventDefault();
      const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
      setSelection({ nodes: [n.id], edge: null });
      setMenu({ target: { kind: 'node', id: n.id }, at: { x: r.left + 24, y: r.bottom } });
    }
  };

  // ----- render
  if (loading) {
    return (
      <div className="flex h-screen flex-col bg-background" aria-busy="true">
        <div className="flex h-14 items-center gap-3 border-b border-border px-4"><Skeleton className="h-6 w-64 rounded-md" /></div>
        <div className="flex flex-1"><Skeleton className="m-3 hidden w-64 rounded-xl lg:block" /><Skeleton className="m-3 flex-1 rounded-xl" /></div>
      </div>
    );
  }
  if (view?.engine === 'LEGACY' && legacyFallback) return <>{legacyFallback}</>;
  if (!def) {
    return (
      <div className="mx-auto max-w-xl px-6 py-16">
        <Link href="/automations" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />Automations</Link>
        {banner && <BannerBox banner={banner} />}
      </div>
    );
  }

  const selectedNode = selection.nodes.length === 1 ? nodeById(selection.nodes[0]) ?? null : null;
  const selectedEdge = selection.edge ? def.edges.find((e) => e.id === selection.edge) ?? null : null;
  const errorCount = issues.filter((i) => i.severity === 'ERROR').length;
  const triggerNode = def.nodes.find((n) => n.kind === 'TRIGGER');
  const publishedTrigger = view?.published?.definition.nodes.find((n) => n.kind === 'TRIGGER');
  const liveRunReason = !ruleId
    ? 'save and publish first'
    : !view || view.activeVersion === 0
      ? 'publish first'
      : view.status !== 'ACTIVE'
        ? 'only an active automation can run'
        : publishedTrigger?.capability.key !== MANUAL_KEY
          ? 'only automations started on demand can be run from here'
          : null;
  const nextVersion = (view?.activeVersion ?? 0) + 1;
  const isEmpty = def.nodes.length <= 1;
  const usesMessages = def.nodes.some((n) => n.capability.key.startsWith('notifications.'));

  const saveText =
    saveState === 'saving' ? 'Saving…' : saveState === 'conflict' ? 'Save conflict' : saveState === 'error' ? 'Not saved' : saveState === 'dirty' ? (ruleId ? (name.trim() ? 'Unsaved changes' : 'Name it to save') : 'Not saved yet') : savedAt ? `Saved ${savedAt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}` : ruleId ? 'Saved' : 'Not saved yet';
  const SaveIcon = saveState === 'saving' ? CircleDashed : saveState === 'error' || saveState === 'conflict' ? CloudOff : saveState === 'saved' ? Check : Cloud;

  const inspectorBody = selection.nodes.length > 1 ? (
    <div className="space-y-3">
      <h2 className="text-sm font-medium text-foreground">{selection.nodes.length} steps selected</h2>
      <p className="text-xs text-muted-foreground">Drag any of them to move the group. Copy and paste keep the connections between them.</p>
      {!readOnly && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => duplicate()}><Copy className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />Duplicate</Button>
          <Button size="sm" variant="outline" onClick={copy}>Copy</Button>
          <Button size="sm" variant="ghost" onClick={() => deleteSelection()}><Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />Delete</Button>
        </div>
      )}
    </div>
  ) : selectedNode ? (
    <NodeInspector
      key={selectedNode.id}
      def={def}
      node={selectedNode}
      caps={caps}
      pickers={pickers}
      callable={callable}
      readOnly={readOnly}
      issues={issues.filter((i) => i.nodeId === selectedNode.id)}
      titleOf={titleOf}
      timezone={activeWorkspace?.timezone || undefined}
      change={change}
      onConnect={doConnect}
      onAddAfter={(port) => openPicker({ mode: 'after', nodeId: selectedNode.id, port, label: `After ${titleOf(selectedNode)} · ${PORT_LABEL[port] ?? port}` }, null)}
      onSelect={(s) => (s.kind === 'node' ? focusNode(s.id) : setSelection({ nodes: [], edge: s.id }))}
      onRemove={() => deleteSelection([selectedNode.id])}
      estimateStep={estimate?.steps.find((s) => s.nodeId === selectedNode.id) ?? null}
      billingVisible={estimate?.billingVisible}
    />
  ) : selectedEdge ? (
    <EdgeInspector def={def} edge={selectedEdge} caps={caps} readOnly={readOnly} titleOf={titleOf} change={change} onRemove={() => deleteSelection()} issues={issues.filter((i) => i.edgeId === selectedEdge.id)} />
  ) : (
    <WorkflowSettings def={def} pickers={pickers} readOnly={readOnly} change={change} issues={issues.filter((i) => !i.nodeId && !i.edgeId)} />
  );

  return (
    <div id="studio-builder" className="flex h-[100dvh] flex-col overflow-hidden bg-background text-foreground">
      {/* Toolbar */}
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-border bg-surface px-2 sm:px-3">
        <Link
          href="/automations"
          onClick={(e) => {
            if (dirty && !window.confirm('Leave with unsaved changes? They are kept on this device and offered again when you come back.')) e.preventDefault();
          }}
          aria-label="Back to automations"
          className={ICON_BTN}
        >
          <ArrowLeft className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" />
        </Link>
        <nav aria-label="Breadcrumb" className="hidden items-center gap-1 text-xs text-muted-foreground md:flex">
          <Link href="/automations" className="hover:text-foreground">Automations</Link>
          <ChevronRight className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
        </nav>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <label htmlFor="adv-name" className="sr-only">Automation name</label>
          <input
            id="adv-name"
            value={name}
            disabled={readOnly}
            onChange={(e) => {
              setName(e.target.value);
              markEdited();
            }}
            placeholder="Untitled automation"
            maxLength={120}
            className="h-8 min-w-[88px] max-w-[320px] flex-1 truncate rounded-md bg-transparent px-1.5 text-sm font-medium text-foreground placeholder:text-muted-foreground hover:bg-surface-hover focus:bg-surface-hover focus:outline-none focus:ring-2 focus:ring-ring disabled:hover:bg-transparent"
          />
          {view ? (
            <Badge className="shrink-0 whitespace-nowrap" variant={view.status === 'ACTIVE' ? 'success' : view.status === 'PAUSED' ? 'warning' : 'secondary'}>
              {view.activeVersion > 0 ? `${humanize(view.status)} · v${view.activeVersion}` : 'Draft'}
            </Badge>
          ) : (
            <Badge className="shrink-0" variant="secondary">New</Badge>
          )}
          {view?.published && view.activeVersion > 0 && semanticKey(view.published.definition) !== semanticKey(def) && <span className="hidden text-[11px] text-muted-foreground lg:inline">draft differs from live</span>}
          <span className={cn('hidden items-center gap-1 whitespace-nowrap text-[11px] lg:inline-flex', saveState === 'error' || saveState === 'conflict' ? 'text-destructive' : 'text-muted-foreground')} role="status" title={saveError ?? undefined}>
            <SaveIcon className={cn('h-3.5 w-3.5', saveState === 'saving' && 'animate-spin')} strokeWidth={1.5} aria-hidden="true" />
            {saveText}
          </span>
          <span className="inline-flex lg:hidden" role="status" aria-label={saveText} title={saveText}>
            <SaveIcon className={cn('h-3.5 w-3.5', saveState === 'error' || saveState === 'conflict' ? 'text-destructive' : 'text-muted-foreground', saveState === 'saving' && 'animate-spin')} strokeWidth={1.5} aria-hidden="true" />
          </span>
        </div>

        <div role="radiogroup" aria-label="Editor view" className="hidden rounded-lg border border-border bg-canvas p-0.5 sm:flex">
          {(['simple', 'canvas'] as const).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={mode === m} onClick={() => setMode(m)} className={cn('h-7 rounded-md px-2.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', mode === m ? 'bg-surface text-foreground shadow-card' : 'text-muted-foreground hover:text-foreground')}>
              {m === 'simple' ? 'Simple' : 'Canvas'}
            </button>
          ))}
        </div>

        <div className="hidden items-center gap-0.5 sm:flex">
          <button type="button" className={ICON_BTN} onClick={undo} disabled={readOnly || !history.past.length} aria-label="Undo" title="Undo (Ctrl+Z)"><Undo2 className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" /></button>
          <button type="button" className={ICON_BTN} onClick={redo} disabled={readOnly || !history.future.length} aria-label="Redo" title="Redo (Ctrl+Shift+Z)"><Redo2 className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" /></button>
          {ruleId && <button type="button" className={cn(ICON_BTN, 'hidden lg:inline-flex')} onClick={() => setVersionsOpen(true)} aria-label="Version history" title="Version history"><HistoryIcon className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" /></button>}
        </div>
        <Button variant="outline" size="sm" className="hidden lg:inline-flex" onClick={() => { setConsoleTab('test'); setConsoleOpen(true); }}>
          <FlaskConical className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />Test
        </Button>
        {!readOnly && !ruleId && <Button variant="outline" size="sm" onClick={() => void save('manual')} loading={saveState === 'saving'}>Save draft</Button>}
        {!readOnly && (
          <Button size="sm" onClick={() => void openReview()} disabled={saveState === 'saving'}>Publish</Button>
        )}
        <div className="relative">
          <button type="button" className={ICON_BTN} aria-label="More" aria-haspopup="menu" aria-expanded={overflowOpen} onClick={() => setOverflowOpen((o) => !o)}><MoreHorizontal className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" /></button>
          {overflowOpen && (
            <Menu onClose={() => setOverflowOpen(false)} className="right-0 top-9">
              <div className="sm:hidden">
                <MenuItem onClick={() => { setMode(mode === 'simple' ? 'canvas' : 'simple'); setOverflowOpen(false); }}>{mode === 'simple' ? 'Open the canvas' : 'Open simple mode'}</MenuItem>
                <MenuItem disabled={readOnly || !history.past.length} onClick={() => { undo(); setOverflowOpen(false); }}><Undo2 className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />Undo</MenuItem>
                <MenuItem disabled={readOnly || !history.future.length} onClick={() => { redo(); setOverflowOpen(false); }}><Redo2 className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />Redo</MenuItem>
              </div>
              <MenuItem onClick={() => { setConsoleTab('test'); setConsoleOpen(true); setOverflowOpen(false); }}>Test run</MenuItem>
              <MenuItem onClick={() => { void onCheck(); setOverflowOpen(false); }}>Check for problems</MenuItem>
              {!readOnly && ruleId && <MenuItem onClick={() => { void save('manual'); setOverflowOpen(false); }}>Save draft now <span className="ml-auto font-mono text-[10px] text-muted-foreground">⌘S</span></MenuItem>}
              {ruleId && <MenuItem onClick={() => { setVersionsOpen(true); setOverflowOpen(false); }}>Version history</MenuItem>}
              {canManage && view && view.activeVersion > 0 && view.status === 'ACTIVE' && <MenuItem disabled={statusBusy} onClick={() => void setStatus('PAUSED')}><Pause className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />Pause</MenuItem>}
              {canManage && view && view.activeVersion > 0 && view.status === 'PAUSED' && <MenuItem disabled={statusBusy} onClick={() => void setStatus('ACTIVE')}><Play className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />Resume</MenuItem>}
              {canManage && ruleId && <MenuItem onClick={() => void duplicateRule()}><Copy className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />Duplicate automation</MenuItem>}
              <MenuItem onClick={() => { router.push('/automations/history'); setOverflowOpen(false); }}>Run history</MenuItem>
              <MenuItem onClick={() => { setShortcutsOpen(true); setOverflowOpen(false); }}><Keyboard className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />Keyboard shortcuts</MenuItem>
            </Menu>
          )}
        </div>
      </header>

      {(recovery || banner || !canManage) && (
        <div className="shrink-0 space-y-2 border-b border-border bg-surface px-3 py-2">
          {recovery && (
            <div role="status" className="flex flex-wrap items-center justify-between gap-3 text-sm">
              <span className="text-foreground">Unsaved changes from {new Date(recovery.savedAt).toLocaleString()} were kept on this device.</span>
              <span className="flex gap-2">
                <Button size="sm" variant="outline" onClick={restoreRecovery}>Restore them</Button>
                <Button size="sm" variant="ghost" onClick={clearRecovery}>Discard</Button>
              </span>
            </div>
          )}
          {banner && <BannerBox banner={banner} onDismiss={() => setBanner(null)} onReload={() => { if (!dirty || window.confirm('Load the saved version? Your changes here will be replaced.')) void load(); }} onKeepMine={keepMine} />}
          {!canManage && <p className="text-sm text-muted-foreground">You can look at this automation. Changing it needs the Manage automations permission.</p>}
        </div>
      )}

      <div className="relative flex min-h-0 flex-1">
        {/* Library: column on large screens, drawer below that */}
        {mode === 'canvas' && (
          <div className={cn('lg:static lg:flex', smallPanel === 'library' ? 'fixed inset-y-0 left-0 z-40 flex shadow-popover' : 'hidden')}>
            <NodeLibrary
              caps={capList}
              readOnly={readOnly}
              collapsed={libraryCollapsed && smallPanel !== 'library'}
              onToggleCollapsed={() => (smallPanel === 'library' ? setSmallPanel(null) : setLibraryCollapsed((c) => !c))}
              width={libraryWidth}
              onResize={setLibraryWidth}
              favourites={favourites}
              recents={recents}
              onToggleFavourite={flipFavourite}
              onPick={pickFromLibrary}
              searchRef={searchRef}
              hasTrigger={Boolean(triggerNode)}
            />
          </div>
        )}

        <main className="flex min-w-0 flex-1 flex-col">
          <div className="relative min-h-0 flex-1">
            {mode === 'canvas' ? (
              <>
                <StudioCanvas
                  canvasRef={canvasRef}
                  def={def}
                  caps={caps}
                  viewport={viewport}
                  setViewport={setViewport}
                  selection={selection}
                  setSelection={(s) => {
                    setSelection(s);
                    if (s.nodes.length || s.edge) setRightTab('inspect');
                  }}
                  issues={issues}
                  readOnly={readOnly || isPhone}
                  showGrid={showGrid}
                  snapOn={snapOn}
                  runStates={runStates}
                  titleOf={titleOf}
                  onMoveMany={(origin, dx, dy, phase) => {
                    if (phase === 'start') {
                      dragging.current = true;
                      setHistory((h) => record(h, def));
                      return;
                    }
                    if (phase === 'end') {
                      dragging.current = false;
                      markEdited();
                      return;
                    }
                    setDef((d) => (d ? moveNodesFrom(d, origin, dx, dy) : d));
                  }}
                  onConnect={doConnect}
                  onNodeKey={nodeKeys}
                  onDropCapability={(id, world) => {
                    const c = caps.get(id);
                    if (c) insert(c, { mode: 'at', world: { x: world.x - NODE_W / 2, y: world.y - NODE_H / 2 }, label: '' });
                  }}
                  onPortActivate={(nodeId, port, at) => openPicker({ mode: 'after', nodeId, port, label: `After ${titleOf(nodeById(nodeId) as DefinitionNode)} · ${PORT_LABEL[port] ?? port}` }, at)}
                  onEdgeInsert={(edgeId, at) => openPicker({ mode: 'edge', edgeId, label: 'Insert on this connection' }, at)}
                  onContextMenu={(target, at) => setMenu({ target, at })}
                  onDuplicate={(id) => duplicate([id])}
                  onDelete={(id) => deleteSelection([id])}
                  emptyState={
                    isEmpty && !readOnly ? (
                      <div className="pointer-events-none absolute inset-x-0 top-1/2 flex justify-center px-4">
                        <div data-canvas-ui className="pointer-events-auto mt-16 w-full max-w-md rounded-xl border border-border bg-surface p-4 shadow-card">
                          <h2 className="text-sm font-medium text-foreground">Build from the trigger down</h2>
                          <p className="mt-1 text-xs text-muted-foreground">Choose what happens when the trigger fires, or start from something that already works.</p>
                          <div className="mt-3 grid gap-2 sm:grid-cols-3">
                            <button type="button" onClick={() => triggerNode && openPicker({ mode: 'after', nodeId: triggerNode.id, port: 'next', label: 'First step' }, null)} className="flex flex-col items-start gap-1 rounded-lg border border-border p-2.5 text-left transition-colors hover:border-border-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                              <Plus className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
                              <span className="text-xs font-medium text-foreground">Add a step</span>
                            </button>
                            <Link href="/automations/templates" className="flex flex-col items-start gap-1 rounded-lg border border-border p-2.5 text-left transition-colors hover:border-border-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                              <LayoutTemplate className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
                              <span className="text-xs font-medium text-foreground">Use a template</span>
                            </Link>
                            <button type="button" onClick={() => setMode('simple')} className="flex flex-col items-start gap-1 rounded-lg border border-border p-2.5 text-left transition-colors hover:border-border-strong hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                              <SlidersHorizontal className="h-4 w-4 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
                              <span className="text-xs font-medium text-foreground">Simple mode</span>
                            </button>
                          </div>
                        </div>
                      </div>
                    ) : null
                  }
                />
                {/* Canvas controls */}
                <div data-canvas-ui role="toolbar" aria-label="Canvas controls" className="absolute bottom-3 left-3 flex items-center gap-0.5 rounded-lg border border-border bg-surface/95 p-0.5 shadow-card">
                  <button type="button" className={cn(ICON_BTN, 'hidden sm:inline-flex lg:hidden')} onClick={() => setSmallPanel((p) => (p === 'library' ? null : 'library'))} aria-label="Steps library"><Library className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" /></button>
                  <button type="button" className={ICON_BTN} onClick={() => zoomBy(1 / 1.2)} aria-label="Zoom out"><Minus className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" /></button>
                  <span className="w-11 text-center font-mono text-[11px] tabular-nums text-muted-foreground" aria-live="off">{Math.round(viewport.zoom * 100)}%</span>
                  <button type="button" className={ICON_BTN} onClick={() => zoomBy(1.2)} aria-label="Zoom in"><Plus className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" /></button>
                  <button type="button" className={ICON_BTN} onClick={fit} aria-label="Fit to screen" title="Fit (F)"><Maximize2 className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" /></button>
                  {!readOnly && !isPhone && <button type="button" className={ICON_BTN} onClick={layout} aria-label="Arrange automatically" title="Arrange (L)"><Network className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" /></button>}
                  <span className="mx-0.5 hidden h-5 border-l border-border sm:block" aria-hidden="true" />
                  <button type="button" className={cn(ICON_BTN, 'hidden sm:inline-flex', showGrid && 'text-foreground')} onClick={() => setShowGrid((g) => !g)} aria-pressed={showGrid} aria-label="Grid" title="Grid (G)"><Grid3x3 className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" /></button>
                  <button type="button" className={cn(ICON_BTN, 'hidden sm:inline-flex', snapOn && 'text-foreground')} onClick={() => setSnapOn((s) => !s)} aria-pressed={snapOn} aria-label="Snap and align" title="Snap and align (hold Alt to move freely)"><Magnet className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" /></button>
                </div>
                {isPhone && !runLabel && (
                  <div data-canvas-ui className="absolute inset-x-3 top-3 flex items-center justify-between gap-2 rounded-lg border border-border bg-surface/95 px-3 py-2 text-xs shadow-card" role="note">
                    <span className="text-muted-foreground">Preview. Tap a step to edit it, or edit in order</span>
                    <Button size="sm" variant="outline" onClick={() => setMode('simple')}>Simple mode</Button>
                  </div>
                )}
                {runLabel && (
                  <div data-canvas-ui className="absolute left-3 top-3 flex items-center gap-2 rounded-lg border border-border bg-surface/95 px-2.5 py-1.5 text-xs shadow-card" role="status">
                    <span className="text-foreground">Showing {runLabel.toLowerCase()}</span>
                    <span className="text-muted-foreground">{Array.from(new Set(runStates.values())).map(runStateText).join(' · ')}</span>
                    <button type="button" onClick={() => onRunStates(new Map(), null)} aria-label="Clear run overlay" className="text-muted-foreground hover:text-foreground"><X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" /></button>
                  </div>
                )}
              </>
            ) : (
              <div className="h-full overflow-y-auto bg-canvas">
                <SimpleFlow
                  def={def}
                  caps={caps}
                  issues={issues}
                  readOnly={readOnly}
                  selectedId={selectedNode?.id ?? null}
                  titleOf={titleOf}
                  onSelect={(id) => selectNode(id)}
                  change={change}
                  onAddAfter={(anchor, at) => openPicker({ mode: 'after', nodeId: anchor.nodeId, port: anchor.port, label: 'Add an action' }, at)}
                  onChangeTrigger={(at) => openPicker({ mode: 'trigger', label: 'Change the trigger' }, at)}
                  onOpenCanvas={() => setMode('canvas')}
                />
              </div>
            )}
          </div>
          {activeWorkspaceId && (
            <ExecutionConsole
              open={consoleOpen}
              onToggle={() => setConsoleOpen((o) => !o)}
              tab={consoleTab}
              setTab={setConsoleTab}
              height={consoleHeight}
              onResize={setConsoleHeight}
              ruleId={ruleId}
              workspaceId={activeWorkspaceId}
              def={def}
              issues={issues}
              titleOf={titleOf}
              onFocusIssue={focusIssue}
              onFocusNode={focusNode}
              onRunStates={onRunStates}
              canManage={canManage}
              liveRunAllowed={!liveRunReason}
              liveRunReason={liveRunReason}
            />
          )}
        </main>

        {/* Inspector: column on large screens, bottom sheet below that */}
        <aside
          aria-label="Inspector"
          className={cn(
            'flex-col border-border bg-surface lg:static lg:inset-auto lg:z-auto lg:flex lg:max-h-none lg:w-[360px] lg:shrink-0 lg:rounded-none lg:border-l lg:border-t-0 lg:shadow-none',
            smallPanel === 'inspector' ? 'fixed inset-x-0 bottom-0 z-40 flex max-h-[72dvh] rounded-t-2xl border-t shadow-popover' : 'hidden',
          )}
        >
          <div className="flex h-10 shrink-0 items-center gap-1 border-b border-border px-2" role="tablist" aria-label="Inspector">
            {(['inspect', 'cost'] as const).map((t) => (
              <button key={t} type="button" role="tab" aria-selected={rightTab === t} onClick={() => setRightTab(t)} className={cn('inline-flex h-7 items-center rounded-md px-2.5 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', rightTab === t ? 'bg-surface-active text-foreground' : 'text-muted-foreground hover:bg-surface-hover hover:text-foreground')}>
                {t === 'inspect' ? (selectedNode ? 'Step' : selectedEdge ? 'Connection' : selection.nodes.length > 1 ? 'Selection' : 'Workflow') : 'Cost'}
                {t === 'cost' && estimate?.range && <span className="ml-1.5 font-mono text-[11px] tabular-nums text-muted-foreground">{estimate.range.exact ? '' : '≤'}</span>}
              </button>
            ))}
            {errorCount > 0 && (
              <button type="button" onClick={() => { setConsoleTab('problems'); setConsoleOpen(true); }} className="ml-auto inline-flex items-center gap-1 rounded-md px-2 py-1 text-[11px] text-destructive hover:bg-destructive/5">
                <AlertCircle className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />{errorCount} to fix
              </button>
            )}
            <button type="button" className={cn(ICON_BTN, 'lg:hidden', errorCount === 0 && 'ml-auto')} onClick={() => setSmallPanel(null)} aria-label="Close the inspector"><X className="h-4 w-4" strokeWidth={1.5} aria-hidden="true" /></button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {rightTab === 'inspect' ? inspectorBody : <CostBox estimate={estimate} error={estimateError} def={def} titleOf={titleOf} matrix={matrix} usesMessages={usesMessages} />}
          </div>
        </aside>
        {smallPanel && <button type="button" aria-label="Close panel" className="fixed inset-0 z-30 bg-black/30 lg:hidden" onClick={() => setSmallPanel(null)} />}
        {mode === 'canvas' && !smallPanel && (selection.nodes.length > 0 || selection.edge) && (
          <Button size="sm" className="fixed bottom-16 left-1/2 z-20 -translate-x-1/2 shadow-popover lg:hidden" onClick={() => setSmallPanel('inspector')}>Edit step</Button>
        )}
        {mode === 'simple' && !smallPanel && selectedNode && (
          <Button size="sm" className="fixed bottom-16 left-1/2 z-20 -translate-x-1/2 shadow-popover lg:hidden" onClick={() => setSmallPanel('inspector')}>Edit step</Button>
        )}
      </div>

      {menu && (
        <ContextMenu
          at={menu.at}
          onClose={() => setMenu(null)}
          items={
            menu.target.kind === 'node'
              ? (() => {
                  const n = nodeById(menu.target.id);
                  const many = selection.nodes.length > 1 ? selection.nodes : [menu.target.id];
                  const isTrigger = n?.kind === 'TRIGGER';
                  const free = n && def ? firstFreePort(def, n.id) : null;
                  return [
                    { label: 'Edit', onClick: () => n && selectNode(n.id) },
                    ...(!readOnly && free ? [{ label: 'Add a step after', onClick: () => openPicker({ mode: 'after', nodeId: free.nodeId, port: free.port, label: `After ${titleOf(n as DefinitionNode)}` }, menu.at) }] : []),
                    ...(!readOnly && isTrigger ? [{ label: 'Change trigger', onClick: () => openPicker({ mode: 'trigger', label: 'Change the trigger' }, menu.at) }] : []),
                    ...(!isTrigger ? [{ label: 'Copy', hint: '⌘C', onClick: copy }] : []),
                    ...(!readOnly && !isTrigger ? [{ label: 'Duplicate', hint: '⌘D', onClick: () => duplicate(many) }, { label: many.length > 1 ? `Delete ${many.length} steps` : 'Delete', hint: 'Del', danger: true, onClick: () => deleteSelection(many) }] : []),
                  ];
                })()
              : menu.target.kind === 'edge'
                ? [
                    ...(!readOnly ? [{ label: 'Insert a step here', onClick: () => openPicker({ mode: 'edge', edgeId: (menu.target as { id: string }).id, label: 'Insert on this connection' }, menu.at) }] : []),
                    ...(!readOnly ? [{ label: 'Delete connection', danger: true, onClick: () => { change((d) => disconnect(d, (menu.target as { id: string }).id), 'Connection removed'); setSelection(NO_SELECTION); } }] : []),
                  ]
                : [
                    ...(!readOnly ? [{ label: 'Add a step here', onClick: () => openPicker({ mode: 'at', world: (menu.target as { world: { x: number; y: number } }).world, label: 'Add a step here' }, menu.at) }] : []),
                    ...(!readOnly ? [{ label: 'Paste', hint: '⌘V', onClick: () => void paste() }] : []),
                    { label: 'Fit to screen', hint: 'F', onClick: fit },
                    ...(!readOnly ? [{ label: 'Arrange automatically', hint: 'L', onClick: layout }] : []),
                  ]
          }
        />
      )}

      <NodePicker
        open={Boolean(picker)}
        at={picker?.at ?? null}
        context={picker?.context ?? null}
        caps={capList}
        recents={recents}
        favourites={favourites}
        onPick={(c) => picker && insert(c, picker.context)}
        onClose={() => setPicker(null)}
      />

      {review && (
        <PublishReview
          open
          onClose={() => setReview(null)}
          checking={review.checking}
          check={review.check}
          placed={review.placed}
          checkError={review.error}
          estimate={estimate}
          def={def}
          titleOf={titleOf}
          nextVersion={nextVersion}
          publishing={review.publishing}
          publishError={review.publishError}
          onPublish={() => void publish()}
          onFocus={focusIssue}
        />
      )}

      {ruleId && versionsOpen && (
        <VersionsPanel
          ruleId={ruleId}
          canManage={!readOnly}
          dirty={dirty}
          onClose={() => setVersionsOpen(false)}
          onRolledBack={async (msg) => {
            setVersionsOpen(false);
            clearRecovery();
            await load();
            setBanner({ tone: 'success', text: msg });
          }}
        />
      )}

      {shortcutsOpen && (
        <Dialog open onClose={() => setShortcutsOpen(false)} title="Keyboard shortcuts">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-[13px]">
            {SHORTCUTS.map(([k, v]) => (
              <React.Fragment key={k}>
                <dt className="text-right"><Kbd>{k}</Kbd></dt>
                <dd className="text-foreground">{v}</dd>
              </React.Fragment>
            ))}
          </dl>
        </Dialog>
      )}

      <p className="sr-only" aria-live="polite">{announce}</p>
    </div>
  );
}

// ---------------------------------------------------------------- small pieces

function Menu({ children, onClose, className }: { children: React.ReactNode; onClose: () => void; className?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const h = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    };
    const k = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('pointerdown', h, true);
    window.addEventListener('keydown', k);
    setTimeout(() => (ref.current?.querySelector('button:not([disabled])') as HTMLElement | null)?.focus(), 0);
    return () => {
      window.removeEventListener('pointerdown', h, true);
      window.removeEventListener('keydown', k);
    };
  }, [onClose]);
  return (
    <div
      ref={ref}
      role="menu"
      onKeyDown={(e) => {
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
        e.preventDefault();
        const items = Array.from(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') || []);
        const i = items.indexOf(document.activeElement as HTMLElement);
        items[(i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
      }}
      className={cn('absolute z-50 min-w-[200px] rounded-xl border border-border bg-surface-elevated p-1 shadow-popover', className)}
    >
      {children}
    </div>
  );
}

function MenuItem({ children, onClick, disabled, danger }: { children: React.ReactNode; onClick: () => void; disabled?: boolean; danger?: boolean }) {
  return (
    <button type="button" role="menuitem" disabled={disabled} onClick={onClick} className={cn('flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-[13px] transition-colors hover:bg-surface-hover focus-visible:bg-surface-hover focus-visible:outline-none disabled:opacity-50', danger ? 'text-destructive' : 'text-foreground')}>
      {children}
    </button>
  );
}

function ContextMenu({ at, items, onClose }: { at: { x: number; y: number }; items: Array<{ label: string; hint?: string; danger?: boolean; onClick: () => void }>; onClose: () => void }) {
  if (!items.length) return null;
  const left = Math.min(at.x, (typeof window !== 'undefined' ? window.innerWidth : 1200) - 216);
  const top = Math.min(at.y, (typeof window !== 'undefined' ? window.innerHeight : 800) - items.length * 32 - 16);
  return (
    <div className="fixed z-50" style={{ left, top }}>
      <Menu onClose={onClose} className="left-0 top-0">
        {items.map((i) => (
          <MenuItem key={i.label} danger={i.danger} onClick={() => { onClose(); i.onClick(); }}>
            {i.label}
            {i.hint && <span className="ml-auto font-mono text-[10px] text-muted-foreground">{i.hint}</span>}
          </MenuItem>
        ))}
      </Menu>
    </div>
  );
}

function BannerBox({ banner, onReload, onKeepMine, onDismiss }: { banner: NonNullable<Banner>; onReload?: () => void; onKeepMine?: () => void; onDismiss?: () => void }) {
  return (
    <div
      role={banner.tone === 'error' || banner.tone === 'conflict' ? 'alert' : 'status'}
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2 text-[13px]',
        banner.tone === 'error' || banner.tone === 'conflict' ? 'border-destructive/25 bg-destructive/5 text-destructive' : banner.tone === 'success' ? 'border-success/25 bg-success/5 text-foreground' : 'border-border bg-canvas text-foreground',
      )}
    >
      <span className="flex items-center gap-2">
        {banner.tone === 'success' ? <Check className="h-4 w-4 shrink-0 text-success" strokeWidth={1.5} aria-hidden="true" /> : <AlertCircle className="h-4 w-4 shrink-0" strokeWidth={1.5} aria-hidden="true" />}
        {banner.text}
      </span>
      <span className="flex items-center gap-2">
        {banner.tone === 'conflict' && onReload && onKeepMine && (
          <>
            <Button variant="outline" size="sm" onClick={onReload}>Load their version</Button>
            <Button variant="outline" size="sm" onClick={onKeepMine}>Keep mine</Button>
          </>
        )}
        {banner.link && <Link href={banner.link.href} className="text-[13px] font-medium text-foreground underline underline-offset-2">{banner.link.label}</Link>}
        {onDismiss && banner.tone !== 'conflict' && (
          <button type="button" onClick={onDismiss} aria-label="Dismiss" className="text-muted-foreground hover:text-foreground"><X className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" /></button>
        )}
      </span>
    </div>
  );
}

