import type { Metadata, Viewport } from 'next';
import localFont from 'next/font/local';
import './globals.css';
import { ThemeProvider } from '@/components/theme/ThemeProvider';
import { AuthProvider } from '@/lib/auth/AuthContext';
import { WorkspaceProvider } from '@/lib/workspace/WorkspaceContext';
import { ModuleProvider } from '@/lib/module/ModuleContext';
import { AuthDialogs } from '@/components/auth/AuthDialogs';
import { RealtimeProvider } from '@/lib/realtime/RealtimeProvider';
import { Suspense } from 'react';
import { LoaderProvider } from '@/components/loading/LoaderProvider';
import { RouteProgress } from '@/components/loading/RouteProgress';
import { ImpersonationBanner } from '@/components/impersonation/ImpersonationBanner';

const ibmPlexSans = localFont({
  src: [
    { path: './fonts/ibm-plex-sans-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './fonts/ibm-plex-sans-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: './fonts/ibm-plex-sans-latin-600-normal.woff2', weight: '600', style: 'normal' },
    { path: './fonts/ibm-plex-sans-latin-700-normal.woff2', weight: '700', style: 'normal' },
  ],
  variable: '--font-sans',
  display: 'swap',
  adjustFontFallback: 'Arial',
  fallback: ['-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'sans-serif'],
});

const jetbrainsMono = localFont({
  src: [
    { path: './fonts/jetbrains-mono-latin-400-normal.woff2', weight: '400', style: 'normal' },
    { path: './fonts/jetbrains-mono-latin-500-normal.woff2', weight: '500', style: 'normal' },
    { path: './fonts/jetbrains-mono-latin-600-normal.woff2', weight: '600', style: 'normal' },
  ],
  variable: '--font-mono',
  display: 'swap',
  adjustFontFallback: false,
  fallback: ['ui-monospace', 'SFMono-Regular', 'Menlo', 'monospace'],
});

export const metadata: Metadata = {
  title: 'IntellixBot — Task & Team Operations',
  description: 'Enterprise-grade productivity and collaborative work platform',
};

export const viewport: Viewport = {
  colorScheme: 'light dark',
};

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('theme');var d=t==='dark'||((!t||t==='system')&&window.matchMedia('(prefers-color-scheme: dark)').matches);var r=document.documentElement;r.setAttribute('data-theme',d?'dark':'light');if(d){r.classList.add('dark');}else{r.classList.remove('dark');}}catch(e){}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="en"
      suppressHydrationWarning
      className={`${ibmPlexSans.variable} ${jetbrainsMono.variable}`}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-background font-sans text-foreground antialiased selection:bg-primary/15 selection:text-foreground">
        <ThemeProvider>
          <LoaderProvider>
          <Suspense fallback={null}>
            <RouteProgress />
          </Suspense>
          <AuthProvider>
            <ImpersonationBanner />
            <WorkspaceProvider>
              <ModuleProvider>
                <RealtimeProvider>{children}</RealtimeProvider>
                <AuthDialogs />
              </ModuleProvider>
            </WorkspaceProvider>
          </AuthProvider>
          </LoaderProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
