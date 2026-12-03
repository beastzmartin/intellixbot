'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Info, Lock, X } from 'lucide-react';
import { errorText } from '@/components/ideas/IdeaShared';
import { isRequestAborted } from '@/lib/api/client';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import {
  ColumnCatalog, FilterOptions, Grouping, newRequestKey, PdfOptions, Range, ReportCenterApi, ReportConfig, ReportDetail, ReportPreview, ReportTemplate, ReportTypeInfo, Tri,
} from '@/lib/api/report-center.api';
import {
  Draft, emptyConfig, filterChips, formatCell, BUCKETS, keepAllowedColumns, setPrivateTasks, startConfig, statusLabel, stepError, withDefaults, words,
} from '@/lib/reports/center-helpers';
import { cn } from '@/lib/utils';
import { aiReportsApi } from '@/lib/api/ai-reports.api';
import { ColumnPicker } from './ColumnPicker';
import { ConfirmDialog, CustomFieldFilterList, Field, inputClass, MultiSelect, Notice, TextDialog, Toggle, TYPE_ICONS, VISIBILITY } from './parts';

const STEPS = ['Report type', 'Scope', 'Filters', 'Period', 'Columns', 'Export & privacy', 'Review'];

export interface BuilderStart {
  draft: Draft;
  type?: string;
  step?: number;
  /** Edit and regenerate: a new version of this report */
  regenerateId?: string;
  templateId?: string;
}

