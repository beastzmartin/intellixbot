import {
  billable,
  countsPerMember,
  decide,
  decideFeature,
  featureCatalog,
  featureRateBps,
  limitApplies,
  limitInUnits,
  LimitRule,
  normalizeControlConfig,
  periodKey,
  periodStart,
  PolicyRule,
  PolicySubject,
  redact,
  splitCharge,
  toInr,
  withinCeiling,
} from '../../src/modules/ai/management/control.core';
import { smokeTestWav } from '../../src/modules/ai/management/ai-ops.service';
import { wavDurationSeconds, sniffAudioFormat } from '../../src/modules/ai/core/audio';
import { featureMatches, featureSetMembers } from '../../src/modules/ai/core/ai.constants';

const subject = (over: Partial<PolicySubject> = {}): PolicySubject => ({
  workspaceId: 'ws-1',
  userId: 'u-1',
  planCode: 'pro',
  modules: new Set(['tasks', 'ideas']),
  roleKey: 'MEMBER',
  ...over,
});
const rule = (r: Partial<PolicyRule>): PolicyRule => ({
  featureRule: '*',
  scopeType: 'GLOBAL',
  scopeId: null,
  effect: 'DENY',
  ...r,
});

describe('AI control center: feature policies', () => {
  it('allows everything when there are no rules', () => {
    expect(decide([], subject(), 'tasks.ai_draft')).toEqual({ allowed: true, rule: null });
  });

  it('lets the more specific scope win (user > role > workspace > module > plan > global)', () => {
    const rules = [
      rule({ featureRule: 'ideas', scopeType: 'GLOBAL', effect: 'DENY' }),
      rule({ featureRule: 'ideas', scopeType: 'PLAN', scopeId: 'pro', effect: 'ALLOW' }),
    ];
    expect(decide(rules, subject(), 'ideas.ai_voice').allowed).toBe(true);
    expect(decide(rules, subject({ planCode: 'free' }), 'ideas.ai_voice').allowed).toBe(false);
    rules.push(rule({ featureRule: 'ideas', scopeType: 'USER', scopeId: 'u-1', effect: 'DENY' }));
    expect(decide(rules, subject(), 'ideas.ai_voice').allowed).toBe(false);
    expect(decide(rules, subject({ userId: 'u-2' }), 'ideas.ai_voice').allowed).toBe(true);
  });

  it('lets a narrower feature rule win within the same scope, and DENY win a tie', () => {
    const rules = [
      rule({ featureRule: 'reports', effect: 'DENY' }),
      rule({ featureRule: 'reports.ai_summary', effect: 'ALLOW' }),
    ];
    expect(decide(rules, subject(), 'reports.ai_summary').allowed).toBe(true);
    expect(decide(rules, subject(), 'reports.ai_analysis').allowed).toBe(false);
    const tie = [
      rule({ featureRule: 'tasks', effect: 'ALLOW' }),
      rule({ featureRule: 'tasks', effect: 'DENY' }),
    ];
    expect(decide(tie, subject(), 'tasks.ai_draft').allowed).toBe(false);
    expect(decide([...tie].reverse(), subject(), 'tasks.ai_draft').allowed).toBe(false);
  });

  it('matches module rules against the workspace modules and `*` against every feature', () => {
    const rules = [
      rule({ featureRule: '*', effect: 'DENY' }),
      rule({ featureRule: '*', scopeType: 'MODULE', scopeId: 'ideas', effect: 'ALLOW' }),
    ];
    expect(decide(rules, subject(), 'tasks.ai_draft').allowed).toBe(true);
    expect(decide(rules, subject({ modules: [] }), 'tasks.ai_draft').allowed).toBe(false);
    // A group name is not a prefix of another group
    expect(decide([rule({ featureRule: 'task' })], subject(), 'tasks.ai_draft').allowed).toBe(true);
  });

  it('never lets a workspace rule re-allow what the platform denies', () => {
    const platform = [rule({ featureRule: 'tasks.ai_voice', effect: 'DENY' })];
    const workspace = [
      rule({ featureRule: 'tasks.ai_voice', scopeType: 'USER', scopeId: 'u-1', effect: 'ALLOW' }),
    ];
    expect(decideFeature(platform, workspace, subject(), 'tasks.ai_voice')).toMatchObject({
      allowed: false,
      by: 'PLATFORM',
    });
    const narrowed = [
      rule({ featureRule: 'ideas', scopeType: 'ROLE', scopeId: 'MEMBER', effect: 'DENY' }),
    ];
    expect(decideFeature([], narrowed, subject(), 'ideas.ai_structure')).toMatchObject({
      allowed: false,
      by: 'WORKSPACE',
    });
    expect(
      decideFeature([], narrowed, subject({ roleKey: 'ADMIN' }), 'ideas.ai_structure').allowed,
    ).toBe(true);
  });
});

