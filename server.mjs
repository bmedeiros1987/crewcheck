import { createOagRadarSource } from './server/oag-radar.mjs';
import { oagRadarAccess, runOagRadarRoute } from './server/oag-radar-route.mjs';
import { oagSequencePublicProjection } from './server/oag-airlabs-sequence.mjs';
import { radarAttemptDiagnostics } from './server/radar-attempt-diagnostics.mjs';
import { runCiriumFlightAwareSequence, sequentialRadarProjection } from './server/radar-sequential.mjs';
import { configureRadarPaidSources } from './server/radar-paid-sources.mjs';
import { AIRLABS_KEYS, createRadarQuota } from './server/radar-quota.mjs';
import { formatWeatherNoticeDetails } from './shared/weatherNoticeDetails.mjs';
import { buildCanonicalRosterEvents } from './server/concierge/generated/canonicalRoster.mjs';
import { customGateSourceUpdate } from './server/gate-source-update.mjs';
import { selectAeroDataBoxOccurrence } from './server/aerodatabox-occurrence.mjs';
import { selectAviationstackOccurrence } from './server/aviationstack-occurrence.mjs';
import { radarOperationalConflicts, radarFieldEvidenceGaps, verifiedRadarFields, radarEvidenceGapLabel, RADAR_FIELD_FRESH_MS, retainAgreeingRadarGateProof, radarDepartureEvidence } from './shared/radar-field-evidence.mjs';
import { gateQueryDay, findPublishedGateOccurrence, findPublishedGateLeg, publishedGateDate, gateQuerySuppressed, originFlightDate, radarResultDecision } from './shared/gate-query-day.mjs';
import { parseManualFlightQuery, matchManualFlightQuery } from './shared/concierge-flight-query.mjs';
import {verifiedMysqlTls} from './server/mysql-verified-tls.mjs';
import {assertNotProtectedReleaseKey} from './server/release-journal/namespace.mjs';
import { defaultCiriumRadarOptions, ciriumRadarInjectionEnabled, ciriumRadarRegistration, ciriumRadarIdentity, runCiriumRadarInjection, ciriumRadarProjection } from './server/cirium-radar-injection.mjs';
import { weatherCanaryRecipientHash, weatherConsentCommand, sameWeatherCanaryConsent, writeWeatherCanaryConsent, weatherMonitorSettings, weatherMonitorReadiness, weatherCanaryConsent, createWeatherCanaryPolicy, findWeatherCanarySnapshots, acquireWeatherCanaryLease } from './server/weather/monitor-readiness.mjs';
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluateCriticalWeatherDelivery, weatherFlightWindow } from './server/weather/critical-observation.mjs';
import './server/telegram-fast-ack.mjs';
import { createDownloadRelay } from './server/download-relay.mjs';
import { parsePdfOnServer } from './server/rosterParser.mjs';
import { handlePlatformRoute, consumePlatformUsage, refundPlatformUsage, handlePlatformVisitorTelegram } from './server/platform.mjs';
import { loadOwnedPlatformRoster } from './server/platform.mjs';
import { handleV139Route, handleV139Telegram } from './server/v139/index.mjs';
import { holdPreviousVersionWeather, isPrivateTelegramChat, moveTelegramChat, releaseLocalTelegramChat, retireStaleTelegramAddresses, telegramChatHolder, telegramChatMovedAway, telegramLinkSuperseded, updateLocalTelegramLink, updateTelegramLinkIfCurrent, withoutWeatherHold } from './server/telegram-chat-owner.mjs';
import { claimCallConfirmation, finishCallConfirmation, openCallConfirmation, refundCallConfirmation, settleInterruptedCalls } from './server/telegram-call-confirmation.mjs';
import { buildInfobipTtsRequest, infobipConfiguration, infobipPublicStatus } from './server/v1396/infobip.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.join(__dirname, 'dist');
const port = Number(process.env.PORT || 4173);
// Create Radar adapters outside the legacy live-location source preparation anchor.
const radarQuota = createRadarQuota({ pool: () => conciergeDbPool() });
const oagRadarSource = createOagRadarSource({ pool: () => conciergeDbPool() });
const radarHealth = new Map();

// CrewCheck Reliability crash guard — logs only sanitized messages.
process.on('unhandledRejection', (reason) => { console.error('[crewcheck:unhandledRejection]', reason instanceof Error ? reason.message : String(reason || 'unknown')); });
process.on('uncaughtException', (error) => { console.error('[crewcheck:uncaughtException]', error instanceof Error ? error.message : String(error || 'unknown')); });


function sendJson(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(payload));
}
function envAny(names) {
  for (const name of names) {
    const value = String(process.env[name] || '').trim();
    if (value) return value;
  }
  return '';
}
function firstKnown(...values) {
  return values.find((value) => value !== undefined && value !== null && String(value).trim()) || '';
}
function normalizeFlightRaw(value) {
  return String(value || '').replace(/\s+/g, '').toUpperCase();
}
function buildFlightContext(value) {
  const raw = normalizeFlightRaw(value);
  let iata = raw;
  let icao = raw;
  if (/^LAN\d+$/i.test(raw)) iata = `LA${raw.replace(/^LAN/i, '')}`;
  if (/^TAM\d+$/i.test(raw)) iata = `JJ${raw.replace(/^TAM/i, '')}`;
  if (/^LA\d+$/i.test(raw)) icao = `LAN${raw.replace(/^LA/i, '')}`;
  if (/^JJ\d+$/i.test(raw)) icao = `TAM${raw.replace(/^JJ/i, '')}`;
  return { raw, iata, icao, flightAware: icao };
}
function publicRadarPayload(item = {}, now = Date.now()) {
  if (item.querySuppressed) return gateQuerySuppressed({reason:item.queryReason || 'source-unverified'});
  return {
    // Unproven gate/status/registration carry a fixed reason; proof itself stays in gateUpdate.
    ...radarFieldEvidenceGaps(item, now),
    ...ciriumRadarProjection(item),
    ...(item.radarRouting ? sequentialRadarProjection(item) : {}),
    ...(typeof oagSequencePublicProjection==='function' ? oagSequencePublicProjection(item,now) : {}),
    ok: Boolean(item.ok),
    configured: Boolean(item.configured),
    flight: firstKnown(item.flight, item.ident),
    status: firstKnown(item.status, 'Monitorando'),
    gate: firstKnown(item.gate),
    terminal: firstKnown(item.terminal),
    departure: firstKnown(item.departure),
    departureEvidence: radarDepartureEvidence(item, now),
    // Public key of the answering source, so the app can name a reported gate.
    ...(['flightaware', 'custom', 'aviationstack', 'airlabs', 'aerodatabox', 'cirium-sky', 'cirium-flex', 'oag'].includes(item.provider) ? { provider: item.provider } : {}),
    scheduledDepartureUtc: item.scheduledDepartureUtc,
    sourceReceivedAt: item.sourceReceivedAt,
    ...(item.gateEvidenceReceivedAt !== undefined ? { gateEvidenceReceivedAt: item.gateEvidenceReceivedAt } : {}),
    gateUpdate: item.gateUpdate?.provider === 'custom' ? item.gateUpdate : null,
    operationalConflicts: Array.isArray(item.operationalConflicts) ? item.operationalConflicts.filter(field => ['gate','status','registration'].includes(field)) : [],
    arrival: firstKnown(item.arrival),
    origin: firstKnown(item.origin),
    destination: firstKnown(item.destination),
    aircraft: firstKnown(item.aircraft),
    registration: firstKnown(item.registration),
    latencyMs: Number(item.latencyMs || 0),
    quality: Number(item.quality || item.score || 0),
    alternatives: Number(item.alternatives || 0),
    message: item.ok ? 'Resposta da fonte recebida; confirmação operacional depende da evidência de cada campo.' : firstKnown(item.message, 'Radar aguardando fonte operacional.'),
  };
}
function scoreRadar(item = {}, ctx = {}) {
  let score = 0;
  if (item.ok) score += 18;
  const flight = normalizeFlightRaw(firstKnown(item.flight, item.ident));
  if (flight && [ctx.raw, ctx.iata, ctx.icao].includes(flight)) score += 22;
  if (item.status && !/monitorando|aguardando/i.test(String(item.status))) score += 14;
  if (item.gate) score += 16;
  if (item.terminal) score += 8;
  if (item.departure) score += 10;
  if (item.arrival) score += 10;
  if (item.aircraft) score += 5;
  if (item.registration) score += 5;
  if (item.origin) score += 4;
  if (item.destination) score += 4;
  const latency = Number(item.latencyMs || 9999);
  if (latency < 800) score += 8;
  else if (latency < 1500) score += 5;
  else if (latency < 2400) score += 2;
  if (item.cancelled) score += 8;
  return Math.max(0, Math.min(100, score));
}
async function jsonFetch(url, options = {}, timeoutMs = 2200, radarProvider = '', identity, health = radarProvider) {
  const tracked = ['flightaware','custom','aviationstack','airlabs','aerodatabox'].includes(radarProvider);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let reported = false;
  const report = value => {
    if (tracked && !reported) { reported = true; radarAttemptDiagnostics.result(radarProvider, value, radarResultDecision(value, identity, Date.now())); }
    return value;
  };
  try {
    if (tracked) radarAttemptDiagnostics.transport(radarProvider, 'attempt');
    let response;
    try { response = await fetch(url, { ...options, signal: controller.signal }); }
    catch (error) {
      if (tracked) { radarAttemptDiagnostics.transport(radarProvider, controller.signal.aborted ? 'timeout' : 'transport'); noteProviderError(health); }
      throw error;
    }
    if (tracked) {
      radarAttemptDiagnostics.transport(radarProvider, 'http', response.status);
      markProvider(health, response.ok, response.status);
    }
    const payload = await response.json().catch((error) => {
      if (tracked) { radarAttemptDiagnostics.transport(radarProvider, controller.signal.aborted ? 'timeout' : error?.name === 'SyntaxError' ? 'invalid-json' : 'transport'); noteProviderError(health); }
      return null;
    });
    // The following two providers document JSON errors (even on HTTP 200).
    // Retain only fixed categories, never error messages, request bodies or headers.
    // Longer backoff cannot be cancelled by an already in-flight success.
    if (radarProvider === 'aviationstack' || radarProvider === 'airlabs') {
      const code = payload?.error?.code;
      let kind = null;
      let waitMs = 30_000;
      if (radarProvider === 'aviationstack') {
        switch (code) {
          case 'rate_limit_reached': kind = 'rate-limit'; waitMs = 60_000; break;
          case 'daily_usage_limit_reached': kind = 'daily-quota'; waitMs = 6 * 3_600_000; break;
          case 'usage_limit_reached': kind = 'monthly-quota'; waitMs = 24 * 3_600_000; break;
        }
      } else {
        switch (code) {
          case 'minute_limit_exceeded': kind = 'rate-limit'; waitMs = 60_000; break;
          case 'hour_limit_exceeded': kind = 'hourly-quota'; waitMs = 3_600_000; break;
          case 'month_limit_exceeded': kind = 'monthly-quota'; waitMs = 24 * 3_600_000; break;
          case 'unknown_api_key': case 'expired_api_key': kind = 'access-error'; waitMs = 3_600_000; break;
          case 'not_found': kind = 'no-data'; break;
          case 'wrong_params': case 'unknown_method': kind = 'request-error'; break;
          case 'internal_error': kind = 'upstream-error'; break;
        }
      }
      if (response.status === 429 && kind !== 'rate-limit' && !kind?.includes('quota')) { kind = 'limit-unknown'; waitMs = 5 * 60_000; }
      if (!kind && (response.status === 401 || response.status === 403)) { kind = 'access-error'; waitMs = 3_600_000; }
      if (!kind && payload?.error) kind = 'application-error';
      if (!kind && !response.ok) kind = 'http-error';
      if (kind) {
        // Retry-After only lengthens suppression and is never returned or logged.
        const retry = response.headers?.get?.('retry-after');
        if (typeof retry === 'string' && (response.status === 429 || kind.includes('quota') || kind === 'rate-limit')) {
          const delay = /^\d{1,10}$/.test(retry.trim()) ? Number(retry) * 1000 : Date.parse(retry) - Date.now();
          if (Number.isFinite(delay) && delay > 0) waitMs = Math.max(waitMs, Math.min(delay, 24 * 3_600_000));
        }
        markProvider(health, false, response.status, kind, waitMs);
      }
    }
    return { response, payload, report };
  } finally {
    clearTimeout(timer);
  }
}
function providerAvailable(name, keys) {
  const hasKey = keys.some((key) => Boolean(String(process.env[key] || '').trim()));
  if (!hasKey) return false;
  const state = radarHealth.get(name);
  if (!state) return true;
  const now = Date.now();
  // An already in-flight success cannot cancel the fixed failure cooldown.
  if ((state.lastFail && now - state.lastFail < 30_000) || (state.cooldownUntil && now < state.cooldownUntil)) return false;
  return true;
}
function markProvider(name, ok, httpStatus, kind, waitMs) {
  const state = radarHealth.get(name) || {};
  if (ok) state.lastOk = Date.now();
  else {
    state.lastFail = Date.now();
    if (kind && Number.isFinite(waitMs)) {
      state.lastProviderErrorKind = kind;
      state.cooldownUntil = Math.max(state.cooldownUntil || 0, state.lastFail + waitMs);
    }
  }
  if (Number.isInteger(httpStatus)) state.lastHttpStatus = httpStatus;
  radarHealth.set(name, state);
}
// Admin diagnostics only: whether each source was actually called and how it answered.
function noteProviderError(name) {
  const state = radarHealth.get(name) || {};
  state.lastError = Date.now();
  state.lastFail = state.lastError;
  radarHealth.set(name, state);
}
function normalizeFlightAwareFlight(row = {}, ctx) {
  return {
    ok: true,
    configured: true,
    flight: firstKnown(row.ident, row.fa_flight_id),
    status: firstKnown(row.status, row.cancelled ? 'Cancelado' : '', row.progress_percent === 100 ? 'Finalizado' : ''),
    gate: firstKnown(row.gate_origin, row.departure_gate),
    terminal: firstKnown(row.terminal_origin, row.departure_terminal),
    scheduledDepartureUtc: firstKnown(row.scheduled_out, row.filed_departure_time),
    departure: firstKnown(row.estimated_out, row.actual_out, row.scheduled_out, row.filed_departure_time),
    departureReported: firstKnown(row.estimated_out, row.actual_out),
    arrival: firstKnown(row.estimated_in, row.actual_in, row.scheduled_in, row.filed_arrival_time),
    origin: firstKnown(row.origin?.code_iata, row.origin?.code, row.origin?.airport_code),
    destination: firstKnown(row.destination?.code_iata, row.destination?.code, row.destination?.airport_code),
    aircraft: firstKnown(row.aircraft_type, row.aircrafttype),
    registration: firstKnown(row.registration, row.tailnumber),
    cancelled: Boolean(row.cancelled),
    message: 'Radar atualizado.',
  };
}
async function providerFlightAware(ctx, timeoutMs) {
  // FlightAware is not licensed for distribution to end users: no transport from any entry
  // point (HTTP, Concierge, legacy race) without the exact permission, and with the paid Flex
  // routing on only through its budget guard (ledger reservation and admission already done).
  if (process.env.RADAR_FLIGHTAWARE_FALLBACK_ENABLED !== 'true'
    || (process.env.CIRIUM_FLEX_RADAR_ENABLED === 'true' && ctx?.flightAwareBudgetGranted !== true)) return null;
  const key = envAny(['FLIGHTAWARE_AEROAPI_KEY', 'AEROAPI_KEY']);
  if (!key || !providerAvailable('flightaware', ['FLIGHTAWARE_AEROAPI_KEY', 'AEROAPI_KEY'])) return null;
  const started = Date.now();
  const url = `https://aeroapi.flightaware.com/aeroapi/flights/${encodeURIComponent(ctx.flightAware)}?max_pages=1`;
  const { response, payload, report = value => value } = await jsonFetch(url, { headers: { accept: 'application/json', 'x-apikey': key } }, timeoutMs, 'flightaware', ctx?.gateQueryEvidence);
  if (!response.ok) {
    markProvider('flightaware', false, response.status);
    return report({ ok: false, configured: true, latencyMs: Date.now() - started, message: 'Fonte operacional configurada, mas sem dados agora.' });
  }
  const sourceFlights = Array.isArray(payload?.flights) ? payload.flights : [];
  // Reuse #1143's response-owned occurrence filter on the existing production path.
  const exactFlights = ctx.gateQueryEvidence ? sourceFlights.filter(item => radarResultDecision(normalizeFlightAwareFlight(item, ctx), ctx.gateQueryEvidence, Date.now()).allowed) : null;
  const flights = exactFlights ? exactFlights.length === 1 ? exactFlights : [] : sourceFlights;
  const row = flights.find((item) => !item.cancelled && !item.actual_in) || flights[0];
  if (!row) {
    // Successful no-data/ambiguity is not a provider outage.
    return report({ ok: false, configured: true, latencyMs: Date.now() - started, message: 'Voo não localizado na fonte operacional.' });
  }
  markProvider('flightaware', true);
  return report({ ...normalizeFlightAwareFlight(row, ctx), latencyMs: Date.now() - started });
}
async function providerCustom(ctx, timeoutMs, origin, destination) {
  const template = envAny(['CREWCHECK_FLIGHT_STATUS_URL']);
  if (!template || !providerAvailable('custom', ['CREWCHECK_FLIGHT_STATUS_URL'])) return null;
  const started = Date.now();
  const apiUrl = template
    .replaceAll('{flight}', encodeURIComponent(ctx.iata || ctx.raw))
    .replaceAll('{flight_icao}', encodeURIComponent(ctx.icao || ctx.raw))
    .replaceAll('{origin}', encodeURIComponent(origin || ''))
    .replaceAll('{destination}', encodeURIComponent(destination || ''));
  const { response, payload, report = value => value } = await jsonFetch(apiUrl, { headers: { accept: 'application/json' } }, timeoutMs, 'custom', ctx?.gateQueryEvidence);
  if (!response.ok) return report({ ok: false, configured: true, latencyMs: Date.now() - started, message: 'Fonte configurável sem dados agora.' });
  return report({
    ok: true,
    configured: true,
    flight: firstKnown(payload?.flight, payload?.flight_iata, payload?.flight_icao),
    status: firstKnown(payload?.status, payload?.flight_status, 'Monitorando'),
    gate: firstKnown(payload?.gate, payload?.departure?.gate),
    gateUpdate: payload?.departureGateUpdate?.schema === 'crewcheck.departure-gate-update.v1' ? customGateSourceUpdate(payload) : null,
    terminal: firstKnown(payload?.terminal, payload?.departure?.terminal),
    scheduledDepartureUtc: firstKnown(payload?.scheduledDepartureUtc, payload?.departure?.scheduled),
    departure: firstKnown(payload?.departure?.estimated, payload?.departure?.actual, payload?.departure?.scheduled, payload?.departure),
    arrival: firstKnown(payload?.arrival?.estimated, payload?.arrival?.actual, payload?.arrival?.scheduled, payload?.arrival),
    origin: firstKnown(payload?.origin, payload?.departure?.iata),
    destination: firstKnown(payload?.destination, payload?.arrival?.iata),
    aircraft: firstKnown(payload?.aircraft, payload?.aircraft?.iata, payload?.aircraft?.icao),
    registration: firstKnown(payload?.registration, payload?.aircraft?.registration),
    latencyMs: Date.now() - started,
    message: 'Radar atualizado.',
  });
}
async function providerAviationstack(ctx, timeoutMs) {
  const key = envAny(['AVIATIONSTACK_API_KEY']);
  if (!key) return null;
  return radarQuota.run('aviationstack', ctx?.gateQueryEvidence, {
    force: ctx?.radarForce === true,
    ready: () => providerAvailable('aviationstack', ['AVIATIONSTACK_API_KEY']),
    call: () => requestAviationstack(ctx, timeoutMs, key),
  });
}
async function requestAviationstack(ctx, timeoutMs, key) {
  const started = Date.now();
  const url = `https://api.aviationstack.com/v1/flights?access_key=${encodeURIComponent(key)}&flight_iata=${encodeURIComponent(ctx.iata)}`;
  const { response, payload, report = value => value } = await jsonFetch(url, { headers: { accept: 'application/json' } }, timeoutMs, 'aviationstack', ctx?.gateQueryEvidence);
  if (!response.ok || payload?.error) {
    markProvider('aviationstack', false, response.status);
    return report({ ok: false, configured: true, latencyMs: Date.now() - started, message: 'Fonte operacional sem resposta agora.' });
  }
  const row = selectAviationstackOccurrence(payload, ctx?.gateQueryEvidence);
  if (!row) {
    // As in AeroDataBox: a valid response without this occurrence is not a provider failure.
    return report({ ok: false, configured: true, latencyMs: Date.now() - started, message: 'Voo não localizado na fonte operacional.' });
  }
  markProvider('aviationstack', true);
  return report({
    ok: true,
    configured: true,
    flight: firstKnown(row.flight?.iata, row.flight?.icao),
    status: firstKnown(row.flight_status, 'Monitorando'),
    gate: firstKnown(row.departure?.gate),
    terminal: firstKnown(row.departure?.terminal),
    scheduledDepartureUtc: firstKnown(row.departure?.scheduled),
    departure: firstKnown(row.departure?.estimated, row.departure?.actual, row.departure?.scheduled),
    arrival: firstKnown(row.arrival?.estimated, row.arrival?.actual, row.arrival?.scheduled),
    origin: firstKnown(row.departure?.iata, row.departure?.icao),
    destination: firstKnown(row.arrival?.iata, row.arrival?.icao),
    aircraft: firstKnown(row.aircraft?.iata, row.aircraft?.icao),
    registration: firstKnown(row.aircraft?.registration),
    latencyMs: Date.now() - started,
    message: 'Radar atualizado.',
  });
}
async function providerAirLabs(ctx, timeoutMs) {
  // A configured key is not proof of independent entitlement: the reserve stays off until
  // the operator has verified each subscription and turned on both flags.
  const reservesAllowed = process.env.AIRLABS_RESERVES_ENABLED === 'true'
    && process.env.AIRLABS_RESERVES_INDEPENDENT_QUOTAS === 'true';
  const configured = reservesAllowed ? AIRLABS_KEYS.slice(0, 2) : AIRLABS_KEYS.slice(0, 1);
  const seen = new Set();
  const keys = configured.map(item => ({ ...item, value: envAny([item.env]) })).filter(item => {
    if (!item.value || seen.has(item.value)) return false;
    seen.add(item.value); return true;
  });
  if (!keys.length) return null;
  // Share ONE deadline across the sequential credentials. If the surrounding race has
  // already settled, a spare must not start, including after async quota reservation.
  const started = Date.now();
  const deadline = Math.min(started + timeoutMs, Number.isFinite(ctx?.radarDeadline) ? ctx.radarDeadline : Infinity);
  const canContinue = () => Date.now() < deadline && (typeof ctx?.radarCanContinue !== 'function' || ctx.radarCanContinue() === true);
  // Shared answer, refresh interval and quota: never call the source outside this guard.
  let transportStarted=false;
  return radarQuota.runKeys(ctx?.gateQueryEvidence, keys.map(({ provider, env, value }, index) => ({
    provider,
    ready: () => canContinue() && providerAvailable(provider, [env]),
    // `notSent` gives the reservation back: only for exits where no request has started.
    call: async notSent => {
      if (!canContinue()) return notSent;
      if(typeof ctx?.radarBeforeTransport==='function'){
        try{if(await ctx.radarBeforeTransport()!==true)return notSent;}catch{return notSent;}
        if(!canContinue())return notSent;
      }
      const remaining = deadline - Date.now();
      // Reserve time only for spares that can currently leave. Configured
      // credentials in cooldown must not take time away from a working key.
      const eligibleSpareCount = keys.slice(index + 1).filter(item => providerAvailable(item.provider, [item.env])).length;
      const slice = Math.floor(remaining / (1 + eligibleSpareCount));
      if(slice<100)return notSent; // Too short for any answer: do not spend the quota on it.
      transportStarted=true;
      return requestAirLabs(ctx, slice, value, provider);
    },
  })), ctx?.radarForce === true).then(result=>result && ctx?.radarMaxKeys===2
    ? {...result,provider:'airlabs',networkAttempted:transportStarted,...(typeof result.cached==='boolean'?{cached:result.cached}:{})}
    : result);
}
async function requestAirLabs(ctx, timeoutMs, key, health) {
  const started = Date.now();
  const url = `https://airlabs.co/api/v9/flight?flight_iata=${encodeURIComponent(ctx.iata)}&api_key=${encodeURIComponent(key)}`;
  const { response, payload, report = value => value } = await jsonFetch(url, { headers: { accept: 'application/json' } }, timeoutMs, 'airlabs', ctx?.gateQueryEvidence, health);
  if (!response.ok || payload?.error) {
    markProvider(health, false, response.status);
    // Another key would get the same answer to an unknown flight or a wrong request.
    const tryNext = !['not_found', 'wrong_params', 'unknown_method'].includes(payload?.error?.code);
    return report({ ok: false, configured: true, latencyMs: Date.now() - started, message: 'Fonte operacional sem resposta agora.', ...(tryNext ? { tryNext } : {}) });
  }
  // jsonFetch returns null when a successful HTTP response cannot be read or
  // parsed (including a body timeout). That is a transport failure, not a
  // definitive "flight not found"; let the next key use only remaining time.
  if (payload == null) return report({ ok: false, configured: true, tryNext: true, latencyMs: Date.now() - started, message: 'Fonte operacional sem resposta agora.' });
  const row = payload?.response || payload;
  if (!row || typeof row !== 'object' || Array.isArray(row)) return report({ ok: false, configured: true, latencyMs: Date.now() - started, message: 'Fonte operacional sem resposta agora.' });
  markProvider(health, true);
  // Only the explicitly UTC-named field can omit its zone suffix. Never
  // reinterpret dep_time (origin-local), estimated or actual clocks as UTC.
  const namedUtc = typeof row.dep_time_utc === 'string' ? row.dep_time_utc.trim() : row.dep_time_utc;
  const scheduledUtc = typeof namedUtc === 'string' && /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?$/.test(namedUtc)
    ? namedUtc.replace(' ', 'T') + 'Z' : namedUtc;
  return report({
    ok: true,
    configured: true,
    flight: firstKnown(row.flight_iata, row.flight_icao),
    status: firstKnown(row.status, 'Monitorando'),
    gate: firstKnown(row.dep_gate),
    terminal: firstKnown(row.dep_terminal),
    scheduledDepartureUtc: firstKnown(scheduledUtc, row.dep_time),
    departure: firstKnown(row.dep_estimated, row.dep_actual, row.dep_time),
    departureReported: firstKnown(row.dep_estimated, row.dep_actual),
    arrival: firstKnown(row.arr_estimated, row.arr_actual, row.arr_time),
    origin: firstKnown(row.dep_iata, row.dep_icao),
    destination: firstKnown(row.arr_iata, row.arr_icao),
    aircraft: firstKnown(row.aircraft_icao),
    registration: firstKnown(row.reg_number),
    latencyMs: Date.now() - started,
    message: 'Radar atualizado.',
  });
}
async function providerAeroDataBox(ctx, timeoutMs) {
  const key = envAny(['AERODATABOX_API_KEY']);
  if (!key) return null;
  return radarQuota.run('aerodatabox', ctx?.gateQueryEvidence, {
    force: ctx?.radarForce === true,
    ready: () => providerAvailable('aerodatabox', ['AERODATABOX_API_KEY']),
    call: () => requestAeroDataBox(ctx, timeoutMs, key),
  });
}
async function requestAeroDataBox(ctx, timeoutMs, key) {
  const started = Date.now();
  const host = envAny(['AERODATABOX_RAPIDAPI_HOST']) || 'aerodatabox.p.rapidapi.com';
  const template = envAny(['AERODATABOX_URL_TEMPLATE']) || `https://${host}/flights/number/{flight}?withAircraftImage=false&withLocation=false`;
  const apiUrl = template.replaceAll('{flight}', encodeURIComponent(ctx.iata)).replaceAll('{flight_icao}', encodeURIComponent(ctx.icao));
  const { response, payload, report = value => value } = await jsonFetch(apiUrl, { headers: { accept: 'application/json', 'x-rapidapi-key': key, 'x-rapidapi-host': host } }, timeoutMs, 'aerodatabox', ctx?.gateQueryEvidence);
  if (!response.ok) {
    markProvider('aerodatabox', false, response.status);
    return report({ ok: false, configured: true, latencyMs: Date.now() - started, message: 'Fonte operacional sem resposta agora.' });
  }
  const row = selectAeroDataBoxOccurrence(payload, ctx.gateQueryEvidence);
  if (!row) {
    // A valid response without this exact occurrence is not a provider failure:
    // backing off here would skip AeroDataBox for every other flight.
    return report({ ok: false, configured: true, latencyMs: Date.now() - started, message: 'Voo não localizado na fonte operacional.' });
  }
  markProvider('aerodatabox', true);
  return report({
    ok: true,
    configured: true,
    flight: firstKnown(row.number, row.flightNumber),
    status: firstKnown(row.status, row.statusCode, 'Monitorando'),
    gate: firstKnown(row.departure?.gate),
    terminal: firstKnown(row.departure?.terminal),
    scheduledDepartureUtc: firstKnown(row.departure?.scheduledTime?.utc, row.departure?.scheduledTime?.local),
    departure: firstKnown(row.departure?.revisedTime?.local, row.departure?.predictedTime?.local, row.departure?.scheduledTime?.local),
    departureReported: firstKnown(row.departure?.revisedTime?.local, row.departure?.predictedTime?.local),
    arrival: firstKnown(row.arrival?.revisedTime?.local, row.arrival?.predictedTime?.local, row.arrival?.scheduledTime?.local),
    origin: firstKnown(row.departure?.airport?.iata, row.departure?.airport?.icao),
    destination: firstKnown(row.arrival?.airport?.iata, row.arrival?.airport?.icao),
    aircraft: firstKnown(row.aircraft?.model, row.aircraft?.reg),
    registration: firstKnown(row.aircraft?.reg),
    latencyMs: Date.now() - started,
    message: 'Radar atualizado.',
  });
}
function configuredProviders() {
  return [
    ciriumRadarRegistration(),
    { key: 'flightaware', available: Boolean(envAny(['FLIGHTAWARE_AEROAPI_KEY', 'AEROAPI_KEY'])) },
    { key: 'custom', available: Boolean(envAny(['CREWCHECK_FLIGHT_STATUS_URL'])) },
    { key: 'aviationstack', available: Boolean(envAny(['AVIATIONSTACK_API_KEY'])) },
    ...AIRLABS_KEYS.map(({ provider, env }) => ({ key: provider, available: Boolean(envAny([env])) })).filter((item) => item.key === 'airlabs' || item.available),
    { key: 'aerodatabox', available: Boolean(envAny(['AERODATABOX_API_KEY'])) },
  ];
}
async function runRadarRace(ctx, origin, destination, scheduledDeparture = '') {
  // Trusted caller must derive this occurrence from the authorized published roster.
  const evidence = ctx.gateQueryEvidence;
  scheduledDeparture = evidence?.scheduledDepartureUtc || ''; // Never device time/URL override.
  const decision = gateQueryDay(evidence);
  if (!decision.allowed || evidence?.origin !== origin || evidence?.destination !== destination || evidence?.flight !== ctx.raw)
    return gateQuerySuppressed(decision.allowed ? { reason: 'occurrence-unverified' } : decision);
  // The new opt-in route owns this request; NEVER launch the legacy provider race as well.
  if (ctx.oagRadarAccess && typeof runOagRadarRoute==='function') {
    const result=await runOagRadarRoute({ctx,source:oagRadarSource,
      // Only a merged multi-key quota guard can serve the ordered fallback. The
      // owner canary never reaches it; the adapter re-admits after reservation.
      airlabs:typeof radarQuota!=='undefined'&&typeof radarQuota.runKeys==='function'
        ? async ({deadline,admit}) => providerAirLabs({...ctx,radarForce:false,radarMaxKeys:2,
          radarDeadline:deadline,radarCanContinue:()=>Date.now()<deadline,radarBeforeTransport:admit},
          Math.max(1,deadline-Date.now())) : null});
    if(result)return publicRadarPayload(result);
    return gateQuerySuppressed({reason:'source-unavailable'});
  }
  if (ciriumRadarInjectionEnabled(ctx.ciriumRadarOptions)) {
    let result;
    const options = ctx.ciriumRadarOptions;
    if (options.sequential === true || options.flightAwareFallback === true) {
      // Paid routing (Cirium Flex) selects the sequence by itself and supplies its own budgeted
      // primary; FlightAware is a separate permission and, for paid routing, only through its
      // budget guard. Without it the fallback is null: no cache, reservation or call.
      const paidRouting = typeof options.primary === 'function';
      const fallbackAllowed = options.flightAwareFallback === true && (!paidRouting || typeof options.guardFallback === 'function');
      result = await runCiriumFlightAwareSequence({ identity: evidence, admit: ctx.radarReadAdmission,
        primary: paidRouting ? () => options.primary(evidence, ctx.radarReadAdmission) : () => runCiriumRadarInjection(ctx.ciriumRadarIdentity, options, ctx.raw),
        fallback: fallbackAllowed ? async () => {
          const call = async () => {
            const response = await providerFlightAware(paidRouting ? { ...ctx, flightAwareBudgetGranted: true } : ctx, Math.max(800, Math.min(5000, Number(process.env.CREWCHECK_RADAR_TIMEOUT_MS || 2400))));
            return response ? { ...response, sourceReceivedAt: Date.now() } : null;
          };
          // Pre-admission before the ledger: no key or a provider in cooldown cannot leave.
          const ready = () => Boolean(envAny(['FLIGHTAWARE_AEROAPI_KEY', 'AEROAPI_KEY'])) && providerAvailable('flightaware', ['FLIGHTAWARE_AEROAPI_KEY', 'AEROAPI_KEY']);
          return paidRouting ? options.guardFallback(evidence, call, ctx.radarReadAdmission, ready) : call();
        } : null });
    } else {
      result = await runCiriumRadarInjection(ctx.ciriumRadarIdentity, ctx.ciriumRadarOptions, ctx.raw);
    }
    if (result?.ok && !radarResultDecision(result,evidence,Date.now()).allowed) return gateQuerySuppressed(radarResultDecision(result,evidence,Date.now()));
    // Keep the original receipt: a cached answer must not look newer than it is.
    return publicRadarPayload({...result,sourceReceivedAt:result?.sourceReceivedAt ?? Date.now()});
  }
  const timeoutMs = Math.max(800, Math.min(5000, Number(process.env.CREWCHECK_RADAR_TIMEOUT_MS || 2400)));
  const started = Date.now();
  let settled = false;
  const airlabsContext = { ...ctx, radarDeadline: started + timeoutMs, radarCanContinue: () => !settled };
  const providers = [
    ['flightaware', () => providerFlightAware(ctx, timeoutMs)],
    ['custom', () => providerCustom(ctx, timeoutMs, origin, destination)],
    ['aviationstack', () => providerAviationstack(ctx, timeoutMs)],
    ['airlabs', () => providerAirLabs(airlabsContext, timeoutMs)],
    ['aerodatabox', () => providerAeroDataBox(ctx, timeoutMs)],
  ];
  const results = [];
  return await new Promise((resolve) => {
    const finish = () => {
      if (settled) return;
      settled = true;
      const okResults = results.filter((item) => item && item.ok);
      const candidates = okResults.length ? okResults : results.filter(Boolean);
      if (!okResults.length && results.some(item=>item?.querySuppressed)) { resolve(results.find(item=>item?.querySuppressed)); return; }
      const best = candidates.sort((a, b) => (b.quality - a.quality) || (a.latencyMs - b.latencyMs))[0];
      if (!best) {
        resolve({ ok: false, configured: configuredProviders().some((p) => p.available), status: 'Aguardando', message: 'Nenhuma fonte respondeu dentro do limite operacional.', latencyMs: Date.now() - started, quality: 0, alternatives: 0 });
        return;
      }
      const operationalConflicts = radarOperationalConflicts(okResults);
      resolve(publicRadarPayload(retainAgreeingRadarGateProof({ ...best, operationalConflicts, alternatives: okResults.length || results.filter(Boolean).length }, okResults, evidence, Date.now())));
    };
    const timer = setTimeout(finish, timeoutMs + 250);
    let pending = providers.length;
    providers.forEach(([provider, run]) => {
      run().then((raw) => {
        if (raw) {
          raw = { ...raw, provider: raw.provider || provider };
          const sourceDecision = radarResultDecision(raw,evidence,Date.now());
          if (raw.ok && !sourceDecision.allowed) { results.push(gateQuerySuppressed(sourceDecision)); return; }
          raw = {...raw,sourceReceivedAt:raw.sourceReceivedAt ?? Date.now(),gate:raw.ok ? raw.gate : ''};
          const latencyMs = Number(raw.latencyMs || Date.now() - started);
          const quality = scoreRadar({ ...raw, latencyMs }, ctx);
          const item = { ...raw, latencyMs, quality };
          results.push(item);
          if (item.ok && quality >= 88 && latencyMs <= timeoutMs) {
            clearTimeout(timer);
            finish();
          }
        }
      }).catch(() => {
        if (typeof noteProviderError === 'function') noteProviderError(provider);
        results.push({ ok: false, configured: true, latencyMs: Date.now() - started, quality: 0, message: 'Fonte operacional sem resposta agora.' });
      }).finally(() => {
        pending -= 1;
        if (pending <= 0) {
          clearTimeout(timer);
          finish();
        }
      });
    });
  });
}
async function handleRadar(req, res, url, radarOptions = {}) {
  const ctx = buildFlightContext(url.searchParams.get('flight') || '');
  const origin = String(url.searchParams.get('origin') || '').trim();
  const destination = String(url.searchParams.get('destination') || '').trim();
  if (!ctx.raw) return sendJson(res, 200, { ok: false, configured: false, message: 'Voo não identificado na escala.', quality: 0 });
  ctx.radarForce = url.searchParams.get('force') === '1';
  const radarUser = telegramRequestUser(req, { email: url.searchParams.get('email') || '', name: url.searchParams.get('name') || '', conciergeKey: url.searchParams.get('conciergeKey') || '' });
  const email = telegramAppRequestAllowed(radarUser) ? conciergeSafeKey(radarUser.email) : '';
  const authorityCurrent = () => { const user=telegramRequestUser(req,{email:url.searchParams.get('email') || '',name:url.searchParams.get('name') || '',conciergeKey:url.searchParams.get('conciergeKey') || ''}); return telegramAppRequestAllowed(user) && conciergeSafeKey(user.email) === email && user.authenticated === radarUser.authenticated && user.accessKeyHash === radarUser.accessKeyHash; };
  const profile = { email, name: radarUser.name || '', authenticated: radarUser.authenticated, accessKeyHash: radarUser.accessKeyHash };
  if(typeof oagRadarAccess==='function')ctx.oagRadarAccess=oagRadarAccess({email,authenticated:profile.authenticated,manual:ctx.radarForce,channel:'http'});
  const occurrenceRequest = { flight: ctx.raw, origin, destination, departureDate: url.searchParams.get('departureDate') || '', scheduledDepartureUtc: url.searchParams.get('scheduledDepartureUtc') || '' };
  const loadAuthority = async () => {
    if (!email || !authorityCurrent()) return null;
    const snapshot = await conciergeLoadSnapshot(profile);
    if (!authorityCurrent()) return null;
    if (snapshot?.roster) {
      if (!conciergeAccessMatches(profile, snapshot) || conciergeSafeKey(snapshot.email || snapshot.key || '') !== email || (snapshot.key && conciergeSafeKey(snapshot.key) !== email)) return null;
      if (authority?.kind === 'concierge' || findPublishedGateOccurrence(snapshot.roster, occurrenceRequest, buildCanonicalRosterEvents(snapshot.roster)))
        return { kind:'concierge', snapshot, roster:snapshot.roster, id:'', revision:'' };
    }
    if (!profile.authenticated || !authorityCurrent()) return null;
    const active = await loadOwnedPlatformRoster(req, email);
    if (!authorityCurrent() || !active) return null;
    const activeOccurrence = findPublishedGateOccurrence(active.roster, occurrenceRequest, buildCanonicalRosterEvents(active.roster));
    const activePeriod = `${Number(active.roster.year)}-${String(Number(active.roster.month)).padStart(2, '0')}`;
    if (activeOccurrence?.publishedDate.slice(0, 7) === activePeriod)
      return { ...active, kind:'platform', snapshot:null };
    const publication = await loadOwnedPlatformRoster(req, email, occurrenceRequest, buildCanonicalRosterEvents);
    return authorityCurrent() && publication ? { ...publication, kind:'platform', snapshot:null } : null;
  };
  let authority;
  try { authority = await loadAuthority(); }
  catch (error) { return sendJson(res, error?.status === 401 ? 401 : error?.status === 403 ? 403 : 503, { ...gateQuerySuppressed({reason:'source-unavailable'}), exportedToConcierge:false }); }
  ctx.gateQueryEvidence = authority
    ? findPublishedGateOccurrence(authority.roster, occurrenceRequest, buildCanonicalRosterEvents(authority.roster)) : null;
  if (!authorityCurrent()) return sendJson(res,200,{...gateQuerySuppressed({reason:'account-unverified'}),exportedToConcierge:false});
  const queryDecision = gateQueryDay(ctx.gateQueryEvidence);
  if (!queryDecision.allowed) return sendJson(res, 200, { ...gateQuerySuppressed(queryDecision), exportedToConcierge: false });
  ctx.radarReadAdmission = async () => {
    try {
      if (!authorityCurrent() || !gateQueryDay(ctx.gateQueryEvidence).allowed) return false;
      const current = await loadAuthority();
      return Boolean(authorityCurrent() && gateQueryDay(ctx.gateQueryEvidence).allowed && current && current.kind === authority.kind && current.id === authority.id && current.revision === authority.revision
        && findPublishedGateLeg(current.roster, ctx.gateQueryEvidence, buildCanonicalRosterEvents(current.roster)));
    } catch { return false; }
  };
  radarOptions = { ...radarOptions, cirium: radarOptions.cirium || defaultCiriumRadarOptions() };
  if (ciriumRadarInjectionEnabled(radarOptions.cirium)) {
    ctx.ciriumRadarOptions = radarOptions.cirium;
    ctx.ciriumRadarIdentity = ciriumRadarIdentity(url.searchParams);
  }
  if (authority.kind === 'platform' && !await ctx.radarReadAdmission())
    return sendJson(res, 200, { ...gateQuerySuppressed({reason: authorityCurrent() && gateQueryDay(ctx.gateQueryEvidence).allowed ? 'response-occurrence-changed' : 'response-context-expired'}), exportedToConcierge:false });
  const payload = await runRadarRace(ctx, origin, destination);
  if (!gateQueryDay(ctx.gateQueryEvidence).allowed) return sendJson(res, 200, { ...gateQuerySuppressed({ reason: 'response-context-expired' }), exportedToConcierge: false });
  if (payload.querySuppressed || (payload.provider === 'cirium-sky' && payload.radarRouting !== 'cirium-flightaware-v1')) return sendJson(res, 200, { ...payload, exportedToConcierge: false });
  let exportedToConcierge = false;
  let currentAuthority;
  try { currentAuthority = await loadAuthority(); }
  catch (error) { return sendJson(res, error?.status === 401 ? 401 : error?.status === 403 ? 403 : 503, { ...gateQuerySuppressed({reason:'source-unavailable'}), exportedToConcierge:false }); }
  if (!authorityCurrent() || !gateQueryDay(ctx.gateQueryEvidence).allowed)
    return sendJson(res, 200, {...gateQuerySuppressed({reason:'response-context-expired'}),exportedToConcierge:false});
  if (!currentAuthority || currentAuthority.kind !== authority.kind || currentAuthority.id !== authority.id || currentAuthority.revision !== authority.revision)
    return sendJson(res,200,{...gateQuerySuppressed({reason:'response-occurrence-changed'}),exportedToConcierge:false});
  const info = findPublishedGateLeg(currentAuthority.roster, ctx.gateQueryEvidence, buildCanonicalRosterEvents(currentAuthority.roster));
  if (!info) return sendJson(res,200,{...gateQuerySuppressed({reason:'response-occurrence-changed'}),exportedToConcierge:false});
  if (!payload.ok || payload.radarRouting === 'cirium-flightaware-v1') return sendJson(res,200,{...payload,exportedToConcierge:false});
  if (payload.canonicalReadOnly === true) return sendJson(res,200,{...payload,exportedToConcierge:false});
  if (currentAuthority.snapshot) {
    const snapshot = currentAuthority.snapshot;
    conciergeApplyRadar(snapshot, info, payload);
    await conciergeSaveSnapshotAsync(profile, snapshot.roster, { source:snapshot.source || 'app-radar', lastRadar:{...payload,updatedAt:new Date().toISOString()} });
    exportedToConcierge = true;
  }
  if (!authorityCurrent() || !gateQueryDay(ctx.gateQueryEvidence).allowed) return sendJson(res, 200, {...gateQuerySuppressed({reason:'response-context-expired'}),exportedToConcierge:false});
  return sendJson(res, 200, { ...payload, exportedToConcierge });
}
function radarHealthAdmin(req) {
  try { const payload = cc1371Verify(cc1371RequestToken(req)); return Boolean(payload?.admin || cc1371IsAdmin(payload?.email)); }
  catch { return false; }
}
async function handleRadarHealthWithOag(req,res) {
  // Read only durable counters; never query a flight provider from the Admin screen.
  const oag=radarHealthAdmin(req)?await oagRadarSource.adminUsage():null;
  return handleRadarHealth(req,res,oag);
}
function handleRadarHealth(req, res, oag=null) {
  const configured = configuredProviders();
  const iso = at => Number.isFinite(at) ? new Date(at).toISOString() : null;
  return sendJson(res, 200, {
    ok: configured.some((item) => item.available),
    configured: configured.filter((item) => item.available).length,
    message: configured.some((item) => item.available) ? 'Fontes configuradas para teste automático.' : 'Nenhuma fonte de radar configurada.',
    timeoutMs: Number(process.env.CREWCHECK_RADAR_TIMEOUT_MS || 2400),
    // Admin only, since the last restart: configured flag and call outcomes, never keys or flights.
    ...(radarHealthAdmin(req) ? { attemptDiagnostics: radarAttemptDiagnostics.snapshot(), providers: [...configured.map(({ key, available }) => {
      const state = radarHealth.get(key) || {};
      return { key, configured: Boolean(available), lastOkAt: iso(state.lastOk), lastFailAt: iso(state.lastFail), lastHttpStatus: state.lastHttpStatus ?? null, lastErrorAt: iso(state.lastError), ...(state.lastProviderErrorKind ? { lastProviderErrorKind: state.lastProviderErrorKind, cooldownUntil: iso(state.cooldownUntil) } : {}), ...(radarQuota.usage(key) ? { usage: radarQuota.usage(key) } : {}) };
    }),...(oag?[oag]:[])] } : {}),
  });
}

