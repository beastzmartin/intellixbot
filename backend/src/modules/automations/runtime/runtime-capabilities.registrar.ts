import { Injectable, OnModuleInit } from '@nestjs/common';
import { AutomationCapabilityRegistry } from '../foundation/capability-registry';
import { RUNTIME_CAPABILITIES } from './runtime-capabilities';

@Injectable()
export class RuntimeCapabilitiesRegistrar implements OnModuleInit {
  constructor(private readonly registry: AutomationCapabilityRegistry) {}

  onModuleInit() {
    this.registry.registerMany(RUNTIME_CAPABILITIES);
  }
}
