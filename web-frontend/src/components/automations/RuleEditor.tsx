'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { ArrowLeft, ChevronDown, FlaskConical, Plus } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Skeleton } from '@/components/ui/Skeleton';
import { Catalog, ConditionGroup, ConditionItem, ConditionLeaf, EditorOptions, Issue, Rule, RuleDefinition, automationsApi } from '@/lib/api/automations.api';
import { effectiveTrigger, emptyDefinition, incompatibleConditions, isGroup, issuesAt, move, newId, summarize, triggerOf } from '@/lib/automations/quick-rules';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { cn } from '@/lib/utils';
import { ActionCard, ConditionRow, ScheduleEditor, SettingsPanel, TestDialog } from './editor-parts';
import { WebhookTriggerPanel } from './message-parts';
import { ConfirmDialog, PickerDialog, Select, StatusPill, errorMessage, fieldIssues, inputClass } from './shared';

/**
 * Quick Rule editor (DEC-301): WHEN one trigger, IF optional conditions, THEN ordered actions. Saving keeps a draft;
 * a rule that is on keeps running its published version until the draft is published.
 */
export function RuleEditor({ ruleId }: { ruleId: string | null }) {
  const { activeWorkspaceId: ws, hasPermission } = useWorkspace();
  const router = useRouter();
  const params = useSearchParams();
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [options, setOptions] = useState<EditorOptions | null>(null);
  const [rule, setRule] = useState<Rule | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [def, setDef] = useState<RuleDefinition>(emptyDefinition());
  const [dirty, setDirty] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [serverIssues, setServerIssues] = useState<Issue[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [picker, setPicker] = useState<'trigger' | 'action' | null>(null);
  const [openActions, setOpenActions] = useState<Set<string>>(new Set());
  const [showSettings, setShowSettings] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [testOpen, setTestOpen] = useState(params.get('test') === '1');
  const [confirmPause, setConfirmPause] = useState(false);
  const [leaveTo, setLeaveTo] = useState<string | null>(null);

  const can = {
    edit: ruleId ? hasPermission('automation.edit') : hasPermission('automation.create'),
    activate: hasPermission('automation.activate'),
    test: hasPermission('automation.test'),
  };

  const adopt = useCallback((r: Rule) => {
    setRule(r);
    setName(r.name);
    setDescription(r.description || '');
    setDef(r.draft);
    setServerIssues(r.issues || []);
    setDirty(false);
  }, []);

  useEffect(() => {
    if (!ws) return;
    let off = false;
    Promise.all([automationsApi.catalog(ws), automationsApi.options(ws), ruleId ? automationsApi.get(ws, ruleId) : Promise.resolve(null)])
      .then(([c, o, r]) => {
        if (off) return;
        setCatalog(c);
        setOptions(o);
        if (r) adopt(r);
      })
      .catch((e) => !off && setLoadError(errorMessage(e, 'Could not open the rule.')));
    return () => { off = true; };
  }, [ws, ruleId, adopt]);

  // Unsaved-change protection for reloads and closing the tab
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const trig = effectiveTrigger(catalog, def);
  const names = useMemo(() => Object.fromEntries([...(options?.members || []).map((m) => [m.id, m.name]), ...(options?.departments || []).map((d) => [d.id, d.name])]), [options]);
  const summary = summarize(catalog, def, names);
  const incompatible = useMemo(() => new Set(incompatibleConditions(def, trig)), [def, trig]);

  const change = (next: RuleDefinition) => {
    setDef(next);
    setDirty(true);
  };
  const setConditions = (items: ConditionItem[], match = def.conditions.match) => change({ ...def, conditions: { match, items } });

  const save = async (): Promise<Rule | null> => {
    if (!ws) return null;
    if (!name.trim()) {
      setNotice({ tone: 'error', text: 'Give the rule a name.' });
      return null;
    }
    setBusy('save');
    setNotice(null);
    try {
      const saved = rule
        ? await automationsApi.update(ws, rule.id, { name: name.trim(), description: description.trim() || null, definition: def, expectedRevision: rule.draftRevision })
        : await automationsApi.create(ws, { name: name.trim(), description: description.trim() || null, definition: def });
      adopt(saved);
      setNotice({ tone: 'ok', text: saved.status === 'ACTIVE' && saved.draftDiffersFromLive ? 'Draft saved. The rule keeps running its published version until you publish.' : 'Draft saved.' });
      if (!rule) router.replace(`/automations/${saved.id}`);
      return saved;
    } catch (e) {
      setNotice({ tone: 'error', text: errorMessage(e) });
      return null;
    } finally {
      setBusy(null);
    }
  };

  const publish = async (activate: boolean) => {
    if (!ws) return;
    const saved = dirty || !rule ? await save() : rule;
    if (!saved) return;
    setBusy(activate ? 'activate' : 'publish');
    try {
      const r = await automationsApi.publish(ws, saved.id, activate);
      adopt(r);
      setNotice({ tone: 'ok', text: activate ? `Published version ${r.publishedVersion}. The rule is on.` : `Published version ${r.publishedVersion}. The rule is ${r.status === 'ACTIVE' ? 'on' : 'off'}.` });
    } catch (e) {
      const issues = fieldIssues(e);
      if (issues.length) setServerIssues(issues);
      setNotice({ tone: 'error', text: issues.length ? `${errorMessage(e)} ${issues.filter((i) => i.severity === 'ERROR').length} to fix below.` : errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  const pause = async () => {
    if (!ws || !rule) return;
    setBusy('pause');
    try {
      adopt(await automationsApi.pause(ws, rule.id));
      setConfirmPause(false);
      setNotice({ tone: 'ok', text: 'The rule is off. Waiting runs were cancelled.' });
    } catch (e) {
      setNotice({ tone: 'error', text: errorMessage(e) });
    } finally {
      setBusy(null);
    }
  };

  const issues = serverIssues;

  if (loadError) return <div className="mx-auto max-w-3xl px-4 py-10 text-sm text-destructive">{loadError}</div>;
  if (!catalog) return <div className="mx-auto max-w-3xl space-y-3 px-4 py-6"><Skeleton className="h-10" /><Skeleton className="h-40" /><Skeleton className="h-40" /></div>;

  const triggerItems = catalog.triggers.map((t) => ({ key: t.key, label: t.label, description: t.description, group: t.module, disabledReason: t.availability.state === 'UNAVAILABLE' ? t.availability.reason : undefined }));
  const actionItems = catalog.actions.map((a) => {
    const wrongTrigger = (a.needsTask && trig && trig.resourceType !== 'task') || (a.needsIdea && trig && trig.resourceType !== 'idea');
    return {
      key: a.key,
      label: a.label,
      description: a.description,
      group: a.module,
      disabledReason: a.availability.state === 'UNAVAILABLE' ? a.availability.reason : wrongTrigger ? `Needs a ${a.needsTask ? 'task' : 'idea'} trigger.` : undefined,
    };
  });

  const leave = (href: string) => (dirty ? setLeaveTo(href) : router.push(href));
  const readOnly = !can.edit;

  return (
    <div className="mx-auto w-full min-w-0 max-w-3xl space-y-6 px-4 pb-40 pt-6 sm:px-6 sm:pb-24">
      <div className="flex items-center justify-between gap-3">
        <button type="button" onClick={() => leave('/automations')} className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-4 w-4" aria-hidden /> Automations
        </button>
        {rule && <StatusPill status={rule.status} />}
      </div>

      <section className="space-y-3">
        <input value={name} onChange={(e) => { setName(e.target.value); setDirty(true); }} placeholder="Name this rule" aria-label="Rule name" maxLength={120} readOnly={readOnly}
          className="w-full bg-transparent text-xl font-semibold text-foreground placeholder:text-muted-foreground focus:outline-none" />
        <input value={description} onChange={(e) => { setDescription(e.target.value); setDirty(true); }} placeholder="Add a description (optional)" aria-label="Description" maxLength={500} readOnly={readOnly}
          className="w-full bg-transparent text-[13px] text-muted-foreground placeholder:text-muted-foreground/70 focus:outline-none" />
        <p className="rounded-xl border border-border bg-canvas px-4 py-3 text-[15px] leading-relaxed text-foreground" aria-live="polite">{summary}</p>
        {rule?.status === 'ACTIVE' && rule.draftDiffersFromLive && (
          <p className="text-xs text-muted-foreground">Running now (version {rule.publishedVersion}): {rule.liveSummary}</p>
        )}
        {rule?.errorReason && <p className="text-xs text-destructive">{rule.errorReason}</p>}
      </section>

      {notice && (
        <p role="status" className={cn('rounded-lg border px-3 py-2 text-[13px]', notice.tone === 'error' ? 'border-destructive/40 text-destructive' : 'border-border text-foreground')}>{notice.text}</p>
      )}

      <fieldset disabled={readOnly} className="min-w-0 space-y-6">
        {/* WHEN */}
        <section aria-labelledby="when-h" className="space-y-3">
          <Heading id="when-h" step="When" text="What starts the rule?" />
          <button type="button" onClick={() => setPicker('trigger')} className={cn('flex w-full items-center justify-between gap-3 rounded-xl border bg-surface px-4 py-3 text-left hover:border-border-strong', issuesAt(issues, 'trigger').some((i) => i.severity === 'ERROR') ? 'border-destructive/40' : 'border-border')}>
            <span>
              <span className="block text-[13px] font-medium text-foreground">{trig ? trig.label : 'Choose a trigger'}</span>
              <span className="block text-xs text-muted-foreground">{trig ? trig.description : 'Tasks, ideas, approvals or a schedule.'}</span>
            </span>
            <ChevronDown className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
          {trig?.config === 'SCHEDULE' && (
            <div className="rounded-xl border border-border bg-surface p-4">
              <ScheduleEditor value={def.trigger.config?.schedule} timezone={options?.timezone || 'UTC'} onChange={(schedule) => change({ ...def, trigger: { ...def.trigger, config: { ...def.trigger.config, schedule } } })} />
            </div>
          )}
          {trig?.config === 'WEBHOOK' && (
            <div className="rounded-xl border border-border bg-surface p-4">
              <WebhookTriggerPanel ruleId={rule?.id ?? null} fields={def.trigger.config?.webhookFields || []}
                onFields={(webhookFields) => change({ ...def, trigger: { ...def.trigger, config: { ...def.trigger.config, webhookFields } } })} />
            </div>
          )}
          {trig?.config === 'DUE_SOON' && (
            <div className="flex items-center gap-2 rounded-xl border border-border bg-surface p-4 text-[13px]">
              <label htmlFor="due-hours">Remind when the due date is within</label>
              <input id="due-hours" type="number" min={1} max={336} value={def.trigger.config?.dueSoonHours ?? ''} onChange={(e) => change({ ...def, trigger: { ...def.trigger, config: { ...def.trigger.config, dueSoonHours: e.target.value ? Number(e.target.value) : undefined } } })} className={cn(inputClass, 'w-20')} />
              <span>hours</span>
            </div>
          )}
          {issuesAt(issues, 'trigger').map((i, k) => <p key={k} className="text-xs text-destructive">{i.message}</p>)}
        </section>

        {/* IF */}
        <section aria-labelledby="if-h" className="space-y-3">
          <Heading id="if-h" step="If" text="Only when these are true (optional)" />
          {def.conditions.items.length > 1 && (
            <div className="flex items-center gap-2 text-[13px]">
              <span className="text-muted-foreground">Match</span>
              <Select ariaLabel="How conditions combine" value={def.conditions.match} onChange={(m) => setConditions(def.conditions.items, m as 'ALL' | 'ANY')} options={[{ value: 'ALL', label: 'all conditions' }, { value: 'ANY', label: 'any condition' }]} className="w-auto" />
            </div>
          )}
          {incompatible.size > 0 && (
            <p className="rounded-lg border border-warning/50 px-3 py-2 text-xs text-warning-foreground">
              {incompatible.size} {incompatible.size === 1 ? 'condition does' : 'conditions do'} not fit the chosen trigger. They are kept so nothing is lost; change or remove them before publishing.
            </p>
          )}
          <div className="space-y-2">
            {def.conditions.items.map((c, i) => isGroup(c) ? (
              <GroupBox key={c.id} group={c} index={i} count={def.conditions.items.length}
                onChange={(g) => setConditions(def.conditions.items.map((x, j) => (j === i ? g : x)))}
                onRemove={() => setConditions(def.conditions.items.filter((_, j) => j !== i))}
                onMove={(d) => setConditions(move(def.conditions.items, i, i + d))}
                render={(leaf, j, setLeaf, removeLeaf) => (
                  <ConditionRow key={leaf.id} catalog={catalog} trig={trig} options={options} cond={leaf} index={j} count={c.items.length} issues={issuesAt(issues, `conditions.${i}.${j}`)} incompatible={incompatible.has(c.id) && !trig?.fields.some((f) => f.key === leaf.field)}
                    onChange={setLeaf} onRemove={removeLeaf}
                    onDuplicate={() => setConditionsInGroup(c, i, [...c.items.slice(0, j + 1), { ...leaf, id: newId('c') }, ...c.items.slice(j + 1)])}
                    onMove={(d) => setConditionsInGroup(c, i, move(c.items, j, j + d))} />
                )}
              />
            ) : (
              <ConditionRow key={c.id} catalog={catalog} trig={trig} options={options} cond={c} index={i} count={def.conditions.items.length} issues={issuesAt(issues, `conditions.${i}`)} incompatible={incompatible.has(c.id)}
                onChange={(next) => setConditions(def.conditions.items.map((x, j) => (j === i ? next : x)))}
                onRemove={() => setConditions(def.conditions.items.filter((_, j) => j !== i))}
                onDuplicate={() => setConditions([...def.conditions.items.slice(0, i + 1), { ...c, id: newId('c') }, ...def.conditions.items.slice(i + 1)])}
                onMove={(d) => setConditions(move(def.conditions.items, i, i + d))} />
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" size="sm" disabled={!trig} onClick={() => setConditions([...def.conditions.items, blankLeaf(trig, catalog)])}>
              <Plus className="h-3.5 w-3.5" aria-hidden /> Add condition
            </Button>
            <button type="button" onClick={() => setShowAdvanced((v) => !v)} aria-expanded={showAdvanced} className="text-xs text-muted-foreground hover:text-foreground">
              Advanced conditions
            </button>
            {showAdvanced && (
              <Button type="button" variant="ghost" size="sm" disabled={!trig} onClick={() => setConditions([...def.conditions.items, { id: newId('g'), match: 'ANY', items: [blankLeaf(trig, catalog)] }])}>
                <Plus className="h-3.5 w-3.5" aria-hidden /> Add a group (and / or)
              </Button>
            )}
          </div>
        </section>

        {/* THEN */}
        <section aria-labelledby="then-h" className="space-y-3">
          <Heading id="then-h" step="Then" text="Do these, in order" />
          <div className="space-y-2">
            {def.actions.map((a, i) => (
              <ActionCard key={a.id} catalog={catalog} def={def} options={options} action={a} index={i} count={def.actions.length} issues={issuesAt(issues, `actions.${i}`)}
                open={openActions.has(a.id)}
                onToggle={() => setOpenActions((s) => { const n = new Set(s); n.has(a.id) ? n.delete(a.id) : n.add(a.id); return n; })}
                onChange={(next) => change({ ...def, actions: def.actions.map((x, j) => (j === i ? next : x)) })}
                onRemove={() => change({ ...def, actions: def.actions.filter((_, j) => j !== i) })}
                onDuplicate={() => { const copy = { ...a, id: newId('a'), config: structuredClone(a.config) }; change({ ...def, actions: [...def.actions.slice(0, i + 1), copy, ...def.actions.slice(i + 1)] }); setOpenActions((s) => new Set(s).add(copy.id)); }}
                onMove={(d) => change({ ...def, actions: move(def.actions, i, i + d) })} />
            ))}
          </div>
          <Button type="button" variant="outline" size="sm" disabled={!trig} onClick={() => setPicker('action')}>
            <Plus className="h-3.5 w-3.5" aria-hidden /> Add action
          </Button>
          {issuesAt(issues, 'actions').filter((i) => i.path === 'actions').map((i, k) => <p key={k} className="text-xs text-destructive">{i.message}</p>)}
        </section>

        {/* Settings */}
        <section className="rounded-xl border border-border bg-surface">
          <button type="button" onClick={() => setShowSettings((v) => !v)} aria-expanded={showSettings} className="flex w-full items-center justify-between px-4 py-3 text-left">
            <span>
              <span className="block text-[13px] font-medium text-foreground">Timing and safety</span>
              <span className="block text-xs text-muted-foreground">Delay, retries, cooldown and limits. The defaults are safe.</span>
            </span>
            <ChevronDown className={cn('h-4 w-4 text-muted-foreground transition-transform', showSettings && 'rotate-180')} aria-hidden />
          </button>
          {showSettings && <div className="border-t border-border-subtle p-4"><SettingsPanel value={def.settings} onChange={(settings) => change({ ...def, settings })} issues={issues} /></div>}
        </section>
      </fieldset>

      {/* Sticky footer */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-surface/95 backdrop-blur supports-[backdrop-filter]:bg-surface/80">
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-end gap-2 px-4 py-3 sm:px-6">
          <span className="mr-auto hidden text-xs text-muted-foreground sm:inline">{dirty ? 'Unsaved changes' : rule ? `Saved · ${rule.publishedVersion ? `version ${rule.publishedVersion} published` : 'not published yet'}` : 'New rule'}</span>
          {can.test && rule && (
            <Button variant="ghost" onClick={() => setTestOpen(true)}>
              <FlaskConical className="h-4 w-4" aria-hidden /> Test
            </Button>
          )}
          {can.edit && <Button variant="outline" loading={busy === 'save'} onClick={() => void save()} disabled={Boolean(busy) || (!dirty && Boolean(rule))}>Save draft</Button>}
          {can.activate && rule?.status === 'ACTIVE' && <Button variant="outline" loading={busy === 'pause'} onClick={() => setConfirmPause(true)}>Turn off</Button>}
          {can.activate && rule?.status === 'ACTIVE' && (dirty || rule.draftDiffersFromLive) && <Button loading={busy === 'publish'} onClick={() => void publish(false)}>Publish changes</Button>}
          {can.activate && rule?.status !== 'ACTIVE' && (
            <>
              <Button variant="outline" loading={busy === 'publish'} onClick={() => void publish(false)} disabled={Boolean(busy)}>Publish</Button>
              <Button loading={busy === 'activate'} onClick={() => void publish(true)} disabled={Boolean(busy)}>Publish and turn on</Button>
            </>
          )}
        </div>
      </div>

      <PickerDialog open={picker === 'trigger'} title="What starts the rule?" items={triggerItems} selected={def.trigger.key} onClose={() => setPicker(null)}
        onPick={(key) => {
          const t = triggerOf(catalog, key);
          change({ ...def, trigger: { key, config: t?.config === 'DUE_SOON' ? { dueSoonHours: 24 } : t?.config === 'SCHEDULE' ? { schedule: { kind: 'DAILY', time: '09:00', timezone: options?.timezone || 'UTC' } } : t?.config === 'WEBHOOK' ? { webhookFields: [] } : {} } });
          setPicker(null);
        }} />
      <PickerDialog open={picker === 'action'} title="Add an action" items={actionItems} onClose={() => setPicker(null)}
        onPick={(key) => {
          const id = newId('a');
          const ad = catalog.actions.find((a) => a.key === key);
          const recipient = trig?.resourceType === 'task' ? 'TASK_ASSIGNEES' : 'RULE_OWNER';
          const config: Record<string, unknown> =
            key === 'notify.in_app' || key === 'notify.email' ? { recipient }
            : key === 'notify.whatsapp' ? { recipient, connectionId: options?.whatsappSenders?.[0]?.id, params: [] }
            : key === 'webhook.send' ? { method: 'POST', headers: {} }
            : key === 'task.assign' ? { mode: 'ADD' } : {};
          change({ ...def, actions: [...def.actions, { id, key, config }] });
          if (ad?.params.length) setOpenActions((s) => new Set(s).add(id));
          setPicker(null);
        }} />
      {rule && ws && <TestDialog open={testOpen} onClose={() => setTestOpen(false)} trig={trig} def={def} run={(body) => automationsApi.test(ws, rule.id, body)} />}
      <ConfirmDialog open={confirmPause} title="Turn off this rule?" body="Runs waiting to start are cancelled. Actions that already happened stay as they are." confirmLabel="Turn off" busy={busy === 'pause'} onClose={() => setConfirmPause(false)} onConfirm={() => void pause()} />
      <ConfirmDialog open={Boolean(leaveTo)} title="Leave without saving?" body="Your changes to this rule will be lost." confirmLabel="Leave" destructive onClose={() => setLeaveTo(null)} onConfirm={() => { const to = leaveTo!; setDirty(false); setLeaveTo(null); router.push(to); }} />
    </div>
  );

  function setConditionsInGroup(g: ConditionGroup, i: number, items: ConditionLeaf[]) {
    setConditions(def.conditions.items.map((x, j) => (j === i ? { ...g, items } : x)));
  }
}

function blankLeaf(trig: ReturnType<typeof triggerOf>, catalog: Catalog): ConditionLeaf {
  const f = trig?.fields[0];
  return { id: newId('c'), field: f?.key || '', operator: f ? catalog.operatorsByType[f.type][0] : '' };
}

function Heading({ id, step, text }: { id: string; step: string; text: string }) {
  return (
    <h2 id={id} className="flex items-baseline gap-2">
      <span className="font-mono text-xs uppercase tracking-normal text-primary-ink">{step}</span>
      <span className="text-[13px] font-medium text-foreground">{text}</span>
    </h2>
  );
}

function GroupBox({ group, index, count, onChange, onRemove, onMove, render }: {
  group: ConditionGroup;
  index: number;
  count: number;
  onChange: (g: ConditionGroup) => void;
  onRemove: () => void;
  onMove: (d: -1 | 1) => void;
  render: (leaf: ConditionLeaf, j: number, set: (l: ConditionLeaf) => void, remove: () => void) => React.ReactNode;
}) {
  return (
    <div className="space-y-2 rounded-xl border border-dashed border-border-strong p-2.5">
      <div className="flex items-center gap-2 text-xs">
        <span className="text-muted-foreground">Group: match</span>
        <Select ariaLabel={`Group ${index + 1} match`} value={group.match} onChange={(m) => onChange({ ...group, match: m as 'ALL' | 'ANY' })} options={[{ value: 'ALL', label: 'all' }, { value: 'ANY', label: 'any' }]} className="h-7 w-auto text-xs" />
        <div className="ml-auto flex gap-1">
          <Button type="button" size="sm" variant="ghost" disabled={index === 0} onClick={() => onMove(-1)}>Up</Button>
          <Button type="button" size="sm" variant="ghost" disabled={index === count - 1} onClick={() => onMove(1)}>Down</Button>
          <Button type="button" size="sm" variant="ghost" onClick={onRemove}>Remove group</Button>
        </div>
      </div>
      {group.items.map((leaf, j) => render(leaf, j, (l) => onChange({ ...group, items: group.items.map((x, k) => (k === j ? l : x)) }), () => onChange({ ...group, items: group.items.filter((_, k) => k !== j) })))}
      <Button type="button" size="sm" variant="ghost" onClick={() => onChange({ ...group, items: [...group.items, { id: newId('c'), field: group.items[0]?.field || '', operator: group.items[0]?.operator || '' }] })}>
        <Plus className="h-3.5 w-3.5" aria-hidden /> Add to group
      </Button>
    </div>
  );
}