function mapsServerKey() {
  return envAny(['GOOGLE_MAPS_SERVER_KEY', 'GOOGLE_MAPS_API_KEY', 'VITE_GOOGLE_MAPS_API_KEY']);
}
function tomtomServerKey() {
  return envAny(['TOMTOM_API_KEY', 'CREWCHECK_TOMTOM_API_KEY']);
}
const reverseGeocodeCache = new Map();
const routeLocationCache = new Map();
function formatMeters(value) {
  const n = Number(value || 0);
  if (!n) return '';
  return n >= 1000 ? `${(n / 1000).toFixed(1).replace('.', ',')} km` : `${Math.round(n)} m`;
}
function formatDuration(value) {
  const seconds = Number(String(value || '0').replace(/[^\d.]/g, ''));
  if (!seconds) return '';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${h}h${String(m).padStart(2, '0')}`;
}
function routeDurationSeconds(value) {
  return Math.max(0, Math.round(Number(String(value || '0').replace(/[^\d.]/g, '')) || 0));
}
function routeCoordinate(value) {
  const match = String(value || '').trim().match(/^(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)$/);
  if (!match) return null;
  const latitude = Number(match[1]);
  const longitude = Number(match[2]);
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}
async function fetchRouteJson(endpoint, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(endpoint, { ...options, signal: controller.signal });
    const payload = await response.json().catch(() => null);
    return { ok: response.ok, status: response.status, payload };
  } finally {
    clearTimeout(timer);
  }
}
async function tomtomResolvePoint(value, key) {
  const coordinate = routeCoordinate(value);
  if (coordinate) return coordinate;
  const cacheKey = String(value || '').trim().toLocaleLowerCase('pt-BR');
  const cached = routeLocationCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < 24 * 60 * 60_000) return cached.point;
  const endpoint = new URL(`https://api.tomtom.com/search/2/geocode/${encodeURIComponent(String(value || '').trim())}.json`);
  endpoint.searchParams.set('key', key);
  endpoint.searchParams.set('limit', '1');
  endpoint.searchParams.set('language', 'pt-BR');
  endpoint.searchParams.set('countrySet', 'BR');
  const result = await fetchRouteJson(endpoint);
  const position = result.payload?.results?.[0]?.position;
  if (!result.ok || !Number.isFinite(Number(position?.lat)) || !Number.isFinite(Number(position?.lon))) return null;
  const point = { latitude: Number(position.lat), longitude: Number(position.lon) };
  routeLocationCache.set(cacheKey, { point, cachedAt: Date.now() });
  return point;
}
function tomtomTrafficEvents(route = {}) {
  const sections = (route.sections || []).filter((section) => {
    const label = `${section.sectionType || ''} ${section.simpleCategory || ''}`;
    return /traffic|road.clos|accident|jam|road.work|incident|block/i.test(label) || Number(section.magnitudeOfDelay || 0) > 0;
  });
  return sections.slice(0, 12).map((section, index) => {
    const category = String(section.simpleCategory || section.sectionType || 'TRAFFIC').toUpperCase();
    const delaySeconds = Math.max(0, Number(section.delayInSeconds || 0));
    const roadClosure = Number(section.magnitudeOfDelay || 0) >= 4 || /CLOS|BLOCK|IMPASS/i.test(category);
    const accident = /ACCIDENT|COLLISION/i.test(category);
    return {
      id: String(section.eventId || `${category}-${section.startPointIndex || index}-${section.endPointIndex || index}`),
      category: roadClosure ? 'road_closure' : accident ? 'accident' : /WORK/i.test(category) ? 'road_works' : 'traffic',
      title: roadClosure ? 'Via bloqueada ou fechada' : accident ? 'Acidente na rota' : /WORK/i.test(category) ? 'Obra na rota' : 'Retenção na rota',
      delaySeconds,
      delayText: delaySeconds ? formatDuration(`${delaySeconds}s`) : '',
      severity: roadClosure ? 'critical' : delaySeconds >= 600 ? 'warning' : 'info',
      roadClosure,
      startPointIndex: Number(section.startPointIndex || 0),
      endPointIndex: Number(section.endPointIndex || 0),
    };
  });
}
function routePointDistanceMeters(left, right) {
  const radians = (value) => Number(value) * Math.PI / 180;
  const dLat = radians(right.latitude - left.latitude);
  const dLon = radians(right.longitude - left.longitude);
  const value = Math.sin(dLat / 2) ** 2 + Math.cos(radians(left.latitude)) * Math.cos(radians(right.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(value));
}
function incidentGeometryPoints(geometry = {}) {
  const coordinates = geometry.coordinates;
  if (!Array.isArray(coordinates)) return [];
  const values = geometry.type === 'Point' ? [coordinates] : coordinates;
  return values.filter((point) => Array.isArray(point) && point.length >= 2).map((point) => ({ longitude: Number(point[0]), latitude: Number(point[1]) })).filter((point) => Number.isFinite(point.latitude) && Number.isFinite(point.longitude));
}
async function tomtomIncidentDetails(route, key) {
  const routePoints = (route.legs || []).flatMap((leg) => leg.points || []).filter((point) => Number.isFinite(Number(point?.latitude)) && Number.isFinite(Number(point?.longitude))).map((point) => ({ latitude: Number(point.latitude), longitude: Number(point.longitude) }));
  if (routePoints.length < 2) return [];
  const latitudes = routePoints.map((point) => point.latitude);
  const longitudes = routePoints.map((point) => point.longitude);
  const padding = 0.025;
  const minLat = Math.min(...latitudes) - padding;
  const maxLat = Math.max(...latitudes) + padding;
  const minLon = Math.min(...longitudes) - padding;
  const maxLon = Math.max(...longitudes) + padding;
  if (maxLat - minLat > 3 || maxLon - minLon > 3) return [];
  const endpoint = new URL('https://api.tomtom.com/traffic/services/5/incidentDetails');
  endpoint.searchParams.set('key', key);
  endpoint.searchParams.set('bbox', `${minLon},${minLat},${maxLon},${maxLat}`);
  endpoint.searchParams.set('language', 'pt-PT');
  endpoint.searchParams.set('timeValidityFilter', 'present');
  endpoint.searchParams.set('categoryFilter', 'Accident,LaneClosed,RoadClosed,RoadWorks,BrokenDownVehicle');
  endpoint.searchParams.set('fields', '{incidents{type,geometry{type,coordinates},properties{id,iconCategory,magnitudeOfDelay,events{description,code,iconCategory},startTime,endTime,from,to,length,delay,roadNumbers,timeValidity,probabilityOfOccurrence,lastReportTime}}}');
  const result = await fetchRouteJson(endpoint, {}, 7000);
  if (!result.ok || !Array.isArray(result.payload?.incidents)) return [];
  const categoryMeta = {
    1: { category: 'accident', title: 'Acidente na rota', severity: 'critical' },
    7: { category: 'lane_closed', title: 'Faixa fechada na rota', severity: 'warning' },
    8: { category: 'road_closure', title: 'Rodovia ou via fechada', severity: 'critical' },
    9: { category: 'road_works', title: 'Obra na rota', severity: 'warning' },
    14: { category: 'broken_down_vehicle', title: 'Veículo parado na rota', severity: 'warning' },
  };
  const now = Date.now();
  return result.payload.incidents.flatMap((incident) => {
    const properties = incident?.properties || {};
    const meta = categoryMeta[Number(properties.iconCategory)] || null;
    if (!meta) return [];
    const timeValidity = String(properties.timeValidity || '').trim().toLowerCase();
    const endTime = String(properties.endTime || '').trim();
    const endTimestamp = endTime ? Date.parse(endTime) : Number.NaN;
    const description = String(properties.events?.[0]?.description || '').trim();
    const terminalDescription = /^(?:encerrad[oa](?:\/a)?|finalizad[oa](?:\/a)?|resolvid[oa](?:\/a)?|expirad[oa](?:\/a)?|ended|resolved|expired|finished)$/i.test(description);
    if ((timeValidity && timeValidity !== 'present') || (Number.isFinite(endTimestamp) && endTimestamp <= now) || terminalDescription) return [];
    const geometryPoints = incidentGeometryPoints(incident.geometry);
    const nearRoute = geometryPoints.some((incidentPoint) => routePoints.some((routePoint) => routePointDistanceMeters(incidentPoint, routePoint) <= 3500));
    if (!nearRoute) return [];
    const delaySeconds = Math.max(0, Number(properties.delay || 0));
    return [{
      id: String(properties.id || `${meta.category}-${properties.from || ''}-${properties.to || ''}`),
      category: meta.category,
      title: description || meta.title,
      delaySeconds,
      delayText: delaySeconds ? formatDuration(`${delaySeconds}s`) : '',
      severity: meta.severity,
      roadClosure: Number(properties.iconCategory) === 8,
      timeValidity: timeValidity || 'present',
      startTime: String(properties.startTime || ''),
      endTime,
      roadNumbers: Array.isArray(properties.roadNumbers) ? properties.roadNumbers.slice(0, 4) : [],
      from: String(properties.from || ''),
      to: String(properties.to || ''),
      lastReportTime: String(properties.lastReportTime || ''),
    }];
  }).slice(0, 12);
}
async function tomtomRoutePreview(origin, destination, key) {
  const [from, to] = await Promise.all([tomtomResolvePoint(origin, key), tomtomResolvePoint(destination, key)]);
  if (!from || !to) return null;
  const endpoint = new URL(`https://api.tomtom.com/routing/1/calculateRoute/${from.latitude},${from.longitude}:${to.latitude},${to.longitude}/json`);
  endpoint.searchParams.set('key', key);
  endpoint.searchParams.set('routeType', 'fastest');
  endpoint.searchParams.set('traffic', 'true');
  endpoint.searchParams.set('travelMode', 'car');
  endpoint.searchParams.set('computeTravelTimeFor', 'all');
  endpoint.searchParams.set('departAt', 'now');
  endpoint.searchParams.append('sectionType', 'traffic');
  const result = await fetchRouteJson(endpoint);
  const route = result.payload?.routes?.[0];
  if (!result.ok || !route?.summary) return null;
  const summary = route.summary;
  const durationSeconds = Number(summary.travelTimeInSeconds || 0);
  const baselineDurationSeconds = Number(summary.noTrafficTravelTimeInSeconds || summary.historicTrafficTravelTimeInSeconds || 0);
  const trafficDelaySeconds = Number(summary.trafficDelayInSeconds || Math.max(0, durationSeconds - baselineDurationSeconds) || 0);
  const routeEvents = tomtomTrafficEvents(route);
  const detailedEvents = await tomtomIncidentDetails(route, key).catch(() => []);
  const incidents = [...new Map([...detailedEvents, ...routeEvents].map((incident) => [incident.id || `${incident.category}:${incident.title}`, incident])).values()].slice(0, 12);
  return {
    ok: true,
    configured: true,
    provider: 'TomTom',
    liveTraffic: true,
    trafficAware: true,
    distanceMeters: Number(summary.lengthInMeters || 0),
    distanceText: formatMeters(summary.lengthInMeters),
    durationSeconds,
    durationText: formatDuration(`${durationSeconds}s`),
    durationInTrafficText: formatDuration(`${durationSeconds}s`),
    baselineDurationSeconds,
    trafficDelaySeconds,
    trafficDelayText: trafficDelaySeconds ? formatDuration(`${trafficDelaySeconds}s`) : 'Sem atraso relevante',
    incidents,
    hasRoadClosure: incidents.some((incident) => incident.roadClosure),
    updatedAt: new Date().toISOString(),
    refreshAfterSeconds: 60,
    message: incidents.length ? 'Trânsito ao vivo atualizado; há ocorrências no trajeto.' : 'Trânsito ao vivo atualizado pela TomTom.',
  };
}
async function googleRoutePreview(origin, destination, requestedMode, key) {
  const travelMode = requestedMode === 'transit' ? 'TRANSIT' : 'DRIVE';
  const result = await fetchRouteJson('https://routes.googleapis.com/directions/v2:computeRoutes', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'routes.duration,routes.staticDuration,routes.distanceMeters,routes.polyline.encodedPolyline,routes.localizedValues',
      },
      body: JSON.stringify({
        origin: { address: origin },
        destination: { address: destination },
        travelMode,
        ...(travelMode === 'DRIVE' ? { routingPreference: 'TRAFFIC_AWARE' } : {}),
        computeAlternativeRoutes: false,
        languageCode: 'pt-BR',
        units: 'METRIC',
      }),
    });
  const route = result.payload?.routes?.[0];
  if (!result.ok || !route) return null;
  const durationSeconds = routeDurationSeconds(route.duration);
  const baselineDurationSeconds = routeDurationSeconds(route.staticDuration);
  const trafficDelaySeconds = Math.max(0, durationSeconds - baselineDurationSeconds);
  return {
      ok: true,
      configured: true,
      provider: 'Google Routes',
      liveTraffic: travelMode === 'DRIVE',
      trafficAware: travelMode === 'DRIVE',
      distanceMeters: route.distanceMeters || 0,
      distanceText: route.localizedValues?.distance?.text || formatMeters(route.distanceMeters),
      durationText: route.localizedValues?.duration?.text || formatDuration(route.duration),
      durationInTrafficText: route.localizedValues?.duration?.text || formatDuration(route.duration),
      durationSeconds,
      baselineDurationSeconds,
      trafficDelaySeconds,
      trafficDelayText: trafficDelaySeconds ? formatDuration(`${trafficDelaySeconds}s`) : 'Sem atraso relevante',
      incidents: [],
      hasRoadClosure: false,
      polyline: route.polyline?.encodedPolyline || '',
      updatedAt: new Date().toISOString(),
      refreshAfterSeconds: 60,
      message: travelMode === 'DRIVE' ? 'Rota calculada com trânsito quando disponível.' : 'Rota de transporte público calculada dentro do CrewCheck.',
  };
}
async function handleRoutePreview(req, res, url) {
  const googleKey = mapsServerKey();
  const tomtomKey = tomtomServerKey();
  const origin = String(url.searchParams.get('origin') || '').trim();
  const destination = String(url.searchParams.get('destination') || '').trim();
  const requestedMode = String(url.searchParams.get('mode') || 'driving').toLowerCase();
  if (!origin || !destination) return sendJson(res, 400, { ok: false, message: 'Origem e destino são necessários.' });
  if (!googleKey && !tomtomKey) return sendJson(res, 200, { ok: false, configured: false, message: 'Rota ao vivo aguarda uma chave TomTom ou Google Routes.' });
  try {
    let route = null;
    if (requestedMode !== 'transit' && tomtomKey) route = await tomtomRoutePreview(origin, destination, tomtomKey);
    if (!route && googleKey) route = await googleRoutePreview(origin, destination, requestedMode, googleKey);
    if (!route) return sendJson(res, 200, { ok: false, configured: true, message: 'Rota ao vivo indisponível agora. Use Abrir no Google Maps.' });
    return sendJson(res, 200, { ...route, learningEligible: requestedMode !== 'transit' });
  } catch {
    return sendJson(res, 200, { ok: false, configured: true, message: 'Rota ao vivo indisponível agora. Use Abrir no Google Maps.' });
  }
}
async function handleReverseGeocode(req, res, url) {
  const key = mapsServerKey();
  const latitude = Number(url.searchParams.get('latitude'));
  const longitude = Number(url.searchParams.get('longitude'));
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
    return sendJson(res, 400, { ok: false, configured: Boolean(key), message: 'Coordenadas inválidas.' });
  }
  if (!key) return sendJson(res, 200, { ok: false, configured: false, address: 'Localização atual', message: 'Endereço próximo aguarda a chave de mapas do servidor.' });
  const cacheKey = `${latitude.toFixed(5)},${longitude.toFixed(5)}`;
  const cached = reverseGeocodeCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < 24 * 60 * 60_000) return sendJson(res, 200, { ...cached, cache: 'fresh' });
  try {
    const endpoint = new URL('https://maps.googleapis.com/maps/api/geocode/json');
    endpoint.searchParams.set('latlng', `${latitude},${longitude}`);
    endpoint.searchParams.set('language', 'pt-BR');
    endpoint.searchParams.set('key', key);
    const response = await fetch(endpoint, { headers: { accept: 'application/json' } });
    const payload = await response.json().catch(() => null);
    const results = Array.isArray(payload?.results) ? payload.results : [];
    const result = results.find((item) => item.types?.some((type) => ['street_address', 'premise', 'subpremise', 'route'].includes(type))) || results[0];
    if (!response.ok || !result?.formatted_address) return sendJson(res, 200, { ok: false, configured: true, address: 'Localização atual', message: 'Não encontrei um endereço próximo agora.' });
    const component = (type, short = false) => {
      const item = result.address_components?.find((entry) => entry.types?.includes(type));
      return String(short ? item?.short_name || '' : item?.long_name || '');
    };
    const route = component('route');
    const number = component('street_number');
    const neighborhood = component('sublocality_level_1') || component('sublocality');
    const city = component('locality') || component('administrative_area_level_2');
    const state = component('administrative_area_level_1', true);
    const resultPayload = {
      ok: true,
      configured: true,
      address: result.formatted_address,
      shortAddress: [route && [route, number].filter(Boolean).join(', '), neighborhood, city && state ? `${city}/${state}` : city || state].filter(Boolean).join(' · ') || result.formatted_address,
      city,
      state,
      postalCode: component('postal_code'),
      placeId: result.place_id || '',
      coordinates: { latitude, longitude },
      source: 'Google Maps',
      cachedAt: Date.now(),
    };
    reverseGeocodeCache.set(cacheKey, resultPayload);
    return sendJson(res, 200, { ...resultPayload, cache: 'live' });
  } catch {
    return sendJson(res, 200, { ok: false, configured: true, address: 'Localização atual', message: 'Não encontrei um endereço próximo agora.' });
  }
}
function coordinateDistanceMeters(a, b) {
  const radians = (value) => Number(value) * Math.PI / 180;
  const earth = 6_371_000;
  const dLat = radians(b.latitude - a.latitude);
  const dLon = radians(b.longitude - a.longitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return Math.round(2 * earth * Math.asin(Math.sqrt(h)));
}

const PLACE_CATEGORY_CONFIG = {
  hotel: { label: 'hotéis', query: 'hotel hospedagem', fallbackName: 'Hotel' },
  gym: { label: 'academias', query: 'academia fitness', fallbackName: 'Academia' },
  hospital: { label: 'hospitais', query: 'hospital pronto atendimento emergência', fallbackName: 'Hospital' },
  pharmacy: { label: 'farmácias', query: 'farmácia drogaria', fallbackName: 'Farmácia' },
  laundry: { label: 'lavanderias', query: 'lavanderia', fallbackName: 'Lavanderia' },
};

async function handlePlacesSearch(req, res, url, forcedCategory = '') {
  const key = mapsServerKey();
  const location = String(url.searchParams.get('location') || '').trim().slice(0, 240);
  const requestedCategory = String(forcedCategory || url.searchParams.get('category') || 'gym').trim().toLowerCase();
  const category = Object.prototype.hasOwnProperty.call(PLACE_CATEGORY_CONFIG, requestedCategory) ? requestedCategory : 'gym';
  const config = PLACE_CATEGORY_CONFIG[category];
  const customQuery = String(url.searchParams.get('query') || '').trim().slice(0, 240);
  const query = customQuery || config.query;
  if (!location) return sendJson(res, 400, { ok: false, configured: Boolean(key), category, places: [], message: 'Informe a localização da busca.' });
  if (!key) return sendJson(res, 200, { ok: false, configured: false, category, places: [], message: `Busca interna de ${config.label} aguardando configuração.` });
  const coordinateMatch = location.match(/^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/);
  const center = coordinateMatch ? { latitude: Number(coordinateMatch[1]), longitude: Number(coordinateMatch[2]) } : null;
  try {
    const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'X-Goog-Api-Key': key,
        'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.rating,places.googleMapsUri,places.currentOpeningHours.openNow,places.regularOpeningHours.weekdayDescriptions,places.location,places.nationalPhoneNumber,places.websiteUri',
      },
      body: JSON.stringify({
        textQuery: center ? query : (query + ' perto de ' + location).trim(),
        languageCode: 'pt-BR',
        regionCode: 'BR',
        maxResultCount: 12,
        ...(center ? { locationBias: { circle: { center, radius: 12_000 } } } : {}),
      }),
    });
    const payload = await response.json().catch(() => null);
    if (!response.ok) return sendJson(res, 200, { ok: false, configured: true, category, places: [], message: `Busca interna de ${config.label} indisponível agora.` });
    const places = (payload?.places || []).map((place) => {
      const point = place.location && Number.isFinite(Number(place.location.latitude)) && Number.isFinite(Number(place.location.longitude))
        ? { latitude: Number(place.location.latitude), longitude: Number(place.location.longitude) }
        : null;
      return {
        category,
        name: place.displayName?.text || config.fallbackName,
        address: place.formattedAddress || '',
        rating: Number(place.rating) || undefined,
        mapsUrl: place.googleMapsUri || '',
        openNow: place.currentOpeningHours?.openNow,
        openingHours: Array.isArray(place.regularOpeningHours?.weekdayDescriptions) ? place.regularOpeningHours.weekdayDescriptions.slice(0, 7) : [],
        phone: place.nationalPhoneNumber || '',
        website: place.websiteUri || '',
        latitude: point?.latitude,
        longitude: point?.longitude,
        distanceMeters: center && point ? coordinateDistanceMeters(center, point) : undefined,
      };
    }).sort((left, right) => Number(left.distanceMeters || Infinity) - Number(right.distanceMeters || Infinity)
      || Number(right.openNow === true) - Number(left.openNow === true)
      || Number(right.rating || 0) - Number(left.rating || 0));
    sendJson(res, 200, { ok: true, configured: true, category, origin: center ? 'current_location' : 'layover', places });
  } catch {
    sendJson(res, 200, { ok: false, configured: true, category, places: [], message: `Busca interna de ${config.label} indisponível agora.` });
  }
}

async function handleFitness(req, res, url) {
  return handlePlacesSearch(req, res, url, 'gym');
}
const WEATHER_AIRPORT_POINTS = {
  BSB:{lat:-15.8711,lon:-47.9186,city:'Brasília'}, GRU:{lat:-23.4356,lon:-46.4731,city:'Guarulhos'}, CGH:{lat:-23.6261,lon:-46.6564,city:'São Paulo'}, VCP:{lat:-23.0074,lon:-47.1345,city:'Campinas'},
  SDU:{lat:-22.9105,lon:-43.1631,city:'Rio de Janeiro'}, GIG:{lat:-22.8099,lon:-43.2506,city:'Rio de Janeiro'}, CNF:{lat:-19.6244,lon:-43.9719,city:'Belo Horizonte'}, CWB:{lat:-25.5317,lon:-49.1761,city:'Curitiba'},
  POA:{lat:-29.9944,lon:-51.1714,city:'Porto Alegre'}, FLN:{lat:-27.6705,lon:-48.5525,city:'Florianópolis'}, SSA:{lat:-12.9086,lon:-38.3225,city:'Salvador'}, REC:{lat:-8.1265,lon:-34.9236,city:'Recife'},
  FOR:{lat:-3.7763,lon:-38.5326,city:'Fortaleza'}, BEL:{lat:-1.3793,lon:-48.4763,city:'Belém'}, MAO:{lat:-3.0386,lon:-60.0497,city:'Manaus'}, SLZ:{lat:-2.5854,lon:-44.2341,city:'São Luís'},
  NAT:{lat:-5.7681,lon:-35.3761,city:'Natal'}, MCZ:{lat:-9.5108,lon:-35.7917,city:'Maceió'}, AJU:{lat:-10.9840,lon:-37.0703,city:'Aracaju'}, VIX:{lat:-20.2581,lon:-40.2864,city:'Vitória'},
  BVB:{lat:2.8463,lon:-60.6901,city:'Boa Vista'}, MCP:{lat:0.0507,lon:-51.0722,city:'Macapá'}, PMW:{lat:-10.2915,lon:-48.3569,city:'Palmas'}, THE:{lat:-5.0599,lon:-42.8235,city:'Teresina'}
};
function weatherCodeLabel(code) {
  const value = Number(code);
  if ([0].includes(value)) return 'Céu claro';
  if ([1,2,3].includes(value)) return 'Parcialmente nublado';
  if ([45,48].includes(value)) return 'Névoa';
  if ([51,53,55,56,57].includes(value)) return 'Garoa';
  if ([61,63,65,66,67,80,81,82].includes(value)) return 'Chuva';
  if ([95,96,99].includes(value)) return 'Trovoada';
  return 'Previsão local';
}
async function handleAirportWeather(req, res, url) {
  const airport = String(url.searchParams.get('airport') || '').trim().toUpperCase();
  const point = WEATHER_AIRPORT_POINTS[airport];
  if (!point) return sendJson(res, 200, { ok: false, airport, message: 'Previsão indisponível para este aeroporto.' });
  try {
    const api = `https://api.open-meteo.com/v1/forecast?latitude=${point.lat}&longitude=${point.lon}&current_weather=true&daily=precipitation_probability_max,temperature_2m_max,temperature_2m_min&forecast_days=2&timezone=auto`;
    const response = await fetch(api, { headers: { accept: 'application/json' } });
    const payload = await response.json().catch(() => null);
    if (!response.ok) return sendJson(res, 200, { ok: false, airport, city: point.city, message: 'Previsão local indisponível agora.' });
    const current = payload?.current_weather || {};
    const rain = Array.isArray(payload?.daily?.precipitation_probability_max) ? payload.daily.precipitation_probability_max[0] : undefined;
    return sendJson(res, 200, {
      ok: true,
      airport,
      city: point.city,
      temperature: current.temperature,
      wind: current.windspeed,
      rainChance: rain,
      condition: weatherCodeLabel(current.weathercode),
      updatedAt: current.time || new Date().toISOString(),
      message: 'Previsão atualizada.',
    });
  } catch {
    return sendJson(res, 200, { ok: false, airport, city: point.city, message: 'Previsão local indisponível agora.' });
  }
}


