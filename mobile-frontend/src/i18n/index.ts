/**
 * Lightweight native localization catalog & reactive display preferences store.
 *
 * Supports English (`en`) and Hindi (`hi`) with Intl date/number fallback for any
 * server-saved account locale, honors user 12h/24h preference, and tracks the
 * active workspace's IANA timezone without requiring any external i18n dependency.
 */

import {useSyncExternalStore} from 'react';

export interface DisplayPrefs {
  readonly locale: string;
  readonly timeFormat: '12H' | '24H';
  readonly workspaceTimezone: string | null;
}

const DEFAULT_PREFS: DisplayPrefs = {
  locale: 'en',
  timeFormat: '12H',
  workspaceTimezone: null,
};

let currentPrefs: DisplayPrefs = DEFAULT_PREFS;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) {
    listener();
  }
}

export const displayPrefsStore = {
  get: (): DisplayPrefs => currentPrefs,
  subscribe: (listener: () => void): (() => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
  update: (patch: {locale?: string | null | undefined; timeFormat?: '12H' | '24H' | null | undefined; workspaceTimezone?: string | null | undefined}): void => {
    const nextLocale = patch.locale != null && patch.locale.trim() !== '' ? patch.locale.trim() : currentPrefs.locale;
    const nextFormat = patch.timeFormat === '24H' || patch.timeFormat === '12H' ? patch.timeFormat : currentPrefs.timeFormat;
    const nextTz = patch.workspaceTimezone !== undefined ? patch.workspaceTimezone : currentPrefs.workspaceTimezone;
    if (
      nextLocale === currentPrefs.locale &&
      nextFormat === currentPrefs.timeFormat &&
      nextTz === currentPrefs.workspaceTimezone
    ) {
      return;
    }
    currentPrefs = {
      locale: nextLocale,
      timeFormat: nextFormat,
      workspaceTimezone: nextTz,
    };
    emit();
  },
  resetAll: (): void => {
    if (
      currentPrefs.locale === DEFAULT_PREFS.locale &&
      currentPrefs.timeFormat === DEFAULT_PREFS.timeFormat &&
      currentPrefs.workspaceTimezone === null
    ) {
      return;
    }
    currentPrefs = DEFAULT_PREFS;
    emit();
  },
};

export function useDisplayPrefs(): DisplayPrefs {
  return useSyncExternalStore(displayPrefsStore.subscribe, displayPrefsStore.get, displayPrefsStore.get);
}

const EN = {
  'attendance.title': 'Attendance',
  'attendance.notCheckedIn': 'Not checked in',
  'attendance.checkedIn': 'Checked in',
  'attendance.onBreak': 'On break',
  'attendance.checkedOut': 'Checked out',
  'attendance.pendingVerification': 'Pending verification',
  'attendance.missingPunch': 'Missing punch',
  'attendance.checkIn': 'Check in',
  'attendance.checkInNewSession': 'Check in (New session)',
  'attendance.checkOut': 'Check out',
  'attendance.queueCheckIn': 'Queue check-in offline',
  'attendance.queueCheckOut': 'Queue check-out offline',
  'attendance.startBreak': 'Start break',
  'attendance.endBreak': 'End break',
  'attendance.queueStartBreak': 'Queue break offline',
  'attendance.queueEndBreak': 'Queue end break offline',
  'attendance.workingEstimate': 'Server-anchored live timer',
  'attendance.breakTimer': 'Break timer',
  'attendance.remaining': 'Remaining',
  'attendance.overtimeRaw': 'Raw OT',
  'attendance.overtimeApproved': 'Approved OT',
  'attendance.graceLate': 'Grace & lateness',
  'attendance.upcomingShift': 'Upcoming shift',
  'attendance.pendingRequests': 'Pending requests',
  'attendance.pendingSync': 'Pending sync queue',
  'attendance.verificationChecklist': 'Verification checklist',
  'attendance.quickActions': 'Quick actions',
  'attendance.calendar': 'Calendar',
  'attendance.shifts': 'Shifts',
  'attendance.myPolicy': 'My policy',
  'attendance.requests': 'Requests',
  'attendance.leave': 'Leave',
  'attendance.teamHub': 'Team hub',
  'sync.online': 'Online',
  'sync.offline': 'Offline',
  'sync.queued': 'Queued locally',
  'sync.syncing': 'Synchronizing',
  'sync.synced': 'Synchronized',
  'sync.rejected': 'Rejected',
  'sync.conflict': 'Conflict requires review',
  'sync.expired': 'Evidence expired',
  'sync.authRequired': 'Sign in required',
  'permissions.locationDenied': 'Location permission denied. Enable foreground location in Settings to verify geofences.',
  'permissions.locationServicesOff': 'Device location services (GPS) are turned off.',
  'permissions.locationApproximate': 'Approximate location detected. Switch to precise GPS for strict geofence sites.',
  'permissions.cameraUnavailable': 'Camera access is unavailable in this build. Use authorized camera fallback if permitted.',
  'permissions.openSettings': 'Open Settings',
} as const;

export type TranslationKey = keyof typeof EN;

const HI: Partial<Record<TranslationKey, string>> = {
  'attendance.title': 'उपस्थिति',
  'attendance.notCheckedIn': 'चेक-इन नहीं हुआ',
  'attendance.checkedIn': 'चेक-इन हो गया',
  'attendance.onBreak': 'ब्रेक पर',
  'attendance.checkedOut': 'चेक-आउट हो गया',
  'attendance.pendingVerification': 'सत्यापन लंबित',
  'attendance.missingPunch': 'पंच अधूरा है',
  'attendance.checkIn': 'चेक-इन करें',
  'attendance.checkInNewSession': 'नया सत्र चेक-इन',
  'attendance.checkOut': 'चेक-आउट करें',
  'attendance.queueCheckIn': 'ऑफ़लाइन चेक-इन सहेजें',
  'attendance.queueCheckOut': 'ऑफ़लाइन चेक-आउट सहेजें',
  'attendance.startBreak': 'ब्रेक शुरू करें',
  'attendance.endBreak': 'ब्रेक समाप्त करें',
  'attendance.queueStartBreak': 'ऑफ़लाइन ब्रेक सहेजें',
  'attendance.queueEndBreak': 'ऑफ़लाइन ब्रेक समाप्ति सहेजें',
  'attendance.workingEstimate': 'सर्वर-सिंक लाइव टाइमर',
  'attendance.breakTimer': 'ब्रेक टाइमर',
  'attendance.remaining': 'शेष समय',
  'attendance.overtimeRaw': 'कच्चा ओवरटाइम',
  'attendance.overtimeApproved': 'स्वीकृत ओवरटाइम',
  'attendance.graceLate': 'ग्रेस और विलंब',
  'attendance.upcomingShift': 'आगामी शिफ्ट',
  'attendance.pendingRequests': 'लंबित अनुरोध',
  'attendance.pendingSync': 'सिंक कतार',
  'attendance.verificationChecklist': 'सत्यापन सूची',
  'attendance.quickActions': 'त्वरित विकल्प',
  'attendance.calendar': 'कैलेंडर',
  'attendance.shifts': 'शिफ्ट',
  'attendance.myPolicy': 'मेरी नीति',
  'attendance.requests': 'अनुरोध',
  'attendance.leave': 'अवकाश',
  'attendance.teamHub': 'टीम हब',
  'sync.online': 'ऑनलाइन',
  'sync.offline': 'ऑफ़लाइन',
  'sync.queued': 'स्थानीय कतार में',
  'sync.syncing': 'सिंक हो रहा है',
  'sync.synced': 'सिंक पूर्ण',
  'sync.rejected': 'अस्वीकृत',
  'sync.conflict': 'समीक्षा आवश्यक है',
  'sync.expired': 'साक्ष्य समाप्त',
  'sync.authRequired': 'साइन इन आवश्यक है',
  'permissions.locationDenied': 'लोकेशन अनुमति अस्वीकृत है। जियोफेंस सत्यापन के लिए सेटिंग्स में लोकेशन चालू करें।',
  'permissions.locationServicesOff': 'डिवाइस लोकेशन सेवा (GPS) बंद है।',
  'permissions.locationApproximate': 'अनुमानित लोकेशन मिली है। सटीक जियोफेंस के लिए सटीक GPS चुनें।',
  'permissions.cameraUnavailable': 'इस बिल्ड में कैमरा उपलब्ध नहीं है। अनुमति होने पर फ़ॉलबैक उपयोग करें।',
  'permissions.openSettings': 'सेटिंग्स खोलें',
};

export function translate(
  key: TranslationKey,
  params?: Readonly<Record<string, string | number>>,
  localeOverride?: string,
): string {
  const rawLocale = (localeOverride ?? currentPrefs.locale ?? 'en').toLowerCase();
  const short = rawLocale.split(/[-_]/)[0] ?? 'en';
  let template: string = (short === 'hi' ? HI[key] : undefined) ?? EN[key];
  if (params != null) {
    for (const [k, v] of Object.entries(params)) {
      template = template.replace(new RegExp(`\\{${k}\\}`, 'g'), String(v));
    }
  }
  return template;
}

export function useT(): (key: TranslationKey, params?: Readonly<Record<string, string | number>>) => string {
  const prefs = useDisplayPrefs();
  return (key, params) => translate(key, params, prefs.locale);
}
