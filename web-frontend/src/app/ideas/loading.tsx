import { WorkPageSkeleton } from '@/components/workspace-ui/Skeletons';

/** Shown inside the app shell while the Ideas page code loads; the board is the default view. */
export default function Loading() {
  return <WorkPageSkeleton label="Loading ideas" stats={0} body="board" />;
}
