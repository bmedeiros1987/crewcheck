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
 * in the same reference as the duties. A missing clock is counted as unread, never filled in.
 */
export function reviewDayOffStarts(days: readonly RosterDay[], { duties, standbys }: { duties: readonly PublishedDuty[]; standbys: readonly PublishedDuty[] }, year: number, month: number): DayOffStartReview {
  const result: DayOffStartReview = { checked: 0, unread: 0, early: [] };
  // A day off printed inside the last duty day ("... DO 19:53 19:52") starts the run that follows it.
  const embedded = new Map(collectMissingEmbeddedFormalDoIntervals(days).map(item => [item.date, item.startTime]));
  const resting = new Map<string, RosterDay[]>();
  for (const day of days) if (REST.test(code(day)) && !day.legs?.length) resting.set(day.date, [...(resting.get(day.date) || []), day]);
  const isRest = (instant: number) => [...resting.keys(), ...embedded.keys()].some(date => midnight(date) === instant);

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
    // A run goes on from the day before, unless a duty of this same day came in between.
    if (isRest(first - DAY) && !duties.some(item => item.start >= first && item.start < (start ?? first + DAY))) continue;
    if (start === null) { result.unread++; continue; }
    const before = [...duties, ...standbys].filter(item => item.start < start);
    if (!before.length) continue;
    const last = before.reduce((latest, item) => item.end > latest.end ? item : latest);
    if (!last.proven) { result.unread++; continue; }
    // An uncalled standby asks for 12 h whatever its length (ACT 3.3.11, § 4).
    const standby = standbys.includes(last), restMinutes = minimumRestMinutes(standby ? 0 : (last.end - last.start) / MINUTE).statutory;
    const insideMinutes = Math.max(0, (last.end - start) / MINUTE);
    const earlyMinutes = (last.end - start) / MINUTE + restMinutes;
    // "00:00" also marks a whole calendar day, so on its own it does not prove when the rest was cut.
    if (clock === '00:00' && !insideMinutes && earlyMinutes > 0) { result.unread++; continue; }
    result.checked++;
    if (earlyMinutes > 0) result.early.push({ date, start, last, standby, restMinutes, insideMinutes, earlyMinutes });
  }
  result.early.sort((a, b) => a.start - b.start);
  return result;
}
