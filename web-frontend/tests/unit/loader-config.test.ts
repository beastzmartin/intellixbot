import test from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_LOADER, normalizeLoaderConfig } from '../../src/lib/site/loaderConfig.ts';

test('loader config: defaults when the API sends nothing', () => {
  assert.deepEqual(normalizeLoaderConfig(undefined), DEFAULT_LOADER);
});

test('loader config: keeps valid admin choices', () => {
  const c = normalizeLoaderConfig({ enabled: true, style: 'DOTS', color: '#10b981', text: 'Getting things ready', delayMs: 300, showLogo: false }, { appName: 'Acme', logoUrl: 'https://cdn.example.test/logo.png' });
  assert.equal(c.style, 'DOTS');
  assert.equal(c.color, '#10b981');
  assert.equal(c.delayMs, 300);
  assert.equal(c.showLogo, false);
  assert.equal(c.appName, 'Acme');
  assert.equal(c.logoUrl, 'https://cdn.example.test/logo.png');
});

test('loader config: rejects unsafe or invalid values', () => {
  const c = normalizeLoaderConfig({ style: 'EXPLODE', color: 'red;background:url(x)', delayMs: 999999, text: 'x'.repeat(200) }, { logoUrl: 'javascript:alert(1)' });
  assert.equal(c.style, 'BAR');
  assert.equal(c.color, '');
  assert.equal(c.delayMs, 2000);
  assert.equal(c.text.length, 60);
  assert.equal(c.logoUrl, '');
  assert.equal(normalizeLoaderConfig({}, { logoUrl: '//evil.example/x.png' }).logoUrl, '');
  assert.equal(normalizeLoaderConfig({ enabled: false }).enabled, false);
});
