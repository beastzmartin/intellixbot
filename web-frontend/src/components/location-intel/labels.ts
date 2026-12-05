/** Plain-language labels for reading flags and device states. */
export function flagText(f: string): string {
  return ({ LOW_ACCURACY: 'low accuracy', IMPOSSIBLE_SPEED: 'impossible jump', MOCKED: 'mock location reported by device', BUFFERED: 'sent late from offline queue' } as Record<string, string>)[f] ?? f.toLowerCase();
}

export function deviceText(s: string): string {
  return (
    ({
      PERMISSION_DENIED: 'Location permission is off on the device',
      SERVICES_OFF: 'Location services are off on the device',
      BACKGROUND_UNAVAILABLE: 'Background location is not available in this app build',
      NO_FIX: 'The device has no location fix',
      OK: 'Working when it last reported',
    } as Record<string, string>)[s] ?? s
  );
}
