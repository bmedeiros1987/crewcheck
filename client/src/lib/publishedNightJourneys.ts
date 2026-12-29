import { getRosterCodeDefinition } from './rosterCodes';
import type { CanonicalRosterEvent } from './canonicalRoster';
import { measureCanonicalDuty, publishedDutyEndpoints, publishedFlightClockBounds } from './canonicalDutyMeasurement';
import type { RosterDay } from './pdfParser';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** Civil nights (UTC-midnight keys of the BRT date) worked in 00:00–06:00 BRT; no device-local date setters. */
export function nightTouches(start: number, end: number): { day: number; at: number }[] {
  const touches: { day: number; at: number }[] = [];
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return touches;
  for (let day = civilDay(start); day + 3 * HOUR < end; day += DAY) {
    if (start < day + 9 * HOUR) touches.push({ day, at: Math.max(start, day + 3 * HOUR) });
  }
  return touches;
}

const civilDay = (instant: number) => Math.floor((instant - 3 * HOUR) / DAY) * DAY;
const publishedDay = (date: string) => { const [day, month, year] = date.split('/').map(Number); return Date.UTC(year, month - 1, day); };

/** Counts ordered published journeys, including non-night journeys as breaks.
 * Availability still blocks a free-time reset, but is not a worked journey.
 * Nights in a row are adjacent civil nights: one night without night work in
 * between, with or without a published duty, ends the streak. The law and the
 * ACT do not define this; it is the product rule.
 * Classification and the reset threshold are supplied by the existing engine.
 */
