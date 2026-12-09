import { radarFlightId, radarResultDecision } from '../shared/gate-query-day.mjs';
import { radarAttemptDiagnostics } from './radar-attempt-diagnostics.mjs';

// Cirium FlightStats Flex Flight Status (Commercial Plan) as the Radar primary.
// Sky/Premium APIs need the Contract Plan and stay OFF. One origin-scoped call for
// the published occurrence; the row is accepted only when it is that exact
// occurrence. Flex reports field-change deltas (flightStatusUpdates, e.g. DGT for the
// departure gate) with the time Cirium recorded the change; that is neither a physical
// observation of the gate nor a gate update here. Receipt is recorded as receipt only.
const FLEX_STATUS_URL = 'https://api.flightstats.com/flex/flightstatus/rest/v2/json/flight/status';
const STATUS = { S: 'Programado', A: 'Em voo', L: 'Pousou', C: 'Cancelado', D: 'Alternado', R: 'Redirecionado', NO: 'Não operacional', U: 'Desconhecido' };
const text = value => typeof value === 'string' ? value.trim() : '';
// The named dateUtc field is UTC even when the zone suffix is omitted.
const utc = value => { const raw = text(value?.dateUtc); return /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?$/.test(raw) ? raw + 'Z' : raw; };

export function ciriumFlexStatusUrl(identity, credentials) {
  const flight = radarFlightId(identity?.flight).match(/^([A-Z0-9]{2})(\d{1,4})$/);
  const date = text(identity?.departureDate).match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!flight || !date || !/^[A-Z]{3}$/.test(text(identity?.origin)) || !text(credentials?.appId) || !text(credentials?.appKey)) return null;
  const url = new URL(`${FLEX_STATUS_URL}/${flight[1]}/${flight[2]}/dep/${date[1]}/${date[2]}/${date[3]}`);
  // Published rosters carry IATA flight numbers; the response appendix binds FS codes back.
  url.searchParams.set('codeType', 'IATA');
  url.searchParams.set('airport', identity.origin);
  url.searchParams.set('appId', credentials.appId);
  url.searchParams.set('appKey', credentials.appKey);
  return url;
}

// FS codes are Cirium's own namespace: bind each to IATA only through a single,
// non-contradictory appendix entry of the same response. No appendix, no binding.
function iataBinding(entries, fs) {
  if (!Array.isArray(entries) || !text(fs)) return '';
  const codes = new Set(entries.filter(item => item?.fs === fs).map(item => text(item?.iata).toUpperCase()));
  const [code] = codes;
  return codes.size === 1 && /^[A-Z0-9]{2,3}$/.test(code) ? code : '';
}

/** Radar candidate for one Flex row, or null when the appendix cannot bind its codes. */
export function normalizeCiriumFlexRow(row = {}, appendix = {}) {
  const carrier = iataBinding(appendix?.airlines, row.carrierFsCode);
  const origin = iataBinding(appendix?.airports, row.departureAirportFsCode), destination = iataBinding(appendix?.airports, row.arrivalAirportFsCode);
  const number = text(String(row.flightNumber ?? ''));
  if (!carrier || !origin || !destination || !/^\d{1,4}$/.test(number)) return null;
  const times = row.operationalTimes || {}, resources = row.airportResources || {}, equipment = row.flightEquipment || {};
  return {
    ok: true, configured: true, provider: 'cirium-flex',
    flight: `${carrier}${number}`, origin, destination,
    // Planned gate/published departure only; departureDate is operational, not the schedule.
    scheduledDepartureUtc: utc(times.scheduledGateDeparture) || utc(times.publishedDeparture),
    // Only explicit provider codes carry status provenance. A local UI placeholder
    // must never become evidence that Cirium supplied an operational status.
    status: typeof row.status === 'string' && Object.hasOwn(STATUS, row.status) ? STATUS[row.status] : '',
    gate: text(resources.departureGate), terminal: text(resources.departureTerminal),
    departure: text(times.actualGateDeparture?.dateLocal) || text(times.estimatedGateDeparture?.dateLocal) || text(times.scheduledGateDeparture?.dateLocal),
    arrival: text(times.actualGateArrival?.dateLocal) || text(times.estimatedGateArrival?.dateLocal) || text(times.scheduledGateArrival?.dateLocal),
    aircraft: text(equipment.actualEquipmentIataCode) || text(equipment.scheduledEquipmentIataCode),
    registration: text(equipment.tailNumber), cancelled: row.status === 'C',
  };
}

