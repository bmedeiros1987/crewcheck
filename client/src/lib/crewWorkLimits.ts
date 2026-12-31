import type { CanonicalRosterEvent } from './canonicalRoster';
import { measureCanonicalDuty } from './canonicalDutyMeasurement';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const BRT = 3 * 60 * MINUTE;

type Interval = { start: number; end: number };
export type PublishedDuty = { start: number; end: number; proven: boolean; sectors: number; label: string };
export type WorkPeriod = { startDate: string; endDate: string; minutes: number };

/** Whole minutes, so parts always add up and one minute above a limit is visible: 44h, 44h01. */
export function hoursAndMinutes(minutes: number): string {
  const whole = Math.round(minutes);
  return `${Math.floor(whole / 60)}h${whole % 60 ? pad(whole % 60) : ''}`;
}

const pad = (value: number) => String(value).padStart(2, '0');
export const civilMidnight = (year: number, month: number, day: number) => Date.UTC(year, month - 1, day) + BRT;
export function civilDate(instant: number): string {
  const date = new Date(instant - BRT);
  return `${pad(date.getUTCDate())}/${pad(date.getUTCMonth() + 1)}/${date.getUTCFullYear()}`;
}
export const civilClock = (instant: number) => new Date(instant - BRT).toISOString().slice(11, 16);
const overlap = (interval: Interval, start: number, end: number) => Math.max(0, Math.min(interval.end, end) - Math.max(interval.start, start));

function union(intervals: Interval[]): Interval[] {
  const merged: Interval[] = [];
  for (const interval of [...intervals].sort((a, b) => a.start - b.start)) {
    const previous = merged.at(-1);
    if (previous && interval.start <= previous.end) previous.end = Math.max(previous.end, interval.end);
    else merged.push({ ...interval });
  }
  return merged;
}

/**
 * Working time that the published roster proves, in the composition of Lei 13.475/2017, art. 41: duty,
 * reserve and training in full, one third of an uncalled standby. Anything without published start and
 * end is left out, so every sum is a floor: it can prove an excess, never the absence of one.
 */
