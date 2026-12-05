'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, Smartphone } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { HistoryView, RangeKey, RangePicker, rangeFor } from '@/components/location-intel/HistoryView';
import { inputCls, StatusDot, useLocationModule } from '@/components/location-intel/LocationShell';
import { deviceText } from '@/components/location-intel/labels';
import { DAY_SHORT, formatAge, formatDuration, GapReport, HistoryResponse, locationApi, MeResponse, REASON_LABEL, SCHEDULE_LABEL, STATUS_LABEL } from '@/lib/location-intel/api';

const GAP_REASONS: Array<[string, string]> = [
  ['GPS_UNAVAILABLE', 'GPS was unavailable'],
  ['NO_SIGNAL', 'No network signal'],
  ['DEVICE_OFF', 'Phone was off or out of battery'],
  ['PERMISSION_REVOKED', 'Location permission was off'],
  ['OTHER', 'Something else'],
];

/**
 * What the employee sees about their own tracking: whether they are recorded right now and why, the policy
 * and schedule that apply, the disclosure they agreed to, and everything recorded about them.
 */
export function MyTrackingView() {
  const { workspaceId, config, map } = useLocationModule();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [range, setRange] = useState<RangeKey>('today');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [history, setHistory] = useState<HistoryResponse | null>(null);
  const [gaps, setGaps] = useState<GapReport[]>([]);
  const [pauseReason, setPauseReason] = useState('');
  const [gap, setGap] = useState({ fromAt: '', toAt: '', reason: 'GPS_UNAVAILABLE', note: '' });

  const loadMe = useCallback(async () => {
    try {
      const [m, g] = await Promise.all([locationApi.me(workspaceId), locationApi.myGaps(workspaceId).catch(() => [] as GapReport[])]);
      setMe(m);
      setGaps(g);
      setError(null);
    } catch (e: any) {
      setError(e?.detail || e?.message || 'Your tracking status could not be loaded.');
    }
  }, [workspaceId]);

  const loadHistory = useCallback(async () => {
    if (range === 'custom' && (!custom.from || !custom.to)) return;
    try {
      const r = rangeFor(range, custom);
      setHistory(await locationApi.myHistory(workspaceId, r.from, r.to));
    } catch (e: any) {
      setError(e?.detail || e?.message || 'Your history could not be loaded.');
    }
  }, [workspaceId, range, custom]);

  useEffect(() => {
    void loadMe();
  }, [loadMe]);
  useEffect(() => {
    void loadHistory();
  }, [loadHistory]);

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await fn();
      await loadMe();
    } catch (e: any) {
      setError(e?.detail || e?.message || 'That did not work.');
    } finally {
      setBusy(false);
    }
  };

  if (!me) {
    return <div className="p-6 text-[13px] text-muted-foreground flex items-center gap-2">{error ?? <><Loader2 className="h-4 w-4 animate-spin" strokeWidth={1.5} /> Loading your tracking status</>}</div>;
  }

  const t = me.tracking;
  // Allowed by the server, and readings actually arriving (not stale, no device problem)
  const recording = t.authorisedNow && ['MOVING', 'STATIONARY'].includes(me.liveStatus) && !me.stale;
  const blockedOnDevice = t.authorisedNow && !recording;
  const sched = t.policy?.schedule?.windows ?? [];

  return (
    <div className="p-6 space-y-8 max-w-[1400px]">
      {error && <p className="text-[13px] text-destructive">{error}</p>}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <section className="rounded-xl border border-border bg-surface p-5 lg:col-span-1">
          <p className="text-xs text-muted-foreground">Right now</p>
          <p className="mt-2 flex items-center gap-2 text-[18px] font-medium text-foreground">
            <StatusDot status={recording ? me.liveStatus : blockedOnDevice ? 'OFFLINE' : 'UNAVAILABLE'} stale={me.stale} />
            {recording ? 'Your location is being recorded' : blockedOnDevice ? 'Allowed now, but nothing is arriving' : 'Not recording'}
          </p>
          <p className="mt-1 text-[13px] text-muted-foreground">{recording ? STATUS_LABEL[me.liveStatus] : blockedOnDevice ? `${STATUS_LABEL[me.liveStatus]} · open the mobile app and check its location permission` : REASON_LABEL[t.reason ?? ''] ?? 'Not recording'}</p>
          <dl className="mt-4 grid grid-cols-[120px_1fr] gap-y-2 text-[13px]">
            <dt className="text-muted-foreground">Last reading</dt>
            <dd className="text-foreground tabular-nums">{me.lastReading ? `${formatAge(me.lastReading.recordedAt)} · ±${Math.round(me.lastReading.accuracyMeters ?? 0)} m` : 'None'}</dd>
            <dt className="text-muted-foreground">Readings, 24 h</dt>
            <dd className="text-foreground tabular-nums">{me.readingsLast24h}</dd>
            <dt className="text-muted-foreground">Phone</dt>
            <dd className="text-foreground">{me.deviceStatus ? deviceText(me.deviceStatus) : 'Has not connected yet'}</dd>
            <dt className="text-muted-foreground">Kept for</dt>
            <dd className="text-foreground">{me.settings.retentionDays} days, then deleted</dd>
            <dt className="text-muted-foreground">Who can see it</dt>
            <dd className="text-foreground">{me.settings.managerVisibility === 'ADMINS_ONLY' ? 'Workspace administrators' : 'Your managers and administrators within their scope'}</dd>
          </dl>
          <p className="mt-4 flex gap-2 text-xs text-muted-foreground leading-5">
            <Smartphone className="h-4 w-4 shrink-0" strokeWidth={1.5} />
            Readings come from the mobile app. This web page never records your location.
          </p>
          {t.consent.current && t.policy && (
            <div className="mt-4 pt-4 border-t border-border">
              {t.paused ? (
                <Button disabled={busy} onClick={() => act(() => locationApi.resume(workspaceId))}>Resume tracking</Button>
              ) : me.settings.allowEmployeePause ? (
                <div className="flex gap-2">
                  <input value={pauseReason} onChange={(e) => setPauseReason(e.target.value)} placeholder="Reason (optional)" aria-label="Pause reason" className={cn(inputCls, 'flex-1 min-w-0')} />
                  <Button variant="outline" disabled={busy} onClick={() => act(() => locationApi.pause(workspaceId, pauseReason.trim() || undefined))}>Pause</Button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">Pausing during the schedule is not allowed in this workspace.</p>
              )}
              {t.paused && me.pausedReason && <p className="mt-2 text-xs text-muted-foreground">Paused: {me.pausedReason}. Your manager sees that tracking is paused.</p>}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-border bg-surface p-5">
          <p className="text-xs text-muted-foreground">Your policy</p>
          {t.policy ? (
            <>
              <p className="mt-2 text-[15px] font-medium text-foreground">{t.policy.name}</p>
              <p className="text-[13px] text-muted-foreground">{SCHEDULE_LABEL[t.policy.scheduleType]} · {t.policy.matchedBy === 'MEMBER' ? 'assigned to you' : t.policy.matchedBy === 'DEPARTMENT' ? 'through your department' : 'through your role'}</p>
              {t.policy.description && <p className="mt-2 text-[13px] text-foreground leading-5">{t.policy.description}</p>}
              {sched.length > 0 && (
                <ul className="mt-3 text-[13px] text-foreground tabular-nums space-y-1">
                  {groupWindows(sched).map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                  <li className="text-xs text-muted-foreground">Time zone {t.policy.schedule?.timezone || t.timezone}</li>
                </ul>
              )}
              {t.policy.scheduleType === 'ATTENDANCE' && <p className="mt-3 text-[13px] text-foreground">Recorded only between your attendance check-in and check-out.</p>}
              {t.policy.scheduleType === 'TASK' && <p className="mt-3 text-[13px] text-foreground">Recorded only between checking in and out of a location task.</p>}
              <p className="mt-3 text-xs text-muted-foreground">A reading every {formatDuration(t.policy.movingIntervalSeconds)} while moving, every {formatDuration(t.policy.stationaryIntervalSeconds)} while still. Nothing is recorded outside the schedule.</p>
            </>
          ) : (
            <p className="mt-2 text-[13px] text-muted-foreground">No tracking policy applies to you. Your location is not recorded.</p>
          )}
        </section>

        <section className="rounded-xl border border-border bg-surface p-5">
          <p className="text-xs text-muted-foreground">Disclosure · version {t.disclosure.version}</p>
          <p className="mt-2 text-[13px] text-foreground leading-5 whitespace-pre-line">{t.disclosure.text}</p>
          <div className="mt-4 pt-4 border-t border-border flex flex-wrap items-center gap-3">
            {t.consent.current ? (
              <>
                <span className="text-xs text-muted-foreground">You agreed {t.consent.decidedAt ? new Date(t.consent.decidedAt).toLocaleDateString() : ''}</span>
                <Button variant="outline" disabled={busy} onClick={() => act(() => locationApi.consent(workspaceId, false, t.disclosure.version))}>Withdraw agreement</Button>
              </>
            ) : (
              <>
                <Button disabled={busy || !config.module.active || !t.policy} onClick={() => act(() => locationApi.consent(workspaceId, true, t.disclosure.version))}>I agree</Button>
                <span className="text-xs text-muted-foreground">{t.consent.status === 'GRANTED' ? 'The disclosure changed since you agreed' : t.consent.status === 'WITHDRAWN' ? 'You withdrew your agreement' : 'Nothing is recorded until you agree'}</span>
              </>
            )}
          </div>
        </section>
      </div>

      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-[15px] font-medium text-foreground">What was recorded</h2>
          <RangePicker value={range} onChange={setRange} custom={custom} onCustom={setCustom} />
        </div>
        {history ? <HistoryView data={history} map={map} workspaceId={workspaceId} /> : <p className="text-[13px] text-muted-foreground">Loading</p>}
      </section>

      {config.module.active && (
        <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <div className="rounded-xl border border-border bg-surface p-5">
            <h2 className="text-[15px] font-medium text-foreground">Explain missing data</h2>
            <p className="mt-1 text-xs text-muted-foreground leading-5">If your phone could not record during your schedule, tell your manager why. Missing time is never filled in with guessed locations.</p>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <label className="text-xs text-muted-foreground space-y-1">From<input type="datetime-local" value={gap.fromAt} onChange={(e) => setGap({ ...gap, fromAt: e.target.value })} className={cn(inputCls, 'w-full')} /></label>
              <label className="text-xs text-muted-foreground space-y-1">To<input type="datetime-local" value={gap.toAt} onChange={(e) => setGap({ ...gap, toAt: e.target.value })} className={cn(inputCls, 'w-full')} /></label>
              <label className="text-xs text-muted-foreground space-y-1 col-span-2">Reason
                <select value={gap.reason} onChange={(e) => setGap({ ...gap, reason: e.target.value })} className={cn(inputCls, 'w-full')}>
                  {GAP_REASONS.map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
              </label>
              <label className="text-xs text-muted-foreground space-y-1 col-span-2">Note<input value={gap.note} onChange={(e) => setGap({ ...gap, note: e.target.value })} className={cn(inputCls, 'w-full')} /></label>
            </div>
            <Button
              className="mt-4"
              disabled={busy || !gap.fromAt || !gap.toAt}
              onClick={() =>
                act(async () => {
                  await locationApi.reportGap(workspaceId, { fromAt: new Date(gap.fromAt).toISOString(), toAt: new Date(gap.toAt).toISOString(), reason: gap.reason, note: gap.note.trim() || undefined });
                  setGap({ fromAt: '', toAt: '', reason: 'GPS_UNAVAILABLE', note: '' });
                })
              }
            >
              Send explanation
            </Button>
          </div>
          <div className="rounded-xl border border-border bg-surface p-5">
            <h2 className="text-[15px] font-medium text-foreground">Your explanations</h2>
            {gaps.length === 0 ? (
              <p className="mt-2 text-[13px] text-muted-foreground">None sent.</p>
            ) : (
              <ul className="mt-2 divide-y divide-border">
                {gaps.map((g) => (
                  <li key={g.id} className="py-3 text-[13px]">
                    <div className="flex justify-between gap-2"><span className="text-foreground">{GAP_REASONS.find(([k]) => k === g.reason)?.[1] ?? g.reason}</span><span className="text-muted-foreground">{g.status.toLowerCase()}</span></div>
                    <p className="text-xs text-muted-foreground tabular-nums">{new Date(g.fromAt).toLocaleString()} – {new Date(g.toAt).toLocaleString()}{g.reviewNote ? ` · ${g.reviewNote}` : ''}</p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      )}
    </div>
  );
}

/** One line per day: "Mon 09:00–13:00, 14:00–18:00"; a day covered by back-to-back windows shows "all day". */
function groupWindows(windows: Array<{ day: number; start: string; end: string }>): string[] {
  const byDay = new Map<number, string[]>();
  windows.forEach((w) => byDay.set(w.day, [...(byDay.get(w.day) ?? []), `${w.start}–${w.end}`]));
  return Array.from(byDay.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([d, spans]) => `${DAY_SHORT[d]} ${spans.join(' ') === '00:00–12:00 12:00–00:00' ? 'all day' : spans.join(', ')}`);
}
