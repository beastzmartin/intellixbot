'use client';

import { useParams } from 'next/navigation';
import { AutomationBuilder } from '@/components/automations/AutomationBuilder';
import { StudioBuilder } from '@/components/automations/studio/StudioBuilder';

/** Simple mode of the full-screen editor. Classic (legacy engine) rules keep the classic editor, which can move them to Studio. */
export default function EditAutomationPage() {
  const { ruleId } = useParams<{ ruleId: string }>();
  return (
    <StudioBuilder
      key={ruleId}
      ruleId={ruleId}
      initialMode="simple"
      legacyFallback={
        <div className="mx-auto w-full max-w-[1200px] px-4 py-6 sm:px-6">
          <AutomationBuilder ruleId={ruleId} />
        </div>
      }
    />
  );
}
