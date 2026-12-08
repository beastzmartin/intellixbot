'use client';

import React, { useEffect, useState, useCallback } from 'react';
import { ShieldCheck, ShieldAlert, MapPin, Camera, Clock, Check, X, Send, HelpCircle } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';
import { hrApi, AttendanceVerificationTimeline } from '@/lib/api/hr.api';

export interface VerificationEvidenceDrawerProps {
  workspaceId: string;
  recordId: string | null;
  canApprove: boolean;
  isOwnRecord?: boolean;
  onClose: () => void;
  onUpdated?: () => void;
}

export function VerificationEvidenceDrawer({
  workspaceId,
  recordId,
  canApprove,
  isOwnRecord,
  onClose,
  onUpdated,
}: VerificationEvidenceDrawerProps) {
  const [timeline, setTimeline] = useState<AttendanceVerificationTimeline | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selfieUrls, setSelfieUrls] = useState<Record<string, string>>({});
  const [decisionNote, setDecisionNote] = useState('');
  const [appealNote, setAppealNote] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadTimeline = useCallback(async () => {
    if (!workspaceId || !recordId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await hrApi.getVerificationTimeline(workspaceId, recordId);
      setTimeline(data);
    } catch (err: any) {
      setError(err?.message || 'Unable to load verification timeline.');
      setTimeline(null);
    } finally {
      setLoading(false);
    }
  }, [workspaceId, recordId]);

  useEffect(() => {
    if (!recordId) {
      setTimeline(null);
      return;
    }
    void loadTimeline();
  }, [recordId, loadTimeline]);

  useEffect(() => {
    return () => {
      Object.values(selfieUrls).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [selfieUrls]);

  const handleLoadSelfiePreview = async (assetId: string) => {
    if (selfieUrls[assetId]) return;
    try {
      setBusyId(assetId);
      const url = await hrApi.fetchSelfieObjectUrl(workspaceId, assetId);
      setSelfieUrls((prev) => ({ ...prev, [assetId]: url }));
    } catch (err: any) {
      setError(err?.message || 'Unable to authorize selfie image download.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDecide = async (reviewId: string, decision: 'APPROVE' | 'REJECT' | 'REQUEST_MORE_EVIDENCE') => {
    if (decisionNote.trim().length < 3) {
      setError('Enter a brief reviewer reason before submitting.');
      return;
    }
    try {
      setBusyId(reviewId);
      await hrApi.decideVerificationReview(workspaceId, reviewId, {
        decision,
        reason: decisionNote.trim(),
      });
      setDecisionNote('');
      await loadTimeline();
      onUpdated?.();
    } catch (err: any) {
      setError(err?.message || 'Failed to record verification decision.');
    } finally {
      setBusyId(null);
    }
  };

  const handleAppeal = async (reviewId: string) => {
    if (appealNote.trim().length < 5) {
      setError('Please provide an explanation for your appeal (min 5 characters).');
      return;
    }
    try {
      setBusyId(reviewId);
      await hrApi.appealVerificationReview(workspaceId, reviewId, appealNote.trim());
      setAppealNote('');
      await loadTimeline();
      onUpdated?.();
    } catch (err: any) {
      setError(err?.message || 'Failed to submit verification appeal.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <Dialog
      open={Boolean(recordId)}
      onClose={onClose}
      variant="side"
      className="max-w-xl"
      title="Verification Evidence & Risk Timeline"
      description={timeline ? `${String(timeline.date).slice(0, 10)} · ${timeline.verificationStatus || 'VERIFIED'}` : undefined}
    >
      <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
        {loading && <div className="py-10 text-center text-muted-foreground">Loading verification evidence...</div>}
        {error && (
          <div className="p-2.5 rounded-lg border border-destructive/30 bg-destructive/10 text-destructive">
            {error}
          </div>
        )}

        {timeline && (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="rounded-lg border border-border p-2.5 bg-surface">
                <div className="text-[10px] text-muted-foreground">Verification</div>
                <div className="font-semibold mt-0.5">{timeline.verificationStatus || 'PENDING'}</div>
              </div>
              <div className="rounded-lg border border-border p-2.5 bg-surface">
                <div className="text-[10px] text-muted-foreground">Risk Level</div>
                <div className="font-semibold mt-0.5 flex items-center gap-1">
                  {timeline.riskLevel === 'HIGH' || timeline.riskLevel === 'CRITICAL' ? (
                    <ShieldAlert className="w-3.5 h-3.5 text-destructive" />
                  ) : (
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                  )}
                  <span>{timeline.riskLevel || 'LOW'} ({timeline.riskScore ?? 0})</span>
                </div>
              </div>
              <div className="rounded-lg border border-border p-2.5 bg-surface">
                <div className="text-[10px] text-muted-foreground">Device Trust</div>
                <div className="font-semibold mt-0.5">{timeline.deviceTrustStatus || 'N/A'}</div>
              </div>
              <div className="rounded-lg border border-border p-2.5 bg-surface">
                <div className="text-[10px] text-muted-foreground">Network Check</div>
                <div className="font-semibold mt-0.5">{timeline.networkStatus || 'N/A'}</div>
              </div>
            </div>

            {Array.isArray(timeline.riskFlags) && timeline.riskFlags.length > 0 && (
              <div className="space-y-1.5">
                <div className="font-semibold text-foreground">Risk Signals</div>
                <div className="flex flex-wrap gap-1.5">
                  {timeline.riskFlags.map((flag) => (
                    <Badge key={flag} variant="warning" className="text-[10px] font-mono">
                      {flag}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            <div className="space-y-2">
              <div className="font-semibold text-foreground flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5" /> Punch Events & Factor Evidence
              </div>
              {(timeline.timeline || []).length === 0 ? (
                <div className="text-muted-foreground">No raw punch events recorded.</div>
              ) : (
                <div className="space-y-2.5">
                  {(timeline.timeline || []).map((evt) => (
                    <div key={evt.id} className="rounded-lg border border-border p-3 space-y-2 bg-surface">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-foreground">
                          {evt.eventType} · {evt.method} ({evt.workMode})
                        </span>
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {new Date(evt.occurredAt).toLocaleString()}
                        </span>
                      </div>
                      <div className="flex flex-wrap gap-1.5 text-[10px]">
                        {evt.geofenceStatus && <Badge variant="outline">Geo: {evt.geofenceStatus}</Badge>}
                        {evt.deviceTrustStatus && <Badge variant="outline">Device: {evt.deviceTrustStatus}</Badge>}
                        {evt.networkStatus && <Badge variant="outline">Network: {evt.networkStatus}</Badge>}
                        {evt.isOffline && <Badge variant="secondary">Offline Sync</Badge>}
                        {evt.deviceId && <Badge variant="secondary" className="font-mono">Device: {evt.deviceId.slice(0, 12)}...</Badge>}
                      </div>

                      {Array.isArray(evt.verificationResults) && evt.verificationResults.length > 0 && (
                        <div className="grid grid-cols-1 gap-1 pt-1 border-t border-border">
                          {evt.verificationResults.map((factor, idx) => (
                            <div key={`${factor.method}-${idx}`} className="flex items-center justify-between text-[11px]">
                              <span className="font-medium text-foreground">{factor.method}</span>
                              <div className="flex items-center gap-2">
                                {factor.reason && <span className="text-muted-foreground">{factor.reason}</span>}
                                <Badge
                                  variant={
                                    factor.status === 'PASSED'
                                      ? 'default'
                                      : factor.status === 'REVIEW_REQUIRED' || factor.status === 'PENDING'
                                        ? 'warning'
                                        : 'destructive'
                                  }
                                  className="text-[10px]"
                                >
                                  {factor.status}
                                </Badge>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      {evt.selfieAssetId && (
                        <div className="pt-2 border-t border-border space-y-2">
                          {selfieUrls[evt.selfieAssetId] ? (
                            <img
                              src={selfieUrls[evt.selfieAssetId]}
                              alt="Authorized selfie evidence"
                              className="w-40 h-40 object-cover rounded-lg border border-border"
                            />
                          ) : (
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              loading={busyId === evt.selfieAssetId}
                              onClick={() => void handleLoadSelfiePreview(evt.selfieAssetId!)}
                              className="h-7 text-[11px] gap-1"
                            >
                              <Camera className="w-3 h-3" /> View Protected Selfie Evidence
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {timeline.locationStamps.length > 0 && (
              <div className="space-y-1.5">
                <div className="font-semibold text-foreground flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5" /> Location Verification Stamps
                </div>
                {timeline.locationStamps.map((st, idx) => (
                  <div key={st.id || `st-${idx}`} className="rounded border border-border p-2 text-[11px] flex items-center justify-between">
                    <span>
                      {st.phase}: {st.placeName || (st.insidePlace ? 'Inside Geofence' : st.insidePlace === false ? 'Outside Geofence' : 'Coordinates Logged')}
                    </span>
                    <span className="font-mono text-muted-foreground">
                      {st.coordinatesRedacted
                        ? 'Coordinates protected'
                        : st.latitude != null && st.longitude != null
                          ? `${st.latitude.toFixed(4)}, ${st.longitude.toFixed(4)}`
                          : 'No coordinates'}
                    </span>
                  </div>
                ))}
              </div>
            )}

            {timeline.reviews.length > 0 && (
              <div className="space-y-3 border-t border-border pt-3">
                <div className="font-semibold text-foreground">Verification Exception & Appeal Workflow</div>
                {timeline.reviews.map((rev) => (
                  <div key={rev.id} className="rounded-lg border border-border p-3 space-y-2.5 bg-surface">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Badge variant="outline" className="text-[10px]">{rev.queueCategory}</Badge>
                        <Badge variant={rev.status === 'APPROVED' ? 'default' : rev.status === 'REJECTED' ? 'destructive' : 'warning'} className="text-[10px]">
                          {rev.status}
                        </Badge>
                      </div>
                      <span className="font-mono text-[11px] text-muted-foreground">Risk {rev.riskScore}/100</span>
                    </div>
                    {rev.decisionReason && (
                      <p className="text-[11px] text-foreground">Reviewer note: {rev.decisionReason}</p>
                    )}
                    {rev.appealReason && (
                      <p className="text-[11px] text-muted-foreground">Employee appeal: {rev.appealReason}</p>
                    )}

                    {canApprove && !timeline.payrollLockedAt && (rev.status === 'PENDING' || rev.status === 'APPEALED' || rev.status === 'MORE_EVIDENCE_REQUESTED') && (
                      <div className="space-y-2 pt-2 border-t border-border">
                        <Input
                          aria-label="Reviewer decision note"
                          placeholder="Mandatory audit decision note..."
                          value={decisionNote}
                          onChange={(e) => setDecisionNote(e.target.value)}
                          className="h-8 text-[11px]"
                        />
                        <div className="flex flex-wrap gap-1.5">
                          <Button type="button" size="sm" loading={busyId === rev.id} onClick={() => void handleDecide(rev.id, 'APPROVE')} className="h-7 text-[11px] gap-1">
                            <Check className="w-3 h-3" /> Approve
                          </Button>
                          <Button type="button" size="sm" variant="outline" loading={busyId === rev.id} onClick={() => void handleDecide(rev.id, 'REQUEST_MORE_EVIDENCE')} className="h-7 text-[11px] gap-1">
                            <HelpCircle className="w-3 h-3" /> Request Evidence
                          </Button>
                          <Button type="button" size="sm" variant="destructive" loading={busyId === rev.id} onClick={() => void handleDecide(rev.id, 'REJECT')} className="h-7 text-[11px] gap-1">
                            <X className="w-3 h-3" /> Reject
                          </Button>
                        </div>
                      </div>
                    )}

                    {isOwnRecord && (rev.status === 'PENDING' || rev.status === 'MORE_EVIDENCE_REQUESTED' || rev.status === 'REJECTED') && (
                      <div className="space-y-2 pt-2 border-t border-border">
                        <Input
                          aria-label="Explain or appeal verification exception"
                          placeholder="Submit context or appeal reason for HR review..."
                          value={appealNote}
                          onChange={(e) => setAppealNote(e.target.value)}
                          className="h-8 text-[11px]"
                        />
                        <Button type="button" size="sm" variant="secondary" loading={busyId === rev.id} onClick={() => void handleAppeal(rev.id)} className="h-7 text-[11px] gap-1">
                          <Send className="w-3 h-3" /> Submit Explanation / Appeal
                        </Button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </Dialog>
  );
}