export function ReportBuilder({
  api, draftKey, types, options, start, canManageTemplates, onClose, onQueued, onTemplateSaved, onDirty,
}: {
  api: ReportCenterApi; draftKey: string; types: ReportTypeInfo[]; options: FilterOptions; start: BuilderStart; canManageTemplates: boolean;
  onClose: () => void; onQueued: (r: ReportDetail) => void; onTemplateSaved: () => void; onDirty: (dirty: boolean) => void;
}) {
  const initial = useMemo(() => {
    const t = types.find((x) => x.key === (start.type || start.draft.reportType)) || types[0];
    return start.draft.columns?.length ? withDefaults({ ...start.draft, reportType: t.key }) : startConfig(t, start.draft, options);
  }, [types, start, options]);
  const [config, setConfig] = useState<ReportConfig>(initial);
  const [step, setStep] = useState(start.step ?? 0);
  const [reached, setReached] = useState(start.step ?? 0);
  const [catalog, setCatalog] = useState<ColumnCatalog | null>(null);
  const [presets, setPresets] = useState<ReportTemplate[]>([]);
  const [preview, setPreview] = useState<ReportPreview | null>(null);
  const [showRows, setShowRows] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [naming, setNaming] = useState<'REPORT' | 'COLUMNS' | null>(null);
  const [nameError, setNameError] = useState('');
  const [sharedTemplate, setSharedTemplate] = useState(false);
  const [notice, setNotice] = useState('');
  const requestKey = useRef(newRequestKey());
  const body = useRef<HTMLDivElement>(null);
  const dirty = JSON.stringify(config) !== JSON.stringify(initial) || step > 0;
  const type = types.find((t) => t.key === config.reportType)!;
  const client = options.audience === 'CLIENT';

  useEffect(() => onDirty(dirty), [dirty, onDirty]);
  useEffect(() => () => onDirty(false), [onDirty]);

  // Kept in this tab until the report is generated or discarded
  useEffect(() => {
    if (!dirty || start.regenerateId) return;
    try { sessionStorage.setItem(draftKey, JSON.stringify({ config, step })); } catch { /* storage may be off */ }
  }, [config, step, dirty, draftKey, start.regenerateId]);
  const forget = () => { try { sessionStorage.removeItem(draftKey); } catch { /* storage may be off */ } };

  useEffect(() => {
    const ctrl = new AbortController();
    let live = true;
    setCatalog(null);
    api.columns(config.reportType, config.mode, ctrl.signal)
      .then((c) => {
        if (!live) return;
        setCatalog(c);
        setConfig((x) => ({ ...x, columns: keepAllowedColumns(x.columns, c.columns, c.recommended) }));
      })
      .catch((e) => live && !isRequestAborted(e) && setError(errorText(e)));
    api.templates({ kind: 'COLUMNS', type: config.reportType }, ctrl.signal).then((p) => live && setPresets(p)).catch(() => null);
    return () => { live = false; ctrl.abort(); };
  }, [api, config.reportType, config.mode]);

  // A changed configuration is a different request, so it gets its own key
  useEffect(() => { requestKey.current = newRequestKey(); setPreview(null); }, [config]);

  useEffect(() => {
    body.current?.scrollTo({ top: 0 });
    if (step !== 6 || preview) return;
    const ctrl = new AbortController();
    let live = true;
    setError('');
    api.preview(config, ctrl.signal)
      .then((p) => live && setPreview(p))
      .catch((e) => live && !isRequestAborted(e) && setError(errorText(e)));
    return () => { live = false; ctrl.abort(); };
  }, [step, preview, api, config]);

  const set = <K extends 'scope' | 'filters' | 'period' | 'output' | 'sharing'>(key: K, patch: Partial<ReportConfig[K]>) =>
    setConfig((c) => ({ ...c, [key]: { ...c[key], ...patch } }));

  const go = (to: number) => {
    if (to > step) {
      for (let i = step; i < to; i++) {
        const e = stepError(i, config, type);
        if (e) {
          setStep(i);
          setError(e);
          return;
        }
      }
    }
    setError('');
    setStep(to);
    setReached((r) => Math.max(r, to));
  };

  const generate = async () => {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      const r = start.regenerateId
        ? await api.regenerate(start.regenerateId, requestKey.current, config)
        : await api.create(config, requestKey.current);
      forget();
      onQueued(r);
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };

  const saveAs = async (name: string) => {
    setBusy(true);
    setNameError('');
    try {
      await api.saveTemplate({ name, kind: naming!, scope: naming === 'REPORT' && sharedTemplate ? 'WORKSPACE' : 'PERSONAL', config });
      if (naming === 'COLUMNS') setPresets(await api.templates({ kind: 'COLUMNS', type: config.reportType }));
      else onTemplateSaved();
      setNotice(naming === 'COLUMNS' ? 'Column preset saved.' : 'Template saved.');
      setNaming(null);
    } catch (e) {
      setNameError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const updateTemplate = async () => {
    setBusy(true);
    try {
      await api.updateTemplate(start.templateId!, { config });
      setNotice('Template updated.');
      onTemplateSaved();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <Dialog open variant="side" ariaLabel="Report Builder" onClose={() => (dirty ? setLeaving(true) : onClose())} className="max-w-5xl">
        <header className="shrink-0 border-b border-border px-4 pb-3 pt-4 sm:px-6">
          <div className="flex items-start justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold">{start.regenerateId ? 'Edit and regenerate' : start.templateId ? 'Edit template' : 'New report'}</h2>
              <p className="text-xs text-muted-foreground">Step {step + 1} of {STEPS.length}: {STEPS[step]}</p>
            </div>
            <button type="button" aria-label="Close" onClick={() => (dirty ? setLeaving(true) : onClose())} className="rounded-lg p-1 text-muted-foreground hover:bg-surface-hover">
              <X className="h-5 w-5" />
            </button>
          </div>
          <ol className="mt-3 flex gap-1 overflow-x-auto" aria-label="Steps">
            {STEPS.map((s, i) => (
              <li key={s} className="min-w-8 flex-1">
                <button
                  type="button"
                  aria-current={i === step ? 'step' : undefined}
                  disabled={i > reached}
                  onClick={() => go(i)}
                  className={cn(
                    'flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs disabled:cursor-not-allowed',
                    i === step ? 'bg-primary/10 font-semibold text-primary' : i <= reached ? 'text-foreground hover:bg-surface-hover' : 'text-muted-foreground',
                  )}
                >
                  <span className={cn('flex h-5 w-5 shrink-0 items-center justify-center rounded-full border text-[11px]', i < step ? 'border-primary bg-primary text-primary-foreground' : 'border-current')}>
                    {i < step ? <Check className="h-3 w-3" aria-hidden /> : i + 1}
                  </span>
                  <span className="hidden truncate lg:block">{s}</span>
                </button>
              </li>
            ))}
          </ol>
        </header>

        <div ref={body} className="flex-1 space-y-5 overflow-y-auto px-4 py-5 sm:px-6">
          {notice && <Notice text={notice} onClose={() => setNotice('')} />}
          {error && <Notice bad text={error} onClose={() => setError('')} />}
          {step === 0 && <TypeStep types={types} config={config} setConfig={setConfig} options={options} />}
          {step === 1 && <ScopeStep options={options} type={type} config={config} set={set} setConfig={setConfig} client={client} />}
          {step === 2 && <FilterStep options={options} type={type} config={config} set={set} setConfig={setConfig} client={client} />}
          {step === 3 && <PeriodStep options={options} type={type} config={config} set={set} />}
          {step === 4 && (catalog
            ? <ColumnPicker catalog={catalog} value={config.columns} onChange={(columns) => setConfig((c) => ({ ...c, columns }))} presets={presets} onSavePreset={() => setNaming('COLUMNS')} />
            : <Skeleton className="h-80" />)}
          {step === 5 && <ExportStep options={options} config={config} set={set} />}
          {step === 6 && <ReviewStep preview={preview} failed={Boolean(error)} showRows={showRows} />}
        </div>

        <footer className="flex shrink-0 flex-wrap items-center gap-2 border-t border-border px-4 py-3 sm:px-6">
          <Button variant="ghost" onClick={() => (dirty ? setLeaving(true) : onClose())}>Cancel</Button>
          <span className="flex-1" />
          {step > 0 && <Button variant="secondary" onClick={() => go(step - 1)}>Back</Button>}
          {step < 6 && <Button onClick={() => go(step + 1)}>Next</Button>}
          {step === 6 && (
            <>
              <Button variant="secondary" disabled={!preview} onClick={() => setNaming('REPORT')}>Save as Template</Button>
              {start.templateId && <Button variant="secondary" disabled={!preview || busy} onClick={updateTemplate}>Update Template</Button>}
              <Button variant="secondary" disabled={!preview} onClick={() => setShowRows((s) => !s)}>{showRows ? 'Hide Preview' : 'Preview Report'}</Button>
              <Button loading={busy} disabled={!preview || preview.estimatedCount > preview.maxRows} onClick={generate}>Generate Report</Button>
            </>
          )}
        </footer>
      </Dialog>

      <ConfirmDialog
        open={leaving}
        title="Discard this report?"
        text="Your selections have not been generated or saved as a template."
        action="Discard"
        danger
        onConfirm={() => { forget(); onClose(); }}
        onClose={() => setLeaving(false)}
      />
      <TextDialog
        open={Boolean(naming)}
        title={naming === 'COLUMNS' ? 'Save column preset' : 'Save as template'}
        label="Name"
        initial=""
        action="Save"
        busy={busy}
        error={nameError}
        extra={naming === 'REPORT' && canManageTemplates && !config.scope.includePrivateTasks
          ? <Toggle checked={sharedTemplate} onChange={setSharedTemplate} label="Available to the workspace" text="Everybody generates it with their own access." />
          : undefined}
        onSave={saveAs}
        onClose={() => setNaming(null)}
      />
    </>
  );
}

type SetPart = <K extends 'scope' | 'filters' | 'period' | 'output' | 'sharing'>(key: K, patch: Partial<ReportConfig[K]>) => void;
interface StepProps {
  options: FilterOptions; type: ReportTypeInfo; config: ReportConfig; set: SetPart; setConfig: React.Dispatch<React.SetStateAction<ReportConfig>>; client: boolean;
}

function TypeStep({ types, config, setConfig, options }: { types: ReportTypeInfo[]; config: ReportConfig; setConfig: StepProps['setConfig']; options: FilterOptions }) {
  const current = types.find((t) => t.key === config.reportType);
  return (
    <>
      <div role="radiogroup" aria-label="Report type" className="grid gap-3 sm:grid-cols-2">
        {types.map((t) => {
          const Icon = TYPE_ICONS[t.key];
          const on = t.key === config.reportType;
          return (
            <button
              key={t.key}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => {
                if (on) return;
                const { scope, filters, period, output, sharing } = config;
                setConfig(startConfig(t, { scope, filters, period, output, sharing }, options));
              }}
              className={cn('flex items-start gap-3 rounded-2xl border p-4 text-left transition-colors', on ? 'border-primary bg-primary/5 ring-1 ring-primary' : 'border-border hover:bg-surface-hover')}
            >
              {Icon && <Icon className={cn('mt-0.5 h-5 w-5 shrink-0', on ? 'text-primary' : 'text-muted-foreground')} />}
              <span>
                <span className="block text-sm font-semibold">{t.label}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{t.description}</span>
              </span>
            </button>
          );
        })}
      </div>
      {current && current.modes.length > 1 && (
        <Field label="What is one row?">
          <div className="grid gap-2 sm:grid-cols-2">
            {current.modes.map((m) => (
              <label key={m.key} className={cn('flex cursor-pointer gap-2 rounded-xl border p-3 text-sm', config.mode === m.key ? 'border-primary' : 'border-border')}>
                <input
                  type="radio" name="mode" className="accent-primary" checked={config.mode === m.key}
                  onChange={() => setConfig((c) => ({ ...c, mode: m.key, columns: current.recommended.map((key) => ({ key, label: null })) }))}
                />
                <span><span className="block font-medium">{m.label}</span><span className="text-xs text-muted-foreground">{m.rowMeaning}</span></span>
              </label>
            ))}
          </div>
        </Field>
      )}
    </>
  );
}

function ScopeStep({ options: o, type, config, set, setConfig, client }: StepProps) {
  const s = config.scope;
  const archivedShown = s.includeArchivedProjects;
  return (
    <>
      <p className="text-sm text-muted-foreground">
        Workspace: <strong className="text-foreground">{o.workspace.name}</strong>. Leave a field empty to include everything you can access, and nothing more.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <MultiSelect
          label="Projects"
          placeholder="All projects you can access"
          options={o.projects.filter((p) => archivedShown || p.status !== 'ARCHIVED').map((p) => ({ id: p.id, name: p.name, note: p.status === 'ARCHIVED' ? 'Archived' : p.visibility === 'PRIVATE' ? 'Private' : undefined }))}
          value={s.projectIds}
          onChange={(projectIds) => set('scope', { projectIds })}
        />
        {o.departments.length > 0 && (
          <MultiSelect label="Departments" placeholder="All you can access" options={o.departments} value={s.departmentIds} onChange={(departmentIds) => set('scope', { departmentIds })} />
        )}
        {o.teams.length > 0 && (
          <MultiSelect label="Teams" placeholder="Any team" options={o.teams} value={s.teamIds} onChange={(teamIds) => set('scope', { teamIds })} />
        )}
        {!client && !type.personal && !o.workspace.personal && (
          <MultiSelect
            label="Members"
            placeholder="All you can access"
            options={o.members.map((m) => ({
              id: m.id,
              name: m.id === o.currentUserId ? `${m.name || 'Member'} (you)` : m.name || 'Member',
              note: [m.employeeCode, m.role, m.department, m.status !== 'ACTIVE' ? words(m.status) : ''].filter(Boolean).join(' · '),
            }))}
            value={s.memberIds}
            onChange={(memberIds) => set('scope', { memberIds })}
          />
        )}
        {!client && (type.personal || s.memberIds.length > 0) && type.key !== 'TIME_LOG' && (
          <Field label="Assignment relationship" hint={type.personal ? 'How the task relates to you' : 'Tasks related this way to any selected member'}>
            <select aria-label="Assignment relationship" value={s.relation} onChange={(e) => set('scope', { relation: e.target.value })} className={inputClass}>
              {o.relations.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}
            </select>
          </Field>
        )}
      </div>
      {!client && (
        <div className="grid gap-3 sm:grid-cols-2">
          {type.requires !== 'PROJECT' && <Toggle checked={s.withoutProject} onChange={(withoutProject) => set('scope', { withoutProject })} label="Tasks without a project" text={s.projectIds.length ? 'In addition to the selected projects' : 'Only tasks without a project'} />}
          <Toggle checked={s.includeArchivedProjects} onChange={(includeArchivedProjects) => set('scope', { includeArchivedProjects, projectIds: includeArchivedProjects ? s.projectIds : s.projectIds.filter((id) => o.projects.find((p) => p.id === id)?.status !== 'ARCHIVED') })} label="Include archived projects" />
          {o.departments.length > 0 && <Toggle checked={s.includeChildDepartments} onChange={(includeChildDepartments) => set('scope', { includeChildDepartments })} label="Include sub-departments" />}
          {!type.personal && !o.personalOnly && <Toggle checked={s.unassigned} onChange={(unassigned) => set('scope', { unassigned })} label="Unassigned tasks" text={s.memberIds.length ? 'In addition to the selected members' : 'Only tasks without an assignee'} />}
        </div>
      )}
      {!client && !o.workspace.personal && (
        <div className="rounded-2xl border border-border p-1">
          <Toggle
            checked={s.includePrivateTasks}
            onChange={(on) => setConfig((c) => setPrivateTasks(c, on))}
            label="Include my private self-assigned tasks"
            text="Only your own private self-assigned tasks will be included. Enabling this option makes the report private and accessible only to you."
          />
        </div>
      )}
    </>
  );
}

const CHOICES = (keys: string[]) => keys.map((id) => ({ id, name: words(id) }));
const KINDS = CHOICES(['REGULAR', 'RECURRING', 'UNTIL_DONE', 'APPROVAL_REQUIRED', 'SELF_ASSIGNED', 'PROJECT', 'DEPARTMENT', 'PARENT', 'SUBTASK', 'UNASSIGNED']);
const APPROVALS = CHOICES(['PENDING', 'IN_REVIEW', 'APPROVED', 'REJECTED', 'CHANGES_REQUESTED', 'CANCELLED', 'EXPIRED', 'WITHDRAWN']);
const RECURRENCE = CHOICES(['DAILY', 'WEEKDAYS', 'WEEKLY', 'MONTHLY', 'YEARLY', 'CUSTOM']);
const CLIENT_STATUS = new Set(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED', 'OVERDUE', 'DELAYED', 'ON_HOLD', 'OPEN', 'ON_TIME', 'DUE_TODAY', 'DUE_THIS_WEEK', 'DUE_NEXT_7_DAYS']);

function RangeField({ label, value, onChange, max }: { label: string; value: Range; onChange: (r: Range) => void; max: number }) {
  const read = (v: string) => (v === '' || Number.isNaN(Number(v)) ? null : Math.min(max, Math.max(0, Number(v))));
  return (
    <Field label={label}>
      <div className="flex items-center gap-2">
        <input type="number" min={0} max={max} aria-label={`${label} from`} placeholder="From" value={value.min ?? ''} onChange={(e) => onChange({ ...value, min: read(e.target.value) })} className={inputClass} />
        <span className="text-muted-foreground">to</span>
        <input type="number" min={0} max={max} aria-label={`${label} to`} placeholder="To" value={value.max ?? ''} onChange={(e) => onChange({ ...value, max: read(e.target.value) })} className={inputClass} />
      </div>
    </Field>
  );
}

function TriField({ label, value, onChange }: { label: string; value: Tri; onChange: (v: Tri) => void }) {
  return (
    <Field label={label}>
      <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value as Tri)} className={inputClass}>
        <option value="ANY">Any</option><option value="YES">Yes</option><option value="NO">No</option>
      </select>
    </Field>
  );
}

function FilterStep({ options: o, config, set, setConfig, client }: StepProps) {
  const f = config.filters;
  const chips = filterChips(config, o);
  const [more, setMore] = useState(false);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {chips.length === 0 && <span className="text-sm text-muted-foreground">No filters: every record in scope is included, except archived tasks.</span>}
        {chips.map((c) => (
          <button key={c.label} type="button" onClick={() => setConfig(c.clear)} className="inline-flex items-center gap-1 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs text-primary hover:bg-primary/20" aria-label={`Clear ${c.label}`}>
            {c.label} <X className="h-3 w-3" aria-hidden />
          </button>
        ))}
        {chips.length > 0 && <Button size="sm" variant="ghost" onClick={() => setConfig((c) => ({ ...c, filters: emptyConfig().filters }))}>Reset all</Button>}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <MultiSelect label="Status" placeholder="All statuses" options={o.statusKeys.filter((k) => !client || CLIENT_STATUS.has(k)).map((id) => ({ id, name: statusLabel(id) }))} value={f.statusKeys} onChange={(statusKeys) => set('filters', { statusKeys })} />
        <MultiSelect label="Workspace statuses" placeholder="Any" options={o.statuses.map((s) => ({ ...s, note: o.projects.find((p) => p.id === s.projectId)?.name }))} value={f.statusIds} onChange={(statusIds) => set('filters', { statusIds })} />
        <MultiSelect label="Priority" placeholder="Any priority" options={CHOICES(['URGENT', 'HIGH', 'MEDIUM', 'LOW', 'NONE'])} value={f.priorities} onChange={(priorities) => set('filters', { priorities })} />
        {!client && <MultiSelect label="Task type" placeholder="Any type" options={KINDS} value={f.kinds} onChange={(kinds) => set('filters', { kinds })} />}
        {o.labels.length > 0 && <MultiSelect label="Tags" options={o.labels} value={f.labelIds} onChange={(labelIds) => set('filters', { labelIds })} />}
        {!client && <MultiSelect label="Approval status" options={APPROVALS} value={f.approvalStatuses} onChange={(approvalStatuses) => set('filters', { approvalStatuses })} />}
        <Field label="Title contains"><input aria-label="Title contains" maxLength={200} value={f.titleSearch} onChange={(e) => set('filters', { titleSearch: e.target.value })} className={inputClass} /></Field>
        <Field label="Task ID contains"><input aria-label="Task ID contains" maxLength={60} value={f.taskKey} onChange={(e) => set('filters', { taskKey: e.target.value })} className={inputClass} /></Field>
      </div>
      <Button size="sm" variant="secondary" aria-expanded={more} onClick={() => setMore((m) => !m)}>{more ? 'Fewer filters' : 'More filters'}</Button>
      {more && (
        <div className="grid gap-4 sm:grid-cols-2">
          {o.milestones.length > 0 && <MultiSelect label="Milestones" options={o.milestones} value={f.milestoneIds} onChange={(milestoneIds) => set('filters', { milestoneIds })} />}
          {o.taskGroups.length > 0 && <MultiSelect label="Task groups" options={o.taskGroups} value={f.taskGroupIds} onChange={(taskGroupIds) => set('filters', { taskGroupIds })} />}
          {o.clients.length > 0 && <MultiSelect label="Clients" options={o.clients} value={f.clientIds} onChange={(clientIds) => set('filters', { clientIds })} />}
          {!client && <MultiSelect label="Recurrence frequency" options={RECURRENCE} value={f.recurrenceTypes} onChange={(recurrenceTypes) => set('filters', { recurrenceTypes })} />}
          {o.creationSources.length > 0 && <MultiSelect label="Created from" options={CHOICES(o.creationSources)} value={f.creationSources} onChange={(creationSources) => set('filters', { creationSources })} />}
          <RangeField label="Completion percentage" max={100} value={f.completion} onChange={(completion) => set('filters', { completion })} />
          <RangeField label="Checklist completion" max={100} value={f.checklist} onChange={(checklist) => set('filters', { checklist })} />
          <RangeField label="Overdue by (days)" max={36500} value={f.overdueDays} onChange={(overdueDays) => set('filters', { overdueDays })} />
          <RangeField label="Estimated time (minutes)" max={10_000_000} value={f.estimatedMinutes} onChange={(estimatedMinutes) => set('filters', { estimatedMinutes })} />
          {!client && <RangeField label="Actual time (minutes)" max={10_000_000} value={f.actualMinutes} onChange={(actualMinutes) => set('filters', { actualMinutes })} />}
          <TriField label="Has attachments" value={f.hasAttachment} onChange={(hasAttachment) => set('filters', { hasAttachment })} />
          {!client && <TriField label="Has completion proof" value={f.hasProof} onChange={(hasProof) => set('filters', { hasProof })} />}
          <TriField label="Has due date" value={f.hasDueDate} onChange={(hasDueDate) => set('filters', { hasDueDate })} />
          {!client && <TriField label="Billable" value={f.billable} onChange={(billable) => set('filters', { billable })} />}
          <MultiSelect label="Overdue by" options={Object.entries(BUCKETS).map(([id, name]) => ({ id, name }))} value={f.overdueBuckets} onChange={(overdueBuckets) => set('filters', { overdueBuckets })} />
          {!client && o.members.length > 1 && <MultiSelect label="Assigned by" options={o.members.map((m) => ({ id: m.id, name: m.name || 'Member', note: m.role }))} value={f.assignedByIds} onChange={(assignedByIds) => set('filters', { assignedByIds })} />}
          {!client && o.members.length > 1 && <MultiSelect label="Created by" options={o.members.map((m) => ({ id: m.id, name: m.name || 'Member', note: m.role }))} value={f.createdByIds} onChange={(createdByIds) => set('filters', { createdByIds })} />}
          <Field label="Cancelled tasks">
            <select aria-label="Cancelled tasks" value={f.cancelled} onChange={(e) => set('filters', { cancelled: e.target.value as 'INCLUDE' })} className={inputClass}>
              <option value="INCLUDE">Include</option><option value="EXCLUDE">Leave out</option>
            </select>
          </Field>
          <Field label="Archived tasks">
            <select aria-label="Archived tasks" value={f.archived} onChange={(e) => set('filters', { archived: e.target.value as 'EXCLUDE' })} className={inputClass}>
              <option value="EXCLUDE">Leave out</option><option value="INCLUDE">Include</option><option value="ONLY">Only archived</option>
            </select>
          </Field>
          {!client && (
            <CustomFieldFilterList
              fields={o.customFields}
              rules={f.customFields}
              onChange={(customFields) => set('filters', { customFields })}
            />
          )}
        </div>
      )}
    </>
  );
}

