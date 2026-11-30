import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsIn,
  IsArray,
  IsInt,
  IsBoolean,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';

export class ApprovalRuleConditionDto {
  @ApiProperty({ description: 'Target field name e.g. priority, departmentId, estimatedMinutes, durationSeconds' })
  @IsString()
  @IsNotEmpty()
  field!: string;

  @ApiProperty({
    description: 'Operator',
    enum: [
      'EQUALS',
      'NOT_EQUALS',
      'CONTAINS',
      'NOT_CONTAINS',
      'GREATER_THAN',
      'LESS_THAN',
      'IS_EMPTY',
      'IS_NOT_EMPTY',
      'IN',
      'NOT_IN',
    ],
  })
  @IsIn([
    'EQUALS',
    'NOT_EQUALS',
    'CONTAINS',
    'NOT_CONTAINS',
    'GREATER_THAN',
    'LESS_THAN',
    'IS_EMPTY',
    'IS_NOT_EMPTY',
    'IN',
    'NOT_IN',
  ])
  operator!: string;

  @ApiPropertyOptional({ description: 'Comparison value' })
  @IsOptional()
  value?: any;
}

export class ApprovalStageDto {
  @ApiProperty({ description: 'Stage index starting from 1', default: 1 })
  @IsInt()
  @Min(1)
  stageIndex!: number;

