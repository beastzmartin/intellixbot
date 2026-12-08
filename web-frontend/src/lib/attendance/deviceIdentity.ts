const STORAGE_KEY = 'atmp.attendance.deviceId.v1';

function generateRandomId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Returns a stable per-browser installation device identifier so Web punches and
 * Trusted Device registrations correlate cleanly across refreshes without relying
 * on fragile IP or User-Agent heuristics.
 */
export function getOrCreateWebDeviceId(): string {
  if (typeof window === 'undefined') return 'web-ssr';
  try {
    const existing = window.localStorage.getItem(STORAGE_KEY);
    if (existing && existing.trim().length >= 8) {
      return existing.trim();
    }
    const created = `web-${generateRandomId()}`;
    window.localStorage.setItem(STORAGE_KEY, created);
    return created;
  } catch {
    return `web-${generateRandomId()}`;
  }
}

export function getWebDeviceLabel(): string {
  if (typeof navigator === 'undefined') return 'Web Browser';
  const ua = navigator.userAgent || '';
  const os = /Mac OS X/i.test(ua)
    ? 'macOS'
    : /Windows/i.test(ua)
      ? 'Windows'
      : /Android/i.test(ua)
        ? 'Android Web'
        : /iPhone|iPad/i.test(ua)
          ? 'iOS Web'
          : /Linux/i.test(ua)
            ? 'Linux'
            : 'Web';
  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /Chrome\//i.test(ua)
      ? 'Chrome'
      : /Firefox\//i.test(ua)
        ? 'Firefox'
        : /Safari\//i.test(ua)
          ? 'Safari'
          : 'Browser';
  return `${browser} on ${os}`;
}

export function getWebAttendanceDeviceHeaders(): Record<string, string> {
  return {
    'X-Device-Id': getOrCreateWebDeviceId(),
  };
}

export function createClientEventId(): string {
  return generateRandomId();
}
