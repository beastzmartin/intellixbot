import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {AppState, Platform, Pressable, StyleSheet, View} from 'react-native';

import {ProgressBar} from '../../../components/charts';
import {formatDayKey, formatTime, serverDayKey} from '../../../components/dates';
import {ActionMenuSheet, type ActionMenuItem} from '../../../design/components/ActionMenuSheet';
import {Button} from '../../../design/components/Button';
import {Chip} from '../../../design/components/Chip';
import {MoreOptionsToggle} from '../../../design/components/Disclosure';
import {Icon} from '../../../design/components/Icon';
import {Sheet} from '../../../design/components/Sheet';
import {SkeletonBlock} from '../../../design/components/Skeleton';
import {StatusTag} from '../../../design/components/StatusTag';
import {Text} from '../../../design/components/Text';
import {TextField} from '../../../design/components/TextField';
import {radius, sizes, spacing, useTheme} from '../../../design/theme';
import {fontFamilies} from '../../../design/typography';
import {useDisplayPrefs, useT} from '../../../i18n';
import {
  getQrScannerCapability,
  scanOfficeQrCode,
} from '../../../infrastructure/camera/attendanceCaptureAdapter';
import {triggerHaptic} from '../../../infrastructure/haptics/hapticsAdapter';
import {
  captureSelfieWithGuidance,
  captureVerifiedGpsWithGuidance,
  openAppPermissionSettings,
  refreshCameraPermissionState,
  refreshLocationPermissionState,
  type PermissionGuidance,
  type PermissionState,
  type PermissionStatusValue,
} from '../../../infrastructure/permissions/attendancePermissions';
import type {ConfirmedScope} from '../../workspaces/types';
import {
  attendanceStatusLabel,
  attendanceStatusSemantic,
  issueCaptureChallenge,
  uploadAttendanceSelfie,
  type AttendanceCommandCenterOverview,
  type MyAttendancePolicyAllowances,
  type PunchRequestOptions,
} from '../api';
import {
  computeLiveWorkTimers,
  formatHoursMinutes,
  formatTimerDuration,
  getAnchoredNowMs,
} from '../timer';
import type {TodayAttendance} from '../useTodayAttendance';
import {evaluateVerificationRequirements, type VerificationMethodKey} from '../verification';

const DEFAULT_WORK_MODES = ['ON_SITE', 'HYBRID', 'REMOTE', 'FIELD'] as const;
const BREAK_CATEGORIES = ['LUNCH', 'TEA', 'PERSONAL', 'REST'] as const;
const BREAK_LABEL: Readonly<Record<(typeof BREAK_CATEGORIES)[number], string>> = {
  LUNCH: 'Lunch',
  TEA: 'Tea / coffee',
  PERSONAL: 'Personal',
  REST: 'Rest',
};
const WORK_MODE_LABEL: Readonly<Record<string, string>> = {
  ON_SITE: 'On site',
  HYBRID: 'Hybrid',
  REMOTE: 'Remote',
  FIELD: 'Field duty',
};

export interface AttendancePolicyHints {
  readonly gpsMode?: string | null | undefined;
  readonly qrVerificationMode?: string | null | undefined;
  readonly selfieVerificationMode?: string | null | undefined;
  readonly livenessMode?: string | null | undefined;
  readonly deviceTrustMode?: string | null | undefined;
  readonly networkVerificationMode?: string | null | undefined;
  readonly checkOutVerificationPolicy?: string | null | undefined;
  readonly verificationCombinations?: Record<string, string[][]> | undefined;
  readonly checkOutVerificationCombinations?: Record<string, string[][]> | undefined;
  readonly allowedWorkModes?: ReadonlyArray<string> | undefined;
  readonly allowOfflineCheckIn?: boolean | undefined;
  readonly offlineMaxAgeHours?: number | null | undefined;
}

function normalizeWorkMode(mode: string): 'ON_SITE' | 'HYBRID' | 'REMOTE' | 'FIELD' {
  if (mode === 'HYBRID' || mode === 'REMOTE' || mode === 'FIELD') {
    return mode;
  }
  return 'ON_SITE';
}

/**
 * Today's attendance card with server-anchored multi-session & break timers,
 * AND/OR verification combinations checklist, contextual permission guidance,
 * online/offline break toggles, and interactive Pending Sync Queue sheet.
 */
