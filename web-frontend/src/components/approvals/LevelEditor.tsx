'use client';

import React, { useState } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, Copy, GripVertical, Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import type { ApproverRef, Escalation, Level, RuleOptions } from '@/lib/api/approvals.api';
import { DEADLINES, DEPARTMENT_TYPES, emptyLevel, ESCALATION_TEXT, MODE_TEXT, move, newId, PART_TEXT, PERSON_TYPES } from '@/lib/approvals/helpers';
import { cn } from '@/lib/utils';
import { ConditionBuilder } from './ConditionBuilder';
import { field, iconButton, Label, Picker, Toggle } from './shared';

/** A list of "who approves" entries. Also used for fallbacks, where the order counts. */
export function Approvers({ value, onChange, options, label, ordered, allowClient }: { value: ApproverRef[]; onChange: (v: ApproverRef[]) => void; options: RuleOptions; label: string; ordered?: boolean; allowClient?: boolean }) {
  const set = (i: number, n: Partial<ApproverRef>) => onChange(value.map((a, j) => (j === i ? { ...a, ...n } : a)));
  const departments = options.fields.find((f) => f.key === 'department')?.options?.map((x) => ({ id: x.value, name: x.label })) || [];
  return (
    <div className="space-y-2" role="group" aria-label={label}>
      {value.map((a, i) => (
        <div key={i} className="space-y-2 rounded-xl border border-border p-3">
          <div className="flex items-center gap-2">
            {ordered && <span className="w-5 shrink-0 text-center text-xs text-muted-foreground">{i + 1}</span>}
            <select className={field} aria-label={`${label} ${i + 1}`} value={a.type} onChange={(e) => onChange(value.map((x, j) => (j === i ? { type: e.target.value } : x)))}>
              {Object.entries(options.approverTypes).filter(([k]) => k !== 'EXTERNAL_CLIENT' || allowClient || a.type === k).map(([k, t]) => <option key={k} value={k}>{k === 'MEMBER' ? 'Specific members' : k === 'ROLE' ? 'Members holding a role' : k === 'DEPARTMENT_MEMBERS' ? 'Everybody in a department' : t}</option>)}
            </select>
            {ordered && <button type="button" className={iconButton} aria-label="Move up" disabled={!i} onClick={() => onChange(move(value, i, i - 1))}><ArrowUp className="h-4 w-4" /></button>}
            <button type="button" className={iconButton} aria-label={`Remove ${label} ${i + 1}`} onClick={() => onChange(value.filter((_, j) => j !== i))}><X className="h-4 w-4" /></button>
          </div>
          {a.type === 'MEMBER' && <Picker label="Members" options={options.members.map((m) => ({ id: m.id, name: m.name, note: m.designation || m.roleName }))} value={a.userIds || []} onChange={(userIds) => set(i, { userIds })} placeholder="Choose members" />}
          {a.type === 'ROLE' && <Picker label="Roles" options={options.roles.map((r) => ({ id: r.key, name: r.name }))} value={a.roleKeys || []} onChange={(roleKeys) => set(i, { roleKeys })} placeholder="Choose roles" />}
          {DEPARTMENT_TYPES.includes(a.type) && (
            <div className="grid gap-2 sm:grid-cols-2">
              <select className={field} aria-label="Which department" value={a.departmentSource || 'TASK'} onChange={(e) => set(i, { departmentSource: e.target.value })}>
                <option value="TASK">Department of the task</option>
                <option value="ASSIGNEE">Primary department of the assignee</option>
                <option value="CREATOR">Department of the creator</option>
                <option value="PROJECT">Department of the project</option>
                <option value="SELECTED">Selected departments</option>
              </select>
              {a.departmentSource === 'SELECTED' ? <Picker label="Departments" options={departments} value={a.departmentIds || []} onChange={(departmentIds) => set(i, { departmentIds })} placeholder="Choose departments" /> : (
                <select className={field} aria-label="How many departments" value={a.spread || 'PRIMARY'} onChange={(e) => set(i, { spread: e.target.value })}><option value="PRIMARY">Only the primary one</option><option value="ALL">Every relevant department</option></select>
              )}
            </div>
          )}
          {PERSON_TYPES.includes(a.type) && <select className={field} aria-label="Whose manager" value={a.spread || 'PRIMARY'} onChange={(e) => set(i, { spread: e.target.value })}><option value="PRIMARY">Of the primary assignee</option><option value="ALL">Of every assignee</option></select>}
        </div>
      ))}
      <Button type="button" size="sm" variant="ghost" onClick={() => onChange([...value, { type: 'REPORTING_MANAGER' }])}><Plus className="h-3.5 w-3.5" aria-hidden /> {ordered ? 'Add fallback' : 'Add approver'}</Button>
    </div>
  );
}

