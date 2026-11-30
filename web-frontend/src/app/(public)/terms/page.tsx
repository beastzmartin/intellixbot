'use client';

import { Notice } from '@/components/auth/AuthShell';
import { PageIntro, useSite } from '@/components/public/PublicShell';

/** No legal text is invented here. The approved document is linked from Platform Settings. */
export default function LegalPage() {
  const site = useSite();
  return (
    <>
      <PageIntro title="Terms of Service" />
      <div className="mx-auto max-w-6xl px-5 pb-20">
        {site?.termsUrl ? <a className="font-medium text-primary hover:underline" href={site.termsUrl}>Read the terms of service</a> : <Notice tone="info">The approved terms of service has not been published yet. Contact us if you need it before signing up.</Notice>}
      </div>
    </>
  );
}
