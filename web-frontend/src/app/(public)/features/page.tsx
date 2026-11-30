import { FeatureList, PageIntro } from '@/components/public/PublicShell';

export default function Page() {
  return (
    <>
      <PageIntro title="Features" text="What each workspace can use depends on its plan and on the modules its owner turns on." />
      <FeatureList
        items={[
          ['Tasks', 'Lists, boards, calendar, priorities, recurring work, reminders, and dependencies.'],
          ['Projects', 'Members, milestones, files, discussions, progress, and project templates.'],
          ['Checklists and templates', 'Reusable steps and task templates for work that repeats.'],
          ['Approvals', 'Review steps before work counts as complete.'],
          ['Completion proof and location', 'Ask for photos, files, notes, or a location check before a task can be closed.'],
          ['Automations', 'Rules that act when something changes.'],
          ['Time tracking', 'Timers and manual entries, with approval where you need it.'],
          ['Reports', 'Saved reports, scheduled delivery, and exports.'],
          ['Clients', 'A separate portal where clients see only what you share.'],
          ['People', 'Employees, departments, roles, and permissions for each person.'],
          ['Attendance and leave', 'Daily attendance, leave requests, and team records.'],
          ['Secure sign-in', 'Password, WhatsApp code, email code, or Google, with two-factor authentication.'],
        ]}
      />
    </>
  );
}
