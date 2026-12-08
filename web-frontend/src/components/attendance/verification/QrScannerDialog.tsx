'use client';

import React, { useEffect, useRef, useState, useCallback } from 'react';
import { QrCode, Camera, AlertTriangle, CheckCircle2 } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';

export interface QrScannerDialogProps {
  open: boolean;
  onClose: () => void;
  currentValue: string;
  onScanned: (token: string) => void;
}

export function QrScannerDialog({ open, onClose, currentValue, onScanned }: QrScannerDialogProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const rafRef = useRef<number | null>(null);

  const [manualToken, setManualToken] = useState(currentValue);
  const [scanning, setScanning] = useState(false);
  const [detectorSupported, setDetectorSupported] = useState<boolean>(true);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });
      streamRef.current = null;
    }
    setScanning(false);
  }, []);

  useEffect(() => {
    setManualToken(currentValue);
  }, [currentValue, open]);

  useEffect(() => {
    if (!open) stopCamera();
    return () => stopCamera();
  }, [open, stopCamera]);

  const startScanner = async () => {
    setStatusMsg(null);
    const DetectorCtor = typeof window !== 'undefined' ? (window as any).BarcodeDetector : undefined;
    if (!DetectorCtor) {
      setDetectorSupported(false);
      setStatusMsg('Live browser QR scanning (BarcodeDetector API) is not supported in this browser. Paste the signed kiosk token below or scan from Mobile.');
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setStatusMsg('Camera access unavailable in this browser context. Paste the kiosk token manually.');
      return;
    }
    try {
      const detector = new DetectorCtor({ formats: ['qr_code'] });
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false,
      });
      streamRef.current = stream;
      setScanning(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => undefined);
      }
      const tick = async () => {
        if (!videoRef.current || !streamRef.current) return;
        try {
          if (videoRef.current.readyState >= 2) {
            const barcodes = await detector.detect(videoRef.current);
            const match = Array.isArray(barcodes) ? barcodes.find((b: any) => typeof b.rawValue === 'string' && b.rawValue.trim()) : null;
            if (match) {
              stopCamera();
              onScanned(match.rawValue.trim());
              onClose();
              return;
            }
          }
        } catch {
          // continue scanning frames
        }
        rafRef.current = requestAnimationFrame(() => void tick());
      };
      rafRef.current = requestAnimationFrame(() => void tick());
    } catch (err: any) {
      setStatusMsg(err?.message || 'Camera permission denied. Paste the signed kiosk QR token below.');
      stopCamera();
    }
  };

  return (
    <Dialog open={open} onClose={onClose} title="Scan or Enter Office Kiosk QR Token">
      <div className="space-y-4 text-xs p-5">
        <p className="text-muted-foreground">
          Point your webcam at an Office Attendance Kiosk QR display or paste the rotating signed token.
        </p>

        {scanning ? (
          <div className="space-y-2">
            <video ref={videoRef} playsInline muted className="w-full h-56 rounded-lg border border-border bg-black object-cover" />
            <Button type="button" size="sm" variant="outline" onClick={stopCamera}>
              Stop Camera Scanner
            </Button>
          </div>
        ) : (
          <Button type="button" size="sm" variant="outline" onClick={startScanner} className="gap-1.5">
            <Camera className="w-3.5 h-3.5" />
            <span>{detectorSupported ? 'Scan QR with Camera' : 'Try Camera Scanner'}</span>
          </Button>
        )}

        {statusMsg && (
          <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 flex items-start gap-2">
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{statusMsg}</span>
          </div>
        )}

        <div className="space-y-1.5 border-t border-border pt-3">
          <label htmlFor="qr-manual-token" className="block font-medium text-foreground">
            Signed Kiosk QR Token
          </label>
          <Input
            id="qr-manual-token"
            value={manualToken}
            onChange={(e) => setManualToken(e.target.value)}
            placeholder="Paste rotating kiosk QR payload..."
            className="font-mono text-[11px]"
          />
        </div>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button
            type="button"
            size="sm"
            disabled={!manualToken.trim()}
            onClick={() => {
              onScanned(manualToken.trim());
              onClose();
            }}
            className="gap-1"
          >
            <CheckCircle2 className="w-3.5 h-3.5" /> Apply QR Token
          </Button>
        </div>
      </div>
    </Dialog>
  );
}
