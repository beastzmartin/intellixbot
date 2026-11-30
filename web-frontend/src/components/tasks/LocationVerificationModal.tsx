'use client';

import React, { useEffect, useId, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  MapPin,
  Navigation,
  ShieldAlert,
  ShieldCheck,
  XCircle,
} from 'lucide-react';
import { NativeModalDialog } from './NativeModalDialog';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { TaskItem, tasksApi } from '@/lib/api/tasks.api';

interface LocationVerificationModalProps {
  open: boolean;
  onClose: () => void;
  task: TaskItem | null;
  canApproveException?: boolean;
  onVerifiedOrUpdated?: (taskUpdate?: Record<string, any>) => void;
}

const STATUS_BADGE_MAP: Record<
  string,
  { label: string; variant: 'success' | 'warning' | 'destructive' | 'secondary' }
> = {
  VERIFIED: { label: 'Verified On-Site', variant: 'success' },
  EXCEPTION_APPROVED: { label: 'Exception Approved', variant: 'success' },
  OUTSIDE_RADIUS: { label: 'Outside Allowed Radius', variant: 'destructive' },
  LOW_ACCURACY: { label: 'Low GPS Accuracy', variant: 'warning' },
  PERMISSION_DENIED: { label: 'Permission Denied', variant: 'destructive' },
  FAILED: { label: 'Verification Failed', variant: 'destructive' },
  EXCEPTION_REQUESTED: { label: 'Exception Pending Review', variant: 'warning' },
  EXCEPTION_REJECTED: { label: 'Exception Rejected', variant: 'destructive' },
  PENDING: { label: 'Verification Required', variant: 'secondary' },
};

/**
 * Guided on-site GPS check-in modal using a one-shot browser geolocation request,
 * explicit privacy notice, server-authoritative Haversine verification, and supervisor
 * exception request / review workflow.
 */
