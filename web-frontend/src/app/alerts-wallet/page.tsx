'use client';

import React, { Suspense } from 'react';
import { CommandCenter } from '@/components/command-center/CommandCenter';
import { Skeleton } from '@/components/ui/Skeleton';

export default function AlertsWalletPage() {
  // useSearchParams (the ?view= sub-navigation) needs a Suspense boundary in the App Router
  return (
    <Suspense fallback={<div className="mx-auto max-w-7xl p-6"><Skeleton className="h-8 w-72" /></div>}>
      <CommandCenter />
    </Suspense>
  );
}