function PeriodStep({ options: o, type, config, set }: Pick<StepProps, 'options' | 'type' | 'config' | 'set'>) {
  const p = config.period;
  return (
    <>
      <div role="radiogroup" aria-label="Reporting period" className="flex flex-wrap gap-2">
        {o.periods.map((x) => (
          <button
            key={x.key} type="button" role="radio" aria-checked={p.preset === x.key}
            onClick={() => set('period', { preset: x.key })}
            className={cn('rounded-xl border px-3 py-1.5 text-sm', p.preset === x.key ? 'border-primary bg-primary/10 font-semibold text-primary' : 'border-border hover:bg-surface-hover')}
          >
            {x.label}
          </button>
        ))}
      </div>
      {p.preset === 'CUSTOM' && (
        <div className="grid gap-4 sm:grid-cols-4">
          <Field label="Start date"><input type="date" aria-label="Start date" value={p.startDate || ''} max={p.endDate || undefined} onChange={(e) => set('period', { startDate: e.target.value || null })} className={inputClass} /></Field>
          <Field label="Start time (optional)"><input type="time" aria-label="Start time" value={p.startTime || ''} onChange={(e) => set('period', { startTime: e.target.value || null })} className={inputClass} /></Field>
          <Field label="End date"><input type="date" aria-label="End date" value={p.endDate || ''} min={p.startDate || undefined} onChange={(e) => set('period', { endDate: e.target.value || null })} className={inputClass} /></Field>
          <Field label="End time (optional)"><input type="time" aria-label="End time" value={p.endTime || ''} onChange={(e) => set('period', { endTime: e.target.value || null })} className={inputClass} /></Field>
        </div>
      )}
      <Field label="Apply date range to" hint={`Days start at midnight in ${o.workspace.timezone}. Relative periods become fixed dates when the report is generated.`}>
        <select aria-label="Apply date range to" disabled={p.preset === 'ALL_TIME'} value={p.basis} onChange={(e) => set('period', { basis: e.target.value })} className={cn(inputClass, 'max-w-sm')}>
          {type.bases.map((b) => <option key={b.key} value={b.key}>{b.label}</option>)}
        </select>
      </Field>
    </>
  );
}

