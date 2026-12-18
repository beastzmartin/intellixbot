import {
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';

// ============================================================================
// 1. Recruitment & ATS DTOs
// ============================================================================

export class CreateJobRequisitionDto {
  @IsString() @MaxLength(180) title!: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsString() branchId?: string;
  @IsOptional() @IsString() designationId?: string;
  @IsOptional() @IsString() jobGradeId?: string;
  @IsOptional() @IsString() employmentType?: string;
  @IsOptional() @IsString() workMode?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) vacancyCount?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) minSalary?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) maxSalary?: number;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsString() hiringManagerEmployeeId?: string;
  @IsOptional() @IsString() @MaxLength(4000) justification?: string;
  @IsOptional() @IsBoolean() submitForApproval?: boolean;
  @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
}

export class DecideRequisitionDto {
  @IsIn(['APPROVED', 'REJECTED', 'CLOSED']) decision!: 'APPROVED' | 'REJECTED' | 'CLOSED';
  @IsOptional() @IsString() @MaxLength(1000) comment?: string;
  @IsOptional() @IsString() @MaxLength(128) expectedReviewHash?: string;
  @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
}

export class CreateJobOpeningDto {
  @IsOptional() @IsString() id?: string;
  @IsOptional() @IsString() requisitionId?: string;
  @IsString() @MaxLength(180) title!: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsString() branchId?: string;
  @IsOptional() @IsString() designationId?: string;
  @IsOptional() @IsString() employmentType?: string;
  @IsOptional() @IsString() workMode?: string;
  @IsOptional() @IsString() @MaxLength(200) locationText?: string;
  @IsString() @MaxLength(15000) description!: string;
  @IsOptional() @IsString() @MaxLength(10000) requirements?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(500) vacancyCount?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) minSalary?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) maxSalary?: number;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsBoolean() showSalaryPublicly?: boolean;
  @IsOptional() @IsBoolean() isPublic?: boolean;
  @IsOptional() @IsString() @MaxLength(120) publicSlug?: string;
  @IsOptional() @IsArray() pipelineStages?: Array<{ key: string; label: string; order: number; type?: string }>;
  @IsOptional() @IsArray() applicationQuestions?: Array<{ key: string; label: string; required?: boolean; type?: string }>;
  @IsOptional() @IsString() hiringManagerEmployeeId?: string;
  @IsOptional() @IsString() status?: string;
}

export class CreateCandidateApplicationDto {
  @IsString() openingId!: string;
  @IsString() @MaxLength(160) fullName!: string;
  @IsEmail() email!: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @IsOptional() @IsString() @MaxLength(160) currentCompany?: string;
  @IsOptional() @IsString() @MaxLength(160) currentDesignation?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(60) experienceYears?: number;
  @IsOptional() @IsString() @MaxLength(160) location?: string;
  @IsOptional() @IsString() source?: string;
  @IsOptional() @IsArray() skills?: string[];
  @IsOptional() @IsArray() tags?: string[];
  @IsOptional() @IsString() @MaxLength(500) portfolioUrl?: string;
  @IsOptional() @IsString() @MaxLength(3000) notes?: string;
  @IsOptional() @IsObject() answersJson?: Record<string, unknown>;
}

export class MoveApplicationStageDto {
  @IsString() targetStage!: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
  @IsOptional() @IsString() @MaxLength(1000) rejectionReason?: string;
}

export class AddCandidateCommDto {
  @IsString() channel!: 'EMAIL' | 'CALL' | 'NOTE' | 'MESSAGE';
  @IsString() @MaxLength(200) subject!: string;
  @IsString() @MaxLength(4000) body!: string;
}

export class ScheduleInterviewDto {
  @IsString() applicationId!: string;
  @IsString() stageKey!: string;
  @IsString() @MaxLength(200) title!: string;
  @IsOptional() @IsString() interviewType?: string;
  @IsString() scheduledAt!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(10) @Max(480) durationMinutes?: number;
  @IsOptional() @IsString() @MaxLength(500) meetingLinkOrLocation?: string;
  @IsArray() interviewerEmployeeIds!: string[];
}

export class SubmitInterviewFeedbackDto {
  @IsOptional() @IsObject() criteriaScores?: Record<string, number>;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(1) @Max(5) overallScore?: number;
  @IsString() recommendation!: 'STRONG_HIRE' | 'HIRE' | 'NEUTRAL' | 'NO_HIRE';
  @IsOptional() @IsString() @MaxLength(2000) pros?: string;
  @IsOptional() @IsString() @MaxLength(2000) cons?: string;
  @IsOptional() @IsString() @MaxLength(2000) comments?: string;
}

