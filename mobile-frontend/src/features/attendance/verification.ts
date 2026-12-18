import type {PermissionFixAction, PermissionStatusValue} from '../../infrastructure/permissions/attendancePermissions';

export type VerificationMethodKey = 'GPS' | 'SELFIE' | 'QR' | 'TRUSTED_DEVICE' | 'NETWORK';

export interface VerificationRequirementItem {
  readonly method: VerificationMethodKey;
  readonly label: string;
  readonly required: boolean;
  readonly satisfied: boolean;
  readonly hardwareBlocked: boolean;
  readonly statusLabel: string;
  readonly detail: string;
  readonly fixAction: PermissionFixAction;
}

export interface VerificationCombinationBranch {
  readonly index: number;
  readonly methods: ReadonlyArray<VerificationMethodKey>;
  readonly satisfied: boolean;
  readonly blocked: boolean;
  readonly missing: ReadonlyArray<VerificationMethodKey>;
}

export interface VerificationEvaluationResult {
  readonly items: ReadonlyArray<VerificationRequirementItem>;
  readonly combinations: ReadonlyArray<VerificationCombinationBranch>;
  readonly satisfiedCombinationIndex: number | null;
  readonly canPunchNow: boolean;
  readonly canInitiatePunch: boolean;
  readonly blockingReasons: ReadonlyArray<string>;
}

export interface VerificationPolicyInput {
  readonly workMode: string;
  readonly action: 'CHECK_IN' | 'CHECK_OUT';
  readonly online: boolean;
  readonly allowedMethods?: ReadonlyArray<string> | null | undefined;
  readonly gpsMode?: string | null | undefined;
  readonly qrVerificationMode?: string | null | undefined;
  readonly selfieVerificationMode?: string | null | undefined;
  readonly checkOutVerificationPolicy?: string | null | undefined;
  readonly deviceTrustMode?: string | null | undefined;
  readonly networkVerificationMode?: string | null | undefined;
  readonly verificationCombinations?: Record<string, ReadonlyArray<ReadonlyArray<string>>> | null | undefined;
  readonly checkOutVerificationCombinations?: Record<string, ReadonlyArray<ReadonlyArray<string>>> | null | undefined;
  readonly allowOfflineCheckIn?: boolean | null | undefined;
  readonly locationConsentRequired?: boolean | null | undefined;
  readonly locationConsentGranted?: boolean | null | undefined;
  // Current live verification signals
  readonly gpsStatus?: PermissionStatusValue | undefined;
  readonly gpsCaptured?: boolean | undefined;
  readonly gpsAccuracyMeters?: number | null | undefined;
  readonly gpsMocked?: boolean | undefined;
  readonly selfieStatus?: PermissionStatusValue | undefined;
  readonly selfieUploaded?: boolean | undefined;
  readonly qrStatus?: PermissionStatusValue | 'MISSING_PROPOSED_SDK' | undefined;
  readonly qrScanned?: boolean | undefined;
  readonly deviceTrusted?: boolean | undefined;
  readonly networkAllowed?: boolean | undefined;
}

const METHOD_LABELS: Record<VerificationMethodKey, string> = {
  GPS: 'GPS location',
  SELFIE: 'Live selfie',
  QR: 'Office QR',
  TRUSTED_DEVICE: 'Trusted device',
  NETWORK: 'Office network',
};

function normalizeMethod(raw: string): VerificationMethodKey | null {
  const upper = raw.trim().toUpperCase();
  if (upper === 'GPS' || upper === 'LOCATION' || upper === 'GEOFENCE') {
    return 'GPS';
  }
  if (upper === 'SELFIE' || upper === 'FACE' || upper === 'LIVENESS') {
    return 'SELFIE';
  }
  if (upper === 'QR' || upper === 'QR_TERMINAL') {
    return 'QR';
  }
  if (upper === 'DEVICE' || upper === 'TRUSTED_DEVICE') {
    return 'TRUSTED_DEVICE';
  }
  if (upper === 'NETWORK' || upper === 'WIFI' || upper === 'IP') {
    return 'NETWORK';
  }
  return null;
}

