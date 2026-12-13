import React from 'react';
import {ActivityIndicator, Pressable, StyleSheet, View, type PressableProps} from 'react-native';

import {motion, radius, sizes, spacing, useTheme} from '../theme';

import {Icon, type IconName} from './Icon';
import {Text, type TextVariant} from './Text';

/**
 * primary     one per screen: the action the screen exists for (filled accent).
 * secondary   other actions (outlined surface).
 * tertiary    quiet tinted action next to a primary (Save draft, Add another).
 * ghost       text-weight action inside rows, panels and footers.
 * destructive irreversible or removing actions (filled danger).
 */
export type ButtonVariant = 'primary' | 'secondary' | 'tertiary' | 'ghost' | 'destructive';
export type ButtonSize = 'sm' | 'md' | 'lg';

interface ButtonProps extends Omit<PressableProps, 'children'> {
  label: string;
  variant?: ButtonVariant;
  size?: ButtonSize;
  loading?: boolean;
  /** Leading icon from the shared set. */
  icon?: IconName;
  /** Optional custom leading element (e.g. a brand mark SVG). */
  leading?: React.ReactNode;
  /** Stretch to the container width (sheet footers, auth screens). */
  fullWidth?: boolean;
  accessibilityLabel?: string;
}

const HEIGHT: Record<ButtonSize, number> = {sm: sizes.control.sm, md: sizes.control.md, lg: sizes.control.lg};
const PAD: Record<ButtonSize, number> = {sm: spacing.md, md: spacing.base, lg: spacing.lg};
const LABEL: Record<ButtonSize, TextVariant> = {sm: 'labelSm', md: 'labelMd', lg: 'labelLg'};

export function Button({
  label,
  variant = 'primary',
  size = 'md',
  loading = false,
  icon,
  leading,
  fullWidth,
  disabled,
  style,
  accessibilityLabel,
  hitSlop,
  ...rest
}: ButtonProps): React.JSX.Element {
  const theme = useTheme();
  const isDisabled = disabled === true || loading;
  const filled = variant === 'primary' || variant === 'destructive';

  const background = (pressed: boolean): string => {
    switch (variant) {
      case 'primary':
        return pressed ? theme.brandFillPressed : theme.brandFill;
      case 'destructive':
        return pressed ? theme.dangerFillPressed : theme.dangerFill;
      case 'secondary':
        return pressed
          ? theme.surfacePressed
          : theme.surface === theme.surfaceSecondary
            ? theme.surfaceElevated
            : theme.surface;
      case 'tertiary':
        return pressed ? theme.surfacePressed : theme.brandSubtle;
      case 'ghost':
        return pressed ? theme.surfacePressed : 'transparent';
    }
  };
  const foreground = filled ? theme.textOnBrand : variant === 'secondary' ? theme.textPrimary : theme.brandPrimary;

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{disabled: isDisabled, busy: loading}}
      disabled={isDisabled}
      // The sm size is 36pt tall; the slop brings its target to 44pt.
      hitSlop={hitSlop ?? (size === 'sm' ? 4 : undefined)}
      style={({pressed}) => [
        styles.base,
        {
          backgroundColor: background(pressed),
          borderColor: variant === 'secondary' ? theme.borderDefault : 'transparent',
          borderWidth: variant === 'secondary' ? 1 : 0,
          minHeight: HEIGHT[size],
          paddingHorizontal: PAD[size],
          // Disabled keeps the variant's look at reduced strength, so the control stays recognisable.
          opacity: isDisabled && !loading ? 0.45 : 1,
        },
        fullWidth === true && styles.full,
        typeof style === 'function' ? style({pressed}) : style,
      ]}
      {...rest}
    >
      {loading ? (
        <View style={styles.row}>
          <ActivityIndicator size="small" color={foreground} accessibilityLabel="Loading" />
        </View>
      ) : (
        <View style={styles.row}>
          {leading != null ? leading : icon != null && <Icon name={icon} color={foreground} size={size === 'lg' ? sizes.icon.md : sizes.icon.sm} />}
          <Text variant={LABEL[size]} style={{color: foreground}} numberOfLines={2}>
            {label}
          </Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    flexDirection: 'row',
    borderRadius: radius.md,
    paddingVertical: spacing.xs,
  },
  full: {alignSelf: 'stretch'},
  row: {flexDirection: 'row', alignItems: 'center', gap: spacing.sm},
});

// Animated transition duration constant for use in Reanimated configs.
export const BUTTON_PRESS_DURATION = motion.fast;
