'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Loader2, Mic, Pause, Play, RotateCcw, Square, Trash2, Upload } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { aiTasksApi } from '@/lib/api/ai-tasks.api';
import {
  AUDIO_ACCEPT,
  audioUploadProblem,
  formatClock,
  levelFromSamples,
  pickRecordingMime,
  pushLevel,
} from '@/lib/tasks/ai-task-creator';
import { cn } from '@/lib/utils';
import { LiveDictation } from '@/components/voice/LiveDictation';
import {
  FALLBACK_LANGUAGES,
  fetchVoiceCapabilities,
  recognitionConstructor,
  type VoiceCapabilities,
} from '@/lib/voice/voice-session';

const BARS = 48;

type Phase = 'idle' | 'starting' | 'recording' | 'paused' | 'ready' | 'transcribing';

interface Clip {
  blob: Blob;
  url: string;
  name: string;
  seconds: number;
  levels: number[];
}

interface VoiceCaptureProps {
  workspaceId: string;
  maxSeconds: number;
  maxBytes: number;
  disabled?: boolean;
  onTranscript: (text: string) => void;
  /** Where the audio is transcribed; the AI Task Creator by default. Ideas and Reports pass their own endpoint. */
  transcribeWith?: (audio: Blob, fileName: string, language?: string) => Promise<{ text: string }>;
  /** Shown above the controls */
  hint?: string;
}

function Waveform({ levels, progress, active }: { levels: number[]; progress?: number; active?: boolean }) {
  return (
    <div className="flex h-12 flex-1 items-center gap-[3px] overflow-hidden" aria-hidden>
      {levels.map((l, i) => {
        const played = progress !== undefined && i / levels.length <= progress;
        return (
          <span
            key={i}
            className={cn(
              'w-full min-w-[2px] rounded-full motion-safe:transition-[height] motion-safe:duration-75',
              active ? 'bg-primary' : played ? 'bg-primary' : 'bg-border-strong',
            )}
            style={{ height: `${Math.max(8, Math.round(l * 100))}%` }}
          />
        );
      })}
    </div>
  );
}

/**
 * Voice input for the AI Task Creator: record with a live waveform, pause and resume, listen back, re-record or
 * upload a file, then turn it into an editable transcript. Nothing is sent until the person presses Transcribe.
 */
