import type { CrewRoster, RosterDay } from './pdfParser';
import { rosterDayKey, isReconciledRosterWindow, emptyDisplayDay, rosterDayActivity } from './rosterImportOrder';
import { rosterDisplayIso } from './rosterDisplayDate';

type StayWindowEvent = { day: RosterDay };
type StayIdentity = { id: string; kind?: string; origin?: string; destination?: string; canonical?: { startDateTime?: string; endDateTime?: string } };
type DisplayDay = RosterDay & { continuityInferred?: boolean };

function ordinal(year: number, month: number): number | null {
  return Number.isInteger(year) && year >= 1000 && year <= 9999
    && Number.isInteger(month) && month >= 1 && month <= 12 ? year * 12 + month - 1 : null;
}

/** Read only the active and next competence from the already reconciled,
 * account-fenced display window. Retain explicit active spillover dates. */
export function stayRosterWindow<T extends StayWindowEvent>(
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
  if (!reconciled) return { events: activeEvents, knownDates };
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
  for (const [key, rows] of activeProof) {
    if (JSON.stringify(rows.slice().sort()) === JSON.stringify(displayProof.get(key)?.slice().sort())) knownDates.add(key);
  }
  return { events: [...displayEvents.filter(event => eligible(rosterDayKey(event.day))),
    ...activeEvents.filter(event => !rosterDayKey(event.day))], knownDates };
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
  const signature = (value: StayIdentity) => JSON.stringify([value.kind, value.origin, value.destination, value.canonical?.startDateTime, value.canonical?.endDateTime]);
  return candidates.length === 1 && signature(candidates[0]) === signature(event);
}
