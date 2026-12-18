import { Global, Module } from '@nestjs/common';
import { PlatformAiController } from './controllers/platform-ai.controller';
import { WorkspaceAiController } from './controllers/workspace-ai.controller';
import { OpenRouterClient } from './openrouter/openrouter.client';
import { GroqClient } from './groq/groq.client';
import { AiProviderRegistry } from './providers/ai-provider.registry';
import { AiProvidersAdminService } from './services/ai-providers-admin.service';
import { PlatformAiProvidersController } from './controllers/platform-ai-providers.controller';
import { AiAdminService } from './services/ai-admin.service';
import { AiCacheService } from './services/ai-cache.service';
import { AiCatalogService } from './services/ai-catalog.service';
import { AiEngineService } from './services/ai-engine.service';
import { AiLedgerService } from './services/ai-ledger.service';
import { AiPromptsService } from './services/ai-prompts.service';
import { AiSchedulerService } from './services/ai-scheduler.service';
import { AiSettingsService } from './services/ai-settings.service';
import { AiTextService } from './services/ai-text.service';
import { AiToolRegistryService } from './services/ai-tool-registry.service';
import { AiAssistantToolsService } from './services/ai-assistant-tools.service';
import { AiAssistantService } from './services/ai-assistant.service';
import { AI_CONTROL_HOOKS } from './core/ai-hooks';
import { AiAlertsService } from './management/ai-alerts.service';
import { AiAnalyticsService } from './management/ai-analytics.service';
import { AiControlAdminService } from './management/ai-control-admin.service';
import { AiControlHooksService } from './management/ai-control-hooks.service';
import { AiControlStore } from './management/ai-control-store.service';
import { AiControlSchedulerService } from './management/ai-control-scheduler.service';
import { AiCreditsService } from './management/ai-credits.service';
import { AiBillingService } from './management/ai-billing.service';
import { WorkspaceAiBillingController } from './management/workspace-ai-billing.controller';
import { AiOpsService } from './management/ai-ops.service';
import { PlatformAiControlController } from './management/platform-ai-control.controller';
import { WorkspaceAiControlController } from './management/workspace-ai-control.controller';

/**
 * Intellix AI Engine. Global so any module can inject AiEngineService (complete / structured / transcribe),
 * AiTextService (generate / rewrite / summarize / translate / extract) and AiPromptsService (register templates).
 * Depends only on global modules: database, auth (secret box, rate limiter), RBAC, SaaS core and audit.
 */
@Global()
@Module({
  controllers: [
    WorkspaceAiController,
    PlatformAiController,
    PlatformAiProvidersController,
    WorkspaceAiControlController,
    PlatformAiControlController,
    WorkspaceAiBillingController,
  ],
  providers: [
    {
      provide: OpenRouterClient,
      useFactory: () =>
        new OpenRouterClient({
          appUrl: (process.env.APP_WEB_URL || 'http://localhost:3000').replace(/\/+$/, ''),
          appTitle: process.env.OPENROUTER_APP_TITLE || 'Intellix.Bot',
        }),
    },
    {
      // GROQ_API_BASE is validated against Groq's own host; an untrusted base disables Groq instead of leaking keys
      provide: GroqClient,
      useFactory: () => new GroqClient({ baseUrl: process.env.GROQ_API_BASE }),
    },
    AiProviderRegistry,
    AiProvidersAdminService,
    AiSettingsService,
    AiCatalogService,
    AiPromptsService,
    AiLedgerService,
    AiCacheService,
    AiToolRegistryService,
    AiEngineService,
    AiTextService,
    AiAssistantToolsService,
    AiAssistantService,
    AiAdminService,
    AiSchedulerService,
    // AI Management & Control Center
    AiControlStore,
    AiAlertsService,
    AiCreditsService,
    AiControlHooksService,
    { provide: AI_CONTROL_HOOKS, useExisting: AiControlHooksService },
    AiAnalyticsService,
    AiOpsService,
    AiControlAdminService,
    AiControlSchedulerService,
    AiBillingService,
  ],
  exports: [
    AiEngineService,
    AiToolRegistryService,
    AiAssistantService,
    AiTextService,
    AiPromptsService,
    AiCatalogService,
    AiSettingsService,
    AiProviderRegistry,
  ],
})
export class AiModule {}
