import { FeatureList, PageIntro } from '@/components/public/PublicShell';

export default function Page() {
  return (
    <>
      <PageIntro title="Tasks module" text="Plan work, see who is doing what, and know when it is really finished." />
      <FeatureList
        items={[
          ['See work your way', 'Lists, boards, and a calendar with saved filters and views.'],
          ['Clear ownership', 'Assignees, watchers, departments, and due dates on every task.'],
          ['Nothing is forgotten', 'Reminders in the app and on WhatsApp, and tasks that repeat on a schedule or after completion.'],
          ['Finished means finished', 'Checklists, approvals, proof, and location checks that must pass before a task closes.'],
          ['Connected work', 'Subtasks, dependencies, milestones, and custom fields.'],
          ['Progress you can trust', 'Reports and dashboards calculated from real records.'],
        ]}
      />
    </>
  );
}
