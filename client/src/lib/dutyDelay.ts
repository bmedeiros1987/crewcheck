import { airportTimeZone } from '../../../shared/airport-timezones.mjs';
import { radarSourceEpoch } from '../../../shared/gate-query-day.mjs';
import { DUTY_DELAY_SOURCES } from './dutyDelaySources';

/** Delay of a journey deduced from the flight status the app already receives.
 * It moves the forecast only; the regulation limit never depends on it. */
export type FlightStatusSnapshot = {
  statusCode?: string; status?: string; cancelled?: boolean; operationalDeparture?: string; actualDepartureUtc?: string; updatedAt?: number;
  /** Set by the server (radarDepartureEvidence), field by field. */
  departureEvidence?: Partial<Record<'status' | 'departure' | 'actualDeparture', FieldEvidence>> | null;
};
/** What the server must declare for each field the margin uses. */
type FieldEvidence = { provider?: unknown; value?: unknown; receivedAt?: unknown; scheduledDepartureUtc?: unknown };
export type DutyDelay = { leg: number; minutes: number; kind: 'departed' | 'waiting' | 'estimated'; at: number; /** The source named an effective departure time. */ proven?: true; /** Who declared every field used; absent in readings saved before it was kept. */ source?: string };
type Leg = { startDateTime: string; origin?: string };

export const DUTY_DELAY_EVENT = 'crewcheck:duty-delay';
const MAX_AGE_MS = 30 * 60_000; // same limit the radar uses to accept a source reading
const MAX_DELAY = 1440;
const instant = (value: unknown) => radarSourceEpoch(value);
const admitted = (source: unknown): source is string => typeof source === 'string' && Boolean(DUTY_DELAY_SOURCES.get(source)?.authorization);

/** A consumed field counts only with its own evidence: an admitted source, the same value,
 * the same published departure and a recent receipt. The source of the whole answer never
 * stands in for the source of a field. */
function fieldEvidence(snapshot: FlightStatusSnapshot, field: 'status' | 'departure' | 'actualDeparture', values: unknown[], scheduled: number, now: number): { source: string; at: number } | null {
  const evidence = snapshot.departureEvidence?.[field], at = instant(evidence?.receivedAt);
  if (!evidence || !admitted(evidence.provider) || !evidence.value || !values.includes(evidence.value)) return null;
  if (instant(evidence.scheduledDepartureUtc) !== scheduled || !Number.isFinite(at) || at > now || now - at > MAX_AGE_MS) return null;
  return { source: evidence.provider, at };
}
/** A saved delay with no admitted source, such as one saved before the source was kept.
 * It is shown apart and never enters the forecast. */
export function delayUnverified(delay: DutyDelay | null | undefined): boolean {
  return Boolean(delay && !admitted(delay.source));
}
/** An old reading from an admitted source stays in the forecast, because dropping it would
 * add margin without evidence, but it is shown as expired and raises no new notice. An
 * effective departure is a fact and does not expire. */
export function delayExpired(delay: DutyDelay | null | undefined, now = Date.now()): boolean {
  return Boolean(delay && !delay.proven && now - delay.at > MAX_AGE_MS);
}

/** Sources declare a code (Cirium Sky) or a label (Cirium Flex, FlightAware). Anything else is unknown. */
function flightState(snapshot: FlightStatusSnapshot): 'ground' | 'gone' | null {
  if (snapshot.cancelled) return null;
  if (snapshot.statusCode) return snapshot.statusCode === 'S' ? 'ground' : snapshot.statusCode === 'A' || snapshot.statusCode === 'L' ? 'gone' : null;
  const label = String(snapshot.status || '').trim();
  if (/^(?:Programado|Embarcando|Scheduled)(?:$|\s*\/)/i.test(label)) return 'ground';
  return /^(?:Em voo|Em rota|Pousou|Pousado|Finalizado|En[ -]Route|Arrived|Landed)(?:$|\s*\/)/i.test(label) ? 'gone' : null;
}
/** An absolute instant, or the origin's wall clock measured against the published departure. */
function departureInstant(value: unknown, leg: Leg, scheduled: number): number {
  const match = typeof value === 'string' && value.replace(' ', 'T').match(/^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(Z|[+-]\d{2}:\d{2})?$/);
  if (!match) return NaN;
  if (match[2]) return Date.parse(match[0]);
  const timeZone = airportTimeZone(String(leg.origin || ''));
  if (!timeZone) return NaN;
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(scheduled);
  const part = (type: string) => parts.find(item => item.type === type)?.value;
  return scheduled + Date.parse(`${match[1]}Z`) - Date.parse(`${part('year')}-${part('month')}-${part('day')}T${part('hour')}:${part('minute')}Z`);
}

