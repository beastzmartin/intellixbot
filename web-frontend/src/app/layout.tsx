import type { Metadata } from 'next';
import './globals.css';
import { ThemeProvider } from '@/components/theme/ThemeProvider';
import { AuthProvider } from '@/lib/auth/AuthContext';
import { WorkspaceProvider } from '@/lib/workspace/WorkspaceContext';
import { ModuleProvider } from '@/lib/module/ModuleContext';
import { AuthDialogs } from '@/components/auth/AuthDialogs';
import { RealtimeProvider } from '@/lib/realtime/RealtimeProvider';

export const metadata: Metadata = {
  title: 'TaskFlow — Advanced Task & Team Management Platform',
  description: 'Enterprise-grade productivity and collaborative work platform',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen bg-background text-foreground antialiased selection:bg-primary/20 selection:text-primary">
        <ThemeProvider>
          <AuthProvider>
            <WorkspaceProvider>
              <ModuleProvider>
                <RealtimeProvider>{children}</RealtimeProvider>
                <AuthDialogs />
              </ModuleProvider>
            </WorkspaceProvider>
          </AuthProvider>
        </ThemeProvider>
      </body>
    </html>
  );
}
