/**
 * MFA verification screen.
 *
 * Shown when the backend returns MFA_REQUIRED as the auth outcome.
 * Supports TOTP and recovery codes. Additional factors are rendered as a
 * segmented control. Schema is PROVISIONAL — replace on first generate:api.
 *
 * The coordinator holds challengeId and continuationToken privately;
 * this screen reads only the available factor list from public state.
 */

import React, {useState} from 'react';
import {
  View,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  StyleSheet,
  TouchableOpacity,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {Button} from '../../../design/components/Button';
import {Text} from '../../../design/components/Text';
import {useTheme} from '../../../design/theme';
import {OtpInput} from '../components/OtpInput';
import {useAuthFlow} from '../hooks/useAuthFlow';

type SelectedFactor = 'totp' | 'recovery_code';

const FACTOR_LABELS: Record<string, string> = {
  totp: 'Authenticator App',
  recovery_code: 'Recovery Code',
};

const FACTOR_HINTS: Record<string, string> = {
  totp: 'Enter the 6-digit code from your authenticator app.',
  recovery_code: 'Enter one of your one-time recovery codes.',
};

export function MfaScreen(): React.JSX.Element {
  const tokens = useTheme();
  const insets = useSafeAreaInsets();
  const {state, actions} = useAuthFlow();

  const factors = (state.mfaFactors ?? ['totp']) as SelectedFactor[];
  const [activeFactor, setActiveFactor] = useState<SelectedFactor>(
    factors[0] ?? 'totp',
  );
  const [code, setCode] = useState('');

  const isTotp = activeFactor === 'totp';

  const handleCodeChange = (value: string) => {
    setCode(value);
    if (value.length === 6 && isTotp && !state.submitting) {
      void actions.submitMfa(activeFactor, value);
    }
  };

  const handleSubmit = () => {
    if (code.trim() !== '' && !state.submitting) {
      void actions.submitMfa(activeFactor, code.trim());
      setCode('');
    }
  };

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
    >
      <ScrollView
        contentContainerStyle={[
          styles.container,
          {
            backgroundColor: tokens.canvas,
            paddingTop: insets.top + 24,
            paddingBottom: insets.bottom + 24,
          },
        ]}
        keyboardShouldPersistTaps="handled"
      >
        <Text variant="headingLg" color="primary" style={styles.title}>
          Two-factor verification
        </Text>

        {/* Factor selector */}
        {factors.length > 1 && (
          <View style={[styles.factorSelector, {borderColor: tokens.borderDefault}]}>
            {factors.map(factor => (
              <TouchableOpacity
                key={factor}
                onPress={() => {
                  setActiveFactor(factor);
                  setCode('');
                }}
                style={[
                  styles.factorTab,
                  activeFactor === factor && {
                    backgroundColor: tokens.brandPrimary,
                  },
                ]}
                accessibilityRole="tab"
                accessibilityState={{selected: activeFactor === factor}}
                accessibilityLabel={FACTOR_LABELS[factor] ?? factor}
              >
                <Text
                  variant="caption"
                  color={activeFactor === factor ? 'inverse' : 'secondary'}
                >
                  {FACTOR_LABELS[factor] ?? factor}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
        )}

        <Text variant="bodyMd" color="secondary" style={styles.hint}>
          {FACTOR_HINTS[activeFactor] ?? 'Enter your verification code.'}
        </Text>

        {isTotp ? (
          <OtpInput
            value={code}
            onChangeValue={handleCodeChange}
            length={6}
            disabled={state.submitting}
            autoFocus
            style={styles.otpInput}
          />
        ) : (
          <OtpInput
            value={code}
            onChangeValue={setCode}
            length={8}
            disabled={state.submitting}
            autoFocus
            style={styles.otpInput}
          />
        )}

        {state.error != null && (
          <Text
            variant="caption"
            color="danger"
            style={styles.error}
            accessibilityLiveRegion="polite"
            accessibilityRole="alert"
          >
            {state.error}
          </Text>
        )}

        <Button
          variant="primary"
          size="lg"
          label="Verify"
          onPress={handleSubmit}
          loading={state.submitting}
          disabled={code.length === 0 || state.submitting}
          style={styles.button}
        />
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  container: {flexGrow: 1, paddingHorizontal: 24},
  title: {marginBottom: 24},
  factorSelector: {
    flexDirection: 'row',
    borderRadius: 10,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: 16,
  },
  factorTab: {
    flex: 1,
    paddingVertical: 10,
    alignItems: 'center',
  },
  hint: {marginBottom: 24},
  otpInput: {alignSelf: 'center', marginBottom: 16},
  error: {textAlign: 'center', marginBottom: 8},
  button: {marginTop: 8},
});