export function TodayAttendanceCard({
  scope,
  today,
  canAct,
  online,
  compact = false,
  hero = false,
  allowedMethods,
  policyHints,
  policyAllowances,
  selfServiceOverview,
  locationConsentRequired,
  locationConsentStatus,
  deviceTrusted,
  governanceRestrictionReason,
  readOnlyMode,
  maxOfflineBatchSize,
  onRequestConsent,
  onRegularizeExpired,
}: {
  scope?: ConfirmedScope | undefined;
  today: TodayAttendance;
  canAct: boolean;
  online: boolean;
  compact?: boolean;
  hero?: boolean;
  allowedMethods?: ReadonlyArray<string> | undefined;
  policyHints?: AttendancePolicyHints | undefined;
  policyAllowances?: MyAttendancePolicyAllowances | null | undefined;
  selfServiceOverview?: AttendanceCommandCenterOverview['selfService'] | null | undefined;
  locationConsentRequired?: boolean | undefined;
  locationConsentStatus?: string | undefined;
  deviceTrusted?: boolean | undefined;
  governanceRestrictionReason?: string | null | undefined;
  readOnlyMode?: boolean | undefined;
  maxOfflineBatchSize?: number | null | undefined;
  onRequestConsent?: (() => void) | undefined;
  onRegularizeExpired?: ((occurredAtIso: string) => void) | undefined;
}): React.JSX.Element {
  const tokens = useTheme();
  const t = useT();
  const prefs = useDisplayPrefs();

  const resolvedPolicy = useMemo<AttendancePolicyHints>(() => {
    const p = policyAllowances?.effectivePolicy;
    return {
      gpsMode: policyHints?.gpsMode ?? p?.gpsMode ?? 'OPTIONAL',
      qrVerificationMode: policyHints?.qrVerificationMode ?? p?.qrVerificationMode ?? 'OFF',
      selfieVerificationMode: policyHints?.selfieVerificationMode ?? p?.selfieVerificationMode ?? 'OFF',
      livenessMode: policyHints?.livenessMode ?? p?.livenessMode ?? 'OFF',
      deviceTrustMode: policyHints?.deviceTrustMode ?? p?.deviceTrustMode ?? 'OFF',
      networkVerificationMode: policyHints?.networkVerificationMode ?? p?.networkVerificationMode ?? 'OFF',
      checkOutVerificationPolicy:
        policyHints?.checkOutVerificationPolicy ?? p?.checkOutVerificationPolicy ?? 'INHERIT',
      verificationCombinations: policyHints?.verificationCombinations ?? p?.verificationCombinations,
      checkOutVerificationCombinations:
        policyHints?.checkOutVerificationCombinations ?? p?.checkOutVerificationCombinations,
      allowedWorkModes: policyHints?.allowedWorkModes ?? p?.allowedWorkModes,
      allowOfflineCheckIn: policyHints?.allowOfflineCheckIn ?? p?.allowOfflineCheckIn ?? false,
      offlineMaxAgeHours: policyHints?.offlineMaxAgeHours ?? p?.offlineMaxAgeHours ?? 24,
    };
  }, [policyHints, policyAllowances]);

  const effectiveAllowedMethods =
    allowedMethods ?? policyAllowances?.effectivePolicy?.allowedMethods ?? undefined;
  const allowQr = effectiveAllowedMethods == null || effectiveAllowedMethods.includes('QR');
  const allowGps = effectiveAllowedMethods == null || effectiveAllowedMethods.includes('GPS');
  const allowSelfie = effectiveAllowedMethods == null || effectiveAllowedMethods.includes('SELFIE');
  const allowOffline =
    resolvedPolicy.allowOfflineCheckIn !== false &&
    resolvedPolicy.qrVerificationMode !== 'REQUIRED' &&
    resolvedPolicy.qrVerificationMode !== 'REQUIRED_ON_SITE' &&
    resolvedPolicy.selfieVerificationMode !== 'REQUIRED' &&
    resolvedPolicy.selfieVerificationMode !== 'REQUIRED_ALL' &&
    resolvedPolicy.selfieVerificationMode !== 'REQUIRED_ON_SITE';

  const effectiveCanAct = canAct && governanceRestrictionReason == null && !readOnlyMode;

  const workModeOptions = useMemo<ReadonlyArray<string>>(() => {
    const allowed = resolvedPolicy.allowedWorkModes;
    if (allowed != null && allowed.length > 0) {
      const filtered = DEFAULT_WORK_MODES.filter(m => allowed.includes(m));
      if (filtered.length > 0) {
        return filtered;
      }
    }
    return DEFAULT_WORK_MODES;
  }, [resolvedPolicy.allowedWorkModes]);

  const state = today.state;
  const activeRecord = state != null && state.kind !== 'not-checked-in' ? state.record : null;

  const [workMode, setWorkMode] = useState<'ON_SITE' | 'HYBRID' | 'REMOTE' | 'FIELD'>('ON_SITE');
  const [breakCategory, setBreakCategory] = useState<(typeof BREAK_CATEGORIES)[number]>('LUNCH');
  const [qrToken, setQrToken] = useState('');
  const [showQrInput, setShowQrInput] = useState(false);
  const [gpsReading, setGpsReading] = useState<{
    latitude: number;
    longitude: number;
    accuracyMeters: number;
    isMocked?: boolean | undefined;
    capturedAt: string;
  } | null>(null);
  const [gpsPermState, setGpsPermState] = useState<PermissionState>('prompt');
  const [selfiePermState, setSelfiePermState] = useState<PermissionState>('prompt');
  const [qrPermState, setQrPermState] = useState<PermissionStatusValue | 'MISSING_PROPOSED_SDK'>('prompt');
  const [permissionBanner, setPermissionBanner] = useState<PermissionGuidance | null>(null);
  const [gpsBusy, setGpsBusy] = useState(false);
  const [qrBusy, setQrBusy] = useState(false);
  const qrBusyRef = useRef(false);
  const [selfieAssetId, setSelfieAssetId] = useState<string | null>(null);
  const [captureChallengeId, setCaptureChallengeId] = useState<string | null>(null);
  const [selfieStatus, setSelfieStatus] = useState<string | null>(null);
  const [selfieBusy, setSelfieBusy] = useState(false);
  const [showFallback, setShowFallback] = useState(false);
  const [fallbackReason, setFallbackReason] = useState('');
  const [fallbackConfirmed, setFallbackConfirmed] = useState(false);
  const [syncSheetOpen, setSyncSheetOpen] = useState(false);
  const [breakSheetOpen, setBreakSheetOpen] = useState(false);
  const [moreOptionsOpen, setMoreOptionsOpen] = useState(false);
  const [tickNowMs, setTickNowMs] = useState(() => Date.now());

  const anchoredNowMs = getAnchoredNowMs(today.clockAnchor, tickNowMs);
  const timers = useMemo(
    () =>
      computeLiveWorkTimers({
        record: activeRecord,
        nowMs: anchoredNowMs,
        shiftExpectedMinutes:
          selfServiceOverview?.schedule?.shift.expectedMinutes ??
          policyAllowances?.shift?.expectedMinutes ??
          480,
        optimisticBreakStartedAt: today.optimisticBreakStartedAt,
        forceBreakEnded: today.forceBreakEnded,
      }),
    [
      activeRecord,
      anchoredNowMs,
      selfServiceOverview?.schedule?.shift.expectedMinutes,
      policyAllowances?.shift?.expectedMinutes,
      today.optimisticBreakStartedAt,
      today.forceBreakEnded,
    ],
  );

  const timerActive = timers.liveState === 'WORKING' || timers.liveState === 'ON_BREAK';
  useEffect(() => {
    if (!timerActive) {
      return undefined;
    }
    const id = setInterval(() => setTickNowMs(Date.now()), 1_000);
    return () => clearInterval(id);
  }, [timerActive]);

  const syncNativeCapabilitiesAndPermissions = useCallback(async () => {
    const [nextGps, nextSelfie, qrCap] = await Promise.all([
      refreshLocationPermissionState(gpsPermState),
      refreshCameraPermissionState(selfiePermState),
      getQrScannerCapability(),
    ]);
    setGpsPermState(nextGps);
    setSelfiePermState(nextSelfie);
    if (qrCap.state === 'permission-denied-permanent') {
      setQrPermState('PERMISSION_DENIED_PERMANENT');
    } else if (qrCap.state === 'permission-denied') {
      setQrPermState('PERMISSION_DENIED');
    } else if (qrCap.state === 'missing-proposed-sdk') {
      setQrPermState('MISSING_PROPOSED_SDK');
    } else if (qrCap.state === 'unsupported-device' || qrCap.state === 'unlinked-build') {
      setQrPermState('UNSUPPORTED_DEVICE');
    } else {
      setQrPermState('granted');
    }
    setPermissionBanner(prev => {
      if (prev == null) return null;
      if (prev.kind === 'location' && nextGps === 'granted') return null;
      if (prev.kind === 'camera' && (qrCap.state === 'available' || nextSelfie === 'granted')) return null;
      return prev;
    });
  }, [gpsPermState, selfiePermState]);

  useEffect(() => {
    let active = true;
    void (async () => {
      if (active) {
        await syncNativeCapabilitiesAndPermissions();
      }
    })();
    const sub = AppState.addEventListener('change', next => {
      if (next === 'active' && active) {
        void syncNativeCapabilitiesAndPermissions();
      }
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, [syncNativeCapabilitiesAndPermissions]);

  const currentAction: 'CHECK_IN' | 'CHECK_OUT' =
    state?.kind === 'checked-in' ? 'CHECK_OUT' : 'CHECK_IN';

  const verificationEval = useMemo(
    () =>
      evaluateVerificationRequirements({
        workMode,
        action: currentAction,
        online,
        allowedMethods: effectiveAllowedMethods,
        gpsMode: resolvedPolicy.gpsMode,
        qrVerificationMode: resolvedPolicy.qrVerificationMode,
        selfieVerificationMode: resolvedPolicy.selfieVerificationMode,
        checkOutVerificationPolicy: resolvedPolicy.checkOutVerificationPolicy,
        deviceTrustMode: resolvedPolicy.deviceTrustMode,
        networkVerificationMode: resolvedPolicy.networkVerificationMode,
        verificationCombinations: resolvedPolicy.verificationCombinations,
        checkOutVerificationCombinations: resolvedPolicy.checkOutVerificationCombinations,
        allowOfflineCheckIn: allowOffline,
        locationConsentRequired: locationConsentRequired ?? false,
        locationConsentGranted: locationConsentStatus === 'GRANTED',
        gpsStatus: gpsPermState,
        gpsCaptured: gpsReading != null,
        gpsAccuracyMeters: gpsReading?.accuracyMeters ?? null,
        gpsMocked: gpsReading?.isMocked ?? false,
        selfieStatus: selfiePermState,
        selfieUploaded: selfieAssetId != null || (fallbackConfirmed && fallbackReason.trim().length >= 5),
        qrStatus: qrPermState,
        qrScanned: qrToken.trim().length > 0,
        deviceTrusted:
          resolvedPolicy.deviceTrustMode == null || resolvedPolicy.deviceTrustMode === 'OFF'
            ? true
            : deviceTrusted === true,
        networkAllowed: true,
      }),
    [
      workMode,
      currentAction,
      online,
      effectiveAllowedMethods,
      resolvedPolicy,
      allowOffline,
      locationConsentRequired,
      locationConsentStatus,
      gpsPermState,
      gpsReading,
      selfiePermState,
      selfieAssetId,
      fallbackConfirmed,
      fallbackReason,
      qrToken,
      qrPermState,
      deviceTrusted,
    ],
  );

  const handleCaptureGps = async (): Promise<{
    latitude: number;
    longitude: number;
    accuracyMeters: number;
    isMocked?: boolean | undefined;
    capturedAt: string;
  } | null> => {
    setGpsBusy(true);
    setPermissionBanner(null);
    try {
      const assessment = await captureVerifiedGpsWithGuidance(10_000, 120);
      setGpsPermState(assessment.permissionState);
      if (assessment.guidance != null) {
        setPermissionBanner(assessment.guidance);
      }
      if (assessment.capture.kind === 'reading') {
        const cap = {
          latitude: assessment.capture.latitude,
          longitude: assessment.capture.longitude,
          accuracyMeters: assessment.capture.accuracyMeters,
          isMocked: assessment.capture.isMocked,
          capturedAt: assessment.capture.capturedAt,
        };
        setGpsReading(cap);
        return cap;
      }
      return null;
    } finally {
      setGpsBusy(false);
    }
  };

  const handleCaptureSelfie = async (): Promise<boolean> => {
    if (scope == null) {
      return false;
    }
    setSelfieBusy(true);
    setPermissionBanner(null);
    setSelfieStatus('Requesting verification challenge…');
    try {
      const chPurpose =
        resolvedPolicy.livenessMode && resolvedPolicy.livenessMode !== 'OFF' ? 'LIVENESS' : 'SELFIE';
      const chRes = await issueCaptureChallenge(scope, {purpose: chPurpose});
      const challenge = chRes.result.ok ? chRes.result.data : null;
      if (challenge != null) {
        setCaptureChallengeId(challenge.challengeId);
      }
      setSelfieStatus('Capturing live selfie…');
      const {result: cap, guidance} = await captureSelfieWithGuidance();
      if (guidance != null) {
        setSelfiePermState(guidance.state);
        setPermissionBanner(guidance);
      }
      if (cap.kind !== 'captured') {
        setSelfieStatus(cap.reason);
        setShowFallback(true);
        return false;
      }
      setSelfiePermState('granted');
      setSelfieStatus('Uploading selfie evidence…');
      const uploaded = await uploadAttendanceSelfie(scope, cap.file, {
        challengeId: challenge?.challengeId,
        challengeNonce: challenge?.nonce,
        captureSource: cap.captureSource,
      });
      if (!uploaded.result.ok) {
        setSelfieStatus(uploaded.result.problem.detail ?? 'Selfie upload failed.');
        return false;
      }
      setSelfieAssetId(uploaded.result.data.assetId);
      setSelfieStatus('Selfie verified and ready.');
      return true;
    } finally {
      setSelfieBusy(false);
    }
  };

  const handleScanQr = async (): Promise<void> => {
    if (qrBusyRef.current) {
      return;
    }
    qrBusyRef.current = true;
    setQrBusy(true);
    setShowQrInput(true);
    try {
      const scanned = await scanOfficeQrCode();
      if (scanned.kind === 'scanned') {
        setQrPermState('granted');
        setPermissionBanner(null);
        setQrToken(scanned.token);
        return;
      }
      if (scanned.kind === 'cancelled') {
        return;
      }
      if (scanned.kind === 'denied') {
        setQrPermState(
          scanned.failureKind === 'permission-denied-permanent'
            ? 'PERMISSION_DENIED_PERMANENT'
            : 'PERMISSION_DENIED',
        );
        setPermissionBanner({
          kind: 'camera',
          state: 'denied',
          title: 'Camera permission needed for QR scan',
          message: scanned.reason,
          canOpenSettings: Platform.OS !== 'web',
          fallbackHint: 'Enter the signed kiosk QR token below if your workplace permits manual kiosk codes.',
        });
        return;
      }
      setQrPermState(
        scanned.failureKind === 'missing-proposed-sdk'
          ? 'MISSING_PROPOSED_SDK'
          : 'UNSUPPORTED_DEVICE',
      );
      setPermissionBanner({
        kind: 'camera',
        state: 'unavailable',
        title: 'QR scanner unavailable',
        message: scanned.reason,
        canOpenSettings: false,
        fallbackHint: 'Enter the signed kiosk QR token below if your workplace permits manual kiosk codes.',
      });
    } catch {
      setPermissionBanner({
        kind: 'camera',
        state: 'unavailable',
        title: 'QR scanner error',
        message: 'Could not complete QR scan. Please try again.',
        canOpenSettings: false,
      });
    } finally {
      qrBusyRef.current = false;
      setQrBusy(false);
    }
  };

  const handleChecklistFix = (method: VerificationMethodKey, fixAction: VerificationRequirementItemFix): void => {
    if (fixAction === 'CONSENT_PROMPT' && onRequestConsent != null) {
      onRequestConsent();
      return;
    }
    if (fixAction === 'OPEN_SETTINGS') {
      void openAppPermissionSettings();
      return;
    }
    if (method === 'GPS') {
      void handleCaptureGps();
      return;
    }
    if (method === 'SELFIE') {
      void handleCaptureSelfie();
      return;
    }
    if (method === 'QR') {
      void handleScanQr();
    }
  };

  const performPunch = async (kind: 'in' | 'out'): Promise<void> => {
    let reading = gpsReading;
    if (allowGps && reading == null && !compact && resolvedPolicy.gpsMode !== 'OFF') {
      reading = await handleCaptureGps();
    }
    const useFallback = fallbackConfirmed && fallbackReason.trim().length >= 5;
    if (useFallback && scope != null && captureChallengeId == null) {
      const ch = await issueCaptureChallenge(scope, {
        purpose: 'SELFIE',
        accessibilityFallback: true,
        accessibilityReason: fallbackReason.trim(),
      });
      if (ch.result.ok) {
        setCaptureChallengeId(ch.result.data.challengeId);
      }
    }

    const primaryMethod = qrToken.trim() ? 'QR' : reading != null ? 'GPS' : 'MOBILE';
    const opts: PunchRequestOptions & {readonly allowOffline?: boolean | undefined} = {
      workMode,
      method: primaryMethod,
      allowOffline,
      ...(qrToken.trim() ? {qrToken: qrToken.trim()} : {}),
      ...(reading != null
        ? {
            latitude: reading.latitude,
            longitude: reading.longitude,
            accuracyMeters: reading.accuracyMeters,
            isMocked: reading.isMocked,
            clientRecordedAt: reading.capturedAt,
          }
        : {}),
      ...(selfieAssetId != null ? {selfieAssetId} : {}),
      ...(captureChallengeId != null ? {captureChallengeId} : {}),
      ...(useFallback
        ? {accessibilityFallback: true, accessibilityReason: fallbackReason.trim()}
        : {}),
    };

    await today.act(kind, opts);
    triggerHaptic('success');
    setQrToken('');
    setSelfieAssetId(null);
    setCaptureChallengeId(null);
    setSelfieStatus(null);
    setFallbackConfirmed(false);
    setFallbackReason('');
    setShowFallback(false);
  };

  const totalPendingAttention =
    today.queuedOfflineCount +
    today.authRequiredOfflineCount +
    today.conflictCount +
    today.rejectedOfflineCount +
    today.expiredOfflineCount;

  const renderSyncPill = (): React.JSX.Element | null => {
    if (totalPendingAttention === 0 && today.syncedReceipts.length === 0) {
      return null;
    }
    const hasProblem =
      today.authRequiredOfflineCount > 0 ||
      today.conflictCount > 0 ||
      today.rejectedOfflineCount > 0 ||
      today.expiredOfflineCount > 0;
    return (
      <Pressable
        onPress={() => setSyncSheetOpen(true)}
        accessibilityRole="button"
        accessibilityLabel="Inspect offline attendance sync queue"
        style={({pressed}) => [
          styles.syncBanner,
          {
            backgroundColor: pressed
              ? tokens.surfacePressed
              : hasProblem
                ? tokens.semanticDangerSurface
                : tokens.semanticInfoSurface,
          },
        ]}
      >
        <View style={styles.rowGap}>
          <Icon
            name={hasProblem ? 'alert' : 'clock'}
            size={16}
            color={hasProblem ? tokens.semanticDanger : tokens.semanticInfo}
          />
          <View style={styles.flex1}>
            <Text variant="labelSm" color={hasProblem ? 'danger' : 'primary'}>
              {totalPendingAttention > 0
                ? `${totalPendingAttention} item(s) in attendance sync queue`
                : `${today.syncedReceipts.length} recent offline punch(es) synced`}
            </Text>
            {today.offlineFailureMessage != null && (
              <Text variant="caption" color="danger" numberOfLines={2}>
                {today.offlineFailureMessage}
              </Text>
            )}
          </View>
          <Icon name="chevron-right" size={14} color={tokens.textMuted} />
        </View>
      </Pressable>
    );
  };

  const renderSyncSheet = (): React.JSX.Element | null => {
    if (!syncSheetOpen) {
      return null;
    }
    return (
      <Sheet title={t('attendance.pendingSync')} onClose={() => setSyncSheetOpen(false)}>
        <View style={styles.sheetBody}>
          {today.queuedOfflineCount > 0 && online && (
            <Button
              label="Sync all queued punches now"
              size="sm"
              onPress={() => void today.syncNow()}
            />
          )}

          {today.offlinePunches.map(item => {
            const stateTone =
              item.status === 'conflict' || item.status === 'failed' || item.status === 'expired'
                ? 'danger'
                : item.status === 'auth_required'
                  ? 'warning'
                  : 'info';
            const stateText =
              item.status === 'queued'
                ? t('sync.queued')
                : item.status === 'syncing'
                  ? t('sync.syncing')
                  : item.status === 'auth_required'
                    ? t('sync.authRequired')
                    : item.status === 'conflict'
                      ? t('sync.conflict')
                      : item.status === 'expired'
                        ? t('sync.expired')
                        : t('sync.rejected');
            return (
              <View
                key={item.localMutationId}
                style={[styles.queueCard, {backgroundColor: tokens.surfaceSecondary}]}
              >
                <View style={styles.spaceBetween}>
                  <Text variant="labelSm">
                    {item.payload.eventType.replace(/_/g, ' ')}
                  </Text>
                  <StatusTag label={stateText} semantic={stateTone} />
                </View>
                <Text variant="numericTabular" color="secondary">
                  Recorded{' '}
                  {formatTime(item.payload.occurredAt, {
                    timeZone: prefs.workspaceTimezone,
                    hour12: prefs.timeFormat !== '24H',
                  })}{' '}
                  ({WORK_MODE_LABEL[item.payload.workMode ?? 'ON_SITE'] ?? item.payload.workMode ?? 'On site'})
                </Text>
                {item.lastError != null && (
                  <Text variant="caption" color="danger">
                    {item.lastError}
                  </Text>
                )}
                <View style={styles.rowWrap}>
                  {item.status !== 'expired' && item.status !== 'auth_required' && (
                    <Button
                      label={online ? 'Retry sync' : 'Offline · Waiting to sync'}
                      size="sm"
                      variant="secondary"
                      disabled={!online}
                      onPress={() => void today.retryOfflinePunch(item.localMutationId)}
                    />
                  )}
                  {item.status === 'auth_required' && (
                    <Text variant="caption" color="secondary">
                      Sign in again to resume syncing this saved punch.
                    </Text>
                  )}
                  {item.status === 'expired' && onRegularizeExpired != null && (
                    <Button
                      label="Regularize"
                      size="sm"
                      variant="secondary"
                      onPress={() => {
                        setSyncSheetOpen(false);
                        onRegularizeExpired(item.payload.occurredAt);
                      }}
                    />
                  )}
                  <Button
                    label="Discard"
                    size="sm"
                    variant="ghost"
                    onPress={() => void today.discardOfflinePunch(item.localMutationId)}
                  />
                </View>
              </View>
            );
          })}

          {today.syncedReceipts.length > 0 && (
            <View style={styles.receiptSection}>
              <Text variant="labelSm" color="secondary">
                Recent server sync receipts
              </Text>
              {today.syncedReceipts.slice(0, 6).map(r => {
                const reviewPending =
                  r.verificationStatus === 'PENDING' || r.verificationStatus === 'REVIEW_REQUIRED';
                return (
                <View
                  key={r.idempotencyKey}
                  style={[styles.queueCard, {backgroundColor: tokens.surfaceSecondary}]}
                >
                  <View style={styles.spaceBetween}>
                    <Text variant="labelSm">{r.eventType.replace(/_/g, ' ')}</Text>
                    <StatusTag
                      label={reviewPending ? t('attendance.pendingVerification') : t('sync.synced')}
                      semantic={reviewPending ? 'warning' : 'success'}
                    />
                  </View>
                  <Text variant="numericTabular" color="muted">
                    Punch {formatTime(r.occurredAt, {timeZone: prefs.workspaceTimezone, hour12: prefs.timeFormat !== '24H'})} ·
                    Synced {formatTime(r.syncedAt, {timeZone: prefs.workspaceTimezone, hour12: prefs.timeFormat !== '24H'})}
                  </Text>
                </View>
                );
              })}
            </View>
          )}
        </View>
      </Sheet>
    );
  };

  if (today.status === 'loading') {
    return (
      <View style={styles.wrap} accessibilityRole="progressbar" accessibilityLabel="Loading today's attendance">
        <View style={styles.head}>
          <SkeletonBlock width={96} height={24} round />
          <SkeletonBlock width={104} height={26} />
        </View>
        <SkeletonBlock width="58%" height={12} />
        {canAct && <SkeletonBlock width="100%" height={sizes.control.md} />}
      </View>
    );
  }

  if (today.status !== 'ready' || state == null) {
    if (today.status === 'offline' && canAct) {
      const offlineOutAllowed =
        allowOffline &&
        (resolvedPolicy.checkOutVerificationPolicy === 'NONE' || verificationEval.canInitiatePunch);
      return (
        <View style={styles.wrap}>
          <StatusTag label={t('sync.offline')} semantic="warning" />
          <Text variant="bodySm" color="secondary">
            {allowOffline
              ? 'You are offline and no saved snapshot is available yet. Punches queue safely for server verification once online.'
              : 'You are offline and workspace policy requires live connectivity or verification for check-in.'}
          </Text>
          {!compact && (
            <View style={styles.rowWrap}>
              {workModeOptions.map(m => (
                <Chip
                  key={m}
                  label={m.replace('_', ' ')}
                  selected={workMode === m}
                  onPress={() => setWorkMode(normalizeWorkMode(m))}
                />
              ))}
            </View>
          )}
          {allowOffline && allowGps && !compact && (
            <View style={styles.rowWrap}>
              <Button
                label={gpsReading ? 'Refresh GPS' : 'Capture GPS'}
                icon="pin"
                size="sm"
                variant="secondary"
                loading={gpsBusy}
                disabled={gpsBusy}
                onPress={() => void handleCaptureGps()}
              />
            </View>
          )}
          {verificationEval.blockingReasons.length > 0 && allowOffline && !compact && (
            <Text variant="caption" color="danger">
              {verificationEval.blockingReasons[0]}
            </Text>
          )}
          <View style={styles.rowWrap}>
            <Button
              label={t('attendance.queueCheckIn')}
              loading={today.busy === 'in'}
              disabled={
                today.busy != null ||
                gpsBusy ||
                !allowOffline ||
                !effectiveCanAct ||
                !verificationEval.canInitiatePunch
              }
              onPress={() => void performPunch('in')}
            />
            <Button
              label={t('attendance.queueCheckOut')}
              variant="secondary"
              loading={today.busy === 'out'}
              disabled={today.busy != null || gpsBusy || !effectiveCanAct || !offlineOutAllowed}
              onPress={() => void performPunch('out')}
            />
          </View>
          {today.notice != null && (
            <Text
              variant="bodySm"
              color={
                today.notice.kind === 'error'
                  ? 'danger'
                  : today.notice.kind === 'success'
                    ? 'success'
                    : 'secondary'
              }
              accessibilityLiveRegion="polite"
            >
              {today.notice.text}
            </Text>
          )}
          {renderSyncPill()}
          {renderSyncSheet()}
        </View>
      );
    }

    return (
      <View style={styles.wrap}>
        <Text variant="bodySm" color="muted" accessibilityLiveRegion="polite">
          {today.status === 'offline'
            ? 'Offline, and today’s attendance was not saved on this device.'
            : today.status === 'denied'
              ? 'You don’t have permission to view attendance.'
              : today.error ?? 'Attendance couldn’t be loaded.'}
        </Text>
        {today.status === 'error' && (
          <View style={styles.rowWrap}>
            <Button label="Try again" variant="ghost" size="sm" onPress={today.refresh} />
          </View>
        )}
      </View>
    );
  }

  const record = state.kind === 'not-checked-in' ? null : state.record;
  // A second check-in would hide the missing check-out, and the server refuses it anyway
  const missingPunch = record?.liveState === 'MISSING_PUNCH';
  const checkInAt = record?.checkInAt ?? null;
  const checkOutAt = record?.checkOutAt ?? null;
  const hasQueuedCheckIn = today.offlinePunches.some(
    p => (p.status === 'queued' || p.status === 'syncing') && p.payload.eventType === 'CHECK_IN',
  );
  const canBreakNow =
    canAct &&
    (state.kind === 'checked-in' ||
      (hasQueuedCheckIn && !today.offlinePunches.some(p => p.payload.eventType === 'CHECK_OUT')));

  const primaryLabel =
    today.onBreak
      ? 'Checked in · On break'
      : state.kind === 'checked-in'
        ? t('attendance.checkedIn')
        : state.kind === 'checked-out'
          ? t('attendance.checkedOut')
          : state.kind === 'recorded'
            ? attendanceStatusLabel(missingPunch ? 'MISSING_PUNCH' : state.record.status)
            : t('attendance.notCheckedIn');

  const primarySemantic =
    today.onBreak
      ? 'warning'
      : state.kind === 'checked-in'
        ? 'success'
        : state.kind === 'checked-out'
          ? 'neutral'
          : state.kind === 'recorded'
            ? attendanceStatusSemantic(missingPunch ? 'MISSING_PUNCH' : state.record.status)
            : 'info';

  const shiftLabel = selfServiceOverview?.schedule
    ? `${selfServiceOverview.schedule.shift.name} · ${formatTime(selfServiceOverview.schedule.shift.startTime, {
        timeZone: prefs.workspaceTimezone,
        hour12: prefs.timeFormat !== '24H',
      })} – ${formatTime(selfServiceOverview.schedule.shift.endTime, {
        timeZone: prefs.workspaceTimezone,
        hour12: prefs.timeFormat !== '24H',
      })}`
    : policyAllowances?.shift?.name != null
      ? `${policyAllowances.shift.name}${
          policyAllowances.shift.startTime ? ` · ${policyAllowances.shift.startTime}–${policyAllowances.shift.endTime ?? ''}` : ''
        }`
      : null;

  const isMultiSession = timers.sessionCount > 1;
  const rawOvertimeMins = Math.floor(timers.rawOvertimeMs / 60_000);
  const inTime =
    checkInAt != null
      ? formatTime(checkInAt, {timeZone: prefs.workspaceTimezone, hour12: prefs.timeFormat !== '24H'})
      : null;
  const outTime =
    checkOutAt != null
      ? formatTime(checkOutAt, {timeZone: prefs.workspaceTimezone, hour12: prefs.timeFormat !== '24H'})
      : null;

  const workedClockText =
    timers.workedMs > 0 || timers.liveState === 'WORKING' || timers.liveState === 'ON_BREAK'
      ? formatTimerDuration(timers.workedMs)
      : '00:00:00';
  const shiftProgressRatio =
    timers.targetMinutes > 0
      ? Math.min(1, Math.max(0, timers.workedMinutes / timers.targetMinutes))
      : 0;
  const heroPrimaryButton =
    effectiveCanAct &&
    !missingPunch &&
    (state.kind === 'not-checked-in' ||
      state.kind === 'recorded' ||
      state.kind === 'checked-out' ||
      record?.canCheckIn) ? (
      <Button
        label={
          state.kind === 'checked-out'
            ? t('attendance.checkInNewSession')
            : online
              ? t('attendance.checkIn')
              : t('attendance.queueCheckIn')
        }
        size="lg"
        loading={today.busy === 'in'}
        disabled={today.busy != null || gpsBusy || selfieBusy || qrBusy || !verificationEval.canInitiatePunch}
        onPress={() => void performPunch('in')}
      />
    ) : null;
  const heroCheckOutButton =
    effectiveCanAct && (state.kind === 'checked-in' || record?.canCheckOut) ? (
      <Button
        label={online ? t('attendance.checkOut') : t('attendance.queueCheckOut')}
        variant="secondary"
        size="lg"
        loading={today.busy === 'out'}
        disabled={
          today.busy != null ||
          gpsBusy ||
          selfieBusy ||
          qrBusy ||
          (resolvedPolicy.checkOutVerificationPolicy !== 'NONE' && !verificationEval.canInitiatePunch)
        }
        onPress={() => void performPunch('out')}
      />
    ) : null;

  const verificationStepNumber =
    gpsBusy || selfieBusy
      ? 2
      : record?.verificationStatus === 'VERIFIED' ||
          (verificationEval.items.length > 0 && verificationEval.canInitiatePunch)
        ? 3
        : 1;
  const verificationStepLabel =
    gpsBusy || selfieBusy
      ? 'Step 2 of 3 · Verifying capture'
      : record?.verificationStatus === 'VERIFIED'
        ? 'Step 3 of 3 · Verification confirmed'
        : verificationEval.blockingReasons.length > 0
          ? 'Step 2 of 3 · Verification input required'
          : 'Step 3 of 3 · Ready to punch';

  return (
    <View style={styles.wrap}>
      {hero ? (
        <View style={[styles.heroCard, {backgroundColor: tokens.surfaceInverse}]}>
          <View style={styles.head}>
            <View style={styles.rowGap}>
              <StatusTag label={primaryLabel} semantic={primarySemantic} />
              {today.pendingPunchAction != null && (
                <StatusTag label={`Queued: ${today.pendingPunchAction.replace(/_/g, ' ')}`} semantic="info" />
              )}
              {record?.verificationPending && (
                <StatusTag label={t('attendance.pendingVerification')} semantic="warning" />
              )}
              {record?.verificationFlagged && <StatusTag label="Flagged" semantic="danger" />}
            </View>
            <View style={[styles.modePill, {backgroundColor: tokens.surfaceInverseRaised}]}>
              <Text variant="labelSm" style={{color: tokens.textInverseSecondary}}>
                {WORK_MODE_LABEL[record?.workMode ?? workMode] ?? (record?.workMode ?? workMode).replace('_', ' ')}
              </Text>
            </View>
          </View>

          <View style={styles.heroTimerBlock}>
            <Text variant="labelSm" style={{color: tokens.textInverseSecondary}}>
              {timers.liveState === 'ON_BREAK'
                ? `${t('attendance.breakTimer')} · ${formatTimerDuration(timers.currentBreakElapsedMs)}`
                : isMultiSession
                  ? `Session #${timers.sessionCount} · ${formatTimerDuration(timers.currentSessionElapsedMs)}`
                  : 'Worked duration today'}
            </Text>
            <Text
              variant="monoMetric"
              style={[
                styles.heroTimerText,
                {
                  color:
                    timers.liveState === 'ON_BREAK' ? tokens.warningOnInverse : tokens.textInverse,
                },
              ]}
              accessibilityLabel={`Worked ${formatTimerDuration(timers.workedMs)}`}
            >
              {workedClockText}
            </Text>
          </View>

          {(timers.liveState === 'WORKING' || timers.liveState === 'ON_BREAK' || timers.workedMinutes > 0) && (
            <View style={styles.heroProgressWrap}>
              <View style={styles.spaceBetween}>
                <Text variant="caption" style={{color: tokens.textInverseSecondary}}>
                  Shift target {formatHoursMinutes(timers.targetMinutes)}
                </Text>
                <Text variant="monoSm" style={{color: tokens.brandOnInverse}}>
                  {timers.remainingMs > 0
                    ? `${formatHoursMinutes(Math.ceil(timers.remainingMs / 60_000))} left`
                    : 'Target met'}
                </Text>
              </View>
              <View style={[styles.heroTrack, {backgroundColor: tokens.surfaceInverseRaised}]}>
                <View
                  style={[
                    styles.heroFill,
                    {
                      width: `${Math.round(shiftProgressRatio * 100)}%`,
                      backgroundColor:
                        timers.liveState === 'ON_BREAK' ? tokens.warningOnInverse : tokens.brandOnInverse,
                    },
                  ]}
                />
              </View>
            </View>
          )}

          <View style={[styles.heroMetaRow, {borderTopColor: tokens.surfaceInverseRaised}]}>
            {shiftLabel != null && (
              <Text variant="caption" style={{color: tokens.textInverseSecondary}} numberOfLines={1}>
                Shift: {shiftLabel}
              </Text>
            )}
            <View style={styles.rowWrap}>
              {record != null && record.status !== 'NOT_CHECKED_IN' && (
                <Text variant="monoSm" style={{color: tokens.textInverseSecondary}}>
                  {formatDayKey(serverDayKey(record.date))}
                  {inTime != null ? ` · In ${inTime}` : ''}
                  {outTime != null ? ` · Out ${outTime}` : ''}
                </Text>
              )}
              {timers.breakMinutes > 0 && (
                <Text variant="monoSm" style={{color: tokens.textInverseSecondary}}>
                  Break {formatHoursMinutes(timers.breakMinutes)}
                </Text>
              )}
              {rawOvertimeMins > 0 && (
                <Text variant="monoSm" style={{color: tokens.brandOnInverse}}>
                  {t('attendance.overtimeApproved')}: {formatHoursMinutes(timers.approvedOvertimeMinutes)}
                </Text>
              )}
            </View>
            {record?.verificationStatus != null && record.verificationStatus !== 'NONE' && (
              <Text variant="caption" style={{color: tokens.textInverseSecondary}}>
                Verification: {record.verificationStatus.replace(/_/g, ' ')}
                {record.riskLevel != null && record.riskLevel !== 'LOW' ? ` (${record.riskLevel} risk)` : ''}
              </Text>
            )}
          </View>
        </View>
      ) : (
        <>
          <View style={styles.head}>
            <View style={styles.rowGap}>
              <StatusTag label={primaryLabel} semantic={primarySemantic} />
              {today.pendingPunchAction != null && (
                <StatusTag label={`Queued: ${today.pendingPunchAction.replace(/_/g, ' ')}`} semantic="info" />
              )}
              {record?.verificationPending && (
                <StatusTag label={t('attendance.pendingVerification')} semantic="warning" />
              )}
              {record?.verificationFlagged && <StatusTag label="Flagged" semantic="danger" />}
            </View>

            <Text
              variant="monoMetric"
              style={[
                styles.compactTimerText,
                {color: timers.liveState === 'ON_BREAK' ? tokens.semanticWarning : tokens.textPrimary},
              ]}
              accessibilityLabel={`Worked ${formatTimerDuration(timers.workedMs)}`}
            >
              {workedClockText}
            </Text>
          </View>

          {shiftLabel != null && (
            <Text variant="bodySm" color="secondary">
              Shift: {shiftLabel}
            </Text>
          )}

          {(timers.liveState === 'WORKING' || timers.liveState === 'ON_BREAK') && (
            <View style={styles.timerPanel}>
              <ProgressBar
                label={
                  timers.liveState === 'ON_BREAK'
                    ? `${t('attendance.breakTimer')}: ${formatTimerDuration(timers.currentBreakElapsedMs)}`
                    : isMultiSession
                      ? `Session #${timers.sessionCount}: ${formatTimerDuration(timers.currentSessionElapsedMs)}`
                      : t('attendance.workingEstimate')
                }
                value={timers.workedMinutes}
                max={timers.targetMinutes}
                valueLabel={
                  timers.remainingMs > 0
                    ? `${formatHoursMinutes(Math.ceil(timers.remainingMs / 60_000))} left`
                    : 'Shift target met'
                }
                tone={timers.liveState === 'ON_BREAK' ? 'warning' : 'brand'}
              />
              <View style={styles.rowWrap}>
                {timers.breakMinutes > 0 && (
                  <Text variant="numericTabular" color="muted">
                    Break total: {formatHoursMinutes(timers.breakMinutes)}
                  </Text>
                )}
                {rawOvertimeMins > 0 && (
                  <Text variant="numericTabular" color="secondary">
                    {t('attendance.overtimeRaw')}: {formatHoursMinutes(rawOvertimeMins)} ·{' '}
                    {t('attendance.overtimeApproved')}: {formatHoursMinutes(timers.approvedOvertimeMinutes)}
                  </Text>
                )}
              </View>
            </View>
          )}

          {record != null && (
            <View style={styles.summaryBlock}>
              {record.status !== 'NOT_CHECKED_IN' && (
                <Text variant="caption" color="muted">
                  {formatDayKey(serverDayKey(record.date))}
                  {inTime != null ? ` · In ${inTime}` : ''}
                  {outTime != null ? ` · Out ${outTime}` : ''}
                  {record.workMode != null ? ` · ${record.workMode.replace('_', ' ')}` : ''}
                </Text>
              )}
              {record.verificationStatus != null && record.verificationStatus !== 'NONE' && (
                <Text variant="caption" color="secondary">
                  Verification: {record.verificationStatus.replace(/_/g, ' ')}
                  {record.riskLevel != null && record.riskLevel !== 'LOW' ? ` (${record.riskLevel} risk)` : ''}
                </Text>
              )}
            </View>
          )}
        </>
      )}

      {governanceRestrictionReason != null && (
        <View style={[styles.permBanner, {backgroundColor: tokens.semanticWarningSurface}]}>
          <View style={styles.rowGap}>
            <Icon name="alert" size={sizes.icon.sm} color={tokens.semanticWarning} />
            <Text variant="labelSm" color="primary">
              {readOnlyMode ? 'Read-Only Attendance Mode' : 'Mobile Action Restricted'}
            </Text>
          </View>
          <Text variant="caption" color="secondary">
            {governanceRestrictionReason}
          </Text>
        </View>
      )}

      {maxOfflineBatchSize != null && today.offlinePunches.length > maxOfflineBatchSize && (
        <Text variant="caption" color="danger">
          Queued offline punches ({today.offlinePunches.length}) exceed platform batch limit ({maxOfflineBatchSize}). Sync when online.
        </Text>
      )}

      {effectiveCanAct && (heroPrimaryButton != null || heroCheckOutButton != null) && (
        <View style={styles.actionRow}>
          {heroPrimaryButton != null && <View style={styles.actionCell}>{heroPrimaryButton}</View>}
          {heroCheckOutButton != null && <View style={styles.actionCell}>{heroCheckOutButton}</View>}
        </View>
      )}

      {canBreakNow && (
        <View style={styles.breakBlock}>
          <View style={styles.rowWrap}>
            <Button
              label={
                today.onBreak
                  ? online
                    ? t('attendance.endBreak')
                    : t('attendance.queueEndBreak')
                  : online
                    ? t('attendance.startBreak')
                    : t('attendance.queueStartBreak')
              }
              icon={today.onBreak ? 'play' : 'pause'}
              variant="secondary"
              size="sm"
              loading={today.busy === 'break-start' || today.busy === 'break-end'}
              disabled={today.busy != null || !effectiveCanAct}
              onPress={() =>
                void today.toggleBreak(today.onBreak ? 'end' : 'start', {
                  breakCategory,
                  workMode,
                  allowOffline,
                })
              }
            />
            {!compact && !today.onBreak && (
              <Chip
                label={`Break: ${BREAK_LABEL[breakCategory]}`}
                accessibilityLabel={`Change break type, currently ${BREAK_LABEL[breakCategory]}`}
                onPress={() => setBreakSheetOpen(true)}
              />
            )}
          </View>
        </View>
      )}

      {!compact && effectiveCanAct && (
        <MoreOptionsToggle
          label="More options (work mode & verification)"
          summary={`${WORK_MODE_LABEL[workMode] ?? workMode} · ${verificationEval.blockingReasons.length > 0 ? verificationEval.blockingReasons[0] : 'Ready'}`}
          expanded={
            moreOptionsOpen ||
            showQrInput ||
            !verificationEval.canInitiatePunch ||
            verificationEval.items.some(i => i.required && !i.satisfied)
          }
          onToggle={() => setMoreOptionsOpen(v => !v)}
        >
          <View style={[styles.panelBox, {backgroundColor: tokens.surfaceSecondary}]}>
            <Text variant="labelSm" color="secondary">
              Work mode
            </Text>
            <View style={styles.rowWrap}>
              {workModeOptions.map(mode => (
                <Chip
                  key={mode}
                  label={WORK_MODE_LABEL[mode] ?? mode.replace('_', ' ')}
                  role="radio"
                  selected={workMode === mode}
                  onPress={() => setWorkMode(normalizeWorkMode(mode))}
                />
              ))}
            </View>

            {verificationEval.items.length > 0 && (
              <>
                <View style={styles.verificationStepBar}>
                  <Text variant="labelSm" color="secondary">
                    {t('attendance.verificationChecklist')} ({currentAction === 'CHECK_OUT' ? 'Check out' : 'Check in'})
                  </Text>
                  <StatusTag
                    label={verificationStepLabel}
                    semantic={
                      verificationStepNumber === 3 && record?.verificationStatus === 'VERIFIED'
                        ? 'success'
                        : verificationEval.blockingReasons.length > 0
                          ? 'warning'
                          : 'info'
                    }
                  />
                </View>
                {verificationEval.combinations.length > 1 && (
                  <Text variant="caption" color="muted">
                    Complete any option:{' '}
                    {verificationEval.combinations.map(c => c.methods.join(' + ')).join('  OR  ')}
                  </Text>
                )}
                <View style={styles.checklist}>
                  {verificationEval.items.map(item => (
                    <View key={item.method} style={styles.checkItemRow}>
                      <View style={styles.flex1}>
                        <Text variant="bodySm" color="primary">
                          {item.label} {item.required ? '(Required)' : '(Optional)'}
                        </Text>
                        <Text
                          variant="caption"
                          color={item.hardwareBlocked ? 'danger' : item.satisfied ? 'secondary' : 'muted'}
                        >
                          {item.statusLabel} — {item.detail}
                        </Text>
                      </View>
                      {item.fixAction !== 'NONE' && (
                        <Button
                          label={
                            item.fixAction === 'OPEN_SETTINGS'
                              ? t('permissions.openSettings')
                              : item.fixAction === 'CONSENT_PROMPT'
                                ? 'Grant'
                                : 'Verify'
                          }
                          size="sm"
                          variant={item.hardwareBlocked ? 'secondary' : 'ghost'}
                          disabled={gpsBusy || selfieBusy || qrBusy}
                          onPress={() => handleChecklistFix(item.method, item.fixAction)}
                        />
                      )}
                    </View>
                  ))}
                </View>
              </>
            )}

            <View style={styles.rowWrap}>
              {allowGps && (
                <Button
                  label={gpsReading ? 'Refresh GPS' : 'Capture GPS'}
                  icon="pin"
                  size="sm"
                  variant="secondary"
                  loading={gpsBusy}
                  disabled={gpsBusy || selfieBusy}
                  onPress={() => void handleCaptureGps()}
                />
              )}
              {allowQr && (
                <Button
                  label={qrToken.trim() ? 'QR attached' : 'Office QR'}
                  size="sm"
                  variant="secondary"
                  loading={qrBusy}
                  disabled={gpsBusy || selfieBusy || qrBusy}
                  onPress={() => void handleScanQr()}
                />
              )}
              {allowSelfie && online && (
                <Button
                  label={selfieAssetId ? 'Retake selfie' : 'Capture selfie'}
                  size="sm"
                  variant="secondary"
                  loading={selfieBusy}
                  disabled={selfieBusy || gpsBusy}
                  onPress={() => void handleCaptureSelfie()}
                />
              )}
              {allowSelfie && (
                <Button
                  label={showFallback ? 'Hide fallback' : 'Camera unavailable'}
                  size="sm"
                  variant="ghost"
                  onPress={() => setShowFallback(v => !v)}
                />
              )}
            </View>

            {selfieStatus != null && (
              <Text variant="caption" color={selfieAssetId != null ? 'success' : 'secondary'}>
                {selfieStatus}
              </Text>
            )}

            {showQrInput && (
              <TextField
                label="Office QR code"
                value={qrToken}
                onChangeText={setQrToken}
                placeholder="Scan or paste workplace terminal code"
                autoCapitalize="none"
              />
            )}

            {showFallback && (
              <View style={styles.fallbackBox}>
                <Text variant="caption" color="secondary">
                  Policy exception notice: this punch will be flagged for supervisor verification.
                </Text>
                <TextField
                  label="Camera exception reason (min 5 characters)"
                  value={fallbackReason}
                  onChangeText={setFallbackReason}
                  placeholder="Explain why front camera could not be used"
                />
                <Button
                  label={fallbackConfirmed ? 'Exception attached' : 'Attach camera exception'}
                  size="sm"
                  variant={fallbackConfirmed ? 'secondary' : 'ghost'}
                  disabled={fallbackReason.trim().length < 5}
                  onPress={() => setFallbackConfirmed(true)}
                />
              </View>
            )}
          </View>
        </MoreOptionsToggle>
      )}

      {permissionBanner != null && (
        <View style={[styles.permBanner, {backgroundColor: tokens.semanticWarningSurface}]}>
          <View style={styles.rowGap}>
            <Icon name="alert" size={sizes.icon.sm} color={tokens.semanticWarning} />
            <Text variant="labelSm" color="primary">
              {permissionBanner.title}
            </Text>
          </View>
          <Text variant="caption" color="secondary">
            {permissionBanner.message}
          </Text>
          {permissionBanner.fallbackHint != null && (
            <Text variant="caption" color="muted">
              {permissionBanner.fallbackHint}
            </Text>
          )}
          <View style={styles.rowWrap}>
            {permissionBanner.canOpenSettings && (
              <Button
                label={t('permissions.openSettings')}
                size="sm"
                variant="secondary"
                onPress={() => void openAppPermissionSettings()}
              />
            )}
            <Button
              label="Dismiss"
              size="sm"
              variant="ghost"
              onPress={() => setPermissionBanner(null)}
            />
          </View>
        </View>
      )}

      {verificationEval.blockingReasons.length > 0 && !compact && (
        <Text variant="caption" color="danger">
          {verificationEval.blockingReasons[0]}
        </Text>
      )}

      {renderSyncPill()}
      {renderSyncSheet()}

      <ActionMenuSheet
        visible={breakSheetOpen}
        title="Break type"
        subtitle="Applies when you tap Start break"
        items={BREAK_CATEGORIES.map((cat): ActionMenuItem => ({
          key: cat,
          label: BREAK_LABEL[cat],
          icon: breakCategory === cat ? 'check' : 'clock',
          onPress: () => setBreakCategory(cat),
        }))}
        onClose={() => setBreakSheetOpen(false)}
      />

      {today.notice != null && (
        <Text
          variant="bodySm"
          color={
            today.notice.kind === 'error'
              ? 'danger'
              : today.notice.kind === 'success'
                ? 'success'
                : 'secondary'
          }
          accessibilityLiveRegion="polite"
        >
          {today.notice.text}
        </Text>
      )}
    </View>
  );
}

type VerificationRequirementItemFix = ReturnType<
  typeof evaluateVerificationRequirements
>['items'][number]['fixAction'];

const styles = StyleSheet.create({
  wrap: {gap: spacing.sm},
  heroCard: {
    borderRadius: radius.xl,
    padding: spacing.base,
    gap: spacing.md,
  },
  modePill: {
    borderRadius: radius.sm,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
  },
  heroTimerBlock: {
    gap: 4,
  },
  heroTimerText: {
    fontFamily: fontFamilies.monoMedium,
    fontSize: 36,
    lineHeight: 42,
    letterSpacing: -0.6,
  },
  compactTimerText: {
    fontFamily: fontFamilies.monoMedium,
    fontSize: 22,
    lineHeight: 28,
  },
  heroProgressWrap: {
    gap: 6,
  },
  heroTrack: {
    height: 6,
    borderRadius: radius.full,
    overflow: 'hidden',
  },
  heroFill: {
    height: '100%',
    borderRadius: radius.full,
  },
  heroMetaRow: {
    borderTopWidth: StyleSheet.hairlineWidth,
    paddingTop: spacing.sm,
    gap: 4,
  },
  actionRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.sm,
  },
  actionCell: {
    flexGrow: 1,
    minWidth: 140,
  },
  verificationStepBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.xs,
    marginTop: spacing.xs,
  },
  head: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    flexWrap: 'wrap',
  },
  rowGap: {flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexWrap: 'wrap'},
  rowWrap: {flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, alignItems: 'center'},
  spaceBetween: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm},
  flex1: {flex: 1, gap: 2},
  timerPanel: {gap: spacing.xs, paddingTop: spacing.xs},
  summaryBlock: {gap: 2},
  breakBlock: {gap: spacing.xs, paddingTop: spacing.xs},
  panelBox: {
    borderRadius: radius.md,
    padding: spacing.md,
    gap: spacing.xs,
  },
  sectionTop: {marginTop: spacing.xs},
  checklist: {gap: spacing.xs},
  checkItemRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.sm,
    paddingVertical: 4,
  },
  fallbackBox: {gap: spacing.xs, paddingTop: spacing.xs},
  permBanner: {
    borderRadius: radius.md,
    padding: spacing.sm,
    gap: spacing.xs,
  },
  syncBanner: {
    borderRadius: radius.md,
    padding: spacing.sm,
  },
  sheetBody: {padding: spacing.base, gap: spacing.sm},
  queueCard: {
    borderRadius: radius.md,
    padding: spacing.sm,
    gap: spacing.xs,
  },
  receiptSection: {gap: spacing.xs, marginTop: spacing.sm},
  touchMin: {minHeight: sizes.control.md},
});
