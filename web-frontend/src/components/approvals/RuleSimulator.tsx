'use client';

import React, { useEffect, useState } from 'react';
import { Check, Minus, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { approvalsApi, RuleDefinition, RuleOptions, Simulation } from '@/lib/api/approvals.api';
import { tasksApi } from '@/lib/api/tasks.api';
import { ACTION_TEXT, CHECKPOINT_SHORT, ESCALATION_TEXT, MODE_TEXT, NODE_TEXT, OPERATOR_TEXT } from '@/lib/approvals/helpers';
import { Choice, field, Label, Note, Picker } from './shared';

const show = (v: unknown, o: RuleOptions, label: string): string => {
  const f = o.fields.find((x) => x.label === label);
  const one = (x: unknown) => f?.options?.find((y) => y.value === x)?.label ?? String(x ?? 'empty');
  return Array.isArray(v) ? v.map(one).join(', ') || 'empty' : one(v);
};

/** Shows what would happen. Nothing is created, changed or sent. */
export function RuleSimulator({ workspaceId, options, definition, workflowId }: { workspaceId: string; options: RuleOptions; definition?: RuleDefinition; workflowId?: string }) {
  const [source, setSource] = useState<'task' | 'values'>('task');
  const [tasks, setTasks] = useState<Choice[]>([]);
  const [task, setTask] = useState<string[]>([]);
  const [checkpoint, setCheckpoint] = useState(definition?.trigger.type || 'COMPLETION');
  const [key, setKey] = useState<string[]>(definition?.trigger.statusIds?.slice(0, 1) || []);
  const [values, setValues] = useState<Record<string, any>>({ priority: 'MEDIUM' });
  const [result, setResult] = useState<Simulation | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    tasksApi.queryTasks({ workspaceId, limit: 100 } as any).then((r: any) => setTasks((r.items || r.tasks || r.data || []).map((t: any) => ({ id: t.id, name: `${t.taskKey} ${t.title}` })))).catch(() => setTasks([]));
  }, [workspaceId]);
  const opts = (k: string) => options.fields.find((f) => f.key === k)?.options?.map((o) => ({ id: o.value, name: o.label })) || [];
  const run = async () => {
    setBusy(true);
    setError('');
    try {
      setResult(await approvalsApi.simulate(workspaceId, { checkpoint, key: key[0], workflowId, definition, ...(source === 'task' ? { taskId: task[0] } : { values }) }));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const many = (k: string, label: string) => <Label text={label}><Picker label={label} options={opts(k)} value={values[k] || []} onChange={(v) => setValues({ ...values, [k]: v })} placeholder="None" /></Label>;
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Label text="Test with"><select className={field} value={source} onChange={(e) => setSource(e.target.value as 'task')}><option value="task">An existing task</option><option value="values">Values I enter</option></select></Label>
        <Label text="Checkpoint"><select className={field} value={checkpoint} onChange={(e) => setCheckpoint(e.target.value)}>{Object.entries(CHECKPOINT_SHORT).map(([k, t]) => <option key={k} value={k}>{t}</option>)}</select></Label>
        {checkpoint === 'STATUS' && <Label text="Status entered"><Picker label="Status" multiple={false} options={opts('status')} value={key} onChange={setKey} /></Label>}
        {source === 'task' ? <Label text="Task"><Picker label="Task" multiple={false} options={tasks} value={task} onChange={setTask} placeholder="Choose a task" /></Label> : (
          <>
            <Label text="Priority"><select className={field} value={values.priority} onChange={(e) => setValues({ ...values, priority: e.target.value })}>{['URGENT', 'HIGH', 'MEDIUM', 'LOW'].map((p) => <option key={p} value={p}>{p[0] + p.slice(1).toLowerCase()}</option>)}</select></Label>
            {many('department', 'Departments')}
            <Label text="Project"><Picker label="Project" multiple={false} options={opts('project')} value={values.project ? [values.project] : []} onChange={([project]) => setValues({ ...values, project })} /></Label>
            {many('assignee', 'Assignees')}
            <Label text="Creator"><Picker label="Creator" multiple={false} options={opts('creator')} value={values.creator ? [values.creator] : []} onChange={([creator]) => setValues({ ...values, creator })} /></Label>
            {many('tags', 'Tags')}
            {options.fields.filter((f) => f.key.startsWith('cf:')).slice(0, 12).map((f) => (
              <Label key={f.key} text={f.label}>
                {f.options ? <Picker label={f.label} multiple={f.type === 'options'} options={f.options.map((o) => ({ id: o.value, name: o.label }))} value={values[f.key] ? [].concat(values[f.key]) : []} onChange={(v) => setValues({ ...values, [f.key]: f.type === 'options' ? v : v[0] })} /> : <input className={field} type={f.type === 'number' ? 'number' : f.type === 'date' ? 'date' : 'text'} value={values[f.key] ?? ''} onChange={(e) => setValues({ ...values, [f.key]: f.type === 'number' && e.target.value ? Number(e.target.value) : e.target.value })} />}
              </Label>
            ))}
          </>
        )}
      </div>
      <Button type="button" loading={busy} disabled={source === 'task' && !task[0]} onClick={run}>Run test</Button>
      {error && <Note bad text={error} />}
      {result && (
        <div className="space-y-5" aria-live="polite">
          <div className="rounded-xl border border-border bg-surface p-4">
            <p className="text-sm font-medium">{result.selected.requiresApproval ? `Approval needed: ${result.selected.name}` : result.selected.outcome === 'AUTO_APPROVED' ? `Approved automatically: ${result.selected.name}` : 'No approval needed'}</p>
            <p className="text-sm text-muted-foreground">{result.selected.reason}{!result.enabled ? ' Approvals are turned off at the moment.' : ''}</p>
          </div>
          {result.warnings.length > 0 && <ul className="space-y-1 text-sm">{result.warnings.map((w, i) => <li key={i} className={w.severity === 'ERROR' ? 'text-rose-700 dark:text-rose-300' : 'text-amber-700 dark:text-amber-300'}>{w.message}</li>)}</ul>}
          {result.steps.length > 0 && (
            <ol className="space-y-3">
              {result.steps.map((s, i) => (
                <li key={i} className="rounded-xl border border-border p-3 text-sm">
                  <p><span className="text-muted-foreground">{NODE_TEXT[s.type] || s.type}</span> <span className="font-medium">{s.name}</span>{s.skipped && ', not needed'}{s.passed !== undefined && (s.passed ? ', yes' : ', no')}{s.branch && `, ${s.branch}`}{s.mode && `, ${MODE_TEXT[s.mode]?.toLowerCase()}`}</p>
                  {s.approvers?.length > 0 && <ul className="mt-1">{s.approvers.map((a: any) => <li key={a.userId}>{a.name} <span className="text-muted-foreground">{a.reason}</span></li>)}</ul>}
                  {s.fallbackUsed && <p className="text-amber-700 dark:text-amber-300">A fallback was needed.</p>}
                  {s.blockedReason && <p className="text-rose-700 dark:text-rose-300">{s.blockedReason}</p>}
                  {s.excluded?.length > 0 && <p className="text-xs text-muted-foreground">Left out: {s.excluded.map((x: any) => `${x.name} ${x.why}`).join('; ')}</p>}
                  {s.dueAt && <p className="text-xs text-muted-foreground">Expected deadline {new Date(s.dueAt).toLocaleString()}</p>}
                  {s.until && <p className="text-xs text-muted-foreground">Until {new Date(s.until).toLocaleString()}</p>}
                  {s.escalations?.length > 0 && <p className="text-xs text-muted-foreground">{s.escalations.map((e: any) => `${ESCALATION_TEXT[e.action]} at ${new Date(e.at).toLocaleString()}`).join('; ')}</p>}
                  {s.fallback?.length > 0 && <p className="text-xs text-muted-foreground">Fallbacks: {s.fallback.join(', ')}</p>}
                </li>
              ))}
            </ol>
          )}
          {result.actions && Object.values(result.actions).some((a) => a.length) && <p className="text-sm text-muted-foreground">After approval: {result.actions.approved.map((a) => ACTION_TEXT[a.type]).join(', ') || 'nothing more'}</p>}
          <div className="space-y-2">
            <p className="text-sm font-medium">Rules checked</p>
            {result.rules.map((r) => (
              <details key={r.workflowId} className="rounded-xl border border-border px-3 py-2 text-sm">
                <summary className="flex cursor-pointer items-center gap-2">{r.selected ? <Check className="h-4 w-4 text-emerald-600" aria-label="Selected" /> : r.matched ? <Minus className="h-4 w-4 text-amber-600" aria-label="Matched" /> : <X className="h-4 w-4 text-muted-foreground" aria-label="Not matched" />}<span className="font-medium">{r.name}</span><span className="text-muted-foreground">{r.reason}</span></summary>
                <ul className="mt-2 space-y-1">{r.trace.map((t, i) => <li key={i} className={t.passed ? '' : 'text-muted-foreground'}>{t.passed ? '✓' : '✕'} {t.label} {OPERATOR_TEXT[t.operator]} {['empty', 'not_empty', 'is_true', 'is_false'].includes(t.operator) ? '' : show(t.expected, options, t.label)} <span className="text-muted-foreground">(is {show(t.actual, options, t.label)})</span></li>)}</ul>
              </details>
            ))}
            {!result.rules.length && <p className="text-sm text-muted-foreground">No rule is published.</p>}
          </div>
        </div>
      )}
    </div>
  );
}
