import {
  Body,
  Controller,
  Get,
  Param,
  Patch,
  Post,
  Query,
  Res,
  UploadedFile,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { applySafeDownloadHeaders } from '../../integrations/file-security.util';
import {
  AcknowledgeReviewDto,
  AddCandidateCommDto,
  AddPipCheckInDto,
  ApproveOffboardingDto,
  AssignOrTransferAssetDto,
  ConvertCandidateToEmployeeDto,
  CreateCandidateApplicationDto,
  CreateCandidateOfferDto,
  CreateCertificationDto,
  CreateGrievanceDto,
  CreateHelpdeskTicketDto,
  CreateJobOpeningDto,
  CreateJobRequisitionDto,
  CreatePerformanceCycleDto,
  CreatePipDto,
  DecidePerformanceRecommendationDto,
  DecideRequisitionDto,
  EnrollTrainingDto,
  HrmsAiDraftDto,
  InitiateOffboardingDto,
  InitiateOffboardingFnfDto,
  LaunchCycleReviewsDto,
  MoveApplicationStageDto,
  OfferStatusActionDto,
  ReassignOffboardingTasksDto,
  ReplyHelpdeskTicketDto,
  ReturnAssetDto,
  ScheduleInterviewDto,
  StartOnboardingPlanDto,
  SubmitExitInterviewDto,
  SubmitInterviewFeedbackDto,
  SubmitManagerAssessmentDto,
  SubmitPeerFeedbackDto,
  SubmitPerformanceRecommendationDto,
  SubmitPreJoiningFormDto,
  SubmitProbationReviewDto,
  SubmitSelfAssessmentDto,
  UpdateCareersSettingsDto,
  UpdateClearanceItemDto,
  UpdateEnrollmentProgressDto,
  UpdateGrievanceDto,
  UpdateOnboardingTaskDto,
  UpsertAssetDto,
  UpsertEmployeeGoalDto,
  UpsertEmployeeSkillDto,
  UpsertOnboardingTemplateDto,
  UpsertRoleCompetencyDto,
  UpsertSkillDto,
  UpsertSuccessionPlanDto,
  UpsertTrainingProgramDto,
  WithdrawPerformanceRecommendationDto,
} from '../dto/hrms-lifecycle.dto';
import { HrmsAssetsHelpdeskService } from '../services/hrms-assets-helpdesk.service';
import { HrmsLearningService } from '../services/hrms-learning.service';
import { HrmsOffboardingService } from '../services/hrms-offboarding.service';
import { HrmsOnboardingService } from '../services/hrms-onboarding.service';
import { HrmsPerformanceService } from '../services/hrms-performance.service';
import { HrmsRecruitmentService, UploadedFileLike } from '../services/hrms-recruitment.service';

@ApiTags('HRMS Lifecycle & Talent Management')
@Controller('workspaces/:workspaceId/hrms/lifecycle')
@UseGuards(JwtAuthGuard)
@ApiBearerAuth('JWT-Auth')
export class HrmsLifecycleController {
  constructor(
    private readonly recruitment: HrmsRecruitmentService,
    private readonly onboarding: HrmsOnboardingService,
    private readonly performance: HrmsPerformanceService,
    private readonly learning: HrmsLearningService,
    private readonly assetsHelpdesk: HrmsAssetsHelpdeskService,
    private readonly offboarding: HrmsOffboardingService,
  ) {}

  // ---- 1. Recruitment & ATS ----

  @Get('recruitment/settings')
  @ApiOperation({ summary: 'Get workspace public careers portal & retention settings' })
  getCareersSettings(@CurrentUser() u: { id: string }, @Param('workspaceId') wsId: string) {
    return this.recruitment.getCareersSettings(u.id, wsId);
  }

  @Patch('recruitment/settings')
  @ApiOperation({ summary: 'Update public careers portal & employee retention settings' })
  updateCareersSettings(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: UpdateCareersSettingsDto,
  ) {
    return this.recruitment.updateCareersSettings(u.id, wsId, dto);
  }

  @Get('recruitment/requisitions')
  @ApiOperation({ summary: 'List job requisitions' })
  listRequisitions(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Query('status') status?: string,
  ) {
    return this.recruitment.listRequisitions(u.id, wsId, status);
  }

  @Post('recruitment/requisitions')
  @ApiOperation({ summary: 'Create job requisition with optional hiring approval' })
  createRequisition(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: CreateJobRequisitionDto,
  ) {
    return this.recruitment.createRequisition(u.id, wsId, dto);
  }

  @Post('recruitment/requisitions/:id/decide')
  @ApiOperation({ summary: 'Approve, reject, or close a job requisition' })
  decideRequisition(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('id') id: string,
    @Body() dto: DecideRequisitionDto,
  ) {
    return this.recruitment.decideRequisition(u.id, wsId, id, dto);
  }

  @Get('recruitment/openings')
  @ApiOperation({ summary: 'List job openings' })
  listOpenings(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Query('status') status?: string,
  ) {
    return this.recruitment.listOpenings(u.id, wsId, status);
  }

  @Post('recruitment/openings')
  @ApiOperation({ summary: 'Create or update a job opening & pipeline' })
  upsertOpening(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: CreateJobOpeningDto,
  ) {
    return this.recruitment.upsertOpening(u.id, wsId, dto);
  }

  @Get('recruitment/pipeline')
  @ApiOperation({ summary: 'Get Kanban recruitment pipeline board' })
  getPipeline(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Query('openingId') openingId?: string,
  ) {
    return this.recruitment.getPipelineBoard(u.id, wsId, openingId);
  }

  @Post('recruitment/applications')
  @UseInterceptors(FileInterceptor('resume', { limits: { fileSize: 10 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Add candidate & application with optional private resume upload' })
  createApplication(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: CreateCandidateApplicationDto,
    @UploadedFile() file?: UploadedFileLike,
  ) {
    return this.recruitment.createCandidateApplication(u.id, wsId, dto, file);
  }

  @Post('recruitment/applications/:applicationId/stage')
  @ApiOperation({ summary: 'Move candidate application across recruitment stages' })
  moveStage(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('applicationId') applicationId: string,
    @Body() dto: MoveApplicationStageDto,
  ) {
    return this.recruitment.moveApplicationStage(u.id, wsId, applicationId, dto);
  }

  @Post('recruitment/candidates/:candidateId/communications')
  @ApiOperation({ summary: 'Append candidate communication history entry' })
  addCandidateComm(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('candidateId') candidateId: string,
    @Body() dto: AddCandidateCommDto,
  ) {
    return this.recruitment.addCandidateCommunication(u.id, wsId, candidateId, dto);
  }

  @Get('recruitment/candidates/:candidateId/resume')
  @ApiOperation({ summary: 'Download private candidate resume' })
  async downloadResume(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('candidateId') candidateId: string,
    @Res() res: Response,
  ) {
    const file = await this.recruitment.downloadCandidateResume(u.id, wsId, candidateId);
    applySafeDownloadHeaders(res, {
      mimeType: file.mimeType || 'application/octet-stream',
      fileName: file.fileName,
      buffer: file.buffer,
      inlineRequested: false,
    });
    res.send(file.buffer);
  }

  @Post('recruitment/interviews')
  @ApiOperation({ summary: 'Schedule interview and assign interviewers' })
  scheduleInterview(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: ScheduleInterviewDto,
  ) {
    return this.recruitment.scheduleInterview(u.id, wsId, dto);
  }

  @Post('recruitment/interviews/:interviewId/feedback')
  @ApiOperation({ summary: 'Submit structured interview feedback scorecard' })
  submitInterviewFeedback(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('interviewId') interviewId: string,
    @Body() dto: SubmitInterviewFeedbackDto,
  ) {
    return this.recruitment.submitInterviewFeedback(u.id, wsId, interviewId, dto);
  }

  @Post('recruitment/offers')
  @ApiOperation({ summary: 'Generate candidate offer letter with optional approval' })
  createOffer(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: CreateCandidateOfferDto,
  ) {
    return this.recruitment.createOffer(u.id, wsId, dto);
  }

  @Post('recruitment/offers/:offerId/action')
  @ApiOperation({ summary: 'Approve, send, accept, decline, or expire candidate offer' })
  actOnOffer(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('offerId') offerId: string,
    @Body() dto: OfferStatusActionDto,
  ) {
    return this.recruitment.actOnOffer(u.id, wsId, offerId, dto);
  }

  @Get('recruitment/offers/:offerId/pdf')
  @ApiOperation({ summary: 'Download branded candidate offer letter PDF' })
  async downloadOfferPdf(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('offerId') offerId: string,
    @Res() res: Response,
  ) {
    const pdf = await this.recruitment.renderOfferPdf(u.id, wsId, offerId);
    applySafeDownloadHeaders(res, {
      mimeType: 'application/pdf',
      fileName: pdf.fileName,
      buffer: pdf.buffer,
      inlineRequested: false,
    });
    res.send(pdf.buffer);
  }

  @Post('recruitment/applications/:applicationId/convert-employee')
  @ApiOperation({ summary: 'Convert hired candidate into Employee record without duplication' })
  convertCandidate(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('applicationId') applicationId: string,
    @Body() dto: ConvertCandidateToEmployeeDto,
  ) {
    return this.recruitment.convertCandidateToEmployee(u.id, wsId, applicationId, dto);
  }

  @Post('ai/draft')
  @ApiOperation({ summary: 'Optional Intellix AI draft helper (strictly requires human review)' })
  generateAiDraft(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: HrmsAiDraftDto,
  ) {
    return this.recruitment.generateAiDraft(u.id, wsId, dto);
  }

  // ---- 2. Onboarding & Probation ----

  @Get('onboarding/templates')
  @ApiOperation({ summary: 'List onboarding templates' })
  listOnboardingTemplates(@CurrentUser() u: { id: string }, @Param('workspaceId') wsId: string) {
    return this.onboarding.listTemplates(u.id, wsId);
  }

  @Post('onboarding/templates')
  @ApiOperation({ summary: 'Create or update an onboarding template' })
  upsertOnboardingTemplate(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: UpsertOnboardingTemplateDto,
  ) {
    return this.onboarding.upsertTemplate(u.id, wsId, dto);
  }

  @Get('onboarding/plans')
  @ApiOperation({ summary: 'List employee onboarding plans and probation statuses' })
  listOnboardingPlans(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Query('status') status?: string,
  ) {
    return this.onboarding.listPlans(u.id, wsId, status);
  }

  @Post('onboarding/plans')
  @ApiOperation({ summary: 'Start onboarding plan for an employee (auto-links Tasks if subscribed)' })
  startOnboardingPlan(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: StartOnboardingPlanDto,
  ) {
    return this.onboarding.startOnboardingPlan(u.id, wsId, dto);
  }

  @Patch('onboarding/tasks/:taskId')
  @ApiOperation({ summary: 'Update onboarding checklist item status' })
  updateOnboardingTask(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('taskId') taskId: string,
    @Body() dto: UpdateOnboardingTaskDto,
  ) {
    return this.onboarding.updateOnboardingTask(u.id, wsId, taskId, dto);
  }

  @Post('onboarding/plans/:planId/pre-joining')
  @ApiOperation({ summary: 'Submit pre-joining employee information form' })
  submitPreJoining(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('planId') planId: string,
    @Body() dto: SubmitPreJoiningFormDto,
  ) {
    return this.onboarding.submitPreJoiningForm(u.id, wsId, planId, dto);
  }

  @Post('onboarding/plans/:planId/probation-review')
  @ApiOperation({ summary: 'Confirm, extend, or submit probation review approval' })
  submitProbationReview(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('planId') planId: string,
    @Body() dto: SubmitProbationReviewDto,
  ) {
    return this.onboarding.submitProbationReview(u.id, wsId, planId, dto);
  }

  // ---- 3. Performance Management ----

  @Get('performance/cycles')
  @ApiOperation({ summary: 'List performance review cycles' })
  listCycles(@CurrentUser() u: { id: string }, @Param('workspaceId') wsId: string) {
    return this.performance.listCycles(u.id, wsId);
  }

  @Post('performance/cycles')
  @ApiOperation({ summary: 'Create or update performance review cycle' })
  upsertCycle(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: CreatePerformanceCycleDto,
  ) {
    return this.performance.upsertCycle(u.id, wsId, dto);
  }

  @Post('performance/cycles/:cycleId/launch')
  @ApiOperation({ summary: 'Initialize reviews for active employees in a performance cycle' })
  launchCycleReviews(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('cycleId') cycleId: string,
    @Body() dto: LaunchCycleReviewsDto,
  ) {
    return this.performance.launchCycleReviews(u.id, wsId, cycleId, dto);
  }

  @Get('performance/goals')
  @ApiOperation({ summary: 'List employee goals, OKRs, KPIs, and KRAs' })
  listGoals(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Query('employeeId') employeeId?: string,
    @Query('cycleId') cycleId?: string,
  ) {
    return this.performance.listGoals(u.id, wsId, { employeeId, cycleId });
  }

  @Post('performance/goals')
  @ApiOperation({ summary: 'Create or update employee goal/OKR/KPI' })
  upsertGoal(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: UpsertEmployeeGoalDto,
  ) {
    return this.performance.upsertGoal(u.id, wsId, dto);
  }

  @Get('performance/reviews')
  @ApiOperation({ summary: 'List performance reviews in scope' })
  listReviews(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Query('cycleId') cycleId?: string,
    @Query('employeeId') employeeId?: string,
  ) {
    return this.performance.listReviews(u.id, wsId, { cycleId, employeeId });
  }

  @Post('performance/reviews/:reviewId/self')
  @ApiOperation({ summary: 'Submit employee self-assessment' })
  submitSelfAssessment(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('reviewId') reviewId: string,
    @Body() dto: SubmitSelfAssessmentDto,
  ) {
    return this.performance.submitSelfAssessment(u.id, wsId, reviewId, dto);
  }

  @Post('performance/reviews/:reviewId/peer-feedback')
  @ApiOperation({ summary: 'Submit 360-degree peer feedback' })
  submitPeerFeedback(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('reviewId') reviewId: string,
    @Body() dto: SubmitPeerFeedbackDto,
  ) {
    return this.performance.submitPeerFeedback(u.id, wsId, reviewId, dto);
  }

  @Post('performance/reviews/:reviewId/manager')
  @ApiOperation({ summary: 'Submit manager weighted evaluation & human-entered rating' })
  submitManagerAssessment(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('reviewId') reviewId: string,
    @Body() dto: SubmitManagerAssessmentDto,
  ) {
    return this.performance.submitManagerAssessment(u.id, wsId, reviewId, dto);
  }

  @Post('performance/reviews/:reviewId/acknowledge')
  @ApiOperation({ summary: 'Employee acknowledges published review' })
  acknowledgeReview(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('reviewId') reviewId: string,
    @Body() dto: AcknowledgeReviewDto,
  ) {
    return this.performance.acknowledgeReview(u.id, wsId, reviewId, dto);
  }

  @Post('performance/reviews/:reviewId/recommendation')
  @ApiOperation({ summary: 'Submit promotion, increment, or designation recommendation for approval' })
  submitRecommendation(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('reviewId') reviewId: string,
    @Body() dto: SubmitPerformanceRecommendationDto,
  ) {
    return this.performance.submitRecommendation(u.id, wsId, reviewId, dto);
  }

  @Post('performance/reviews/:reviewId/recommendation/decide')
  @ApiOperation({ summary: 'Approve or reject performance appraisal recommendation' })
  decideRecommendation(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('reviewId') reviewId: string,
    @Body() dto: DecidePerformanceRecommendationDto,
  ) {
    return this.performance.decideRecommendation(u.id, wsId, reviewId, dto);
  }

  @Post('performance/reviews/:reviewId/recommendation/withdraw')
  @ApiOperation({ summary: 'Withdraw a pending performance appraisal recommendation' })
  withdrawRecommendation(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('reviewId') reviewId: string,
    @Body() dto: WithdrawPerformanceRecommendationDto,
  ) {
    return this.performance.withdrawRecommendation(u.id, wsId, reviewId, dto?.reason);
  }

  @Get('performance/employees/:employeeId/task-insights')
  @ApiOperation({ summary: 'Get optional read-only Task performance insights (never auto-rates)' })
  getTaskInsights(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('employeeId') employeeId: string,
    @Query('from') from?: string,
    @Query('to') to?: string,
  ) {
    return this.performance.getEmployeeTaskInsights(u.id, wsId, employeeId, from, to);
  }

  @Get('performance/pips')
  @ApiOperation({ summary: 'List Performance Improvement Plans' })
  listPips(@CurrentUser() u: { id: string }, @Param('workspaceId') wsId: string) {
    return this.performance.listPips(u.id, wsId);
  }

  @Post('performance/pips')
  @ApiOperation({ summary: 'Create a Performance Improvement Plan' })
  createPip(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: CreatePipDto,
  ) {
    return this.performance.createPip(u.id, wsId, dto);
  }

  @Post('performance/pips/:pipId/check-in')
  @ApiOperation({ summary: 'Record a PIP review meeting check-in' })
  addPipCheckIn(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('pipId') pipId: string,
    @Body() dto: AddPipCheckInDto,
  ) {
    return this.performance.addPipCheckIn(u.id, wsId, pipId, dto);
  }

  // ---- 4. Learning, Skills & Succession ----

  @Get('learning/skills')
  @ApiOperation({ summary: 'List skills, role competency matrix, and employee skill profiles' })
  listSkills(@CurrentUser() u: { id: string }, @Param('workspaceId') wsId: string) {
    return this.learning.listSkillsAndMatrix(u.id, wsId);
  }

  @Post('learning/skills')
  @ApiOperation({ summary: 'Create or update skill catalog entry' })
  upsertSkill(@CurrentUser() u: { id: string }, @Param('workspaceId') wsId: string, @Body() dto: UpsertSkillDto) {
    return this.learning.upsertSkill(u.id, wsId, dto);
  }

  @Post('learning/competencies')
  @ApiOperation({ summary: 'Set department/designation role competency target' })
  upsertCompetency(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: UpsertRoleCompetencyDto,
  ) {
    return this.learning.upsertRoleCompetency(u.id, wsId, dto);
  }

  @Post('learning/employee-skills')
  @ApiOperation({ summary: 'Update employee skill proficiency or manager assessment' })
  upsertEmployeeSkill(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: UpsertEmployeeSkillDto,
  ) {
    return this.learning.upsertEmployeeSkill(u.id, wsId, dto);
  }

  @Get('learning/skill-gaps')
  @ApiOperation({ summary: 'Get department-level skill gap analysis' })
  getSkillGaps(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Query('departmentId') departmentId?: string,
  ) {
    return this.learning.getDepartmentSkillGapAnalysis(u.id, wsId, departmentId);
  }

  @Get('learning/programs')
  @ApiOperation({ summary: 'List training programs and employee enrollments' })
  listTrainingPrograms(@CurrentUser() u: { id: string }, @Param('workspaceId') wsId: string) {
    return this.learning.listProgramsAndEnrollments(u.id, wsId);
  }

  @Post('learning/programs')
  @ApiOperation({ summary: 'Create or update a training program' })
  upsertProgram(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: UpsertTrainingProgramDto,
  ) {
    return this.learning.upsertTrainingProgram(u.id, wsId, dto);
  }

  @Post('learning/enrollments')
  @ApiOperation({ summary: 'Assign mandatory or optional training to employees' })
  enrollEmployees(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: EnrollTrainingDto,
  ) {
    return this.learning.enrollEmployees(u.id, wsId, dto);
  }

  @Patch('learning/enrollments/:enrollmentId')
  @ApiOperation({ summary: 'Update training completion progress and score' })
  updateEnrollment(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('enrollmentId') enrollmentId: string,
    @Body() dto: UpdateEnrollmentProgressDto,
  ) {
    return this.learning.updateEnrollmentProgress(u.id, wsId, enrollmentId, dto);
  }

  @Get('learning/certifications')
  @ApiOperation({ summary: 'List employee certifications and expiry reminders' })
  listCertifications(@CurrentUser() u: { id: string }, @Param('workspaceId') wsId: string) {
    return this.learning.listCertifications(u.id, wsId);
  }

  @Post('learning/certifications')
  @ApiOperation({ summary: 'Record an employee certification' })
  createCertification(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: CreateCertificationDto,
  ) {
    return this.learning.createCertification(u.id, wsId, dto);
  }

  @Get('learning/succession')
  @ApiOperation({ summary: 'List critical role succession plans' })
  listSuccession(@CurrentUser() u: { id: string }, @Param('workspaceId') wsId: string) {
    return this.learning.listSuccessionPlans(u.id, wsId);
  }

  @Post('learning/succession')
  @ApiOperation({ summary: 'Create or update a succession plan' })
  upsertSuccession(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: UpsertSuccessionPlanDto,
  ) {
    return this.learning.upsertSuccessionPlan(u.id, wsId, dto);
  }

  // ---- 5. Assets, HR Helpdesk & Confidential Grievances ----

  @Get('assets')
  @ApiOperation({ summary: 'List company or employee-assigned assets' })
  listAssets(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Query('status') status?: string,
    @Query('category') category?: string,
    @Query('mineOnly') mineOnly?: string,
  ) {
    return this.assetsHelpdesk.listAssets(u.id, wsId, { status, category, mineOnly });
  }

  @Post('assets')
  @ApiOperation({ summary: 'Create or update company asset in inventory' })
  upsertAsset(@CurrentUser() u: { id: string }, @Param('workspaceId') wsId: string, @Body() dto: UpsertAssetDto) {
    return this.assetsHelpdesk.upsertAsset(u.id, wsId, dto);
  }

  @Post('assets/:assetId/assign')
  @ApiOperation({ summary: 'Assign or transfer an asset to an employee' })
  assignAsset(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('assetId') assetId: string,
    @Body() dto: AssignOrTransferAssetDto,
  ) {
    return this.assetsHelpdesk.assignOrTransferAsset(u.id, wsId, assetId, dto);
  }

  @Post('assets/:assetId/return')
  @ApiOperation({ summary: 'Record asset return and condition' })
  returnAsset(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('assetId') assetId: string,
    @Body() dto: ReturnAssetDto,
  ) {
    return this.assetsHelpdesk.returnAsset(u.id, wsId, assetId, dto);
  }

  @Post('assets/assignments/:assignmentId/acknowledge')
  @ApiOperation({ summary: 'Employee acknowledges receipt of assigned asset' })
  acknowledgeAsset(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('assignmentId') assignmentId: string,
  ) {
    return this.assetsHelpdesk.acknowledgeAssetAssignment(u.id, wsId, assignmentId);
  }

  @Get('helpdesk/tickets')
  @ApiOperation({ summary: 'List employee service requests and HR support tickets' })
  listTickets(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Query('status') status?: string,
    @Query('mineOnly') mineOnly?: string,
  ) {
    return this.assetsHelpdesk.listTickets(u.id, wsId, { status, mineOnly });
  }

  @Post('helpdesk/tickets')
  @ApiOperation({ summary: 'Submit an employee service request or confidential HR ticket' })
  createTicket(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: CreateHelpdeskTicketDto,
  ) {
    return this.assetsHelpdesk.createTicket(u.id, wsId, dto);
  }

  @Post('helpdesk/tickets/:ticketId/reply')
  @ApiOperation({ summary: 'Reply to or update status on an HR support ticket' })
  replyTicket(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('ticketId') ticketId: string,
    @Body() dto: ReplyHelpdeskTicketDto,
  ) {
    return this.assetsHelpdesk.replyToTicket(u.id, wsId, ticketId, dto);
  }

  @Get('grievances')
  @ApiOperation({ summary: 'List own submitted grievances or investigate all (strictly restricted)' })
  listGrievances(@CurrentUser() u: { id: string }, @Param('workspaceId') wsId: string) {
    return this.assetsHelpdesk.listGrievances(u.id, wsId);
  }

  @Post('grievances')
  @UseInterceptors(FileInterceptor('attachment', { limits: { fileSize: 10 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'File an encrypted confidential or anonymous grievance' })
  createGrievance(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: CreateGrievanceDto,
    @UploadedFile() file?: UploadedFileLike,
  ) {
    return this.assetsHelpdesk.createGrievance(u.id, wsId, dto, file);
  }

  @Patch('grievances/:grievanceId')
  @ApiOperation({ summary: 'Investigate, update, or escalate confidential grievance (restricted)' })
  updateGrievance(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('grievanceId') grievanceId: string,
    @Body() dto: UpdateGrievanceDto,
  ) {
    return this.assetsHelpdesk.updateOrEscalateGrievance(u.id, wsId, grievanceId, dto);
  }

  // ---- 6. Offboarding & Employee Exit ----

  @Get('offboarding/cases')
  @ApiOperation({ summary: 'List employee offboarding cases and clearance checklists' })
  listOffboarding(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Query('status') status?: string,
  ) {
    return this.offboarding.listCases(u.id, wsId, status);
  }

  @Post('offboarding/cases')
  @ApiOperation({ summary: 'Submit resignation or initiate employee offboarding' })
  initiateOffboarding(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Body() dto: InitiateOffboardingDto,
  ) {
    return this.offboarding.initiateCase(u.id, wsId, dto);
  }

  @Post('offboarding/cases/:caseId/decide')
  @ApiOperation({ summary: 'Approve, reject, or withdraw offboarding request' })
  decideOffboarding(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('caseId') caseId: string,
    @Body() dto: ApproveOffboardingDto,
  ) {
    return this.offboarding.decideExit(u.id, wsId, caseId, dto);
  }

  @Patch('offboarding/clearances/:itemId')
  @ApiOperation({ summary: 'Clear, flag, or waive an offboarding clearance item' })
  updateClearance(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('itemId') itemId: string,
    @Body() dto: UpdateClearanceItemDto,
  ) {
    return this.offboarding.updateClearanceItem(u.id, wsId, itemId, dto);
  }

  @Post('offboarding/cases/:caseId/exit-interview')
  @ApiOperation({ summary: 'Submit structured exit interview form' })
  submitExitInterview(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('caseId') caseId: string,
    @Body() dto: SubmitExitInterviewDto,
  ) {
    return this.offboarding.submitExitInterview(u.id, wsId, caseId, dto);
  }

  @Post('offboarding/cases/:caseId/reassign-tasks')
  @ApiOperation({ summary: 'Reassign open workspace tasks from departing employee to replacement member' })
  reassignTasks(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('caseId') caseId: string,
    @Body() dto: ReassignOffboardingTasksDto,
  ) {
    return this.offboarding.reassignOpenTasks(u.id, wsId, caseId, dto);
  }

  @Post('offboarding/cases/:caseId/revoke-access')
  @ApiOperation({ summary: 'Revoke workspace access, enforce Last Owner Rule, and complete exit' })
  revokeAccess(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('caseId') caseId: string,
  ) {
    return this.offboarding.revokeAccessAndCompleteExit(u.id, wsId, caseId);
  }

  @Post('offboarding/cases/:caseId/initiate-fnf')
  @ApiOperation({ summary: 'Initiate linked Full-and-Final payroll settlement run' })
  initiateFnf(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('caseId') caseId: string,
    @Body() dto: InitiateOffboardingFnfDto,
  ) {
    return this.offboarding.initiateFullAndFinalPayroll(u.id, wsId, caseId, dto);
  }

  @Post('offboarding/cases/:caseId/generate-letters')
  @ApiOperation({ summary: 'Generate branded Relieving Letter and Experience Certificate PDFs' })
  generateExitLetters(
    @CurrentUser() u: { id: string },
    @Param('workspaceId') wsId: string,
    @Param('caseId') caseId: string,
  ) {
    return this.offboarding.generateExitLetters(u.id, wsId, caseId);
  }
}