/** Exactly one row of the published occurrence, or null (no data, other day/route, ambiguity). */
export function selectCiriumFlexOccurrence(payload, identity, now) {
  const rows = Array.isArray(payload?.flightStatuses) ? payload.flightStatuses : [];
  const matches = rows.map(row => normalizeCiriumFlexRow(row, payload?.appendix)).filter(item => item && radarResultDecision(item, identity, now).allowed);
  return matches.length === 1 ? matches[0] : null;
}

export async function fetchCiriumFlexOccurrence({ identity, credentials, fetchImpl = globalThis.fetch, timeoutMs = 4000, now = Date.now, diagnostics = radarAttemptDiagnostics } = {}) {
  const url = ciriumFlexStatusUrl(identity, credentials);
  if (!url || typeof fetchImpl !== 'function') return { ok: false, configured: false, provider: 'cirium-flex', providerState: 'not_configured' };
  const controller = new AbortController(), timer = setTimeout(() => controller.abort(), timeoutMs);
  // This boundary runs only inside the existing paid admission/cache callback.
  // Never pass URLs, response bodies, or exception text to diagnostics.
  const provider = 'cirium-flex';
  let phase = 'fetch';
  try {
    diagnostics.transport(provider, 'attempt');
    const response = await fetchImpl(url, { method: 'GET', headers: { accept: 'application/json' }, redirect: 'error', signal: controller.signal });
    diagnostics.transport(provider, 'http', response.status);
    if (response.status === 429) return { ok: false, configured: true, provider: 'cirium-flex', providerState: 'rate_limited', httpStatus: 429 };
    if (!response.ok) return { ok: false, configured: true, provider: 'cirium-flex', providerState: 'provider_error', httpStatus: response.status };
    phase = 'body';
    const payload = await response.json();
    phase = 'normalize';
    // Flex may signal failure in a successful HTTP envelope. Do not classify
    // that response as an empty result or admit rows from a failed envelope.
    const providerError = payload?.error;
    const hasError = providerError != null && (typeof providerError === 'string' ? Boolean(providerError.trim())
      : typeof providerError === 'object' ? Object.keys(providerError).length > 0 : true);
    if (hasError) {
      diagnostics.transport(provider, 'provider-body-error');
      return { ok: false, configured: true, provider, providerState: 'provider_error' };
    }
    const receivedAt = now(), row = selectCiriumFlexOccurrence(payload, identity, receivedAt);
    if (!row) {
      const unavailable = { ok: false, configured: true, provider, providerState: 'not_found', message: 'Voo não localizado na fonte operacional.' };
      diagnostics.result(provider, unavailable);
      return unavailable;
    }
    diagnostics.result(provider, row, radarResultDecision(row, identity, receivedAt));
    const fields = Object.fromEntries([['departureGate', row.gate], ['departureTerminal', row.terminal], ['status', row.status]].filter(([, value]) => value)
      .map(([field, value]) => [field, { value, provider: 'cirium-flex', observedAt: null, receivedAt: new Date(receivedAt).toISOString(), coverageState: 'provided_no_source_freshness' }]));
    return { ...row, sourceReceivedAt: receivedAt, gateUpdate: null, provenance: { occurrenceKey: '', matchedProviders: ['cirium-flex'], fields } };
  } catch (error) {
    if (phase !== 'normalize') diagnostics.transport(provider, controller.signal.aborted ? 'timeout' : phase === 'body' && error?.name === 'SyntaxError' ? 'invalid-json' : 'transport');
    return { ok: false, configured: true, provider: 'cirium-flex', providerState: controller.signal.aborted ? 'timeout' : 'provider_error' };
  } finally {
    clearTimeout(timer);
  }
}
