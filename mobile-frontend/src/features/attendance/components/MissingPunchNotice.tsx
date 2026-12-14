import React from 'react';
import {StyleSheet, View} from 'react-native';

import {formatDayKey, formatTime} from '../../../components/dates';
import {Notice} from '../../../components/Notice';
import {Button} from '../../../design/components/Button';
import {spacing} from '../../../design/theme';
import {useDisplayPrefs} from '../../../i18n';
import type {UnresolvedPunches} from '../api';

type Item = UnresolvedPunches['items'][number];

export function missingPunchText(item: Item, timeZone: string, hour12: boolean): string {
  const day = formatDayKey(item.dateKey);
  if (item.pendingRequestId != null) {
    return `${day}: your correction is waiting for a decision.`;
  }
  if (item.missing === 'CHECK_IN') {
    return `${day}: the check-in is missing.`;
  }
  const since = item.checkInAt != null ? formatTime(item.checkInAt, {timeZone, hour12}) : null;
  return since != null ? `${day}: checked in at ${since}, no check-out.` : `${day}: the check-out is missing.`;
}

/** Days that still miss a punch. The person enters the real time; nothing is filled in for them. */
export function MissingPunchNotice({
  data,
  onFix,
}: {
  data: UnresolvedPunches | null | undefined;
  onFix: (dateKey: string) => void;
}): React.JSX.Element | null {
  const prefs = useDisplayPrefs();
  if (data == null || data.items.length === 0) {
    return null;
  }
  return (
    <View style={styles.list}>
      {data.items.map(item => (
        <Notice
          key={item.recordId}
          tone={item.pendingRequestId != null ? 'info' : 'warning'}
          text={`${missingPunchText(item, data.timezone, prefs.timeFormat !== '24H')}${
            item.blocksCheckIn && item.pendingRequestId == null ? ' You can check in again after you send the correct time.' : ''
          }`}
        >
          {item.pendingRequestId == null ? (
            <Button
              label="Fix"
              size="sm"
              variant="secondary"
              accessibilityLabel={`Enter the missing time for ${formatDayKey(item.dateKey)}`}
              onPress={() => onFix(item.dateKey)}
            />
          ) : null}
        </Notice>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  list: {gap: spacing.xs},
});
