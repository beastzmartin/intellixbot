import { DetailPageSkeleton } from '@/components/workspace-ui/Skeletons';

/** Own boundary so opening a task doesn't flash the tasks-list skeleton from the parent route. */
export default function Loading() {
  return <DetailPageSkeleton label="Loading task" />;
}