export function publishedNightJourneySequence(
  events: readonly CanonicalRosterEvent[],
  isOperational: (day: RosterDay) => boolean,
  resetAfterFreeHours: number,
  isNightDuty: (day: RosterDay) => boolean,
) {
  const groups = new Map<string, CanonicalRosterEvent[]>();
  for (const event of events) {
    if (!['flight', 'duty'].includes(event.kind) || !event.journeyId) continue;
    const group = groups.get(event.journeyId) || [];
    group.push(event);
    groups.set(event.journeyId, group);
  }
  const journeys = [...groups.values()].map(group => {
    const first = group[0];
    const measure = measureCanonicalDuty(events, first.id);
    const endpoints = publishedDutyEndpoints(events, first.id);
    const flightBounds = publishedFlightClockBounds(group);
    const measured = measure?.state === 'available';
    const start = measured && measure.start ? Date.parse(measure.start) : Math.min(...group.map(e => Date.parse(e.startDateTime)));
    const end = measured && measure.end ? Date.parse(measure.end) : Math.max(...group.map(e => Date.parse(e.endDateTime)));
    const availability = [first.publishedDay.type, first.publishedDay.pairingCode].some(code => {
      const category = getRosterCodeDefinition(code)?.category;
      return category === 'STANDBY' || category === 'RESERVE' || /^(HSB|HSBE|RES|ASB)$/.test(String(code || '').trim().toUpperCase());
    });
    const operational = first.kind === 'flight' || (!availability && isOperational(first.publishedDay));
    // Preserve flight-interval eligibility; this change does not add APZ/cut to it.
    const nightsIn = (reading: (event: CanonicalRosterEvent) => { startDateTime: string; endDateTime: string }) => group
      .flatMap(event => nightTouches(Date.parse(reading(event).startDateTime), Date.parse(reading(event).endDateTime))).map(touch => touch.day);
    const touched = nightsIn(event => event);
    // Undeclared source clock: the night is known only when both readings touch the same nights.
    const sameNights = !group.some(event => event.clockUnproven?.length) && [...new Set(touched)].join() === [...new Set(nightsIn(event => event.localReading || event))].join();
    const timingKnown = first.kind === 'flight' ? sameNights : endpoints.start !== null && endpoints.end !== null;
    const night = operational && (first.kind === 'flight' ? touched.length > 0 : isNightDuty(first.publishedDay));
    const nights = touched.length ? touched : [civilDay(start)];
    return { firstNight: Math.min(...nights), lastNight: Math.max(...nights), journeyId: first.journeyId, date: first.date, start, end, night, operational, availability, measured, timingKnown, startProven: endpoints.start, endProven: endpoints.end,
      latestStart: endpoints.start ?? flightBounds?.latestStart ?? null,
      minimumEnd: endpoints.end ?? flightBounds?.earliestEnd ?? (availability ? endpoints.start : null) };
  }).filter(j => (j.operational || j.availability) && Number.isFinite(j.start) && Number.isFinite(j.end) && j.end > j.start)
    .sort((a, b) => a.start - b.start || a.journeyId.localeCompare(b.journeyId));

  let current = 0, maxPossibleConsecutive = 0, busyEnd: number | null = null;
  /** Last civil night the current streak worked, or may have worked when a duty has no proven times. */
  let lastNight: number | null = null;
  let confirmedCurrent = 0, maxConsecutive = 0, minimumBusyEnd: number | null = null;
  const uncertainEnds: string[] = [];
  const blockingEnds = new Map<string, boolean>();
  const sequenceBoundaries: { journeyId: string; previousUncertainFlights: string[] }[] = [];
  const resets: { from: number; to: number; freeMinutes: number }[] = [];
  const sequence: typeof journeys = [];
  let longest: typeof journeys = [];
  const confirmedSequence: typeof journeys = [];
  let possibleLongest: typeof journeys = [];
  /** Every proven night streak in order, not only the longest one. */
  const confirmedRuns: (typeof journeys)[] = [];
  for (const journey of journeys) {
    // Only the previous release and this presentation delimit the free gap.
    // This journey's own release is irrelevant to proving that preceding gap.
    if (busyEnd !== null && !blockingEnds.size && journey.startProven !== null
      && journey.startProven - busyEnd >= resetAfterFreeHours * HOUR) {
      resets.push({ from: busyEnd, to: journey.startProven, freeMinutes: (journey.startProven - busyEnd) / 60_000 });
      current = 0; sequence.length = 0;
      confirmedCurrent = 0; confirmedSequence.length = 0;
    }
    // If unknown releases could hide a reset, continuity is not proven.
    // This lower-bound reset is NOT a proof of free time (resets stays unchanged).
    if ((blockingEnds.size || journey.startProven === null) && (journey.latestStart === null || minimumBusyEnd === null
      || journey.latestStart - minimumBusyEnd >= resetAfterFreeHours * HOUR)) {
      confirmedCurrent = 0; confirmedSequence.length = 0;
    }
    // An open availability is retained until its end is actually published.
    // Later unrelated releases never silently close it or prove48h free.
    if (journey.endProven === null) { uncertainEnds.push(journey.journeyId); blockingEnds.set(journey.journeyId, journey.availability); }
    else busyEnd = Math.max(busyEnd ?? journey.endProven, journey.endProven);
    const minimumEnd = journey.minimumEnd;
    if (minimumEnd !== null) minimumBusyEnd = Math.max(minimumBusyEnd ?? minimumEnd, minimumEnd);
    if (!journey.operational) continue;
    if (!journey.timingKnown) {
      // An incomplete operational interval may be a daytime interruption, or
      // may itself touch the night window. Neither continuity nor night work
      // is proven. Keep the upper hypothesis and break only the lower streak.
      confirmedCurrent = 0; confirmedSequence.length = 0;
      const day = publishedDay(journey.date);
      if (lastNight !== null && day - lastNight > DAY) { current = 0; sequence.length = 0; }
      lastNight = Math.max(lastNight ?? 0, day + DAY);
      current += 1; sequence.push(journey);
      if (current > maxPossibleConsecutive) { maxPossibleConsecutive = current; possibleLongest = [...sequence]; }
      continue;
    }
    if (!journey.night) {
      current = 0; sequence.length = 0;
      confirmedCurrent = 0; confirmedSequence.length = 0;
      if (journey.measured) {
        // A complete daytime journey terminates the prior night sequence.
        // Its verified release anchors subsequent gaps. Historical missing
        // flight releases remain unknown, but cannot join that new sequence.
        // This does not infer closure/activation of an open availability.
        const previousUncertainFlights = [...blockingEnds].filter(([, availability]) => !availability).map(([id]) => id);
        for (const id of previousUncertainFlights) blockingEnds.delete(id);
        if (previousUncertainFlights.length) sequenceBoundaries.push({ journeyId: journey.journeyId, previousUncertainFlights });
      }
      continue;
    }
    if (lastNight !== null && journey.firstNight - lastNight > DAY) {
      current = 0; sequence.length = 0;
      confirmedCurrent = 0; confirmedSequence.length = 0;
    }
    lastNight = current ? Math.max(lastNight ?? 0, journey.lastNight) : journey.lastNight;
    current += 1; sequence.push(journey);
    if (current > maxPossibleConsecutive) { maxPossibleConsecutive = current; possibleLongest = [...sequence]; }
    if (!confirmedCurrent) confirmedRuns.push([]);
    confirmedCurrent += 1; confirmedSequence.push(journey); confirmedRuns[confirmedRuns.length - 1].push(journey);
    if (confirmedCurrent > maxConsecutive) { maxConsecutive = confirmedCurrent; longest = [...confirmedSequence]; }
  }
  return { maxConsecutive, maxPossibleConsecutive, indeterminate: maxConsecutive !== maxPossibleConsecutive, journeys, longest, possibleLongest, confirmedRuns, resets, uncertainEnds, blockingEnds: [...blockingEnds.keys()], sequenceBoundaries };
}
