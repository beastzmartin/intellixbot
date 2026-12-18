import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const WEB_ROOT = path.resolve(import.meta.dirname, '..', '..');
const GLOBALS_PATH = path.join(WEB_ROOT, 'src', 'app', 'globals.css');
const TAILWIND_CONFIG_PATH = path.join(WEB_ROOT, 'tailwind.config.js');
const SRC_ROOT = path.join(WEB_ROOT, 'src');

const SEMANTIC_TONES = ['primary', 'success', 'warning', 'destructive', 'info'] as const;
const CSS_VARS_PROVIDED_OUTSIDE_GLOBALS = new Set([
  '--font-sans',
  '--font-mono',
  '--atmp-loader',
]);

function walkSourceFiles(dir: string): string[] {
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkSourceFiles(fullPath));
    } else if (/\.(ts|tsx|css|js)$/.test(entry.name)) {
      results.push(fullPath);
    }
  }
  return results;
}

function extractBraceBlock(source: string, headerPattern: RegExp): string {
  const match = headerPattern.exec(source);
  assert.ok(match, `Missing CSS block matching ${headerPattern}`);
  const openBraceIndex = source.indexOf('{', match.index);
  assert.notEqual(openBraceIndex, -1, `No opening brace for ${headerPattern}`);

  let depth = 0;
  for (let i = openBraceIndex; i < source.length; i++) {
    if (source[i] === '{') depth += 1;
    else if (source[i] === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openBraceIndex + 1, i);
      }
    }
  }
  assert.fail(`Unbalanced braces for ${headerPattern}`);
}

function parseCssVars(block: string): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const match of block.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;!}]+)/gi)) {
    vars[match[1]] = match[2].trim();
  }
  return vars;
}

function parseRgbTuple(value: string): [number, number, number] {
  const parts = value.trim().split(/\s+/).map(Number);
  assert.equal(parts.length, 3, `Expected 3 RGB components, got "${value}"`);
  for (const component of parts) {
    assert.ok(Number.isFinite(component) && component >= 0 && component <= 255, `Invalid RGB component in "${value}"`);
  }
  return [parts[0], parts[1], parts[2]];
}

