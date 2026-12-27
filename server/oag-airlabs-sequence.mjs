// OAG first, then AirLabs. The adapters own keys, quota, caching and transport.
// This orchestration never races providers, fabricates observations or returns keys.
import { gateQueryDay, radarResultDecision, radarSourceEpoch } from '../shared/gate-query-day.mjs';
import { normalizeRadarGate, normalizeRadarRegistration } from '../shared/radar-field-evidence.mjs';

import { beforeRadarDeadline, RADAR_DEADLINE } from './oag-radar.mjs';

const ROUTING = 'oag-airlabs-v1';
const FRESH = 30 * 60_000;
const gateValue = raw => {
  const value = normalizeRadarGate(raw);
  return /^[A-Z0-9][A-Z0-9 .-]{0,11}$/.test(value) &&
    !/\b(?:PATIO|PÁTIO|REMOTA|REMOTO|REMOTE|BUS)\b/.test(value) ? value : '';
};
const fresh = (value, now) => {
  const at = typeof value === 'number' ? value : radarSourceEpoch(value);
  return Number.isFinite(at) && at > 0 && at <= now && now - at <= FRESH;
};
function eligible(result, provider, identity, now) {
  return result?.provider === provider && radarResultDecision(result, identity, now).allowed &&
    fresh(result.sourceReceivedAt, now) &&
    (provider !== 'oag' || fresh(result.sourceStatusUpdatedAt, now));
}
const terminalState = item => item?.cancelled === true || item?.irregular === true ||
  /^(?:cancelado|cancelled|canceled|desviado|diverted)$/i.test(item?.status || '');
const gate = result => result?.operationalConflicts?.includes('gate') || terminalState(result) ? '' : gateValue(result?.gate);
const details = (provider, result, valid, at) => ({
  provider, outcome: valid ? terminalState(result) ? 'terminal-state' : gate(result) ? 'reported-gate' : 'no-gate' : 'unavailable',
  // A coalesced or cached read is not necessarily a network request. Never infer live transport.
  ...(typeof result?.cached === 'boolean' ? { cached: result.cached } : {}),
  ...(typeof result?.networkAttempted === 'boolean' ? { networkAttempted: result.networkAttempted } : {}),
  ...(valid && fresh(result.sourceReceivedAt, at) ? { receivedAt: result.sourceReceivedAt } : {}),
});
function project(result, provider, trail, reason, now) {
  if (!result) return { ok: false, configured: trail.length > 0, radarRouting: ROUTING, sourceTrail: trail,
    fallbackReason: reason, canonicalReadOnly: true, exportedToConcierge: false,
    message: 'Portão não confirmado pelas fontes operacionais.' };
  // Only selected source fields. No mixing or translating a generic receipt into gate proof.
  const out = { ok: true, configured: true, radarRouting: ROUTING, provider, sourceTrail: trail,
    fallbackReason: reason, canonicalReadOnly: true, exportedToConcierge: false,
    flight: result.flight, origin: result.origin, destination: result.destination,
    scheduledDepartureUtc: result.scheduledDepartureUtc, sourceReceivedAt: result.sourceReceivedAt,
    gate: gate(result), gateUpdate: null, terminal: result.terminal || '', status: result.status || '',
    departure: result.departure || '', arrival: result.arrival || '', aircraft: result.aircraft || '',
    registration: normalizeRadarRegistration(result.registration), cancelled: result.cancelled === true, irregular: result.irregular === true,
    operationalConflicts: Array.isArray(result.operationalConflicts) ? result.operationalConflicts.filter(x=>['gate','status','registration'].includes(x)) : [],
    ...(provider==='oag' && fresh(result.sourceStatusUpdatedAt,now) ? { sourceStatusUpdatedAt: result.sourceStatusUpdatedAt } : {}),
    ...(typeof result.cached==='boolean' ? { cached:result.cached } : {}) };
  return out;
}

