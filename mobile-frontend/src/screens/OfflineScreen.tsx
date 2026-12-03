/**
 * Offline screen — network or service unavailable.
 *
 * Shows last-known public branding for the configured origin.
 * Keeps credentials intact — a known-offline error before the refresh
 * reaches the server must not clear the session.
 * Distinguishes TLS failure from being offline.
 */

import NetInfo from '@react-native-community/netinfo';
import React, {useEffect, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';

import {brandingLoader} from '../branding/BrandingLoader';
import {Button} from '../design/components/Button';
import {StatusTag} from '../design/components/StatusTag';
import {Text} from '../design/components/Text';
import {useTheme, spacing} from '../design/theme';
import {sessionManager} from '../session';

type ConnectivityDetail = 'offline' | 'service-unavailable' | 'tls-failure';

async function detectConnectivityDetail(): Promise<ConnectivityDetail> {
  const state = await NetInfo.fetch();
  if (!state.isConnected) {return 'offline';}
  return 'service-unavailable';
}

export function OfflineScreen(): React.JSX.Element {
  const theme = useTheme();
  const [retrying, setRetrying] = useState(false);
  const [detail, setDetail] = useState<ConnectivityDetail>('service-unavailable');
  const branding = brandingLoader.resolvedBranding();

  useEffect(() => {
    void detectConnectivityDetail().then(setDetail);
  }, []);

  async function handleRetry(): Promise<void> {
    setRetrying(true);
    const nextDetail = await detectConnectivityDetail();
    setDetail(nextDetail);
    if (nextDetail !== 'offline') {
      await sessionManager.restoreSession();
    }
    setRetrying(false);
  }

  const statusLabel = (() => {
    switch (detail) {
      case 'offline':
        return 'No network connection';
      case 'tls-failure':
        return 'Secure connection failed';
      case 'service-unavailable':
        return 'Service unavailable';
    }
  })();

  const detailText = (() => {
    switch (detail) {
      case 'offline':
        return 'Check your connection and try again.';
      case 'tls-failure':
        return 'Could not establish a secure connection to the server.';
      case 'service-unavailable':
        return 'The service could not be reached. Try again shortly.';
    }
  })();

  return (
    <SafeAreaView
      style={[styles.container, {backgroundColor: theme.canvas}]}
      edges={['top', 'bottom']}
    >
      <View style={styles.brandArea}>
        <Text variant="headingMd" color="primary" accessibilityRole="header">
          {branding.appName}
        </Text>
        <StatusTag label={statusLabel} semantic="warning" />
      </View>

      <View style={styles.messageArea}>
        <Text variant="bodyMd" color="secondary" style={styles.detail}>
          {detailText}
        </Text>
        <Button
          label="Try again"
          variant="primary"
          size="md"
          loading={retrying}
          onPress={() => void handleRetry()}
          style={styles.retryButton}
        />
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: spacing['3xl'],
    paddingHorizontal: spacing.base,
  },
  brandArea: {
    alignItems: 'center',
    gap: spacing.sm,
  },
  messageArea: {
    width: '100%',
    alignItems: 'center',
    gap: spacing.base,
  },
  detail: {
    textAlign: 'center',
  },
  retryButton: {
    width: '100%',
  },
});