function resolveModeCombinations(
  policy: VerificationPolicyInput,
): ReadonlyArray<ReadonlyArray<VerificationMethodKey>> {
  const modeKey = policy.workMode.toUpperCase();
  const sourceMap =
    policy.action === 'CHECK_OUT' && policy.checkOutVerificationPolicy === 'CUSTOM'
      ? policy.checkOutVerificationCombinations
      : policy.verificationCombinations;

  if (policy.action === 'CHECK_OUT' && policy.checkOutVerificationPolicy === 'GPS_ONLY') {
    return [['GPS']];
  }

  const rawCombos = sourceMap?.[modeKey] ?? sourceMap?.DEFAULT ?? sourceMap?.ANY ?? null;
  if (Array.isArray(rawCombos) && rawCombos.length > 0) {
    const parsed: VerificationMethodKey[][] = [];
    for (const branch of rawCombos) {
      const methods = branch
        .map((rawMethod: string) => normalizeMethod(rawMethod))
        .filter((m: VerificationMethodKey | null): m is VerificationMethodKey => m != null);
      if (methods.length > 0) {
        parsed.push(methods);
      }
    }
    if (parsed.length > 0) {
      return parsed;
    }
  }

  // Fallback derived directly from policy mode flags when verificationCombinations is not explicitly defined
  const required: VerificationMethodKey[] = [];
  const gpsReq = (policy.gpsMode ?? 'OPTIONAL').toUpperCase();
  if (gpsReq === 'REQUIRED' || (gpsReq === 'REQUIRED_ON_SITE' && modeKey === 'ON_SITE')) {
    required.push('GPS');
  }
  const selfieReq = (policy.selfieVerificationMode ?? 'OFF').toUpperCase();
  if (
    selfieReq === 'REQUIRED' ||
    (selfieReq === 'REQUIRED_REMOTE' && (modeKey === 'REMOTE' || modeKey === 'WFH')) ||
    (selfieReq === 'REQUIRED_FIELD' && modeKey === 'FIELD')
  ) {
    required.push('SELFIE');
  }
  const qrReq = (policy.qrVerificationMode ?? 'OFF').toUpperCase();
  if (qrReq === 'REQUIRED' || (qrReq === 'REQUIRED_ON_SITE' && modeKey === 'ON_SITE')) {
    required.push('QR');
  }
  const deviceReq = (policy.deviceTrustMode ?? 'OFF').toUpperCase();
  if (deviceReq === 'REQUIRED' || deviceReq === 'STRICT') {
    required.push('TRUSTED_DEVICE');
  }
  const netReq = (policy.networkVerificationMode ?? 'OFF').toUpperCase();
  if (netReq === 'REQUIRED_ALL' || (netReq === 'REQUIRED_ON_SITE' && modeKey === 'ON_SITE')) {
    required.push('NETWORK');
  }
  return required.length > 0 ? [required] : [];
}

