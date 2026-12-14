'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { hrmsApi, type HrmsPolicyDetail } from '@/lib/api/hrms.api';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';

/** Rounding differences between browsers when deciding that the end is on screen. */
const END_TOLERANCE = 16;

/**
 * Shows the complete text of one policy version and records the acknowledgment for exactly that version.
 * The button opens only after the text was loaded and its end was on screen.
 */
export function PolicyReaderDialog({
  workspaceId,
  policyId,
  onClose,
  onAcknowledged,
}: {
  workspaceId: string;
  policyId: string | null;
  onClose: () => void;
  onAcknowledged: (policy: HrmsPolicyDetail) => void;
}) {
  const [policy, setPolicy] = useState<HrmsPolicyDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [readToEnd, setReadToEnd] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const body = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setPolicy(null);
    setError(null);
    setReadToEnd(false);
    if (!policyId) return;
    let active = true;
    hrmsApi
      .getWorkforcePolicy(workspaceId, policyId)
      .then((p) => active && setPolicy(p))
      .catch((err: any) => active && setError(err?.message || 'The policy could not be loaded.'));
    return () => {
      active = false;
    };
  }, [workspaceId, policyId, attempt]);

  const checkEnd = useCallback(() => {
    const el = body.current;
    if (el && el.scrollTop + el.clientHeight >= el.scrollHeight - END_TOLERANCE) setReadToEnd(true);
  }, []);
  useEffect(() => {
    if (policy) checkEnd();
  }, [policy, checkEnd]);

  const acknowledge = async () => {
    if (!policy || !readToEnd) return;
    setBusy(true);
    setError(null);
    try {
      await hrmsApi.acknowledgeWorkforcePolicy(workspaceId, policy.id, {
        policyVersion: policy.version,
        contentHash: policy.contentHash,
      });
      onAcknowledged(policy);
    } catch (err: any) {
      setError(err?.message || 'The acknowledgment was not saved.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={Boolean(policyId)}
      onClose={onClose}
      title={policy?.title || 'Policy'}
      description={policy ? `Version ${policy.version} · Effective ${policy.effectiveFrom.slice(0, 10)}` : undefined}
      className="max-w-2xl"
    >
      <div className="space-y-4 p-5">
        {error && (
          <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
            <span>{error}</span>
            {!policy && (
              <Button type="button" size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>
                Try again
              </Button>
            )}
          </div>
        )}
        {!policy && !error && <div className="h-48 animate-pulse rounded-lg bg-muted/40" aria-label="Loading policy" />}
        {policy && (
          <>
            {policy.summary && <p className="text-sm text-muted-foreground">{policy.summary}</p>}
            {policy.hasContent ? (
              <div
                ref={body}
                onScroll={checkEnd}
                tabIndex={0}
                role="region"
                aria-label={`Full text of ${policy.title}`}
                className="max-h-[50vh] overflow-y-auto whitespace-pre-wrap rounded-lg border border-border bg-surface p-4 text-sm leading-relaxed text-foreground"
              >
                {policy.content}
              </div>
            ) : (
              <p className="text-sm text-destructive">This policy has no text yet, so it cannot be acknowledged. Ask HR to publish it again.</p>
            )}
          </>
        )}
        <div className="flex items-center justify-end gap-2">
          {policy?.acknowledgedByMe && (
            <span className="mr-auto inline-flex items-center gap-1.5 text-sm text-success">
              <CheckCircle2 className="h-4 w-4" /> Acknowledged{policy.myAcknowledgedAt ? ` on ${policy.myAcknowledgedAt.slice(0, 10)}` : ''}
            </span>
          )}
          <Button type="button" variant="outline" onClick={onClose}>
            Close
          </Button>
          {policy?.canAcknowledge && (
            <Button type="button" onClick={() => void acknowledge()} loading={busy} disabled={!readToEnd}>
              {readToEnd ? 'I have read and acknowledge' : 'Scroll to the end to acknowledge'}
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}
