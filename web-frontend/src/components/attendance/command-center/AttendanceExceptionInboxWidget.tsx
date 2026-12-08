'use client';

import React, { useState } from 'react';
import {
  AlertOctagon,
  Check,
  Clock,
  Eye,
  Inbox,
  ShieldAlert,
  Wrench,
  X,
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import {
  AttendanceCommandCapabilities,
  AttendanceExceptionInboxResponse,
  AttendanceExceptionItem,
} from '@/lib/api/hr.api';

interface Props {
  data: AttendanceExceptionInboxResponse | null | undefined;
  capabilities?: AttendanceCommandCapabilities | null;
  categoryFilter: string;
  severityFilter: string;
  loading?: boolean;
  onFilterChange: (patch: { category?: string; severity?: string }) => void;
  onInspectEmployee: (employeeId: string, dateKey?: string) => void;
  onDecideRegularization?: (requestId: string, decision: 'APPROVE' | 'REJECT', comment: string) => Promise<void>;
  onDecideVerification?: (reviewId: string, decision: 'APPROVE' | 'REJECT', reason: string) => Promise<void>;
  onResolveDiscrepancy?: (recordId: string, resolutionStatus: 'RESOLVED' | 'WAIVED', note: string) => Promise<void>;
}

const SEV_VARIANT: Record<string, 'destructive' | 'warning' | 'secondary' | 'outline'> = {
  CRITICAL: 'destructive',
  HIGH: 'destructive',
  MEDIUM: 'warning',
  LOW: 'secondary',
};

export function AttendanceExceptionInboxWidget({
  data,
  capabilities,
  categoryFilter,
  severityFilter,
  loading,
  onFilterChange,
  onInspectEmployee,
  onDecideRegularization,
  onDecideVerification,
  onResolveDiscrepancy,
}: Props) {
  const [activeActionKey, setActiveActionKey] = useState<string | null>(null);
  const [noteInput, setNoteInput] = useState('');
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const items = data?.items || [];
  const sevCounts = data?.countsBySeverity || { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
  const categories = Object.entries(data?.countsByCategory || {}).sort((a, b) => b[1] - a[1]);

  const submitQuickDecision = async (item: AttendanceExceptionItem, kind: 'APPROVE' | 'REJECT' | 'RESOLVE' | 'WAIVE') => {
    setBusyKey(item.exceptionKey);
    try {
      const reason = noteInput.trim() || (kind === 'REJECT' ? 'Rejected after supervisor review' : 'Reviewed and approved in Command Center');
      if (item.reviewId && onDecideVerification && (kind === 'APPROVE' || kind === 'REJECT')) {
        await onDecideVerification(item.reviewId, kind, reason);
      } else if (item.requestId && onDecideRegularization && (kind === 'APPROVE' || kind === 'REJECT')) {
        await onDecideRegularization(item.requestId, kind, reason);
      } else if (item.recordId && onResolveDiscrepancy && (kind === 'RESOLVE' || kind === 'WAIVE')) {
        await onResolveDiscrepancy(item.recordId, kind === 'RESOLVE' ? 'RESOLVED' : 'WAIVED', reason);
      }
      setActiveActionKey(null);
      setNoteInput('');
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <Card className="h-full flex flex-col">
      <CardHeader className="pb-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <Inbox className="w-4 h-4 text-primary" />
            Exception &amp; Action Inbox
          </CardTitle>
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {(['ALL', 'CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const).map((sev) => {
              const selected = (severityFilter || 'ALL') === sev;
              const cnt = sev === 'ALL' ? data?.totalUnfiltered ?? data?.total ?? 0 : sevCounts[sev] ?? 0;
              return (
                <button
                  key={sev}
                  type="button"
                  onClick={() => onFilterChange({ severity: sev })}
                  className={`h-6 px-2 rounded-md border font-medium tabular-nums transition-colors ${
                    selected
                      ? 'bg-primary text-primary-foreground border-primary'
                      : 'bg-background text-muted-foreground border-border hover:text-foreground'
                  }`}
                >
                  {sev === 'ALL' ? 'All' : sev.charAt(0) + sev.slice(1).toLowerCase()} ({cnt})
                </button>
              );
            })}
          </div>
        </div>

        {categories.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
            <button
              type="button"
              onClick={() => onFilterChange({ category: 'ALL' })}
              className={`shrink-0 h-6 px-2 rounded-md border text-[11px] font-medium ${
                (categoryFilter || 'ALL') === 'ALL'
                  ? 'bg-surface-active text-foreground border-border-strong'
                  : 'bg-transparent text-muted-foreground border-border hover:text-foreground'
              }`}
            >
              All categories
            </button>
            {categories.map(([cat, count]) => {
              const selected = categoryFilter === cat;
              return (
                <button
                  key={cat}
                  type="button"
                  onClick={() => onFilterChange({ category: cat })}
                  className={`shrink-0 h-6 px-2 rounded-md border text-[11px] font-medium tabular-nums ${
                    selected
                      ? 'bg-surface-active text-foreground border-border-strong'
                      : 'bg-transparent text-muted-foreground border-border hover:text-foreground'
                  }`}
                >
                  {cat.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase())} ({count})
                </button>
              );
            })}
          </div>
        )}
      </CardHeader>

      <CardContent className="flex-1 pt-0">
        {items.length === 0 ? (
          <div className="py-10 text-center border border-dashed border-border rounded-lg text-xs text-muted-foreground">
            {loading ? 'Scanning exceptions...' : 'Zero unresolved attendance exceptions in this filter window.'}
          </div>
        ) : (
          <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
            {items.map((item) => {
              const isActionOpen = activeActionKey === item.exceptionKey;
              const isBusy = busyKey === item.exceptionKey;
              const canDecideRev = Boolean(item.reviewId && capabilities?.canDecideVerification && onDecideVerification);
              const canDecideReg = Boolean(item.requestId && capabilities?.canDecideCorrection && onDecideRegularization);
              const canResolveDisc = Boolean(item.recordId && !item.reviewId && !item.requestId && capabilities?.canResolveDiscrepancy && onResolveDiscrepancy);

              return (
                <div
                  key={item.exceptionKey}
                  className="p-3 rounded-lg border border-border bg-surface space-y-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Badge variant={SEV_VARIANT[item.severity] || 'secondary'} className="gap-1">
                          <AlertOctagon className="w-3 h-3" /> {item.severity.toLowerCase()}
                        </Badge>
                        <span className="text-xs font-semibold text-foreground">{item.employeeName}</span>
                        {item.employeeCode && (
                          <span className="text-[11px] text-muted-foreground tabular-nums">{item.employeeCode}</span>
                        )}
                        <span className="text-[11px] text-muted-foreground tabular-nums inline-flex items-center gap-1">
                          <Clock className="w-3 h-3" /> {item.dateKey} · {item.ageHours}h old
                        </span>
                      </div>
                      <p className="text-xs text-muted-foreground">{item.reason}</p>
                      <div className="text-[11px] text-muted-foreground/80">
                        {item.departmentName || 'No dept'}
                        {item.branchName ? ` · ${item.branchName}` : ''}
                        {item.reportingManagerName ? ` · Mgr: ${item.reportingManagerName}` : ''}
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => onInspectEmployee(item.employeeId, item.dateKey)}
                      >
                        <Eye className="w-3.5 h-3.5" />
                        Inspect
                      </Button>

                      {(canDecideRev || canDecideReg || canResolveDisc) && (
                        <Button
                          type="button"
                          variant={isActionOpen ? 'secondary' : 'outline'}
                          size="sm"
                          onClick={() => {
                            setActiveActionKey(isActionOpen ? null : item.exceptionKey);
                            setNoteInput('');
                          }}
                        >
                          {canDecideRev ? (
                            <>
                              <ShieldAlert className="w-3.5 h-3.5" /> Review
                            </>
                          ) : canDecideReg ? (
                            'Decide'
                          ) : (
                            <>
                              <Wrench className="w-3.5 h-3.5" /> Resolve
                            </>
                          )}
                        </Button>
                      )}
                    </div>
                  </div>

                  {isActionOpen && (
                    <div className="pt-2 border-t border-border flex flex-wrap items-center gap-2">
                      <label htmlFor={`ex-note-${item.exceptionKey}`} className="sr-only">Resolution note</label>
                      <input
                        id={`ex-note-${item.exceptionKey}`}
                        type="text"
                        value={noteInput}
                        onChange={(e) => setNoteInput(e.target.value)}
                        placeholder="Decision note or audit reason..."
                        className="flex-1 min-w-[180px] h-8 px-2.5 text-xs bg-background border border-border rounded-lg text-foreground"
                      />
                      {(canDecideRev || canDecideReg) && (
                        <>
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            loading={isBusy}
                            onClick={() => submitQuickDecision(item, 'APPROVE')}
                          >
                            <Check className="w-3.5 h-3.5" />
                            Approve
                          </Button>
                          <Button
                            type="button"
                            variant="destructive"
                            size="sm"
                            loading={isBusy}
                            onClick={() => submitQuickDecision(item, 'REJECT')}
                          >
                            <X className="w-3.5 h-3.5" />
                            Reject
                          </Button>
                        </>
                      )}
                      {canResolveDisc && (
                        <>
                          <Button
                            type="button"
                            variant="primary"
                            size="sm"
                            loading={isBusy}
                            onClick={() => submitQuickDecision(item, 'RESOLVE')}
                          >
                            <Check className="w-3.5 h-3.5" />
                            Mark resolved
                          </Button>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            loading={isBusy}
                            onClick={() => submitQuickDecision(item, 'WAIVE')}
                          >
                            Waive
                          </Button>
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