export class CreateCandidateOfferDto {
  @IsString() applicationId!: string;
  @IsOptional() @IsString() templateId?: string;
  @IsOptional() @IsString() designationId?: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsString() branchId?: string;
  @IsString() proposedJoiningDate!: string;
  @Type(() => Number) @IsNumber() @Min(0) annualCtc!: number;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsObject() salaryBreakdownJson?: Record<string, unknown>;
  @IsOptional() @IsString() @MaxLength(20000) letterContent?: string;
  @IsOptional() @IsBoolean() submitForApproval?: boolean;
  @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
}

export class OfferStatusActionDto {
  @IsIn(['APPROVE', 'SEND', 'ACCEPT', 'DECLINE', 'EXPIRE', 'WITHDRAW'])
  action!: 'APPROVE' | 'SEND' | 'ACCEPT' | 'DECLINE' | 'EXPIRE' | 'WITHDRAW';
  @IsOptional() @IsString() @MaxLength(1000) reason?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) expectedAnnualCtc?: number;
  @IsOptional() @IsString() @MaxLength(128) expectedReviewHash?: string;
  @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
}

export class ConvertCandidateToEmployeeDto {
  @IsOptional() @IsString() joiningDate?: string;
  @IsOptional() @IsString() employmentType?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsString() branchId?: string;
  @IsOptional() @IsString() designationId?: string;
  @IsOptional() @IsString() primaryManagerEmployeeId?: string;
  @IsOptional() @IsBoolean() autoStartOnboarding?: boolean;
  @IsOptional() @IsString() onboardingTemplateId?: string;
  @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
}

export class PublicCareerApplyDto {
  @IsString() @MaxLength(160) fullName!: string;
  @IsEmail() email!: string;
  @IsOptional() @IsString() @MaxLength(40) phone?: string;
  @IsOptional() @IsString() @MaxLength(160) currentCompany?: string;
  @IsOptional() @IsString() @MaxLength(160) currentDesignation?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(60) experienceYears?: number;
  @IsOptional() @IsString() @MaxLength(160) location?: string;
  @IsOptional() @IsString() @MaxLength(500) portfolioUrl?: string;
  @IsOptional() @IsString() @MaxLength(2000) coverNote?: string;
  @IsOptional() @IsString() answersJson?: string;
  @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
}

export class HrmsAiDraftDto {
  @IsString() kind!: 'JOB_DESCRIPTION' | 'CANDIDATE_SUMMARY' | 'REVIEW_FEEDBACK';
  @IsString() @MaxLength(2000) prompt!: string;
  @IsOptional() @IsString() @MaxLength(8000) context?: string;
  @IsOptional() @IsString() tone?: string;
}

export class UpdateCareersSettingsDto {
  @IsBoolean() careersPortalEnabled!: boolean;
  @IsOptional() @IsObject() careersConfig?: Record<string, unknown>;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(240) employeeRetentionMonths?: number;
}

// ============================================================================
// 2. Onboarding & Probation DTOs
// ============================================================================

export class UpsertOnboardingTemplateDto {
  @IsOptional() @IsString() id?: string;
  @IsString() @MaxLength(60) code!: string;
  @IsString() @MaxLength(160) name!: string;
  @IsOptional() @IsString() scopeType?: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsString() designationId?: string;
  @IsOptional() @IsString() branchId?: string;
  @IsOptional() @IsString() employmentType?: string;
  @IsArray() itemsJson!: Array<{
    title: string;
    description?: string;
    phase?: string;
    assigneeRole?: string;
    dueDaysOffset?: number;
    createWorkspaceTask?: boolean;
    linkedPolicyId?: string;
    linkedTrainingProgramId?: string;
  }>;
  @IsOptional() @IsBoolean() isActive?: boolean;
}

export class StartOnboardingPlanDto {
  @IsString() employeeId!: string;
  @IsOptional() @IsString() templateId?: string;
  @IsOptional() @IsString() startDate?: string;
  @IsOptional() @IsString() targetCompletionDate?: string;
  @IsOptional() @IsString() probationEndDate?: string;
  @IsOptional() @IsBoolean() syncWorkspaceTasks?: boolean;
}

export class UpdateOnboardingTaskDto {
  @IsString() status!: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'SKIPPED';
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @IsOptional() @IsString() linkedDocumentId?: string;
}

