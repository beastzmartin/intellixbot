/** Human-readable device summary derived from a User-Agent header (display only, never trusted). */
export function describeUserAgent(ua: string | null | undefined): {
  browser: string;
  os: string;
  deviceName: string;
} {
  const s = ua || '';
  const os = /iPhone|iPod/.test(s)
    ? 'iOS'
    : /iPad/.test(s)
      ? 'iPadOS'
      : /Android/.test(s)
        ? 'Android'
        : /Windows/.test(s)
          ? 'Windows'
          : /CrOS/.test(s)
            ? 'ChromeOS'
            : /Mac OS X|Macintosh/.test(s)
              ? 'macOS'
              : /Linux/.test(s)
                ? 'Linux'
                : 'Unknown OS';
  const browser = /Edg(e|A|iOS)?\//.test(s)
    ? 'Edge'
    : /OPR\/|Opera/.test(s)
      ? 'Opera'
      : /SamsungBrowser/.test(s)
        ? 'Samsung Internet'
        : /Firefox\/|FxiOS/.test(s)
          ? 'Firefox'
          : /Chrome\/|CriOS/.test(s)
            ? 'Chrome'
            : /Safari\//.test(s)
              ? 'Safari'
              : 'Unknown browser';
  const model = /iPhone/.test(s)
    ? 'iPhone'
    : /iPad/.test(s)
      ? 'iPad'
      : /Android/.test(s)
        ? /Mobile/.test(s)
          ? 'Android phone'
          : 'Android tablet'
        : os === 'macOS'
          ? 'Mac'
          : os === 'Windows'
            ? 'Windows PC'
            : os === 'Linux' || os === 'ChromeOS'
              ? `${os} computer`
              : 'Unknown device';
  return { browser, os, deviceName: model };
}
