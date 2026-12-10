import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import PDFDocument = require('pdfkit');
import { PrismaService } from '../../../core/database/prisma.service';
import { AiTextService } from '../../ai/services/ai-text.service';
import { ApprovalEngineService } from '../../approvals/services/approval-engine.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { renderDocumentTemplate } from '../constants/hrms.constants';
import {
  AddCandidateCommDto,
  ConvertCandidateToEmployeeDto,
  CreateCandidateApplicationDto,
  CreateCandidateOfferDto,
  CreateJobOpeningDto,
  CreateJobRequisitionDto,
  DecideRequisitionDto,
  HrmsAiDraftDto,
  MoveApplicationStageDto,
  OfferStatusActionDto,
  PublicCareerApplyDto,
  ScheduleInterviewDto,
  SubmitInterviewFeedbackDto,
  UpdateCareersSettingsDto,
} from '../dto/hrms-lifecycle.dto';
import { HrmsAccessService } from './hrms-access.service';
import { HrmsAuditService } from './hrms-audit.service';
import { HrmsEmployeesService } from './hrms-employees.service';
import { HrmsOnboardingService } from './hrms-onboarding.service';

export const DEFAULT_RECRUITMENT_STAGES = [
  { key: 'APPLIED', label: 'Applied', order: 0, type: 'INITIAL' },
  { key: 'SCREENING', label: 'Screening', order: 1, type: 'ACTIVE' },
  { key: 'INTERVIEW', label: 'Interview', order: 2, type: 'ACTIVE' },
  { key: 'ASSESSMENT', label: 'Assessment', order: 3, type: 'ACTIVE' },
  { key: 'OFFER', label: 'Offer', order: 4, type: 'OFFER' },
  { key: 'HIRED', label: 'Hired', order: 5, type: 'HIRED' },
  { key: 'REJECTED', label: 'Rejected', order: 6, type: 'REJECTED' },
];

export interface UploadedFileLike {
  originalname: string;
  mimetype: string;
  buffer: Buffer;
  size: number;
}

