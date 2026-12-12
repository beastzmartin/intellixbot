/**
 * Shared building blocks for the work pages (Tasks, Ideas, Projects, Departments).
 * See docs/audits/PREMIUM_UI_TASKS_IDEAS_PROJECTS_DEPARTMENTS_UPGRADE_PROMPT.md §2.
 */
export { PageHeader } from './PageHeader';
export { StatStrip, type StatItem } from './StatStrip';
export { ViewSwitcher, type ViewOption } from './ViewSwitcher';
export { FilterBar, type ActiveFilter } from './FilterBar';
export { EntityRow } from './EntityRow';
export { StatusDot, StatusPill } from './StatusPill';
export { AvatarStack, type StackPerson } from './AvatarStack';
export { DueLabel } from './DueLabel';
export { ProgressBar } from './ProgressBar';
export {
  PageHeaderSkeleton,
  StatStripSkeleton,
  FilterBarSkeleton,
  ListSkeleton,
  CardGridSkeleton,
  BoardSkeleton,
  TabsSkeleton,
  WorkPageSkeleton,
  DetailPageSkeleton,
} from './Skeletons';
