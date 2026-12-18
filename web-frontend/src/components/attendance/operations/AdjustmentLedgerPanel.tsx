'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Download, RotateCcw, Shield } from 'lucide-react';
import { hrApi, type AttendanceAdjustmentLedgerEntry } from '@/lib/api/hr.api';
import { isRequestAborted, triggerBrowserBlobDownload } from '@/lib/api/client';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { Dialog } from '@/components/ui/Dialog';

export interface AdjustmentLedgerPanelProps {
  workspaceId: string;
  canApprove: boolean;
  employees?: Array<{ id: string; employeeCode?: string; fullName?: string; name?: string }>;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

export function AdjustmentLedgerPanel({
  workspaceId,
  canApprove,
  employees = [],
  onSuccess,
  onError,
}: AdjustmentLedgerPanelProps) {
  const [source, setSource] = useState('ALL');
  const [employeeId, setEmployeeId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [entries, setEntries] = useState<AttendanceAdjustmentLedgerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const exportingRef = useRef(false);
  const exportAbortRef = useRef<AbortController | null>(null);
  const activeWorkspaceRef = useRef(workspaceId);
  const [reverseTarget, setReverseTarget] = useState<AttendanceAdjustmentLedgerEntry | null>(null);
  const [reverseReason, setReverseReason] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    activeWorkspaceRef.current = workspaceId;
    exportAbortRef.current?.abort();
    exportAbortRef.current = null;
    exportingRef.current = false;
    setExporting(false);
    return () => {
      exportAbortRef.current?.abort();
      exportAbortRef.current = null;
    };
  }, [workspaceId]);

