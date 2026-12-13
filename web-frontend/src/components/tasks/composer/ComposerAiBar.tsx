'use client';

import React from 'react';
import dynamic from 'next/dynamic';
import { AlertCircle, Loader2, Mic, Undo2, Wand2, X } from 'lucide-react';
import type { DraftWarning } from '@/lib/api/ai-tasks.api';
import { WarningList } from '../ai/AiDraftEditor';

// The recorder is heavy and only needed when someone presses the mic.
const VoiceCapture = dynamic(() => import('../ai/VoiceCapture').then((m) => m.VoiceCapture), { ssr: false });

export interface AiFillNote {
  summary: string;
  warnings: DraftWarning[];
}

/**
 * The AI controls inside the task form. The person types a title (or a whole sentence), optionally more in
 * the description, then presses "Fill with AI": the same form below is filled. Voice drops a transcript in
 * and fills right away. Rendered only when AI is available to this person, so the form is simply manual otherwise.
 */
export function ComposerAiBar({
  workspaceId,
  busy,
  error,
  canFill,
  voice,
  voiceOpen,
  onToggleVoice,
  onFill,
  onTranscript,
  note,
  onUndo,
  onDismissNote,
  transcribeWith,
  hint = 'Type a title or describe the work in your own words; AI fills the rest. Nothing is saved until you assign.',
  finishVerb = 'assign',
}: {
  workspaceId: string;
  busy: boolean;
  error: string | null;
  /** Something has been typed to work from. */
  canFill: boolean;
  /** Voice limits, or null when voice is switched off. */
  voice: { maxSeconds: number; maxBytes: number } | null;
  voiceOpen: boolean;
  onToggleVoice: () => void;
  onFill: () => void;
  onTranscript: (text: string) => void;
  note: AiFillNote | null;
  onUndo: () => void;
  onDismissNote: () => void;
  /** Where speech is transcribed; the task AI endpoint by default (ideas pass their own). */
  transcribeWith?: (audio: Blob, fileName: string, language?: string) => Promise<{ text: string }>;
  /** Hint beside the buttons. */
  hint?: string;
  /** What the person creates at the end, for the note ("assign", "save"). */
  finishVerb?: string;
}) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onFill}
          disabled={busy || !canFill}
          title={canFill ? 'Let AI fill the form from what you wrote (Ctrl + J)' : 'Write the task or a sentence about it first'}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" strokeWidth={1.5} /> : <Wand2 className="h-3.5 w-3.5 text-primary" strokeWidth={1.5} />}
          {busy ? 'Filling in…' : 'Fill with AI'}
        </button>
        {voice && (
          <button
            type="button"
            onClick={onToggleVoice}
            aria-pressed={voiceOpen}
            disabled={busy}
            className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-surface px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-surface-hover aria-pressed:bg-surface-active disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Mic className="h-3.5 w-3.5" strokeWidth={1.5} />
            Speak
          </button>
        )}
        <span className="text-[11px] text-muted-foreground">
          {busy ? 'This can take up to a minute.' : hint}
        </span>
      </div>

      {voice && voiceOpen && (
        <div className="rounded-xl border border-border bg-surface p-3">
          <VoiceCapture workspaceId={workspaceId} maxSeconds={voice.maxSeconds} maxBytes={voice.maxBytes} disabled={busy} onTranscript={onTranscript} transcribeWith={transcribeWith} />
        </div>
      )}

      {error && (
        <p role="alert" className="flex items-start gap-1.5 text-xs text-destructive">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" strokeWidth={1.5} /> {error}
        </p>
      )}

      {note && (
        <div role="status" className="rounded-xl border border-primary/25 bg-primary/5 px-3 py-2.5">
          <div className="flex items-start justify-between gap-2">
            <p className="text-xs text-foreground">
              <Wand2 className="mr-1 inline h-3.5 w-3.5 text-primary" strokeWidth={1.5} aria-hidden />
              AI filled {note.summary}. Check them below before you {finishVerb}.
            </p>
            <div className="flex shrink-0 items-center gap-1">
              <button type="button" onClick={onUndo} className="inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs text-muted-foreground hover:bg-surface-hover hover:text-foreground">
                <Undo2 className="h-3 w-3" strokeWidth={1.75} /> Undo
              </button>
              <button type="button" onClick={onDismissNote} aria-label="Hide note" className="inline-flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-hover hover:text-foreground">
                <X className="h-3 w-3" strokeWidth={1.75} />
              </button>
            </div>
          </div>
          {note.warnings.length > 0 && <div className="mt-2"><WarningList warnings={note.warnings} /></div>}
        </div>
      )}
    </div>
  );
}
