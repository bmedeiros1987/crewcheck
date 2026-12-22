import { normalizeCiriumFlexRow } from './cirium-flex-radar.mjs';
import { gateQueryDay, radarResultDecision, radarSourceEpoch } from '../shared/gate-query-day.mjs';

const freshForMs = 15 * 60_000;
const gate = value => typeof value === 'string' && /^[A-Z]?\d{1,3}[A-Z]?$/.test(value);
const utc = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
  ? radarSourceEpoch(value) : NaN;

// QA only. No network calls, writer, authorization inference or send adapter.
// A tagged source delta is the change Cirium recorded, never a physical
// observation or proof that CrewCheck may notify users or redistribute it.
export function inspectCiriumFlexGateDelta(payload, identity, { receivedAt, now } = {}) {
  if (!Number.isSafeInteger(receivedAt) || !Number.isSafeInteger(now) || receivedAt > now
    || now - receivedAt > freshForMs || !gateQueryDay(identity, now).allowed) return null;
  const rows = payload?.flightStatuses;
  if (!Array.isArray(rows) || rows.length > 100) return null;
  const matches = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const occurrence = normalizeCiriumFlexRow(row, payload.appendix);
    if (occurrence && radarResultDecision(occurrence, identity, now).allowed) matches.push({ row, occurrence });
  }
  if (matches.length !== 1) return null;
  const [{ row, occurrence }] = matches;
  if (occurrence.cancelled || !gate(occurrence.gate)) return null;
  const updates = row.flightStatusUpdates;
  if (!Array.isArray(updates) || updates.length > 100) return null;
  const changes = [];
  for (const update of updates) {
    const fields = update?.updatedTextFields;
    if (fields === undefined) continue;
    if (!Array.isArray(fields) || fields.length > 100) return null;
    const changesInUpdate = fields.filter(field => field?.field === 'DGT');
    if (!changesInUpdate.length) continue;
    if (changesInUpdate.length > 1) return null;
    const appliedAt = utc(update.updatedAt?.dateUtc);
    if (!Number.isFinite(appliedAt) || appliedAt > receivedAt) return null;
    changes.push({ appliedAt, before: changesInUpdate[0].originalText, after: changesInUpdate[0].newText });
  }
  changes.sort((a,b) => b.appliedAt - a.appliedAt);
  const [latest, prior] = changes;
  if (!latest || now - latest.appliedAt > freshForMs || prior?.appliedAt === latest.appliedAt
    || !gate(latest.before) || !gate(latest.after) || latest.before === latest.after || latest.after !== occurrence.gate) return null;
  if (prior && prior.after !== latest.before) return null;
  return Object.freeze({ provider: 'cirium-flex', kind: 'departure-gate-change-recorded',
    flight: occurrence.flight, origin: occurrence.origin, destination: occurrence.destination,
    scheduledDepartureUtc: new Date(radarSourceEpoch(occurrence.scheduledDepartureUtc)).toISOString(),
    oldGate: latest.before, newGate: latest.after, providerAppliedAt: new Date(latest.appliedAt).toISOString(),
    sourceReceivedAt: new Date(receivedAt).toISOString() });
}
