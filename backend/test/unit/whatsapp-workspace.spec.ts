import { toInteractive } from '../../src/modules/integrations-hub/messaging/whatsapp-message';
import {
  detectLanguage,
  inLanguage,
} from '../../src/modules/integrations-hub/messaging/whatsapp-assistant-language';
import {
  REPLIES,
  routeMessage,
  routeTap,
  taskPosition,
} from '../../src/modules/integrations-hub/messaging/whatsapp-assistant-router';
import { parseSimpleEdit } from '../../src/modules/integrations-hub/messaging/whatsapp-draft-edit';
import { parseWhatsAppWebhook } from '../../src/modules/integrations-hub/messaging/whatsapp-inbound.service';

describe('interactive messages', () => {
  const o = (n: number, title = 'Go') =>
    Array.from({ length: n }, (_, i) => ({ id: `m:${i}`, title }));

  it('stays inside the limits of WhatsApp, or is not sent as buttons at all', () => {
    expect(toInteractive({ kind: 'BUTTONS', bodyText: 'x', options: o(3) })).toMatchObject({
      type: 'button',
    });
    expect(toInteractive({ kind: 'BUTTONS', bodyText: 'x', options: o(4) })).toBeNull();
    expect(toInteractive({ kind: 'LIST', bodyText: 'x', options: o(10) })).toMatchObject({
      type: 'list',
    });
    expect(toInteractive({ kind: 'LIST', bodyText: 'x', options: o(11) })).toBeNull();
    expect(toInteractive({ kind: 'LIST', bodyText: 'x'.repeat(1025), options: o(1) })).toBeNull();
    expect(toInteractive({ kind: 'BUTTONS', bodyText: ' ', options: o(1) })).toBeNull();
    const twice = [...o(1), ...o(1)];
    expect(toInteractive({ kind: 'BUTTONS', bodyText: 'x', options: twice })).toBeNull();
  });

  it('shortens long titles instead of having the message refused', () => {
    const r: any = toInteractive({ kind: 'BUTTONS', bodyText: 'x', options: o(1, 'ट'.repeat(40)) });
    expect([...r.action.buttons[0].reply.title]).toHaveLength(20);
  });
});

describe('routing', () => {
  it.each([
    ['Aaj ke task', { type: 'LIST', filter: 'TODAY' }],
    ['overdue tasks', { type: 'LIST', filter: 'OVERDUE' }],
    ['complete the first task', { type: 'TASK_REF', verb: 'COMPLETE', ref: 'the first task' }],
    ['TSK-1042 done', { type: 'TASK_REF', verb: 'COMPLETE', ref: 'tsk-1042' }],
    ['pehla task complete karo', { type: 'TASK_REF', verb: 'COMPLETE', ref: 'pehla task' }],
    ['start', { type: 'START' }],
    ['start TSK-1042', { type: 'TASK_REF', verb: 'START', ref: 'tsk-1042' }],
    // These can be new work, so they are never read as a change of an existing task
    ['Complete the homepage by Friday', { type: 'CONTENT' }],
    ['start the website project', { type: 'CONTENT' }],
  ])('%s', (text, route) => expect(routeMessage(text)).toMatchObject(route));

  it('reads a tap only by a known id', () => {
    expect(routeTap('d:K7P4:ok')).toEqual({ type: 'CONFIRM', code: 'K7P4' });
    expect(routeTap('x:complete:abcdef123:1')).toMatchObject({ type: 'PICK', verb: 'COMPLETE' });
    for (const bad of ['', 'confirm', 'd:K7P4:delete', 'm:drop', 'd:k7p4:ok', 't:../x:1'])
      expect(routeTap(bad)).toBeNull();
  });

  it('positions', () => {
    expect(['the first one', 'task 2', '#3', 'last one', 'client'].map(taskPosition)).toEqual([
      1,
      2,
      3,
      -1,
      null,
    ]);
  });

  it('drops messages that the business number sent itself', () => {
    const payload = (from: string) => ({
      entry: [
        {
          changes: [
            {
              value: {
                metadata: { phone_number_id: '1', display_phone_number: '+91 98000 00000' },
                messages: [{ id: 'a', from, type: 'text', text: { body: 'x' }, timestamp: '1' }],
              },
            },
          ],
        },
      ],
    });
    expect(parseWhatsAppWebhook(payload('919800000000'))).toHaveLength(0);
    expect(parseWhatsAppWebhook(payload('919800000001'))).toHaveLength(1);
  });
});

describe('corrections without AI', () => {
  const now = new Date('2026-12-14T05:00:00Z'); // Monday
  const edit = (t: string) => parseSimpleEdit(t, 'Asia/Kolkata', now);

  it('reads whole sentences', () => {
    expect(edit('Make it high priority and deadline Friday.')).toEqual({
      priority: 'HIGH',
      due: { date: '2026-12-18' },
    });
    expect(edit('due tomorrow 5 pm')).toEqual({ due: { date: '2026-12-15', time: '17:00' } });
    expect(edit('no deadline')).toEqual({ due: null });
    expect(edit('assign to me')).toEqual({ assignee: 'ME' });
  });

  it('leaves anything it does not fully understand to the AI', () => {
    for (const t of [
      'make it shorter',
      'deadline Friday and tell Rahul',
      'Friday',
      'deadline Monday',
      'by 5 baje',
    ])
      expect(edit(t)).toBeNull();
  });
});

describe('languages', () => {
  it('recognizes them, and says so when it cannot tell', () => {
    expect(
      [
        'Kal shaam 5 baje tak proposal ready karna hai',
        'Assign Rahul to complete the homepage by Friday',
        'कल रिपोर्ट भेजनी है',
        'menu',
      ].map(detectLanguage),
    ).toEqual(['hinglish', 'en', 'hi', null]);
  });

  it('keeps each conversation in its own language, also at the same time', async () => {
    const wait = () => new Promise((r) => setTimeout(r, 5));
    const said = await Promise.all(
      (['en', 'hi', 'hinglish'] as const).map((l) =>
        inLanguage(l, async () => {
          await wait();
          return REPLIES.cancelled;
        }),
      ),
    );
    expect(said[0]).toBe('Cancelled. Nothing was created.');
    expect(new Set(said).size).toBe(3);
  });
});
