'use client';

import React, { Suspense } from 'react';
import { useParams } from 'next/navigation';
import { Skeleton } from '@/components/ui/Skeleton';
import { RuleEditor } from '@/components/automations/RuleEditor';

export default function AutomationRulePage() {
  const { ruleId } = useParams<{ ruleId: string }>();
  return (
    <Suspense fallback={<Skeleton className="h-64" />}>
      <RuleEditor key={ruleId} ruleId={ruleId} />
    </Suspense>
  );
}
