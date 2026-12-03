import React from 'react';
import {View, StyleSheet} from 'react-native';

import {useTheme, spacing, radius} from '../theme';

import {Text} from './Text';

export type StatusSemantic = 'info' | 'success' | 'warning' | 'danger' | 'neutral';

interface StatusTagProps {
  label: string;
  semantic?: StatusSemantic;
  accessibilityLabel?: string;
}

export function StatusTag({
  label,
  semantic = 'neutral',
  accessibilityLabel,
}: StatusTagProps): React.JSX.Element {
  const theme = useTheme();

  const surfaces: Record<StatusSemantic, string> = {
    info: theme.semanticInfoSurface,
    success: theme.semanticSuccessSurface,
    warning: theme.semanticWarningSurface,
    danger: theme.semanticDangerSurface,
    neutral: theme.surfaceElevated,
  };

  const textColors: Record<StatusSemantic, string> = {
    info: theme.semanticInfo,
    success: theme.semanticSuccess,
    warning: theme.semanticWarning,
    danger: theme.semanticDanger,
    neutral: theme.textSecondary,
  };

  return (
    <View
      style={[styles.tag, {backgroundColor: surfaces[semantic]}]}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityRole="text"
    >
      <Text
        variant="labelSm"
        style={{color: textColors[semantic]}}
      >
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  tag: {
    borderRadius: radius.full,
    paddingVertical: spacing.xs / 2,
    paddingHorizontal: spacing.sm,
    alignSelf: 'flex-start',
  },
});