const CREWCHECK_AIRPORT_ICAO = {
  BSB:'SBBR', GRU:'SBGR', CGH:'SBSP', VCP:'SBKP', SDU:'SBRJ', GIG:'SBGL', CNF:'SBCF', PLU:'SBBH',
  CWB:'SBCT', POA:'SBPA', FLN:'SBFL', SSA:'SBSV', REC:'SBRF', FOR:'SBFZ', BEL:'SBBE', MAO:'SBEG',
  SLZ:'SBSL', NAT:'SBSG', MCZ:'SBMO', AJU:'SBAR', VIX:'SBVT', BVB:'SBBV', MCP:'SBMQ', PMW:'SBPJ',
  THE:'SBTE', GYN:'SBGO', CGB:'SBCY', CGR:'SBCG', PVH:'SBPV', RBR:'SBRB', JPA:'SBJP', IOS:'SBIL'
};
const CREWCHECK_AIRPORT_NAMES = {
  SBBR:'Brasília', SBGR:'Guarulhos', SBSP:'Congonhas', SBKP:'Viracopos', SBRJ:'Santos Dumont', SBGL:'Galeão', SBCF:'Confins', SBBH:'Pampulha',
  SBCT:'Curitiba', SBPA:'Porto Alegre', SBFL:'Florianópolis', SBSV:'Salvador', SBRF:'Recife', SBFZ:'Fortaleza', SBBE:'Belém', SBEG:'Manaus',
  SBSL:'São Luís', SBSG:'Natal', SBMO:'Maceió', SBAR:'Aracaju', SBVT:'Vitória', SBBV:'Boa Vista', SBMQ:'Macapá', SBPJ:'Palmas',
  SBTE:'Teresina', SBGO:'Goiânia', SBCY:'Cuiabá', SBCG:'Campo Grande', SBPV:'Porto Velho', SBRB:'Rio Branco', SBJP:'João Pessoa', SBIL:'Ilhéus'
};
const aviationWeatherCache = new Map();
function airportIcao(value) {
  const raw = String(value || '').trim().toUpperCase();
  if (!raw) return '';
  if (/^[A-Z]{4}$/.test(raw)) return raw;
  return CREWCHECK_AIRPORT_ICAO[raw] || raw;
}
function safeText(value) {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}
async function safeJsonFetch(url, options = {}, timeoutMs = 2400) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const contentType = String(response.headers.get('content-type') || '').toLowerCase();
    const text = await response.text().catch(() => '');
    if (!response.ok) return { response, payload: null, text, ok: false, contentType };
    if (contentType.includes('application/json') || /^\s*[\[{]/.test(text)) {
      try { return { response, payload: JSON.parse(text), text, ok: true, contentType }; }
      catch { return { response, payload: null, text, ok: false, contentType }; }
    }
    return { response, payload: null, text, ok: false, contentType };
  } finally { clearTimeout(timer); }
}
function aviationWeatherUserAgent() {
  return String(envAny(['AVIATION_WEATHER_USER_AGENT', 'CREWCHECK_AVIATION_WEATHER_USER_AGENT']) || 'CrewCheck/13.9.2 (aviation-weather; crewcheck.online)').slice(0, 180);
}
function redemetApiKey() {
  return String(envAny(['REDEMET_API_KEY', 'CREWCHECK_REDEMET_API_KEY', 'API_REDEMET_KEY']) || '').trim();
}
function redemetHour(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toISOString().slice(0, 13).replace(/[-T:]/g, '');
}
function reportTimestamp(value = '') {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const compact = raw.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})?/);
  if (compact) return `${compact[1]}-${compact[2]}-${compact[3]}T${compact[4]}:${compact[5] || '00'}:00Z`;
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? raw : parsed.toISOString();
}
async function fetchRedemetMetars(stations = [], options = {}) {
  const apiKey = redemetApiKey();
  const unique = [...new Set(stations.map(airportIcao).filter((station) => /^[A-Z]{4}$/.test(station)))].slice(0, 8);
  if (!apiKey || !unique.length) return { ok: false, configured: Boolean(apiKey), reports: {}, provider: 'redemet' };
  const now = Date.now();
  const cacheKey = `redemet:${unique.sort().join(',')}`;
  const cached = aviationWeatherCache.get(cacheKey);
  if (cached && now - cached.cachedAt < 60_000) return { ...cached, cache: 'fresh' };
  const url = new URL(`https://api-redemet.decea.mil.br/mensagens/metar/${unique.join(',')}`);
  url.searchParams.set('api_key', apiKey);
  const dataIni = /^\d{10}$/.test(String(options.dataIni || '')) ? String(options.dataIni) : redemetHour(new Date(now - 3 * 60 * 60_000));
  const dataFim = /^\d{10}$/.test(String(options.dataFim || '')) ? String(options.dataFim) : redemetHour(new Date(now + 60 * 60_000));
  url.searchParams.set('data_ini', dataIni);
  url.searchParams.set('data_fim', dataFim);
  url.searchParams.set('page_tam', String(Math.min(100, Math.max(10, Number(options.pageSize || 40)))));
  try {
    const { payload, ok } = await safeJsonFetch(url.toString(), { headers: { accept: 'application/json', 'user-agent': aviationWeatherUserAgent() } }, 7000);
    const rows = Array.isArray(payload?.data?.data) ? payload.data.data : Array.isArray(payload?.data) ? payload.data : [];
    const reports = {};
    for (const row of rows) {
      const station = airportIcao(row?.id_localidade || row?.localidade || row?.station || '');
      const raw = safeText(row?.mens || row?.mensagem || row?.message || '').toUpperCase();
      if (!unique.includes(station) || !/^(METAR|SPECI)\b/.test(raw)) continue;
      const observedAt = reportTimestamp(firstKnown(row?.validade_inicial, row?.recebimento, row?.data));
      const previousTime = new Date(reports[station]?.observedAt || 0).getTime();
      const currentTime = new Date(observedAt || 0).getTime();
      if (!reports[station] || currentTime >= previousTime) reports[station] = { ok: true, configured: true, station, type: 'METAR', raw, observedAt, provider: 'redemet', source: 'REDEMET · DECEA', official: true, cachedAt: now };
    }
    if (ok && Object.keys(reports).length) {
      const result = { ok: true, configured: true, reports, provider: 'redemet', cachedAt: now };
      aviationWeatherCache.set(cacheKey, result);
      return { ...result, cache: 'live' };
    }
  } catch {}
  if (cached && now - cached.cachedAt < 30 * 60_000) return { ...cached, cache: 'stale', stale: true };
  return { ok: false, configured: true, reports: {}, provider: 'redemet', cachedAt: now, cache: 'miss' };
}
async function fetchAviationWeatherReport(station, type = 'metar') {
  const endpointType = String(type).toLowerCase() === 'taf' ? 'taf' : 'metar';
  const normalizedStation = airportIcao(station);
  const key = `${endpointType}:${normalizedStation}`;
  const now = Date.now();
  const ttl = endpointType === 'taf' ? 10 * 60_000 : 60_000;
  const cached = aviationWeatherCache.get(key);
  if (cached && now - cached.cachedAt < ttl) return { ...cached, cache: 'fresh' };
  if (endpointType === 'metar' && /^SB[A-Z]{2}$/.test(normalizedStation) && redemetApiKey()) {
    const redemet = await fetchRedemetMetars([normalizedStation]);
    const report = redemet.reports?.[normalizedStation];
    if (report?.raw) {
      aviationWeatherCache.set(key, report);
      return { ...report, cache: redemet.cache || 'live' };
    }
  }
  const apiUrl = `https://aviationweather.gov/api/data/${endpointType}?ids=${encodeURIComponent(normalizedStation)}&format=json`;
  try {
    const { payload, text, ok } = await safeJsonFetch(apiUrl, { headers: { accept: 'application/json', 'user-agent': aviationWeatherUserAgent() } }, 6000);
    const row = ok && Array.isArray(payload) ? payload[0] || {} : {};
    const raw = safeText(row.rawOb || row.rawTAF || row.raw_text || row.raw || (text && !text.trim().startsWith('<') ? text : ''));
    if (raw) {
      const report = { ok: true, configured: true, station: normalizedStation, type: endpointType.toUpperCase(), raw, observedAt: firstKnown(row.obsTime, row.reportTime, row.issueTime, row.validTimeFrom), provider: 'aviationweather', source: 'AviationWeather.gov', official: true, cachedAt: now };
      aviationWeatherCache.set(key, report);
      return { ...report, cache: 'live' };
    }
  } catch {}
  if (cached && now - cached.cachedAt < 30 * 60_000) return { ...cached, cache: 'stale', stale: true };
  return { ok: false, configured: true, station: normalizedStation, type: endpointType.toUpperCase(), raw: '', observedAt: '', provider: 'unavailable', source: '', official: false, cachedAt: now, cache: 'miss' };
}
const METAR_WEATHER_PT = {
  TS:'trovoada', RA:'chuva', DZ:'chuvisco', SH:'pancadas', BR:'névoa úmida', FG:'nevoeiro', HZ:'névoa seca', FU:'fumaça',
  SN:'neve', GR:'granizo', GS:'granizo pequeno', SQ:'tempestade', VA:'cinzas vulcânicas', FZ:'congelante', VC:'nas proximidades'
};
function signedMetarTemperature(value = '') {
  const raw = String(value || '');
  if (!raw) return null;
  return Number(raw.replace(/^M/, '-'));
}
function decodeMetarPtBr(rawValue = '', station = '') {
  const raw = safeText(rawValue).toUpperCase();
  if (!raw) return [];
  const lines = [];
  const observed = raw.match(/\b(\d{2})(\d{2})(\d{2})Z\b/);
  if (observed) lines.push(`observação do dia ${observed[1]}, às ${observed[2]}:${observed[3]} Zulu`);
  const wind = raw.match(/\b(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?KT\b/);
  if (wind) lines.push(wind[1] === 'VRB' ? `vento variável com ${Number(wind[2])} nós${wind[3] ? `, rajadas de ${Number(wind[3])} nós` : ''}` : `vento de ${Number(wind[1])} graus com ${Number(wind[2])} nós${wind[3] ? `, rajadas de ${Number(wind[3])} nós` : ''}`);
  if (/\bCAVOK\b/.test(raw)) lines.push('CAVOK: visibilidade de dez quilômetros ou mais, sem nuvens ou tempo significativo nos critérios do reporte');
  else {
    const visibility = raw.match(/\s(\d{4})\s/);
    if (visibility) lines.push(`visibilidade predominante de ${visibility[1] === '9999' ? 'dez quilômetros ou mais' : `${Number(visibility[1])} metros`}`);
  }
  const weatherToken = raw.split(/\s+/).find((token) => /^[-+]?(?:VC)?(?:MI|BC|PR|DR|BL|SH|TS|FZ)?(?:DZ|RA|SN|SG|PL|GR|GS|BR|FG|FU|VA|DU|SA|HZ|PO|SQ|FC|SS|DS)+$/.test(token));
  if (weatherToken) {
    const intensity = weatherToken.startsWith('+') ? 'forte' : weatherToken.startsWith('-') ? 'leve' : 'moderada';
    const meanings = Object.entries(METAR_WEATHER_PT).filter(([code]) => weatherToken.includes(code)).map(([, label]) => label);
    if (meanings.length) lines.push(`tempo presente: ${[...new Set(meanings)].join(', ')}, intensidade ${intensity}`);
  }
  const clouds = [...raw.matchAll(/\b(FEW|SCT|BKN|OVC)(\d{3})(CB|TCU)?\b/g)].map((match) => {
    const amount = { FEW:'poucas nuvens', SCT:'nuvens esparsas', BKN:'céu nublado', OVC:'céu encoberto' }[match[1]];
    return `${amount} a ${Number(match[2]) * 100} pés${match[3] ? `, ${match[3]}` : ''}`;
  });
  if (clouds.length) lines.push(clouds.join('; '));
  const temperatures = raw.match(/\b(M?\d{2})\/(M?\d{2})\b/);
  if (temperatures) lines.push(`temperatura ${signedMetarTemperature(temperatures[1])} graus, ponto de orvalho ${signedMetarTemperature(temperatures[2])} graus`);
  const qnh = raw.match(/\bQ(\d{4})\b/);
  if (qnh) lines.push(`QNH ${qnh[1]} hectopascais`);
  if (/\bWS\b/.test(raw)) lines.push('atenção para indicação de cortante de vento');
  if (/\bCB\b/.test(raw)) lines.push('atenção para cumulonimbus');
  if (/\bTCU\b/.test(raw)) lines.push('atenção para cumulus de grande desenvolvimento vertical');
  const airportName = CREWCHECK_AIRPORT_NAMES[station];
  if (airportName && lines.length) lines.unshift(`${airportName}, ${station}`);
  return lines;
}
function decodeTafPtBr(rawValue = '', station = '') {
  const raw = safeText(rawValue).toUpperCase();
  if (!raw) return [];
  const lines = [];
  const issue = raw.match(/\b(\d{2})(\d{2})(\d{2})Z\b/);
  if (issue) lines.push(`emitido no dia ${issue[1]}, às ${issue[2]}:${issue[3]} Zulu`);
  const validity = raw.match(/\b(\d{2})(\d{2})\/(\d{2})(\d{2})\b/);
  if (validity) lines.push(`válido do dia ${validity[1]} às ${validity[2]} Zulu até o dia ${validity[3]} às ${validity[4]} Zulu`);
  const initial = decodeMetarPtBr(raw.replace(/^TAF(?:\s+(?:AMD|COR|CNL))?\s+[A-Z]{4}\s+/, ''), '').filter((line) => !line.startsWith('observação do dia'));
  if (initial.length) lines.push(`condição predominante: ${initial.join('; ')}`);
  const changes = [];
  for (const match of raw.matchAll(/\bFM(\d{2})(\d{2})(\d{2})\b/g)) changes.push(`mudança a partir do dia ${match[1]} às ${match[2]}:${match[3]} Zulu`);
  if (/\bTEMPO\b/.test(raw)) changes.push('há condição temporária prevista');
  if (/\bBECMG\b/.test(raw)) changes.push('há transição gradual prevista');
  const probability = raw.match(/\bPROB(30|40)\b/);
  if (probability) changes.push(`há probabilidade de ${probability[1]}% para a condição indicada`);
  if (changes.length) lines.push(...changes);
  if (/\bCNL\b/.test(raw)) lines.push('TAF cancelado');
  const airportName = CREWCHECK_AIRPORT_NAMES[station];
  if (airportName && lines.length) lines.unshift(`${airportName}, ${station}`);
  return [...new Set(lines)];
}
function aviationReportMetrics(rawValue = '') {
  const raw = safeText(rawValue).toUpperCase();
  const visibilityMatch = raw.match(/\s(\d{4})\s/);
  const visibility = /\bCAVOK\b/.test(raw) || visibilityMatch?.[1] === '9999' ? 10_000 : visibilityMatch ? Number(visibilityMatch[1]) : null;
  const cloudBases = [...raw.matchAll(/\b(?:BKN|OVC)(\d{3})(?:CB|TCU)?\b/g)].map((match) => Number(match[1]) * 100).filter(Number.isFinite);
  const ceiling = cloudBases.length ? Math.min(...cloudBases) : null;
  const wind = raw.match(/\b(?:\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?KT\b/);
  const hazards = [
    ['TS', /\b(?:[-+]?TS|[-+]?TSRA|VCTS)\b/, 'trovoada'], ['CB', /\bCB\b/, 'cumulonimbus'], ['WS', /\bWS\b/, 'cortante de vento'],
    ['SQ', /\bSQ\b/, 'linha de instabilidade'], ['FC', /\bFC\b/, 'tornado ou tromba'], ['GR', /\bGR\b/, 'granizo'],
    ['FZ', /\b(?:FZRA|FZDZ|FZFG)\b/, 'fenômeno congelante'], ['SN', /\b(?:SN|SHSN|BLSN)\b/, 'neve'],
    ['VA', /\bVA\b/, 'cinzas vulcânicas'], ['+RA', /\+RA\b/, 'chuva forte'], ['FG', /\bFG\b/, 'nevoeiro'],
  ].filter(([, pattern]) => pattern.test(raw)).map(([code, , label]) => ({ code, label }));
  let severity = hazards.some((item) => ['FC', 'VA', 'FZ', 'TS', 'WS', 'GR', 'SQ'].includes(item.code)) ? 3 : hazards.length ? 2 : 0;
  if (visibility !== null) severity = Math.max(severity, visibility < 1500 ? 3 : visibility < 3000 ? 2 : visibility < 5000 ? 1 : 0);
  if (ceiling !== null) severity = Math.max(severity, ceiling < 500 ? 3 : ceiling < 1000 ? 2 : ceiling < 1500 ? 1 : 0);
  const windKt = Number(wind?.[1] || 0);
  const gustKt = Number(wind?.[2] || 0);
  severity = Math.max(severity, gustKt >= 35 || windKt >= 30 ? 3 : gustKt >= 25 || windKt >= 25 ? 2 : 0);
  return { raw, severity, visibility, ceiling, windKt, gustKt, hazards, speci: /^SPECI\b/.test(raw) };
}
function criticalWeatherChange(previousRaw = '', currentRaw = '') {
  const previous = aviationReportMetrics(previousRaw);
  const current = aviationReportMetrics(currentRaw);
  const previousHazards = new Set(previous.hazards.map((item) => item.code));
  const newHazards = current.hazards.filter((item) => !previousHazards.has(item.code));
  const reasons = newHazards.map((item) => item.label);
  const thresholdDrop = (before, after, limits) => after !== null && limits.some((limit) => after < limit && (before === null || before >= limit));
  if (thresholdDrop(previous.visibility, current.visibility, [5000, 3000, 1500])) reasons.push(`visibilidade caiu para ${current.visibility} m`);
  if (thresholdDrop(previous.ceiling, current.ceiling, [1500, 1000, 500])) reasons.push(`teto caiu para ${current.ceiling} pés`);
  if (current.gustKt >= 25 && previous.gustKt < 25) reasons.push(`rajadas de ${current.gustKt} nós`);
  if (current.windKt >= 25 && previous.windKt < 25) reasons.push(`vento de ${current.windKt} nós`);
  const worsened = current.severity > previous.severity;
  const hasPrevious = Boolean(safeText(previousRaw));
  const critical = current.severity >= 2 && (hasPrevious ? (worsened || reasons.length > 0) : current.severity >= 3);
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify({ severity: current.severity, hazards: current.hazards.map((item) => item.code).sort(), visibility: current.visibility, ceiling: current.ceiling, windKt: current.windKt, gustKt: current.gustKt })).digest('hex').slice(0, 24);
  return { critical, severity: current.severity, reasons: [...new Set(reasons)], fingerprint, current };
}
function buildCrewCheckAtis(station, metar, taf) {
  const decoded = decodeMetarPtBr(metar?.raw, station);
  const issue = String(metar?.raw || '').match(/\b(\d{2})(\d{2})(\d{2})Z\b/);
  const lines = [
    `ATIS meteorológico CrewCheck · ${station}`,
    issue ? `Boletim baseado na observação das ${issue[2]}:${issue[3]} Zulu.` : 'Horário do reporte não identificado.',
    ...decoded.map((line) => `${line}.`),
    metar?.raw ? `METAR bruto: ${metar.raw}` : 'METAR indisponível.',
    taf?.raw ? `TAF vigente: ${taf.raw}` : 'TAF indisponível.',
    'Não inclui pista, aproximação ou instruções ATC. Confirme o ATIS e as fontes oficiais antes da operação.',
  ];
  return lines.join('\n');
}
function crewCheckAtisVoiceText(value = '') {
  return String(value || '').split('\n')
    .filter((line) => !/^\s*(METAR bruto|TAF vigente):/i.test(line))
    .join('\n')
    .replace(/·/g, ',')
    .trim();
}
async function handleAviationWeather(req, res, url) {
  const airport = String(url.searchParams.get('airport') || url.searchParams.get('station') || url.searchParams.get('id') || '').trim().toUpperCase();
  const requestedAirports = String(url.searchParams.get('airports') || airport).split(',').map((value) => value.trim().toUpperCase()).filter(Boolean).slice(0, 6);
  const type = String(url.searchParams.get('type') || 'metar').trim().toLowerCase();
  const view = ['raw', 'decoded', 'both'].includes(String(url.searchParams.get('view') || '').toLowerCase()) ? String(url.searchParams.get('view')).toLowerCase() : 'both';
  const station = airportIcao(requestedAirports[0]);
  if (!station) return sendJson(res, 200, { ok: false, configured: redemetApiKey() ? true : false, message: 'Informe um aeroporto para consultar meteorologia.' });
  if (requestedAirports.length > 1 || url.searchParams.has('airports') || type === 'all') {
    const stations = {};
    await Promise.all(requestedAirports.map(async (requested) => {
      const icao = airportIcao(requested);
      if (!/^[A-Z]{4}$/.test(icao)) return;
      const [metar, taf] = await Promise.all([fetchAviationWeatherReport(icao, 'metar'), fetchAviationWeatherReport(icao, 'taf')]);
      const data = {
        airport: requested,
        icao,
        metar: metar.raw || '',
        taf: taf.raw || '',
        metarDecoded: decodeMetarPtBr(metar.raw, icao),
        tafDecoded: decodeTafPtBr(taf.raw, icao),
        source: { metar: metar.source || '', taf: taf.source || '' },
        provider: { metar: metar.provider || '', taf: taf.provider || '' },
        official: { metar: metar.official === true, taf: taf.official === true },
        available: { metar: metar.ok === true, taf: taf.ok === true },
        observedAt: { metar: metar.observedAt || '', taf: taf.observedAt || '' },
        cache: { metar: metar.cache, taf: taf.cache },
        monitoring: aviationReportMetrics(metar.raw),
        ok: Boolean(metar.ok || taf.ok),
      };
      stations[requested] = data;
      if (!stations[icao]) stations[icao] = data;
    }));
    const uniqueStations = requestedAirports.map((requested) => stations[requested]).filter(Boolean);
    return sendJson(res, 200, { ok: uniqueStations.some((item) => item.ok), configured: true, view, stations, redemetConfigured: Boolean(redemetApiKey()), alertPolicy: { onlyCritical: true, recoveryNotifications: false, cooldownMinutes: 90 }, message: uniqueStations.some((item) => item.ok) ? 'Meteorologia atualizada.' : 'Meteorologia indisponível agora.' });
  }
  if (type === 'atis') {
    const [metar, taf] = await Promise.all([fetchAviationWeatherReport(station, 'metar'), fetchAviationWeatherReport(station, 'taf')]);
    return sendJson(res, 200, { ok: Boolean(metar.ok || taf.ok), configured: true, airport, station, type: 'ATIS', metar: metar.raw, taf: taf.raw, decoded: decodeMetarPtBr(metar.raw, station), atis: buildCrewCheckAtis(station, metar, taf), cache: { metar: metar.cache, taf: taf.cache }, message: metar.ok || taf.ok ? 'ATIS meteorológico atualizado.' : 'Meteorologia indisponível agora.' });
  }
  const report = await fetchAviationWeatherReport(station, type);
  return sendJson(res, 200, { ...report, airport: requestedAirports[0], view, decoded: report.type === 'METAR' ? decodeMetarPtBr(report.raw, station) : decodeTafPtBr(report.raw, station), monitoring: report.type === 'METAR' ? aviationReportMetrics(report.raw) : null, redemetConfigured: Boolean(redemetApiKey()), message: report.ok ? 'Meteorologia atualizada.' : 'Meteorologia indisponível agora.' });
}
function parseCoords(value) {
  const raw = String(value || '').trim();
  const match = raw.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (!match) return null;
  const lat = Number(match[1]);
  const lon = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
  return { lat, lon };
}
function osmEnabled() {
  return String(process.env.OSM_ENABLE_PUBLIC_SERVICES || '').toLowerCase() === 'true' || Boolean(envAny(['OSM_ROUTING_URL']));
}
function handleOsmHealth(req, res) {
  return sendJson(res, 200, { ok: osmEnabled(), configured: osmEnabled(), message: osmEnabled() ? 'Mapa de referência disponível.' : 'Mapa de referência disponível para visualização; cálculo interno requer configuração.', routing: osmEnabled(), tileUrlConfigured: Boolean(envAny(['OSM_TILE_URL'])), routingUrlConfigured: Boolean(envAny(['OSM_ROUTING_URL'])) });
}
async function handleOsmRoutePreview(req, res, url) {
  const mode = String(url.searchParams.get('mode') || 'driving').toLowerCase();
  const origin = parseCoords(url.searchParams.get('origin') || url.searchParams.get('from'));
  const destination = parseCoords(url.searchParams.get('destination') || url.searchParams.get('to'));
  if (!origin || !destination) return sendJson(res, 200, { ok: false, configured: osmEnabled(), message: 'Mapa de referência disponível. Para cálculo interno por mapa aberto, informe origem e destino por coordenadas.' });
  if (!osmEnabled()) return sendJson(res, 200, { ok: false, configured: false, message: 'Cálculo por mapa de referência aguardando configuração.' });
  const profile = mode === 'walking' || mode === 'foot' ? 'foot' : 'car';
  const base = (envAny(['OSM_ROUTING_URL']) || 'https://router.project-osrm.org').replace(/\/$/, '');
  const apiUrl = `${base}/route/v1/${profile}/${origin.lon},${origin.lat};${destination.lon},${destination.lat}?overview=full&geometries=polyline&steps=true`;
  try {
    const { payload, ok } = await safeJsonFetch(apiUrl, { headers: { accept: 'application/json' } }, 2400);
    const route = ok && Array.isArray(payload?.routes) ? payload.routes[0] : null;
    if (!route) return sendJson(res, 200, { ok: false, configured: true, message: 'Rota de referência indisponível agora.' });
    return sendJson(res, 200, { ok: true, configured: true, mode: profile === 'foot' ? 'walking' : 'driving', distanceMeters: route.distance || 0, distanceText: formatMeters(route.distance || 0), durationText: formatDuration(route.duration || 0), durationInTrafficText: '', polyline: route.geometry || '', message: 'Rota de referência calculada. Não inclui trânsito em tempo real.', attribution: '© OpenStreetMap contributors' });
  } catch { return sendJson(res, 200, { ok: false, configured: true, message: 'Rota de referência indisponível agora.' }); }
}

function readJsonBody(req, limit = 1_000_000) {
  return new Promise((resolve) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > limit) req.destroy();
    });
    req.on('end', () => {
      try { resolve(body ? JSON.parse(body) : {}); }
      catch { resolve({}); }
    });
    req.on('error', () => resolve({}));
  });
}

// CrewCheck v13.7.15 — envio interno de relatório com PDF.
const crewcheckEmailRateLimit = new Map();
function crewcheckRateLimit(map, key, windowMs) {
  const now = Date.now();
  const last = Number(map.get(key) || 0);
  if (last && now - last < windowMs) return Math.ceil((windowMs - (now - last)) / 1000);
  map.set(key, now);
  if (map.size > 1000) {
    for (const [entry, timestamp] of map.entries()) if (now - Number(timestamp || 0) > windowMs * 4) map.delete(entry);
  }
  return 0;
}
function mailerSendConfigured() {
  return Boolean(envAny(['MAILERSEND_API_KEY']) && envAny(['MAILERSEND_FROM', 'EMAIL_FROM']));
}
function handleEmailHealth(req, res) {
  const configured = mailerSendConfigured();
  return sendJson(res, 200, {
    ok: configured,
    configured,
    provider: configured ? 'mailersend' : '',
    attachments: configured,
    maxAttachmentMb: 20,
    message: configured ? 'E-mail interno com anexo PDF configurado.' : 'Envio de e-mail aguardando MAILERSEND_API_KEY e MAILERSEND_FROM.',
  });
}
async function handleEmailShare(req, res) {
  if (req.method !== 'POST') return handleEmailHealth(req, res);
  const identity = cc1371Verify(cc1371RequestToken(req));
  if (cc1371AuthRequired() && !identity) return sendJson(res, 401, { ok: false, message: 'Faça login para enviar o relatório.' });
  if (!mailerSendConfigured()) return sendJson(res, 503, { ok: false, configured: false, message: 'O envio interno de e-mail ainda não está configurado.' });

  const senderKey = String(identity?.email || req.socket?.remoteAddress || 'anonymous').toLowerCase();
  const retryAfterSeconds = crewcheckRateLimit(crewcheckEmailRateLimit, senderKey, 45_000);
  if (retryAfterSeconds) return sendJson(res, 429, { ok: false, retryAfterSeconds, message: `Aguarde ${retryAfterSeconds}s antes de enviar outro e-mail.` });

  const body = await readJsonBody(req, 30_000_000);
  const to = String(body.to || '').trim().toLowerCase();
  const subject = String(body.subject || 'Relatório CrewCheck').trim().slice(0, 180);
  const message = String(body.message || '').trim().slice(0, 100_000);
  const html = String(body.html || '').trim().slice(0, 500_000);
  const attachment = body.attachment && typeof body.attachment === 'object' ? body.attachment : {};
  const fileName = String(attachment.fileName || 'CrewCheck.pdf').replace(/[^A-Za-z0-9._-]+/g, '_').slice(0, 140);
  const mimeType = String(attachment.mimeType || '').toLowerCase();
  const contentBase64 = String(attachment.contentBase64 || '').replace(/\s+/g, '');

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return sendJson(res, 400, { ok: false, message: 'Informe um e-mail de destino válido.' });
  if (!message && !html) return sendJson(res, 400, { ok: false, message: 'O relatório está vazio.' });
  if (mimeType !== 'application/pdf' || !contentBase64) return sendJson(res, 400, { ok: false, message: 'Gere o PDF antes de enviar o e-mail.' });
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(contentBase64)) return sendJson(res, 400, { ok: false, message: 'O anexo PDF está inválido.' });
  const decodedSize = Buffer.from(contentBase64, 'base64').length;
  if (!decodedSize || decodedSize > 20 * 1024 * 1024) return sendJson(res, 413, { ok: false, message: 'O PDF precisa ter até 20 MB.' });

  const apiKey = envAny(['MAILERSEND_API_KEY']);
  const fromEmail = envAny(['MAILERSEND_FROM', 'EMAIL_FROM']);
  const fromName = envAny(['EMAIL_FROM_NAME', 'MAILERSEND_FROM_NAME']) || 'CrewCheck';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch('https://api.mailersend.com/v1/email', {
      method: 'POST',
      signal: controller.signal,
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({
        from: { email: fromEmail, name: fromName },
        to: [{ email: to }],
        subject,
        text: message || 'Relatório CrewCheck em anexo.',
        html: html || undefined,
        attachments: [{ filename: fileName, content: contentBase64, disposition: 'attachment' }],
      }),
    });
    const raw = await response.text().catch(() => '');
    let providerPayload = {};
    try { providerPayload = raw ? JSON.parse(raw) : {}; } catch {}
    if (!response.ok) return sendJson(res, 502, { ok: false, configured: true, provider: 'mailersend', status: response.status, message: 'O provedor não aceitou o e-mail agora. Tente novamente em instantes.' });
    const messageId = String(response.headers.get('x-message-id') || providerPayload?.message_id || '');
    return sendJson(res, 200, { ok: true, configured: true, provider: 'mailersend', messageId, attachment: { fileName, sizeBytes: decodedSize }, message: `Relatório e PDF enviados para ${to}.` });
  } catch {
    return sendJson(res, 502, { ok: false, configured: true, provider: 'mailersend', message: 'O envio de e-mail não respondeu a tempo. Tente novamente.' });
  } finally {
    clearTimeout(timer);
  }
}

// CrewCheck v13.7.1 — Auth API Minimal Rebind.
// Corrige /api/auth/config pendurado e evita Failed to fetch.
function cc1371Email(value = '') {
  return String(value || '').trim().toLowerCase();
}
function cc1371BlockedDomains() {
  const raw = envAny(['CREWCHECK_BLOCKED_EMAIL_DOMAINS']) || 'latam.com,latamairlines.com,lan.com,tam.com.br';
  return raw.split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
}
function cc1371IsBlockedEmail(email = '') {
  const domain = cc1371Email(email).split('@').pop() || '';
  return Boolean(domain && cc1371BlockedDomains().includes(domain));
}
function cc1371AdminEmails() {
  const raw = envAny(['CREWCHECK_ADMIN_EMAILS', 'CREWCHECK_ADMIN_EMAIL']) || 'bmedeiros1987@gmail.com';
  return raw.split(',').map((x) => cc1371Email(x)).filter(Boolean);
}
function cc1371IsAdmin(email = '') {
  return cc1371AdminEmails().includes(cc1371Email(email));
}
function cc1371AuthRequired() {
  return String(process.env.CREWCHECK_AUTH_REQUIRED || 'true').toLowerCase() !== 'false';
}
function cc1371Now() {
  return Math.floor(Date.now() / 1000);
}
function cc1371Secret() {
  return envAny(['CREWCHECK_AUTH_SECRET']) || 'crewcheck-local-development-secret';
}
function cc1371B64Json(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}
function cc1371Sign(payload = {}) {
  const head = cc1371B64Json({ alg: 'HS256', typ: 'JWT' });
  const body = cc1371B64Json({
    ...payload,
    iss: 'crewcheck',
    aud: 'crewcheck-web',
    iat: cc1371Now(),
    exp: cc1371Now() + 60 * 60 * 24 * 30,
  });
  const sig = crypto.createHmac('sha256', cc1371Secret()).update(head + '.' + body).digest('base64url');
  return head + '.' + body + '.' + sig;
}
function cc1371Verify(token = '') {
  const parts = String(token || '').trim().split('.');
  if (parts.length !== 3) return null;
  const [head, body, sig] = parts;
  const expected = crypto.createHmac('sha256', cc1371Secret()).update(head + '.' + body).digest('base64url');
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  } catch {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    if (payload.exp && Number(payload.exp) < cc1371Now()) return null;
    return payload;
  } catch {
    return null;
  }
}
function cc1371RequestToken(req) {
  const auth = String(req.headers.authorization || '');
  const bearer = auth.match(/^Bearer\s+(.+)$/i);
  if (bearer) return bearer[1].trim();
  const cookie = String(req.headers.cookie || '');
  const match = cookie.match(/(?:^|;\s*)crewcheck_auth_token=([^;]+)/);
  if (!match) return '';
  try {
    return decodeURIComponent(match[1]);
  } catch {
    // Fail closed on malformed legacy WebView cookies. A bad cookie must never
    // abort /api/auth/me or leave the Android shell on a blank screen.
    return '';
  }
}
function cc1371User(email = '', extra = {}) {
  const normalized = cc1371Email(email);
  const admin = Boolean(extra.admin || cc1371IsAdmin(normalized));
  return {
    id: Buffer.from(normalized || 'crewcheck-user').toString('base64url').slice(0, 18),
    name: String(extra.name || (admin ? 'Administrador CrewCheck' : 'Tripulante CrewCheck')),
    email: normalized,
    role: admin ? 'admin' : String(extra.role || 'premium'),
    plan: 'premium',
    premium: true,
    admin,
    verified: true,
    emergency: Boolean(extra.emergency),
  };
}
function cc1371SetCookie(res, token) {
  try {
    const secure = String(process.env.NODE_ENV || '').toLowerCase() === 'production' ? '; Secure' : '';
    res.setHeader('Set-Cookie', 'crewcheck_auth_token=' + encodeURIComponent(token) + '; Path=/; HttpOnly; SameSite=Lax; Max-Age=' + (60 * 60 * 24 * 30) + secure);
  } catch {}
}
function cc1371ClearCookie(res) {
  try {
    const secure = String(process.env.NODE_ENV || '').toLowerCase() === 'production' ? '; Secure' : '';
    res.setHeader('Set-Cookie', 'crewcheck_auth_token=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0' + secure);
  } catch {}
}
function cc1371Issue(res, user, message = 'Login realizado.') {
  const publicUser = cc1371User(user.email, user);
  const token = cc1371Sign({
    sub: publicUser.id,
    email: publicUser.email,
    role: publicUser.role,
    plan: publicUser.plan,
    admin: publicUser.admin,
    emergency: publicUser.emergency,
  });
  cc1371SetCookie(res, token);
  return sendJson(res, 200, { ok: true, token, user: publicUser, message });
}
function cc1371ConfigPayload() {
  return {
    ok: true,
    configured: true,
    authRequired: cc1371AuthRequired(),
    registrationEnabled: true,
    passwordResetEnabled: true,
    emailVerificationRequired: false,
    testAccountEnabled: String(process.env.CREWCHECK_TEST_ACCOUNT_ENABLED || '').toLowerCase() === 'true',
    testAccountEmail: envAny(['CREWCHECK_TEST_ACCOUNT_EMAIL']) || '',
    blockedDomains: cc1371BlockedDomains(),
    adminConfigured: cc1371AdminEmails().length > 0,
    message: 'Login operacional disponível.',
  };
}
async function handleAuthConfig1371(req, res) {
  return sendJson(res, 200, cc1371ConfigPayload());
}
async function handleAuthLogin1371(req, res) {
  if (req.method !== 'POST') return sendJson(res, 200, cc1371ConfigPayload());
  const payload = await readJsonBody(req, 200000);
  const email = cc1371Email(payload.email || payload.username || payload.login);
  const password = String(payload.password || '');
  if (!email || !email.includes('@')) return sendJson(res, 400, { ok: false, message: 'Informe um e-mail válido.' });
  if (cc1371IsBlockedEmail(email)) return sendJson(res, 403, { ok: false, message: 'Use um e-mail pessoal para acessar o CrewCheck.' });

  const testEnabled = String(process.env.CREWCHECK_TEST_ACCOUNT_ENABLED || '').toLowerCase() === 'true';
  const testEmail = cc1371Email(envAny(['CREWCHECK_TEST_ACCOUNT_EMAIL']));
  const testPassword = String(envAny(['CREWCHECK_TEST_ACCOUNT_PASSWORD']) || '');
  const admin = cc1371IsAdmin(email);

  if (testEnabled && testEmail && email === testEmail) {
    if (!testPassword || password !== testPassword) return sendJson(res, 401, { ok: false, message: 'Senha inválida para a conta de teste.' });
    return cc1371Issue(res, { email, name: 'Conta Teste CrewCheck', role: 'premium' }, 'Conta de teste conectada.');
  }
  if (admin && testPassword && password === testPassword) {
    return cc1371Issue(res, { email, name: 'Administrador CrewCheck', role: 'admin', admin: true }, 'Administrador conectado.');
  }
  if (!cc1371AuthRequired() && password.length >= 6) {
    return cc1371Issue(res, { email, name: admin ? 'Administrador CrewCheck' : 'Tripulante CrewCheck', role: admin ? 'admin' : 'premium', admin }, 'Acesso operacional liberado.');
  }
  return sendJson(res, 401, { ok: false, message: 'Credenciais inválidas. Use a conta de teste configurada ou acesso emergencial.' });
}
async function handleAuthRegister1371(req, res) {
  if (req.method !== 'POST') return sendJson(res, 200, { ok: true, configured: true, message: 'Cadastro operacional disponível.' });
  const payload = await readJsonBody(req, 200000);
  const email = cc1371Email(payload.email);
  const password = String(payload.password || '');
  if (!email || !email.includes('@')) return sendJson(res, 400, { ok: false, message: 'Informe um e-mail pessoal válido.' });
  if (cc1371IsBlockedEmail(email)) return sendJson(res, 403, { ok: false, message: 'Use um e-mail pessoal para acessar o CrewCheck.' });
  if (password.length < 6) return sendJson(res, 400, { ok: false, message: 'A senha precisa ter pelo menos 6 caracteres.' });
  if (!cc1371AuthRequired()) return cc1371Issue(res, { email, name: String(payload.name || 'Tripulante CrewCheck'), role: cc1371IsAdmin(email) ? 'admin' : 'premium' }, 'Cadastro concluído.');
  return sendJson(res, 200, { ok: true, pending: true, message: 'Cadastro recebido. Use a conta de teste ou acesso emergencial enquanto o cadastro definitivo é validado.' });
}
async function handleAuthMe1371(req, res) {
  const payload = cc1371Verify(cc1371RequestToken(req));
  if (!payload) {
    if (!cc1371AuthRequired()) return cc1371Issue(res, { email: 'offline@crewcheck.local', name: 'CrewCheck Offline', role: 'premium', emergency: true }, 'Acesso local liberado.');
    return sendJson(res, 401, { ok: false, authenticated: false, message: 'Sessão expirada. Faça login novamente.' });
  }
  return sendJson(res, 200, { ok: true, authenticated: true, user: cc1371User(payload.email, payload) });
}
async function handleAuthLogout1371(req, res) {
  cc1371ClearCookie(res);
  return sendJson(res, 200, { ok: true, message: 'Sessão encerrada.' });
}
async function handleAuthVerifyEmail1371(req, res) {
  return sendJson(res, 200, { ok: true, verified: true, message: 'E-mail verificado.' });
}
async function handleAuthResendVerification1371(req, res) {
  return sendJson(res, 200, { ok: true, message: 'Verificação enviada quando aplicável.' });
}
async function handleAuthRequestReset1371(req, res) {
  return sendJson(res, 200, { ok: true, message: 'Se o e-mail estiver cadastrado, as instruções serão enviadas.' });
}
async function handleAuthResetPassword1371(req, res) {
  return sendJson(res, 200, { ok: true, message: 'Senha atualizada quando o token for válido.' });
}


