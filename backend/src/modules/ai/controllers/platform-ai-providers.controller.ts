import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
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
  ModelCapabilitiesDto,
  ModelPriceDto,
  ModelRefDto,
  ProviderKeyDisabledDto,
  ProviderKeyDto,
  ProviderModelsQueryDto,
  ProviderReasonDto,
  ProviderRoutingDto,
  SpeechSettingsDto,
  IntelligenceSettingsDto,
  WorkspaceProviderPreferenceDto,
} from '../dto/ai-providers.dto';
import { AiProvidersAdminService } from '../services/ai-providers-admin.service';

const P = AiProvidersAdminService.parseProvider;

/**
 * AI providers (OpenRouter and Groq) for platform administrators: credentials, connectivity, catalog sync, prices
 * and routing policy. Keys are write-only. Workspace keys (BYOK) are managed here too, since workspace AI settings
 * are platform-managed; workspace APIs never see platform credentials.
 */
@ApiTags('Platform AI Providers')
@PlatformController()
@Controller('platform/ai/providers')
export class PlatformAiProvidersController {
  constructor(private readonly svc: AiProvidersAdminService) {}

  @Get()
  @Can('ai.read')
  @ApiOperation({
    summary: 'Providers with credential status (masked), catalog sync and routing policy',
  })
  overview() {
    return this.svc.overview();
  }

  @Get('health')
  @Can('ai.read')
  @ApiOperation({
    summary:
      '24h provider operational telemetry: error rates, 429s, timeouts, circuit breakers and key events',
  })
  health() {
    return this.svc.health();
  }

  @Put('routing')
  @Can('ai.manage')
  @ApiOperation({
    summary: 'Routing strategy, provider switches and fallback authorisation (audited)',
  })
  routing(@Admin() a: AdminContext, @Body() dto: ProviderRoutingDto) {
    const { reason, ...patch } = dto;
    return this.svc.updateRouting(a, patch, reason);
  }

  @Put('speech')
  @Can('ai.manage')
  @ApiOperation({ summary: 'Text-to-speech switch, model and voice (opt-in; audited)' })
  speech(@Admin() a: AdminContext, @Body() dto: SpeechSettingsDto) {
    const { reason, ...patch } = dto;
    return this.svc.updateSpeech(a, patch, reason);
  }

  @Put('intelligence')
  @Can('ai.manage')
  @ApiOperation({
    summary: 'Tool calling and image input switches and limits (off by default; audited)',
  })
  intelligence(@Admin() a: AdminContext, @Body() dto: IntelligenceSettingsDto) {
    const { reason, ...patch } = dto;
    return this.svc.updateIntelligence(a, patch, reason);
  }

  @Get('models')
  @Can('ai.read')
  models(@Query() q: ProviderModelsQueryDto) {
    return this.svc.models(q.provider, Boolean(q.includeUnavailable));
  }

  @Put('models/price')
  @Can('ai.manage')
  @ApiOperation({ summary: 'Enter a cited price for a model whose provider publishes none (Groq)' })
  setPrice(@Admin() a: AdminContext, @Body() dto: ModelPriceDto) {
    return this.svc.setModelPrice(a, dto);
  }

  @Delete('models/price')
  @Can('ai.manage')
  clearPrice(@Admin() a: AdminContext, @Body() dto: ModelRefDto) {
    return this.svc.clearModelPrice(a, dto.modelId, dto.reason);
  }

  @Put('models/capabilities')
  @Can('ai.manage')
  @ApiOperation({ summary: 'Override verified capability metadata of a Groq model' })
  setCapabilities(@Admin() a: AdminContext, @Body() dto: ModelCapabilitiesDto) {
    const { modelId, reason, ...caps } = dto;
    return this.svc.setModelCapabilities(
      a,
      modelId,
      { ...caps, docsUrl: caps.docsUrl ?? null },
      reason,
    );
  }

  @Get('workspaces/:workspaceId')
  @Can('ai.read')
  workspace(@Param('workspaceId', ParseUUIDPipe) workspaceId: string) {
    return this.svc.workspaceStatus(workspaceId);
  }