export async function runOagAirLabsSequence({ identity, primary, fallback = null, admit, now = Date.now, deadline, minFallbackMs = 800 } = {}) {
  const trail = [];
  const denied = reason => project(null, '', trail, reason, now());
  const validWindow = () => Number.isFinite(deadline) && now() < deadline && gateQueryDay(identity, now()).allowed;
  const admissionUntil = async (until) => { try { return validWindow() && now() < until && typeof admit === 'function' && await beforeRadarDeadline(admit, until, now) === true && validWindow() && now() < until; } catch { return false; } };
  const admitted = () => admissionUntil(deadline);
  if (typeof primary !== 'function' || (fallback !== null && typeof fallback !== 'function') || !await admitted()) return denied('authority-or-context-unverified');
  // Keep time for the next source, rather than letting the primary's two keys consume the whole request.
  const primaryDeadline = fallback && deadline-now() > minFallbackMs*2 ? deadline-minFallbackMs : deadline;
  let first;
  try { first = await beforeRadarDeadline(() => primary({ deadline: primaryDeadline, admit: () => admissionUntil(primaryDeadline) }), primaryDeadline, now); } catch { first = null; }
  // A timed-out adapter may still be unwinding. Never start another provider concurrently.
  if (first === RADAR_DEADLINE) { trail.push(details('oag', null, false, now())); return denied('primary-deadline'); }
  if (!await admitted()) return denied('authority-or-deadline');
  const firstOk = eligible(first,'oag',identity,now()) && now() <= primaryDeadline;
  trail.push(details('oag',first,firstOk,now()));
  if (firstOk && (gate(first) || terminalState(first))) return project(first,'oag',trail,'',now());
  const reason = firstOk ? 'oag-no-usable-gate' : 'oag-unavailable';
  if (!fallback || deadline-now() < minFallbackMs) return firstOk ? project(first,'oag',trail,reason,now()) : denied(reason);
  if (!await admitted()) return denied('authority-or-deadline');
  let second;
  try { second = await beforeRadarDeadline(() => fallback({ deadline, admit: admitted }), deadline, now); } catch { second = null; }
  if (second === RADAR_DEADLINE) { trail.push(details('airlabs', null, false, now())); return denied('fallback-deadline'); }
  if (!await admitted()) return denied('authority-or-deadline');
  const secondOk = eligible(second,'airlabs',identity,now());
  trail.push(details('airlabs',second,secondOk,now()));
  if (secondOk && (gate(second) || terminalState(second) || !firstOk)) return project(second,'airlabs',trail,reason,now());
  return firstOk ? project(first,'oag',trail,reason,now()) : denied(reason);
}

// Explicit whitelist for HTTP/Telegram projections. Never forward an adapter's raw response.
export function oagSequencePublicProjection(item = {}, now = Date.now()) {
  if (item.radarRouting !== ROUTING) return {};
  const allowedProviders = ['oag','airlabs'];
  const allowedOutcomes = ['terminal-state','reported-gate','no-gate','unavailable'];
  const sourceTrail = (Array.isArray(item.sourceTrail) ? item.sourceTrail : []).slice(0,2)
    .filter(x=>x && allowedProviders.includes(x.provider) && allowedOutcomes.includes(x.outcome))
    .map(x=>({provider:x.provider,outcome:x.outcome,
      ...(typeof x.cached==='boolean' ? {cached:x.cached} : {}),
      ...(typeof x.networkAttempted==='boolean' ? {networkAttempted:x.networkAttempted} : {}),
      ...(fresh(x.receivedAt,now) ? {receivedAt:x.receivedAt} : {})}));
  return { radarRouting:ROUTING, canonicalReadOnly:true, exportedToConcierge:false, sourceTrail,
    ...(typeof item.cached==='boolean' ? {cached:item.cached} : {}),
    ...(item.provider==='oag' && fresh(item.sourceStatusUpdatedAt,now) ? {sourceStatusUpdatedAt:item.sourceStatusUpdatedAt} : {}),
    ...(allowedProviders.includes(item.provider) ? {provider:item.provider} : {}),
    ...(item.irregular===true ? {irregular:true} : {}), ...(item.cancelled===true ? {cancelled:true} : {}) };
}