/** Minutes as a preset or an own number of hours. */
function Duration({ value, onChange, label, presets = DEADLINES }: { value: number | null | undefined; onChange: (m: number | null) => void; label: string; presets?: Array<[number | null, string]> }) {
  const preset = presets.some(([m]) => m === (value ?? null));
  const [own, setOwn] = useState(!preset);
  return (
    <div className="flex gap-2">
      <select className={field} aria-label={label} value={own ? 'own' : String(value ?? '')} onChange={(e) => { if (e.target.value === 'own') setOwn(true); else { setOwn(false); onChange(e.target.value ? Number(e.target.value) : null); } }}>
        {presets.map(([m, t]) => <option key={t} value={m ?? ''}>{t}</option>)}
        <option value="own">Custom duration</option>
      </select>
      {own && <input type="number" min={1} step={1} className={cn(field, 'w-28')} aria-label={`${label} in minutes`} placeholder="Minutes" value={value ?? ''} onChange={(e) => onChange(e.target.value ? Math.max(1, Number(e.target.value)) : null)} />}
    </div>
  );
}

function Minutes({ value, onChange, label, text }: { value: number[]; onChange: (v: number[]) => void; label: string; text: string }) {
  return (
    <Label text={label}>
      <div className="space-y-2">
        {value.map((m, i) => (
          <div key={i} className="flex items-center gap-2">
            <Duration label={label} value={m} onChange={(v) => onChange(value.map((x, j) => (j === i ? v || 60 : x)))} presets={DEADLINES.filter(([x]) => x)} />
            <span className="shrink-0 text-xs text-muted-foreground">{text}</span>
            <button type="button" className={iconButton} aria-label="Remove" onClick={() => onChange(value.filter((_, j) => j !== i))}><X className="h-4 w-4" /></button>
          </div>
        ))}
        <Button type="button" size="sm" variant="ghost" onClick={() => onChange([...value, 60])}><Plus className="h-3.5 w-3.5" aria-hidden /> Add</Button>
      </div>
    </Label>
  );
}

