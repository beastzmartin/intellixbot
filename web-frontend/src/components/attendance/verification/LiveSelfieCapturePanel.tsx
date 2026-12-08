'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { Camera, RefreshCw, CheckCircle2, AlertTriangle, ShieldAlert, Accessibility } from 'lucide-react';
import { hrApi, AttendanceCaptureChallengeItem } from '@/lib/api/hr.api';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Input } from '@/components/ui/Input';

export interface LiveSelfieResult {
  assetId: string;
  challengeId: string | null;
  captureSource: 'LIVE_CAMERA' | 'GALLERY' | 'ACCESSIBILITY_FALLBACK';
  accessibilityFallback?: boolean;
  accessibilityReason?: string;
}

export interface LiveSelfieCapturePanelProps {
  workspaceId: string;
  purpose: 'CHECK_IN' | 'CHECK_OUT';
  requireLiveCapture: boolean;
  challengeRequired: boolean;
  livenessMode?: string;
  onCaptured: (result: LiveSelfieResult) => void;
  onAccessibilityFallbackSelected?: (payload: { challengeId: string; reason: string }) => void;
  onError?: (message: string) => void;
}

export function LiveSelfieCapturePanel({
  workspaceId,
  purpose,
  requireLiveCapture,
  challengeRequired,
  livenessMode,
  onCaptured,
  onAccessibilityFallbackSelected,
  onError,
}: LiveSelfieCapturePanelProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const [cameraActive, setCameraActive] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [capturedBlob, setCapturedBlob] = useState<Blob | null>(null);
  const [challenge, setChallenge] = useState<AttendanceCaptureChallengeItem | null>(null);
  const [busy, setBusy] = useState(false);
  const [fallbackMode, setFallbackMode] = useState(false);
  const [fallbackReason, setFallbackReason] = useState('');
  const [uploadedSummary, setUploadedSummary] = useState<string | null>(null);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore cleanup failure
        }
      });
      streamRef.current = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopStream();
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [stopStream, previewUrl]);

  useEffect(() => {
    if (!cameraActive || !videoRef.current || !streamRef.current) return;
    videoRef.current.srcObject = streamRef.current;
    void videoRef.current.play().catch(() => undefined);
  }, [cameraActive]);

  const ensureChallenge = async (accFallback = false, accReason?: string): Promise<AttendanceCaptureChallengeItem | null> => {
    if (!challengeRequired && !accFallback && (!livenessMode || livenessMode === 'OFF')) {
      return null;
    }
    const issued = await hrApi.issueCaptureChallenge(workspaceId, {
      purpose: livenessMode && livenessMode !== 'OFF' ? 'LIVENESS' : 'SELFIE',
      accessibilityFallback: accFallback,
      accessibilityReason: accReason,
    });
    setChallenge(issued);
    return issued;
  };

  const startLiveCamera = async () => {
    setCameraError(null);
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setCapturedBlob(null);
    setUploadedSummary(null);

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      const msg = 'Live webcam capture requires HTTPS / secure browser camera access, which is unavailable here.';
      setCameraError(msg);
      return;
    }
    try {
      setBusy(true);
      await ensureChallenge(false);
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 640 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
    } catch (err: any) {
      const msg = err?.message || 'Camera permission denied or camera hardware unavailable.';
      setCameraError(msg);
      onError?.(msg);
    } finally {
      setBusy(false);
    }
  };

  const snapPhoto = () => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    const width = video.videoWidth || 640;
    const height = video.videoHeight || 480;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, width, height);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setCameraError('Could not encode snapshot image.');
          return;
        }
        stopStream();
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        setCapturedBlob(blob);
        setPreviewUrl(URL.createObjectURL(blob));
      },
      'image/jpeg',
      0.86,
    );
  };

  const confirmAndUploadSnapshot = async () => {
    if (!capturedBlob) return;
    try {
      setBusy(true);
      const activeChallenge = challenge || (await ensureChallenge(false));
      const res = await hrApi.uploadSelfie(workspaceId, capturedBlob, {
        filename: `live-selfie-${Date.now()}.jpg`,
        challengeId: activeChallenge?.challengeId,
        challengeNonce: activeChallenge?.nonce,
        captureSource: 'LIVE_CAMERA',
      });
      setUploadedSummary(`Live photo ready (${res.dimensions ? `${res.dimensions.width}×${res.dimensions.height}` : 'verified'})`);
      onCaptured({
        assetId: res.assetId,
        challengeId: res.challengeId ?? activeChallenge?.challengeId ?? null,
        captureSource: 'LIVE_CAMERA',
      });
    } catch (err: any) {
      onError?.(err?.message || 'Failed to upload live selfie.');
    } finally {
      setBusy(false);
    }
  };

  const handleGalleryUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      setBusy(true);
      const activeChallenge = fallbackMode
        ? await ensureChallenge(true, fallbackReason.trim())
        : await ensureChallenge(false);
      const source = fallbackMode ? 'ACCESSIBILITY_FALLBACK' : 'GALLERY';
      const res = await hrApi.uploadSelfie(workspaceId, file, {
        challengeId: activeChallenge?.challengeId,
        challengeNonce: activeChallenge?.nonce,
        captureSource: source,
        accessibilityFallback: fallbackMode,
        accessibilityReason: fallbackMode ? fallbackReason.trim() : undefined,
      });
      setUploadedSummary(`Uploaded (${res.originalFileName})`);
      onCaptured({
        assetId: res.assetId,
        challengeId: res.challengeId ?? activeChallenge?.challengeId ?? null,
        captureSource: source,
        accessibilityFallback: fallbackMode,
        accessibilityReason: fallbackMode ? fallbackReason.trim() : undefined,
      });
    } catch (err: any) {
      onError?.(err?.message || 'Selfie upload rejected by server.');
    } finally {
      setBusy(false);
      e.target.value = '';
    }
  };

  const submitAccessibilityWithoutCamera = async () => {
    if (fallbackReason.trim().length < 5) {
      onError?.('Please explain why camera capture is unavailable (min 5 characters).');
      return;
    }
    try {
      setBusy(true);
      const issued = await ensureChallenge(true, fallbackReason.trim());
      if (issued && onAccessibilityFallbackSelected) {
        onAccessibilityFallbackSelected({
          challengeId: issued.challengeId,
          reason: fallbackReason.trim(),
        });
      }
      setUploadedSummary('Accessibility / Camera-Unavailable fallback declared (routed to review)');
    } catch (err: any) {
      onError?.(err?.message || 'Could not issue accessibility fallback challenge.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-2.5 rounded-lg border border-border bg-background/80 p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 font-medium text-foreground">
          <Camera className="w-3.5 h-3.5 text-muted-foreground" />
          <span>Selfie Verification</span>
          {requireLiveCapture ? (
            <Badge variant="outline" className="text-[10px]">Live Camera Enforced</Badge>
          ) : (
            <Badge variant="secondary" className="text-[10px]">Live or Upload</Badge>
          )}
        </div>
        <button
          type="button"
          onClick={() => {
            setFallbackMode((v) => !v);
            stopStream();
          }}
          className="inline-flex items-center gap-1 text-[11px] text-muted-foreground hover:text-foreground underline"
        >
          <Accessibility className="w-3 h-3" />
          <span>{fallbackMode ? 'Back to Camera' : 'Camera / Accessibility Fallback'}</span>
        </button>
      </div>

      {challenge && (
        <div className="rounded border border-border bg-muted/30 px-2.5 py-1.5 text-[11px] flex flex-wrap items-center justify-between gap-2">
          <span>
            Challenge prompt: <strong className="text-foreground">{challenge.livenessPrompt || 'Standard live frame'}</strong>
          </span>
          <span className="font-mono text-muted-foreground">
            Expires {new Date(challenge.expiresAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          </span>
        </div>
      )}

      {cameraError && (
        <div className="rounded border border-amber-500/30 bg-amber-500/10 p-2 text-[11px] text-amber-700 dark:text-amber-300 flex items-start gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{cameraError}</span>
        </div>
      )}

      {cameraActive && (
        <div className="space-y-2">
          <div className="relative overflow-hidden rounded-lg border border-border bg-black max-w-xs">
            <video ref={videoRef} playsInline muted className="w-full h-48 object-cover scale-x-[-1]" />
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" onClick={snapPhoto} className="h-7 text-[11px] gap-1">
              <Camera className="w-3 h-3" /> Capture Frame
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={stopStream} className="h-7 text-[11px]">
              Stop Camera
            </Button>
          </div>
        </div>
      )}

      {previewUrl && capturedBlob && !cameraActive && (
        <div className="space-y-2">
          <img
            src={previewUrl}
            alt="Captured attendance selfie preview"
            className="w-36 h-36 object-cover rounded-lg border border-border"
          />
          <div className="flex items-center gap-2">
            <Button type="button" size="sm" onClick={confirmAndUploadSnapshot} loading={busy} className="h-7 text-[11px] gap-1">
              <CheckCircle2 className="w-3 h-3" /> Use & Upload Photo
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={startLiveCamera} disabled={busy} className="h-7 text-[11px] gap-1">
              <RefreshCw className="w-3 h-3" /> Retake
            </Button>
          </div>
        </div>
      )}

      <canvas ref={canvasRef} className="hidden" aria-hidden="true" />

      {!cameraActive && !previewUrl && !fallbackMode && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" size="sm" variant="outline" onClick={startLiveCamera} loading={busy} className="h-7 text-[11px] gap-1">
            <Camera className="w-3 h-3" /> Open Webcam
          </Button>
          {!requireLiveCapture && (
            <label className="inline-flex items-center gap-1 px-2.5 h-7 rounded-md border border-border bg-background hover:bg-muted cursor-pointer text-[11px]">
              <span>Upload Photo File</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={busy}
                className="sr-only"
                onChange={handleGalleryUpload}
              />
            </label>
          )}
        </div>
      )}

      {fallbackMode && (
        <div className="space-y-2 rounded border border-border bg-muted/20 p-2.5">
          <div className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
            <ShieldAlert className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-500" />
            <span>
              Use Accessibility / Camera-Unavailable fallback if your device has no webcam or camera access is blocked. Your punch will be flagged for reviewer confirmation.
            </span>
          </div>
          <Input
            aria-label="Reason camera verification is unavailable"
            placeholder="Reason (e.g. Desktop workstation has no camera / accessibility accommodation)"
            value={fallbackReason}
            onChange={(e) => setFallbackReason(e.target.value)}
            className="h-8 text-[11px]"
          />
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" size="sm" variant="secondary" loading={busy} onClick={submitAccessibilityWithoutCamera} className="h-7 text-[11px]">
              Declare Accessibility Fallback
            </Button>
            <label className="inline-flex items-center gap-1 px-2.5 h-7 rounded-md border border-border bg-background hover:bg-muted cursor-pointer text-[11px]">
              <span>Or Upload Accessible Photo</span>
              <input
                type="file"
                accept="image/jpeg,image/png,image/webp"
                disabled={busy || fallbackReason.trim().length < 5}
                className="sr-only"
                onChange={handleGalleryUpload}
              />
            </label>
          </div>
        </div>
      )}

      {uploadedSummary && (
        <div className="text-[11px] text-emerald-600 dark:text-emerald-400 flex items-center gap-1">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>{uploadedSummary}</span>
        </div>
      )}
    </div>
  );
}