  @ApiProperty({ description: 'Stage title e.g. Manager Review, Technical Signoff' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiProperty({
    description: 'Approver resolution type',
    enum: [
      'SPECIFIC_USER',
      'REPORTING_MANAGER',
      'DEPARTMENT_HEAD',
      'DEPARTMENT_MANAGER',
      'PROJECT_OWNER',
      'PROJECT_MANAGER',
      'WORKSPACE_OWNER',
      'WORKSPACE_ADMIN',
      'ROLE',
      'CLIENT',
      'CUSTOM_GROUP',
    ],
    default: 'REPORTING_MANAGER',
  })
  @IsIn([
    'SPECIFIC_USER',
    'REPORTING_MANAGER',
    'DEPARTMENT_HEAD',
    'DEPARTMENT_MANAGER',
    'PROJECT_OWNER',
    'PROJECT_MANAGER',
    'WORKSPACE_OWNER',
    'WORKSPACE_ADMIN',
    'ROLE',
    'CLIENT',
    'CUSTOM_GROUP',
  ])
  approverType!: string;

  @ApiPropertyOptional({ description: 'Target user UUID if approverType is SPECIFIC_USER' })
  @IsOptional()
  @IsString()
  approverId?: string;

  @ApiPropertyOptional({ description: 'Target role key if approverType is ROLE' })
  @IsOptional()
  @IsString()
  roleKey?: string;

  @ApiPropertyOptional({
    description: 'Stage policy: ANY_ONE (any 1 approves), ALL_MUST_APPROVE, MINIMUM_COUNT',
    enum: ['ANY_ONE', 'ALL_MUST_APPROVE', 'MINIMUM_COUNT'],
    default: 'ANY_ONE',
  })
  @IsOptional()
  @IsIn(['ANY_ONE', 'ALL_MUST_APPROVE', 'MINIMUM_COUNT'])
  policy?: 'ANY_ONE' | 'ALL_MUST_APPROVE' | 'MINIMUM_COUNT';

  @ApiPropertyOptional({ description: 'Minimum number of approvals required if MINIMUM_COUNT', default: 1 })
  @IsOptional()
  @IsInt()
  @Min(1)
  minApprovals?: number;

  @ApiPropertyOptional({ description: 'Stage deadline in hours', default: 48 })
  @IsOptional()
  @IsInt()
  @Min(1)
  deadlineHours?: number;

  @ApiPropertyOptional({ description: 'Whether comments are mandatory on decision', default: false })
  @IsOptional()
  @IsBoolean()
  mandatoryComments?: boolean;

  @ApiPropertyOptional({ description: 'Whether proof/evidence is mandatory for this stage', default: false })
  @IsOptional()
  @IsBoolean()
  proofRequired?: boolean;

  @ApiPropertyOptional({ description: 'Optional conditional rules string (JSON) for executing this stage' })
  @IsOptional()
  @IsString()
  conditions?: string;
}

export class CreateApprovalWorkflowDto {
  @ApiProperty({ description: 'Workflow name e.g. Standard Task Completion Approval' })
  @IsString()
  @IsNotEmpty()
  name!: string;

  @ApiPropertyOptional({ description: 'Workflow description' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({
    description: 'Module',
    enum: ['TASK', 'PROJECT', 'MILESTONE', 'TIME_TRACKING', 'ATTENDANCE', 'CLIENT', 'GENERAL'],
    default: 'TASK',
  })
  @IsOptional()
  @IsIn(['TASK', 'PROJECT', 'MILESTONE', 'TIME_TRACKING', 'ATTENDANCE', 'CLIENT', 'GENERAL'])
  module?: string;

  @ApiPropertyOptional({
    description: 'Trigger event e.g. TASK_COMPLETION, TASK_CREATION, STATUS_CHANGE, DEADLINE_EXTENSION',
    default: 'TASK_COMPLETION',
  })
  @IsOptional()
  @IsString()
  triggerEvent?: string;

  @ApiPropertyOptional({ description: 'Workflow status: ACTIVE, INACTIVE, DRAFT', default: 'ACTIVE' })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE', 'DRAFT'])
  status?: string;

  @ApiPropertyOptional({ description: 'Whether this is the default workflow for the module', default: false })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @ApiPropertyOptional({ description: 'Matching priority (higher evaluated first)', default: 0 })
  @IsOptional()
  @IsInt()
  priority?: number;

  @ApiPropertyOptional({ description: 'Applicable department UUIDs (JSON array string or array)' })
  @IsOptional()
  scopeDepartmentIds?: string[] | string;

  @ApiPropertyOptional({ description: 'Applicable project UUIDs (JSON array string or array)' })
  @IsOptional()
  scopeProjectIds?: string[] | string;

  @ApiPropertyOptional({ description: 'Applicable employee UUIDs (JSON array string or array)' })
  @IsOptional()
  scopeEmployeeIds?: string[] | string;

  @ApiPropertyOptional({ description: 'Rule matching conditions', type: [ApprovalRuleConditionDto] })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ApprovalRuleConditionDto)
  conditions?: ApprovalRuleConditionDto[];

  @ApiPropertyOptional({ description: 'Task status UUID that triggers this approval workflow' })
  @IsOptional()
  @IsString()
  triggerStatusId?: string;

  @ApiPropertyOptional({ description: 'Task status UUID to transition to when fully approved' })
  @IsOptional()
  @IsString()
  approvedStatusId?: string;

  @ApiPropertyOptional({ description: 'Task status UUID to transition to when rejected' })
  @IsOptional()
  @IsString()
  rejectedStatusId?: string;

  @ApiPropertyOptional({ description: 'Automatically mark source record complete on final approval', default: true })
  @IsOptional()
  @IsBoolean()
  autoCompleteAction?: boolean;

  @ApiPropertyOptional({ description: 'Rejection action e.g. REOPEN_TASK, SET_STATUS, ARCHIVE' })
  @IsOptional()
  @IsString()
  rejectionAction?: string;

  @ApiPropertyOptional({
    description: 'Resubmission behavior: CURRENT_STAGE or FIRST_STAGE',
    default: 'CURRENT_STAGE',
  })
  @IsOptional()
  @IsIn(['CURRENT_STAGE', 'FIRST_STAGE'])
  resubmissionMode?: string;

  @ApiPropertyOptional({ description: 'Allow self-approval if approver equals requester', default: false })
  @IsOptional()
  @IsBoolean()
  allowSelfApproval?: boolean;

  @ApiPropertyOptional({ description: 'Default deadline in hours', default: 48 })
  @IsOptional()
  @IsInt()
  @Min(1)
  deadlineHours?: number;

  @ApiPropertyOptional({ description: 'Escalation rules JSON string' })
  @IsOptional()
  @IsString()
  escalationRules?: string;

  @ApiProperty({ description: 'Stages array', type: [ApprovalStageDto] })
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ApprovalStageDto)
  stages!: ApprovalStageDto[];
}

export class UpdateApprovalWorkflowDto {
  @ApiPropertyOptional({ description: 'Workflow name' })
  @IsOptional()
  @IsString()
  name?: string;

  @ApiPropertyOptional({ description: 'Workflow description' })
  @IsOptional()
  @IsString()
  description?: string;

  @ApiPropertyOptional({ description: 'Module' })
  @IsOptional()
  @IsIn(['TASK', 'PROJECT', 'MILESTONE', 'TIME_TRACKING', 'ATTENDANCE', 'CLIENT', 'GENERAL'])
  module?: string;

  @ApiPropertyOptional({ description: 'Trigger event' })
  @IsOptional()
  @IsString()
  triggerEvent?: string;

  @ApiPropertyOptional({ description: 'Workflow status' })
  @IsOptional()
  @IsIn(['ACTIVE', 'INACTIVE', 'DRAFT', 'ARCHIVED'])
  status?: string;

  @ApiPropertyOptional({ description: 'Is default' })
  @IsOptional()
  @IsBoolean()
  isDefault?: boolean;

  @ApiPropertyOptional({ description: 'Matching priority' })
  @IsOptional()
  @IsInt()
  priority?: number;

  @ApiPropertyOptional({ description: 'Scope departments' })
  @IsOptional()
  scopeDepartmentIds?: string[] | string;

  @ApiPropertyOptional({ description: 'Scope projects' })
  @IsOptional()
  scopeProjectIds?: string[] | string;

  @ApiPropertyOptional({ description: 'Scope employees' })
  @IsOptional()
  scopeEmployeeIds?: string[] | string;

  @ApiPropertyOptional({ description: 'Matching conditions' })
  @IsOptional()
  conditions?: ApprovalRuleConditionDto[];

  @ApiPropertyOptional({ description: 'Trigger status ID' })
  @IsOptional()
  @IsString()
  triggerStatusId?: string;

  @ApiPropertyOptional({ description: 'Approved status ID' })
  @IsOptional()
  @IsString()
  approvedStatusId?: string;

  @ApiPropertyOptional({ description: 'Rejected status ID' })
  @IsOptional()
  @IsString()
  rejectedStatusId?: string;

  @ApiPropertyOptional({ description: 'Auto complete action' })
  @IsOptional()
  @IsBoolean()
  autoCompleteAction?: boolean;

  @ApiPropertyOptional({ description: 'Rejection action' })
  @IsOptional()
  @IsString()
  rejectionAction?: string;

  @ApiPropertyOptional({ description: 'Resubmission mode' })
  @IsOptional()
  @IsIn(['CURRENT_STAGE', 'FIRST_STAGE'])
  resubmissionMode?: string;

  @ApiPropertyOptional({ description: 'Allow self approval' })
  @IsOptional()
  @IsBoolean()
  allowSelfApproval?: boolean;

  @ApiPropertyOptional({ description: 'Deadline hours' })
  @IsOptional()
  @IsInt()
  deadlineHours?: number;

  @ApiPropertyOptional({ description: 'Escalation rules' })
  @IsOptional()
  @IsString()
  escalationRules?: string;

  @ApiPropertyOptional({ description: 'Stages array' })
  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => ApprovalStageDto)
  stages?: ApprovalStageDto[];
}

export class CreateApprovalRequestDto {
  @ApiPropertyOptional({ description: 'Approval title or summary' })
  @IsOptional()
  @IsString()
  title?: string;