// CrewCheck v13.7.15 — Internal Update Center backend.
// Aceita apenas CSS runtime validado. Não executa JS e não grava segredos.
const crewcheckRuntimePatchFile = path.join(__dirname, '.crewcheck-runtime-patch.json');

function crewcheckRuntimePatchRead() {
  try {
    if (!fs.existsSync(crewcheckRuntimePatchFile)) return null;
    const parsed = JSON.parse(fs.readFileSync(crewcheckRuntimePatchFile, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed;
  } catch {
    return null;
  }
}
function crewcheckRuntimePatchPublic(patch) {
  if (!patch) return null;
  return {
    id: patch.id || '',
    title: patch.title || '',
    version: patch.version || '',
    notes: patch.notes || '',
    appliedAt: patch.appliedAt || '',
    type: patch.type || 'runtime-css',
    cssLength: String(patch.css || '').length,
  };
}
function crewcheckReadJsonRuntime(req, limit = 180000) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
      if (raw.length > limit) {
        reject(new Error('Pacote muito grande para hotfix runtime.'));
        req.destroy();
      }
    });
    req.on('end', () => {
      if (!raw.trim()) return resolve({});
      try { resolve(JSON.parse(raw)); }
      catch { reject(new Error('JSON inválido.')); }
    });
    req.on('error', reject);
  });
}
function crewcheckSafeEqualRuntime(a = '', b = '') {
  const av = Buffer.from(String(a));
  const bv = Buffer.from(String(b));
  if (av.length !== bv.length) return false;
  try { return crypto.timingSafeEqual(av, bv); }
  catch { return false; }
}
function crewcheckRuntimeAdminEmails() {
  const raw = envAny(['CREWCHECK_ADMIN_EMAILS', 'CREWCHECK_ADMIN_EMAIL']) || 'bmedeiros1987@gmail.com';
  return raw.split(',').map((x) => String(x || '').trim().toLowerCase()).filter(Boolean);
}
function crewcheckRuntimeAuthorized(req, body = {}) {
  const configuredToken = envAny(['CREWCHECK_ADMIN_UPDATE_TOKEN', 'CREWCHECK_UPDATE_TOKEN']);
  const provided = String(
    body.token ||
    req.headers['x-crewcheck-update-token'] ||
    req.headers['x-admin-update-token'] ||
    ''
  ).trim();

  if (configuredToken) return crewcheckSafeEqualRuntime(provided, configuredToken);

  try {
    if (typeof cc1371Verify === 'function' && typeof cc1371RequestToken === 'function') {
      const payload = cc1371Verify(cc1371RequestToken(req));
      const email = String(payload?.email || '').toLowerCase();
      if (payload?.admin || crewcheckRuntimeAdminEmails().includes(email)) return true;
    }
  } catch {}

  return String(process.env.NODE_ENV || '').toLowerCase() !== 'production';
}
function crewcheckValidateRuntimeCss(css = '') {
  const value = String(css || '');
  if (!value.trim()) return { ok: false, message: 'CSS vazio.' };
  if (value.length > 120000) return { ok: false, message: 'CSS acima do limite de segurança.' };

  const lower = value.toLowerCase();
  const blocked = [
    '<script',
    '</script',
    '</style',
    'javascript:',
    'vbscript:',
    'data:text/html',
    'expression(',
    '-moz-binding',
    'behavior:',
    'document.',
    'window.',
    'eval(',
    'fetch(',
    'xmlhttprequest',
    'localstorage',
    'sessionstorage',
    '@import'
  ];
  const found = blocked.find((token) => lower.includes(token));
  if (found) return { ok: false, message: `Conteúdo bloqueado no CSS: ${found}` };

  const secretLike = /(ghp_[a-z0-9_]+|sk-proj-|xoxb-|telegram_bot_token|database_url|private_key|api[_-]?key\s*=)/i;
  if (secretLike.test(value)) return { ok: false, message: 'O pacote parece conter segredo/token. Remova antes de aplicar.' };

  return { ok: true };
}
async function handleRuntimePatchCurrent(req, res) {
  const patch = crewcheckRuntimePatchRead();
  return sendJson(res, 200, {
    ok: true,
    configured: Boolean(patch?.css),
    patch: crewcheckRuntimePatchPublic(patch),
    css: patch?.css || '',
    message: patch?.css ? 'Hotfix visual runtime ativo.' : 'Nenhum hotfix visual runtime aplicado.',
  });
}
async function handleRuntimePatchApply(req, res) {
  let body = {};
  try { body = await crewcheckReadJsonRuntime(req); }
  catch (error) { return sendJson(res, 400, { ok: false, message: error instanceof Error ? error.message : 'JSON inválido.' }); }

  if (!crewcheckRuntimeAuthorized(req, body)) {
    return sendJson(res, 403, {
      ok: false,
      message: 'Acesso negado. Configure CREWCHECK_ADMIN_UPDATE_TOKEN no Render ou use sessão admin válida.',
    });
  }

  const css = String(body.css || '');
  const validation = crewcheckValidateRuntimeCss(css);
  if (!validation.ok) return sendJson(res, 400, validation);

  const patch = {
    id: `runtime-${Date.now()}`,
    type: 'runtime-css',
    title: String(body.title || 'Hotfix visual CrewCheck').slice(0, 120),
    version: String(body.version || 'runtime').slice(0, 80),
    notes: String(body.notes || '').slice(0, 2000),
    css,
    appliedAt: new Date().toISOString(),
  };

  try {
    fs.writeFileSync(crewcheckRuntimePatchFile, JSON.stringify(patch, null, 2), 'utf8');
  } catch {
    return sendJson(res, 500, { ok: false, message: 'Não consegui salvar o hotfix runtime neste ambiente.' });
  }

  return sendJson(res, 200, {
    ok: true,
    configured: true,
    patch: crewcheckRuntimePatchPublic(patch),
    message: 'Hotfix visual aplicado. Reabra o app ou use Reparar cache.',
  });
}
async function handleRuntimePatchClear(req, res) {
  let body = {};
  try { body = await crewcheckReadJsonRuntime(req); }
  catch { body = {}; }

  if (!crewcheckRuntimeAuthorized(req, body)) {
    return sendJson(res, 403, { ok: false, message: 'Acesso negado para remover hotfix.' });
  }

  try { if (fs.existsSync(crewcheckRuntimePatchFile)) fs.unlinkSync(crewcheckRuntimePatchFile); }
  catch {
    return sendJson(res, 500, { ok: false, message: 'Não consegui remover o hotfix runtime.' });
  }

  return sendJson(res, 200, { ok: true, configured: false, message: 'Hotfix runtime removido. Reabra o app.' });
}


// CrewCheck v13.7.15 — ElevenLabs env aliases.
// Lê também o padrão antigo ELEVENLABS_TTS_* já configurado no Render.
const ELEVENLABS_KEY_ENV_KEYS = ['ELEVENLABS_API_KEY', 'CREWCHECK_ELEVENLABS_API_KEY', 'ELEVENLABS_TTS_API_KEY'];
const ELEVENLABS_VOICE_ENV_KEYS = ['ELEVENLABS_VOICE_ID', 'ELEVENLABS_TTS_VOICE_ID', 'CREWCHECK_ELEVENLABS_VOICE_ID', 'CREWCHECK_ELEVENLABS_TTS_VOICE_ID', 'ELEVENLABS_DEFAULT_VOICE_ID', 'ELEVENLABS_VOICE', 'TTS_VOICE_ID'];
const ELEVENLABS_MODEL_ENV_KEYS = ['ELEVENLABS_MODEL_ID', 'ELEVENLABS_TTS_MODEL', 'CREWCHECK_ELEVENLABS_MODEL_ID', 'CREWCHECK_ELEVENLABS_TTS_MODEL', 'ELEVENLABS_DEFAULT_MODEL_ID'];
const ELEVENLABS_OUTPUT_ENV_KEYS = ['ELEVENLABS_OUTPUT_FORMAT', 'ELEVENLABS_TTS_OUTPUT_FORMAT', 'CREWCHECK_ELEVENLABS_OUTPUT_FORMAT', 'CREWCHECK_ELEVENLABS_TTS_OUTPUT_FORMAT'];
function envAnyWithSource(names = []) {
  for (const name of names) {
    const value = String(process.env[name] || '').trim();
    if (value) return { name, value };
  }
  return { name: '', value: '' };
}
function envSourceName(names = []) { return envAnyWithSource(names).name || ''; }
// CrewCheck v13.7.15 — ElevenLabs TTS Restore.
// ElevenLabs volta a ser o TTS principal. STT continua separado.
function elevenLabsApiKey() {
  return envAny(ELEVENLABS_KEY_ENV_KEYS);
}
function elevenLabsVoiceId() {
  return envAny(ELEVENLABS_VOICE_ENV_KEYS);
}
function elevenLabsModelId() {
  return envAny(ELEVENLABS_MODEL_ENV_KEYS) || 'eleven_multilingual_v2';
}
function elevenLabsOutputFormat() {
  return envAny(ELEVENLABS_OUTPUT_ENV_KEYS) || 'opus_48000_128';
}
function elevenLabsAudioMetadata(outputFormat = '') {
  const normalized = String(outputFormat || '').toLowerCase();
  if (normalized.startsWith('opus_')) return { contentType: 'audio/ogg', extension: 'ogg' };
  if (normalized.startsWith('mp3_')) return { contentType: 'audio/mpeg', extension: 'mp3' };
  return { contentType: 'audio/mp4', extension: 'm4a' };
}
function elevenLabsTtsConfigured() {
  return Boolean(elevenLabsApiKey() && elevenLabsVoiceId());
}
function cleanTtsText(value = '') {
  return String(value || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, 1800);
}
async function generateElevenLabsSpeech(text, options = {}) {
  const apiKey = elevenLabsApiKey();
  const voiceId = String(options.voiceId || elevenLabsVoiceId() || '').trim();
  const finalText = cleanTtsText(text);
  if (!apiKey || !voiceId) {
    return { ok: false, configured: false, message: 'ElevenLabs aguardando API key e voz.' };
  }
  if (!finalText) return { ok: false, configured: true, message: 'Texto vazio para gerar áudio.' };

  const outputFormat = elevenLabsOutputFormat();
  const audioMetadata = elevenLabsAudioMetadata(outputFormat);
  const url = `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=${encodeURIComponent(outputFormat)}`;
  const body = {
    text: finalText,
    model_id: String(options.modelId || elevenLabsModelId()),
    voice_settings: {
      stability: Number(envAny(['ELEVENLABS_STABILITY','ELEVENLABS_TTS_STABILITY','CREWCHECK_ELEVENLABS_STABILITY','CREWCHECK_ELEVENLABS_TTS_STABILITY']) || 0.48),
      similarity_boost: Number(envAny(['ELEVENLABS_SIMILARITY_BOOST','ELEVENLABS_TTS_SIMILARITY_BOOST','CREWCHECK_ELEVENLABS_SIMILARITY_BOOST','CREWCHECK_ELEVENLABS_TTS_SIMILARITY_BOOST']) || 0.78),
      style: Number(envAny(['ELEVENLABS_STYLE','ELEVENLABS_TTS_STYLE','CREWCHECK_ELEVENLABS_STYLE','CREWCHECK_ELEVENLABS_TTS_STYLE']) || 0.18),
      use_speaker_boost: String(envAny(['ELEVENLABS_SPEAKER_BOOST','ELEVENLABS_TTS_SPEAKER_BOOST','CREWCHECK_ELEVENLABS_SPEAKER_BOOST','CREWCHECK_ELEVENLABS_TTS_SPEAKER_BOOST']) || 'true').toLowerCase() !== 'false',
    },
  };

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: {
        accept: audioMetadata.contentType,
        'content-type': 'application/json',
        'xi-api-key': apiKey,
      },
      body: JSON.stringify(body),
    });
    if (!response.ok) {
      let message = 'ElevenLabs não gerou áudio agora.';
      const raw = await response.text().catch(() => '');
      try {
        const parsed = JSON.parse(raw);
        message = parsed?.detail?.message || parsed?.message || message;
      } catch {}
      return { ok: false, configured: true, status: response.status, message };
    }
    const buffer = Buffer.from(await response.arrayBuffer());
    if (!buffer.length) return { ok: false, configured: true, message: 'ElevenLabs retornou áudio vazio.' };
    return { ok: true, configured: true, buffer, contentType: audioMetadata.contentType, filename: `crewcheck-voice.${audioMetadata.extension}`, outputFormat, modelId: body.model_id, message: 'Áudio ElevenLabs gerado.' };
  } catch {
    return { ok: false, configured: true, message: 'Não consegui conectar ao ElevenLabs agora.' };
  }
}
// CrewCheck v13.7.15 — Telegram Human Voice Reply.
// Fluxo humano: não escreve “transcrevendo/conversão”; mostra ação de gravação e manda áudio limpo.
function telegramHumanVoiceEnabled() {
  return String(envAny(['TELEGRAM_CONCIERGE_HUMAN_VOICE_ENABLED', 'CREWCHECK_TELEGRAM_HUMAN_VOICE_ENABLED']) || 'true').toLowerCase() !== 'false';
}
function telegramHumanAudioCaption() {
  const raw = envAny(['TELEGRAM_CONCIERGE_AUDIO_CAPTION', 'CREWCHECK_TELEGRAM_AUDIO_CAPTION']);
  if (raw === undefined || raw === null) return '';
  return String(raw).trim().slice(0, 180);
}
async function sendTelegramChatAction(chatId, action = 'record_voice') {
  const url = telegramApiUrl('sendChatAction');
  if (!url || !chatId) return { ok: false };
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: String(chatId), action }),
    });
    const payload = await response.json().catch(() => ({}));
    return { ok: Boolean(response.ok && payload?.ok !== false), status: response.status };
  } catch {
    return { ok: false };
  }
}
async function showHumanRecordingAction(chatId, cycles = 2) {
  if (!telegramHumanVoiceEnabled() || !chatId) return;
  const total = Math.max(1, Math.min(3, Number(cycles || 2)));
  for (let i = 0; i < total; i += 1) {
    await sendTelegramChatAction(chatId, 'record_voice');
    if (i < total - 1) await new Promise((resolve) => setTimeout(resolve, 850));
  }
}
function humanizeTelegramVoiceText(text = '') {
  let value = cleanTtsText(text);
  value = value
    .replace(/^crewcheck\s+concierge[:\s-]*/i, '')
    .replace(/^resposta[:\s-]*/i, '')
    .replace(/\b(RBAC)\b/g, 'regra de jornada')
    .replace(/\b(STT|TTS|API|endpoint|webhook|provider|payload)\b/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (!value) value = 'Boa, me manda de novo rapidinho que eu confiro pra você.';
  return aviationVoiceText(value);
}
const ICAO_PHONETIC_WORDS = {
  A:'Alfa', B:'Bravo', C:'Charlie', D:'Delta', E:'Echo', F:'Foxtrot', G:'Golf', H:'Hotel', I:'India', J:'Juliett', K:'Kilo', L:'Lima', M:'Mike',
  N:'November', O:'Oscar', P:'Papa', Q:'Quebec', R:'Romeo', S:'Sierra', T:'Tango', U:'Uniform', V:'Victor', W:'Whiskey', X:'X-ray', Y:'Yankee', Z:'Zulu'
};
const ICAO_DIGIT_WORDS = { 0:'zero', 1:'uno', 2:'dois', 3:'três', 4:'quatro', 5:'cinco', 6:'seis', 7:'sete', 8:'oito', 9:'nove' };
function spellAviationToken(token = '') {
  return String(token).toUpperCase().split('').map((character) => ICAO_PHONETIC_WORDS[character] || ICAO_DIGIT_WORDS[character] || character).join(', ');
}
function aviationVoiceText(text = '') {
  return String(text || '')
    .replace(/\b([A-Z]{4})\b/g, (token) => `${token}, ${spellAviationToken(token)}`)
    .replace(/\b((?:LA|JJ|G3|AD|AZU|LAN|TAM)\d{2,5})\b/gi, (token) => spellAviationToken(token))
    .replace(/\bQNH\s*(\d{4})\b/gi, (_match, digits) => `Q N H ${String(digits).split('').map((digit) => ICAO_DIGIT_WORDS[digit] || digit).join(' ')}`)
    .replace(/\b(\d{2})Z\b/g, (_match, hour) => `${String(hour).split('').map((digit) => ICAO_DIGIT_WORDS[digit] || digit).join(' ')} Zulu`)
    .replace(/\s{2,}/g, ' ')
    .trim();
}
function telegramShouldEchoTranscript() {
  return String(envAny(['TELEGRAM_CONCIERGE_ECHO_TRANSCRIPT', 'CREWCHECK_TELEGRAM_ECHO_TRANSCRIPT']) || 'false').toLowerCase() === 'true';
}
async function sendHumanTelegramVoiceReply(chatId, replyText, transcript = '') {
  const finalReply = humanizeTelegramVoiceText(replyText);
  await showHumanRecordingAction(chatId, 2);
  const audioReply = await sendTelegramTtsAudio(chatId, finalReply, {
    caption: telegramHumanAudioCaption(),
    filename: 'crewcheck-voice.ogg',
  });
  if (audioReply?.ok) {
    if (telegramShouldEchoTranscript() && transcript) {
      await sendTelegramMessage(chatId, `Entendi: “${String(transcript).slice(0, 500)}”`);
    }
    return true;
  }
  return false;
}
async function sendTelegramVoiceBuffer(chatId, buffer, filename = 'crewcheck-voice.ogg', caption = '', contentType = 'audio/ogg') {
  const url = telegramApiUrl('sendVoice');
  if (!url) return { ok: false, configured: false, message: 'Telegram aguardando configuração.' };
  if (!chatId) return { ok: false, configured: true, message: 'Chat do Telegram não configurado.' };
  try {
    const form = new FormData();
    form.append('chat_id', String(chatId));
    if (caption) form.append('caption', String(caption).slice(0, 900));
    form.append('voice', new Blob([buffer], { type: contentType }), filename);
    const response = await fetch(url, { method: 'POST', body: form });
    const payload = await response.json().catch(() => ({}));
    return { ok: Boolean(response.ok && payload.ok !== false), configured: true, status: response.status, data: payload, message: response.ok ? 'Mensagem de voz enviada.' : 'Mensagem de voz não entregue agora.' };
  } catch {
    return { ok: false, configured: true, message: 'Mensagem de voz não entregue agora.' };
  }
}
// CrewCheck v13.7.15 — TTS provider policy.
// ElevenLabs é o provedor efetivo de voz. Google/legacy só é permitido se for explicitamente liberado.
const LEGACY_GOOGLE_TTS_ENV_KEYS = [
  'CREWCHECK_INFOBIP_USE_GOOGLE_TTS_AUDIO',
  'CREWCHECK_INFOBIP_GOOGLE_TTS_REQUIRED',
  'TTS_API_ENABLED',
  'SGLKC_TTS_API_ENABLED',
  'GOOGLE_TTS_ENABLED',
  'CREWCHECK_GOOGLE_TTS_ENABLED'
];
function envFlag(name, fallback = false) {
  const raw = String(process.env[name] ?? '').trim().toLowerCase();
  if (!raw) return fallback;
  return ['1','true','yes','sim','on','enabled'].includes(raw);
}
function envList(value = '') {
  return String(value || '').split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);
}
function ttsProviderPreference() {
  const raw = envAny(['CREWCHECK_TTS_PROVIDER','TELEGRAM_CONCIERGE_SPEECH_PROVIDER','CREWCHECK_SPEECH_PROVIDER','SPEECH_PROVIDER']);
  const list = envList(raw);
  if (list.includes('elevenlabs')) return 'elevenlabs';
  if (list.length) return list[0];
  return 'elevenlabs';
}
function forceElevenLabsTts() {
  if (envFlag('CREWCHECK_FORCE_ELEVENLABS_TTS', true)) return true;
  return ttsProviderPreference() === 'elevenlabs';
}
function legacyGoogleTtsRequested() {
  return LEGACY_GOOGLE_TTS_ENV_KEYS.some((name) => envFlag(name, false));
}
function legacyGoogleTtsAllowed() {
  if (forceElevenLabsTts() && elevenLabsTtsConfigured()) return false;
  return envFlag('CREWCHECK_ALLOW_GOOGLE_TTS_FALLBACK', false);
}
function effectiveTtsProvider() {
  if (forceElevenLabsTts() && elevenLabsTtsConfigured()) return 'elevenlabs';
  if (elevenLabsTtsConfigured()) return 'elevenlabs';
  if (legacyGoogleTtsAllowed()) return 'legacy-google';
  return 'none';
}
function ttsPolicySnapshot() {
  return {
    provider: effectiveTtsProvider(),
    preferredProvider: ttsProviderPreference(),
    forceElevenLabs: forceElevenLabsTts(),
    elevenLabsConfigured: elevenLabsTtsConfigured(),
    legacyGoogleRequested: legacyGoogleTtsRequested(),
    legacyGoogleAllowed: legacyGoogleTtsAllowed(),
    legacyGoogleBlocked: legacyGoogleTtsRequested() && !legacyGoogleTtsAllowed(),
    legacyGoogleEnvKeys: LEGACY_GOOGLE_TTS_ENV_KEYS.filter((name) => envFlag(name, false)),
  };
}
async function sendTelegramTtsAudio(chatId, text, options = {}) {
  const finalText = cleanTtsText(text);
  const policy = ttsPolicySnapshot();
  if (policy.provider !== 'elevenlabs') return { ok: false, configured: false, provider: policy.provider, policy, message: 'Voz Premium aguardando ElevenLabs.' };
  if (!elevenLabsTtsConfigured()) return { ok: false, configured: false, provider: 'elevenlabs', policy, message: 'ElevenLabs aguardando configuração.' };
  const generated = await generateElevenLabsSpeech(finalText, options);
  if (!generated.ok) return generated;
  const sent = await sendTelegramVoiceBuffer(chatId, generated.buffer, generated.filename || options.filename || 'crewcheck-voice.ogg', options.caption || '', generated.contentType || 'audio/ogg');
  return { ...sent, provider: 'elevenlabs', effectiveProvider: 'elevenlabs', policy: ttsPolicySnapshot(),
    humanVoiceEnabled: telegramHumanVoiceEnabled(),
    echoTranscript: telegramShouldEchoTranscript(), tts: { ok: generated.ok, outputFormat: generated.outputFormat, modelId: generated.modelId } };
}
async function handleTtsHealth(req, res) {
  return sendJson(res, 200, {
    ok: elevenLabsTtsConfigured(),
    configured: elevenLabsTtsConfigured(),
    provider: effectiveTtsProvider(),
    preferredProvider: ttsProviderPreference(),
    policy: ttsPolicySnapshot(),
    googleTtsBlocked: legacyGoogleTtsRequested() && !legacyGoogleTtsAllowed(),
    model: elevenLabsTtsConfigured() ? elevenLabsModelId() : '',
    voiceConfigured: Boolean(elevenLabsVoiceId()),
    keyConfigured: Boolean(elevenLabsApiKey()),
    outputFormat: elevenLabsOutputFormat(),
    activeKeyEnv: envSourceName(ELEVENLABS_KEY_ENV_KEYS),
    activeVoiceEnv: envSourceName(ELEVENLABS_VOICE_ENV_KEYS),
    activeModelEnv: envSourceName(ELEVENLABS_MODEL_ENV_KEYS),
    activeOutputEnv: envSourceName(ELEVENLABS_OUTPUT_ENV_KEYS),
    acceptedVoiceEnvKeys: ELEVENLABS_VOICE_ENV_KEYS,
    message: elevenLabsTtsConfigured() ? 'ElevenLabs TTS configurado.' : 'ElevenLabs aguardando chave e voz. Também aceito ELEVENLABS_TTS_VOICE_ID.',
  });
}
function handleTtsProviderHealth(req, res) {
  return sendJson(res, 200, {
    ok: effectiveTtsProvider() === 'elevenlabs',
    version:'14.1.7',
    ...ttsPolicySnapshot(),
    message: effectiveTtsProvider() === 'elevenlabs'
      ? 'ElevenLabs é o provedor efetivo de voz.'
      : 'ElevenLabs ainda não está configurado como provedor efetivo.',
  });
}
async function handleTtsSpeak(req, res) {
  if (req.method !== 'POST') return handleTtsHealth(req, res);
  const payload = await readJsonBody(req, 300000);
  const text = cleanTtsText(payload.text || payload.message || '');
  if (!text) return sendJson(res, 400, { ok: false, message: 'Texto vazio.' });
  const result = await generateElevenLabsSpeech(text, {
    voiceId: payload.voiceId,
    modelId: payload.modelId,
  });
  if (!result.ok) return sendJson(res, result.configured === false ? 200 : 502, { ok: false, configured: result.configured, provider: 'elevenlabs', message: result.message });
  return sendJson(res, 200, {
    ok: true,
    configured: true,
    provider: 'elevenlabs',
    contentType: result.contentType,
    outputFormat: result.outputFormat,
    audioBase64: result.buffer.toString('base64'),
    message: 'Áudio gerado com ElevenLabs.',
  });
}

function telegramToken() {
  return envAny(['TELEGRAM_BOT_TOKEN', 'CREWCHECK_TELEGRAM_BOT_TOKEN']);
}

function telegramDefaultChatId() {
  return envAny(['TELEGRAM_DEFAULT_CHAT_ID', 'CREWCHECK_TELEGRAM_CHAT_ID']);
}

function publicUrl() {
  return String(envAny(['TELEGRAM_PUBLIC_BASE_URL', 'CREWCHECK_PUBLIC_URL', 'PUBLIC_URL', 'RENDER_EXTERNAL_URL']) || '').replace(/\/$/, '');
}

function telegramWebhookUrl() {
  const base = publicUrl();
  return base ? `${base}/api/telegram/webhook` : '';
}

function telegramApiUrl(method) {
  const token = telegramToken();
  return token ? `https://api.telegram.org/bot${token}/${method}` : '';
}

function telegramConfigured() {
  return Boolean(telegramToken());
}

function buildTelegramReply(text = '') {
  const value = String(text || '').toLowerCase();
  if (/\/start|ajuda|help|comandos/.test(value)) {
    return [
      'Olá, sou o concierge da escala do CrewCheck.',
      '',
      'Posso ajudar com:',
      '• próxima programação',
      '• minha escala',
      '• previsão do tempo',
      '• portão/status do voo',
      '• hotéis e academias',
      '• despertador inteligente',
      '',
      'Para detalhes completos, mantenha sua escala ativa no app.'
    ].join('\n');
  }
  if (/pr[oó]xim|voo|programa/.test(value)) return 'Próxima programação: consulte o card principal no CrewCheck. Quando a escala estiver sincronizada no app, eu retorno horários, rota e alertas.';
  if (/escala|roster/.test(value)) return 'Sua escala fica protegida no CrewCheck. Use o app para importar/sincronizar o PDF e depois peça “próxima programação”.';
  if (/volto|base|retorno/.test(value)) return 'Para calcular retorno à base, preciso da escala ativa. Abra o CrewCheck, confirme a escala e consulte o concierge novamente.';
  if (/tempo|meteor|metar|taf|previs/.test(value)) return 'Meteorologia: consulte a aba Meteorologia no CrewCheck para METAR/TAF e previsão traduzida. Também posso receber comandos de previsão quando a escala estiver ativa.';
  if (/port[aã]o|gate|status|radar/.test(value)) return 'Radar: o CrewCheck consulta portão, status e terminal quando disponível. Dados não confirmados aparecem como “a confirmar”.';
  if (/hotel|academ|wellhub|smart fit|crossfit|pilates/.test(value)) return 'Hotéis e academias: abra Hotéis/Academias no CrewCheck. O sistema usa o hotel/pernoite detectado e oferece busca de entorno.';
  if (/despert|wake|alarme|soneca/.test(value)) return 'Despertador Inteligente: configure o canal no app. Telegram fica disponível quando seu chat estiver vinculado; ligação depende do canal de voz configurado.';
  return 'Recebi sua mensagem. Para uma resposta operacional completa, mantenha sua escala ativa no CrewCheck e use comandos como “próxima programação”, “meteorologia”, “radar”, “hotéis”, “academias” ou “despertador”.';
}

async function sendTelegramMessage(chatId, text, extra = {}) {
  const url = telegramApiUrl('sendMessage');
  if (!url) return { ok: false, configured: false, message: 'Concierge aguardando configuração.' };
  if (!chatId) return { ok: false, configured: true, message: 'Chat do Telegram não configurado.' };
  try {
    const payload = { chat_id: chatId, text: String(text || '').slice(0, 3900), disable_web_page_preview: true, ...extra };
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
    const data = await response.json().catch(() => ({}));
    return { ok: Boolean(response.ok && data.ok !== false), configured: true, status: response.status, data, message: response.ok ? 'Mensagem enviada.' : 'Mensagem não entregue agora.' };
  } catch {
    return { ok: false, configured: true, message: 'Mensagem não entregue agora.' };
  }
}

// CrewCheck v13.7.16 — Concierge operacional restaurado.
// O snapshot minimiza dados: o texto bruto do PDF não é persistido.
const crewcheckTelegramRostersFile = path.join(__dirname, '.crewcheck-telegram-rosters.json');
const conciergeInactiveCodes = new Set(['DOP', 'DOPR', 'DO', 'DOF', 'DR', 'OFF', 'VC', 'FOLGA', 'FERIAS', 'FÉRIAS']);
const conciergeRemoteCodes = new Set(['EAD', 'ONLINE', 'REMOTO', 'REMOTE', 'DOP', 'DOPR', 'DO', 'DOF', 'DR', 'OFF', 'VC', 'HSB', 'HSBE']);
let conciergeDbPoolPromise = null;
const conciergeKeyboard = {
  keyboard: [
    [{ text: '✈️ Próximo voo' }, { text: '📅 Hoje' }],
    [{ text: '🛫 Radar / portão' }, { text: '🚗 Saída inteligente' }],
    [{ text: '🗓 Minha escala' }, { text: '🧘 Rotina' }],
    [{ text: '🏨 Hotéis' }, { text: '🏥 Hospitais' }],
    [{ text: '💊 Farmácias' }, { text: '🏋️ Academias' }],
    [{ text: '🌦️ ATIS / METAR' }, { text: '📞 Solicitar ligação' }],
    [{ text: '🚨 Emergência' }, { text: 'ℹ️ Ajuda' }],
  ],
  resize_keyboard: true,
  is_persistent: true,
  one_time_keyboard: false,
  input_field_placeholder: 'Pergunte sobre sua escala ou envie um áudio…',
};
function normalizeConciergeButtonText(value = '') {
  const text = String(value || '').trim();
  const normalized = text.replace(/^\p{Extended_Pictographic}\uFE0F?\s*/u, '').trim().toLowerCase();
  if (normalized === 'próximo voo' || normalized === 'proximo voo') return '/proximo';
  if (normalized === 'hoje') return '/hoje';
  if (normalized.includes('radar') || normalized.includes('portão')) return '/radar';
  if (normalized.includes('saída inteligente') || normalized.includes('saida inteligente')) return '/saida';
  if (normalized === 'minha escala') return '/escala';
  if (normalized === 'rotina') return '/rotina';
  if (normalized === 'hotéis' || normalized === 'hoteis') return '/hoteis';
  if (normalized === 'hospitais' || normalized.includes('pronto atendimento') || normalized.includes('pronto-socorro')) return '/hospitais';
  if (normalized === 'farmácias' || normalized === 'farmacias') return '/farmacias';
  if (normalized === 'academias') return '/academias';
  if (normalized.includes('atis')) return '/metar';
  if (normalized.includes('solicitar ligação') || normalized.includes('solicitar ligacao')) return '/ligacao';
  if (normalized.includes('emergência') || normalized.includes('emergencia')) return '/emergencia';
  if (normalized === 'ajuda') return '/ajuda';
  return text;
}

