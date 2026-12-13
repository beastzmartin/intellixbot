/**
 * UIX-028: text inside a graphite (surfaceInverse) widget — the Today attendance hero — must stay readable in both
 * themes. In dark mode the widget turns light, so colours tuned for dark surfaces (semanticWarning) disappear.
 */
import {graphiteTokens} from '../../../src/design/tokens';

function luminance(hex: string): number {
  const channel = (i: number): number => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

describe.each(['light', 'dark'] as const)('surfaceInverse text contrast (%s)', scheme => {
  const t = graphiteTokens[scheme];
  it.each(['textInverse', 'textInverseSecondary', 'brandOnInverse', 'warningOnInverse'] as const)('%s is at least 4.5:1', key => {
    expect(contrast(t[key], t.surfaceInverse)).toBeGreaterThanOrEqual(4.5);
  });
});
