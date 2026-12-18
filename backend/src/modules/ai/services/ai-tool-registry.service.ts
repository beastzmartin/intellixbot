import { Injectable, Logger } from '@nestjs/common';
import { checkToolDefinition, RegisteredTool, toolAllowedFor } from '../core/ai-tools';

/**
 * The only tools an AI model can reach. Modules register read-only tools at start-up; the registry refuses
 * definitions that are not closed, could name an identity, or have unbounded time or output. Nothing at run time can
 * add a tool, and a model can only ask for tools the calling feature was given.
 */
@Injectable()
export class AiToolRegistryService {
  private readonly logger = new Logger(AiToolRegistryService.name);
  private readonly tools = new Map<string, RegisteredTool>();

  register(tool: RegisteredTool): void {
    const problems = checkToolDefinition(tool);
    if (problems.length) throw new Error(`AI tool refused: ${problems.join('; ')}`);
    if (this.tools.has(tool.name)) throw new Error(`AI tool ${tool.name} is already registered`);
    this.tools.set(tool.name, tool);
    this.logger.log(`AI tool registered: ${tool.name} (${tool.sensitivity})`);
  }

  has(name: string): boolean {
    return this.tools.has(name);
  }

  get(name: string): RegisteredTool | null {
    return this.tools.get(name) ?? null;
  }

  /** Tools a feature may offer, restricted to `names` when given. */
  forFeature(feature: string, names?: string[]): RegisteredTool[] {
    return [...this.tools.values()].filter(
      (t) => toolAllowedFor(t, feature) && (!names || names.includes(t.name)),
    );
  }

  list(): Array<{ name: string; description: string; sensitivity: string; features: string[] }> {
    return [...this.tools.values()].map((t) => ({
      name: t.name,
      description: t.description,
      sensitivity: t.sensitivity,
      features: t.features,
    }));
  }
}
