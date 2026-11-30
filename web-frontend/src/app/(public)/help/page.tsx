import { FeatureList, PageIntro } from '@/components/public/PublicShell';

export default function Page() {
  return (
    <>
      <PageIntro title="Help Center" text="Answers to the questions people ask first." />
      <FeatureList
        items={[
          ['How do I join a workspace?', 'Open the invitation you received and sign in with the same email or number. You do not need to buy a plan.'],
          ['How do I sign in?', 'Use your password, a WhatsApp code, an email code, or Google. Every method opens the same account.'],
          ['I cannot sign in', 'Choose “Forgot password” on the sign-in page and verify your email or number.'],
          ['What happens when a plan ends?', 'You keep full access during the grace period. After that the workspace is read-only. Nothing is deleted.'],
          ['Can I change plans?', 'Yes. Open Billing & Subscription in your workspace. Upgrades start when payment is confirmed; downgrades start at the end of the paid period.'],
          ['Who can see my personal workspace?', 'Only you. Workspace owners, administrators, and support cannot open it.'],
          ['How do I contact support?', 'Sign in and open Support, or use the contact page.'],
        ]}
      />
    </>
  );
}
