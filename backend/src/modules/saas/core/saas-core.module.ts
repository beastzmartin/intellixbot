import { Global, Module } from '@nestjs/common';
import { AllowancesService } from './allowances.service';
import { CentralWalletService } from './central-wallet.service';
import { EntitlementsService } from './entitlements.service';
import { MessageLogService } from './message-log.service';
import { MeteringService } from './metering.service';
import { PlatformAuditService } from './platform-audit.service';
import { PlatformSettingsService } from './platform-settings.service';
import { SaasSeedService } from './saas-seed.service';
import { SubscriptionsService } from './subscriptions.service';
import { WalletsService } from './wallets.service';
import { UnifiedEntitlementsService } from './unified-entitlements.service';
import { WalletLedgerEngine } from './wallet-ledger.engine';

const services = [
  PlatformSettingsService,
  AllowancesService,
  SubscriptionsService,
  UnifiedEntitlementsService,
  EntitlementsService,
  WalletsService,
  CentralWalletService,
  WalletLedgerEngine,
  MeteringService,
  MessageLogService,
  PlatformAuditService,
  SaasSeedService,
];

/** Depends only on the database, so any module can enforce entitlements without a cycle. */
@Global()
@Module({ providers: services, exports: services })
export class SaasCoreModule {}
