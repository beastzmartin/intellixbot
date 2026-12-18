import { D, parseDecimalInput, payloadFingerprint, toBaseQuantity, weightedAverageOutflow } from '../../src/modules/inventory/stock/stock-math';
import { InventoryTransfersService } from '../../src/modules/inventory/stock/inventory-transfers.service';
import { balanceKeyString } from '../../src/modules/inventory/stock/stock.constants';

describe('Inventory stock math (Master Prompt 02)', () => {
  it('parses only plain non-negative decimals', () => {
    expect(parseDecimalInput('12.5', 'q').toFixed()).toBe('12.5');
    expect(parseDecimalInput(3, 'q').toFixed()).toBe('3');
    expect(parseDecimalInput('0', 'q', { allowZero: true }).toFixed()).toBe('0');
    for (const bad of ['', '-1', '1e3', 'NaN', 'Infinity', '0x10', '1.12345678901', ' ', '1,000', '01.5']) {
      expect(() => parseDecimalInput(bad, 'q')).toThrow();
    }
    expect(() => parseDecimalInput(Number.NaN, 'q')).toThrow();
    expect(() => parseDecimalInput(Infinity, 'q')).toThrow();
    expect(() => parseDecimalInput('0', 'q')).toThrow();
    expect(() => parseDecimalInput('1000000000001', 'q')).toThrow();
  });

  it('converts to the base unit exactly and enforces base precision', () => {
    expect(toBaseQuantity(new D('3'), { factor: new D('24'), direction: 'FORWARD' }, 0).toFixed()).toBe('72');
    expect(toBaseQuantity(new D('250'), { factor: new D('1000'), direction: 'INVERSE' }, 3).toFixed()).toBe('0.25');
    expect(() => toBaseQuantity(new D('1'), { factor: new D('3'), direction: 'INVERSE' }, 10)).toThrow();
    expect(() => toBaseQuantity(new D('1.5'), { factor: new D('1'), direction: 'FORWARD' }, 0)).toThrow();
    // 1e12 x a 10-decimal factor stays exact (no 20-digit decimal.js default rounding)
    const big = toBaseQuantity(new D('999999999999'), { factor: new D('1.0000000001'), direction: 'FORWARD' }, 10);
    expect(big.toFixed()).toBe('1000000000098.9999999999');
  });

  it('weighted average outflow matches the specification example and never leaves residue', () => {
    // 100 @ 100 + 50 @ 130 = 150 units worth 16,500 -> 20 units cost 2,200
    expect(weightedAverageOutflow(new D(150), new D(16500), new D(20)).toFixed()).toBe('2200');
    // 1/3 pricing: rounding happens per issue; the final issue takes whatever value remains
    let qty = new D(3);
    let value = new D(10);
    for (let i = 0; i < 2; i++) {
      const out = weightedAverageOutflow(qty, value, new D(1));
      qty = qty.minus(1);
      value = value.minus(out);
    }
    expect(weightedAverageOutflow(qty, value, qty).toFixed()).toBe(value.toFixed());
    expect(() => weightedAverageOutflow(new D(1), new D(1), new D(2))).toThrow();
  });

  it('fingerprints payloads independent of key order', () => {
    expect(payloadFingerprint({ a: 1, b: { c: '2', d: [1, 2] } })).toBe(payloadFingerprint({ b: { d: [1, 2], c: '2' }, a: 1 }));
    expect(payloadFingerprint({ q: '5' })).not.toBe(payloadFingerprint({ q: '50' }));
  });

  it('derives transfer status from line quantities', () => {
    const l = (r: string, d: string, rc: string, rt = '0') => ({
      requested_quantity: new D(r) as any, dispatched_quantity: new D(d) as any, received_quantity: new D(rc) as any, returned_quantity: new D(rt) as any,
    });
    expect(InventoryTransfersService.deriveStatus([l('100', '0', '0')])).toBe('READY');
    expect(InventoryTransfersService.deriveStatus([l('100', '80', '0')])).toBe('PARTIALLY_DISPATCHED');
    expect(InventoryTransfersService.deriveStatus([l('100', '80', '60')])).toBe('PARTIALLY_RECEIVED');
    expect(InventoryTransfersService.deriveStatus([l('100', '100', '0')])).toBe('DISPATCHED');
    expect(InventoryTransfersService.deriveStatus([l('100', '100', '100')])).toBe('RECEIVED');
    expect(InventoryTransfersService.deriveStatus([l('100', '100', '90', '10')])).toBe('CLOSED');
  });

  it('builds deterministic balance identity keys (null variant never collides with a real one)', () => {
    const base = { itemId: 'i', locationId: 'l', ownershipType: 'COMPANY' as const, stockState: 'AVAILABLE' as const };
    expect(balanceKeyString({ ...base, variantId: null })).toBe('i||l|COMPANY|AVAILABLE');
    expect(balanceKeyString({ ...base, variantId: 'v' })).not.toBe(balanceKeyString({ ...base, variantId: null }));
  });
});
