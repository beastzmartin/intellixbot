'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { FileCheck2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { approvalsApi, TaskApproval } from '@/lib/api/approvals.api';
import { CHECKPOINT_SHORT, duration, MODE_TEXT, newId } from '@/lib/approvals/helpers';
import { useRealtimeChannel } from '@/lib/realtime/useRealtime';
import { area, Deadline, field, Label, LevelList, Note, People, Progress, Status, Timeline } from './shared';
import { ReviewPanel } from './ReviewPanel';

const REQUIRED: Record<string, string> = { checklist: 'Required checklist items', remarks: 'Completion remarks', proof: 'Completion proof', subtasks: 'Completed subtasks', timeLogs: 'Logged time' };

/** Rule, requirements and approvers, shown before the work is submitted. */
export function ApprovalPreview({ data }: { data: NonNullable<TaskApproval['preview']> }) {
  const needs = Object.entries(REQUIRED).filter(([k]) => (data.requirements as any)[k]).map(([, t]) => t);
  if (data.requirements.attachments) needs.push(`${data.requirements.attachments} attachments`);
  return (
    <div className="space-y-3 text-sm">
      <p><span className="text-muted-foreground">Rule</span> {data.ruleName}</p>
      {needs.length > 0 && <p><span className="text-muted-foreground">Needed</span> {needs.join(', ')}</p>}
      <ol className="space-y-2">
        {data.levels.map((l) => (
          <li key={l.nodeId}>
            <p>{l.levelNumber}. <span className="font-medium">{l.name}</span> <span className="text-muted-foreground">{MODE_TEXT[l.mode]?.toLowerCase()}{l.conditional ? ', only under its conditions' : ''}{l.deadlineMinutes ? `, within ${duration(l.deadlineMinutes)}` : ''}</span></p>
            {l.blockedReason ? <p className="text-amber-700 dark:text-amber-300">{l.blockedReason}</p> : <People list={l.approvers} empty="" />}
          </li>
        ))}
      </ol>
    </div>
  );
}

export function SubmitApprovalDialog({ taskId, open, onClose, onSubmitted }: { taskId: string; open: boolean; onClose: () => void; onSubmitted: () => void }) {
  const [data, setData] = useState<TaskApproval | null>(null);
  const [remarks, setRemarks] = useState('');
  const [url, setUrl] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const key = useRef('');
  useEffect(() => {
    if (!open) return;
    key.current = newId('submit');
    setRemarks('');
    setUrl('');
    setError('');
    approvalsApi.task(taskId).then(setData).catch((e) => setError(e.message));
  }, [open, taskId]);
  const again = data?.request?.status === 'CHANGES_REQUESTED' && data.request.actions?.resubmit;
  const submit = async () => {
    setBusy(true);
    setError('');
    const evidenceUrls = url.trim() ? [url.trim()] : undefined;
    try {
      if (again) await approvalsApi.resubmit(data!.request!.id, { notes: remarks || undefined, evidenceUrls });
      else await approvalsApi.submitTask(taskId, { remarks: remarks || undefined, evidenceUrls, idempotencyKey: key.current });
      onSubmitted();
      onClose();
    } catch (e: any) {
      const list = (e?.errors?.error?.blockers || e?.errors?.blockers || []) as Array<{ message: string }>;
      setError(list.length ? list.map((b) => b.message).join(' ') : e.message);
      key.current = newId('submit');
    } finally {
      setBusy(false);
    }
  };
  const needRemarks = Boolean(data?.preview?.requirements.remarks || data?.request?.requirements?.remarks);
  return (
    <Dialog open={open} onClose={onClose} title={again ? 'Submit again' : 'Submit for approval'}>
      <form className="space-y-4 p-5" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        {error && <Note bad text={error} />}
        {!data && !error && <Skeleton className="h-24 w-full" />}
        {again && <Note text={data!.request!.revisionNotes || 'Changes were requested.'} />}
        {data?.preview && <ApprovalPreview data={data.preview} />}
        {data?.preview && data.preview.issues.length > 0 && <ul className="list-disc space-y-1 pl-5 text-sm text-amber-700 dark:text-amber-300">{data.preview.issues.map((i) => <li key={i.code}>{i.message}</li>)}</ul>}
        <Label text={needRemarks ? 'Completion remarks (required)' : 'Completion remarks'} htmlFor="s-remarks"><textarea id="s-remarks" rows={4} className={area} value={remarks} maxLength={5000} onChange={(e) => setRemarks(e.target.value)} /></Label>
        <Label text="Link to the result" htmlFor="s-url"><input id="s-url" type="url" className={field} placeholder="https://" value={url} onChange={(e) => setUrl(e.target.value)} /></Label>
        <p className="text-xs text-muted-foreground">Add files and completion proof to the task before you submit. Changing the work afterwards cancels its approvals.</p>
        <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy} disabled={!data || (needRemarks && !remarks.trim())}>{again ? 'Submit again' : 'Submit for approval'}</Button></div>
      </form>
    </Dialog>
  );
}

