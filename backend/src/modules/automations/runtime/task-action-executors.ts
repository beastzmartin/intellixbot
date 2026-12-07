import { Injectable, OnModuleInit } from '@nestjs/common';
import { AutomationsService } from '../services/automations.service';
import { CORE_AUTOMATION_CAPABILITIES } from '../foundation/core-capabilities';
import { JsonObject } from '../foundation/workflow-definition';
import { redact } from './redact';
import { AutomationExecutorRegistry, StepContext, StepFailure, StepResult } from './runtime.types';

/**
 * Studio executors for the classic task actions: the same code path, permission and assignment checks as classic
 * rules (`AutomationsService.runStudioAction`). Setting a status, priority or department to a value is idempotent, so
 * a re-send after a lost acknowledgement is safe. Notifying is idempotent too: the step's operation key becomes the
 * notification occurrence key, and the engine keeps one delivery per occurrence, recipient and channel (Part 5A).
 * Assigning (round robin picks again) and commenting are not, so an unknown outcome is held for review.
 */
const IDEMPOTENT = new Set([
  'UPDATE_TASK_STATUS',
  'UPDATE_TASK_PRIORITY',
  'ASSIGN_DEPARTMENT',
  'SEND_NOTIFICATION',
]);

@Injectable()
export class TaskActionExecutorsRegistrar implements OnModuleInit {
  constructor(
    private readonly executors: AutomationExecutorRegistry,
    private readonly automations: AutomationsService,
  ) {}

  onModuleInit() {
    for (const d of CORE_AUTOMATION_CAPABILITIES) {
      if (d.kind !== 'ACTION' || !d.legacyType || d.implementation.state !== 'IMPLEMENTED')
        continue;
      const actionType = d.legacyType;
      this.executors.register(d.key, d.version, {
        idempotentRetry: IDEMPOTENT.has(actionType),
        execute: async (ctx: StepContext): Promise<StepResult> => {
          if (ctx.resource?.type !== 'task')
            throw new StepFailure('ACTION_NEEDS_TASK', 'This step needs a task.', false);
          const result = await this.automations.runStudioAction({
            workspaceId: ctx.workspaceId,
            taskId: ctx.resource.id,
            principalId: ctx.principalId,
            actionType,
            config: ctx.input,
            chainDepth: ctx.chainDepth,
            operationKey: ctx.operationKey,
          });
          return { output: redact((result || {}) as JsonObject) };
        },
      });
    }
  }
}
