import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { BUILTIN_TEMPLATES, PromptTemplate, checkTemplate } from '../prompts/prompt-templates';

export interface ResolvedTemplate extends PromptTemplate {
  source: 'BUILTIN' | 'PUBLISHED';
}

/**
 * Versioned prompt templates. Code supplies version 1 of each template (and other modules register theirs);
 * Super Admins publish later versions, activate one, or roll back to an earlier one. Requests record the exact
 * template key and version they used.
 */
@Injectable()
export class AiPromptsService {
  private readonly builtins = new Map<string, PromptTemplate>(
    BUILTIN_TEMPLATES.map((t) => [t.key, t]),
  );
  private activeCache = new Map<
    string,
    { at: number; row: { version: number; systemPrompt: string; userPrompt: string } | null }
  >();

  constructor(private readonly prisma: PrismaService) {}

  /** Lets other modules (tasks, ideas, reports, …) ship their own templates through the same versioning. */
  register(template: PromptTemplate) {
    const problems = checkTemplate(template);
    if (problems.length)
      throw new Error(`Prompt template ${template.key} is invalid: ${problems.join('; ')}`);
    this.builtins.set(template.key, template);
  }

  has(key: string) {
    return this.builtins.has(key);
  }

  async resolve(key: string): Promise<ResolvedTemplate> {
    const base = this.builtins.get(key);
    if (!base)
      throw new NotFoundException({
        code: 'AI_TEMPLATE_NOT_FOUND',
        message: `Unknown prompt template "${key}".`,
      });
    const cached = this.activeCache.get(key);
    let row = cached && Date.now() - cached.at < 10_000 ? cached.row : undefined;
    if (row === undefined) {
      row = await this.prisma.aiPromptVersion.findFirst({
        where: { templateKey: key, status: 'ACTIVE' },
        select: { version: true, systemPrompt: true, userPrompt: true },
      });
      this.activeCache.set(key, { at: Date.now(), row });
    }
    if (!row) return { ...base, source: 'BUILTIN' };
    return {
      ...base,
      version: row.version,
      system: row.systemPrompt,
      user: row.userPrompt,
      source: 'PUBLISHED',
    };
  }

  async list() {
    const rows = await this.prisma.aiPromptVersion.findMany({
      orderBy: [{ templateKey: 'asc' }, { version: 'desc' }],
    });
    return [...this.builtins.values()].map((t) => {
      const versions = rows.filter((r) => r.templateKey === t.key);
      const active = versions.find((v) => v.status === 'ACTIVE');
      return {
        key: t.key,
        description: t.description,
        required: t.required,
        optional: t.optional,
        activeVersion: active ? active.version : t.version,
        activeSource: active ? 'PUBLISHED' : 'BUILTIN',
        builtin: { version: t.version, system: t.system, user: t.user },
        versions: versions.map((v) => ({
          id: v.id,
          version: v.version,
          status: v.status,
          system: v.systemPrompt,
          user: v.userPrompt,
          notes: v.notes,
          createdBy: v.createdBy,
          createdAt: v.createdAt,
          activatedAt: v.activatedAt,
        })),
      };
    });
  }

  /** Adds a DRAFT version. Its number is one above every existing version, built-in included. */
  async createVersion(
    key: string,
    input: { system: string; user: string; notes?: string | null },
    userId: string | null,
  ) {
    const base = this.builtins.get(key);
    if (!base)
      throw new NotFoundException({
        code: 'AI_TEMPLATE_NOT_FOUND',
        message: `Unknown prompt template "${key}".`,
      });
    const problems = checkTemplate({
      required: base.required,
      optional: base.optional,
      system: input.system,
      user: input.user,
    });
    if (problems.length) {
      throw new BadRequestException({
        code: 'AI_TEMPLATE_INVALID',
        message: problems.join('. '),
        fieldIssues: problems.map((p) => ({ field: 'user', message: p })),
      });
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const max = await this.prisma.aiPromptVersion.aggregate({
        where: { templateKey: key },
        _max: { version: true },
      });
      const version = Math.max(base.version, max._max.version || 0) + 1;
      try {
        return await this.prisma.aiPromptVersion.create({
          data: {
            templateKey: key,
            version,
            systemPrompt: input.system,
            userPrompt: input.user,
            notes: input.notes || null,
            createdBy: userId,
          },
        });
      } catch (err) {
        if ((err as { code?: string })?.code !== 'P2002') throw err; // another admin took this number; try the next one
      }
    }
    throw new ConflictException({
      code: 'AI_TEMPLATE_CONFLICT',
      message: 'Another version was published at the same time. Try again.',
    });
  }

  /** Makes a version ACTIVE; the previously active one becomes RETIRED. Version = builtin reverts to code. */
  async activate(key: string, version: number) {
    const base = this.builtins.get(key);
    if (!base)
      throw new NotFoundException({
        code: 'AI_TEMPLATE_NOT_FOUND',
        message: `Unknown prompt template "${key}".`,
      });
    const previous = await this.prisma.aiPromptVersion.findFirst({
      where: { templateKey: key, status: 'ACTIVE' },
    });
    if (version === base.version) {
      await this.prisma.aiPromptVersion.updateMany({
        where: { templateKey: key, status: 'ACTIVE' },
        data: { status: 'RETIRED' },
      });
    } else {
      const row = await this.prisma.aiPromptVersion.findUnique({
        where: { templateKey_version: { templateKey: key, version } },
      });
      if (!row)
        throw new NotFoundException({
          code: 'AI_TEMPLATE_VERSION_NOT_FOUND',
          message: `Version ${version} of "${key}" does not exist.`,
        });
      await this.prisma.$transaction([
        this.prisma.aiPromptVersion.updateMany({
          where: { templateKey: key, status: 'ACTIVE' },
          data: { status: 'RETIRED' },
        }),
        this.prisma.aiPromptVersion.update({
          where: { id: row.id },
          data: { status: 'ACTIVE', activatedAt: new Date() },
        }),
      ]);
    }
    this.activeCache.delete(key);
    return { key, activeVersion: version, previousVersion: previous?.version ?? base.version };
  }
}
