import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { bboxOf, isLat, isLng, LatLng, polygonAreaM2 } from '../domain/geo';
import { parseWeeklySchedule, ScheduleError, SCHEDULE_TYPES } from '../domain/schedule';
import { DEFAULT_DISCLOSURE, LI_BOUNDS, PLACE_KINDS } from '../location-intel.constants';
import { LocationAccessService } from './location-access.service';
import { placeShapeOf } from './geofence.service';

type Bound = { min: number; max: number };
const intIn = (field: string, v: unknown, b: Bound): number => {
  const n = Number(v);
  if (!Number.isInteger(n) || n < b.min || n > b.max) {
    throw new BadRequestException({ code: 'INVALID_SETTING', field, message: `${field} must be a whole number from ${b.min} to ${b.max}.` });
  }
  return n;
};

const CONFIG_FIELDS: Array<[string, Bound]> = [
  ['movingIntervalSeconds', LI_BOUNDS.intervalSeconds],
  ['stationaryIntervalSeconds', LI_BOUNDS.intervalSeconds],
  ['staleAfterSeconds', LI_BOUNDS.staleAfterSeconds],
  ['maxAccuracyMeters', LI_BOUNDS.maxAccuracyMeters],
  ['retentionDays', LI_BOUNDS.retentionDays],
  ['stopRadiusMeters', LI_BOUNDS.stopRadiusMeters],
  ['stopMinMinutes', LI_BOUNDS.stopMinMinutes],
];

const scheduleError = (e: unknown) =>
  e instanceof ScheduleError ? new BadRequestException({ code: e.code, field: 'schedule', message: e.message }) : e;

