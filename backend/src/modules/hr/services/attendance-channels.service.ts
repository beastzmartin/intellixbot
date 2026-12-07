import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  Optional,
  UnauthorizedException,
} from '@nestjs/common';
import * as crypto from 'crypto';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { SecretBoxService } from '../../auth/services/secret-box.service';
import { PlatformStorageService } from '../../integrations/platform-storage.service';
import { containment, haversineMeters, isLat, isLng, LatLng } from '../../location-intelligence/domain/geo';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { AuthorizationService } from '../../rbac/services/authorization.service';
import { EntitlementsService } from '../../saas/core/entitlements.service';
import {
  CreateDeviceAdapterDto,
  CreateQrTerminalDto,
  EnrollEmployeeCredentialDto,
} from '../dto/hr.dto';
import { EmployeesService } from './employees.service';

const ALLOWED_SELFIE_MIMES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);
const MAX_SELFIE_BYTES = 5 * 1024 * 1024;

export interface VerifiedQrResult {
  terminalId: string;
  terminalName: string;
  terminalCode: string;
  branchId: string | null;
  locationId: string | null;
  nonce: string;
}

export interface GeofenceEvaluationResult {
  evaluated: boolean;
  insidePlace: boolean | null;
  containment?: 'INSIDE' | 'OUTSIDE' | 'UNCERTAIN' | 'NO_GEOFENCES';
  distanceMeters: number | null;
  radiusMeters?: number | null;
  placeId: string | null;
  placeName: string | null;
  flags: string | null;
  accuracyMeters?: number | null;
  maxAccuracyMeters?: number;
}