function ExportStep({ options: o, config, set }: Pick<StepProps, 'options' | 'config' | 'set'>) {
  const [aiInsights, setAiInsights] = useState<{ available: boolean; reason: string | null } | null>(null);
  useEffect(() => {
    if (o.audience === 'CLIENT') return;
    aiReportsApi.context(o.workspace.id).then((c) => setAiInsights(c.features.summary)).catch(() => setAiInsights(null));
  }, [o.audience, o.workspace.id]);
  const locked = config.scope.includePrivateTasks || o.workspace.personal;
  const pdf = (patch: Partial<PdfOptions>) => set('output', { pdf: { ...config.output.pdf, ...patch } });
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="File name (optional)" hint="Left empty, a name is made from the workspace, type and period.">
          <input aria-label="File name" maxLength={160} value={config.output.name} onChange={(e) => set('output', { name: e.target.value })} className={inputClass} />
        </Field>
        <Field label="Format">
          <div className="flex gap-2">
            {o.formats.map((f) => (
              <label key={f} className={cn('flex flex-1 cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm', config.output.format === f ? 'border-primary' : 'border-border')}>
                <input type="radio" name="format" className="accent-primary" checked={config.output.format === f} onChange={() => set('output', { format: f })} />
                {f === 'XLSX' ? 'Excel (XLSX)' : f}
              </label>
            ))}
          </div>
        </Field>
      </div>
      {config.reportType === 'TIME_LOG' && config.output.format !== 'CSV' && (
        <Field label="Subtotals by" hint="Shown in the summary of the report and its file.">
          <select aria-label="Subtotals by" value={config.output.groupBy} onChange={(e) => set('output', { groupBy: e.target.value as Grouping })} className={cn(inputClass, 'max-w-sm')}>
            {(['NONE', 'EMPLOYEE', 'DEPARTMENT', 'PROJECT', 'TASK', 'DAY', 'WEEK', 'MONTH'] as Grouping[]).map((g) => <option key={g} value={g}>{g === 'NONE' ? 'No subtotals' : words(g)}</option>)}
          </select>
        </Field>
      )}
      {config.output.format === 'PDF' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Page">
            <select aria-label="Page" value={config.output.pdf.orientation} onChange={(e) => pdf({ orientation: e.target.value as 'PORTRAIT' })} className={inputClass}>
              <option value="LANDSCAPE">A4 landscape</option><option value="PORTRAIT">A4 portrait</option>
            </select>
          </Field>
          <Field label="Content" hint="Very large reports read better as Excel or CSV.">
            <select aria-label="Content" value={config.output.pdf.detail} onChange={(e) => pdf({ detail: e.target.value as 'SUMMARY' })} className={inputClass}>
              <option value="DETAILED">Detailed report</option><option value="SUMMARY">Summary report</option>
            </select>
          </Field>
          <Toggle checked={config.output.pdf.statistics} onChange={(statistics) => pdf({ statistics })} label="Summary statistics" />
          <Toggle checked={config.output.pdf.charts} onChange={(charts) => pdf({ charts })} label="Charts" />
          <Toggle checked={config.output.pdf.branding && o.settings.pdfBranding} disabled={!o.settings.pdfBranding} onChange={(branding) => pdf({ branding })} label="Workspace logo" text={o.settings.pdfBranding ? undefined : 'Turned off in the report settings.'} />
        </div>
      )}
      {config.output.format === 'CSV' && <Toggle checked={config.output.bom} onChange={(bom) => set('output', { bom })} label="Excel-friendly CSV" text="Adds a UTF-8 marker so Excel shows every alphabet correctly." />}
      {o.audience !== 'CLIENT' && config.output.format !== 'CSV' && aiInsights && (
        <Toggle
          checked={Boolean(config.output.aiInsights) && aiInsights.available}
          disabled={!aiInsights.available}
          onChange={(on) => set('output', { aiInsights: on })}
          label="Add AI insights"
          text={aiInsights.available
            ? 'A short summary and recommendations written by AI from this report’s own figures, each citing the figures it rests on. Uses your workspace’s AI allowance.'
            : aiInsights.reason || 'AI is not available.'}
        />
      )}
      <Field label="Who can open this report">
        {locked && (
          <p className="mb-2 flex items-center gap-2 rounded-xl border border-border bg-muted p-3 text-sm">
            <Lock className="h-4 w-4 shrink-0" aria-hidden /> This report includes private tasks, so it stays private.
          </p>
        )}
        <div role="radiogroup" aria-label="Visibility" className="grid gap-2 sm:grid-cols-2">
          {o.visibilities.map((v) => {
            const { icon: Icon, label, text } = VISIBILITY[v];
            const on = config.sharing.visibility === v;
            return (
              <button
                key={v} type="button" role="radio" aria-checked={on} disabled={locked && v !== 'PRIVATE'}
                onClick={() => set('sharing', { visibility: v, ...(v === 'RESTRICTED' ? {} : { userIds: [], roleIds: [] }) })}
                className={cn('flex items-start gap-3 rounded-xl border p-3 text-left disabled:opacity-40', on ? 'border-primary bg-primary/5' : 'border-border hover:bg-surface-hover')}
              >
                <Icon className="mt-0.5 h-4 w-4 shrink-0" />
                <span><span className="block text-sm font-medium">{label}</span><span className="block text-xs text-muted-foreground">{text}</span></span>
              </button>
            );
          })}
        </div>
      </Field>
      {config.sharing.visibility === 'RESTRICTED' && (
        <div className="grid gap-4 sm:grid-cols-2">
          <MultiSelect label="People" placeholder="Select people" options={o.recipients.members.map((m) => ({ ...m, note: m.role }))} value={config.sharing.userIds} onChange={(userIds) => set('sharing', { userIds })} />
          <MultiSelect label="Roles" placeholder="Select roles" options={o.recipients.roles} value={config.sharing.roleIds} onChange={(roleIds) => set('sharing', { roleIds })} />
        </div>
      )}
      <p className="flex items-start gap-2 text-xs text-muted-foreground">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
        Sharing never widens access: a person who cannot see all of the data cannot open the report. Files that were already downloaded cannot be taken back.
      </p>
    </>
  );
}

