/**
 * Repo unit 15 — authenticator app setup, recovery codes and turning 2FA off.
 *
 * Sensitive: the secret and recovery codes are held in this screen's state
 * only, hidden behind a privacy cover when the app leaves the foreground, and
 * dropped when the screen closes. Begin/confirm need recent authentication
 * (403 REAUTH_REQUIRED → step-up, then the person presses again; nothing is
 * resubmitted on their behalf).
 */

import type {NativeStackScreenProps} from '@react-navigation/native-stack';
import React, {useCallback, useEffect, useReducer, useRef, useState} from 'react';
import {Alert, Linking, ScrollView, StyleSheet, View} from 'react-native';

import type {ApiError} from '../../../api/client';
import {isStepUpRequired} from '../../../api/problem-details';
import {Field, ToggleRow} from '../../../components/forms';
import {Button} from '../../../design/components/Button';
import {ScreenState} from '../../../design/components/ScreenState';
import {Text} from '../../../design/components/Text';
import {radius, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {useScreenPrivacy} from '../../../infrastructure/security/screenPrivacy';
import type {AccountStackParamList} from '../../../navigation/types';
import {stepUpBroker} from '../../auth/stepUp';
import {loadAccountSecurity} from '../api';
import {groupSecret, initialMfa, isTotpCode, mfaReducer} from '../mfaFlow';
import {beginTotp, confirmTotp, disableTotp, regenerateRecoveryCodes, securityError} from '../security';

type Props = NativeStackScreenProps<AccountStackParamList, 'TwoFactor'>;

export function TwoFactorScreen({navigation}: Props): React.JSX.Element {
  const tokens = useTheme();
  const privacy = useScreenPrivacy();
  const [serverEnabled, setServerEnabled] = useState<boolean | null>(null);
  const [flow, dispatch] = useReducer(mfaReducer, false, initialMfa);
  const [code, setCode] = useState('');
  const [useRecovery, setUseRecovery] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const mounted = useRef(true);

  const refresh = useCallback(async () => {
    const r = await loadAccountSecurity();
    if (!mounted.current) {
      return;
    }
    if (r.ok) {
      setServerEnabled(r.data.mfa.enabled);
      dispatch({type: 'leave', serverEnabled: r.data.mfa.enabled});
    } else {
      setError(r.isNetworkError ? 'You are offline.' : r.problem.detail ?? r.problem.title);
    }
  }, []);

  useEffect(() => {
    void refresh();
    return () => {
      mounted.current = false;
    };
  }, [refresh]);

  // Leaving the screen forgets the secret and codes.
  useEffect(() => navigation.addListener('beforeRemove', () => dispatch({type: 'leave', serverEnabled: serverEnabled === true})), [navigation, serverEnabled]);

  const handle = async (work: () => Promise<void>): Promise<void> => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await work();
    } finally {
      if (mounted.current) {
        setBusy(false);
      }
    }
  };

  const failed = async (r: ApiError, action: string): Promise<void> => {
    if (isStepUpRequired(r.problem)) {
      const outcome = await stepUpBroker.request({action, target: 'Your account'});
      if (outcome === 'verified' && mounted.current) {
        setError('Identity confirmed. Press the button again to continue.');
      }
      return;
    }
    setError(r.isNetworkError ? 'You are offline. Nothing was changed.' : securityError(r.problem.code, r.problem.detail ?? undefined));
  };

  if (serverEnabled == null) {
    return error != null ? <ScreenState kind="error" message={error} onRetry={() => void refresh()} /> : <ScreenState kind="loading" />;
  }

  if (privacy.covered && (flow.kind === 'scan' || flow.kind === 'codes')) {
    return (
      <View style={[styles.cover, {backgroundColor: tokens.canvas}]} accessibilityLabel="Hidden while the app is in the background">
        <Text variant="bodyMd" color="secondary">
          Hidden for your security.
        </Text>
      </View>
    );
  }

  const sensitive = flow.kind === 'scan' || flow.kind === 'codes';
  return (
    <ScrollView style={{backgroundColor: tokens.canvas}} contentContainerStyle={styles.body} contentInsetAdjustmentBehavior="automatic">
      {sensitive && privacy.disclosure != null && (
        <Text variant="caption" color="warning" accessibilityRole="alert">
          {privacy.disclosure}
        </Text>
      )}

      {flow.kind === 'off' && (
        <>
          <Text variant="bodyMd">Two-factor authentication is off. Turn it on to ask for a code from an authenticator app each time you sign in.</Text>
          <Button
            label="Set up authenticator app"
            loading={busy}
            onPress={() =>
              void handle(async () => {
                const r = await beginTotp();
                if (!mounted.current) {
                  return;
                }
                if (r.ok) {
                  dispatch({type: 'began', secret: r.data.secret, otpauthUrl: r.data.otpauthUrl});
                } else {
                  await failed(r, 'Set up two-factor authentication');
                }
              })
            }
          />
        </>
      )}

      {flow.kind === 'scan' && (
        <>
          <Text variant="bodyMd">Add this account to your authenticator app, then enter the 6-digit code it shows.</Text>
          <Button label="Open in authenticator app" variant="secondary" onPress={() => void Linking.openURL(flow.otpauthUrl).catch(() => setError('No authenticator app on this device handles setup links. Enter the key by hand.'))} />
          <Text variant="labelSm">Or enter this key by hand</Text>
          <Text selectable style={[styles.secret, {borderColor: tokens.borderDefault, color: tokens.textPrimary}]} accessibilityLabel="Setup key">
            {groupSecret(flow.secret)}
          </Text>
          <Text variant="caption" color="muted">
            A QR code isn’t shown in this build (no QR renderer is approved yet). Use the link or the key.
          </Text>
          <Field label="Code from the app" value={code} onChangeText={t => setCode(t.replace(/\D/g, '').slice(0, 6))} keyboardType="number-pad" textContentType="oneTimeCode" autoComplete="one-time-code" />
          <Button
            label="Turn on"
            loading={busy}
            disabled={!isTotpCode(code)}
            onPress={() =>
              void handle(async () => {
                const r = await confirmTotp(code);
                if (!mounted.current) {
                  return;
                }
                setCode('');
                if (r.ok) {
                  setServerEnabled(true);
                  dispatch({type: 'confirmed', recoveryCodes: r.data.recoveryCodes});
                } else {
                  await failed(r, 'Turn on two-factor authentication');
                }
              })
            }
          />
        </>
      )}

      {flow.kind === 'codes' && (
        <>
          <Text variant="headingSm">Save your recovery codes</Text>
          <Text variant="bodyMd" color="secondary">
            Each code works once if you lose your authenticator. They are shown only now. Store them somewhere safe.
          </Text>
          <View style={[styles.codes, {borderColor: tokens.borderDefault}]}>
            {flow.codes.map(c => (
              <Text key={c} selectable style={[styles.code, {color: tokens.textPrimary}]}>
                {c}
              </Text>
            ))}
          </View>
          <Button label="I’ve saved them" onPress={() => dispatch({type: 'acknowledged'})} />
        </>
      )}

      {flow.kind === 'on' && (
        <>
          <Text variant="bodyMd">Two-factor authentication is on.</Text>
          <Button
            label="Create new recovery codes"
            variant="secondary"
            loading={busy}
            onPress={() =>
              Alert.alert('Create new recovery codes?', 'Your current recovery codes stop working.', [
                {text: 'Cancel', style: 'cancel'},
                {
                  text: 'Create',
                  onPress: () =>
                    void handle(async () => {
                      const r = await regenerateRecoveryCodes();
                      if (!mounted.current) {
                        return;
                      }
                      if (r.ok) {
                        dispatch({type: 'regenerated', recoveryCodes: r.data.recoveryCodes});
                      } else {
                        await failed(r, 'Create recovery codes');
                      }
                    }),
                },
              ])
            }
          />
          <Text variant="labelSm" style={styles.top}>
            Turn off
          </Text>
          <ToggleRow label="Use a recovery code" value={useRecovery} onChange={v => {setUseRecovery(v); setCode('');}} />
          <Field label={useRecovery ? 'Recovery code' : 'Code from the app'} value={code} onChangeText={setCode} autoCapitalize="none" keyboardType={useRecovery ? 'default' : 'number-pad'} />
          <Button
            label="Turn off two-factor authentication"
            variant="destructive"
            loading={busy}
            disabled={code.trim() === '' || (!useRecovery && !isTotpCode(code))}
            onPress={() =>
              void handle(async () => {
                const r = await disableTotp(useRecovery ? {recoveryCode: code.trim()} : {code: code.trim()});
                if (!mounted.current) {
                  return;
                }
                setCode('');
                if (r.ok) {
                  setServerEnabled(false);
                  dispatch({type: 'disabled'});
                } else {
                  await failed(r, 'Turn off two-factor authentication');
                }
              })
            }
          />
        </>
      )}

      {error != null && (
        <Text variant="bodySm" color={error.startsWith('Identity confirmed') ? 'success' : 'danger'} accessibilityRole="alert">
          {error}
        </Text>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  body: {padding: spacing.base, gap: spacing.md, paddingBottom: spacing['3xl']},
  cover: {flex: 1, alignItems: 'center', justifyContent: 'center'},
  secret: {fontFamily: fontFamilies.monoRegular, fontSize: 18, letterSpacing: 1, padding: spacing.sm, borderWidth: 1, borderRadius: radius.md},
  codes: {borderWidth: 1, borderRadius: radius.md, padding: spacing.sm, flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm},
  code: {fontFamily: fontFamilies.monoRegular, fontSize: 16, width: '45%'},
  top: {marginTop: spacing.lg},
});