export class SubmitPreJoiningFormDto {
  @IsObject() formData!: Record<string, unknown>;
}

export class SubmitProbationReviewDto {
  @IsString() decision!: 'CONFIRM' | 'EXTEND' | 'TERMINATE';
  @IsOptional() @IsString() extendedUntilDate?: string;
  @IsString() @MaxLength(3000) evaluationNotes!: string;
  @IsOptional() @IsBoolean() submitForApproval?: boolean;
}

// ============================================================================
// 3. Performance Management DTOs
// ============================================================================

export class CreatePerformanceCycleDto {
  @IsOptional() @IsString() id?: string;
  @IsString() @MaxLength(60) code!: string;
  @IsString() @MaxLength(180) name!: string;
  @IsOptional() @IsString() cycleType?: string;
  @IsString() periodStart!: string;
  @IsString() periodEnd!: string;
  @IsOptional() @IsString() selfReviewDueDate?: string;
  @IsOptional() @IsString() managerReviewDueDate?: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsArray() ratingScaleJson?: Array<{ value: number; label: string; description?: string }>;
  @IsOptional() @IsArray() criteriaTemplateJson?: Array<{ key: string; label: string; weightPct: number; description?: string }>;
  @IsOptional() @IsBoolean() enable360PeerFeedback?: boolean;
  @IsOptional() @IsBoolean() includeTaskInsights?: boolean;
}

export class LaunchCycleReviewsDto {
  @IsOptional() @IsArray() employeeIds?: string[];
}

export class UpsertEmployeeGoalDto {
  @IsOptional() @IsString() id?: string;
  @IsOptional() @IsString() employeeId?: string;
  @IsOptional() @IsString() cycleId?: string;
  @IsOptional() @IsString() goalType?: string;
  @IsString() @MaxLength(200) title!: string;
  @IsOptional() @IsString() @MaxLength(3000) description?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) weightPct?: number;
  @IsOptional() @IsString() targetMetric?: string;
  @IsOptional() @Type(() => Number) @IsNumber() targetValue?: number;
  @IsOptional() @Type(() => Number) @IsNumber() currentValue?: number;
  @IsOptional() @IsString() unit?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) progressPct?: number;
  @IsOptional() @IsString() dueDate?: string;
  @IsOptional() @IsString() status?: string;
}

export class SubmitSelfAssessmentDto {
  @IsObject() criteriaScores!: Record<string, number>;
  @IsString() @MaxLength(5000) summary!: string;
  @IsOptional() @IsString() @MaxLength(3000) achievements?: string;
  @IsOptional() @IsString() @MaxLength(3000) growthGoals?: string;
}

export class SubmitPeerFeedbackDto {
  @IsOptional() @IsString() relationship?: string;
  @IsOptional() @IsObject() criteriaScores?: Record<string, number>;
  @IsString() @MaxLength(3000) strengths!: string;
  @IsOptional() @IsString() @MaxLength(3000) improvements?: string;
  @IsOptional() @IsBoolean() anonymousToEmployee?: boolean;
}

export class SubmitManagerAssessmentDto {
  @IsObject() criteriaScores!: Record<string, number>;
  @Type(() => Number) @IsNumber() @Min(1) @Max(5) finalRating!: number;
  @IsString() @MaxLength(5000) summary!: string;
  @IsOptional() @IsString() @MaxLength(3000) strengths?: string;
  @IsOptional() @IsString() @MaxLength(3000) growthAreas?: string;
  @IsOptional() @IsString() @MaxLength(3000) developmentPlan?: string;
  @IsOptional() @IsString() meetingDate?: string;
  @IsOptional() @IsString() @MaxLength(3000) meetingNotes?: string;
  @IsOptional() @IsBoolean() publishNow?: boolean;
}

export class SubmitPerformanceRecommendationDto {
  @IsString() recommendationType!: 'PROMOTION' | 'INCREMENT' | 'PROMOTION_AND_INCREMENT' | 'ROLE_CHANGE' | 'PIP';
  @IsOptional() @IsString() proposedDesignationId?: string;
  @IsOptional() @IsString() proposedDepartmentId?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) proposedIncrementPct?: number;
  @IsOptional() @IsString() effectiveDate?: string;
  @IsString() @MaxLength(3000) justification!: string;
  @IsOptional() @IsString() @MaxLength(160) idempotencyKey?: string;
}