function ReviewStep({ preview: p, failed, showRows }: { preview: ReportPreview | null; failed: boolean; showRows: boolean }) {
  if (!p) return failed ? null : <Skeleton className="h-80" />;
  const tooMany = p.estimatedCount > p.maxRows;
  return (
    <>
      <div className="rounded-2xl border border-border p-4">
        <p className="text-base font-semibold">{p.fileName}</p>
        <p className="text-sm text-muted-foreground">
          About {p.estimatedCount.toLocaleString()}{p.estimateCapped ? '+' : ''} {p.estimatedCount === 1 ? 'record' : 'records'}
        </p>
        {tooMany && <p className="mt-2 text-sm text-destructive">The limit is {p.maxRows.toLocaleString()} records{p.config.output.format === 'PDF' ? ' for a detailed PDF. Choose a summary PDF, or Excel or CSV for all of the data.' : '. Narrow the filters or the period.'}</p>}
      </div>
      <dl className="grid gap-x-8 sm:grid-cols-2">
        {p.summary.map((l) => (
          <div key={l.label} className="flex justify-between gap-4 border-b border-border py-2 text-sm">
            <dt className="shrink-0 text-muted-foreground">{l.label}</dt>
            <dd className="text-right font-medium [overflow-wrap:anywhere]">{l.value}</dd>
          </div>
        ))}
      </dl>
      {showRows && (
        <div className="overflow-x-auto rounded-2xl border border-border" tabIndex={0} aria-label="Preview rows">
          <table className="w-full text-left text-xs">
            <thead className="bg-muted"><tr>{p.columns.map((c) => <th key={c.key} scope="col" className="whitespace-nowrap px-3 py-2 font-semibold">{c.label}</th>)}</tr></thead>
            <tbody>
              {p.rows.map((r, i) => (
                <tr key={i} className="border-t border-border">
                  {r.map((v, n) => <td key={n} className="max-w-60 truncate px-3 py-2">{formatCell(v, p.columns[n].type, p.period.timezone, p.columns[n].key)}</td>)}
                </tr>
              ))}
              {!p.rows.length && <tr><td colSpan={p.columns.length} className="px-3 py-6 text-center text-muted-foreground">Nothing matches these settings yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      <p className="flex items-start gap-2 rounded-xl border border-sky-500/30 bg-sky-500/10 p-3 text-sm">
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-sky-600" aria-hidden />
        Your report will be generated in the background. You can continue using the application while the report is being prepared. Once completed, it will be available to open or download from Reports.
      </p>
    </>
  );
}
