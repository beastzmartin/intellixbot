'use client';

import Link from 'next/link';
import { PageIntro, useSite } from '@/components/public/PublicShell';

export default function ContactPage() {
  const site = useSite();
  const rows: Array<[string, React.ReactNode]> = [
    ['Email', site?.supportEmail && <a className="text-primary hover:underline" href={`mailto:${site.supportEmail}`}>{site.supportEmail}</a>],
    ['Phone', site?.contactPhone && <a className="text-primary hover:underline" href={`tel:${site.contactPhone}`}>{site.contactPhone}</a>],
    ['Address', site?.contactAddress],
  ];
  const known = rows.filter(([, v]) => v);
  return (
    <>
      <PageIntro title="Contact" text="Already a customer? Open a request from Support in the app so we can see which workspace it is about." />
      <div className="mx-auto max-w-6xl px-5 pb-20">
        {site && known.length === 0 && <p className="text-muted-foreground">Contact details have not been published yet.</p>}
        <dl className="space-y-4">{known.map(([k, v]) => <div key={k}><dt className="text-sm text-muted-foreground">{k}</dt><dd className="mt-0.5 whitespace-pre-line">{v}</dd></div>)}</dl>
        <Link href="/support" className="mt-8 inline-block font-medium text-primary hover:underline">Open a support request</Link>
      </div>
    </>
  );
}