function evaluateSingleMethod(
  method: VerificationMethodKey,
  required: boolean,
  policy: VerificationPolicyInput,
): VerificationRequirementItem {
  if (method === 'GPS') {
    if (policy.locationConsentRequired && !policy.locationConsentGranted) {
      return {
        method,
        label: METHOD_LABELS[method],
        required,
        satisfied: false,
        hardwareBlocked: required,
        statusLabel: 'Consent required',
        detail: 'Grant workspace location disclosure before punching.',
        fixAction: 'CONSENT_PROMPT',
      };
    }
    if (policy.gpsStatus === 'PERMISSION_DENIED_PERMANENT') {
      return {
        method,
        label: METHOD_LABELS[method],
        required,
        satisfied: false,
        hardwareBlocked: required,
        statusLabel: 'Permission blocked',
        detail: 'Location access is disabled in system settings.',
        fixAction: 'OPEN_SETTINGS',
      };
    }
    if (
      policy.gpsStatus === 'PERMISSION_DENIED' ||
      policy.gpsStatus === 'denied' ||
      policy.gpsStatus === 'SERVICE_DISABLED' ||
      policy.gpsStatus === 'services_off' ||
      policy.gpsStatus === 'unavailable' ||
      policy.gpsStatus === 'UNSUPPORTED_DEVICE'
    ) {
      const off = policy.gpsStatus === 'SERVICE_DISABLED' || policy.gpsStatus === 'services_off';
      const unavail = policy.gpsStatus === 'unavailable' || policy.gpsStatus === 'UNSUPPORTED_DEVICE';
      return {
        method,
        label: METHOD_LABELS[method],
        required,
        satisfied: false,
        hardwareBlocked: required,
        statusLabel: off ? 'Location off' : unavail ? 'GPS unavailable' : 'Permission needed',
        detail: unavail
          ? 'Location hardware/module is unavailable on this device.'
          : 'Enable location services to capture a verified GPS fix.',
        fixAction: off || policy.gpsStatus === 'denied' ? 'OPEN_SETTINGS' : 'REQUEST_PERMISSION',
      };
    }
    if (policy.gpsMocked) {
      return {
        method,
        label: METHOD_LABELS[method],
        required,
        satisfied: false,
        hardwareBlocked: required,
        statusLabel: 'Mocked GPS blocked',
        detail: 'Disable mock location providers before punching.',
        fixAction: 'OPEN_SETTINGS',
      };
    }
    if (policy.gpsCaptured) {
      const acc = policy.gpsAccuracyMeters != null ? ` (±${Math.round(policy.gpsAccuracyMeters)}m)` : '';
      return {
        method,
        label: METHOD_LABELS[method],
        required,
        satisfied: true,
        hardwareBlocked: false,
        statusLabel: `Verified${acc}`,
        detail: 'Location fix is ready.',
        fixAction: 'NONE',
      };
    }
    return {
      method,
      label: METHOD_LABELS[method],
      required,
      satisfied: !required,
      hardwareBlocked: false,
      statusLabel: required ? 'Ready on punch' : 'Optional',
      detail: required ? 'GPS fix will be captured when you punch.' : 'GPS attached if permitted.',
      fixAction: required ? 'RETRY_CAPTURE' : 'NONE',
    };
  }

  if (method === 'SELFIE') {
    if (policy.selfieStatus === 'PERMISSION_DENIED_PERMANENT' || policy.selfieStatus === 'denied') {
      return {
        method,
        label: METHOD_LABELS[method],
        required,
        satisfied: false,
        hardwareBlocked: required,
        statusLabel: 'Camera blocked',
        detail: 'Camera permission is disabled in system settings.',
        fixAction: 'OPEN_SETTINGS',
      };
    }
    if (policy.selfieStatus === 'UNSUPPORTED_DEVICE' || policy.selfieStatus === 'unavailable') {
      return {
        method,
        label: METHOD_LABELS[method],
        required,
        satisfied: !required,
        hardwareBlocked: false,
        statusLabel: 'Camera unavailable',
        detail: 'Use Accessibility / Supervisor exception if camera is unavailable.',
        fixAction: 'NONE',
      };
    }
    if (!policy.online) {
      return {
        method,
        label: METHOD_LABELS[method],
        required,
        satisfied: false,
        hardwareBlocked: required,
        statusLabel: 'Offline',
        detail: 'Live selfie upload requires network connectivity.',
        fixAction: 'WAIT_FOR_NETWORK',
      };
    }
    const satisfied = policy.selfieUploaded === true || !required;
    return {
      method,
      label: METHOD_LABELS[method],
      required,
      satisfied,
      hardwareBlocked: false,
      statusLabel: policy.selfieUploaded ? 'Uploaded' : required ? 'Capture on punch' : 'Optional',
      detail: policy.selfieUploaded ? 'Selfie evidence attached.' : 'Capture live photo to verify punch.',
      fixAction: satisfied ? 'NONE' : 'RETRY_CAPTURE',
    };
  }

  if (method === 'QR') {
    if (policy.qrStatus === 'PERMISSION_DENIED_PERMANENT' || policy.qrStatus === 'PERMISSION_DENIED' || policy.qrStatus === 'denied') {
      const satisfied = policy.qrScanned === true;
      return {
        method,
        label: METHOD_LABELS[method],
        required,
        satisfied: satisfied || !required,
        hardwareBlocked: required && !satisfied,
        statusLabel: 'Camera blocked',
        detail: 'Camera permission is disabled in system settings. Enable camera access or enter an authorized code manually.',
        fixAction: 'OPEN_SETTINGS',
      };
    }
    if (policy.qrStatus === 'MISSING_PROPOSED_SDK') {
      const satisfied = policy.qrScanned === true;
      return {
        method,
        label: METHOD_LABELS[method],
        required,
        satisfied: satisfied || !required,
        hardwareBlocked: false,
        statusLabel: satisfied ? 'QR attached' : 'Scanner SDK unlinked',
        detail: 'Native QR scanner SDK is not linked in this build. Enter the signed kiosk QR token manually if permitted.',
        fixAction: satisfied ? 'NONE' : 'RETRY_CAPTURE',
      };
    }
    if (policy.qrStatus === 'UNSUPPORTED_DEVICE' || policy.qrStatus === 'unavailable') {
      const satisfied = policy.qrScanned === true;
      return {
        method,
        label: METHOD_LABELS[method],
        required,
        satisfied: satisfied || !required,
        hardwareBlocked: required && !satisfied,
        statusLabel: 'QR scanner unavailable',
        detail: 'Camera scanner is unavailable on this device. Enter a valid kiosk QR token if permitted.',
        fixAction: satisfied ? 'NONE' : 'RETRY_CAPTURE',
      };
    }
    if (!policy.online && !policy.qrScanned && policy.allowOfflineCheckIn === false) {
      return {
        method,
        label: METHOD_LABELS[method],
        required,
        satisfied: false,
        hardwareBlocked: required,
        statusLabel: 'Offline',
        detail: 'QR attendance requires connectivity under workspace policy.',
        fixAction: 'WAIT_FOR_NETWORK',
      };
    }
    const satisfied = policy.qrScanned === true || !required;
    return {
      method,
      label: METHOD_LABELS[method],
      required,
      satisfied,
      hardwareBlocked: false,
      statusLabel: policy.qrScanned ? 'QR verified' : required ? 'Scan required' : 'Optional',
      detail: policy.qrScanned ? 'Terminal QR code scanned.' : 'Scan your workplace QR terminal.',
      fixAction: satisfied ? 'NONE' : 'RETRY_CAPTURE',
    };
  }

  if (method === 'TRUSTED_DEVICE') {
    const trustedExplicit = policy.deviceTrusted === true;
    const pendingTrust = policy.deviceTrusted == null;
    const satisfied = !required || trustedExplicit;
    return {
      method,
      label: METHOD_LABELS[method],
      required,
      satisfied,
      hardwareBlocked: required && !satisfied,
      statusLabel: satisfied
        ? 'Trusted device'
        : pendingTrust
          ? 'Device verification pending'
          : 'Untrusted device',
      detail: satisfied
        ? 'Device registration active.'
        : pendingTrust
          ? 'Device trust status could not be confirmed yet or approval is pending.'
          : 'This device is not authorized for verified punches.',
      fixAction: 'NONE',
    };
  }

  // NETWORK
  const networkExplicit = policy.networkAllowed === true;
  const networkPending = policy.networkAllowed == null;
  const satisfied = !required || networkExplicit;
  return {
    method,
    label: METHOD_LABELS[method],
    required,
    satisfied,
    hardwareBlocked: required && !satisfied,
    statusLabel: satisfied
      ? 'Network OK'
      : networkPending
        ? 'Network unverified'
        : 'Restricted network',
    detail: satisfied
      ? 'Network check passed.'
      : networkPending
        ? 'Could not confirm whether your current network matches attendance policy.'
        : 'Connect to an authorized office network.',
    fixAction: 'NONE',
  };
}

