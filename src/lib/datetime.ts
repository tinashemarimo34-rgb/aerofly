import { DateTime } from 'luxon';

export interface FormattedAirportTime {
  time: string;
  date: string;
  shortDate: string;
  weekday: string;
  tzName: string;
  offsetLabel: string;
  isoLocalDate: string;
  hour24: number;
}

export function formatAirportLocalTime(utcIso: string | null | undefined, timezone: string): FormattedAirportTime {
  const dt = utcIso
    ? DateTime.fromISO(utcIso, { zone: 'utc' }).setZone(timezone || 'UTC')
    : DateTime.utc().setZone(timezone || 'UTC');

  const safe = dt.isValid ? dt : DateTime.utc();
  return {
    time: safe.toFormat('HH:mm'),
    date: safe.toFormat('dd LLL yyyy'),
    shortDate: safe.toFormat('dd LLL'),
    weekday: safe.toFormat('ccc'),
    tzName: safe.offsetNameShort || safe.toFormat('ZZZ'),
    offsetLabel: `UTC${safe.toFormat('ZZ')}`,
    isoLocalDate: safe.toISODate() || '',
    hour24: safe.hour,
  };
}

/**
 * Calculates calendar day difference between departure in origin local time
 * and arrival in destination local time — handles midnight crossings, DST,
 * and International Date Line transitions accurately.
 */
export function getArrivalDayOffset(
  depUtcIso: string,
  depTz: string,
  arrUtcIso: string,
  arrTz: string
): number {
  const depLocal = DateTime.fromISO(depUtcIso, { zone: 'utc' }).setZone(depTz || 'UTC');
  const arrLocal = DateTime.fromISO(arrUtcIso, { zone: 'utc' }).setZone(arrTz || 'UTC');
  if (!depLocal.isValid || !arrLocal.isValid) return 0;
  const depDate = DateTime.utc(depLocal.year, depLocal.month, depLocal.day);
  const arrDate = DateTime.utc(arrLocal.year, arrLocal.month, arrLocal.day);
  const diffDays = Math.round(arrDate.diff(depDate, 'days').days);
  return Object.is(diffDays, -0) ? 0 : diffDays;
}

export function formatDayOffsetLabel(offset: number): string | null {
  if (offset === 0) return null;
  if (offset > 0) return `+${offset} day${offset > 1 ? 's' : ''}`;
  return `${offset} day${offset < -1 ? 's' : ''}`;
}

export function formatDurationMinutes(mins: number): string {
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return `${h}h ${String(m).padStart(2, '0')}m`;
}

export function getLiveClockSnapshot(zoneOverride?: string | null) {
  const targetZone = zoneOverride && zoneOverride !== 'local' ? zoneOverride : undefined;
  const dt = targetZone ? DateTime.now().setZone(targetZone) : DateTime.now();
  const safe = dt.isValid ? dt : DateTime.now();

  return {
    weekday: safe.toFormat('EEEE'),
    date: safe.toFormat('dd LLL yyyy'),
    time: safe.toFormat('HH:mm:ss'),
    zoneId: safe.zoneName || Intl.DateTimeFormat().resolvedOptions().timeZone,
    offsetShort: safe.offsetNameShort || '',
    utcOffset: `UTC${safe.toFormat('ZZ')}`,
  };
}
