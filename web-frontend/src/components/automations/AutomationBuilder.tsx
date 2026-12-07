'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AlertCircle, ArrowDown, ArrowLeft, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Skeleton } from '@/components/ui/Skeleton';
import { ApiError } from '@/lib/api/errors';
import {
  automationStudioApi,
  type Estimate,
  type Issue,
  type Option,
  type RuleDefinitionView,
} from '@/lib/api/automation-studio.api';
import {
  CONDITION_FIELDS,
  DELAY_KEY,
  MANUAL_KEY,
  OPERATORS_BY_TYPE,
  SCHEDULE_KEY,
  WEBHOOK_KEY,
  describe as describeRule,
  emptyModel,
  formatMinor,
  fromSimpleModel,
  issuesByField,
  missingRequired,
  moveAction,
  newNodeId,
  simpleModeBlockers,
  toSimpleModel,
  variablesFor,
  type Capability,
  type ConditionFieldSpec,
  type FieldSpec,
  type JsonObject,
  type JsonValue,
  type SimpleCondition,
  type SimpleModel,
  type WorkflowDefinition,
} from '@/lib/automations/studio';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { TestingStudio } from '@/components/automations/TestingStudio';
import { cn } from '@/lib/utils';

export const INPUT =
  'h-9 w-full rounded-lg border border-input-border bg-input px-3 text-[13px] text-foreground focus:outline-none focus:ring-2 focus:ring-ring disabled:opacity-60';
const humanize = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, ' ');
const capId = (r: { key: string; version: number }) => `${r.key}@${r.version}`;

export type Pickers = { task_status: Option[]; user: Option[]; department: Option[]; project: Option[]; task_list: Option[]; report: Option[] };
type Banner = { tone: 'error' | 'info' | 'success' | 'conflict'; text: string; link?: { href: string; label: string } } | null;

