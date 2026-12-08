'use client';

import React, { useRef, useState } from 'react';
import { AlertTriangle, Check, Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { FieldExceptionsResponse, hrApi } from '@/lib/api/hr.api';

interface Props {
  workspaceId: string;
  exceptions: FieldExceptionsResponse | null;
  dateKey: string;
  canApprove: boolean;
  onRefresh: () => Promise<void>;
  onNotify: (msg: { type: 'ok' | 'error'; text: string }) => void;
}

export function FieldExceptionsPanel({
  workspaceId,
  exceptions,
  dateKey,
  canApprove,
  onRefresh,
  onNotify,
}: Props) {
  const reqDialogRef = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [form, setForm] = useState({
    date: dateKey,
    requestedWorkMode: 'FIELD' as 'ON_SITE' | 'REMOTE' | 'HYBRID' | 'FIELD',
    reason: '',
  });

  const handleSubmitModeRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy('SUBMIT_MODE');
    try {
      await hrApi.submitWorkModeRequest(workspaceId, {
        date: form.date,
        requestedWorkMode: form.requestedWorkMode,
        reason: form.reason.trim(),
      });
      reqDialogRef.current?.close();
      setForm((f) => ({ ...f, reason: '' }));
      onNotify({ type: 'ok', text: 'Work-mode correction request submitted for approval.' });
      await onRefresh();
    } catch (err: any) {
      onNotify({ type: 'error', text: err?.message || 'Failed to submit work-mode request.' });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-4">
      <section className="rounded-xl border border-border bg-card p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-foreground flex items-center gap-1.5">
              <AlertTriangle className="w-4 h-4 text-primary" aria-hidden />
              Field Exceptions &amp; Verification Anomalies ({exceptions?.findings.length ?? 0})
            </h2>
            <p className="text-xs text-muted-foreground">
              Audit anomalies, outside-geofence punches, conflicting timestamps, missing visit confirmations, and offline conflicts.
            </p>
          </div>
          <Button size="sm" variant="outline" onClick={() => reqDialogRef.current?.showModal()}>
            <Plus className="w-3.5 h-3.5" aria-hidden /> Request work-mode correction
          </Button>
        </div>

        <div role="region" aria-label="Field exceptions table" tabIndex={0} className="overflow-x-auto">
          <table className="w-full text-xs border-collapse">
            <caption className="sr-only">Detected field workforce exceptions and anomalies</caption>
            <thead>
              <tr className="border-b border-border text-left text-muted-foreground">
                <th scope="col" className="py-2 pr-3 font-medium">Employee</th>
                <th scope="col" className="py-2 pr-3 font-medium">Anomaly</th>
                <th scope="col" className="py-2 pr-3 font-medium">Severity</th>
                <th scope="col" className="py-2 font-medium">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {!exceptions || exceptions.findings.length === 0 ? (
                <tr>
                  <td colSpan={4} className="py-6 text-center text-muted-foreground">
                    No open field attendance anomalies in this window.
                  </td>
                </tr>
              ) : (
                exceptions.findings.map((f, idx) => (
                  <tr key={`${f.employeeId}-${f.code}-${idx}`} className="hover:bg-muted/20">
                    <td className="py-2 pr-3 font-medium text-foreground">{f.employeeName || f.employeeId}</td>
                    <td className="py-2 pr-3 font-mono text-[11px]">{f.code}</td>
                    <td className="py-2 pr-3">
                      <Badge variant={f.severity === 'HIGH' ? 'destructive' : f.severity === 'MEDIUM' ? 'secondary' : 'outline'}>
                        {f.severity}
                      </Badge>
                    </td>
                    <td className="py-2 text-muted-foreground">{f.message}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>

      {exceptions && exceptions.pendingAuthorizations.length > 0 && (
        <section className="rounded-xl border border-border bg-card p-4 space-y-2">
          <h3 className="text-xs font-semibold text-foreground">
            Pending Temporary Location Approvals ({exceptions.pendingAuthorizations.length})
          </h3>
          <ul className="divide-y divide-border text-xs">
            {exceptions.pendingAuthorizations.map((a) => (
              <li key={a.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-medium text-foreground">{a.label}</span> · {a.employee?.fullName || 'Employee'}
                  {a.reason && <p className="text-[11px] text-muted-foreground">{a.reason}</p>}
                </div>
                {canApprove && (
                  <div className="flex gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy === a.id}
                      onClick={async () => {
                        setBusy(a.id);
                        try {
                          await hrApi.decideFieldAuthorization(workspaceId, a.id, 'APPROVE');
                          onNotify({ type: 'ok', text: 'Temporary site authorization approved.' });
                          await onRefresh();
                        } catch (err: any) {
                          onNotify({ type: 'error', text: err?.message || 'Approval failed.' });
                        } finally {
                          setBusy(null);
                        }
                      }}
                    >
                      <Check className="w-3 h-3" aria-hidden /> Approve
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      disabled={busy === a.id}
                      onClick={async () => {
                        setBusy(a.id);
                        try {
                          await hrApi.decideFieldAuthorization(workspaceId, a.id, 'REJECT', 'Rejected via exception queue');
                          onNotify({ type: 'ok', text: 'Temporary site authorization rejected.' });
                          await onRefresh();
                        } catch (err: any) {
                          onNotify({ type: 'error', text: err?.message || 'Rejection failed.' });
                        } finally {
                          setBusy(null);
                        }
                      }}
                    >
                      <X className="w-3 h-3" aria-hidden /> Reject
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      <dialog
        ref={reqDialogRef}
        aria-labelledby="wmc-title"
        className="rounded-xl border border-border bg-card p-5 text-foreground shadow-lg w-full max-w-md backdrop:bg-black/50"
      >
        <form onSubmit={handleSubmitModeRequest} className="space-y-3 text-xs">
          <h3 id="wmc-title" className="text-sm font-semibold">Request work-mode correction</h3>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="wmc-date" className="block font-medium mb-1">Attendance date</label>
              <Input id="wmc-date" type="date" required value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} />
            </div>
            <div>
              <label htmlFor="wmc-mode" className="block font-medium mb-1">Requested mode</label>
              <select
                id="wmc-mode"
                value={form.requestedWorkMode}
                onChange={(e) => setForm({ ...form, requestedWorkMode: e.target.value as any })}
                className="w-full h-9 rounded-md border border-input bg-background px-2 text-xs"
              >
                <option value="FIELD">Field duty</option>
                <option value="ON_SITE">Office / On-site</option>
                <option value="HYBRID">Hybrid</option>
                <option value="REMOTE">Remote / WFH</option>
              </select>
            </div>
          </div>
          <div>
            <label htmlFor="wmc-reason" className="block font-medium mb-1">Justification</label>
            <Input id="wmc-reason" required value={form.reason} onChange={(e) => setForm({ ...form, reason: e.target.value })} placeholder="Dispatched to client depot mid-morning" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={() => reqDialogRef.current?.close()}>Cancel</Button>
            <Button type="submit" disabled={busy === 'SUBMIT_MODE'}>Submit for approval</Button>
          </div>
        </form>
      </dialog>
    </div>
  );
}