@Injectable()
export class AttendanceChannelsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly authz: AuthorizationService,
    private readonly employeesService: EmployeesService,
    private readonly audit: AuditService,
    @Optional() private readonly secretBox?: SecretBoxService,
    @Optional() private readonly storage?: PlatformStorageService,
    @Optional() private readonly entitlements?: EntitlementsService,
  ) {}

  private sealSecret(plain: string, context: string): string {
    if (this.secretBox) {
      return this.secretBox.seal(plain, context);
    }
    return `plain:${Buffer.from(plain, 'utf8').toString('base64url')}`;
  }

  private openSecret(sealed: string, context: string): string {
    if (sealed.startsWith('plain:')) {
      return Buffer.from(sealed.slice(6), 'base64url').toString('utf8');
    }
    if (this.secretBox) {
      return this.secretBox.open(sealed, context);
    }
    return sealed;
  }

  // ---------------------------------------------------------------------------
  // 1. Office / Branch QR Kiosk Terminals + HMAC Token + Nonce Replay Guard
  // ---------------------------------------------------------------------------

  async listQrTerminals(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    return this.prisma.attendanceQrTerminal.findMany({
      where: { workspaceId },
      select: {
        id: true,
        workspaceId: true,
        name: true,
        code: true,
        branchId: true,
        locationId: true,
        rotationSeconds: true,
        isActive: true,
        lastIssuedAt: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: [{ isActive: 'desc' }, { name: 'asc' }],
    });
  }

  async createQrTerminal(actorId: string, workspaceId: string, dto: CreateQrTerminalDto) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_qr');
    }
    const rawSecret = crypto.randomBytes(32).toString('hex');
    const code = (
      dto.code?.trim() ||
      `QR-${dto.name.trim().replace(/[^a-zA-Z0-9]+/g, '-').toUpperCase().slice(0, 12)}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`
    ).toUpperCase();

    const terminal = await this.prisma.attendanceQrTerminal.create({
      data: {
        workspaceId,
        name: dto.name.trim(),
        code,
        branchId: dto.branchId || null,
        locationId: dto.locationId || null,
        rotationSeconds: dto.rotationSeconds ?? 60,
        hmacSecretSealed: this.sealSecret(rawSecret, `qr:${workspaceId}:${code}`),
        createdById: actorId,
      },
      select: {
        id: true,
        workspaceId: true,
        name: true,
        code: true,
        branchId: true,
        locationId: true,
        rotationSeconds: true,
        isActive: true,
        createdAt: true,
      },
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.qr_terminal_created',
      resourceType: 'attendance_qr_terminal',
      resourceId: terminal.id,
      newValues: { code: terminal.code, name: terminal.name, rotationSeconds: terminal.rotationSeconds },
    });

    return terminal;
  }

  async setQrTerminalActive(actorId: string, workspaceId: string, terminalId: string, isActive: boolean) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId });
    const existing = await this.prisma.attendanceQrTerminal.findFirst({
      where: { id: terminalId, workspaceId },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'QR_TERMINAL_NOT_FOUND', message: 'QR terminal not found.' });
    }
    return this.prisma.attendanceQrTerminal.update({
      where: { id: existing.id },
      data: { isActive },
      select: { id: true, name: true, code: true, isActive: true, rotationSeconds: true },
    });
  }

  async issueQrToken(actorId: string, workspaceId: string, terminalId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_qr');
    }
    const terminal = await this.prisma.attendanceQrTerminal.findFirst({
      where: { id: terminalId, workspaceId, isActive: true },
    });
    if (!terminal) {
      throw new NotFoundException({ code: 'QR_TERMINAL_NOT_FOUND', message: 'Active QR terminal not found.' });
    }

    const secret = this.openSecret(terminal.hmacSecretSealed, `qr:${workspaceId}:${terminal.code}`);
    const nowSec = Math.floor(Date.now() / 1000);
    const rotationSeconds = Math.max(15, Math.min(900, terminal.rotationSeconds || 60));
    const expSec = nowSec + rotationSeconds;
    const nonce = crypto.randomBytes(12).toString('hex');

    const payloadObj = {
      v: 1,
      wid: workspaceId,
      tid: terminal.id,
      iat: nowSec,
      exp: expSec,
      nonce,
    };
    const payloadB64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
    const sigHex = crypto.createHmac('sha256', secret).update(payloadB64).digest('hex');
    const token = `${payloadB64}.${sigHex}`;

    await this.prisma.attendanceQrTerminal.update({
      where: { id: terminal.id },
      data: { lastIssuedAt: new Date() },
    });

    return {
      terminalId: terminal.id,
      terminalName: terminal.name,
      terminalCode: terminal.code,
      token,
      expiresAt: new Date(expSec * 1000).toISOString(),
      expiresInSeconds: rotationSeconds,
      rotationSeconds,
    };
  }

  async verifyQrTokenMetadata(
    workspaceId: string,
    token: string,
  ): Promise<VerifiedQrResult & { exp: number }> {
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_qr');
    }
    const parts = (token || '').trim().split('.');
    if (parts.length !== 2) {
      throw new BadRequestException({ code: 'INVALID_QR_TOKEN', message: 'Malformed office QR attendance token.' });
    }
    const [payloadB64, sigHex] = parts;
    let payload: { v?: number; wid?: string; tid?: string; iat?: number; exp?: number; nonce?: string };
    try {
      payload = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
    } catch {
      throw new BadRequestException({ code: 'INVALID_QR_TOKEN', message: 'Invalid office QR token encoding.' });
    }

    if (!payload.tid || !payload.nonce || !payload.exp || payload.wid !== workspaceId) {
      throw new ForbiddenException({ code: 'INVALID_QR_TOKEN', message: 'Office QR token does not match this workspace.' });
    }

    const terminal = await this.prisma.attendanceQrTerminal.findFirst({
      where: { id: payload.tid, workspaceId, isActive: true },
    });
    if (!terminal) {
      throw new ForbiddenException({ code: 'QR_TERMINAL_INACTIVE', message: 'This QR terminal is inactive or removed.' });
    }

    const secret = this.openSecret(terminal.hmacSecretSealed, `qr:${workspaceId}:${terminal.code}`);
    const expectedSig = crypto.createHmac('sha256', secret).update(payloadB64).digest('hex');
    const sigBuf = Buffer.from(sigHex, 'hex');
    const expectedBuf = Buffer.from(expectedSig, 'hex');
    if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
      throw new ForbiddenException({ code: 'INVALID_QR_SIGNATURE', message: 'QR token signature verification failed.' });
    }

    const nowSec = Math.floor(Date.now() / 1000);
    if (payload.exp < nowSec) {
      throw new BadRequestException({
        code: 'QR_TOKEN_EXPIRED',
        message: 'This office QR code has expired. Scan the current rotating QR code on screen.',
      });
    }

    return {
      terminalId: terminal.id,
      terminalName: terminal.name,
      terminalCode: terminal.code,
      branchId: terminal.branchId ?? null,
      locationId: terminal.locationId ?? null,
      nonce: payload.nonce,
      exp: payload.exp,
    };
  }

  async consumeQrNonce(
    workspaceId: string,
    employeeId: string,
    verified: VerifiedQrResult & { exp: number },
    action: 'CHECK_IN' | 'CHECK_OUT',
    prismaTx?: Prisma.TransactionClient,
  ): Promise<void> {
    const db = (prismaTx || this.prisma) as PrismaService;
    try {
      await db.attendanceQrNonce.create({
        data: {
          workspaceId,
          terminalId: verified.terminalId,
          employeeId,
          nonce: verified.nonce,
          action,
          expiresAt: new Date(verified.exp * 1000),
        },
      });
    } catch (err: any) {
      if (err?.code === 'P2002') {
        throw new ConflictException({
          code: 'QR_TOKEN_REPLAYED',
          message: 'This QR token has already been used. Please scan the next rotating code.',
        });
      }
      throw err;
    }
  }

  async verifyAndConsumeQrToken(
    workspaceId: string,
    employeeId: string,
    token: string,
    action: 'CHECK_IN' | 'CHECK_OUT',
    prismaTx?: Prisma.TransactionClient,
  ): Promise<VerifiedQrResult> {
    const verified = await this.verifyQrTokenMetadata(workspaceId, token);
    await this.consumeQrNonce(workspaceId, employeeId, verified, action, prismaTx);
    const { exp: _exp, ...res } = verified;
    return res;
  }

  // ---------------------------------------------------------------------------
  // 2. Selfie Verification Upload & Private Access
  // ---------------------------------------------------------------------------

  async uploadSelfie(actorId: string, workspaceId: string, file: { originalname?: string; mimetype?: string; size?: number; buffer: Buffer }) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_CREATE, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'attendance_selfie');
    }
    if (!this.storage) {
      throw new BadRequestException({ code: 'STORAGE_UNAVAILABLE', message: 'Private storage service is unavailable.' });
    }
    const mime = (file.mimetype || '').toLowerCase();
    if (!ALLOWED_SELFIE_MIMES.has(mime)) {
      throw new BadRequestException({
        code: 'INVALID_SELFIE_TYPE',
        message: 'Selfie verification accepts JPEG, PNG, or WebP images only.',
      });
    }
    const size = file.size ?? file.buffer.byteLength;
    if (!size || size > MAX_SELFIE_BYTES) {
      throw new BadRequestException({
        code: 'SELFIE_TOO_LARGE',
        message: 'Selfie image must be 5 MB or smaller.',
      });
    }

    const uploaded = await this.storage.uploadFile({
      workspaceId,
      ownerUserId: actorId,
      entityType: 'ATTENDANCE_SELFIE',
      entityId: actorId,
      originalFileName: file.originalname || `selfie-${Date.now()}.jpg`,
      mimeType: mime,
      buffer: file.buffer,
      visibility: 'PRIVATE',
      isPrivate: true,
    });

    return uploaded;
  }

  async verifySelfieOwnership(workspaceId: string, actorId: string, selfieAssetId: string) {
    const asset = await this.prisma.storedFileAsset.findFirst({
      where: {
        id: selfieAssetId,
        workspaceId,
        entityType: 'ATTENDANCE_SELFIE',
        ownerUserId: actorId,
        deletedAt: null,
      },
      select: { id: true, mimeType: true, sizeBytes: true },
    });
    if (!asset) {
      throw new BadRequestException({
        code: 'INVALID_SELFIE_ASSET',
        message: 'Selfie verification asset was not found or does not belong to your workspace session.',
      });
    }
    return asset;
  }

  async openSelfieStream(actorId: string, workspaceId: string, assetId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    if (!this.storage) {
      throw new NotFoundException({ code: 'STORAGE_UNAVAILABLE', message: 'Storage service unavailable.' });
    }
    const asset = await this.prisma.storedFileAsset.findFirst({
      where: { id: assetId, workspaceId, entityType: 'ATTENDANCE_SELFIE', deletedAt: null },
    });
    if (!asset) {
      throw new NotFoundException({ code: 'SELFIE_NOT_FOUND', message: 'Attendance selfie not found.' });
    }
    if (asset.ownerUserId !== actorId) {
      const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
      const visibleUserIds = await this.employeesService.getVisibleUserIdsForScope(actorId, workspaceId, scope);
      if (visibleUserIds !== null && (!asset.ownerUserId || !visibleUserIds.includes(asset.ownerUserId))) {
        throw new ForbiddenException({
          code: 'SELFIE_SCOPE_FORBIDDEN',
          message: 'You are not authorized to inspect this attendance selfie.',
        });
      }
    }
    const obj = await this.storage.openObject({
      providerKey: asset.providerKey,
      storageKey: asset.storageKey,
      bucketName: asset.bucketName,
    });
    if (!obj) {
      throw new NotFoundException({ code: 'SELFIE_BLOB_MISSING', message: 'Selfie file missing from storage backend.' });
    }
    return { asset, ...obj };
  }

  // ---------------------------------------------------------------------------
  // 3. Standalone GPS / Geofence Evaluation (works without LocationIntel live module)
  // ---------------------------------------------------------------------------

  async evaluateCoordinates(
    workspaceId: string,
    latitude?: number,
    longitude?: number,
    accuracyMeters?: number,
    isMocked?: boolean,
  ): Promise<GeofenceEvaluationResult> {
    if (!isLat(latitude) || !isLng(longitude)) {
      return {
        evaluated: false,
        insidePlace: null,
        containment: undefined,
        distanceMeters: null,
        radiusMeters: null,
        placeId: null,
        placeName: null,
        flags: isMocked ? 'MOCKED' : null,
        accuracyMeters: typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters) ? accuracyMeters : null,
      };
    }

    const [places, locConfig] = await Promise.all([
      this.prisma.workspaceLocation.findMany({
        where: { workspaceId, archivedAt: null, geofenceEnabled: true },
        select: {
          id: true,
          name: true,
          shape: true,
          latitude: true,
          longitude: true,
          defaultRadiusMeters: true,
          minAccuracyMeters: true,
          polygon: true,
        },
      }),
      typeof (this.prisma as any).locationWorkspaceConfig?.findUnique === 'function'
        ? (this.prisma as any).locationWorkspaceConfig
            .findUnique({ where: { workspaceId }, select: { maxAccuracyMeters: true } })
            .catch(() => null)
        : Promise.resolve(null),
    ]);

    const workspaceMaxAcc = Math.max(10, Number(locConfig?.maxAccuracyMeters || 150));
    const acc = typeof accuracyMeters === 'number' && Number.isFinite(accuracyMeters) ? Math.max(0, accuracyMeters) : 20;

    if (!places.length) {
      const flagList = [acc > workspaceMaxAcc ? 'LOW_ACCURACY' : null, isMocked ? 'MOCKED' : null].filter(Boolean);
      return {
        evaluated: true,
        insidePlace: null,
        containment: 'NO_GEOFENCES',
        distanceMeters: null,
        radiusMeters: null,
        placeId: null,
        placeName: null,
        flags: flagList.length ? flagList.join(',') : null,
        accuracyMeters: acc,
        maxAccuracyMeters: workspaceMaxAcc,
      };
    }

    let best: {
      inside: boolean;
      containment: 'INSIDE' | 'OUTSIDE' | 'UNCERTAIN';
      distance: number;
      radiusMeters: number;
      maxAccuracyMeters: number;
      placeId: string;
      placeName: string;
    } | null = null;

    for (const p of places) {
      const shape = p.shape === 'POLYGON' ? 'POLYGON' : 'CIRCLE';
      const poly = Array.isArray(p.polygon) ? (p.polygon as LatLng[]) : null;
      const radiusMeters = p.defaultRadiusMeters || 100;
      const placeMaxAcc = Math.max(10, Number(p.minAccuracyMeters ?? workspaceMaxAcc));
      const c = containment(
        {
          shape,
          latitude: p.latitude,
          longitude: p.longitude,
          radiusMeters,
          polygon: poly,
        },
        latitude,
        longitude,
        acc,
      );
      const d = Math.round(haversineMeters(latitude, longitude, p.latitude, p.longitude));
      const inside = c === 'INSIDE';
      const rank = (item: { containment: 'INSIDE' | 'OUTSIDE' | 'UNCERTAIN' }) =>
        item.containment === 'INSIDE' ? 0 : item.containment === 'UNCERTAIN' ? 1 : 2;
      if (
        !best ||
        rank({ containment: c }) < rank(best) ||
        (rank({ containment: c }) === rank(best) && d < best.distance)
      ) {
        best = {
          inside,
          containment: c,
          distance: d,
          radiusMeters,
          maxAccuracyMeters: placeMaxAcc,
          placeId: p.id,
          placeName: p.name,
        };
      }
    }

    const effMaxAcc = best?.maxAccuracyMeters ?? workspaceMaxAcc;
    const flagList = [acc > effMaxAcc ? 'LOW_ACCURACY' : null, isMocked ? 'MOCKED' : null].filter(Boolean);

    return {
      evaluated: true,
      insidePlace: best ? best.inside : false,
      containment: best?.containment ?? 'OUTSIDE',
      distanceMeters: best ? best.distance : null,
      radiusMeters: best?.radiusMeters ?? null,
      placeId: best?.placeId ?? null,
      placeName: best?.placeName ?? null,
      flags: flagList.length ? flagList.join(',') : null,
      accuracyMeters: acc,
      maxAccuracyMeters: effMaxAcc,
    };
  }

  // ---------------------------------------------------------------------------
  // 4. Extensible Biometric / External Device Adapters & Credentials
  // ---------------------------------------------------------------------------

  async listDeviceAdapters(actorId: string, workspaceId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'READ');
    }
    const [adapters, activeCredentialsCount] = await Promise.all([
      this.prisma.attendanceDeviceAdapter.findMany({
        where: { workspaceId },
        select: {
          id: true,
          workspaceId: true,
          name: true,
          providerType: true,
          endpointUrl: true,
          branchId: true,
          employeeMappingField: true,
          isActive: true,
          lastSyncAt: true,
          lastSyncStatus: true,
          lastSyncSummary: true,
          createdAt: true,
          syncLogs: {
            orderBy: { createdAt: 'desc' },
            take: 5,
          },
          _count: { select: { credentials: true, punchEvents: true } },
        },
        orderBy: [{ isActive: 'desc' }, { createdAt: 'desc' }],
      }),
      this.prisma.attendanceEmployeeCredential.count({
        where: { workspaceId, status: 'ACTIVE' },
      }),
    ]);

    return {
      activeCredentialsCount,
      adapters,
    };
  }

  async createDeviceAdapter(actorId: string, workspaceId: string, dto: CreateDeviceAdapterDto) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId });
    if (this.entitlements) {
      await this.entitlements.assertAttendanceAccess(workspaceId, 'WRITE', 'fingerprint_devices');
      await this.entitlements.assertCapacity(workspaceId, 'attendance_devices', 1);
    }

    const rawSecret = dto.webhookSecret?.trim() || crypto.randomBytes(24).toString('hex');
    const adapter = await this.prisma.attendanceDeviceAdapter.create({
      data: {
        workspaceId,
        name: dto.name.trim(),
        providerType: (dto.providerType || 'WEBHOOK_PUSH').toUpperCase(),
        endpointUrl: dto.endpointUrl?.trim() || null,
        webhookSecretSealed: this.sealSecret(rawSecret, `adapter:${workspaceId}:${dto.name.trim()}`),
        branchId: dto.branchId || null,
        employeeMappingField: dto.employeeMappingField || 'employeeCode',
        createdById: actorId,
      },
      select: {
        id: true,
        workspaceId: true,
        name: true,
        providerType: true,
        endpointUrl: true,
        branchId: true,
        employeeMappingField: true,
        isActive: true,
        createdAt: true,
      },
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.device_adapter_created',
      resourceType: 'attendance_device_adapter',
      resourceId: adapter.id,
      newValues: { name: adapter.name, providerType: adapter.providerType },
    });

    return {
      adapter,
      webhookSecretOnce: dto.webhookSecret?.trim() ? undefined : rawSecret,
    };
  }

  async listEmployeeCredentials(actorId: string, workspaceId: string, employeeId?: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    const scope = await this.authz.getEffectiveScope(actorId, PermissionKey.ATTENDANCE_VIEW, { workspaceId });
    const visibleEmployeeIds = await this.employeesService.getVisibleEmployeeIdsForScope(actorId, workspaceId, scope);
    if (visibleEmployeeIds && visibleEmployeeIds.length === 0) return [];
    if (employeeId && visibleEmployeeIds !== null && !visibleEmployeeIds.includes(employeeId)) {
      throw new ForbiddenException({ code: 'EMPLOYEE_SCOPE_FORBIDDEN', message: 'Outside your scope.' });
    }

    return this.prisma.attendanceEmployeeCredential.findMany({
      where: {
        workspaceId,
        ...(employeeId ? { employeeId } : {}),
        ...(visibleEmployeeIds !== null && !employeeId ? { employeeId: { in: visibleEmployeeIds } } : {}),
      },
      include: {
        employee: { select: { id: true, employeeCode: true, fullName: true } },
        adapter: { select: { id: true, name: true, providerType: true } },
      },
      orderBy: [{ status: 'asc' }, { enrolledAt: 'desc' }],
    });
  }

  async enrollEmployeeCredential(actorId: string, workspaceId: string, dto: EnrollEmployeeCredentialDto) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId });
    const emp = await this.prisma.employee.findFirst({
      where: { id: dto.employeeId, workspaceId, deletedAt: null },
      select: { id: true, fullName: true, employeeCode: true },
    });
    if (!emp) {
      throw new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found in workspace.' });
    }

    const cred = await this.prisma.attendanceEmployeeCredential.upsert({
      where: {
        workspaceId_credentialType_externalBadgeId: {
          workspaceId,
          credentialType: (dto.credentialType || 'BIOMETRIC_BADGE').toUpperCase(),
          externalBadgeId: dto.externalBadgeId.trim(),
        },
      },
      create: {
        workspaceId,
        employeeId: emp.id,
        adapterId: dto.adapterId || null,
        externalBadgeId: dto.externalBadgeId.trim(),
        credentialType: (dto.credentialType || 'BIOMETRIC_BADGE').toUpperCase(),
        status: 'ACTIVE',
      },
      update: {
        employeeId: emp.id,
        adapterId: dto.adapterId || null,
        status: 'ACTIVE',
        revokedAt: null,
      },
    });

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'attendance.credential_enrolled',
      resourceType: 'attendance_employee_credential',
      resourceId: cred.id,
      newValues: { employeeId: emp.id, credentialType: cred.credentialType },
    });

    return cred;
  }

  async revokeEmployeeCredential(actorId: string, workspaceId: string, credentialId: string) {
    await this.authz.assertPermission(actorId, PermissionKey.ATTENDANCE_MANAGE, { workspaceId });
    const existing = await this.prisma.attendanceEmployeeCredential.findFirst({
      where: { id: credentialId, workspaceId },
    });
    if (!existing) {
      throw new NotFoundException({ code: 'CREDENTIAL_NOT_FOUND', message: 'Credential not found.' });
    }
    return this.prisma.attendanceEmployeeCredential.update({
      where: { id: existing.id },
      data: { status: 'REVOKED', revokedAt: new Date() },
    });
  }

  async verifyAndLoadWebhookAdapter(
    workspaceId: string,
    adapterId: string,
    secretHeader?: string,
    signatureHeader?: string,
    rawPayloadStr?: string,
  ) {
    const adapter = await this.prisma.attendanceDeviceAdapter.findFirst({
      where: { id: adapterId, workspaceId, isActive: true },
    });
    if (!adapter || !adapter.webhookSecretSealed) {
      throw new UnauthorizedException({
        code: 'DEVICE_ADAPTER_UNAUTHORIZED',
        message: 'Device adapter is missing, inactive, or lacks a configured webhook secret.',
      });
    }
    const secret = this.openSecret(adapter.webhookSecretSealed, `adapter:${workspaceId}:${adapter.name}`);

    if (signatureHeader && rawPayloadStr !== undefined) {
      const providedHex = signatureHeader.replace(/^sha256=/i, '').trim();
      const expectedHex = crypto.createHmac('sha256', secret).update(rawPayloadStr).digest('hex');
      const a = Buffer.from(providedHex, 'hex');
      const b = Buffer.from(expectedHex, 'hex');
      if (a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return adapter;
      }
    }

    if (secretHeader) {
      const a = Buffer.from(secretHeader.trim(), 'utf8');
      const b = Buffer.from(secret, 'utf8');
      if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
        return adapter;
      }
    }

    throw new UnauthorizedException({
      code: 'INVALID_WEBHOOK_CREDENTIALS',
      message: 'Webhook secret or HMAC signature verification failed.',
    });
  }

  async recordDeviceSyncLog(params: {
    workspaceId: string;
    adapterId: string;
    direction?: 'PUSH' | 'POLL';
    receivedCount: number;
    processedCount: number;
    rejectedCount: number;
    errors: Array<{ index: number; identifier: string; reason: string }>;
  }) {
    const status =
      params.rejectedCount === 0
        ? 'SUCCESS'
        : params.processedCount > 0
          ? 'PARTIAL'
          : 'FAILED';
    const [log] = await Promise.all([
      this.prisma.attendanceDeviceSyncLog.create({
        data: {
          workspaceId: params.workspaceId,
          adapterId: params.adapterId,
          direction: params.direction || 'PUSH',
          status,
          receivedCount: params.receivedCount,
          processedCount: params.processedCount,
          rejectedCount: params.rejectedCount,
          errorDetails: params.errors.length ? (params.errors as unknown as Prisma.InputJsonValue) : Prisma.JsonNull,
        },
      }),
      this.prisma.attendanceDeviceAdapter.update({
        where: { id: params.adapterId },
        data: {
          lastSyncAt: new Date(),
          lastSyncStatus: status,
          lastSyncSummary: {
            receivedCount: params.receivedCount,
            processedCount: params.processedCount,
            rejectedCount: params.rejectedCount,
          } as Prisma.InputJsonValue,
        },
      }),
    ]);
    return log;
  }
}
