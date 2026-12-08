'use client';

import React, { useCallback, useEffect, useId, useState } from 'react';
import { CheckCircle2, Circle, Compass, Loader2, MapPin, Navigation, ShieldAlert, Smartphone } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { FieldClientVisitItem, hrApi } from '@/lib/api/hr.api';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import {
  LocationPhase,
  LocationRecord,
  LocationState,
  PHASE_LABELS,
  STATUS_LABELS,
  captureBrowserLocation,
  directionsUrl,
  readingBody,
  taskLocationApi,
} from '@/lib/tasks/task-location';

interface Props {
  taskId: string;
  /** Called after anything changes so the task view can refresh. */
  onChanged?: () => void;
}

const FAILED_STATUSES = ['PERMISSION_DENIED', 'FAILED', 'LOW_ACCURACY', 'OUTSIDE_RADIUS', 'UNCERTAIN', 'STALE', 'CLOCK_INVALID', 'RISK_FLAGGED', 'EXCEPTION_REJECTED'];

function errText(e: any, fallback: string): string {
  return e?.detail || e?.message || fallback;
}

/**
 * Location-aware task execution on the web. The browser takes one reading only
 * when the person presses a button; the server decides. Readings are labelled
 * as browser readings. When the task requires the mobile app, the person is
 * told to use their phone instead.
 */
