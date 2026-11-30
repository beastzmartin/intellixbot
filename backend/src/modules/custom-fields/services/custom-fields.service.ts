import { EntitlementsService } from '../../saas/core/entitlements.service';
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional, forwardRef } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { DevFallbackStore } from '../../../core/database/dev-fallback.store';
import { OutboxService } from '../../events/services/outbox.service';
import { ProjectAccessService } from '../../projects/services/project-access.service';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import {
  CreateCustomFieldDto,
  SetCustomFieldValueDto,
  UpdateCustomFieldDto,
} from '../dto/custom-field.dto';

const NUMERIC_TYPES = ['NUMBER', 'DECIMAL', 'CURRENCY', 'PERCENTAGE', 'RATING', 'DURATION'];

@Injectable()
export class CustomFieldsService {
  @Optional() @Inject(EntitlementsService) private readonly entitlements?: EntitlementsService;

  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    @Optional() private readonly devStore?: DevFallbackStore,
    @Optional() private readonly outboxService?: OutboxService,
    @Optional()
    @Inject(forwardRef(() => ProjectAccessService))
    private readonly projectAccess?: ProjectAccessService,
  ) {}

  private async assertFieldManagePermission(userId: string, workspaceId: string) {
    const [hasFieldPerm, hasSettingsPerm] = await Promise.all([
      this.authz.can(userId, PermissionKey.CUSTOM_FIELD_MANAGE, { workspaceId }).catch(() => false),
      this.authz.can(userId, PermissionKey.TASK_SETTINGS_FIELDS_MANAGE, { workspaceId }).catch(() => false),
    ]);
    if (!hasFieldPerm && !hasSettingsPerm) {
      throw new ForbiddenException({
        code: 'CUSTOM_FIELD_MANAGE_DENIED',
        message: 'Insufficient permission to manage custom fields.',
      });
    }
  }

  private safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
    if (!raw) return fallback;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return fallback;
    }
  }

  private formatField(field: any) {
    return {
      ...field,
      scopeIds: this.safeJsonParse<string[]>(field.scopeIds, []),
      viewRoleKeys: this.safeJsonParse<string[]>(field.viewRoleKeys, []),
      editRoleKeys: this.safeJsonParse<string[]>(field.editRoleKeys, []),
      parsedConfiguration: this.safeJsonParse<Record<string, any>>(field.configuration, {}),
    };
  }

  /**
   * Safe deterministic arithmetic expression evaluator for FORMULA fields (no eval()).
   * Supports `{fieldKey}` numeric substitution and + - * / () operators.
   */
  evaluateFormulaExpression(
    expression: string | null | undefined,
    variables: Record<string, number>,
  ): number | null {
    if (!expression || !expression.trim()) return null;
    const substituted = expression.replace(/\{([a-zA-Z0-9_\-. ]+)\}/g, (_, key) => {
      const val = variables[key.trim()];
      return Number.isFinite(val) ? String(val) : '0';
    });

    // Strict allowlist check before recursive-descent parse
    if (!/^[0-9+\-*/().\s]+$/.test(substituted)) {
      return null;
    }

    const tokens = substituted.match(/(\d+(?:\.\d+)?|[+\-*/()])/g) || [];
    let pos = 0;

    const parseExpr = (): number => {
      let left = parseTerm();
      while (tokens[pos] === '+' || tokens[pos] === '-') {
        const op = tokens[pos++];
        const right = parseTerm();
        left = op === '+' ? left + right : left - right;
      }
      return left;
    };

    const parseTerm = (): number => {
      let left = parseFactor();
      while (tokens[pos] === '*' || tokens[pos] === '/') {
        const op = tokens[pos++];
        const right = parseFactor();
        if (op === '/') {
          left = right === 0 ? 0 : left / right;
        } else {
          left = left * right;
        }
      }
      return left;
    };

    const parseFactor = (): number => {
      const tok = tokens[pos];
      if (tok === '(') {
        pos++;
        const inner = parseExpr();
        if (tokens[pos] === ')') pos++;
        return inner;
      }
      if (tok === '-') {
        pos++;
        return -parseFactor();
      }
      pos++;
      return parseFloat(tok || '0') || 0;
    };

    try {
      const res = parseExpr();
      return Number.isFinite(res) ? Math.round(res * 100) / 100 : null;
    } catch {
      return null;
    }
  }

  /**
   * Creates a custom field definition in a workspace or project.
   */
  async createCustomField(userId: string, workspaceId: string, dto: CreateCustomFieldDto) {
    await this.assertFieldManagePermission(userId, workspaceId);

    if (dto.projectId) {
      const project = await this.prisma.project.findUnique({
        where: { id: dto.projectId },
        select: { id: true, workspaceId: true },
      });
      if (!project || project.workspaceId !== workspaceId) {
        throw new NotFoundException({ code: 'PROJECT_NOT_FOUND', message: 'Project not found.' });
      }
    }

    if (dto.configuration) {
      try {
        JSON.parse(dto.configuration);
      } catch {
        throw new BadRequestException({ code: 'INVALID_JSON', message: 'Configuration must be valid JSON string.' });
      }
    }

    const existing = await this.prisma.customField.findFirst({
      where: {
        workspaceId,
        name: dto.name.trim(),
        projectId: dto.projectId || null,
      },
    });

    if (existing) {
      throw new ConflictException({
        code: 'FIELD_NAME_EXISTS',
        message: 'A custom field with this name already exists in the selected scope.',
      });
    }

    await this.entitlements?.assertFeature(workspaceId, 'custom_fields');
    await this.entitlements?.assertCapacity(workspaceId, 'custom_fields_max');
    const created = await this.prisma.customField.create({
      data: {
        workspaceId,
        projectId: dto.projectId || null,
        name: dto.name.trim(),
        description: dto.description,
        fieldType: dto.fieldType,
        configuration: dto.configuration,
        defaultValue: dto.defaultValue,
        isRequired: dto.isRequired || false,
        sortOrder: dto.sortOrder || 0,
        scopeType: dto.scopeType || (dto.projectId ? 'PROJECT' : 'WORKSPACE'),
        scopeIds: dto.scopeIds
          ? JSON.stringify(dto.scopeIds)
          : dto.projectId
            ? JSON.stringify([dto.projectId])
            : null,
        visibility: dto.visibility || 'INTERNAL', // Strict internal default
        viewRoleKeys: dto.viewRoleKeys ? JSON.stringify(dto.viewRoleKeys) : null,
        editRoleKeys: dto.editRoleKeys ? JSON.stringify(dto.editRoleKeys) : null,
        includeInExports: dto.includeInExports ?? true,
        showInTaskCard: dto.showInTaskCard ?? false,
        showInQuickCreate: dto.showInQuickCreate ?? true,
        formulaExpression: dto.formulaExpression || null,
      },
    });

    return this.formatField(created);
  }

  /**
   * Lists custom fields in workspace optionally filtered by project/department/taskType/archive/client.
   */
  async listCustomFields(
    userId: string,
    workspaceId: string,
    filters?: {
      projectId?: string;
      departmentId?: string;
      taskType?: string;
      includeArchived?: boolean;
      clientView?: boolean;
    },
  ) {
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, { workspaceId });

    let all: any[];
    try {
      all = await this.prisma.customField.findMany({
        where: {
          workspaceId,
          ...(filters?.includeArchived ? {} : { isArchived: false }),
          ...(filters?.clientView ? { visibility: 'CLIENT_SHARED' } : {}),
          ...(filters?.projectId
            ? { OR: [{ projectId: null }, { projectId: filters.projectId }] }
            : {}),
        },
        orderBy: [{ sortOrder: 'asc' }, { createdAt: 'asc' }],
      });
    } catch (err: any) {
      if (this.devStore?.isDatabaseConnectionError(err)) {
        all = (this.devStore.customFields.get(workspaceId) || []).filter(
          (f) => filters?.includeArchived || !f.isArchived,
        );
      } else {
        throw err;
      }
    }

    const formatted = all.map((f) => this.formatField(f));

    // Apply scoped matching when contextual filters passed
    return formatted.filter((f) => {
      if (f.scopeType === 'WORKSPACE' || !f.scopeIds || f.scopeIds.length === 0) {
        return true;
      }
      if (f.scopeType === 'PROJECT' && filters?.projectId) {
        return f.scopeIds.includes(filters.projectId);
      }
      if (f.scopeType === 'DEPARTMENT' && filters?.departmentId) {
        return f.scopeIds.includes(filters.departmentId);
      }
      if (f.scopeType === 'TASK_TYPE' && filters?.taskType) {
        return f.scopeIds.includes(filters.taskType);
      }
      // Show all definitions when no context filter narrows scope (e.g. Task Settings editor)
      return !filters?.projectId && !filters?.departmentId && !filters?.taskType;
    });
  }

  /**
   * Updates custom field definition safely (checks data preservation on fieldType change).
   */
  async updateCustomField(userId: string, fieldId: string, dto: UpdateCustomFieldDto) {
    const field = await this.prisma.customField.findUnique({ where: { id: fieldId } });
    if (!field) {
      throw new NotFoundException({ code: 'CUSTOM_FIELD_NOT_FOUND', message: 'Custom field not found.' });
    }

    await this.assertFieldManagePermission(userId, field.workspaceId);

    if (dto.fieldType && dto.fieldType !== field.fieldType && !dto.forceTypeChange) {
      const valueCount = await this.prisma.taskCustomFieldValue.count({
        where: { customFieldId: fieldId },
      });
      const safeCompatible =
        (field.fieldType === 'TEXT' && dto.fieldType === 'LONG_TEXT') ||
        (field.fieldType === 'LONG_TEXT' && dto.fieldType === 'TEXT') ||
        (field.fieldType === 'NUMBER' && dto.fieldType === 'DECIMAL') ||
        (field.fieldType === 'CHECKBOX' && dto.fieldType === 'BOOLEAN_YES_NO') ||
        (field.fieldType === 'BOOLEAN_YES_NO' && dto.fieldType === 'CHECKBOX');

      if (valueCount > 0 && !safeCompatible) {
        throw new BadRequestException({
          code: 'UNSAFE_FIELD_TYPE_CONVERSION',
          message: `Cannot convert field "${field.name}" from ${field.fieldType} to ${dto.fieldType} while ${valueCount} task value(s) exist unless confirmed.`,
          existingValueCount: valueCount,
        });
      }
    }

    const updated = await this.prisma.customField.update({
      where: { id: fieldId },
      data: {
        name: dto.name !== undefined ? dto.name.trim() : undefined,
        description: dto.description,
        ...(dto.fieldType !== undefined ? { fieldType: dto.fieldType } : {}),
        configuration: dto.configuration,
        defaultValue: dto.defaultValue,
        isRequired: dto.isRequired,
        sortOrder: dto.sortOrder,
        ...(dto.scopeType !== undefined ? { scopeType: dto.scopeType } : {}),
        ...(dto.scopeIds !== undefined ? { scopeIds: JSON.stringify(dto.scopeIds) } : {}),
        ...(dto.visibility !== undefined ? { visibility: dto.visibility } : {}),
        ...(dto.viewRoleKeys !== undefined ? { viewRoleKeys: JSON.stringify(dto.viewRoleKeys) } : {}),
        ...(dto.editRoleKeys !== undefined ? { editRoleKeys: JSON.stringify(dto.editRoleKeys) } : {}),
        ...(dto.includeInExports !== undefined ? { includeInExports: dto.includeInExports } : {}),
        ...(dto.showInTaskCard !== undefined ? { showInTaskCard: dto.showInTaskCard } : {}),
        ...(dto.showInQuickCreate !== undefined ? { showInQuickCreate: dto.showInQuickCreate } : {}),
        ...(dto.formulaExpression !== undefined ? { formulaExpression: dto.formulaExpression } : {}),
      },
    });

    return this.formatField(updated);
  }

  /**
   * Soft-archives a custom field while preserving historical task values intact.
   */
  async archiveCustomField(userId: string, fieldId: string) {
    const field = await this.prisma.customField.findUnique({ where: { id: fieldId } });
    if (!field) {
      throw new NotFoundException({ code: 'CUSTOM_FIELD_NOT_FOUND', message: 'Custom field not found.' });
    }
    await this.assertFieldManagePermission(userId, field.workspaceId);

    const updated = await this.prisma.customField.update({
      where: { id: fieldId },
      data: { isArchived: true, archivedAt: new Date() },
    });
    return this.formatField(updated);
  }

  /**
   * Restores a previously archived custom field along with all preserved task values.
   */
  async restoreCustomField(userId: string, fieldId: string) {
    const field = await this.prisma.customField.findUnique({ where: { id: fieldId } });
    if (!field) {
      throw new NotFoundException({ code: 'CUSTOM_FIELD_NOT_FOUND', message: 'Custom field not found.' });
    }
    await this.assertFieldManagePermission(userId, field.workspaceId);

    const updated = await this.prisma.customField.update({
      where: { id: fieldId },
      data: { isArchived: false, archivedAt: null },
    });
    return this.formatField(updated);
  }

  /**
   * Deletes custom field and associated task values permanently.
   */
  async deleteCustomField(userId: string, fieldId: string) {
    const field = await this.prisma.customField.findUnique({
      where: { id: fieldId },
    });

    if (!field) {
      throw new NotFoundException({ code: 'CUSTOM_FIELD_NOT_FOUND', message: 'Custom field not found.' });
    }

    await this.assertFieldManagePermission(userId, field.workspaceId);

    await this.prisma.customField.delete({ where: { id: fieldId } });

    return { success: true, message: 'Custom field and its values deleted.' };
  }

  /**
   * Validates custom field value strictly according to fieldType & configuration.
   */
  validateValueForField(field: any, rawValue: string) {
    const trimmed = rawValue.trim();
    if (trimmed === '') {
      if (field.isRequired) {
        throw new BadRequestException({
          code: 'CUSTOM_FIELD_REQUIRED',
          message: `Field "${field.name}" is required.`,
        });
      }
      return;
    }

    if (NUMERIC_TYPES.includes(field.fieldType)) {
      const num = Number(trimmed);
      if (Number.isNaN(num)) {
        throw new BadRequestException({
          code: 'INVALID_NUMBER_VALUE',
          message: `Field "${field.name}" expects a numeric value.`,
        });
      }
      if (field.fieldType === 'PERCENTAGE' && (num < 0 || num > 100)) {
        throw new BadRequestException({
          code: 'INVALID_PERCENTAGE_VALUE',
          message: `Field "${field.name}" percentage must be between 0 and 100.`,
        });
      }
      if (field.fieldType === 'RATING' && (num < 0 || num > 10)) {
        throw new BadRequestException({
          code: 'INVALID_RATING_VALUE',
          message: `Field "${field.name}" rating must be between 0 and 10.`,
        });
      }
    }

    if (field.fieldType === 'EMAIL' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      throw new BadRequestException({
        code: 'INVALID_EMAIL_VALUE',
        message: `Field "${field.name}" must be a valid email address.`,
      });
    }

    if (field.fieldType === 'URL' && !/^https?:\/\/\S+$/i.test(trimmed)) {
      throw new BadRequestException({
        code: 'INVALID_URL_VALUE',
        message: `Field "${field.name}" must start with http:// or https://.`,
      });
    }

    if ((field.fieldType === 'DATE' || field.fieldType === 'DATETIME') && Number.isNaN(Date.parse(trimmed))) {
      throw new BadRequestException({
        code: 'INVALID_DATE_VALUE',
        message: `Field "${field.name}" must be a valid date/time string.`,
      });
    }

    if (field.fieldType === 'CHECKBOX' || field.fieldType === 'BOOLEAN_YES_NO') {
      if (!['true', 'false', 'yes', 'no', '1', '0'].includes(trimmed.toLowerCase())) {
        throw new BadRequestException({
          code: 'INVALID_BOOLEAN_VALUE',
          message: `Field "${field.name}" expects boolean true/false or yes/no.`,
        });
      }
    }

    if (field.fieldType === 'SINGLE_SELECT' || field.fieldType === 'MULTI_SELECT') {
      const cfg = this.safeJsonParse<{ options?: Array<string | { value: string; label?: string }> }>(
        field.configuration,
        {},
      );
      if (Array.isArray(cfg.options) && cfg.options.length > 0) {
        const validOpts = new Set(cfg.options.map((o) => (typeof o === 'string' ? o : o.value)));
        if (field.fieldType === 'SINGLE_SELECT' && !validOpts.has(trimmed)) {
          throw new BadRequestException({
            code: 'INVALID_SELECT_OPTION',
            message: `Invalid option "${trimmed}" for field "${field.name}".`,
          });
        }
        if (field.fieldType === 'MULTI_SELECT') {
          const parsed = this.safeJsonParse<string[]>(trimmed, trimmed.split(',').map((s) => s.trim()));
          for (const v of parsed) {
            if (v && !validOpts.has(v)) {
              throw new BadRequestException({
                code: 'INVALID_MULTI_SELECT_OPTION',
                message: `Invalid option "${v}" for field "${field.name}".`,
              });
            }
          }
        }
      }
    }
  }

  /**
   * Lists custom field values for a specific task.
   */
  async getTaskFieldValues(userId: string, taskId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_READ, {
        workspaceId: devTask.workspaceId,
      });
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'view');
      }
      return devTask.customValues || [];
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, workspaceId: true, projectId: true, deletedAt: true },
    });
    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }
    await this.authz.assertPermission(userId, PermissionKey.TASK_READ, {
      workspaceId: task.workspaceId,
    });
    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'view');
    }
    return this.prisma.taskCustomFieldValue.findMany({
      where: { taskId },
      include: { customField: true },
    });
  }

  /**
   * Validates and sets a custom field value on a task (supports devStore + Prisma).
   */
  async setTaskFieldValue(userId: string, taskId: string, fieldId: string, dto: SetCustomFieldValueDto) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, {
        workspaceId: devTask.workspaceId,
      });
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'create_edit_tasks');
      }
      const wsFields = this.devStore.customFields.get(devTask.workspaceId) || [];
      const field = wsFields.find((f: any) => f.id === fieldId);
      if (!field || field.isArchived) {
        throw new NotFoundException({ code: 'CUSTOM_FIELD_NOT_FOUND', message: 'Custom field not found or archived.' });
      }
      this.validateValueForField(field, dto.value);
      const existing = (devTask.customValues || []).find((v: any) => v.customFieldId === fieldId);
      const prevVal = existing?.value ?? null;
      const valObj = existing || {
        id: this.devStore.nextId('cfv'),
        workspaceId: devTask.workspaceId,
        taskId,
        customFieldId: fieldId,
        customField: field,
        createdAt: new Date(),
      };
      valObj.value = dto.value;
      valObj.updatedAt = new Date();
      devTask.customValues = [
        ...(devTask.customValues || []).filter((v: any) => v.customFieldId !== fieldId),
        valObj,
      ];
      devTask.version = (devTask.version || 1) + 1;
      devTask.updatedAt = new Date();
      if (prevVal !== dto.value) {
        const list = this.devStore.taskActivities.get(taskId) || [];
        list.unshift({
          id: this.devStore.nextId('tact'),
          workspaceId: devTask.workspaceId,
          taskId,
          actorId: userId,
          activityType: 'task.custom_field.updated',
          changedField: `customField:${field.name}`,
          previousValue: prevVal,
          newValue: dto.value,
          createdAt: new Date(),
        });
        this.devStore.taskActivities.set(taskId, list);
      }
      await this.outboxService
        ?.recordEvent({
          eventType: 'task.updated',
          workspaceId: devTask.workspaceId,
          resourceType: 'task',
          resourceId: taskId,
          resourceVersion: devTask.version,
          data: { taskId, customFieldId: fieldId },
        })
        .catch(() => null);
      return valObj;
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, workspaceId: true, projectId: true, deletedAt: true },
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, {
      workspaceId: task.workspaceId,
    });
    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }

    const field = await this.prisma.customField.findUnique({
      where: { id: fieldId },
    });

    if (!field || field.workspaceId !== task.workspaceId || (field as any).isArchived) {
      throw new NotFoundException({ code: 'CUSTOM_FIELD_NOT_FOUND', message: 'Custom field not found or archived.' });
    }

    const editRoleKeys = this.safeJsonParse<string[]>((field as any).editRoleKeys, []);
    if (editRoleKeys.length > 0) {
      const membership = await this.prisma.workspaceMembership.findUnique({
        where: { workspaceId_userId: { workspaceId: task.workspaceId, userId } },
        include: { role: true },
      });
      const roleKey = membership?.role?.key;
      if (roleKey !== 'OWNER' && (!roleKey || !editRoleKeys.includes(roleKey))) {
        throw new ForbiddenException({
          code: 'CUSTOM_FIELD_EDIT_RESTRICTED',
          message: `Your role (${roleKey || 'UNKNOWN'}) is not permitted to edit "${field.name}".`,
        });
      }
    }

    this.validateValueForField(field, dto.value);

    const existingRow = await this.prisma.taskCustomFieldValue.findUnique({
      where: { taskId_customFieldId: { taskId, customFieldId: fieldId } },
    });

    const valueRecord = await this.prisma.taskCustomFieldValue.upsert({
      where: { taskId_customFieldId: { taskId, customFieldId: fieldId } },
      update: { value: dto.value },
      create: {
        workspaceId: task.workspaceId,
        taskId,
        customFieldId: fieldId,
        value: dto.value,
      },
      include: { customField: true },
    });

    await this.prisma.task.update({ where: { id: taskId }, data: { version: { increment: 1 } } }).catch(() => null);
    if ((existingRow?.value ?? null) !== dto.value) {
      await this.prisma.taskActivity
        .create({
          data: {
            workspaceId: task.workspaceId,
            taskId,
            actorId: userId,
            activityType: 'task.custom_field.updated',
            changedField: `customField:${field.name}`,
            previousValue: existingRow?.value ?? null,
            newValue: dto.value,
          },
        })
        .catch(() => null);
    }
    await this.outboxService
      ?.recordEvent({
        eventType: 'task.updated',
        workspaceId: task.workspaceId,
        resourceType: 'task',
        resourceId: taskId,
        resourceVersion: 1,
        data: { taskId, customFieldId: fieldId },
      })
      .catch(() => null);

    return valueRecord;
  }

  /**
   * Clears a custom field value on a task.
   */
  async deleteTaskFieldValue(userId: string, taskId: string, fieldId: string) {
    const devTask = this.devStore?.tasks.get(taskId);
    if (devTask && this.devStore?.isDevModeActive()) {
      await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, {
        workspaceId: devTask.workspaceId,
      });
      if (devTask.projectId && this.projectAccess) {
        await this.projectAccess.assertProjectAction(userId, devTask.projectId, 'create_edit_tasks');
      }
      devTask.customValues = (devTask.customValues || []).filter((v: any) => v.customFieldId !== fieldId);
      devTask.version = (devTask.version || 1) + 1;
      devTask.updatedAt = new Date();
      return { success: true, message: 'Custom field value removed from task.' };
    }

    const task = await this.prisma.task.findUnique({
      where: { id: taskId },
      select: { id: true, workspaceId: true, projectId: true, deletedAt: true },
    });

    if (!task || task.deletedAt) {
      throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    }

    await this.authz.assertPermission(userId, PermissionKey.TASK_UPDATE, {
      workspaceId: task.workspaceId,
    });
    if (task.projectId && this.projectAccess) {
      await this.projectAccess.assertProjectAction(userId, task.projectId, 'create_edit_tasks');
    }

    await this.prisma.taskCustomFieldValue.deleteMany({
      where: { taskId, customFieldId: fieldId },
    });
    await this.prisma.task.update({ where: { id: taskId }, data: { version: { increment: 1 } } }).catch(() => null);

    return { success: true, message: 'Custom field value removed from task.' };
  }
}