export class DecidePerformanceRecommendationDto {
  @IsIn(['APPROVED', 'REJECTED']) decision!: 'APPROVED' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(500) comment?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) expectedCycleVersion?: number;
  @IsOptional() @IsString() @MaxLength(128) expectedReviewHash?: string;
  @IsOptional() @IsString() @MaxLength(160) idempotencyKey?: string;
}

export class WithdrawPerformanceRecommendationDto {
  @IsOptional() @IsString() @MaxLength(500) reason?: string;
}

export class AcknowledgeReviewDto {
  @IsOptional() @IsString() @MaxLength(2000) employeeComments?: string;
}

export class CreatePipDto {
  @IsString() employeeId!: string;
  @IsOptional() @IsString() reviewId?: string;
  @IsString() @MaxLength(200) title!: string;
  @IsString() @MaxLength(3000) reason!: string;
  @IsString() startDate!: string;
  @IsString() endDate!: string;
  @IsArray() objectivesJson!: Array<{ title: string; target: string; status?: string }>;
}

export class AddPipCheckInDto {
  @IsString() @MaxLength(3000) notes!: string;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() @MaxLength(2000) outcomeNotes?: string;
}

// ============================================================================
// 4. Learning, Skills & Succession DTOs
// ============================================================================

export class UpsertSkillDto {
  @IsOptional() @IsString() id?: string;
  @IsString() @MaxLength(60) code!: string;
  @IsString() @MaxLength(160) name!: string;
  @IsOptional() @IsString() category?: string;
  @IsOptional() @IsString() @MaxLength(1000) description?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10) maxLevel?: number;
}

export class UpsertRoleCompetencyDto {
  @IsString() skillId!: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsString() designationId?: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(10) requiredLevel!: number;
  @IsOptional() @IsBoolean() isMandatory?: boolean;
}

export class UpsertEmployeeSkillDto {
  @IsOptional() @IsString() employeeId?: string;
  @IsString() skillId!: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10) selfLevel?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10) assessedLevel?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(10) targetLevel?: number;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class UpsertTrainingProgramDto {
  @IsOptional() @IsString() id?: string;
  @IsString() @MaxLength(60) code!: string;
  @IsString() @MaxLength(180) title!: string;
  @IsOptional() @IsString() @MaxLength(3000) description?: string;
  @IsOptional() @IsString() category?: string;
  @IsOptional() @IsString() deliveryMode?: string;
  @IsOptional() @IsString() provider?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0.25) durationHours?: number;
  @IsOptional() @IsBoolean() isMandatory?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(60) recurrenceMonths?: number;
  @IsOptional() @IsArray() linkedSkillIds?: string[];
  @IsOptional() @IsString() status?: string;
}

export class EnrollTrainingDto {
  @IsString() programId!: string;
  @IsArray() employeeIds!: string[];
  @IsOptional() @IsBoolean() isMandatory?: boolean;
  @IsOptional() @IsString() dueDate?: string;
}

export class UpdateEnrollmentProgressDto {
  @IsString() status!: 'ASSIGNED' | 'IN_PROGRESS' | 'COMPLETED' | 'OVERDUE' | 'WAIVED';
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(100) progressPct?: number;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) @Max(100) score?: number;
}

export class CreateCertificationDto {
  @IsOptional() @IsString() employeeId?: string;
  @IsString() @MaxLength(180) name!: string;
  @IsString() @MaxLength(180) issuingAuthority!: string;
  @IsOptional() @IsString() @MaxLength(120) credentialId?: string;
  @IsString() issueDate!: string;
  @IsOptional() @IsString() expiryDate?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) renewalReminderDays?: number;
  @IsOptional() @IsString() documentId?: string;
}

