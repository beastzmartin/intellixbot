'use client';

import { useParams } from 'next/navigation';
import { AdvancedBuilder } from '@/components/automations/AdvancedBuilder';

export default function AdvancedAutomationPage() {
  const { ruleId } = useParams<{ ruleId: string }>();
  return <AdvancedBuilder key={ruleId} ruleId={ruleId} />;
}
