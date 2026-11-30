import { FeatureList, PageIntro } from '@/components/public/PublicShell';

export default function Page() {
  return (
    <>
      <PageIntro title="Attendance module" text="Attendance and leave for your team, next to the work they do." />
      <FeatureList
        items={[
          ['Check-in and check-out', 'Employees record their day in the workspace timezone.'],
          ['Leave requests', 'Employees ask, managers approve, and the record stays up to date.'],
          ['Employee records', 'Codes, designations, departments, and reporting lines in one place.'],
          ['Your working days', 'Working hours and weekly holidays set for each workspace.'],
        ]}
      />
    </>
  );
}
