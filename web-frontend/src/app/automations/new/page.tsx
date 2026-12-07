'use client';

import React, { Suspense } from 'react';
import { Skeleton } from '@/components/ui/Skeleton';
import { RuleEditor } from '@/components/automations/RuleEditor';

export default function NewAutomationPage() {
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <RuleEditor ruleId={null} />
    </Suspense>
  );
}
