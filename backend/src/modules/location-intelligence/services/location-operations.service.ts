import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, NotFoundException, Optional, forwardRef } from '@nestjs/common';
import { PrismaService } from '../../../core/database/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { AttendanceChannelsService } from '../../hr/services/attendance-channels.service';
import { AttendanceService } from '../../hr/services/attendance.service';
import { AttendanceReconciliationService } from '../../hr/services/attendance-reconciliation.service';
import { NotificationEngineService } from '../../notifications/services/notification-engine.service';
import { PermissionKey } from '../../rbac/constants/permissions.constant';
import { csvField, neutraliseFormula } from '../../reports/center/report-exporters';
import { generateUnicodeReportPdfBuffer } from '../../reports/center/report-pdf';
import { TaskLocationService } from '../../tasks/location/task-location.service';
import { containment, haversineMeters, isLat, isLng } from '../domain/geo';
import { GAP_REASONS, LI_BOUNDS, LI_EVENTS, POINT_SOURCES } from '../location-intel.constants';
import { placeShapeOf } from './geofence.service';
import { LocationAccessService } from './location-access.service';
import { LocationInsightsService, mapLimit, parseRange } from './location-insights.service';

export const EXPORT_TYPES = ['SUMMARY', 'VISITS', 'JOURNEYS', 'EVENTS', 'ATTENDANCE'] as const;
export type ExportType = (typeof EXPORT_TYPES)[number];

interface Column {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'date';
}

const fmtDuration = (s: number | null | undefined) => {
  if (s == null) return '';
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return `${h}h ${String(m).padStart(2, '0')}m`;
};

@Injectable()
export class LocationOperationsService {
  private readonly logger = new Logger(LocationOperationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly access: LocationAccessService,
    private readonly insights: LocationInsightsService,
    private readonly audit: AuditService,
    @Optional() private readonly attendance?: AttendanceService,
    @Optional() private readonly attendanceReconciliation?: AttendanceReconciliationService,
    @Optional() private readonly taskLocation?: TaskLocationService,
    @Optional() private readonly notifications?: NotificationEngineService,
    @Optional() @Inject(forwardRef(() => AttendanceChannelsService)) private readonly channels?: AttendanceChannelsService,
  ) {}

  // ----------------------------------------------------------------- export

