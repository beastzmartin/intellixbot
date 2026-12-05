'use client';

import React, { useCallback, useEffect, useId, useState } from 'react';
import Link from 'next/link';
import { Archive, ArrowLeft, Loader2, MapPin, Pencil, RotateCcw, ShieldCheck } from 'lucide-react';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { LocationPinPickerMap, LocationVerificationConfigValue } from '@/components/tasks/LocationPinPickerMap';
import { LOCATION_LIMITS, SAVED_KINDS, SavedLocation, taskLocationApi } from '@/lib/tasks/task-location';

const fieldCls = 'w-full h-9 px-2.5 rounded-lg border border-border bg-input text-sm';

interface Draft {
  id?: string;
  version?: number;
  name: string;
  kind: string;
  notes: string;
  pin: LocationVerificationConfigValue;
}

const blank = (): Draft => ({
  name: '',
  kind: 'OFFICE',
  notes: '',
  pin: { enabled: true, latitude: null, longitude: null, radiusMeters: LOCATION_LIMITS.radius.default, locationLabel: '', address: '' },
});

/**
 * Saved work locations (offices, branches, warehouses, client sites) and how
 * long captured coordinates are kept. Editing or archiving a location never
 * changes tasks that already use it: each task stores its own copy.
 */
export default function LocationSettingsPage() {
  const id = useId();
  const { activeWorkspaceId, hasPermission } = useWorkspace();
  const canManage =
    hasPermission('settings.security') || hasPermission('settings.update');
  const [rows, setRows] = useState<SavedLocation[]>([]);
  const [loading, setLoading] = useState(true);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [retention, setRetention] = useState<number | null>(null);
  const [retentionInput, setRetentionInput] = useState('');

  const load = useCallback(async () => {
    if (!activeWorkspaceId) return;
    setLoading(true);
    try {
      setRows(await taskLocationApi.listSaved(activeWorkspaceId, canManage));
      if (canManage) {
        const s = await taskLocationApi.settings(activeWorkspaceId);
        setRetention(s.retentionDays);
        setRetentionInput(String(s.retentionDays));
      }
    } catch (e: any) {
      setError(e?.detail || e?.message || 'Locations could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [activeWorkspaceId, canManage]);

  useEffect(() => {
    void load();
  }, [load]);

  const save = async () => {
    if (!draft || !activeWorkspaceId) return;
    if (!draft.name.trim()) return setError('Give the location a name.');
    if (draft.pin.latitude == null || draft.pin.longitude == null) return setError('Set the location on the map, by search, by coordinates or from your current position.');
    setBusy(true);
    setError(null);
    const body = {
      name: draft.name.trim(),
      kind: draft.kind,
      notes: draft.notes.trim() || null,
      address: draft.pin.address?.trim() || null,
      latitude: draft.pin.latitude,
      longitude: draft.pin.longitude,
      defaultRadiusMeters: Number(draft.pin.radiusMeters) || LOCATION_LIMITS.radius.default,
    };
    try {
      if (draft.id) await taskLocationApi.updateSaved(activeWorkspaceId, draft.id, { ...body, expectedVersion: draft.version });
      else await taskLocationApi.createSaved(activeWorkspaceId, body);
      setDraft(null);
      setNotice(draft.id ? 'Location updated. Existing tasks keep their own copy.' : 'Location saved.');
      await load();
    } catch (e: any) {
      setError(e?.detail || e?.message || 'The location was not saved.');
    } finally {
      setBusy(false);
    }
  };

  const setArchived = async (row: SavedLocation, archived: boolean) => {
    if (!activeWorkspaceId) return;
    setBusy(true);
    try {
      await taskLocationApi.updateSaved(activeWorkspaceId, row.id, { archived });
      setNotice(archived ? `"${row.name}" archived. Tasks already using it are unchanged.` : `"${row.name}" restored.`);
      await load();
    } catch (e: any) {
      setError(e?.detail || e?.message || 'The change was not saved.');
    } finally {
      setBusy(false);
    }
  };

  const saveRetention = async () => {
    if (!activeWorkspaceId) return;
    setBusy(true);
    setError(null);
    try {
      const s = await taskLocationApi.updateSettings(activeWorkspaceId, Number(retentionInput));
      setRetention(s.retentionDays);
      setNotice(`Captured coordinates are now kept for ${s.retentionDays} days.`);
    } catch (e: any) {
      setError(e?.detail || e?.message || 'Retention was not saved.');
    } finally {
      setBusy(false);
    }
  };

  const purge = async () => {
    if (!activeWorkspaceId) return;
    if (!window.confirm(`Erase captured coordinates older than ${retention} days now? The check-in outcomes stay, but the exact positions cannot be recovered.`)) return;
    setBusy(true);
    try {
      const r = await taskLocationApi.purge(activeWorkspaceId);
      setNotice(`${r.purged} reading${r.purged === 1 ? '' : 's'} erased.`);
    } catch (e: any) {
      setError(e?.detail || e?.message || 'Erasing failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-5xl space-y-6 p-4 md:p-6">
      <div>
        <Link href="/settings" className="mb-2 inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Settings
        </Link>
        <h1 className="flex items-center gap-2 text-xl font-bold">
          <MapPin className="h-5 w-5 text-primary" aria-hidden /> Locations
        </h1>
        <p className="text-sm text-muted-foreground">Work locations people can pick when creating tasks, and how long check-in positions are kept.</p>
      </div>

      {error && <p role="alert" className="rounded-lg bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
      {notice && <p role="status" className="rounded-lg bg-emerald-500/10 p-3 text-sm text-emerald-800 dark:text-emerald-300">{notice}</p>}

      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Saved locations</h2>
          {canManage && !draft && (
            <Button size="sm" onClick={() => { setDraft(blank()); setNotice(null); setError(null); }}>
              Add location
            </Button>
          )}
        </div>

        {draft && (
          <div className="space-y-3 rounded-xl border border-border p-4">
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label htmlFor={`${id}-name`} className="mb-1 block text-xs font-medium">Name</label>
                <input id={`${id}-name`} value={draft.name} maxLength={200} onChange={(e) => setDraft({ ...draft, name: e.target.value })} className={fieldCls} />
              </div>
              <div>
                <label htmlFor={`${id}-kind`} className="mb-1 block text-xs font-medium">Type</label>
                <select id={`${id}-kind`} value={draft.kind} onChange={(e) => setDraft({ ...draft, kind: e.target.value })} className={fieldCls}>
                  {SAVED_KINDS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
                </select>
              </div>
            </div>
            <LocationPinPickerMap value={draft.pin} onChange={(pin) => setDraft({ ...draft, pin })} />
            <div>
              <label htmlFor={`${id}-notes`} className="mb-1 block text-xs font-medium">Notes (optional)</label>
              <textarea id={`${id}-notes`} value={draft.notes} maxLength={2000} rows={2} onChange={(e) => setDraft({ ...draft, notes: e.target.value })} className="w-full rounded-lg border border-border bg-input p-2 text-sm" />
            </div>
            <div className="flex gap-2">
              <Button size="sm" isLoading={busy} onClick={() => void save()}>{draft.id ? 'Save changes' : 'Save location'}</Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => setDraft(null)}>Cancel</Button>
            </div>
          </div>
        )}

        {loading ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" aria-hidden /> Loading…</p>
        ) : rows.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
            No saved locations yet.{canManage ? ' Add your offices, branches, warehouses and client sites.' : ''}
          </p>
        ) : (
          <ul className="divide-y divide-border rounded-xl border border-border">
            {rows.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 p-3">
                <div className="min-w-0">
                  <p className="flex items-center gap-2 text-sm font-medium">
                    {r.name}
                    <Badge variant="outline">{SAVED_KINDS.find((k) => k.value === r.kind)?.label || r.kind}</Badge>
                    {r.archivedAt && <Badge variant="secondary">Archived</Badge>}
                  </p>
                  <p className="truncate text-xs text-muted-foreground">
                    {r.address ? `${r.address} · ` : ''}
                    {r.latitude.toFixed(5)}, {r.longitude.toFixed(5)} · {r.defaultRadiusMeters} m
                  </p>
                </div>
                {canManage && (
                  <div className="flex gap-1">
                    {!r.archivedAt && (
                      <Button size="sm" variant="ghost" disabled={busy} aria-label={`Edit ${r.name}`} onClick={() => setDraft({ id: r.id, version: r.version, name: r.name, kind: r.kind, notes: r.notes || '', pin: { enabled: true, latitude: r.latitude, longitude: r.longitude, radiusMeters: r.defaultRadiusMeters, address: r.address || '', locationLabel: r.name } })}>
                        <Pencil className="h-3.5 w-3.5" aria-hidden />
                      </Button>
                    )}
                    <Button size="sm" variant="ghost" disabled={busy} aria-label={r.archivedAt ? `Restore ${r.name}` : `Archive ${r.name}`} onClick={() => void setArchived(r, !r.archivedAt)}>
                      {r.archivedAt ? <RotateCcw className="h-3.5 w-3.5" aria-hidden /> : <Archive className="h-3.5 w-3.5" aria-hidden />}
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>

      {canManage && retention !== null && (
        <section className="space-y-3 rounded-xl border border-border p-4">
          <h2 className="flex items-center gap-2 text-sm font-semibold"><ShieldCheck className="h-4 w-4" aria-hidden /> Location privacy</h2>
          <p className="text-xs text-muted-foreground">
            Positions are captured only when an assignee checks in, verifies a checkpoint or checks out. There is no background tracking. After the retention period the exact position, accuracy and distance are erased; the outcome (verified or not, when, by whom) is kept for audit. Only reviewers and the person themselves can see positions.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <label htmlFor={`${id}-ret`} className="mb-1 block text-xs font-medium">Keep captured positions for (days)</label>
              <input id={`${id}-ret`} type="number" min={7} max={3650} value={retentionInput} onChange={(e) => setRetentionInput(e.target.value)} className="h-9 w-32 rounded-lg border border-border bg-input px-2.5 text-sm" />
            </div>
            <Button size="sm" isLoading={busy} onClick={() => void saveRetention()}>Save</Button>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void purge()}>Erase expired positions now</Button>
          </div>
          <p className="text-[11px] text-muted-foreground">Changing retention needs the security-settings permission.</p>
        </section>
      )}
    </div>
  );
}
