'use client';

import { DictateButton } from '@/components/voice/DictateButton';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Download, Eye, Paperclip, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Dialog } from '@/components/ui/Dialog';
import { Skeleton } from '@/components/ui/Skeleton';
import { ApprovalDetails, approvalsApi } from '@/lib/api/approvals.api';
import { workspacesApi } from '@/lib/api/workspaces.api';
import { ACTION_TEXT, changedText, CHECKPOINT_SHORT, newId, STATUS_TEXT } from '@/lib/approvals/helpers';
import { useAuth } from '@/lib/auth/AuthContext';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { ProofAiSummarySection } from './ProofAiSummarySection';
import { cn } from '@/lib/utils';
import { area, Choice, Confirm, Deadline, Label, LevelList, Note, People, Picker, Progress, Status, Timeline, Toggle } from './shared';

type Ask = null | 'REJECT' | 'REQUEST_CHANGES' | 'REQUEST_PROOF' | 'delegate' | 'reassign' | 'escalate' | 'override' | 'cancel' | 'withdraw' | 'resubmit';
const parse = (raw: unknown): any[] => {
  try {
    const v = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
};

export function ReviewPanel({ requestId, workspaceId, onClose, onChanged }: { requestId: string | null; workspaceId: string; onClose: () => void; onChanged?: () => void }) {
  const { user } = useAuth();
  const { hasPermission } = useWorkspace();
  const [d, setD] = useState<ApprovalDetails | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [ask, setAsk] = useState<Ask>(null);
  const [comment, setComment] = useState('');
  const [checks, setChecks] = useState<string[]>([]);
  const [files, setFiles] = useState<Array<{ id: string; originalFileName: string }>>([]);
  const [people, setPeople] = useState<Choice[]>([]);
  const [target, setTarget] = useState<string[]>([]);
  const [from, setFrom] = useState<string[]>([]);
  const [preview, setPreview] = useState<{ url: string; name: string; type: string } | null>(null);
  const key = useRef(newId('decision'));

  const load = useCallback(async () => {
    if (!requestId) return;
    try {
      setD(await approvalsApi.details(requestId));
      setError('');
    } catch (e) {
      setError((e as Error).message);
    }
  }, [requestId]);
  useEffect(() => {
    setD(null);
    setComment('');
    setChecks([]);
    setFiles([]);
    key.current = newId('decision');
    load();
  }, [load]);
  useEffect(() => {
    if (ask !== 'delegate' && ask !== 'reassign') return;
    setTarget([]);
    setFrom([]);
    workspacesApi.getMembers(workspaceId).then((list: any[]) => setPeople(list.filter((m) => m.status === 'ACTIVE' || !m.status).map((m) => ({ id: m.userId || m.id, name: m.user?.displayName || m.displayName || 'Member', note: m.designation })))).catch(() => setPeople([]));
  }, [ask, workspaceId]);

  const run = async (name: string, fn: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(name);
    setError('');
    try {
      const r = (await fn()) as ApprovalDetails;
      if (r?.levels) setD(r);
      else await load();
      setAsk(null);
      setComment('');
      setFiles([]);
      key.current = newId('decision');
      onChanged?.();
    } catch (e) {
      setError((e as Error).message);
      setAsk(null);
      await load();
      onChanged?.();
    } finally {
      setBusy('');
    }
  };
  const decide = (decision: string, text?: string) =>
    run(decision, () => approvalsApi.decide(d!.id, { decision, comment: text || comment.trim() || undefined, stageId: d!.actions.stageId || undefined, submissionVersion: d!.submissionVersion, checklist: checks, attachments: files.length ? files : undefined, idempotencyKey: key.current }));
  const open = async (a: { id: string; originalFileName: string; mimeType?: string }) => {
    try {
      const url = await approvalsApi.attachment(a.id, a.originalFileName, true);
      setPreview({ url, name: a.originalFileName, type: a.mimeType || '' });
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  const level = d?.levels.find((l) => l.stageId && l.stageId === d.actions.stageId);
  const t = d?.task;
  const proofs = t?.proofSubmissions || [];
  const rowsOf = (label: string, value: React.ReactNode) => value ? <div className="grid grid-cols-[8.5rem_1fr] gap-3 py-1.5 text-sm"><dt className="text-muted-foreground">{label}</dt><dd className="min-w-0 break-words">{value}</dd></div> : null;
  const heading = (text: string) => <h3 className="text-sm font-medium">{text}</h3>;
  const file = (a: any) => (
    <li key={a.id} className="flex items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
      <span className="flex min-w-0 items-center gap-2"><Paperclip className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden /><span className="truncate">{a.originalFileName}</span>{a.status === 'REVIEW' && <span className="shrink-0 text-xs text-muted-foreground">from the review</span>}</span>
      <span className="flex shrink-0 gap-1">
        {/^(image|video|audio)\/|pdf$/.test(a.mimeType || '') && <button type="button" className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover hover:text-foreground" aria-label={`Preview ${a.originalFileName}`} onClick={() => open(a)}><Eye className="h-4 w-4" /></button>}
        <button type="button" className="rounded-lg p-1.5 text-muted-foreground hover:bg-surface-hover hover:text-foreground" aria-label={`Download ${a.originalFileName}`} onClick={() => approvalsApi.attachment(a.id, a.originalFileName).catch((e) => setError(e.message))}><Download className="h-4 w-4" /></button>
      </span>
    </li>
  );
  const textAsk: Record<string, [string, string, string, boolean]> = {
    REJECT: ['Reject', 'The employee sees your reason.', 'Reject', true],
    REQUEST_CHANGES: ['Request changes', 'Write what has to change. The work goes back to the employee.', 'Request changes', false],
    REQUEST_PROOF: ['Request more proof', 'Write which proof is missing.', 'Request proof', false],
    escalate: ['Escalate', 'Hands the request to the next authorized reviewer. It does not count as an approval.', 'Escalate', false],
    cancel: ['Cancel this request', 'The task needs a new submission afterwards.', 'Cancel request', true],
    withdraw: ['Withdraw the submission', 'This is neither a rejection nor a completion. You can submit again later.', 'Withdraw', false],
    resubmit: ['Submit again', 'Describe what you changed.', 'Submit again', false],
  };

  return (
    <>
      <Dialog open={Boolean(requestId)} onClose={onClose} variant="side" ariaLabel="Approval review" title={d ? d.task ? `${d.task.taskKey} ${d.task.title}` : d.title || 'Approval' : 'Approval'} className="sm:max-w-2xl">
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-5 py-4">
          {error && <Note bad text={error} onClose={() => setError('')} />}
          {!d && !error && <div className="space-y-3"><Skeleton className="h-6 w-1/2" /><Skeleton className="h-24 w-full" /><Skeleton className="h-40 w-full" /></div>}
          {d && (
            <>
              <section className="space-y-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Status value={d.displayStatus} />
                  <span className="text-sm text-muted-foreground">{CHECKPOINT_SHORT[d.checkpoint]}, attempt {d.submissionVersion}</span>
                  <Deadline at={d.dueAt} done={!['PENDING', 'IN_REVIEW'].includes(d.status)} />
                </div>
                <Progress levels={d.levels} />
                {d.status === 'CHANGES_REQUESTED' && <Note text={`${d.changeKind === 'PROOF' ? 'More proof is needed' : d.changeKind === 'INVALIDATED' ? 'The approvals were lost' : 'Changes are needed'}: ${d.revisionNotes || ''}`} />}
                {d.status === 'REJECTED' && d.rejectionReason && <Note bad text={`Rejected: ${d.rejectionReason}`} />}
                {d.blockedReason && <Note bad text={d.blockedReason} />}
                {d.cancelledReason && <Note text={d.cancelledReason} />}
                {d.actionExecutions.filter((a) => a.status === 'FAILED').map((a) => <Note key={a.id} bad text={`${ACTION_TEXT[a.type] || a.type} did not work: ${a.lastError}`} />)}
              </section>

              <section className="space-y-3">{heading('Levels')}<LevelList levels={d.levels} /></section>

              <section>
                {heading('Task')}
                <dl className="mt-1 divide-y divide-border">
                  {rowsOf('Submitted by', <People list={[d.requester]} />)}
                  {t && rowsOf('Created by', <People list={[t.creator]} />)}
                  {t?.assignments?.length > 0 && rowsOf('Assigned to', <People list={t.assignments.map((a: any) => a.user)} />)}
                  {rowsOf('Department', t?.department?.name)}
                  {rowsOf('Project', t?.project?.name)}
                  {t && rowsOf('Priority', t.priority?.toLowerCase())}
                  {t?.dueDate && rowsOf('Task due', new Date(t.dueDate).toLocaleString())}
                  {rowsOf('Approval due', d.dueAt && new Date(d.dueAt).toLocaleString())}
                  {rowsOf('Rule', `${d.rule.name}${d.rule.version ? `, version ${d.rule.version}` : ''}`)}
                  {rowsOf('Work completed', d.workCompletedAt && new Date(d.workCompletedAt).toLocaleString())}
                  {t?.customValues?.map((v: any) => <React.Fragment key={v.id}>{rowsOf(v.customField.name, v.value)}</React.Fragment>)}
                </dl>
                {t?.description && <p className="mt-3 whitespace-pre-wrap break-words text-sm">{t.description}</p>}
                {t && <Link href={`/tasks/${t.id}`} className="mt-3 inline-block text-sm text-primary hover:underline">Open the task</Link>}
              </section>

              {t?.checklists?.length > 0 && (
                <section className="space-y-2">
                  {heading('Checklist')}
                  <ul className="space-y-1 text-sm">{t.checklists.flatMap((c: any) => c.items).map((i: any) => <li key={i.id} className={cn('flex gap-2', !i.isCompleted && 'text-muted-foreground')}><span aria-hidden>{i.isCompleted ? '✓' : '○'}</span><span>{i.title}<span className="sr-only">{i.isCompleted ? ', done' : ', open'}</span></span></li>)}</ul>
                </section>
              )}

              <section className="space-y-3">
                {heading('Submitted work')}
                {d.submissions.map((s) => (
                  <div key={s.id} className="space-y-1.5 rounded-xl border border-border p-3 text-sm">
                    <p className="text-muted-foreground">Attempt {s.version}, {s.submittedBy.displayName}, {new Date(s.submittedAt).toLocaleString()}</p>
                    {s.notes && <p className="whitespace-pre-wrap break-words">{s.notes}</p>}
                    {s.changed.length > 0 && <p className="text-muted-foreground">Changed: {changedText(s.changed)}</p>}
                    {parse(s.evidenceUrls).map((u) => /^https?:\/\//i.test(u) && <a key={u} href={u} target="_blank" rel="noopener noreferrer" className="block break-all text-primary hover:underline">{u}</a>)}
                  </div>
                ))}
                {proofs.map((p: any) => (
                  <div key={p.id} className="space-y-2 rounded-xl border border-border p-3 text-sm">
                    <p className="text-muted-foreground">Completion proof {p.version}, {p.submittedBy?.displayName}</p>
                    {p.notes && <p className="whitespace-pre-wrap break-words">{p.notes}</p>}
                    {p.externalUrl && /^https?:\/\//i.test(p.externalUrl) && <a href={p.externalUrl} target="_blank" rel="noopener noreferrer" className="block break-all text-primary hover:underline">{p.externalUrl}</a>}
                    <ul className="space-y-1">{parse(p.attachmentsJson).filter((a) => a.attachmentId).map((a) => file({ ...a, id: a.attachmentId }))}</ul>
                    {t?.id && hasPermission('ai.use') && (d.actions.approve || hasPermission('task.approve')) && (
                      <ProofAiSummarySection workspaceId={workspaceId} taskId={t.id} proofId={p.id} />
                    )}
                  </div>
                ))}
                {t?.attachments?.length > 0 && <ul className="space-y-1">{t.attachments.map(file)}</ul>}
                {t?.timeEntries?.length > 0 && <p className="text-sm text-muted-foreground">Time logged: {Math.round(t.timeEntries.reduce((n: number, e: any) => n + (e.durationSeconds || 0), 0) / 60)} minutes in {t.timeEntries.length} {t.timeEntries.length === 1 ? 'entry' : 'entries'}</p>}
              </section>

              {d.decisions.length > 0 && (
                <section className="space-y-2">
                  {heading('Decisions')}
                  <ul className="space-y-2 text-sm">{d.decisions.map((x) => <li key={x.id} className="rounded-xl border border-border p-3"><p><span className="font-medium">{x.approver.displayName}</span>{x.isOverride ? ' (override)' : ''} <Status value={{ APPROVE: 'APPROVED', REJECT: 'REJECTED' }[x.decision] || 'CHANGES_REQUESTED'} /> <span className="text-muted-foreground">attempt {x.submissionVersion}, {new Date(x.decidedAt).toLocaleString()}</span></p>{x.comment && <p className="mt-1 whitespace-pre-wrap break-words">{x.comment}</p>}<ul className="mt-1 space-y-1">{(x.attachments || []).map(file)}</ul></li>)}</ul>
                </section>
              )}

              <section className="space-y-2">
                {heading('Comments')}
                {d.comments.map((c) => <div key={c.id} className="text-sm"><p><span className="font-medium">{c.author.displayName}</span> <time className="text-xs text-muted-foreground">{new Date(c.createdAt).toLocaleString()}</time></p><p className="whitespace-pre-wrap break-words">{c.content}</p></div>)}
                {!d.comments.length && <p className="text-sm text-muted-foreground">No comments yet.</p>}
              </section>

              <section className="space-y-3">{heading('Timeline')}<Timeline items={d.timeline} /></section>
            </>
          )}
        </div>

        {d && (
          <div className="shrink-0 space-y-3 border-t border-border px-5 py-4">
            {level && level.reviewChecklist.length > 0 && <div>{level.reviewChecklist.map((c) => <Toggle key={c.id} label={c.label} hint={c.required === false ? 'Optional' : undefined} checked={checks.includes(c.id)} onChange={(v) => setChecks(v ? [...checks, c.id] : checks.filter((x) => x !== c.id))} />)}</div>}
            <textarea rows={2} aria-label="Review comment" className={area} placeholder={level?.requireComment ? 'Comment (required to approve)' : 'Comment'} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={4000} />
            <DictateButton workspaceId={workspaceId} label="Dictate comment" onText={(t) => setComment((c) => (c.trim() ? `${c.trim()} ${t}` : t).slice(0, 4000))} />
            {files.length > 0 && <p className="text-xs text-muted-foreground">Attached: {files.map((f) => f.originalFileName).join(', ')}</p>}
            <div className="flex flex-wrap items-center gap-2">
              {d.actions.approve && <Button loading={busy === 'APPROVE'} disabled={Boolean(busy) || (level?.requireComment && !comment.trim())} onClick={() => decide('APPROVE')}>Approve</Button>}
              {d.actions.requestChanges && <Button variant="outline" disabled={Boolean(busy)} onClick={() => (comment.trim() ? decide('REQUEST_CHANGES') : setAsk('REQUEST_CHANGES'))}>Request changes</Button>}
              {d.actions.reject && <Button variant="destructive" disabled={Boolean(busy)} onClick={() => (comment.trim() ? decide('REJECT') : setAsk('REJECT'))}>Reject</Button>}
              {d.actions.resubmit && <Button disabled={Boolean(busy)} onClick={() => setAsk('resubmit')}>Submit again</Button>}
              <Button variant="ghost" disabled={Boolean(busy) || !comment.trim()} onClick={() => run('comment', () => approvalsApi.comment(d.id, { content: comment.trim(), attachments: files.length ? files : undefined }))}>Add comment</Button>
              {d.task && (
                <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg px-3 text-[13px] text-muted-foreground hover:bg-surface-hover hover:text-foreground">
                  <Paperclip className="h-4 w-4" aria-hidden /> Attach
                  <input type="file" className="sr-only" onChange={async (e) => { const f = e.target.files?.[0]; e.target.value = ''; if (!f) return; setBusy('upload'); try { const up = await approvalsApi.upload(d.id, f); setFiles((x) => [...x, up]); } catch (x) { setError((x as Error).message); } finally { setBusy(''); } }} />
                </label>
              )}
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
              {([['requestProof', 'REQUEST_PROOF', 'Request proof'], ['delegate', 'delegate', 'Delegate'], ['reassign', 'reassign', 'Reassign'], ['escalate', 'escalate', 'Escalate'], ['override', 'override', 'Override'], ['withdraw', 'withdraw', 'Withdraw'], ['cancel', 'cancel', 'Cancel request']] as const).filter(([k]) => d.actions[k]).map(([k, a, label]) => <button key={k} type="button" className="py-1 text-muted-foreground hover:text-foreground hover:underline" onClick={() => setAsk(a as Ask)}>{label}</button>)}
              {d.actions.retryBlocked && <button type="button" className="inline-flex items-center gap-1 py-1 text-muted-foreground hover:text-foreground" onClick={() => run('retry', () => approvalsApi.retryBlocked(d.id))}><RefreshCw className="h-3 w-3" aria-hidden /> Look for approvers again</button>}
              {d.actions.retryActions && <button type="button" className="inline-flex items-center gap-1 py-1 text-muted-foreground hover:text-foreground" onClick={() => run('actions', () => approvalsApi.retryActions(d.id))}><RefreshCw className="h-3 w-3" aria-hidden /> Run the actions again</button>}
            </div>
          </div>
        )}
      </Dialog>

      {d && ask && textAsk[ask] && (
        <Confirm open title={textAsk[ask][0]} text={textAsk[ask][1]} action={textAsk[ask][2]} danger={textAsk[ask][3]} reason={['withdraw', 'resubmit'].includes(ask) ? 'optional' : 'required'} busy={Boolean(busy)} onClose={() => setAsk(null)}
          onConfirm={(text) => ask === 'escalate' ? run(ask, () => approvalsApi.escalate(d.id, { reason: text })) : ask === 'cancel' ? run(ask, () => approvalsApi.cancel(d.id, text)) : ask === 'withdraw' ? run(ask, () => approvalsApi.withdraw(d.id, text || undefined)) : ask === 'resubmit' ? run(ask, () => approvalsApi.resubmit(d.id, { notes: text || undefined })) : decide(ask, text)} />
      )}
      {d && (ask === 'delegate' || ask === 'reassign') && (
        <Confirm open title={ask === 'delegate' ? 'Delegate this approval' : 'Reassign this approval'} action={ask === 'delegate' ? 'Delegate' : 'Reassign'} reason="required" busy={Boolean(busy)} onClose={() => setAsk(null)}
          onConfirm={(reason) => target[0] && run(ask, () => ask === 'delegate' ? approvalsApi.delegate(d.id, { stageId: d.actions.stageId || undefined, toUserId: target[0], reason }) : approvalsApi.reassign(d.id, { fromUserId: from[0], toUserId: target[0], reason }))}>
          {ask === 'reassign' && <Label text="From" hint="Leave empty for a blocked level"><Picker label="From" multiple={false} options={d.levels.flatMap((l) => l.approvers.filter((a) => a.status === 'PENDING').map((a) => ({ id: a.userId, name: a.user.displayName || 'Member', note: l.name })))} value={from} onChange={setFrom} /></Label>}
          <Label text="To"><Picker label="To" multiple={false} options={people.filter((p) => p.id !== user?.id)} value={target} onChange={setTarget} /></Label>
        </Confirm>
      )}
      {d && ask === 'override' && (
        <Confirm open title="Override the reviewers" text="This decides the current level instead of its reviewers. The reason stays in the audit trail for good." action="Approve instead" reason="required" busy={Boolean(busy)} onClose={() => setAsk(null)} onConfirm={(reason) => run('override', () => approvalsApi.override(d.id, { decision: 'APPROVE', reason }))} />
      )}
      <Dialog open={Boolean(preview)} onClose={() => setPreview(null)} title={preview?.name} className="max-w-4xl">
        <div className="p-4">
          {preview && (preview.type.startsWith('image/') ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={preview.url} alt={preview.name} className="mx-auto max-h-[70vh]" />
          ) : preview.type.startsWith('video/') ? <video src={preview.url} controls className="mx-auto max-h-[70vh] w-full" /> : preview.type.startsWith('audio/') ? <audio src={preview.url} controls className="w-full" /> : <iframe src={preview.url} title={preview.name} className="h-[70vh] w-full rounded-lg border border-border" />)}
        </div>
      </Dialog>
      <span className="sr-only" aria-live="polite">{d ? STATUS_TEXT[d.displayStatus] : ''}</span>
    </>
  );
}