export function provenWork(events: readonly CanonicalRosterEvent[]) {
  const full: Interval[] = [], standby: Interval[] = [], missing: number[] = [];
  const duties: PublishedDuty[] = [], standbys: PublishedDuty[] = [];
  const seen = new Set<string>();
  for (const event of events) {
    if (event.kind !== 'flight' && event.kind !== 'duty') continue;
    const key = `${event.kind}|${event.journeyId || event.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const code = `${event.publishedDay.type || ''} ${event.publishedDay.pairingCode || ''}`.toUpperCase();
    const isStandby = event.kind === 'duty' && /\bHSBE?\b|SOBREAVISO/.test(code);
    const measured = measureCanonicalDuty(events, event.id);
    const interval = { start: Date.parse(measured?.start || ''), end: Date.parse(measured?.end || '') };
    // No single duty lasts a day: a longer span is a reading that joined two of them.
    const proven = measured?.state === 'available' && interval.end > interval.start && interval.end - interval.start <= DAY;
    const flights = event.kind === 'flight' ? events.filter(item => item.kind === 'flight' && item.journeyId === event.journeyId) : [];
    (isStandby ? standbys : duties).push({ start: proven ? interval.start : Date.parse(event.startDateTime), end: proven ? interval.end : Date.parse(event.endDateTime), proven,
      sectors: flights.length, label: flights.map(item => item.flightNumber).join(', ') || event.publishedDay.pairingCode || event.publishedDay.type });
    if (!proven) { missing.push(Date.parse(event.startDateTime)); continue; }
    (isStandby ? standby : full).push(interval);
  }
  const work = union(full);
  // A standby that meets a duty may have been called out; its remaining credit is not proven.
  const uncalled: Interval[] = [];
  for (const interval of union(standby)) {
    if (work.some(duty => overlap(duty, interval.start, interval.end) > 0)) missing.push(interval.start);
    else uncalled.push(interval);
  }
  return {
    duties: duties.sort((a, b) => a.start - b.start),
    standbys,
    /** Published duties left out of the sum because their hours are not proven. */
    leftOutBetween: (start: number, end: number) => missing.filter(instant => instant >= start && instant < end).length,
    minutesBetween: (start: number, end: number) => (work.reduce((sum, item) => sum + overlap(item, start, end), 0)
      + uncalled.reduce((sum, item) => sum + overlap(item, start, end), 0) / 3) / MINUTE,
  };
}

/** Separate runs of seven civil days whose proven work is above the limit, worst first removed, in date order. */
export function weeksAboveLimit(work: ReturnType<typeof provenWork>, year: number, month: number, limitHours: number): WorkPeriod[] {
  const above: Array<Interval & { minutes: number }> = [];
  for (let start = civilMidnight(year, month, 1), monthEnd = civilMidnight(year, month + 1, 1); start < monthEnd; start += DAY) {
    const end = start + 7 * DAY, minutes = work.minutesBetween(start, end);
    if (minutes > limitHours * 60) above.push({ start, end, minutes });
  }
  const chosen: typeof above = [];
  for (const week of above.sort((a, b) => b.minutes - a.minutes || a.start - b.start)) {
    if (chosen.every(other => overlap(week, other.start, other.end) === 0)) chosen.push(week);
  }
  return chosen.sort((a, b) => a.start - b.start)
    .map(week => ({ startDate: civilDate(week.start), endDate: civilDate(week.end - DAY), minutes: week.minutes }));
}

export function monthWorkMinutes(work: ReturnType<typeof provenWork>, year: number, month: number): number {
  return work.minutesBetween(civilMidnight(year, month, 1), civilMidnight(year, month + 1, 1));
}

export type CivilDayStatus = { date: string; off: boolean };
const dayEpoch = (date: string) => { const [day, month, year] = date.split('/').map(Number); return Date.UTC(year, month - 1, day); };

/** 'none' only when every weekend of the month is published and none is fully off. */
export function monthWeekendOff(days: readonly CivilDayStatus[], year: number, month: number): 'found' | 'none' | 'unknown' {
  const off = new Map<number, boolean>();
  for (const day of days) { const epoch = dayEpoch(day.date); off.set(epoch, Boolean(off.get(epoch)) || day.off); }
  let unknown = false;
  // From the last day of the previous month: a weekend can straddle either end.
  for (let saturday = Date.UTC(year, month - 1, 0); saturday < Date.UTC(year, month, 1); saturday += DAY) {
    if (new Date(saturday).getUTCDay() !== 6) continue;
    const pair = [off.get(saturday), off.get(saturday + DAY)];
    if (pair[0] && pair[1]) return 'found';
    if (!pair.includes(false)) unknown = true;
  }
  return unknown ? 'unknown' : 'none';
}

/** Largest group of single days off inside any 30 consecutive days that ends in the active month. */
export function singleDaysOffAboveLimit(dates: readonly string[], opposedPeriodMonths: ReadonlySet<string>, year: number, month: number,
  limit: { per30Days: number; opposedPeriodMonth: number }): { dates: string[]; limit: number } | null {
  const sorted = [...new Set(dates)].sort((a, b) => dayEpoch(a) - dayEpoch(b));
  let worst: { dates: string[]; limit: number } | null = null;
  for (const last of sorted) {
    if (!last.endsWith(`/${pad(month)}/${year}`)) continue;
    const group = sorted.filter(date => dayEpoch(date) <= dayEpoch(last) && dayEpoch(last) - dayEpoch(date) < 30 * DAY);
    const allowed = group.some(date => opposedPeriodMonths.has(date.slice(3))) ? limit.opposedPeriodMonth : limit.per30Days;
    if (group.length > allowed && (!worst || group.length > worst.dates.length)) worst = { dates: group, limit: allowed };
  }
  return worst;
}
