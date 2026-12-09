import { PrismaClient } from '@prisma/client';
import { writeMarker } from './setup';
import { ModelName, TableSet, WRITE_ORDER } from './tables';

type Delegate = {
  createMany(args: { data: unknown[]; skipDuplicates?: boolean }): Promise<{ count: number }>;
};

export interface WriteResult {
  inserted: Record<string, number>;
  skippedModels: string[];
}

/**
 * Inserts the plan in dependency order. Every row has a deterministic id and `skipDuplicates` is set,
 * so a second run (or a resumed one) inserts only what is missing and never changes existing rows.
 * Finished tables are recorded on the workspace marker, so a resumed run skips them entirely.
 */
export async function writePlan(
  prisma: PrismaClient,
  workspaceId: string,
  tables: TableSet,
  opts: { batchSize: number; completed: string[]; log: (m: string) => void },
): Promise<WriteResult> {
  const inserted: Record<string, number> = {};
  const skippedModels: string[] = [];
  const done = new Set(opts.completed);
  for (const model of WRITE_ORDER) {
    const rows = tables.get(model);
    if (!rows.length) continue;
    if (done.has(model)) {
      skippedModels.push(model);
      tables.release(model);
      continue;
    }
    const delegate = (prisma as unknown as Record<ModelName, Delegate>)[model];
    let count = 0;
    for (let i = 0; i < rows.length; i += opts.batchSize) {
      const res = await delegate.createMany({
        data: rows.slice(i, i + opts.batchSize),
        skipDuplicates: true,
      });
      count += res.count;
    }
    inserted[model] = count;
    opts.log(
      `${model.padEnd(28)} ${String(rows.length).padStart(7)} planned  ${String(count).padStart(7)} new`,
    );
    done.add(model);
    await writeMarker(prisma, workspaceId, { status: 'WRITING', completedModels: [...done] });
    tables.release(model);
  }
  for (const p of tables.patches) {
    if (p.model === 'hrmsTeam')
      await prisma.hrmsTeam.updateMany({ where: { id: p.id, workspaceId }, data: p.data });
    else await prisma.hrmsBranch.updateMany({ where: { id: p.id, workspaceId }, data: p.data });
  }
  return { inserted, skippedModels };
}
