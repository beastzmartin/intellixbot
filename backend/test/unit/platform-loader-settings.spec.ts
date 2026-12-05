import { OperationsService } from '../../src/modules/saas/platform/operations.service';
import { SETTING_DEFAULTS } from '../../src/modules/saas/core/platform-settings.service';

describe('Platform loading-screen settings', () => {
  const svc: any = Object.create(OperationsService.prototype);
  svc.settings = { all: async () => ({ ...SETTING_DEFAULTS }), get: async (k: string) => (SETTING_DEFAULTS as any)[k] };
  const check = (k: string, v: unknown) => svc.checked(k, v);

  it('has safe defaults', () => {
    expect(SETTING_DEFAULTS['ui.loader.enabled']).toBe(true);
    expect(SETTING_DEFAULTS['ui.loader.style']).toBe('BAR');
  });

  it('accepts valid values', async () => {
    await expect(check('ui.loader.style', 'SKELETON')).resolves.toBe('SKELETON');
    await expect(check('ui.loader.color', '#10b981')).resolves.toBe('#10b981');
    await expect(check('ui.loader.color', '')).resolves.toBe('');
    await expect(check('ui.loader.text', '  Getting ready  ')).resolves.toBe('Getting ready');
    await expect(check('ui.loader.delayMs', 300)).resolves.toBe(300);
    await expect(check('ui.loader.enabled', false)).resolves.toBe(false);
  });

  it('rejects invalid values', async () => {
    await expect(check('ui.loader.style', 'EXPLODE')).rejects.toThrow();
    await expect(check('ui.loader.color', 'red')).rejects.toThrow();
    await expect(check('ui.loader.text', 'x'.repeat(61))).rejects.toThrow();
    await expect(check('ui.loader.delayMs', 5000)).rejects.toThrow();
    await expect(check('ui.loader.enabled', 'yes')).rejects.toThrow();
  });
});
