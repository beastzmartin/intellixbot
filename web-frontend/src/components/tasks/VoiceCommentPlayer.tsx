'use client';

import React, { useEffect, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { tasksApi, type TaskComment } from '@/lib/api/tasks.api';
import { clock, voiceSegments } from '@/lib/voice/transcript';

/**
 * Plays a voice comment through the authorized attachment download and shows its transcript: still being made,
 * failed (the author can retry), unavailable, or done (the author can correct it; the machine transcript is kept).
 * Timestamps are shown only when the speech model returned them.
 */
export function VoiceCommentPlayer({
  attachmentId,
  durationSeconds,
  transcript,
  transcriptStatus,
  taskId,
  commentId,
  segments,
  edited,
  canEdit = false,
  onChanged,
}: {
  attachmentId: string;
  durationSeconds?: number | null;
  transcript?: string | null;
  transcriptStatus?: string | null;
  taskId?: string;
  commentId?: string;
  segments?: TaskComment['transcriptSegments'];
  edited?: boolean;
  /** The current user recorded this voice note. */
  canEdit?: boolean;
  /** Called with the updated comment after a retry or an edit, or to ask the parent to reload. */
  onChanged?: (comment?: TaskComment) => void;
}) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'loading' | 'error'>('idle');
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(transcript || '');
  const [showTimes, setShowTimes] = useState(false);

  useEffect(() => () => {
    if (url) URL.revokeObjectURL(url);
  }, [url]);

  useEffect(() => {
    if (!editing) setDraft(transcript || '');
  }, [transcript, editing]);

  const load = async () => {
    setState('loading');
    try {
      const { blob } = await tasksApi.downloadTaskAttachmentBlob(attachmentId, true);
      setUrl(URL.createObjectURL(blob));
      setState('idle');
    } catch {
      setState('error');
    }
  };

  const act = async (run: () => Promise<TaskComment>) => {
    if (busy) return; // one request at a time
    setBusy(true);
    setActionError(null);
    try {
      const updated = await run();
      setEditing(false);
      onChanged?.(updated);
    } catch (e) {
      setActionError(e instanceof Error && e.message ? e.message : 'That did not work. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const retry = () =>
    taskId && commentId ? act(() => tasksApi.retryVoiceTranscript(taskId, commentId)) : undefined;
  const save = () =>
    taskId && commentId && draft.trim()
      ? act(() => tasksApi.editVoiceTranscript(taskId, commentId, draft.trim()))
      : undefined;

  const parts = voiceSegments(segments);
  const length = durationSeconds && durationSeconds > 0 ? clock(durationSeconds) : null;
  const actionable = Boolean(canEdit && taskId && commentId);
  const small = 'text-[11px]';
  const linkBtn = 'font-medium text-primary hover:underline disabled:opacity-50';

  return (
    <div className="space-y-1.5">
      {url ? (
        <audio controls autoPlay src={url} className="h-8 w-full" aria-label="Voice comment" />
      ) : (
        <button
          type="button"
          onClick={() => void load()}
          disabled={state === 'loading'}
          className="inline-flex items-center gap-1.5 rounded-md border border-border px-2.5 py-1 text-[11px] font-medium hover:bg-muted"
        >
          {state === 'loading' ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : null}
          Play voice note{length ? ` (${length})` : ''}
        </button>
      )}
      {state === 'error' ? <p className={`${small} text-destructive`}>Could not load the voice note.</p> : null}

      {editing ? (
        <div className="space-y-1">
          <label className="sr-only" htmlFor={`transcript-${commentId}`}>
            Transcript
          </label>
          <textarea
            id={`transcript-${commentId}`}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={3}
            maxLength={20000}
            className="w-full rounded-md border border-border bg-background p-2 text-[12px]"
          />
          <div className={`flex gap-3 ${small}`}>
            <button type="button" onClick={() => void save()} disabled={busy || !draft.trim()} className={linkBtn}>
              {busy ? 'Saving…' : 'Save transcript'}
            </button>
            <button
              type="button"
              onClick={() => setEditing(false)}
              disabled={busy}
              className="text-muted-foreground hover:underline"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : transcriptStatus === 'PROCESSING' ? (
        <p className={`${small} inline-flex items-center gap-1.5 text-muted-foreground`} role="status">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
          Transcribing the voice note…
          {onChanged ? (
            <button type="button" onClick={() => onChanged()} className={linkBtn}>
              Check again
            </button>
          ) : null}
        </p>
      ) : transcript ? (
        <div className="space-y-1">
          <p className={`${small} italic text-muted-foreground`}>
            <span className="not-italic font-medium">Transcript{edited ? ' (edited)' : ''}: </span>
            {transcript}
          </p>
          <div className={`flex gap-3 ${small}`}>
            {parts.length && !edited ? (
              <button type="button" onClick={() => setShowTimes((v) => !v)} className={linkBtn}>
                {showTimes ? 'Hide timestamps' : 'Show timestamps'}
              </button>
            ) : null}
            {actionable ? (
              <button type="button" onClick={() => setEditing(true)} className={linkBtn}>
                Edit transcript
              </button>
            ) : null}
          </div>
          {showTimes && parts.length ? (
            <ol className={`${small} space-y-0.5 text-muted-foreground`}>
              {parts.map((p, i) => (
                <li key={i}>
                  <span className="font-mono tabular-nums">{clock(p.start)}</span> {p.text}
                </li>
              ))}
            </ol>
          ) : null}
        </div>
      ) : transcriptStatus === 'FAILED' ? (
        <p className={`${small} text-muted-foreground`}>
          Transcription failed. The voice note is saved.{' '}
          {actionable ? (
            <button type="button" onClick={() => void retry()} disabled={busy} className={linkBtn}>
              {busy ? 'Trying again…' : 'Try again'}
            </button>
          ) : null}
        </p>
      ) : transcriptStatus === 'UNAVAILABLE' ? (
        <p className={`${small} text-muted-foreground`}>
          Transcription is not available in this workspace.
          {actionable ? (
            <>
              {' '}
              <button type="button" onClick={() => void retry()} disabled={busy} className={linkBtn}>
                Try again
              </button>
            </>
          ) : null}
        </p>
      ) : null}
      {actionError ? <p className={`${small} text-destructive`}>{actionError}</p> : null}
    </div>
  );
}
