'use client';

import React from 'react';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { AppShell } from '@/components/layout/AppShell';
import { useWorkspace } from '@/lib/workspace/WorkspaceContext';

function Frame({ children }: { children: React.ReactNode }) {
  const { isExternalClientOnly } = useWorkspace();
  // External clients have no internal navigation
  return isExternalClientOnly ? (
    <main className="mx-auto min-h-screen w-full max-w-5xl bg-background p-5 text-foreground md:p-8">{children}</main>
  ) : (
    <AppShell>{children}</AppShell>
  );
}

export default function AccountLayout({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute>
      <Frame>{children}</Frame>
    </ProtectedRoute>
  );
}
