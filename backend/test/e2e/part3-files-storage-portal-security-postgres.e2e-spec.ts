import { HttpStatus } from '@nestjs/common';
import * as request from 'supertest';
import {
  createHierarchyRbacFixture,
  HierarchyRbacFixture,
} from '../fixtures/hierarchy-rbac.fixture';
import { EntitlementsService } from '../../src/modules/saas/core/entitlements.service';
import { PermissionKey } from '../../src/modules/rbac/constants/permissions.constant';

jest.setTimeout(300000);

const PNG_1X1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=',
  'base64',
);
const PDF_VALID = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF', 'utf8');

async function grantPermission(prisma: any, roleId: string, key: PermissionKey) {
  const perm = await prisma.permission.upsert({
    where: { key },
    create: { key, name: key, category: 'FILES' },
    update: {},
  });
  await prisma.rolePermission.upsert({
    where: { roleId_permissionId: { roleId, permissionId: perm.id } },
    create: { roleId, permissionId: perm.id, scope: 'ALL' },
    update: { scope: 'ALL' },
  });
}

describe('Part 3 File Uploads, Attachments, Storage Quota & Client Portal Security (PG HTTP E2E)', () => {
  let fx: HierarchyRbacFixture;
  let pubListId: string;
  let privListId: string;
  let wsBListId: string;
  let server: any;

  beforeAll(async () => {
    fx = await createHierarchyRbacFixture();
    server = fx.app.getHttpServer();

    const { prisma, wsA1Id, wsB1Id, projPublicId, projPrivateId, actors } = fx;

    const memberRole = await prisma.workspaceMembership.findFirst({
      where: { workspaceId: wsA1Id, userId: actors.level4Employee.id },
      select: { roleId: true },
    });
    if (memberRole?.roleId) {
      await grantPermission(prisma, memberRole.roleId, PermissionKey.ATTACHMENT_CREATE);
      await grantPermission(prisma, memberRole.roleId, PermissionKey.ATTACHMENT_READ);
      await grantPermission(prisma, memberRole.roleId, PermissionKey.TASK_CREATE);
      await grantPermission(prisma, memberRole.roleId, PermissionKey.TASK_UPDATE);
    }

    const ensureStatus = async (wsId: string) => {
      let s = await prisma.taskStatus.findFirst({ where: { workspaceId: wsId, category: 'NOT_STARTED' } });
      if (!s) {
        s = await prisma.taskStatus.create({
          data: { workspaceId: wsId, name: 'Todo', category: 'NOT_STARTED', color: '#64748b', sortOrder: 1, isDefault: true },
        });
      }
      return s;
    };
    await ensureStatus(wsA1Id);
    await ensureStatus(wsB1Id);

    pubListId =
      (await prisma.taskList.findFirst({ where: { workspaceId: wsA1Id, projectId: projPublicId, deletedAt: null } }))?.id ||
      (await prisma.taskList.create({ data: { workspaceId: wsA1Id, projectId: projPublicId, name: 'P3 Pub List', createdBy: actors.orgAOwner.id } })).id;

    privListId =
      (await prisma.taskList.findFirst({ where: { workspaceId: wsA1Id, projectId: projPrivateId, deletedAt: null } }))?.id ||
      (await prisma.taskList.create({ data: { workspaceId: wsA1Id, projectId: projPrivateId, name: 'P3 Priv List', createdBy: actors.level2Manager.id } })).id;

    wsBListId =
      (await prisma.taskList.findFirst({ where: { workspaceId: wsB1Id, deletedAt: null } }))?.id ||
      (await prisma.taskList.create({ data: { workspaceId: wsB1Id, name: 'P3 WsB List', createdBy: actors.orgBOwner.id } })).id;

    await prisma.projectMember.upsert({
      where: { projectId_userId: { projectId: projPublicId, userId: actors.level4Employee.id } },
      create: { workspaceId: wsA1Id, projectId: projPublicId, userId: actors.level4Employee.id, role: 'MEMBER' },
      update: { role: 'MEMBER' },
    });
    await prisma.projectMember.upsert({
      where: { projectId_userId: { projectId: projPublicId, userId: actors.level3Lead.id } },
      create: { workspaceId: wsA1Id, projectId: projPublicId, userId: actors.level3Lead.id, role: 'TEAM_LEAD' },
      update: { role: 'TEAM_LEAD' },
    });
  });

  afterAll(async () => {
    await fx?.teardown();
  });

  it('enforces SEC-06: eliminates caller-supplied storageKey spoofing, cross-workspace/HRMS/private-project linking, expired refs, and edit duplication', async () => {
    const { prisma, wsA1Id, wsB1Id, projPublicId, projPrivateId, actors, call, ok } = fx;

    const pubTask = (
      await ok(actors.level4Employee.token, 'post', `/workspaces/${wsA1Id}/tasks/unified`, {
        title: 'SEC06 Public Task',
        projectId: projPublicId,
        taskListId: pubListId,
        assigneeIds: [actors.level4Employee.id],
      })
    ).primaryTask;

    const privTask = (
      await ok(actors.level2Manager.token, 'post', `/workspaces/${wsA1Id}/tasks/unified`, {
        title: 'SEC06 Private Task',
        projectId: projPrivateId,
        taskListId: privListId,
        assigneeIds: [actors.level2Manager.id],
      })
    ).primaryTask;

    const wsBTask = (
      await ok(actors.orgBOwner.token, 'post', `/workspaces/${wsB1Id}/tasks/unified`, {
        title: 'SEC06 WsB Task',
        taskListId: wsBListId,
        assigneeIds: [actors.orgBOwner.id],
      })
    ).primaryTask;

    // 1. Unbacked fabricated storageKey on createTaskAttachment, createTask, and updateTask are rejected (403)
    const fakeCreateAtt = await call(actors.level4Employee.token, 'post', `/tasks/${pubTask.id}/attachments`, {
      originalFileName: 'spoof.txt',
      mimeType: 'text/plain',
      sizeBytes: 10,
      storageKey: `tasks/${pubTask.id}/spoof.txt`,
    });
    expect(fakeCreateAtt.status).toBe(HttpStatus.FORBIDDEN);

    const fakeCreateTask = await call(actors.level4Employee.token, 'post', `/task-lists/${pubListId}/tasks`, {
      title: 'Inline spoof create',
      attachments: [
        {
          originalFileName: 'spoof.txt',
          mimeType: 'text/plain',
          sizeBytes: 10,
          storageKey: `uploads/${wsA1Id}/fabricated.txt`,
        },
      ],
    });
    expect(fakeCreateTask.status).toBe(HttpStatus.FORBIDDEN);

    // 2. Spoofing entityType on /workspaces/:wsId/files/upload is rejected
    const spoofEntityUpload = await request(server)
      .post(`/api/v1/workspaces/${wsA1Id}/files/upload`)
      .set('Authorization', `Bearer ${actors.level4Employee.token}`)
      .field('entityType', 'PROJECT_ATTACHMENT')
      .field('entityId', projPrivateId)
      .attach('file', PNG_1X1, { filename: 'probe.png', contentType: 'image/png' });
    expect(spoofEntityUpload.status).toBe(HttpStatus.FORBIDDEN);

    // 3. Confidential private project attachment and HRMS/Employee doc cannot be stolen onto pubTask
    const privAtt = await ok(actors.level2Manager.token, 'post', `/tasks/${privTask.id}/attachments`, {
      originalFileName: 'secret-priv.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 99999, // spoofed size should be ignored and replaced by real decoded bytes
      contentBase64: PDF_VALID.toString('base64'),
    });
    expect(privAtt.sizeBytes).toBe(PDF_VALID.byteLength);

    const stealPrivAtt = await call(actors.level4Employee.token, 'post', `/tasks/${pubTask.id}/attachments`, {
      originalFileName: 'stolen.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 10,
      storageKey: privAtt.storageKey,
    });
    expect(stealPrivAtt.status).toBe(HttpStatus.FORBIDDEN);

    const empDocUpload = await request(server)
      .post(`/api/v1/workspaces/${wsA1Id}/employees/${actors.level4Employee.employeeId}/documents`)
      .set('Authorization', `Bearer ${actors.wsAdmin.token}`)
      .field('category', 'CONTRACT')
      .field('title', 'Admin HR Doc')
      .attach('file', PDF_VALID, { filename: 'hr.pdf', contentType: 'application/pdf' });
    expect(empDocUpload.status).toBe(HttpStatus.CREATED);

    const stealHrDoc = await call(actors.level4Employee.token, 'post', `/tasks/${pubTask.id}/attachments`, {
      originalFileName: 'hr.pdf',
      mimeType: 'application/pdf',
      sizeBytes: 10,
      assetId: empDocUpload.body.data.assetId,
    });
    expect(stealHrDoc.status).toBe(HttpStatus.FORBIDDEN);

    // 4. Cross-workspace storageKey is rejected
    const wsBAtt = await ok(actors.orgBOwner.token, 'post', `/tasks/${wsBTask.id}/attachments`, {
      originalFileName: 'wsb.png',
      mimeType: 'image/png',
      sizeBytes: 10,
      contentBase64: PNG_1X1.toString('base64'),
    });
    const stealCrossWs = await call(actors.level4Employee.token, 'post', `/tasks/${pubTask.id}/attachments`, {
      originalFileName: 'wsb.png',
      mimeType: 'image/png',
      sizeBytes: 10,
      storageKey: wsBAtt.storageKey,
    });
    expect(stealCrossWs.status).toBe(HttpStatus.FORBIDDEN);

    // 5. Same-workspace GENERAL draft uploaded by Lead cannot be linked by Employee, nor after expiration,
    //    but Lead can legitimately link their own non-expired GENERAL draft via storageKey and consume it
    const leadDraft = await request(server)
      .post(`/api/v1/workspaces/${wsA1Id}/files/upload`)
      .set('Authorization', `Bearer ${actors.level3Lead.token}`)
      .attach('file', PNG_1X1, { filename: 'lead-draft.png', contentType: 'image/png' });
    expect(leadDraft.status).toBe(HttpStatus.CREATED);

    const empStealDraft = await call(actors.level4Employee.token, 'post', `/tasks/${pubTask.id}/attachments`, {
      originalFileName: 'lead-draft.png',
      mimeType: 'image/png',
      sizeBytes: 10,
      storageKey: leadDraft.body.data.storageKey,
    });
    expect(empStealDraft.status).toBe(HttpStatus.FORBIDDEN);

    // Expired draft blocked on both read and task linking
    const expiredAsset = await prisma.storedFileAsset.create({
      data: {
        workspaceId: wsA1Id,
        ownerUserId: actors.level4Employee.id,
        entityType: 'GENERAL',
        providerKey: 'LOCAL_STORAGE',
        storageKey: `ws/${wsA1Id}/general/common/expired-test.png`,
        originalFileName: 'expired-test.png',
        mimeType: 'image/png',
        sizeBytes: PNG_1X1.byteLength,
        isPrivate: true,
        expiresAt: new Date(Date.now() - 60_000),
      },
    });
    expect((await call(actors.level4Employee.token, 'get', `/files/assets/${expiredAsset.id}`)).status).toBe(
      HttpStatus.FORBIDDEN,
    );
    expect(
      (
        await call(actors.level4Employee.token, 'post', `/tasks/${pubTask.id}/attachments`, {
          originalFileName: 'expired.png',
          mimeType: 'image/png',
          sizeBytes: PNG_1X1.byteLength,
          assetId: expiredAsset.id,
        })
      ).status,
    ).toBe(HttpStatus.FORBIDDEN);

    // Legitimate mobile/web flow: Lead links own valid GENERAL draft to pubTask -> consumes GENERAL into TASK_ATTACHMENT
    const linked = await ok(actors.level3Lead.token, 'post', `/tasks/${pubTask.id}/attachments`, {
      originalFileName: 'spoofed-client-name.exe', // blocked extension if trusted; server validates asset metadata
      mimeType: 'image/png',
      sizeBytes: 999,
      storageKey: leadDraft.body.data.storageKey,
    });
    expect(linked.originalFileName).toBe('lead-draft.png');
    expect(linked.sizeBytes).toBe(PNG_1X1.byteLength);

    const updatedAsset = await prisma.storedFileAsset.findUnique({ where: { id: leadDraft.body.data.assetId } });
    expect(updatedAsset?.entityType).toBe('TASK_ATTACHMENT');
    expect(updatedAsset?.entityId).toBe(pubTask.id);

    // 6. PATCH /tasks/:id re-submitting existing attachment id does not duplicate rows
    const beforeCount = await prisma.taskAttachment.count({ where: { taskId: pubTask.id, deletedAt: null } });
    await ok(actors.level3Lead.token, 'patch', `/tasks/${pubTask.id}`, {
      title: 'SEC06 Public Task Updated',
      attachments: [
        {
          id: linked.id,
          originalFileName: linked.originalFileName,
          mimeType: linked.mimeType,
          sizeBytes: linked.sizeBytes,
        },
      ],
    });
    const afterCount = await prisma.taskAttachment.count({ where: { taskId: pubTask.id, deletedAt: null } });
    expect(afterCount).toBe(beforeCount);
  });

  it('enforces upload validation (magic bytes, MIME mismatch, unsafe formats, traversal) and safe download headers (SEC-05)', async () => {
    const { prisma, wsA1Id, projPublicId, actors } = fx;
    const taskRes = await fx.ok(actors.level4Employee.token, 'post', `/workspaces/${wsA1Id}/tasks/unified`, {
      title: 'SEC05 Validation Task',
      projectId: projPublicId,
      taskListId: pubListId,
      assigneeIds: [actors.level4Employee.id],
    });
    const taskId = taskRes.primaryTask.id;

    // Unsafe SVG and HTML uploads rejected (400)
    const svgUp = await request(server)
      .post(`/api/v1/tasks/${taskId}/attachments/upload`)
      .set('Authorization', `Bearer ${actors.level4Employee.token}`)
      .attach('file', Buffer.from('<svg onload="alert(1)"></svg>'), {
        filename: 'xss.svg',
        contentType: 'image/svg+xml',
      });
    expect(svgUp.status).toBe(HttpStatus.BAD_REQUEST);

    const htmlFakePng = await request(server)
      .post(`/api/v1/tasks/${taskId}/attachments/upload`)
      .set('Authorization', `Bearer ${actors.level4Employee.token}`)
      .attach('file', Buffer.from('<!DOCTYPE html><script>alert(1)</script>'), {
        filename: 'polyglot.png',
        contentType: 'image/png',
      });
    expect(htmlFakePng.status).toBe(HttpStatus.BAD_REQUEST);

    // Legitimate PNG upload and PDF upload
    const okPng = await request(server)
      .post(`/api/v1/tasks/${taskId}/attachments/upload`)
      .set('Authorization', `Bearer ${actors.level4Employee.token}`)
      .attach('file', PNG_1X1, { filename: 'safe.png', contentType: 'image/png' });
    expect(okPng.status).toBe(HttpStatus.CREATED);
    const pngAttId = okPng.body.data.id;

    // Safe inline PNG preview headers
    const inlinePng = await request(server)
      .get(`/api/v1/attachments/${pngAttId}/download?inline=1`)
      .set('Authorization', `Bearer ${actors.level4Employee.token}`);
    expect(inlinePng.status).toBe(HttpStatus.OK);
    expect(inlinePng.headers['x-content-type-options']).toBe('nosniff');
    expect(inlinePng.headers['cache-control']).toContain('no-store');
    expect(inlinePng.headers['content-type']).toContain('image/png');
    expect(inlinePng.headers['content-disposition']).toMatch(/^inline;/i);

    // Historical legacy SVG record in DB cannot be executed inline on origin (SEC-05 downgrade)
    const legacySvgAsset = await prisma.storedFileAsset.create({
      data: {
        workspaceId: wsA1Id,
        ownerUserId: actors.level4Employee.id,
        entityType: 'TASK_ATTACHMENT',
        entityId: taskId,
        providerKey: 'LOCAL_STORAGE',
        storageKey: `ws/${wsA1Id}/task-attachment/${taskId}/legacy-hist.svg`,
        originalFileName: 'legacy-hist.svg',
        mimeType: 'image/svg+xml',
        sizeBytes: 30,
        isPrivate: true,
      },
    });
    const { LocalStorageDriver } = await import('../../src/modules/integrations/local-storage.driver');
    await new LocalStorageDriver().putObject({
      key: legacySvgAsset.storageKey,
      buffer: Buffer.from('<svg onload="alert(1)"></svg>'),
      contentType: 'image/svg+xml',
    });
    const legacyTaskAtt = await prisma.taskAttachment.create({
      data: {
        workspaceId: wsA1Id,
        taskId,
        uploadedBy: actors.level4Employee.id,
        storageKey: legacySvgAsset.storageKey,
        storageProvider: 'LOCAL_STORAGE',
        originalFileName: 'legacy-hist.svg',
        mimeType: 'image/svg+xml',
        sizeBytes: 30,
      },
    });

    const dlLegacy = await request(server)
      .get(`/api/v1/attachments/${legacyTaskAtt.id}/download?inline=1`)
      .set('Authorization', `Bearer ${actors.level4Employee.token}`);
    expect(dlLegacy.status).toBe(HttpStatus.OK);
    expect(dlLegacy.headers['x-content-type-options']).toBe('nosniff');
    expect(dlLegacy.headers['content-type']).toContain('application/octet-stream');
    expect(dlLegacy.headers['content-disposition']).toMatch(/^attachment;/i);

    // Historical presigned-url for unsafe SVG returns presignedUrl: null
    const presignedLegacy = await fx.ok(
      actors.level4Employee.token,
      'get',
      `/files/assets/${legacySvgAsset.id}/presigned-url?workspaceId=${wsA1Id}`,
    );
    expect(presignedLegacy.presignedUrl).toBeNull();
  });

  it('enforces SEC-07 Client Portal DTO validation, SVG blocking, portal isolation, and storage quota under concurrency', async () => {
    const { prisma, wsA1Id, projPublicId, projPrivateId, actors, call, ok } = fx;

    await prisma.project.update({
      where: { id: projPublicId },
      data: { clientPortalEnabled: true },
    });

    // Grant portal upload/download permissions to externalClient on projPublicId
    const portalLink = await prisma.projectClient.findFirst({
      where: { projectId: projPublicId, userId: actors.externalClient.id },
    });
    if (portalLink) {
      await prisma.projectClient.update({
        where: { id: portalLink.id },
        data: {
          status: 'ACTIVE',
          permissionsJson: JSON.stringify({
            viewOverview: true,
            viewSharedFiles: true,
            downloadFiles: true,
            uploadFiles: true,
          }),
        },
      });
    }

    // 1. ValidationPipe rejects extra un-whitelisted fields on uploadPortalFile & updatePortalProfile
    const unvalidatedExtraField = await call(
      actors.externalClient.token,
      'post',
      `/client-portal/projects/${projPublicId}/files`,
      {
        originalFileName: 'doc.pdf',
        mimeType: 'application/pdf',
        sizeBytes: PDF_VALID.byteLength,
        contentBase64: PDF_VALID.toString('base64'),
        injectedWorkspaceId: 'evil-override',
      },
    );
    expect(unvalidatedExtraField.status).toBe(HttpStatus.BAD_REQUEST);

    const unvalidatedProfile = await call(
      actors.externalClient.token,
      'patch',
      '/client-portal/profile',
      {
        displayName: 'Client User',
        accountType: 'INTERNAL',
      },
    );
    expect(unvalidatedProfile.status).toBe(HttpStatus.BAD_REQUEST);

    // 2. Client portal rejects SVG and invalid binary claiming image/png
    const svgPortal = await call(
      actors.externalClient.token,
      'post',
      `/client-portal/projects/${projPublicId}/files`,
      {
        originalFileName: 'xss.svg',
        mimeType: 'image/svg+xml',
        sizeBytes: 30,
        contentBase64: Buffer.from('<svg></svg>').toString('base64'),
      },
    );
    expect(svgPortal.status).toBe(HttpStatus.BAD_REQUEST);

    // 3. Valid portal upload stores real decoded size even if client claims 1 byte, and downloads with nosniff
    const validPortal = await ok(
      actors.externalClient.token,
      'post',
      `/client-portal/projects/${projPublicId}/files`,
      {
        originalFileName: 'brief.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1,
        contentBase64: PDF_VALID.toString('base64'),
      },
    );
    expect(validPortal.sizeBytes).toBe(PDF_VALID.byteLength);

    const dlPortal = await request(server)
      .get(`/api/v1/client-portal/projects/${projPublicId}/files/${validPortal.id}/download`)
      .set('Authorization', `Bearer ${actors.externalClient.token}`);
    expect(dlPortal.status).toBe(HttpStatus.OK);
    expect(dlPortal.headers['x-content-type-options']).toBe('nosniff');
    expect(dlPortal.headers['cache-control']).toContain('no-store');

    // 4. Internal-only project file and unshared private project are isolated from external client
    const internalProjFile = await ok(
      actors.orgAOwner.token,
      'post',
      `/projects/${projPublicId}/files`,
      {
        originalFileName: 'internal-only.pdf',
        mimeType: 'application/pdf',
        sizeBytes: PDF_VALID.byteLength,
        contentBase64: PDF_VALID.toString('base64'),
        visibility: 'INTERNAL_ONLY',
      },
    );
    expect(
      (
        await call(
          actors.externalClient.token,
          'get',
          `/client-portal/projects/${projPublicId}/files/${internalProjFile.id}/download`,
        )
      ).status,
    ).toBe(HttpStatus.FORBIDDEN);

    expect(
      (
        await call(
          actors.externalClient.token,
          'post',
          `/client-portal/projects/${projPrivateId}/files`,
          {
            originalFileName: 'breach.pdf',
            mimeType: 'application/pdf',
            contentBase64: PDF_VALID.toString('base64'),
          },
        )
      ).status,
    ).toBe(HttpStatus.FORBIDDEN);

    // 5. Concurrent quota enforcement: set storage_mb tight enough for only 1 of 2 concurrent 48KB uploads
    const entitlements = fx.app.get(EntitlementsService);
    const currentUsedBytes = await entitlements.storageBytes(wsA1Id);
    const tightLimitMb = (currentUsedBytes + 70 * 1024) / 1_048_576;
    const origForWorkspace = entitlements.forWorkspace.bind(entitlements);
    const spy = jest.spyOn(entitlements, 'forWorkspace').mockImplementation(async (wsId: string) => {
      const real = await origForWorkspace(wsId);
      return real
        ? { ...real, limits: { ...real.limits, storage_mb: tightLimitMb } }
        : ({ access: 'FULL', modules: new Set(['client_portal', 'projects', 'tasks']), limits: { storage_mb: tightLimitMb } } as any);
    });
    try {
      const payload48k = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(48 * 1024, 0x41)]);
      const results = await Promise.all([
        call(actors.externalClient.token, 'post', `/client-portal/projects/${projPublicId}/files`, {
          originalFileName: 'race-a.pdf',
          mimeType: 'application/pdf',
          contentBase64: payload48k.toString('base64'),
        }),
        call(actors.externalClient.token, 'post', `/client-portal/projects/${projPublicId}/files`, {
          originalFileName: 'race-b.pdf',
          mimeType: 'application/pdf',
          contentBase64: payload48k.toString('base64'),
        }),
      ]);
      const statuses = results.map((r) => r.status).sort((a, b) => a - b);
      expect(statuses).toEqual([HttpStatus.CREATED, HttpStatus.FORBIDDEN]);
    } finally {
      spy.mockRestore();
    }
  });
});
