'use client';

import { PageIntro, useSite } from '@/components/public/PublicShell';

export default function AboutPage() {
  const site = useSite();
  return (
    <>
      <PageIntro title={`About ${site?.appName || 'us'}`} />
      <p className="mx-auto max-w-6xl whitespace-pre-line px-5 pb-20 leading-relaxed text-muted-foreground">{site?.aboutText || 'One platform for tasks, attendance, people, and client work.'}</p>
    </>
  );
}
