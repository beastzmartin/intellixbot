'use client';

import { useParams } from 'next/navigation';
import { AutomationBuilder } from '@/components/automations/AutomationBuilder';

export default function EditAutomationPage() {
  const { ruleId } = useParams<{ ruleId: string }>();
  return <AutomationBuilder key={ruleId} ruleId={ruleId} />;
}