export function TaskLocationPanel({ taskId, onChanged }: Props) {
  const id = useId();
  const { activeWorkspaceId } = useWorkspace();
  const [state, setState] = useState<LocationState | null>(null);
  const [history, setHistory] = useState<LocationRecord[]>([]);
  const [fieldVisits, setFieldVisits] = useState<FieldClientVisitItem[]>([]);
  const [visitOutcomeNote, setVisitOutcomeNote] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{
    tone: 'ok' | 'warn' | 'error';
    text: string;
    retry?: { phase: LocationPhase; checkpointId?: string };
  } | null>(null);
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');

  const load = useCallback(async () => {
    try {
      const [s, h] = await Promise.all([taskLocationApi.state(taskId), taskLocationApi.history(taskId)]);
      setState(s);
      setHistory(h);
      if (activeWorkspaceId) {
        hrApi.listFieldVisits(activeWorkspaceId, { taskId }).then(setFieldVisits).catch(() => setFieldVisits([]));
      }
    } catch (e) {
      setMessage({ tone: 'error', text: errText(e, 'Location details could not be loaded.') });
    } finally {
      setLoading(false);
    }
  }, [taskId]);

  useEffect(() => {
    setLoading(true);
    void load();
  }, [load]);

  const after = async () => {
    await load();
    onChanged?.();
  };

  const submit = async (phase: LocationPhase, checkpointId?: string) => {
    if (busy) return;
    setBusy(checkpointId ? `CP:${checkpointId}` : phase);
    setMessage({ tone: 'warn', text: 'Getting your location…' });
    try {
      const capture = await captureBrowserLocation();
      if (capture.kind === 'unsupported') {
        // Nothing to send: there is no reading, and none is invented.
        setMessage({ tone: 'error', text: `${capture.reason} Use the mobile app to verify this step.` });
        return;
      }
      const r = await taskLocationApi.submit(taskId, phase, readingBody(capture), checkpointId);
      const ok = r.status === 'VERIFIED';
      setMessage({
        tone: ok ? 'ok' : 'warn',
        text: r.message || STATUS_LABELS[r.status]?.label || r.status,
        ...(ok ? {} : { retry: { phase, checkpointId } }),
      });
      await after();
    } catch (e: any) {
      setMessage({ tone: 'error', text: errText(e, 'The location could not be checked.'), retry: { phase, checkpointId } });
    } finally {
      setBusy(null);
    }
  };

  const askException = async (phase: LocationPhase, checkpointId?: string) => {
    if (!reason.trim()) {
      setMessage({ tone: 'error', text: 'Explain why the location cannot be verified.' });
      return;
    }
    setBusy('EXCEPTION');
    try {
      await taskLocationApi.requestException(taskId, { reason: reason.trim(), phase, checkpointId });
      setReason('');
      setMessage({ tone: 'ok', text: 'Exception requested. A reviewer will decide.' });
      await after();
    } catch (e) {
      setMessage({ tone: 'error', text: errText(e, 'The exception request was not saved.') });
    } finally {
      setBusy(null);
    }
  };

  const decide = async (decision: 'APPROVE' | 'REJECT', verificationId: string) => {
    setBusy(decision);
    try {
      await taskLocationApi.reviewException(taskId, { decision, verificationId, ...(note.trim() ? { note: note.trim() } : {}) });
      setNote('');
      await after();
    } catch (e) {
      setMessage({ tone: 'error', text: errText(e, 'The decision was not saved.') });
    } finally {
      setBusy(null);
    }
  };

  if (loading) {
    return (
      <div className="flex items-center gap-2 p-3 text-xs text-muted-foreground">
        <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> Loading location…
      </div>
    );
  }
  if (!state || state.policy.mode === 'NONE') {
    return message ? <p className="p-3 text-xs text-destructive">{message.text}</p> : null;
  }

  const { policy, progress, me } = state;
  const site = policy.site;
  const enforced = policy.mode !== 'INFORMATIONAL';
  const mobileOnly = policy.requireMobileDevice;
  const needsStart = policy.mode === 'START' || policy.mode === 'START_AND_COMPLETION';
  const needsEnd = policy.mode === 'COMPLETION' || policy.mode === 'START_AND_COMPLETION';
  const pending = history.filter((r) => r.status === 'EXCEPTION_REQUESTED' || r.status === 'PENDING_REVIEW');
  const myLatest = history.find((r) => r.userId === me.userId);
  const myLatestFailed = myLatest && FAILED_STATUSES.includes(myLatest.status) ? myLatest : null;
  const canAct = me.canVerify && !mobileOnly;

  const step = (done: boolean, label: string, action?: React.ReactNode) => (
    <li className="flex items-center justify-between gap-2 py-1">
      <span className="flex items-center gap-2 text-xs">
        {done ? <CheckCircle2 className="h-4 w-4 text-emerald-600" aria-label="Done" /> : <Circle className="h-4 w-4 text-muted-foreground" aria-label="Not done" />}
        {label}
      </span>
      {action}
    </li>
  );

  return (
    <div className="space-y-3 rounded-xl border border-border bg-card p-4" aria-labelledby={`${id}-title`}>
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 id={`${id}-title`} className="flex items-center gap-1.5 text-xs font-bold text-foreground">
            <MapPin className="h-3.5 w-3.5 text-primary" aria-hidden /> {site?.name || 'Task location'}
          </h3>
          {site?.address && <p className="text-[11px] text-muted-foreground">{site.address}</p>}
          {site && (
            <p className="text-[11px] text-muted-foreground">
              {site.latitude?.toFixed(5)}, {site.longitude?.toFixed(5)}
              {enforced ? ` · within ${site.radiusMeters} m` : ''}
            </p>
          )}
        </div>
        {site && site.latitude != null && site.longitude != null && (
          <a href={directionsUrl(site.latitude, site.longitude)} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-[11px] font-medium hover:bg-muted">
            <Navigation className="h-3 w-3" aria-hidden /> Directions
          </a>
        )}
      </div>
      {policy.instructions && <p className="text-xs text-foreground">{policy.instructions}</p>}

      {enforced && (
        <>
          <ul className="divide-y divide-border">
            {needsStart &&
              step(
                me.checkedIn,
                me.checkedIn ? 'Checked in' : 'Check in on site to start',
                !me.checkedIn && canAct ? (
                  <Button size="sm" disabled={!!busy || me.pendingException} isLoading={busy === 'CHECK_IN'} onClick={() => void submit('CHECK_IN')}>
                    Check in
                  </Button>
                ) : undefined,
              )}
            {policy.checkpoints.map((c) =>
              step(
                progress.checkpointsDone.includes(c.id!),
                `${c.name || c.id}${c.required === false ? ' (optional)' : ''}`,
                !progress.checkpointsDone.includes(c.id!) && canAct && (!needsStart || me.checkedIn) ? (
                  <Button size="sm" variant="outline" disabled={!!busy} isLoading={busy === `CP:${c.id}`} onClick={() => void submit('CHECKPOINT', c.id)}>
                    Verify
                  </Button>
                ) : undefined,
              ),
            )}
            {needsEnd &&
              step(
                progress.checkedOut,
                progress.checkedOut ? 'Checked out' : 'Check out on site to complete',
                !progress.checkedOut && canAct && (!needsStart || me.checkedIn) ? (
                  <Button size="sm" disabled={!!busy || me.pendingException} isLoading={busy === 'CHECK_OUT'} onClick={() => void submit('CHECK_OUT')}>
                    Check out
                  </Button>
                ) : undefined,
              )}
          </ul>

          {mobileOnly && me.canVerify && (
            <p className="flex items-start gap-2 rounded-lg bg-amber-500/10 p-2.5 text-xs text-foreground">
              <Smartphone className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
              This task must be verified with the mobile app. Open the task on your phone to check in and out.
            </p>
          )}
          {!me.canVerify && <p className="text-[11px] text-muted-foreground">Only people assigned to this task record its location.</p>}
          {canAct && (
            <p className="text-[11px] text-muted-foreground">
              Your browser asks for your location once per button press and sends that reading to the server, which decides. Browser readings are marked as such and can be less accurate than phone GPS.
            </p>
          )}
        </>
      )}

      {message && (
        <p role="status" aria-live="polite" className={`text-xs ${message.tone === 'ok' ? 'text-emerald-700 dark:text-emerald-400' : message.tone === 'warn' ? 'text-amber-700 dark:text-amber-400' : 'text-destructive'}`}>
          {message.text}
          {message.retry && !busy && (
            <button
              type="button"
              className="ml-2 font-medium text-foreground underline"
              onClick={() => void submit(message.retry!.phase, message.retry!.checkpointId)}
            >
              Try again
            </button>
          )}
        </p>
      )}

      {enforced && me.canVerify && !me.pendingException && myLatestFailed && (
        <div className="space-y-2">
          <label htmlFor={`${id}-reason`} className="block text-xs font-medium">
            Can&apos;t verify? Ask for an exception
          </label>
          <textarea id={`${id}-reason`} value={reason} onChange={(e) => setReason(e.target.value)} maxLength={1500} rows={2} className="w-full rounded-lg border border-border bg-input p-2 text-xs" placeholder="For example: no GPS signal in the basement" />
          <Button size="sm" variant="outline" disabled={!!busy} isLoading={busy === 'EXCEPTION'} onClick={() => void askException(myLatestFailed.phase, myLatestFailed.checkpointId || undefined)}>
            Request exception for {PHASE_LABELS[myLatestFailed.phase].toLowerCase()}
          </Button>
        </div>
      )}

      {me.canReview && pending.length > 0 && (
        <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/5 p-3">
          <p className="flex items-center gap-1.5 text-xs font-semibold">
            <ShieldAlert className="h-3.5 w-3.5" aria-hidden /> Waiting for a decision
          </p>
          {pending.map((r) => (
            <div key={r.id} className="space-y-1.5 text-xs">
              <p>
                {r.user?.displayName || 'Assignee'} · {PHASE_LABELS[r.phase]} · {STATUS_LABELS[r.status]?.label}
                {r.exceptionReason ? ` — “${r.exceptionReason}”` : ''}
              </p>
              <input aria-label="Decision note" value={note} onChange={(e) => setNote(e.target.value)} maxLength={1500} placeholder="Note (optional)" className="h-8 w-full rounded-lg border border-border bg-input px-2 text-xs" />
              <div className="flex gap-2">
                <Button size="sm" disabled={!!busy} isLoading={busy === 'APPROVE'} onClick={() => void decide('APPROVE', r.id)}>
                  Approve
                </Button>
                <Button size="sm" variant="destructive" disabled={!!busy} isLoading={busy === 'REJECT'} onClick={() => void decide('REJECT', r.id)}>
                  Reject
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}

      {history.length > 0 && (
        <details className="text-xs">
          <summary className="cursor-pointer font-medium text-muted-foreground">History ({history.length})</summary>
          <ul className="mt-2 space-y-1.5">
            {history.slice(0, 30).map((r) => {
              const s = STATUS_LABELS[r.status] || { label: r.status, tone: 'secondary' as const };
              return (
                <li key={r.id} className="flex flex-wrap items-center gap-1.5">
                  <Badge variant={s.tone}>{s.label}</Badge>
                  <span className="text-muted-foreground">
                    {PHASE_LABELS[r.phase] || r.phase} · {r.user?.displayName || 'Assignee'} · {new Date(r.createdAt).toLocaleString()}
                    {r.deviceSource ? ` · ${r.deviceSource === 'MOBILE' ? 'mobile app' : 'browser'}` : ''}
                    {r.distanceMeters != null ? ` · ${Math.round(r.distanceMeters)} m away` : ''}
                    {r.accuracyMeters != null ? ` · ±${Math.round(r.accuracyMeters)} m` : ''}
                    {r.riskFlags?.length ? ` · flags: ${r.riskFlags.join(', ').toLowerCase()}` : ''}
                  </span>
                </li>
              );
            })}
          </ul>
          {history.some((r) => r.coordinatesRestricted) && <p className="mt-2 text-[11px] text-muted-foreground">Distances and accuracy of other people&apos;s readings are visible only to reviewers.</p>}
        </details>
      )}

      {activeWorkspaceId && fieldVisits.length > 0 && (
        <div className="space-y-2 border-t border-border pt-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Compass className="h-3.5 w-3.5 text-primary" aria-hidden /> Linked field client visits ({fieldVisits.length})
            </h4>
            <span className="text-[11px] text-muted-foreground">Does not auto-complete task</span>
          </div>
          <ul className="space-y-2">
            {fieldVisits.map((v) => (
              <li key={v.id} className="rounded-lg border border-border bg-muted/20 p-2.5 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-foreground">{v.title}</span>
                  <Badge variant="outline">{v.status.replace(/_/g, ' ')}</Badge>
                </div>
                <p className="text-[11px] text-muted-foreground">
                  {v.location?.name ? `${v.location.name} · ` : ''}
                  {new Date(v.plannedArrivalAt).toLocaleString()}
                  {v.outcome ? ` · Outcome: ${v.outcome}` : ''}
                </p>
                {v.status === 'SCHEDULED' || v.status === 'IN_TRANSIT' ? (
                  <div className="flex flex-wrap gap-1.5">
                    {v.status === 'SCHEDULED' && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!!busy}
                        onClick={async () => {
                          setBusy(`VT:${v.id}`);
                          try {
                            await hrApi.startFieldVisitTravel(activeWorkspaceId, v.id, {});
                            setMessage({ tone: 'ok', text: 'Marked in transit for client visit.' });
                            await after();
                          } catch (e) {
                            setMessage({ tone: 'error', text: errText(e, 'Check in to attendance first before starting visit travel.') });
                          } finally {
                            setBusy(null);
                          }
                        }}
                      >
                        Start travel
                      </Button>
                    )}
                    <Button
                      size="sm"
                      disabled={!!busy}
                      onClick={async () => {
                        setBusy(`VCI:${v.id}`);
                        try {
                          const reading = await captureBrowserLocation().catch(() => null);
                          await hrApi.checkInFieldVisit(
                            activeWorkspaceId,
                            v.id,
                            reading?.kind === 'reading'
                              ? {
                                  latitude: reading.latitude,
                                  longitude: reading.longitude,
                                  accuracyMeters: reading.accuracyMeters,
                                }
                              : {},
                          );
                          setMessage({ tone: 'ok', text: 'Checked in at client visit.' });
                          await after();
                        } catch (e) {
                          setMessage({ tone: 'error', text: errText(e, 'Could not check into visit.') });
                        } finally {
                          setBusy(null);
                        }
                      }}
                    >
                      Arrive &amp; Check in
                    </Button>
                  </div>
                ) : v.status === 'CHECKED_IN' ? (
                  <div className="space-y-1.5">
                    <input
                      value={visitOutcomeNote}
                      onChange={(e) => setVisitOutcomeNote(e.target.value)}
                      placeholder="Visit outcome / handover notes"
                      className="h-7 w-full rounded border border-border bg-input px-2 text-xs"
                    />
                    <Button
                      size="sm"
                      disabled={!!busy}
                      onClick={async () => {
                        setBusy(`VCO:${v.id}`);
                        try {
                          await hrApi.completeFieldVisit(activeWorkspaceId, v.id, {
                            outcome: visitOutcomeNote.trim() || 'COMPLETED',
                            notes: visitOutcomeNote.trim() || undefined,
                          });
                          setVisitOutcomeNote('');
                          setMessage({ tone: 'ok', text: 'Visit completed and logged on task timeline.' });
                          await after();
                        } catch (e) {
                          setMessage({ tone: 'error', text: errText(e, 'Could not complete visit.') });
                        } finally {
                          setBusy(null);
                        }
                      }}
                    >
                      Complete visit
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
