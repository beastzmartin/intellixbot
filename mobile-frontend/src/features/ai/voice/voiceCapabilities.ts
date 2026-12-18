/**
 * Workspace voice policy (Part 03): GET /workspaces/{id}/ai/voice/capabilities.
 *
 * On this app, voice input is "record, then transcribe": the recording goes to the backend after it ends and
 * text comes back afterwards. That is not live dictation. On-device live recognition needs a native speech
 * module that is not in the app yet (proposed, not approved).
 */
import {z} from 'zod';

import type {ApiResult} from '../../../api/client';
import {scopedRead} from '../../../api/scoped';
import {apiPaths} from '../../../config/api';
import type {ConfirmedScope} from '../../workspaces/types';

const LanguageSchema = z.object({code: z.string(), label: z.string(), deviceTag: z.string().nullable(), note: z.string()});

export const VoiceCapabilitiesSchema = z.object({
  processing: z.enum(['CLOUD', 'DEVICE_ONLY']),
  device: z.object({allowed: z.boolean()}).optional(),
  cloud: z.object({
    allowed: z.boolean(),
    streaming: z.literal(false),
    models: z.array(z.object({id: z.string(), free: z.boolean()})),
    paidFallbackAllowed: z.boolean(),
    maxAudioBytes: z.number(),
    maxAudioSeconds: z.number(),
    formats: z.array(z.string()),
  }),
  languages: z.array(LanguageSchema),
  disclosure: z.string().nullable(),
});
export type VoiceCapabilities = z.infer<typeof VoiceCapabilitiesSchema>;

export function fetchVoiceCapabilities(scope: ConfirmedScope, signal?: AbortSignal): Promise<ApiResult<VoiceCapabilities> | null> {
  return scopedRead(scope, apiPaths.workspaceAiVoiceCapabilities(scope.workspaceId), VoiceCapabilitiesSchema, {signal});
}

export const FALLBACK_LANGUAGES: ReadonlyArray<{code: string; label: string}> = [
  {code: 'auto', label: 'Auto'},
  {code: 'en', label: 'English'},
  {code: 'hi', label: 'Hindi'},
  {code: 'hinglish', label: 'Hinglish'},
  {code: 'as', label: 'Assamese'},
  {code: 'bn', label: 'Bengali'},
];

export type VoiceAvailability =
  | {kind: 'loading'}
  | {kind: 'cloud'; disclosure: string | null; maxAudioSeconds: number | null}
  | {kind: 'device_only'; message: string};

/**
 * What the voice bar may offer. When the server cannot be asked the bar still records: the server enforces
 * the workspace policy on every transcription request, so nothing is sent where it is not allowed.
 */
export function voiceAvailability(caps: VoiceCapabilities | null | undefined, loaded: boolean): VoiceAvailability {
  if (!loaded) {
    return {kind: 'loading'};
  }
  if (caps != null && !caps.cloud.allowed) {
    return {
      kind: 'device_only',
      message:
        caps.processing === 'DEVICE_ONLY'
          ? 'This workspace keeps voice on the device. On-device dictation is not available in this app yet, so type instead.'
          : 'Voice transcription is switched off or not set up for this workspace.',
    };
  }
  return {kind: 'cloud', disclosure: caps?.disclosure ?? null, maxAudioSeconds: caps?.cloud.maxAudioSeconds ?? null};
}

/** Short label for a language chip; the server list wins, the local list covers an unreachable server. */
export function languageChips(caps: VoiceCapabilities | null | undefined): ReadonlyArray<{code: string; label: string}> {
  if (caps == null || caps.languages.length === 0) {
    return FALLBACK_LANGUAGES;
  }
  return caps.languages.map(l => ({code: l.code, label: l.code === 'auto' ? 'Auto' : l.label.replace(/ \(mixed\)$/, '')}));
}
