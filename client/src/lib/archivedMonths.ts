/**
 * One archived roster per month, for screens that add months up (year recap, financial history).
 * The archive keeps every file on purpose; this only chooses which one a total reads. Pure.
 */
import type { FlightLeg, CrewRoster } from './pdfParser';
import type { ArchivedRoster } from './rosterArchive';

export type ArchivedMonth = {
  year: number;
  month: number;
  chosen: ArchivedRoster & { roster: CrewRoster };
  /** The other readable files of the same month, never added to the total. */
  others: ArchivedRoster[];
};

const minutes = (clock?: string | null) => {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(clock || '').trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};

function departures(roster: CrewRoster): Map<string, number[]> {
  const result = new Map<string, number[]>();
  for (const leg of roster.days.flatMap((day) => day.legs || []) as FlightLeg[]) {
    const clock = minutes(leg.departureTime);
    if (clock === null) continue;
    const key = [leg.flightNumber, leg.origin, leg.destination].join('|').replace(/\s/g, '').toUpperCase();
    result.set(key, [...(result.get(key) || []), clock]);
  }
  return result;
}

/** iFlight prints the same roster in UTC or in local time without saying which. The UTC copy is
 * the one whose every shared flight leaves 2 to 5 hours later: no Brazilian base is ahead of UTC. */
export function isUtcCopyOf(candidate: CrewRoster, reference: CrewRoster): boolean {
  const late = departures(candidate), base = departures(reference);
  const shifts: number[] = [];
  for (const [key, clocks] of late) {
    const other = base.get(key);
    if (other?.length !== clocks.length) continue;
    clocks.forEach((clock, index) => shifts.push((clock - other[index] + 1440) % 1440));
  }
  return shifts.length >= 3 && shifts.every((shift) => shift === shifts[0]) && shifts[0] >= 120 && shifts[0] <= 300;
}

function publishedDays(item: ArchivedMonth['chosen']): number {
  const suffix = `/${String(item.month).padStart(2, '0')}/${item.year}`;
  return new Set(item.roster.days.map((day) => day.date).filter((date) => String(date).endsWith(suffix))).size;
}

/**
 * Rule, in order: not a UTC copy of another file; most days of the month published; most flights;
 * archived last; hash, so the answer never depends on list order.
 */
export function archivedRosterByMonth(items: readonly ArchivedRoster[]): ArchivedMonth[] {
  const months = new Map<number, ArchivedMonth['chosen'][]>();
  for (const item of items) {
    if (!item.year || !item.month || !item.roster?.days?.length) continue;
    const key = item.year * 12 + item.month;
    months.set(key, [...(months.get(key) || []), item as ArchivedMonth['chosen']]);
  }
  return [...months.entries()].sort(([a], [b]) => a - b).map(([, files]) => {
    const ranked = files.map((file) => ({
      file,
      utc: files.some((other) => other !== file && isUtcCopyOf(file.roster, other.roster)),
      days: publishedDays(file),
      legs: file.roster.days.reduce((sum, day) => sum + (day.legs?.length || 0), 0),
    })).sort((a, b) => Number(a.utc) - Number(b.utc) || b.days - a.days || b.legs - a.legs
      || String(b.file.archivedAt).localeCompare(String(a.file.archivedAt)) || a.file.sha256.localeCompare(b.file.sha256));
    const chosen = ranked[0].file;
    return { year: chosen.year!, month: chosen.month!, chosen, others: ranked.slice(1).map((entry) => entry.file) };
  });
}
