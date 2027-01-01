import type { CrewRoster, RosterDay } from './pdfParser';
import { rosterDayKey, isReconciledRosterWindow, emptyDisplayDay, rosterDayActivity } from './rosterImportOrder';
import { rosterDisplayIso, rosterStrictInstant } from './rosterDisplayDate';
import { classifyScheduleActivity, type ScheduleActivityLike } from './scheduleActivityClassification';

type StayWindowEvent = { day: RosterDay };
type StayIdentity = { id: string; kind?: string; origin?: string; destination?: string; hotel?: string; title?: string; presentation?: string; canonical?: { kind?: string; awayFromBase?: boolean; restMinutes?: number; startDateTime?: string; endDateTime?: string } };
const stayIdentitySignature = (value: StayIdentity) => JSON.stringify([value.id, value.kind, value.origin, value.destination, value.canonical?.startDateTime, value.canonical?.endDateTime]);
type DisplayDay = RosterDay & { continuityInferred?: boolean };

/** A hotel-planning projection only. Keep canonical kind, immutable source id,
 * clocks and raw day untouched. Never feed this copy into the alarm inventory. */
export function projectHotelPlanning<T extends StayWindowEvent & StayIdentity>(events: T[]): T[] {
  const counts = new Map<string, number>();
  for (const event of events) counts.set(event.id, (counts.get(event.id) || 0) + 1);
  const interval = (event: T) => {
    const start = rosterStrictInstant(event.canonical?.startDateTime)?.getTime();
    const end = rosterStrictInstant(event.canonical?.endDateTime)?.getTime();
    return start != null && end != null && end > start ? {start,end} : null;
  };
  const candidateBounds = (event: T) => {
    if (event.kind !== 'journey-rest' || event.canonical?.kind !== 'journey-rest'
      || event.canonical.awayFromBase !== true || !event.origin || !/^[A-Z]{3}$/.test(event.origin)
      || event.destination !== event.origin
      || event.id !== `journey-rest|${event.canonical.startDateTime}|${event.origin}`) return null;
    const bounds = interval(event);
    // Canonical journey-rest publishes its civil day from the UTC start.
    // Do not attach a planning record to an inconsistent date or occurrence.
    return bounds && rosterDayKey(event.day) === new Date(bounds.start).toISOString().slice(0, 10) ? bounds : null;
  };
  let changed = false;
  const projected = events.map(event => {
    if (counts.get(event.id) !== 1) return event;
    const bounds = candidateBounds(event);
    if (!bounds) return event;
    // A conflicting explicit stay or another plausible derived interval is
    // ambiguous, even when their IDs differ or restMinutes is unproved.
    if (events.some(other => {
      if (other === event) return false;
      const sameStation = (other.destination || other.origin) === event.origin;
      if (other.kind === 'stay') {
        const existing = interval(other);
        return existing ? existing.start < bounds.end && existing.end > bounds.start
          : sameStation && rosterDayKey(other.day) === rosterDayKey(event.day);
      }
      if (other.kind !== 'journey-rest' || other.canonical?.kind !== 'journey-rest'
        || other.canonical.awayFromBase !== true) return false;
      const existing = interval(other);
      return existing ? existing.start < bounds.end && existing.end > bounds.start
        : sameStation && rosterDayKey(other.day) === rosterDayKey(event.day);
    })) return event;
    changed = true;
    return { ...event, kind: 'stay', title: `Pernoite provável · ${event.origin}`, hotel: '', presentation: '' } as T;
  });
  return changed ? projected : events;
}

/** Base rest is not a hotel. Explicitly published stays (including a real
 * hotel at base) retain their own classification; legacy hotel rows still
 * require the original active-identity check. */
export function hotelPlanningEligible(event: StayIdentity & ScheduleActivityLike, activeEvents: readonly StayIdentity[]): boolean {
  const category = classifyScheduleActivity(event);
  if (category === 'FOLGA' || category === 'REPOUSO') return false;
  if (event.kind === 'stay') return event.canonical?.kind === 'journey-rest'
    ? event.canonical.awayFromBase === true : category === 'PERNOITE';
  return Boolean(event.hotel && stayIdentityMatches(event, activeEvents));
}


