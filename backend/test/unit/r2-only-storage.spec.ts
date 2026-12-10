import * as fs from 'fs';
import * as path from 'path';
import { PlatformIntegrationsService } from '../../src/modules/integrations/platform-integrations.service';
import {
  LocalToR2Migrator,
  MigrationStore,
} from '../../src/modules/integrations/local-to-r2-migration';
import { STORAGE_PROVIDER_UNAVAILABLE } from '../../src/modules/integrations/storage-errors';
import {
  StorageDriver,
  StorageHeadResult,
  StorageUploadInput,
  StorageUploadResult,
} from '../../src/modules/integrations/storage-driver.interface';

type Row = {
  id: string;
  key: string;
  category: string;
  isEnabled: boolean;
  isDefault: boolean;
  configJson: string;
  credentialsEncrypted: string | null;
  name: string;
};

const R2_CONFIG = JSON.stringify({
  accountId: 'acc',
  bucketName: 'files',
  endpoint: 'https://acc.r2.cloudflarestorage.com',
  pathPrefix: 'prod',
});
const R2_CREDS = JSON.stringify({ accessKeyId: 'AKIA', secretAccessKey: 'secret' });

function buildService(opts: {
  r2Default: boolean;
  r2Complete: boolean;
  r2Enabled?: boolean;
  localEnabled: boolean;
}) {
  const rows: Row[] = [
    {
      id: 'l',
      key: 'LOCAL_STORAGE',
      category: 'STORAGE',
      name: 'Local Server Storage',
      isEnabled: opts.localEnabled,
      isDefault: !opts.r2Default,
      configJson: '{}',
      credentialsEncrypted: null,
    },
    {
      id: 'r',
      key: 'CLOUDFLARE_R2',
      category: 'STORAGE',
      name: 'Cloudflare R2',
      isEnabled: opts.r2Enabled ?? true,
      isDefault: opts.r2Default,
      configJson: R2_CONFIG,
      credentialsEncrypted: opts.r2Complete ? R2_CREDS : null,
    },
  ];
  const prisma = {
    platformIntegration: {
      findMany: jest.fn(async (args?: { where?: { category?: string }; select?: unknown }) => {
        if (args?.select) {
          return [
            'LOCAL_STORAGE',
            'CLOUDFLARE_R2',
            'GOOGLE_MAPS',
            'GOOGLE_OAUTH',
            'GOOGLE_CALENDAR_OAUTH',
            'INTELLIX_WHATSAPP',
            'TRANSACTIONAL_EMAIL_SMTP',
          ].map((key) => ({ key }));
        }
        return rows.filter((r) => !args?.where?.category || r.category === args.where.category);
      }),
      findUnique: jest.fn(
        async ({ where }: { where: { key: string } }) =>
          rows.find((r) => r.key === where.key) || null,
      ),
      upsert: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    $transaction: jest.fn(async () => []),
  };
  const secretBox = { seal: (v: string) => v, open: (v: string) => v };
  const service = new PlatformIntegrationsService(prisma as never, secretBox as never, {} as never);
  return { service, rows, prisma };
}

describe('R2-only storage: provider selection', () => {
  it('sends uploads to R2 when it is the complete, enabled default', async () => {
    const { service } = buildService({ r2Default: true, r2Complete: true, localEnabled: false });
    await expect(service.getDefaultStorageProvider()).resolves.toMatchObject({
      key: 'CLOUDFLARE_R2',
    });
  });

  it('refuses uploads when R2 is incomplete and local uploads are switched off', async () => {
    const { service } = buildService({ r2Default: true, r2Complete: false, localEnabled: false });
    await expect(service.getDefaultStorageProvider()).rejects.toMatchObject({
      status: 503,
      response: { code: STORAGE_PROVIDER_UNAVAILABLE },
    });
  });

  it('refuses uploads when the R2 default is disabled and local uploads are switched off', async () => {
    const { service } = buildService({
      r2Default: true,
      r2Complete: true,
      r2Enabled: false,
      localEnabled: false,
    });
    await expect(service.getDefaultStorageProvider()).rejects.toMatchObject({ status: 503 });
  });

  it('uses local disk only while local uploads are allowed', async () => {
    const { service } = buildService({ r2Default: true, r2Complete: false, localEnabled: true });
    await expect(service.getDefaultStorageProvider()).resolves.toMatchObject({
      key: 'LOCAL_STORAGE',
    });
    const localDefault = buildService({ r2Default: false, r2Complete: false, localEnabled: true });
    await expect(localDefault.service.getDefaultStorageProvider()).resolves.toMatchObject({
      key: 'LOCAL_STORAGE',
    });
  });

  it('switches local uploads off when R2 becomes the default', async () => {
    const { service } = buildService({ r2Default: false, r2Complete: true, localEnabled: true });
    const svc = service as unknown as Record<string, jest.Mock>;
    jest.spyOn(svc, 'recordAudit' as never).mockResolvedValue(undefined as never);
    jest.spyOn(svc, 'getIntegrationDetail' as never).mockResolvedValue({} as never);
    const toggle = jest.spyOn(service, 'toggleIntegration').mockResolvedValue({} as never);
    await service.setDefaultStorageProvider(
      'CLOUDFLARE_R2',
      { userId: 'admin', label: 'Admin' } as never,
      'move to R2',
    );
    expect(toggle).toHaveBeenCalledWith(
      'LOCAL_STORAGE',
      false,
      expect.anything(),
      expect.stringContaining('move to R2'),
    );
  });

  it('does not switch local uploads off when local storage is made the default', async () => {
    const { service } = buildService({ r2Default: true, r2Complete: true, localEnabled: true });
    const svc = service as unknown as Record<string, jest.Mock>;
    jest.spyOn(svc, 'recordAudit' as never).mockResolvedValue(undefined as never);
    jest.spyOn(svc, 'getIntegrationDetail' as never).mockResolvedValue({} as never);
    const toggle = jest.spyOn(service, 'toggleIntegration').mockResolvedValue({} as never);
    await service.setDefaultStorageProvider(
      'LOCAL_STORAGE',
      { userId: 'admin', label: 'Admin' } as never,
      'rollback',
    );
    expect(toggle).not.toHaveBeenCalled();
  });
});

describe('R2-only storage: no upload path writes to the server disk', () => {
  // Disk writes that are allowed: the local driver (legacy reads/tests), the OpenAPI export at boot,
  // report generation into a temp folder that is uploaded and removed, and operator scripts.
  const ALLOWED = new Set([
    'main.ts',
    path.join('modules', 'integrations', 'local-storage.driver.ts'),
    path.join('modules', 'reports', 'center', 'report-exporters.ts'),
    path.join('modules', 'reports', 'center', 'report-pdf.ts'),
    // data exports: CSVs written to a temp folder, uploaded through PlatformStorageService, then removed
    path.join('modules', 'data-retention', 'csv-file-writer.ts'),
    path.join('modules', 'data-retention', 'data-retention.service.ts'),
  ]);
  const srcRoot = path.resolve(__dirname, '../../src');

  function walk(dir: string): string[] {
    return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) return e.name === 'scripts' && dir === srcRoot ? [] : walk(full);
      return e.name.endsWith('.ts') ? [full] : [];
    });
  }

  it('only allow-listed files call writeFileSync / createWriteStream / writeFile', () => {
    const offenders = walk(srcRoot)
      .filter((f) =>
        /\b(writeFileSync|createWriteStream|promises\.writeFile)\s*\(/.test(
          fs.readFileSync(f, 'utf8'),
        ),
      )
      .map((f) => path.relative(srcRoot, f))
      .filter((rel) => !ALLOWED.has(rel));
    expect(offenders).toEqual([]);
  });
});

