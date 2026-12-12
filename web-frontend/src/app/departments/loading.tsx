import { WorkPageSkeleton } from '@/components/workspace-ui/Skeletons';

export default function Loading() {
  return <WorkPageSkeleton label="Loading departments" stats={0} body="grid" className="space-y-6" />;
}
