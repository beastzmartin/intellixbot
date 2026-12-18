import { Body, Controller, Get, HttpCode, HttpStatus, Param, Post, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import { JwtAuthGuard } from '../../auth/guards/jwt-auth.guard';
import { RequirePermissions } from '../../rbac/decorators/require-permissions.decorator';
import { PermissionGuard } from '../../rbac/guards/permission.guard';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { TemplateMarketplaceService } from './template-marketplace.service';
import { TemplateInstallDto, TemplatePreviewDto } from './templates.dto';

/** Industry template marketplace (Master Prompt 04). Installing never creates stock or switches features on. */
@ApiTags('Industry Templates')
@Controller('workspaces/:workspaceId/resources/templates')
@UseGuards(JwtAuthGuard, PermissionGuard)
@ApiBearerAuth('JWT-Auth')
export class TemplatesController {
  constructor(private readonly templates: TemplateMarketplaceService) {}

  @Get()
  @RequirePermissions(PermissionKey.RESOURCES_TEMPLATES_VIEW)
  list(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Query('search') search?: string, @Query('category') category?: string) {
    return this.templates.list(u, ws, { search, category });
  }

  @Get('installations')
  @RequirePermissions(PermissionKey.RESOURCES_TEMPLATES_VIEW)
  history(@CurrentUser('id') u: string, @Param('workspaceId') ws: string) {
    return this.templates.history(u, ws);
  }

  @Get(':key')
  @RequirePermissions(PermissionKey.RESOURCES_TEMPLATES_VIEW)
  detail(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('key') key: string) {
    return this.templates.detail(u, ws, key);
  }

  @Post(':key/preview')
  @RequirePermissions(PermissionKey.RESOURCES_TEMPLATES_INSTALL)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Read-only installation plan: creates, reuses, conflicts, unavailable features and quota impact' })
  preview(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('key') key: string, @Body() dto: TemplatePreviewDto) {
    return this.templates.preview(u, ws, key, dto);
  }

  @Post(':key/install')
  @RequirePermissions(PermissionKey.RESOURCES_TEMPLATES_INSTALL)
  install(@CurrentUser('id') u: string, @Param('workspaceId') ws: string, @Param('key') key: string, @Body() dto: TemplateInstallDto) {
    return this.templates.install(u, ws, key, dto);
  }
}
