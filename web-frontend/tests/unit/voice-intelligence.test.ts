import test from 'node:test';
import assert from 'node:assert/strict';
import { FALLBACK_LANGUAGES, microphoneErrorMessage } from '../../src/lib/voice/voice-logic.ts';
import { clock, voiceSegments } from '../../src/lib/voice/transcript.ts';

test('a refused or missing microphone gets guidance and an upload alternative', () => {
  for (const name of ['NotAllowedError', 'PermissionDeniedError', 'SecurityError'])
    assert.match(microphoneErrorMessage({ name }), /blocked.*upload a recording/);
  assert.match(microphoneErrorMessage({ name: 'NotFoundError' }), /No microphone was found/);
  assert.match(microphoneErrorMessage({ name: 'NotReadableError' }), /in use by another app/);
  assert.match(microphoneErrorMessage(new Error('weird')), /could not be started/);
  assert.match(microphoneErrorMessage(null), /could not be started/);
});

test('voice transcript segments parse from either shape and drop malformed pieces', () => {
  const parts = [
    { start: 0, end: 1.2, text: 'kal client ko' },
    { start: 1.2, end: 2.5, text: 'call karna' },
  ];
  assert.deepEqual(voiceSegments(parts), parts);
  assert.deepEqual(voiceSegments(JSON.stringify(parts)), parts);
  assert.deepEqual(voiceSegments('not json'), []);
  assert.deepEqual(voiceSegments([{ start: 'x', end: 1, text: 'a' }, null, { start: 0, end: 1 }]), []);
  assert.deepEqual(voiceSegments(null), []);
});

test('timestamps read as m:ss and Bengali is offered alongside Hindi and Assamese', () => {
  assert.equal(clock(0), '0:00');
  assert.equal(clock(75.9), '1:15');
  assert.equal(clock(-3), '0:00');
  assert.deepEqual(
    FALLBACK_LANGUAGES.map((l) => l.code),
    ['auto', 'en', 'hi', 'hinglish', 'as', 'bn'],
  );
});
