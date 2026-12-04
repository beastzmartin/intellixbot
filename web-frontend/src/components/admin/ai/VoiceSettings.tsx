'use client';

import React, { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { ActionDialog, Check, Field, LoadState, Panel, useAdmin, adminSend } from '@/components/admin/kit';
import { AI, Dot, KeyValue } from '@/components/admin/ai/shared';

interface VoiceSettingsData {
  aiEnabled: boolean;
  transcriptionEnabled: boolean;
  deviceDictationEnabled: boolean;
  transcriptionPaidFallback: boolean;
  models: Array<{ id: string; available: boolean; free: boolean }>;
  maxAudioSeconds: number;
  maxAudioBytes: number;
  maxConcurrentTranscriptions: number;
  transcriptionQueueLimit: number;
  voiceLanguages: string[];
  allLanguages: Array<{ code: string; label: string; note: string }>;
  localEngine: { status: 'NOT_INSTALLED'; note: string };
  retention: { recordings: string; transcriptPreviews: string; transcriptCacheSeconds: number };
}

type Draft = {
  transcriptionEnabled: boolean;
  deviceDictationEnabled: boolean;
  transcriptionPaidFallback: boolean;
  maxAudioMinutes: string;
  maxConcurrentTranscriptions: string;
  transcriptionQueueLimit: string;
  voiceLanguages: string[];
};

/**
 * Super Admin voice controls: cloud transcription and device dictation switches, free-to-paid fallback, limits,
 * offered languages, and what is kept. Models are chosen on the Defaults tab; per-workspace privacy lives on each
 * workspace's AI settings.
 */
export function VoiceSettings({ canManage }: { canManage: boolean }) {
  const { data, error, loading, reload } = useAdmin<VoiceSettingsData>(`${AI}/voice`);
  const [draft, setDraft] = useState<Draft | null>(null);

  const open = () =>
    data &&
    setDraft({
      transcriptionEnabled: data.transcriptionEnabled,
      deviceDictationEnabled: data.deviceDictationEnabled,
      transcriptionPaidFallback: data.transcriptionPaidFallback,
      maxAudioMinutes: String(Math.round(data.maxAudioSeconds / 60)),
      maxConcurrentTranscriptions: String(data.maxConcurrentTranscriptions),
      transcriptionQueueLimit: String(data.transcriptionQueueLimit),
      voiceLanguages: data.voiceLanguages,
    });

  return (
    <LoadState error={error} loading={loading} has={Boolean(data)} onRetry={reload}>
      {data && (
        <div className="grid max-w-5xl grid-cols-1 gap-6 lg:grid-cols-2">
          <Panel
            title="Voice input"
            hint="Applies to every workspace. Workspaces can only narrow it"
            actions={canManage ? <Button size="sm" variant="secondary" onClick={open}>Edit</Button> : undefined}
          >
            <div className="px-5 pb-5">
              <KeyValue
                items={[
                  ['AI (global)', <Dot key="ai" tone={data.aiEnabled ? 'ok' : 'bad'} label={data.aiEnabled ? 'On' : 'Off'} />],
                  ['Cloud transcription', <Dot key="t" tone={data.transcriptionEnabled ? 'ok' : 'off'} label={data.transcriptionEnabled ? 'On' : 'Off'} />],
                  ['Browser and device dictation', <Dot key="d" tone={data.deviceDictationEnabled ? 'ok' : 'off'} label={data.deviceDictationEnabled ? 'Allowed' : 'Off'} />],
                  ['Free model may fall back to paid', data.transcriptionPaidFallback ? 'Yes' : 'No — free failures stay free'],
                  ['Longest recording', `${Math.round(data.maxAudioSeconds / 60)} min · ${Math.round(data.maxAudioBytes / 1_048_576)} MB`],
                  ['Transcriptions at once (per server)', `${data.maxConcurrentTranscriptions}, ${data.transcriptionQueueLimit} may wait`],
                  ['Languages offered', data.allLanguages.filter((l) => data.voiceLanguages.includes(l.code)).map((l) => l.label).join(', ')],
                ]}
              />
            </div>
          </Panel>

          <Panel title="Transcription engines" hint="Order used for recorded audio. Change it on the Defaults tab">
            <ol className="space-y-2 px-5 pb-5 text-sm">
              {data.models.map((m, i) => (
                <li key={m.id} className="flex items-center justify-between gap-3">
                  <span className="min-w-0 truncate font-mono text-xs">
                    {i + 1}. {m.id}
                  </span>
                  <span className="flex shrink-0 items-center gap-3 text-xs text-muted-foreground">
                    {m.free ? 'Free' : 'Paid'}
                    <Dot tone={m.available ? 'ok' : 'bad'} label={m.available ? 'Available' : 'Not in catalog'} />
                  </span>
                </li>
              ))}
              <li className="flex items-center justify-between gap-3 border-t border-border pt-2">
                <span className="text-xs">Local engine (whisper.cpp)</span>
                <Dot tone="off" label="Not installed" />
              </li>
            </ol>
          </Panel>

          <Panel title="What is kept" hint="Transcript previews and their retention are set under Settings → Privacy">
            <div className="px-5 pb-5">
              <KeyValue
                items={[
                  ['Recordings', data.retention.recordings],
                  ['Transcript previews', data.retention.transcriptPreviews],
                  [
                    'Transcript cache',
                    data.retention.transcriptCacheSeconds > 0
                      ? `Up to ${Math.round(data.retention.transcriptCacheSeconds / 3600)} h, keyed by the recording’s hash`
                      : 'Off',
                  ],
                ]}
              />
            </div>
          </Panel>
        </div>
      )}

      {draft && data && (
        <ActionDialog
          title="Change voice settings"
          confirm="Save"
          onClose={() => setDraft(null)}
          onConfirm={async (reason) => {
            await adminSend('PUT', `${AI}/voice`, {
              transcriptionEnabled: draft.transcriptionEnabled,
              deviceDictationEnabled: draft.deviceDictationEnabled,
              transcriptionPaidFallback: draft.transcriptionPaidFallback,
              maxAudioSeconds: Math.round(Number(draft.maxAudioMinutes) * 60),
              maxConcurrentTranscriptions: Number(draft.maxConcurrentTranscriptions),
              transcriptionQueueLimit: Number(draft.transcriptionQueueLimit),
              voiceLanguages: draft.voiceLanguages,
              reason,
            });
            setDraft(null);
            await reload();
          }}
          disabled={draft.voiceLanguages.length === 0}
        >
          <div className="space-y-3">
            <Check name="Cloud transcription" hint="Off refuses every recorded-audio transcription" checked={draft.transcriptionEnabled} onChange={(v) => setDraft({ ...draft, transcriptionEnabled: v })} />
            <Check name="Browser and device dictation" hint="Live dictation with the browser’s or phone’s own recogniser" checked={draft.deviceDictationEnabled} onChange={(v) => setDraft({ ...draft, deviceDictationEnabled: v })} />
            <Check
              name="Free model may fall back to a paid model"
              hint="Off: when the first model is free and fails, nothing billable is tried"
              checked={draft.transcriptionPaidFallback}
              onChange={(v) => setDraft({ ...draft, transcriptionPaidFallback: v })}
            />
            <Field name="Longest recording, minutes" type="number" value={draft.maxAudioMinutes} onChange={(v) => setDraft({ ...draft, maxAudioMinutes: v })} hint="1–120" />
            <Field name="Transcriptions at once per server" type="number" value={draft.maxConcurrentTranscriptions} onChange={(v) => setDraft({ ...draft, maxConcurrentTranscriptions: v })} hint="1–64" />
            <Field name="Waiting transcriptions allowed" type="number" value={draft.transcriptionQueueLimit} onChange={(v) => setDraft({ ...draft, transcriptionQueueLimit: v })} hint="0–500; beyond this people are asked to retry" />
            <fieldset>
              <legend className="mb-1 text-sm font-medium">Languages offered</legend>
              <div className="space-y-1.5">
                {data.allLanguages.map((l) => (
                  <Check
                    key={l.code}
                    name={l.label}
                    hint={l.note}
                    checked={draft.voiceLanguages.includes(l.code)}
                    onChange={(v) =>
                      setDraft({ ...draft, voiceLanguages: v ? [...draft.voiceLanguages, l.code] : draft.voiceLanguages.filter((c) => c !== l.code) })
                    }
                  />
                ))}
              </div>
            </fieldset>
          </div>
        </ActionDialog>
      )}
    </LoadState>
  );
}
