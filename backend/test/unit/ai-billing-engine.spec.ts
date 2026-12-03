import {
  customerCharge,
  effectivePricing,
  featureRateBps,
  nextReset,
  normalizeControlConfig,
  parseRates,
  periodKey,
  periodStart,
  projectMonth,
} from '../../src/modules/ai/management/control.core';
import { redactInternals } from '../../src/modules/ai/core/redact-internals.interceptor';
import { toCsv } from '../../src/modules/ai/management/ai-analytics.service';

const at = (iso: string) => new Date(iso);

describe('AI billing engine — pure rules', () => {
  describe('quota windows', () => {
    it('starts weeks on Monday and years on 1 January (UTC)', () => {
      const thu = at('2026-12-03T15:00:00Z');
      expect(periodStart('WEEK', thu).toISOString()).toBe('2026-11-30T00:00:00.000Z');
      expect(nextReset('WEEK', thu).toISOString()).toBe('2026-12-07T00:00:00.000Z');
      const sun = at('2026-12-06T23:59:00Z');
      expect(periodStart('WEEK', sun).toISOString()).toBe('2026-11-30T00:00:00.000Z');
      expect(periodStart('YEAR', thu).toISOString()).toBe('2026-01-01T00:00:00.000Z');
      expect(nextReset('YEAR', thu).toISOString()).toBe('2027-01-01T00:00:00.000Z');
      expect(nextReset('DAY', thu).toISOString()).toBe('2026-12-04T00:00:00.000Z');
    });

    it('resets a monthly quota on its anchor day, before and after that day', () => {
      expect(periodStart('MONTH', at('2026-12-03T10:00:00Z'), 15).toISOString()).toBe(
        '2026-11-15T00:00:00.000Z',
      );
      expect(nextReset('MONTH', at('2026-12-03T10:00:00Z'), 15).toISOString()).toBe(
        '2026-12-15T00:00:00.000Z',
      );
      expect(periodStart('MONTH', at('2026-12-15T00:00:00Z'), 15).toISOString()).toBe(
        '2026-12-15T00:00:00.000Z',
      );
      // January anchor reaches back into the previous year
      expect(periodStart('MONTH', at('2027-01-02T00:00:00Z'), 10).toISOString()).toBe(
        '2026-12-10T00:00:00.000Z',
      );
      // No anchor: the 1st
      expect(nextReset('MONTH', at('2026-12-31T23:00:00Z')).toISOString()).toBe(
        '2027-01-01T00:00:00.000Z',
      );
    });

    it('names each window once, so one alert is raised per window', () => {
      const a = at('2026-12-03T00:00:00Z');
      const b = at('2026-12-06T00:00:00Z');
      expect(periodKey('WEEK', a)).toBe(periodKey('WEEK', b));
      expect(periodKey('WEEK', a)).not.toBe(periodKey('WEEK', at('2026-12-07T00:00:00Z')));
      expect(periodKey('MONTH', a, 15)).toBe('M2026-11-15');
    });
  });

  describe('customer charges', () => {
    const rule = { markupBps: 2_000, fixedFeeNanos: 1_000n, featureRates: {} };

    it('adds markup (rounded up), then the fee on success, then the feature rate', () => {
      // 1 nano at 20 % → 1.2 → 2 nanos; + 1 000 fee
      expect(customerCharge(1n, rule, 'text.generate', true).chargeNanos).toBe(1_002n);
      expect(customerCharge(100_000n, rule, 'text.generate', true).chargeNanos).toBe(121_000n);
      // A failed request pays its provider cost and markup, never the fee
      expect(customerCharge(100_000n, rule, 'text.generate', false).chargeNanos).toBe(120_000n);
      const voice = { ...rule, featureRates: { ideas: 15_000, 'ideas.ai_voice': 30_000 } };
      expect(customerCharge(100_000n, voice, 'ideas.ai_voice', true)).toEqual({
        chargeNanos: 363_000n,
        rateBps: 30_000,
        fixedFeeNanos: 1_000n,
      });
      expect(customerCharge(100_000n, voice, 'ideas.ai_assist', true).chargeNanos).toBe(181_500n);
    });

    it('charges nothing for free requests and for a zero rate, and never goes negative', () => {
      const noFee = { ...rule, fixedFeeNanos: 0n };
      expect(customerCharge(0n, noFee, 'x.y', true).chargeNanos).toBe(0n);
      expect(customerCharge(-5n, noFee, 'x.y', true).chargeNanos).toBe(0n);
      expect(
        customerCharge(10_000n, { ...rule, featureRates: { '*': 0 } }, 'x.y', true).chargeNanos,
      ).toBe(0n);
    });

    it('picks the most specific feature rate and ignores invalid ones', () => {
      expect(featureRateBps({ '*': 5_000, tasks: 20_000 }, 'tasks.ai_create')).toBe(20_000);
      expect(featureRateBps({ '*': 5_000 }, 'reports.ai_insights')).toBe(5_000);
      expect(featureRateBps({}, 'reports.ai_insights')).toBe(10_000);
      expect(parseRates({ tasks: 12_000, 'BAD KEY': 1, ideas: -1, reports: 'x' })).toEqual({
        tasks: 12_000,
      });
      expect(parseRates('{"ideas":15000}')).toEqual({ ideas: 15_000 });
    });

    it('lets workspace pricing override the platform field by field', () => {
      const platform = normalizeControlConfig({
        defaultMarkupBps: 1_500,
        fixedFeeUsd: 0.001,
        featureRates: { tasks: 20_000 },
      });
      const std = effectivePricing(platform, {});
      expect(std).toMatchObject({ markupBps: 1_500, fixedFeeNanos: 1_000_000n });
      expect(customerCharge(1_000n, std, 'tasks.ai_create', false).rateBps).toBe(20_000);
      // A workspace's catch-all rate wins over the platform's more specific one
      const own = effectivePricing(platform, { markupBps: 0, featureRates: { '*': 10_000 } });
      expect(own.markupBps).toBe(0);
      expect(customerCharge(1_000n, own, 'tasks.ai_create', false).rateBps).toBe(10_000);
      const partial = effectivePricing(platform, { featureRates: { ideas: 5_000 } });
      expect(customerCharge(1_000n, partial, 'ideas.ai_assist', false).rateBps).toBe(5_000);
      expect(customerCharge(1_000n, partial, 'tasks.ai_create', false).rateBps).toBe(20_000);
    });
  });

  describe('settings and reporting helpers', () => {
    it('keeps only well-formed limit exemptions', () => {
      const id = '7f1c2a7e-1111-4a8b-9c0d-0123456789ab';
      const ws = '0b6f9a12-2222-4c3d-8e9f-abcdefabcdef';
      const c = normalizeControlConfig({
        limitExemptions: { [id]: [ws, ws, 'nope'], bad: [ws] },
      });
      expect(c.limitExemptions).toEqual({ [id]: [ws] });
      expect(normalizeControlConfig({}).limitExemptions).toEqual({});
    });

    it('projects a month on a straight line from the days elapsed', () => {
      // 10 days into a 31-day month: 3 USD → 9.3 USD
      expect(projectMonth(3, at('2026-12-11T00:00:00Z'))).toBeCloseTo(9.3, 6);
      expect(projectMonth(0, at('2026-12-11T00:00:00Z'))).toBe(0);
    });

    it('removes provider costs, prices and markups from workspace responses, keeping charges', () => {
      const out = redactInternals({
        totals: { requests: 3, costUsd: 1, chargedUsd: 1.2, estimatedUsd: 2, platformCostUsd: 1 },
        meta: { model: 'm', costSource: 'PROVIDER', keySource: 'PLATFORM' },
        models: [{ id: 'm', pricing: { promptPerMillionUsd: 1 }, promptPrice: '0.1' }],
        task: { estimatedMinutes: 30 },
        account: { markupBps: 100, balanceUsd: 5, budget: { monthlyBudgetUsd: 1 } },
      });
      expect(out).toEqual({
        totals: { requests: 3, chargedUsd: 1.2 },
        meta: { model: 'm', keySource: 'PLATFORM' },
        models: [{ id: 'm' }],
        task: { estimatedMinutes: 30 },
        account: { balanceUsd: 5 },
      });
    });

    it('redacts only AI call details when asked, leaving user data such as a "price" field', () => {
      const out = redactInternals(
        { drafts: [{ customFields: { price: 10 } }], meta: { costUsd: 1, model: 'm' } },
        new Set(['meta']),
      );
      expect(out).toEqual({ drafts: [{ customFields: { price: 10 } }], meta: { model: 'm' } });
    });

    it('writes CSV with quoting and neutralised formulas', () => {
      const csv = toCsv([
        { a: 'x,y', b: '=SUM(A1)', c: -1.5 },
        { a: 'q"uote', d: null },
      ]);
      expect(csv.split('\r\n')).toEqual(['a,b,c,d', '"x,y",\'=SUM(A1),-1.5,', '"q""uote",,,']);
      expect(toCsv([])).toBe('');
    });
  });
});