  @ApiPropertyOptional({
    description: 'Module',
    enum: ['TASK', 'PROJECT', 'MILESTONE', 'TIME_TRACKING', 'ATTENDANCE', 'CLIENT', 'GENERAL'],
    default: 'TASK',
  })
  @IsOptional()
  @IsIn(['TASK', 'PROJECT', 'MILESTONE', 'TIME_TRACKING', 'ATTENDANCE', 'CLIENT', 'GENERAL'])
  module?: string;

  @ApiPropertyOptional({ description: 'Entity Type e.g. TASK, PROJECT, MILESTONE, TIME_ENTRY, ATTENDANCE, DELIVERABLE' })
  @IsOptional()
  @IsString()
  entityType?: string;

  @ApiPropertyOptional({ description: 'Entity ID (Task ID, Project ID, etc.)' })
  @IsOptional()
  @IsString()
  entityId?: string;

  @ApiPropertyOptional({ description: 'Task UUID if task approval' })
  @IsOptional()
  @IsString()
  taskId?: string;

  @ApiPropertyOptional({ description: 'Project UUID if project-scoped' })
  @IsOptional()
  @IsString()
  projectId?: string;

  @ApiPropertyOptional({ description: 'Department UUID if department-scoped' })
  @IsOptional()
  @IsString()
  departmentId?: string;

  @ApiPropertyOptional({ description: 'Optional approval workflow UUID' })
  @IsOptional()
  @IsString()
  workflowId?: string;

  @ApiPropertyOptional({ description: 'Priority: URGENT, HIGH, MEDIUM, LOW', default: 'MEDIUM' })
  @IsOptional()
  @IsIn(['URGENT', 'HIGH', 'MEDIUM', 'LOW'])
  priority?: 'URGENT' | 'HIGH' | 'MEDIUM' | 'LOW';

  @ApiPropertyOptional({ description: 'Review notes or submission context' })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ description: 'Evidence description or completion summary' })
  @IsOptional()
  @IsString()
  evidenceDescription?: string;

  @ApiPropertyOptional({ description: 'Evidence URLs or screenshot links (array of strings)' })
  @IsOptional()
  evidenceUrls?: string[];

  @ApiPropertyOptional({ description: 'Supporting attachments array' })
  @IsOptional()
  attachments?: any[];

  @ApiPropertyOptional({ description: 'Optional due date for review (ISO 8601)' })
  @IsOptional()
  @IsString()
  dueAt?: string;
}

export class SubmitApprovalDecisionDto {
  @ApiProperty({
    description: 'Approval decision',
    enum: ['APPROVE', 'REJECT', 'REQUEST_CHANGES', 'DELEGATE'],
  })
  @IsIn(['APPROVE', 'REJECT', 'REQUEST_CHANGES', 'DELEGATE'])
  decision!: 'APPROVE' | 'REJECT' | 'REQUEST_CHANGES' | 'DELEGATE';

