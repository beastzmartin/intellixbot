'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { ApprovalRule, approvalsApi, RuleAction, RuleDefinition, RuleIssue, RuleOptions, ScopeFilter } from '@/lib/api/approvals.api';
import { ACTION_TEXT, CHECKPOINT_TEXT, graphFromLevels, SCOPE_TEXT } from '@/lib/approvals/helpers';
import { cn } from '@/lib/utils';
import { ConditionBuilder } from './ConditionBuilder';
import { LevelsEditor } from './LevelEditor';
import { RuleSimulator } from './RuleSimulator';
import { area, Confirm, field, iconButton, Label, Note, Picker, Status, Toggle } from './shared';
import { WorkflowCanvas } from './WorkflowCanvas';

const EVENTS: Array<[string, string]> = [
  ['approval.requested', 'Approval requested'], ['approval.level_activated', 'Next level reached'], ['approval.reminder', 'Reminders'], ['approval.deadline_approaching', 'Deadline approaching'], ['approval.overdue', 'Overdue'], ['approval.escalated', 'Escalated'],
  ['approval.approved', 'Approved'], ['approval.changes_requested', 'Changes requested'], ['approval.rejected', 'Rejected'], ['approval.resubmitted', 'Resubmitted'], ['approval.reassigned', 'Reassigned'], ['approval.delegated', 'Delegated'], ['approval.workflow.completed', 'Finished'],
];
const SECTIONS = [['when', 'When and where'], ['who', 'Approval'], ['before', 'Before submitting'], ['after', 'Afterwards'], ['notify', 'Notifications'], ['test', 'Test'], ['versions', 'Versions']] as const;