/** Everything about one approval step. The visual builder uses the same form. */
export function LevelForm({ level, onChange, options, allowClient }: { level: Level; onChange: (l: Level) => void; options: RuleOptions; allowClient?: boolean }) {
  const set = (n: Partial<Level>) => onChange({ ...level, ...n });
  const [more, setMore] = useState(false);
  return (
    <div className="space-y-5">
      <Label text="Level name" htmlFor={`name-${level.id}`}><input id={`name-${level.id}`} className={field} value={level.name} maxLength={80} onChange={(e) => set({ name: e.target.value })} /></Label>
      <Label text="Who approves"><Approvers label="Approver" value={level.approvers || []} onChange={(approvers) => set({ approvers })} options={options} allowClient={allowClient} /></Label>
      <div className="grid gap-4 sm:grid-cols-2">
        <Label text="How it is decided"><select className={field} value={level.mode} onChange={(e) => set({ mode: e.target.value, ...(e.target.value === 'MIN_COUNT' ? { minApprovals: level.minApprovals || 2 } : {}) })}>{Object.entries(MODE_TEXT).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Label>
        {level.mode === 'MIN_COUNT' && <Label text="Approvals needed"><input type="number" min={1} max={50} className={field} value={level.minApprovals || ''} onChange={(e) => set({ minApprovals: Number(e.target.value) || undefined })} /></Label>}
        {['ANY_ONE', 'MIN_COUNT', 'MAJORITY'].includes(level.mode) && <Label text="When somebody rejects"><select className={field} value={level.rejectionPolicy || 'TERMINATE'} onChange={(e) => set({ rejectionPolicy: e.target.value })}><option value="TERMINATE">One rejection ends the level</option><option value="TOLERATE">Only when enough approvals are impossible</option></select></Label>}
        <Label text="A rejected level"><select className={field} value={level.onReject || 'REJECT'} onChange={(e) => set({ onReject: e.target.value })}><option value="REJECT">Rejects the request</option><option value="CHANGES">Sends the work back for changes</option></select></Label>
        <Label text="Approval deadline" hint="Separate from the due date of the task"><Duration label="Approval deadline" value={level.deadlineMinutes} onChange={(deadlineMinutes) => set({ deadlineMinutes })} /></Label>
      </div>
      <Label text="If no eligible approver is found" hint="Tried in this order. If all fail, the request is blocked and administrators are told."><Approvers label="Fallback" ordered value={level.fallback || []} onChange={(fallback) => set({ fallback })} options={options} /></Label>
      <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><ChevronDown className={cn('h-4 w-4 transition-transform', more && 'rotate-180')} aria-hidden /> More settings</button>
      {more && (
        <div className="space-y-5">
          <Label text="Only when"><ConditionBuilder value={level.entryConditions} onChange={(entryConditions) => set({ entryConditions })} options={options} empty="This level always applies." /></Label>
          <Label text="Review checklist" hint="The approver confirms each point">
            <div className="space-y-2">
              {(level.reviewChecklist || []).map((c, i) => (
                <div key={c.id} className="flex items-center gap-2">
                  <input className={field} aria-label={`Review point ${i + 1}`} value={c.label} maxLength={160} onChange={(e) => set({ reviewChecklist: level.reviewChecklist!.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)) })} />
                  <label className="inline-flex shrink-0 items-center gap-1 text-xs"><input type="checkbox" checked={c.required !== false} onChange={(e) => set({ reviewChecklist: level.reviewChecklist!.map((x, j) => (j === i ? { ...x, required: e.target.checked } : x)) })} /> Required</label>
                  <button type="button" className={iconButton} aria-label="Remove review point" onClick={() => set({ reviewChecklist: level.reviewChecklist!.filter((_, j) => j !== i) })}><X className="h-4 w-4" /></button>
                </div>
              ))}
              <Button type="button" size="sm" variant="ghost" onClick={() => set({ reviewChecklist: [...(level.reviewChecklist || []), { id: newId('check'), label: '', required: true }] })}><Plus className="h-3.5 w-3.5" aria-hidden /> Add point</Button>
            </div>
          </Label>
          <div className="grid gap-4 sm:grid-cols-2">
            <Minutes label="Remind before the deadline" text="before" value={level.remindBefore || []} onChange={(remindBefore) => set({ remindBefore })} />
            <Minutes label="Remind after the deadline" text="after" value={level.remindAfter || []} onChange={(remindAfter) => set({ remindAfter })} />
          </div>
          <Label text="Escalation" hint="Counted from the moment the level starts. Escalating never counts as an approval.">
            <div className="space-y-2">
              {(level.escalations || []).map((e, i) => {
                const put = (n: Partial<Escalation>) => set({ escalations: level.escalations!.map((x, j) => (j === i ? { ...x, ...n } : x)) });
                return (
                  <div key={i} className="space-y-2 rounded-xl border border-border p-3">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted-foreground">After</span>
                      <div className="min-w-[12rem] flex-1"><Duration label="Escalate after" value={e.afterMinutes} onChange={(m) => put({ afterMinutes: m || 60 })} presets={DEADLINES.filter(([x]) => x)} /></div>
                      <select className={cn(field, 'min-w-[12rem] flex-1')} aria-label="Escalation" value={e.action} onChange={(x) => put({ action: x.target.value })}>{Object.entries(ESCALATION_TEXT).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select>
                      <button type="button" className={iconButton} aria-label="Remove escalation" onClick={() => set({ escalations: level.escalations!.filter((_, j) => j !== i) })}><X className="h-4 w-4" /></button>
                    </div>
                    {e.action === 'ADD_APPROVER' && <Approvers label="Added approver" value={e.approvers || []} onChange={(approvers) => put({ approvers })} options={options} />}
                  </div>
                );
              })}
              <Button type="button" size="sm" variant="ghost" onClick={() => set({ escalations: [...(level.escalations || []), { afterMinutes: 1440, action: 'REMIND' }] })}><Plus className="h-3.5 w-3.5" aria-hidden /> Add step</Button>
            </div>
          </Label>
          <Label text="This level reviews" hint="Used to repeat only affected levels after a change. Empty means every change matters."><Picker label="Reviewed parts" options={Object.entries(PART_TEXT).map(([id, name]) => ({ id, name }))} value={level.reviewsFields || []} onChange={(reviewsFields) => set({ reviewsFields })} placeholder="All parts" /></Label>
          <div className="grid gap-x-6 sm:grid-cols-2">
            <Toggle label="Count only business hours" checked={Boolean(level.businessHours)} onChange={(businessHours) => set({ businessHours })} />
            <Toggle label="Comment required to approve" checked={Boolean(level.requireComment)} onChange={(requireComment) => set({ requireComment })} />
            <Toggle label="Proof required to approve" checked={Boolean(level.requireProof)} onChange={(requireProof) => set({ requireProof })} />
            <Toggle label="Independent review" hint="Not by somebody who approved an earlier level" checked={Boolean(level.independent)} onChange={(independent) => set({ independent })} />
            <Toggle label="May be delegated" checked={level.allowDelegation !== false} onChange={(allowDelegation) => set({ allowDelegation })} />
            <Toggle label="May be reassigned" checked={level.allowReassign !== false} onChange={(allowReassign) => set({ allowReassign })} />
            <Toggle label="May be escalated by hand" checked={level.allowEscalate !== false} onChange={(allowEscalate) => set({ allowEscalate })} />
            <Toggle label="Self-approval exception" hint="Only if the workspace allows it" checked={Boolean(level.allowSelf)} onChange={(allowSelf) => set({ allowSelf })} />
            <Toggle label="Optional level" hint="Optional levels may approve themselves on conditions" checked={level.mandatory === false} onChange={(v) => set({ mandatory: !v, ...(v ? {} : { autoApprove: null }) })} />
          </div>
          {level.mandatory === false && <Label text="Approve automatically when"><ConditionBuilder value={level.autoApprove} onChange={(autoApprove) => set({ autoApprove })} options={options} empty="Never approved automatically." /></Label>}
        </div>
      )}
    </div>
  );
}

