'use client';

import { useParams } from 'next/navigation';
import { StudioBuilder } from '@/components/automations/studio/StudioBuilder';

/** The Automation Studio editor (one canvas editor; `/advanced` is kept as an alias for old links). */
export default function AutomationEditorPage() {
  const { ruleId } = useParams<{ ruleId: string }>();
  return <StudioBuilder key={ruleId} ruleId={ruleId} />;
}
