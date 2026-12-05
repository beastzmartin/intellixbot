import { Global, Module } from '@nestjs/common';
import { AutomationCapabilityRegistry } from './capability-registry';

/**
 * Holds the capability registry. Global and dependency-free, so any module (AI, notifications, HRMS...) can register
 * its automation capabilities without importing AutomationsModule and without a dependency cycle.
 */
@Global()
@Module({ providers: [AutomationCapabilityRegistry], exports: [AutomationCapabilityRegistry] })
export class AutomationRegistryModule {}