  @Put('workspaces/:workspaceId/preference')
  @Can('ai.manage')
  workspacePreference(
    @Admin() a: AdminContext,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Body() dto: WorkspaceProviderPreferenceDto,
  ) {
    return this.svc.setWorkspaceProviderPreference(
      a,
      workspaceId,
      dto.providerPreference,
      dto.reason,
    );
  }

  @Put('workspaces/:workspaceId/:provider/key')
  @Can('ai.manage')
  @Sensitive()
  @ApiOperation({
    summary:
      "Save a workspace's own key (BYOK) for a provider: verified, encrypted, never returned",
  })
  setWorkspaceKey(
    @Admin() a: AdminContext,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('provider') provider: string,
    @Body() dto: ProviderKeyDto,
  ) {
    return this.svc.setWorkspaceKey(a, workspaceId, P(provider), dto.apiKey.trim(), dto.reason);
  }

  @Delete('workspaces/:workspaceId/:provider/key')
  @Can('ai.manage')
  @Sensitive()
  removeWorkspaceKey(
    @Admin() a: AdminContext,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('provider') provider: string,
    @Body() dto: ProviderReasonDto,
  ) {
    return this.svc.removeWorkspaceKey(a, workspaceId, P(provider), dto.reason);
  }

  @Put('workspaces/:workspaceId/:provider/key/disabled')
  @Can('ai.manage')
  disableWorkspaceKey(
    @Admin() a: AdminContext,
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('provider') provider: string,
    @Body() dto: ProviderKeyDisabledDto,
  ) {
    return this.svc.setWorkspaceKeyDisabled(a, workspaceId, P(provider), dto.disabled, dto.reason);
  }

  @Post('workspaces/:workspaceId/:provider/key/test')
  @Can('ai.manage')
  @Throttle({ default: { ttl: 60_000, limit: 12 } })
  testWorkspaceKey(
    @Param('workspaceId', ParseUUIDPipe) workspaceId: string,
    @Param('provider') provider: string,
  ) {
    return this.svc.testWorkspaceKey(workspaceId, P(provider));
  }

  @Put(':provider/key')
  @Can('ai.manage')
  @Sensitive()
  @ApiOperation({
    summary: 'Save or rotate the platform key of a provider (verified first, never returned)',
  })
  setKey(
    @Admin() a: AdminContext,
    @Param('provider') provider: string,
    @Body() dto: ProviderKeyDto,
  ) {
    return this.svc.setPlatformKey(a, P(provider), dto.apiKey.trim(), dto.reason);
  }

  @Delete(':provider/key')
  @Can('ai.manage')
  @Sensitive()
  removeKey(
    @Admin() a: AdminContext,
    @Param('provider') provider: string,
    @Body() dto: ProviderReasonDto,
  ) {
    return this.svc.removePlatformKey(a, P(provider), dto.reason);
  }

  @Put(':provider/key/disabled')
  @Can('ai.manage')
  disableKey(
    @Admin() a: AdminContext,
    @Param('provider') provider: string,
    @Body() dto: ProviderKeyDisabledDto,
  ) {
    return this.svc.setPlatformKeyDisabled(a, P(provider), dto.disabled, dto.reason);
  }

  @Post(':provider/key/test')
  @Can('ai.manage')
  @Throttle({ default: { ttl: 60_000, limit: 12 } })
  testKey(@Param('provider') provider: string) {
    return this.svc.testPlatformKey(P(provider));
  }

  @Post(':provider/models/sync')
  @Can('ai.manage')
  @Throttle({ default: { ttl: 60_000, limit: 6 } })
  sync(@Admin() a: AdminContext, @Param('provider') provider: string) {
    return this.svc.syncCatalog(a, P(provider));
  }

  @Post(':provider/circuit/reset')
  @Can('ai.manage')
  @ApiOperation({ summary: 'Clear open/half-open circuit breakers for a provider (audited)' })
  resetCircuit(
    @Admin() a: AdminContext,
    @Param('provider') provider: string,
    @Body() dto: ProviderReasonDto,
  ) {
    return this.svc.resetCircuit(a, P(provider), dto.reason);
  }
}