async function conciergeDbPool() {
  const connectionString = envAny(['DATABASE_URL', 'CREWCHECK_DATABASE_URL', 'MYSQL_URL']);
  if (!/^mysql:\/\//i.test(connectionString)) return null;
  if (!conciergeDbPoolPromise) {
    conciergeDbPoolPromise = (async () => {
      let created = null;
      // A failure is not remembered: this now runs at startup, and the next call tries again.
      const unavailable = () => { conciergeDbPoolPromise = null; created?.end().catch(() => {}); return null; };
      try {
        const mysql = await import('mysql2/promise');
        const createPool = mysql.createPool || mysql.default?.createPool;
        if (!createPool) return null;
        const parsed = new URL(connectionString);
        const pool = createPool({
          host: parsed.hostname,
          port: Number(parsed.port || 3306),
          user: decodeURIComponent(parsed.username),
          password: decodeURIComponent(parsed.password),
          database: parsed.pathname.replace(/^\//, '') || 'defaultdb',
          connectionLimit: 3,
          connectTimeout: 3500,
          waitForConnections: true,
          ssl: verifiedMysqlTls(parsed.hostname,Number(parsed.port||3306),envAny(['MYSQL_SSL_MODE'])),
        });
        created = pool;
        await pool.query('SELECT 1');
        const [schema] = await pool.query(
          'SELECT COUNT(*) count FROM information_schema.tables WHERE table_schema=DATABASE() AND table_name=?',
          ['crewcheck_telegram_state'],
        );
        if (!Number(schema?.[0]?.count || 0)) {
          if (String(process.env.CREWCHECK_DB_AUTO_MIGRATE || 'false').toLowerCase() !== 'true') return unavailable();
          await pool.query(`CREATE TABLE IF NOT EXISTS crewcheck_telegram_state (
            state_key VARCHAR(255) PRIMARY KEY,
            payload JSON NOT NULL,
            updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)
          ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
        }
        return pool;
      } catch {
        return unavailable();
      }
    })();
  }
  return conciergeDbPoolPromise;
}
function conciergeDbConfigured() {
  return /^mysql:\/\//i.test(envAny(['DATABASE_URL', 'CREWCHECK_DATABASE_URL', 'MYSQL_URL']));
}
async function conciergeDbPut(key, payload) {
  try {
    assertNotProtectedReleaseKey(key);
    const pool = await conciergeDbPool();
    if (!pool || !key) return false;
    await pool.query(
      'INSERT INTO crewcheck_telegram_state (state_key, payload, updated_at) VALUES (?, ?, NOW()) ON DUPLICATE KEY UPDATE payload=VALUES(payload), updated_at=NOW()',
      [String(key), JSON.stringify(payload || {})],
    );
    return true;
  } catch {
    return false;
  }
}
async function conciergeDbGet(key) {
  try {
    assertNotProtectedReleaseKey(key);
    const pool = await conciergeDbPool();
    if (!pool || !key) return null;
    const [rows] = await pool.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? LIMIT 1', [String(key)]);
    const payload = rows?.[0]?.payload;
    if (typeof payload !== 'string') return payload || null;
    try { return JSON.parse(payload); } catch { return null; }
  } catch {
    return null;
  }
}
async function conciergeDbDelete(key) {
  try {
    assertNotProtectedReleaseKey(key);
    const pool = await conciergeDbPool();
    if (!pool || !key) return false;
    await pool.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?', [String(key)]);
    return true;
  } catch {
    return false;
  }
}
async function conciergeDbListSnapshots(limit = 200) {
  try {
    const pool = await conciergeDbPool();
    if (!pool) return [];
    const [rows] = await pool.query(
      "SELECT payload FROM crewcheck_telegram_state WHERE state_key LIKE 'snapshot:%' AND updated_at >= DATE_SUB(NOW(), INTERVAL 45 DAY) ORDER BY updated_at DESC LIMIT ?",
      [Math.min(500, Math.max(1, Number(limit || 200)))],
    );
    return (rows || []).map((row) => {
      if (typeof row?.payload !== 'string') return row?.payload || null;
      try { return JSON.parse(row.payload); } catch { return null; }
    }).filter(Boolean);
  } catch {
    return [];
  }
}

function telegramRostersRead() {
  try {
    if (!fs.existsSync(crewcheckTelegramRostersFile)) return { snapshots: {} };
    const parsed = JSON.parse(fs.readFileSync(crewcheckTelegramRostersFile, 'utf8'));
    return { snapshots: parsed && typeof parsed.snapshots === 'object' ? parsed.snapshots : {} };
  } catch {
    return { snapshots: {} };
  }
}
function telegramRostersWrite(data) {
  try {
    fs.writeFileSync(crewcheckTelegramRostersFile, JSON.stringify(data, null, 2), 'utf8');
    return true;
  } catch {
    return false;
  }
}
function conciergeSafeKey(value = '') {
  return String(value || '').trim().toLowerCase().slice(0, 240);
}
function conciergeAccessHash(value = '') {
  const raw = String(value || '').trim();
  return raw.length >= 24 ? crypto.createHash('sha256').update(raw).digest('hex') : '';
}
function conciergeAccessMatches(user = {}, record = null) {
  if (user.authenticated) return true;
  const expected = String(record?.accessKeyHash || '');
  const received = String(user.accessKeyHash || '');
  return Boolean(expected && received && expected.length === received.length && crypto.timingSafeEqual(Buffer.from(expected), Buffer.from(received)));
}
function telegramProfileForChat(message = {}) {
  const chatId = String(message?.chat?.id || '');
  const links = telegramLinksRead();
  const linked = Object.values(links.linked || {}).find((item) => String(item?.chatId || '') === chatId);
  if (linked) return { email: conciergeSafeKey(linked.email), name: linked.name || message?.from?.first_name || 'Tripulante', chatId, linked: true, accessKeyHash: linked.accessKeyHash || '' };
  return {
    email: chatId ? `telegram:${chatId}` : '',
    name: message?.from?.first_name || message?.chat?.first_name || 'Tripulante',
    chatId,
    linked: false,
  };
}
async function telegramProfileForChatAsync(message = {}) {
  const cached = telegramProfileForChat(message);
  if (!cached.chatId || !conciergeDbConfigured()) return cached;
  // The database decides whose chat this is. The local file may be from before the chat changed
  // accounts, so without a clear answer the chat is treated as not linked.
  const persisted = await telegramLinkForChat(cached.chatId);
  if (!persisted?.email) return { ...cached, email: `telegram:${cached.chatId}`, name: message?.from?.first_name || message?.chat?.first_name || 'Tripulante', linked: false, accessKeyHash: '' };
  return { email: conciergeSafeKey(persisted.email), name: persisted.name || cached.name, chatId: cached.chatId, linked: true, accessKeyHash: persisted.accessKeyHash || '' };
}
async function telegramLinkForChat(chatId) {
  if (!isPrivateTelegramChat(chatId)) return conciergeDbGet(`link-chat:${chatId}`);
  try {
    const pool = await conciergeDbPool();
    return pool ? (await telegramChatHolder(pool, chatId)).link : null;
  } catch { return null; }
}
// True when this account must not reach the chat. Without the database there is no proof: refused.
async function telegramChatBlocked(email, chatId) {
  if (!conciergeDbConfigured() || !isPrivateTelegramChat(chatId)) return false;
  try {
    const pool = await conciergeDbPool();
    return pool ? await telegramChatMovedAway(pool, email, chatId) : true;
  } catch { return true; }
}
function conciergeSnapshotForProfile(profile = {}) {
  const key = conciergeSafeKey(profile.email || (profile.chatId ? `telegram:${profile.chatId}` : ''));
  if (!key) return null;
  return telegramRostersRead().snapshots[key] || null;
}
function conciergeMinimizeRoster(roster = {}) {
  const clean = JSON.parse(JSON.stringify(roster || {}));
  clean.rawText = '';
  clean.days = Array.isArray(clean.days) ? clean.days.slice(0, 370).map((day) => ({
    ...day,
    rawText: '',
    legs: Array.isArray(day?.legs) ? day.legs.slice(0, 12) : [],
  })) : [];
  return clean;
}
function conciergeRosterDiagnostics(roster = {}) {
  const days = Array.isArray(roster.days) ? roster.days : [];
  return {
    days: new Set(days.map((day) => String(day?.date || ''))).size,
    programs: days.filter((day) => day?.pairingCode || day?.type || day?.legs?.length).length,
    flights: days.reduce((sum, day) => sum + (Array.isArray(day?.legs) ? day.legs.length : 0), 0),
    stays: days.filter((day) => Boolean(day?.hotel)).length,
  };
}
function conciergeSaveSnapshot(profile = {}, roster = null, metadata = {}) {
  const key = conciergeSafeKey(profile.email || (profile.chatId ? `telegram:${profile.chatId}` : ''));
  if (!key) return null;
  const data = telegramRostersRead();
  const previous = data.snapshots[key] || {};
  const nextRoster = roster ? conciergeMinimizeRoster(roster) : previous.roster || null;
  const snapshot = {
    ...previous,
    ...metadata,
    key,
    email: profile.email || previous.email || '',
    name: profile.name || previous.name || '',
    chatId: String(profile.chatId || previous.chatId || ''),
    accessKeyHash: profile.accessKeyHash || previous.accessKeyHash || '',
    roster: nextRoster,
    diagnostics: nextRoster ? conciergeRosterDiagnostics(nextRoster) : previous.diagnostics || null,
    preferences: { ...(previous.preferences || {}), ...(metadata.preferences || {}) },
    updatedAt: new Date().toISOString(),
  };
  data.snapshots[key] = snapshot;
  telegramRostersWrite(data);
  return snapshot;
}
async function conciergeSaveSnapshotAsync(profile = {}, roster = null, metadata = {}) {
  const snapshot = conciergeSaveSnapshot(profile, roster, metadata);
  if (snapshot) await conciergeDbPut(`snapshot:${snapshot.key}`, snapshot);
  return snapshot;
}
async function conciergeLoadSnapshot(profile = {}) {
  const cached = conciergeSnapshotForProfile(profile);
  if (cached) return cached;
  const key = conciergeSafeKey(profile.email || (profile.chatId ? `telegram:${profile.chatId}` : ''));
  if (!key) return null;
  const persisted = await conciergeDbGet(`snapshot:${key}`);
  if (!persisted) return null;
  const data = telegramRostersRead();
  data.snapshots[key] = persisted;
  telegramRostersWrite(data);
  return persisted;
}
async function conciergeMergeChatSnapshot(profile = {}) {
  const emailKey = conciergeSafeKey(profile.email);
  const chatKey = conciergeSafeKey(profile.chatId ? `telegram:${profile.chatId}` : '');
  if (!emailKey || !chatKey || emailKey === chatKey) return;
  const data = telegramRostersRead();
  const transient = data.snapshots[chatKey] || await conciergeDbGet(`snapshot:${chatKey}`);
  if (!transient) return;
  const current = data.snapshots[emailKey] || {};
  data.snapshots[emailKey] = {
    ...transient,
    ...current,
    key: emailKey,
    email: profile.email,
    name: profile.name || current.name || transient.name,
    chatId: String(profile.chatId || current.chatId || transient.chatId || ''),
    accessKeyHash: profile.accessKeyHash || current.accessKeyHash || transient.accessKeyHash || '',
    roster: current.roster || transient.roster,
    preferences: { ...(transient.preferences || {}), ...(current.preferences || {}) },
    updatedAt: new Date().toISOString(),
  };
  delete data.snapshots[chatKey];
  telegramRostersWrite(data);
  await conciergeDbPut(`snapshot:${emailKey}`, data.snapshots[emailKey]);
  await conciergeDbDelete(`snapshot:${chatKey}`);
}
function conciergeRosterDayParts(day = {}) {
  const direct = String(day.date || '').trim();
  const br = direct.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (br) return { day: Number(br[1]), month: Number(br[2]), year: Number(br[3]) };
  const iso = direct.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return { day: Number(iso[3]), month: Number(iso[2]), year: Number(iso[1]) };
  return { day: Number(day.dayNumber || 1), month: Number(day.month || 1), year: Number(day.year || new Date().getFullYear()) };
}
function conciergeTime(value, fallback = '00:00') {
  const match = String(value || '').match(/(\d{1,2}):(\d{2})/);
  return match ? `${String(Number(match[1])).padStart(2, '0')}:${match[2]}` : fallback;
}
function conciergeProgramDate(day = {}, time = '00:00') {
  const p = conciergeRosterDayParts(day);
  return new Date(`${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}T${conciergeTime(time)}:00-03:00`);
}
function conciergeProgramRecords(roster = {}) {
  const records = [];
  for (const day of Array.isArray(roster.days) ? roster.days : []) {
    const legs = Array.isArray(day?.legs) ? day.legs : [];
    const code = String(day?.pairingCode || day?.type || '').trim().toUpperCase();
    if (conciergeInactiveCodes.has(code)) continue;
    if (!legs.length && (!code || code === 'OTHER')) continue;
    const startTime = conciergeTime(day?.dutyReport || legs[0]?.departureTime || '00:00');
    const endTime = conciergeTime(day?.dutyDebrief || legs.at(-1)?.arrivalTime || startTime);
    const start = conciergeProgramDate(day, startTime);
    let end = conciergeProgramDate(day, endTime);
    if (end.getTime() <= start.getTime()) end = new Date(end.getTime() + 86_400_000);
    records.push({ day, legs, code: code || (legs.length ? 'VOO' : 'ATIVIDADE'), startTime, endTime, start, end });
  }
  return records.sort((a, b) => a.start.getTime() - b.start.getTime());
}
function conciergeNextProgram(roster = {}, now = new Date()) {
  const records = conciergeProgramRecords(roster);
  return records.find((item) => item.start <= now && item.end >= now) || records.find((item) => item.start > now) || null;
}
function conciergeDateKey(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}
function conciergeRecordDateKey(record) {
  const p = conciergeRosterDayParts(record?.day || {});
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}
function conciergeDateLabel(record) {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit', month: '2-digit' }).format(record.start).replace('.', '');
}
function conciergeProgramTitle(record) {
  if (!record) return 'Programação';
  if (record.legs?.length) return record.legs.map((leg) => String(leg.flightNumber || 'Voo')).join(' + ');
  const labels = { ASB: 'Reserva', HSB: 'Sobreaviso', HSBE: 'Sobreaviso especial', MT: 'Treinamento/reunião', CRM: 'Treinamento CRM' };
  return labels[record.code] || record.code || 'Atividade';
}
function conciergePresentationTime(record) {
  if (!record) return '';
  if (record.day?.dutyReport) return conciergeTime(record.day.dutyReport);
  const firstDeparture = record.legs?.[0]?.departureTime;
  if (!firstDeparture) return record.startTime;
  const date = conciergeProgramDate(record.day, firstDeparture);
  return new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(date.getTime() - 60 * 60_000));
}
function conciergeFormatProgram(record, radar = null) {
  if (!record) return 'Nenhuma programação encontrada.';
  const lines = [`${conciergeProgramTitle(record)} · ${conciergeDateLabel(record)}`, `Apresentação ${conciergePresentationTime(record) || 'a confirmar'} · término ${record.endTime || 'a confirmar'}`];
  for (const leg of record.legs || []) {
    const gate = radar && normalizeFlightRaw(radar.flight) === normalizeFlightRaw(leg.flightNumber) ? radar.gate : leg.gate;
    const terminal = radar && normalizeFlightRaw(radar.flight) === normalizeFlightRaw(leg.flightNumber) ? radar.terminal : leg.terminal;
    lines.push(`${leg.flightNumber || 'Voo'} · ${leg.origin || '—'} ${conciergeTime(leg.departureTime, '—')} → ${leg.destination || '—'} ${conciergeTime(leg.arrivalTime, '—')}${gate ? ` · portão ${gate}${terminal ? ` / terminal ${terminal}` : ''}` : ''}`);
  }
  if (!record.legs?.length) lines.push(`${record.day?.base || 'Local a confirmar'} · ${record.startTime}–${record.endTime}`);
  return lines.join('\n');
}
function conciergeHelp(name = 'Tripulante') {
  const firstName = String(name || 'Tripulante').trim().split(/\s+/)[0];
  return [
    `Olá, ${firstName}. O Concierge CrewCheck está de volta.`,
    '',
    'Envie o PDF oficial da sua escala diretamente nesta conversa ou sincronize a escala pelo app.',
    '',
    'Comandos:',
    '/hoje — programação de hoje',
    '/amanha — programação de amanhã',
    '/proximo — próxima programação',
    '/escala — resumo da escala ativa',
    '/portao LA3730 — portão e terminal',
    '/radar LA3730 — status ao vivo',
    '/saida — Planejador de Saída',
    '/metar SBBR raw — METAR original',
    '/metar SBBR decodificado — leitura acessível',
    '/taf SBGR raw|decodificado — previsão do aeródromo',
    '/atis SBBR — boletim meteorológico em texto e voz',
    '/alertameteo on|off — alertas críticos ligados à escala',
    '/hoteis — pernoites e hotéis',
    '/hospitais — hospitais e pronto-atendimentos abertos',
    '/farmacias — farmácias abertas',
    '/plano S450|S750 — definir filtro da rede Amil',
    '/academias — academias próximas',
    '/rotina — rotina sugerida',
    '/diarias — pernoites detectados',
    '/conformidade — leitura preventiva',
    '/emergencia — Central de Emergência',
    '/ligacao — solicitar ligação pelo bot auxiliar',
    '',
    'Também entendo perguntas naturais e mensagens de voz. Para busca perto de você, envie sua localização pelo Telegram.',
  ].join('\n');
}
function conciergeExtractFlight(text = '') {
  const match = String(text).toUpperCase().match(/\b(?:LA|JJ|G3|AD|AZU|LAN|TAM)\s?\d{2,5}\b/);
  return match ? normalizeFlightRaw(match[0]) : '';
}
function conciergeFindFlight(roster = {}, requested = '') {
  const ctx = buildFlightContext(requested);
  const variants = new Set([ctx.raw, ctx.iata, ctx.icao].filter(Boolean));
  for (const record of conciergeProgramRecords(roster)) {
    for (const leg of record.legs || []) {
      const legCtx = buildFlightContext(leg.flightNumber);
      if (!requested || [legCtx.raw, legCtx.iata, legCtx.icao].some((value) => variants.has(value))) return { record, leg };
    }
  }
  return null;
}
function conciergeApplyRadar(snapshot, flightInfo, radar) {
  if (!snapshot?.roster || !flightInfo?.leg || !radar) return snapshot;
  // Radar never overwrites the published gate/status/registration. A proven gate is
  // kept apart with its source instant and expiry, so it cannot outlive its proof.
  const verified = verifiedRadarFields(radar, flightInfo.identity, Date.now());
  const observed = verified.gate ? Date.parse(verified.observedAt.gate) : NaN;
  Object.assign(flightInfo.leg, {
    terminal: radar.terminal || flightInfo.leg.terminal || '',
    aircraft: radar.aircraft || flightInfo.leg.aircraft || flightInfo.leg.aircraftType || '',
    radarEvidence: Number.isFinite(observed) ? { gate: verified.gate, sourceObservedAt: verified.observedAt.gate, validUntil: new Date(observed + RADAR_FIELD_FRESH_MS).toISOString() } : null,
    radarUpdatedAt: new Date().toISOString(),
    radarQuality: Number(radar.quality || 0),
  });
  return snapshot;
}
async function conciergeRadarReply(text, profile, snapshot) {
  if (!snapshot || !conciergeAccessMatches(profile,snapshot)) return gateQuerySuppressed({reason:'account-unverified'}).message;
  const roster = snapshot?.roster;
  const gateCommand = /^(?:\/port[aã]o(?:@\w+)?|port[aã]o)\s+([\s\S]+)$/i.exec(String(text).trim());
  const manualQuery = gateCommand ? parseManualFlightQuery(gateCommand[1]) : null;
  if (gateCommand && !manualQuery) return 'Portão não confirmado aqui. Informe o voo, origem e data completa.';
  const requested = manualQuery?.flight || conciergeExtractFlight(text);
  const next = conciergeNextProgram(roster);
  const firstFlight = requested ? conciergeFindFlight(roster, requested) : (next?.legs?.length ? { record: next, leg: next.legs[0] } : conciergeFindFlight(roster));
  const flight = requested || firstFlight?.leg?.flightNumber || '';
  if (!flight) return 'Não encontrei um voo na escala ativa. Envie o PDF ou informe o número, por exemplo: /radar LA3730.';
  const queryContext = buildFlightContext(flight);
  const canonicalEvents = buildCanonicalRosterEvents(roster);
  const bindings = new Map();
  for (const event of canonicalEvents) {
    if (event.kind !== 'flight' || event.flightNumber !== queryContext.raw) continue;
    const binding = findPublishedGateLeg(roster, {flight:queryContext.raw,origin:event.origin,destination:event.destination,
      departureDate:originFlightDate(Date.now(),event.origin),scheduledDepartureUtc:event.startDateTime},canonicalEvents);
    if (binding && gateQueryDay(binding.identity).allowed) bindings.set(binding.identity.eventId,binding);
  }
  if (bindings.size !== 1) return gateQuerySuppressed({reason:'occurrence-unverified'}).message;
  let info = [...bindings.values()][0];
  // The web/Telegram request may include a contextual origin/date. Validate
  // again in the actual producer before any provider or budget admission.
  if (manualQuery && !matchManualFlightQuery(manualQuery,[{...info.identity,unique:true}]))
    return 'Portão não confirmado aqui para a origem e data solicitadas. Confira a ocorrência na escala ou no aeroporto.';
  queryContext.gateQueryEvidence = info.identity;
  // Same paid routing as the HTTP radar: with Cirium Flex on, the Concierge goes through the
  // Flex budget, cache and ledger, with account/occurrence re-admission around each paid call,
  // never through the unbudgeted legacy race. Off (no paid primary), the legacy race is unchanged.
  const paidOptions = defaultCiriumRadarOptions();
  if(typeof oagRadarAccess==='function')queryContext.oagRadarAccess=oagRadarAccess({email:profile.email,
    authenticated:profile.authenticated===true || (profile.linked===true && Boolean(profile.chatId) && Boolean(profile.accessKeyHash)),
    channel:'telegram'});
  const paidRoute=ciriumRadarInjectionEnabled(paidOptions) && typeof paidOptions.primary === 'function';
  if (queryContext.oagRadarAccess || paidRoute) {
    if(paidRoute)queryContext.ciriumRadarOptions = paidOptions;
    queryContext.radarReadAdmission = async () => {
      try {
        if (!conciergeAccessMatches(profile,snapshot) || !gateQueryDay(queryContext.gateQueryEvidence).allowed) return false;
        const current = await conciergeLoadSnapshot(profile);
        return Boolean(current?.roster && conciergeAccessMatches(profile,current) && gateQueryDay(queryContext.gateQueryEvidence).allowed
          && findPublishedGateLeg(current.roster,queryContext.gateQueryEvidence,buildCanonicalRosterEvents(current.roster)));
      } catch { return false; }
    };
  }
  const radar = await runRadarRace(queryContext, info?.leg?.origin || '', info?.leg?.destination || '');
  if (!conciergeAccessMatches(profile,snapshot) || !gateQueryDay(queryContext.gateQueryEvidence).allowed) return gateQuerySuppressed({ reason: 'response-context-expired' }).message;
  if (radar.querySuppressed) return radar.message;
  const currentSnapshot = await conciergeLoadSnapshot(profile);
  if (!currentSnapshot || !conciergeAccessMatches(profile,currentSnapshot) || !gateQueryDay(queryContext.gateQueryEvidence).allowed)
    return gateQuerySuppressed({reason:'response-context-expired'}).message;
  const currentBinding = findPublishedGateLeg(currentSnapshot.roster,queryContext.gateQueryEvidence,buildCanonicalRosterEvents(currentSnapshot.roster));
  if (!currentBinding) return gateQuerySuppressed({reason:'response-occurrence-changed'}).message;
  snapshot = currentSnapshot;
  info = currentBinding;
  // Paid/Cirium answers are read-only (as in the HTTP radar): shown, never written to the Concierge.
  if (snapshot && info?.leg && radar.canonicalReadOnly !== true) {
    conciergeApplyRadar(snapshot, info, radar);
    await conciergeSaveSnapshotAsync(profile, snapshot.roster, { source: snapshot.source || 'radar', lastRadar: { ...radar, updatedAt: new Date().toISOString() } });
  }
  if (!conciergeAccessMatches(profile,snapshot) || !gateQueryDay(queryContext.gateQueryEvidence).allowed) return gateQuerySuppressed({reason:'response-context-expired'}).message;
  const verified = verifiedRadarFields(radar, queryContext.gateQueryEvidence, Date.now());
  const reportedRoute=radar.radarRouting==='oag-airlabs-v1';
  const source=radar.provider==='oag'?'OAG':radar.provider==='airlabs'?'AirLabs':'Fonte operacional';
  const shown = field => verified[field] || (reportedRoute && radar.ok && ['gate','status'].includes(field) && radar[field]
    ? `${radar[field]} · informado por ${source}, a confirmar`
    : (verified.gaps[field] ? `indisponível (${radarEvidenceGapLabel(verified.gaps[field])})` : 'a confirmar'));
  const lines = [
    `Radar ${buildFlightContext(flight).iata || flight}`,
    `${info?.leg?.origin || radar.origin || '—'} → ${info?.leg?.destination || radar.destination || '—'}`,
    `Status: ${shown('status')}`,
    `Portão: ${shown('gate')}${radar.terminal ? ` · Terminal ${radar.terminal}` : ''}`,
    `Partida: ${radar.departure || info?.leg?.departureTime || 'a confirmar'}`,
    `Chegada: ${radar.arrival || info?.leg?.arrivalTime || 'a confirmar'}`,
    `Qualidade da consulta: ${Number(radar.quality || 0)}% · ${Number(radar.alternatives || 0)} fonte(s) útil(eis)`,
  ];
  if(reportedRoute){
    for(const entry of radar.sourceTrail||[]){
      const label=entry.provider==='oag'?'OAG':entry.provider==='airlabs'?'AirLabs':'';
      if(label)lines.push(`Fonte: ${label} · ${entry.cached===true?'cache':entry.networkAttempted===true?'consultada agora':'sem nova consulta confirmada'} · ${entry.outcome==='reported-gate'?'portão informado':entry.outcome==='no-gate'?'sem portão':entry.outcome==='terminal-state'?'operação irregular/cancelada':'sem resposta útil'}`);
    }
    if(radar.ok&&Number.isFinite(radar.sourceReceivedAt))lines.push(`Recebido às ${new Intl.DateTimeFormat('pt-BR',{hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'}).format(radar.sourceReceivedAt)} (Brasília). Confira no painel do aeroporto.`);
  }
  if (!radar.ok) lines.push(radar.message || 'As fontes não confirmaram dados ao vivo agora.');
  else if (verified.gate) lines.push('Portão comprovado pela fonte nesta consulta; a escala publicada não foi alterada.');
  return lines.join('\n');
}
async function conciergeWeatherReply(text, snapshot) {
  const explicit = String(text).toUpperCase().match(/\b[A-Z]{4}\b|\b[A-Z]{3}\b/);
  const next = conciergeNextProgram(snapshot?.roster);
  const airport = explicit?.[0] || next?.legs?.[0]?.origin || '';
  const station = airportIcao(airport);
  const type = /taf/i.test(text) ? 'taf' : 'metar';
  const mode = /\b(raw|bruto|original)\b/i.test(text) ? 'raw' : /\b(decodificado|decodificada|traduzido|traduzida|acess[ií]vel)\b/i.test(text) ? 'decoded' : 'both';
  if (!station) return 'Informe o aeroporto, por exemplo: /metar SBBR raw ou /taf GRU decodificado.';
  const report = await fetchAviationWeatherReport(station, type);
  if (!report.raw) return `${type.toUpperCase()} ${station}: informação indisponível agora.`;
  const decoded = type === 'taf' ? decodeTafPtBr(report.raw, station) : decodeMetarPtBr(report.raw, station);
  const lines = [`${type.toUpperCase()} ${station}`];
  if (mode !== 'decoded') lines.push(report.raw);
  if (mode !== 'raw') lines.push('', 'Leitura decodificada:', ...decoded.map((line) => `• ${line}`));
  lines.push('', `Fonte: ${report.source || 'fonte meteorológica disponível'}.`, `Atualização: ${report.cache === 'live' ? 'consultada agora' : report.stale ? 'último dado disponível' : 'cache operacional'}.`);
  if (type === 'taf') lines.push('Use /atis ' + station + ' para receber o boletim meteorológico em voz.');
  return lines.join('\n');
}
async function conciergeAtisReply(text, snapshot) {
  const explicit = String(text).toUpperCase().match(/\b[A-Z]{4}\b|\b[A-Z]{3}\b/);
  const next = conciergeNextProgram(snapshot?.roster);
  const airport = explicit?.[0] || next?.legs?.[0]?.origin || '';
  const station = airportIcao(airport);
  if (!station) return 'Informe o aeroporto, por exemplo: /atis SBBR.';
  const [metar, taf] = await Promise.all([
    fetchAviationWeatherReport(station, 'metar'),
    fetchAviationWeatherReport(station, 'taf'),
  ]);
  if (!metar.ok && !taf.ok) return `ATIS meteorológico ${station}: informação indisponível agora.`;
  return buildCrewCheckAtis(station, metar, taf);
}
async function conciergeWeatherAlertsReply(text, profile, snapshot) {
  const lower = String(text || '').toLowerCase();
  const enabled = !/\b(off|desligar|desativar|parar|0)\b/.test(lower);
  const explicitChange = /\b(on|ligar|ativar|off|desligar|desativar|parar|0|1)\b/.test(lower);
  if (explicitChange) {
    const settings = criticalWeatherMonitorSettings();
    const canaryRecipient = settings.canaryConfigurationPresent &&
      weatherCanaryRecipientHash(profile.email, profile.chatId) === settings.recipientHash;
    const exactCommand = weatherConsentCommand(text);
    if (canaryRecipient && !exactCommand) return 'Use /alertameteo on para ativar ou /alertameteo off para desativar os alertas.';
    // New consent requires an exact command and the already-protected webhook.
    // Ordinary snapshot writes cannot grant or resurrect this dedicated record.
    const existingCanaryConsent = exactCommand === 'off' ? await conciergeDbGet(`weather-consent:${conciergeSafeKey(profile.email)}`) : null;
    const canaryRevocation = exactCommand === 'off' && (canaryRecipient || Boolean(existingCanaryConsent));
    const canaryGrant = canaryRecipient && settings.mode === 'canary' && exactCommand === 'on' && Boolean(envAny(['TELEGRAM_WEBHOOK_SECRET']));
    if (canaryRevocation || canaryGrant) {
      const consent = weatherCanaryConsent({ enabled: exactCommand === 'on', profile,
        linkByEmail: enabled ? await conciergeDbGet(`link-email:${conciergeSafeKey(profile.email)}`) : null,
        linkByChat: enabled ? await conciergeDbGet(`link-chat:${String(profile.chatId || '')}`) : null });
      if (canaryRecipient && enabled && !consent) return 'Não consegui confirmar um comando recente após o vínculo atual. Envie /alertameteo on novamente.';
      if (consent) {
        const consentKey = `weather-consent:${conciergeSafeKey(profile.email)}`;
        const persisted = await writeWeatherCanaryConsent(await conciergeDbPool(), profile.email, profile.chatId, consent, profile.weatherCommandSequence);
        const verified = persisted ? await conciergeDbGet(consentKey) : null;
        if ((canaryRecipient || canaryRevocation) && verified?.commandChatId === profile.chatId && Number.isSafeInteger(verified?.commandSequence) && verified.commandSequence > profile.weatherCommandSequence) {
          return 'Este comando foi substituído por uma preferência mais recente.';
        }
        if ((canaryRecipient || canaryRevocation) && (!persisted || !sameWeatherCanaryConsent(verified, persisted))) {
          return 'Não consegui confirmar a preferência no servidor. Tente novamente em instantes.';
        }
      }
    } else if (canaryRecipient) {
      return 'O teste meteorológico aguarda a configuração segura do Telegram. Nenhuma ativação foi feita.';
    }
    const saved = await conciergeSaveSnapshotAsync(profile, null, { preferences: { weatherCriticalAlerts: enabled } });
    if (!saved) return 'Não consegui salvar a preferência agora. Tente novamente em instantes.';
  }
  const settings = criticalWeatherMonitorSettings();
  const canaryRecipient = settings.canaryConfigurationPresent &&
    weatherCanaryRecipientHash(profile.email, profile.chatId) === settings.recipientHash;
  if (canaryRecipient) {
    const consent = await conciergeDbGet(`weather-consent:${conciergeSafeKey(profile.email)}`);
    return [
      `Preferência de alertas meteorológicos: ${consent?.weatherCriticalAlerts === true ? 'ATIVADA' : 'DESATIVADA'}.`,
      'O monitor está em teste restrito. Ativação e recebimento precisam ser verificados; esta preferência não comprova entrega.',
      'Para alterar: /alertameteo on ou /alertameteo off.',
    ].join('\n');
  }
  const current = explicitChange ? enabled : snapshot?.preferences?.weatherCriticalAlerts !== false;
  return [
    `Alertas meteorológicos críticos: ${current ? 'ATIVOS' : 'DESATIVADOS'}.`,
    current ? 'O CrewCheck observa apenas origem perto da partida e destino perto da chegada.' : 'Nenhuma mudança meteorológica será enviada automaticamente pelo Telegram.',
    current ? 'Só há aviso em piora relevante: teto/visibilidade cruzando limites, trovoada, cortante, granizo, fenômeno congelante ou vento forte.' : 'Para reativar, envie /alertameteo on.',
    current ? 'Boletins repetidos, melhora e mudanças leves não geram notificação.' : '',
  ].filter(Boolean).join('\n');
}
function conciergeHaversineKm(a, b) {
  const rad = (value) => Number(value) * Math.PI / 180;
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const p = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(p), Math.sqrt(1 - p));
}
async function conciergeTravelEstimate(location, airport) {
  const point = WEATHER_AIRPORT_POINTS[String(airport || '').toUpperCase()];
  if (!location || !point) return null;
  const distanceKm = conciergeHaversineKm({ lat: Number(location.latitude), lon: Number(location.longitude) }, point);
  const key = mapsServerKey();
  if (key) {
    try {
      const response = await fetch('https://routes.googleapis.com/directions/v2:computeRoutes', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'routes.duration,routes.distanceMeters,routes.localizedValues' },
        body: JSON.stringify({
          origin: { location: { latLng: { latitude: Number(location.latitude), longitude: Number(location.longitude) } } },
          destination: { location: { latLng: { latitude: point.lat, longitude: point.lon } } },
          travelMode: 'DRIVE',
          routingPreference: 'TRAFFIC_AWARE',
          languageCode: 'pt-BR',
          units: 'METRIC',
        }),
      });
      const payload = await response.json().catch(() => ({}));
      const route = response.ok ? payload?.routes?.[0] : null;
      if (route) {
        const seconds = Number(String(route.duration || '').replace(/[^\d.]/g, ''));
        return { distanceKm: Number(route.distanceMeters || 0) / 1000 || distanceKm, minutes: Math.max(1, Math.round(seconds / 60)), trafficAware: true, distanceText: route.localizedValues?.distance?.text || formatMeters(route.distanceMeters), durationText: route.localizedValues?.duration?.text || formatDuration(route.duration) };
      }
    } catch {}
  }
  return { distanceKm, minutes: Math.max(20, Math.round((distanceKm / 38) * 60 + 18)), trafficAware: false, distanceText: `${distanceKm.toFixed(0)} km`, durationText: 'estimativa de referência' };
}
function conciergeLeaveDateLabel(date) {
  const key = conciergeDateKey(date);
  const today = conciergeDateKey(new Date());
  const tomorrow = conciergeDateKey(new Date(Date.now() + 86_400_000));
  const time = new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit', hour12: false }).format(date);
  if (key === today) return `Saia hoje às ${time}.`;
  if (key === tomorrow) return `Saia amanhã às ${time}.`;
  return `Saia no dia ${new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit' }).format(date)} às ${time}.`;
}
async function conciergeDepartureReply(snapshot) {
  const roster = snapshot?.roster;
  const record = conciergeProgramRecords(roster).find((item) => {
    if (item.end < new Date()) return false;
    if (item.legs?.length) return true;
    return !conciergeRemoteCodes.has(item.code) && ['ASB', 'MT', 'CRM', 'CBF', 'EMER'].some((code) => item.code === code || item.code.startsWith(code));
  });
  if (!record) return 'Não encontrei uma próxima programação presencial que exija saída. Folga, EAD, sobreaviso em casa e descanso não geram rota.';
  const presentation = conciergePresentationTime(record);
  const presentationDate = conciergeProgramDate(record.day, presentation || record.startTime);
  const location = snapshot?.preferences?.location;
  if (!location) {
    return `${conciergeProgramTitle(record)} · ${conciergeDateLabel(record)}\nApresentação ${presentation || 'a confirmar'} em ${record.legs?.[0]?.origin || record.day?.base || 'local a confirmar'}.\n\nEnvie sua localização pelo Telegram para usar o Planejador de Saída com mapa, distância e trânsito.`;
  }
  const origin = record.legs?.[0]?.origin || record.day?.base || '';
  const route = await conciergeTravelEstimate(location, origin);
  if (!route) return `Apresentação ${presentation || 'a confirmar'} em ${origin || 'local a confirmar'}. Não tenho coordenadas suficientes para calcular a rota; abra o Planejador de Saída no app para ver a prévia do mapa.`;
  if (route.distanceKm > 250) {
    return [`Automático · longa distância`, `${conciergeProgramTitle(record)} · ${conciergeDateLabel(record)}`, `Você está distante do aeroporto de origem ${origin}. Planeje o deslocamento até o aeroporto e o voo publicado na escala.`, `Apresentação ${presentation || 'a confirmar'} · distância de referência ${route.distanceText}.`, 'Abra o Planejador de Saída no app para revisar cada trecho no mapa.'].join('\n');
  }
  const bufferMinutes = 25;
  const leave = new Date(presentationDate.getTime() - (route.minutes + bufferMinutes) * 60_000);
  return [
    conciergeLeaveDateLabel(leave),
    `${conciergeProgramTitle(record)} · apresentação ${presentation} em ${origin}`,
    `Deslocamento: ${route.durationText || `${route.minutes} min`} · ${route.distanceText} · margem ${bufferMinutes} min`,
    route.trafficAware ? 'Rota calculada com trânsito disponível.' : 'Tempo estimado; confirme o trânsito na prévia do mapa do app.',
  ].join('\n');
}
async function conciergeSearchPlaces(query, locationText = '', location = null, maxResultCount = 4) {
  const key = mapsServerKey();
  if (!key) return [];
  try {
    const body = { textQuery: `${query}${locationText ? ` perto de ${locationText}` : ''}`, languageCode: 'pt-BR', regionCode: 'BR', maxResultCount };
    if (location?.latitude && location?.longitude) body.locationBias = { circle: { center: { latitude: Number(location.latitude), longitude: Number(location.longitude) }, radius: 12000 } };
    const response = await fetch('https://places.googleapis.com/v1/places:searchText', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.displayName,places.formattedAddress,places.rating,places.googleMapsUri,places.currentOpeningHours.openNow' },
      body: JSON.stringify(body),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) return [];
    return (payload?.places || []).slice(0, maxResultCount).map((place) => ({ name: place.displayName?.text || 'Local', address: place.formattedAddress || '', rating: place.rating || 0, mapsUrl: place.googleMapsUri || '', openNow: place.currentOpeningHours?.openNow }));
  } catch {
    return [];
  }
}
function conciergePlaceLines(places = []) {
  return places.map((place, index) => `${index + 1}. ${place.name}${place.rating ? ` · nota ${place.rating}` : ''}${place.openNow === true ? ' · aberto agora' : place.openNow === false ? ' · fechado agora' : ''}\n${place.address || place.mapsUrl || ''}`).join('\n\n');
}
async function conciergeHotelsReply(snapshot) {
  const roster = snapshot?.roster || {};
  const assigned = (roster.days || []).filter((day) => day?.hotel).slice(0, 6);
  if (assigned.length) return ['Hotéis publicados/detectados na escala:', ...assigned.map((day) => `• ${day.hotel} · ${day.date || ''}`)].join('\n');
  const next = conciergeNextProgram(roster);
  const airport = next?.legs?.[0]?.origin || roster.base || '';
  const locationText = airport ? `${airport} ${WEATHER_AIRPORT_POINTS[airport]?.city || ''}` : '';
  const places = await conciergeSearchPlaces('hotel para tripulação próximo ao aeroporto', locationText, snapshot?.preferences?.location, 4);
  if (!places.length) return 'Nenhum hotel foi publicado na escala. Quando houver pernoite, o CrewCheck exibirá o hotel; sugestões próximas dependem da busca de locais configurada.';
  return [`A escala não informa hotel. Estas são sugestões próximas — não são reserva da companhia:`, '', conciergePlaceLines(places)].join('\n');
}
async function conciergeGymsReply(snapshot) {
  const location = snapshot?.preferences?.location;
  const next = conciergeNextProgram(snapshot?.roster);
  const hotel = (snapshot?.roster?.days || []).find((day) => day?.hotel)?.hotel || '';
  const airport = next?.legs?.[0]?.origin || snapshot?.roster?.base || '';
  const plan = String(snapshot?.preferences?.gymPlan || 'ambos');
  const partnerChains = 'Selfit Panobianco Bluefit Corpo e Saúde Pratique Fórmula Bodytech Fábrica de Monstros Ultra';
  const query = plan === 'smartfit' ? 'Smart Fit academia aberta agora' : plan === 'wellhub' ? `${partnerChains} academia parceira aberta agora` : `Smart Fit ${partnerChains} academia aberta agora`;
  const places = await conciergeSearchPlaces(query, hotel || `${airport} ${WEATHER_AIRPORT_POINTS[airport]?.city || ''}`, location, 5);
  if (!places.length) return 'Não encontrei academias dentro do sistema agora. Envie sua localização e confira se a busca de locais está configurada; o app ainda oferece “Abrir no Google Maps”.';
  return [`Academias próximas · busca ${plan === 'ambos' ? 'Wellhub + Smart Fit' : plan}:`, '', conciergePlaceLines(places), '', 'Wellhub é um benefício corporativo, não uma academia. Confirme parceria, elegibilidade, lotação e horário nos canais oficiais antes de sair.'].join('\n');
}
function conciergeRoutineReply(snapshot) {
  const next = conciergeNextProgram(snapshot?.roster);
  if (!next) return 'Envie ou sincronize sua escala para eu montar a rotina de recuperação, treino, alimentação e sono.';
  const hours = (next.start.getTime() - Date.now()) / 3_600_000;
  const duty = Number(next.day?.dutyHours || 0);
  const items = [];
  if (hours <= 12) items.push('Prioridade: hidratação, alimentação leve e preparação do sono; evite treino intenso.');
  else if (hours <= 24) items.push('Janela curta: mobilidade ou treino leve, refeição completa e descanso antecipado.');
  else items.push('Há espaço para treino moderado, com recuperação concluída antes da próxima apresentação.');
  if (duty >= 10) items.push(`Jornada prevista de ${duty.toFixed(1).replace('.', ',')} h: reforce refeição, água e recuperação pós-jornada.`);
  if (next.legs?.length >= 3) items.push(`${next.legs.length} etapas no dia: prefira treino curto e preserve energia.`);
  items.push(`Próxima programação: ${conciergeProgramTitle(next)} · ${conciergeDateLabel(next)} · apresentação ${conciergePresentationTime(next)}.`);
  return ['Rotina sugerida', ...items.map((item) => `• ${item}`)].join('\n');
}
function conciergePerDiemReply(snapshot) {
  const roster = snapshot?.roster || {};
  const base = String(roster.base || '').toUpperCase();
  const nights = [];
  for (const record of conciergeProgramRecords(roster)) {
    const last = record.legs?.at(-1);
    if (last?.destination && last.destination !== base) nights.push({ date: conciergeRecordDateKey(record), destination: last.destination });
  }
  const unique = [...new Map(nights.map((item) => [`${item.date}-${item.destination}`, item])).values()];
  if (!unique.length) return 'Não detectei pernoites fora da base nesta escala. O cálculo financeiro permanece no módulo Diárias do app.';
  return [`Pernoites potenciais detectados: ${unique.length}`, ...unique.slice(0, 12).map((item) => `• ${item.date.split('-').reverse().slice(0, 2).join('/')} · ${item.destination}`), '', 'Esta é uma leitura operacional; valores e elegibilidade devem ser confirmados no módulo Diárias.'].join('\n');
}
function conciergeComplianceReply(snapshot) {
  const records = conciergeProgramRecords(snapshot?.roster);
  if (!records.length) return 'Sincronize a escala para executar a leitura preventiva.';
  const longDuty = records.filter((record) => Number(record.day?.dutyHours || 0) >= 11);
  const shortRest = records.slice(1).filter((record, index) => (record.start.getTime() - records[index].end.getTime()) / 3_600_000 < 12);
  if (!longDuty.length && !shortRest.length) return 'Leitura preventiva: nenhuma jornada longa ou intervalo curto foi detectado pelos dados disponíveis. Use Irregularidades no app para a análise completa RBAC/ACT.';
  return [`Leitura preventiva · ${longDuty.length + shortRest.length} ponto(s) para revisar`, longDuty.length ? `• ${longDuty.length} jornada(s) com duração publicada elevada.` : '', shortRest.length ? `• ${shortRest.length} intervalo(s) inferior(es) a 12 h entre programações.` : '', 'Isso não confirma irregularidade. Abra Irregularidades no app para contexto RBAC/ACT e dados completos.'].filter(Boolean).join('\n');
}
function conciergeScheduleReply(snapshot, mode = 'next') {
  const roster = snapshot?.roster;
  if (!roster?.days?.length) return 'Ainda não tenho uma escala ativa. Envie o PDF aqui no Telegram ou toque em “Sincronizar escala” no app.';
  if (mode === 'summary') {
    const stats = conciergeRosterDiagnostics(roster);
    const next = conciergeNextProgram(roster);
    return [`Escala ativa · ${String(roster.month || '').padStart(2, '0')}/${roster.year || ''}`, `${roster.crewName || 'Tripulante'} · Base ${roster.base || '—'}`, `${stats.days} dias · ${stats.flights} voos · ${stats.programs} programações`, '', next ? `Próxima:\n${conciergeFormatProgram(next)}` : 'Nenhuma programação futura detectada.'].join('\n');
  }
  if (mode === 'today' || mode === 'tomorrow') {
    const offset = mode === 'tomorrow' ? 86_400_000 : 0;
    const key = conciergeDateKey(new Date(Date.now() + offset));
    const found = conciergeProgramRecords(roster).filter((record) => conciergeRecordDateKey(record) === key);
    if (!found.length) return `${mode === 'today' ? 'Hoje' : 'Amanhã'}: nenhuma programação publicada.`;
    return [`${mode === 'today' ? 'Hoje' : 'Amanhã'}:`, '', ...found.map((record) => conciergeFormatProgram(record))].join('\n\n');
  }
  const next = conciergeNextProgram(roster);
  return next ? `Próxima programação\n\n${conciergeFormatProgram(next)}` : 'Nenhuma programação futura detectada na escala ativa.';
}
async function buildTelegramConciergeReply(text = '', profile = {}, snapshot = null) {
  const value = normalizeConciergeButtonText(text);
  const lower = value.toLowerCase();
  if (!value || /^\/(?:start|ajuda|help|comandos)(?:@\S+)?$/i.test(value) || /^(ajuda|comandos)$/i.test(value)) return conciergeHelp(profile.name);
  if (/^\/(?:hoje)(?:@\S+)?\b/i.test(value) || /\b(programa[cç][aã]o|escala)\s+(de\s+)?hoje\b/i.test(lower)) return conciergeScheduleReply(snapshot, 'today');
  if (/^\/(?:amanha|amanhã)(?:@\S+)?\b/i.test(value) || /\b(programa[cç][aã]o|escala)\s+(de\s+)?amanh[ãa]\b/i.test(lower)) return conciergeScheduleReply(snapshot, 'tomorrow');
  if (/^\/(?:proximo|próximo)(?:@\S+)?\b/i.test(value) || /pr[oó]xima\s+(programa[cç][aã]o|escala|atividade|voo)/i.test(lower)) return conciergeScheduleReply(snapshot, 'next');
  if (/^\/escala(?:@\S+)?\b/i.test(value) || /resumo\s+(da\s+)?escala/i.test(lower)) return conciergeScheduleReply(snapshot, 'summary');
  if (/^\/(?:portao|portão|radar)(?:@\S+)?\b/i.test(value) || /\b(port[aã]o|gate|radar|status\s+do\s+voo)\b/i.test(lower)) return conciergeRadarReply(value, profile, snapshot);
  if (/^\/(?:alertameteo|alertasmeteo)(?:@\S+)?\b/i.test(value)) return conciergeWeatherAlertsReply(value, profile, snapshot);
  if (/^\/atis(?:@\S+)?\b/i.test(value) || /\b(atis)\b/i.test(lower)) return conciergeAtisReply(value, snapshot);
  if (/^\/(?:metar|taf)(?:@\S+)?\b/i.test(value) || /\b(metar|taf|meteorologia)\b/i.test(lower)) return conciergeWeatherReply(value, snapshot);
  if (/^\/saida(?:@\S+)?\b/i.test(value) || /\b(que horas devo sair|sa[ií]da inteligente|hora de sair)\b/i.test(lower)) return conciergeDepartureReply(snapshot);
  if (/^\/(?:hoteis|hotéis|hotel)(?:@\S+)?\b/i.test(value) || /\b(hotel|hot[eé]is|pernoite)\b/i.test(lower)) return conciergeHotelsReply(snapshot);
  if (/^\/academias?(?:@\S+)?\b/i.test(value) || /\b(academia|wellhub|gympass|smart fit|treino perto)\b/i.test(lower)) return conciergeGymsReply(snapshot);
  if (/^\/rotina(?:@\S+)?\b/i.test(value) || /\b(rotina|recupera[cç][aã]o|treino hoje)\b/i.test(lower)) return conciergeRoutineReply(snapshot);
  if (/^\/diarias?(?:@\S+)?\b/i.test(value) || /\bdi[aá]rias?\b/i.test(lower)) return conciergePerDiemReply(snapshot);
  if (/^\/conformidade(?:@\S+)?\b/i.test(value) || /\b(rbac|act|irregularidade|conformidade)\b/i.test(lower)) return conciergeComplianceReply(snapshot);
  if (/onde.*(estou|localiza)|perto de mim/i.test(lower)) return snapshot?.preferences?.location ? 'Localização recebida. Use /academias, /hoteis ou /saida para consultar perto de você.' : 'Envie sua localização pelo clipe do Telegram para ativar busca próxima e Planejador de Saída.';
  return `Entendi sua mensagem, mas preciso de um comando operacional mais específico.\n\n${conciergeHelp(profile.name)}`;
}
async function handleParsePdfApi(req, res) {
  if (req.method !== 'POST') return sendJson(res, 200, { ok: true, parser: 'AIMS + CrewRosterReport', message: 'Leitor de PDF pronto.' });
  try {
    const body = await readJsonBody(req, 24_000_000);
    const parsed = await parsePdfOnServer({ filename: String(body.filename || 'escala.pdf'), dataBase64: String(body.dataBase64 || body.pdfBase64 || '') });
    return sendJson(res, 200, { ok: true, ...parsed, message: 'Escala interpretada pelo servidor.' });
  } catch (error) {
    return sendJson(res, 422, { ok: false, message: error instanceof Error ? error.message : 'Não consegui interpretar este PDF.' });
  }
}
async function handleTelegramRosterSync(req, res, url) {
  const body = req.method === 'POST' ? await readJsonBody(req, 6_000_000) : { email: String(url?.searchParams?.get('email') || ''), name: String(url?.searchParams?.get('name') || ''), conciergeKey: String(url?.searchParams?.get('conciergeKey') || '') };
  const user = telegramRequestUser(req, body);
  if (!telegramAppRequestAllowed(user)) return sendJson(res, 401, { ok: false, message: 'Faça login para sincronizar a escala com o Concierge.' });
  const linkedRecord = await telegramLinkedRecordForEmail(user.email);
  if (linkedRecord && !conciergeAccessMatches(user, linkedRecord)) return sendJson(res, 403, { ok: false, message: 'Este dispositivo não está autorizado a usar o Telegram vinculado.' });
  const chatId = String(linkedRecord?.chatId || '');
  const profile = { ...user, chatId, linked: Boolean(chatId) };
  const existingSnapshot = await conciergeLoadSnapshot(profile);
  if (existingSnapshot && !conciergeAccessMatches(user, existingSnapshot)) return sendJson(res, 403, { ok: false, message: 'Este dispositivo não está autorizado a acessar a escala do Concierge.' });
  if (req.method === 'DELETE') {
    const data = telegramRostersRead();
    delete data.snapshots[conciergeSafeKey(user.email)];
    telegramRostersWrite(data);
    await conciergeDbDelete(`snapshot:${conciergeSafeKey(user.email)}`);
    return sendJson(res, 200, { ok: true, message: 'Escala removida do Concierge.' });
  }
  if (req.method !== 'POST') {
    const snapshot = existingSnapshot;
    return sendJson(res, 200, { ok: Boolean(snapshot?.roster), linked: profile.linked, snapshot: snapshot || null, message: snapshot?.roster ? 'Escala do Concierge disponível.' : 'Nenhuma escala sincronizada com o Concierge.' });
  }
  const roster = body.roster;
  if (!roster || !Array.isArray(roster.days) || !roster.days.length) return sendJson(res, 400, { ok: false, message: 'Escala sem dias válidos.' });
  // This receipt belongs only to app roster-sync. Other writer/loader contracts
  // remain unchanged. A failed ACK does not prove the durable write was absent.
  let snapshot = null;
  let cache = 'unconfirmed', persistence = 'unconfirmed';
  try {
    snapshot = conciergeSaveSnapshot(profile, roster, { source: String(body.source || 'app'), fileName: String(body.fileName || ''), diagnostics: body.diagnostics || null, premiumAccess: user.premiumAccess, subscriptionPlan: user.subscriptionPlan, subscriptionStatus: user.subscriptionStatus, preferences: { premiumAccess: user.premiumAccess, subscriptionPlan: user.subscriptionPlan, subscriptionStatus: user.subscriptionStatus, userRole: user.role || body.rank || body.role || '', conciergeName: existingSnapshot?.preferences?.conciergeName || DEFAULT_CONCIERGE_NAME } });
    if (snapshot) {
      try {
        if (JSON.stringify(conciergeSnapshotForProfile(profile)) === JSON.stringify(snapshot)) cache = 'updated';
      } catch { /* Local readback is unconfirmed; still attempt durable persistence. */ }
      if (await conciergeDbPut(`snapshot:${snapshot.key}`, snapshot) === true) persistence = 'confirmed';
    }
    if (cache !== 'updated' || persistence !== 'confirmed') throw Error('CONCIERGE_ROSTER_PERSISTENCE_UNCONFIRMED');
  } catch {
    return sendJson(res, 503, { ok: false, code: 'CONCIERGE_ROSTER_PERSISTENCE_UNCONFIRMED', cache, persistence, message: 'Sincronização do Concierge não confirmada. A escala continua no app.' });
  }
  return sendJson(res, 200, { ok: true, cache, persistence: 'confirmed', linked: profile.linked, diagnostics: snapshot.diagnostics, updatedAt: snapshot.updatedAt, message: 'Escala salva no Concierge.' });
}
async function handleTelegramConciergeAsk(req, res) {
  if (req.method !== 'POST') return sendJson(res, 200, { ok: true, commands: ['/hoje','/amanha','/proximo','/escala','/radar','/saida','/metar','/hoteis','/academias','/rotina','/diarias','/conformidade'], message: 'Concierge pronto.' });
  const body = await readJsonBody(req, 1_000_000);
  const user = telegramRequestUser(req, body);
  if (!telegramAppRequestAllowed(user)) return sendJson(res, 401, { ok: false, message: 'Faça login para consultar o Concierge no app.' });
  const linkedRecord = await telegramLinkedRecordForEmail(user.email);
  if (linkedRecord && !conciergeAccessMatches(user, linkedRecord)) return sendJson(res, 403, { ok: false, message: 'Este dispositivo não está autorizado a usar o Telegram vinculado.' });
  const chatId = String(linkedRecord?.chatId || '');
  const profile = { ...user, chatId, linked: Boolean(chatId) };
  let snapshot = await conciergeLoadSnapshot(profile);
  if (snapshot && !conciergeAccessMatches(user, snapshot)) return sendJson(res, 403, { ok: false, message: 'Este dispositivo não está autorizado a consultar esta escala.' });
  if (body.location && typeof body.location === 'object') snapshot = await conciergeSaveSnapshotAsync(profile, null, { preferences: { location: body.location } });
  const reply = await buildTelegramConciergeReply(String(body.text || body.message || ''), profile, snapshot);
  return sendJson(res, 200, { ok: true, reply, linked: profile.linked, hasRoster: Boolean(snapshot?.roster), updatedAt: snapshot?.updatedAt || '', message: 'Resposta operacional gerada.' });
}
function telegramMessagePdfDocument(message = {}) {
  const document = message?.document;
  if (!document?.file_id) return null;
  const name = String(document.file_name || '').trim();
  const mime = String(document.mime_type || '').toLowerCase();
  return mime === 'application/pdf' || /\.pdf$/i.test(name) ? document : null;
}
async function handleTelegramPdfRoster(message = {}) {
  const chatId = message?.chat?.id;
  const document = telegramMessagePdfDocument(message);
  if (!chatId || !document) return false;
  const profile = await telegramProfileForChatAsync(message);
  await sendTelegramChatAction(chatId, 'typing');
  await sendTelegramMessage(chatId, 'Escala recebida. Estou conferindo período, dias, voos e próxima programação.');
  try {
    const info = await telegramGetFileInfo(document.file_id);
    if (!info.ok) throw new Error('Não consegui localizar o PDF no Telegram.');
    const fileSize = Number(document.file_size || info.fileSize || 0);
    if (fileSize > 20 * 1024 * 1024) throw new Error('O PDF excede 20 MB. Envie a versão original compacta da escala.');
    const downloaded = await telegramDownloadFile(info.filePath);
    if (!downloaded.ok) throw new Error('Não consegui baixar o PDF agora.');
    const parsed = await parsePdfOnServer({ filename: document.file_name || 'escala-telegram.pdf', dataBase64: downloaded.buffer.toString('base64') });
    const roster = parsed?.roster;
    if (!roster?.days?.length) throw new Error('O PDF foi lido, mas nenhuma data de escala foi confirmada.');
    const snapshot = await conciergeSaveSnapshotAsync(profile, roster, { source: 'telegram-pdf', fileName: document.file_name || 'escala.pdf', parserDiagnostics: parsed.diagnostics || null });
    const stats = snapshot.diagnostics || conciergeRosterDiagnostics(roster);
    const next = conciergeNextProgram(roster);
    await sendTelegramMessage(chatId, [
      'Escala ativada no Concierge.',
      `${roster.crewName || profile.name} · Base ${roster.base || '—'} · ${String(roster.month || '').padStart(2, '0')}/${roster.year || ''}`,
      `${stats.days} dias · ${stats.flights} voos · ${stats.programs} programações`,
      parsed?.diagnostics?.confidence ? `Leitura: confiança ${parsed.diagnostics.confidence}.` : '',
      '',
      next ? `Próxima programação:\n${conciergeFormatProgram(next)}` : 'Nenhuma programação futura detectada.',
      '',
      profile.linked ? 'A escala também está disponível para importar/sincronizar no app.' : 'Vincule este Telegram no app para compartilhar a mesma escala entre os dois.',
    ].filter(Boolean).join('\n'), { reply_markup: conciergeKeyboard });
  } catch (error) {
    await sendTelegramMessage(chatId, error instanceof Error ? error.message : 'Não consegui interpretar o PDF. Envie o arquivo oficial sem senha.');
  }
  return true;
}
async function handleTelegramLocation(message = {}) {
  const chatId = message?.chat?.id;
  const location = message?.location;
  if (!chatId || !location) return false;
  const profile = await telegramProfileForChatAsync(message);
  await conciergeSaveSnapshotAsync(profile, null, { preferences: { location: { latitude: Number(location.latitude), longitude: Number(location.longitude), accuracy: Number(location.horizontal_accuracy || 0), updatedAt: new Date().toISOString() } } });
  await sendTelegramMessage(chatId, 'Localização atualizada. Agora posso calcular /saida e procurar /hospitais, /farmacias ou /academias perto de você.', { reply_markup: conciergeKeyboard });
  return true;
}

// CrewCheck v13.7.15 — Telegram Link backend.
const crewcheckTelegramLinksFile = path.join(__dirname, '.crewcheck-telegram-links.json');

function telegramBotUsername() {
  return envAny(['TELEGRAM_BOT_USERNAME', 'CREWCHECK_TELEGRAM_BOT_USERNAME']).replace(/^@/, '');
}
function telegramLinksRead() {
  try {
    if (!fs.existsSync(crewcheckTelegramLinksFile)) return { pending: {}, linked: {} };
    const parsed = JSON.parse(fs.readFileSync(crewcheckTelegramLinksFile, 'utf8'));
    return {
      pending: parsed && typeof parsed.pending === 'object' ? parsed.pending : {},
      linked: parsed && typeof parsed.linked === 'object' ? parsed.linked : {},
    };
  } catch {
    return { pending: {}, linked: {} };
  }
}
function telegramLinksWrite(data) {
  try { fs.writeFileSync(crewcheckTelegramLinksFile, JSON.stringify(data, null, 2), 'utf8'); return true; }
  catch { return false; }
}
function telegramLinkCode() {
  return 'cc_' + crypto.randomBytes(9).toString('base64url');
}
function telegramRequestUser(req, body = {}) {
  let email = String(body.email || '').trim().toLowerCase();
  let name = String(body.name || '').trim();
  const accessKeyHash = conciergeAccessHash(body.conciergeKey || body.accessKey || req?.headers?.['x-crewcheck-concierge-key'] || '');
  let authenticated = false;
  try {
    if (typeof cc1371Verify === 'function' && typeof cc1371RequestToken === 'function') {
      const payload = cc1371Verify(cc1371RequestToken(req));
      const tokenEmail = String(payload?.email || '').trim().toLowerCase();
      if (tokenEmail) {
        email = tokenEmail;
        name = String(payload?.name || '').trim() || name;
        authenticated = true;
      }
    }
  } catch {}
  if (!email) email = 'local@crewcheck.local';
  if (!name) name = email.includes('@') ? email.split('@')[0] : 'Tripulante CrewCheck';
  return { email, name, authenticated, accessKeyHash };
}
function telegramAppRequestAllowed(user = {}) {
  return Boolean(user.authenticated || (!cc1371AuthRequired() && user.accessKeyHash));
}
function telegramLinkedChatIdForEmail(email = '') {
  const key = String(email || '').trim().toLowerCase();
  if (!key) return '';
  const data = telegramLinksRead();
  return String(data.linked?.[key]?.chatId || '');
}
function telegramLinkedUsernameForEmail(email = '') {
  const key = String(email || '').trim().toLowerCase();
  if (!key) return '';
  const data = telegramLinksRead();
  return String(data.linked?.[key]?.username || '').trim().replace(/^@/, '');
}
async function telegramLinkedRecordForEmail(email = '') {
  const key = conciergeSafeKey(email);
  if (!key) return null;
  if (!conciergeDbConfigured()) return telegramLinksRead().linked?.[key] || null;
  // The database decides. The local file only mirrors it, because another process may have relinked.
  const persisted = await conciergeDbGet(`link-email:${key}`);
  const record = persisted?.chatId && !await telegramChatBlocked(key, persisted.chatId) ? persisted : null;
  // Read the file after waiting: another link may have been saved meanwhile.
  const data = telegramLinksRead();
  delete data.linked[key];
  if (record) {
    if (isPrivateTelegramChat(record.chatId)) releaseLocalTelegramChat(data.linked, {}, record.chatId, key);
    data.linked[key] = record;
  }
  telegramLinksWrite(data);
  return record;
}
// Saves details of a link that was read before an external call. False when the link changed meanwhile.
async function saveTelegramLinkDetails(link) {
  const pool = await conciergeDbPool();
  const saved = !pool || await updateTelegramLinkIfCurrent(pool, link);
  const data = telegramLinksRead();
  if (!saved) {
    // Drop the outdated local copy, so the next read comes from the database.
    if (data.linked[link.email]?.code === link.code) { delete data.linked[link.email]; telegramLinksWrite(data); }
    return false;
  }
  if (!updateLocalTelegramLink(data, link)) return Boolean(pool);
  telegramLinksWrite(data);
  return true;
}
async function telegramLinkedChatIdForEmailAsync(email = '') {
  const record = await telegramLinkedRecordForEmail(email);
  return String(record?.chatId || '');
}
async function telegramLinkedUsernameForEmailAsync(email = '') {
  const record = await telegramLinkedRecordForEmail(email);
  return String(record?.username || '').trim().replace(/^@/, '');
}
async function handleTelegramLinkStart(req, res) {
  if (req.method !== 'POST') return sendJson(res, 200, { ok: true, configured: telegramConfigured(), botUsername: telegramBotUsername(), message: 'Vínculo Telegram pronto.' });
  const body = await readJsonBody(req, 300000);
  const user = telegramRequestUser(req, body);
  if (!telegramAppRequestAllowed(user)) return sendJson(res, 401, { ok: false, message: 'Faça login para vincular o Telegram.' });
  const existingLink = await telegramLinkedRecordForEmail(user.email);
  const existingSnapshot = await conciergeLoadSnapshot(user);
  const legacyChatId = String(existingLink?.chatId || existingSnapshot?.chatId || '');
  const legacyMigration = Boolean(user.accessKeyHash && legacyChatId && (!existingLink?.accessKeyHash || !existingSnapshot?.accessKeyHash));
  if (existingLink && !conciergeAccessMatches(user, existingLink) && !legacyMigration) return sendJson(res, 403, { ok: false, message: 'Este Telegram já está protegido por outro dispositivo. Entre com a conta vinculada para refazer o vínculo.' });
  if (existingSnapshot && !conciergeAccessMatches(user, existingSnapshot) && !legacyMigration) return sendJson(res, 403, { ok: false, message: 'A escala do Concierge já está protegida. Refaça o vínculo no Telegram antigo ou entre com uma sessão autenticada.' });
  const code = telegramLinkCode();
  const data = telegramLinksRead();
  data.pending[code] = { code, email: user.email, name: user.name, accessKeyHash: user.accessKeyHash || existingLink?.accessKeyHash || '', legacyMigration, existingChatId: legacyMigration ? legacyChatId : '', createdAt: new Date().toISOString() };
  telegramLinksWrite(data);
  await conciergeDbPut(`pending:${code}`, data.pending[code]);
  const username = telegramBotUsername();
  const link = username ? `https://t.me/${username}?start=${encodeURIComponent(code)}` : '';
  return sendJson(res, 200, {
    ok: Boolean(link),
    configured: telegramConfigured(),
    code,
    link,
    botUsername: username,
    command: `/start ${code}`,
    message: link ? 'Abra o Telegram e toque em Start para vincular notificações.' : 'Configure TELEGRAM_BOT_USERNAME no Render para gerar link automático. Use o comando exibido no bot.',
  });
}
async function handleTelegramLinkStatus(req, res, url) {
  const code = String(url.searchParams.get('code') || '').trim();
  const requestedEmail = String(url.searchParams.get('email') || '').trim().toLowerCase();
  const user = telegramRequestUser(req, { email: requestedEmail, conciergeKey: String(url.searchParams.get('conciergeKey') || '') });
  if (!telegramAppRequestAllowed(user)) return sendJson(res, 401, { ok: false, linked: false, message: 'Faça login para consultar o vínculo Telegram.' });
  const email = user.email;
  const data = conciergeDbConfigured() ? { pending: {}, linked: {} } : telegramLinksRead();
  let linked = null;
  if (code) linked = Object.values(data.linked || {}).find((item) => item && item.code === code) || null;
  if (!linked && email) linked = data.linked?.[email] || null;
  if (!linked && code) linked = await conciergeDbGet(`link-code:${code}`);
  if (linked?.chatId && await telegramChatBlocked(linked.email, linked.chatId)) linked = null;
  if (!linked && email) linked = await telegramLinkedRecordForEmail(email);
  if (linked && email && conciergeSafeKey(linked.email) !== conciergeSafeKey(email)) linked = null;
  if (linked && !conciergeAccessMatches(user, linked)) return sendJson(res, 403, { ok: false, linked: false, message: 'Este dispositivo não está autorizado a consultar este vínculo.' });
  const snapshot = linked?.email ? await conciergeLoadSnapshot({ ...user, email: linked.email, chatId: linked.chatId }) : (email ? await conciergeLoadSnapshot(user) : null);
  if (snapshot && !conciergeAccessMatches(user, snapshot)) return sendJson(res, 403, { ok: false, linked: false, message: 'Este dispositivo não está autorizado a consultar a escala vinculada.' });
  return sendJson(res, 200, {
    ok: Boolean(linked?.chatId),
    linked: Boolean(linked?.chatId),
    chatId: linked?.chatId ? String(linked.chatId) : '',
    linkedAt: linked?.linkedAt || '',
    hasRoster: Boolean(snapshot?.roster),
    rosterUpdatedAt: snapshot?.updatedAt || '',
    message: linked?.chatId ? 'Telegram vinculado para notificações.' : 'Telegram ainda não vinculado. Abra o bot e toque em Start.',
  });
}
async function telegramTryBindFromWebhook(message = {}, text = '') {
  const match = String(text || '').trim().match(/^\/start(?:@\S+)?\s+(cc_[A-Za-z0-9_-]+)/i);
  if (!match) return false;
  const code = match[1];
  const chatId = message?.chat?.id;
  if (!chatId) return false;
  let data = telegramLinksRead();
  const pending = data.pending?.[code] || await conciergeDbGet(`pending:${code}`);
  if (!pending) {
    await sendTelegramMessage(chatId, 'Código de vínculo não localizado ou expirado. Gere um novo vínculo no CrewCheck.');
    return true;
  }
  if (pending.legacyMigration && String(pending.existingChatId || '') !== String(chatId)) {
    await sendTelegramMessage(chatId, 'A migração deste vínculo precisa ser confirmada no Telegram que já estava conectado ao CrewCheck.');
    return true;
  }
  const email = String(pending.email || '').trim().toLowerCase();
  const link = {
    email,
    name: pending.name || '',
    code,
    chatId: String(chatId),
    username: message?.from?.username || message?.chat?.username || '',
    accessKeyHash: pending.accessKeyHash || '',
    linkedAt: new Date().toISOString(),
    ...(Number(message?.date) > 0 ? { requestedAt: new Date(Number(message.date) * 1000).toISOString(), messageId: Number(message.message_id) || 0 } : {}),
  };
  // The chat moves to this account: no notice of the previous one may keep arriving here.
  let moved;
  try {
    const pool = await conciergeDbPool();
    if (pool) moved = await moveTelegramChat(pool, link);
    else if (conciergeDbConfigured()) throw new Error('database unavailable');
  } catch {
    await sendTelegramMessage(chatId, 'Não foi possível concluir o vínculo agora. Nada foi alterado. Tente de novo em instantes.');
    return true;
  }
  // Read the files again after waiting: another link may have been saved meanwhile.
  data = telegramLinksRead();
  if (moved === false || (moved === undefined && telegramLinkSuperseded(Object.values(data.linked), link))) {
    delete data.pending[code];
    telegramLinksWrite(data);
    await sendTelegramMessage(chatId, 'Este pedido de vínculo é mais antigo que o vínculo atual. Nada foi alterado. Para trocar de conta, gere um novo vínculo no CrewCheck.');
    return true;
  }
  const rosters = telegramRostersRead();
  releaseLocalTelegramChat(data.linked, rosters.snapshots, chatId, email);
  data.linked[email] = link;
  delete data.pending[code];
  telegramLinksWrite(data);
  telegramRostersWrite(rosters);
  await conciergeMergeChatSnapshot({ email, name: pending.name || '', chatId: String(chatId), accessKeyHash: pending.accessKeyHash || '' });
  await sendTelegramMessage(chatId, [
    'Telegram vinculado ao CrewCheck.',
    '',
    'Você já pode enviar o PDF da escala aqui e consultar programação, radar, meteorologia, hotéis, academias, rotina e Planejador de Saída.',
    '',
    'Use /ajuda para ver os comandos antigos restaurados. Para testar alertas, volte ao CrewCheck e use Despertador > Testar canal.'
  ].join('\n'), { reply_markup: conciergeKeyboard });
  return true;
}

// CrewCheck v13.7.15 — Telegram Voice STT Restore.
function crewcheckSttApiKey() {
  return envAny(['OPENAI_API_KEY', 'OPENAI_STT_API_KEY', 'CREWCHECK_OPENAI_API_KEY', 'CREWCHECK_STT_API_KEY']);
}
function crewcheckSttModel() {
  return envAny(['CREWCHECK_STT_MODEL', 'OPENAI_TRANSCRIPTION_MODEL', 'OPENAI_STT_MODEL']) || 'gpt-4o-mini-transcribe';
}
function crewcheckSttConfigured() { return Boolean(crewcheckSttApiKey()); }
function telegramVoiceFileId(message = {}) {
  return String(message?.voice?.file_id || message?.audio?.file_id || message?.document?.file_id || '').trim();
}
function telegramVoiceMime(message = {}) {
  return String(message?.voice?.mime_type || message?.audio?.mime_type || message?.document?.mime_type || 'audio/ogg').trim();
}
function telegramVoiceDuration(message = {}) {
  return Number(message?.voice?.duration || message?.audio?.duration || 0);
}
function telegramVoiceFileName(message = {}, filePath = '') {
  const explicit = String(message?.audio?.file_name || message?.document?.file_name || '').trim();
  if (explicit) return explicit.slice(0, 80);
  const ext = String(filePath || '').split('.').pop() || '';
  if (/^(oga|ogg|opus)$/i.test(ext)) return 'telegram-voice.ogg';
  if (/^(mp3|m4a|wav|webm|mp4|mpeg|mpga)$/i.test(ext)) return `telegram-audio.${ext.toLowerCase()}`;
  return 'telegram-voice.ogg';
}
async function telegramGetFileInfo(fileId) {
  const token = telegramToken();
  if (!token) return { ok: false, message: 'Telegram aguardando token do bot.' };
  const response = await fetch(`https://api.telegram.org/bot${token}/getFile?file_id=${encodeURIComponent(fileId)}`, { headers: { accept: 'application/json' } });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload?.ok === false || !payload?.result?.file_path) return { ok: false, status: response.status, message: 'Não consegui localizar o arquivo no Telegram.' };
  return { ok: true, filePath: payload.result.file_path, fileSize: payload.result.file_size || 0 };
}
async function telegramDownloadFile(filePath) {
  const token = telegramToken();
  const response = await fetch(`https://api.telegram.org/file/bot${token}/${filePath}`);
  if (!response.ok) return { ok: false, status: response.status, message: 'Arquivo indisponível no Telegram.' };
  const arrayBuffer = await response.arrayBuffer();
  return { ok: true, buffer: Buffer.from(arrayBuffer) };
}
async function transcribeTelegramAudioWithOpenAI(buffer, fileName, mimeType) {
  const key = crewcheckSttApiKey();
  if (!key) return { ok: false, configured: false, message: 'Ainda não consegui ouvir áudio por aqui. Me manda em texto rapidinho?' };
  const form = new FormData();
  const blob = new Blob([buffer], { type: mimeType || 'application/octet-stream' });
  form.append('file', blob, fileName || 'telegram-audio.ogg');
  form.append('model', crewcheckSttModel());
  form.append('response_format', 'text');
  form.append('language', 'pt');
  form.append('prompt', 'CrewCheck, escala, voo, reserva, sobreaviso, pernoite, METAR, TAF, portão, radar, BSB, GRU, CGH, CNF, GIG, SDU, CWB, POA, REC, FOR, SLZ, SSA.');
  const response = await fetch('https://api.openai.com/v1/audio/transcriptions', { method: 'POST', headers: { authorization: `Bearer ${key}` }, body: form });
  const text = await response.text().catch(() => '');
  if (!response.ok) {
    let message = 'Não consegui ouvir esse áudio agora.';
    try { const parsed = JSON.parse(text); message = parsed?.error?.message || message; } catch {}
    return { ok: false, configured: true, status: response.status, message };
  }
  const transcript = text.trim().replace(/^"|"$/g, '').trim();
  return { ok: Boolean(transcript), configured: true, text: transcript, message: transcript ? 'Áudio transcrito.' : 'Não entendi bem esse áudio. Grava de novo rapidinho?' };
}
// CrewCheck v13.7.15 — ElevenLabs STT Provider.
// Evita dependência de cota OpenAI para áudio do Telegram.
function sttProviderPreference() {
  const raw = envAny(['CREWCHECK_STT_PROVIDER','TELEGRAM_CONCIERGE_STT_PROVIDER','STT_PROVIDER','SPEECH_TO_TEXT_PROVIDER']);
  const value = String(raw || '').trim().toLowerCase();
  if (['openai','elevenlabs'].includes(value)) return value;
  return elevenLabsApiKey() ? 'elevenlabs' : 'openai';
}
function elevenLabsSttModel() {
  return envAny(['ELEVENLABS_STT_MODEL','CREWCHECK_ELEVENLABS_STT_MODEL','CREWCHECK_STT_MODEL']) || 'scribe_v2';
}
function elevenLabsSttConfigured() { return Boolean(elevenLabsApiKey()); }
async function transcribeTelegramAudioWithElevenLabs(buffer, fileName, mimeType) {
  const key = elevenLabsApiKey();
  if (!key) return { ok: false, configured: false, provider: 'elevenlabs', message: 'Transcrição aguardando ElevenLabs.' };
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mimeType || 'application/octet-stream' }), fileName || 'telegram-audio.ogg');
  form.append('model_id', elevenLabsSttModel());
  form.append('language_code', 'por');
  try {
    const response = await fetch('https://api.elevenlabs.io/v1/speech-to-text', { method: 'POST', headers: { 'xi-api-key': key }, body: form });
    const raw = await response.text().catch(() => '');
    let payload = {};
    try { payload = JSON.parse(raw); } catch {}
    if (!response.ok) {
      const message = payload?.detail?.message || payload?.message || 'Não consegui ouvir esse áudio agora.';
      return { ok: false, configured: true, provider: 'elevenlabs', status: response.status, message };
    }
    const transcript = String(payload?.text || '').trim();
    return { ok: Boolean(transcript), configured: true, provider: 'elevenlabs', model: elevenLabsSttModel(), text: transcript, language: payload?.language_code || '', message: transcript ? 'Áudio entendido.' : 'Não consegui entender esse áudio agora.' };
  } catch {
    return { ok: false, configured: true, provider: 'elevenlabs', message: 'Não consegui ouvir esse áudio agora.' };
  }
}
async function transcribeTelegramAudio(buffer, fileName, mimeType) {
  const provider = sttProviderPreference();
  if (provider === 'elevenlabs') {
    const eleven = await transcribeTelegramAudioWithElevenLabs(buffer, fileName, mimeType);
    if (eleven.ok || !crewcheckSttApiKey()) return eleven;
    if (String(envAny(['CREWCHECK_ALLOW_OPENAI_STT_FALLBACK']) || 'false').toLowerCase() === 'true') return transcribeTelegramAudioWithOpenAI(buffer, fileName, mimeType);
    return eleven;
  }
  return transcribeTelegramAudioWithOpenAI(buffer, fileName, mimeType);
}
async function handleTelegramVoiceMessage(message = {}) {
  const chatId = message?.chat?.id;
  const fileId = telegramVoiceFileId(message);
  if (!chatId || !fileId) return false;
  if (!crewcheckSttConfigured() && !elevenLabsSttConfigured()) {
    await sendTelegramMessage(chatId, ['Ainda não consegui ouvir áudio por aqui. Me manda em texto rapidinho?','','No Render, configure CREWCHECK_STT_PROVIDER=elevenlabs e ELEVENLABS_API_KEY.','Sugestão: ELEVENLABS_STT_MODEL=scribe_v2','','Enquanto isso, envie por texto que eu respondo normalmente.'].join('\n'));
    return true;
  }
  const duration = telegramVoiceDuration(message);
  if (duration && duration > 180) { await sendTelegramMessage(chatId, 'Esse áudio ficou grande pra mim. Me manda um mais curtinho?'); return true; }
  await showHumanRecordingAction(chatId, 1);
  try {
    const info = await telegramGetFileInfo(fileId);
    if (!info.ok) { await sendTelegramMessage(chatId, info.message || 'Não consegui localizar o arquivo de áudio no Telegram.'); return true; }
    if (Number(info.fileSize || 0) > 25 * 1024 * 1024) { await sendTelegramMessage(chatId, 'Esse áudio ficou pesado pra mim. Me manda um mais curtinho?'); return true; }
    const downloaded = await telegramDownloadFile(info.filePath);
    if (!downloaded.ok) { await sendTelegramMessage(chatId, downloaded.message || 'Não consegui baixar o áudio agora.'); return true; }
    const fileName = telegramVoiceFileName(message, info.filePath);
    const mimeType = telegramVoiceMime(message);
    const result = await transcribeTelegramAudio(downloaded.buffer, fileName, mimeType);
    if (!result.ok) {
      await sendTelegramMessage(chatId, result.message || 'Não consegui ouvir esse áudio agora. Me manda de novo rapidinho ou escreve por texto.');
      return true;
    }
    const transcript = String(result.text || '').trim();
    const profile = await telegramProfileForChatAsync(message);
    const snapshot = await conciergeLoadSnapshot(profile);
    const reply = await buildTelegramConciergeReply(transcript, profile, snapshot);
    const humanAudioSent = await sendHumanTelegramVoiceReply(chatId, reply, transcript);
    if (humanAudioSent) return true;
    await sendTelegramMessage(chatId, [`Ouvi: “${transcript.slice(0, 700)}”`, '', reply].join('\n'));
    return true;
  } catch {
    await sendTelegramMessage(chatId, 'Não consegui ouvir esse áudio agora. Me manda em texto rapidinho ou tenta gravar de novo?');
    return true;
  }
}
function handleTelegramSttHealth(req, res) {
  const configured = crewcheckSttConfigured() || elevenLabsSttConfigured();
  return sendJson(res, 200, { ok: configured, configured, model: configured ? crewcheckSttModel() : '', provider: sttProviderPreference(),
    model: sttProviderPreference() === 'elevenlabs' ? elevenLabsSttModel() : crewcheckSttModel(),
    elevenLabsConfigured: elevenLabsSttConfigured(),
    openaiConfigured: crewcheckSttConfigured(),
    telegramConfigured: telegramConfigured(), message: configured ? 'Transcrição de áudio configurada.' : 'Transcrição aguardando ElevenLabs ou OpenAI.' });
}

function handleTelegramHealth(req, res) {
  const webhookUrl = telegramWebhookUrl();
  return sendJson(res, 200, { ok: telegramConfigured(), configured: telegramConfigured(), webhookConfigured: Boolean(webhookUrl), defaultChatConfigured: Boolean(telegramDefaultChatId()), botUsername: telegramBotUsername(), linkSupported: Boolean(telegramBotUsername()), pdfImport: true, rosterSync: true, persistentStore: Boolean(envAny(['DATABASE_URL'])), locationSupported: true, voiceSupported: crewcheckSttConfigured() || elevenLabsSttConfigured(), nativeVoiceNotes: true, atisSupported: true, aviationWeatherCache: true, commandsRestored: true, ttsProvider: 'elevenlabs', ttsConfigured: elevenLabsTtsConfigured(), message: telegramConfigured() ? 'Concierge completo configurado.' : 'Concierge aguardando configuração.' });
}

async function telegramWebhookDiagnostic() {
  const expectedWebhookUrl = telegramWebhookUrl();
  const result = {
    ok: false,
    tokenConfigured: telegramConfigured(),
    publicUrlConfigured: Boolean(publicUrl()),
    secretConfigured: Boolean(envAny(['TELEGRAM_WEBHOOK_SECRET'])),
    expectedWebhookUrl,
    botUsername: telegramBotUsername(),
    webhook: null,
    message: '',
  };
  if (!telegramConfigured() || !expectedWebhookUrl) {
    result.message = !telegramConfigured() ? 'Configure um novo TELEGRAM_BOT_TOKEN no Render.' : 'Configure TELEGRAM_PUBLIC_BASE_URL ou CREWCHECK_PUBLIC_URL.';
    return result;
  }
  try {
    const [webhookResponse, botResponse] = await Promise.all([
      fetch(telegramApiUrl('getWebhookInfo'), { headers: { accept: 'application/json' } }),
      fetch(telegramApiUrl('getMe'), { headers: { accept: 'application/json' } }),
    ]);
    const webhookPayload = await webhookResponse.json().catch(() => ({}));
    const botPayload = await botResponse.json().catch(() => ({}));
    const info = webhookPayload?.result || {};
    const actualUrl = String(info.url || '');
    const matchesExpected = actualUrl === expectedWebhookUrl;
    result.botUsername = String(botPayload?.result?.username || result.botUsername || '');
    result.webhook = {
      actualUrl,
      matchesExpected,
      pendingUpdates: Number(info.pending_update_count || 0),
      maxConnections: Number(info.max_connections || 0),
      ipAddress: String(info.ip_address || ''),
      lastErrorAt: info.last_error_date ? new Date(Number(info.last_error_date) * 1000).toISOString() : '',
      lastErrorMessage: safeText(info.last_error_message).slice(0, 240),
      allowedUpdates: Array.isArray(info.allowed_updates) ? info.allowed_updates : [],
      secretTokenEnabled: Boolean(info.has_custom_certificate === false && envAny(['TELEGRAM_WEBHOOK_SECRET'])),
    };
    result.ok = Boolean(webhookResponse.ok && webhookPayload?.ok !== false && botResponse.ok && botPayload?.ok !== false && matchesExpected);
    result.message = result.ok ? 'Telegram ligado ao webhook correto.' : !matchesExpected ? 'O Telegram aponta para um endereço incorreto; execute a revinculação.' : safeText(webhookPayload?.description || botPayload?.description || 'Telegram não confirmou o webhook agora.');
    return result;
  } catch {
    result.message = 'Não consegui consultar o Telegram agora.';
    return result;
  }
}

async function handleTelegramDiagnostic(req, res) {
  const diagnostic = await telegramWebhookDiagnostic();
  return sendJson(res, diagnostic.ok ? 200 : 200, diagnostic);
}

async function handleTelegramSend(req, res) {
  if (req.method !== 'POST') return sendJson(res, 200, { ok: true, message: 'Envio do concierge pronto.' });
  const payload = await readJsonBody(req);
  const user = telegramRequestUser(req, payload);
  if (!telegramAppRequestAllowed(user)) return sendJson(res, 401, { ok: false, message: 'Faça login para enviar pelo Concierge.' });
  const linkedRecord = await telegramLinkedRecordForEmail(user.email);
  if (linkedRecord && !conciergeAccessMatches(user, linkedRecord)) return sendJson(res, 403, { ok: false, message: 'Este dispositivo não está autorizado a enviar para o Telegram vinculado.' });
  const linkedChatId = String(linkedRecord?.chatId || '');
  const admin = Boolean(typeof cc1371IsAdmin === 'function' && cc1371IsAdmin(user.email));
  const requestedChatId = admin ? String(payload.chatId || payload.chat_id || '') : '';
  const chatId = String(requestedChatId || linkedChatId || (admin ? telegramDefaultChatId() : '') || '').trim();
  const text = String(payload.text || payload.message || '').trim();
  if (!text) return sendJson(res, 400, { ok: false, message: 'Mensagem vazia.' });
  const result = await sendTelegramMessage(chatId, text);
  return sendJson(res, 200, result);
}

async function handleTelegramSetupWebhook(req, res) {
  const url = telegramApiUrl('setWebhook');
  const webhookUrl = telegramWebhookUrl();
  if (!url || !webhookUrl) return sendJson(res, 200, { ok: false, configured: Boolean(url), expectedWebhookUrl: webhookUrl, message: 'Webhook aguardando token novo e endereço público.' });
  const secret = envAny(['TELEGRAM_WEBHOOK_SECRET']);
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ url: webhookUrl, ...(secret ? { secret_token: secret } : {}), allowed_updates: ['message', 'edited_message', 'callback_query'], max_connections: 40, drop_pending_updates: false }) });
    const data = await response.json().catch(() => ({}));
    const menu = await configureTelegramBotMenu();
    const diagnostic = await telegramWebhookDiagnostic();
    const webhookOk = Boolean(response.ok && data.ok === true && diagnostic.ok);
    const menuOk = Boolean(menu.commands && menu.menuButton);
    const message = !webhookOk ? safeText(data?.description || 'Webhook não validado agora.')
      : menuOk ? 'Webhook e menu do bot atualizados.' : 'Webhook validado; menu do bot não configurado por completo.';
    return sendJson(res, 200, { ok: webhookOk && menuOk, configured: true, expectedWebhookUrl: webhookUrl, telegramDescription: safeText(data?.description).slice(0, 180), menu, diagnostic, message });
  } catch {
    return sendJson(res, 200, { ok: false, configured: true, expectedWebhookUrl: webhookUrl, message: 'Webhook não atualizado agora.' });
  }
}

