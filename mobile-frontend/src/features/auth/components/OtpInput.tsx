/**
 * Segmented OTP input.
 *
 * A single hidden TextInput captures keyboard input (including OS code
 * suggestions and paste). An overlay of styled "boxes" mirrors the value.
 *
 * Security:
 *  - `secureTextEntry` is intentionally NOT set — OTPs must be readable so
 *    users can verify they received the right code.
 *  - `textContentType="oneTimeCode"` enables iOS SMS/email code suggestion.
 *  - `autoComplete="sms-otp"` enables Android SMS code suggestion.
 *
 * Leading zeros are preserved because the value is kept as a string.
 */

import React, {useCallback, useEffect, useRef} from 'react';
import {
  Animated,
  Platform,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import {useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {useReducedMotion} from '../../../design/useReducedMotion';

interface OtpInputProps {
  value: string;
  onChangeValue: (value: string) => void;
  length?: number;
  disabled?: boolean;
  error?: boolean;
  shakeKey?: number | string;
  style?: StyleProp<ViewStyle>;
  autoFocus?: boolean;
  testID?: string;
}

export function OtpInput({
  value,
  onChangeValue,
  length = 6,
  disabled = false,
  error = false,
  shakeKey,
  style,
  autoFocus = false,
  testID,
}: OtpInputProps): React.JSX.Element {
  const tokens = useTheme();
  const reduced = useReducedMotion();
  const inputRef = useRef<TextInput>(null);
  const shakeX = useRef(new Animated.Value(0)).current;
  const prevErrorRef = useRef(false);
  const prevShakeKeyRef = useRef(shakeKey);

  useEffect(() => {
    const triggered = (error && !prevErrorRef.current) || (error && shakeKey !== prevShakeKeyRef.current);
    prevErrorRef.current = error;
    prevShakeKeyRef.current = shakeKey;

    if (!triggered) {
      return;
    }
    if (reduced) {
      shakeX.setValue(0);
      return;
    }
    const useNativeDriver = Platform.OS !== 'web';
    const anim = Animated.sequence([
      Animated.timing(shakeX, {toValue: -7, duration: 45, useNativeDriver}),
      Animated.timing(shakeX, {toValue: 7, duration: 45, useNativeDriver}),
      Animated.timing(shakeX, {toValue: -5, duration: 45, useNativeDriver}),
      Animated.timing(shakeX, {toValue: 5, duration: 45, useNativeDriver}),
      Animated.timing(shakeX, {toValue: 0, duration: 45, useNativeDriver}),
    ]);
    anim.start();
    return () => anim.stop();
  }, [error, shakeKey, reduced, shakeX]);

  const handleChange = useCallback(
    (text: string) => {
      const sanitised = text.replace(/[^0-9]/g, '').slice(0, length);
      onChangeValue(sanitised);
    },
    [length, onChangeValue],
  );

  const focusInput = useCallback(() => {
    inputRef.current?.focus();
  }, []);

  const tokenMap = tokens as Record<string, string | undefined>;
  const boxBackground = tokenMap.surfaceSecondary ?? tokenMap.surface;
  const errorColor = tokenMap.semanticDanger ?? tokenMap.borderDefault;

  return (
    <TouchableOpacity
      onPress={focusInput}
      activeOpacity={1}
      accessible={false}
      style={[styles.container, style]}
    >
      {/* Hidden input captures all keyboard/OS interactions */}
      <TextInput
        ref={inputRef}
        value={value}
        onChangeText={handleChange}
        keyboardType="number-pad"
        textContentType="oneTimeCode"
        autoComplete="sms-otp"
        maxLength={length}
        autoFocus={autoFocus}
        caretHidden
        editable={!disabled}
        style={styles.hiddenInput}
        testID={testID ?? 'otp-input'}
        accessibilityLabel={`${length}-digit verification code`}
        accessibilityHint="Enter each digit; the code will be submitted automatically when complete"
      />

      {/* Visual box display */}
      <Animated.View style={[styles.boxRow, {transform: [{translateX: shakeX}]}]} pointerEvents="none">
        {Array.from({length}).map((_, i) => {
          const char = value[i] ?? '';
          const isFilled = i < value.length;
          const isCurrent = i === value.length;

          return (
            <View
              key={i}
              style={[
                styles.box,
                {
                  borderColor: error
                    ? errorColor
                    : isCurrent
                      ? tokens.borderFocus
                      : isFilled
                        ? tokens.brandPrimary
                        : tokens.borderDefault,
                  backgroundColor: boxBackground,
                },
              ]}
            >
              {char !== '' && (
                <TextInput
                  value={char}
                  editable={false}
                  style={[
                    styles.boxChar,
                    {
                      color: tokens.textPrimary,
                      fontFamily: fontFamilies.monoRegular,
                    },
                  ]}
                  allowFontScaling={false}
                />
              )}
            </View>
          );
        })}
      </Animated.View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  container: {
    position: 'relative',
    alignSelf: 'stretch',
  },
  hiddenInput: {
    position: 'absolute',
    opacity: 0,
    height: 0,
    width: 0,
  },
  boxRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
    width: '100%',
  },
  box: {
    flex: 1,
    minWidth: 36,
    maxWidth: 48,
    height: 54,
    borderRadius: 10,
    borderWidth: 1.5,
    justifyContent: 'center',
    alignItems: 'center',
  },
  boxChar: {
    fontSize: 24,
    includeFontPadding: false,
    textAlignVertical: 'center',
    textAlign: 'center',
  },
});
