'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Copy, Mic, Pause, Square, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import {
  type RecognitionResultLike,
  type VoiceState,
  deviceTagFor,
  foldRecognition,
  joinSegments,
  micActive,
  nextVoiceState,
  onDeviceRecognition,
  recognitionConstructor,
  recognitionErrorMessage,
  type VoiceEvent,
  type VoiceLanguage,
} from '@/lib/voice/voice-session';

interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  processLocally?: boolean;
  onstart: (() => void) | null;
  onresult: ((e: { resultIndex: number; results: ArrayLike<RecognitionResultLike> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

interface Props {
  language: string;
  languages: VoiceLanguage[];
  /** The workspace allows no third-party processing: only an on-device recogniser may be used. */
  deviceOnly: boolean;
  disabled?: boolean;
  onUse: (text: string) => void;
}

/**
 * Live dictation with the browser's own speech recogniser: interim text while speaking, confirmed text kept
 * across pauses, browser interruptions and tab switches. Nothing is sent to IntellixBot until "Use text".
 */
export function LiveDictation({ language, languages, deviceOnly, disabled, onUse }: Props) {
  const [state, setState] = useState<VoiceState>('idle');
  const [interim, setInterim] = useState('');
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [support, setSupport] = useState<'checking' | 'yes' | 'no' | 'cloud-only'>('checking');
  const [copied, setCopied] = useState(false);

  const stateRef = useRef<VoiceState>('idle');
  const rec = useRef<RecognitionLike | null>(null);
  /** Confirmed text of earlier runs; the current run's segments are folded in on every result. */
  const base = useRef('');
  const runSegments = useRef<string[]>([]);
  const userStopped = useRef(false);
  const tag = deviceTagFor(language, languages, typeof document !== 'undefined' ? document.documentElement.lang || undefined : undefined);

  const dispatch = useCallback((e: VoiceEvent) => {
    stateRef.current = nextVoiceState(stateRef.current, e);
    setState(stateRef.current);
  }, []);

  useEffect(() => {
    let alive = true;
    const Ctor = recognitionConstructor();
    if (!Ctor) {
      setSupport('no');
      return;
    }
    if (!deviceOnly) {
      setSupport('yes');
      return;
    }
    setSupport('checking');
    void onDeviceRecognition(Ctor, tag).then((ok) => alive && setSupport(ok ? 'yes' : 'cloud-only'));
    return () => {
      alive = false;
    };
  }, [deviceOnly, tag]);

  const current = () => joinSegments([base.current, ...runSegments.current]);

  const endRun = useCallback(() => {
    base.current = joinSegments([base.current, ...runSegments.current]);
    runSegments.current = [];
    setInterim('');
    setText(base.current);
  }, []);

  const abortRecognition = useCallback(() => {
    const r = rec.current;
    rec.current = null;
    if (!r) return;
    r.onresult = null;
    r.onerror = null;
    r.onend = null;
    try {
      r.abort();
    } catch {
      // already stopped
    }
  }, []);

  const begin = useCallback(() => {
    const Ctor = recognitionConstructor();
    if (!Ctor || support !== 'yes') return;
    setError(null);
    setNotice(null);
    // Keep anything the person typed into the box as the starting point
    base.current = joinSegments([text]);
    runSegments.current = [];
    userStopped.current = false;
    const r = new (Ctor as unknown as new () => RecognitionLike)();
    r.lang = tag;
    r.continuous = true;
    r.interimResults = true;
    if (deviceOnly) r.processLocally = true;
    r.onstart = () => dispatch('PERMISSION_GRANTED');
    r.onresult = (e) => {
      const folded = foldRecognition(runSegments.current, e.results, e.resultIndex);
      runSegments.current = folded.confirmed;
      setInterim(folded.interim);
      setText(current());
    };
    r.onerror = (e) => {
      if (e.error === 'aborted') return;
      setError(recognitionErrorMessage(e.error));
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') dispatch('PERMISSION_DENIED');
    };
    r.onend = () => {
      rec.current = null;
      endRun();
      if (stateRef.current === 'paused') return;
      if (!userStopped.current && stateRef.current === 'recording') {
        // Browsers end recognition after silence or a network hiccup; keep the text and let the person continue
        setNotice('Dictation stopped. Your text is kept — press Continue to add more.');
      }
      if (stateRef.current === 'recording' || stateRef.current === 'requesting_permission') {
        dispatch('STOP');
        dispatch('DONE');
      }
    };
    rec.current = r;
    dispatch('START');
    try {
      r.start();
    } catch {
      setError('Live dictation could not start. Try again.');
      dispatch('FAIL');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [support, tag, deviceOnly, text, dispatch, endRun]);

  const pause = () => {
    if (stateRef.current !== 'recording') return;
    dispatch('PAUSE');
    userStopped.current = true;
    rec.current?.stop();
  };

  const resume = () => {
    if (stateRef.current !== 'paused') return;
    dispatch('RESUME');
    // Web Speech has no pause: a new recognition run continues the same text (START is a no-op while recording)
    begin();
  };

  const stop = () => {
    userStopped.current = true;
    if (rec.current) rec.current.stop();
    else if (stateRef.current === 'paused') {
      dispatch('STOP');
      dispatch('DONE');
    }
  };

  const cancel = () => {
    abortRecognition();
    base.current = '';
    runSegments.current = [];
    setInterim('');
    setText('');
    setNotice(null);
    dispatch('CANCEL');
  };

  // Release the microphone when the component goes away or the tab is hidden
  useEffect(() => {
    const onHidden = () => {
      if (document.visibilityState === 'hidden' && stateRef.current === 'recording') {
        dispatch('PAUSE');
        userStopped.current = true;
        rec.current?.stop();
        setNotice('Paused because the tab was hidden. Your text is kept.');
      }
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      document.removeEventListener('visibilitychange', onHidden);
      abortRecognition();
    };
  }, [abortRecognition, dispatch]);

  if (support === 'checking') return null;
  if (support === 'no') {
    return <p className="text-xs text-muted-foreground">This browser has no live dictation. Record a voice note instead.</p>;
  }
  if (support === 'cloud-only') {
    return (
      <p className="text-xs text-muted-foreground">
        This workspace keeps voice on the device, and this browser can only dictate through its vendor’s online service.
        Live dictation is off here; type instead, or use a browser with on-device speech recognition.
      </p>
    );
  }

  const listening = micActive(state);
  const busy = state === 'recording' || state === 'requesting_permission';

  return (
    <div className="space-y-2" aria-label="Live dictation">
      <div className="flex items-center gap-2">
        {listening ? (
          <span className="flex items-center gap-1.5 text-xs text-foreground" aria-live="polite">
            <span className={cn('h-2 w-2 rounded-full', state === 'recording' ? 'motion-safe:animate-pulse bg-destructive' : 'bg-muted-foreground')} aria-hidden />
            {state === 'requesting_permission' ? 'Waiting for the microphone…' : state === 'paused' ? 'Paused' : 'Listening'}
          </span>
        ) : (
          <Button type="button" variant="outline" size="sm" onClick={begin} disabled={disabled} className="gap-1.5">
            <Mic className="h-4 w-4" strokeWidth={1.5} />
            {text ? 'Continue' : 'Start dictation'}
          </Button>
        )}
        {listening && (
          <div className="ml-auto flex items-center gap-1">
            {state === 'paused' ? (
              <Button type="button" size="icon" variant="outline" onClick={resume} aria-label="Resume dictation">
                <Mic className="h-4 w-4" strokeWidth={1.5} />
              </Button>
            ) : (
              <Button type="button" size="icon" variant="outline" onClick={pause} disabled={!busy} aria-label="Pause dictation">
                <Pause className="h-4 w-4" strokeWidth={1.5} />
              </Button>
            )}
            <Button type="button" size="icon" onClick={stop} aria-label="Stop dictation">
              <Square className="h-3.5 w-3.5 fill-current" strokeWidth={1.5} />
            </Button>
            <Button type="button" size="icon" variant="ghost" onClick={cancel} aria-label="Cancel dictation and discard text">
              <X className="h-4 w-4" strokeWidth={1.5} />
            </Button>
          </div>
        )}
      </div>

      <textarea
        value={listening ? joinSegments([text, interim]) : text}
        onChange={(e) => setText(e.target.value)}
        readOnly={listening}
        rows={3}
        placeholder="Your words appear here as you speak. You can edit them before using them."
        className="w-full rounded-lg border border-border bg-input p-2 text-sm text-foreground"
        aria-label="Dictated text"
      />
      {listening && interim && <p className="text-xs italic text-muted-foreground">Still hearing: {interim}</p>}

      {!listening && text.trim() !== '' && (
        <div className="flex flex-wrap items-center gap-1.5">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="gap-1"
            onClick={() => {
              void navigator.clipboard?.writeText(text).then(() => {
                setCopied(true);
                window.setTimeout(() => setCopied(false), 1500);
              });
            }}
          >
            {copied ? <Check className="h-3.5 w-3.5" strokeWidth={1.5} /> : <Copy className="h-3.5 w-3.5" strokeWidth={1.5} />}
            {copied ? 'Copied' : 'Copy'}
          </Button>
          <Button type="button" variant="ghost" size="sm" className="gap-1" onClick={cancel}>
            <Trash2 className="h-3.5 w-3.5" strokeWidth={1.5} />
            Clear
          </Button>
          <Button type="button" size="sm" className="ml-auto" onClick={() => onUse(text.trim())}>
            Use text
          </Button>
        </div>
      )}

      {notice && <p className="text-xs text-muted-foreground" aria-live="polite">{notice}</p>}
      {error && (
        <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
          <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" strokeWidth={1.5} />
          {error}
        </p>
      )}
      <p className="text-[11px] text-muted-foreground">
        {deviceOnly
          ? 'Recognised on this device by the browser.'
          : 'Live dictation uses your browser’s speech service, which may process audio on the browser vendor’s servers.'}
      </p>
    </div>
  );
}
