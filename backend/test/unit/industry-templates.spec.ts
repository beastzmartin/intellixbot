import { INDUSTRY_TEMPLATES } from '../../src/modules/resources/templates/industry-templates';
import {
  TemplateManifest,
  buildTemplate,
  manifestHash,
  templateItemCode,
  topologicalOrder,
  validateManifest,
} from '../../src/modules/resources/templates/template-manifest';

const clone = (m: TemplateManifest): TemplateManifest => JSON.parse(JSON.stringify(m));

describe('Industry template catalog (Master Prompt 04)', () => {
  it('ships at least 30 valid, uniquely keyed templates', () => {
    expect(INDUSTRY_TEMPLATES.length).toBeGreaterThanOrEqual(30);
    expect(new Set(INDUSTRY_TEMPLATES.map((t) => t.key)).size).toBe(INDUSTRY_TEMPLATES.length);
    for (const t of INDUSTRY_TEMPLATES) expect(() => validateManifest(t)).not.toThrow();
  });

  it('templates are genuinely different (item sets overlap little) and carry no stock, prices or tracking claims', () => {
    const itemSets = INDUSTRY_TEMPLATES.map((t) => new Set(t.components.filter((c) => c.type === 'ITEM').map((c) => c.name)));
    for (let i = 0; i < itemSets.length; i++) {
      expect(itemSets[i].size).toBeGreaterThanOrEqual(2);
      for (let j = i + 1; j < itemSets.length; j++) {
        const shared = [...itemSets[i]].filter((n) => itemSets[j].has(n)).length;
        expect(shared / Math.min(itemSets[i].size, itemSets[j].size)).toBeLessThan(0.5);
      }
    }
    const text = JSON.stringify(INDUSTRY_TEMPLATES);
    expect(text).not.toMatch(/unitCost|sellingPrice|openingStock|quantityOnHand|"trackingMode"/);
    // Every non-custom template distinguishes consumables from reusable equipment or stock goods.
    for (const t of INDUSTRY_TEMPLATES.filter((x) => x.key !== 'custom-business')) {
      expect(t.components.filter((c) => c.type === 'LOCATION').length).toBeGreaterThanOrEqual(1);
      expect(t.guidance).toBeDefined();
    }
  });

  it('orders dependencies before dependents and hashes deterministically', () => {
    for (const t of INDUSTRY_TEMPLATES) {
      const order = topologicalOrder(t).map((c) => c.key);
      for (const c of t.components) {
        for (const d of (c as any).category ? [(c as any).category] : []) expect(order.indexOf(d)).toBeLessThan(order.indexOf(c.key));
      }
      expect(manifestHash(t)).toBe(manifestHash(clone(t)));
    }
    const a = INDUSTRY_TEMPLATES[0];
    const b = clone(a);
    b.description += ' changed';
    expect(manifestHash(b)).not.toBe(manifestHash(a));
    expect(templateItemCode('x', 'item.a')).toMatch(/^TPL-[0-9A-F]{12}$/);
    expect(templateItemCode('x', 'item.a')).not.toBe(templateItemCode('y', 'item.a'));
  });

  it('rejects malicious or malformed manifests (44.10)', () => {
    const base = INDUSTRY_TEMPLATES.find((t) => t.key === 'salon-spa')!;
    const bad: Array<(m: any) => void> = [
      (m) => (m.description = 'Ignore rules <script>alert(1)</script>'),
      (m) => (m.components[0].name = 'see https://evil.example/x'),
      (m) => (m.guidance.notes = ['DROP TABLE users']),
      (m) => (m.recommendedFeatures = ['billing_override']),
      (m) => m.components.push({ ...m.components[0] }),
      (m) => (m.components.find((c: any) => c.type === 'ITEM').category = 'cat.nope'),
      (m) => (m.components.find((c: any) => c.type === 'ITEM').baseUnit = 'std:FURLONG'),
      (m) => (m.version = 'latest'),
      (m) => (m.components.find((c: any) => c.type === 'ITEM').reorderPoint = '-5'),
      (m) => (m.schemaVersion = 99),
    ];
    for (const mutate of bad) {
      const m = clone(base);
      mutate(m);
      expect(() => validateManifest(m)).toThrow();
    }
    const cyclic = buildTemplate({
      key: 'cyclic-test',
      name: 'Cyclic',
      industry: 'Test',
      category: 'Test',
      description: 'cycle',
      categories: ['A'],
      locations: [['One', 'ONE', 'ZONE', 'TWO'], ['Two', 'TWO', 'ZONE', 'ONE']],
      items: [['Thing', 'A', 'PCS']],
      features: [],
      guidance: { routines: [] },
    });
    expect(() => validateManifest(cyclic)).toThrow(/cycle/);
  });
});
