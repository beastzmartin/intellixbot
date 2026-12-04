import test from 'node:test';
import assert from 'node:assert/strict';
import {
  deviceTagFor,
  foldRecognition,
  joinSegments,
  micActive,
  nextVoiceState,
  onDeviceRecognition,
  recognitionConstructor,
  recognitionErrorMessage,
} from '../../src/lib/voice/voice-logic.ts';

test('voice session: state machine follows the documented lifecycle', () => {
  let s = nextVoiceState('idle', 'START');
  assert.equal(s, 'requesting_permission');
  assert.equal(micActive(s), true);
  s = nextVoiceState(s, 'PERMISSION_GRANTED');
  assert.equal(s, 'recording');
  s = nextVoiceState(s, 'PAUSE');
  assert.equal(s, 'paused');
  s = nextVoiceState(s, 'RESUME');
  s = nextVoiceState(s, 'STOP');
  assert.equal(s, 'processing');
  assert.equal(micActive(s), false);
  assert.equal(nextVoiceState(s, 'DONE'), 'completed');
  assert.equal(nextVoiceState('requesting_permission', 'PERMISSION_DENIED'), 'failed');
  assert.equal(nextVoiceState('recording', 'CANCEL'), 'cancelled');
  // Late or out-of-order events never corrupt the state
  assert.equal(nextVoiceState('idle', 'DONE'), 'idle');
  assert.equal(nextVoiceState('completed', 'PAUSE'), 'completed');
});

test('voice session: final results are kept once, interim text is replaced', () => {
  const r = (t: string, isFinal: boolean) => ({ 0: { transcript: t }, length: 1, isFinal });
  let f = foldRecognition([], [r('call the vendor', false)], 0);
  assert.deepEqual(f.confirmed, []);
  assert.equal(f.interim, 'call the vendor');
  f = foldRecognition(f.confirmed, [r('call the vendor kal', true), r('subah', false)], 0);
  assert.deepEqual(f.confirmed, ['call the vendor kal']);
  assert.equal(f.interim, 'subah');
  // A browser repeating a final result must not duplicate it
  f = foldRecognition(f.confirmed, [r('call the vendor kal', true), r('subah 10 baje', true)], 0);
  assert.equal(joinSegments(f.confirmed), 'call the vendor kal subah 10 baje');
});

test('voice session: confirmed text survives across runs', () => {
  assert.equal(joinSegments(['first part', undefined, '  ', 'second part']), 'first part second part');
});

test('voice session: browser support and on-device detection', async () => {
  assert.equal(recognitionConstructor({}), null);
  const Webkit = function () {} as unknown as new () => unknown;
  assert.equal(recognitionConstructor({ webkitSpeechRecognition: Webkit }), Webkit);
  // No availability API: never assume on-device
  assert.equal(await onDeviceRecognition(Webkit as never, 'hi-IN'), false);
  const Local = Object.assign(function () {}, { available: async () => 'available' });
  assert.equal(await onDeviceRecognition(Local as never, 'hi-IN'), true);
  const Downloadable = Object.assign(function () {}, { available: async () => 'downloadable' });
  assert.equal(await onDeviceRecognition(Downloadable as never, 'as-IN'), false);
});

test('voice session: languages and errors', () => {
  assert.equal(deviceTagFor('hi'), 'hi-IN');
  assert.equal(deviceTagFor('as'), 'as-IN');
  assert.equal(deviceTagFor('auto', undefined, 'en-GB'), 'en-GB');
  assert.equal(deviceTagFor('auto'), 'en-IN');
  assert.match(recognitionErrorMessage('not-allowed'), /blocked/);
  assert.match(recognitionErrorMessage('network'), /kept/);
});