export function AutomationBuilder({ ruleId }: { ruleId: string | null }) {
  const router = useRouter();
  const { activeWorkspaceId, activeWorkspace, hasPermission } = useWorkspace();
  const canManage = hasPermission('automation.manage');

  const [caps, setCaps] = useState<Map<string, Capability>>(new Map());
  const [pickers, setPickers] = useState<Pickers>({ task_status: [], user: [], department: [], project: [], task_list: [], report: [] });
  const [view, setView] = useState<RuleDefinitionView | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [model, setModel] = useState<SimpleModel | null>(null);
  const [base, setBase] = useState<WorkflowDefinition | null>(null);
  const [advancedReasons, setAdvancedReasons] = useState<string[]>([]);
  const [revision, setRevision] = useState(0);
  const [dirty, setDirty] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState<'save' | 'publish' | null>(null);
  const [banner, setBanner] = useState<Banner>(null);
  const [fieldErrors, setFieldErrors] = useState<Map<string, string[]>>(new Map());
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [estimateError, setEstimateError] = useState<string | null>(null);
  const loadedFor = useRef<string | null>(null);
  const [testing, setTesting] = useState(false);

  const triggers = useMemo(() => Array.from(caps.values()).filter((c) => c.kind === 'TRIGGER' && c.key !== WEBHOOK_KEY && !c.key.startsWith('automations.legacy.')), [caps]);
  const actions = useMemo(
    () => Array.from(caps.values()).filter((c) => c.kind === 'ACTION' && !c.key.startsWith('automations.legacy.') && (!c.key.startsWith('flow.') || c.key === DELAY_KEY)),
    [caps],
  );

  // ----- load
  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    setBanner(null);
    try {
      const [contract, statuses, members, departments, projects, def] = await Promise.all([
        automationStudioApi.capabilities(activeWorkspaceId),
        automationStudioApi.statuses(activeWorkspaceId).catch(() => []),
        automationStudioApi.members(activeWorkspaceId).catch(() => []),
        automationStudioApi.departments(activeWorkspaceId).catch(() => []),
        automationStudioApi.projects(activeWorkspaceId).catch(() => []),
        ruleId ? automationStudioApi.definition(ruleId) : Promise.resolve(null),
      ]);
      const capMap = new Map(contract.capabilities.map((c) => [c.id, c]));
      setCaps(capMap);
      const [taskLists, reports] = await Promise.all([
        automationStudioApi.taskLists(projects).catch(() => []),
        automationStudioApi.reports(activeWorkspaceId).catch(() => []),
      ]);
      setPickers({ task_status: statuses, user: members, department: departments, project: projects, task_list: taskLists, report: reports });
      if (def && def.workspaceId !== activeWorkspaceId) {
        setBanner({ tone: 'info', text: 'This automation belongs to another workspace. Switch back to it to edit.', link: { href: '/automations', label: 'Back to automations' } });
        setModel(null);
        setView(null);
        return;
      }
      setView(def);
      const source = def?.draft?.definition ?? def?.published?.definition ?? null;
      setName(def?.name ?? '');
      setDescription(def?.description ?? '');
      setRevision(def?.draft?.revision ?? 0);
      setBase(source);
      if (source) {
        const blockers = simpleModeBlockers(source);
        setAdvancedReasons(blockers);
        setModel(blockers.length ? null : toSimpleModel(source));
      } else {
        setAdvancedReasons([]);
        const first = Array.from(capMap.values()).find((c) => c.key === 'tasks.trigger.task_status_changed') || Array.from(capMap.values()).find((c) => c.kind === 'TRIGGER');
        setModel(emptyModel(first));
      }
      setDirty(false);
      setFieldErrors(new Map());
      loadedFor.current = activeWorkspaceId;
    } catch (err) {
      setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'The automation could not be loaded' });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, ruleId]);

  useEffect(() => {
    void load();
  }, [load]);

  // A workspace switch with unsaved work: never carry a draft across workspaces
  useEffect(() => {
    if (loadedFor.current && activeWorkspaceId && loadedFor.current !== activeWorkspaceId && ruleId) router.push('/automations');
  }, [activeWorkspaceId, ruleId, router]);

  const update = (fn: (m: SimpleModel) => SimpleModel) => {
    setModel((m) => (m ? fn(m) : m));
    setDirty(true);
  };

  const definition = useMemo(() => (model ? fromSimpleModel(model, base) : base), [model, base]);

  // ----- estimate (preview only; refreshed as steps change)
  useEffect(() => {
    if (!activeWorkspaceId || !definition || !definition.nodes.some((n) => n.kind === 'ACTION')) {
      setEstimate(null);
      return;
    }
    const t = setTimeout(() => {
      automationStudioApi
        .estimate(activeWorkspaceId, definition)
        .then((e) => {
          setEstimate(e);
          setEstimateError(null);
        })
        .catch((err) => setEstimateError(err instanceof Error ? err.message : 'Estimate unavailable'));
    }, 400);
    return () => clearTimeout(t);
  }, [activeWorkspaceId, definition]);

  // ----- save and publish
  const applyIssues = (def: WorkflowDefinition, issues: Issue[]) => setFieldErrors(issuesByField(def, issues.filter((i) => i.severity !== 'WARNING')));

  const issuesOf = (err: unknown): Issue[] => {
    if (!(err instanceof ApiError)) return [];
    const e = err.errors as { fieldIssues?: Issue[] } | undefined;
    return Array.isArray(e?.fieldIssues) ? e.fieldIssues : [];
  };

  const save = async (): Promise<{ id: string; revision: number } | null> => {
    if (!activeWorkspaceId || !definition) return null;
    if (!name.trim()) {
      setFieldErrors(new Map([['name', ['Give the automation a name']]]));
      setBanner({ tone: 'error', text: 'Some fields need attention' });
      return null;
    }
    if (model) {
      const missing = missingRequired(model, caps);
      if (missing.size) {
        setFieldErrors(missing);
        setBanner({ tone: 'error', text: 'Some fields need attention' });
        return null;
      }
    }
    setBanner(null);
    try {
      if (!ruleId) {
        const created = await automationStudioApi.create(activeWorkspaceId, { name: name.trim(), description: description.trim() || undefined, definition });
        setDirty(false);
        router.replace(`/automations/${created.ruleId}`);
        return { id: created.ruleId, revision: created.draft?.revision ?? 1 };
      }
      const r = await automationStudioApi.saveDraft(ruleId, definition, revision, { name: name.trim(), description: description.trim() });
      setRevision(r.draft?.revision ?? revision + 1);
      setBase(r.draft?.definition ?? definition);
      setDirty(false);
      applyIssues(definition, r.issues || []);
      return { id: ruleId, revision: r.draft?.revision ?? revision + 1 };
    } catch (err) {
      if (err instanceof ApiError && err.code === 'AUTOMATION_DRAFT_CONFLICT') {
        setBanner({ tone: 'conflict', text: 'Someone else saved this automation after you opened it. Your changes are still here.' });
      } else {
        applyIssues(definition, issuesOf(err));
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

  const onPublish = async () => {
    setSaving('publish');
    try {
      const saved = dirty || !ruleId || revision === 0 ? await save() : { id: ruleId, revision };
      if (!saved) return;
      const r = await automationStudioApi.publish(saved.id, saved.revision);
      // Reload first: load() clears the banner, and the success message must stay
      if (ruleId) await load();
      setBanner({
        tone: 'success',
        text: `Published as v${r.version}. It runs from now on.${r.warnings.length ? ` ${r.warnings.map((w) => w.message).join(' ')}` : ''}`,
        link: { href: '/automations', label: 'See runs on the dashboard' },
      });
      setFieldErrors(new Map());
    } catch (err) {
      const issues = issuesOf(err);
      if (definition) applyIssues(definition, issues);
      const e = err instanceof ApiError ? err : null;
      setBanner({
        tone: 'error',
        text: e?.code === 'AUTOMATION_ACTIVE_LIMIT_REACHED' ? `${e.message} Your draft is kept.` : `${err instanceof Error ? err.message : 'Publishing failed'} Your draft is kept.`,
        ...(e?.code === 'AUTOMATION_ACTIVE_LIMIT_REACHED' ? { link: { href: '/billing', label: 'Review your plan' } } : {}),
      });
    } finally {
      setSaving(null);
    }
  };

  const reloadAfterConflict = async () => {
    if (!dirty || window.confirm('Reload the saved version? Your unsaved changes here will be replaced.')) await load();
  };

  const overwriteAfterConflict = async () => {
    if (!ruleId) return;
    const latest = await automationStudioApi.definition(ruleId);
    setRevision(latest.draft?.revision ?? 0);
    setBanner({ tone: 'info', text: 'You now edit on top of the latest saved version. Save again to keep your changes.' });
  };

  const cutover = async () => {
    if (!ruleId || !view) return;
    setSaving('save');
    try {
      await automationStudioApi.cutover(ruleId, view.activeVersion);
      await load();
      setBanner({ tone: 'success', text: 'This automation now runs in Automation Studio.' });
    } catch (err) {
      setBanner({ tone: 'error', text: err instanceof Error ? err.message : 'It could not be moved' });
    } finally {
      setSaving(null);
    }
  };

  // ----- render
  if (loading) {
    return (
      <div className="space-y-4" aria-busy="true">
        <Skeleton className="h-10 w-64 rounded-lg" />
        <Skeleton className="h-40 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
    );
  }
  const readOnly = !canManage || view?.engine === 'LEGACY';
  const err = (key: string) => fieldErrors.get(key);
  const preview = model ? describeRule(model, caps) : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-col justify-between gap-3 border-b border-border pb-4 sm:flex-row sm:items-end">
        <div>
          <Link href="/automations" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Automations
          </Link>
          <h1 className="mt-1 text-xl font-medium tracking-tight text-foreground">{ruleId ? name || 'Automation' : 'New automation'}</h1>
          {view && (
            <p className="mt-1 flex items-center gap-2 text-xs text-muted-foreground">
              <Badge variant={view.status === 'ACTIVE' ? 'success' : view.status === 'PAUSED' ? 'warning' : 'secondary'}>{humanize(view.status)}</Badge>
              <span className="font-mono tabular-nums">{view.activeVersion > 0 ? `v${view.activeVersion} published` : 'not published'}</span>
              {dirty && <span>· unsaved changes</span>}
            </p>
          )}
        </div>
        {!readOnly && (
          <div className="flex gap-2">
            {model && (
              <Link
                href={ruleId ? `/automations/${ruleId}/advanced` : '/automations/new/advanced'}
                onClick={(e) => {
                  if (dirty && !window.confirm('Leave without saving? Save the draft first to keep these changes in the advanced builder.')) e.preventDefault();
                }}
                className="inline-flex h-8 items-center rounded-lg px-3 text-[13px] text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                Advanced builder
              </Link>
            )}
            {ruleId && (
              <Button variant="ghost" size="sm" onClick={() => setTesting(true)} disabled={!definition}>
                Test
              </Button>
            )}
            <Button variant="outline" size="sm" onClick={onSave} loading={saving === 'save'} disabled={Boolean(saving) || (!dirty && Boolean(ruleId))}>
              Save draft
            </Button>
            <Button size="sm" onClick={onPublish} loading={saving === 'publish'} disabled={Boolean(saving)}>
              Publish
            </Button>
          </div>
        )}
      </div>

      {banner && (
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
            {banner.tone === 'conflict' && (
              <>
                <Button variant="outline" size="sm" onClick={reloadAfterConflict}>Load their version</Button>
                <Button variant="outline" size="sm" onClick={overwriteAfterConflict}>Keep mine</Button>
              </>
            )}
            {banner.link && (
              <Link href={banner.link.href} className="text-sm font-medium text-foreground underline underline-offset-2">
                {banner.link.label}
              </Link>
            )}
          </span>
        </div>
      )}

      {!canManage && <p className="rounded-xl border border-border bg-surface px-4 py-3 text-sm text-muted-foreground">You can look at this automation. Changing it needs the Manage automations permission.</p>}

      {view?.engine === 'LEGACY' && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-surface px-4 py-3 text-sm">
          <span className="text-muted-foreground">This is a classic rule. Move it to Automation Studio to edit it here; it keeps running the whole time.</span>
          {canManage && <Button size="sm" variant="outline" onClick={cutover} loading={saving === 'save'}>Move to Studio</Button>}
        </div>
      )}

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4">
          <Section title="Name">
            <input aria-label="Name" className={INPUT} value={name} disabled={readOnly} onChange={(e) => { setName(e.target.value); setDirty(true); }} placeholder="Escalate overdue tasks" maxLength={120} />
            <FieldError messages={err('name')} />
            <input aria-label="Description" className={cn(INPUT, 'mt-2')} value={description} disabled={readOnly} onChange={(e) => { setDescription(e.target.value); setDirty(true); }} placeholder="What it is for (optional)" maxLength={2000} />
          </Section>

          {!model && base && (
            <Section title="This automation uses the advanced builder">
              <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                {advancedReasons.map((r) => <li key={r}>{r}</li>)}
              </ul>
              <p className="mt-3 text-sm text-muted-foreground">Simple mode shows it read-only and does not change it.</p>
              {ruleId && (
                <Link href={`/automations/${ruleId}/advanced`} className="mt-3 inline-flex h-8 items-center rounded-lg border border-border px-3 text-[13px] font-medium text-foreground hover:bg-muted">
                  Open in the advanced builder
                </Link>
              )}
              <ol className="mt-3 space-y-1.5">
                {base.nodes.map((n, i) => (
                  <li key={n.id} className="flex items-center gap-2 text-[13px]">
                    <StepNo n={i} />
                    <span className="text-foreground">{n.name || caps.get(capId(n.capability))?.title || n.capability.key}</span>
                    <span className="font-mono text-[11px] text-muted-foreground">{n.kind.toLowerCase()}</span>
                  </li>
                ))}
              </ol>
            </Section>
          )}

          {model && (
            <>
              <Section title="When" step={0}>
                <select
                  aria-label="Trigger"
                  className={INPUT}
                  disabled={readOnly}
                  value={capId(model.trigger.capability)}
                  onChange={(e) => {
                    const c = caps.get(e.target.value);
                    if (!c) return;
                    const config: JsonObject =
                      c.key === SCHEDULE_KEY
                        ? { timezone: activeWorkspace?.timezone || Intl.DateTimeFormat().resolvedOptions().timeZone, schedule: { kind: 'RECURRING', every: 'DAY', interval: 1, at: '09:00' } }
                        : c.key === MANUAL_KEY
                          ? { resourceType: 'TASK' }
                          : {};
                    update((m) => ({ ...m, trigger: { ...m.trigger, capability: { key: c.key, version: c.version }, config } }));
                  }}
                >
                  {triggers.map((t) => (
                    <option key={t.id} value={t.id} disabled={t.availability.state !== 'AVAILABLE'}>
                      {t.title}{t.availability.state !== 'AVAILABLE' ? ' (not available)' : ''}
                    </option>
                  ))}
                </select>
                <p className="mt-1.5 text-xs text-muted-foreground">{caps.get(capId(model.trigger.capability))?.description}</p>
                {model.trigger.capability.key === SCHEDULE_KEY && (
                  <ScheduleEditor config={model.trigger.config} disabled={readOnly} tz={activeWorkspace?.timezone || undefined} onChange={(config) => update((m) => ({ ...m, trigger: { ...m.trigger, config } }))} />
                )}
                <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-[160px_1fr]">
                  <select aria-label="Applies to" className={INPUT} disabled={readOnly} value={model.scope.type} onChange={(e) => update((m) => ({ ...m, scope: { type: e.target.value as SimpleModel['scope']['type'], id: null } }))}>
                    <option value="WORKSPACE">Whole workspace</option>
                    <option value="PROJECT">One project</option>
                    <option value="DEPARTMENT">One department</option>
                  </select>
                  {model.scope.type !== 'WORKSPACE' && (
                    <select aria-label={model.scope.type === 'PROJECT' ? 'Project' : 'Department'} className={INPUT} disabled={readOnly} value={model.scope.id ?? ''} onChange={(e) => update((m) => ({ ...m, scope: { ...m.scope, id: e.target.value || null } }))}>
                      <option value="">Choose…</option>
                      {(model.scope.type === 'PROJECT' ? pickers.project : pickers.department).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                    </select>
                  )}
                </div>
                <FieldError messages={err('scope.id')} />
              </Section>

              <Section title="Only if" step={1} optional>
                {!model.conditions || model.conditions.rules.length === 0 ? (
                  !readOnly && (
                    <Button variant="ghost" size="sm" onClick={() => update((m) => ({ ...m, conditions: { nodeId: m.conditions?.nodeId ?? 'when', match: 'AND', rules: [{ path: 'task.priority', operator: 'EQUALS', value: 'HIGH' }] } }))}>
                      <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                      Add a condition
                    </Button>
                  )
                ) : (
                  <div className="space-y-2">
                    <select aria-label="Match" className={cn(INPUT, 'w-auto')} disabled={readOnly} value={model.conditions.match} onChange={(e) => update((m) => ({ ...m, conditions: m.conditions && { ...m.conditions, match: e.target.value as 'AND' | 'OR' } }))}>
                      <option value="AND">All of these are true</option>
                      <option value="OR">Any of these is true</option>
                    </select>
                    {model.conditions.rules.map((r, i) => (
                      <ConditionRow
                        key={i}
                        rule={r}
                        disabled={readOnly}
                        pickers={pickers}
                        onChange={(next) => update((m) => ({ ...m, conditions: m.conditions && { ...m.conditions, rules: m.conditions.rules.map((x, j) => (j === i ? next : x)) } }))}
                        onRemove={() => update((m) => ({ ...m, conditions: m.conditions && { ...m.conditions, rules: m.conditions.rules.filter((_, j) => j !== i) } }))}
                      />
                    ))}
                    <FieldError messages={err(model.conditions.nodeId)} />
                    {!readOnly && (
                      <Button variant="ghost" size="sm" onClick={() => update((m) => ({ ...m, conditions: m.conditions && { ...m.conditions, rules: [...m.conditions.rules, { path: 'task.title', operator: 'CONTAINS', value: '' }] } }))}>
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        Add another
                      </Button>
                    )}
                  </div>
                )}
              </Section>

              <Section title="Then" step={2}>
                <FieldError messages={err('actions')} />
                <ol className="space-y-3">
                  {model.actions.map((a, i) => {
                    const c = caps.get(capId(a.capability));
                    const vars = variablesFor(model, i, caps);
                    return (
                      <li key={a.nodeId} className="rounded-xl border border-border bg-background p-4">
                        <div className="flex items-center justify-between gap-2">
                          <span className="flex items-center gap-2 text-[13px] font-medium text-foreground">
                            <StepNo n={i + 1} />
                            {c?.title ?? a.capability.key}
                            {c && c.availability.state !== 'AVAILABLE' && <span className="text-xs font-normal text-destructive">not available: {c.availability.reasons.map(humanize).join(', ')}</span>}
                          </span>
                          {!readOnly && (
                            <span className="flex gap-0.5">
                              <Button variant="ghost" size="icon" aria-label={`Move step ${i + 1} up`} disabled={i === 0} onClick={() => update((m) => ({ ...m, actions: moveAction(m.actions, i, -1) }))}><ArrowUp className="h-4 w-4" aria-hidden="true" /></Button>
                              <Button variant="ghost" size="icon" aria-label={`Move step ${i + 1} down`} disabled={i === model.actions.length - 1} onClick={() => update((m) => ({ ...m, actions: moveAction(m.actions, i, 1) }))}><ArrowDown className="h-4 w-4" aria-hidden="true" /></Button>
                              <Button variant="ghost" size="icon" aria-label={`Remove step ${i + 1}`} onClick={() => update((m) => ({ ...m, actions: m.actions.filter((_, j) => j !== i) }))}><Trash2 className="h-4 w-4" aria-hidden="true" /></Button>
                            </span>
                          )}
                        </div>
                        <FieldError messages={err(a.nodeId)} />
                        <div className="mt-3 space-y-3">
                          {(c?.inputs || []).map((f) => (
                            <FieldInput
                              key={f.name}
                              field={f}
                              value={a.config[f.name]}
                              disabled={readOnly}
                              pickers={pickers}
                              variables={f.allowVariables ? vars : []}
                              errors={err(`${a.nodeId}.${f.name}`)}
                              onChange={(v) => update((m) => ({ ...m, actions: m.actions.map((x) => (x.nodeId === a.nodeId ? { ...x, config: setOrDrop(x.config, f.name, v) } : x)) }))}
                            />
                          ))}
                          {c?.billing.mode === 'PER_USE' && (
                            <label className="block text-xs text-muted-foreground">
                              If funds or budget run short
                              <select className={cn(INPUT, 'mt-1')} disabled={readOnly} value={String(a.runtime?.onInsufficientFunds ?? 'PAUSE')} onChange={(e) => update((m) => ({ ...m, actions: m.actions.map((x) => (x.nodeId === a.nodeId ? { ...x, runtime: { ...(x.runtime || {}), onInsufficientFunds: e.target.value, ...(e.target.value === 'SKIP' ? { optional: true } : {}) } } : x)) }))}>
                                <option value="PAUSE">Pause the run and tell an admin</option>
                                <option value="BLOCK">Stop the run</option>
                                <option value="SKIP">Skip this step</option>
                              </select>
                            </label>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
                {!readOnly && (
                  <select
                    aria-label="Add an action"
                    className={cn(INPUT, 'mt-3')}
                    value=""
                    onChange={(e) => {
                      const c = caps.get(e.target.value);
                      if (c) update((m) => ({ ...m, actions: [...m.actions, { nodeId: newNodeId('step', [m.trigger.nodeId, m.conditions?.nodeId ?? '', ...m.actions.map((x) => x.nodeId)]), capability: { key: c.key, version: c.version }, config: {} }] }));
                    }}
                  >
                    <option value="">Add an action…</option>
                    {actions.map((c) => (
                      <option key={c.id} value={c.id} disabled={c.availability.state !== 'AVAILABLE'}>
                        {c.title}{c.availability.state !== 'AVAILABLE' ? ` (not available: ${c.availability.reasons.map(humanize).join(', ')})` : ''}
                      </option>
                    ))}
                  </select>
                )}
              </Section>
            </>
          )}
        </div>

        <aside className="space-y-4">
          {preview && (
            <div className="rounded-xl border border-border bg-surface p-4">
              <h2 className="text-sm font-medium text-foreground">Preview</h2>
              <p className="mt-1 text-xs text-muted-foreground">What it will do. Nothing runs until you publish.</p>
              <dl className="mt-3 space-y-2 text-[13px]">
                <div><dt className="text-xs text-muted-foreground">When</dt><dd className="text-foreground">{preview.when}</dd></div>
                {preview.ifs.length > 0 && (
                  <div><dt className="text-xs text-muted-foreground">Only if {model?.conditions?.match === 'OR' ? 'any' : 'all'}</dt>{preview.ifs.map((x) => <dd key={x} className="text-foreground">{x}</dd>)}</div>
                )}
                <div>
                  <dt className="text-xs text-muted-foreground">Then</dt>
                  {preview.then.length ? preview.then.map((x, i) => <dd key={i} className="flex gap-2 text-foreground"><StepNo n={i + 1} />{x}</dd>) : <dd className="text-muted-foreground">No actions yet</dd>}
                </div>
              </dl>
            </div>
          )}
          <CostPanel estimate={estimate} error={estimateError} />
        </aside>
      </div>
      {ruleId && <TestingStudio ruleId={ruleId} definition={definition} open={testing} onClose={() => setTesting(false)} />}
    </div>
  );
}

export function setOrDrop(config: JsonObject, key: string, v: JsonValue | undefined): JsonObject {
  const next = { ...config };
  if (v === undefined || v === '' || (Array.isArray(v) && !v.length)) delete next[key];
  else next[key] = v;
  return next;
}

export function StepNo({ n }: { n: number }) {
  return <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-md border border-border px-1 font-mono text-[11px] text-muted-foreground tabular-nums">{n}</span>;
}

function Section({ title, step, optional, children }: { title: string; step?: number; optional?: boolean; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-border bg-surface p-5">
      <h2 className="mb-3 flex items-center gap-2 text-sm font-medium text-foreground">
        {step !== undefined && <StepNo n={step} />}
        {title}
        {optional && <span className="text-xs font-normal text-muted-foreground">optional</span>}
      </h2>
      {children}
    </section>
  );
}

export function FieldError({ messages, id }: { messages?: string[]; id?: string }) {
  if (!messages?.length) return null;
  return (
    <p id={id} role="alert" className="mt-1.5 text-xs text-destructive">
      {messages.join(' ')}
    </p>
  );
}

export function FieldInput({
  field,
  value,
  disabled,
  pickers,
  variables,
  errors,
  onChange,
  idPrefix = 'f',
}: {
  idPrefix?: string;
  field: FieldSpec;
  value: JsonValue | undefined;
  disabled: boolean;
  pickers: Pickers;
  variables: Array<{ token: string; label: string }>;
  errors?: string[];
  onChange: (v: JsonValue | undefined) => void;
}) {
  const id = `${idPrefix}-${field.name}`;
  const errId = errors?.length ? `${id}-err` : undefined;
  const a11y = errors?.length ? { 'aria-invalid': true as const, 'aria-describedby': errId } : {};
  const options = field.entity && field.entity in pickers ? pickers[field.entity as keyof Pickers] : null;
  let control: React.ReactNode;
  if (field.type === 'enum') {
    control = (
      <select id={id} {...a11y} className={INPUT} disabled={disabled} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">Choose…</option>
        {field.enum?.map((o) => <option key={o} value={o}>{humanize(o)}</option>)}
      </select>
    );
  } else if (field.type === 'uuid' && options) {
    control = (
      <select id={id} {...a11y} className={INPUT} disabled={disabled} value={typeof value === 'string' ? value : ''} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">Choose…</option>
        {options.map((o) => <option key={o.id} value={o.id}>{o.label}{o.hint ? ` · ${humanize(o.hint)}` : ''}</option>)}
      </select>
    );
  } else if ((field.type === 'uuid[]' && options) || field.type === 'enum[]') {
    const chosen = Array.isArray(value) ? (value as string[]) : [];
    const list = field.type === 'enum[]' ? (field.enum || []).map((e) => ({ id: e, label: humanize(e) })) : (options as Option[]);
    control = (
      <div className="max-h-40 space-y-1 overflow-auto rounded-lg border border-border p-2">
        {list.map((o) => (
          <label key={o.id} className="flex items-center gap-2 text-[13px] text-foreground">
            <input type="checkbox" disabled={disabled} checked={chosen.includes(o.id)} onChange={(e) => onChange(e.target.checked ? [...chosen, o.id] : chosen.filter((x) => x !== o.id))} />
            {o.label}
          </label>
        ))}
        {!list.length && <p className="text-xs text-muted-foreground">Nothing to choose from</p>}
      </div>
    );
  } else if (field.type === 'boolean') {
    control = <input id={id} {...a11y} type="checkbox" disabled={disabled} checked={value === true} onChange={(e) => onChange(e.target.checked || undefined)} />;
  } else if (field.type === 'integer' || field.type === 'number') {
    control = <input id={id} {...a11y} type="number" className={INPUT} disabled={disabled} value={typeof value === 'number' ? value : ''} onChange={(e) => onChange(e.target.value === '' ? undefined : Number(e.target.value))} />;
  } else if (field.type === 'text' || field.type === 'string') {
    const isLong = field.type === 'text';
    const common = { id, ...a11y, disabled, value: typeof value === 'string' ? value : '', maxLength: field.maxLength, onChange: (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => onChange(e.target.value) };
    control = (
      <div>
        {isLong ? <textarea {...common} rows={3} className={cn(INPUT, 'h-auto py-2')} /> : <input {...common} className={INPUT} />}
        {variables.length > 0 && !disabled && (
          <select aria-label={`Insert a value into ${field.label}`} className="mt-1 h-7 rounded-md border border-border bg-surface px-2 text-xs text-muted-foreground" value="" onChange={(e) => e.target.value && onChange(`${typeof value === 'string' ? value : ''}${e.target.value}`)}>
            <option value="">Insert a value…</option>
            {variables.map((v) => <option key={v.token} value={v.token}>{v.label}</option>)}
          </select>
        )}
      </div>
    );
  } else {
    control = <p className="text-xs text-muted-foreground">Set in the advanced builder</p>;
  }
  return (
    <div>
      <label htmlFor={id} className="mb-1 block text-xs text-muted-foreground">
        {field.label}
        {field.required && <span className="text-destructive"> *</span>}
      </label>
      {control}
      <FieldError id={errId} messages={errors} />
    </div>
  );
}

export function ConditionRow({
  rule,
  disabled,
  pickers,
  fields = CONDITION_FIELDS,
  onChange,
  onRemove,
  onSwitchCustom,
}: {
  rule: SimpleCondition;
  disabled: boolean;
  pickers: Pickers;
  fields?: ConditionFieldSpec[];
  onChange: (r: SimpleCondition) => void;
  onRemove: () => void;
  onSwitchCustom?: () => void;
}) {
  const field = fields.find((f) => f.path === rule.path) ?? fields[0] ?? CONDITION_FIELDS[0];
  const ops = OPERATORS_BY_TYPE[field.type] ?? OPERATORS_BY_TYPE.text;
  const op = ops.find((o) => o.op === rule.operator) ?? ops[0];
  const v = rule.value;
  let valueControl: React.ReactNode = null;
  if (op.needsValue) {
    if (field.type === 'enum' && rule.operator === 'IN') {
      const chosen = Array.isArray(v) ? (v as string[]) : [];
      valueControl = (
        <div className="flex flex-wrap gap-2">
          {field.options?.map((o) => (
            <label key={o} className="flex items-center gap-1 text-xs text-foreground">
              <input type="checkbox" disabled={disabled} checked={chosen.includes(o)} onChange={(e) => onChange({ ...rule, value: e.target.checked ? [...chosen, o] : chosen.filter((x) => x !== o) })} />
              {humanize(o)}
            </label>
          ))}
        </div>
      );
    } else if (field.type === 'enum') {
      valueControl = (
        <select aria-label="Value" className={INPUT} disabled={disabled} value={typeof v === 'string' ? v : ''} onChange={(e) => onChange({ ...rule, value: e.target.value })}>
          {field.options?.map((o) => <option key={o} value={o}>{humanize(o)}</option>)}
        </select>
      );
    } else if (field.type === 'boolean') {
      valueControl = (
        <select aria-label="Value" className={INPUT} disabled={disabled} value={v === false ? 'false' : 'true'} onChange={(e) => onChange({ ...rule, value: e.target.value === 'true' })}>
          <option value="true">True</option>
          <option value="false">False</option>
        </select>
      );
    } else if (field.type === 'number') {
      valueControl = (
        <input aria-label="Value" type="number" className={INPUT} disabled={disabled} value={typeof v === 'number' ? v : ''} onChange={(e) => onChange({ ...rule, value: e.target.value === '' ? 0 : Number(e.target.value) })} />
      );
    } else if (field.type === 'date') {
      const relative = v && typeof v === 'object' && !Array.isArray(v) && (v as JsonObject).relative === 'now';
      const hours = relative ? -Number((v as JsonObject).offsetSeconds || 0) / 3600 : 0;
      valueControl = (
        <div className="flex gap-2">
          <select aria-label="Compared with" className={INPUT} disabled={disabled} value={relative ? 'now' : 'date'} onChange={(e) => onChange({ ...rule, value: e.target.value === 'now' ? { relative: 'now' } : new Date().toISOString().slice(0, 10) })}>
            <option value="now">now</option>
            <option value="date">a date</option>
          </select>
          {relative ? (
            <label className="flex items-center gap-1 text-xs text-muted-foreground">
              minus
              <input aria-label="Hours ago" type="number" min={0} className={cn(INPUT, 'w-20')} disabled={disabled} value={hours} onChange={(e) => onChange({ ...rule, value: Number(e.target.value) > 0 ? { relative: 'now', offsetSeconds: -Number(e.target.value) * 3600 } : { relative: 'now' } })} />
              h
            </label>
          ) : (
            <input aria-label="Date" type="date" className={INPUT} disabled={disabled} value={typeof v === 'string' ? v.slice(0, 10) : ''} onChange={(e) => onChange({ ...rule, value: e.target.value })} />
          )}
        </div>
      );
    } else if (field.type === 'id' || field.type === 'ids') {
      const list = field.path === 'task.projectId' ? pickers.project : field.path === 'task.departmentId' ? pickers.department : field.path === 'task.statusId' ? pickers.task_status : pickers.user;
      valueControl = (
        <select aria-label="Value" className={INPUT} disabled={disabled} value={typeof v === 'string' ? v : ''} onChange={(e) => onChange({ ...rule, value: e.target.value })}>
          <option value="">Choose…</option>
          {list.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
        </select>
      );
    } else {
      valueControl = <input aria-label="Value" className={INPUT} disabled={disabled} value={typeof v === 'string' ? v : ''} onChange={(e) => onChange({ ...rule, value: e.target.value })} />;
    }
  }
  const groups = Array.from(new Set(fields.map((f) => f.group).filter((g): g is string => Boolean(g))));
  return (
    <div className="grid grid-cols-1 items-start gap-2 sm:grid-cols-[150px_150px_1fr_32px]">
      <select
        aria-label="Field"
        className={INPUT}
        disabled={disabled}
        value={field.path}
        onChange={(e) => {
          if (e.target.value === '__custom__' && onSwitchCustom) {
            onSwitchCustom();
            return;
          }
          const f = fields.find((x) => x.path === e.target.value) ?? fields[0] ?? CONDITION_FIELDS[0];
          const fOps = OPERATORS_BY_TYPE[f.type] ?? OPERATORS_BY_TYPE.text;
          const first = fOps[0];
          const defaultVal = f.type === 'enum' ? (f.options?.[0] ?? '') : f.type === 'date' ? { relative: 'now' } : f.type === 'boolean' ? true : f.type === 'number' ? 0 : '';
          onChange({ path: f.path, operator: first.op, ...(first.needsValue ? { value: defaultVal } : {}) });
        }}
      >
        {groups.length > 1
          ? groups.map((g) => (
              <optgroup key={g} label={g}>
                {fields.filter((f) => f.group === g).map((f) => <option key={f.path} value={f.path}>{f.label}</option>)}
              </optgroup>
            ))
          : fields.map((f) => <option key={f.path} value={f.path}>{f.label}</option>)}
        {onSwitchCustom && <option value="__custom__">Custom path…</option>}
      </select>
      <select
        aria-label="Comparison"
        className={INPUT}
        disabled={disabled}
        value={op.op}
        onChange={(e) => {
          const next = ops.find((o) => o.op === e.target.value) ?? ops[0];
          const value = !next.needsValue ? undefined : next.op === 'IN' ? (typeof v === 'string' ? [v] : []) : Array.isArray(v) ? v[0] ?? '' : v ?? (field.type === 'boolean' ? true : field.type === 'number' ? 0 : '');
          onChange({ path: rule.path, operator: next.op, ...(value !== undefined ? { value } : {}) });
        }}
      >
        {ops.map((o) => <option key={o.op} value={o.op}>{o.label}</option>)}
      </select>
      <div>{valueControl}</div>
      {!disabled && (
        <Button variant="ghost" size="icon" aria-label="Remove condition" onClick={onRemove}>
          <Trash2 className="h-4 w-4" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

export function ScheduleEditor({ config, disabled, tz, onChange }: { config: JsonObject; disabled: boolean; tz?: string; onChange: (c: JsonObject) => void }) {
  const s = (config.schedule && typeof config.schedule === 'object' && !Array.isArray(config.schedule) ? config.schedule : {}) as JsonObject;
  const set = (patch: JsonObject) => onChange({ ...config, timezone: String(config.timezone || tz || 'UTC'), schedule: { ...s, ...patch } });
  return (
    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
      <select aria-label="Repeats" className={INPUT} disabled={disabled} value={String(s.kind || 'RECURRING')} onChange={(e) => onChange({ ...config, schedule: e.target.value === 'ONCE' ? { kind: 'ONCE', at: new Date(Date.now() + 3600_000).toISOString() } : { kind: 'RECURRING', every: 'DAY', interval: 1, at: '09:00' } })}>
        <option value="RECURRING">Repeats</option>
        <option value="ONCE">Once</option>
      </select>
      <input aria-label="Time zone" className={INPUT} disabled={disabled} value={String(config.timezone || tz || '')} onChange={(e) => onChange({ ...config, timezone: e.target.value })} />
      {s.kind === 'ONCE' ? (
        <input aria-label="At" type="datetime-local" className={INPUT} disabled={disabled} value={typeof s.at === 'string' ? s.at.slice(0, 16) : ''} onChange={(e) => set({ at: new Date(e.target.value).toISOString() })} />
      ) : (
        <>
          <div className="flex gap-2">
            <input aria-label="Every" type="number" min={1} className={cn(INPUT, 'w-20')} disabled={disabled} value={Number(s.interval || 1)} onChange={(e) => set({ interval: Math.max(1, Number(e.target.value)) })} />
            <select aria-label="Unit" className={INPUT} disabled={disabled} value={String(s.every || 'DAY')} onChange={(e) => set({ every: e.target.value })}>
              {['HOUR', 'DAY', 'WEEK', 'MONTH'].map((u) => <option key={u} value={u}>{humanize(u)}s</option>)}
            </select>
          </div>
          {s.every !== 'HOUR' && <input aria-label="At time" type="time" className={INPUT} disabled={disabled} value={String(s.at || '09:00')} onChange={(e) => set({ at: e.target.value })} />}
        </>
      )}
    </div>
  );
}

function CostPanel({ estimate, error }: { estimate: Estimate | null; error: string | null }) {
  const at = estimate ? new Date(estimate.estimatedAt).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '';
  return (
    <div className="rounded-xl border border-border bg-surface p-4">
      <h2 className="text-sm font-medium text-foreground">Cost</h2>
      {error && <p className="mt-2 text-xs text-destructive">{error}</p>}
      {!estimate && !error && <p className="mt-2 text-xs text-muted-foreground">Add an action to see what it costs</p>}
      {estimate && (
        <>
          <ul className="mt-3 space-y-2.5">
            {estimate.steps.map((s, i) => (
              <li key={s.nodeId} className="text-[13px]">
                <div className="flex items-start justify-between gap-2">
                  <span className="flex gap-2 text-foreground"><StepNo n={i + 1} />{s.title}</span>
                  <span className="shrink-0 text-right font-mono text-xs tabular-nums text-foreground">{costText(s.estimate)}</span>
                </div>
                <p className="ml-7 text-[11px] text-muted-foreground">
                  {classText(s.classification)}
                  {s.onInsufficientFunds ? ` · if short: ${humanize(s.onInsufficientFunds)}` : ''}
                </p>
              </li>
            ))}
          </ul>
          {estimate.spend?.paused && <p className="mt-3 text-xs text-destructive">Automation spending is paused: paid steps will wait</p>}
          {estimate.spend?.monthlyBudgetMinor !== null && estimate.spend?.monthlyBudgetMinor !== undefined && <p className="mt-2 text-xs text-muted-foreground">Monthly automation budget set</p>}
          <p className="mt-3 border-t border-border pt-3 text-[11px] leading-relaxed text-muted-foreground">
            Estimated at {at}. Prices are checked again when each step runs; this estimate does not approve any spending.{' '}
            {estimate.billingVisible ? <Link href={estimate.billingLink} className="underline underline-offset-2">Billing</Link> : 'Amounts are visible to people who can view billing.'}
          </p>
        </>
      )}
    </div>
  );
}

export function classText(c: string) {
  return c === 'PER_USE'
    ? 'Charged per use'
    : c === 'SERVICE_METERED'
      ? 'Metered by its own service (for example AI credits)'
      : c === 'RUN_METER'
        ? 'Counts toward your monthly runs'
        : c === 'NONE'
          ? 'Free'
          : 'Unknown';
}

export function costText(e: Estimate['steps'][number]['estimate']) {
  switch (e.kind) {
    case 'CHARGEABLE':
      return formatMinor(e.amountMinor, e.currency);
    case 'INCLUDED':
      return 'Included';
    case 'FREE':
      return 'Free';
    case 'NONE':
    case 'RUN_METER':
      return '—';
    case 'HIDDEN':
      return 'Hidden';
    case 'UNAVAILABLE':
      return 'Not available';
    default:
      return e.reason === 'PRICE_MISSING' ? 'No price yet' : 'Unknown';
  }
}