describe('AI control center: limits', () => {
  const limit = (l: Partial<LimitRule>): LimitRule => ({
    id: 'l1',
    name: 'Limit',
    ownerType: 'PLATFORM',
    workspaceId: null,
    featureRule: null,
    scopeType: 'GLOBAL',
    scopeId: null,
    metric: 'REQUESTS',
    period: 'DAY',
    perMember: false,
    limitValue: 10,
    enforcement: 'HARD',
    alertAtPct: null,
    isActive: true,
    ...l,
  });

  it('applies by scope and feature, and only to its own workspace for workspace-owned limits', () => {
    expect(limitApplies(limit({}), subject(), 'tasks.ai_draft')).toBe(true);
    expect(limitApplies(limit({ featureRule: 'ideas' }), subject(), 'tasks.ai_draft')).toBe(false);
    expect(
      limitApplies(limit({ scopeType: 'PLAN', scopeId: 'free' }), subject(), 'tasks.ai_draft'),
    ).toBe(false);
    expect(
      limitApplies(
        limit({
          ownerType: 'WORKSPACE',
          workspaceId: 'ws-2',
          scopeType: 'WORKSPACE',
          scopeId: 'ws-2',
        }),
        subject(),
        'x.y',
      ),
    ).toBe(false);
    expect(limitApplies(limit({ isActive: false }), subject(), 'x.y')).toBe(false);
  });

  it('counts ROLE and USER limits per member', () => {
    expect(countsPerMember({ scopeType: 'ROLE', perMember: false })).toBe(true);
    expect(countsPerMember({ scopeType: 'WORKSPACE', perMember: false })).toBe(false);
  });

  it('converts limits to the unit usage is counted in', () => {
    expect(limitInUnits({ metric: 'COST_USD', limitValue: 0.25 })).toBe(250_000_000);
    expect(limitInUnits({ metric: 'AUDIO_MINUTES', limitValue: 1.5 })).toBe(90);
    expect(limitInUnits({ metric: 'REQUESTS', limitValue: 7.9 })).toBe(7);
  });

  it('uses UTC day and month periods', () => {
    const t = new Date('2026-12-03T23:30:00Z');
    expect(periodStart('DAY', t).toISOString()).toBe('2026-12-03T00:00:00.000Z');
    expect(periodStart('MONTH', t).toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(periodKey('MONTH', t)).toBe('M2026-12-01');
  });
});

describe('AI control center: credits and money', () => {
  it('charges included, then trial, then purchased credit, never below zero', () => {
    const b = { included: 100n, trial: 50n, purchased: 1_000n };
    expect(splitCharge(b, 80n)).toMatchObject({
      charged: 80n,
      shortfall: 0n,
      bucket: 'INCLUDED',
      after: { included: 20n, trial: 50n, purchased: 1_000n },
    });
    expect(splitCharge(b, 200n)).toMatchObject({
      charged: 200n,
      bucket: 'MIXED',
      after: { included: 0n, trial: 0n, purchased: 950n },
    });
    expect(splitCharge({ included: 0n, trial: 0n, purchased: 30n }, 50n)).toMatchObject({
      charged: 30n,
      shortfall: 20n,
      after: { purchased: 0n },
    });
    expect(splitCharge(b, -5n).charged).toBe(0n);
  });

  it('adds markup and rounds up to the next nano', () => {
    expect(billable(1_000n, 0)).toBe(1_000n);
    expect(billable(1_000n, 1_500)).toBe(1_150n);
    expect(billable(1n, 1)).toBe(2n);
    expect(billable(0n, 5_000)).toBe(0n);
  });

  it('converts to INR only with a configured rate', () => {
    expect(toInr(2, 84.5)).toBe(169);
    expect(toInr(2, null)).toBeNull();
    expect(toInr(2, 0)).toBeNull();
  });

  it('checks price ceilings per million tokens', () => {
    const r = { maxPromptPerMillion: 0.2, maxOutputPerMillion: 0.5 };
    expect(withinCeiling(r, 0.00000017, 0.00000036)).toBe(true);
    expect(withinCeiling(r, 0.00000025, 0.00000036)).toBe(false);
    expect(withinCeiling({ maxPromptPerMillion: null, maxOutputPerMillion: null }, 1, 1)).toBe(
      true,
    );
  });
});

describe('AI control center: privacy and settings', () => {
  it('redacts keys, secrets, e-mail addresses and long numbers', () => {
    const out = redact(
      'Mail ana@example.com, call +91 98765 43210, key sk-or-v1-abcdef123456 password: hunter22 OTP 482913',
    )!;
    expect(out).not.toMatch(/ana@example\.com|98765|sk-or-v1|hunter22|482913/);
    expect(out).toContain('[email]');
    expect(redact('a'.repeat(1000), 50)!.length).toBe(50);
    expect(redact(null)).toBeNull();
  });

  it('bounds control settings', () => {
    const c = normalizeControlConfig({
      defaultMarkupBps: -5,
      budgetAlertPercents: [120, 50, 50, 'x'],
      privacy: { previewChars: 5, requestRetentionDays: 10 },
    });
    expect(c.defaultMarkupBps).toBe(0);
    expect(c.budgetAlertPercents).toEqual([50]);
    expect(c.privacy).toMatchObject({
      storePreviews: false,
      previewChars: 50,
      requestRetentionDays: 90,
    });
  });

  it('builds a valid one-second WAV for the speech-to-text smoke test', () => {
    const wav = smokeTestWav(1);
    expect(sniffAudioFormat(wav)).toBe('wav');
    expect(wavDurationSeconds(wav)).toBeCloseTo(1, 2);
  });

  describe('cross-group switches', () => {
    it('matches voice and insights sets, groups and features', () => {
      expect(featureMatches('voice', 'tasks.ai_voice')).toBe(true);
      expect(featureMatches('voice', 'ideas.ai_voice')).toBe(true);
      expect(featureMatches('voice', 'audio.transcribe')).toBe(true);
      expect(featureMatches('voice', 'tasks.ai_draft')).toBe(false);
      expect(featureMatches('insights', 'reports.ai_summary')).toBe(true);
      expect(featureMatches('insights', 'reports.ai_builder')).toBe(false);
      expect(featureMatches('tasks.ai_assist', 'tasks.ai_assist.breakdown')).toBe(true);
      expect(featureMatches('tasks.ai_assist.improve', 'tasks.ai_assist.breakdown')).toBe(false);
      // A set name never leaks into prefix matching
      expect(featureMatches('constructor', 'constructor.x')).toBe(true);
      expect(featureSetMembers('voice').sort()).toEqual([
        'ideas.ai_voice',
        'reports.ai_voice',
        'tasks.ai_comment_transcribe',
        'tasks.ai_voice',
      ]);
    });

    it('lets a feature rule beat a set, and a set tie with a group go to DENY', () => {
      const rules = [
        rule({ featureRule: 'voice', scopeType: 'GLOBAL', effect: 'DENY' }),
        rule({ featureRule: 'ideas.ai_voice', scopeType: 'GLOBAL', effect: 'ALLOW' }),
        rule({ featureRule: 'tasks', scopeType: 'GLOBAL', effect: 'ALLOW' }),
      ];
      expect(decide(rules, subject(), 'ideas.ai_voice').allowed).toBe(true);
      expect(decide(rules, subject(), 'tasks.ai_voice').allowed).toBe(false);
      expect(decide(rules, subject(), 'tasks.ai_draft').allowed).toBe(true);
    });

    it('lists sets after groups in the catalogue and prices them like groups', () => {
      const cat = featureCatalog();
      expect(cat.filter((g) => g.crossGroup).map((g) => g.key)).toEqual(['voice', 'insights']);
      expect(cat.find((g) => g.key === 'tasks')!.features.map((f) => f.key)).toEqual([
        'tasks.ai_draft',
        'tasks.ai_voice',
        'tasks.ai_comment_transcribe',
        'tasks.ai_assist.improve',
        'tasks.ai_assist.breakdown',
        'tasks.ai_proof_summary',
      ]);
      // Voice comment transcripts follow the platform-wide "Voice transcription" switch and price.
      expect(cat.find((g) => g.key === 'voice')!.features.map((f) => f.key)).toContain('tasks.ai_comment_transcribe');
      expect(featureRateBps({ voice: 20_000 }, 'tasks.ai_comment_transcribe')).toBe(20_000);
      expect(featureRateBps({ voice: 20_000 }, 'tasks.ai_voice')).toBe(20_000);
      expect(featureRateBps({ voice: 20_000, 'tasks.ai_voice': 5_000 }, 'tasks.ai_voice')).toBe(
        5_000,
      );
    });

    it('keeps alert settings within bounds', () => {
      expect(normalizeControlConfig({}).adminAlertEmails).toBe(true);
      expect(normalizeControlConfig({ adminAlertEmails: false }).adminAlertEmails).toBe(false);
      expect(normalizeControlConfig({ adminAlertEmails: 'no' }).adminAlertEmails).toBe(true);
      expect(normalizeControlConfig({ providerFailureThreshold: 1 }).providerFailureThreshold).toBe(
        2,
      );
      expect(normalizeControlConfig({}).providerFailureThreshold).toBe(5);
    });
  });
});
