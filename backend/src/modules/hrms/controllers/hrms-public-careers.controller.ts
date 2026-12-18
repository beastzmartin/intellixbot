import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { PublicCareerApplyDto } from '../dto/hrms-lifecycle.dto';
import { HrmsRecruitmentService, UploadedFileLike } from '../services/hrms-recruitment.service';

/**
 * Unauthenticated Public Careers Portal endpoints (protected by global ThrottlerGuard
 * and workspace opt-in careersPortalEnabled + isPublic job flags).
 */
@ApiTags('Public Careers Portal')
@Controller('public/careers')
export class HrmsPublicCareersController {
  constructor(private readonly recruitment: HrmsRecruitmentService) {}

  @Get(':workspaceSlug')
  @ApiOperation({ summary: 'List publicly open roles for an opted-in active organization careers portal' })
  getPortal(@Param('workspaceSlug') workspaceSlug: string) {
    return this.recruitment.getPublicCareersPortal(workspaceSlug);
  }

  @Get(':workspaceSlug/jobs/:openingId')
  @ApiOperation({ summary: 'Fetch details for a single publicly eligible open role' })
  getJobDetail(@Param('workspaceSlug') workspaceSlug: string, @Param('openingId') openingId: string) {
    return this.recruitment.getPublicJobDetail(workspaceSlug, openingId);
  }

  @Post(':workspaceSlug/jobs/:openingId/apply')
  @UseInterceptors(FileInterceptor('resume', { limits: { fileSize: 10 * 1024 * 1024 } }))
  @ApiOperation({ summary: 'Submit a public job application with optional resume upload' })
  applyToJob(
    @Param('workspaceSlug') workspaceSlug: string,
    @Param('openingId') openingId: string,
    @Body() dto: PublicCareerApplyDto,
    @UploadedFile() file?: UploadedFileLike,
  ) {
    return this.recruitment.submitPublicApplication(workspaceSlug, openingId, dto, file);
  }
}
