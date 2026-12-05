import { PageLoader } from '@/components/loading/PageLoader';

/** Shown on every route while it loads; the look is set in Super Admin → Platform Settings. */
export default function Loading() {
  return <PageLoader variant="page" />;
}
