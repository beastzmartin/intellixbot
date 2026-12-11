import {render} from '@testing-library/react-native';
import React from 'react';
import {SafeAreaProvider} from 'react-native-safe-area-context';

import {DonutChart, HeroMetricCard, ProgressBar, SemiGauge} from '../../../src/components/charts';
import {Timeline} from '../../../src/components/Timeline';
import {Avatar, AvatarStack} from '../../../src/design/components/Avatar';
import {Glyph} from '../../../src/design/components/Glyph';
import {ScreenContainer} from '../../../src/design/components/Screen';
import {ScreenState} from '../../../src/design/components/ScreenState';
import {motion, radius, sizes, spacing} from '../../../src/design/theme';
import {graphiteTokens} from '../../../src/design/tokens';
import {typographyScale} from '../../../src/design/typography';

const SAFE_METRICS = {
  frame: {x: 0, y: 0, width: 390, height: 844},
  insets: {top: 44, left: 0, right: 0, bottom: 34},
};

function withSafe(node: React.ReactElement): React.ReactElement {
  return <SafeAreaProvider initialMetrics={SAFE_METRICS}>{node}</SafeAreaProvider>;
}

describe('DEC-326 Graphite Mobile Redesign Primitives', () => {
  it('exposes canonical Graphite light/dark tokens, spacing, radii, 48pt touch target & typography', () => {
    expect(graphiteTokens.light.surfaceSecondary).toBe('#F5F5F7');
    expect(graphiteTokens.light.surfaceInverse).toBe('#202124');
    expect(graphiteTokens.dark.surfaceSecondary).toBe('#1A1B1F');
    expect(graphiteTokens.dark.surfaceInverse).toBe('#F2F3F5');
    expect(spacing['2.5xl']).toBe(40);
    expect(radius['2xl']).toBe(20);
    expect(sizes.touch).toBe(48);
    expect(motion.chart).toBe(400);
    expect(typographyScale.titleScreen.fontSize).toBe(24);
  });

  it('renders ScreenContainer, Glyph stroke 1.75, ScreenState module-off & unified Avatar/AvatarStack', () => {
    const screen = render(
      withSafe(
        <ScreenContainer padded>
          <Glyph name="workspace" color="#202124" />
          <ScreenState kind="module-off" message="HRMS is disabled for this workspace." />
          <Avatar name="Jane Doe" size="md" />
          <AvatarStack
            items={[
              {id: '1', name: 'Jane Doe'},
              {id: '2', name: 'Alex Smith'},
              {id: '3', name: 'Sam Lee'},
            ]}
            max={2}
          />
        </ScreenContainer>,
      ),
    );
    expect(screen.getByText('Module turned off')).toBeTruthy();
    expect(screen.getByText('HRMS is disabled for this workspace.')).toBeTruthy();
    expect(screen.getAllByText('JD')).toHaveLength(2);
    expect(screen.getByText('+1')).toBeTruthy();
  });

  it('draws the hero as graphite by default with rule T2 text colours and no raw rgba', () => {
    const screen = render(
      withSafe(<HeroMetricCard label="Today's focus" value="22 open tasks" subtitle="9 of 31 completed" badge="29% done" />),
    );
    const light = graphiteTokens.light;
    const flat = (node: {props: {style?: unknown}}): Record<string, unknown> =>
      Object.assign({}, ...([] as unknown[]).concat(node.props.style as never).flat(Infinity).filter(Boolean));
    expect(flat(screen.getByText('22 open tasks')).color).toBe(light.textInverse);
    expect(flat(screen.getByText('9 of 31 completed')).color).toBe(light.textInverseSecondary);
    const json = JSON.stringify(screen.toJSON());
    expect(json).toContain(light.surfaceInverse);
    expect(json).not.toContain('rgba(255, 255, 255');
    expect(light.brandOnInverse).toBe('#7B93FF');
  });

  it('renders HeroMetricCard, SemiGauge, single-value DonutChart, segmented ProgressBar & Timeline', () => {
    const view = render(
      withSafe(
        <>
          <HeroMetricCard
            label="Today's focus"
            value="6 due today"
            subtitle="4 completed"
            badge="60% done"
            tone="brand"
          />
          <SemiGauge title="Workspace completion" value={78} max={100} caption="39 done" tone="success" />
          <DonutChart title="Completion" value={84} max={100} valueLabel="84%" tone="success" size={88} />
          <ProgressBar
            label="Task breakdown"
            max={10}
            valueLabel="60%"
            segments={[
              {label: 'Done', value: 6, tone: 'success'},
              {label: 'Open', value: 3, tone: 'brand'},
              {label: 'Overdue', value: 1, tone: 'danger'},
            ]}
          />
          <Timeline
            items={[
              {id: 'e1', title: 'Task completed', subtitle: 'API Fix', timestamp: '2m ago', actorName: 'Muzammil', tone: 'success'},
              {id: 'e2', title: 'Review approved', timestamp: '1h ago', icon: 'check', tone: 'brand'},
            ]}
          />
        </>,
      ),
    );

    expect(view.getByText("Today's focus")).toBeTruthy();
    expect(view.getByText('6 due today')).toBeTruthy();
    expect(view.getByText('78%')).toBeTruthy();
    expect(view.getByText('84%')).toBeTruthy();
    expect(view.getByText('Done')).toBeTruthy();
    expect(view.getByText('Task completed')).toBeTruthy();
    expect(view.getByText('Review approved')).toBeTruthy();
  });
});
