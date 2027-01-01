import { minimumRestMinutes } from '../../../shared/minimumRest.mjs';
import { civilMidnight, type PublishedDuty } from './crewWorkLimits';
import { collectMissingEmbeddedFormalDoIntervals } from './embeddedFormalDaysOff';
import type { RosterDay } from './pdfParser';

const MINUTE = 60_000, DAY = 24 * 60 * MINUTE;
const DAY_OFF = /^(DO|DOF|DOP|DOPR|DR)$/;
const REST = /^(DO|DOF|DOP|DOPR|DR|OFF)$/;

export type EarlyDayOff = {
  /** First day of the run of days off. */
  date: string;
  start: number;
  /** What came right before it: a duty or a standby. */
  last: PublishedDuty;
  standby: boolean;
  /** Rest owed after it, in minutes. */
  restMinutes: number;
  /** Service time after the day off had started; zero when only the rest is short. */
  insideMinutes: number;
  /** How long before the end of the rest the day off starts. */
  earlyMinutes: number;
};
export type DayOffStartReview = { checked: number; unread: number; early: EarlyDayOff[] };

const code = (day: RosterDay) => String(day.pairingCode || day.type || '').trim().toUpperCase();
function midnight(date: string): number {
  const [day, month, year] = String(date).split('/').map(Number);
  return civilMidnight(year, month, day);
}
const at = (date: string, clock: string) => midnight(date) + (Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5))) * MINUTE;

/**
 * Compares the printed start of each run of days off with the end of the duty or standby before it: the ACT says a day
 * off always starts after the regular rest (3.4.4, § 1). Both clocks come from the same roster and are read
 * in the same reference as the duties. A missing clock or an unpublished day before is counted as unread, never filled in.
 */
export function reviewDayOffStarts(days: readonly RosterDay[], { duties, standbys }: { duties: readonly PublishedDuty[]; standbys: readonly PublishedDuty[] }, year: number, month: number): DayOffStartReview {
  const result: DayOffStartReview = { checked: 0, unread: 0, early: [] };
  // A day off printed inside the last duty day ("... DO 19:53 19:52") starts the run that follows it.
  const embedded = new Map(collectMissingEmbeddedFormalDoIntervals(days).map(item => [item.date, item.startTime]));
  const resting = new Map<string, RosterDay[]>();
  for (const day of days) if (REST.test(code(day)) && !day.legs?.length) resting.set(day.date, [...(resting.get(day.date) || []), day]);
  const published = new Set(days.filter(day => code(day) !== '' && code(day) !== 'OTHER' || day.legs?.length || day.dutyReport).map(day => midnight(day.date)));
  const isRest = (instant: number) => [...resting.keys(), ...embedded.keys()].some(date => midnight(date) === instant);

  const services = [...duties, ...standbys];
  for (const date of new Set([...resting.keys(), ...embedded.keys()])) {
    const first = midnight(date);
    if (first < civilMidnight(year, month, 1) || first >= civilMidnight(year, month + 1, 1)) continue;
    const group = resting.get(date) || [];
    // OFF only extends the rest; the day off that follows it already has those hours before it.
    if (!embedded.has(date) && !group.some(day => DAY_OFF.test(code(day)))) continue;
    const clocks = new Set(embedded.has(date) ? [embedded.get(date)!]
      : group.map(day => day.freeDayStartEvidence?.clockSource === 'published' ? day.freeDayStartEvidence.clock : null));
    const clock = clocks.size === 1 ? [...clocks][0] : null;
    const start = clock ? at(date, clock) : null;
    // A run goes on from the day before, unless a duty or a standby of this same day came in between.
    if (isRest(first - DAY) && !services.some(item => item.start >= first && item.start < (start ?? first + DAY))) continue;
    if (start === null) { result.unread++; continue; }
    const before = services.filter(item => item.start < start);
    const last = before.length ? before.reduce((latest, item) => item.end > latest.end ? item : latest) : null;
    // A service lasts up to a day and asks for up to 24 h of rest, so an unpublished day in the two before may hide one.
    const covered = [first - DAY, first - 2 * DAY].every(day => published.has(day) || (last !== null && last.start >= day + DAY));
    if (!last || !last.proven) { if (!covered || last) result.unread++; continue; }
    // An uncalled standby asks for 12 h whatever its length (ACT 3.3.11, § 4).
    const standby = standbys.includes(last), restMinutes = minimumRestMinutes(standby ? 0 : (last.end - last.start) / MINUTE).statutory;
    const insideMinutes = Math.max(0, (last.end - start) / MINUTE);
    const earlyMinutes = (last.end - start) / MINUTE + restMinutes;
    // "00:00" also marks a whole calendar day, so on its own it does not prove when the rest was cut.
    // An unpublished day may hide a later service, which only an answer of "regular" depends on.
    if (earlyMinutes > 0 ? clock === '00:00' && !insideMinutes : !covered) { result.unread++; continue; }
    result.checked++;
    if (earlyMinutes > 0) result.early.push({ date, start, last, standby, restMinutes, insideMinutes, earlyMinutes });
  }
  result.early.sort((a, b) => a.start - b.start);
  return result;
}