  const activeFilters = {
    source,
    ...(employeeId ? { employeeId } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  };

  const loadLedger = async () => {
    setLoading(true);
    try {
      const data = await hrApi.listAdjustmentLedger(workspaceId, activeFilters);
      setEntries(Array.isArray(data) ? data : []);
    } catch (err: any) {
      if (!isRequestAborted(err)) {
        onError(err?.message || 'Unable to load adjustment ledger.');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadLedger();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, source, employeeId, from, to]);

  const handleExportCsv = async () => {
    if (exportingRef.current) return;
    exportingRef.current = true;
    setExporting(true);
    const requestWsId = workspaceId;
    const controller = new AbortController();
    exportAbortRef.current = controller;
    try {
      const { blob, filename } = await hrApi.exportAdjustmentLedgerCsv(
        requestWsId,
        activeFilters,
        { signal: controller.signal },
      );
      if (controller.signal.aborted || activeWorkspaceRef.current !== requestWsId) {
        return;
      }
      triggerBrowserBlobDownload(blob, filename || `attendance-adjustments-${new Date().toISOString().slice(0, 10)}.csv`);
    } catch (err: any) {
      if (isRequestAborted(err) || controller.signal.aborted || activeWorkspaceRef.current !== requestWsId) {
        return;
      }
      onError(err?.message || 'Unable to export ledger CSV.');
    } finally {
      if (exportAbortRef.current === controller) {
        exportAbortRef.current = null;
      }
      exportingRef.current = false;
      setExporting(false);
    }
  };

  const handleConfirmReverse = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reverseTarget || !reverseReason.trim()) return;
    setBusy(true);
    try {
      const res = await hrApi.reverseAdjustmentEntry(workspaceId, reverseTarget.id, reverseReason.trim());
      onSuccess(
        res?.status === 'PENDING_APPROVAL'
          ? 'Reversal sent for approval. Attendance changes once another approver confirms it.'
          : 'Compensating reversal entry recorded in ledger.',
      );
      setReverseTarget(null);
      setReverseReason('');
      await loadLedger();
    } catch (err: any) {
      onError(err?.message || 'Reversal failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Shield className="h-4 w-4" />
              Immutable Adjustment Ledger &amp; Reversals
            </CardTitle>
            <CardDescription>
              Append-only audit trail across manual edits, bulk jobs, imports, regularizations, disputes, and compensating reversals.
            </CardDescription>
          </div>
          <div className="flex flex-wrap gap-2 items-center">
            {employees.length > 0 && (
              <select
                aria-label="Filter adjustment employee"
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
                className="h-9 rounded-md border border-input bg-background px-2 text-xs max-w-[180px]"
              >
                <option value="">All Employees</option>
                {employees.map((emp) => (
                  <option key={emp.id} value={emp.id}>
                    {emp.fullName || emp.name || emp.employeeCode || emp.id}
                  </option>
                ))}
              </select>
            )}
            <Input
              aria-label="Filter adjustment from date"
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="h-9 w-[135px] text-xs"
            />
            <Input
              aria-label="Filter adjustment to date"
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="h-9 w-[135px] text-xs"
            />
            <select
              aria-label="Filter adjustment source"
              value={source}
              onChange={(e) => setSource(e.target.value)}
              className="h-9 rounded-md border border-input bg-background px-2 text-xs"
            >
              <option value="ALL">All Sources</option>
              <option value="MANUAL">Manual</option>
              <option value="BULK">Bulk</option>
              <option value="IMPORT">Import</option>
              <option value="REGULARIZATION">Regularization</option>
              <option value="DISPUTE">Dispute</option>
              <option value="SUPERVISOR">Supervisor Crew</option>
              <option value="REVERSAL">Compensating Reversal</option>
            </select>
            <Button type="button" size="sm" variant="outline" disabled={exporting} onClick={handleExportCsv}>
              <Download className="h-3.5 w-3.5 mr-1.5" />
              {exporting ? 'Exporting...' : 'Export CSV'}
            </Button>
          </div>
        </div>
      </CardHeader>

      <CardContent className="p-0 overflow-x-auto">
        <table className="w-full text-xs tabular-nums">
          <thead className="bg-muted/40 border-b border-border text-left">
            <tr>
              <th className="py-2 px-3 font-medium">Employee</th>
              <th className="py-2 px-3 font-medium">Date</th>
              <th className="py-2 px-3 font-medium">Source</th>
              <th className="py-2 px-3 font-medium">Delta</th>
              <th className="py-2 px-3 font-medium">Reason</th>
              <th className="py-2 px-3 font-medium">Recorded</th>
              <th className="py-2 px-3 font-medium text-right">Action</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {loading ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-muted-foreground">Loading immutable ledger...</td>
              </tr>
            ) : entries.length === 0 ? (
              <tr>
                <td colSpan={7} className="py-8 text-center text-muted-foreground">No adjustments logged yet.</td>
              </tr>
            ) : (
              entries.map((entry) => (
                <tr key={entry.id} className="hover:bg-muted/20">
                  <td className="py-2 px-3 font-medium">
                    {entry.employee?.fullName || entry.employeeId} ({entry.employee?.employeeCode || ''})
                  </td>
                  <td className="py-2 px-3">{entry.dateKey}</td>
                  <td className="py-2 px-3">
                    <Badge variant={entry.source === 'REVERSAL' ? 'secondary' : 'outline'}>{entry.source}</Badge>
                  </td>
                  <td className="py-2 px-3">
                    {entry.deltaSummary
                      ? `${entry.deltaSummary.workMinutesDelta ?? 0}m · ${entry.deltaSummary.payableUnitsDelta ?? 0}u`
                      : entry.afterSnapshot?.status || '—'}
                  </td>
                  <td className="py-2 px-3 text-muted-foreground max-w-xs truncate">{entry.reason || '—'}</td>
                  <td className="py-2 px-3 text-muted-foreground">{new Date(entry.createdAt).toLocaleString()}</td>
                  <td className="py-2 px-3 text-right">
                    {canApprove && entry.source !== 'REVERSAL' && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setReverseTarget(entry)}
                      >
                        <RotateCcw className="h-3.5 w-3.5 mr-1" />
                        Reverse
                      </Button>
                    )}
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </CardContent>

      <Dialog
        open={Boolean(reverseTarget)}
        onClose={() => setReverseTarget(null)}
        title="Create Compensating Reversal"
        description="Original adjustment history remains preserved. A new REVERSAL ledger entry will restore the prior snapshot."
      >
        <form onSubmit={handleConfirmReverse} className="space-y-3 text-xs">
          <p className="text-muted-foreground">
            Reversing adjustment for <strong>{reverseTarget?.employee?.fullName}</strong> on <strong>{reverseTarget?.dateKey}</strong>.
          </p>
          <div>
            <label htmlFor="rev-reason" className="block font-medium mb-1">Compensating Reversal Reason</label>
            <Input
              id="rev-reason"
              required
              placeholder="Explain why prior adjustment is being reversed..."
              value={reverseReason}
              onChange={(e) => setReverseReason(e.target.value)}
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setReverseTarget(null)}>Cancel</Button>
            <Button type="submit" disabled={busy || !reverseReason.trim()}>
              {busy ? 'Reversing...' : 'Record Reversal'}
            </Button>
          </div>
        </form>
      </Dialog>
    </Card>
  );
}