@Injectable()
export class HrmsRecruitmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: HrmsAccessService,
    private readonly audit: HrmsAuditService,
    private readonly employees: HrmsEmployeesService,
    @Optional() private readonly onboarding?: HrmsOnboardingService,
    @Optional() private readonly storage?: PlatformStorageService,
    @Optional()
    @Inject(forwardRef(() => ApprovalEngineService))
    private readonly approvalEngine?: ApprovalEngineService,
    @Optional() private readonly notifications?: NotificationEngineService,
    @Optional() private readonly aiText?: AiTextService,
  ) {}

  private async nextCode(prefix: string, count: number): Promise<string> {
    return `${prefix}-${new Date().getUTCFullYear()}-${String(count + 1).padStart(4, '0')}`;
  }

  private maskSalaryRangeIfUnauthorized<T extends { minSalary?: any; maxSalary?: any }>(
    row: T,
    canSeeSalary: boolean,
  ): T {
    if (canSeeSalary) return row;
    return { ...row, minSalary: null, maxSalary: null };
  }

  // ---- Careers Settings ----

  async getCareersSettings(actorId: string, workspaceId: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_VIEW, {
      feature: 'hrms_recruitment',
    });
    const [ws, settings] = await Promise.all([
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { id: true, name: true, slug: true } }),
      this.prisma.hrmsWorkspaceSettings.findUnique({ where: { workspaceId } }),
    ]);
    return {
      workspaceSlug: ws?.slug || workspaceId,
      workspaceName: ws?.name || 'Workspace',
      careersPortalEnabled: settings?.careersPortalEnabled ?? false,
      careersConfig: (settings?.careersConfig as Record<string, unknown>) || {},
      employeeRetentionMonths: settings?.employeeRetentionMonths ?? 84,
      publicUrlPath: `/careers/${ws?.slug || workspaceId}`,
    };
  }

  async updateCareersSettings(actorId: string, workspaceId: string, dto: UpdateCareersSettingsDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_MANAGE, {
      write: true,
      feature: 'hrms_recruitment',
    });
    const updated = await this.prisma.hrmsWorkspaceSettings.upsert({
      where: { workspaceId },
      create: {
        workspaceId,
        careersPortalEnabled: dto.careersPortalEnabled,
        careersConfig: (dto.careersConfig || {}) as Prisma.InputJsonValue,
        employeeRetentionMonths: dto.employeeRetentionMonths ?? 84,
        updatedById: actorId,
      },
      update: {
        careersPortalEnabled: dto.careersPortalEnabled,
        ...(dto.careersConfig !== undefined ? { careersConfig: dto.careersConfig as Prisma.InputJsonValue } : {}),
        ...(dto.employeeRetentionMonths !== undefined ? { employeeRetentionMonths: dto.employeeRetentionMonths } : {}),
        updatedById: actorId,
      },
    });
    await this.audit.log({
      workspaceId,
      actorId,
      category: 'RECRUITMENT',
      action: 'CAREERS_SETTINGS_UPDATED',
      resourceType: 'HrmsWorkspaceSettings',
      resourceId: updated.id,
      summary: `Updated public careers portal (${dto.careersPortalEnabled ? 'enabled' : 'disabled'})`,
    });
    return this.getCareersSettings(actorId, workspaceId);
  }

  // ---- Job Requisitions ----

  async listRequisitions(actorId: string, workspaceId: string, status?: string) {
    const { isOwner } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_VIEW, {
      feature: 'hrms_recruitment',
    });
    const canSeeSalary = isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_MANAGE)) || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_COMPENSATION_VIEW));
    const rows = await this.prisma.hrmsJobRequisition.findMany({
      where: {
        workspaceId,
        ...(status && status !== 'ALL' ? { status } : {}),
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => this.maskSalaryRangeIfUnauthorized(r, canSeeSalary));
  }

  async createRequisition(actorId: string, workspaceId: string, dto: CreateJobRequisitionDto) {
    const auth = await this.access.assertAnyAccess(
      actorId,
      workspaceId,
      [PermissionKey.HRMS_RECRUITMENT_MANAGE, PermissionKey.HRMS_RECRUITMENT_VIEW],
      { write: true, feature: 'hrms_recruitment' },
    );
    const isRecruitmentManager =
      auth.isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_MANAGE));
    if (!isRecruitmentManager) {
      const managerRoles = ['MANAGER', 'DEPARTMENT_HEAD', 'REPORTING_MANAGER', 'HR_ADMIN', 'HR_MANAGER', 'ADMIN'];
      const hasElevatedRoleKey = managerRoles.includes((auth.roleKey || '').toUpperCase());
      const hasManagerPerm =
        auth.scope !== 'OWN' ||
        (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_WORKFORCE_REQUEST_APPROVE)) ||
        (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_LEAVE_APPROVE));
      if (!hasElevatedRoleKey && !hasManagerPerm) {
        throw new ForbiddenException({
          code: 'HIRING_REQUEST_MANAGER_ONLY',
          message: 'Only managers or recruitment administrators can submit hiring requisitions.',
        });
      }
    }
    if (dto.minSalary !== undefined && dto.maxSalary !== undefined && dto.maxSalary < dto.minSalary) {
      throw new BadRequestException({ code: 'INVALID_SALARY_RANGE', message: 'Max salary must be >= min salary.' });
    }
    const count = await this.prisma.hrmsJobRequisition.count({ where: { workspaceId } });
    const requisitionNumber = await this.nextCode('REQ', count);
    // Managers submitting via self-service always route through approval
    const submit = isRecruitmentManager ? dto.submitForApproval !== false : true;
    const row = await this.prisma.hrmsJobRequisition.create({
      data: {
        workspaceId,
        requisitionNumber,
        title: dto.title.trim(),
        departmentId: dto.departmentId || null,
        branchId: dto.branchId || null,
        designationId: dto.designationId || null,
        jobGradeId: dto.jobGradeId || null,
        employmentType: dto.employmentType || 'FULL_TIME',
        workMode: dto.workMode || 'ON_SITE',
        vacancyCount: dto.vacancyCount ?? 1,
        minSalary: dto.minSalary !== undefined ? new Prisma.Decimal(dto.minSalary) : null,
        maxSalary: dto.maxSalary !== undefined ? new Prisma.Decimal(dto.maxSalary) : null,
        currency: (dto.currency || 'INR').toUpperCase(),
        hiringManagerEmployeeId: dto.hiringManagerEmployeeId || null,
        justification: dto.justification?.trim() || null,
        status: submit ? 'PENDING_APPROVAL' : 'DRAFT',
        requestedById: actorId,
      },
    });

    if (submit && this.approvalEngine) {
      try {
        const req = await this.approvalEngine.submit(actorId, {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `requisition:${row.id}`,
          module: 'HRMS',
          entityType: 'HRMS_JOB_REQUISITION',
          entityId: row.id,
          departmentId: row.departmentId || null,
          title: `Hiring Requisition ${row.requisitionNumber}: ${row.title} (${row.vacancyCount} role${row.vacancyCount === 1 ? '' : 's'})`,
          remarks: row.justification || null,
          idempotencyKey: `hrms_req:${row.id}`,
          pendingChange: { type: 'HRMS_WORKFORCE', entityType: 'HRMS_JOB_REQUISITION', entityId: row.id },
          skipReadiness: true,
        });
        if (req?.id) {
          await this.prisma.hrmsJobRequisition.update({
            where: { id: row.id },
            data: { approvalRequestId: req.id },
          });
        }
      } catch {
        // Direct approval remains available
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'RECRUITMENT',
      action: 'REQUISITION_CREATED',
      resourceType: 'HrmsJobRequisition',
      resourceId: row.id,
      summary: `Created job requisition ${row.requisitionNumber} (${row.title})`,
    });
    return row;
  }

  async decideRequisition(actorId: string, workspaceId: string, id: string, dto: DecideRequisitionDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_MANAGE, {
      write: true,
      feature: 'hrms_recruitment',
    });
    const existing = await this.prisma.hrmsJobRequisition.findFirst({ where: { id, workspaceId } });
    if (!existing) throw new NotFoundException({ code: 'REQUISITION_NOT_FOUND', message: 'Job requisition not found.' });
    const updated = await this.prisma.hrmsJobRequisition.update({
      where: { id: existing.id },
      data: {
        status: dto.decision,
        approvedById: dto.decision === 'APPROVED' ? actorId : existing.approvedById,
        approvedAt: dto.decision === 'APPROVED' ? new Date() : existing.approvedAt,
      },
    });
    await this.audit.log({
      workspaceId,
      actorId,
      category: 'RECRUITMENT',
      action: `REQUISITION_${dto.decision}`,
      resourceType: 'HrmsJobRequisition',
      resourceId: existing.id,
      summary: `${dto.decision} job requisition ${existing.requisitionNumber}`,
      metadata: dto.comment ? { comment: dto.comment } : undefined,
    });
    return updated;
  }

  async reconcileRequisitionApproval(id: string, outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED', actorId: string | null) {
    const existing = await this.prisma.hrmsJobRequisition.findUnique({ where: { id } });
    if (!existing) return;
    const status = outcome === 'APPROVED' ? 'APPROVED' : outcome === 'REJECTED' ? 'REJECTED' : 'CLOSED';
    await this.prisma.hrmsJobRequisition.update({
      where: { id },
      data: {
        status,
        approvedById: outcome === 'APPROVED' ? actorId : existing.approvedById,
        approvedAt: outcome === 'APPROVED' ? new Date() : existing.approvedAt,
      },
    });
  }

  // ---- Job Openings & Pipeline ----

  async listOpenings(actorId: string, workspaceId: string, status?: string) {
    const { isOwner } = await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_VIEW, {
      feature: 'hrms_recruitment',
    });
    const canSeeSalary = isOwner || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_MANAGE)) || (await this.access.hasPermission(actorId, workspaceId, PermissionKey.HRMS_COMPENSATION_VIEW));
    const rows = await this.prisma.hrmsJobOpening.findMany({
      where: { workspaceId, ...(status && status !== 'ALL' ? { status } : {}) },
      include: {
        _count: { select: { applications: true } },
        requisition: { select: { id: true, requisitionNumber: true, status: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
    return rows.map((r) => this.maskSalaryRangeIfUnauthorized(r, canSeeSalary));
  }

  async upsertOpening(actorId: string, workspaceId: string, dto: CreateJobOpeningDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_MANAGE, {
      write: true,
      feature: 'hrms_recruitment',
    });
    if (dto.requisitionId) {
      const req = await this.prisma.hrmsJobRequisition.findFirst({ where: { id: dto.requisitionId, workspaceId } });
      if (!req) throw new NotFoundException({ code: 'REQUISITION_NOT_FOUND', message: 'Linked requisition not found.' });
      if (req.status !== 'APPROVED') {
        throw new ConflictException({
          code: 'REQUISITION_NOT_APPROVED',
          message: 'Linked job requisition must be APPROVED before publishing a job opening.',
        });
      }
    }
    const stages = dto.pipelineStages?.length ? dto.pipelineStages : DEFAULT_RECRUITMENT_STAGES;
    const status = dto.status || 'OPEN';
    const slug =
      dto.publicSlug?.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-') ||
      dto.title.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 60);

    if (dto.id) {
      const existing = await this.prisma.hrmsJobOpening.findFirst({ where: { id: dto.id, workspaceId } });
      if (!existing) throw new NotFoundException({ code: 'OPENING_NOT_FOUND', message: 'Job opening not found.' });
      const updated = await this.prisma.hrmsJobOpening.update({
        where: { id: existing.id },
        data: {
          title: dto.title.trim(),
          departmentId: dto.departmentId ?? existing.departmentId,
          branchId: dto.branchId ?? existing.branchId,
          designationId: dto.designationId ?? existing.designationId,
          employmentType: dto.employmentType ?? existing.employmentType,
          workMode: dto.workMode ?? existing.workMode,
          locationText: dto.locationText ?? existing.locationText,
          description: dto.description,
          requirements: dto.requirements ?? existing.requirements,
          vacancyCount: dto.vacancyCount ?? existing.vacancyCount,
          minSalary: dto.minSalary !== undefined ? new Prisma.Decimal(dto.minSalary) : existing.minSalary,
          maxSalary: dto.maxSalary !== undefined ? new Prisma.Decimal(dto.maxSalary) : existing.maxSalary,
          currency: dto.currency ? dto.currency.toUpperCase() : existing.currency,
          showSalaryPublicly: dto.showSalaryPublicly ?? existing.showSalaryPublicly,
          isPublic: dto.isPublic ?? existing.isPublic,
          publicSlug: slug,
          pipelineStages: stages as Prisma.InputJsonValue,
          applicationQuestions: (dto.applicationQuestions ?? existing.applicationQuestions ?? undefined) as Prisma.InputJsonValue | undefined,
          hiringManagerEmployeeId: dto.hiringManagerEmployeeId ?? existing.hiringManagerEmployeeId,
          status,
          publishedAt: status === 'OPEN' && !existing.publishedAt ? new Date() : existing.publishedAt,
          closedAt: ['CLOSED', 'FILLED'].includes(status) ? new Date() : null,
        },
      });
      return updated;
    }

    const count = await this.prisma.hrmsJobOpening.count({ where: { workspaceId } });
    const openingCode = await this.nextCode('JOB', count);
    const created = await this.prisma.hrmsJobOpening.create({
      data: {
        workspaceId,
        openingCode,
        requisitionId: dto.requisitionId || null,
        title: dto.title.trim(),
        departmentId: dto.departmentId || null,
        branchId: dto.branchId || null,
        designationId: dto.designationId || null,
        employmentType: dto.employmentType || 'FULL_TIME',
        workMode: dto.workMode || 'ON_SITE',
        locationText: dto.locationText || null,
        description: dto.description,
        requirements: dto.requirements || null,
        vacancyCount: dto.vacancyCount ?? 1,
        minSalary: dto.minSalary !== undefined ? new Prisma.Decimal(dto.minSalary) : null,
        maxSalary: dto.maxSalary !== undefined ? new Prisma.Decimal(dto.maxSalary) : null,
        currency: (dto.currency || 'INR').toUpperCase(),
        showSalaryPublicly: dto.showSalaryPublicly ?? false,
        isPublic: dto.isPublic ?? false,
        publicSlug: slug,
        pipelineStages: stages as Prisma.InputJsonValue,
        applicationQuestions: (dto.applicationQuestions ?? undefined) as Prisma.InputJsonValue | undefined,
        hiringManagerEmployeeId: dto.hiringManagerEmployeeId || null,
        status,
        publishedAt: status === 'OPEN' ? new Date() : null,
        createdById: actorId,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'RECRUITMENT',
      action: 'OPENING_CREATED',
      resourceType: 'HrmsJobOpening',
      resourceId: created.id,
      summary: `Created job opening ${created.openingCode}: ${created.title}`,
    });
    return created;
  }

  // ---- Candidates, Applications & Kanban Pipeline ----

  async getPipelineBoard(actorId: string, workspaceId: string, openingId?: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_VIEW, {
      feature: 'hrms_recruitment',
    });
    const openings = await this.prisma.hrmsJobOpening.findMany({
      where: { workspaceId, ...(openingId ? { id: openingId } : {}) },
      orderBy: { createdAt: 'desc' },
    });
    const targetOpening = openingId ? openings[0] : openings[0];
    const applications = await this.prisma.hrmsCandidateApplication.findMany({
      where: {
        workspaceId,
        ...(openingId ? { openingId } : {}),
      },
      include: {
        candidate: true,
        opening: { select: { id: true, openingCode: true, title: true, pipelineStages: true, departmentId: true, branchId: true, designationId: true } },
        interviews: { orderBy: { scheduledAt: 'desc' } },
        offers: { orderBy: { createdAt: 'desc' } },
      },
      orderBy: [{ stageOrder: 'asc' }, { appliedAt: 'desc' }],
    });

    const stages = (targetOpening?.pipelineStages as Array<{ key: string; label: string; order: number; type?: string }>) || DEFAULT_RECRUITMENT_STAGES;
    return {
      stages,
      applications,
      summary: {
        totalOpenings: openings.length,
        openRoles: openings.filter((o) => o.status === 'OPEN').length,
        totalApplications: applications.length,
        activeCandidates: applications.filter((a) => a.status === 'ACTIVE').length,
        offersExtended: applications.filter((a) => a.status === 'OFFERED' || a.offers.some((o) => o.status === 'SENT')).length,
        hiredCount: applications.filter((a) => a.status === 'HIRED').length,
      },
    };
  }

  async createCandidateApplication(
    actorId: string,
    workspaceId: string,
    dto: CreateCandidateApplicationDto,
    resumeFile?: UploadedFileLike,
  ) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_MANAGE, {
      write: true,
      feature: 'hrms_recruitment',
    });
    return this.createApplicationInternal(workspaceId, dto, actorId, resumeFile);
  }

  private async createApplicationInternal(
    workspaceId: string,
    dto: CreateCandidateApplicationDto,
    actorId: string | null,
    resumeFile?: UploadedFileLike,
  ) {
    const opening = await this.prisma.hrmsJobOpening.findFirst({ where: { id: dto.openingId, workspaceId } });
    if (!opening) throw new NotFoundException({ code: 'OPENING_NOT_FOUND', message: 'Job opening not found.' });
    if (['CLOSED', 'FILLED'].includes(opening.status)) {
      throw new ConflictException({ code: 'OPENING_CLOSED', message: 'This job opening is no longer accepting applications.' });
    }

    const email = dto.email.trim().toLowerCase();
    let resumeAssetId: string | null = null;
    if (resumeFile && this.storage) {
      const stored = await this.storage.uploadFile({
        workspaceId,
        ownerUserId: actorId || 'PUBLIC_APPLICANT',
        entityType: 'HRMS_CANDIDATE_RESUME',
        entityId: opening.id,
        originalFileName: resumeFile.originalname,
        mimeType: resumeFile.mimetype,
        buffer: resumeFile.buffer,
        isPrivate: true,
      });
      resumeAssetId = stored.assetId;
    }

    const candidate = await this.prisma.hrmsCandidate.upsert({
      where: { workspaceId_email: { workspaceId, email } },
      create: {
        workspaceId,
        fullName: dto.fullName.trim(),
        email,
        phone: dto.phone?.trim() || null,
        currentCompany: dto.currentCompany?.trim() || null,
        currentDesignation: dto.currentDesignation?.trim() || null,
        experienceYears: dto.experienceYears !== undefined ? new Prisma.Decimal(dto.experienceYears) : null,
        location: dto.location?.trim() || null,
        source: (dto.source || 'DIRECT').toUpperCase(),
        skills: (dto.skills || []) as Prisma.InputJsonValue,
        tags: (dto.tags || []) as Prisma.InputJsonValue,
        resumeAssetId,
        portfolioUrl: dto.portfolioUrl?.trim() || null,
        notes: dto.notes?.trim() || null,
        communicationLog: [],
      },
      update: {
        fullName: dto.fullName.trim(),
        phone: dto.phone?.trim() || undefined,
        currentCompany: dto.currentCompany?.trim() || undefined,
        currentDesignation: dto.currentDesignation?.trim() || undefined,
        ...(resumeAssetId ? { resumeAssetId } : {}),
        ...(dto.skills ? { skills: dto.skills as Prisma.InputJsonValue } : {}),
        ...(dto.tags ? { tags: dto.tags as Prisma.InputJsonValue } : {}),
      },
    });

    const existingApp = await this.prisma.hrmsCandidateApplication.findUnique({
      where: { openingId_candidateId: { openingId: opening.id, candidateId: candidate.id } },
    });
    if (existingApp) {
      throw new ConflictException({
        code: 'DUPLICATE_APPLICATION',
        message: `${candidate.fullName} has already applied for ${opening.title}.`,
      });
    }

    const stages = (opening.pipelineStages as Array<{ key: string; order: number }>) || DEFAULT_RECRUITMENT_STAGES;
    const firstStage = stages[0]?.key || 'APPLIED';
    const app = await this.prisma.hrmsCandidateApplication.create({
      data: {
        workspaceId,
        openingId: opening.id,
        candidateId: candidate.id,
        currentStage: firstStage,
        stageOrder: 0,
        status: 'ACTIVE',
        answersJson: (dto.answersJson ?? undefined) as Prisma.InputJsonValue | undefined,
        stageHistory: [
          {
            from: null,
            to: firstStage,
            actorId: actorId || 'PUBLIC_CAREERS',
            at: new Date().toISOString(),
            note: `Applied via ${candidate.source}`,
          },
        ] as Prisma.InputJsonValue,
      },
      include: { candidate: true, opening: true },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'RECRUITMENT',
      action: 'APPLICATION_CREATED',
      resourceType: 'HrmsCandidateApplication',
      resourceId: app.id,
      summary: `Application received from ${candidate.fullName} for ${opening.title}`,
    });

    if (this.notifications && opening.hiringManagerEmployeeId) {
      const mgr = await this.prisma.employee.findUnique({
        where: { id: opening.hiringManagerEmployeeId },
        select: { userId: true },
      });
      if (mgr?.userId) {
        await this.notifications
          .dispatch({
            eventKey: 'hrms.recruitment.application_received',
            workspaceId,
            actorId: actorId || undefined,
            resourceType: 'HrmsCandidateApplication',
            resourceId: app.id,
            targetUserId: mgr.userId,
            variables: {
              candidate_name: candidate.fullName,
              job_title: opening.title,
              source: candidate.source,
            },
          })
          .catch(() => null);
      }
    }

    return app;
  }

  async moveApplicationStage(actorId: string, workspaceId: string, applicationId: string, dto: MoveApplicationStageDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_MANAGE, {
      write: true,
      feature: 'hrms_recruitment',
    });
    const app = await this.prisma.hrmsCandidateApplication.findFirst({
      where: { id: applicationId, workspaceId },
      include: { candidate: true, opening: true },
    });
    if (!app) throw new NotFoundException({ code: 'APPLICATION_NOT_FOUND', message: 'Application not found.' });

    const stages = (app.opening.pipelineStages as Array<{ key: string; order: number }>) || DEFAULT_RECRUITMENT_STAGES;
    const targetStageKey = dto.targetStage.trim().toUpperCase();
    const stageDef = stages.find((s) => s.key.toUpperCase() === targetStageKey);
    const nextOrder = stageDef ? stageDef.order : app.stageOrder;

    let nextStatus = dto.status || app.status;
    if (targetStageKey === 'REJECTED') nextStatus = 'REJECTED';
    else if (targetStageKey === 'HIRED') nextStatus = 'HIRED';
    else if (targetStageKey === 'OFFER') nextStatus = 'OFFERED';
    else if (nextStatus === 'REJECTED' || nextStatus === 'WITHDRAWN') nextStatus = 'ACTIVE';

    const history = Array.isArray(app.stageHistory) ? [...(app.stageHistory as any[])] : [];
    history.push({
      from: app.currentStage,
      to: targetStageKey,
      actorId,
      at: new Date().toISOString(),
      note: dto.note || dto.rejectionReason || null,
    });

    const updated = await this.prisma.hrmsCandidateApplication.update({
      where: { id: app.id },
      data: {
        currentStage: targetStageKey,
        stageOrder: nextOrder,
        status: nextStatus,
        rejectionReason: dto.rejectionReason ?? app.rejectionReason,
        stageHistory: history as Prisma.InputJsonValue,
      },
      include: { candidate: true, opening: true, interviews: true, offers: true },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'RECRUITMENT',
      action: 'APPLICATION_STAGE_MOVED',
      resourceType: 'HrmsCandidateApplication',
      resourceId: app.id,
      summary: `Moved ${app.candidate.fullName} from ${app.currentStage} to ${targetStageKey}`,
    });
    return updated;
  }

  async addCandidateCommunication(actorId: string, workspaceId: string, candidateId: string, dto: AddCandidateCommDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_MANAGE, {
      write: true,
      feature: 'hrms_recruitment',
    });
    const cand = await this.prisma.hrmsCandidate.findFirst({ where: { id: candidateId, workspaceId } });
    if (!cand) throw new NotFoundException({ code: 'CANDIDATE_NOT_FOUND', message: 'Candidate not found.' });
    const log = Array.isArray(cand.communicationLog) ? [...(cand.communicationLog as any[])] : [];
    log.unshift({
      id: `comm-${Date.now()}`,
      channel: dto.channel,
      subject: dto.subject.trim(),
      body: dto.body.trim(),
      actorId,
      at: new Date().toISOString(),
    });
    return this.prisma.hrmsCandidate.update({
      where: { id: cand.id },
      data: { communicationLog: log as Prisma.InputJsonValue },
    });
  }

  async downloadCandidateResume(actorId: string, workspaceId: string, candidateId: string) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_VIEW, {
      feature: 'hrms_recruitment',
    });
    const cand = await this.prisma.hrmsCandidate.findFirst({ where: { id: candidateId, workspaceId } });
    if (!cand || !cand.resumeAssetId || !this.storage) {
      throw new NotFoundException({ code: 'RESUME_NOT_FOUND', message: 'Candidate resume file not found.' });
    }
    const asset = await this.storage.getAssetById(cand.resumeAssetId);
    this.storage.assertWorkspaceIsolation(asset.workspaceId, workspaceId);
    const buffer = await this.storage.downloadObject({
      providerKey: asset.providerKey,
      storageKey: asset.storageKey,
      bucketName: asset.bucketName,
    });
    await this.audit.log({
      workspaceId,
      actorId,
      category: 'RECRUITMENT',
      action: 'RESUME_DOWNLOADED',
      resourceType: 'HrmsCandidate',
      resourceId: cand.id,
      summary: `Downloaded resume for candidate ${cand.fullName}`,
    });
    return { buffer, fileName: asset.originalFileName, mimeType: asset.mimeType };
  }

  // ---- Interviews & Structured Feedback ----

  async scheduleInterview(actorId: string, workspaceId: string, dto: ScheduleInterviewDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_MANAGE, {
      write: true,
      feature: 'hrms_recruitment',
    });
    const app = await this.prisma.hrmsCandidateApplication.findFirst({
      where: { id: dto.applicationId, workspaceId },
      include: { candidate: true, opening: true },
    });
    if (!app) throw new NotFoundException({ code: 'APPLICATION_NOT_FOUND', message: 'Application not found.' });

    const interview = await this.prisma.hrmsInterview.create({
      data: {
        workspaceId,
        applicationId: app.id,
        stageKey: dto.stageKey.toUpperCase(),
        title: dto.title.trim(),
        interviewType: (dto.interviewType || 'VIDEO').toUpperCase(),
        scheduledAt: new Date(dto.scheduledAt),
        durationMinutes: dto.durationMinutes ?? 45,
        meetingLinkOrLocation: dto.meetingLinkOrLocation?.trim() || null,
        interviewerEmployeeIds: dto.interviewerEmployeeIds as Prisma.InputJsonValue,
        status: 'SCHEDULED',
        feedbackEntries: [],
        createdById: actorId,
      },
    });

    if (this.notifications && dto.interviewerEmployeeIds.length > 0) {
      const interviewers = await this.prisma.employee.findMany({
        where: { workspaceId, id: { in: dto.interviewerEmployeeIds }, userId: { not: null } },
        select: { userId: true },
      });
      for (const emp of interviewers) {
        if (!emp.userId) continue;
        await this.notifications
          .dispatch({
            eventKey: 'hrms.recruitment.interview_scheduled',
            workspaceId,
            actorId,
            resourceType: 'HrmsInterview',
            resourceId: interview.id,
            targetUserId: emp.userId,
            variables: {
              candidate_name: app.candidate.fullName,
              job_title: app.opening.title,
              interview_title: interview.title,
              scheduled_at: interview.scheduledAt.toISOString(),
            },
          })
          .catch(() => null);
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'RECRUITMENT',
      action: 'INTERVIEW_SCHEDULED',
      resourceType: 'HrmsInterview',
      resourceId: interview.id,
      summary: `Scheduled interview "${interview.title}" for ${app.candidate.fullName}`,
    });
    return interview;
  }

  async submitInterviewFeedback(actorId: string, workspaceId: string, interviewId: string, dto: SubmitInterviewFeedbackDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_VIEW, {
      write: true,
      feature: 'hrms_recruitment',
    });
    const interview = await this.prisma.hrmsInterview.findFirst({
      where: { id: interviewId, workspaceId },
      include: { application: true },
    });
    if (!interview) throw new NotFoundException({ code: 'INTERVIEW_NOT_FOUND', message: 'Interview not found.' });

    const actorEmp = await this.access.resolveActorEmployee(actorId, workspaceId);
    const entries = Array.isArray(interview.feedbackEntries) ? [...(interview.feedbackEntries as any[])] : [];
    const scores = Object.values(dto.criteriaScores || {}).map(Number).filter((n) => !Number.isNaN(n));
    const computedScore = dto.overallScore ?? (scores.length ? Number((scores.reduce((a, b) => a + b, 0) / scores.length).toFixed(2)) : null);

    entries.push({
      interviewerUserId: actorId,
      interviewerEmployeeId: actorEmp?.id || null,
      interviewerName: actorEmp?.fullName || 'Interviewer',
      criteriaScores: dto.criteriaScores || {},
      overallScore: computedScore,
      recommendation: dto.recommendation,
      pros: dto.pros || null,
      cons: dto.cons || null,
      comments: dto.comments || null,
      submittedAt: new Date().toISOString(),
    });

    const updated = await this.prisma.hrmsInterview.update({
      where: { id: interview.id },
      data: {
        status: 'COMPLETED',
        feedbackEntries: entries as Prisma.InputJsonValue,
      },
    });

    const allScores = entries.map((e) => Number(e.overallScore)).filter((n) => !Number.isNaN(n) && n > 0);
    if (allScores.length > 0) {
      const avg = Number((allScores.reduce((a, b) => a + b, 0) / allScores.length).toFixed(2));
      await this.prisma.hrmsCandidateApplication.update({
        where: { id: interview.applicationId },
        data: { overallRating: new Prisma.Decimal(avg) },
      });
    }

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'RECRUITMENT',
      action: 'INTERVIEW_FEEDBACK_SUBMITTED',
      resourceType: 'HrmsInterview',
      resourceId: interview.id,
      summary: `Submitted structured interview feedback (${dto.recommendation})`,
    });
    return updated;
  }

  // ---- Offer Letters & Candidate-to-Employee Conversion ----

  async createOffer(actorId: string, workspaceId: string, dto: CreateCandidateOfferDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_MANAGE, {
      write: true,
      feature: 'hrms_recruitment',
    });
    const app = await this.prisma.hrmsCandidateApplication.findFirst({
      where: { id: dto.applicationId, workspaceId },
      include: { candidate: true, opening: true },
    });
    if (!app) throw new NotFoundException({ code: 'APPLICATION_NOT_FOUND', message: 'Application not found.' });

    const [ws, template, count] = await Promise.all([
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } }),
      dto.templateId
        ? this.prisma.hrmsDocumentTemplate.findFirst({ where: { id: dto.templateId, workspaceId } })
        : Promise.resolve(null),
      this.prisma.hrmsCandidateOffer.count({ where: { workspaceId } }),
    ]);

    const offerNumber = await this.nextCode('OFR', count);
    const currency = (dto.currency || app.opening.currency || 'INR').toUpperCase();
    const rawBody =
      dto.letterContent?.trim() ||
      template?.bodyTemplate ||
      `Dear {{candidate_name}},\n\nWe are pleased to offer you the position of {{job_title}} at {{workspace_name}}.\n\nAnnual CTC: {{currency}} {{annual_ctc}}\nProposed Joining Date: {{joining_date}}\n\nPlease confirm your acceptance of this offer letter.\n\nWarm regards,\nHR Team, {{workspace_name}}`;

    const letterContent = renderDocumentTemplate(rawBody, {
      candidate_name: app.candidate.fullName,
      job_title: app.opening.title,
      workspace_name: ws?.name || 'Organization',
      annual_ctc: Number(dto.annualCtc).toLocaleString('en-IN'),
      currency,
      joining_date: dto.proposedJoiningDate.slice(0, 10),
      offer_number: offerNumber,
    });

    const submit = dto.submitForApproval !== false;
    const offer = await this.prisma.hrmsCandidateOffer.create({
      data: {
        workspaceId,
        offerNumber,
        applicationId: app.id,
        templateId: dto.templateId || null,
        designationId: dto.designationId || app.opening.designationId || null,
        departmentId: dto.departmentId || app.opening.departmentId || null,
        branchId: dto.branchId || app.opening.branchId || null,
        proposedJoiningDate: new Date(dto.proposedJoiningDate),
        annualCtc: new Prisma.Decimal(dto.annualCtc),
        currency,
        salaryBreakdownJson: (dto.salaryBreakdownJson ?? undefined) as Prisma.InputJsonValue | undefined,
        letterContent,
        status: submit ? 'PENDING_APPROVAL' : 'DRAFT',
        createdById: actorId,
      },
    });

    if (submit && this.approvalEngine) {
      try {
        const req = await this.approvalEngine.submit(actorId, {
          workspaceId,
          checkpoint: 'STATUS',
          checkpointKey: `offer:${offer.id}`,
          module: 'HRMS',
          entityType: 'HRMS_CANDIDATE_OFFER',
          entityId: offer.id,
          departmentId: offer.departmentId || null,
          title: `Candidate Offer ${offer.offerNumber}: ${app.candidate.fullName} (${currency} ${dto.annualCtc})`,
          idempotencyKey: `hrms_offer:${offer.id}`,
          pendingChange: { type: 'HRMS_WORKFORCE', entityType: 'HRMS_CANDIDATE_OFFER', entityId: offer.id },
          skipReadiness: true,
        });
        if (req?.id) {
          await this.prisma.hrmsCandidateOffer.update({
            where: { id: offer.id },
            data: { approvalRequestId: req.id },
          });
        }
      } catch {
        // Direct approval fallback
      }
    }

    await this.prisma.hrmsCandidateApplication.update({
      where: { id: app.id },
      data: { currentStage: 'OFFER', status: 'OFFERED' },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'RECRUITMENT',
      action: 'OFFER_CREATED',
      resourceType: 'HrmsCandidateOffer',
      resourceId: offer.id,
      summary: `Generated offer ${offer.offerNumber} for ${app.candidate.fullName}`,
    });
    return offer;
  }

  async actOnOffer(actorId: string, workspaceId: string, offerId: string, dto: OfferStatusActionDto) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_MANAGE, {
      write: true,
      feature: 'hrms_recruitment',
    });
    const offer = await this.prisma.hrmsCandidateOffer.findFirst({
      where: { id: offerId, workspaceId },
      include: { application: { include: { candidate: true } } },
    });
    if (!offer) throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'Offer letter not found.' });

    const statusMap: Record<OfferStatusActionDto['action'], string> = {
      APPROVE: 'APPROVED',
      SEND: 'SENT',
      ACCEPT: 'ACCEPTED',
      DECLINE: 'DECLINED',
      EXPIRE: 'EXPIRED',
    };
    const nextStatus = statusMap[dto.action];
    const updated = await this.prisma.hrmsCandidateOffer.update({
      where: { id: offer.id },
      data: {
        status: nextStatus,
        sentAt: dto.action === 'SEND' ? new Date() : offer.sentAt,
        respondedAt: ['ACCEPT', 'DECLINE'].includes(dto.action) ? new Date() : offer.respondedAt,
        declineReason: dto.action === 'DECLINE' ? dto.reason || null : offer.declineReason,
      },
    });

    await this.audit.log({
      workspaceId,
      actorId,
      category: 'RECRUITMENT',
      action: `OFFER_${nextStatus}`,
      resourceType: 'HrmsCandidateOffer',
      resourceId: offer.id,
      summary: `Offer ${offer.offerNumber} (${offer.application.candidate.fullName}) marked ${nextStatus}`,
    });
    return updated;
  }

  async reconcileOfferApproval(id: string, outcome: 'APPROVED' | 'REJECTED' | 'CANCELLED') {
    const offer = await this.prisma.hrmsCandidateOffer.findUnique({ where: { id } });
    if (!offer) return;
    await this.prisma.hrmsCandidateOffer.update({
      where: { id },
      data: { status: outcome === 'APPROVED' ? 'APPROVED' : 'DECLINED' },
    });
  }

  async renderOfferPdf(actorId: string, workspaceId: string, offerId: string): Promise<{ buffer: Buffer; fileName: string }> {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_VIEW, {
      feature: 'hrms_recruitment',
    });
    const [offer, ws] = await Promise.all([
      this.prisma.hrmsCandidateOffer.findFirst({
        where: { id: offerId, workspaceId },
        include: { application: { include: { candidate: true, opening: true } } },
      }),
      this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } }),
    ]);
    if (!offer) throw new NotFoundException({ code: 'OFFER_NOT_FOUND', message: 'Offer letter not found.' });

    const buffer = await new Promise<Buffer>((resolve, reject) => {
      const doc = new PDFDocument({ size: 'A4', margin: 48 });
      const chunks: Buffer[] = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc.fontSize(16).fillColor('#111827').text(ws?.name || 'Organization', { align: 'left' });
      doc.fontSize(10).fillColor('#6b7280').text(`Offer Letter • ${offer.offerNumber}`);
      doc.moveDown(0.8);
      doc.moveTo(48, doc.y).lineTo(547, doc.y).strokeColor('#e5e7eb').stroke();
      doc.moveDown(1);
      doc.fontSize(11).fillColor('#111827').text(`Candidate: ${offer.application.candidate.fullName}`);
      doc.text(`Role: ${offer.application.opening.title}`);
      doc.text(`Proposed Joining Date: ${offer.proposedJoiningDate.toISOString().slice(0, 10)}`);
      doc.text(`Annual CTC: ${offer.currency} ${Number(offer.annualCtc).toLocaleString('en-IN')}`);
      doc.moveDown(1);
      doc.fontSize(10.5).fillColor('#1f2937').text(offer.letterContent, { lineGap: 4 });
      doc.moveDown(2);
      doc.fontSize(9).fillColor('#6b7280').text('Generated via Intellix.Bot HRMS Recruitment Engine', { align: 'center' });
      doc.end();
    });

    return { buffer, fileName: `${offer.offerNumber}.pdf` };
  }

  /**
   * Converts a hired candidate into a workspace Employee record without duplicating existing records.
   */
  async convertCandidateToEmployee(
    actorId: string,
    workspaceId: string,
    applicationId: string,
    dto: ConvertCandidateToEmployeeDto,
  ) {
    await this.access.assertAccess(actorId, workspaceId, PermissionKey.HRMS_RECRUITMENT_MANAGE, {
      write: true,
      feature: 'hrms_recruitment',
    });

    const app = await this.prisma.hrmsCandidateApplication.findFirst({
      where: { id: applicationId, workspaceId },
      include: {
        candidate: true,
        opening: true,
        offers: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!app) throw new NotFoundException({ code: 'APPLICATION_NOT_FOUND', message: 'Application not found.' });
    if (app.convertedEmployeeId) {
      throw new ConflictException({
        code: 'CANDIDATE_ALREADY_CONVERTED',
        message: 'This candidate application has already been converted into an employee record.',
        employeeId: app.convertedEmployeeId,
      });
    }

    const existingEmp = await this.prisma.employee.findFirst({
      where: {
        workspaceId,
        deletedAt: null,
        OR: [
          { email: { equals: app.candidate.email, mode: 'insensitive' } },
          { workEmail: { equals: app.candidate.email, mode: 'insensitive' } },
        ],
      },
      select: { id: true, employeeCode: true },
    });
    if (existingEmp) {
      throw new ConflictException({
        code: 'DUPLICATE_EMPLOYEE_EMAIL',
        message: `An employee with email ${app.candidate.email} already exists (${existingEmp.employeeCode}).`,
        employeeId: existingEmp.id,
      });
    }

    const acceptedOffer = app.offers.find((o) => o.status === 'ACCEPTED') || app.offers[0] || null;
    const joiningDate = dto.joiningDate || acceptedOffer?.proposedJoiningDate?.toISOString().slice(0, 10) || new Date().toISOString().slice(0, 10);

    const employee = await this.employees.createEmployee(
      actorId,
      workspaceId,
      {
        fullName: app.candidate.fullName,
        email: app.candidate.email,
        phoneNumber: app.candidate.phone || undefined,
        departmentId: dto.departmentId || acceptedOffer?.departmentId || app.opening.departmentId || undefined,
        branchId: dto.branchId || acceptedOffer?.branchId || app.opening.branchId || undefined,
        designationId: dto.designationId || acceptedOffer?.designationId || app.opening.designationId || undefined,
        designation: app.opening.title,
        employmentType: dto.employmentType || app.opening.employmentType || 'FULL_TIME',
        status: dto.status || 'PROBATION',
        joiningDate,
        primaryManagerEmployeeId: dto.primaryManagerEmployeeId || app.opening.hiringManagerEmployeeId || undefined,
        tags: Array.isArray(app.candidate.tags) ? (app.candidate.tags as string[]) : undefined,
      } as any,
      { skipAccessCheck: true },
    );

    const history = Array.isArray(app.stageHistory) ? [...(app.stageHistory as any[])] : [];
    history.push({
      from: app.currentStage,
      to: 'HIRED',
      actorId,
      at: new Date().toISOString(),
      note: `Converted to Employee ${employee.employeeCode}`,
    });

    await this.prisma.$transaction(async (tx) => {
      await tx.hrmsCandidateApplication.update({
        where: { id: app.id },
        data: {
          currentStage: 'HIRED',
          status: 'HIRED',
          convertedEmployeeId: employee.id,
          stageHistory: history as Prisma.InputJsonValue,
        },
      });
      if (acceptedOffer) {
        await tx.hrmsCandidateOffer.update({
          where: { id: acceptedOffer.id },
          data: { status: 'CONVERTED' },
        });
      }
      const nextFilled = app.opening.filledCount + 1;
      await tx.hrmsJobOpening.update({
        where: { id: app.openingId },
        data: {
          filledCount: nextFilled,
          ...(nextFilled >= app.opening.vacancyCount ? { status: 'FILLED', closedAt: new Date() } : {}),
        },
      });
      if (app.opening.requisitionId) {
        await tx.hrmsJobRequisition.update({
          where: { id: app.opening.requisitionId },
          data: { filledCount: { increment: 1 } },
        });
      }
      if (acceptedOffer) {
        await tx.hrmsEmployeeDocument.create({
          data: {
            workspaceId,
            employeeId: employee.id,
            title: `Offer Letter (${acceptedOffer.offerNumber})`,
            category: 'OFFER_LETTER',
            documentNumber: acceptedOffer.offerNumber,
            visibility: 'EMPLOYEE_AND_HR',
            requiresAcknowledgment: true,
            status: 'ACTIVE',
            generatedContent: acceptedOffer.letterContent,
            uploadedById: actorId,
          },
        });
      }
    });

    let onboardingPlan: any = null;
    if (dto.autoStartOnboarding !== false && this.onboarding) {
      try {
        onboardingPlan = await this.onboarding.startOnboardingPlan(
          actorId,
          workspaceId,
          {
            employeeId: employee.id,
            templateId: dto.onboardingTemplateId,
            startDate: joiningDate,
            syncWorkspaceTasks: true,
          },
          { skipAccessCheck: true },
        );
      } catch {
        // Onboarding can still be launched separately
      }
    }

    await this.audit.log({
      workspaceId,
      actorId,
      employeeId: employee.id,
      category: 'RECRUITMENT',
      action: 'CANDIDATE_CONVERTED_TO_EMPLOYEE',
      resourceType: 'HrmsCandidateApplication',
      resourceId: app.id,
      summary: `Converted hired candidate ${app.candidate.fullName} into employee ${employee.employeeCode}`,
    });

    return { employee, onboardingPlan, applicationId: app.id };
  }

  // ---- Optional Public Careers Portal ----

  async getPublicCareersPortal(workspaceSlugOrId: string) {
    const ws = await this.prisma.workspace.findFirst({
      where: {
        OR: [{ slug: workspaceSlugOrId }, { id: workspaceSlugOrId }],
        type: { not: 'PERSONAL' },
      },
      select: { id: true, name: true, slug: true, description: true, logoUrl: true },
    });
    if (!ws) throw new NotFoundException({ code: 'CAREERS_NOT_FOUND', message: 'Careers portal not found.' });

    const [state, settings] = await Promise.all([
      this.access.getSubscriptionState(ws.id),
      this.prisma.hrmsWorkspaceSettings.findUnique({ where: { workspaceId: ws.id } }),
    ]);
    if (!state.available || !state.features.recruitment || !settings?.careersPortalEnabled) {
      throw new NotFoundException({ code: 'CAREERS_DISABLED', message: 'Public careers portal is not enabled for this organization.' });
    }

    const openings = await this.prisma.hrmsJobOpening.findMany({
      where: { workspaceId: ws.id, status: 'OPEN', isPublic: true },
      orderBy: { publishedAt: 'desc' },
    });

    return {
      workspace: { name: ws.name, slug: ws.slug, description: ws.description, logoUrl: ws.logoUrl },
      careersConfig: (settings.careersConfig as Record<string, unknown>) || {},
      openings: openings.map((o) => ({
        id: o.id,
        openingCode: o.openingCode,
        title: o.title,
        employmentType: o.employmentType,
        workMode: o.workMode,
        locationText: o.locationText,
        description: o.description,
        requirements: o.requirements,
        vacancyCount: o.vacancyCount,
        currency: o.currency,
        minSalary: o.showSalaryPublicly ? o.minSalary : null,
        maxSalary: o.showSalaryPublicly ? o.maxSalary : null,
        applicationQuestions: o.applicationQuestions || [],
        publishedAt: o.publishedAt,
      })),
    };
  }

  async submitPublicApplication(
    workspaceSlugOrId: string,
    openingId: string,
    dto: PublicCareerApplyDto,
    resumeFile?: UploadedFileLike,
  ) {
    const ws = await this.prisma.workspace.findFirst({
      where: {
        OR: [{ slug: workspaceSlugOrId }, { id: workspaceSlugOrId }],
        type: { not: 'PERSONAL' },
      },
      select: { id: true },
    });
    if (!ws) throw new NotFoundException({ code: 'CAREERS_NOT_FOUND', message: 'Careers portal not found.' });

    const [state, settings, opening] = await Promise.all([
      this.access.getSubscriptionState(ws.id),
      this.prisma.hrmsWorkspaceSettings.findUnique({ where: { workspaceId: ws.id } }),
      this.prisma.hrmsJobOpening.findFirst({ where: { id: openingId, workspaceId: ws.id, status: 'OPEN', isPublic: true } }),
    ]);
    if (!state.available || !state.features.recruitment || !settings?.careersPortalEnabled || !opening) {
      throw new NotFoundException({ code: 'OPENING_NOT_AVAILABLE', message: 'This job opening is not publicly accepting applications.' });
    }

    let parsedAnswers: Record<string, unknown> | undefined;
    if (dto.answersJson) {
      try {
        parsedAnswers = JSON.parse(dto.answersJson);
      } catch {
        parsedAnswers = { raw: dto.answersJson };
      }
    }

    const app = await this.createApplicationInternal(
      ws.id,
      {
        openingId: opening.id,
        fullName: dto.fullName,
        email: dto.email,
        phone: dto.phone,
        currentCompany: dto.currentCompany,
        currentDesignation: dto.currentDesignation,
        experienceYears: dto.experienceYears,
        location: dto.location,
        source: 'CAREERS_PORTAL',
        portfolioUrl: dto.portfolioUrl,
        notes: dto.coverNote,
        answersJson: parsedAnswers,
      },
      null,
      resumeFile,
    );
    return {
      applicationId: app.id,
      openingTitle: opening.title,
      status: app.status,
      message: 'Your application has been received.',
    };
  }

  // ---- Optional Intellix AI Draft Helper (Human Review Mandatory) ----

  async generateAiDraft(actorId: string, workspaceId: string, dto: HrmsAiDraftDto) {
    const perm =
      dto.kind === 'REVIEW_FEEDBACK'
        ? PermissionKey.HRMS_PERFORMANCE_VIEW
        : PermissionKey.HRMS_RECRUITMENT_VIEW;
    await this.access.assertAccess(actorId, workspaceId, perm);

    if (!this.aiText) {
      throw new BadRequestException({
        code: 'AI_UNAVAILABLE',
        message: 'Intellix AI Engine is not available in this environment. You can author content manually.',
      });
    }

    const featureMap: Record<HrmsAiDraftDto['kind'], string> = {
      JOB_DESCRIPTION: 'hrms.ai_jd',
      CANDIDATE_SUMMARY: 'hrms.ai_resume_summary',
      REVIEW_FEEDBACK: 'hrms.ai_review_draft',
    };
    const guardrailPrefix =
      dto.kind === 'JOB_DESCRIPTION'
        ? 'Draft a clear, inclusive job description and structured interview criteria. Do not include discriminatory requirements.'
        : dto.kind === 'CANDIDATE_SUMMARY'
          ? 'Summarize only the factual experience and skills provided below. Do NOT score, rank, or recommend hire/reject.'
          : 'Polish the following human-provided performance feedback into constructive, specific, developmental language. Do NOT invent ratings or promotion decisions.';

    const result = await this.aiText.generate(
      { userId: actorId, workspaceId },
      {
        instruction: `${guardrailPrefix}\n\nRequest: ${dto.prompt}`,
        context: dto.context || null,
        tone: dto.tone || 'professional, objective, and clear',
        format: 'markdown',
        maxOutputTokens: 900,
      },
      { feature: featureMap[dto.kind] },
    );

    return {
      draftText: result.text,
      feature: featureMap[dto.kind],
      humanReviewRequired: true,
      disclaimer: 'AI-generated draft only. Human review and approval are mandatory for all employment and talent decisions.',
    };
  }
}
