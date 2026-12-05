import { Injectable, OnModuleInit } from '@nestjs/common';
import { AutomationCapabilityRegistry } from './capability-registry';
import { CORE_AUTOMATION_CAPABILITIES } from './core-capabilities';

/** Registers what the automations module owns. */
@Injectable()
export class CoreAutomationCapabilitiesRegistrar implements OnModuleInit {
  constructor(private readonly registry: AutomationCapabilityRegistry) {}

  onModuleInit() {
    this.registry.registerMany(CORE_AUTOMATION_CAPABILITIES);
  }
}
