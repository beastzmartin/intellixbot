/** Presentation rules of the Directory screens. */

import type {DepartmentCard} from '../../api/responses';

/** "Priya Shah · 12 open · 3 overdue": the head, then the work that needs attention. */
export function departmentSubtitle(d: DepartmentCard): string | null {
  const parts: string[] = [];
  const head = d.manager?.displayName;
  if (head != null && head.trim() !== '') {
    parts.push(head);
  } else if (d.code != null && d.code !== '') {
    parts.push(d.code);
  }
  const open = d.taskStats?.pendingTasks;
  const overdue = d.taskStats?.overdueTasks;
  if (open != null && open > 0) {
    parts.push(`${open} open`);
  }
  if (overdue != null && overdue > 0) {
    parts.push(`${overdue} overdue`);
  }
  return parts.length > 0 ? parts.join(' · ') : null;
}