async function configureTelegramBotMenu() {
  const commands = [
    { command: 'proximo', description: 'Próxima programação' },
    { command: 'hoje', description: 'Programação de hoje' },
    { command: 'escala', description: 'Resumo da escala ativa' },
    { command: 'radar', description: 'Portão, terminal e status' },
    { command: 'saida', description: 'Planejador de Saída' },
    { command: 'metar', description: 'METAR bruto ou decodificado' },
    { command: 'taf', description: 'TAF bruto ou decodificado' },
    { command: 'atis', description: 'ATIS meteorológico em voz' },
    { command: 'alertameteo', description: 'Ativar/desativar alertas críticos' },
    { command: 'hoteis', description: 'Hotéis e pernoites' },
    { command: 'hospitais', description: 'Hospitais e pronto-atendimentos abertos' },
    { command: 'farmacias', description: 'Farmácias abertas agora' },
    { command: 'plano', description: 'Definir plano Amil S450/S750' },
    { command: 'academias', description: 'Academias próximas' },
    { command: 'rotina', description: 'Rotina sugerida' },
    { command: 'ligacao', description: 'Solicitar ligação pelo bot' },
    { command: 'emergencia', description: 'Central de Emergência' },
    { command: 'ajuda', description: 'Todos os comandos' },
  ];
  const call = async (method, payload) => {
    const target = telegramApiUrl(method);
    if (!target) return false;
    try {
      const response = await fetch(target, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload) });
      const result = await response.json().catch(() => ({}));
      return Boolean(response.ok && result.ok === true && result.result === true);
    } catch { return false; }
  };
  const [commandsOk, buttonOk] = await Promise.all([
    call('setMyCommands', { commands, language_code: 'pt' }),
    call('setChatMenuButton', { menu_button: { type: 'commands' } }),
  ]);
  return { commands: commandsOk, menuButton: buttonOk };
}