class MemoryDriver implements StorageDriver {
  readonly objects = new Map<string, Buffer>();
  puts = 0;
  constructor(readonly providerKey: string) {}
  async putObject(input: StorageUploadInput): Promise<StorageUploadResult> {
    this.puts++;
    this.objects.set(input.key, input.buffer);
    return {
      providerKey: this.providerKey,
      bucketName: 'files',
      storageKey: input.key,
      sizeBytes: input.buffer.byteLength,
      checksumSha256: '',
    };
  }
  async putFile(): Promise<StorageUploadResult> {
    throw new Error('not used');
  }
  async getStream(): Promise<NodeJS.ReadableStream> {
    throw new Error('not used');
  }
  async getObject(key: string): Promise<Buffer> {
    const b = this.objects.get(key);
    if (!b) throw new Error('missing');
    return b;
  }
  async headObject(key: string): Promise<StorageHeadResult> {
    const b = this.objects.get(key);
    return b ? { exists: true, sizeBytes: b.byteLength } : { exists: false };
  }
  async deleteObject(key: string): Promise<void> {
    this.objects.delete(key);
  }
  async getPresignedUrl(): Promise<string | null> {
    return null;
  }
}

type FileRow = {
  id: string;
  storageKey: string;
  checksum: string | null;
  sizeBytes: number;
  provider: string;
  deletedAt: null;
};

function memoryTable(rows: FileRow[], providerField: 'providerKey' | 'storageProvider') {
  return {
    rows,
    findMany: jest.fn(async (args: { where: { id?: { gt: string } }; take: number }) => {
      const gt = args.where.id?.gt;
      return rows
        .filter((r) => ['LOCAL', 'LOCAL_STORAGE'].includes(r.provider) && (!gt || r.id > gt))
        .sort((a, b) => a.id.localeCompare(b.id))
        .slice(0, args.take);
    }),
    update: jest.fn(
      async ({ where, data }: { where: { id: string }; data: Record<string, string> }) => {
        const row = rows.find((r) => r.id === where.id)!;
        row.provider = data[providerField];
        row.storageKey = data.storageKey;
        return row;
      },
    ),
  };
}