function ordinal(year: number, month: number): number | null {
  return Number.isInteger(year) && year >= 1000 && year <= 9999
    && Number.isInteger(month) && month >= 1 && month <= 12 ? year * 12 + month - 1 : null;
}

/** Read only the active and next competence from the already reconciled,
 * account-fenced display window. Retain explicit active spillover dates. */
export function stayRosterWindow<T extends StayWindowEvent & StayIdentity>(
  primary: CrewRoster, display: CrewRoster, activeEvents: T[], displayEvents: T[],
): { events: T[]; knownDates: ReadonlySet<string> } {
  const period = ordinal(primary.year, primary.month);
  const activeDates = new Set(primary.days.map(rosterDayKey).filter((key): key is string => !!key));
  const eligible = (key: string | null): key is string => {
    if (!key) return false;
    const [year, month] = key.split('-').map(Number);
    const current = ordinal(year, month);
    return activeDates.has(key) || (period !== null && (current === period || current === period + 1));
  };
  // An unproven/failed window must not supply history or claim absence.
  const reconciled = period !== null && isReconciledRosterWindow(display);
  // Display reconciliation can be partial (failed history body or local fallback).
  // Only the active publication can supply alarm authority, never the historical
  // winner. Wait until its nominal date also agrees with the display window.
  const knownDates = new Set<string>();
  if (!reconciled) return { events: projectHotelPlanning(activeEvents), knownDates };
  const proof = (days: DisplayDay[]) => {
    const grouped = new Map<string, string[]>();
    for (const day of days) {
      const key = rosterDayKey(day);
      if (!key || day.continuityPlaceholder || day.continuityInferred || emptyDisplayDay(day)) continue;
      const [year, month] = key.split('-').map(Number);
      if (ordinal(year, month) !== period) continue;
      grouped.set(key, [...(grouped.get(key) || []), rosterDayActivity(day)]);
    }
    return grouped;
  };
  const activeProof = proof(primary.days), displayProof = proof(display.days);
  // The publication activity signature intentionally omits some display fields,
  // including airport/hotel. A date can therefore agree as a raw activity yet
  // produce a different canonical stay. Compare the real stay inventories too.
  const inventory = (events: T[]) => {
    const grouped = new Map<string, T[]>();
    for (const event of events) {
      const key = rosterDayKey(event.day);
      if (key && event.kind === 'stay') grouped.set(key, [...(grouped.get(key) || []), event]);
    }
    return grouped;
  };
  const activeStays = inventory(activeEvents), displayStays = inventory(displayEvents);
  const uniqueSignature = (events: T[]) => {
    if (new Set(events.map(event => event.id)).size !== events.length) return null;
    return JSON.stringify(events.map(event => JSON.stringify([stayIdentitySignature(event), event.hotel || ''])).sort());
  };
  for (const [key, rows] of activeProof) {
    if (JSON.stringify(rows.slice().sort()) !== JSON.stringify(displayProof.get(key)?.slice().sort())) continue;
    const a = uniqueSignature(activeStays.get(key) || []), b = uniqueSignature(displayStays.get(key) || []);
    if (a !== null && a === b) knownDates.add(key);
  }
  return { events: projectHotelPlanning([...displayEvents.filter(event => eligible(rosterDayKey(event.day))),
    ...activeEvents.filter(event => !rosterDayKey(event.day))]), knownDates };
}

/** Canonical roster stay ids start with the published civil date, not APZ.
 * A missing stay in a still-loading or out-of-scope date isn't a cancellation. */
export function stayDateCovered(id: string, knownDates?: ReadonlySet<string>): boolean {
  if (!knownDates) return true; // preserve standalone editor contract
  const key = rosterDisplayIso({ day: { date: id.split('|')[0] } });
  return key !== null && knownDates.has(key);
}

/** Exact unique occurrence, never a same-day/airport or different-event fallback. */
export function stayIdentityMatches(event: StayIdentity, inventory: readonly StayIdentity[]): boolean {
  const candidates = inventory.filter(candidate => candidate.id === event.id);
  return candidates.length === 1 && stayIdentitySignature(candidates[0]) === stayIdentitySignature(event);
}