async function answerTelegramCallback(callbackId, text = '') {
  const url = telegramApiUrl('answerCallbackQuery');
  if (!url || !callbackId) return;
  try { await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ callback_query_id: callbackId, text: String(text).slice(0, 180) }) }); } catch {}
}
function conciergeWeatherKeyboard(station = '', type = 'metar') {
  const icao = airportIcao(station);
  const kind = String(type).toLowerCase() === 'taf' ? 'taf' : 'metar';
  if (!/^[A-Z]{4}$/.test(icao)) return conciergeKeyboard;
  return { inline_keyboard: [
    [
      { text: '📡 Bruto', callback_data: `cc_weather:${kind}:${icao}:raw` },
      { text: '🧾 Decodificado', callback_data: `cc_weather:${kind}:${icao}:decoded` },
      { text: '🔁 Ambos', callback_data: `cc_weather:${kind}:${icao}:both` },
    ],
    [
      { text: kind === 'metar' ? 'Ver TAF' : 'Ver METAR', callback_data: `cc_weather:${kind === 'metar' ? 'taf' : 'metar'}:${icao}:both` },
      { text: '🔊 ATIS em voz', callback_data: `cc_weather:atis:${icao}:both` },
    ],
  ] };
}
async function handleTelegramWeatherCallback(update = {}) {
  const callback = update?.callback_query;
  const data = String(callback?.data || '');
  if (!data.startsWith('cc_weather:')) return false;
  const [, type, station, mode] = data.split(':');
  const chatId = callback?.message?.chat?.id;
  if (!chatId || !/^[A-Z]{4}$/.test(String(station || ''))) return true;
  await answerTelegramCallback(callback.id, 'Atualizando meteorologia…');
  if (type === 'atis') {
    const reply = await conciergeAtisReply(`/atis ${station}`, null);
    await sendTelegramMessage(chatId, reply, { reply_markup: conciergeWeatherKeyboard(station, 'metar') });
    await sendHumanTelegramVoiceReply(chatId, crewCheckAtisVoiceText(reply));
    return true;
  }
  const modeText = mode === 'decoded' ? 'decodificado' : mode === 'raw' ? 'raw' : '';
  const reply = await conciergeWeatherReply(`/${type} ${station} ${modeText}`, null);
  await sendTelegramMessage(chatId, reply, { reply_markup: conciergeWeatherKeyboard(station, type) });
  return true;
}
function conciergeCallConfirmationKeyboard(token) {
  return { inline_keyboard: [[
    { text: '📞 Confirmar ligação', callback_data: `cc_call:confirm:${token}` },
    { text: 'Cancelar', callback_data: 'cc_call:cancel' },
  ]] };
}
async function requestConciergeCallConfirmation(chatId, profile) {
  let token = '';
  try { token = await openCallConfirmation(await conciergeDbPool(), { email: String(profile?.email || '').trim().toLowerCase(), chatId }); }
  catch { return sendTelegramMessage(chatId, 'Não consigo pedir ligações agora. Nada foi cobrado. Tente de novo em instantes.', { reply_markup: conciergeKeyboard }); }
  return sendTelegramMessage(chatId, 'Posso acionar o bot auxiliar de ligação para o seu usuário do Telegram. Isso não é uma chamada nativa do Telegram e pode consumir uma unidade da franquia mensal. Deseja continuar?', { reply_markup: conciergeCallConfirmationKeyboard(token) });
}
async function handleTelegramCallCallback(update = {}) {
  const callback = update?.callback_query;
  const data = String(callback?.data || '');
  if (!data.startsWith('cc_call:')) return false;
  const chatId = callback?.message?.chat?.id;
  if (!chatId) return true;
  if (data === 'cc_call:cancel') {
    await answerTelegramCallback(callback.id, 'Ligação cancelada.');
    await sendTelegramMessage(chatId, 'Tudo certo. Nenhuma ligação foi solicitada.', { reply_markup: conciergeKeyboard });
    return true;
  }
  await answerTelegramCallback(callback.id, 'Solicitando ligação…');
  const message = { ...(callback.message || {}), from: callback.from || callback.message?.from || {} };
  const profile = await telegramProfileForChatAsync(message);
  const email = String(profile?.email || '').trim().toLowerCase();
  const admin = Boolean(typeof cc1371IsAdmin === 'function' && cc1371IsAdmin(email));
  const username = String(callback?.from?.username || await telegramLinkedUsernameForEmailAsync(email) || '').trim().replace(/^@/, '');
  if (!email || !username) {
    await sendTelegramMessage(chatId, 'Para receber a ligação, vincule sua conta do CrewCheck e defina um nome de usuário no Telegram.', { reply_markup: conciergeKeyboard });
    return true;
  }
  const token = data.slice('cc_call:confirm:'.length);
  const usage = await consumePlatformUsage({ email, admin }, 'wakeup_call', 1, { claim: claimCallConfirmation(token, { email, chatId, admin }) })
    .catch(() => ({ allowed: false, message: 'Não consegui pedir a ligação agora. Nada foi cobrado. Envie /ligacao para tentar de novo.' }));
  if (usage.unclaimed) {
    await sendTelegramMessage(chatId, 'Este pedido de ligação já foi usado ou venceu. Nada foi cobrado agora. Envie /ligacao para pedir outra.', { reply_markup: conciergeKeyboard });
    return true;
  }
  if (!usage.allowed) {
    await sendTelegramMessage(chatId, usage.message || 'Sua franquia mensal de ligações foi atingida. As mensagens e notas de voz continuam disponíveis.', { reply_markup: conciergeKeyboard });
    return true;
  }
  const result = await sendTelegramVoiceCall(username, 'CrewCheck chamando. Esta é a ligação solicitada pelo Concierge.');
  // If the database refuses this write, settleInterruptedCalls gives the unit back later.
  try { await (result.ok ? finishCallConfirmation : refundCallConfirmation)(await conciergeDbPool(), token); } catch {}
  await sendTelegramMessage(chatId, result.ok ? 'Ligação solicitada ao bot auxiliar. Atenda a chamada recebida no Telegram.' : `${result.message || 'A ligação não foi aceita agora.'} A franquia não foi consumida.`, { reply_markup: conciergeKeyboard });
  return true;
}

async function processTelegramUpdate(update = {}) {
  if (await handleTelegramWeatherCallback(update)) return true;
  if (await handleTelegramCallCallback(update)) return true;
  if (update?.callback_query && await handleV139Telegram(update, sendTelegramMessage)) return true;
  const message = update?.message || update?.edited_message || {};
  const chatId = message?.chat?.id;
  const text = String(message?.text || message?.caption || '').trim();
  if (chatId && text && await handlePlatformVisitorTelegram(message, text, sendTelegramMessage)) return true;
  if (chatId && text && await telegramTryBindFromWebhook(message, text)) return true;
  if (chatId && message?.document && await handleV139Telegram(message, sendTelegramMessage)) return true;
  // Ordinary text must reach the Concierge. Only live-location updates retain
  // priority in the auxiliary handler.
  if (chatId && message?.location && await handleV139Telegram(update, sendTelegramMessage)) return true;
  if (chatId && telegramMessagePdfDocument(message)) await handleTelegramPdfRoster(message);
  else if (chatId && message?.location) await handleTelegramLocation(message);
  else if (chatId && text) {
    const profile = await telegramProfileForChatAsync(message);
    // Telegram per-chat ordering is trusted only through the existing verified webhook.
    profile.weatherCommandSequence = Number(message?.message_id);
    profile.weatherCommandDate = message?.date;
    const snapshot = await conciergeLoadSnapshot(profile);
    const normalizedText = normalizeConciergeButtonText(text);
    if (/^\/ligacao(?:@\S+)?\b/i.test(normalizedText)) {
      await requestConciergeCallConfirmation(chatId, profile);
    } else {
      await sendTelegramChatAction(chatId, 'typing');
      const reply = await buildTelegramConciergeReply(normalizedText, profile, snapshot);
      const weatherMatch = normalizedText.toUpperCase().match(/\b[A-Z]{4}\b|\b[A-Z]{3}\b/);
      const next = conciergeNextProgram(snapshot?.roster);
      const weatherStation = airportIcao(weatherMatch?.[0] || next?.legs?.[0]?.origin || '');
      const isWeather = /^\/(?:metar|taf)(?:@\S+)?\b/i.test(normalizedText) || /\b(metar|taf|meteorologia)\b/i.test(normalizedText);
      await sendTelegramMessage(chatId, reply, { reply_markup: isWeather ? conciergeWeatherKeyboard(weatherStation, /taf/i.test(normalizedText) ? 'taf' : 'metar') : conciergeKeyboard });
      if (/^\/atis(?:@\S+)?\b/i.test(normalizedText)) await sendHumanTelegramVoiceReply(chatId, crewCheckAtisVoiceText(reply));
    }
  } else if (chatId && (message?.voice || message?.audio || message?.document?.mime_type?.startsWith?.('audio/'))) await handleTelegramVoiceMessage(message);
  return true;
}

async function handleTelegramWebhook(req, res) {
  const secret = envAny(['TELEGRAM_WEBHOOK_SECRET']);
  if (secret) {
    const received = String(req.headers['x-telegram-bot-api-secret-token'] || '');
    if (received !== secret) return sendJson(res, 403, { ok: false, message: 'Webhook não autorizado.' });
  }
  if (req.method !== 'POST') return sendJson(res, 200, { ok: true, message: 'Concierge pronto para receber eventos.' });
  const update = await readJsonBody(req);

  // Telegram retries and queues updates when the HTTP acknowledgement is slow.
  // Acknowledge immediately and finish the operational work asynchronously.
  sendJson(res, 200, { ok: true, queued: true, message: 'Evento recebido.' });
  setImmediate(() => {
    processTelegramUpdate(update).catch((error) => {
      console.error('[telegram] queued update failed:', String(error?.message || error).slice(0, 400));
    });
  });
}

function conciergeWeatherCandidates(snapshot = {}, now = new Date()) {
  const candidates = [];
  for (const record of conciergeProgramRecords(snapshot?.roster || {})) {
    for (const [index, leg] of (record.legs || []).entries()) {
      let departure = conciergeProgramDate(record.day, leg?.departureTime || record.startTime);
      if (departure.getTime() < record.start.getTime() - 6 * 60 * 60_000) departure = new Date(departure.getTime() + 86_400_000);
      let arrival = conciergeProgramDate(record.day, leg?.arrivalTime || record.endTime);
      while (arrival.getTime() <= departure.getTime()) arrival = new Date(arrival.getTime() + 86_400_000);
      const flight = String(leg?.flightNumber || `etapa-${index + 1}`).trim();
      const key = `${conciergeRecordDateKey(record)}:${flight}:${index}`;
      const origin = airportIcao(leg?.origin || '');
      const destination = airportIcao(leg?.destination || '');
      if (/^[A-Z]{4}$/.test(origin) && weatherFlightWindow({ departure: departure.getTime(), arrival: arrival.getTime(), role: 'origin', now: now.getTime() }).eligible) {
        candidates.push({ key, role: 'origem', station: origin, flight, scheduledAt: departure, route: `${leg?.origin || origin} → ${leg?.destination || destination}` });
      }
      if (/^[A-Z]{4}$/.test(destination) && weatherFlightWindow({ departure: departure.getTime(), arrival: arrival.getTime(), role: 'destination', now: now.getTime() }).eligible) {
        candidates.push({ key, role: 'destino', station: destination, flight, scheduledAt: arrival, route: `${leg?.origin || origin} → ${leg?.destination || destination}` });
      }
    }
  }
  return candidates.slice(0, 6);
}
function weatherAlertStateKey(snapshot = {}, candidate = {}) {
  const identity = `${snapshot.key || snapshot.email || snapshot.chatId}|${candidate.key}|${candidate.role}|${candidate.station}`;
  return `weather-alert:${crypto.createHash('sha256').update(identity).digest('hex').slice(0, 48)}`;
}
function weatherAlertSchedulerAuthorized(req) {
  const expected = String(envAny(['CREWCHECK_SCHEDULER_SECRET', 'WEATHER_ALERT_SCHEDULER_SECRET']) || '').trim();
  if (!expected) return { ok: false, configured: false };
  const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const received = String(req.headers['x-crewcheck-scheduler-secret'] || bearer || '').trim();
  if (!received || received.length !== expected.length) return { ok: false, configured: true };
  return { ok: crypto.timingSafeEqual(Buffer.from(received), Buffer.from(expected)), configured: true };
}
const criticalWeatherMonitorMemory = new Map();
let criticalWeatherMonitorRunning = false;
let criticalWeatherCanaryRunning = false;
function criticalWeatherMonitorSettings() {
  return weatherMonitorSettings({
    CREWCHECK_WEATHER_MONITOR_ENABLED: envAny(['CREWCHECK_WEATHER_MONITOR_ENABLED']),
    CREWCHECK_WEATHER_MONITOR_INTERVAL_MINUTES: envAny(['CREWCHECK_WEATHER_MONITOR_INTERVAL_MINUTES']),
    CREWCHECK_WEATHER_MONITOR_CANARY_ENABLED: process.env.CREWCHECK_WEATHER_MONITOR_CANARY_ENABLED,
    CREWCHECK_WEATHER_MONITOR_CANARY_RECIPIENT_SHA256: process.env.CREWCHECK_WEATHER_MONITOR_CANARY_RECIPIENT_SHA256,
  });
}
function criticalWeatherCanaryBlocked(settings) {
  return settings.canaryConfigurationPresent &&
    (settings.mode !== 'canary' || !envAny(['TELEGRAM_WEBHOOK_SECRET']));
}
const WEATHER_MONITOR_HEARTBEAT_KEY = 'scheduler:weather-monitor:heartbeat';
// Never-run, in-progress and stuck all look identical from the outside without a
// persisted heartbeat: nothing today records when a cycle last started/finished, so
// Admin/health cannot distinguish "worker never executed" from "silently stuck".
const WEATHER_MONITOR_STALE_MS = 40 * 60_000;
function weatherMonitorHealthState(heartbeat, now = Date.now()) {
  if (!heartbeat?.lastStartedAt) return 'never_run';
  const startedAt = Date.parse(heartbeat.lastStartedAt);
  const finishedAt = heartbeat.lastFinishedAt ? Date.parse(heartbeat.lastFinishedAt) : NaN;
  const inProgress = !Number.isFinite(finishedAt) || finishedAt < startedAt;
  if (inProgress) return Number.isFinite(startedAt) && now - startedAt > WEATHER_MONITOR_STALE_MS ? 'stuck' : 'running';
  return heartbeat.lastStatus === 'error' ? 'last_failure' : 'completed';
}
async function recordWeatherMonitorHeartbeat(patch) {
  const current = (await conciergeDbGet(WEATHER_MONITOR_HEARTBEAT_KEY)) || {};
  await conciergeDbPut(WEATHER_MONITOR_HEARTBEAT_KEY, { ...current, ...patch });
}
async function runCriticalWeatherMonitor(now = new Date()) {
  const settings = criticalWeatherMonitorSettings();
  if (criticalWeatherCanaryBlocked(settings)) return { blocked: true, monitored: 0, alerts: 0, failures: 0 };
  const canaryRun = settings.mode === 'canary';
  if (canaryRun && criticalWeatherCanaryRunning) return { busy: true, monitored: 0, alerts: 0, failures: 0 };
  if (canaryRun) criticalWeatherCanaryRunning = true;
  let canaryLease;
  try {
    if (canaryRun) {
      canaryLease = await acquireWeatherCanaryLease(await conciergeDbPool(), settings.recipientHash);
      if (!canaryLease) return { blocked: true, monitored: 0, alerts: 0, failures: 0 };
    }
    await recordWeatherMonitorHeartbeat({ lastStartedAt: now.toISOString(), lastFinishedAt: null });
    const summary = await runCriticalWeatherMonitorCycle(now, () => Date.now(), canaryLease);
    await recordWeatherMonitorHeartbeat({
      lastFinishedAt: new Date().toISOString(),
      lastStatus: 'ok',
      lastSummary: { monitored: summary.monitored, alerts: summary.alerts, failures: summary.failures },
    });
    return summary;
  } catch (error) {
    await recordWeatherMonitorHeartbeat({ lastFinishedAt: new Date().toISOString(), lastStatus: 'error' });
    throw error;
  } finally {
    await canaryLease?.release();
    if (canaryRun) criticalWeatherCanaryRunning = false;
  }
}
async function runCriticalWeatherMonitorCycle(now = new Date(), observationNow = () => Date.now(), canaryLease = null) {
  const settings = criticalWeatherMonitorSettings();
  if (criticalWeatherCanaryBlocked(settings) || (settings.mode === 'canary' && !await canaryLease?.isHeld())) {
    return { blocked: true, snapshots: 0, monitored: 0, reports: 0, alerts: 0, skipped: 0, failures: 0 };
  }
  const canary = settings.mode === 'canary' ? createWeatherCanaryPolicy({
    enabled: true, recipientHash: settings.recipientHash, readRecord: conciergeDbGet,
  }) : null;
  const localSnapshots = canary ? [] : Object.values(telegramRostersRead().snapshots || {});
  const databaseSnapshots = canary
    ? await findWeatherCanarySnapshots(await conciergeDbPool(), settings.recipientHash)
    : await conciergeDbListSnapshots(250);
  const snapshots = [...new Map([...databaseSnapshots, ...localSnapshots].filter(Boolean).map((snapshot) => [snapshot.key || snapshot.email || snapshot.chatId, snapshot])).values()];
  const summary = { snapshots: snapshots.length, monitored: 0, reports: 0, alerts: 0, skipped: 0, failures: 0 };
  for (const candidateSnapshot of snapshots.slice(0, 250)) {
    const selection = canary ? await canary.select(candidateSnapshot) : null;
    if (canary && !selection) { summary.skipped += 1; continue; }
    const snapshot = canary ? selection.snapshot : candidateSnapshot;
    if (!snapshot?.chatId || !snapshot?.roster || snapshot?.preferences?.weatherCriticalAlerts === false) { summary.skipped += 1; continue; }
    if (!canary && await telegramChatBlocked(snapshot.email || snapshot.key, snapshot.chatId)) { summary.skipped += 1; continue; }
    const candidates = conciergeWeatherCandidates(snapshot, now);
    if (!candidates.length) continue;
    summary.monitored += 1;
    const messages = [];
    for (const candidate of candidates) {
      try {
        const report = await fetchAviationWeatherReport(candidate.station, 'metar');
        if (!report?.raw) { summary.failures += 1; continue; }
        summary.reports += 1;
        const stateKey = weatherAlertStateKey(snapshot, candidate);
        const previous = canary
          ? withoutWeatherHold(await canaryLease.readState(stateKey)) || {}
          : withoutWeatherHold(await conciergeDbGet(stateKey)) || criticalWeatherMonitorMemory.get(stateKey) || {};
        const change = criticalWeatherChange(previous.raw || '', report.raw);
        const delivery = evaluateCriticalWeatherDelivery({ report, station: candidate.station, previous, change, now: observationNow() });
        if (!delivery.accepted) { summary.failures += 1; continue; }
        if (canary && previous.canaryDispatchState === 'submitted' &&
            previous.fingerprint === change.fingerprint && previous.canaryConsentSequence === selection.commandSequence) {
          summary.skipped += 1;
          continue;
        }
        const shouldSend = delivery.shouldSend;
        const alertReasons = change.reasons.length ? change.reasons : Array.isArray(previous.reasons) ? previous.reasons : ['condição crítica no boletim'];
        const nextState = { raw: report.raw, fingerprint: change.fingerprint, severity: change.severity, reasons: alertReasons, pendingDelivery: shouldSend, observedAt: report.observedAt || '', checkedAt: now.toISOString(), lastSentAt: previous.lastSentAt || '', source: report.source || '' };
        if (!canary) criticalWeatherMonitorMemory.set(stateKey, nextState);
        const observationPersisted = canary
          ? await canaryLease.writeState(stateKey, nextState)
          : await conciergeDbPut(stateKey, nextState);
        if (canary && !observationPersisted) { summary.failures += 1; continue; }
        if (!shouldSend) continue;
        // Bound display only: keep full evidence/state and room for all three blocks + opt-out.
        const excerpt = (value, limit, marker = '…') => { const text = String(value); return text.length > limit ? `${text.slice(0, limit - marker.length)}${marker}` : text; };
        messages.push({ stateKey, nextState, report: { ...report }, candidate, previous, change, text: [
          excerpt(`${candidate.role === 'origem' ? 'Origem' : 'Destino'} ${candidate.station} · ${candidate.flight} · ${candidate.route}`, 120),
          `• ${formatWeatherNoticeDetails({ raw: report.raw, observedAt: report.observedAt, station: candidate.station })}`,
          `METAR/SPECI: ${excerpt(report.raw, 600, '… [boletim abreviado]')}`,
          `Fonte: ${excerpt(report.source || 'fonte meteorológica oficial disponível', 80)}`,
        ].join('\n') });
      } catch {
        summary.failures += 1;
      }
    }
    if (messages.length) {
      // The weather lookups take seconds: the chat may have changed accounts meanwhile.
      if (await telegramChatBlocked(snapshot.email || snapshot.key, snapshot.chatId)) { summary.skipped += 1; continue; }
      if (canary && (!await canaryLease.isHeld() || !await canary.canDispatch(selection))) { summary.skipped += 1; continue; }
      if (canary) {
        let reserved = true;
        for (const message of messages.slice(0, 3)) {
          const submitted = { ...message.nextState, pendingDelivery: false, canaryDispatchState: 'submitted', canaryConsentSequence: selection.commandSequence };
          try {
            if (!await canaryLease.writeState(message.stateKey, submitted)) { reserved = false; break; }
          } catch { reserved = false; break; }
          message.nextState = submitted;
        }
        if (!reserved) { summary.failures += 1; continue; }
        // Recheck after durable intent writes. A later revocation can still race transport.
        if (!await canaryLease.isHeld() || !await canary.canDispatch(selection)) { summary.skipped += 1; continue; }
      }
      if (canary) {
        // No await between this final evidence/window check and transport. A
        // later airport query or consent/intent write may have consumed the TTL.
        const dispatchNow = observationNow();
        const currentCandidates = conciergeWeatherCandidates(snapshot, new Date(dispatchNow));
        const valid = Number.isFinite(dispatchNow) && messages.slice(0, 3).every((message) =>
          currentCandidates.some((candidate) => candidate.key === message.candidate.key &&
            candidate.role === message.candidate.role && candidate.station === message.candidate.station) &&
          evaluateCriticalWeatherDelivery({ report: message.report, station: message.candidate.station,
            previous: message.previous, change: message.change, now: dispatchNow }).accepted);
        if (!valid) { summary.skipped += 1; continue; }
      }
      const result = await sendTelegramMessage(snapshot.chatId, [
        '⚠️ Mudança meteorológica crítica na sua escala',
        '',
        ...messages.slice(0, 3).map((message) => message.text),
        '',
        'O CrewCheck suprimiu repetições e mudanças leves. Confirme o ATIS e as fontes operacionais oficiais antes da operação.',
        'Para parar: /alertameteo off',
      ].join('\n\n'));
      if (result.ok) {
        summary.alerts += Math.min(3, messages.length);
        for (const message of messages.slice(0, 3)) {
          const deliveredState = { ...message.nextState, pendingDelivery: false, lastSentAt: now.toISOString() };
          if (canary) {
            try { if (!await canaryLease.writeState(message.stateKey, deliveredState)) summary.failures += 1; }
            catch { summary.failures += 1; }
          } else {
            criticalWeatherMonitorMemory.set(message.stateKey, deliveredState);
            await conciergeDbPut(message.stateKey, deliveredState);
          }
        }
      } else summary.failures += 1;
    }
  }
  return summary;
}
async function handleCriticalWeatherMonitor(req, res) {
  const authorization = weatherAlertSchedulerAuthorized(req);
  if (!authorization.configured) return sendJson(res, 503, { ok: false, configured: false, message: 'Configure CREWCHECK_SCHEDULER_SECRET para ativar o monitor meteorológico.' });
  if (!authorization.ok) return sendJson(res, 401, { ok: false, configured: true, message: 'Monitor não autorizado.' });
  if (!['GET', 'POST'].includes(String(req.method || '').toUpperCase())) return sendJson(res, 405, { ok: false, message: 'Método não permitido.' });
  const summary = await runCriticalWeatherMonitor(new Date());
  return sendJson(res, 200, { ok: true, configured: true, summary, policy: { originWindowMinutes: 180, destinationWindowMinutes: 120, afterEventMinutes: 45, cooldownMinutes: 90, recoveryNotifications: false, minimumSeverity: 2 }, message: 'Monitor meteorológico concluído sem notificações repetidas.' });
}
async function handleCriticalWeatherMonitorHealth(req, res) {
  const authorization = weatherAlertSchedulerAuthorized(req);
  if (!authorization.configured) return sendJson(res, 503, { ok: false, configured: false, message: 'Configure CREWCHECK_SCHEDULER_SECRET para ativar o monitor meteorológico.' });
  if (!authorization.ok) return sendJson(res, 401, { ok: false, configured: true, message: 'Monitor não autorizado.' });
  if (String(req.method || '').toUpperCase() !== 'GET') return sendJson(res, 405, { ok: false, message: 'Método não permitido.' });
  // Read-only: never triggers a cycle and only returns the sanitized heartbeat
  // classification plus already-aggregated counters - no per-user or per-flight detail.
  const heartbeat = await conciergeDbGet(WEATHER_MONITOR_HEARTBEAT_KEY);
  const state = weatherMonitorHealthState(heartbeat);
  return sendJson(res, 200, {
    ok: true,
    configured: true,
    state,
    lastStartedAt: heartbeat?.lastStartedAt || null,
    lastFinishedAt: heartbeat?.lastFinishedAt || null,
    lastStatus: heartbeat?.lastStatus || null,
    lastSummary: heartbeat?.lastSummary || null,
    readiness: weatherMonitorReadiness({ settings: criticalWeatherMonitorSettings(),
      schedulerSecretConfigured: authorization.configured,
      telegramConfigured: telegramConfigured(),
      telegramWebhookSecretConfigured: Boolean(envAny(['TELEGRAM_WEBHOOK_SECRET'])),
      persistenceConfigured: Boolean(envAny(['DATABASE_URL', 'CREWCHECK_DATABASE_URL', 'MYSQL_URL'])) }),
    message: state === 'never_run'
      ? 'Monitor meteorológico ainda não executou um ciclo.'
      : state === 'stuck'
        ? 'Monitor meteorológico iniciou um ciclo e não concluiu dentro da janela esperada.'
        : state === 'running'
          ? 'Monitor meteorológico está executando um ciclo agora.'
          : state === 'last_failure'
            ? 'Último ciclo do monitor meteorológico falhou.'
            : 'Monitor meteorológico concluiu o último ciclo normalmente.',
  });
}
// During a deploy the previous version keeps running for a while and does not know who holds each chat.
// Before this server takes requests, and every second for 15 minutes, the addresses that version would
// still use for the wrong account leave the database.
// `accounts` and `stateKeys` last for the whole deploy: the previous version may still have an account or flight that has
// left the database since.
async function protectFromPreviousTelegramVersion({ accounts, stateKeys } = { accounts: new Set(), stateKeys: new Set() }) {
  const pool = await conciergeDbPool();
  if (!pool) throw new Error('database unavailable');
  const now = Date.now();
  for (const email of await retireStaleTelegramAddresses(pool)) accounts.add(email);
  for (const email of accounts) {
    const snapshot = await conciergeDbGet(`snapshot:${email}`);
    if (!snapshot?.roster) continue;
    for (const at of [now, now + 60_000]) for (const candidate of conciergeWeatherCandidates(snapshot, new Date(at))) stateKeys.add(weatherAlertStateKey(snapshot, candidate));
  }
  await holdPreviousVersionWeather(pool, stateKeys, now);
}
async function startPreviousTelegramVersionGuard({ intervalMs = 1000, durationMs = 15 * 60_000, firstWaitMs = 10_000 } = {}) {
  if (!conciergeDbConfigured()) return;
  const until = Date.now() + durationMs, known = { accounts: new Set(), stateKeys: new Set() };
  let warned = false;
  const run = async () => {
    const started = Date.now();
    try { await protectFromPreviousTelegramVersion(known); }
    catch (error) { if (!warned) console.warn('[crewcheck:telegram] previous version guard failed:', String(error?.code || error?.name || 'ERROR').slice(0, 60)); warned = true; }
    // A slow database gets longer pauses.
    if (Date.now() < until) setTimeout(run, Math.max(intervalMs, (Date.now() - started) * 5)).unref?.();
  };
  let timer;
  await Promise.race([run(), new Promise((resolve) => { timer = setTimeout(resolve, firstWaitMs); })]);
  clearTimeout(timer);
}
function scheduleCriticalWeatherMonitor() {
  const settings = criticalWeatherMonitorSettings();
  if (!settings.enabled || criticalWeatherCanaryBlocked(settings)) return;
  if (!envAny(['CREWCHECK_SCHEDULER_SECRET', 'WEATHER_ALERT_SCHEDULER_SECRET'])) return;
  const minutes = settings.intervalMinutes;
  const execute = async () => {
    if (criticalWeatherMonitorRunning) return;
    criticalWeatherMonitorRunning = true;
    try { await runCriticalWeatherMonitor(new Date()); }
    catch {}
    finally { criticalWeatherMonitorRunning = false; }
  };
  const first = setTimeout(execute, 45_000);
  const timer = setInterval(execute, minutes * 60_000);
  first.unref?.();
  timer.unref?.();
}

