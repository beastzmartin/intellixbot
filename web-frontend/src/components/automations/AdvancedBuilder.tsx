'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, AlertTriangle, ArrowLeft, History as HistoryIcon, Maximize2, Minus, Network, Plus, Redo2, Trash2, Undo2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { ApiError } from '@/lib/api/errors';
import { automationStudioApi, type CatalogItem, type Estimate, type Issue, type RuleDefinitionView, type VersionDiff, type VersionHistory } from '@/lib/api/automation-studio.api';
import {
  CONDITION_FIELDS,
  EXPRESSION_KEY,
  MANUAL_KEY,
  SCHEDULE_KEY,
  formatMinor,
  simpleModeBlockers,
  type Capability,
  type ConditionFieldSpec,
  type DefinitionNode,
  type JsonObject,
  type JsonValue,
  type WorkflowDefinition,
} from '@/lib/automations/studio';
import {
  NODE_H,
  NODE_W,
  PORT_LABEL,
  addNode,
  autoLayout,
  bounds,
  conditionFieldsAt,
  connect,
  disconnect,
  edgePath,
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
  removeNode,
  sameDefinition,
  setEdgePort,
  setRuntime,
  undo as undoHistory,
  updateNode,
  variablesAt,
  zoomAt,
  type History,
  type PlacedIssue,
  type Recovery,
  type Viewport,
} from '@/lib/automations/graph';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';
import { ConditionRow, FieldError, FieldInput, INPUT, ScheduleEditor, classText, costText, setOrDrop, type Pickers } from './AutomationBuilder';

const capId = (r: { key: string; version: number }) => `${r.key}@${r.version}`;
const humanize = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');
const isObj = (v: unknown): v is JsonObject => typeof v === 'object' && v !== null && !Array.isArray(v);
const SMALL = 'h-8 rounded-md border border-input-border bg-input px-2 text-xs text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60';

type Selection = { kind: 'node' | 'edge'; id: string } | null;
type Banner = { tone: 'error' | 'info' | 'success' | 'conflict'; text: string; link?: { href: string; label: string } } | null;

const KIND_TAG: Record<string, string> = { TRIGGER: 'When', CONDITION: 'If', ACTION: 'Do' };
const groupOf = (c: Capability) => (c.kind === 'TRIGGER' ? 'Triggers' : c.kind === 'CONDITION' ? 'Branches' : c.key.startsWith('flow.') ? 'Flow' : 'Actions');
const GROUPS = ['Triggers', 'Branches', 'Flow', 'Actions'] as const;

/**
 * Canvas editor for the same Studio definition the simple builder edits. Layout (positions, names, viewport) is
 * saved with the draft but never changes what runs; the server validates, publishes and runs the definition.
 */
