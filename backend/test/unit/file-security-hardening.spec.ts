import { BadRequestException, ForbiddenException, PayloadTooLargeException } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  inspectAndValidateUpload,
  normalizeAndValidateStorageKey,
  resolveContainedStoragePath,
  resolveSafeDeliveryHeaders,
} from '../../src/modules/integrations/file-security.util';
import { LocalStorageDriver } from '../../src/modules/integrations/local-storage.driver';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);

const PDF_VALID = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF', 'utf8');

describe('Part 3 Centralized File Security, Containment, Quota & Delivery Headers', () => {
  describe('inspectAndValidateUpload & magic-byte validation', () => {
    it('accepts genuine PNG and computes actual byte size regardless of client claims', () => {
      const result = inspectAndValidateUpload({
        originalFileName: '../avatar (final).png',
        mimeType: 'image/png',
        contentBase64: PNG_1X1.toString('base64'),
      });
      expect(result.cleanFileName).toBe('avatar (final).png');
      expect(result.verifiedMimeType).toBe('image/png');
      expect(result.sizeBytes).toBe(PNG_1X1.byteLength);
    });

    it('rejects active content extensions (.svg, .html, .xml, .js, .exe, .sh) and polyglot payloads', () => {
      expect(() =>
        inspectAndValidateUpload({
          originalFileName: 'diagram.svg',
          mimeType: 'image/svg+xml',
          buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
        }),
      ).toThrow(BadRequestException);

      expect(() =>
        inspectAndValidateUpload({
          originalFileName: 'report.html',
          mimeType: 'text/html',
          buffer: Buffer.from('<!DOCTYPE html><html><script>alert(1)</script></html>'),
        }),
      ).toThrow(BadRequestException);

      expect(() =>
        inspectAndValidateUpload({
          originalFileName: 'fake-png.png',
          mimeType: 'image/png',
          buffer: Buffer.from('<svg onload="alert(1)"></svg>'),
        }),
      ).toThrow(BadRequestException);

      expect(() =>
        inspectAndValidateUpload({
          originalFileName: 'binary.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]),
        }),
      ).toThrow(BadRequestException);

      expect(() =>
        inspectAndValidateUpload({
          originalFileName: 'evil.svg.png',
          mimeType: 'image/png',
          buffer: PNG_1X1,
        }),
      ).toThrow(BadRequestException);
    });

    it('rejects MIME/content mismatches, invalid base64, empty files, and oversized payloads', () => {
      expect(() =>
        inspectAndValidateUpload({
          originalFileName: 'note.png',
          mimeType: 'image/png',
          buffer: Buffer.from('plain text pretending to be png'),
        }),
      ).toThrow(BadRequestException);

      expect(() =>
        inspectAndValidateUpload({
          originalFileName: 'logo.png',
          mimeType: 'image/png',
          buffer: PDF_VALID,
          requireImage: true,
        }),
      ).toThrow(BadRequestException);

      expect(() =>
        inspectAndValidateUpload({
          originalFileName: 'bad.txt',
          mimeType: 'text/plain',
          contentBase64: '!!!not-valid-base64!!!',
        }),
      ).toThrow(BadRequestException);

      expect(() =>
        inspectAndValidateUpload({
          originalFileName: 'empty.txt',
          mimeType: 'text/plain',
          buffer: Buffer.alloc(0),
        }),
      ).toThrow(BadRequestException);

      expect(() =>
        inspectAndValidateUpload({
          originalFileName: 'big.pdf',
          mimeType: 'application/pdf',
          buffer: PDF_VALID,
          maxBytes: 10,
        }),
      ).toThrow(PayloadTooLargeException);
    });
  });

  describe('resolveSafeDeliveryHeaders (SEC-05)', () => {
    it('allows inline preview for verified safe PNG and genuine %PDF- with strict nosniff and CSP headers', () => {
      const pngHeaders = resolveSafeDeliveryHeaders({
        mimeType: 'image/png',
        fileName: 'photo.png',
        buffer: PNG_1X1,
        inlineRequested: true,
      });
      expect(pngHeaders.disposition).toBe('inline');
      expect(pngHeaders.contentType).toBe('image/png');
      expect(pngHeaders.headers['X-Content-Type-Options']).toBe('nosniff');
      expect(pngHeaders.headers['Cache-Control']).toContain('no-store');
      expect(pngHeaders.headers['Content-Security-Policy']).toContain("script-src 'none'");

      const pdfHeaders = resolveSafeDeliveryHeaders({
        mimeType: 'application/pdf',
        fileName: 'contract.pdf',
        buffer: PDF_VALID,
        inlineRequested: true,
      });
      expect(pdfHeaders.disposition).toBe('inline');
      expect(pdfHeaders.contentType).toBe('application/pdf');
    });

    it('downgrades historical SVG/HTML or spoofed PDF to attachment + safe Content-Type', () => {
      const svgHeaders = resolveSafeDeliveryHeaders({
        mimeType: 'image/svg+xml',
        fileName: 'legacy.svg',
        buffer: Buffer.from('<svg onload="alert(1)"></svg>'),
        inlineRequested: true,
      });
      expect(svgHeaders.disposition).toBe('attachment');
      expect(svgHeaders.contentType).toBe('application/octet-stream');
      expect(svgHeaders.headers['X-Content-Type-Options']).toBe('nosniff');
      expect(svgHeaders.headers['Content-Security-Policy']).toContain('sandbox');

      const fakePdf = resolveSafeDeliveryHeaders({
        mimeType: 'application/pdf',
        fileName: 'synthetic.pdf',
        buffer: Buffer.from('not a real pdf header'),
        inlineRequested: true,
      });
      expect(fakePdf.disposition).toBe('attachment');
    });
  });

  describe('Path containment & LocalStorageDriver symlink/traversal defense', () => {
    it('blocks directory traversal, backslashes, sibling prefix escapes, and symlinks leaving uploadsRoot', async () => {
      expect(() => normalizeAndValidateStorageKey('../secret.txt')).toThrow(BadRequestException);
      expect(() => normalizeAndValidateStorageKey('a\\b.txt')).toThrow(BadRequestException);
      expect(() => normalizeAndValidateStorageKey('ws/1/../secret.txt')).toThrow(BadRequestException);

      const tmpParent = fs.mkdtempSync(path.join(os.tmpdir(), 'intellix-storage-test-'));
      const uploadsDir = path.join(tmpParent, 'uploads');
      const siblingDir = path.join(tmpParent, 'uploads_secret');
      fs.mkdirSync(uploadsDir, { recursive: true });
      fs.mkdirSync(siblingDir, { recursive: true });
      const outsideSecret = path.join(siblingDir, 'top-secret.txt');
      fs.writeFileSync(outsideSecret, 'SECRET');
      const symlinkInside = path.join(uploadsDir, 'leak.txt');
      fs.symlinkSync(outsideSecret, symlinkInside);

      try {
        expect(() => resolveContainedStoragePath(uploadsDir, '../uploads_secret/top-secret.txt')).toThrow(
          BadRequestException,
        );
        expect(() => resolveContainedStoragePath(uploadsDir, 'leak.txt')).toThrow(BadRequestException);

        const prevEnv = process.env.LOCAL_STORAGE_PATH;
        process.env.LOCAL_STORAGE_PATH = uploadsDir;
        try {
          const driver = new LocalStorageDriver();
          await expect(driver.putObject({ key: '../escape.txt', buffer: Buffer.from('x'), contentType: 'text/plain' }))
            .rejects.toThrow('Invalid local storage path');
          await expect(driver.getObject('leak.txt')).rejects.toThrow('Invalid local storage path');
        } finally {
          if (prevEnv === undefined) delete process.env.LOCAL_STORAGE_PATH;
          else process.env.LOCAL_STORAGE_PATH = prevEnv;
        }
      } finally {
        fs.rmSync(tmpParent, { recursive: true, force: true });
      }
    });
  });

  describe('EntitlementsService storageBytes & concurrent quota reservation', () => {
    it('sums TaskAttachment + ProjectAttachment + non-task/non-expired StoredFileAsset without double-counting and blocks concurrent quota races', async () => {
      let persistedAssetBytes = 0;
      const prismaMock: any = {
        taskAttachment: {
          aggregate: jest.fn(async () => ({ _sum: { sizeBytes: 1_048_576 } })), // 1 MB
        },
        projectAttachment: {
          aggregate: jest.fn(async () => ({ _sum: { sizeBytes: 1_048_576 } })), // 1 MB
        },
        storedFileAsset: {
          aggregate: jest.fn(async () => ({ _sum: { sizeBytes: 1_048_576 + persistedAssetBytes } })), // +1 MB baseline
        },
      };
      const subsMock: any = { onChange: jest.fn() };
      const settingsMock: any = {};
      const entitlements = new EntitlementsService(prismaMock, subsMock, settingsMock);

      // Total baseline = 3 MB
      const total = await entitlements.storageBytes('ws-1');
      expect(total).toBe(3 * 1_048_576);
      expect(prismaMock.storedFileAsset.aggregate).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            workspaceId: 'ws-1',
            entityType: { notIn: ['TASK_ATTACHMENT', 'PROJECT_ATTACHMENT'] },
            deletedAt: null,
          }),
        }),
      );

      // Stub entitlement capacity check with 5 MB storage_mb limit
      jest.spyOn(entitlements, 'forWorkspace').mockResolvedValue({
        limits: { storage_mb: 5 },
      } as any);

      // Two concurrent 1.5 MB uploads: baseline 3 MB -> first fits (4.5 MB <= 5 MB), second races -> rejected (6 MB > 5 MB)
      const outcomes = await Promise.allSettled([
        entitlements.withStorageReservation('ws-1', 1.5 * 1_048_576, async () => {
          await new Promise((r) => setTimeout(r, 25));
          persistedAssetBytes += 1.5 * 1_048_576;
          return 'first-ok';
        }),
        entitlements.withStorageReservation('ws-1', 1.5 * 1_048_576, async () => 'second-should-fail'),
      ]);

      expect(outcomes[0].status).toBe('fulfilled');
      expect(outcomes[1].status).toBe('rejected');
      expect((outcomes[1] as PromiseRejectedResult).reason).toBeInstanceOf(ForbiddenException);

      // Failed upload does not leak reservation: a smaller 0.25 MB upload after still succeeds (4.5 + 0.25 <= 5)
      await expect(
        entitlements.withStorageReservation('ws-1', 0.25 * 1_048_576, async () => 'small-ok'),
      ).resolves.toBe('small-ok');
    });
  });
});