/** Workspace-level administration: module switch, settings, policies, places and erasure. */
@Injectable()
export class LocationAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly audit: AuditService,
  ) {}

  // ------------------------------------------------------------------ config

  async getConfig(actorId: string, workspaceId: string) {
    await this.access.assertMember(actorId, workspaceId);
    const [state, config, platform, canManage] = await Promise.all([
      this.access.moduleState(workspaceId),
      this.access.workspaceConfig(workspaceId),
      this.access.platformConfig(),
      this.access.can(actorId, workspaceId, PermissionKey.LOCATION_INTEL_SETTINGS_MANAGE),
    ]);
    return {
      module: state,
      config: { ...config, effectiveRetentionDays: Math.min(config.retentionDays, platform.maxRetentionDays) },
      platformLimits: { maxRetentionDays: platform.maxRetentionDays, minIntervalSeconds: platform.minIntervalSeconds },
      map: this.mapConfig(platform),
      canManage,
    };
  }

  /** No keys here: the Google browser key is served by GET map-config to members of active workspaces only. */
  mapConfig(platform: any) {
    if (platform.tileProvider === 'GOOGLE_MAPS') return { provider: 'GOOGLE_MAPS', tileUrlTemplate: null, attribution: null };
    return platform.tileProvider === 'XYZ' && platform.tileUrlTemplate
      ? { provider: 'XYZ', tileUrlTemplate: platform.tileUrlTemplate, attribution: platform.tileAttribution || '' }
      : { provider: 'NONE', tileUrlTemplate: null, attribution: null };
  }

  async updateConfig(actorId: string, workspaceId: string, dto: Record<string, unknown>) {
    await this.access.assertPermission(actorId, workspaceId, PermissionKey.LOCATION_INTEL_SETTINGS_MANAGE);
    await this.access.assertAvailable(workspaceId);
    const [current, platform] = await Promise.all([this.access.workspaceConfig(workspaceId), this.access.platformConfig()]);
    const data: Record<string, unknown> = {};
    for (const [field, bound] of CONFIG_FIELDS) {
      if (dto[field] !== undefined) data[field] = intIn(field, dto[field], bound);
    }
    for (const field of ['movingIntervalSeconds', 'stationaryIntervalSeconds'] as const) {
      if (data[field] !== undefined && (data[field] as number) < platform.minIntervalSeconds) {
        throw new BadRequestException({
          code: 'INTERVAL_BELOW_PLATFORM_MINIMUM',
          field,
          message: `The platform minimum interval is ${platform.minIntervalSeconds} seconds.`,
        });
      }
    }
    if (data.retentionDays !== undefined && (data.retentionDays as number) > platform.maxRetentionDays) {
      throw new BadRequestException({
        code: 'RETENTION_ABOVE_PLATFORM_MAXIMUM',
        field: 'retentionDays',
        message: `The platform allows at most ${platform.maxRetentionDays} days.`,
      });
    }
    for (const field of ['enabled', 'allowEmployeePause', 'heatmapEnabled', 'googleMapsEnabled', 'estimatedRoutesEnabled'] as const) {
      if (dto[field] !== undefined) {
        if (typeof dto[field] !== 'boolean') throw new BadRequestException({ code: 'INVALID_SETTING', field, message: `${field} must be true or false.` });
        data[field] = dto[field];
      }
    }
    if (dto.managerVisibility !== undefined) {
      if (!['SCOPE', 'ADMINS_ONLY'].includes(String(dto.managerVisibility))) {
        throw new BadRequestException({ code: 'INVALID_SETTING', field: 'managerVisibility', message: 'Choose SCOPE or ADMINS_ONLY.' });
      }
      data.managerVisibility = dto.managerVisibility;
    }
    if (dto.disclosureText !== undefined) {
      const text = String(dto.disclosureText).trim();
      if (text.length < 40 || text.length > 4000) {
        throw new BadRequestException({ code: 'INVALID_SETTING', field: 'disclosureText', message: 'The disclosure must be 40 to 4000 characters.' });
      }
      if (text !== current.disclosureText) {
        data.disclosureText = text;
        // A changed disclosure needs everyone's consent again
        data.disclosureVersion = current.disclosureVersion + 1;
      }
    }
    if (dto.expectedUpdatedAt && new Date(String(dto.expectedUpdatedAt)).getTime() !== current.updatedAt.getTime()) {
      throw new ConflictException({ code: 'CONFIG_CHANGED', message: 'Someone else changed these settings. Reload and try again.' });
    }
    const updated =
      typeof (this.prisma as any).$transaction === 'function'
        ? await this.prisma.$transaction(async (tx) => {
            if (typeof (tx as any).$executeRaw === 'function') {
              await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('li:legalhold'), hashtext(${workspaceId}))`;
            }
            return tx.locationWorkspaceConfig.update({
              where: { workspaceId },
              data: { ...data, updatedById: actorId },
            });
          })
        : await this.prisma.locationWorkspaceConfig.update({
            where: { workspaceId },
            data: { ...data, updatedById: actorId },
          });
    const previous: Record<string, unknown> = {};
    Object.keys(data).forEach((k) => (previous[k] = (current as any)[k]));
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: data.enabled === true ? 'location.module.enabled' : data.enabled === false ? 'location.module.disabled' : 'location.config.updated',
      resourceType: 'LOCATION_CONFIG',
      resourceId: workspaceId,
      previousValues: previous,
      newValues: data,
    });
    return this.getConfig(actorId, workspaceId);
  }

  async resetDisclosure(actorId: string, workspaceId: string) {
    return this.updateConfig(actorId, workspaceId, { disclosureText: DEFAULT_DISCLOSURE });
  }

  // ---------------------------------------------------------------- policies

  async listPolicies(actorId: string, workspaceId: string, includeArchived = false) {
    await this.access.assertPermission(actorId, workspaceId, PermissionKey.LOCATION_INTEL_SETTINGS_MANAGE);
    const rows = await this.prisma.locationPolicy.findMany({
      where: { workspaceId, ...(includeArchived ? {} : { archivedAt: null }) },
      include: { assignments: true },
      orderBy: [{ priority: 'desc' }, { name: 'asc' }],
    });
    return rows;
  }

  private async validatePolicy(workspaceId: string, dto: Record<string, any>, partial: boolean) {
    const data: Record<string, any> = {};
    if (!partial || dto.name !== undefined) {
      const name = String(dto.name ?? '').trim();
      if (name.length < 2 || name.length > 120) throw new BadRequestException({ code: 'INVALID_POLICY', field: 'name', message: 'Name must be 2 to 120 characters.' });
      data.name = name;
    }
    if (dto.description !== undefined) data.description = dto.description ? String(dto.description).slice(0, 1000) : null;
    if (!partial || dto.scheduleType !== undefined) {
      if (!(SCHEDULE_TYPES as readonly string[]).includes(dto.scheduleType)) {
        throw new BadRequestException({ code: 'INVALID_POLICY', field: 'scheduleType', message: `Schedule must be one of ${SCHEDULE_TYPES.join(', ')}.` });
      }
      data.scheduleType = dto.scheduleType;
    }
    const type = data.scheduleType ?? dto.currentScheduleType;
    if (dto.schedule !== undefined || (!partial && ['WORKING_HOURS', 'CUSTOM'].includes(type))) {
      if (['WORKING_HOURS', 'CUSTOM'].includes(type)) {
        try {
          data.schedule = parseWeeklySchedule(dto.schedule) as any;
        } catch (e) {
          throw scheduleError(e);
        }
      } else {
        data.schedule = null;
      }
    }
    const platform = await this.access.platformConfig();
    for (const f of ['movingIntervalSeconds', 'stationaryIntervalSeconds']) {
      if (dto[f] === null) data[f] = null;
      else if (dto[f] !== undefined) {
        data[f] = intIn(f, dto[f], { min: Math.max(LI_BOUNDS.intervalSeconds.min, platform.minIntervalSeconds), max: LI_BOUNDS.intervalSeconds.max });
      }
    }
    if (dto.priority !== undefined) data.priority = intIn('priority', dto.priority, { min: -100, max: 100 });
    if (dto.isActive !== undefined) data.isActive = !!dto.isActive;
    let assignments: Array<{ targetType: string; targetId: string }> | undefined;
    if (dto.assignments !== undefined) {
      if (!Array.isArray(dto.assignments) || dto.assignments.length > 500) {
        throw new BadRequestException({ code: 'INVALID_POLICY', field: 'assignments', message: 'Assign the policy to at most 500 members, departments or roles.' });
      }
      assignments = await this.validateAssignments(workspaceId, dto.assignments);
    }
    return { data, assignments };
  }

  /** Every target must belong to this workspace (no cross-workspace ids). */
  private async validateAssignments(workspaceId: string, raw: any[]) {
    const out = new Map<string, { targetType: string; targetId: string }>();
    for (const a of raw) {
      const targetType = String(a?.targetType ?? '');
      const targetId = String(a?.targetId ?? '');
      if (!['MEMBER', 'DEPARTMENT', 'ROLE'].includes(targetType) || !targetId) {
        throw new BadRequestException({ code: 'INVALID_ASSIGNMENT', message: 'Each assignment needs targetType MEMBER, DEPARTMENT or ROLE and a targetId.' });
      }
      out.set(`${targetType}:${targetId}`, { targetType, targetId });
    }
    const list = [...out.values()];
    const ids = (t: string) => list.filter((a) => a.targetType === t).map((a) => a.targetId);
    const [members, depts, roles] = await Promise.all([
      ids('MEMBER').length
        ? this.prisma.workspaceMembership.count({ where: { workspaceId, userId: { in: ids('MEMBER') } } })
        : 0,
      ids('DEPARTMENT').length
        ? this.prisma.department.count({ where: { workspaceId, id: { in: ids('DEPARTMENT') }, deletedAt: null } })
        : 0,
      ids('ROLE').length
        ? this.prisma.role.count({ where: { id: { in: ids('ROLE') }, OR: [{ workspaceId }, { workspaceId: null }] } })
        : 0,
    ]);
    if (members !== ids('MEMBER').length || depts !== ids('DEPARTMENT').length || roles !== ids('ROLE').length) {
      throw new BadRequestException({ code: 'ASSIGNMENT_NOT_IN_WORKSPACE', message: 'Some members, departments or roles are not part of this workspace.' });
    }
    return list;
  }

  async createPolicy(actorId: string, workspaceId: string, dto: Record<string, any>) {
    await this.access.assertPermission(actorId, workspaceId, PermissionKey.LOCATION_INTEL_SETTINGS_MANAGE);
    await this.access.assertAvailable(workspaceId);
    const { data, assignments } = await this.validatePolicy(workspaceId, dto, false);
    const created = await this.prisma.locationPolicy.create({
      data: {
        ...(data as any),
        workspaceId,
        createdById: actorId,
        updatedById: actorId,
        assignments: assignments?.length ? { create: assignments.map((a) => ({ ...a, workspaceId })) } : undefined,
      },
      include: { assignments: true },
    });
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'location.policy.created',
      resourceType: 'LOCATION_POLICY',
      resourceId: created.id,
      newValues: { ...data, assignments },
    });
    return created;
  }

  async updatePolicy(actorId: string, workspaceId: string, policyId: string, dto: Record<string, any>) {
    await this.access.assertPermission(actorId, workspaceId, PermissionKey.LOCATION_INTEL_SETTINGS_MANAGE);
    const current = await this.prisma.locationPolicy.findFirst({ where: { id: policyId, workspaceId }, include: { assignments: true } });
    if (!current) throw new NotFoundException({ code: 'POLICY_NOT_FOUND', message: 'Policy not found.' });
    if (dto.version !== undefined && Number(dto.version) !== current.version) {
      throw new ConflictException({ code: 'POLICY_CHANGED', message: 'Someone else changed this policy. Reload and try again.' });
    }
    const { data, assignments } = await this.validatePolicy(workspaceId, { ...dto, currentScheduleType: current.scheduleType }, true);
    if (dto.archived === true) data.archivedAt = new Date();
    if (dto.archived === false) data.archivedAt = null;
    const updated = await this.prisma.$transaction(async (tx) => {
      if (assignments) {
        await tx.locationPolicyAssignment.deleteMany({ where: { policyId } });
        if (assignments.length) {
          await tx.locationPolicyAssignment.createMany({ data: assignments.map((a) => ({ ...a, policyId, workspaceId })) });
        }
      }
      return tx.locationPolicy.update({
        where: { id: policyId },
        data: { ...(data as any), updatedById: actorId, version: { increment: 1 } },
        include: { assignments: true },
      });
    });
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: dto.archived === true ? 'location.policy.archived' : 'location.policy.updated',
      resourceType: 'LOCATION_POLICY',
      resourceId: policyId,
      previousValues: { name: current.name, scheduleType: current.scheduleType, schedule: current.schedule, assignments: current.assignments.map((a) => `${a.targetType}:${a.targetId}`) },
      newValues: { ...data, assignments: assignments?.map((a) => `${a.targetType}:${a.targetId}`) },
    });
    return updated;
  }

  // ------------------------------------------------------------------ places

  async listPlaces(actorId: string, workspaceId: string, includeArchived = false) {
    await this.access.assertMember(actorId, workspaceId);
    await this.access.assertActive(workspaceId);
    const rows = await this.prisma.workspaceLocation.findMany({
      where: { workspaceId, ...(includeArchived ? {} : { archivedAt: null }) },
      orderBy: { name: 'asc' },
    });
    return rows.map((r) => this.placeView(r));
  }

  placeView(r: any) {
    return {
      id: r.id,
      name: r.name,
      kind: r.kind,
      address: r.address,
      shape: r.shape,
      latitude: r.latitude,
      longitude: r.longitude,
      radiusMeters: r.defaultRadiusMeters,
      polygon: r.polygon ?? null,
      geofenceEnabled: r.geofenceEnabled,
      dwellMinutes: r.dwellMinutes,
      notifyOnEntry: r.notifyOnEntry,
      notifyOnExit: r.notifyOnExit,
      notifyOnDwell: r.notifyOnDwell,
      workingHours: r.workingHours ?? null,
      minAccuracyMeters: r.minAccuracyMeters,
      projectId: r.projectId,
      clientId: r.clientId,
      googlePlaceId: r.googlePlaceId ?? null,
      referenceCode: r.referenceCode ?? null,
      status: r.status ?? (r.archivedAt ? 'ARCHIVED' : 'ACTIVE'),
      effectiveFrom: r.effectiveFrom ? new Date(r.effectiveFrom).toISOString() : null,
      effectiveTo: r.effectiveTo ? new Date(r.effectiveTo).toISOString() : null,
      permittedMethods: Array.isArray(r.permittedMethods) ? r.permittedMethods : null,
      verificationRules: r.verificationRules ?? null,
      assignedDepartmentIds: Array.isArray(r.assignedDepartmentIds) ? r.assignedDepartmentIds : [],
      assignedEmployeeIds: Array.isArray(r.assignedEmployeeIds) ? r.assignedEmployeeIds : [],
      isTemporary: Boolean(r.isTemporary),
      isRemoteAuthorized: Boolean(r.isRemoteAuthorized),
      notes: r.notes,
      archivedAt: r.archivedAt,
      version: r.version,
      updatedAt: r.updatedAt,
    };
  }

  private async validatePlace(workspaceId: string, dto: Record<string, any>, current: any | null) {
    const data: Record<string, any> = {};
    const has = (k: string) => dto[k] !== undefined;
    if (!current || has('name')) {
      const name = String(dto.name ?? '').trim();
      if (name.length < 2 || name.length > 120) throw new BadRequestException({ code: 'INVALID_PLACE', field: 'name', message: 'Name must be 2 to 120 characters.' });
      data.name = name;
    }
    if (!current || has('kind')) {
      const kind = String(dto.kind ?? 'OTHER');
      if (!(PLACE_KINDS as readonly string[]).includes(kind)) throw new BadRequestException({ code: 'INVALID_PLACE', field: 'kind', message: `Kind must be one of ${PLACE_KINDS.join(', ')}.` });
      data.kind = kind;
    }
    if (has('address')) data.address = dto.address ? String(dto.address).slice(0, 300) : null;
    if (has('googlePlaceId')) {
      const id = dto.googlePlaceId ? String(dto.googlePlaceId) : null;
      if (id && !/^[A-Za-z0-9_-]{10,300}$/.test(id)) throw new BadRequestException({ code: 'INVALID_PLACE', field: 'googlePlaceId', message: 'Unknown Google place.' });
      data.googlePlaceId = id;
    }
    if (has('notes')) data.notes = dto.notes ? String(dto.notes).slice(0, 1000) : null;
    const shape = has('shape') ? String(dto.shape) : current?.shape ?? 'CIRCLE';
    if (!['CIRCLE', 'POLYGON'].includes(shape)) throw new BadRequestException({ code: 'INVALID_PLACE', field: 'shape', message: 'Shape must be CIRCLE or POLYGON.' });
    data.shape = shape;
    if (shape === 'POLYGON') {
      const raw = has('polygon') ? dto.polygon : current?.polygon;
      if (!Array.isArray(raw) || raw.length < LI_BOUNDS.polygonVertices.min || raw.length > LI_BOUNDS.polygonVertices.max) {
        throw new BadRequestException({ code: 'INVALID_PLACE', field: 'polygon', message: `A polygon needs ${LI_BOUNDS.polygonVertices.min} to ${LI_BOUNDS.polygonVertices.max} corners.` });
      }
      const polygon: LatLng[] = raw.map((p: any) => {
        const lat = Number(p?.[0]);
        const lng = Number(p?.[1]);
        if (!isLat(lat) || !isLng(lng)) throw new BadRequestException({ code: 'INVALID_PLACE', field: 'polygon', message: 'Every corner needs a valid latitude and longitude.' });
        return [lat, lng];
      });
      const area = polygonAreaM2(polygon);
      if (area < 100) throw new BadRequestException({ code: 'INVALID_PLACE', field: 'polygon', message: 'The polygon is too small (under 100 m²).' });
      if (area > 2_000_000_000) throw new BadRequestException({ code: 'INVALID_PLACE', field: 'polygon', message: 'The polygon is too large.' });
      data.polygon = polygon;
      // The centre is kept for list views and the task location copy
      data.latitude = polygon.reduce((s, p) => s + p[0], 0) / polygon.length;
      data.longitude = polygon.reduce((s, p) => s + p[1], 0) / polygon.length;
      if (!current) data.defaultRadiusMeters = 100;
    } else {
      data.polygon = null;
      if (!current || has('latitude') || has('longitude')) {
        const lat = Number(dto.latitude);
        const lng = Number(dto.longitude);
        if (!isLat(lat) || !isLng(lng)) throw new BadRequestException({ code: 'INVALID_PLACE', field: 'latitude', message: 'Enter a valid latitude and longitude.' });
        data.latitude = lat;
        data.longitude = lng;
      }
      if (!current || has('radiusMeters')) data.defaultRadiusMeters = intIn('radiusMeters', dto.radiusMeters ?? 100, LI_BOUNDS.placeRadiusMeters);
    }
    for (const f of ['geofenceEnabled', 'notifyOnEntry', 'notifyOnExit', 'notifyOnDwell']) {
      if (has(f)) data[f] = !!dto[f];
    }
    if (has('dwellMinutes')) data.dwellMinutes = dto.dwellMinutes === null ? null : intIn('dwellMinutes', dto.dwellMinutes, LI_BOUNDS.dwellMinutes);
    if (has('minAccuracyMeters')) {
      data.minAccuracyMeters = dto.minAccuracyMeters === null ? null : intIn('minAccuracyMeters', dto.minAccuracyMeters, LI_BOUNDS.maxAccuracyMeters);
    }
    if (has('workingHours')) {
      try {
        data.workingHours = dto.workingHours === null ? null : (parseWeeklySchedule(dto.workingHours) as any);
      } catch (e) {
        throw scheduleError(e);
      }
    }
    if (has('projectId')) {
      if (dto.projectId) {
        const ok = await this.prisma.project.count({ where: { id: String(dto.projectId), workspaceId, deletedAt: null } });
        if (!ok) throw new BadRequestException({ code: 'PROJECT_NOT_IN_WORKSPACE', field: 'projectId', message: 'Project not found in this workspace.' });
      }
      data.projectId = dto.projectId || null;
    }
    if (has('clientId')) {
      if (dto.clientId) {
        const ok = await this.prisma.client.count({ where: { id: String(dto.clientId), workspaceId } });
        if (!ok) throw new BadRequestException({ code: 'CLIENT_NOT_IN_WORKSPACE', field: 'clientId', message: 'Client not found in this workspace.' });
      }
      data.clientId = dto.clientId || null;
    }
    if (has('referenceCode')) {
      data.referenceCode = dto.referenceCode ? String(dto.referenceCode).trim().slice(0, 64) : null;
    }
    if (has('status')) {
      const st = String(dto.status || 'ACTIVE').toUpperCase();
      if (!['ACTIVE', 'SCHEDULED', 'INACTIVE', 'ARCHIVED'].includes(st)) {
        throw new BadRequestException({ code: 'INVALID_PLACE', field: 'status', message: 'Status must be ACTIVE, SCHEDULED, INACTIVE or ARCHIVED.' });
      }
      data.status = st;
      if (st === 'ARCHIVED') data.archivedAt = new Date();
    }
    if (has('effectiveFrom')) {
      data.effectiveFrom = dto.effectiveFrom ? new Date(dto.effectiveFrom) : null;
    }
    if (has('effectiveTo')) {
      data.effectiveTo = dto.effectiveTo ? new Date(dto.effectiveTo) : null;
    }
    const effFrom = data.effectiveFrom !== undefined ? data.effectiveFrom : current?.effectiveFrom;
    const effTo = data.effectiveTo !== undefined ? data.effectiveTo : current?.effectiveTo;
    if (effFrom && effTo && new Date(effTo).getTime() < new Date(effFrom).getTime()) {
      throw new BadRequestException({ code: 'INVALID_PLACE', field: 'effectiveTo', message: 'Effective end date cannot precede start date.' });
    }
    if (has('permittedMethods')) {
      data.permittedMethods = Array.isArray(dto.permittedMethods)
        ? Array.from(new Set(dto.permittedMethods.map((m: any) => String(m).toUpperCase().trim()).filter(Boolean)))
        : null;
    }
    if (has('verificationRules')) {
      data.verificationRules = dto.verificationRules && typeof dto.verificationRules === 'object' ? dto.verificationRules : null;
    }
    if (has('assignedDepartmentIds')) {
      data.assignedDepartmentIds = Array.isArray(dto.assignedDepartmentIds)
        ? Array.from(new Set(dto.assignedDepartmentIds.map(String).filter(Boolean)))
        : [];
    }
    if (has('assignedEmployeeIds')) {
      data.assignedEmployeeIds = Array.isArray(dto.assignedEmployeeIds)
        ? Array.from(new Set(dto.assignedEmployeeIds.map(String).filter(Boolean)))
        : [];
    }
    if (has('isTemporary')) data.isTemporary = Boolean(dto.isTemporary);
    if (has('isRemoteAuthorized')) data.isRemoteAuthorized = Boolean(dto.isRemoteAuthorized);
    const merged = { ...current, ...data };
    const box = bboxOf(placeShapeOf(merged));
    Object.assign(data, { bboxMinLat: box.minLat, bboxMaxLat: box.maxLat, bboxMinLng: box.minLng, bboxMaxLng: box.maxLng });
    return data;
  }

  async createPlace(actorId: string, workspaceId: string, dto: Record<string, any>) {
    await this.access.assertPermission(actorId, workspaceId, PermissionKey.LOCATION_INTEL_PLACES_MANAGE);
    await this.access.assertActive(workspaceId);
    const count = await this.prisma.workspaceLocation.count({ where: { workspaceId, archivedAt: null } });
    if (count >= 2000) throw new BadRequestException({ code: 'PLACE_LIMIT', message: 'A workspace can have at most 2000 active places.' });
    const data = await this.validatePlace(workspaceId, dto, null);
    const created = await this.prisma.workspaceLocation.create({
      data: { ...(data as any), workspaceId, createdById: actorId, updatedById: actorId },
    });
    await this.audit.logEvent({ userId: actorId, workspaceId, action: 'location.place.created', resourceType: 'LOCATION_PLACE', resourceId: created.id, newValues: data });
    return this.placeView(created);
  }

  async updatePlace(actorId: string, workspaceId: string, placeId: string, dto: Record<string, any>) {
    await this.access.assertPermission(actorId, workspaceId, PermissionKey.LOCATION_INTEL_PLACES_MANAGE);
    await this.access.assertActive(workspaceId);
    const current = await this.prisma.workspaceLocation.findFirst({ where: { id: placeId, workspaceId } });
    if (!current) throw new NotFoundException({ code: 'PLACE_NOT_FOUND', message: 'Place not found.' });
    if (dto.version !== undefined && Number(dto.version) !== current.version) {
      throw new ConflictException({ code: 'PLACE_CHANGED', message: 'Someone else changed this place. Reload and try again.' });
    }
    const data = await this.validatePlace(workspaceId, dto, current);
    if (dto.archived === true) data.archivedAt = new Date();
    if (dto.archived === false) data.archivedAt = null;
    const updated = await this.prisma.$transaction(async (tx) => {
      const row = await tx.workspaceLocation.update({
        where: { id: placeId },
        data: { ...(data as any), updatedById: actorId, version: { increment: 1 } },
      });
      // Archiving or switching off a geofence closes open visits at their last reading inside
      if (data.archivedAt || data.geofenceEnabled === false) {
        const open = await tx.locationPlaceVisit.findMany({ where: { workspaceId, placeId, status: 'OPEN' } });
        for (const v of open) {
          await tx.locationPlaceVisit.update({
            where: { id: v.id },
            data: {
              status: 'CLOSED_NO_DATA',
              exitedAt: v.lastSeenAt,
              durationSeconds: Math.round((v.lastSeenAt.getTime() - v.enteredAt.getTime()) / 1000),
            },
          });
        }
      }
      return row;
    });
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: dto.archived === true ? 'location.place.archived' : 'location.place.updated',
      resourceType: 'LOCATION_PLACE',
      resourceId: placeId,
      previousValues: this.placeView(current) as any,
      newValues: data,
    });
    return this.placeView(updated);
  }

  // ----------------------------------------------------------------- erasure

  /** Deletes all recorded location data of one person in this workspace (right to erasure). Audited. */
  async erasePersonData(actorId: string, workspaceId: string, userId: string, reason: string) {
    await this.access.assertPermission(actorId, workspaceId, PermissionKey.LOCATION_INTEL_SETTINGS_MANAGE);
    const cleanReason = String(reason ?? '').trim();
    if (cleanReason.length < 5) throw new BadRequestException({ code: 'REASON_REQUIRED', message: 'Give a reason for erasing this data (at least 5 characters).' });
    const member = await this.prisma.workspaceMembership.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } });
    if (!member) throw new NotFoundException({ code: 'MEMBER_NOT_FOUND', message: 'This person is not in the workspace.' });
    if (userId === actorId) throw new ForbiddenException({ code: 'SELF_ERASURE', message: 'Ask another administrator to erase your own data.' });
    const counts = await this.prisma.$transaction(async (tx) => {
      const points = await tx.locationPoint.deleteMany({ where: { workspaceId, userId } });
      const visits = await tx.locationPlaceVisit.deleteMany({ where: { workspaceId, userId } });
      const events = await tx.locationGeofenceEvent.deleteMany({ where: { workspaceId, userId } });
      await tx.locationEstimatedRoute.deleteMany({ where: { workspaceId, userId } });
      const stamps = await tx.locationAttendanceStamp.updateMany({
        where: { workspaceId, userId, coordinatesPurgedAt: null },
        data: { latitude: null, longitude: null, accuracyMeters: null, coordinatesPurgedAt: new Date() },
      });
      await tx.locationTrackerState.updateMany({
        where: { workspaceId, userId },
        data: { lastPointId: null, latitude: null, longitude: null, accuracyMeters: null, speedMps: null, headingDeg: null, recordedAt: null, motion: null },
      });
      const empRow = await tx.employee.findFirst({ where: { workspaceId, userId }, select: { id: true } });
      if (empRow && (tx as any).fieldClientVisit?.updateMany) {
        await (tx as any).fieldClientVisit.updateMany({
          where: { workspaceId, employeeId: empRow.id, coordinatesPurgedAt: null },
          data: {
            checkInLatitude: null,
            checkInLongitude: null,
            checkInAccuracyMeters: null,
            checkOutLatitude: null,
            checkOutLongitude: null,
            checkOutAccuracyMeters: null,
            coordinatesPurgedAt: new Date(),
          },
        });
      }
      return { points: points.count, visits: visits.count, events: events.count, attendanceStamps: stamps.count };
    });
    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'location.data.erased',
      resourceType: 'LOCATION_DATA',
      resourceId: userId,
      metadata: { reason: cleanReason, ...counts },
    });
    return { erased: counts };
  }
}
