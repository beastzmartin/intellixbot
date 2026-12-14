import { describe, it } from 'node:test';
import assert from 'node:assert';
import { changesOf, parseLimits, problemsOf, statusReason, toForm } from '../../src/lib/integrations/assistant-settings.ts';

const saved = { enabled: false, platformNumber: false, workspaceNumber: false, tasks: true, ideas: false, voice: false, manageTasks: true, language: 'auto' as const };
const form = (over = {}) => ({ ...toForm(saved), ...over });

describe('WhatsApp assistant settings form', () => {
  it('sends only what changed, and nothing about limits or money', () => {
    assert.strictEqual(changesOf(form(), saved), null);
    assert.deepStrictEqual(changesOf(form({ enabled: true, platformNumber: true }), saved), { enabled: true, platformNumber: true });
    assert.deepStrictEqual(Object.keys(toForm({ ...saved, repliesPerMonth: 5 } as any)), ['enabled', 'platformNumber', 'workspaceNumber', 'tasks', 'ideas', 'voice', 'manageTasks', 'language']);
    assert.deepStrictEqual(changesOf(form({ language: 'hi', manageTasks: false }), saved), { manageTasks: false, language: 'hi' });
  });

  it('needs a number and something to create before it is switched on', () => {
    assert.deepStrictEqual(Object.keys(problemsOf(form({ enabled: true, tasks: false }), false)), ['platformNumber', 'tasks']);
    assert.deepStrictEqual(Object.keys(problemsOf(form({ enabled: true, workspaceNumber: true }), false)), ['workspaceNumber']);
    assert.deepStrictEqual(problemsOf(form({ enabled: true, platformNumber: true }), false), {});
    assert.deepStrictEqual(problemsOf(form(), false), {}, 'an assistant that stays off can be saved as it is');
  });

  it('explains what blocks it', () => {
    assert.strictEqual(statusReason('ENABLED'), null);
    assert.match(statusReason('NOT_IN_ROLLOUT') || '', /not available for this workspace/i);
  });
});

describe('WhatsApp assistant limits (platform staff)', () => {
  const text = (over = {}) => ({ textPerUserPerDay: '100', voicePerUserPerDay: '20', requestsPerDay: '500', repliesPerMonth: '1000', ...over });

  it('never turns an empty or out-of-range limit into a number', () => {
    assert.deepStrictEqual(parseLimits(text()), { textPerUserPerDay: 100, voicePerUserPerDay: 20, requestsPerDay: 500, repliesPerMonth: 1000 });
    for (const bad of ['', '0', '1001', '1.5', 'x']) assert.strictEqual(parseLimits(text({ textPerUserPerDay: bad })), null, bad);
    assert.strictEqual(parseLimits(text({ voicePerUserPerDay: '0' }))?.voicePerUserPerDay, 0);
  });
});