function Scope({ value, onChange, options, label }: { value: ScopeFilter[]; onChange: (v: ScopeFilter[]) => void; options: RuleOptions; label: string }) {
  const opt = (k: string) => options.fields.find((f) => f.key === k)?.options?.map((o) => ({ id: o.value, name: o.label })) || [];
  const of: Record<string, Array<{ id: string; name: string }>> = { DEPARTMENTS: opt('department'), PROJECTS: opt('project'), EMPLOYEES: opt('assignee'), CREATORS: opt('assignee'), ASSIGNEES: opt('assignee'), TEAMS: options.teams, ROLES: options.roles.map((r) => ({ id: r.key, name: r.name })), TAGS: opt('tags'), CATEGORIES: opt('category'), RECURRING: options.recurring };
  return (
    <div className="space-y-2">
      {value.map((f, i) => {
        const set = (n: Partial<ScopeFilter>) => onChange(value.map((x, j) => (j === i ? { ...x, ...n } : x)));
        return (
          <div key={i} className="grid items-start gap-2 sm:grid-cols-[14rem_1fr_auto]">
            <select className={field} aria-label={`${label} filter`} value={f.type} onChange={(e) => onChange(value.map((x, j) => (j === i ? { type: e.target.value, ids: [] } : x)))}>{Object.entries(SCOPE_TEXT).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
            {f.type === 'CUSTOM_FIELD' ? <ConditionBuilder value={f.condition ? { op: 'AND', items: [f.condition] } : null} onChange={(g) => set({ condition: g?.items[0] as any })} options={options} empty="Choose the field." /> : (
              <div className="space-y-1">
                <Picker label={SCOPE_TEXT[f.type]} options={of[f.type] || []} value={f.ids || []} onChange={(ids) => set({ ids })} />
                {f.type === 'DEPARTMENTS' && <label className="flex items-center gap-2 text-xs text-muted-foreground"><input type="checkbox" checked={f.includeChildren !== false} onChange={(e) => set({ includeChildren: e.target.checked })} /> Include sub-departments</label>}
              </div>
            )}
            <button type="button" className={iconButton} aria-label="Remove filter" onClick={() => onChange(value.filter((_, j) => j !== i))}><X className="h-4 w-4" /></button>
          </div>
        );
      })}
      <Button type="button" size="sm" variant="ghost" onClick={() => onChange([...value, { type: 'DEPARTMENTS', ids: [] }])}><Plus className="h-3.5 w-3.5" aria-hidden /> Add filter</Button>
    </div>
  );
}

function Actions({ value, onChange, options, label, final }: { value: RuleAction[]; onChange: (v: RuleAction[]) => void; options: RuleOptions; label: string; final?: boolean }) {
  const opt = (k: string) => options.fields.find((f) => f.key === k)?.options?.map((o) => ({ id: o.value, name: o.label })) || [];
  return (
    <div className="space-y-2">
      {value.map((a, i) => {
        const c = a.config || {};
        const set = (n: Record<string, any>) => onChange(value.map((x, j) => (j === i ? { ...x, config: { ...c, ...n } } : x)));
        const one = (k: string, list: Array<{ id: string; name: string }>, text: string) => <Picker label={text} multiple={false} options={list} value={c[k] ? [c[k]] : []} onChange={([v]) => set({ [k]: v })} placeholder={text} />;
        return (
          <div key={i} className="grid items-start gap-2 sm:grid-cols-[14rem_1fr_auto]">
            <select className={field} aria-label={`${label} action`} value={a.type} onChange={(e) => onChange(value.map((x, j) => (j === i ? { type: e.target.value, config: {} } : x)))}>{Object.entries(ACTION_TEXT).filter(([k]) => k !== 'COMPLETE_TASK' || final).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
            <div className="min-w-0 space-y-2">
              {a.type === 'UPDATE_STATUS' && one('statusId', opt('status'), 'Status')}
              {(a.type === 'ADD_TAG' || a.type === 'REMOVE_TAG') && one('labelId', opt('tags'), 'Tag')}
              {a.type === 'ASSIGN_TASK' && one('userId', options.members, 'Member')}
              {a.type === 'TRIGGER_AUTOMATION' && one('ruleId', options.automations, 'Automation')}
              {a.type === 'ADD_COMMENT' && <textarea rows={2} className={area} aria-label="Comment" value={c.content || ''} onChange={(e) => set({ content: e.target.value })} placeholder="Comment. {{task_key}} and {{task_title}} are filled in." />}
              {a.type === 'UPDATE_FIELD' && <>{one('customFieldId', options.fields.filter((f) => f.key.startsWith('cf:')).map((f) => ({ id: f.key.slice(3), name: f.label })), 'Custom field')}<input className={field} aria-label="Value" placeholder="Value" value={c.value || ''} onChange={(e) => set({ value: e.target.value })} /></>}
              {a.type === 'CREATE_TASK' && <><input className={field} aria-label="Title" placeholder="Title of the new task" value={c.title || ''} onChange={(e) => set({ title: e.target.value })} /><Picker label="Assignees" options={options.members} value={c.assigneeIds || []} onChange={(assigneeIds) => set({ assigneeIds })} placeholder="Assignees" /><input type="number" min={0} className={field} aria-label="Due in days" placeholder="Due in days" value={c.dueInDays || ''} onChange={(e) => set({ dueInDays: Number(e.target.value) || undefined })} /></>}
              {a.type === 'SEND_NOTIFICATION' && <><select className={field} aria-label="Recipient" value={c.to || 'SUBMITTER'} onChange={(e) => set({ to: e.target.value })}><option value="SUBMITTER">The submitter</option><option value="PERFORMERS">Everybody who did the work</option><option value="CREATOR">The task creator</option></select><input className={field} aria-label="Message" placeholder="Message" value={c.message || ''} onChange={(e) => set({ message: e.target.value })} /></>}
            </div>
            <button type="button" className={iconButton} aria-label="Remove action" onClick={() => onChange(value.filter((_, j) => j !== i))}><X className="h-4 w-4" /></button>
          </div>
        );
      })}
      <Button type="button" size="sm" variant="ghost" onClick={() => onChange([...value, { type: 'SEND_NOTIFICATION', config: {} }])}><Plus className="h-3.5 w-3.5" aria-hidden /> Add action</Button>
    </div>
  );
}

export function RuleEditor({ rule, workspaceId, options, allowClient, canPublish, canEdit, onClose, onSaved }: { rule: ApprovalRule; workspaceId: string; options: RuleOptions; allowClient: boolean; canPublish: boolean; canEdit: boolean; onClose: () => void; onSaved: (r: ApprovalRule) => void }) {
  const [saved, setSaved] = useState(rule);
  const [name, setName] = useState(rule.name);
  const [description, setDescription] = useState(rule.description || '');
  const [def, setDef] = useState<RuleDefinition>(rule.definition);
  const [section, setSection] = useState<(typeof SECTIONS)[number][0]>('when');
  const [issues, setIssues] = useState<RuleIssue[]>([]);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState('');
  const [publishing, setPublishing] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [canvas, setCanvas] = useState(0);
  const base = useRef(JSON.stringify(rule.definition));
  const dirty = name !== saved.name || description !== (saved.description || '') || JSON.stringify(def) !== base.current;
  const set = (n: Partial<RuleDefinition>) => setDef((d) => ({ ...d, ...n }));
  const opt = (k: string) => options.fields.find((f) => f.key === k)?.options?.map((o) => ({ id: o.value, name: o.label })) || [];
  const errors = useMemo(() => issues.filter((i) => i.severity === 'ERROR'), [issues]);

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => approvalsApi.validate(workspaceId, def).then((x) => live && setIssues(x)).catch(() => undefined), 500);
    return () => { live = false; clearTimeout(t); };
  }, [def, workspaceId]);
  useEffect(() => { approvalsApi.rule(rule.id).then((r) => setSaved((s) => ({ ...s, versions: r.versions }))).catch(() => undefined); }, [rule.id]);

  const save = async () => {
    const r = await approvalsApi.updateRule(saved.id, { name, description, definition: def, expectedUpdatedAt: saved.updatedAt });
    base.current = JSON.stringify(def);
    setSaved((s) => ({ ...r, versions: s.versions }));
    onSaved(r);
    return r;
  };
  const run = async (what: string, fn: () => Promise<string>) => {
    if (busy) return;
    setBusy(what);
    setError('');
    setNote('');
    try { setNote(await fn()); } catch (e) { setError((e as Error).message); } finally { setBusy(''); }
  };
  const advanced = def.builder === 'ADVANCED';

  return (
    <>
      <Dialog open onClose={() => (dirty ? setLeaving(true) : onClose())} variant="side" ariaLabel="Edit approval rule" className={cn(advanced && section === 'who' ? 'sm:max-w-[min(1400px,96vw)]' : 'sm:max-w-3xl')} title={name || 'Approval rule'} description={saved.publishedVersion ? `Version ${saved.publishedVersion} is published. Running requests keep the version they started with.` : 'Draft. Nothing happens until it is published.'}>
        <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-5 py-2" role="tablist" aria-label="Rule sections">
          {SECTIONS.map(([k, t]) => <button key={k} role="tab" type="button" aria-selected={section === k} onClick={() => setSection(k)} className={cn('h-8 shrink-0 rounded-lg px-3 text-[13px]', section === k ? 'bg-surface-active font-medium' : 'text-muted-foreground hover:bg-surface-hover')}>{t}</button>)}
        </div>
        <fieldset disabled={!canEdit} className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-5">
          {error && <Note bad text={error} onClose={() => setError('')} />}
          {note && <Note text={note} onClose={() => setNote('')} />}
          {section === 'when' && (
            <>
              <Label text="Rule name" htmlFor="rule-name"><input id="rule-name" className={field} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></Label>
              <Label text="Description" htmlFor="rule-text"><textarea id="rule-text" rows={2} className={area} value={description} maxLength={1000} onChange={(e) => setDescription(e.target.value)} /></Label>
              <Label text="Trigger"><select className={field} value={def.trigger.type} onChange={(e) => set({ trigger: { type: e.target.value } })}>{Object.entries(CHECKPOINT_TEXT).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Label>
              {def.trigger.type === 'STATUS' && <Label text="Statuses"><Picker label="Statuses" options={opt('status')} value={def.trigger.statusIds || []} onChange={(statusIds) => set({ trigger: { ...def.trigger, statusIds } })} /></Label>}
              {def.trigger.type === 'MILESTONE' && <Label text="Milestones" hint="Empty covers every milestone"><Picker label="Milestones" options={opt('milestone')} value={def.trigger.milestoneIds || []} onChange={(milestoneIds) => set({ trigger: { ...def.trigger, milestoneIds } })} placeholder="All" /></Label>}
              <Label text="Applies to" hint="Without a filter the rule covers every task. Filters of one kind are alternatives; every kind has to fit."><Scope label="Include" value={def.scope.include} onChange={(include) => set({ scope: { ...def.scope, include } })} options={options} /></Label>
              <Label text="Except"><Scope label="Exclude" value={def.scope.exclude} onChange={(exclude) => set({ scope: { ...def.scope, exclude } })} options={options} /></Label>
              <Label text="Conditions"><ConditionBuilder value={def.conditions} onChange={(conditions) => set({ conditions })} options={options} /></Label>
              <Toggle label="May be combined with other matching rules" hint="Only used in cumulative mode, and only with rules that agree on everything else" checked={def.cumulative} onChange={(cumulative) => set({ cumulative })} />
            </>
          )}
          {section === 'who' && (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <Label text="Method"><select className={field} value={def.method} onChange={(e) => set({ method: e.target.value as any, ...(e.target.value !== 'APPROVAL' ? { levels: [], builder: 'BASIC' } : {}) })}><option value="APPROVAL">People approve</option><option value="AUTOMATIC">Approve automatically when everything matches</option><option value="NONE">No approval required</option></select></Label>
                {def.method === 'APPROVAL' && <Label text="Builder"><select className={field} value={def.builder} onChange={(e) => { if (e.target.value === 'ADVANCED') { set({ builder: 'ADVANCED', graph: def.graph?.nodes?.length ? def.graph : graphFromLevels(def.levels, def.chain === 'PARALLEL') }); setCanvas(canvas + 1); } else setSwitching(true); }}><option value="BASIC">Basic: levels</option><option value="ADVANCED">Advanced: visual workflow</option></select></Label>}
              </div>
              {def.method === 'AUTOMATIC' && <p className="text-sm text-muted-foreground">Nobody is asked. Required proof, checklists and other requirements still apply, and rules with approval levels are not skipped by it.</p>}
              {def.method === 'NONE' && <p className="text-sm text-muted-foreground">Tasks that match are exempt from rules further down and from the default policy.</p>}
              {def.method === 'APPROVAL' && !advanced && (
                <>
                  <Label text="Order"><select className={field} value={def.chain} onChange={(e) => set({ chain: e.target.value as any })}><option value="SEQUENTIAL">One level after the other</option><option value="PARALLEL">All levels at the same time</option></select></Label>
                  <LevelsEditor levels={def.levels} onChange={(levels) => set({ levels })} options={options} allowClient={allowClient} />
                </>
              )}
              {def.method === 'APPROVAL' && advanced && <WorkflowCanvas key={canvas} graph={def.graph || { nodes: [], edges: [] }} onChange={(graph) => set({ graph })} options={options} issues={issues} allowClient={allowClient} />}
              {def.method === 'APPROVAL' && (
                <div className="grid gap-x-6 sm:grid-cols-2">
                  <Toggle label="Bulk approval allowed" hint="Never for levels that need a checklist or proof" checked={def.allowBulk} onChange={(allowBulk) => set({ allowBulk })} />
                  <Toggle label="Self-approval exception" hint="Only if the workspace allows it. It is recorded." checked={def.allowSelf} onChange={(allowSelf) => set({ allowSelf })} />
                  <Toggle label="Administrators may override" checked={def.overridable} onChange={(overridable) => set({ overridable })} />
                </div>
              )}
            </>
          )}
          {section === 'before' && (
            <>
              <p className="text-sm text-muted-foreground">Checked before work can be submitted under this rule.</p>
              <div className="grid gap-x-6 sm:grid-cols-2">
                {([['checklist', 'Required checklist items completed'], ['remarks', 'Completion remarks'], ['proof', 'Completion proof'], ['subtasks', 'All subtasks completed'], ['timeLogs', 'Time logged']] as const).map(([k, t]) => <Toggle key={k} label={t} checked={Boolean(def.requirements[k])} onChange={(v) => set({ requirements: { ...def.requirements, [k]: v } })} />)}
              </div>
              <Label text="Minimum number of attachments"><input type="number" min={0} max={50} className={field} value={def.requirements.attachments || ''} onChange={(e) => set({ requirements: { ...def.requirements, attachments: Number(e.target.value) || undefined } })} /></Label>
              <Label text="Custom fields that must be filled"><Picker label="Custom fields" options={options.fields.filter((f) => f.key.startsWith('cf:')).map((f) => ({ id: f.key.slice(3), name: f.label }))} value={def.requirements.customFieldIds || []} onChange={(customFieldIds) => set({ requirements: { ...def.requirements, customFieldIds } })} placeholder="None" /></Label>
              <Label text="After changes were requested"><select className={field} value={def.resubmission.mode} onChange={(e) => set({ resubmission: { ...def.resubmission, mode: e.target.value } })}><option value="RESTART">Start again at level 1</option><option value="FROM_LEVEL">Continue at the level that asked for changes</option><option value="AFFECTED">Repeat only levels that the change affects</option></select></Label>
              <Label text="Revisions allowed" hint="Empty uses the workspace setting"><input type="number" min={1} max={50} className={field} value={def.resubmission.maxRevisions || ''} onChange={(e) => set({ resubmission: { ...def.resubmission, maxRevisions: Number(e.target.value) || undefined } })} /></Label>
            </>
          )}
          {section === 'after' && (
            <>
              <Toggle label="Complete the task after final approval" checked={def.completeOnApprove} onChange={(completeOnApprove) => set({ completeOnApprove })} />
              <div className="grid gap-4 sm:grid-cols-2">
                <Label text="Status while under review"><Picker label="Status while under review" multiple={false} options={opt('status')} value={def.statuses.submitted ? [def.statuses.submitted] : []} onChange={([submitted]) => set({ statuses: { ...def.statuses, submitted } })} placeholder="Unchanged" /></Label>
                <Label text="Status when changes are requested"><Picker label="Status when changes are requested" multiple={false} options={opt('status')} value={def.statuses.changes ? [def.statuses.changes] : []} onChange={([changes]) => set({ statuses: { ...def.statuses, changes } })} placeholder="Unchanged" /></Label>
                <Label text="After a rejection"><select className={field} value={def.rejection.mode} onChange={(e) => set({ rejection: { mode: e.target.value } })}><option value="RETURN">The task stays open</option><option value="CANCEL_TASK">Cancel the task</option><option value="STATUS">Set a status</option></select></Label>
                {def.rejection.mode === 'STATUS' && <Label text="Status"><Picker label="Status after rejection" multiple={false} options={opt('status')} value={def.rejection.statusId ? [def.rejection.statusId] : []} onChange={([statusId]) => set({ rejection: { mode: 'STATUS', statusId } })} /></Label>}
              </div>
              {([['approved', 'After final approval'], ['rejected', 'After rejection'], ['changes', 'When changes are requested'], ['timeout', 'When a deadline passes'], ['cancelled', 'When the request is cancelled']] as const).map(([k, t]) => <Label key={k} text={t}><Actions label={t} final={k === 'approved'} value={def.actions[k]} onChange={(v) => set({ actions: { ...def.actions, [k]: v } })} options={options} /></Label>)}
            </>
          )}
          {section === 'notify' && (
            <>
              <p className="text-sm text-muted-foreground">Channels and preferences come from the workspace notification settings. Here you only choose which events this rule announces.</p>
              <div className="grid gap-x-6 sm:grid-cols-2">{EVENTS.map(([k, t]) => <Toggle key={k} label={t} checked={!def.mutedEvents.includes(k)} onChange={(v) => set({ mutedEvents: v ? def.mutedEvents.filter((x) => x !== k) : [...def.mutedEvents, k] })} />)}</div>
            </>
          )}
          {section === 'test' && <RuleSimulator workspaceId={workspaceId} options={options} definition={def} workflowId={saved.id} />}
          {section === 'versions' && (
            <ul className="divide-y divide-border rounded-xl border border-border">
              {(saved.versions || []).map((v) => <li key={v.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm"><span>Version {v.version}{v.isCurrent && ' (published)'} <span className="text-muted-foreground">{new Date(v.createdAt).toLocaleString()}{v.notes ? `, ${v.notes}` : ''}</span></span>{!v.isCurrent && <Button size="sm" variant="ghost" onClick={() => run('restore', async () => { const r = await approvalsApi.restoreVersion(saved.id, v.version); setDef(r.definition); base.current = JSON.stringify(r.definition); setSaved((s) => ({ ...r, versions: s.versions })); setCanvas(canvas + 1); onSaved(r); return `Version ${v.version} is in the draft. Publish it to use it.`; })}>Take into the draft</Button>}</li>)}
              {!saved.versions?.length && <li className="px-4 py-6 text-center text-sm text-muted-foreground">Not published yet.</li>}
            </ul>
          )}
        </fieldset>
        <div className="shrink-0 space-y-2 border-t border-border px-5 py-3">
          {issues.length > 0 && <ul className="max-h-24 space-y-0.5 overflow-y-auto text-xs" aria-label="Problems">{issues.map((i, n) => <li key={n} className={i.severity === 'ERROR' ? 'text-rose-700 dark:text-rose-300' : 'text-muted-foreground'}>{i.message}</li>)}</ul>}
          <div className="flex flex-wrap items-center justify-end gap-2">
            <Status value={saved.status} />
            {(dirty || saved.hasDraftChanges) && saved.publishedVersion && <span className="text-xs text-muted-foreground">Unpublished changes</span>}
            <span className="flex-1" />
            <Button variant="outline" disabled={!dirty || !canEdit || !name.trim()} loading={busy === 'save'} onClick={() => run('save', async () => { await save(); return 'Draft saved.'; })}>Save draft</Button>
            <Button disabled={!canPublish || errors.length > 0 || (!dirty && !saved.hasDraftChanges && Boolean(saved.publishedVersion))} loading={busy === 'publish'} onClick={() => setPublishing(true)}>Publish</Button>
          </div>
        </div>
      </Dialog>
      <Confirm open={publishing} title="Publish this rule" text="New submissions use it at once. Requests that are already running continue on the version they started with." action="Publish" reason="optional" busy={Boolean(busy)} onClose={() => setPublishing(false)} onConfirm={(notes) => run('publish', async () => {
        if (dirty) await save();
        const r = await approvalsApi.publishRule(saved.id, notes || undefined);
        const full = await approvalsApi.rule(saved.id);
        setSaved(full);
        base.current = JSON.stringify(def);
        onSaved(r);
        setPublishing(false);
        return `Version ${r.publishedVersion} is published.`;
      })} />
      <Confirm open={leaving} title="Leave without saving?" text="Your changes to this draft are lost." action="Leave" danger onClose={() => setLeaving(false)} onConfirm={onClose} />
      <Confirm open={switching} title="Use the basic builder?" text="The basic builder shows levels only. The drawing is kept and comes back when you switch again." action="Switch" onClose={() => setSwitching(false)} onConfirm={() => { set({ builder: 'BASIC' }); setSwitching(false); }} />
    </>
  );
}