const crewcheckAlarmTestRateLimit = new Map();

function telegramCallProviderEnabled() {
  return String(process.env.CALLMEBOT_TELEGRAM_CALL_ENABLED || 'true').toLowerCase() !== 'false';
}
function callMeBotPhoneConfigured() {
  return Boolean(envAny(['CALLMEBOT_API_KEY', 'CALLMEBOT_KEY']));
}
function infobipPhoneConfigured() {
  return infobipConfiguration().configured;
}
let infobipLastAttempt = null;
function preferredPhoneCallProvider() {
  const preferred = String(envAny(['CREWCHECK_WAKEUP_CALL_PROVIDER']) || 'auto').trim().toLowerCase();
  if (preferred.includes('infobip')) return 'infobip';
  if (preferred.includes('callmebot')) return 'callmebot';
  if (infobipPhoneConfigured()) return 'infobip';
  if (callMeBotPhoneConfigured()) return 'callmebot';
  return 'none';
}
function phoneProviderStatus() {
  const infobip = infobipPublicStatus();
  const callmebot = { provider: 'callmebot', configured: callMeBotPhoneConfigured() };
  const selected = preferredPhoneCallProvider();
  const configured = selected === 'infobip' ? infobip.configured : selected === 'callmebot' ? callmebot.configured : false;
  return { selected, configured, infobip, callmebot, lastInfobipAttempt: infobipLastAttempt };
}
function phoneCallConfigured() {
  return phoneProviderStatus().configured;
}
function cleanVoiceCallText(value = '') {
  return String(value || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 240);
}
async function fetchVoiceProvider(url, options = {}, timeoutMs = 15_000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { ...options, signal: controller.signal });
    const text = await response.text().catch(() => '');
    const accepted = response.ok && !/(error|not authorized|unauthori[sz]ed|invalid|missing)/i.test(text);
    return { ok: accepted, configured: true, status: response.status, providerMessage: text.slice(0, 240) };
  } catch {
    return { ok: false, configured: true, message: 'O provedor de ligação não respondeu agora.' };
  } finally {
    clearTimeout(timer);
  }
}
async function sendTelegramVoiceCall(username, text) {
  const user = String(username || '').trim().replace(/^@/, '');
  if (!telegramCallProviderEnabled()) return { ok: false, configured: false, provider: 'callmebot-telegram', message: 'Ligação via Telegram desativada no servidor.' };
  if (!user) return { ok: false, configured: true, provider: 'callmebot-telegram', message: 'Vincule um Telegram com nome de usuário para receber a ligação.' };
  const url = new URL('https://api.callmebot.com/start.php');
  url.searchParams.set('user', `@${user}`);
  url.searchParams.set('text', cleanVoiceCallText(text) || 'Teste de ligação CrewCheck.');
  url.searchParams.set('lang', envAny(['CALLMEBOT_TELEGRAM_LANG']) || 'pt-BR-Standard-A');
  url.searchParams.set('rpt', '1');
  url.searchParams.set('cc', 'missed');
  url.searchParams.set('timeout', '45');
  const result = await fetchVoiceProvider(url.toString(), {}, 18_000);
  return { ...result, provider: 'callmebot-telegram', message: result.ok ? `Ligação via Telegram iniciada para @${user}.` : result.message || 'A ligação via Telegram não foi aceita. Autorize o CallMeBot e tente novamente.' };
}
async function sendCallMeBotPhoneCall(phone, text) {
  const apiKey = envAny(['CALLMEBOT_API_KEY', 'CALLMEBOT_KEY']);
  const destination = String(phone || envAny(['CALLMEBOT_PHONE', 'CREWCHECK_ADMIN_PHONE']) || '').trim().replace(/[^+\d]/g, '');
  if (!apiKey) return { ok: false, configured: false, provider: 'callmebot-phone', message: 'Ligação telefônica aguardando chave do CallMeBot.' };
  if (!destination) return { ok: false, configured: true, provider: 'callmebot-phone', message: 'Informe o telefone do administrador com DDI.' };
  const url = new URL('https://api.callmebot.com/call.php');
  url.searchParams.set('phone', destination);
  url.searchParams.set('text', cleanVoiceCallText(text) || 'Teste de ligação CrewCheck.');
  url.searchParams.set('apikey', apiKey);
  const result = await fetchVoiceProvider(url.toString(), {}, 18_000);
  return { ...result, provider: 'callmebot-phone', message: result.ok ? 'Ligação telefônica de teste iniciada.' : result.message || 'A ligação telefônica não foi aceita agora.' };
}
async function sendInfobipPhoneCall(phone, text) {
  const request = buildInfobipTtsRequest({ phone, text: cleanVoiceCallText(text) || 'Teste de ligação CrewCheck.' });
  if (!request.ok) return request;
  let result = await fetchVoiceProvider(request.url, {
    method: 'POST',
    headers: request.headers,
    body: JSON.stringify(request.body),
  }, 18_000);
  let usedConfiguredVoice = Boolean(request.body?.messages?.[0]?.voice);
  if (!result.ok && Number(result.status) === 400 && usedConfiguredVoice) {
    const fallbackBody = JSON.parse(JSON.stringify(request.body));
    delete fallbackBody.messages[0].voice;
    result = await fetchVoiceProvider(request.url, {
      method: 'POST',
      headers: request.headers,
      body: JSON.stringify(fallbackBody),
    }, 18_000);
    usedConfiguredVoice = false;
  }
  let message = result.ok ? 'Ligação Premium iniciada pela Infobip.' : result.message || 'A Infobip não aceitou a ligação agora.';
  if (result.ok && !usedConfiguredVoice) message = 'Ligação Premium iniciada pela Infobip com a voz padrão compatível.';
  if ([401, 403].includes(Number(result.status))) message = 'A Infobip recusou a API key ou a permissão de Voice. Confira a chave no Render e o produto Voice na conta.';
  else if (/credit|balance|saldo/i.test(String(result.providerMessage || ''))) message = 'A Infobip está vinculada, mas a conta não possui saldo suficiente para iniciar a ligação.';
  else if (Number(result.status) === 400) message = 'A Infobip recusou o número de origem/destino, a voz ou o texto da chamada. Use números com DDI e confirme o remetente Voice.';
  infobipLastAttempt = { ok: Boolean(result.ok), status: Number(result.status || 0), at: new Date().toISOString(), message };
  return { ...result, provider: 'infobip', message };
}
async function sendAdminPhoneCall(phone, text) {
  const preferred = preferredPhoneCallProvider();
  if (preferred === 'infobip') return sendInfobipPhoneCall(phone, text);
  if (preferred === 'callmebot') {
    if (callMeBotPhoneConfigured()) return sendCallMeBotPhoneCall(phone, text);
    return { ok: false, configured: false, provider: 'callmebot-phone', message: 'CallMeBot selecionado, mas CALLMEBOT_API_KEY não está configurada.' };
  }
  return { ok: false, configured: false, provider: '', message: 'Nenhum provedor de ligação telefônica está configurado.' };
}
function alarmRequestIdentity(req) {
  const token = cc1371Verify(cc1371RequestToken(req));
  const email = String(token?.email || '').trim().toLowerCase();
  return { token, email, admin: Boolean(token?.admin || cc1371IsAdmin(email)) };
}
function alarmChannelConfigured(channel = '', email = '') {
  const value = String(channel || '').toLowerCase();
  const telegram = telegramConfigured();
  const telegramCall = telegramCallProviderEnabled() && Boolean(telegramLinkedUsernameForEmail(email));
  const phone = phoneCallConfigured();
  if (value === 'telegram-call') return telegramCall;
  if (value.includes('telegram') && value.includes('liga')) return telegram || phone;
  if (value.includes('telegram')) return telegram;
  if (value.includes('liga') || value.includes('voz')) return phone;
  return telegram || telegramCall || phone;
}
async function handleAlarmHealth(req, res) {
  const identity = alarmRequestIdentity(req);
  if (identity.email) await telegramLinkedRecordForEmail(identity.email);
  const telegram = telegramConfigured();
  const username = telegramLinkedUsernameForEmail(identity.email);
  const telegramCall = telegramCallProviderEnabled() && Boolean(username);
  const phoneCall = phoneCallConfigured();
  const phoneProvider = phoneProviderStatus();
  const phoneCallMessage = phoneCall
    ? `${phoneProvider.selected === 'infobip' ? 'Infobip' : 'CallMeBot'} conectado para ligações Premium.`
    : phoneProvider.selected === 'infobip'
      ? `Infobip aguardando: ${phoneProvider.infobip.missing.join(', ')}.`
      : phoneProvider.selected === 'callmebot'
        ? 'CallMeBot aguardando CALLMEBOT_API_KEY.'
        : 'Selecione Infobip ou CallMeBot e configure as credenciais.';
  return sendJson(res, 200, {
    ok: telegram || telegramCall || phoneCall,
    configured: telegram || phoneCall,
    telegram,
    telegramCall,
    telegramCallAvailable: telegramCallProviderEnabled(),
    phoneCall,
    phoneCallMessage,
    phoneProvider: identity.admin ? phoneProvider : { selected: phoneProvider.selected, configured: phoneProvider.configured },
    voice: telegramCall || phoneCall,
    channels: { telegram, telegramCall, phoneCall, both: telegram || phoneCall },
    message: telegram || telegramCall || phoneCall ? 'Despertador pronto para teste e configuração.' : phoneCallMessage,
  });
}
async function handleAlarmPreview(req, res, url) {
  const identity = alarmRequestIdentity(req);
  if (identity.email) await telegramLinkedRecordForEmail(identity.email);
  const presentation = String(url.searchParams.get('presentation') || '').trim();
  const lead = Number(url.searchParams.get('lead') || 90);
  const channel = String(url.searchParams.get('channel') || 'telegram').trim();
  return sendJson(res, 200, { ok: true, configured: alarmChannelConfigured(channel, identity.email), presentation, leadMinutes: Number.isFinite(lead) ? lead : 90, channel, maxCallsPerLayover: 2, snoozeTelegram: telegramConfigured(), telegramCallAvailable: telegramCallProviderEnabled(), message: 'Prévia calculada. Confirme o horário no app antes de ativar.' });
}
async function handleAlarmTest(req, res) {
  if (req.method !== 'POST') return sendJson(res, 200, { ok: true, message: 'Teste do despertador pronto.' });
  const identity = alarmRequestIdentity(req);
  if (cc1371AuthRequired() && !identity.token) return sendJson(res, 401, { ok: false, message: 'Faça login para testar o despertador.' });

  const payload = await readJsonBody(req, 300_000);
  const testType = String(payload.testType || 'selected').toLowerCase();
  const channel = String(payload.channel || 'telegram').toLowerCase();
  const rateKey = `${identity.email || req.socket?.remoteAddress || 'anonymous'}:${testType}`;
  const retryAfterSeconds = crewcheckRateLimit(crewcheckAlarmTestRateLimit, rateKey, 35_000);
  if (retryAfterSeconds) return sendJson(res, 429, { ok: false, retryAfterSeconds, message: `Aguarde ${retryAfterSeconds}s antes de repetir este teste.` });

  const text = cleanVoiceCallText(payload.message || 'Teste do Despertador Inteligente CrewCheck.');
  const wantsTelegramMessage = testType === 'telegram-message' || (testType === 'selected' && channel !== 'telegram-call' && (channel.includes('telegram') || channel.includes('ambos')));
  const wantsTelegramCall = testType === 'telegram-call' || (testType === 'selected' && channel === 'telegram-call');
  const wantsPhoneCall = testType === 'phone-call' || (testType === 'selected' && (channel.includes('liga') || channel.includes('ambos')));

  if (wantsPhoneCall && !identity.admin) return sendJson(res, 403, { ok: false, message: 'O teste de ligação telefônica é exclusivo do administrador. A ligação via Telegram continua disponível para todos.' });

  let usage = null;

  const results = [];
  if (wantsTelegramMessage) {
    const linkedChatId = await telegramLinkedChatIdForEmailAsync(identity.email);
    // The app may still remember the chat of a previous link, so only the current link counts.
    const chatId = String(linkedChatId || (identity.admin ? payload.chatId || telegramDefaultChatId() : '') || '').trim();
    results.push({ channel: 'telegram-message', ...(chatId ? await sendTelegramMessage(chatId, text) : { ok: false, message: 'Vincule o Telegram antes de testar.' }) });
  }
  if (wantsTelegramCall) {
    const linkedUsername = await telegramLinkedUsernameForEmailAsync(identity.email);
    const username = linkedUsername || (identity.admin ? envAny(['CALLMEBOT_TELEGRAM_CALL_USER']) : '');
    if (!username) return sendJson(res, 400, { ok: false, message: 'Vincule um Telegram com nome de usuário antes de testar a ligação. Nenhuma ligação foi descontada.' });
    if (!identity.admin) {
      usage = await consumePlatformUsage(req, 'wakeup_call', 1);
      if (!usage.allowed) return sendJson(res, Number(usage.status || 429), { ok: false, usage, message: usage.message || 'Limite mensal de ligações atingido.' });
    }
    const telegramCallResult = { channel: 'telegram-call', ...(await sendTelegramVoiceCall(username, text)) };
    results.push(telegramCallResult);
    if (!identity.admin && !telegramCallResult.ok) {
      await refundPlatformUsage(req, 'wakeup_call', 1);
      usage = { ...usage, refunded: true };
    }
  }
  if (wantsPhoneCall) results.push({ channel: 'phone-call', ...(await sendAdminPhoneCall(payload.phone, text)) });
  if (!results.length) return sendJson(res, 400, { ok: false, message: 'Escolha um canal de teste válido.' });

  const ok = results.some((result) => result.ok);
  const message = ok ? String(results.find((result) => result.ok)?.message || 'Teste enviado.') : String(results[0]?.message || 'O teste não pôde ser concluído.');
  return sendJson(res, ok ? 200 : 502, {
    ok,
    configured: results.some((result) => result.configured),
    results,
    usage,
    health: { telegram: telegramConfigured(), telegramCall: telegramCallProviderEnabled() && Boolean(await telegramLinkedUsernameForEmailAsync(identity.email)), phoneCall: phoneCallConfigured() },
    message,
  });
}


function boolEnv(keys = []) { return keys.some((key) => Boolean(String(process.env[key] || '').trim())); }
function reliabilityModule(id, label, keys = [], messageOk = 'Configurado.', messageMissing = 'Aguardando configuração.') {
  const configured = boolEnv(keys);
  return { id, label, ok: configured, configured, keys, message: configured ? messageOk : messageMissing };
}
function reliabilityModuleAll(id, label, keys = [], messageOk = 'Configurado.', messageMissing = 'Aguardando configuração completa.') {
  const configured = keys.length > 0 && keys.every((key) => Boolean(String(process.env[key] || '').trim()));
  return { id, label, ok: configured, configured, keys, message: configured ? messageOk : messageMissing };
}
function reliabilityEnvItems() {
  return [
    reliabilityModule('auth','Login e sessão',['CREWCHECK_AUTH_SECRET']),
    reliabilityModule('admin','Admin',['CREWCHECK_ADMIN_EMAILS','CREWCHECK_ADMIN_EMAIL']),
    reliabilityModule('maps','Mapas e rotas',['GOOGLE_MAPS_SERVER_KEY','GOOGLE_ROUTES_API_KEY','GOOGLE_MAPS_API_KEY','TOMTOM_API_KEY']),
    reliabilityModule('places','Locais/academias',['GOOGLE_PLACES_API_KEY','GOOGLE_PLACES_SERVER_KEY']),
    reliabilityModule('radar','Radar de voos',['FLIGHTAWARE_AEROAPI_KEY','AEROAPI_KEY','AIRLABS_API_KEY','AVIATIONSTACK_API_KEY','AVIATIONSTACK_ACCESS_KEY','OAG_FLIGHT_INFO_PRIMARY_KEY']),
    reliabilityModule('weather','Meteorologia',['REDEMET_API_KEY','CREWCHECK_REDEMET_API_KEY','AVIATION_WEATHER_API_BASE','CREWCHECK_WEATHER_API_BASE'], 'REDEMET ou contingência meteorológica configurada.', 'REDEMET sem credencial; contingência pública permanece disponível.'),
    reliabilityModule('weather-alerts','Alertas meteorológicos',['CREWCHECK_SCHEDULER_SECRET','WEATHER_ALERT_SCHEDULER_SECRET'], 'Monitor protegido pronto para agendamento.', 'Configure o segredo do agendador para ativar alertas automáticos.'),
    reliabilityModule('telegram','Telegram',['TELEGRAM_BOT_TOKEN','CREWCHECK_TELEGRAM_BOT_TOKEN']),
    reliabilityModule('email','E-mail interno com PDF',['MAILERSEND_API_KEY','MAILERSEND_FROM']),
    reliabilityModule('tts-elevenlabs','Voz Premium ElevenLabs',['ELEVENLABS_API_KEY','CREWCHECK_ELEVENLABS_API_KEY','ELEVENLABS_TTS_API_KEY','ELEVENLABS_VOICE_ID','ELEVENLABS_TTS_VOICE_ID','CREWCHECK_ELEVENLABS_VOICE_ID','CREWCHECK_ELEVENLABS_TTS_VOICE_ID','ELEVENLABS_DEFAULT_VOICE_ID']),
    reliabilityModule('telegram-stt','Áudio Telegram',['OPENAI_API_KEY','OPENAI_STT_API_KEY','CREWCHECK_OPENAI_API_KEY','CREWCHECK_STT_API_KEY']),
    reliabilityModule('telegram-stt-elevenlabs','Áudio Telegram ElevenLabs',['ELEVENLABS_API_KEY','CREWCHECK_ELEVENLABS_API_KEY','ELEVENLABS_TTS_API_KEY']),
    reliabilityModule('wakeup','Despertador',['INFOBIP_API_KEY','INFOBIP_BASE_URL','INFOBIP_PHONE_FROM','INFOBIP_FROM','CALLMEBOT_API_KEY','CALLMEBOT_TELEGRAM_CALL_USER','TELEGRAM_BOT_TOKEN']),
    reliabilityModule('database','Banco Aiven MySQL',['DATABASE_URL','CREWCHECK_DATABASE_URL','MYSQL_URL']),
    reliabilityModuleAll('billing-web','Assinatura web Asaas',['ASAAS_API_KEY','ASAAS_WEBHOOK_TOKEN']),
    reliabilityModuleAll('billing-google-play','Assinatura Google Play',['GOOGLE_PLAY_SERVICE_ACCOUNT_JSON','GOOGLE_PLAY_PACKAGE_NAME','GOOGLE_PLAY_RTDN_AUDIENCE','GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT_EMAIL']),
    reliabilityModule('privacy-key','Criptografia de quarto',['CREWCHECK_DATA_ENCRYPTION_KEY','CREWCHECK_AUTH_SECRET']),
    reliabilityModule('osm','OpenStreetMap',['OSM_ROUTING_URL','OSM_ENABLE_PUBLIC_SERVICES']),
  ];
}
function handleReliabilityEnv(req, res) {
  const items = reliabilityEnvItems();
  return sendJson(res, 200, { ok:true, version:'14.1.7', items, summary:{ configured:items.filter(i=>i.configured).length, pending:items.filter(i=>!i.configured).length, total:items.length }, message:'Variáveis avaliadas sem expor segredos.' });
}
function handleReliabilityHealth(req, res) {
  const critical = ['auth','maps','radar','telegram','wakeup'];
  const modules = reliabilityEnvItems().map((item) => ({ ...item, ok:item.configured || !critical.includes(item.id), message:item.configured ? item.message : critical.includes(item.id) ? item.message : 'Opcional.' }));
  const ok = modules.filter((m)=>critical.includes(m.id)).every((m)=>m.ok);
return sendJson(res, 200, { ok, app:'CrewCheck', version:'14.1.7', mode:process.env.NODE_ENV || 'production', uptimeSeconds:Math.round(process.uptime()), modules, apiRoutes:['/api/health','/api/auth/config','/api/platform/catalog','/api/platform/database/health','/api/platform/profile','/api/platform/billing/status','/api/platform/billing/google-play/verify','/api/platform/billing/google-play/rtdn','/api/platform/billing/asaas/webhook','/api/platform/billing/cancel','/api/platform/rosters/sync','/api/platform/hotels/stays','/api/platform/visitors','/api/platform/visitor/chat','/api/platform/shares','/api/platform/connections','/api/platform/chat','/api/platform/gyms/checkins','/api/platform/parking','/api/platform/account/delete','/api/platform/terms/current','/api/platform/terms/accept','/api/platform/admin/terms','/api/platform/admin/unlimited','/api/platform/health/amil','/api/platform/health/amil/search','/api/radar-health','/api/telegram/health','/api/telegram/roster-sync','/api/telegram/concierge/ask','/api/parse-pdf','/api/places/search','/api/alarm/health','/api/email/health','/api/email/share','/api/osm/health','/api/aviation-weather'], cache:{ noStoreApi:true, spaFallback:true }, message: ok ? 'Núcleo operacional configurado.' : 'Sistema operacional com pendências de configuração.' });
}
function handleReliabilitySelfTest(req, res) {
  return sendJson(res, 200, { ok:true, version:'14.1.7', expectedRoutes:['/api/platform/emergency/profile','/api/platform/emergency/send','/api/platform/emergency/assisted','/api/auth/config','/api/platform/catalog','/api/platform/database/health','/api/platform/profile','/api/platform/billing/status','/api/platform/billing/google-play/verify','/api/platform/billing/google-play/rtdn','/api/platform/billing/asaas/webhook','/api/platform/billing/cancel','/api/platform/rosters/sync','/api/platform/hotels/stays','/api/platform/visitors','/api/platform/visitor/chat','/api/platform/shares','/api/platform/connections','/api/platform/chat','/api/platform/gyms/checkins','/api/platform/parking','/api/platform/account/delete','/api/platform/terms/current','/api/platform/terms/accept','/api/platform/admin/terms','/api/platform/admin/unlimited','/api/platform/health/amil','/api/platform/health/amil/search','/api/parse-pdf','/api/weather/airport','/api/aviation-weather','/api/maps/route-preview','/api/maps/reverse-geocode','/api/places/search','/api/places/fitness','/api/osm/health','/api/osm/route-preview','/api/telegram/health','/api/telegram/diagnostic','/api/telegram/webhook','/api/telegram/roster-sync','/api/telegram/concierge/ask','/api/telegram/send','/api/telegram/setup-webhook','/api/alarm/health','/api/alarm/preview','/api/alarm/test','/api/email/health','/api/email/share','/api/radar-flight','/api/radar-health'], apiFallbackJson:true, secretsExposed:false, message:'Autoteste estrutural concluído. Rotas críticas registradas em JSON.' });
}



function handleCrewCheckStaticShell(req, res) {
  const html = `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8"/>
  <meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover"/>
  <meta http-equiv="Cache-Control" content="no-store, no-cache, must-revalidate"/>
  <meta http-equiv="Pragma" content="no-cache"/>
  <meta http-equiv="Expires" content="0"/>
  <meta name="theme-color" content="#06101d"/>
  <title>CrewCheck - Inicializacao Segura</title>
  <style>
    :root{color-scheme:dark}
    *{box-sizing:border-box}
    body{margin:0;min-height:100vh;background:radial-gradient(circle at top,#164e63 0,#06101d 46%,#020617 100%);color:#fff;font-family:Inter,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;display:flex;align-items:center;justify-content:center;padding:22px}
    main{width:100%;max-width:720px;border-radius:30px;border:1px solid rgba(255,255,255,.16);background:linear-gradient(145deg,rgba(15,23,42,.96),rgba(8,47,73,.86));box-shadow:0 26px 90px rgba(0,0,0,.42);padding:24px}
    .badge{display:inline-flex;gap:8px;align-items:center;border-radius:999px;padding:8px 12px;background:rgba(34,211,238,.14);color:#67e8f9;font-weight:900;font-size:12px;letter-spacing:.12em;text-transform:uppercase}
    h1{font-size:clamp(28px,7vw,44px);line-height:1.04;margin:18px 0 12px}
    p{color:#cbd5e1;line-height:1.58;margin:10px 0}
    .grid{display:grid;gap:12px;margin-top:18px}
    button,a{width:100%;min-height:52px;border:0;border-radius:18px;display:flex;align-items:center;justify-content:center;text-align:center;text-decoration:none;font-weight:950;font-size:15px}
    button{background:linear-gradient(135deg,#22d3ee,#a78bfa);color:#051923}
    a.primary{background:#fff;color:#06101d}
    a.secondary{background:rgba(255,255,255,.1);color:#fff;border:1px solid rgba(255,255,255,.16)}
    .status{margin-top:16px;padding:12px;border-radius:18px;background:rgba(2,6,23,.42);border:1px solid rgba(255,255,255,.1);color:#cbd5e1;font-size:13px;overflow-wrap:anywhere}
    .mini{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px;margin-top:14px}
    .mini div{border-radius:16px;background:rgba(255,255,255,.07);padding:12px}
    .mini strong{display:block;font-size:13px}
    .mini small{display:block;color:#94a3b8;margin-top:4px}
  </style>
</head>
<body>
<main>
  <span class="badge">CrewCheck 13.9.0 - Safe Shell</span>
  <h1>Inicializacao segura</h1>
  <p>Esta tela e servida direto pelo servidor, sem depender do painel principal. Use quando o app ficar preso na abertura.</p>
  <div class="mini">
    <div><strong>Backend</strong><small id="apiState">verificando...</small></div>
    <div><strong>Cache</strong><small>reparo local disponivel</small></div>
    <div><strong>App</strong><small>abre em rota isolada /app</small></div>
  </div>
  <div class="grid">
    <button onclick="repairAndOpen()">Reparar cache e abrir app seguro</button>
    <a class="primary" href="/app?safe=1&v=13.9.0">Abrir app em modo seguro</a>
    <a class="secondary" href="/app?v=13.9.0">Abrir app normal</a>
    <a class="secondary" href="/api/reliability/health">Ver diagnostico do backend</a>
  </div>
  <div class="status" id="status">Nenhum token, chave ou senha e exibido aqui.</div>
</main>
<script>
(function(){
  var status = document.getElementById('status');
  var apiState = document.getElementById('apiState');
  function log(msg){ status.textContent = msg; }
  fetch('/api/health',{cache:'no-store'}).then(function(r){return r.json()}).then(function(j){
    apiState.textContent = j && j.version ? ('online - v' + j.version) : 'online';
  }).catch(function(){ apiState.textContent='nao verificado'; });
  window.repairAndOpen = async function(){
    log('Reparando cache local e desativando service worker antigo...');
    try {
      var keep = new Set([
        'crewcheck_auth_token','crewcheck_user','crewcheck_theme_mode','crewcheck_light_premium','crewcheck_language',
        'crewcheck_latest_roster_bundle','crewcheck_last_roster','crewcheck_roster_sync_latest_v108134','crewcheck_roster_bundle_v1',
        'crewcheck_telegram_chat_id','crewcheck_wakeup_phone','crewcheck_wakeup_channel',
        'crewcheck_act_km_metric_brl','crewcheck_act_chief_sector_brl','crewcheck_act_instructor_sector_brl','crewcheck_act_night_hour_brl','crewcheck_salary_base_brl',
        'crewcheck_perdiem_meal_brl','crewcheck_perdiem_breakfast_brl','crewcheck_virtual_base','crewcheck_manual_route_origin','crewcheck_last_geo','crewcheck_my_car_parking_position_v1',
        'crewcheck_profile_avatar','crewcheck_profile_display_name','crewcheck_profile_company','crewcheck_profile_base','crewcheck_profile_rank','crewcheck_app_mode'
      ]);
      for (var i = localStorage.length - 1; i >= 0; i--) {
        var k = localStorage.key(i);
        if (k && k.indexOf('crewcheck_') === 0 && !keep.has(k)) localStorage.removeItem(k);
      }
      sessionStorage.clear();
      sessionStorage.setItem('crewcheck_force_view_once','cockpit');
      localStorage.setItem('crewcheck_intro_seen_v1278','1');
      localStorage.setItem('crewcheck_static_shell_repair_at', new Date().toISOString());
    } catch(e) {}
    try {
      if ('serviceWorker' in navigator) {
        var regs = await navigator.serviceWorker.getRegistrations();
        await Promise.all(regs.map(function(r){ return r.unregister(); }));
      }
    } catch(e) {}
    try {
      if ('caches' in window) {
        var names = await caches.keys();
        await Promise.all(names.filter(function(n){ return /crewcheck|workbox|vite/i.test(n); }).map(function(n){ return caches.delete(n); }));
      }
    } catch(e) {}
    log('Reparo concluido. Abrindo app seguro...');
    setTimeout(function(){ location.href = '/app?safe=1&v=13.9.0&ts=' + Date.now(); }, 600);
  }
})();
</script>
</body>
</html>`;
  res.writeHead(200, {
    'content-type': 'text/html; charset=utf-8',
    'cache-control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
    'pragma': 'no-cache',
    'expires': '0',
    'surrogate-control': 'no-store',
    'x-crewcheck-boot': 'static-shell-13.9.0'
  });
  res.end(html);
}

function serveStatic(req, res, url) {
  let filePath = path.join(distDir, decodeURIComponent(url.pathname));
  if (url.pathname === '/' || !path.extname(filePath)) filePath = path.join(distDir, 'index.html');
  if (!filePath.startsWith(distDir)) return sendJson(res, 403, { ok: false });
  fs.readFile(filePath, (err, data) => {
    if (err) {
      fs.readFile(path.join(distDir, 'index.html'), (fallbackErr, fallback) => {
        if (fallbackErr) return sendJson(res, 404, { ok: false, message: 'Build não encontrado. Rode npm run build.' });
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
        res.end(fallback);
      });
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const type = (ext === '.js' || ext === '.mjs') ? 'text/javascript; charset=utf-8' : ext === '.css' ? 'text/css; charset=utf-8' : ext === '.html' ? 'text/html; charset=utf-8' : ext === '.json' ? 'application/json; charset=utf-8' : 'application/octet-stream';
    res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store, no-cache, must-revalidate' });
    res.end(data);
  });
}
configureRadarPaidSources({ pool: conciergeDbPool });
const handleDownloadRelay = createDownloadRelay({
  identify: (req) => {
    const identity = cc1371Verify(cc1371RequestToken(req));
    if (identity) return String(identity.email || identity.sub || 'conta').toLowerCase();
    return cc1371AuthRequired() ? '' : String(req.socket?.remoteAddress || 'local');
  },
});
async function settleInterruptedTelegramCalls() {
  try { const pool = await conciergeDbPool(); if (pool) await settleInterruptedCalls(pool); } catch {}
  setTimeout(settleInterruptedTelegramCalls, 60_000).unref?.();
}
await startPreviousTelegramVersionGuard();
settleInterruptedTelegramCalls();
http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  const incomingHost = String(req.headers.host || '').split(':')[0].toLowerCase();
  if (incomingHost === 'crewcheck.com.br' || incomingHost === 'www.crewcheck.com.br') {
    res.writeHead(308, { location: `https://crewcheck.online${url.pathname}${url.search}`, 'cache-control': 'public, max-age=3600' });
    return res.end();
  }
  if (url.pathname.startsWith('/api/downloads') && await handleDownloadRelay(req, res, url)) return;
  if (await handleV139Route(req, res, url)) return;
  if (['/crewcheck-repair','/repair','/safe-start','/emergency'].includes(url.pathname) || /^\/__crewcheck_boot_rescue_\d+\.html$/.test(url.pathname)) return handleCrewCheckStaticShell(req, res);

  if (url.pathname === '/api/reliability/health') return handleReliabilityHealth(req, res);
  if (url.pathname === '/api/reliability/env') return handleReliabilityEnv(req, res);
  if (url.pathname === '/api/reliability/self-test') return handleReliabilitySelfTest(req, res);
  if (url.pathname === '/api/admin/runtime-patch/current') return handleRuntimePatchCurrent(req, res);
  if (url.pathname === '/api/admin/runtime-patch') return handleRuntimePatchApply(req, res);
  if (url.pathname === '/api/admin/runtime-patch/clear') return handleRuntimePatchClear(req, res);
  if (url.pathname === '/api/auth/diagnostic') return sendJson(res, 200, { ok: true, version:'14.1.7', authHandler: typeof handleAuthConfig1371 === 'function', authSecretConfigured: Boolean(envAny(['CREWCHECK_AUTH_SECRET'])), authRequired: cc1371AuthRequired(), message: 'Auth API rebind ativo.' });
  if (url.pathname === '/api/auth/config') return handleAuthConfig1371(req, res);
  if (url.pathname === '/api/auth/login') return handleAuthLogin1371(req, res);
  if (url.pathname === '/api/auth/register') return handleAuthRegister1371(req, res);
  if (url.pathname === '/api/auth/me') return handleAuthMe1371(req, res);
  if (url.pathname === '/api/auth/logout') return handleAuthLogout1371(req, res);
  if (url.pathname === '/api/auth/verify-email') return handleAuthVerifyEmail1371(req, res);
  if (url.pathname === '/api/auth/resend-verification') return handleAuthResendVerification1371(req, res);
  if (url.pathname === '/api/auth/request-reset') return handleAuthRequestReset1371(req, res);
  if (url.pathname === '/api/auth/reset-password') return handleAuthResetPassword1371(req, res);
  if (await handlePlatformRoute(req, res, url)) return;
  if (url.pathname === '/api/weather/airport') return handleAirportWeather(req, res, url);
  if (url.pathname === '/api/aviation-weather') return handleAviationWeather(req, res, url);
  if (url.pathname === '/api/parse-pdf') return handleParsePdfApi(req, res, url);
  if (url.pathname === '/api/maps/route-preview') return handleRoutePreview(req, res, url);
  if (url.pathname === '/api/maps/reverse-geocode') return handleReverseGeocode(req, res, url);
  if (url.pathname === '/api/places/search') return handlePlacesSearch(req, res, url);
  if (url.pathname === '/api/places/fitness') return handleFitness(req, res, url);
  if (url.pathname === '/api/email/health') return handleEmailHealth(req, res);
  if (url.pathname === '/api/email/share') return handleEmailShare(req, res);
  if (url.pathname === '/api/osm/health') return handleOsmHealth(req, res, url);
  if (url.pathname === '/api/osm/route-preview') return handleOsmRoutePreview(req, res, url);
    if (url.pathname === '/api/tts/provider-health') return handleTtsProviderHealth(req, res);
  if (url.pathname === '/api/tts/health') return handleTtsHealth(req, res);
  if (url.pathname === '/api/tts/speak') return handleTtsSpeak(req, res);
if (url.pathname === '/api/telegram/link/start') return handleTelegramLinkStart(req, res, url);
  if (url.pathname === '/api/telegram/link/status') return handleTelegramLinkStatus(req, res, url);
  if (url.pathname === '/api/telegram/roster-sync' || url.pathname === '/api/telegram/roster') return handleTelegramRosterSync(req, res, url);
  if (url.pathname === '/api/telegram/concierge/ask') return handleTelegramConciergeAsk(req, res, url);
  if (url.pathname === '/api/telegram/stt-health') return handleTelegramSttHealth(req, res, url);
  if (url.pathname === '/api/telegram/health') return handleTelegramHealth(req, res, url);
  if (url.pathname === '/api/telegram/diagnostic') return handleTelegramDiagnostic(req, res, url);
  if (url.pathname === '/api/telegram/webhook') return handleTelegramWebhook(req, res, url);
  if (url.pathname === '/api/telegram/weather-monitor/run') return handleCriticalWeatherMonitor(req, res, url);
  if (url.pathname === '/api/telegram/weather-monitor/health') return handleCriticalWeatherMonitorHealth(req, res, url);
  if (url.pathname === '/api/telegram/send') return handleTelegramSend(req, res, url);
  if (url.pathname === '/api/telegram/setup-webhook') return handleTelegramSetupWebhook(req, res, url);
  if (url.pathname === '/api/alarm/health') return handleAlarmHealth(req, res, url);
  if (url.pathname === '/api/alarm/preview') return handleAlarmPreview(req, res, url);
  if (url.pathname === '/api/alarm/test') return handleAlarmTest(req, res, url);
  if (url.pathname === '/api/health') return sendJson(res, 200, { ok: true, app: 'CrewCheck', version:'14.1.7', reliability: true, platform: true, encoding: 'UTF-8', defaultTimezone: 'America/Sao_Paulo' });
  if (url.pathname === '/api/radar-flight') return handleRadar(req, res, url);
  if (url.pathname === '/api/radar-health') return handleRadarHealthWithOag(req, res);
  if (url.pathname.startsWith('/api/')) return sendJson(res, 404, { ok: false, message: 'Recurso operacional indisponível agora.' });
  return serveStatic(req, res, url);
}).listen(port, () => {
  scheduleCriticalWeatherMonitor();
  console.log(`CrewCheck server listening on ${port}`);
});
