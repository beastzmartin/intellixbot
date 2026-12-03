/**
 * Audio transcription transport over backend AI Engine endpoints.
 *
 * Supports base64 JSON (`/transcribe`) and multipart file upload (`/transcribe/upload`)
 * for both Tasks AI and Ideas AI without ever contacting third-party AI APIs directly.
 */

import type {RecordedAudioPayload} from '../../../infrastructure/audio';
import type {ConfirmedScope} from '../../workspaces/types';
import {transcribeTaskAudioBase64, transcribeTaskAudioUpload} from '../api/aiApi';
import type {TranscribeResult} from '../types';

export interface TranscriptionOutcome {
  readonly ok: boolean;
  readonly result?: TranscribeResult | undefined;
  readonly error?: string | undefined;
}

export async function transcribeRecordedAudio(
  scope: ConfirmedScope,
  audio: RecordedAudioPayload,
  language?: string,
): Promise<TranscriptionOutcome> {
  if (audio.base64 != null && audio.base64.trim() !== '') {
    const write = await transcribeTaskAudioBase64(scope, {
      audioBase64: audio.base64,
      language: language === 'auto' ? undefined : language,
    });
    if (!write.stillCurrent) {
      return {ok: false, error: 'Workspace changed during transcription.'};
    }
    if (write.result.ok) {
      return {ok: true, result: write.result.data};
    }
    return {ok: false, error: write.result.problem.detail ?? 'Transcription failed.'};
  }

  if (audio.uri != null && audio.uri.trim() !== '') {
    const form = new FormData();
    const filePart = {
      uri: audio.uri,
      name: audio.fileName,
      type: audio.mimeType,
    } as unknown as Blob;
    form.append('file', filePart);
    if (language != null && language !== '' && language !== 'auto') {
      form.append('language', language);
    }
    const write = await transcribeTaskAudioUpload(scope, form);
    if (!write.stillCurrent) {
      return {ok: false, error: 'Workspace changed during transcription.'};
    }
    if (write.result.ok) {
      return {ok: true, result: write.result.data};
    }
    return {ok: false, error: write.result.problem.detail ?? 'Audio upload transcription failed.'};
  }

  return {ok: false, error: 'Recorded audio payload has neither base64 nor file URI.'};
}
