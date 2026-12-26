import { findPublishedGateLeg, gateQueryDay, originFlightDate, publishedGateDate, radarFlightId } from './gate-query-day.mjs';
const gateHint = value => { const text = typeof value === 'string' ? value.trim().toUpperCase() : ''; return /^(?:[A-Z]{0,2}\d{1,3}[A-Z]?)$/.test(text) ? text : ''; };
// Build only exact, currently admissible published occurrences. The chooser
// never calls a provider or implies that a roster hint is a live gate.
export function conciergeFlightChoices(roster, events, now = Date.now()) {
  if (!roster || !Array.isArray(events) || !Number.isFinite(+now)) return [];
  const choices = new Map();
  for (const e of events) {
    if (e.kind !== 'flight') continue;
    const flight = String(e.flightNumber || '').replace(/\s/g, '').toUpperCase();
    if (!/^(LA|JJ|G3|AD|AZU|LAN|TAM)\d{2,5}$/.test(flight)) continue;
    const date = originFlightDate(+now, e.origin);
    const binding = findPublishedGateLeg(roster, { flight, origin:e.origin, destination:e.destination,
      departureDate:date, scheduledDepartureUtc:e.startDateTime, eventId:e.id }, events);
    if (!binding || !gateQueryDay(binding.identity, +now).allowed) continue;
    choices.set(binding.identity.eventId, { ...binding.identity, gate: gateHint(binding.leg.gate) });
  }
  const list = [...choices.values()].sort((a,b)=>a.scheduledDepartureUtc.localeCompare(b.scheduledDepartureUtc));
  // The existing number-only producer refuses ambiguous occurrences; do not
  // present a choice as directly queryable when its number is ambiguous.
  return list.map(item => ({ ...item, unique:list.filter(x=>radarFlightId(x.flight)===radarFlightId(item.flight)).length===1 })).slice(0, 8);
}
export function publicFlightSearchUrl(value) {
  const flight = String(value || '').replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z0-9]{2,3}\d{2,5}$/.test(flight) || !/[A-Z]/.test(flight)) return '';
  return 'https://www.google.com/search?q=' + encodeURIComponent(flight + ' status do voo portão');
}

// The rendered button denotes an occurrence, not just a reusable flight number.
// Re-resolve the same occurrence on click; a midnight transition or new
// schedule must never turn a stale click into authorization for a different leg.
export function matchDisplayedConciergeFlight(displayed, current) {
  if (!displayed || !Array.isArray(current) || !displayed.unique) return null;
  const fields = ['eventId','flight','origin','destination','departureDate','publishedDate','scheduledDepartureUtc'];
  const match = current.filter(item => item.unique && fields.every(key => typeof displayed[key] === 'string' && displayed[key] && item[key] === displayed[key]));
  return match.length === 1 ? match[0] : null;
}

// Structured manual input preserves the user's flight context. Never strip
// airport/date and then authorize the current same-number occurrence.
export function parseManualFlightQuery(value) {
  if (typeof value !== 'string' || value.length > 40) return null;
  const m = /^(?:(?:do |de )?voo[ \t]+)?([A-Z0-9]{2,3})[ \t]?(\d{2,5})(?:[ \t]+([A-Z]{3}))?(?:[ \t]+(\d{2}\/\d{2}(?:\/\d{4})?|\d{4}-\d{2}-\d{2}))?$/i.exec(value.trim());
  if (!m) return null;
  const flight = (m[1] + m[2]).toUpperCase();
  if (!publicFlightSearchUrl(flight)) return null;
  const origin = (m[3] || '').toUpperCase();
  const dateText = m[4] || '';
  const shortDate = /^\d{2}\/\d{2}$/.test(dateText);
  const departureDate = dateText && !shortDate ? publishedGateDate(dateText) : '';
  if (dateText && !(shortDate ? publishedGateDate(dateText + '/2000') : departureDate)) return null;
  const label = [flight, origin, dateText].filter(Boolean).join(' · ');
  const url = 'https://www.google.com/search?q=' + encodeURIComponent([flight, origin, dateText, 'status do voo portão'].filter(Boolean).join(' '));
  return { flight, origin, dateText, departureDate, label, url };
}

export function matchManualFlightQuery(query, current) {
  if (!query || !Array.isArray(current)) return null;
  // A day/month without a year is useful for a public lookup, but never
  // sufficient to authorize today's operational lookup.
  if (query.dateText && !query.departureDate) return null;
  const matches = current.filter(x => x.unique && radarFlightId(x.flight) === radarFlightId(query.flight)
    && (!query.origin || x.origin === query.origin)
    && (!query.departureDate || x.departureDate === query.departureDate));
  return matches.length === 1 ? matches[0] : null;
}