export function LevelsEditor({ levels, onChange, options, allowClient }: { levels: Level[]; onChange: (l: Level[]) => void; options: RuleOptions; allowClient?: boolean }) {
  const [open, setOpen] = useState<string | null>(levels.length === 1 ? levels[0].id : null);
  const [drag, setDrag] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);
  const name = (l: Level) => (l.approvers || []).map((a) => options.approverTypes[a.type] || a.type).join(', ') || 'Nobody yet';
  return (
    <div className="space-y-2">
      <ol className="space-y-2">
        {levels.map((l, i) => (
          <li key={l.id} onDragOver={(e) => { if (drag !== null) { e.preventDefault(); setOver(i); } }} onDrop={() => { if (drag !== null) onChange(move(levels, drag, i)); setDrag(null); setOver(null); }} className={cn('rounded-xl border bg-surface', over === i && drag !== null && drag !== i ? 'border-primary' : 'border-border')}>
            <div className="flex items-center gap-1 px-2 py-2">
              <span draggable onDragStart={(e) => { setDrag(i); e.dataTransfer.effectAllowed = 'move'; }} onDragEnd={() => { setDrag(null); setOver(null); }} className="cursor-grab p-1 text-muted-foreground" aria-hidden><GripVertical className="h-4 w-4" /></span>
              <button type="button" aria-expanded={open === l.id} onClick={() => setOpen(open === l.id ? null : l.id)} className="min-w-0 flex-1 rounded-lg px-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <span className="block truncate text-sm font-medium">{i + 1}. {l.name || 'Unnamed level'}</span>
                <span className="block truncate text-xs text-muted-foreground">{name(l)}, {MODE_TEXT[l.mode]?.toLowerCase()}</span>
              </button>
              <button type="button" className={iconButton} aria-label={`Move ${l.name} up`} disabled={!i} onClick={() => onChange(move(levels, i, i - 1))}><ArrowUp className="h-4 w-4" /></button>
              <button type="button" className={iconButton} aria-label={`Move ${l.name} down`} disabled={i === levels.length - 1} onClick={() => onChange(move(levels, i, i + 1))}><ArrowDown className="h-4 w-4" /></button>
              <button type="button" className={iconButton} aria-label={`Duplicate ${l.name}`} onClick={() => onChange([...levels.slice(0, i + 1), { ...JSON.parse(JSON.stringify(l)), id: newId('level'), name: `${l.name} (copy)` }, ...levels.slice(i + 1)])}><Copy className="h-4 w-4" /></button>
              <button type="button" className={iconButton} aria-label={`Remove ${l.name}`} onClick={() => onChange(levels.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></button>
            </div>
            {open === l.id && <div className="border-t border-border p-4"><LevelForm level={l} onChange={(n) => onChange(levels.map((x, j) => (j === i ? n : x)))} options={options} allowClient={allowClient} /></div>}
          </li>
        ))}
      </ol>
      <Button type="button" size="sm" variant="outline" disabled={levels.length >= 15} onClick={() => { const l = emptyLevel(levels.length + 1); onChange([...levels, l]); setOpen(l.id); }}><Plus className="h-3.5 w-3.5" aria-hidden /> Add level</Button>
    </div>
  );
}
