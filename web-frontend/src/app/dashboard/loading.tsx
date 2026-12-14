import { DashboardPageSkeleton } from '@/components/dashboards/DashboardWidgetShell';

/** Shown inside the app shell while the Dashboard route code loads; mirrors the redesigned layout. */
export default function Loading() {
  return <DashboardPageSkeleton />;
}
