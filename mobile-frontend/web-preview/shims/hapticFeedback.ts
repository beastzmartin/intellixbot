export enum HapticFeedbackTypes {
  selection = 'selection',
  impactLight = 'impactLight',
  impactMedium = 'impactMedium',
  impactHeavy = 'impactHeavy',
  rigid = 'rigid',
  soft = 'soft',
  notificationSuccess = 'notificationSuccess',
  notificationWarning = 'notificationWarning',
  notificationError = 'notificationError',
}

const VIBRATION_PATTERNS: Record<string, number | number[]> = {
  selection: 8,
  impactLight: 12,
  impactMedium: 20,
  notificationSuccess: [10, 30, 14],
  notificationWarning: [20, 40, 20],
  notificationError: [30, 40, 30, 40, 30],
};

export function trigger(type: keyof typeof HapticFeedbackTypes | HapticFeedbackTypes = HapticFeedbackTypes.selection): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate(VIBRATION_PATTERNS[String(type)] ?? 10);
  }
}

export default {
  trigger,
};
