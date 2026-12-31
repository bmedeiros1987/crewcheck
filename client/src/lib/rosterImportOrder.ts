import type { CrewRoster, RosterDay } from './pdfParser';
import { rosterDisplayIso } from './rosterDisplayDate';

type DisplayDay = RosterDay & { continuityInferred?: boolean };
// Only the account/crew-fenced display merge can attest that many independent
// publications were read. JSON imports cannot carry this marker.
const reconciledWindow = Symbol('reconciled roster display window');
export function markReconciledRosterWindow(roster: CrewRoster): CrewRoster {
  return { ...roster, [reconciledWindow]: true } as CrewRoster;
}
export function isReconciledRosterWindow(roster: CrewRoster): boolean {
  return (roster as CrewRoster & { [reconciledWindow]?: boolean })[reconciledWindow] === true;
}

export type RosterPublication = {
  roster: CrewRoster;
  /** Epoch of the import, or null when the device/server gave no trustworthy one. */
  importedAt: number | null;
  /** The publication as stored, when `roster` may also carry days merged in from a
   * neighbouring month. Merged-in days never count as published by this roster. */
  stored?: CrewRoster | null;
};

const value = (input: unknown) => String(input ?? '').trim().toUpperCase();

/** Operational evidence only: raw PDF text and finance metadata never make two days differ. */
export function rosterDayActivity(day: RosterDay): string {
  return JSON.stringify([value(day.type), value(day.pairingCode), value(day.dutyReport), value(day.dutyDebrief),
    (day.legs || []).map((leg) => [value(leg.flightNumber), value(leg.origin), value(leg.destination),
      value(leg.departureTime), value(leg.arrivalTime), value(leg.workType)]),
    day.legs?.length ? null : day.publishedRestWindow ? [value(day.publishedRestWindow.start), value(day.publishedRestWindow.end)] : null,
    emptyDisplayDay(day)]);
}

export const rosterDayKey = (day: RosterDay): string | null => rosterDisplayIso({ day });

const dayIdentity = (day: RosterDay) => `${rosterDayKey(day) || value(day.date)}|${rosterDayActivity(day)}`;

/** True when every stored day is still present, i.e. `roster` is that publication plus merged days. */
export function rosterContainsPublication(roster: CrewRoster, stored: CrewRoster): boolean {
  const present = new Set((roster.days || []).map(dayIdentity));
  return Boolean(stored.days?.length) && stored.days.every((day) => present.has(dayIdentity(day)));
}

/** Database timestamps without a zone are UTC; reading them as local time would reorder imports. */
export function rosterImportInstant(createdAt?: string | null): number | null {
  const raw = String(createdAt || '').trim();
  const instant = Date.parse(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}(\.\d+)?$/.test(raw) ? `${raw.replace(' ', 'T')}Z` : raw);
  return Number.isFinite(instant) ? instant : null;
}

// Published rows beat rows merged in from another month, which beat inferred rest.
const PUBLISHED = 2;
const MERGED = 1;
const INFERRED = 0;
const EMPTY = -1;

// Only a proven generated calendar spacer (including a server-sanitized copy
// retaining its marker) is not a published change. It may keep a date visible only when no source proves
// a real activity for that date.
export function emptyDisplayDay(day: RosterDay): boolean {
  const raw = String(day.rawText || '').trim();
  return value(day.type) === 'OTHER' && !value(day.pairingCode)
    && Array.isArray(day.legs) && !day.legs.length && (day.dutyHours == null || day.dutyHours === 0) && (day.flyingHours == null || day.flyingHours === 0) && !day.isNextDay && !day.dutyReport && !day.dutyDebrief && !day.hotel
    && !day.publishedRestWindow && !day.freeDayStartEvidence && !day.publishedWithoutClock
    && ((day.continuityPlaceholder === true && !raw) || raw === 'CrewCheck: dia incluído automaticamente para manter continuidade visual da escala publicada.');
}

type Claim = { rows: RosterDay[]; tier: number; importedAt: number | null; nominal: boolean };

function outranks(challenger: Claim, holder: Claim, allDated: boolean): boolean {
  if (allDated && challenger.importedAt !== holder.importedAt) return challenger.importedAt! > holder.importedAt!;
  return challenger.nominal && !holder.nominal;
}

/**
 * One publication owns each whole civil date: the one imported last. When an import
 * time is missing or tied, the month the date belongs to wins, then list order (the
 * active roster comes first). Undated rows are returned apart, never assigned a day.
 * Pure: sources are neither mutated nor merged into each other.
 */
export function resolveRosterDays(publications: RosterPublication[]): { days: RosterDay[]; undated: RosterDay[][] } {
  const claimsByDate = new Map<string, Claim[]>();
  const undated: RosterDay[][] = [];
  for (const { roster, importedAt, stored } of publications) {
    const monthPrefix = `${Number(roster.year)}-${String(Number(roster.month)).padStart(2, '0')}-`;
    const own = stored ? new Set((stored.days || []).map(dayIdentity)) : null;
    const claims = new Map<string, Claim>();
    const loose: RosterDay[] = [];
    for (const day of roster.days || []) {
      const key = rosterDayKey(day);
      if (!key) { loose.push(day); continue; }
      const tier = emptyDisplayDay(day) ? EMPTY : (day as DisplayDay).continuityInferred === true ? INFERRED : !own || own.has(dayIdentity(day)) ? PUBLISHED : MERGED;
      const claim = claims.get(key);
      if (!claim || tier > claim.tier) claims.set(key, { rows: [day], tier, importedAt, nominal: key.startsWith(monthPrefix) });
      else if (tier === claim.tier) claim.rows.push(day);
    }
    undated.push(loose);
    for (const [key, claim] of claims) claimsByDate.set(key, [...(claimsByDate.get(key) || []), claim]);
  }
  const days = [...claimsByDate.keys()].sort().flatMap((key) => {
    const claims = claimsByDate.get(key)!;
    const top = Math.max(...claims.map((claim) => claim.tier));
    const eligible = claims.filter((claim) => claim.tier === top);
    const allDated = eligible.every((claim) => claim.importedAt !== null);
    return eligible.reduce((holder, claim) => (outranks(claim, holder, allDated) ? claim : holder)).rows;
  });
  return { days, undated };
}
