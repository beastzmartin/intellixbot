import React from 'react';
import {Pressable, StyleSheet, View} from 'react-native';

import {sizes, useTheme} from '../theme';

import {Icon} from './Icon';

/**
 * Circular task-completion toggle with a 48pt vertical touch target and an
 * accessible checkbox role/state (never conveying completion by color alone).
 */
export function CompletionCircle({
  done,
  onPress,
  disabled,
  title,
  tint,
}: {
  done: boolean;
  onPress: () => void;
  disabled?: boolean | undefined;
  title: string;
  tint?: string | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  const isDisabled = disabled === true;

  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="checkbox"
      accessibilityState={{checked: done, disabled: isDisabled}}
      accessibilityLabel={`${done ? 'Mark incomplete' : 'Complete'}: ${title}`}
      hitSlop={{top: 8, bottom: 8, left: 10, right: 10}}
      style={({pressed}) => [
        styles.hit,
        {opacity: isDisabled ? 0.5 : pressed ? 0.72 : 1},
      ]}
    >
      <View
        style={[
          styles.circle,
          done
            ? {backgroundColor: tokens.brandFill, borderColor: tokens.brandFill}
            : {borderColor: tint ?? tokens.borderStrong},
        ]}
      >
        {done && <Icon name="check" color={tokens.textOnBrand} size={13} />}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hit: {
    minHeight: sizes.touch,
    minWidth: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
  circle: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 1.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