  @ApiPropertyOptional({ description: 'Review comment or feedback' })
  @IsOptional()
  @IsString()
  comment?: string;

  @ApiPropertyOptional({ description: 'Mandatory reason when decision is REJECT' })
  @IsOptional()
  @IsString()
  rejectionReason?: string;

  @ApiPropertyOptional({ description: 'Mandatory instructions when decision is REQUEST_CHANGES' })
  @IsOptional()
  @IsString()
  revisionInstructions?: string;

  @ApiPropertyOptional({ description: 'Target user UUID when decision is DELEGATE' })
  @IsOptional()
  @IsString()
  delegatedToId?: string;
}

export class ResubmitApprovalRequestDto {
  @ApiPropertyOptional({ description: 'Updated notes' })
  @IsOptional()
  @IsString()
  notes?: string;

  @ApiPropertyOptional({ description: 'Updated evidence description' })
  @IsOptional()
  @IsString()
  evidenceDescription?: string;

  @ApiPropertyOptional({ description: 'Updated evidence URLs' })
  @IsOptional()
  evidenceUrls?: string[];

  @ApiPropertyOptional({ description: 'Updated attachments' })
  @IsOptional()
  attachments?: any[];
}

export class BulkApprovalActionDto {
  @ApiProperty({ description: 'Array of approval request UUIDs' })
  @IsArray()
  @IsString({ each: true })
  requestIds!: string[];

  @ApiProperty({ description: 'Action to perform', enum: ['APPROVE', 'REJECT', 'REASSIGN', 'REMIND'] })
  @IsIn(['APPROVE', 'REJECT', 'REASSIGN', 'REMIND'])
  action!: 'APPROVE' | 'REJECT' | 'REASSIGN' | 'REMIND';

  @ApiPropertyOptional({ description: 'Comment or reason' })
  @IsOptional()
  @IsString()
  comment?: string;

  @ApiPropertyOptional({ description: 'Target user UUID if action is REASSIGN' })
  @IsOptional()
  @IsString()
  newApproverId?: string;
}

export class CreateApprovalCommentDto {
  @ApiProperty({ description: 'Comment text content' })
  @IsString()
  @IsNotEmpty()
  content!: string;

  @ApiPropertyOptional({ description: 'Hide from external clients (internal only)', default: false })
  @IsOptional()
  @IsBoolean()
  isInternalOnly?: boolean;
}

export class CreateApprovalDelegationDto {
  @ApiProperty({ description: 'Backup approver user UUID' })
  @IsString()
  @IsNotEmpty()
  backupUserId!: string;

  @ApiProperty({ description: 'Start date of delegation (ISO 8601)' })
  @IsString()
  @IsNotEmpty()
  startDate!: string;

  @ApiProperty({ description: 'End date of delegation (ISO 8601)' })
  @IsString()
  @IsNotEmpty()
  endDate!: string;

  @ApiPropertyOptional({ description: 'Delegation reason' })
  @IsOptional()
  @IsString()
  reason?: string;
}

export class UpdateApprovalSettingsDto {
  @ApiPropertyOptional({ description: 'Enable or disable approvals module' })
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @ApiPropertyOptional({ description: 'Allow self-approval' })
  @IsOptional()
  @IsBoolean()
  allowSelfApproval?: boolean;

  @ApiPropertyOptional({ description: 'Allow delegation' })
  @IsOptional()
  @IsBoolean()
  allowDelegation?: boolean;

  @ApiPropertyOptional({ description: 'Allow request withdrawal' })
  @IsOptional()
  @IsBoolean()
  allowWithdrawal?: boolean;

  @ApiPropertyOptional({ description: 'Allow bulk approval' })
  @IsOptional()
  @IsBoolean()
  allowBulkApproval?: boolean;

  @ApiPropertyOptional({ description: 'Default deadline in hours' })
  @IsOptional()
  @IsInt()
  @Min(1)
  defaultDeadlineHours?: number;

  @ApiPropertyOptional({ description: 'Require task completion proof' })
  @IsOptional()
  @IsBoolean()
  requireTaskProof?: boolean;

  @ApiPropertyOptional({ description: 'Require task checklist completion' })
  @IsOptional()
  @IsBoolean()
  requireTaskChecklist?: boolean;

  @ApiPropertyOptional({ description: 'Reminder frequency in hours' })
  @IsOptional()
  @IsInt()
  @Min(1)
  reminderFrequencyHours?: number;

  @ApiPropertyOptional({ description: 'Escalation hours' })
  @IsOptional()
  @IsInt()
  @Min(1)
  escalationHours?: number;
}
