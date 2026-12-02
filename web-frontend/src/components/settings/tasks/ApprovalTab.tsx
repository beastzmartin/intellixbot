'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Archive, ArrowDown, ArrowUp, ChevronDown, Copy, GripVertical, Pencil, Plus, Power, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { RuleEditor } from '@/components/approvals/RuleEditor';
import { RuleSimulator } from '@/components/approvals/RuleSimulator';
import { Confirm, field, iconButton, Label, Note, Picker, Status, Toggle } from '@/components/approvals/shared';
import { ApprovalPermissions, ApprovalRule, approvalsApi, ApprovalSettings, RuleOptions, RuleTemplate } from '@/lib/api/approvals.api';
import { CHECKPOINT_SHORT, emptyDefinition, MODE_TEXT, move, PART_TEXT, SCOPE_TEXT } from '@/lib/approvals/helpers';
import { cn } from '@/lib/utils';

interface Props {
  workspaceId: string;
  onStatusChange: (status: 'idle' | 'saving' | 'saved' | 'error', msg?: string) => void;
}
const VIEWS = [['rules', 'Rules'], ['settings', 'Settings'], ['test', 'Test'], ['history', 'Rule history'], ['audit', 'Audit']] as const;

export function ApprovalTab({ workspaceId, onStatusChange }: Props) {
  const [view, setView] = useState<(typeof VIEWS)[number][0]>('rules');
  const [can, setCan] = useState<ApprovalPermissions | null>(null);
  const [rules, setRules] = useState<ApprovalRule[] | null>(null);
  const [archived, setArchived] = useState(false);
  const [options, setOptions] = useState<RuleOptions | null>(null);
  const [settings, setSettings] = useState<ApprovalSettings | null>(null);
  const [templates, setTemplates] = useState<RuleTemplate[]>([]);
  const [editing, setEditing] = useState<ApprovalRule | null>(null);
  const [adding, setAdding] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [archiving, setArchiving] = useState<ApprovalRule | null>(null);
  const [turningOff, setTurningOff] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const [p, r, o, s, t] = await Promise.all([approvalsApi.permissions(workspaceId), approvalsApi.rules(workspaceId, archived), approvalsApi.ruleOptions(workspaceId), approvalsApi.getSettings(workspaceId), approvalsApi.templates(workspaceId)]);
      setCan(p);
      setRules(r);
      setOptions(o);
      setSettings(s);
      setTemplates(t);
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [workspaceId, archived]);
  useEffect(() => { setRules(null); load(); }, [load]);

  const run = async (id: string, fn: () => Promise<unknown>, done: string) => {
    if (busy) return;
    setBusy(id);
    onStatusChange('saving');
    try {
      await fn();
      await load();
      onStatusChange('saved', done);
    } catch (e) {
      onStatusChange('error', (e as Error).message);
      setError((e as Error).message);
    } finally {
      setBusy('');
    }
  };
  const order = (from: number, to: number) => {
    if (!rules || to < 0 || to >= rules.length || from === to) return;
    const next = move(rules, from, to);
    setRules(next);
    run('order', () => approvalsApi.orderRules(workspaceId, next.map((r) => r.id)), 'Order saved');
  };
  const create = (templateKey?: string, name = 'New approval rule') => run('create', async () => {
    const r = await approvalsApi.createRule(workspaceId, { name, templateKey, definition: templateKey ? undefined : emptyDefinition() });
    setAdding(false);
    setEditing(r);
  }, 'Draft created');
  const save = (n: Partial<ApprovalSettings>) => run('settings', () => approvalsApi.updateSettings(workspaceId, n), 'Settings saved');
  const label = (key: string, ids: string[] = []) => ids.map((id) => options?.fields.find((f) => f.key === key)?.options?.find((o) => o.value === id)?.label).filter(Boolean).join(', ');
  const manage = Boolean(can?.manage || can?.ruleEdit);

  if (error && !rules) return <Note bad text={error} />;
  if (!rules || !options || !settings || !can) return <div className="space-y-3"><Skeleton className="h-10 w-64" /><Skeleton className="h-20 w-full" /><Skeleton className="h-20 w-full" /></div>;

  return (
    <div className="space-y-5">
      <div className="flex gap-1 overflow-x-auto" role="tablist" aria-label="Approval settings">
        {VIEWS.filter(([k]) => k !== 'audit' || can.audit).map(([k, t]) => <button key={k} type="button" role="tab" aria-selected={view === k} onClick={() => setView(k)} className={cn('h-9 shrink-0 rounded-lg px-3 text-[13px]', view === k ? 'bg-surface-active font-medium' : 'text-muted-foreground hover:bg-surface-hover')}>{t}</button>)}
      </div>
      {error && <Note bad text={error} onClose={() => setError('')} />}
      {!settings.enabled && <Note text="Approvals are turned off. No new approval requests are created. Requests that are already pending stay valid." />}

      {view === 'rules' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-prose text-sm text-muted-foreground">{settings.evaluationMode === 'CUMULATIVE' ? 'Rules that match and may be combined run one after the other. Rules that do not fit together are never merged: then the first one applies.' : 'Rules are checked from top to bottom. The first published rule that matches applies.'}</p>
            <div className="flex gap-2">
              <Button variant="ghost" size="sm" onClick={() => setArchived(!archived)}>{archived ? 'Back to rules' : 'Archived'}</Button>
              {can.ruleCreate && !archived && <Button size="sm" onClick={() => setAdding(true)}><Plus className="h-4 w-4" aria-hidden /> New rule</Button>}
            </div>
          </div>
          {rules.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border px-4 py-12 text-center text-sm text-muted-foreground">{archived ? 'Nothing is archived.' : 'No approval rules yet. Tasks are completed without approval.'}</p>
          ) : (
            <ol className="space-y-2">
              {rules.map((r, i) => {
                const d = r.definition;
                const levels = d.builder === 'ADVANCED' ? (d.graph?.nodes || []).filter((n) => n.type.includes('APPROVAL')).map((n) => ({ id: n.id, name: n.name || 'Approval', mode: n.config?.mode, approvers: n.config?.approvers || [] })) : d.levels;
                return (
                  <li key={r.id} onDragOver={(e) => { if (drag !== null) { e.preventDefault(); setOver(i); } }} onDrop={() => { if (drag !== null) order(drag, i); setDrag(null); setOver(null); }} className={cn('rounded-xl border bg-surface', over === i && drag !== null ? 'border-primary' : 'border-border')}>
                    <div className="flex items-center gap-1 px-2 py-2.5">
                      {!archived && manage && <span draggable onDragStart={(e) => { setDrag(i); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => { setDrag(null); setOver(null); }} className="cursor-grab p-1 text-muted-foreground" aria-hidden><GripVertical className="h-4 w-4" /></span>}
                      <button type="button" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)} className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                        <span className="min-w-0 flex-1">
                          <span className="flex flex-wrap items-center gap-2"><span className="truncate text-sm font-medium">{i + 1}. {r.name}</span><Status value={r.status} />{r.hasDraftChanges && r.publishedVersion && <span className="text-xs text-muted-foreground">unpublished changes</span>}</span>
                          <span className="block truncate text-xs text-muted-foreground">{CHECKPOINT_SHORT[d.trigger.type]}, {d.method === 'NONE' ? 'no approval required' : d.method === 'AUTOMATIC' ? 'automatic approval' : `${levels.length} ${levels.length === 1 ? 'level' : 'levels'}: ${levels.map((l) => l.name).join(', ')}`}</span>
                        </span>
                        <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', open === r.id && 'rotate-180')} aria-hidden />
                      </button>
                      {!archived && manage && (
                        <span className="hidden shrink-0 sm:flex">
                          <button type="button" className={iconButton} aria-label={`Move ${r.name} up`} disabled={!i || Boolean(busy)} onClick={() => order(i, i - 1)}><ArrowUp className="h-4 w-4" /></button>
                          <button type="button" className={iconButton} aria-label={`Move ${r.name} down`} disabled={i === rules.length - 1 || Boolean(busy)} onClick={() => order(i, i + 1)}><ArrowDown className="h-4 w-4" /></button>
                        </span>
                      )}
                      {!archived && <button type="button" className={iconButton} aria-label={`Edit ${r.name}`} onClick={() => setEditing(r)}><Pencil className="h-4 w-4" /></button>}
                    </div>
                    {open === r.id && (
                      <div className="space-y-3 border-t border-border px-4 py-3 text-sm">
                        {r.description && <p className="text-muted-foreground">{r.description}</p>}
                        <dl className="space-y-1">
                          <div className="flex gap-2"><dt className="w-28 shrink-0 text-muted-foreground">Applies to</dt><dd>{d.scope.include.length ? d.scope.include.map((f) => `${SCOPE_TEXT[f.type]}: ${label({ DEPARTMENTS: 'department', PROJECTS: 'project', TAGS: 'tags' }[f.type] || 'assignee', f.ids) || `${f.ids?.length || 1} chosen`}`).join('; ') : 'All tasks'}{d.scope.exclude.length ? `, except ${d.scope.exclude.length} filter${d.scope.exclude.length > 1 ? 's' : ''}` : ''}</dd></div>
                          <div className="flex gap-2"><dt className="w-28 shrink-0 text-muted-foreground">Conditions</dt><dd>{d.conditions ? `${JSON.stringify(d.conditions).split('"field"').length - 1}` : 'None'}</dd></div>
                          {levels.map((l, n) => <div key={l.id} className="flex gap-2"><dt className="w-28 shrink-0 text-muted-foreground">Level {n + 1}</dt><dd>{l.approvers.map((a: any) => options.approverTypes[a.type] || a.type).join(', ')}, {MODE_TEXT[l.mode]?.toLowerCase()}</dd></div>)}
                          <div className="flex gap-2"><dt className="w-28 shrink-0 text-muted-foreground">Requests</dt><dd>{r.requestCount ?? 0}</dd></div>
                          {r.publishedVersion && <div className="flex gap-2"><dt className="w-28 shrink-0 text-muted-foreground">Published</dt><dd>version {r.publishedVersion}, {new Date(r.publishedAt!).toLocaleString()}</dd></div>}
                        </dl>
                        <div className="flex flex-wrap gap-2">
                          {!archived && can.ruleCreate && <Button size="sm" variant="ghost" onClick={() => run(r.id, () => approvalsApi.ruleAction(r.id, 'duplicate'), 'Copied as a draft')}><Copy className="h-3.5 w-3.5" aria-hidden /> Duplicate</Button>}
                          {!archived && r.publishedVersion && can.ruleEdit && <Button size="sm" variant="ghost" onClick={() => run(r.id, () => approvalsApi.ruleAction(r.id, r.isActive ? 'disable' : 'enable'), r.isActive ? 'Turned off' : 'Turned on')}><Power className="h-3.5 w-3.5" aria-hidden /> {r.isActive ? 'Turn off' : 'Turn on'}</Button>}
                          {can.ruleArchive && (archived ? <Button size="sm" variant="ghost" onClick={() => run(r.id, () => approvalsApi.ruleAction(r.id, 'restore'), 'Restored, turned off')}><RotateCcw className="h-3.5 w-3.5" aria-hidden /> Restore</Button> : <Button size="sm" variant="ghost" onClick={() => setArchiving(r)}><Archive className="h-3.5 w-3.5" aria-hidden /> Archive</Button>)}
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          )}
        </>
      )}

      {view === 'settings' && (
        <fieldset disabled={!can.manage || Boolean(busy)} className="max-w-3xl space-y-6">
          <section className="space-y-1">
            <Toggle label="Task approvals" hint="Turning this off stops new requests. Pending requests stay valid until they are decided or cancelled." checked={settings.enabled} onChange={(v) => (v ? save({ enabled: true }) : setTurningOff(true))} />
            <Toggle label="Independent review" hint="Nobody approves work they did themselves" checked={settings.independentReview} onChange={(independentReview) => save({ independentReview })} />
            <Toggle label="Allow self-approval exceptions" hint="Only for rules that ask for it. Every exception is recorded." checked={settings.allowSelfApproval} onChange={(allowSelfApproval) => save({ allowSelfApproval })} />
            <Toggle label="Comment required to approve" checked={settings.approveCommentRequired} onChange={(approveCommentRequired) => save({ approveCommentRequired })} />
            <Toggle label="Delegation" checked={settings.allowDelegation} onChange={(allowDelegation) => save({ allowDelegation })} />
            <Toggle label="Employees may withdraw submissions" checked={settings.allowWithdrawal} onChange={(allowWithdrawal) => save({ allowWithdrawal })} />
            <Toggle label="Bulk approval" hint="Only for rules that allow it" checked={settings.allowBulkApproval} onChange={(allowBulkApproval) => save({ allowBulkApproval })} />
            <Toggle label="Employees see who approves" checked={settings.showApprovers} onChange={(showApprovers) => save({ showApprovers })} />
            <Toggle label="Client approval" hint="Client reviewers decide in the client portal and never become members" checked={settings.allowExternalClient} onChange={(allowExternalClient) => save({ allowExternalClient })} />
          </section>
          <section className="grid gap-4 sm:grid-cols-2">
            <Label text="Default approval policy" hint="Used when no rule matches"><Picker label="Default policy" multiple={false} options={rules.filter((r) => r.publishedVersion).map((r) => ({ id: r.id, name: r.name }))} value={settings.defaultWorkflowId ? [settings.defaultWorkflowId] : []} onChange={([id]) => save({ defaultWorkflowId: id || null })} placeholder="No approval" /></Label>
            <Label text="When several rules match"><select className={field} value={settings.evaluationMode} onChange={(e) => save({ evaluationMode: e.target.value })}><option value="FIRST_MATCH">Use the first one</option><option value="CUMULATIVE">Combine compatible rules</option></select></Label>
            <Label text="Same person on several levels"><select className={field} value={settings.samePersonPolicy} onChange={(e) => save({ samePersonPolicy: e.target.value })}><option value="REQUIRE_EACH">Decides every level</option><option value="COUNT_ONCE">One approval counts for later levels</option><option value="EXCLUDE_LATER">Is left out of later levels</option></select></Label>
            <Label text="Revisions allowed"><input type="number" min={1} max={50} className={field} defaultValue={settings.maxRevisions} onBlur={(e) => Number(e.target.value) !== settings.maxRevisions && save({ maxRevisions: Number(e.target.value) })} /></Label>
            <Label text="Changes that cancel approvals" hint="When one of these changes after submission, the work has to be submitted again"><Picker label="Material fields" options={Object.entries(PART_TEXT).map(([id, name]) => ({ id, name }))} value={settings.materialFields} onChange={(materialFields) => materialFields.length && save({ materialFields })} /></Label>
            <Label text="Changes that restart the whole approval"><Picker label="Critical fields" options={Object.entries(PART_TEXT).map(([id, name]) => ({ id, name }))} value={settings.criticalFields} onChange={(criticalFields) => save({ criticalFields })} placeholder="None" /></Label>
            <Label text="Business hours" hint="In the workspace time zone, on the working days of its calendar"><div className="flex items-center gap-2"><input type="time" aria-label="From" className={field} defaultValue={settings.businessStart} onBlur={(e) => e.target.value && e.target.value !== settings.businessStart && save({ businessStart: e.target.value })} /><span className="text-xs text-muted-foreground">to</span><input type="time" aria-label="To" className={field} defaultValue={settings.businessEnd} onBlur={(e) => e.target.value && e.target.value !== settings.businessEnd && save({ businessEnd: e.target.value })} /></div></Label>
          </section>
          <p className="text-sm text-muted-foreground">Channels for approval notifications are set under <a className="text-primary hover:underline" href="/settings/notifications">notification settings</a>. Who may configure and decide approvals is set under Members &amp; Roles.</p>
        </fieldset>
      )}

      {view === 'test' && <div className="max-w-3xl"><p className="mb-4 text-sm text-muted-foreground">Uses the published rules. Nothing is created, changed or sent.</p><RuleSimulator workspaceId={workspaceId} options={options} /></div>}
      {view === 'history' && <RuleHistory workspaceId={workspaceId} rules={rules} />}
      {view === 'audit' && <AuditTrail workspaceId={workspaceId} />}

      <Dialog open={adding} onClose={() => setAdding(false)} title="New approval rule" description="Every choice creates a draft you can change. Nothing happens until you publish it." className="max-w-3xl">
        <div className="space-y-4 p-5">
          <Button variant="outline" loading={busy === 'create'} onClick={() => create()}>Start empty</Button>
          <ul className="grid gap-2 sm:grid-cols-2">
            {templates.map((t) => (
              <li key={t.key}>
                <button type="button" disabled={Boolean(busy)} onClick={() => create(t.key, t.name)} className="h-full w-full rounded-xl border border-border p-3 text-left hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="block text-sm font-medium">{t.name}</span>
                  <span className="block text-xs text-muted-foreground">{t.description}</span>
                  {t.needs && <span className="mt-1 block text-xs text-amber-700 dark:text-amber-300">{t.needs}</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      </Dialog>
      {editing && <RuleEditor key={editing.id} rule={editing} workspaceId={workspaceId} options={options} allowClient={settings.allowExternalClient} canEdit={Boolean(can.ruleEdit || can.manage)} canPublish={Boolean(can.rulePublish || can.manage)} onClose={() => { setEditing(null); load(); }} onSaved={() => load()} />}
      <Confirm open={Boolean(archiving)} title={`Archive "${archiving?.name}"`} text="New submissions no longer use it. Requests that are running finish with it." action="Archive" danger busy={Boolean(busy)} onClose={() => setArchiving(null)} onConfirm={() => { const r = archiving!; setArchiving(null); run(r.id, () => approvalsApi.ruleAction(r.id, 'archive'), 'Archived'); }} />
      <Confirm open={turningOff} title="Turn off task approvals" text="No new approval requests are created, and tasks without a pending request can be completed directly. Pending requests are neither approved nor cancelled." action="Turn off" danger busy={Boolean(busy)} onClose={() => setTurningOff(false)} onConfirm={() => { setTurningOff(false); save({ enabled: false }); }} />
    </div>
  );
}

function RuleHistory({ workspaceId, rules }: { workspaceId: string; rules: ApprovalRule[] }) {
  const [rule, setRule] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: any[]; meta: { total: number; limit: number } } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { setData(null); approvalsApi.executions(workspaceId, { workflowId: rule[0], page }).then(setData).catch((e) => setError(e.message)); }, [workspaceId, rule, page]);
  const TEXT: Record<string, string> = { MATCHED: 'Rule matched', DEFAULT: 'Default policy', NONE: 'No approval', CONFLICT: 'Rules not combined', AUTO_APPROVED: 'Approved automatically' };
  return (
    <div className="space-y-3">
      <div className="max-w-xs"><Picker label="Rule" multiple={false} options={rules.map((r) => ({ id: r.id, name: r.name }))} value={rule} onChange={(v) => { setRule(v); setPage(1); }} placeholder="All rules" /></div>
      {error && <Note bad text={error} />}
      {!data && !error && <Skeleton className="h-24 w-full" />}
      {data && !data.items.length && <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">No rule has run yet.</p>}
      <ul className="space-y-2">
        {data?.items.map((x) => (
          <li key={x.id}>
            <details className="rounded-xl border border-border px-4 py-2.5 text-sm">
              <summary className="cursor-pointer"><span className="font-medium">{x.task ? `${x.task.taskKey} ${x.task.title}` : CHECKPOINT_SHORT[x.checkpoint]}</span> <span className="text-muted-foreground">{TEXT[x.outcome] || x.outcome}{x.ruleName ? `: ${x.ruleName}` : ''}, {x.actorName}, {new Date(x.createdAt).toLocaleString()}</span></summary>
              <p className="mt-2 text-muted-foreground">{x.evaluation?.reason}</p>
              <ul className="mt-1 space-y-1">{(x.evaluation?.rules || []).map((r: any) => <li key={r.workflowId}>{r.selected ? '✓' : r.matched ? '–' : '✕'} {r.name} <span className="text-muted-foreground">{r.reason}</span></li>)}</ul>
            </details>
          </li>
        ))}
      </ul>
      {data && data.meta.total > data.meta.limit && <div className="flex gap-2"><Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={page * data.meta.limit >= data.meta.total} onClick={() => setPage(page + 1)}>Next</Button></div>}
    </div>
  );
}

function AuditTrail({ workspaceId }: { workspaceId: string }) {
  const [page, setPage] = useState(1);
  const [data, setData] = useState<{ items: any[]; meta: { total: number; totalPages: number } } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { approvalsApi.audit(workspaceId, { page }).then(setData).catch((e) => setError(e.message)); }, [workspaceId, page]);
  return (
    <div className="space-y-3">
      {error && <Note bad text={error} />}
      {!data && !error && <Skeleton className="h-24 w-full" />}
      <ul className="divide-y divide-border rounded-xl border border-border text-sm">
        {data?.items.map((x) => <li key={x.id} className="px-4 py-2.5"><p><span className="font-medium">{x.actor?.displayName || 'Member'}</span> <span className="text-muted-foreground">{x.text}{x.request?.task ? ` on ${x.request.task.taskKey} ${x.request.task.title}` : x.request?.title ? ` on ${x.request.title}` : ''}</span></p>{x.notes && <p className="break-words">{x.notes}</p>}<time className="text-xs text-muted-foreground" dateTime={x.createdAt}>{new Date(x.createdAt).toLocaleString()}</time></li>)}
      </ul>
      {data && data.meta.totalPages > 1 && <div className="flex items-center gap-2 text-sm"><Button size="sm" variant="outline" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</Button><Button size="sm" variant="outline" disabled={page >= data.meta.totalPages} onClick={() => setPage(page + 1)}>Next</Button><span className="text-muted-foreground">Page {page} of {data.meta.totalPages}</span></div>}
    </div>
  );
}
