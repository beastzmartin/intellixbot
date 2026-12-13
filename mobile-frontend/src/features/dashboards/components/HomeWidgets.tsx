import React from 'react';
import {Pressable, StyleSheet, View, useWindowDimensions} from 'react-native';

import {ProgressBar} from '../../../components/charts';
import {Button} from '../../../design/components/Button';
import {Icon} from '../../../design/components/Icon';
import {SkeletonBlock} from '../../../design/components/Skeleton';
import {Text, type TextColor} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import type {HomeDashboardData} from '../useHomeDashboard';

// ---------------------------------------------------------------- StatStrip

export interface StatItem {
  readonly key: string;
  readonly label: string;
  /** null = the server did not provide the figure: shown as an em dash and read as "not available", never 0. */
  readonly value: number | string | null;
  /** The accent applies only when the figure is a real, non-zero count. */
  readonly tone?: 'default' | 'danger' | 'warning' | undefined;
  readonly onPress?: (() => void) | undefined;
}

function isZeroish(v: number | string | null): boolean {
  return v == null || v === 0 || v === '0' || v === '0%';
}

/**
 * Figures on one shared baseline: every cell is value-over-label with identical
 * metrics, so values align across the row whatever the label length. Accent colour
 * is reserved for a non-zero count and always travels with the label text.
 */
export function StatStrip({items}: {items: ReadonlyArray<StatItem>}): React.JSX.Element {
  const tokens = useTheme();
  const {fontScale} = useWindowDimensions();
  const cols = fontScale >= 1.3 ? 2 : Math.min(items.length, 4);
  const basis = `${Math.floor(100 / cols) - 2}%` as `${number}%`;
  return (
    <View style={styles.strip}>
      {items.map(item => {
        const unavailable = item.value == null;
        const shown = unavailable ? '—' : String(item.value);
        const accent: TextColor =
          !isZeroish(item.value) && item.tone === 'danger' ? 'danger' : !isZeroish(item.value) && item.tone === 'warning' ? 'warning' : 'primary';
        const spoken = `${item.label}, ${unavailable ? 'not available' : shown}`;
        const showDangerIcon = !isZeroish(item.value) && item.tone === 'danger';
        const body = (pressed: boolean): React.JSX.Element => (
          <View style={[styles.cell, pressed && {backgroundColor: tokens.surfacePressed}]}>
            <Text variant="headingLg" color={accent} style={styles.tabular} numberOfLines={1} maxFontSizeMultiplier={1.4}>
              {shown}
            </Text>
            <View style={styles.labelRow}>
              {showDangerIcon && <Icon name="alert" size={12} color={tokens.semanticDanger} />}
              <Text variant="labelSm" color={showDangerIcon ? 'danger' : 'secondary'} numberOfLines={2} style={styles.labelFlex}>
                {item.label}
              </Text>
            </View>
          </View>
        );
        return (
          <View key={item.key} style={{width: basis, flexGrow: 1}}>
            {item.onPress != null ? (
              <Pressable accessibilityRole="button" accessibilityLabel={spoken} onPress={item.onPress}>
                {({pressed}) => body(pressed)}
              </Pressable>
            ) : (
              <View accessible accessibilityLabel={spoken}>
                {body(false)}
              </View>
            )}
          </View>
        );
      })}
    </View>
  );
}

export function StatStripSkeleton({count}: {count: number}): React.JSX.Element {
  return (
    <View style={styles.strip}>
      {Array.from({length: count}).map((_, i) => (
        <View key={i} style={[styles.cell, {width: `${Math.floor(100 / Math.min(count, 4)) - 2}%`, flexGrow: 1}]}>
          <SkeletonBlock width={36} height={30} />
          <SkeletonBlock width="70%" height={10} />
        </View>
      ))}
    </View>
  );
}

// ------------------------------------------------------------- Today at a glance

type PersonalQuery = HomeDashboardData['personal'];

/**
 * "Today at a glance": one composed card. Due today, Overdue and Completed share a baseline;
 * the segmented bar always has a written summary; loading, unavailable, stale and zero
 * are four different pictures.
 */