describe('LocalToR2Migrator', () => {
  const sha = (s: string) => require('crypto').createHash('sha256').update(s).digest('hex');

  function setup() {
    const local = new MemoryDriver('LOCAL_STORAGE');
    const r2 = new MemoryDriver('CLOUDFLARE_R2');
    local.objects.set('ws/w1/task-attachment/t1/a.pdf', Buffer.from('aaa'));
    local.objects.set('tasks/t2/b.png', Buffer.from('bbb'));
    local.objects.set('p1/v2-c.docx', Buffer.from('ccc'));
    const assets = memoryTable(
      [
        {
          id: 'a1',
          storageKey: 'ws/w1/task-attachment/t1/a.pdf',
          checksum: sha('aaa'),
          sizeBytes: 3,
          provider: 'LOCAL_STORAGE',
          deletedAt: null,
        },
        {
          id: 'a2',
          storageKey: 'gone.txt',
          checksum: null,
          sizeBytes: 1,
          provider: 'LOCAL_STORAGE',
          deletedAt: null,
        },
      ],
      'providerKey',
    );
    const tasks = memoryTable(
      [
        // same file as asset a1: must be uploaded once
        {
          id: 't1',
          storageKey: 'ws/w1/task-attachment/t1/a.pdf',
          checksum: sha('aaa'),
          sizeBytes: 3,
          provider: 'LOCAL_STORAGE',
          deletedAt: null,
        },
        {
          id: 't2',
          storageKey: 'uploads/tasks/t2/b.png',
          checksum: sha('tampered'),
          sizeBytes: 3,
          provider: 'LOCAL',
          deletedAt: null,
        },
      ],
      'storageProvider',
    );
    local.objects.set('uploads/tasks/t2/b.png', Buffer.from('bbb'));
    const projects = memoryTable(
      [
        {
          id: 'p1',
          storageKey: 'p1/v2-c.docx',
          checksum: null,
          sizeBytes: 3,
          provider: 'LOCAL',
          deletedAt: null,
        },
      ],
      'storageProvider',
    );
    const store = {
      storedFileAsset: assets,
      taskAttachment: tasks,
      projectAttachment: projects,
    } as unknown as MigrationStore;
    return { local, r2, store, assets, tasks, projects };
  }

  it('dry run changes nothing and reports missing files', async () => {
    const { local, r2, store, assets } = setup();
    const s = await new LocalToR2Migrator(store, local, r2, {
      apply: false,
      pathPrefix: 'prod',
    }).run();
    expect(s.wouldMigrate).toBe(4);
    expect(s.missingOnDisk).toBe(1);
    expect(r2.puts).toBe(0);
    expect(assets.update).not.toHaveBeenCalled();
  });

  it('apply uploads, verifies, repoints rows, skips checksum mismatches and is safe to re-run', async () => {
    const { local, r2, store, assets, tasks, projects } = setup();
    const migrator = new LocalToR2Migrator(store, local, r2, { apply: true, pathPrefix: 'prod' });
    const s = await migrator.run();
    expect(s.migrated).toBe(3);
    expect(s.checksumMismatch).toBe(1);
    expect(s.missingOnDisk).toBe(1);
    expect(r2.puts).toBe(2); // a.pdf once for asset + task row, c.docx once
    expect(r2.objects.has('prod/ws/w1/task-attachment/t1/a.pdf')).toBe(true);
    expect(assets.rows[0]).toMatchObject({
      provider: 'CLOUDFLARE_R2',
      storageKey: 'prod/ws/w1/task-attachment/t1/a.pdf',
    });
    expect(tasks.rows[0].provider).toBe('CLOUDFLARE_R2');
    expect(tasks.rows[1].provider).toBe('LOCAL'); // mismatch left untouched
    expect(projects.rows[0]).toMatchObject({
      provider: 'CLOUDFLARE_R2',
      storageKey: 'prod/p1/v2-c.docx',
    });
    expect(local.objects.size).toBe(4); // local files are never deleted

    const again = await new LocalToR2Migrator(store, local, r2, {
      apply: true,
      pathPrefix: 'prod',
    }).run();
    expect(again.migrated).toBe(0);
    expect(r2.puts).toBe(2);
  });

  it('strips a leading uploads/ and applies the prefix to target keys', () => {
    const { local, r2, store } = setup();
    const m = new LocalToR2Migrator(store, local, r2, { apply: false, pathPrefix: '/prod/' });
    expect(m.targetKeyFor('uploads/tasks/x.png')).toBe('prod/tasks/x.png');
    expect(new LocalToR2Migrator(store, local, r2, { apply: false }).targetKeyFor('/a/b')).toBe(
      'a/b',
    );
  });
});
