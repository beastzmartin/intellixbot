import React, {useEffect, useRef} from 'react';
import {Animated, Pressable, StyleSheet} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {floatingShadow, motion, sizes, spacing, useTheme} from '../theme';
import {useReducedMotion} from '../useReducedMotion';

import {Icon, type IconName} from './Icon';
import {useToastClearance} from './Toast';

/**
 * Floating primary creation action button. Automatically honors safe-area
 * bottom insets and glides smoothly above any active Toast so it never
 * overlaps or disappears during snackbars.
 */
export function FloatingActionButton({
  icon = 'plus',
  accessibilityLabel,
  onPress,
  disabled = false,
  bottomOffset = 0,
  toastActive,
}: {
  icon?: IconName;
  accessibilityLabel: string;
  onPress: () => void;
  disabled?: boolean | undefined;
  bottomOffset?: number | undefined;
  toastActive?: boolean | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const storeClearance = useToastClearance();
  const clearance = Math.max(storeClearance, toastActive === true ? 64 : 0);
  const shift = useRef(new Animated.Value(-clearance)).current;

  useEffect(() => {
    const target = -clearance;
    if (reduced) {
      shift.setValue(target);
      return;
    }
    Animated.timing(shift, {
      toValue: target,
      duration: motion.base,
      useNativeDriver: true,
    }).start();
  }, [clearance, reduced, shift]);

  return (
    <Animated.View
      style={[
        styles.wrap,
        {
          bottom: insets.bottom + spacing.base + bottomOffset,
          transform: [{translateY: shift}],
        },
      ]}
    >
      <Pressable
        onPress={onPress}
        disabled={disabled}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{disabled}}
        style={({pressed}) => [
          styles.fab,
          floatingShadow(tokens),
          {
            backgroundColor: pressed ? tokens.brandFillPressed : tokens.brandFill,
            opacity: disabled ? 0.45 : 1,
          },
        ]}
      >
        <Icon name={icon} color={tokens.textOnBrand} size={sizes.icon.lg} />
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    position: 'absolute',
    right: spacing.base,
    zIndex: 20,
  },
  fab: {
    width: sizes.fab,
    height: sizes.fab,
    borderRadius: sizes.fab / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