/** Only a declared, recent status counts. Silence after the departure time is not a delay. */
export function legDelay(leg: Leg, index: number, snapshot: FlightStatusSnapshot | null | undefined, now: number): DutyDelay | null {
  if (!snapshot) return null;
  const reading = Number(snapshot.updatedAt), scheduled = Date.parse(leg.startDateTime), state = flightState(snapshot);
  if (!state || !Number.isFinite(scheduled) || !Number.isFinite(reading) || reading > now || now - reading > MAX_AGE_MS) return null;
  // The proof must be of the value flightState read: the code when there is one, never the label beside it.
  const status = fieldEvidence(snapshot, 'status', [snapshot.statusCode || snapshot.status], scheduled, now);
  if (!status) return null;
  // Every time used comes from the source that declared the status, and is as old as the oldest receipt.
  const from = (field: 'departure' | 'actualDeparture', value: unknown) => { const evidence = fieldEvidence(snapshot, field, [value], scheduled, now); return evidence?.source === status.source ? evidence.at : NaN; };
  const { source } = status, late = (value: number) => Math.min(MAX_DELAY, Math.max(0, Math.floor((value - scheduled) / 60_000)));
  const statusAt = Math.min(status.at, reading), actualAt = Math.min(statusAt, from('actualDeparture', snapshot.actualDepartureUtc)), departureAt = Math.min(statusAt, from('departure', snapshot.operationalDeparture));
  if (state === 'gone' && Number.isFinite(actualAt) && /(?:Z|[+-]\d{2}:\d{2})$/.test(String(snapshot.actualDepartureUtc || ''))) {
    const actual = Date.parse(snapshot.actualDepartureUtc!);
    if (actual <= actualAt && Math.abs(actual - scheduled) <= MAX_DELAY * 60_000) return { leg: index, minutes: late(actual), kind: 'departed', at: actualAt, proven: true, source };
  }
  const departure = Number.isFinite(departureAt) ? departureInstant(snapshot.operationalDeparture, leg, scheduled) : NaN;
  if (state === 'gone') return Number.isFinite(departure) && departure <= departureAt ? { leg: index, minutes: late(departure), kind: 'departed', at: departureAt, source } : null;
  const estimated = Number.isFinite(departure) ? late(departure) : 0;
  // Overdue is measured at the reading, the last moment the source said "not departed".
  const overdue = late(statusAt);
  return overdue > estimated ? { leg: index, minutes: overdue, kind: 'waiting', at: statusAt, source } : { leg: index, minutes: estimated, kind: 'estimated', at: Number.isFinite(departure) ? departureAt : statusAt, source };
}
/** Only an effective departure time may lower a known delay, on the same flight or
 * on the next one. Conflicting readings without it can raise the delay, never give
 * margin back: a source may echo the schedule for a flight already gone. */
export function journeyDelay(legs: readonly Leg[], read: (index: number) => FlightStatusSnapshot | null | undefined, now: number, previous?: DutyDelay | null): DutyDelay | null {
  let current = previous && !delayUnverified(previous) ? previous : null;
  legs.forEach((leg, index) => {
    if (current && index < current.leg) return;
    const next = legDelay(leg, index, read(index), now);
    if (!next) return;
    if (current?.leg === index && (next.at < current.at || current.proven && !next.proven)) return;
    if (!current || next.proven || next.minutes >= current.minutes) current = next;
  });
  return current;
}

const storageKey = (accountId?: string | null) => accountId ? `crewcheck_duty_delays_v1:${accountId}` : '';
export function readDutyDelays(storage: Pick<Storage, 'getItem'>, accountId?: string | null): Record<string, DutyDelay> {
  const key = storageKey(accountId);
  if (!key) return {};
  try {
    const saved = JSON.parse(storage.getItem(key) || '{}');
    return Object.fromEntries(Object.entries((saved || {}) as Record<string, any>).filter(([, item]) => Number.isInteger(item?.leg) && Number.isInteger(item?.minutes)
      && item.minutes >= 0 && item.minutes <= MAX_DELAY && Number.isFinite(item?.at) && [undefined, true].includes(item?.proven) && ['undefined', 'string'].includes(typeof item?.source) && ['departed', 'waiting', 'estimated'].includes(item?.kind))) as Record<string, DutyDelay>;
  } catch { return {}; }
}
export function saveDutyDelay(storage: Pick<Storage, 'getItem' | 'setItem'>, accountId: string | null | undefined, journey: string, delay: DutyDelay): boolean {
  const key = storageKey(accountId);
  if (!key || !journey) return false;
  const { [journey]: _previous, ...others } = readDutyDelays(storage, accountId);
  try { storage.setItem(key, JSON.stringify(Object.fromEntries([...Object.entries(others), [journey, delay]].slice(-20)))); return true; } catch { return false; }
}
