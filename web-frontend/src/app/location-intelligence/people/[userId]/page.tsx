'use client';

import React, { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import { ArrowLeft, Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { HistoryView, RangeKey, RangePicker, rangeFor } from '@/components/location-intel/HistoryView';
import { inputCls, useLocationModule } from '@/components/location-intel/LocationShell';
import { HistoryResponse, locationApi } from '@/lib/location-intel/api';

export default function PersonHistoryPage() {
  const { userId } = useParams<{ userId: string }>();
  const { workspaceId, config, can, map } = useLocationModule();
  const [range, setRange] = useState<RangeKey>('today');
  const [custom, setCustom] = useState({ from: '', to: '' });
  const [data, setData] = useState<HistoryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [erasing, setErasing] = useState(false);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (range === 'custom' && (!custom.from || !custom.to)) return;
    setLoading(true);
    try {
      const r = rangeFor(range, custom);
      setData(await locationApi.history(workspaceId, userId, r.from, r.to));
      setError(null);
    } catch (e: any) {
      setError(e?.detail || e?.message || 'History could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [workspaceId, userId, range, custom]);

  useEffect(() => {
    void load();
  }, [load]);

  const erase = async () => {
    try {
      const r = await locationApi.erase(workspaceId, userId, reason.trim());
      setNotice(`Erased ${r.erased.points} readings, ${r.erased.visits} visits and ${r.erased.events} geofence events.`);
      setErasing(false);
      setReason('');
      await load();
    } catch (e: any) {
      setError(e?.detail || e?.message || 'Data could not be erased.');
    }
  };

  return (
    <div className="p-6 space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <Link href="/location-intelligence" aria-label="Back to live map" className="h-8 w-8 grid place-items-center rounded-lg text-muted-foreground hover:bg-surface-hover">
            <ArrowLeft className="h-4 w-4" strokeWidth={1.5} />
          </Link>
          <div className="min-w-0">
            <h2 className="text-[16px] font-medium text-foreground truncate">{data?.person?.name ?? 'Travel history'}</h2>
            <p className="text-xs text-muted-foreground truncate">{data?.person?.departments.map((d) => d.name).join(', ') || 'Viewing is recorded in the audit log'}</p>
          </div>
        </div>
        <div className="flex items-center gap-3">
          {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" strokeWidth={1.5} />}
          <RangePicker value={range} onChange={setRange} custom={custom} onCustom={setCustom} />
        </div>
      </div>
      {error && <p className="text-[13px] text-destructive">{error}</p>}
      {notice && <p className="text-[13px] text-success">{notice}</p>}
      {data && <HistoryView data={data} map={map} workspaceId={workspaceId} />}

      {can('location_intel.settings_manage') && (
        <section className="rounded-xl border border-border p-4 max-w-xl">
          <h3 className="text-[13px] font-medium text-foreground">Erase this person’s location data</h3>
          <p className="mt-1 text-xs text-muted-foreground leading-5">Deletes every recorded reading, place visit and geofence event of this person in this workspace and removes attendance coordinates. This cannot be undone and is recorded in the audit log.</p>
          {erasing ? (
            <div className="mt-3 flex gap-2">
              <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason" aria-label="Reason for erasing" className={inputCls + ' flex-1'} />
              <Button variant="destructive" disabled={reason.trim().length < 5} onClick={erase}>Erase permanently</Button>
              <Button variant="ghost" onClick={() => setErasing(false)}>Cancel</Button>
            </div>
          ) : (
            <Button variant="outline" className="mt-3" onClick={() => setErasing(true)}>Erase data</Button>
          )}
        </section>
      )}
    </div>
  );
}