export class UpsertSuccessionPlanDto {
  @IsOptional() @IsString() id?: string;
  @IsString() @MaxLength(180) criticalRoleTitle!: string;
  @IsOptional() @IsString() designationId?: string;
  @IsOptional() @IsString() departmentId?: string;
  @IsOptional() @IsString() incumbentEmployeeId?: string;
  @IsOptional() @IsString() riskOfLoss?: string;
  @IsOptional() @IsString() impactOfLoss?: string;
  @IsArray() candidatesJson!: Array<{ employeeId: string; readiness: string; developmentActions?: string }>;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

// ============================================================================
// 5. Assets, Helpdesk & Confidential Grievances DTOs
// ============================================================================

export class UpsertAssetDto {
  @IsOptional() @IsString() id?: string;
  @IsString() @MaxLength(80) assetTag!: string;
  @IsString() @MaxLength(180) name!: string;
  @IsOptional() @IsString() category?: string;
  @IsOptional() @IsString() brand?: string;
  @IsOptional() @IsString() model?: string;
  @IsOptional() @IsString() serialNumber?: string;
  @IsOptional() @IsString() purchaseDate?: string;
  @IsOptional() @IsString() warrantyExpiry?: string;
  @IsOptional() @Type(() => Number) @IsNumber() @Min(0) valueAmount?: number;
  @IsOptional() @IsString() currency?: string;
  @IsOptional() @IsString() condition?: string;
  @IsOptional() @IsString() branchId?: string;
  @IsOptional() @IsString() @MaxLength(2000) notes?: string;
}

export class AssignOrTransferAssetDto {
  @IsString() employeeId!: string;
  @IsOptional() @IsString() expectedReturnDate?: string;
  @IsOptional() @IsString() condition?: string;
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
}

export class ReturnAssetDto {
  @IsString() returnedCondition!: string;
  @IsOptional() @IsString() @MaxLength(1000) damageNotes?: string;
}

export class CreateHelpdeskTicketDto {
  @IsOptional() @IsString() employeeId?: string;
  @IsOptional() @IsString() category?: string;
  @IsString() @MaxLength(200) subject!: string;
  @IsString() @MaxLength(5000) description!: string;
  @IsOptional() @IsString() priority?: string;
  @IsOptional() @IsBoolean() isConfidential?: boolean;
}

export class ReplyHelpdeskTicketDto {
  @IsString() @MaxLength(4000) message!: string;
  @IsOptional() @IsBoolean() isInternalNote?: boolean;
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() assignedToUserId?: string;
  @IsOptional() @IsString() @MaxLength(2000) resolutionNotes?: string;
}

export class CreateGrievanceDto {
  @IsOptional() @IsString() againstEmployeeId?: string;
  @IsOptional() @IsBoolean() isAnonymous?: boolean;
  @IsString() category!: string;
  @IsOptional() @IsString() severity?: string;
  @IsString() @MaxLength(8000) description!: string;
}

export class UpdateGrievanceDto {
  @IsOptional() @IsString() status?: string;
  @IsOptional() @IsString() assignedInvestigatorUserId?: string;
  @IsOptional() @IsString() @MaxLength(8000) investigationNotes?: string;
  @IsOptional() @IsString() @MaxLength(5000) resolutionSummary?: string;
  @IsOptional() @IsBoolean() escalate?: boolean;
  @IsOptional() @IsString() escalatedToUserId?: string;
}

// ============================================================================
// 6. Offboarding DTOs
// ============================================================================

export class InitiateOffboardingDto {
  @IsOptional() @IsString() employeeId?: string;
  @IsOptional() @IsString() separationType?: string;
  @IsOptional() @IsString() resignationDate?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(365) noticePeriodDays?: number;
  @IsOptional() @IsString() requestedLastWorkingDate?: string;
  @IsOptional() @IsString() reasonCategory?: string;
  @IsOptional() @IsString() @MaxLength(3000) reasonDetails?: string;
  @IsOptional() @IsBoolean() submitForApproval?: boolean;
  @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
}

export class ApproveOffboardingDto {
  @IsIn(['APPROVE', 'REJECT', 'WITHDRAW']) decision!: 'APPROVE' | 'REJECT' | 'WITHDRAW';
  @IsOptional() @IsString() approvedLastWorkingDate?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(0) @Max(365) noticeBuyoutDays?: number;
  @IsOptional() @IsString() @MaxLength(1000) comment?: string;
  @IsOptional() @IsString() @MaxLength(128) expectedReviewHash?: string;
  @IsOptional() @IsString() @MaxLength(120) idempotencyKey?: string;
}

export class UpdateClearanceItemDto {
  @IsString() status!: 'PENDING' | 'CLEARED' | 'ISSUE_FLAGGED' | 'WAIVED';
  @IsOptional() @IsString() @MaxLength(1000) notes?: string;
  @IsOptional() @IsString() returnedCondition?: string;
}

export class SubmitExitInterviewDto {
  @IsObject() responses!: Record<string, unknown>;
}

export class ReassignOffboardingTasksDto {
  @IsString() targetUserId!: string;
}

export class InitiateOffboardingFnfDto {
  @IsString() periodKey!: string; // YYYY-MM
  @IsOptional() @IsString() notes?: string;
}
