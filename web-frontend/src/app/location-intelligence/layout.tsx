'use client';

import React from 'react';
import { ProtectedRoute } from '@/components/auth/ProtectedRoute';
import { AppShell } from '@/components/layout/AppShell';
import { LocationShell } from '@/components/location-intel/LocationShell';

export default function LocationIntelligenceLayout({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute>
      <AppShell>
        <LocationShell>{children}</LocationShell>
      </AppShell>
    </ProtectedRoute>
  );
}