export function GlanceBody({
  personal,
  activeProjects,
  onOpenTasks,
}: {
  personal: PersonalQuery;
  activeProjects: number | null;
  onOpenTasks: (() => void) | undefined;
}): React.JSX.Element {
  if (personal.status === 'loading' && personal.data == null) {
    return (
      <View style={styles.stack} accessibilityRole="progressbar" accessibilityLabel="Loading today's summary">
        <StatStripSkeleton count={3} />
        <SkeletonBlock width="100%" height={8} />
        <SkeletonBlock width="60%" height={10} />
      </View>
    );
  }
  const d = personal.data;
  if (d == null) {
    const offline = personal.status === 'offline';
    return (
      <View style={styles.stack}>
        <Text variant="bodySm" color="muted" accessibilityLiveRegion="polite">
          {offline ? 'Offline, and no saved figures yet.' : personal.error ?? 'Your figures couldn’t be loaded.'}
        </Text>
        {!offline && <Button label="Try again" variant="ghost" size="sm" onPress={personal.refresh} />}
      </View>
    );
  }
  const open = Math.max(0, d.totalTasks - d.completedCount - d.overdueCount);
  const summary = `Done ${d.completedCount} · Open ${open}${d.overdueCount > 0 ? ` · Overdue ${d.overdueCount}` : ''} of ${d.totalTasks}`;
  return (
    <View style={styles.stack}>
      <StatStrip
        items={[
          {key: 'due', label: 'Due today', value: d.dueTodayCount, onPress: onOpenTasks},
          {key: 'overdue', label: 'Overdue', value: d.overdueCount, tone: 'danger', onPress: onOpenTasks},
          {key: 'done', label: 'Completed', value: d.completedCount, onPress: onOpenTasks},
        ]}
      />
      {d.totalTasks === 0 ? (
        <Text variant="bodySm" color="secondary">
          No tasks are assigned to you in this workspace yet.
        </Text>
      ) : (
        <View style={styles.bar}>
          <ProgressBar
            label="Task breakdown"
            max={d.totalTasks}
            showLegend={false}
            segments={[
              {label: 'Done', value: d.completedCount, tone: 'success'},
              {label: 'Open', value: open, tone: 'brand'},
              {label: 'Overdue', value: d.overdueCount, tone: 'danger'},
            ]}
          />
          <Text variant="caption" color="secondary" style={styles.tabular}>
            {summary}
          </Text>
        </View>
      )}
      <Text variant="caption" color="muted" style={styles.tabular}>
        Tracked today {d.totalTrackedHours}h{activeProjects != null ? ` · Active projects ${activeProjects}` : ''}
      </Text>
    </View>
  );
}

// ------------------------------------------------------------ Team workload rows

export interface WorkloadMember {
  readonly userId: string;
  readonly displayName: string;
  readonly activeTasks: number;
  readonly overdueTasks: number;
}

/** Names, bars and values in three aligned columns; overdue is text under the name, not a colour change alone. */
export function TeamWorkloadRows({members}: {members: ReadonlyArray<WorkloadMember>}): React.JSX.Element {
  const tokens = useTheme();
  const max = Math.max(0, ...members.map(m => m.activeTasks));
  if (max === 0) {
    return (
      <Text variant="bodySm" color="secondary">
        No open tasks across the people listed.
      </Text>
    );
  }
  return (
    <View style={styles.stack}>
      <Text variant="caption" color="muted">
        Open tasks per person
      </Text>
      {members.map(m => {
        const pct = Math.max(m.activeTasks > 0 ? 4 : 0, Math.round((m.activeTasks / max) * 100));
        return (
          <View
            key={m.userId}
            style={styles.workRow}
            accessible
            accessibilityLabel={`${m.displayName}, ${m.activeTasks} open${m.overdueTasks > 0 ? `, ${m.overdueTasks} overdue` : ''}`}
          >
            <View style={styles.workName}>
              <Text variant="labelMd" numberOfLines={1}>
                {m.displayName}
              </Text>
              {m.overdueTasks > 0 && (
                <View style={styles.overdueLine}>
                  <Icon name="alert" size={12} color={tokens.semanticWarning} />
                  <Text variant="caption" color="warning" style={styles.tabular}>
                    {m.overdueTasks} overdue
                  </Text>
                </View>
              )}
            </View>
            <View style={[styles.workTrack, {backgroundColor: tokens.chartTrack}]}>
              <View style={[styles.workFill, {width: `${pct}%`, backgroundColor: tokens.brandPrimary}]} />
            </View>
            <Text variant="labelMd" style={[styles.workValue, styles.tabular]}>
              {m.activeTasks}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  stack: {gap: spacing.md},
  bar: {gap: spacing.xs},
  tabular: {fontVariant: ['tabular-nums']},
  strip: {flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm, rowGap: spacing.xs},
  cell: {minHeight: 48, paddingVertical: spacing.xs, paddingHorizontal: spacing.xs, borderRadius: radius.md, gap: 2},
  labelRow: {flexDirection: 'row', alignItems: 'center', gap: 4},
  labelFlex: {flexShrink: 1},
  workRow: {flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 40},
  workName: {width: 112, gap: 2},
  overdueLine: {flexDirection: 'row', alignItems: 'center', gap: 4},
  workTrack: {flex: 1, height: 8, borderRadius: 4, overflow: 'hidden'},
  workFill: {height: 8, borderRadius: 4},
  workValue: {width: 28, textAlign: 'right'},
});
