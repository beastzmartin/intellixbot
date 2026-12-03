import React from 'react';
import {
  Pressable,
  StyleSheet,
  type PressableProps,
  ActivityIndicator,
  View,
} from 'react-native';

import {useTheme, spacing, radius, animation} from '../theme';

import {Text} from './Text';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends Omit<PressableProps, 'children'> {
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  accessibilityLabel?: string;
}

export function Button({
  label,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled,
  style,
  accessibilityLabel,
  ...rest
}: ButtonProps): React.JSX.Element {
  const theme = useTheme();
  const isDisabled = disabled === true || loading;

  const backgroundColors: Record<ButtonVariant, string> = {
    primary: isDisabled ? theme.textDisabled : theme.brandPrimary,
    secondary: theme.surface,
    ghost: 'transparent',
    destructive: isDisabled ? theme.textDisabled : theme.semanticDanger,
  };

  const borderColors: Record<ButtonVariant, string | undefined> = {
    primary: undefined,
    secondary: theme.borderDefault,
    ghost: undefined,
    destructive: undefined,
  };

  const textColors: Record<ButtonVariant, 'primary' | 'secondary' | 'brand' | 'danger'> = {
    primary: 'primary',
    secondary: 'secondary',
    ghost: 'brand',
    destructive: 'primary',
  };

  const heights: Record<ButtonSize, number> = {sm: 32, md: 40, lg: 48};
  const paddingH: Record<ButtonSize, number> = {sm: spacing.sm, md: spacing.md, lg: spacing.base};

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{disabled: isDisabled, busy: loading}}
      disabled={isDisabled}
      style={({pressed}) => [
        styles.base,
        {
          backgroundColor: backgroundColors[variant],
          borderColor: borderColors[variant] ?? 'transparent',
          borderWidth: borderColors[variant] != null ? StyleSheet.hairlineWidth : 0,
          height: heights[size],
          paddingHorizontal: paddingH[size],
          opacity: pressed ? 0.75 : 1,
          borderRadius: radius.md,
        },
        typeof style === 'function' ? style({pressed}) : style,
      ]}
      {...rest}
    >
      {loading ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator
            size="small"
            color={
              variant === 'primary' || variant === 'destructive'
                ? theme.textInverse
                : theme.brandPrimary
            }
            accessibilityLabel="Loading"
          />
        </View>
      ) : (
        <Text
          variant="labelMd"
          color={
            variant === 'primary' || variant === 'destructive' ? 'primary' : textColors[variant]
          }
          style={
            variant === 'primary' || variant === 'destructive'
              ? {color: theme.textInverse}
              : undefined
          }
        >
          {label}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});

// Animated transition duration constant for use in Reanimated configs.
export const BUTTON_PRESS_DURATION = animation.durationFast;
