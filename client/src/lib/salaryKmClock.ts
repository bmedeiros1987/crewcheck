import { rosterStrictInstant } from './rosterDisplayDate';

const kmClocks = new Map<string, Intl.DateTimeFormat>();
function kmClock(timeZone: string): Intl.DateTimeFormat {
  let clock = kmClocks.get(timeZone);
  if (!clock) kmClocks.set(timeZone, clock = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hourCycle: 'h23' }));
  return clock;
}

/**
 * Share of a leg paid at the premium KM tariff.
 *
 * The company's monthly statement splits each leg by minutes: 18:00-05:59 and
 * any minute of a Sunday or holiday are premium, 06:00-17:59 is base. This is
 * the pay clock; it is unrelated to the 22:00-04:59 night of clause 3.3.13.
 * Null when the interval, the zone or a calendar date cannot be proven.
 */
export function premiumKmFraction(start: Date | string, end: Date | string, operationalTimeZone: string, isSpecialDate: (iso: string) => boolean | null): number | null {
  const from = rosterStrictInstant(start), until = rosterStrictInstant(end);
  if (!from || !until || until < from || !operationalTimeZone) return null;
  if (until.getTime() === from.getTime()) return 0;
  let clock: Intl.DateTimeFormat;
  try { clock = kmClock(operationalTimeZone); }
  catch { return null; }
  const special = new Map<string, boolean | null>();
  let cursor = from.getTime(), premium = 0;
  while (cursor < until.getTime()) {
    const parts = Object.fromEntries(clock.formatToParts(new Date(cursor)).map(part => [part.type, part.value]));
    const iso = `${parts.year}-${parts.month}-${parts.day}`, hour = Number(parts.hour);
    if (!special.has(iso)) special.set(iso, isSpecialDate(iso));
    const holiday = special.get(iso);
    if (typeof holiday !== 'boolean') return null;
    const next = Math.min(until.getTime(), (Math.floor(cursor / 60000) + 1) * 60000);
    if (holiday || hour >= 18 || hour < 6) premium += next - cursor;
    cursor = next;
  }
  return premium / (until.getTime() - from.getTime());
}
