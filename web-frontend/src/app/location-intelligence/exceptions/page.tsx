'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { inputCls, Unavailable, useLocationModule } from '@/components/location-intel/LocationShell';
import { formatDuration, GapReport, locationApi } from '@/lib/location-intel/api';

const REASONS: Record<string, string> = {
  GPS_UNAVAILABLE: 'GPS was unavailable',
  NO_SIGNAL: 'No network signal',
  DEVICE_OFF: 'Phone was off or out of battery',
  PERMISSION_REVOKED: 'Location permission was off',
  OTHER: 'Something else',
};

/** Explanations for missing location data from people in the reviewer's scope. */
export default function ExceptionsPage() {
  const { workspaceId, config, can } = useLocationModule();
  const [status, setStatus] = useState('PENDING');
  const [rows, setRows] = useState<GapReport[]>([]);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setRows(await locationApi.gaps(workspaceId, status || undefined));
      setError(null);
    } catch (e: any) {
      setError(e?.detail || e?.message || 'Explanations could not be loaded.');
    }
  }, [workspaceId, status]);

  useEffect(() => {
    if (can('location_intel.exceptions_review')) void load();
  }, [load, can]);

  if (!config.module.active) return <Unavailable title="Location Intelligence is off" body="Explanations appear once the module is on." />;
  if (!can('location_intel.exceptions_review')) return <Unavailable title="No access" body="Reviewing explanations needs the Review Location Exceptions permission." />;

  const decide = async (g: GapReport, decision: 'ACCEPTED' | 'REJECTED') => {
    setBusy(g.id);
    try {
      await locationApi.reviewGap(workspaceId, g.id, decision, notes[g.id]?.trim() || undefined);
      await load();
    } catch (e: any) {
      setError(e?.detail || e?.message || 'The decision could not be saved.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="p-6 space-y-4 max-w-4xl">
      <div className="inline-flex rounded-lg border border-border p-0.5" role="radiogroup" aria-label="Status">
        {[['PENDING', 'Waiting'], ['ACCEPTED', 'Accepted'], ['REJECTED', 'Rejected'], ['', 'All']].map(([k, v]) => (
          <button key={k} type="button" role="radio" aria-checked={status === k} onClick={() => setStatus(k)} className={cn('h-7 px-2.5 rounded-md text-xs transition-colors', status === k ? 'bg-surface-active text-foreground font-medium' : 'text-muted-foreground hover:text-foreground')}>
            {v}
          </button>
        ))}
      </div>
      {error && <p className="text-[13px] text-destructive">{error}</p>}
      {rows.length === 0 ? (
        <p className="py-12 text-[13px] text-muted-foreground">No explanations {status === 'PENDING' ? 'waiting for review' : 'here'}.</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border bg-surface">
          {rows.map((g) => (
            <li key={g.id} className="p-5 space-y-3">
              <div className="flex flex-wrap justify-between gap-2">
                <div>
                  <Link href={`/location-intelligence/people/${g.userId}`} className="text-[14px] font-medium text-foreground hover:underline">{g.person?.name ?? 'Member'}</Link>
                  <p className="text-[13px] text-foreground">{REASONS[g.reason] ?? g.reason}{g.note ? ` · ${g.note}` : ''}</p>
                  <p className="text-xs text-muted-foreground tabular-nums">
                    {new Date(g.fromAt).toLocaleString()} – {new Date(g.toAt).toLocaleString()} · {formatDuration((new Date(g.toAt).getTime() - new Date(g.fromAt).getTime()) / 1000)}
                  </p>
                </div>
                <span className="text-xs text-muted-foreground">{g.status.toLowerCase()}</span>
              </div>
              {g.status === 'PENDING' && (
                <div className="flex flex-wrap gap-2">
                  <input value={notes[g.id] ?? ''} onChange={(e) => setNotes({ ...notes, [g.id]: e.target.value })} placeholder="Note (needed to reject)" aria-label="Review note" className={cn(inputCls, 'flex-1 min-w-[200px]')} />
                  <Button size="sm" disabled={busy === g.id} onClick={() => decide(g, 'ACCEPTED')}>Accept</Button>
                  <Button size="sm" variant="outline" disabled={busy === g.id || !notes[g.id]?.trim()} onClick={() => decide(g, 'REJECTED')}>Reject</Button>
                </div>
              )}
              {g.reviewNote && g.status !== 'PENDING' && <p className="text-xs text-muted-foreground">Note: {g.reviewNote}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