export function VoiceCapture({ workspaceId, maxSeconds, maxBytes, disabled, onTranscript, transcribeWith }: VoiceCaptureProps) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [elapsed, setElapsed] = useState(0);
  const [levels, setLevels] = useState<number[]>(() => Array(BARS).fill(0));
  const [clip, setClip] = useState<Clip | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [language, setLanguage] = useState<string>('auto');
  const [playing, setPlaying] = useState(false);
  const [playProgress, setPlayProgress] = useState(0);
  const [caps, setCaps] = useState<VoiceCapabilities | null>(null);
  const [capsLoaded, setCapsLoaded] = useState(false);
  const [mode, setMode] = useState<'live' | 'record'>('record');
  const [liveSupported, setLiveSupported] = useState(false);

  useEffect(() => {
    let alive = true;
    const live = !!recognitionConstructor();
    setLiveSupported(live);
    void fetchVoiceCapabilities(workspaceId).then((c) => {
      if (!alive) return;
      setCaps(c);
      setCapsLoaded(true);
      if (c?.device?.allowed === false) setLiveSupported(false);
      // Live dictation first where the browser offers it; recording when it does not
      const liveAllowed = live && c?.device?.allowed !== false;
      setMode(liveAllowed || c?.cloud.allowed === false ? 'live' : 'record');
    });
    return () => {
      alive = false;
    };
  }, [workspaceId]);

  const cloudAllowed = caps?.cloud.allowed !== false;
  const languages = caps?.languages?.length ? caps.languages : FALLBACK_LANGUAGES;

  const recorder = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const audioCtx = useRef<AudioContext | null>(null);
  const analyser = useRef<AnalyserNode | null>(null);
  const chunks = useRef<Blob[]>([]);
  const frame = useRef<number | null>(null);
  const tick = useRef<number | null>(null);
  const lastSample = useRef(0);
  const elapsedRef = useRef(0);
  const levelsRef = useRef<number[]>(Array(BARS).fill(0));
  const player = useRef<HTMLAudioElement | null>(null);
  const fileInput = useRef<HTMLInputElement | null>(null);
  const extension = useRef('webm');

  const stopMeters = useCallback(() => {
    if (frame.current) cancelAnimationFrame(frame.current);
    if (tick.current) window.clearInterval(tick.current);
    frame.current = null;
    tick.current = null;
  }, []);

  const releaseDevices = useCallback(() => {
    stopMeters();
    stream.current?.getTracks().forEach((t) => t.stop());
    stream.current = null;
    void audioCtx.current?.close().catch(() => undefined);
    audioCtx.current = null;
    analyser.current = null;
  }, [stopMeters]);

  const discard = useCallback(() => {
    player.current?.pause();
    setPlaying(false);
    setPlayProgress(0);
    setClip((c) => {
      if (c) URL.revokeObjectURL(c.url);
      return null;
    });
    setError(null);
    setElapsed(0);
    elapsedRef.current = 0;
    levelsRef.current = Array(BARS).fill(0);
    setLevels(levelsRef.current);
    setPhase('idle');
  }, []);

  useEffect(
    () => () => {
      try {
        if (recorder.current && recorder.current.state !== 'inactive') recorder.current.stop();
      } catch {
        // already stopped
      }
      releaseDevices();
      player.current?.pause();
    },
    [releaseDevices],
  );

  useEffect(() => () => {
    if (clip) URL.revokeObjectURL(clip.url);
  }, [clip]);

  const startMeters = () => {
    const sample = () => {
      const now = performance.now();
      if (analyser.current && now - lastSample.current > 70) {
        lastSample.current = now;
        const data = new Uint8Array(analyser.current.fftSize);
        analyser.current.getByteTimeDomainData(data);
        levelsRef.current = pushLevel(levelsRef.current, levelFromSamples(data), BARS);
        setLevels(levelsRef.current);
      }
      frame.current = requestAnimationFrame(sample);
    };
    frame.current = requestAnimationFrame(sample);
    tick.current = window.setInterval(() => {
      elapsedRef.current += 0.25;
      setElapsed(elapsedRef.current);
      if (elapsedRef.current >= maxSeconds) stop();
    }, 250);
  };

  const start = async () => {
    setError(null);
    if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('This browser cannot record audio. Upload a recording instead.');
      return;
    }
    const format = pickRecordingMime((t) => MediaRecorder.isTypeSupported(t));
    setPhase('starting');
    try {
      const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      stream.current = s;
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      audioCtx.current = new Ctx();
      analyser.current = audioCtx.current.createAnalyser();
      analyser.current.fftSize = 1024;
      audioCtx.current.createMediaStreamSource(s).connect(analyser.current);
      const rec = new MediaRecorder(s, format ? { mimeType: format.mimeType } : undefined);
      extension.current = format?.extension || 'webm';
      chunks.current = [];
      rec.ondataavailable = (e) => e.data.size && chunks.current.push(e.data);
      rec.onstop = () => {
        releaseDevices();
        const blob = new Blob(chunks.current, { type: rec.mimeType || format?.mimeType || 'audio/webm' });
        if (!blob.size) {
          setError('Nothing was recorded. Check the microphone and try again.');
          setPhase('idle');
          return;
        }
        setClip({ blob, url: URL.createObjectURL(blob), name: `voice-note.${extension.current}`, seconds: elapsedRef.current, levels: levelsRef.current });
        setPhase('ready');
      };
      recorder.current = rec;
      rec.start(500);
      elapsedRef.current = 0;
      setElapsed(0);
      setPhase('recording');
      startMeters();
    } catch (err) {
      releaseDevices();
      const name = (err as { name?: string })?.name;
      setError(
        name === 'NotAllowedError'
          ? 'Microphone access was blocked. Allow it in the browser’s site settings, or upload a recording.'
          : name === 'NotFoundError'
            ? 'No microphone was found. Connect one or upload a recording.'
            : name === 'NotReadableError'
              ? 'The microphone is in use by another app or tab. Close it and try again.'
              : 'The microphone could not be started. Try again or upload a recording.',
      );
      setPhase('idle');
    }
  };

  const pause = () => {
    if (recorder.current?.state !== 'recording') return;
    recorder.current.pause();
    stopMeters();
    setPhase('paused');
  };

  const resume = () => {
    if (recorder.current?.state !== 'paused') return;
    recorder.current.resume();
    setPhase('recording');
    startMeters();
  };

  function stop() {
    stopMeters();
    if (recorder.current && recorder.current.state !== 'inactive') recorder.current.stop();
  }

  const onFile = (file: File | undefined) => {
    if (!file) return;
    const problem = audioUploadProblem(file, maxBytes);
    if (problem) {
      setError(problem);
      return;
    }
    discard();
    // A gentle, fixed shape stands in for the waveform of an uploaded file
    const shape = Array.from({ length: BARS }, (_, i) => 0.25 + 0.2 * Math.abs(Math.sin(i * 0.7)) + 0.15 * Math.abs(Math.sin(i * 1.9)));
    setClip({ blob: file, url: URL.createObjectURL(file), name: file.name, seconds: 0, levels: shape });
    setPhase('ready');
  };

  const togglePlay = () => {
    const el = player.current;
    if (!el) return;
    if (el.paused) void el.play().then(() => setPlaying(true)).catch(() => setError('This recording cannot be played here, but it can still be transcribed.'));
    else {
      el.pause();
      setPlaying(false);
    }
  };

  const transcribe = async () => {
    if (!clip) return;
    setError(null);
    setPhase('transcribing');
    try {
      const lang = language === 'auto' ? undefined : language;
      const r = transcribeWith
        ? await transcribeWith(clip.blob, clip.name, lang)
        : await aiTasksApi.transcribe(workspaceId, clip.blob, clip.name, lang);
      if (!r.text.trim()) {
        setError('No speech was recognised. Try again closer to the microphone.');
        setPhase('ready');
        return;
      }
      onTranscript(r.text.trim());
      setPhase('ready');
    } catch (err) {
      setError((err as Error)?.message || 'The recording could not be transcribed.');
      setPhase('ready');
    }
  };

  const recording = phase === 'recording' || phase === 'paused';
  const remaining = Math.max(0, maxSeconds - elapsed);

  if (!capsLoaded) return null;

  const modeSwitch = (cloudAllowed && liveSupported) || mode === 'live' ? (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {cloudAllowed && liveSupported && (
        <div className="flex rounded-lg border border-border p-0.5 text-xs" role="tablist" aria-label="Voice input mode">
          {(
            [
              ['live', 'Live dictation'],
              ['record', 'Record a voice note'],
            ] as const
          ).map(([m, label]) => (
            <button
              key={m}
              type="button"
              role="tab"
              aria-selected={mode === m}
              disabled={recording || phase === 'transcribing'}
              onClick={() => setMode(m)}
              className={cn('rounded-md px-2.5 py-1', mode === m ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-foreground')}
            >
              {label}
            </button>
          ))}
        </div>
      )}
      {mode === 'live' && (
        <label className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
          Language
          <select
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="h-8 rounded-lg border border-border bg-input px-2 text-xs text-foreground"
          >
            {languages.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  ) : null;

  if (mode === 'live') {
    return (
      <div className="rounded-xl border border-border bg-surface p-3" aria-label="Voice instruction">
        {modeSwitch}
        {caps?.device?.allowed === false ? (
          <p className="text-xs text-muted-foreground">Voice input is switched off for this workspace. Type the instruction instead.</p>
        ) : (
          <LiveDictation
            language={language}
            languages={languages}
            deviceOnly={caps?.processing === 'DEVICE_ONLY'}
            disabled={disabled}
            onUse={onTranscript}
          />
        )}
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-border bg-surface p-3" aria-label="Voice instruction">
      {modeSwitch}
      <div className="flex items-center gap-3">
        {recording || phase === 'starting' ? (
          <>
            <div className="flex shrink-0 items-center gap-1.5">
              <span className={cn('h-2 w-2 rounded-full', phase === 'recording' ? 'motion-safe:animate-pulse bg-destructive' : 'bg-muted-foreground')} aria-hidden />
              <span className="font-mono text-[13px] tabular-nums text-foreground" aria-label="Recording time">
                {formatClock(elapsed)}
              </span>
            </div>
            <Waveform levels={levels} active={phase === 'recording'} />
            <div className="flex shrink-0 items-center gap-1">
              {phase === 'paused' ? (
                <Button type="button" size="icon" variant="outline" onClick={resume} aria-label="Resume recording">
                  <Mic className="h-4 w-4" strokeWidth={1.5} />
                </Button>
              ) : (
                <Button type="button" size="icon" variant="outline" onClick={pause} disabled={phase !== 'recording'} aria-label="Pause recording">
                  <Pause className="h-4 w-4" strokeWidth={1.5} />
                </Button>
              )}
              <Button type="button" size="icon" onClick={stop} disabled={phase === 'starting'} aria-label="Stop recording">
                <Square className="h-3.5 w-3.5 fill-current" strokeWidth={1.5} />
              </Button>
            </div>
          </>
        ) : clip ? (
          <>
            <Button type="button" size="icon" variant="outline" onClick={togglePlay} aria-label={playing ? 'Pause playback' : 'Play recording'} disabled={phase === 'transcribing'}>
              {playing ? <Pause className="h-4 w-4" strokeWidth={1.5} /> : <Play className="h-4 w-4" strokeWidth={1.5} />}
            </Button>
            <Waveform levels={clip.levels} progress={playProgress} />
            <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">{clip.seconds ? formatClock(clip.seconds) : clip.name.slice(0, 18)}</span>
            <audio
              ref={player}
              src={clip.url}
              preload="metadata"
              onTimeUpdate={(e) => {
                const el = e.currentTarget;
                setPlayProgress(el.duration && Number.isFinite(el.duration) ? el.currentTime / el.duration : 0);
              }}
              onEnded={() => {
                setPlaying(false);
                setPlayProgress(0);
              }}
              className="hidden"
            />
          </>
        ) : (
          <>
            <Button type="button" variant="outline" onClick={start} disabled={disabled} className="gap-1.5">
              <Mic className="h-4 w-4" strokeWidth={1.5} />
              Record
            </Button>
            <Button type="button" variant="ghost" onClick={() => fileInput.current?.click()} disabled={disabled} className="gap-1.5">
              <Upload className="h-4 w-4" strokeWidth={1.5} />
              Upload audio
            </Button>
            <span className="ml-auto hidden text-xs text-muted-foreground sm:inline">Up to {Math.floor(maxSeconds / 60)} min · text appears after you stop</span>
          </>
        )}
        <input ref={fileInput} type="file" accept={AUDIO_ACCEPT} className="hidden" onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
      </div>

      {recording && remaining <= 30 && (
        <p className="mt-2 text-xs text-muted-foreground" aria-live="polite">
          Recording stops in {Math.ceil(remaining)} s.
        </p>
      )}

      {clip && !recording && (
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            Spoken in
            <select
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
              className="h-8 rounded-lg border border-border bg-input px-2 text-xs text-foreground"
              disabled={phase === 'transcribing'}
            >
              {languages.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.label}
                </option>
              ))}
            </select>
          </label>
          <div className="ml-auto flex items-center gap-1.5">
            <Button type="button" variant="ghost" size="sm" onClick={discard} disabled={phase === 'transcribing'} className="gap-1">
              <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
              Discard
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => { discard(); void start(); }} disabled={phase === 'transcribing'} className="gap-1">
              <RotateCcw className="h-3.5 w-3.5" strokeWidth={1.5} />
              Record again
            </Button>
            <Button type="button" size="sm" onClick={transcribe} loading={phase === 'transcribing'}>
              {phase === 'transcribing' ? 'Transcribing' : error ? 'Try again' : 'Transcribe'}
            </Button>
          </div>
        </div>
      )}

      {clip && !recording && caps?.disclosure && <p className="mt-2 text-[11px] text-muted-foreground">{caps.disclosure}</p>}

      {phase === 'transcribing' && (
        <p className="mt-2 flex items-center gap-1.5 text-xs text-muted-foreground" aria-live="polite">
          <Loader2 className="h-3 w-3 animate-spin" strokeWidth={1.5} />
          Turning your voice note into text…
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 flex items-start gap-1.5 text-xs text-destructive">
          <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
          {error}
        </p>
      )}
    </div>
  );
}
