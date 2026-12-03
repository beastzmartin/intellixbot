/**
 * Explicit typed state machine for the AI Voice-to-Task & Text-to-Task lifecycle.
 *
 * Prevents invalid transitions and guarantees deterministic cancellation,
 * error recovery, and cleanup across recording, upload, transcription,
 * generation, server validation, and idempotent creation.
 */

export type AiProcessingState =
  | 'IDLE'
  | 'RECORDING'
  | 'RECORDING_PAUSED'
  | 'RECORDING_READY'
  | 'UPLOADING'
  | 'TRANSCRIBING'
  | 'TRANSCRIPT_READY'
  | 'GENERATING'
  | 'DRAFT_READY'
  | 'VALIDATING'
  | 'SUBMITTING'
  | 'COMPLETED'
  | 'CANCELLED'
  | 'FAILED';

export type AiProcessingEvent =
  | 'START_RECORDING'
  | 'PAUSE_RECORDING'
  | 'RESUME_RECORDING'
  | 'STOP_RECORDING'
  | 'PICK_AUDIO'
  | 'BEGIN_UPLOAD'
  | 'BEGIN_TRANSCRIBE'
  | 'TRANSCRIBE_SUCCEEDED'
  | 'BEGIN_GENERATE'
  | 'GENERATE_SUCCEEDED'
  | 'BEGIN_VALIDATE'
  | 'VALIDATE_SUCCEEDED'
  | 'BEGIN_SUBMIT'
  | 'SUBMIT_SUCCEEDED'
  | 'CANCEL'
  | 'FAIL'
  | 'RESET';

const ALLOWED_TRANSITIONS: Readonly<Record<AiProcessingState, ReadonlySet<AiProcessingEvent>>> = {
  IDLE: new Set([
    'START_RECORDING',
    'PICK_AUDIO',
    'BEGIN_GENERATE',
    'RESET',
  ]),
  RECORDING: new Set(['PAUSE_RECORDING', 'STOP_RECORDING', 'CANCEL', 'FAIL']),
  RECORDING_PAUSED: new Set(['RESUME_RECORDING', 'STOP_RECORDING', 'CANCEL', 'FAIL']),
  RECORDING_READY: new Set(['BEGIN_UPLOAD', 'BEGIN_TRANSCRIBE', 'START_RECORDING', 'CANCEL', 'RESET']),
  UPLOADING: new Set(['BEGIN_TRANSCRIBE', 'CANCEL', 'FAIL']),
  TRANSCRIBING: new Set(['TRANSCRIBE_SUCCEEDED', 'CANCEL', 'FAIL']),
  TRANSCRIPT_READY: new Set(['BEGIN_GENERATE', 'START_RECORDING', 'PICK_AUDIO', 'CANCEL', 'RESET']),
  GENERATING: new Set(['GENERATE_SUCCEEDED', 'CANCEL', 'FAIL']),
  DRAFT_READY: new Set(['BEGIN_VALIDATE', 'BEGIN_SUBMIT', 'BEGIN_GENERATE', 'CANCEL', 'RESET']),
  VALIDATING: new Set(['VALIDATE_SUCCEEDED', 'CANCEL', 'FAIL']),
  SUBMITTING: new Set(['SUBMIT_SUCCEEDED', 'FAIL']),
  COMPLETED: new Set(['START_RECORDING', 'PICK_AUDIO', 'BEGIN_GENERATE', 'RESET']),
  CANCELLED: new Set(['START_RECORDING', 'PICK_AUDIO', 'BEGIN_GENERATE', 'RESET']),
  FAILED: new Set(['START_RECORDING', 'PICK_AUDIO', 'BEGIN_GENERATE', 'BEGIN_TRANSCRIBE', 'BEGIN_VALIDATE', 'BEGIN_SUBMIT', 'RESET']),
};

export function canTransitionAiState(
  current: AiProcessingState,
  event: AiProcessingEvent,
): boolean {
  return ALLOWED_TRANSITIONS[current].has(event);
}

export function transitionAiState(
  current: AiProcessingState,
  event: AiProcessingEvent,
): AiProcessingState {
  if (!canTransitionAiState(current, event)) {
    return current;
  }
  switch (event) {
    case 'START_RECORDING':
    case 'RESUME_RECORDING':
      return 'RECORDING';
    case 'PAUSE_RECORDING':
      return 'RECORDING_PAUSED';
    case 'STOP_RECORDING':
    case 'PICK_AUDIO':
      return 'RECORDING_READY';
    case 'BEGIN_UPLOAD':
      return 'UPLOADING';
    case 'BEGIN_TRANSCRIBE':
      return 'TRANSCRIBING';
    case 'TRANSCRIBE_SUCCEEDED':
      return 'TRANSCRIPT_READY';
    case 'BEGIN_GENERATE':
      return 'GENERATING';
    case 'GENERATE_SUCCEEDED':
    case 'VALIDATE_SUCCEEDED':
      return 'DRAFT_READY';
    case 'BEGIN_VALIDATE':
      return 'VALIDATING';
    case 'BEGIN_SUBMIT':
      return 'SUBMITTING';
    case 'SUBMIT_SUCCEEDED':
      return 'COMPLETED';
    case 'CANCEL':
      return 'CANCELLED';
    case 'FAIL':
      return 'FAILED';
    case 'RESET':
      return 'IDLE';
  }
}
