import { radarFlightId, radarSourceEpoch } from '../shared/gate-query-day.mjs';
import { radarAirportTimeZone } from '../shared/airport-timezones.mjs';
import { stayLocalInstant } from '../shared/stay-edit-plan.mjs';

// AviationStack returns several days of the same flight number, in no guaranteed order,
// and can label airport wall clocks as "+00:00" next to a separate `timezone` field.
// Select only the exact authorized occurrence; neither array order nor proximity is identity.
const code = value => typeof value === 'string' ? value.trim().toUpperCase() : '';
const WALL = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2}):\d{2}(?:\.\d+)?(?:\+00:00|Z)$/;

/** Wall clock at the airport -> UTC, only when the row's own zone agrees with the reviewed one. */
function wallClockUtc(value, side) {
  const match = typeof value === 'string' ? value.trim().match(WALL) : null;
  const zone = radarAirportTimeZone(code(side?.iata));
  if (!match || !zone || side?.timezone !== zone) return '';
  const epoch = stayLocalInstant(match[1], match[2], zone);
  return epoch === null ? '' : new Date(epoch).toISOString();
}

function normalize(row, expected) {
  const { departure, arrival } = row;
  // A row whose stated instant already is the published one keeps its values untouched.
  if (radarSourceEpoch(departure.scheduled) === expected) return row;
  if (radarSourceEpoch(wallClockUtc(departure.scheduled, departure)) !== expected) return null;
  // Same clock convention for every time of the row; an unconvertible time is dropped, never shown shifted.
  const times = side => Object.fromEntries(['scheduled', 'estimated', 'actual'].map(key => [key, wallClockUtc(side[key], side)]));
  return { ...row, departure: { ...departure, ...times(departure) }, arrival: { ...arrival, ...times(arrival) } };
}

export function selectAviationstackOccurrence(payload, occurrence) {
  const expected = radarSourceEpoch(occurrence?.scheduledDepartureUtc);
  if (!Array.isArray(payload?.data) || !Number.isFinite(expected)) return null;
  const rows = payload.data
    .filter(row => row?.departure && row.arrival && radarFlightId(row.flight?.iata) === radarFlightId(occurrence.flight)
      && code(row.departure.iata) === code(occurrence.origin) && code(row.arrival.iata) === code(occurrence.destination))
    .map(row => normalize(row, expected)).filter(Boolean);
  return rows.length === 1 ? rows[0] : null;
}
