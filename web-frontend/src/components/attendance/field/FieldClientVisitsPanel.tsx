'use client';

import React, { useRef, useState } from 'react';
import { Briefcase, CheckCircle2, Navigation, Plus, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import {
  FieldClientVisitItem,
  FieldWorkLocationItem,
  hrApi,
} from '@/lib/api/hr.api';

interface Props {
  workspaceId: string;
  visits: FieldClientVisitItem[];
  locations: FieldWorkLocationItem[];
  employees: Array<{ id: string; fullName: string; employeeCode: string }>;
  canApprove: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (msg: { type: 'ok' | 'error'; text: string }) => void;
}

export function FieldClientVisitsPanel({
  workspaceId,
  visits,
  locations,
  employees,
  canApprove,
  onRefresh,
  onNotify,
}: Props) {
  const createDialogRef = useRef<HTMLDialogElement>(null);
  const completeDialogRef = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [completingVisit, setCompletingVisit] = useState<FieldClientVisitItem | null>(null);
  const [outcomeForm, setOutcomeForm] = useState({ outcome: 'DELIVERED', notes: '' });

  const [visitForm, setVisitForm] = useState({
    employeeId: '',
    locationId: '',
    title: '',
    purpose: '',
    plannedArrivalAt: new Date().toISOString().slice(0, 16),
    expectedDurationMinutes: '60',
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('CREATE');
    try {
      await hrApi.createFieldVisit(workspaceId, {
        employeeId: visitForm.employeeId || undefined,
        locationId: visitForm.locationId || undefined,
        title: visitForm.title.trim(),
        purpose: visitForm.purpose.trim() || undefined,
        plannedArrivalAt: new Date(visitForm.plannedArrivalAt).toISOString(),
        expectedDurationMinutes: Number(visitForm.expectedDurationMinutes) || 60,
      });
      createDialogRef.current?.close();
      setVisitForm((f) => ({ ...f, title: '', purpose: '' }));
      onNotify({ type: 'ok', text: 'Field visit scheduled.' });
      await onRefresh();
    } catch (err: any) {
      onNotify({ type: 'error', text: err?.message || 'Failed to schedule field visit.' });
    } finally {
      setBusy(null);
    }
  };

  const handleAction = async (visitId: string, action: 'START_TRAVEL' | 'CHECK_IN' | 'VERIFY') => {
    setBusy(`${action}:${visitId}`);
    try {
      if (action === 'START_TRAVEL') {
        await hrApi.startFieldVisitTravel(workspaceId, visitId, {});
        onNotify({ type: 'ok', text: 'Transit segment started against attendance shift.' });
      } else if (action === 'CHECK_IN') {
        await hrApi.checkInFieldVisit(workspaceId, visitId, {});
        onNotify({ type: 'ok', text: 'Arrived and checked into client visit.' });
      } else {
        await hrApi.supervisorVerifyFieldVisit(workspaceId, visitId);
        onNotify({ type: 'ok', text: 'Visit verified by supervisor.' });
      }
      await onRefresh();
    } catch (err: any) {
      onNotify({ type: 'error', text: err?.message || 'Visit action failed.' });
    } finally {
      setBusy(null);
    }
  };

  const handleCompleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!completingVisit) return;
    setBusy(`COMPLETE:${completingVisit.id}`);
    try {
      await hrApi.completeFieldVisit(workspaceId, completingVisit.id, {
        outcome: outcomeForm.outcome.trim(),
        notes: outcomeForm.notes.trim() || undefined,
      });
      completeDialogRef.current?.close();
      setCompletingVisit(null);
      setOutcomeForm({ outcome: 'DELIVERED', notes: '' });
      onNotify({ type: 'ok', text: 'Client visit completed. Linked tasks remain under assignee control.' });
      await onRefresh();
    } catch (err: any) {
      onNotify({ type: 'error', text: err?.message || 'Could not complete visit.' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <section className="rounded-xl border border-border bg-card p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
            <Briefcase className="w-4 h-4 text-primary" aria-hidden />
            Scheduled &amp; Confirmed Client Visits ({visits.length})
          </h2>
          <p className="text-xs text-muted-foreground">
            Planned field stops remain distinct from passive GPS stays and never auto-complete linked project tasks.
          </p>
        </div>
        <Button size="sm" onClick={() => createDialogRef.current?.showModal()}>
          <Plus className="w-3.5 h-3.5" aria-hidden />
          Schedule client visit
        </Button>
      </div>

      <div role="region" aria-label="Field client visits table" tabIndex={0} className="overflow-x-auto">
        <table className="w-full text-xs border-collapse">
          <caption className="sr-only">Scheduled and completed field client visits</caption>
          <thead>
            <tr className="border-b border-border text-left text-muted-foreground">
              <th scope="col" className="py-2 pr-3 font-medium">Visit &amp; Site</th>
              <th scope="col" className="py-2 pr-3 font-medium">Assignee</th>
              <th scope="col" className="py-2 pr-3 font-medium">Linked Project / Task</th>
              <th scope="col" className="py-2 pr-3 font-medium">Planned Arrival</th>
              <th scope="col" className="py-2 pr-3 font-medium">Status</th>
              <th scope="col" className="py-2 font-medium text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {visits.length === 0 ? (
              <tr>
                <td colSpan={6} className="py-6 text-center text-muted-foreground">
                  No field visits scheduled in this date window.
                </td>
              </tr>
            ) : (
              visits.map((v) => (
                <tr key={v.id} className="hover:bg-muted/20">
                  <td className="py-2.5 pr-3">
                    <p className="font-medium text-foreground">{v.title}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {v.location?.name || 'Custom site'}
                      {v.client?.name ? ` · ${v.client.name}` : ''}
                      {v.checkInInsideGeofence === false && ' · Outside geofence'}
                    </p>
                  </td>
                  <td className="py-2.5 pr-3">{v.employee?.fullName || 'Unassigned'}</td>
                  <td className="py-2.5 pr-3 text-[11px] text-muted-foreground">
                    {v.project?.name || '—'}
                    {v.task ? ` / ${v.task.taskKey}` : ''}
                  </td>
                  <td className="py-2.5 pr-3 text-[11px] text-muted-foreground">
                    <div>{new Date(v.plannedArrivalAt).toLocaleString()}</div>
                    <div>Est. {v.expectedDurationMinutes}m</div>
                  </td>
                  <td className="py-2.5 pr-3">
                    <div className="flex flex-col gap-1 items-start">
                      <Badge variant={v.status === 'COMPLETED' ? 'default' : v.status === 'CHECKED_IN' ? 'secondary' : 'outline'}>
                        {v.status.replace(/_/g, ' ')}
                      </Badge>
                      {v.outcome && <span className="text-[11px] text-muted-foreground">{v.outcome}</span>}
                    </div>
                  </td>
                  <td className="py-2.5 text-right space-x-1">
                    {v.status === 'SCHEDULED' && (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={busy === `START_TRAVEL:${v.id}`}
                        onClick={() => void handleAction(v.id, 'START_TRAVEL')}
                      >
                        <Navigation className="w-3 h-3" aria-hidden /> Start travel
                      </Button>
                    )}
                    {(v.status === 'SCHEDULED' || v.status === 'IN_TRANSIT') && (
                      <Button
                        size="sm"
                        disabled={busy === `CHECK_IN:${v.id}`}
                        onClick={() => void handleAction(v.id, 'CHECK_IN')}
                      >
                        Check in
                      </Button>
                    )}
                    {v.status === 'CHECKED_IN' && (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => {
                          setCompletingVisit(v);
                          completeDialogRef.current?.showModal();
                        }}
                      >
                        <CheckCircle2 className="w-3 h-3" aria-hidden /> Complete
                      </Button>
                    )}
                    {v.status === 'COMPLETED' && !v.supervisorVerifiedAt && canApprove && (
                      <Button
                        size="sm"
                        variant="ghost"
                        disabled={busy === `VERIFY:${v.id}`}
                        onClick={() => void handleAction(v.id, 'VERIFY')}
                      >
                        <ShieldCheck className="w-3 h-3" aria-hidden /> Verify
                      </Button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <dialog
        ref={createDialogRef}
        aria-labelledby="create-visit-title"
        className="rounded-xl border border-border bg-card p-5 text-foreground shadow-lg w-full max-w-md backdrop:bg-black/50"
      >
        <form onSubmit={handleCreate} className="space-y-3 text-xs">
          <h3 id="create-visit-title" className="text-sm font-semibold">Schedule client visit</h3>
          <div>
            <label htmlFor="fv-title" className="block font-medium mb-1">Visit title</label>
            <Input id="fv-title" required value={visitForm.title} onChange={(e) => setVisitForm({ ...visitForm, title: e.target.value })} placeholder="Quarterly equipment inspection" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="fv-emp" className="block font-medium mb-1">Field employee</label>
              <select
                id="fv-emp"
                value={visitForm.employeeId}
                onChange={(e) => setVisitForm({ ...visitForm, employeeId: e.target.value })}
                className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="">Myself</option>
                {employees.map((e) => (
                  <option key={e.id} value={e.id}>{e.fullName}</option>
                ))}
              </select>
            </div>
            <div>
              <label htmlFor="fv-loc" className="block font-medium mb-1">Authorized site</label>
              <select
                id="fv-loc"
                value={visitForm.locationId}
                onChange={(e) => setVisitForm({ ...visitForm, locationId: e.target.value })}
                className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="">Any / temporary location</option>
                {locations.map((l) => (
                  <option key={l.id} value={l.id}>{l.name}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="fv-arr" className="block font-medium mb-1">Planned arrival</label>
              <Input id="fv-arr" type="datetime-local" required value={visitForm.plannedArrivalAt} onChange={(e) => setVisitForm({ ...visitForm, plannedArrivalAt: e.target.value })} />
            </div>
            <div>
              <label htmlFor="fv-dur" className="block font-medium mb-1">Expected duration (min)</label>
              <Input id="fv-dur" type="number" min={5} max={1440} value={visitForm.expectedDurationMinutes} onChange={(e) => setVisitForm({ ...visitForm, expectedDurationMinutes: e.target.value })} />
            </div>
          </div>
          <div>
            <label htmlFor="fv-purpose" className="block font-medium mb-1">Purpose / instructions</label>
            <Input id="fv-purpose" value={visitForm.purpose} onChange={(e) => setVisitForm({ ...visitForm, purpose: e.target.value })} placeholder="Scope of visit" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => createDialogRef.current?.close()}>Cancel</Button>
            <Button type="submit" disabled={busy === 'CREATE'}>Schedule</Button>
          </div>
        </form>
      </dialog>

      <dialog
        ref={completeDialogRef}
        aria-labelledby="complete-visit-title"
        className="rounded-xl border border-border bg-card p-5 text-foreground shadow-lg w-full max-w-md backdrop:bg-black/50"
      >
        <form onSubmit={handleCompleteSubmit} className="space-y-3 text-xs">
          <h3 id="complete-visit-title" className="text-sm font-semibold">Complete visit: {completingVisit?.title}</h3>
          <div>
            <label htmlFor="fvc-outcome" className="block font-medium mb-1">Visit outcome</label>
            <Input id="fvc-outcome" required value={outcomeForm.outcome} onChange={(e) => setOutcomeForm({ ...outcomeForm, outcome: e.target.value })} placeholder="DELIVERED / FOLLOW_UP_REQUIRED" />
          </div>
          <div>
            <label htmlFor="fvc-notes" className="block font-medium mb-1">Notes &amp; customer handover summary</label>
            <Input id="fvc-notes" value={outcomeForm.notes} onChange={(e) => setOutcomeForm({ ...outcomeForm, notes: e.target.value })} placeholder="Summary of work completed on site" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => completeDialogRef.current?.close()}>Cancel</Button>
            <Button type="submit" disabled={!completingVisit || busy === `COMPLETE:${completingVisit?.id}`}>Confirm completion</Button>
          </div>
        </form>
      </dialog>
    </section>
  );
}
