/**
 * Loading-screen settings chosen by the Super Admin (Platform Settings →
 * Loading screen) and served by GET /public/site. The last known copy is
 * kept in localStorage so the right loader shows instantly on the next visit,
 * before the API answers.
 */

export type LoaderStyle = 'BAR' | 'SPINNER' | 'DOTS' | 'LOGO' | 'SKELETON';

export interface LoaderConfig {
  enabled: boolean;
  style: LoaderStyle;
  /** Hex colour; empty means the theme's primary colour. */
  color: string;
  text: string;
  /** Wait this long before showing anything, so fast loads never flash. */
  delayMs: number;
  showLogo: boolean;
  appName: string;
  logoUrl: string;
}

export const LOADER_STYLES: Array<{ value: LoaderStyle; label: string; hint: string }> = [
  { value: 'BAR', label: 'Progress bar', hint: 'A thin bar across the top. The quietest option.' },
  { value: 'SPINNER', label: 'Spinner', hint: 'A ring in the middle of the page.' },
  { value: 'DOTS', label: 'Dots', hint: 'Three pulsing dots.' },
  { value: 'LOGO', label: 'Logo', hint: 'Your logo or initial, gently pulsing.' },
  { value: 'SKELETON', label: 'Page outline', hint: 'Grey shapes where the content will appear.' },
];

export const DEFAULT_LOADER: LoaderConfig = {
  enabled: true,
  style: 'BAR',
  color: '',
  text: '',
  delayMs: 150,
  showLogo: true,
  appName: '',
  logoUrl: '',
};

const STORAGE_KEY = 'atmp.loaderConfig.v1';
const STYLES = new Set(LOADER_STYLES.map((s) => s.value));

/** Turns untrusted input (API or storage) into a safe config. */
export function normalizeLoaderConfig(raw: unknown, site?: { appName?: unknown; logoUrl?: unknown }): LoaderConfig {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const color = typeof o.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(o.color) ? o.color : '';
  const delay = typeof o.delayMs === 'number' && Number.isFinite(o.delayMs) ? Math.min(2000, Math.max(0, Math.round(o.delayMs))) : DEFAULT_LOADER.delayMs;
  const logo = typeof (site?.logoUrl ?? o.logoUrl) === 'string' ? String(site?.logoUrl ?? o.logoUrl) : '';
  return {
    enabled: o.enabled !== false,
    style: typeof o.style === 'string' && STYLES.has(o.style as LoaderStyle) ? (o.style as LoaderStyle) : DEFAULT_LOADER.style,
    color,
    text: typeof o.text === 'string' ? o.text.slice(0, 60) : '',
    delayMs: delay,
    showLogo: o.showLogo !== false,
    appName: typeof (site?.appName ?? o.appName) === 'string' ? String(site?.appName ?? o.appName).slice(0, 80) : '',
    // Only https or same-site logos, never script or data URLs.
    logoUrl: /^(https:\/\/|\/(?!\/))/.test(logo) ? logo : '',
  };
}

export function readCachedLoaderConfig(): LoaderConfig {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEY) : null;
    return raw ? normalizeLoaderConfig(JSON.parse(raw)) : DEFAULT_LOADER;
  } catch {
    return DEFAULT_LOADER;
  }
}

export function cacheLoaderConfig(cfg: LoaderConfig): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(cfg));
  } catch {
    // Storage can be blocked; the API copy is still used for this visit.
  }
}
