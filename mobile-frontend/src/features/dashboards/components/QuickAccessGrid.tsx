import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {Icon, type IconName} from '../../../design/components/Icon';
import {Text} from '../../../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../../../design/theme';

export interface QuickTile {
  readonly key: string;
  readonly label: string;
  readonly icon: IconName;
  readonly onPress: () => void;
}

/**
 * Module-aware shortcuts: a compact two-column grid of icon + label rows. One hairline each,
 * no tinted icon boxes; the tile label is the accessible name.
 */
export function QuickAccessGrid({tiles}: {tiles: ReadonlyArray<QuickTile>}): React.JSX.Element | null {
  const tokens = useTheme();
  if (tiles.length === 0) {
    return null;
  }
  return (
    <View style={styles.section}>
      <Text variant="labelSm" color="secondary" accessibilityRole="header" style={styles.heading}>
        Quick access
      </Text>
      <View style={styles.grid}>
        {tiles.map(tile => (
          <Pressable
            key={tile.key}
            onPress={tile.onPress}
            accessibilityRole="button"
            accessibilityLabel={tile.label}
            style={({pressed}) => [
              styles.tile,
              {borderColor: tokens.borderDefault, backgroundColor: pressed ? tokens.surfacePressed : tokens.canvas},
            ]}
          >
            <Icon name={tile.icon} color={tokens.textSecondary} size={20} />
            <Text variant="labelMd" numberOfLines={2} style={styles.label}>
              {tile.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {gap: spacing.sm},
  heading: {paddingHorizontal: spacing.xs},
  grid: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  tile: {
    flexBasis: '47%',
    flexGrow: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.md,
    borderWidth: hairlineWidth,
  },
  label: {flex: 1},
});
