import { BadRequestException } from '@nestjs/common';

/**
 * Validation of the `dependencies` array sent with a task-create request.
 *
 * Before this helper the create path dropped unknown, deleted or cross-workspace
 * task references without telling the caller, and never checked for cycles
 * (the standalone POST /tasks/:id/dependencies endpoint did). The new task has
 * no edges yet, so a cycle can only form when a task it blocks already reaches
 * (through blocking edges) a task it is blocked by.
 */

export type CreateDependencyDirection = 'BLOCKED_BY' | 'BLOCKING' | 'RELATED_TO';

export interface CreateDependencyInput {
  taskId: string;
  direction?: CreateDependencyDirection;
  lagHours?: number;
}

export interface NormalizedCreateDependency {
  taskId: string;
  direction: CreateDependencyDirection;
  lagHours: number;
}

export interface DependencyEdge {
  predecessorTaskId: string;
  successorTaskId: string;
  dependencyType?: string | null;
}

/** Drops exact duplicates and rejects a task listed with two different directions. */
export function normalizeCreateDependencies(
  deps: CreateDependencyInput[] | null | undefined,
): NormalizedCreateDependency[] {
  if (!deps || deps.length === 0) return [];
  const byTask = new Map<string, NormalizedCreateDependency>();
  for (const dep of deps) {
    const taskId = typeof dep?.taskId === 'string' ? dep.taskId.trim() : '';
    if (!taskId) continue;
    const direction: CreateDependencyDirection = dep.direction ?? 'BLOCKED_BY';
    const lagHours = Number.isFinite(dep.lagHours)
      ? Math.max(0, Math.trunc(dep.lagHours as number))
      : 0;
    const existing = byTask.get(taskId);
    if (existing && existing.direction !== direction) {
      throw new BadRequestException({
        code: 'DEPENDENCY_CYCLE_DETECTED',
        message: 'A task cannot be both blocking and blocked by the new task.',
        field: 'dependencies',
      });
    }
    byTask.set(taskId, {
      taskId,
      direction,
      lagHours: Math.max(existing?.lagHours ?? 0, lagHours),
    });
  }
  return Array.from(byTask.values());
}

/** Edge types that order work. RELATED_TO links never create a blocking cycle. */
export function isBlockingEdge(edge: DependencyEdge): boolean {
  return (edge.dependencyType ?? 'BLOCKS') !== 'RELATED_TO';
}

/**
 * Returns true when linking the new task would close a loop: some task the new
 * task blocks already leads (via blocking edges) to a task that blocks it.
 * `loadSuccessors` returns the outgoing blocking edges of the given task ids.
 */
export async function createWouldCloseCycle(
  deps: NormalizedCreateDependency[],
  loadSuccessors: (taskIds: string[]) => Promise<DependencyEdge[]>,
  maxNodes = 5000,
): Promise<boolean> {
  const predecessors = new Set(
    deps.filter((d) => d.direction === 'BLOCKED_BY').map((d) => d.taskId),
  );
  const successors = deps.filter((d) => d.direction === 'BLOCKING').map((d) => d.taskId);
  if (predecessors.size === 0 || successors.length === 0) return false;

  const visited = new Set<string>();
  let frontier = successors;
  while (frontier.length > 0) {
    const next: string[] = [];
    for (const id of frontier) {
      if (predecessors.has(id)) return true;
      if (!visited.has(id)) {
        visited.add(id);
        next.push(id);
      }
    }
    if (next.length === 0) break;
    if (visited.size > maxNodes) {
      throw new BadRequestException({
        code: 'DEPENDENCY_GRAPH_TOO_LARGE',
        message:
          'The dependency chain is too long to verify. Add these dependencies after creating the task.',
        field: 'dependencies',
      });
    }
    const edges = await loadSuccessors(next);
    frontier = edges
      .filter(isBlockingEdge)
      .map((e) => e.successorTaskId)
      .filter((id) => !visited.has(id));
  }
  return false;
}

export function dependencyCycleError(): BadRequestException {
  return new BadRequestException({
    code: 'DEPENDENCY_CYCLE_DETECTED',
    message: 'These dependencies would create a circular dependency loop.',
    field: 'dependencies',
  });
}

export function invalidDependencyTaskError(taskId: string): BadRequestException {
  return new BadRequestException({
    code: 'INVALID_DEPENDENCY_TASK',
    message: `Dependency task ${taskId} was not found in this workspace.`,
    field: 'dependencies',
  });
}
