'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { Loader2, Mic, RotateCcw, Square, Trash2, UploadCloud } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { tasksApi } from '@/lib/api/tasks.api';

export interface UploadedVoiceAttachment {
  attachmentId?: string;
  originalFileName: string;
  mimeType: string;
  sizeBytes: number;
  storageKey?: string;
  mediaType?: 'AUDIO';
  durationSeconds?: number;
  previewUrl?: string;
}

interface VoiceNoteRecorderProps {
  taskId?: string;
  /** Called immediately when uploaded (when `taskId` is present) or when local recording stops (`uploadOnStop=false`). */
  onCaptured: (item: UploadedVoiceAttachment, rawBlob?: Blob) => void;
  onCleared?: () => void;
  uploadOnStop?: boolean;
  disabled?: boolean;
  maxSeconds?: number;
}

function formatSeconds(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function pickAudioMimeType(): string | undefined {
  if (typeof MediaRecorder === 'undefined') return undefined;
  const candidates = [
    'audio/webm;codecs=opus',
    'audio/webm',
    'audio/mp4',
    'audio/ogg;codecs=opus',
  ];
  return candidates.find((c) => {
    try {
      return MediaRecorder.isTypeSupported(c);
    } catch {
      return false;
    }
  });
}

/**
 * Real browser voice-note recorder built on `navigator.mediaDevices.getUserMedia` + `MediaRecorder`.
 * Supports microphone level metering, local audio playback, re-recording, deletion, and real
 * multipart upload to `/tasks/:taskId/attachments/upload`.
 */
export function VoiceNoteRecorder({
  taskId,
  onCaptured,
  onCleared,
  uploadOnStop = true,
  disabled = false,
  maxSeconds = 300,
}: VoiceNoteRecorderProps) {
  const regionId = useId();
  const [status, setStatus] = useState<'idle' | 'recording' | 'uploading' | 'ready' | 'error'>('idle');
  const [errorText, setErrorText] = useState<string | null>(null);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [audioLevel, setAudioLevel] = useState(0);
  const [uploadPercent, setUploadPercent] = useState(0);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [recordedMime, setRecordedMime] = useState<string>('audio/webm');

  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const rafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const elapsedRef = useRef<number>(0);

  const cleanupStreams = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    setAudioLevel(0);
  };

  useEffect(() => {
    return () => {
      cleanupStreams();
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  const finalizeBlob = async (blob: Blob, mime: string, durationSec: number) => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const localUrl = URL.createObjectURL(blob);
    setPreviewUrl(localUrl);
    setRecordedBlob(blob);
    setRecordedMime(mime);

    const ext = mime.includes('mp4') ? 'm4a' : mime.includes('ogg') ? 'ogg' : 'webm';
    const fileName = `voice-note-${Date.now()}.${ext}`;

    if (uploadOnStop && taskId) {
      setStatus('uploading');
      setUploadPercent(0);
      try {
        const file = new File([blob], fileName, { type: mime });
        const uploaded = await tasksApi.uploadTaskAttachment(taskId, file, {
          fileName,
          onProgress: (pct) => setUploadPercent(pct),
        });
        setStatus('ready');
        onCaptured(
          {
            attachmentId: uploaded.id,
            originalFileName: uploaded.originalFileName || fileName,
            mimeType: uploaded.mimeType || mime,
            sizeBytes: uploaded.sizeBytes || blob.size,
            storageKey: uploaded.storageKey,
            mediaType: 'AUDIO',
            durationSeconds: durationSec,
            previewUrl: localUrl,
          },
          blob,
        );
      } catch (err: any) {
        setStatus('error');
        setErrorText(err?.message || 'Failed to upload voice note.');
      }
    } else {
      setStatus('ready');
      onCaptured(
        {
          originalFileName: fileName,
          mimeType: mime,
          sizeBytes: blob.size,
          mediaType: 'AUDIO',
          durationSeconds: durationSec,
          previewUrl: localUrl,
        },
        blob,
      );
    }
  };

  const handleStartRecording = async () => {
    if (disabled) return;
    setErrorText(null);
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices?.getUserMedia ||
      typeof MediaRecorder === 'undefined'
    ) {
      setStatus('error');
      setErrorText(
        'Audio recording is unsupported in this browser. Upload an audio file below instead.',
      );
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;

      // Setup live waveform amplitude meter
      try {
        const AudioContextCtor = window.AudioContext || (window as any).webkitAudioContext;
        if (AudioContextCtor) {
          const ctx = new AudioContextCtor();
          audioCtxRef.current = ctx;
          const src = ctx.createMediaStreamSource(stream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 64;
          src.connect(analyser);
          const data = new Uint8Array(analyser.frequencyBinCount);
          const tick = () => {
            analyser.getByteFrequencyData(data);
            const avg = data.reduce((a, b) => a + b, 0) / Math.max(1, data.length);
            setAudioLevel(Math.min(100, Math.round((avg / 140) * 100)));
            rafRef.current = window.requestAnimationFrame(tick);
          };
          rafRef.current = window.requestAnimationFrame(tick);
        }
      } catch {
        // Visualizer is progressive enhancement only
      }

      const preferredMime = pickAudioMimeType();
      const recorder = preferredMime
        ? new MediaRecorder(stream, { mimeType: preferredMime })
        : new MediaRecorder(stream);
      chunksRef.current = [];
      elapsedRef.current = 0;
      setElapsedSeconds(0);

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) {
          chunksRef.current.push(ev.data);
        }
      };

      recorder.onstop = () => {
        cleanupStreams();
        const mime = recorder.mimeType || preferredMime || 'audio/webm';
        const blob = new Blob(chunksRef.current, { type: mime });
        if (blob.size === 0) {
          setStatus('error');
          setErrorText('Captured audio was empty. Check your microphone input and try again.');
          return;
        }
        void finalizeBlob(blob, mime, Math.max(1, elapsedRef.current));
      };

      recorderRef.current = recorder;
      recorder.start(250);
      setStatus('recording');

      timerRef.current = window.setInterval(() => {
        elapsedRef.current += 1;
        setElapsedSeconds(elapsedRef.current);
        if (elapsedRef.current >= maxSeconds && recorderRef.current?.state === 'recording') {
          recorderRef.current.stop();
        }
      }, 1000);
    } catch (err: any) {
      cleanupStreams();
      setStatus('error');
      const name = err?.name || '';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        setErrorText(
          'Microphone permission denied. Allow microphone access in browser settings or upload an audio file instead.',
        );
      } else if (name === 'NotFoundError') {
        setErrorText('No microphone device detected. Upload an audio file below instead.');
      } else {
        setErrorText(err?.message || 'Unable to start audio recording.');
      }
    }
  };

  const handleStopRecording = () => {
    if (recorderRef.current && recorderRef.current.state === 'recording') {
      recorderRef.current.stop();
    }
  };

  const handleClear = () => {
    cleanupStreams();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setRecordedBlob(null);
    setElapsedSeconds(0);
    setUploadPercent(0);
    setErrorText(null);
    setStatus('idle');
    onCleared?.();
  };

  const handleRetryUpload = async () => {
    if (!recordedBlob || !taskId) return;
    await finalizeBlob(recordedBlob, recordedMime, Math.max(1, elapsedSeconds));
  };

  return (
    <div
      id={regionId}
      className="rounded-xl border border-border bg-surface/70 p-3 space-y-2.5 text-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className={`inline-flex h-7 w-7 items-center justify-center rounded-full ${
              status === 'recording'
                ? 'bg-destructive/15 text-destructive animate-pulse'
                : 'bg-primary/10 text-primary'
            }`}
          >
            <Mic className="h-3.5 w-3.5" aria-hidden="true" />
          </span>
          <div>
            <p className="font-medium text-foreground">Voice Note</p>
            <p className="text-[11px] text-muted-foreground" aria-live="polite">
              {status === 'recording'
                ? `Recording · ${formatSeconds(elapsedSeconds)}`
                : status === 'uploading'
                  ? `Uploading audio... ${uploadPercent}%`
                  : status === 'ready'
                    ? `Recorded (${formatSeconds(elapsedSeconds)})`
                    : 'Record an audio memo using your microphone'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {status === 'recording' ? (
            <Button type="button" size="sm" variant="destructive" onClick={handleStopRecording}>
              <Square className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              Stop ({formatSeconds(elapsedSeconds)})
            </Button>
          ) : status === 'uploading' ? (
            <Button type="button" size="sm" variant="secondary" disabled>
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
              {uploadPercent}%
            </Button>
          ) : (
            <Button
              type="button"
              size="sm"
              variant={status === 'ready' ? 'outline' : 'secondary'}
              disabled={disabled}
              onClick={() => void handleStartRecording()}
            >
              {status === 'ready' ? (
                <>
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Re-record
                </>
              ) : (
                <>
                  <Mic className="h-3.5 w-3.5" aria-hidden="true" />
                  Start Recording
                </>
              )}
            </Button>
          )}
        </div>
      </div>

      {/* Live audio input amplitude bar */}
      {status === 'recording' ? (
        <div
          aria-hidden="true"
          className="flex h-6 items-center gap-1 rounded-lg border border-destructive/20 bg-destructive/5 px-2.5"
        >
          {[18, 36, 54, 72, 90, 75, 58, 40, 24, 52, 82, 60].map((factor, idx) => {
            const pct = Math.max(15, Math.min(100, Math.round((audioLevel * factor) / 70)));
            return (
              <span
                key={idx}
                className="flex-1 rounded-full bg-destructive/75 transition-all duration-75"
                style={{ height: `${pct}%` }}
              />
            );
          })}
        </div>
      ) : null}

      {/* Recorded audio player & cleanup */}
      {previewUrl ? (
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <audio controls src={previewUrl} className="h-8 flex-1 min-w-[200px]" />
          <button
            type="button"
            onClick={handleClear}
            aria-label="Delete recorded voice note"
            className="inline-flex h-8 w-8 min-h-8 min-w-8 items-center justify-center rounded-lg border border-border text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
          >
            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : null}

      {errorText ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/30 bg-destructive/10 px-2.5 py-2 text-[11px] text-destructive"
        >
          <span>{errorText}</span>
          {recordedBlob && taskId ? (
            <button
              type="button"
              onClick={() => void handleRetryUpload()}
              className="inline-flex items-center gap-1 font-medium underline"
            >
              <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />
              Retry Upload
            </button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