function parseHexColor(hex: string): [number, number, number] {
  const clean = hex.trim().replace(/^#/, '');
  assert.match(clean, /^[0-9a-f]{6}$/i, `Expected 6-digit hex color, got "${hex}"`);
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const toLinear = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * toLinear(r) + 0.7152 * toLinear(g) + 0.0722 * toLinear(b);
}

function contrastRatio(fg: [number, number, number], bg: [number, number, number]): number {
  const l1 = relativeLuminance(fg);
  const l2 = relativeLuminance(bg);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function blendRgbaOnOpaque(
  fg: [number, number, number],
  bg: [number, number, number],
  alpha: number,
): [number, number, number] {
  return [
    Math.round(fg[0] * alpha + bg[0] * (1 - alpha)),
    Math.round(fg[1] * alpha + bg[1] * (1 - alpha)),
    Math.round(fg[2] * alpha + bg[2] * (1 - alpha)),
  ];
}

test('semantic design tokens: all referenced CSS custom properties are defined in light and dark themes', () => {
  const globalsCss = fs.readFileSync(GLOBALS_PATH, 'utf8');
  const layerBaseBlock = extractBraceBlock(globalsCss, /@layer\s+base\s*\{/);
  const lightVars = parseCssVars(extractBraceBlock(layerBaseBlock, /:root\s*\{/));
  const darkVars = parseCssVars(extractBraceBlock(layerBaseBlock, /\.dark,\s*\[data-theme='dark'\]\s*\{/));

  const printBlock = extractBraceBlock(globalsCss, /@media\s+print\s*\{/);
  const printVars = parseCssVars(extractBraceBlock(printBlock, /:root,\s*\n?\s*html\.dark,/));

  const tailwindConfig = fs.readFileSync(TAILWIND_CONFIG_PATH, 'utf8');
  const tailwindVars = [...tailwindConfig.matchAll(/var\((--[a-z0-9-]+)\)/gi)].map((m) => m[1]);
  assert.ok(tailwindVars.length > 0, 'Expected tailwind.config.js to reference theme CSS variables');

  for (const token of tailwindVars) {
    if (CSS_VARS_PROVIDED_OUTSIDE_GLOBALS.has(token)) continue;
    assert.ok(token in lightVars, `Missing Tailwind CSS variable ${token} in :root`);
    assert.ok(token in darkVars, `Missing Tailwind CSS variable ${token} in dark theme`);
  }

  for (const tone of SEMANTIC_TONES) {
    for (const suffix of ['', '-rgb', '-ink', '-ink-rgb']) {
      const token = `--${tone}${suffix}`;
      assert.ok(token in lightVars, `Missing ${token} in :root`);
      assert.ok(token in darkVars, `Missing ${token} in dark theme`);
    }
    assert.ok(`--${tone}-ink` in printVars, `Missing --${tone}-ink override in @media print`);
    assert.ok(`--${tone}-ink-rgb` in printVars, `Missing --${tone}-ink-rgb override in @media print`);
  }

  const files = [TAILWIND_CONFIG_PATH, ...walkSourceFiles(SRC_ROOT)];
  const undefinedUsages: string[] = [];
  for (const file of files) {
    const content = fs.readFileSync(file, 'utf8');
    for (const match of content.matchAll(/var\((--[a-z0-9-]+)(?:,[^)]+)?\)/gi)) {
      const token = match[1];
      if (CSS_VARS_PROVIDED_OUTSIDE_GLOBALS.has(token)) continue;
      if (!(token in lightVars)) {
        undefinedUsages.push(`${path.relative(WEB_ROOT, file)}: ${token}`);
      }
    }
  }
  assert.deepEqual(undefinedUsages, [], `Undefined CSS variables detected: ${undefinedUsages.join('; ')}`);
});

test('semantic design tokens: RGB tuples match hex tokens and ink tokens pass WCAG AA >= 4.5:1', () => {
  const globalsCss = fs.readFileSync(GLOBALS_PATH, 'utf8');
  const layerBaseBlock = extractBraceBlock(globalsCss, /@layer\s+base\s*\{/);
  const lightVars = parseCssVars(extractBraceBlock(layerBaseBlock, /:root\s*\{/));
  const darkVars = parseCssVars(extractBraceBlock(layerBaseBlock, /\.dark,\s*\[data-theme='dark'\]\s*\{/));

  const semanticStatusTones = ['success', 'warning', 'destructive', 'info'] as const;

  for (const [themeName, vars] of [
    ['light', lightVars],
    ['dark', darkVars],
  ] as const) {
    const surfaces: Array<[string, [number, number, number]]> = [
      ['background', parseHexColor(vars['--background'])],
      ['canvas', parseHexColor(vars['--canvas'])],
      ['surface', parseHexColor(vars['--surface'])],
      ['surface-hover', parseHexColor(vars['--surface-hover'])],
      ['surface-active', parseHexColor(vars['--surface-active'])],
      ['muted', parseHexColor(vars['--muted'])],
    ];

    for (const tone of SEMANTIC_TONES) {
      const baseRgb = parseHexColor(vars[`--${tone}`]);
      assert.deepEqual(
        parseRgbTuple(vars[`--${tone}-rgb`]),
        baseRgb,
        `${themeName} --${tone}-rgb does not match --${tone}`,
      );

      const inkRgb = parseHexColor(vars[`--${tone}-ink`]);
      assert.deepEqual(
        parseRgbTuple(vars[`--${tone}-ink-rgb`]),
        inkRgb,
        `${themeName} --${tone}-ink-rgb does not match --${tone}-ink`,
      );

      const targetSurfaces =
        tone === 'primary' ? surfaces.filter(([name]) => name !== 'surface-active') : surfaces;
      const tintAlpha = tone === 'primary' ? 0.1 : 0.15;

      for (const [surfaceName, surfaceRgb] of targetSurfaces) {
        const directRatio = contrastRatio(inkRgb, surfaceRgb);
        assert.ok(
          directRatio >= 4.5,
          `${themeName} --${tone}-ink contrast on --${surfaceName} is ${directRatio.toFixed(2)} (< 4.5)`,
        );

        const tintedBg = blendRgbaOnOpaque(baseRgb, surfaceRgb, tintAlpha);
        const tintedRatio = contrastRatio(inkRgb, tintedBg);
        assert.ok(
          tintedRatio >= 4.5,
          `${themeName} --${tone}-ink contrast on ${Math.round(tintAlpha * 100)}% --${tone} over --${surfaceName} is ${tintedRatio.toFixed(2)} (< 4.5)`,
        );
      }
    }
  }

  for (const statusTone of semanticStatusTones) {
    assert.ok(
      typeof lightVars[`--${statusTone}-ink-rgb`] === 'string',
      `Expected light --${statusTone}-ink-rgb`,
    );
  }
});

test('semantic design tokens: status tokens, Badge, and print rules inherit semantic ink classes', () => {
  const statusTokensSrc = fs.readFileSync(path.join(SRC_ROOT, 'lib', 'ui', 'status-tokens.ts'), 'utf8');
  for (const cls of ['text-info-ink', 'text-primary-ink', 'text-success-ink', 'text-warning-ink', 'text-destructive-ink']) {
    assert.ok(statusTokensSrc.includes(cls), `Expected TONE_CLASSES in status-tokens.ts to reference ${cls}`);
  }

  const badgeSrc = fs.readFileSync(path.join(SRC_ROOT, 'components', 'ui', 'Badge.tsx'), 'utf8');
  for (const cls of ['text-success-ink', 'text-warning-ink', 'text-destructive-ink']) {
    assert.ok(badgeSrc.includes(cls), `Expected Badge.tsx to reference ${cls}`);
  }
});