export function LocationVerificationModal({
  open,
  onClose,
  task,
  canApproveException = false,
  onVerifiedOrUpdated,
}: LocationVerificationModalProps) {
  const baseId = useId();
  const [capturing, setCapturing] = useState(false);
  const [submittingException, setSubmittingException] = useState(false);
  const [reviewingException, setReviewingException] = useState(false);
  const [latestResult, setLatestResult] = useState<any | null>(null);
  const [history, setHistory] = useState<any[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showExceptionForm, setShowExceptionForm] = useState(false);
  const [exceptionReason, setExceptionReason] = useState('');
  const [reviewNote, setReviewNote] = useState('');

  const locationConfig = useMemo(() => {
    const raw = (task as any)?.locationVerificationConfig;
    if (!raw) return {};
    if (typeof raw === 'string') {
      try {
        return JSON.parse(raw);
      } catch {
        return {};
      }
    }
    return raw;
  }, [task]);

  const currentStatus =
    latestResult?.status || (task as any)?.locationVerificationStatus || 'PENDING';
  const badgeMeta = STATUS_BADGE_MAP[currentStatus] || STATUS_BADGE_MAP.PENDING;

  useEffect(() => {
    if (!open || !task?.id) return;
    setErrorMessage(null);
    setLatestResult(null);
    setShowExceptionForm(false);
    setExceptionReason('');
    setReviewNote('');
    setLoadingHistory(true);
    tasksApi
      .listLocationVerifications(task.id)
      .then((rows) => {
        setHistory(Array.isArray(rows) ? rows : []);
        if (Array.isArray(rows) && rows.length > 0) {
          setLatestResult(rows[0]);
        }
      })
      .catch(() => setHistory([]))
      .finally(() => setLoadingHistory(false));
  }, [open, task?.id]);

  const handleCaptureAndVerify = async () => {
    if (!task?.id) return;
    setErrorMessage(null);

    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      try {
        const res = await tasksApi.verifyTaskLocation(task.id, {
          failureReason: 'Browser geolocation API unavailable on this device.',
          deviceSource: 'WEB',
        });
        setLatestResult(res);
        setHistory((prev) => [res, ...prev]);
        onVerifiedOrUpdated?.(res);
      } catch (err: any) {
        setErrorMessage(err?.message || 'Geolocation unavailable on this device.');
      }
      return;
    }

    setCapturing(true);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        try {
          const res = await tasksApi.verifyTaskLocation(task.id, {
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracyMeters: pos.coords.accuracy,
            capturedAt: new Date(pos.timestamp || Date.now()).toISOString(),
            deviceSource: 'WEB',
          });
          setLatestResult(res);
          setHistory((prev) => [res, ...prev]);
          onVerifiedOrUpdated?.(res);
        } catch (err: any) {
          setErrorMessage(err?.message || 'Failed to verify captured location with server.');
        } finally {
          setCapturing(false);
        }
      },
      async (geoError) => {
        try {
          const permissionDenied = geoError.code === 1;
          const res = await tasksApi.verifyTaskLocation(task.id, {
            permissionDenied,
            failureReason: geoError.message || 'Unable to capture device GPS signal.',
            deviceSource: 'WEB',
          });
          setLatestResult(res);
          setHistory((prev) => [res, ...prev]);
          onVerifiedOrUpdated?.(res);
        } catch (err: any) {
          setErrorMessage(err?.message || geoError.message || 'Failed to capture location.');
        } finally {
          setCapturing(false);
        }
      },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 0 },
    );
  };

  const handleRequestException = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!task?.id || !exceptionReason.trim()) return;
    setSubmittingException(true);
    setErrorMessage(null);
    try {
      const res = await tasksApi.requestLocationException(task.id, exceptionReason.trim());
      setLatestResult(res);
      setHistory((prev) => [res, ...prev]);
      setShowExceptionForm(false);
      setExceptionReason('');
      onVerifiedOrUpdated?.(res);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to submit exception request.');
    } finally {
      setSubmittingException(false);
    }
  };

  const handleReviewException = async (decision: 'APPROVE' | 'REJECT') => {
    if (!task?.id) return;
    setReviewingException(true);
    setErrorMessage(null);
    try {
      const res = await tasksApi.reviewLocationException(task.id, {
        decision,
        note: reviewNote.trim() || undefined,
      });
      setLatestResult(res);
      setHistory((prev) => prev.map((row) => (row.id === res.id ? res : row)));
      setReviewNote('');
      onVerifiedOrUpdated?.(res);
    } catch (err: any) {
      setErrorMessage(err?.message || 'Unable to record supervisor exception decision.');
    } finally {
      setReviewingException(false);
    }
  };

  const targetLat = Number(locationConfig.latitude ?? locationConfig.targetLatitude);
  const targetLon = Number(locationConfig.longitude ?? locationConfig.targetLongitude);
  const hasTargetCoords = !Number.isNaN(targetLat) && !Number.isNaN(targetLon);
  const allowedRadius = Number(locationConfig.radiusMeters || 100);
  const passed = currentStatus === 'VERIFIED' || currentStatus === 'EXCEPTION_APPROVED';

  return (
    <NativeModalDialog
      open={open}
      onClose={onClose}
      title={
        <span className="inline-flex items-center gap-2">
          <MapPin className="h-4 w-4 text-primary" aria-hidden="true" />
          On-Site Location Verification
        </span>
      }
      description={
        task
          ? `Required before completing "${task.title}"`
          : 'Confirm physical arrival inside the configured site radius.'
      }
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            Close
          </Button>
          {!passed ? (
            <Button
              type="button"
              variant="primary"
              disabled={capturing}
              onClick={() => void handleCaptureAndVerify()}
            >
              {capturing ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Navigation className="h-4 w-4" aria-hidden="true" />
              )}
              {capturing ? 'Reading GPS...' : 'Verify My Location Now'}
            </Button>
          ) : null}
        </>
      }
    >
      {/* Privacy Disclosure (one-time foreground check only) */}
      <div className="rounded-xl border border-primary/20 bg-primary/5 p-3 text-xs text-foreground">
        <p className="font-medium">Why we request your location</p>
        <p className="mt-0.5 text-muted-foreground">
          Clicking &ldquo;Verify My Location Now&rdquo; checks your GPS coordinates once (never tracked in the
          background) and records distance against this task&apos;s site geofence.
        </p>
      </div>

      {/* Site Target Details */}
      <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-semibold text-foreground">
            {locationConfig.locationLabel || locationConfig.address || 'Configured Task Site'}
          </span>
          <Badge variant={badgeMeta.variant}>{badgeMeta.label}</Badge>
        </div>
        {locationConfig.address ? (
          <p className="text-muted-foreground">{locationConfig.address}</p>
        ) : null}
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
          <span>
            Coordinates:{' '}
            {hasTargetCoords ? `${targetLat.toFixed(5)}, ${targetLon.toFixed(5)}` : 'Not pinned yet'}
          </span>
          <span>Allowed Radius: {allowedRadius}m</span>
          <span>Max Accuracy: ±{locationConfig.maxAccuracyMeters || 250}m</span>
        </div>
        {locationConfig.instructions ? (
          <p className="rounded-lg bg-surface px-2.5 py-1.5 text-[11px] text-foreground border border-border">
            Instructions: {locationConfig.instructions}
          </p>
        ) : null}
      </div>

      {errorMessage ? (
        <div
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-destructive/30 bg-destructive/10 p-3 text-xs text-destructive"
        >
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{errorMessage}</span>
        </div>
      ) : null}

      {/* Latest Verification Outcome */}
      {latestResult ? (
        <div
          role="status"
          aria-live="polite"
          className={`rounded-xl border p-3.5 text-xs space-y-2 ${
            passed
              ? 'border-success/30 bg-success/10 text-foreground'
              : 'border-warning/40 bg-warning/10 text-foreground'
          }`}
        >
          <div className="flex items-center gap-2 font-semibold">
            {passed ? (
              <CheckCircle2 className="h-4 w-4 text-success shrink-0" aria-hidden="true" />
            ) : currentStatus === 'PERMISSION_DENIED' || currentStatus === 'OUTSIDE_RADIUS' ? (
              <ShieldAlert className="h-4 w-4 text-destructive shrink-0" aria-hidden="true" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-warning shrink-0" aria-hidden="true" />
            )}
            <span>{badgeMeta.label}</span>
          </div>

          <p className="text-muted-foreground">
            {latestResult.message ||
              (latestResult.status === 'OUTSIDE_RADIUS'
                ? `Measured ${Math.round(latestResult.distanceMeters || 0)}m away from the pinned site (allowed radius: ${latestResult.allowedRadiusMeters || allowedRadius}m).`
                : latestResult.exceptionReason || 'Latest check recorded.')}
          </p>

          <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted-foreground">
            {latestResult.distanceMeters !== null && latestResult.distanceMeters !== undefined ? (
              <span>Distance: {Math.round(latestResult.distanceMeters)}m</span>
            ) : null}
            {latestResult.accuracyMeters !== null && latestResult.accuracyMeters !== undefined ? (
              <span>GPS Accuracy: ±{Math.round(latestResult.accuracyMeters)}m</span>
            ) : null}
            {latestResult.capturedAt ? (
              <span>Checked: {new Date(latestResult.capturedAt).toLocaleString()}</span>
            ) : null}
          </div>

          {currentStatus === 'PERMISSION_DENIED' ? (
            <p className="text-[11px] text-foreground">
              Enable location permissions for this site in your browser&apos;s address bar settings, then click
              &ldquo;Verify My Location Now&rdquo; again — or request a supervisor exception below.
            </p>
          ) : null}
          {currentStatus === 'LOW_ACCURACY' ? (
            <p className="text-[11px] text-foreground">
              Move near an open doorway or outdoor entrance with High Accuracy GPS enabled and retry.
            </p>
          ) : null}
        </div>
      ) : null}

      {/* Supervisor Exception Approval Bar */}
      {currentStatus === 'EXCEPTION_REQUESTED' && canApproveException ? (
        <div className="rounded-xl border border-primary/30 bg-surface p-3.5 space-y-2.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-foreground">
            <ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />
            Supervisor Exception Review
          </div>
          {latestResult?.exceptionReason ? (
            <p className="rounded-lg bg-muted/40 p-2 text-muted-foreground">
              Employee reason: &ldquo;{latestResult.exceptionReason}&rdquo;
            </p>
          ) : null}
          <div>
            <label htmlFor={`${baseId}-review-note`} className="mb-1 block text-xs font-medium">
              Review note (optional)
            </label>
            <input
              id={`${baseId}-review-note`}
              type="text"
              value={reviewNote}
              onChange={(e) => setReviewNote(e.target.value)}
              placeholder="e.g. Verified via gate sign-in sheet"
              className="h-9 w-full rounded-lg border border-input-border bg-input px-3 text-xs"
            />
          </div>
          <div className="flex items-center gap-2">
            <Button
              type="button"
              size="sm"
              disabled={reviewingException}
              onClick={() => void handleReviewException('APPROVE')}
            >
              Approve Exception
            </Button>
            <Button
              type="button"
              size="sm"
              variant="destructive"
              disabled={reviewingException}
              onClick={() => void handleReviewException('REJECT')}
            >
              Reject Exception
            </Button>
          </div>
        </div>
      ) : null}

      {/* Employee Exception Request Toggle */}
      {!passed && currentStatus !== 'EXCEPTION_REQUESTED' ? (
        <div className="rounded-xl border border-border p-3 space-y-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-muted-foreground">
              Unable to get an accurate GPS reading at the site?
            </span>
            <button
              type="button"
              onClick={() => setShowExceptionForm((v) => !v)}
              className="text-xs font-medium text-primary hover:underline"
            >
              {showExceptionForm ? 'Hide Exception Form' : 'Request Exception'}
            </button>
          </div>

          {showExceptionForm ? (
            <form onSubmit={handleRequestException} className="space-y-2">
              <label htmlFor={`${baseId}-exc-reason`} className="block text-xs font-medium">
                Explain why GPS verification could not succeed normally
              </label>
              <textarea
                id={`${baseId}-exc-reason`}
                required
                rows={2}
                value={exceptionReason}
                onChange={(e) => setExceptionReason(e.target.value)}
                placeholder="e.g. Underground basement mechanical room blocks GPS satellite lock"
                className="w-full rounded-lg border border-input-border bg-input p-2.5 text-xs text-foreground"
              />
              <Button
                type="submit"
                size="sm"
                variant="secondary"
                disabled={submittingException || !exceptionReason.trim()}
              >
                {submittingException ? 'Submitting...' : 'Send Exception Request'}
              </Button>
            </form>
          ) : null}
        </div>
      ) : null}

      {/* Verification Attempt History */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Clock className="h-3.5 w-3.5" aria-hidden="true" />
          Attempt History ({loadingHistory ? '...' : history.length})
        </div>
        {history.length > 0 ? (
          <ul className="max-h-36 overflow-y-auto divide-y divide-border rounded-xl border border-border bg-surface/60 text-[11px]">
            {history.slice(0, 8).map((item) => {
              const meta = STATUS_BADGE_MAP[item.status] || {
                label: item.status,
                variant: 'secondary' as const,
              };
              return (
                <li key={item.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <span className="font-medium text-foreground">{meta.label}</span>
                    {item.distanceMeters !== null && item.distanceMeters !== undefined ? (
                      <span className="ml-2 text-muted-foreground">
                        ({Math.round(item.distanceMeters)}m)
                      </span>
                    ) : null}
                    {item.exceptionReason ? (
                      <p className="truncate text-muted-foreground">{item.exceptionReason}</p>
                    ) : null}
                  </div>
                  <span className="shrink-0 text-muted-foreground">
                    {item.createdAt ? new Date(item.createdAt).toLocaleTimeString() : ''}
                  </span>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-[11px] text-muted-foreground">No verification attempts recorded yet.</p>
        )}
      </div>
    </NativeModalDialog>
  );
}
