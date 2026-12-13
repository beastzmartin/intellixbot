import React, {createContext} from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {Text} from '../design/components/Text';
import {hairlineWidth, radius, spacing, useTheme} from '../design/theme';

/** True inside a Panel: nested tiles switch from bordered cards to quiet fills (no card in a card). */
export const InPanelContext = createContext(false);

/**
 * A hairline-bordered surface for one block of dashboard content. Use sparingly:
 * lists stay as plain ListRows.
 *
 * `quiet` swaps the filled surface for the canvas with one hairline border (Home);
 * `flush` drops the outer margins when the parent already insets the panel.
 */
export function Panel({
  title,
  action,
  children,
  quiet = false,
  flush = false,
}: {
  title?: string | undefined;
  /** Optional trailing link ("See all"). */
  action?: {label: string; onPress: () => void} | undefined;
  children: React.ReactNode;
  quiet?: boolean | undefined;
  flush?: boolean | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  return (
    <View
      style={[
        styles.panel,
        flush && styles.flush,
        quiet
          ? {backgroundColor: tokens.canvas, borderWidth: hairlineWidth, borderColor: tokens.borderDefault}
          : {backgroundColor: tokens.surfaceSecondary},
      ]}
    >
      {(title != null || action != null) && (
        <View style={styles.header}>
          {title != null && (
            <Text variant="labelMd" accessibilityRole="header" style={styles.flex}>
              {title}
            </Text>
          )}
          {action != null && (
            <Pressable accessibilityRole="link" onPress={action.onPress} hitSlop={12} style={({pressed}) => [styles.action, {opacity: pressed ? 0.6 : 1}]}>
              <Text variant="labelSm" color="brand">
                {action.label}
              </Text>
            </Pressable>
          )}
        </View>
      )}
      <InPanelContext.Provider value>{children}</InPanelContext.Provider>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    marginHorizontal: spacing.base,
    marginTop: spacing.md,
    padding: spacing.base,
    borderRadius: radius.lg,
    gap: spacing.md,
  },
  flush: {marginHorizontal: 0, marginTop: 0},
  header: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
  flex: {flex: 1},
  action: {minHeight: 32, justifyContent: 'center'},
});
