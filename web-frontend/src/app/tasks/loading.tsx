import { WorkPageSkeleton } from '@/components/workspace-ui/Skeletons';

/** Shown inside the app shell while the Tasks page code loads; shaped like the tasks hub. */
export default function Loading() {
  return <WorkPageSkeleton label="Loading tasks" stats={4} body="list" leading="check" />;
}