  async export(
    actorId: string,
    workspaceId: string,
    q: { type?: string; format?: string; from?: string; to?: string; departmentId?: string; userId?: string },
  ): Promise<{ filename: string; contentType: string; body: Buffer }> {
    await this.access.assertActive(workspaceId);
    await this.access.assertPermission(actorId, workspaceId, PermissionKey.LOCATION_INTEL_REPORTS_EXPORT);
    const type = (q.type || 'SUMMARY').toUpperCase() as ExportType;
    if (!(EXPORT_TYPES as readonly string[]).includes(type)) {
      throw new BadRequestException({ code: 'INVALID_EXPORT_TYPE', message: `Report type must be one of ${EXPORT_TYPES.join(', ')}.` });
    }
    const format = (q.format || 'csv').toLowerCase();
    if (!['csv', 'pdf'].includes(format)) throw new BadRequestException({ code: 'INVALID_FORMAT', message: 'Format must be csv or pdf.' });
    const range = parseRange(q.from, q.to, LI_BOUNDS.reportMaxRangeDays, 24 * 7);
    // Export scope is the export permission's scope, intersected with report-view scope
    const [visibleExport, visibleView] = await Promise.all([
      this.access.visibleUserIds(actorId, workspaceId, PermissionKey.LOCATION_INTEL_REPORTS_EXPORT),
      this.access.visibleUserIds(actorId, workspaceId, PermissionKey.LOCATION_INTEL_REPORTS_VIEW),
    ]);
    let ids = await this.insights.assignedUserIds(workspaceId);
    const withData = await this.prisma.locationTrackerState.findMany({ where: { workspaceId }, select: { userId: true } });
    ids = [...new Set([...ids, ...withData.map((s) => s.userId)])];
    for (const v of [visibleExport, visibleView]) if (v !== null) ids = ids.filter((id) => v.includes(id));
    if (q.userId) ids = ids.filter((id) => id === q.userId);
    if (q.departmentId) {
      const members = await this.prisma.departmentMember.findMany({ where: { departmentId: q.departmentId, department: { workspaceId } }, select: { userId: true } });
      const set = new Set(members.map((m) => m.userId));
      ids = ids.filter((id) => set.has(id));
    }
    const info = await this.insights.peopleInfo(workspaceId, ids);
    const name = (id: string) => info.get(id)?.name ?? 'Member';
    const dept = (id: string) => (info.get(id)?.departments ?? []).map((d) => d.name).join(', ');
    const tz = await this.access.workspaceTimezone(workspaceId);
    const at = (d: Date | string | null | undefined) => (d ? new Date(d).toISOString() : '');

    let columns: Column[] = [];
    let rows: Record<string, unknown>[] = [];
    if (type === 'SUMMARY' || type === 'JOURNEYS') {
      const totals = await this.insights.perPersonTotals(workspaceId, ids, range);
      if (type === 'SUMMARY') {
        columns = [
          { key: 'name', label: 'Person' },
          { key: 'department', label: 'Department' },
          { key: 'distance_km', label: 'Distance (km)', type: 'number' },
          { key: 'journeys', label: 'Journeys', type: 'number' },
          { key: 'stops', label: 'Stops', type: 'number' },
          { key: 'moving', label: 'Moving time' },
          { key: 'missing', label: 'No data' },
          { key: 'readings', label: 'Readings', type: 'number' },
          { key: 'low_accuracy', label: 'Low-accuracy readings', type: 'number' },
          { key: 'flagged', label: 'Flagged readings', type: 'number' },
        ];
        rows = totals.map((t) => ({
          name: name(t.userId),
          department: dept(t.userId),
          distance_km: Math.round(t.totals.distanceMeters / 10) / 100,
          journeys: t.totals.journeys,
          stops: t.totals.stops,
          moving: fmtDuration(t.totals.movingSeconds),
          missing: fmtDuration(t.totals.missingSeconds),
          readings: t.totals.recordedPoints,
          low_accuracy: t.totals.lowAccuracyPoints,
          flagged: t.totals.flaggedPoints,
        }));
      } else {
        columns = [
          { key: 'name', label: 'Person' },
          { key: 'started', label: 'Started (UTC)', type: 'date' },
          { key: 'ended', label: 'Ended (UTC)', type: 'date' },
          { key: 'duration', label: 'Duration' },
          { key: 'distance_km', label: 'Distance (km)', type: 'number' },
          { key: 'readings', label: 'Readings', type: 'number' },
        ];
        rows = totals.flatMap((t) =>
          t.journeys.map((j) => ({
            name: name(t.userId),
            started: j.startedAt,
            ended: j.endedAt,
            duration: fmtDuration(j.durationSeconds),
            distance_km: Math.round(j.distanceMeters / 10) / 100,
            readings: j.pointCount,
          })),
        );
      }
    } else if (type === 'VISITS') {
      const visits = ids.length
        ? await this.prisma.locationPlaceVisit.findMany({
            where: { workspaceId, userId: { in: ids }, enteredAt: { gte: range.from, lte: range.to } },
            include: { place: { select: { name: true, kind: true } } },
            orderBy: { enteredAt: 'asc' },
            take: LI_BOUNDS.exportMaxRows,
          })
        : [];
      columns = [
        { key: 'name', label: 'Person' },
        { key: 'place', label: 'Place' },
        { key: 'kind', label: 'Kind' },
        { key: 'entered', label: 'Arrived (UTC)', type: 'date' },
        { key: 'exited', label: 'Left (UTC)', type: 'date' },
        { key: 'duration', label: 'Duration' },
        { key: 'status', label: 'Status' },
        { key: 'working_hours', label: 'In working hours' },
      ];
      rows = visits.map((v) => ({
        name: name(v.userId),
        place: v.place.name,
        kind: v.place.kind,
        entered: at(v.enteredAt),
        exited: at(v.exitedAt),
        duration: fmtDuration(v.durationSeconds),
        status: v.status === 'CLOSED_NO_DATA' ? 'Data stopped inside' : v.status === 'OPEN' ? 'Still inside' : 'Closed',
        working_hours: v.insideWorkingHours == null ? '' : v.insideWorkingHours ? 'Yes' : 'No',
      }));
    } else if (type === 'EVENTS') {
      const events = ids.length
        ? await this.prisma.locationGeofenceEvent.findMany({
            where: { workspaceId, userId: { in: ids }, occurredAt: { gte: range.from, lte: range.to } },
            orderBy: { occurredAt: 'asc' },
            take: LI_BOUNDS.exportMaxRows,
          })
        : [];
      const places = new Map(
        (await this.prisma.workspaceLocation.findMany({ where: { workspaceId, id: { in: [...new Set(events.map((e) => e.placeId))] } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]),
      );
      columns = [
        { key: 'name', label: 'Person' },
        { key: 'event', label: 'Event' },
        { key: 'place', label: 'Place' },
        { key: 'at', label: 'Time (UTC)', type: 'date' },
        { key: 'accuracy', label: 'Accuracy (m)', type: 'number' },
      ];
      rows = events.map((e) => ({
        name: name(e.userId),
        event: e.type,
        place: places.get(e.placeId) ?? '',
        at: at(e.occurredAt),
        accuracy: e.accuracyMeters == null ? null : Math.round(e.accuracyMeters),
      }));
    } else {
      const stamps = ids.length
        ? await this.prisma.locationAttendanceStamp.findMany({
            where: { workspaceId, userId: { in: ids }, recordedAt: { gte: range.from, lte: range.to } },
            orderBy: { recordedAt: 'asc' },
            take: LI_BOUNDS.exportMaxRows,
          })
        : [];
      columns = [
        { key: 'name', label: 'Person' },
        { key: 'phase', label: 'Phase' },
        { key: 'at', label: 'Time (UTC)', type: 'date' },
        { key: 'place', label: 'Nearest place' },
        { key: 'inside', label: 'Inside place' },
        { key: 'distance', label: 'Distance (m)', type: 'number' },
        { key: 'accuracy', label: 'Accuracy (m)', type: 'number' },
      ];
      rows = stamps.map((s) => ({
        name: name(s.userId),
        phase: s.phase === 'CHECK_IN' ? 'Check-in' : 'Check-out',
        at: at(s.recordedAt),
        place: s.placeName ?? '',
        inside: s.insidePlace == null ? 'Unknown' : s.insidePlace ? 'Yes' : 'No',
        distance: s.distanceMeters == null ? null : Math.round(s.distanceMeters),
        accuracy: s.accuracyMeters == null ? null : Math.round(s.accuracyMeters),
      }));
    }
    rows = rows.slice(0, LI_BOUNDS.exportMaxRows);

    await this.audit.logEvent({
      userId: actorId,
      workspaceId,
      action: 'location.report.exported',
      resourceType: 'LOCATION_REPORT',
      resourceId: type,
      metadata: { format, from: range.from.toISOString(), to: range.to.toISOString(), people: ids.length, rows: rows.length, departmentId: q.departmentId ?? null, userId: q.userId ?? null },
    });

    const stamp = new Date().toISOString().slice(0, 10);
    const base = `location-${type.toLowerCase()}-${stamp}`;
    if (format === 'csv') {
      const lines = [columns.map((c) => csvField(c.label)).join(',')];
      for (const r of rows) {
        lines.push(
          columns
            .map((c) => {
              const v = r[c.key];
              if (v === null || v === undefined) return '';
              return typeof v === 'number' ? String(v) : csvField(neutraliseFormula(String(v)));
            })
            .join(','),
        );
      }
      return { filename: `${base}.csv`, contentType: 'text/csv; charset=utf-8', body: Buffer.from('﻿' + lines.join('\r\n'), 'utf8') };
    }
    const ws = await this.prisma.workspace.findUnique({ where: { id: workspaceId }, select: { name: true } });
    const actor = await this.prisma.user.findUnique({ where: { id: actorId }, select: { displayName: true } });
    const pdf = await generateUnicodeReportPdfBuffer(columns, rows, {
      reportName: `Location ${type.charAt(0)}${type.slice(1).toLowerCase()} report`,
      reportType: `LOCATION_${type}`,
      workspaceName: ws?.name || 'Workspace',
      dateRangeLabel: `${range.from.toISOString().slice(0, 16).replace('T', ' ')} – ${range.to.toISOString().slice(0, 16).replace('T', ' ')} UTC (${tz})`,
      appliedFiltersSummary: [q.departmentId ? 'Department filter' : null, q.userId ? 'One person' : null].filter(Boolean).join(', ') || 'Everyone in your scope',
      generatedAt: new Date().toISOString(),
      generatedBy: actor?.displayName || 'Workspace member',
      totalRows: rows.length,
    });
    return { filename: `${base}.pdf`, contentType: 'application/pdf', body: pdf };
  }

  // ------------------------------------------------------------ gap reports

  async reportGap(userId: string, workspaceId: string, dto: { fromAt?: string; toAt?: string; reason?: string; note?: string }) {
    await this.access.assertMember(userId, workspaceId);
    await this.access.assertActive(workspaceId);
    const from = new Date(String(dto.fromAt));
    const to = new Date(String(dto.toAt));
    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from >= to) {
      throw new BadRequestException({ code: 'INVALID_RANGE', message: 'Choose when the missing period started and ended.' });
    }
    if (to.getTime() > Date.now() + 60_000 || Date.now() - from.getTime() > 30 * 86_400_000 || to.getTime() - from.getTime() > 3 * 86_400_000) {
      throw new BadRequestException({ code: 'INVALID_RANGE', message: 'Report a period of up to 3 days within the last 30 days.' });
    }
    if (!(GAP_REASONS as readonly string[]).includes(String(dto.reason))) {
      throw new BadRequestException({ code: 'INVALID_REASON', message: `Reason must be one of ${GAP_REASONS.join(', ')}.` });
    }
    const note = dto.note ? String(dto.note).trim().slice(0, 1000) : null;
    if (dto.reason === 'OTHER' && (!note || note.length < 5)) {
      throw new BadRequestException({ code: 'NOTE_REQUIRED', message: 'Explain what happened (at least 5 characters).' });
    }
    const overlap = await this.prisma.locationGapReport.count({
      where: { workspaceId, userId, status: { in: ['PENDING', 'ACCEPTED'] }, fromAt: { lt: to }, toAt: { gt: from } },
    });
    if (overlap) throw new ConflictException({ code: 'GAP_ALREADY_REPORTED', message: 'You already reported this period.' });
    const row = await this.prisma.locationGapReport.create({
      data: { workspaceId, userId, fromAt: from, toAt: to, reason: String(dto.reason), note },
    });
    await this.audit.logEvent({ userId, workspaceId, action: 'location.gap.reported', resourceType: 'LOCATION_GAP', resourceId: row.id, newValues: { from, to, reason: row.reason } });
    await this.notifyReviewers(workspaceId, userId, row.id);
    return row;
  }

  async listGaps(actorId: string, workspaceId: string, q: { status?: string; userId?: string }) {
    await this.access.assertActive(workspaceId);
    const visible = await this.access.visibleUserIds(actorId, workspaceId, PermissionKey.LOCATION_INTEL_EXCEPTIONS_REVIEW);
    const where: any = { workspaceId };
    if (q.status) where.status = q.status;
    if (visible !== null) where.userId = { in: q.userId ? visible.filter((v) => v === q.userId) : visible };
    else if (q.userId) where.userId = q.userId;
    const rows = await this.prisma.locationGapReport.findMany({ where, orderBy: { createdAt: 'desc' }, take: 200 });
    const info = await this.insights.peopleInfo(workspaceId, [...new Set(rows.map((r) => r.userId))]);
    return rows.map((r) => ({ ...r, person: info.get(r.userId) ?? null }));
  }

  async myGaps(userId: string, workspaceId: string) {
    await this.access.assertMember(userId, workspaceId);
    return this.prisma.locationGapReport.findMany({ where: { workspaceId, userId }, orderBy: { createdAt: 'desc' }, take: 100 });
  }

  async reviewGap(actorId: string, workspaceId: string, gapId: string, dto: { decision?: string; note?: string }) {
    await this.access.assertActive(workspaceId);
    const gap = await this.prisma.locationGapReport.findFirst({ where: { id: gapId, workspaceId } });
    if (!gap) throw new NotFoundException({ code: 'GAP_NOT_FOUND', message: 'Report not found.' });
    if (gap.userId === actorId) throw new ForbiddenException({ code: 'SELF_REVIEW', message: 'You cannot review your own report.' });
    await this.access.assertCanSee(actorId, workspaceId, PermissionKey.LOCATION_INTEL_EXCEPTIONS_REVIEW, gap.userId);
    if (!['ACCEPTED', 'REJECTED'].includes(String(dto.decision))) {
      throw new BadRequestException({ code: 'INVALID_DECISION', message: 'Decision must be ACCEPTED or REJECTED.' });
    }
    if (gap.status !== 'PENDING') throw new ConflictException({ code: 'GAP_ALREADY_REVIEWED', message: 'This report was already reviewed.' });
    const note = dto.note ? String(dto.note).trim().slice(0, 1000) : null;
    if (dto.decision === 'REJECTED' && !note) throw new BadRequestException({ code: 'NOTE_REQUIRED', message: 'Say why the explanation is rejected.' });
    const updated = await this.prisma.locationGapReport.updateMany({
      where: { id: gapId, status: 'PENDING' },
      data: { status: String(dto.decision), reviewedById: actorId, reviewedAt: new Date(), reviewNote: note },
    });
    if (!updated.count) throw new ConflictException({ code: 'GAP_ALREADY_REVIEWED', message: 'This report was already reviewed.' });
    await this.audit.logEvent({ userId: actorId, workspaceId, action: 'location.gap.reviewed', resourceType: 'LOCATION_GAP', resourceId: gapId, newValues: { decision: dto.decision, note } });
    await this.notifications
      ?.dispatch({
        eventKey: LI_EVENTS.GAP_REVIEWED,
        occurrenceKey: `gap-reviewed:${gapId}`,
        workspaceId,
        actorId,
        resourceType: 'LOCATION_GAP',
        resourceId: gapId,
        recipientUserIds: [gap.userId],
        variables: { decision_status: dto.decision === 'ACCEPTED' ? 'accepted' : 'rejected', review_note: note ?? '', action_url: '/location-intelligence/me' },
      })
      .catch((e) => this.logger.warn(`Gap review notification failed: ${e?.message}`));
    return this.prisma.locationGapReport.findUnique({ where: { id: gapId } });
  }

  private async notifyReviewers(workspaceId: string, subjectId: string, gapId: string) {
    if (!this.notifications) return;
    const employee = await this.prisma.employee.findFirst({ where: { workspaceId, userId: subjectId, deletedAt: null }, select: { reportingManagerId: true } });
    const depts = await this.prisma.departmentMember.findMany({
      where: { userId: subjectId, department: { workspaceId, deletedAt: null } },
      select: { department: { select: { managerId: true } } },
    });
    const candidates = new Set<string>([employee?.reportingManagerId, ...depts.map((d) => d.department.managerId)].filter(Boolean) as string[]);
    candidates.delete(subjectId);
    const recipients: string[] = [];
    for (const id of candidates) {
      const visible = await this.access.visibleUserIds(id, workspaceId, PermissionKey.LOCATION_INTEL_EXCEPTIONS_REVIEW).catch(() => [] as string[]);
      if (visible === null || visible.includes(subjectId)) recipients.push(id);
    }
    if (!recipients.length) return;
    const user = await this.prisma.user.findUnique({ where: { id: subjectId }, select: { displayName: true } });
    await this.notifications
      .dispatch({
        eventKey: LI_EVENTS.GAP_REPORTED,
        occurrenceKey: `gap-reported:${gapId}`,
        workspaceId,
        actorId: subjectId,
        resourceType: 'LOCATION_GAP',
        resourceId: gapId,
        recipientUserIds: recipients,
        variables: { user_name: user?.displayName || 'A team member', action_url: '/location-intelligence/exceptions' },
      })
      .catch((e) => this.logger.warn(`Gap notification failed: ${e?.message}`));
  }

  // -------------------------------------------------------------- attendance

  /**
   * Attendance check-in / check-out with the device reading. The attendance record itself is written by
   * the existing AttendanceService (its permission and rules apply); this adds where it happened.
   */
  async attendanceWithLocation(
    userId: string,
    workspaceId: string,
    phase: 'CHECK_IN' | 'CHECK_OUT',
    dto: { latitude?: number; longitude?: number; accuracyMeters?: number; recordedAt?: string; source?: string; notes?: string; isMocked?: boolean },
  ) {
    await this.access.assertMember(userId, workspaceId);
    await this.access.assertActive(workspaceId);
    if (!this.attendance) throw new BadRequestException({ code: 'ATTENDANCE_UNAVAILABLE', message: 'Attendance is not available.' });
    const lat = Number(dto.latitude);
    const lng = Number(dto.longitude);
    const acc = Number(dto.accuracyMeters);
    if (!isLat(lat) || !isLng(lng) || !Number.isFinite(acc) || acc < 0) {
      throw new BadRequestException({ code: 'INVALID_READING', message: 'A device location reading is required.' });
    }
    if (dto.source && !(POINT_SOURCES as readonly string[]).includes(dto.source)) {
      throw new BadRequestException({ code: 'INVALID_READING', message: 'Unknown location source.' });
    }
    const recordedAt = dto.recordedAt ? new Date(dto.recordedAt) : new Date();
    const age = (Date.now() - recordedAt.getTime()) / 1000;
    if (Number.isNaN(recordedAt.getTime()) || age > 300 || age < -LI_BOUNDS.futureToleranceSeconds) {
      throw new BadRequestException({ code: 'STALE_READING', message: 'Take a fresh location reading (less than 5 minutes old).' });
    }
    // Nearest active place: inside wins, otherwise the closest within 5 km
    const [config, attSettings, consentRow, emp] = await Promise.all([
      this.access.workspaceConfig(workspaceId),
      this.attendanceReconciliation ? this.attendanceReconciliation.getAttendanceSettings(workspaceId).catch(() => null) : Promise.resolve(null),
      this.prisma.locationConsent.findUnique({ where: { workspaceId_userId: { workspaceId, userId } } }),
      typeof (this.prisma as any).employee?.findFirst === 'function'
        ? (this.prisma as any).employee.findFirst({ where: { workspaceId, userId, deletedAt: null }, select: { id: true, departmentId: true } }).catch(() => null)
        : Promise.resolve(null),
    ]);
    const requiredConsentVer = Number(config?.disclosureVersion ?? 1);
    const consentVersionOk =
      consentRow?.disclosureVersion == null || Number(consentRow.disclosureVersion) >= requiredConsentVer;
    if (attSettings?.locationPolicy?.consentRequired && (consentRow?.status !== 'GRANTED' || !consentVersionOk)) {
      throw new ForbiddenException({
        code: 'LOCATION_CONSENT_REQUIRED',
        message:
          consentRow?.status === 'GRANTED' && !consentVersionOk
            ? 'Updated location privacy disclosure requires re-consent before GPS verification can proceed.'
            : 'Location collection consent must be granted before GPS attendance verification can proceed.',
      });
    }
    const storeRawCoords = attSettings?.locationPolicy?.storeRawCoordinates !== false;
    const rawPlaces = await this.prisma.workspaceLocation.findMany({ where: { workspaceId, archivedAt: null }, take: 2000 });
    const places = rawPlaces.filter((p: any) => {
      if (p.status && String(p.status).toUpperCase() !== 'ACTIVE') return false;
      if (p.effectiveFrom && recordedAt.getTime() < new Date(p.effectiveFrom).getTime()) return false;
      if (p.effectiveTo && recordedAt.getTime() > new Date(p.effectiveTo).getTime()) return false;
      const empScope = Array.isArray(p.assignedEmployeeIds) ? p.assignedEmployeeIds : [];
      const deptScope = Array.isArray(p.assignedDepartmentIds) ? p.assignedDepartmentIds : [];
      if ((empScope.length > 0 || deptScope.length > 0) && emp?.id) {
        const empMatch = empScope.includes(emp.id);
        const deptMatch = Boolean(emp.departmentId && deptScope.includes(emp.departmentId));
        if (!empMatch && !deptMatch) return false;
      }
      return true;
    });
    const geofencedPlaces = places.filter((p) => p.geofenceEnabled);
    const candidatePlaces = geofencedPlaces.length > 0 ? geofencedPlaces : places;
    let best: { place: any; distance: number; inside: boolean | null } | null = null;
    for (const place of candidatePlaces) {
      const shape = placeShapeOf(place);
      const c = containment(shape, lat, lng, acc);
      const distance = haversineMeters(lat, lng, place.latitude, place.longitude);
      const inside = place.geofenceEnabled
        ? c === 'INSIDE'
          ? true
          : c === 'OUTSIDE'
            ? false
            : null
        : null;
      const score = inside ? -1 : distance;
      const bestScore = best ? (best.inside ? -1 : best.distance) : Infinity;
      if (score < bestScore && (inside || distance <= 5000)) best = { place, distance, inside };
    }
    // Also honor AttendanceChannelsService policy/temporary-location evaluation when available so stamp and session agree.
    const channelEval =
      this.channels && typeof (this.channels as any).evaluateCoordinates === 'function'
        ? await (this.channels as any)
            .evaluateCoordinates(workspaceId, lat, lng, acc, Boolean(dto.isMocked), {
              employeeId: emp?.id ?? null,
              departmentId: emp?.departmentId ?? null,
              workMode: (dto as any).workMode ?? null,
              at: recordedAt,
            })
            .catch(() => null)
        : null;
    const effectivePlaceId = best?.place.id ?? channelEval?.placeId ?? null;
    const effectivePlaceName = best?.place.name ?? channelEval?.placeName ?? null;
    const effectiveInside = best ? best.inside : channelEval?.evaluated ? channelEval.insidePlace : null;
    const effectiveDistance = best ? Math.round(best.distance) : channelEval?.distanceMeters ?? null;
    const flags = [acc > config.maxAccuracyMeters ? 'LOW_ACCURACY' : null, dto.isMocked ? 'MOCKED' : null].filter(Boolean).join(',') || null;

    const record: any =
      phase === 'CHECK_IN'
        ? await this.attendance.checkIn(userId, workspaceId, {
            notes: dto.notes,
            latitude: lat,
            longitude: lng,
            accuracyMeters: acc,
            isMocked: Boolean(dto.isMocked),
            clientRecordedAt: recordedAt.toISOString(),
            method: 'GPS',
            workMode: (dto as any).workMode,
            qrToken: (dto as any).qrToken,
            selfieAssetId: (dto as any).selfieAssetId,
            idempotencyKey: (dto as any).idempotencyKey,
            clientEventId: (dto as any).clientEventId,
            deviceId: (dto as any).deviceId,
          })
        : await this.attendance.checkOut(userId, workspaceId, {
            notes: dto.notes,
            latitude: lat,
            longitude: lng,
            accuracyMeters: acc,
            isMocked: Boolean(dto.isMocked),
            clientRecordedAt: recordedAt.toISOString(),
            method: 'GPS',
            qrToken: (dto as any).qrToken,
            selfieAssetId: (dto as any).selfieAssetId,
            idempotencyKey: (dto as any).idempotencyKey,
            clientEventId: (dto as any).clientEventId,
            deviceId: (dto as any).deviceId,
          });
    const recordId = record?.id ?? record?.record?.id;
    const employeeId = record?.employeeId ?? record?.record?.employeeId;
    const recordDate = record?.date ?? record?.record?.date;
    if (!recordId) return { attendance: record, stamp: null };

    const stamp = await this.prisma.locationAttendanceStamp.upsert({
      where: { attendanceRecordId_phase: { attendanceRecordId: recordId, phase } },
      create: {
        workspaceId,
        userId,
        attendanceRecordId: recordId,
        phase,
        latitude: storeRawCoords ? lat : null,
        longitude: storeRawCoords ? lng : null,
        accuracyMeters: storeRawCoords ? acc : null,
        coordinatesPurgedAt: storeRawCoords ? null : new Date(),
        recordedAt,
        placeId: effectivePlaceId,
        placeName: effectivePlaceName,
        insidePlace: effectiveInside,
        distanceMeters: effectiveDistance,
        flags: storeRawCoords ? flags : ([flags, 'COORDINATES_REDACTED'].filter(Boolean).join(',') || null),
      },
      update: {
        latitude: storeRawCoords ? lat : null,
        longitude: storeRawCoords ? lng : null,
        accuracyMeters: storeRawCoords ? acc : null,
        coordinatesPurgedAt: storeRawCoords ? null : new Date(),
        recordedAt,
        placeId: effectivePlaceId,
        placeName: effectivePlaceName,
        insidePlace: effectiveInside,
        distanceMeters: effectiveDistance,
        flags: storeRawCoords ? flags : ([flags, 'COORDINATES_REDACTED'].filter(Boolean).join(',') || null),
      },
    });

    // Isolate stamp attachment: CHECK_IN stamps the active open session; CHECK_OUT stamps only an unstamped session so CHECK_IN evidence is never overwritten.
    const computedGeofenceStatus = effectiveInside === true ? 'INSIDE' : effectiveInside === false ? 'OUTSIDE' : 'UNVERIFIED';
    if (phase === 'CHECK_IN') {
      await this.prisma.attendanceSession
        .updateMany({
          where: { workspaceId, attendanceRecordId: recordId, endedAt: null },
          data: {
            locationStampId: stamp.id,
            geofenceStatus: computedGeofenceStatus,
            distanceMeters: stamp.distanceMeters,
            locationFlags: flags,
          },
        })
        .catch(() => null);
    } else {
      await this.prisma.attendanceSession
        .updateMany({
          where: { workspaceId, attendanceRecordId: recordId, locationStampId: null },
          data: {
            locationStampId: stamp.id,
            geofenceStatus: computedGeofenceStatus,
            distanceMeters: stamp.distanceMeters,
            locationFlags: flags,
          },
        })
        .catch(() => null);
    }

    let recalculatedRecord = record;
    if (this.attendanceReconciliation && employeeId && recordDate) {
      const dk = new Date(recordDate).toISOString().slice(0, 10);
      const res = await this.attendanceReconciliation.recalculateEmployeeDay(workspaceId, employeeId, dk, {
        actorId: userId,
      });
      if (res?.record) recalculatedRecord = res.record;
    }

    return { attendance: recalculatedRecord, stamp };
  }

  // ------------------------------------------------------------- task visits

  /**
   * Tracked presence at a task's site: for each assignee whose history the caller may see, the stretches
   * of recorded readings inside the site radius (arrival = first reading inside, departure = last).
   */
  async taskSiteVisits(actorId: string, taskId: string, q: { from?: string; to?: string }) {
    if (!this.taskLocation) throw new BadRequestException({ code: 'TASKS_UNAVAILABLE', message: 'Task locations are not available.' });
    const state: any = await this.taskLocation.getState(actorId, taskId); // enforces task read access
    const task = await this.prisma.task.findUnique({ where: { id: taskId }, select: { workspaceId: true, assignments: { select: { userId: true } } } });
    if (!task) throw new NotFoundException({ code: 'TASK_NOT_FOUND', message: 'Task not found.' });
    const workspaceId = task.workspaceId;
    await this.access.assertActive(workspaceId);
    const site = state?.policy?.site;
    if (!site) return { site: null, visits: [], note: 'This task has no location site.' };
    const range = parseRange(q.from, q.to, LI_BOUNDS.historyMaxRangeDays, 24 * 7);
    const visible = await this.access
      .visibleUserIds(actorId, workspaceId, PermissionKey.LOCATION_INTEL_HISTORY_VIEW)
      .catch(() => [actorId]);
    const assignees = task.assignments.map((a) => a.userId).filter((id) => id === actorId || visible === null || visible.includes(id));
    const config = await this.access.workspaceConfig(workspaceId);
    const info = await this.insights.peopleInfo(workspaceId, assignees);
    const perPerson = await mapLimit(assignees, 4, async (userId) => {
      const pts = await this.prisma.locationPoint.findMany({
        where: { workspaceId, userId, recordedAt: { gte: range.from, lte: range.to }, accuracyMeters: { lte: config.maxAccuracyMeters } },
        orderBy: { recordedAt: 'asc' },
        take: LI_BOUNDS.pointsPerHistoryRequest,
        select: { recordedAt: true, latitude: true, longitude: true, accuracyMeters: true, flags: true },
      });
      const visits: Array<{ arrivedAt: string; leftAt: string; durationSeconds: number; readings: number }> = [];
      let cur: { start: Date; end: Date; n: number } | null = null;
      for (const p of pts) {
        if (/IMPOSSIBLE_SPEED/.test(p.flags || '')) continue;
        const c = containment({ shape: 'CIRCLE', latitude: site.latitude, longitude: site.longitude, radiusMeters: site.radiusMeters }, p.latitude, p.longitude, p.accuracyMeters);
        const gapTooLong = cur && p.recordedAt.getTime() - cur.end.getTime() > config.staleAfterSeconds * 1000;
        if (c === 'INSIDE' && cur && !gapTooLong) {
          cur.end = p.recordedAt;
          cur.n++;
        } else if (c === 'INSIDE') {
          if (cur) visits.push(close(cur));
          cur = { start: p.recordedAt, end: p.recordedAt, n: 1 };
        } else if (c === 'OUTSIDE' && cur) {
          visits.push(close(cur));
          cur = null;
        }
      }
      if (cur) visits.push(close(cur));
      return { userId, name: info.get(userId)?.name ?? 'Member', visits };
    });
    return {
      site: { name: site.name, latitude: site.latitude, longitude: site.longitude, radiusMeters: site.radiusMeters },
      range: { from: range.from.toISOString(), to: range.to.toISOString() },
      people: perPerson,
      hiddenAssignees: task.assignments.length - assignees.length,
    };
  }
}

function close(c: { start: Date; end: Date; n: number }) {
  return {
    arrivedAt: c.start.toISOString(),
    leftAt: c.end.toISOString(),
    durationSeconds: Math.round((c.end.getTime() - c.start.getTime()) / 1000),
    readings: c.n,
  };
}
