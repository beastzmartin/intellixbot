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

import React, {useRef, useCallback} from 'react';
import {
  View,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import {useTheme} from '../../../design/theme';

interface OtpInputProps {
  value: string;
  onChangeValue: (value: string) => void;
  length?: number;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  autoFocus?: boolean;
  testID?: string;
}

export function OtpInput({
  value,
  onChangeValue,
  length = 6,
  disabled = false,
  style,
  autoFocus = false,
  testID,
}: OtpInputProps): React.JSX.Element {
  const tokens = useTheme();
  const inputRef = useRef<TextInput>(null);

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
      <View style={styles.boxRow} pointerEvents="none">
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
                  borderColor: isCurrent
                    ? tokens.borderFocus
                    : isFilled
                    ? tokens.brandPrimary
                    : tokens.borderDefault,
                  backgroundColor: tokens.surface,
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
                      fontFamily: 'JetBrainsMono-Regular',
                    },
                  ]}
                  allowFontScaling={false}
                />
              )}
            </View>
          );
        })}
      </View>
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
    gap: 8,
  },
  box: {
    width: 48,
    height: 56,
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