export function TaskApprovalSection({ taskId, workspaceId, refreshKey, onChanged }: { taskId: string; workspaceId: string; refreshKey?: unknown; onChanged?: () => void }) {
  const [data, setData] = useState<TaskApproval | null>(null);
  const [failed, setFailed] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [reviewing, setReviewing] = useState<string | null>(null);
  const [more, setMore] = useState(false);
  const load = useCallback(() => approvalsApi.task(taskId).then((d) => { setData(d); setFailed(false); }).catch(() => setFailed(true)), [taskId]);
  useEffect(() => { load(); }, [load, refreshKey]);
  useRealtimeChannel(workspaceId ? `workspace:${workspaceId}` : '', { 'approval.approved': load, 'approval.rejected': load, 'approval.changes_requested': load, 'approval.level_activated': load, 'approval.requested': load, 'approval.reassigned': load, 'approval.withdrawn': load } as any);
  const changed = () => { load(); onChanged?.(); };
  if (failed || !data) return null;
  const r = data.request;
  if (!data.required && !r && !data.hold && !data.history.length) return null;
  const open = r && ['PENDING', 'IN_REVIEW'].includes(r.status);
  const completed = Boolean(data.completedAt);
  const canSubmit = !completed && data.required && !data.satisfied && !open && !data.hold && (r?.status !== 'CHANGES_REQUESTED' || r.actions?.resubmit !== false);
  return (
    <section aria-label="Approval" className="space-y-4 rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <FileCheck2 className="h-4 w-4 text-muted-foreground" aria-hidden />
          <h3 className="text-sm font-medium">Approval</h3>
          <Status value={r && !(canSubmit && r.status !== 'CHANGES_REQUESTED') ? r.displayStatus : data.required ? 'NONE' : 'NOT_REQUIRED'} />
          {r && r.checkpoint !== 'COMPLETION' && <span className="text-xs text-muted-foreground">{CHECKPOINT_SHORT[r.checkpoint]}</span>}
          {open && <Deadline at={r!.dueAt} />}
          {r && r.submissionVersion > 1 && <span className="text-xs text-muted-foreground">attempt {r.submissionVersion}</span>}
        </div>
        <div className="flex gap-2">
          {canSubmit && <Button size="sm" onClick={() => setSubmitting(true)}>{r?.status === 'CHANGES_REQUESTED' ? 'Submit again' : 'Submit for approval'}</Button>}
          {r && !r.limited && <Button size="sm" variant="outline" onClick={() => setReviewing(r.id)}>{r.actions?.approve ? 'Review' : 'Details'}</Button>}
        </div>
      </div>
      {data.hold && <Note text="This task is not released yet. Its creation is waiting for approval." />}
      {r && !r.limited && (
        <>
          <p className="text-sm text-muted-foreground">Rule: {r.rule?.name}</p>
          <Progress levels={r.levels} />
          {r.status === 'CHANGES_REQUESTED' && r.revisionNotes && <Note text={r.revisionNotes} />}
          {r.status === 'REJECTED' && r.rejectionReason && <Note bad text={r.rejectionReason} />}
          {r.blockedReason && <Note bad text={r.blockedReason} />}
          {(open || more) && <LevelList levels={r.levels} />}
          {more && <Timeline items={r.timeline} />}
        </>
      )}
      {canSubmit && data.preview && <ApprovalPreview data={data.preview} />}
      {more && (
        <dl className="grid gap-x-6 gap-y-1 text-sm sm:grid-cols-2">
          {([['Work completed', data.workCompletedAt], ['Submitted', r?.requestedAt], ['Review started', r?.startedAt], ['Final approval', data.approvedAt], ['Task completed', data.completedAt]] as const).map(([t, v]) => v && <div key={t} className="flex justify-between gap-3"><dt className="text-muted-foreground">{t}</dt><dd>{new Date(v).toLocaleString()}</dd></div>)}
          {data.history.length > 1 && <div className="sm:col-span-2"><dt className="mb-1 text-muted-foreground">Earlier approvals</dt><dd><ul className="space-y-1">{data.history.slice(1).map((h) => <li key={h.id} className="flex flex-wrap items-center gap-2"><Status value={h.displayStatus} /><span>{CHECKPOINT_SHORT[h.checkpoint]}{h.ruleName ? `, ${h.ruleName}` : ''}</span><span className="text-xs text-muted-foreground">{new Date(h.requestedAt).toLocaleString()}</span></li>)}</ul></dd></div>}
        </dl>
      )}
      {(r || data.history.length > 0) && <button type="button" aria-expanded={more} className="text-xs text-muted-foreground hover:text-foreground" onClick={() => setMore(!more)}>{more ? 'Show less' : 'Show history'}</button>}
      <SubmitApprovalDialog taskId={taskId} open={submitting} onClose={() => setSubmitting(false)} onSubmitted={changed} />
      <ReviewPanel requestId={reviewing} workspaceId={workspaceId} onClose={() => setReviewing(null)} onChanged={changed} />
    </section>
  );
}
