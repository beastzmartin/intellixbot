import { WorkPageSkeleton } from '@/components/workspace-ui/Skeletons';

/** Shown inside the app shell while the Projects page code loads; same width and padding as the page. */
export default function Loading() {
  return <WorkPageSkeleton label="Loading projects" stats={4} body="grid" className="mx-auto max-w-[1440px] px-4 py-5 sm:px-6 lg:px-8" />;
}