export function AdvancedBuilder({ ruleId }: { ruleId: string | null }) {
  const router = useRouter();
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const canManage = hasPermission('automation.manage');

  const [caps, setCaps] = useState<Map<string, Capability>>(new Map());
  const [pickers, setPickers] = useState<Pickers>({ task_status: [], user: [], department: [], project: [], task_list: [], report: [] });
  const [callable, setCallable] = useState<CatalogItem[]>([]);
  const [view, setView] = useState<RuleDefinitionView | null>(null);
  const [name, setName] = useState('');
  const [def, setDef] = useState<WorkflowDefinition | null>(null);
  const [revision, setRevision] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [history, setHistory] = useState<History>(emptyHistory());
  const [selection, setSelection] = useState<Selection>(null);
  const [viewport, setViewport] = useState<Viewport>({ x: 40, y: 40, zoom: 1 });
  const [issues, setIssues] = useState<PlacedIssue[]>([]);
  const [banner, setBanner] = useState<Banner>(null);
  const [saving, setSaving] = useState<'save' | 'check' | 'publish' | null>(null);
  const [loading, setLoading] = useState(true);
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [estimateError, setEstimateError] = useState<string | null>(null);
  const [recovery, setRecovery] = useState<Recovery | null>(null);
  const [addAfter, setAddAfter] = useState<{ nodeId: string; port: string } | null>(null);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [versionsOpen, setVersionsOpen] = useState(false);
  const [announce, setAnnounce] = useState('');
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const paletteRef = useRef<HTMLInputElement | null>(null);
  const loadedFor = useRef<string | null>(null);
  const lastKeyMove = useRef<{ id: string; t: number } | null>(null);

  const readOnly = !canManage || view?.engine === 'LEGACY';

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
      const [taskLists, reports] = await Promise.all([
        automationStudioApi.taskLists(projects).catch(() => []),
        automationStudioApi.reports(activeWorkspaceId).catch(() => []),
      ]);
      setPickers({ task_status: statuses, user: members, department: departments, project: projects, task_list: taskLists, report: reports });
      setCallable((catalog?.items || []).filter((i) => i.engine === 'STUDIO_V1' && i.activeVersion > 0 && i.trigger?.key === MANUAL_KEY && i.id !== ruleId));
      if (d && d.workspaceId !== activeWorkspaceId) {
        setBanner({ tone: 'info', text: 'This automation belongs to another workspace. Switch back to it to edit.', link: { href: '/automations', label: 'Back to automations' } });
        setDef(null);
        return;
      }
      const source =
        d?.draft?.definition ??
        d?.published?.definition ??
        emptyAdvancedDefinition(capMap.get('automations.trigger.manual@1') ?? Array.from(capMap.values()).find((c) => c.kind === 'TRIGGER'), activeWorkspace?.timezone || undefined);
      const placed = source.nodes.every((n) => n.x === undefined && n.y === undefined) || source.nodes.every((n) => (n.x ?? 0) === 0 && (n.y ?? 0) === 0) ? autoLayout(source) : source;
      setView(d);
      setName(d?.name ?? '');
      setRevision(d?.draft?.revision ?? 0);
      setDef(placed);
      setHistory(emptyHistory());
      setSelection(null);
      setIssues(placeIssues(placed, (d?.draft?.issues || []) as Issue[]));
      setDirty(false);
      const vp = isObj(source.presentation?.viewport) ? (source.presentation?.viewport as unknown as Viewport) : null;
      const el = canvasRef.current;
      setViewport(vp && typeof vp.zoom === 'number' ? vp : fitViewport(placed, el?.clientWidth || 900, el?.clientHeight || 560));
      loadedFor.current = activeWorkspaceId;
      // Local recovery copy from an earlier session that was never saved
      try {
        const r = parseRecovery(window.localStorage.getItem(recoveryKey(ruleId, activeWorkspaceId)));
        setRecovery(r && !sameDefinition(r.definition, source) ? r : null);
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

  // Unsaved work: keep a local copy (recovery after a crash or closed tab) and warn before leaving
  useEffect(() => {
    if (!dirty || !def || !activeWorkspaceId) return;
    const t = setTimeout(() => {
      try {
        const copy: Recovery = { ruleId, baseRevision: revision, savedAt: new Date().toISOString(), name, definition: def };
        window.localStorage.setItem(recoveryKey(ruleId, activeWorkspaceId), JSON.stringify(copy));
      } catch {
        /* storage unavailable: nothing to keep */
      }
    }, 600);
    return () => clearTimeout(t);
  }, [dirty, def, name, revision, ruleId, activeWorkspaceId]);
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

  // ----- estimate (preview only)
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
    }, 500);
    return () => clearTimeout(t);
  }, [activeWorkspaceId, def]);

  // ----- editing with undo
  const change = useCallback(
    (fn: (d: WorkflowDefinition) => WorkflowDefinition, message?: string, coalesceKey?: string) => {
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
      setDirty(true);
      if (message) setAnnounce(message);
    },
    [readOnly],
  );
  const undo = useCallback(() => {
    if (!def) return;
    const r = undoHistory(history, def);
    if (!r) return;
    setHistory(r.h);
    setDef(r.def);
    setDirty(true);
    setAnnounce('Undone');
  }, [def, history]);
  const redo = useCallback(() => {
    if (!def) return;
    const r = redoHistory(history, def);
    if (!r) return;
    setHistory(r.h);
    setDef(r.def);
    setDirty(true);
    setAnnounce('Redone');
  }, [def, history]);

  const titleOf = useCallback((n: DefinitionNode) => n.name || caps.get(capId(n.capability))?.title || n.capability.key, [caps]);

  const addFromPalette = (c: Capability, dropAt?: { x: number; y: number }) => {
    if (!def || readOnly) return;
    if (c.kind === 'TRIGGER') {
      const t = def.nodes.find((n) => n.kind === 'TRIGGER');
      if (t) {
        change(
          (d) =>
            updateNode(d, t.id, {
              capability: { key: c.key, version: c.version },
              config:
                c.key === SCHEDULE_KEY
                  ? { timezone: activeWorkspace?.timezone || 'UTC', schedule: { kind: 'RECURRING', every: 'DAY', interval: 1, at: '09:00' } }
                  : c.key === MANUAL_KEY
                    ? { resourceType: 'TASK' }
                    : {},
              ...(dropAt ? { x: Math.round(dropAt.x), y: Math.round(dropAt.y) } : {}),
            }),
          `Trigger changed to ${c.title}`,
        );
        setSelection({ kind: 'node', id: t.id });
        return;
      }
    }
    const anchor = dropAt ? null : addAfter ?? (selection?.kind === 'node' ? firstFreePort(def, selection.id) : null);
    const el = canvasRef.current;
    const center = dropAt ?? { x: ((el?.clientWidth || 800) / 2 - viewport.x) / viewport.zoom - NODE_W / 2, y: ((el?.clientHeight || 500) / 2 - viewport.y) / viewport.zoom - NODE_H / 2 };
    let created = '';
    change((d) => {
      const r = addNode(d, c, anchor ? { after: anchor, timezone: activeWorkspace?.timezone || undefined } : { at: center, timezone: activeWorkspace?.timezone || undefined });
      created = r.id;
      return r.def;
    }, anchor ? `Added ${c.title} after ${titleOf(def.nodes.find((n) => n.id === anchor.nodeId) as DefinitionNode)} (${PORT_LABEL[anchor.port] ?? anchor.port})` : `Added ${c.title}`);
    setAddAfter(null);
    setTimeout(() => {
      if (created) {
        setSelection({ kind: 'node', id: created });
        document.getElementById(`adv-node-${created}`)?.focus();
      }
    }, 0);
  };

  const firstFreePort = (d: WorkflowDefinition, nodeId: string) => {
    const n = d.nodes.find((x) => x.id === nodeId);
    if (!n) return null;
    const ports = portsFor(n, caps.get(capId(n.capability)));
    const free = ports.find((p) => !d.edges.some((e) => e.from === nodeId && (e.port ?? 'next') === p)) ?? ports[0];
    return { nodeId, port: free };
  };

  const doConnect = (from: string, port: string, to: string) => {
    if (!def) return;
    const r = connect(def, from, port, to);
    if ('error' in r) {
      setAnnounce(r.error);
      setBanner({ tone: 'info', text: r.error });
      return;
    }
    change(() => r.def, `Connected ${PORT_LABEL[port] ?? port} to ${titleOf(def.nodes.find((n) => n.id === to) as DefinitionNode)}`);
  };

  const removeSelected = () => {
    if (!def || !selection) return;
    if (selection.kind === 'edge') {
      change((d) => disconnect(d, selection.id), 'Connection removed');
      setSelection(null);
      return;
    }
    const n = def.nodes.find((x) => x.id === selection.id);
    if (!n || n.kind === 'TRIGGER') return;
    change((d) => removeNode(d, n.id), `Removed ${titleOf(n)}. Undo with Ctrl+Z.`);
    setSelection(null);
  };

  const fit = useCallback(() => {
    if (!def) return;
    const el = canvasRef.current;
    setViewport(fitViewport(def, el?.clientWidth || 900, el?.clientHeight || 560));
  }, [def]);
  const zoomBy = (factor: number) => {
    const el = canvasRef.current;
    setViewport((v) => zoomAt(v, factor, (el?.clientWidth || 800) / 2, (el?.clientHeight || 500) / 2));
  };
  const layout = () => {
    change((d) => autoLayout(d), 'Arranged automatically. Only positions changed.');
    setTimeout(fit, 0);
  };

  // ----- save / check / publish
  const issuesOf = (err: unknown): Issue[] => {
    if (!(err instanceof ApiError)) return [];
    const e = err.errors as { fieldIssues?: Issue[] } | undefined;
    return Array.isArray(e?.fieldIssues) ? e.fieldIssues : [];
  };
  const withViewport = (d: WorkflowDefinition): WorkflowDefinition => ({ ...d, presentation: { ...(d.presentation || {}), builder: (d.presentation?.builder as JsonValue) ?? 'WEB', viewport: { x: viewport.x, y: viewport.y, zoom: viewport.zoom } } });

  const save = async (): Promise<{ id: string; revision: number } | null> => {
    if (!activeWorkspaceId || !def) return null;
    if (!name.trim()) {
      setBanner({ tone: 'error', text: 'Give the automation a name' });
      document.getElementById('adv-name')?.focus();
      return null;
    }
    const body = withViewport(def);
    try {
      if (!ruleId) {
        const created = await automationStudioApi.create(activeWorkspaceId, { name: name.trim(), definition: body });
        setDirty(false);
        clearRecovery();
        router.replace(`/automations/${created.ruleId}/advanced`);
        return { id: created.ruleId, revision: created.draft?.revision ?? 1 };
      }
      const r = await automationStudioApi.saveDraft(ruleId, body, revision, { name: name.trim() });
      const rev = r.draft?.revision ?? revision + 1;
      setRevision(rev);
      setDirty(false);
      clearRecovery();
      setIssues(placeIssues(def, r.issues || []));
      return { id: ruleId, revision: rev };
    } catch (err) {
      if (err instanceof ApiError && err.code === 'AUTOMATION_DRAFT_CONFLICT') {
        setBanner({ tone: 'conflict', text: 'Someone else saved this automation after you opened it. Your changes are still here.' });
      } else {
        setIssues(placeIssues(def, issuesOf(err)));
        setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'The draft was not saved' });
      }
      return null;
    }
  };

  const onSave = async () => {
    setSaving('save');
    const r = await save();
    setSaving(null);
    if (r && ruleId) setBanner({ tone: 'success', text: 'Draft saved' });
  };

  const onCheck = async () => {
    if (!def || !activeWorkspaceId) return;
    setSaving('check');
    try {
      const r = ruleId ? await automationStudioApi.publishCheck(ruleId, def) : await automationStudioApi.validate(activeWorkspaceId, def, 'PUBLISH');
      setIssues(placeIssues(def, r.issues));
      const errors = r.issues.filter((i) => i.severity !== 'WARNING').length;
      setBanner(r.valid ? { tone: 'success', text: `Ready to publish${r.issues.length ? `, with ${r.issues.length} note${r.issues.length === 1 ? '' : 's'}` : ''}.` } : { tone: 'error', text: `${errors} problem${errors === 1 ? '' : 's'} to fix before publishing. They are marked on the canvas.` });
    } catch (err) {
      setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'The check failed' });
    } finally {
      setSaving(null);
    }
  };

  const onPublish = async () => {
    if (!def) return;
    setSaving('publish');
    try {
      const saved = dirty || !ruleId || revision === 0 ? await save() : { id: ruleId, revision };
      if (!saved) return;
      const r = await automationStudioApi.publish(saved.id, saved.revision);
      if (ruleId) await load();
      setBanner({ tone: 'success', text: `Published as v${r.version}. Runs already in progress keep their version.${r.warnings.length ? ` ${r.warnings.map((w) => w.message).join(' ')}` : ''}`, link: { href: '/automations', label: 'See runs on the dashboard' } });
    } catch (err) {
      setIssues(placeIssues(def, issuesOf(err)));
      const e = err instanceof ApiError ? err : null;
      setBanner({ tone: 'error', text: `${err instanceof Error ? err.message : 'Publishing failed'} Your draft is kept.`, ...(e?.code === 'AUTOMATION_ACTIVE_LIMIT_REACHED' ? { link: { href: '/billing', label: 'Review your plan' } } : {}) });
    } finally {
      setSaving(null);
    }
  };

  const keepMine = async () => {
    if (!ruleId) return;
    const latest = await automationStudioApi.definition(ruleId);
    setRevision(latest.draft?.revision ?? 0);
    setBanner({ tone: 'info', text: 'You now edit on top of the latest saved version. Save again to keep your changes.' });
  };

  const restoreRecovery = () => {
    if (!recovery || !def) return;
    setHistory((h) => record(h, def));
    setDef(recovery.definition);
    if (recovery.name) setName(recovery.name);
    // Edits were made on top of this revision; saving tells the user if someone saved since
    setRevision(recovery.baseRevision);
    setDirty(true);
    setRecovery(null);
    setBanner({ tone: 'info', text: recovery.baseRevision === (view?.draft?.revision ?? 0) ? 'Unsaved changes restored. Save to keep them.' : 'Unsaved changes restored. The draft was saved by someone since; saving will ask whose version to keep.' });
  };

  // ----- keyboard (editor-wide)
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      const root = document.getElementById('advanced-builder');
      if (!root || !root.contains(document.activeElement)) return;
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      const typing = ['input', 'textarea', 'select'].includes(tag);
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === 's') {
        e.preventDefault();
        if (!readOnly) void onSave();
      } else if (!typing && !mod) {
        if (e.key === 'a') {
          e.preventDefault();
          paletteRef.current?.focus();
        } else if (e.key === 'f') fit();
        else if (e.key === 'l' && !readOnly) layout();
        else if (e.key === '+' || e.key === '=') zoomBy(1.2);
        else if (e.key === '-') zoomBy(1 / 1.2);
        else if (e.key === 'Escape') {
          setSelection(null);
          setAddAfter(null);
        }
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  });

  const nodeKeys = (e: React.KeyboardEvent, n: DefinitionNode) => {
    const step = e.shiftKey ? 40 : 8;
    const d = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (d && !readOnly) {
      e.preventDefault();
      change((x) => {
        const cur = x.nodes.find((m) => m.id === n.id);
        return cur ? moveNode(x, n.id, (cur.x ?? 0) + d[0], (cur.y ?? 0) + d[1]) : x;
      }, undefined, `move:${n.id}`);
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && !readOnly && n.kind !== 'TRIGGER') {
      e.preventDefault();
      change((x) => removeNode(x, n.id), `Removed ${titleOf(n)}. Undo with Ctrl+Z.`);
      setSelection(null);
    } else if (e.key === 'c' && !readOnly) {
      e.preventDefault();
      setSelection({ kind: 'node', id: n.id });
      setTimeout(() => document.getElementById(`adv-connect-${n.id}`)?.focus(), 0);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      setSelection({ kind: 'node', id: n.id });
    }
  };

  const focusIssue = (i: PlacedIssue) => {
    if (i.nodeId) {
      setSelection({ kind: 'node', id: i.nodeId });
      const n = def?.nodes.find((x) => x.id === i.nodeId);
      const el = canvasRef.current;
      if (n && el) setViewport((v) => ({ ...v, x: Math.round(el.clientWidth / 2 - ((n.x ?? 0) + NODE_W / 2) * v.zoom), y: Math.round(el.clientHeight / 2 - ((n.y ?? 0) + NODE_H / 2) * v.zoom) }));
      setTimeout(() => {
        const target = (i.field && (document.getElementById(`adv-${i.nodeId}-${i.field.replace('runtime.', 'rt-')}`) || document.getElementById(`adv-${i.nodeId}-${i.field}`))) || document.getElementById(`adv-node-${i.nodeId}`);
        target?.focus();
      }, 50);
    } else if (i.edgeId) {
      setSelection({ kind: 'edge', id: i.edgeId });
    } else {
      setSelection(null);
      setTimeout(() => {
        const target = i.field?.startsWith('scope') ? document.getElementById('adv-scope-id') || document.getElementById('adv-scope') : document.getElementById('adv-failure-policy') || document.getElementById('adv-scope');
        target?.focus();
      }, 50);
    }
  };

  // ----- render
  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-10 w-64 rounded-lg" />
        <Skeleton className="h-[520px] rounded-xl" />
      </div>
    );
  }
  if (!def) {
    return banner ? <BannerBox banner={banner} /> : null;
  }
  const blockers = simpleModeBlockers(def);
  const errorCount = issues.filter((i) => i.severity === 'ERROR').length;
  const selectedNode = selection?.kind === 'node' ? def.nodes.find((n) => n.id === selection.id) ?? null : null;
  const selectedEdge = selection?.kind === 'edge' ? def.edges.find((e) => e.id === selection.id) ?? null : null;

  return (
    <div id="advanced-builder" className="space-y-4">
      <div className="flex flex-col justify-between gap-3 border-b border-border pb-4 lg:flex-row lg:items-end">
        <div className="min-w-0">
          <Link href="/automations" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Automations
          </Link>
          <div className="mt-1 flex items-center gap-2">
            <label htmlFor="adv-name" className="sr-only">Name</label>
            <input id="adv-name" value={name} disabled={readOnly} onChange={(e) => { setName(e.target.value); setDirty(true); }} placeholder="Name this automation" maxLength={120} className="min-w-0 flex-1 rounded-md bg-transparent px-1 text-xl font-medium tracking-tight text-foreground focus:outline-none focus:ring-2 focus:ring-ring" />
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {view && <Badge variant={view.status === 'ACTIVE' ? 'success' : view.status === 'PAUSED' ? 'warning' : 'secondary'}>{humanize(view.status)}</Badge>}
            <span className="font-mono tabular-nums">{view && view.activeVersion > 0 ? `v${view.activeVersion} live` : 'not published'}</span>
            <span>· advanced builder</span>
            {dirty && <span>· unsaved changes</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {ruleId && (
            blockers.length === 0 ? (
              <Link href={`/automations/${ruleId}`} onClick={(e) => { if (dirty && !window.confirm('Leave without saving? Save first to keep these changes.')) e.preventDefault(); }} className="inline-flex h-8 items-center rounded-lg px-3 text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground">
                Simple mode
              </Link>
            ) : (
              <span className="inline-flex h-8 cursor-help items-center rounded-lg px-3 text-[13px] text-muted-foreground/70" title={`Simple mode cannot edit this graph: ${blockers.join(' ')}`}>
                Simple mode unavailable
              </span>
            )
          )}
          {ruleId && (
            <Button variant="ghost" size="sm" onClick={() => setVersionsOpen(true)}>
              <HistoryIcon className="h-3.5 w-3.5" aria-hidden="true" />
              History
            </Button>
          )}
          {!readOnly && (
            <>
              <Button variant="outline" size="sm" onClick={onCheck} loading={saving === 'check'} disabled={Boolean(saving)}>Check</Button>
              <Button variant="outline" size="sm" onClick={onSave} loading={saving === 'save'} disabled={Boolean(saving) || (!dirty && Boolean(ruleId))}>Save draft</Button>
              <Button size="sm" onClick={onPublish} loading={saving === 'publish'} disabled={Boolean(saving)}>Publish</Button>
            </>
          )}
        </div>
      </div>

      {recovery && (
        <div role="status" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm">
          <span className="text-foreground">Unsaved changes from {new Date(recovery.savedAt).toLocaleString()} were kept on this device.</span>
          <span className="flex gap-2">
            <Button size="sm" variant="outline" onClick={restoreRecovery}>Restore them</Button>
            <Button size="sm" variant="ghost" onClick={clearRecovery}>Discard</Button>
          </span>
        </div>
      )}
      {banner && <BannerBox banner={banner} onReload={() => { if (!dirty || window.confirm('Load the saved version? Your unsaved changes here will be replaced.')) void load(); }} onKeepMine={keepMine} />}
      {!canManage && <p className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted-foreground">You can look at this automation. Changing it needs the Manage automations permission.</p>}
      {view?.engine === 'LEGACY' && <p className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted-foreground">This is a classic rule. Move it to Studio from the simple editor to change it here.</p>}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[220px_minmax(0,1fr)_340px]">
        {/* Palette */}
        <aside aria-label="Steps you can add" className="order-2 rounded-xl border border-border bg-surface p-3 xl:order-1">
          <label htmlFor="adv-palette" className="text-xs font-medium text-foreground">Add a step <kbd className="ml-1 rounded border border-border px-1 font-mono text-[10px] text-muted-foreground">A</kbd></label>
          <input id="adv-palette" ref={paletteRef} value={paletteQuery} onChange={(e) => setPaletteQuery(e.target.value)} placeholder="Search steps" className={cn(INPUT, 'mt-1.5 h-8')} disabled={readOnly} />
          {addAfter && (
            <p className="mt-2 flex items-center justify-between gap-2 rounded-md bg-muted px-2 py-1 text-[11px] text-foreground">
              <span>After {titleOf(def.nodes.find((n) => n.id === addAfter.nodeId) as DefinitionNode)} · {PORT_LABEL[addAfter.port] ?? addAfter.port}</span>
              <button type="button" aria-label="Stop adding after this step" onClick={() => setAddAfter(null)}><X className="h-3 w-3" aria-hidden="true" /></button>
            </p>
          )}
          <div className="mt-2 max-h-[520px] space-y-3 overflow-auto pr-1">
            {GROUPS.map((g) => {
              const items = Array.from(caps.values()).filter((c) => groupOf(c) === g && !c.key.startsWith('automations.legacy.') && (`${c.title} ${c.description}`.toLowerCase().includes(paletteQuery.toLowerCase())));
              if (!items.length) return null;
              return (
                <div key={g}>
                  <p className="mb-1 text-[11px] text-muted-foreground">{g === 'Triggers' ? 'Triggers (replaces the current one)' : g}</p>
                  <ul className="space-y-0.5">
                    {items.map((c) => {
                      const canAdd = !readOnly && c.availability.state === 'AVAILABLE';
                      return (
                        <li key={c.id}>
                          <button
                            type="button"
                            draggable={canAdd}
                            disabled={!canAdd}
                            onDragStart={(e) => {
                              if (!canAdd) return;
                              e.dataTransfer.setData('application/x-automation-capability', c.id);
                              e.dataTransfer.setData('text/plain', c.id);
                              e.dataTransfer.effectAllowed = 'copy';
                            }}
                            onClick={() => addFromPalette(c)}
                            title={c.availability.state !== 'AVAILABLE' ? `Not available: ${c.availability.reasons.map(humanize).join(', ')}` : `${c.description} (Click or drag onto canvas)`}
                            className="w-full cursor-grab rounded-md px-2 py-1.5 text-left text-[13px] text-foreground hover:bg-muted focus:outline-none focus:ring-2 focus:ring-ring active:cursor-grabbing disabled:cursor-not-allowed disabled:opacity-50"
                          >
                            {c.title}
                            {c.billing.mode === 'PER_USE' && <span className="ml-1 text-[10px] text-muted-foreground">paid</span>}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>
        </aside>

        {/* Canvas */}
        <section className="order-1 space-y-2 xl:order-2" aria-label="Workflow canvas">
          <div role="toolbar" aria-label="Canvas controls" aria-controls="adv-canvas-surface" className="flex flex-wrap items-center gap-1">
            <Button variant="ghost" size="sm" onClick={undo} disabled={readOnly || !history.past.length} aria-label="Undo (Ctrl+Z)"><Undo2 className="h-4 w-4" aria-hidden="true" /></Button>
            <Button variant="ghost" size="sm" onClick={redo} disabled={readOnly || !history.future.length} aria-label="Redo (Ctrl+Shift+Z)"><Redo2 className="h-4 w-4" aria-hidden="true" /></Button>
            <span role="separator" aria-orientation="vertical" className="mx-1 h-5 border-l border-border" />
            <Button variant="ghost" size="sm" onClick={() => zoomBy(1 / 1.2)} aria-label="Zoom out"><Minus className="h-4 w-4" aria-hidden="true" /></Button>
            <span className="w-12 text-center font-mono text-xs tabular-nums text-muted-foreground">{Math.round(viewport.zoom * 100)}%</span>
            <Button variant="ghost" size="sm" onClick={() => zoomBy(1.2)} aria-label="Zoom in"><Plus className="h-4 w-4" aria-hidden="true" /></Button>
            <Button variant="ghost" size="sm" onClick={fit}><Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />Fit</Button>
            {!readOnly && <Button variant="ghost" size="sm" onClick={layout}><Network className="h-3.5 w-3.5" aria-hidden="true" />Arrange</Button>}
            {selection && !readOnly && !(selectedNode?.kind === 'TRIGGER') && (
              <Button variant="ghost" size="sm" onClick={removeSelected}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" />Remove</Button>
            )}
            <span className="ml-auto text-xs text-muted-foreground">
              {errorCount > 0 ? <span className="text-destructive">{errorCount} to fix</span> : issues.length ? `${issues.length} note${issues.length === 1 ? '' : 's'}` : null}
            </span>
          </div>
          <Canvas
            canvasRef={canvasRef}
            def={def}
            caps={caps}
            viewport={viewport}
            setViewport={setViewport}
            selection={selection}
            setSelection={setSelection}
            issues={issues}
            readOnly={readOnly}
            titleOf={titleOf}
            onMove={(id, x, y) => change((d) => moveNode(d, id, x, y), undefined, `drag:${id}`)}
            onConnect={doConnect}
            onNodeKey={nodeKeys}
            onDropCapability={(capabilityId, worldPos) => {
              const found = caps.get(capabilityId);
              if (found && found.availability.state === 'AVAILABLE') {
                addFromPalette(found, { x: worldPos.x - NODE_W / 2, y: worldPos.y - NODE_H / 2 });
              }
            }}
            onPortActivate={(nodeId, port) => {
              setAddAfter({ nodeId, port });
              setAnnounce(`Choose a step to add after ${PORT_LABEL[port] ?? port}`);
              paletteRef.current?.focus();
            }}
          />
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">Keyboard</summary>
            <p className="mt-1 leading-relaxed">
              Drag steps from the left onto the canvas, or press <b>A</b> to pick with the keyboard. Tab moves between steps. Arrow keys move the focused step (Shift for larger steps). <b>C</b> connects it to another step, <b>Delete</b> removes it, a port button adds a step after that exit. <b>F</b> fits the view, <b>L</b> arranges, <b>+</b>/<b>−</b> zoom, Ctrl+Z / Ctrl+Shift+Z undo and redo, Ctrl+S saves. Drag the background to pan; Ctrl + scroll zooms.
            </p>
          </details>
        </section>

        {/* Inspector */}
        <aside className="order-3 space-y-4">
          <div className="rounded-xl border border-border bg-surface p-4">
            {selectedNode ? (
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
                onAddAfter={(port) => {
                  setAddAfter({ nodeId: selectedNode.id, port });
                  setAnnounce(`Choose a step to add after ${PORT_LABEL[port] ?? port}`);
                  paletteRef.current?.focus();
                }}
                onSelect={setSelection}
                onRemove={removeSelected}
              />
            ) : selectedEdge ? (
              <EdgeInspector def={def} edge={selectedEdge} caps={caps} readOnly={readOnly} titleOf={titleOf} change={change} onRemove={removeSelected} issues={issues.filter((i) => i.edgeId === selectedEdge.id)} />
            ) : (
              <WorkflowSettings def={def} pickers={pickers} readOnly={readOnly} change={change} issues={issues.filter((i) => !i.nodeId && !i.edgeId)} />
            )}
          </div>
          <IssueList issues={issues} def={def} titleOf={titleOf} onFocus={focusIssue} />
          <CostBox estimate={estimate} error={estimateError} def={def} titleOf={titleOf} />
        </aside>
      </div>
      <p className="sr-only" aria-live="polite">{announce}</p>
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
    </div>
  );
}

// ---------------------------------------------------------------- canvas

function Canvas({
  canvasRef,
  def,
  caps,
  viewport,
  setViewport,
  selection,
  setSelection,
  issues,
  readOnly,
  titleOf,
  onMove,
  onConnect,
  onNodeKey,
  onDropCapability,
  onPortActivate,
}: {
  canvasRef: React.MutableRefObject<HTMLDivElement | null>;
  def: WorkflowDefinition;
  caps: Map<string, Capability>;
  viewport: Viewport;
  setViewport: React.Dispatch<React.SetStateAction<Viewport>>;
  selection: Selection;
  setSelection: (s: Selection) => void;
  issues: PlacedIssue[];
  readOnly: boolean;
  titleOf: (n: DefinitionNode) => string;
  onMove: (id: string, x: number, y: number) => void;
  onConnect: (from: string, port: string, to: string) => void;
  onNodeKey: (e: React.KeyboardEvent, n: DefinitionNode) => void;
  onDropCapability: (capabilityId: string, worldPos: { x: number; y: number }) => void;
  onPortActivate: (nodeId: string, port: string) => void;
}) {
  const drag = useRef<{ kind: 'pan' | 'node' | 'wire'; id?: string; port?: string; sx: number; sy: number; ox: number; oy: number; moved: boolean } | null>(null);
  const [wire, setWire] = useState<{ from: string; port: string; x: number; y: number } | null>(null);
  const [dropActive, setDropActive] = useState(false);
  const byId = useMemo(() => new Map(def.nodes.map((n) => [n.id, n])), [def.nodes]);

  // Ctrl/Cmd + wheel (and trackpad pinch) zooms; plain wheel pans. Non-passive so the page does not scroll.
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

  const onPointerMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.sx;
    const dy = e.clientY - d.sy;
    if (Math.abs(dx) + Math.abs(dy) > 3) d.moved = true;
    if (d.kind === 'pan') setViewport((v) => ({ ...v, x: d.ox + dx, y: d.oy + dy }));
    else if (d.kind === 'node' && d.id && d.moved) onMove(d.id, d.ox + dx / viewport.zoom, d.oy + dy / viewport.zoom);
    else if (d.kind === 'wire' && d.id && d.port) {
      const w = toWorld(e.clientX, e.clientY);
      setWire({ from: d.id, port: d.port, x: w.x, y: w.y });
    }
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (d?.kind === 'wire' && d.id && d.port) {
      setWire(null);
      const target = (document.elementFromPoint(e.clientX, e.clientY) as HTMLElement | null)?.closest('[data-node-id]') as HTMLElement | null;
      const to = target?.dataset.nodeId;
      if (to && to !== d.id) onConnect(d.id, d.port, to);
      else if (!d.moved) onPortActivate(d.id, d.port);
    }
    if (d?.kind === 'pan' && !d.moved) setSelection(null);
  };

  const issueCount = (id: string) => issues.filter((i) => i.nodeId === id && i.severity === 'ERROR').length;
  const warnCount = (id: string) => issues.filter((i) => i.nodeId === id && i.severity === 'WARNING').length;
  const b = bounds(def);

  return (
    <div className="relative">
      <div
        id="adv-canvas-surface"
        ref={canvasRef}
        className={cn(
          'relative h-[560px] touch-none select-none overflow-hidden rounded-xl border bg-background [-webkit-user-select:none] [background-image:radial-gradient(hsl(var(--border))_1px,transparent_1px)] [background-size:16px_16px]',
          dropActive ? 'border-primary ring-2 ring-primary/30' : 'border-border',
        )}
        onPointerDown={(e) => {
          if (e.button !== 0) return;
          if ((e.target as HTMLElement).closest('[data-node-id],[data-port],[data-edge]')) return;
          drag.current = { kind: 'pan', sx: e.clientX, sy: e.clientY, ox: viewport.x, oy: viewport.y, moved: false };
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
        }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onDragOver={(e) => {
          if (readOnly) return;
          if (e.dataTransfer.types.includes('application/x-automation-capability') || e.dataTransfer.types.includes('text/plain')) {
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
          if (readOnly) return;
          const capKeyId = e.dataTransfer.getData('application/x-automation-capability') || e.dataTransfer.getData('text/plain');
          if (!capKeyId) return;
          e.preventDefault();
          onDropCapability(capKeyId, toWorld(e.clientX, e.clientY));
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
              const p = edgePath(from, to, idx, ports.length);
              const selected = selection?.kind === 'edge' && selection.id === e.id;
              const bad = issues.some((i) => i.edgeId === e.id && i.severity === 'ERROR');
              const port = e.port ?? 'next';
              return (
                <g key={e.id}>
                  <path d={p.d} fill="none" stroke="transparent" strokeWidth={14} className="pointer-events-auto cursor-pointer" data-edge={e.id} onPointerDown={(ev) => { ev.stopPropagation(); setSelection({ kind: 'edge', id: e.id }); }} />
                  <path d={p.d} fill="none" className={cn(bad ? 'stroke-destructive' : selected ? 'stroke-primary' : port === 'false' || port === 'timeout' || port === 'rejected' || port === 'failed' || port === 'fallback' ? 'stroke-muted-foreground' : 'stroke-foreground/40')} strokeWidth={selected ? 2.5 : 1.5} strokeDasharray={port === 'false' || port === 'timeout' || port === 'rejected' || port === 'failed' || port === 'fallback' ? '5 4' : undefined} />
                  <circle cx={p.tx} cy={p.ty} r={3} className="fill-foreground/50" />
                  {port !== 'next' && (
                    <text x={p.mx} y={p.my} textAnchor="middle" dominantBaseline="middle" className="fill-muted-foreground font-mono text-[10px]" paintOrder="stroke" stroke="hsl(var(--background))" strokeWidth={4}>
                      {PORT_LABEL[port] ?? port}
                    </text>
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
              return <path d={`M ${sx} ${sy} L ${wire.x} ${wire.y}`} className="stroke-primary" strokeWidth={1.5} strokeDasharray="4 3" fill="none" />;
            })()}
          </svg>
          {def.nodes.map((n) => {
            const c = caps.get(capId(n.capability));
            const ports = portsFor(n, c);
            const selected = selection?.kind === 'node' && selection.id === n.id;
            const errs = issueCount(n.id);
            const warns = warnCount(n.id);
            const unavailable = c ? c.availability.state !== 'AVAILABLE' : true;
            return (
              <div key={n.id} className="absolute" style={{ left: n.x ?? 0, top: n.y ?? 0, width: NODE_W, height: NODE_H }}>
                <button
                  type="button"
                  id={`adv-node-${n.id}`}
                  data-node-id={n.id}
                  aria-pressed={selected}
                  aria-label={`${KIND_TAG[n.kind]}: ${titleOf(n)}${errs ? `, ${errs} problem${errs === 1 ? '' : 's'}` : ''}`}
                  onPointerDown={(e) => {
                    e.stopPropagation();
                    setSelection({ kind: 'node', id: n.id });
                    if (readOnly) return;
                    drag.current = { kind: 'node', id: n.id, sx: e.clientX, sy: e.clientY, ox: n.x ?? 0, oy: n.y ?? 0, moved: false };
                    canvasRef.current?.setPointerCapture(e.pointerId);
                  }}
                  onClick={() => setSelection({ kind: 'node', id: n.id })}
                  onKeyDown={(e) => onNodeKey(e, n)}
                  className={cn(
                    'flex h-full w-full flex-col justify-center rounded-lg border bg-surface px-3 text-left shadow-sm transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    selected ? 'border-primary ring-1 ring-primary' : errs ? 'border-destructive' : 'border-border hover:border-foreground/30',
                  )}
                >
                  <span className="flex items-center gap-1.5 text-[10px] text-muted-foreground">
                    <span className="rounded border border-border px-1 font-mono uppercase">{KIND_TAG[n.kind]}</span>
                    {n.runtime?.join === 'ALL' && <span className="font-mono">join all</span>}
                    {c?.billing.mode === 'PER_USE' && <span>paid</span>}
                    {errs > 0 && <span className="ml-auto inline-flex items-center gap-0.5 text-destructive"><AlertCircle className="h-3 w-3" aria-hidden="true" />{errs}</span>}
                    {!errs && warns > 0 && <span className="ml-auto inline-flex items-center gap-0.5"><AlertTriangle className="h-3 w-3" aria-hidden="true" />{warns}</span>}
                  </span>
                  <span className={cn('mt-0.5 truncate text-[13px] font-medium', unavailable ? 'text-muted-foreground line-through' : 'text-foreground')}>{titleOf(n)}</span>
                </button>
                {!readOnly && (
                  <div className="absolute -bottom-2.5 left-0 h-5 w-full">
                    {ports.map((p, i) => (
                      <button
                        key={p}
                        type="button"
                        data-port={p}
                        aria-label={`Add or connect a step after "${titleOf(n)}" (${PORT_LABEL[p] ?? p})`}
                        title={`${PORT_LABEL[p] ?? p}: drag to a step to connect, or press to add one`}
                        onPointerDown={(e) => {
                          e.stopPropagation();
                          drag.current = { kind: 'wire', id: n.id, port: p, sx: e.clientX, sy: e.clientY, ox: 0, oy: 0, moved: false };
                          canvasRef.current?.setPointerCapture(e.pointerId);
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onPortActivate(n.id, p);
                          }
                        }}
                        style={{ left: (NODE_W * (i + 1)) / (ports.length + 1) }}
                        className="absolute flex h-5 min-w-5 -translate-x-1/2 items-center justify-center whitespace-nowrap rounded-full border border-border bg-surface px-1 font-mono text-[9px] text-muted-foreground hover:border-primary hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                      >
                        {p === 'next' ? '+' : PORT_LABEL[p] ?? p}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        {def.nodes.length <= 1 && !readOnly && (
          <p className="pointer-events-none absolute inset-x-0 bottom-6 text-center text-xs text-muted-foreground">Pick a step on the left, or press the + under the trigger.</p>
        )}
      </div>
      <Minimap def={def} viewport={viewport} canvasRef={canvasRef} setViewport={setViewport} bounds={b} selection={selection} />
    </div>
  );
}

function Minimap({
  def,
  viewport,
  canvasRef,
  setViewport,
  bounds: b,
  selection,
}: {
  def: WorkflowDefinition;
  viewport: Viewport;
  canvasRef: React.MutableRefObject<HTMLDivElement | null>;
  setViewport: React.Dispatch<React.SetStateAction<Viewport>>;
  bounds: ReturnType<typeof bounds>;
  selection: Selection;
}) {
  const W = 168;
  const H = 104;
  const el = canvasRef.current;
  const cw = el?.clientWidth || 800;
  const ch = el?.clientHeight || 560;
  // World area shown: all nodes plus the visible window
  const vx0 = -viewport.x / viewport.zoom;
  const vy0 = -viewport.y / viewport.zoom;
  const vx1 = vx0 + cw / viewport.zoom;
  const vy1 = vy0 + ch / viewport.zoom;
  const minX = Math.min(b.minX, vx0) - 40;
  const minY = Math.min(b.minY, vy0) - 40;
  const maxX = Math.max(b.maxX, vx1) + 40;
  const maxY = Math.max(b.maxY, vy1) + 40;
  const s = Math.min(W / (maxX - minX), H / (maxY - minY));
  return (
    <svg
      width={W}
      height={H}
      role="img"
      aria-label="Overview of the whole workflow. Click to move the view."
      className="absolute bottom-3 right-3 cursor-pointer rounded-md border border-border bg-surface/90"
      onClick={(e) => {
        const r = (e.currentTarget as SVGElement).getBoundingClientRect();
        const wx = (e.clientX - r.left) / s + minX;
        const wy = (e.clientY - r.top) / s + minY;
        setViewport((v) => ({ ...v, x: Math.round(cw / 2 - wx * v.zoom), y: Math.round(ch / 2 - wy * v.zoom) }));
      }}
    >
      {def.nodes.map((n) => (
        <rect key={n.id} x={((n.x ?? 0) - minX) * s} y={((n.y ?? 0) - minY) * s} width={NODE_W * s} height={NODE_H * s} rx={2} className={selection?.id === n.id ? 'fill-primary' : 'fill-muted-foreground/40'} />
      ))}
      <rect x={(vx0 - minX) * s} y={(vy0 - minY) * s} width={(vx1 - vx0) * s} height={(vy1 - vy0) * s} className="fill-transparent stroke-primary" strokeWidth={1} />
    </svg>
  );
}

// ---------------------------------------------------------------- inspector

type Change = (fn: (d: WorkflowDefinition) => WorkflowDefinition, message?: string, coalesceKey?: string) => void;

function NodeInspector({
  def,
  node,
  caps,
  pickers,
  callable,
  readOnly,
  issues,
  titleOf,
  timezone,
  change,
  onConnect,
  onAddAfter,
  onSelect,
  onRemove,
}: {
  def: WorkflowDefinition;
  node: DefinitionNode;
  caps: Map<string, Capability>;
  pickers: Pickers;
  callable: CatalogItem[];
  readOnly: boolean;
  issues: PlacedIssue[];
  titleOf: (n: DefinitionNode) => string;
  timezone?: string;
  change: Change;
  onConnect: (from: string, port: string, to: string) => void;
  onAddAfter: (port: string) => void;
  onSelect: (s: Selection) => void;
  onRemove: () => void;
}) {
  const c = caps.get(capId(node.capability));
  const fieldErr = (f: string) => issues.filter((i) => i.field === f).map((i) => i.message);
  const generalErr = issues.filter((i) => !i.field).map((i) => i.message);
  const ports = portsFor(node, c);
  const incoming = def.edges.filter((e) => e.to === node.id);
  const outgoing = def.edges.filter((e) => e.from === node.id);
  const vars = variablesAt(def, node.id, caps);
  const condFields = useMemo(() => conditionFieldsAt(def, node.id, caps), [def, node.id, caps]);
  const setConfig = (key: string, v: JsonValue | undefined) => change((d) => updateNode(d, node.id, { config: setOrDrop(node.config, key, v) }), undefined, `cfg:${node.id}:${key}`);
  const rt = (k: string) => node.runtime?.[k];
  const hasWaitPorts = Boolean(c?.ports?.includes('timeout'));
  const others = def.nodes.filter((n) => n.id !== node.id && n.kind !== 'TRIGGER');

  return (
    <div className="space-y-4">
      <div>
        <p className="text-[11px] text-muted-foreground">{KIND_TAG[node.kind]} · <span className="font-mono">{node.id}</span></p>
        <h2 className="text-sm font-medium text-foreground">{c?.title ?? node.capability.key}</h2>
        {c?.description && <p className="mt-0.5 text-xs text-muted-foreground">{c.description}</p>}
        {c && c.availability.state !== 'AVAILABLE' && <p className="mt-1 text-xs text-destructive">Not available: {c.availability.reasons.map(humanize).join(', ')}</p>}
        {!c && <p className="mt-1 text-xs text-destructive">This step is not known here. It is kept as it is.</p>}
        <FieldError messages={generalErr} />
      </div>

      <label className="block text-xs text-muted-foreground">
        Label on the canvas
        <input id={`adv-${node.id}-name`} className={cn(INPUT, 'mt-1')} disabled={readOnly} value={node.name ?? ''} maxLength={120} placeholder={c?.title} onChange={(e) => change((d) => updateNode(d, node.id, { name: e.target.value }), undefined, `name:${node.id}`)} />
      </label>

      {node.kind === 'CONDITION' && node.capability.key === EXPRESSION_KEY && (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Branch rules: continue on <b>yes</b> when</p>
          <GroupEditor value={(node.config.expression as JsonValue) ?? { op: 'AND', items: [] }} disabled={readOnly} pickers={pickers} fields={condFields} depth={0} onChange={(v) => setConfig('expression', v)} />
          <FieldError messages={fieldErr('expression')} />
        </div>
      )}
      {node.capability.key === SCHEDULE_KEY && (
        <div>
          <ScheduleEditor config={node.config} disabled={readOnly} tz={timezone} onChange={(config) => change((d) => updateNode(d, node.id, { config }), undefined, `cfg:${node.id}:schedule`)} />
          <FieldError messages={[...fieldErr('schedule'), ...fieldErr('timezone')]} />
        </div>
      )}
      {node.capability.key === 'flow.subworkflow' && (
        <div className="space-y-2">
          <label className="block text-xs text-muted-foreground">
            Automation to run
            <select id={`adv-${node.id}-ruleId`} className={cn(INPUT, 'mt-1')} disabled={readOnly} value={String(node.config.ruleId ?? '')} onChange={(e) => {
              const item = callable.find((x) => x.id === e.target.value);
              change((d) => updateNode(d, node.id, { config: item ? { ruleId: item.id, version: item.activeVersion } : {} }));
            }}>
              <option value="">Choose…</option>
              {callable.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
              {node.config.ruleId && !callable.some((i) => i.id === node.config.ruleId) && <option value={String(node.config.ruleId)}>Another automation</option>}
            </select>
          </label>
          {node.config.ruleId && (
            <label className="block text-xs text-muted-foreground">
              Pinned version (runs keep this exact version)
              <select id={`adv-${node.id}-version`} className={cn(INPUT, 'mt-1')} disabled={readOnly} value={String(node.config.version ?? '')} onChange={(e) => setConfig('version', Number(e.target.value))}>
                {Array.from({ length: callable.find((i) => i.id === node.config.ruleId)?.activeVersion ?? Number(node.config.version ?? 1) }, (_, k) => k + 1).reverse().map((v) => <option key={v} value={v}>v{v}</option>)}
              </select>
            </label>
          )}
          <FieldError messages={[...fieldErr('ruleId'), ...fieldErr('version')]} />
          <p className="text-[11px] text-muted-foreground">The called automation receives this run&apos;s task, if it has one. Calls nest at most 3 deep and may not loop.</p>
        </div>
      )}
      {node.kind === 'TRIGGER' && node.capability.key !== SCHEDULE_KEY ? (
        <div className="space-y-3">
          {(c?.inputs || []).filter((f) => f.type !== 'object[]').map((f) => (
            <FieldInput key={f.name} idPrefix={`adv-${node.id}`} field={f} value={node.config[f.name]} disabled={readOnly} pickers={pickers} variables={[]} errors={fieldErr(f.name)} onChange={(v) => setConfig(f.name, v)} />
          ))}
          <p className="text-[11px] text-muted-foreground">Use a step from “Triggers” on the left to change what starts this automation.</p>
        </div>
      ) : node.kind === 'ACTION' && !['flow.subworkflow'].includes(node.capability.key) ? (
        <div className="space-y-3">
          {(c?.inputs || []).map((f) => (
            <FieldInput key={f.name} idPrefix={`adv-${node.id}`} field={f} value={node.config[f.name]} disabled={readOnly} pickers={pickers} variables={f.allowVariables ? vars : []} errors={fieldErr(f.name)} onChange={(v) => setConfig(f.name, v)} />
          ))}
        </div>
      ) : null}

      {node.kind === 'ACTION' && (
        <fieldset className="space-y-2 border-t border-border pt-3">
          <legend className="text-xs font-medium text-foreground">How this step runs</legend>
          <div className="grid grid-cols-2 gap-2">
            <label className="text-[11px] text-muted-foreground">
              Attempts
              <input id={`adv-${node.id}-rt-maxAttempts`} type="number" min={1} max={10} className={cn(SMALL, 'mt-0.5 w-full')} disabled={readOnly} value={typeof rt('maxAttempts') === 'number' ? Number(rt('maxAttempts')) : ''} placeholder="3" onChange={(e) => change((d) => setRuntime(d, node.id, 'maxAttempts', e.target.value ? Number(e.target.value) : undefined), undefined, `rt:${node.id}:a`)} />
            </label>
            {(hasWaitPorts || node.capability.key === 'flow.subworkflow') && (
              <label className="text-[11px] text-muted-foreground">
                Time out after (minutes)
                <input id={`adv-${node.id}-rt-timeoutSeconds`} type="number" min={1} className={cn(SMALL, 'mt-0.5 w-full')} disabled={readOnly} value={typeof rt('timeoutSeconds') === 'number' ? Math.round(Number(rt('timeoutSeconds')) / 60) : ''} onChange={(e) => change((d) => setRuntime(d, node.id, 'timeoutSeconds', e.target.value ? Number(e.target.value) * 60 : undefined), undefined, `rt:${node.id}:t`)} />
              </label>
            )}
          </div>
          {incoming.length > 1 && (
            <label className="block text-[11px] text-muted-foreground">
              When several paths lead here
              <select id={`adv-${node.id}-rt-join`} className={cn(SMALL, 'mt-0.5 w-full')} disabled={readOnly} value={String(rt('join') ?? 'ANY')} onChange={(e) => change((d) => setRuntime(d, node.id, 'join', e.target.value === 'ANY' ? undefined : e.target.value))}>
                <option value="ANY">Run once, when any path arrives (others may be skipped)</option>
                <option value="ALL">Run only if every path arrives; otherwise skip</option>
              </select>
              <span className="mt-0.5 block">Either way it waits until every incoming path has finished. Failed or skipped paths never count as arriving.</span>
            </label>
          )}
          {c?.billing.mode === 'PER_USE' && (
            <label className="block text-[11px] text-muted-foreground">
              If funds or budget run short
              <select id={`adv-${node.id}-rt-onInsufficientFunds`} className={cn(SMALL, 'mt-0.5 w-full')} disabled={readOnly} value={String(rt('onInsufficientFunds') ?? 'PAUSE')} onChange={(e) => change((d) => {
                const v = e.target.value;
                let next = setRuntime(d, node.id, 'onInsufficientFunds', v);
                if (v === 'SKIP') next = setRuntime(next, node.id, 'optional', true);
                return next;
              })}>
                <option value="PAUSE">Pause the run and tell an admin</option>
                <option value="BLOCK">Stop the run</option>
                <option value="SKIP">Skip this step</option>
                <option value="FALLBACK">Take the “if funds short” path</option>
              </select>
            </label>
          )}
          <FieldError messages={issues.filter((i) => i.field?.startsWith('runtime')).map((i) => i.message)} />
        </fieldset>
      )}

      <fieldset className="space-y-2 border-t border-border pt-3">
        <legend className="text-xs font-medium text-foreground">Connections</legend>
        {incoming.length > 0 && (
          <ul className="space-y-1 text-[12px]">
            {incoming.map((e) => {
              const from = def.nodes.find((n) => n.id === e.from);
              return (
                <li key={e.id} className="flex items-center justify-between gap-2 text-muted-foreground">
                  <button type="button" className="truncate text-left hover:text-foreground" onClick={() => onSelect({ kind: 'node', id: e.from })}>from {from ? titleOf(from) : e.from} · {PORT_LABEL[e.port ?? 'next'] ?? e.port}</button>
                  {!readOnly && <button type="button" aria-label={`Remove connection from ${from ? titleOf(from) : e.from}`} onClick={() => change((d) => disconnect(d, e.id), 'Connection removed')}><X className="h-3.5 w-3.5" aria-hidden="true" /></button>}
                </li>
              );
            })}
          </ul>
        )}
        {ports.map((p) => {
          const targets = outgoing.filter((e) => (e.port ?? 'next') === p);
          return (
            <div key={p} className="space-y-1 rounded-lg border border-border/60 p-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-medium text-foreground">{p === 'next' ? 'Then' : `Branch: ${PORT_LABEL[p] ?? p}`}</p>
                {!readOnly && (
                  <button
                    type="button"
                    onClick={() => onAddAfter(p)}
                    className="text-[11px] text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    + Add step
                  </button>
                )}
              </div>
              {targets.length === 0 && p === 'timeout' && (
                <p className="text-[11px] text-muted-foreground">No escalation step attached — a timeout will fail the run.</p>
              )}
              <ul className="space-y-1 text-[12px]">
                {targets.map((e) => {
                  const to = def.nodes.find((n) => n.id === e.to);
                  return (
                    <li key={e.id} className="flex items-center justify-between gap-2">
                      <button type="button" className="truncate text-left text-foreground hover:underline" onClick={() => onSelect({ kind: 'node', id: e.to })}>{to ? titleOf(to) : e.to}</button>
                      {!readOnly && <button type="button" aria-label={`Remove connection to ${to ? titleOf(to) : e.to}`} onClick={() => change((d) => disconnect(d, e.id), 'Connection removed')}><X className="h-3.5 w-3.5" aria-hidden="true" /></button>}
                    </li>
                  );
                })}
              </ul>
              {!readOnly && (
                <select
                  id={p === ports[0] ? `adv-connect-${node.id}` : undefined}
                  aria-label={`Connect ${PORT_LABEL[p] ?? p} of ${titleOf(node)} to`}
                  className={cn(SMALL, 'w-full')}
                  value=""
                  onChange={(e) => e.target.value && onConnect(node.id, p, e.target.value)}
                >
                  <option value="">Connect to…</option>
                  {others.filter((o) => !outgoing.some((e) => e.to === o.id && (e.port ?? 'next') === p)).map((o) => (
                    <option key={o.id} value={o.id}>{titleOf(o)}{others.filter((x) => titleOf(x) === titleOf(o)).length > 1 ? ` · ${o.id}` : ''}</option>
                  ))}
                </select>
              )}
            </div>
          );
        })}
      </fieldset>

      {!readOnly && node.kind !== 'TRIGGER' && (
        <Button variant="ghost" size="sm" onClick={onRemove}>
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          Remove step
        </Button>
      )}
    </div>
  );
}

function EdgeInspector({ def, edge, caps, readOnly, titleOf, change, onRemove, issues }: { def: WorkflowDefinition; edge: WorkflowDefinition['edges'][number]; caps: Map<string, Capability>; readOnly: boolean; titleOf: (n: DefinitionNode) => string; change: Change; onRemove: () => void; issues: PlacedIssue[] }) {
  const from = def.nodes.find((n) => n.id === edge.from);
  const to = def.nodes.find((n) => n.id === edge.to);
  const ports = from ? portsFor(from, caps.get(capId(from.capability))) : ['next'];
  return (
    <div className="space-y-3">
      <h2 className="text-sm font-medium text-foreground">Connection</h2>
      <p className="text-[13px] text-foreground">{from ? titleOf(from) : edge.from} → {to ? titleOf(to) : edge.to}</p>
      <label className="block text-xs text-muted-foreground">
        Leaves on
        <select className={cn(INPUT, 'mt-1')} disabled={readOnly} value={edge.port ?? 'next'} onChange={(e) => change((d) => setEdgePort(d, edge.id, e.target.value))}>
          {Array.from(new Set([...ports, edge.port ?? 'next'])).map((p) => <option key={p} value={p}>{PORT_LABEL[p] ?? p}</option>)}
        </select>
      </label>
      <FieldError messages={issues.map((i) => i.message)} />
      {!readOnly && <Button variant="ghost" size="sm" onClick={onRemove}><Trash2 className="h-3.5 w-3.5" aria-hidden="true" />Remove connection</Button>}
    </div>
  );
}

function WorkflowSettings({ def, pickers, readOnly, change, issues }: { def: WorkflowDefinition; pickers: Pickers; readOnly: boolean; change: Change; issues: PlacedIssue[] }) {
  const scopeErr = issues.filter((i) => i.field?.startsWith('scope')).map((i) => i.message);
  const policyErr = issues.filter((i) => !i.field?.startsWith('scope') && i.severity === 'ERROR').map((i) => i.message);
  return (
    <div className="space-y-3">
      <h2 className="text-sm font-medium text-foreground">Workflow</h2>
      <p className="text-xs text-muted-foreground">Select a step or connection to edit it.</p>
      <label className="block text-xs text-muted-foreground">
        Applies to
        <select id="adv-scope" className={cn(INPUT, 'mt-1')} disabled={readOnly} value={def.scope.type} onChange={(e) => change((d) => ({ ...d, scope: { type: e.target.value as WorkflowDefinition['scope']['type'], id: null } }))}>
          <option value="WORKSPACE">Whole workspace</option>
          <option value="PROJECT">One project</option>
          <option value="DEPARTMENT">One department</option>
        </select>
      </label>
      {def.scope.type !== 'WORKSPACE' && (
        <select id="adv-scope-id" aria-label={def.scope.type === 'PROJECT' ? 'Project' : 'Department'} aria-invalid={scopeErr.length > 0 || undefined} className={INPUT} disabled={readOnly} value={def.scope.id ?? ''} onChange={(e) => change((d) => ({ ...d, scope: { ...d.scope, id: e.target.value || null } }))}>
          <option value="">Choose…</option>
          {(def.scope.type === 'PROJECT' ? pickers.project : pickers.department).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      )}
      <FieldError messages={scopeErr} />
      <label className="block text-xs text-muted-foreground">
        When a step fails
        <select id="adv-failure-policy" className={cn(INPUT, 'mt-1')} disabled={readOnly} value={def.policy.onActionFailure} onChange={(e) => change((d) => ({ ...d, policy: { ...d.policy, onActionFailure: e.target.value as WorkflowDefinition['policy']['onActionFailure'] } }))}>
          <option value="STOP_ON_FAILURE">Stop the whole run</option>
          <option value="CONTINUE_INDEPENDENT">Keep running paths that do not depend on it</option>
        </select>
      </label>
      <FieldError messages={policyErr} />
      <label className="block text-xs text-muted-foreground">
        Notes (layout only)
        <textarea className={cn(INPUT, 'mt-1 h-auto py-2')} rows={3} disabled={readOnly} maxLength={2000} value={String(def.presentation?.notes ?? '')} onChange={(e) => change((d) => ({ ...d, presentation: { ...(d.presentation || {}), notes: e.target.value } }), undefined, 'notes')} />
      </label>
    </div>
  );
}

// ---------------------------------------------------------------- nested conditions

const DEFAULT_LEAF = (): JsonValue => ({ path: 'task.priority', operator: 'EQUALS', value: 'HIGH' });

function GroupEditor({ value, onChange, disabled, pickers, fields = CONDITION_FIELDS, depth }: { value: JsonValue; onChange: (v: JsonValue) => void; disabled: boolean; pickers: Pickers; fields?: ConditionFieldSpec[]; depth: number }) {
  const g = isObj(value) ? value : { op: 'AND', items: [] };
  if (g.op === 'NOT') {
    return (
      <div className="rounded-lg border border-dashed border-border p-2">
        <div className="mb-1.5 flex items-center justify-between text-[11px] text-muted-foreground">
          <span>None of this is true:</span>
          {!disabled && <button type="button" className="underline" onClick={() => onChange(g.item ?? { op: 'AND', items: [] })}>Remove “not”</button>}
        </div>
        <ItemEditor item={g.item ?? DEFAULT_LEAF()} onChange={(item) => onChange({ op: 'NOT', item })} onRemove={() => onChange({ op: 'AND', items: [] })} disabled={disabled} pickers={pickers} fields={fields} depth={depth + 1} />
      </div>
    );
  }
  const items = Array.isArray(g.items) ? g.items : [];
  const set = (next: JsonValue[]) => onChange({ op: g.op === 'OR' ? 'OR' : 'AND', items: next });
  return (
    <div className={cn('space-y-2', depth > 0 && 'rounded-lg border border-border p-2')}>
      <select aria-label="Match" className={cn(SMALL, 'w-auto')} disabled={disabled} value={g.op === 'OR' ? 'OR' : 'AND'} onChange={(e) => onChange({ op: e.target.value, items })}>
        <option value="AND">All of these are true</option>
        <option value="OR">Any of these is true</option>
      </select>
      {items.map((it, i) => (
        <ItemEditor key={i} item={it} disabled={disabled} pickers={pickers} fields={fields} depth={depth + 1} onChange={(v) => set(items.map((x, j) => (j === i ? v : x)))} onRemove={() => set(items.filter((_, j) => j !== i))} />
      ))}
      {!disabled && (
        <div className="flex flex-wrap gap-1">
          <Button variant="ghost" size="sm" onClick={() => set([...items, DEFAULT_LEAF() as unknown as JsonValue])}><Plus className="h-3 w-3" aria-hidden="true" />Condition</Button>
          {depth < 4 && <Button variant="ghost" size="sm" onClick={() => set([...items, { op: g.op === 'OR' ? 'AND' : 'OR', items: [DEFAULT_LEAF() as unknown as JsonValue] }])}><Plus className="h-3 w-3" aria-hidden="true" />Group</Button>}
          {depth < 4 && <Button variant="ghost" size="sm" onClick={() => onChange({ op: 'NOT', item: g })}>Negate</Button>}
        </div>
      )}
    </div>
  );
}

function ItemEditor({ item, onChange, onRemove, disabled, pickers, fields, depth }: { item: JsonValue; onChange: (v: JsonValue) => void; onRemove: () => void; disabled: boolean; pickers: Pickers; fields: ConditionFieldSpec[]; depth: number }) {
  if (isObj(item) && 'op' in item) {
    return (
      <div className="relative">
        <GroupEditor value={item} onChange={onChange} disabled={disabled} pickers={pickers} fields={fields} depth={depth} />
        {!disabled && <button type="button" aria-label="Remove group" className="absolute right-1 top-1 text-muted-foreground hover:text-foreground" onClick={onRemove}><X className="h-3.5 w-3.5" aria-hidden="true" /></button>}
      </div>
    );
  }
  const leaf = (isObj(item) ? item : {}) as JsonObject;
  if (fields.some((f) => f.path === leaf.path)) {
    return (
      <ConditionRow
        rule={{ path: String(leaf.path), operator: String(leaf.operator), ...(leaf.value !== undefined ? { value: leaf.value } : {}) }}
        disabled={disabled}
        pickers={pickers}
        fields={fields}
        onChange={(r) => onChange(r as unknown as JsonValue)}
        onRemove={onRemove}
        onSwitchCustom={disabled ? undefined : () => onChange({ path: 'event.data.status', operator: 'EQUALS', value: '' })}
      />
    );
  }
  // Custom paths (event.data.*, task.customFields.*): edited as text, kept exactly, with an option to pick a typed field
  return (
    <div className="space-y-1">
      <div className="grid grid-cols-1 gap-1 sm:grid-cols-[1fr_110px_1fr_24px]">
        <input aria-label="Value path" className={SMALL} disabled={disabled} value={String(leaf.path ?? '')} onChange={(e) => onChange({ ...leaf, path: e.target.value })} placeholder="event.data.status" />
        <input aria-label="Comparison" className={cn(SMALL, 'font-mono')} disabled={disabled} value={String(leaf.operator ?? '')} onChange={(e) => onChange({ ...leaf, operator: e.target.value.toUpperCase() })} placeholder="EQUALS" />
        <input aria-label="Value" className={SMALL} disabled={disabled} value={leaf.value === undefined ? '' : typeof leaf.value === 'string' ? leaf.value : JSON.stringify(leaf.value)} onChange={(e) => {
          let v: JsonValue = e.target.value;
          try {
            if (/^[[{]|^-?\d|^(true|false|null)$/.test(e.target.value)) v = JSON.parse(e.target.value) as JsonValue;
          } catch {
            /* keep as text */
          }
          onChange({ ...leaf, value: v });
        }} />
        {!disabled && <button type="button" aria-label="Remove condition" onClick={onRemove}><X className="h-3.5 w-3.5" aria-hidden="true" /></button>}
      </div>
      {!disabled && (
        <button type="button" className="text-[11px] text-muted-foreground underline hover:text-foreground" onClick={() => onChange(DEFAULT_LEAF() as unknown as JsonValue)}>
          Pick a typed field
        </button>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- side panels

function IssueList({ issues, def, titleOf, onFocus }: { issues: PlacedIssue[]; def: WorkflowDefinition; titleOf: (n: DefinitionNode) => string; onFocus: (i: PlacedIssue) => void }) {
  if (!issues.length) return null;
  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <h2 className="text-sm font-medium text-foreground">Checks</h2>
      <ul className="mt-2 space-y-1.5">
        {issues.map((i, k) => {
          const n = i.nodeId ? def.nodes.find((x) => x.id === i.nodeId) : null;
          return (
            <li key={k}>
              <button type="button" onClick={() => onFocus(i)} className="flex w-full gap-2 rounded-md p-1 text-left text-[12px] hover:bg-muted focus:outline-none focus:ring-2 focus:ring-ring">
                {i.severity === 'ERROR' ? <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-destructive" aria-hidden="true" /> : <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />}
                <span>
                  <span className="text-foreground">{i.message}</span>
                  <span className="block text-[11px] text-muted-foreground">
                    {n ? titleOf(n) : i.edgeId ? 'A connection' : 'Workflow'}
                    {i.field ? ` · ${i.field}` : ''} · <span className="font-mono">{i.code}</span>
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function CostBox({ estimate, error, def, titleOf }: { estimate: Estimate | null; error: string | null; def: WorkflowDefinition; titleOf: (n: DefinitionNode) => string }) {
  const at = estimate ? new Date(estimate.estimatedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '';
  const range = estimate?.range;
  const paid = estimate?.steps.filter((s) => s.classification === 'PER_USE') ?? [];
  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <h2 className="text-sm font-medium text-foreground">Cost per run</h2>
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
      {!estimate && !error && <p className="mt-2 text-xs text-muted-foreground">Add an action to see what it costs</p>}
      {estimate && (
        <>
          {range ? (
            <p className="mt-2 font-mono text-lg tabular-nums text-foreground">
              {range.exact ? formatMinor(range.minMinor, range.currency) : `${formatMinor(range.minMinor, range.currency)} – ${formatMinor(range.maxMinor, range.currency)}`}
            </p>
          ) : paid.length ? (
            <p className="mt-2 text-xs text-muted-foreground">{estimate.billingVisible ? 'No paid steps with a price.' : 'Amounts are visible to people who can view billing.'}</p>
          ) : (
            <p className="mt-2 text-xs text-muted-foreground">No paid steps. Each run counts toward your monthly runs.</p>
          )}
          {range && !range.exact && (
            <p className="mt-1 text-[11px] text-muted-foreground">
              The low end is what every run pays now. The high end adds every paid step any branch can reach, parallel paths together, at full price.
              {range.conditionalPaidSteps.length > 0 && ` ${range.conditionalPaidSteps.length} paid step${range.conditionalPaidSteps.length === 1 ? ' runs' : 's run'} only on some branches.`}
              {range.unknownSteps.length > 0 && ` ${range.unknownSteps.length} step${range.unknownSteps.length === 1 ? ' has' : 's have'} no price yet.`}
            </p>
          )}
          {paid.length > 0 && (
            <ul className="mt-3 space-y-1.5">
              {paid.map((s) => {
                const n = def.nodes.find((x) => x.id === s.nodeId);
                return (
                  <li key={s.nodeId} className="flex items-start justify-between gap-2 text-[12px]">
                    <span className="text-foreground">
                      {n ? titleOf(n) : s.title}
                      <span className="block text-[11px] text-muted-foreground">
                        {s.reach === 'UNREACHABLE' ? 'Disconnected in draft' : s.reach === 'CONDITIONAL' ? 'Only on some paths' : 'Every run'} · {classText(s.classification)}
                      </span>
                    </span>
                    <span className="shrink-0 font-mono text-xs tabular-nums text-foreground">{costText(s.estimate)}</span>
                  </li>
                );
              })}
            </ul>
          )}
          {estimate.spend && (
            <dl className="mt-3 space-y-1 border-t border-border pt-2.5 text-[11px] text-muted-foreground">
              {estimate.spend.walletAvailableMinor !== undefined && (
                <div className="flex justify-between gap-2">
                  <dt>Available wallet funds</dt>
                  <dd className="font-mono tabular-nums text-foreground">
                    {formatMinor(estimate.spend.walletAvailableMinor, estimate.spend.walletCurrency ?? range?.currency ?? null)}
                    {estimate.spend.walletHeldMinor ? ` (${formatMinor(estimate.spend.walletHeldMinor, estimate.spend.walletCurrency ?? null)} held)` : ''}
                  </dd>
                </div>
              )}
              {estimate.spend.monthlyBudgetMinor !== null && estimate.spend.monthlyBudgetMinor !== undefined && (
                <div className="flex justify-between gap-2">
                  <dt>Monthly automation budget</dt>
                  <dd className={cn('font-mono tabular-nums', range && range.maxMinor > estimate.spend.monthlyBudgetMinor ? 'text-destructive' : 'text-foreground')}>
                    {formatMinor(estimate.spend.monthlyBudgetMinor, estimate.spend.walletCurrency ?? range?.currency ?? null)}
                    {estimate.spend.monthlyRemainingMinor !== null && estimate.spend.monthlyRemainingMinor !== undefined
                      ? ` · ${formatMinor(estimate.spend.monthlyRemainingMinor, estimate.spend.walletCurrency ?? range?.currency ?? null)} left`
                      : ''}
                  </dd>
                </div>
              )}
              {estimate.spend.runAllowance && (
                <div className="flex justify-between gap-2">
                  <dt>Monthly runs remaining</dt>
                  <dd className="font-mono tabular-nums text-foreground">
                    {estimate.spend.runAllowance.remaining} / {estimate.spend.runAllowance.limit}
                  </dd>
                </div>
              )}
            </dl>
          )}
          {estimate.spend?.paused && <p className="mt-2 text-xs text-destructive">Automation spending is paused: paid steps will wait</p>}
          {range && estimate.spend?.monthlyBudgetMinor !== null && estimate.spend?.monthlyBudgetMinor !== undefined && range.maxMinor > estimate.spend.monthlyBudgetMinor && (
            <p className="mt-2 text-xs text-destructive">
              One run can cost more than the monthly budget ({formatMinor(estimate.spend.monthlyBudgetMinor, range.currency)}), so publishing is refused.
            </p>
          )}
          <p className="mt-3 border-t border-border pt-3 text-[11px] leading-relaxed text-muted-foreground">
            Estimated at {at}. Prices and limits are checked again when each step runs; this estimate approves no spending.{' '}
            {estimate.billingVisible && <Link href={estimate.billingLink} className="underline underline-offset-2">Billing</Link>}
          </p>
        </>
      )}
    </div>
  );
}

function VersionsPanel({ ruleId, canManage, dirty, onClose, onRolledBack }: { ruleId: string; canManage: boolean; dirty: boolean; onClose: () => void; onRolledBack: (msg: string) => Promise<void> }) {
  const [h, setH] = useState<VersionHistory | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [from, setFrom] = useState<string>('');
  const [to, setTo] = useState<string>('');
  const [diff, setDiff] = useState<VersionDiff | null>(null);
  const [target, setTarget] = useState<number | null>(null);
  const [note, setNote] = useState('');
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [rbIssues, setRbIssues] = useState<Issue[]>([]);

  useEffect(() => {
    automationStudioApi
      .versions(ruleId)
      .then((x) => {
        setH(x);
        const live = x.items.find((i) => i.isActive);
        const prev = x.items.find((i) => !i.isActive);
        setTo(x.draft?.differsFromActive ? 'draft' : String(live?.version ?? ''));
        setFrom(String(x.draft?.differsFromActive ? live?.version ?? '' : prev?.version ?? live?.version ?? ''));
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'History could not be loaded'));
  }, [ruleId]);

  useEffect(() => {
    if (!from || !to || from === to) {
      setDiff(null);
      return;
    }
    automationStudioApi.compare(ruleId, from, to).then(setDiff).catch((e) => setError(e instanceof Error ? e.message : 'Compare failed'));
  }, [ruleId, from, to]);

  const rollback = async () => {
    if (!h || target === null) return;
    setBusy(true);
    setRbIssues([]);
    setError(null);
    try {
      const r = await automationStudioApi.rollback(ruleId, { version: target, expectedActiveVersion: h.activeVersion, discardDraft: discard, note: note.trim() || undefined });
      await onRolledBack(`v${target} is live again as v${r.version}. Runs already in progress keep their version.${r.warnings.length ? ` ${r.warnings.map((w) => w.message).join(' ')}` : ''}`);
    } catch (err) {
      const e = err instanceof ApiError ? err : null;
      const fi = (e?.errors as { fieldIssues?: Issue[] } | undefined)?.fieldIssues;
      if (Array.isArray(fi)) setRbIssues(fi);
      setError(e?.code === 'AUTOMATION_DRAFT_UNPUBLISHED' ? 'The draft has unpublished changes. Tick the box to replace them, or publish them first.' : err instanceof Error ? err.message : 'Rollback failed');
    } finally {
      setBusy(false);
    }
  };

  const options = [...(h?.draft ? [{ v: 'draft', label: 'Draft' }] : []), ...(h?.items || []).map((i) => ({ v: String(i.version), label: `v${i.version}${i.isActive ? ' (live)' : ''}` }))];
  return (
    <Dialog open onClose={onClose} variant="side" title="Version history" description="Published versions never change. Rolling back publishes an earlier one again as a new version.">
      <div className="space-y-5">
        {error && <p role="alert" className="rounded-lg border border-destructive/25 bg-destructive/10 px-3 py-2 text-xs text-destructive">{error}</p>}
        {!h && !error && <Skeleton className="h-40 rounded-xl" />}
        {h && (
          <ol className="space-y-2">
            {h.items.map((i) => (
              <li key={i.versionId} className="rounded-lg border border-border p-3 text-[13px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2">
                    <span className="font-mono tabular-nums text-foreground">v{i.version}</span>
                    {i.isActive && <Badge variant="success">Live</Badge>}
                    {i.restoredFromVersion && <span className="text-[11px] text-muted-foreground">restored from v{i.restoredFromVersion}</span>}
                  </span>
                  {canManage && !i.isActive && i.hasDefinition && (
                    <Button variant="outline" size="sm" onClick={() => { setTarget(i.version); setRbIssues([]); setError(null); }}>Roll back to this</Button>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-muted-foreground">
                  {new Date(i.publishedAt).toLocaleString()} · {i.publishedBy.displayName || 'Someone'} · {i.nodes} steps · {i.runs.total} run{i.runs.total === 1 ? '' : 's'}{i.runs.open ? `, ${i.runs.open} still in progress` : ''}
                </p>
                {i.changeNote && <p className="mt-1 text-[12px] text-foreground">“{i.changeNote}”</p>}
              </li>
            ))}
          </ol>
        )}
        {target !== null && h && (
          <div className="space-y-2 rounded-lg border border-border p-3">
            <p className="text-[13px] font-medium text-foreground">Roll back to v{target}?</p>
            <p className="text-xs text-muted-foreground">v{target} is checked again against today&apos;s permissions, plan, budget and connected automations, then published as v{h.activeVersion + 1}. Runs in progress keep their version.</p>
            <label className="block text-xs text-muted-foreground">
              Why (optional)
              <input className={cn(INPUT, 'mt-1')} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
            </label>
            {(h.draft?.differsFromActive || dirty) && (
              <label className="flex items-center gap-2 text-xs text-foreground">
                <input type="checkbox" checked={discard} onChange={(e) => setDiscard(e.target.checked)} />
                Replace the unpublished draft{dirty ? ' (and unsaved changes here)' : ''}
              </label>
            )}
            {rbIssues.length > 0 && (
              <ul className="list-disc space-y-0.5 pl-4 text-xs text-destructive">
                {rbIssues.map((i, k) => <li key={k}>{i.message}</li>)}
              </ul>
            )}
            <div className="flex gap-2">
              <Button size="sm" onClick={rollback} loading={busy}>Roll back</Button>
              <Button size="sm" variant="ghost" onClick={() => setTarget(null)}>Cancel</Button>
            </div>
          </div>
        )}
        {h && options.length > 1 && (
          <div className="space-y-2">
            <h3 className="text-sm font-medium text-foreground">Compare</h3>
            <div className="flex items-center gap-2">
              <select aria-label="Compare from" className={SMALL} value={from} onChange={(e) => setFrom(e.target.value)}>{options.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}</select>
              <span className="text-xs text-muted-foreground">→</span>
              <select aria-label="Compare to" className={SMALL} value={to} onChange={(e) => setTo(e.target.value)}>{options.map((o) => <option key={o.v} value={o.v}>{o.label}</option>)}</select>
            </div>
            {diff && <DiffView diff={diff} />}
          </div>
        )}
      </div>
    </Dialog>
  );
}

function DiffView({ diff }: { diff: VersionDiff }) {
  if (!diff.semanticChange) return <p className="text-xs text-muted-foreground">{diff.layoutOnly ? 'Only the layout differs. Runs behave the same.' : 'No differences.'}</p>;
  const row = (sign: string, text: string, tone: string) => (
    <li className={cn('flex gap-2 font-mono text-[11px]', tone)}>
      <span aria-hidden="true">{sign}</span>
      <span>{text}</span>
    </li>
  );
  return (
    <ul className="space-y-0.5 rounded-lg border border-border p-2">
      {diff.scopeChanged && row('~', 'scope', 'text-foreground')}
      {diff.policyChanged && row('~', 'failure policy', 'text-foreground')}
      {diff.nodes.added.map((n) => <React.Fragment key={`a${n.id}`}>{row('+', `${n.name || n.id} (${n.capability})`, 'text-success')}</React.Fragment>)}
      {diff.nodes.removed.map((n) => <React.Fragment key={`r${n.id}`}>{row('−', `${n.name || n.id} (${n.capability})`, 'text-destructive')}</React.Fragment>)}
      {diff.nodes.changed.filter((c) => c.fields.some((f) => f !== 'position' && f !== 'name')).map((c) => <React.Fragment key={`c${c.id}`}>{row('~', `${c.id}: ${c.fields.filter((f) => f !== 'position').join(', ')}${c.configKeys.length ? ` (${c.configKeys.join(', ')})` : ''}`, 'text-foreground')}</React.Fragment>)}
      {diff.edges.added.map((e, k) => <React.Fragment key={`ea${k}`}>{row('+', `${e.from} → ${e.to} on ${PORT_LABEL[e.port] ?? e.port}`, 'text-success')}</React.Fragment>)}
      {diff.edges.removed.map((e, k) => <React.Fragment key={`er${k}`}>{row('−', `${e.from} → ${e.to} on ${PORT_LABEL[e.port] ?? e.port}`, 'text-destructive')}</React.Fragment>)}
    </ul>
  );
}

function BannerBox({ banner, onReload, onKeepMine }: { banner: NonNullable<Banner>; onReload?: () => void; onKeepMine?: () => void }) {
  return (
    <div
      role={banner.tone === 'error' || banner.tone === 'conflict' ? 'alert' : 'status'}
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-3 text-sm',
        banner.tone === 'error' || banner.tone === 'conflict' ? 'border-destructive/25 bg-destructive/10 text-destructive' : banner.tone === 'success' ? 'border-success/25 bg-success/10 text-foreground' : 'border-border bg-surface text-foreground',
      )}
    >
      <span className="flex items-center gap-2">
        {banner.tone !== 'success' && <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />}
        {banner.text}
      </span>
      <span className="flex gap-2">
        {banner.tone === 'conflict' && onReload && onKeepMine && (
          <>
            <Button variant="outline" size="sm" onClick={onReload}>Load their version</Button>
            <Button variant="outline" size="sm" onClick={onKeepMine}>Keep mine</Button>
          </>
        )}
        {banner.link && <Link href={banner.link.href} className="text-sm font-medium text-foreground underline underline-offset-2">{banner.link.label}</Link>}
      </span>
    </div>
  );
}
