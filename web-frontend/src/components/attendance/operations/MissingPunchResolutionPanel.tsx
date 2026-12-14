'use client';

import React, { useEffect, useState } from 'react';
import { Clock, Check, MessageSquare, FileEdit } from 'lucide-react';
import { hrApi, type MissingPunchQueueItem } from '@/lib/api/hr.api';
import { wallTimeOf, wallTimeToUtcIso } from '@/lib/attendance/wallTime';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Badge } from '@/components/ui/Badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';

export interface MissingPunchResolutionPanelProps {
  workspaceId: string;
  canApprove: boolean;
  onSuccess: (msg: string) => void;
  onError: (msg: string) => void;
}

const CATEGORIES = [
  'ALL',
  'MISSING_CHECK_IN',
  'MISSING_CHECK_OUT',
  'UNCLOSED_BREAK',
  'OVERLAPPING_SESSIONS',
  'INCOMPLETE_SPLIT_SEGMENT',
  'CONFLICTING_TIMESTAMPS',
  'UNSYNCED_OFFLINE',
  'BIOMETRIC_MAPPING_FAILURE',
  'SHIFT_MISMATCH',
] as const;

export function MissingPunchResolutionPanel({
  workspaceId,
  canApprove,
  onSuccess,
  onError,
}: MissingPunchResolutionPanelProps) {
  const [category, setCategory] = useState<string>('ALL');
  const [items, setItems] = useState<MissingPunchQueueItem[]>([]);
  const [notesByRecord, setNotesByRecord] = useState<Record<string, string>>({});
  const [timesByRecord, setTimesByRecord] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadQueue = async () => {
    setLoading(true);
    try {
      const res = await hrApi.getMissingPunchQueue(workspaceId, { category });
      setItems(res.items || []);
    } catch (err: any) {
      onError(err?.message || 'Unable to load missing punch queue.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadQueue();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId, category]);

  const handleAction = async (
    item: MissingPunchQueueItem,
    action: 'APPLY_FIX' | 'REQUEST_CLARIFICATION' | 'SUBMIT_REGULARIZATION',
  ) => {
    const note = (notesByRecord[item.recordId] || '').trim() || 'Resolved via missing punch resolution center';
    const missesCheckIn = !item.checkInAt;
    const timezone = item.timezone || null;
    const typed = timesByRecord[item.recordId];
    const punchAt = wallTimeToUtcIso(item.dateKey, typed, timezone, missesCheckIn ? null : item.checkInAt);
    if (action !== 'REQUEST_CLARIFICATION' && !punchAt && (missesCheckIn || !item.checkOutAt)) {
      onError(`Enter the ${missesCheckIn ? 'check-in' : 'check-out'} time of ${item.employeeCode}. The shift time is only a suggestion.`);
      return;
    }
    setBusyId(item.recordId);
    try {
      const res = await hrApi.resolveMissingPunch(workspaceId, item.recordId, {
        action,
        checkInAt: action !== 'REQUEST_CLARIFICATION' && missesCheckIn ? punchAt : undefined,
        checkOutAt: action !== 'REQUEST_CLARIFICATION' && !missesCheckIn ? punchAt : undefined,
        note,
      });
      const outcome = res?.status === 'PENDING_APPROVAL' ? 'sent for approval' : action === 'REQUEST_CLARIFICATION' ? 'sent back to the employee' : 'resolved';
      onSuccess(`Missing punch ${outcome} (${item.employeeCode}).`);
      await loadQueue();
    } catch (err: any) {
      onError(err?.message || 'Action failed.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <CardTitle className="text-base flex items-center gap-2">
              <Clock className="h-4 w-4" />
              Smart Missing Punch &amp; Anomaly Resolution Queue
            </CardTitle>
            <CardDescription>
              Shift-window hints are marked clearly as suggestions only and never modify punches until reviewed and saved.
            </CardDescription>
          </div>
          <select
            aria-label="Filter missing punch category"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
            className="h-9 rounded-md border border-input bg-background px-2 text-xs"
          >
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>{c === 'ALL' ? 'All Anomaly Categories' : c.replace(/_/g, ' ')}</option>
            ))}
          </select>
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        {loading ? (
          <p className="text-xs text-muted-foreground py-6 text-center">Scanning attendance logs for open sessions &amp; anomalies...</p>
        ) : items.length === 0 ? (
          <p className="text-xs text-muted-foreground py-8 text-center">No unresolved missing punches or open session anomalies in range.</p>
        ) : (
          <div className="space-y-2.5" style={{ contentVisibility: 'auto', containIntrinsicSize: 'auto 320px' }}>
            {items.map((item) => {
              const suggestedTime = wallTimeOf(
                item.checkInAt ? item.suggestion.suggestedCheckOutAt : item.suggestion.suggestedCheckInAt,
                item.timezone,
              );
              return (
                <div key={item.recordId} className="rounded-lg border border-border p-3 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-foreground">
                        {item.fullName} ({item.employeeCode})
                      </span>
                      <Badge variant="outline">{item.dateKey}</Badge>
                      <Badge variant="secondary">{item.suggestion.category.replace(/_/g, ' ')}</Badge>
                      {item.isAccountless && <Badge variant="outline">Accountless Worker</Badge>}
                    </div>
                    <span className="text-[11px] text-muted-foreground tabular-nums">
                      In: {item.checkInAt ? wallTimeOf(item.checkInAt, item.timezone) : '--:--'} · Out:{' '}
                      {item.checkOutAt ? wallTimeOf(item.checkOutAt, item.timezone) : '--:--'}
                    </span>
                  </div>

                  <p className="text-[11px] text-muted-foreground bg-muted/30 rounded px-2 py-1">
                    <strong>Suggested Only (Not Saved):</strong> {item.suggestion.basis}{' '}
                    {suggestedTime && (
                      <button
                        type="button"
                        className="tabular-nums font-medium underline underline-offset-2"
                        onClick={() => setTimesByRecord((p) => ({ ...p, [item.recordId]: suggestedTime }))}
                      >
                        Use {suggestedTime}
                      </button>
                    )}
                    {item.pendingRequestId && <span className="ml-2">A correction is already waiting for a decision.</span>}
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-center">
                    <Input
                      type="time"
                      aria-label={`${item.checkInAt ? 'Check-out' : 'Check-in'} time of ${item.employeeCode}${item.timezone ? ` in ${item.timezone}` : ''}`}
                      className="md:col-span-4 h-8 text-xs"
                      value={timesByRecord[item.recordId] ?? ''}
                      onChange={(e) => setTimesByRecord((p) => ({ ...p, [item.recordId]: e.target.value }))}
                    />
                    <Input
                      aria-label={`Resolution note for ${item.employeeCode}`}
                      className="md:col-span-4 h-8 text-xs"
                      placeholder="Clarification note or audit reason..."
                      value={notesByRecord[item.recordId] ?? ''}
                      onChange={(e) => setNotesByRecord((p) => ({ ...p, [item.recordId]: e.target.value }))}
                    />
                    <div className="md:col-span-4 flex flex-wrap justify-end gap-1.5">
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busyId === item.recordId}
                        onClick={() => handleAction(item, 'REQUEST_CLARIFICATION')}
                      >
                        <MessageSquare className="h-3.5 w-3.5 mr-1" />
                        Clarify
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        disabled={busyId === item.recordId}
                        onClick={() => handleAction(item, 'SUBMIT_REGULARIZATION')}
                      >
                        <FileEdit className="h-3.5 w-3.5 mr-1" />
                        Regularize
                      </Button>
                      {canApprove && (
                        <Button
                          type="button"
                          size="sm"
                          disabled={busyId === item.recordId}
                          onClick={() => handleAction(item, 'APPLY_FIX')}
                        >
                          <Check className="h-3.5 w-3.5 mr-1" />
                          Apply Fix
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
