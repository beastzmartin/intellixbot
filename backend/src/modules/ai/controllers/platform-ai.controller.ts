import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseIntPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import {
  Admin,
  AdminContext,
  Can,
  PlatformController,
  Sensitive,
} from '../../saas/platform/platform-admin.guard';
import {
  AiReasonDto,
  ModelsQueryDto,
  PlatformAiSettingsDto,
  PlatformApiKeyDto,
  PlatformRequestsQueryDto,
  PromptVersionDto,
  UsageQueryDto,
} from '../dto/ai.dto';
import { AiPlatformConfig } from '../core/ai.constants';
import { AiAdminService } from '../services/ai-admin.service';

@ApiTags('Platform AI Engine')
@PlatformController()
@Controller('platform/ai')
export class PlatformAiController {
  constructor(private readonly admin: AiAdminService) {}

  @Get('overview')
  @Can('ai.read')
  @ApiOperation({
    summary: 'Key status, catalog status, spend against budgets, usage and top workspaces',
  })
  overview(@Query() q: UsageQueryDto) {
    return this.admin.platformOverview(q.days || 30);
  }

  @Get('settings')
  @Can('ai.read')
  settings() {
    return this.admin.platformSettings();
  }

  @Put('settings')
  @Can('ai.manage')
  @ApiOperation({
    summary: 'Default and fallback models, feature models, routing, limits, budgets (audited)',
  })
  updateSettings(@Admin() a: AdminContext, @Body() dto: PlatformAiSettingsDto) {
    const { reason, ...patch } = dto;
    return this.admin.updatePlatformSettings(
      a,
      patch as unknown as Partial<AiPlatformConfig>,
      reason,
    );
  }

  @Put('key')
  @Can('ai.manage')
  @Sensitive()
  @ApiOperation({
    summary: 'Save the platform OpenRouter key (verified, stored encrypted, never returned)',
  })
  setKey(@Admin() a: AdminContext, @Body() dto: PlatformApiKeyDto) {
    return this.admin.setPlatformKey(a, dto.apiKey.trim(), dto.reason);
  }

  @Delete('key')
  @Can('ai.manage')
  @Sensitive()
  removeKey(@Admin() a: AdminContext, @Body() dto: AiReasonDto) {
    return this.admin.removePlatformKey(a, dto.reason);
  }

  @Post('key/test')
  @Can('ai.manage')
  @Throttle({ default: { ttl: 60_000, limit: 12 } })
  testKey() {
    return this.admin.testPlatformKey();
  }

  @Get('models')
  @Can('ai.read')
  @ApiOperation({ summary: 'Live OpenRouter catalog with current prices' })
  models(@Query() q: ModelsQueryDto) {
    return this.admin.platformModels(q);
  }

  @Post('models/refresh')
  @Can('ai.manage')
  @Throttle({ default: { ttl: 60_000, limit: 6 } })
  refresh(@Admin() a: AdminContext) {
    return this.admin.refreshCatalog(a);
  }

  @Get('requests')
  @Can('ai.read')
  requests(@Query() q: PlatformRequestsQueryDto) {
    return this.admin.platformRequests(q);
  }

  @Post('reconcile')
  @Can('ai.manage')
  @ApiOperation({
    summary:
      'Replace estimated costs with recorded costs, release abandoned reservations, prune cache',
  })
  reconcile() {
    return this.admin.reconcile();
  }

  @Get('prompts')
  @Can('ai.read')
  prompts() {
    return this.admin.listPrompts();
  }

  @Post('prompts/:key/versions')
  @Can('ai.manage')
  createVersion(
    @Admin() a: AdminContext,
    @Param('key') key: string,
    @Body() dto: PromptVersionDto,
  ) {
    return this.admin.createPromptVersion(a, key, dto, dto.reason);
  }

  @Post('prompts/:key/versions/:version/activate')
  @Can('ai.manage')
  activate(
    @Admin() a: AdminContext,
    @Param('key') key: string,
    @Param('version', ParseIntPipe) version: number,
    @Body() dto: AiReasonDto,
  ) {
    return this.admin.activatePromptVersion(a, key, version, dto.reason);
  }
}
