import {
  deliverySemantic,
  deliveryStateText,
  formatRunDuration,
  HistoryPageSchema,
  isMessageStep,
  StepDeliveriesSchema,
} from '../../src/features/automations/types/governance';

describe('Automation Studio Parts 6–7 — mobile contracts', () => {
  it('parses history and keeps money optional (server withholds it without billing access)', () => {
    const page = HistoryPageSchema.parse({
      runs: [
        {
          id: 'r1',
          ruleId: 'a1',
          ruleName: 'Escalate',
          version: 2,
          triggerKind: 'EVENT',
          ranAs: {userId: 'u1', name: 'Asha'},
          status: 'SUCCEEDED',
          failureCode: null,
          pausedReason: null,
          createdAt: '2027-01-04T09:00:00.000Z',
          durationMs: 1200,
          steps: {total: 3, failed: 0, skipped: 1, retries: 0, modules: ['tasks']},
          billing: {status: 'NONE'},
          link: '/automations/runs/r1',
        },
      ],
      nextCursor: null,
      billingVisible: false,
      restricted: ['charges', 'transactions'],
      window: {},
    });
    expect(page.runs[0]?.billing.charges).toBeUndefined();
    expect(page.restricted).toEqual(['charges', 'transactions']);
  });

  it('words delivery states the server sends', () => {
    const d = StepDeliveriesSchema.parse({
      runId: 'r1',
      stepId: 's1',
      costVisible: false,
      deliveries: [{id: 'd1', channel: 'IN_APP', state: 'NEEDS_REVIEW', recipient: {userId: 'u1', name: null}}],
    });
    expect(deliveryStateText(d.deliveries[0]?.state ?? "")).toMatch(/administrator will confirm/);
    expect(deliverySemantic('DELIVERED')).toBe('success');
    expect(deliverySemantic('NOT_SENT')).toBe('warning');
    expect(deliverySemantic('QUEUED')).toBe('neutral');
    expect(deliveryStateText('SOMETHING_ELSE')).toBe('something else');
  });

  it('recognises message steps and formats durations', () => {
    expect(isMessageStep({capability: 'notifications.action.send_message@1'})).toBe(true);
    expect(isMessageStep({capability: 'tasks.action.add_comment@1'})).toBe(false);
    expect(formatRunDuration(null)).toBe('—');
    expect(formatRunDuration(850)).toBe('850 ms');
    expect(formatRunDuration(90_000)).toBe('2 min');
  });
});
