import { BadRequestException, Injectable } from '@nestjs/common';
import { getZonedParts, isValidTimeZone, zonedWallClockToUtc } from '../../../common/utils/timezone-date.util';
import { TaskConfigurationService } from './task-configuration.service';

/** Where the time of a deadline came from. */
export type DueTimeSource = 'EXPLICIT' | 'TEMPLATE' | 'PERSONAL' | 'PROJECT' | 'DEPARTMENT' | 'WORKSPACE' | 'SYSTEM';

export const SYSTEM_DUE_TIME = '19:00';
export const DUE_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export interface DueTimeContext {
  projectId?: string | null;
  departmentId?: string | null;
  templateId?: string | null;
}

export interface DefaultDueTime {
  time: string;
  source: DueTimeSource;
  timezone: string;
}

export interface DeadlineInput extends DueTimeContext {
  workspaceId: string;
  /** The person creating the task. Null for tasks made by the system: they follow the workspace. */
  creatorId: string | null;
  dueDate: string | Date | null | undefined;
  /** A task may carry its own timezone; otherwise the workspace decides. */
  timezone?: string | null;
  hasExplicitTime?: boolean;
  isAllDay?: boolean;
}

export interface ResolvedDeadline {
  dueDate: Date | null;
  dueTimezone: string | null;
  /** True when the time was filled in by a setting. */
  defaultApplied: boolean;
  source: DueTimeSource | null;
  /** Wall-clock time of the deadline in its timezone. */
  time: string | null;
}

const NONE: ResolvedDeadline = { dueDate: null, dueTimezone: null, defaultApplied: false, source: null, time: null };
const pad = (n: number) => String(n).padStart(2, '0');

/**
 * The one place that turns a due date into a deadline. Order: the time that was picked, a template's time,
 * the creator's own default, the workspace default, 19:00. A task keeps the result; later changes of a default
 * never reach it.
 */
@Injectable()
export class TaskDeadlineService {
  constructor(private readonly config?: TaskConfigurationService) {}

  async defaultTime(workspaceId: string, creatorId: string | null, ctx: DueTimeContext = {}): Promise<DefaultDueTime> {
    if (!this.config) return { time: SYSTEM_DUE_TIME, source: 'SYSTEM', timezone: 'UTC' };
    const r = await this.config.resolveEffectiveConfiguration({ workspaceId, userId: creatorId, ...ctx });
    const origin = r.sources.defaultDueTime;
    const source: DueTimeSource =
      origin === 'PERSONAL' || origin === 'TEMPLATE' || origin === 'PROJECT' || origin === 'DEPARTMENT'
        ? origin
        : origin === 'PLATFORM_DEFAULT'
          ? 'SYSTEM'
          : 'WORKSPACE';
    const time = r.effective.defaultDueTime;
    return {
      time: DUE_TIME_PATTERN.test(time || '') ? time : SYSTEM_DUE_TIME,
      source: DUE_TIME_PATTERN.test(time || '') ? source : 'SYSTEM',
      timezone: isValidTimeZone(r.workspaceTimezone) ? r.workspaceTimezone : 'UTC',
    };
  }

  async resolve(input: DeadlineInput): Promise<ResolvedDeadline> {
    const raw = input.dueDate instanceof Date ? input.dueDate.toISOString() : (input.dueDate || '').trim();
    if (!raw) return NONE;
    if (input.timezone && !isValidTimeZone(input.timezone))
      throw new BadRequestException({ code: 'INVALID_TIMEZONE', message: 'The time zone is not valid.' });

    const fallback = await this.defaultTime(input.workspaceId, input.creatorId, input);
    const tz = input.timezone || fallback.timezone;
    const dateOnly = /^\d{4}-\d{2}-\d{2}$/.test(raw);
    const local = raw.match(/^(\d{4}-\d{2}-\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$/);
    // What date inputs send for "no time"
    const midnight = /^\d{4}-\d{2}-\d{2}T00:00:00(\.000)?Z$/.test(raw);
    const instant = !dateOnly && !local ? new Date(raw) : null;
    if ((instant && Number.isNaN(instant.getTime())) || (!instant && !this.realDay(raw.slice(0, 10))))
      throw new BadRequestException({ code: 'INVALID_DUE_DATE', message: 'The due date is not valid.' });
    if (local && (+local[2] > 23 || +local[3] > 59 || +(local[4] || 0) > 59))
      throw new BadRequestException({ code: 'INVALID_DUE_TIME', message: 'The due time is not valid.' });

    const day = dateOnly || local || midnight ? raw.slice(0, 10) : this.dayOf(instant!, tz);
    if (input.isAllDay) {
      return { dueDate: this.at(day, '23:59', tz), dueTimezone: tz, defaultApplied: false, source: 'EXPLICIT', time: '23:59' };
    }
    const useDefault = input.hasExplicitTime === false || (input.hasExplicitTime === undefined && (dateOnly || midnight));
    if (useDefault || dateOnly) {
      return {
        dueDate: this.at(day, fallback.time, tz),
        dueTimezone: tz,
        defaultApplied: true,
        source: fallback.source,
        time: fallback.time,
      };
    }
    const dueDate = local
      ? zonedWallClockToUtc(...this.parts(local[1]), +local[2], +local[3], +(local[4] || 0), tz)
      : instant!;
    return { dueDate, dueTimezone: tz, defaultApplied: false, source: 'EXPLICIT', time: this.clock(dueDate, tz) };
  }

  /** A wall-clock time on a local day as an exact moment; daylight saving changes are handled by the zone. */
  at(day: string, time: string, timezone: string): Date {
    const [h, m] = time.split(':').map(Number);
    return zonedWallClockToUtc(...this.parts(day), h, m, 0, timezone);
  }

  dayOf(at: Date, timezone: string): string {
    const p = getZonedParts(at, timezone);
    return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
  }

  clock(at: Date, timezone: string): string {
    const p = getZonedParts(at, timezone);
    return `${pad(p.hour)}:${pad(p.minute)}`;
  }

  private parts(day: string): [number, number, number] {
    const [y, m, d] = day.split('-').map(Number);
    return [y, m, d];
  }

  private realDay(day: string): boolean {
    const [y, m, d] = this.parts(day);
    const at = new Date(Date.UTC(y, m - 1, d));
    return y >= 1970 && y <= 2200 && at.getUTCMonth() === m - 1 && at.getUTCDate() === d;
  }
}