/**
 * Evaluates backend AND/OR verification combinations and builds user-actionable
 * verification checklist state without ever bypassing server enforcement.
 */
export function evaluateVerificationRequirements(
  policy: VerificationPolicyInput,
): VerificationEvaluationResult {
  const combinationsRaw = resolveModeCombinations(policy);
  const allMethodsSet = new Set<VerificationMethodKey>();
  for (const branch of combinationsRaw) {
    for (const m of branch) {
      allMethodsSet.add(m);
    }
  }
  // Always surface GPS & Trusted Device if configured even when OR branches exist
  if ((policy.gpsMode ?? 'OFF').toUpperCase() !== 'OFF') {
    allMethodsSet.add('GPS');
  }
  if ((policy.qrVerificationMode ?? 'OFF').toUpperCase() !== 'OFF') {
    allMethodsSet.add('QR');
  }
  if ((policy.selfieVerificationMode ?? 'OFF').toUpperCase() !== 'OFF') {
    allMethodsSet.add('SELFIE');
  }

  const requiredIfSingleBranch = new Set<VerificationMethodKey>(
    combinationsRaw.length === 1 ? combinationsRaw[0] ?? [] : [],
  );

  // If method appears in EVERY OR branch, it's globally required.
  const universallyRequired = new Set<VerificationMethodKey>(requiredIfSingleBranch);
  if (combinationsRaw.length > 1) {
    for (const m of allMethodsSet) {
      if (combinationsRaw.every(b => b.includes(m))) {
        universallyRequired.add(m);
      }
    }
  }

  const itemMap = new Map<VerificationMethodKey, VerificationRequirementItem>();
  for (const method of allMethodsSet) {
    const isReq = universallyRequired.has(method) || combinationsRaw.some(b => b.includes(method));
    itemMap.set(method, evaluateSingleMethod(method, isReq, policy));
  }

  const combinations: VerificationCombinationBranch[] = combinationsRaw.map((branch, idx) => {
    const missing = branch.filter(m => !itemMap.get(m)?.satisfied);
    const blocked = branch.some(m => itemMap.get(m)?.hardwareBlocked === true);
    return {
      index: idx,
      methods: branch,
      satisfied: missing.length === 0,
      blocked,
      missing,
    };
  });

  const satisfiedBranch = combinations.find(c => c.satisfied);
  const viableBranch = combinations.find(c => !c.blocked);
  const items = Array.from(itemMap.values());
  const blockingReasons: string[] = [];

  if (!policy.online && policy.allowOfflineCheckIn === false) {
    blockingReasons.push('Workspace policy disallows offline punches. Reconnect to punch.');
  }

  if (combinations.length > 0 && viableBranch == null) {
    const bestBranch = combinations.slice().sort((a, b) => a.missing.length - b.missing.length)[0];
    if (bestBranch != null) {
      for (const m of bestBranch.missing) {
        const item = itemMap.get(m);
        if (item != null && item.hardwareBlocked) {
          blockingReasons.push(item.detail);
        }
      }
    }
  }

  const canPunchNow =
    (policy.online || policy.allowOfflineCheckIn !== false) &&
    (combinations.length === 0 || satisfiedBranch != null);

  const canInitiatePunch =
    (policy.online || policy.allowOfflineCheckIn !== false) &&
    (combinations.length === 0 || viableBranch != null);

  return {
    items,
    combinations,
    satisfiedCombinationIndex: satisfiedBranch?.index ?? null,
    canPunchNow,
    canInitiatePunch,
    blockingReasons,
  };
}
