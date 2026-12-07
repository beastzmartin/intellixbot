import { Injectable, OnModuleInit } from '@nestjs/common';
import { AutomationsService } from '../services/automations.service';
import { CORE_AUTOMATION_CAPABILITIES } from '../foundation/core-capabilities';
import { JsonObject } from '../foundation/workflow-definition';
import { redact } from './redact';
import { AutomationExecutorRegistry, StepContext, StepFailure, StepResult } from './runtime.types';

/**
 * Studio executors for the classic task actions: the same code path, permission and assignment checks as classic
 * rules (`AutomationsService.runStudioAction`). Setting a status, priority or department to a value is idempotent, so
 * a re-send after a lost acknowledgement is safe; assigning (round robin picks again), commenting and notifying are
 * not, so an unknown outcome is held for review.
 */
const IDEMPOTENT = new Set(['UPDATE_TASK_STATUS', 'UPDATE_TASK_PRIORITY', 'ASSIGN_DEPARTMENT']);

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
          // A member from an earlier step (e.g. an AI suggestion) is applied exactly like a chosen member, with the
          // same eligibility and assignment-scope checks
          let config = ctx.input;
          if (actionType === 'ASSIGN_USER' && typeof ctx.input.userRef === 'string' && ctx.input.userRef.trim()) {
            const ref = ctx.input.userRef.trim();
            if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(ref))
              throw new StepFailure('ASSIGNEE_INVALID', 'The member from the earlier step is not a person id.', false);
            config = { ...ctx.input, userId: ref, strategy: 'DIRECT' };
            delete config.userRef;
          }
          const result = await this.automations.runStudioAction({
            workspaceId: ctx.workspaceId,
            taskId: ctx.resource.id,
            principalId: ctx.principalId,
            actionType,
            config,
            chainDepth: ctx.chainDepth,
          });
          return { output: redact((result || {}) as JsonObject) };
        },
      });
    }
  }
}
