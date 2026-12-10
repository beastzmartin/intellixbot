import React from 'react';
import {StyleSheet, View} from 'react-native';

import {Icon} from '../design/components/Icon';
import {Text} from '../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../design/theme';

/** "14:05" today, "3 Dec, 14:05" otherwise (device locale and time zone). */
export function formatSyncedAt(at: number, now: number = Date.now()): string {
  const d = new Date(at);
  const n = new Date(now);
  const time = d.toLocaleTimeString(undefined, {hour: '2-digit', minute: '2-digit'});
  const sameDay = d.getFullYear() === n.getFullYear() && d.getMonth() === n.getMonth() && d.getDate() === n.getDate();
  return sameDay ? time : `${d.toLocaleDateString(undefined, {day: 'numeric', month: 'short'})}, ${time}`;
}

/**
 * Shown above any figures that are not live: a saved snapshot, or the last
 * answer before a refresh failed. Stale metrics are never presented as live.
 */
export function SyncNotice({
  stale,
  syncedAt,
  offline,
}: {
  stale: boolean;
  syncedAt: number | null;
  offline: boolean;
}): React.JSX.Element | null {
  const tokens = useTheme();
  if (!stale) {
    return null;
  }
  const when = syncedAt != null ? `last synced ${formatSyncedAt(syncedAt)}` : 'last sync time unknown';
  const text = offline ? `Offline · showing saved data, ${when}` : `Couldn’t refresh · showing data ${when}`;
  return (
    <View
      style={[styles.box, {backgroundColor: tokens.semanticWarningSurface, borderColor: tokens.hairline}]}
      accessibilityLiveRegion="polite"
      accessibilityRole="alert"
    >
      <Icon name={offline ? 'info' : 'alert'} color={tokens.semanticWarning} size={16} />
      <Text variant="bodySm" color="warning" style={styles.flex}>
        {text}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  box: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    marginHorizontal: spacing.base,
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: hairlineWidth,
  },
  flex: {flex: 1},
});
