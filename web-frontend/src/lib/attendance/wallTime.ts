/**
 * Attendance times are typed as wall-clock time in the workspace's attendance timezone. Neither the browser's own
 * timezone nor a `Z` suffix says what the person meant, so every conversion goes through here.
 */

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME = /^([01]\d|2[0-3]):([0-5]\d)$/;

function parts(at: number, timeZone: string): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    year: 'numeric',
    month: 'numeric',
    day: 'numeric',
    hour: 'numeric',
    minute: 'numeric',
    second: 'numeric',
  }).formatToParts(new Date(at))) {
    if (p.type !== 'literal') out[p.type] = Number(p.value);
  }
  return out;
}

function offsetMs(at: number, timeZone: string): number {
  const p = parts(at, timeZone);
  return Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute, p.second) - Math.floor(at / 1000) * 1000;
}

export function nextDay(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/**
 * The moment a clock in `timeZone` shows `hhmm` on `dateKey`, as a UTC ISO string. Undefined when the input or the
 * timezone is not usable: nothing is guessed. `notBefore` is the check-in of the same shift, so a check-out that
 * would come first belongs to the next day.
 */
export function wallTimeToUtcIso(
  dateKey: string,
  hhmm: string | null | undefined,
  timeZone: string | null | undefined,
  notBefore?: string | null,
): string | undefined {
  const day = DAY.exec(dateKey);
  const time = TIME.exec((hhmm || '').trim());
  if (!day || !time || !timeZone) return undefined;
  const toUtc = (key: string) => {
    const [y, m, d] = key.split('-').map(Number);
    const wall = Date.UTC(y, m - 1, d, Number(time[1]), Number(time[2]));
    // The offset depends on the moment itself, so it is read twice to be right on daylight-saving days
    return wall - offsetMs(wall - offsetMs(wall, timeZone), timeZone);
  };
  try {
    let at = toUtc(dateKey);
    const floor = notBefore ? Date.parse(notBefore) : Number.NaN;
    if (!Number.isNaN(floor) && at <= floor) at = toUtc(nextDay(dateKey));
    return new Date(at).toISOString();
  } catch {
    return undefined;
  }
}

/** `HH:mm` of a stored moment in the workspace timezone. */
export function wallTimeOf(iso: string | null | undefined, timeZone: string | null | undefined): string {
  const at = iso ? Date.parse(iso) : Number.NaN;
  if (Number.isNaN(at) || !timeZone) return '';
  try {
    const p = parts(at, timeZone);
    return `${String(p.hour % 24).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}`;
  } catch {
    return '';
  }
}
