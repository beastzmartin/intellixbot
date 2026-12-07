import { AutomationCapabilityRegistry } from '../../src/modules/automations/foundation/capability-registry';
import { CORE_AUTOMATION_CAPABILITIES } from '../../src/modules/automations/foundation/core-capabilities';
import { RUNTIME_CAPABILITIES } from '../../src/modules/automations/runtime/runtime-capabilities';
import {
  ADAPTER_MATRIX,
  channelDescriptors,
  channelVerdict,
  HR_MANAGER_PERMISSION,
  recipientPlan,
  SEND_MESSAGE_ACTION,
} from '../../src/modules/automations/channels/channel-pack';
import { AI_ACTION_CAPABILITIES } from '../../src/modules/ai/automation/ai-automation-actions';

const U1 = '11111111-1111-4111-8111-111111111111';
const U2 = '22222222-2222-4222-8222-222222222222';
const T1 = '33333333-3333-4333-8333-333333333333';

describe('Automation Studio Part 6 — channel pack (pure)', () => {
  it('maps recipient groups to the engine plan, deduplicating named people', () => {
    const plan = recipientPlan({
      groups: ['TASK_ASSIGNEE', 'HR_MANAGERS', 'NOT_A_GROUP'],
      memberIds: [U1, U2, 'not-an-id'],
      memberFromTrigger: U1,
      roleKeys: ['MANAGER', 'bad key!'],
      teamIds: [T1],
    });
    expect(plan).toEqual({
      recipientTypes: [
        'PERMISSION_GROUP',
        'SELECTED_EMPLOYEES',
        'SELECTED_TEAMS',
        'SPECIFIC_ROLES',
        'TASK_ASSIGNEE',
      ],
      specificUserIds: [U1, U2],
      specificRoleKeys: ['MANAGER'],
      audience: { teamIds: [T1], permissionKeys: [HR_MANAGER_PERMISSION] },
    });
  });

  it('never lets an automation reach a paid platform channel (DEC-215)', () => {
    const base = { ownConnection: false, pushQuote: 'FREE', whatsappTemplate: 'task_update' };
    expect(channelVerdict('IN_APP', base)).toEqual({
      channel: 'IN_APP',
      allowed: true,
      billing: 'FREE',
    });
    expect(channelVerdict('EMAIL', base)).toMatchObject({
      allowed: false,
      reason: 'PLATFORM_CHARGE_NOT_AUTHORIZED',
    });
    expect(channelVerdict('WHATSAPP', base)).toMatchObject({
      allowed: false,
      reason: 'PLATFORM_CHARGE_NOT_AUTHORIZED',
    });
    expect(channelVerdict('EMAIL', { ...base, ownConnection: true })).toEqual({
      channel: 'EMAIL',
      allowed: true,
      billing: 'EXTERNAL',
    });
    expect(
      channelVerdict('WHATSAPP', { ...base, ownConnection: true, whatsappTemplate: null }),
    ).toMatchObject({
      allowed: false,
      reason: 'WHATSAPP_TEMPLATE_REQUIRED',
    });
    expect(channelVerdict('MOBILE_PUSH', base)).toMatchObject({ allowed: true, billing: 'FREE' });
    for (const kind of ['INCLUDED', 'CHARGEABLE', null]) {
      expect(channelVerdict('WEB_PUSH', { ...base, pushQuote: kind })).toMatchObject({
        allowed: false,
      });
    }
  });

  it('validates the send step configuration', () => {
    const [send] = channelDescriptors({ notifications: true, calendar: true });
    expect(send.key).toBe(SEND_MESSAGE_ACTION);
    const codes = (c: Record<string, unknown>) =>
      send.validateConfig!(c as never).map((i) => i.code);
    expect(codes({ channels: [], title: 't', message: 'm' })).toEqual(
      expect.arrayContaining(['CHANNELS_REQUIRED', 'RECIPIENTS_REQUIRED']),
    );
    expect(codes({ channels: ['WHATSAPP'], memberIds: [U1] })).toContain(
      'WHATSAPP_TEMPLATE_REQUIRED',
    );
    expect(
      codes({ channels: ['WHATSAPP'], memberIds: [U1], whatsappTemplate: 'Bad Name' }),
    ).toContain('WHATSAPP_TEMPLATE_INVALID');
    expect(codes({ channels: ['IN_APP'], memberIds: [U1], fallbackChannel: 'IN_APP' })).toContain(
      'FALLBACK_SAME_CHANNEL',
    );
    expect(codes({ channels: ['IN_APP'], memberFromTrigger: '{{trigger.member.userId}}' })).toEqual(
      [],
    );
  });

  it('registers next to the core, runtime and AI capabilities; AI is service-metered, never wallet-metered', () => {
    const r = new AutomationCapabilityRegistry();
    r.registerMany(CORE_AUTOMATION_CAPABILITIES);
    r.registerMany(RUNTIME_CAPABILITIES);
    r.registerMany(channelDescriptors({ notifications: true, calendar: true }));
    r.registerMany(AI_ACTION_CAPABILITIES);
    for (const d of AI_ACTION_CAPABILITIES) {
      expect(d.billing).toEqual({
        mode: 'SERVICE_METERED',
        meterKey: 'ai_credits',
        owner: 'AiLedgerService',
      });
      // Without the AI availability resolver the state is truthful, not "available"
      expect(r.staticUnavailability(d)).toEqual(['INTEGRATION_RESOLVER_MISSING']);
    }
    expect(r.staticUnavailability(r.get(SEND_MESSAGE_ACTION, 1)!)).toEqual([]);
    const [, cal] = channelDescriptors({ notifications: true, calendar: false });
    expect(cal.implementation.state).toBe('NOT_IMPLEMENTED');
  });

  it('keeps blocked and deferred adapters explicit in the matrix', () => {
    const wallet = ADAPTER_MATRIX.find((a) => a.classification === 'WALLET_METERED_BLOCKED')!;
    expect(wallet.capabilityKey).toBeNull();
    expect(wallet.deferred).toMatch(/DEC-215/);
    for (const row of ADAPTER_MATRIX.filter((a) => a.classification === 'DEFERRED')) {
      expect(row.capabilityKey).toBeNull();
      expect(row.deferred!.length).toBeGreaterThan(20);
    }
  });
});
