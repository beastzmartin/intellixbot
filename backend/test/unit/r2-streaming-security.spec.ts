import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import * as ExcelJS from 'exceljs';
import { ForbiddenException } from '@nestjs/common';
import { CloudflareR2Driver } from '../../src/modules/integrations/cloudflare-r2.driver';
import { neutraliseFormula, createWriter } from '../../src/modules/reports/center/report-exporters';
import { ReportsService } from '../../src/modules/reports/services/reports.service';
import { PermissionScope } from '../../src/modules/rbac/constants/permissions.constant';

describe('Part 02 Phase 09 & 10: R2 Streaming, Formula Defense & Schedule/Report Isolation', () => {
  it('streams uploads & downloads through CloudflareR2Driver without full-file heap buffering (REPORT-005)', async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'r2-stream-test-'));
    const filePath = path.join(tmpDir, 'large-export.bin');
    const payload = crypto.randomBytes(1024 * 1024); // 1 MB deterministic random bytes
    const expectedSha = crypto.createHash('sha256').update(payload).digest('hex');
    await fs.promises.writeFile(filePath, payload);

    const store = new Map<string, Buffer>();
    const seenHeaders: Record<string, string | string[] | undefined>[] = [];

    const server = http.createServer((req, res) => {
      seenHeaders.push(req.headers);
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
      req.on('end', () => {
        const url = req.url || '/';
        if (req.method === 'PUT') {
          store.set(url, Buffer.concat(chunks));
          res.writeHead(200);
          res.end();
        } else if (req.method === 'GET') {
          const buf = store.get(url);
          if (!buf) {
            res.writeHead(404);
            res.end();
            return;
          }
          res.writeHead(200, {
            'Content-Type': 'application/octet-stream',
            'Content-Length': String(buf.length),
          });
          res.end(buf);
        } else {
          res.writeHead(405);
          res.end();
        }
      });
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as { port: number };
    const driver = new CloudflareR2Driver({
      endpoint: `http://127.0.0.1:${addr.port}`,
      bucket: 'reports-test',
      region: 'auto',
      accessKeyId: 'test-access-key',
      secretAccessKey: 'test-secret-key',
      signedUrlExpirationSeconds: 300,
    });

    const readFileSpy = jest.spyOn(fs.promises, 'readFile');
    try {
      const up = await driver.putFile({
        key: 'reports/ws-1/large.bin',
        filePath,
        contentType: 'application/octet-stream',
      });
      expect(readFileSpy).not.toHaveBeenCalled();
      expect(up.sizeBytes).toBe(payload.byteLength);
      expect(up.checksumSha256).toBe(expectedSha);
      expect(seenHeaders[0]['x-amz-content-sha256']).toBe('UNSIGNED-PAYLOAD');
      expect(seenHeaders[0]['content-length']).toBe(String(payload.byteLength));

      const rs = await driver.getStream('reports/ws-1/large.bin');
      const downChunks: Buffer[] = [];
      await new Promise<void>((resolve, reject) => {
        rs.on('data', (c: Buffer) => downChunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
        rs.on('error', reject);
        rs.on('end', resolve);
      });
      const downloaded = Buffer.concat(downChunks);
      expect(crypto.createHash('sha256').update(downloaded).digest('hex')).toBe(expectedSha);
    } finally {
      readFileSpy.mockRestore();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('neutralizes CSV and XLSX formula injection across whitespace/control prefixes while keeping numbers numeric', async () => {
    const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'export-formula-test-'));
    const attacks = ['=SUM(A1)', ' +1+1', '\t@evil()', '\r-2+2', '=HYPERLINK("http://x")'];
    for (const a of attacks) {
      expect(neutraliseFormula(a).startsWith("'")).toBe(true);
    }

    const cols = [
      { key: 'title', label: 'Title', type: 'text' as const, group: 'Task', sourceKey: 'title' },
      { key: 'hours', label: 'Hours', type: 'number' as const, group: 'Time', sourceKey: 'hours' },
    ];
    const info = {
      name: 'Formula Safety',
      reportType: 'TASK',
      siteName: 'IntellixBot',
      workspace: 'Acme',
      period: 'All Time',
      timezone: 'UTC',
      dateBasis: 'Created',
      generatedAt: new Date(),
      generatedBy: 'Tester',
      filters: [],
    };

    try {
      const csvPath = path.join(tmpDir, 'out.csv');
      const cw = createWriter('CSV', csvPath, cols as any, info, { bom: false });
      await cw.write(attacks.map((a, idx) => [a, idx + 1.5]));
      await cw.finish();
      const csvStr = await fs.promises.readFile(csvPath, 'utf8');
      expect(csvStr).toContain("'=SUM(A1),1.5");
      expect(csvStr).toContain("' +1+1,2.5");
      expect(csvStr).toContain(`"'=HYPERLINK(""http://x"")",5.5`);

      const xlsxPath = path.join(tmpDir, 'out.xlsx');
      const xw = createWriter('XLSX', xlsxPath, cols as any, info, { bom: false });
      await xw.write(attacks.map((a, idx) => [a, idx + 1.5]));
      await xw.finish();
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(xlsxPath);
      const sheet = wb.getWorksheet('Report')!;
      expect(sheet.getRow(2).getCell(1).value).toBe("'=SUM(A1)");
      expect(sheet.getRow(2).getCell(2).value).toBe(1.5);
      expect(sheet.getRow(2).getCell(2).type).toBe(ExcelJS.ValueType.Number);
      expect(sheet.getRow(6).getCell(1).value).toBe(`'=HYPERLINK("http://x")`);
    } finally {
      await fs.promises.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('prevents private report & private schedule metadata leaks across workspace members', async () => {
    const mockPrisma: any = {
      reportDefinition: {
        findFirst: jest.fn().mockResolvedValue({
          id: 'rep-priv',
          workspaceId: 'ws-1',
          ownerId: 'u-owner',
          name: 'Confidential Payroll Tasks',
          visibility: 'PRIVATE',
          sharedWithUserIds: JSON.stringify(['u-other']), // Must NOT bypass PRIVATE!
          queryConfig: '{}',
        }),
      },
      reportSchedule: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'sch-priv',
            workspaceId: 'ws-1',
            reportId: 'rep-priv',
            createdById: 'u-owner',
            recipients: '["u-owner"]',
            channels: '["IN_APP"]',
            report: { id: 'rep-priv', ownerId: 'u-owner', visibility: 'PRIVATE', sharedWithUserIds: '[]' },
          },
          {
            id: 'sch-ws',
            workspaceId: 'ws-1',
            reportId: 'rep-ws',
            createdById: 'u-owner',
            recipients: '["u-owner"]',
            channels: '["IN_APP"]',
            report: { id: 'rep-ws', ownerId: 'u-owner', visibility: 'WORKSPACE', sharedWithUserIds: '[]' },
          },
        ]),
        findFirst: jest.fn().mockResolvedValue({ id: 'sch-priv', reportId: 'rep-priv', createdById: 'u-owner' }),
      },
      reportScheduleDelivery: { findMany: jest.fn().mockResolvedValue([]) },
      workspace: { findUnique: jest.fn().mockResolvedValue({ id: 'ws-1', name: 'Acme', timezone: 'UTC', ownerId: 'u-owner' }) },
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'u-other', accountType: 'INTERNAL' }) },
      departmentMember: { findMany: jest.fn().mockResolvedValue([]) },
      projectMember: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const authz: any = {
      can: jest.fn().mockResolvedValue(true),
      getEffectiveScope: jest.fn().mockResolvedValue(PermissionScope.OWN),
    };
    const svc = new ReportsService(mockPrisma, { logEvent: jest.fn() } as any, authz);

    await expect(svc.getReport('ws-1', 'rep-priv', 'u-other')).rejects.toThrow(ForbiddenException);
    const visibleSchedules = await svc.listSchedules('ws-1', 'u-other');
    expect(visibleSchedules.map((s: any) => s.id)).toEqual(['sch-ws']);
    await expect(svc.listScheduleDeliveries('ws-1', 'sch-priv', 'u-other')).rejects.toThrow(ForbiddenException);
  });
});
