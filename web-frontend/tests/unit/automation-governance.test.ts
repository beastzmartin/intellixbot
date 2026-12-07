import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  formatDuration,
  placeholderValues,
  reasonText,
  simStatusText,
  simTone,
  type TemplatePlaceholder,
} from '../../src/lib/automations/governance.ts';

describe('Automation Studio Part 7 — governance presentation', () => {
  it('words simulated states and tones them consistently', () => {
    assert.equal(simStatusText('WOULD_RUN'), 'Would run');
    assert.equal(simStatusText('NOT_REACHED'), 'Not reached (other branch)');
    assert.equal(simTone('WOULD_RUN'), 'success');
    assert.equal(simTone('WOULD_FAIL'), 'destructive');
    assert.equal(simTone('WOULD_PAUSE'), 'warning');
    assert.equal(simTone('WOULD_SKIP'), 'secondary');
  });

  it('translates server reason codes and falls back to readable text', () => {
    assert.equal(reasonText('RULE_BUDGET_EXCEEDED'), 'This automation used its budget');
    assert.equal(reasonText('CAPABILITY_UNAVAILABLE:BILLING_CONTRACT_MISSING'), 'Not available in this workspace');
    assert.equal(reasonText('SOMETHING_NEW'), 'something new');
    assert.equal(reasonText(null), '');
  });

  it('formats durations', () => {
    assert.equal(formatDuration(null), '—');
    assert.equal(formatDuration(850), '850 ms');
    assert.equal(formatDuration(12_340), '12.3 s');
    assert.equal(formatDuration(240_000), '4 min');
  });

  it('sends only filled placeholder values', () => {
    const ps: TemplatePlaceholder[] = [
      { key: 'm.memberIds', nodeId: 'm', field: 'memberIds', label: 'People', type: 'uuid[]', entity: 'user', required: false },
      { key: 'scope.id', nodeId: null, field: 'id', label: 'Project', type: 'uuid', entity: 'project', required: true },
    ];
    assert.deepEqual(placeholderValues(ps, { 'm.memberIds': [], 'scope.id': 'p1', 'other.key': 'x' }), { 'scope.id': 'p1' });
  });
});
