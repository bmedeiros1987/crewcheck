import type { CrewRoster, RosterDay } from './pdfParser';
import { buildCanonicalRosterEvents } from './canonicalRoster';
import { measureCanonicalDuty } from './canonicalDutyMeasurement';
import { markReconciledRosterWindow, rosterDayKey } from './rosterImportOrder';
import { recapDistanceMilestones, recapFlightTime } from './recapMilestones';
import type { YearRecap } from './yearRecap';

export type RecapGround = Readonly<{ minutes: number | null; measured: number; candidates: number }>;
const EMPTY_GROUND: RecapGround = { minutes: null, measured: 0, candidates: 0 };
const strictClock = (clock: string | null | undefined) => /^(?:[01]?\d|2[0-3]):[0-5]\d(?:\(\+[01]\))?$/.test(String(clock || ''));
const civilDate = (instant: number) => new Date(instant - 180 * 60_000).toISOString().slice(0, 10);

/** Only waits between legs inside a measured canonical journey, never the time
 * before the first flight, following the last flight, rest, pernoite or folga.
 * A partial set of measured journeys remains explicitly partial. */
export function recapGroundTime(roster: CrewRoster, days: readonly RosterDay[], recap: Pick<YearRecap, 'period' | 'until'>, now: string): RecapGround {
  if (!/^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(recap.period) || !/^\d{4}-\d{2}-\d{2}$/.test(recap.until) || !Number.isFinite(Date.parse(recap.until + 'T00:00:00Z')) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(now)) return EMPTY_GROUND;
  const until = Date.parse(now + ':00-03:00');
  if (!Number.isFinite(until)) return EMPTY_GROUND;
  const inPeriod = (iso: string) => iso.startsWith(recap.period + '-') && iso <= recap.until;
  // Each historical day owns its clock basis. The active PDF's header must
  // never be copied to a historical document with no clock declaration.
  const firstDate = recap.period.length === 4 ? recap.period + '-01-01' : recap.period + '-01';
  const startBoundary = new Date(Date.parse(firstDate + 'T00:00:00Z') - 86_400_000).toISOString().slice(0, 10);
  const endBoundary = new Date(Date.parse(recap.until + 'T00:00:00Z') + 86_400_000).toISOString().slice(0, 10);
  const actual = days.filter(day => { const date = rosterDayKey(day); return !day.continuityPlaceholder && !!date && date >= startBoundary && date <= endBoundary; });
  let events;
  try { events = buildCanonicalRosterEvents(markReconciledRosterWindow({ ...roster, rawText: '', days: [...actual] })); }
  catch { return EMPTY_GROUND; }
  const flights = events.filter(event => event.kind === 'flight');
  const groups = new Map<string, typeof flights>();
  for (const flight of flights) {
    const key = flight.journeyId || flight.id;
    const group = groups.get(key) || [];
    group.push(flight); groups.set(key, group);
  }
  let minutes = 0, measured = 0, candidates = 0;
  for (const group of groups.values()) {
    group.sort((a, b) => Date.parse(a.startDateTime) - Date.parse(b.startDateTime));
    const first = group[0], last = group.at(-1)!;
    const firstAt = Date.parse(first.startDateTime), lastAt = Date.parse(last.endDateTime);
    if (!Number.isFinite(firstAt) || !Number.isFinite(lastAt) || !inPeriod(civilDate(firstAt)) || lastAt > until) continue;
    candidates++;
    // Ambiguous/truncated period or unknown clock/source is not zero. A
    // conservative filter avoids counting a rest split as a connection.
    if (!inPeriod(civilDate(lastAt)) || group.some(event =>
      event.publishedDay.type !== 'VOO' || /CANCEL/i.test(event.publishedDay.pairingCode || '') ||
      !['brasilia', 'airport-local'].includes(event.publishedDay.clockBasis || '') || !!event.clockUnproven?.length ||
      !strictClock(event.leg?.departureTime) || !strictClock(event.leg?.arrivalTime))) continue;
    const source = first.publishedDay.clockDocument;
    if (group.some(event => event.publishedDay !== first.publishedDay &&
      (!source || event.publishedDay.clockDocument !== source || event.publishedDay.clockBasis !== first.publishedDay.clockBasis))) continue;
    const duration = measureCanonicalDuty(flights, first.id);
    if (!duration || duration.state !== 'available' || duration.groundMinutes === null ||
      !Number.isFinite(duration.groundMinutes) || duration.groundMinutes < 0) continue;
    const gaps = group.slice(1).map((event, index) => (Date.parse(event.startDateTime) - Date.parse(group[index].endDateTime)) / 60_000);
    if (gaps.some(gap => !Number.isFinite(gap) || gap < 0 || gap >= 8 * 60) ||
      gaps.reduce((sum, gap) => sum + gap, 0) !== duration.groundMinutes) continue;
    minutes += duration.groundMinutes; measured++;
  }
  return { minutes: measured ? Math.floor(minutes) : null, measured, candidates };
}

const integer = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1 });
const equivalent = (value: number) => value > 0 && value < .1 ? '< 0,1' : decimal.format(Math.floor(value * 10) / 10);
const number = (value: number) => Number.isFinite(value) && value >= 0 ? integer.format(value) : 'Indisponível';
export const groundLabel = (minutes: number) => `${integer.format(Math.floor(minutes / 60))}h${String(minutes % 60).padStart(2, '0')}`;
export type RecapFact = Readonly<{ label: string; value: string; note: string }>;
/** This explicit schema is the only input to the social renderer. Never feed rankings, names,
 * actual dates, locations, health, absences, remuneration, colleagues, or route identifiers. */
export type RecapShareModel = Readonly<{ period: string; subtitle: string; stats: readonly RecapFact[]; facts: readonly RecapFact[]; coverage: string; footnote: string }>;

export function buildRecapShareModel(recap: YearRecap, ground: RecapGround = EMPTY_GROUND): RecapShareModel {
  const period = /^\d{4}(?:-(?:0[1-9]|1[0-2]))?$/.test(recap.period) ? recap.period.replace(/^(\d{4})-(\d{2})$/, '$2/$1') : '';
  if (!period || !Number.isSafeInteger(recap.totals.flights) || recap.totals.flights <= 0) throw new Error('Retrospectiva sem período ou voos disponíveis.');
  const { totals, coverage } = recap;
  const covered = Math.max(0, Math.min(coverage?.monthsWithRecords || 0, 12)), expected = period.includes('/') ? 1 : Math.max(0, Math.min(coverage?.monthsExpected || 0, 12));
  const distanceSectors = Math.max(0, Math.min(coverage?.distanceSectors || 0, totals.flights));
  const dist = distanceSectors ? recapDistanceMilestones(totals.km) : null;
  const flightTime = recapFlightTime(totals.hours);
  const elapsed = flightTime ? [flightTime.days ? `${flightTime.days}d` : '', `${flightTime.hours}h`, `${flightTime.minutes}min`].filter(Boolean).join(' ') : 'Indisponível';
  const facts: RecapFact[] = dist ? [
    { label: 'Voltas na Terra', value: equivalent(dist.earthTurns), note: 'Equador: 40.075 km' },
    { label: 'Distância média Terra–Lua', value: dist.moonTrips < 1 ? `${equivalent(dist.moonTrips * 100)}%` : `${equivalent(dist.moonTrips)}×`, note: 'Referência: 384.400 km' },
  ] : [{ label: 'Distância em linha reta', value: 'Indisponível', note: 'Sem distância comprovável' }];
  if (dist?.next && dist.remainingKm !== null) facts.push({ label: 'Próximo marco', value: dist.next.label, note: `Faltam ${number(dist.remainingKm)} km` });
  else if (dist?.last) facts.push({ label: 'Marco alcançado', value: dist.last.label, note: 'Equivalência ilustrativa' });
  if (ground.minutes !== null && Number.isFinite(ground.minutes) && ground.minutes >= 0 && ground.measured > 0) {
    const m = Math.floor(ground.minutes);
    facts.push({ label: 'Solo entre etapas', value: groundLabel(m), note: `${ground.measured}/${ground.candidates} jornadas mensuradas` });
    facts.push({ label: 'Sessões de cinema', value: equivalent(m / 120), note: 'Hipótese: filmes de 2 horas' });
    facts.push({ label: 'Livros equivalentes', value: equivalent(m / 600), note: '300 pág. a 30 pág./h (hipótese)' });
  } else facts.push({ label: 'Solo entre etapas', value: 'Indisponível', note: 'Sem evidência canônica suficiente' });
  const partial = !recap.complete || covered !== expected || distanceSectors !== totals.flights || ground.measured !== ground.candidates || ground.minutes === null;
  return {
    period, subtitle: 'Meu ano em grandes números',
    stats: [
      { label: 'Voos na escala', value: number(totals.flights), note: 'Extras não incluídos' },
      { label: 'Tempo de voo', value: elapsed, note: 'Equivalência de tempo' },
      { label: 'Km em linha reta', value: dist ? number(totals.km) : 'Indisponível', note: `${distanceSectors}/${totals.flights} voos com distância` },
      { label: 'Cidades visitadas', value: number(totals.cities), note: 'Segundo a escala' },
    ],
    facts,
    coverage: `${covered}/${expected} ${expected === 1 ? 'mês' : 'meses'} com registros${partial ? ' · cobertura parcial' : ' · registros disponíveis'}`,
    footnote: 'Escalas disponíveis, não comprovação de voos realizados. Equivalências ilustrativas; mês com registro não comprova todos os dias.',
  };
}

/** Future offline estimate contract, not enabled in this UI: the present roster
 * only says aircraft type, not the actual cabin configuration or occupancy.
 * Consumers must supply one reviewed source-backed row per operated leg.
 * Never multiply the generic aircraft model by an assumed occupancy. */
export type PassengerEvidence = Readonly<{ sector: string; capacity: number; occupancy: number; configurationSource: string; occupancySource: string }>;
export function estimateRecapPassengers(operatedSectorIds: readonly string[], evidence: readonly PassengerEvidence[]): number | null {
  const expected = new Set(operatedSectorIds);
  if (!expected.size || expected.size !== operatedSectorIds.length || expected.has('') || evidence.length !== expected.size) return null;
  const matched = new Set<string>();
  let total = 0;
  for (const row of evidence) {
    if (!expected.has(row.sector) || matched.has(row.sector) || !Number.isSafeInteger(row.capacity) || row.capacity <= 0 ||
      !Number.isFinite(row.occupancy) || row.occupancy < 0 || row.occupancy > 1 ||
      !row.configurationSource.trim() || !row.occupancySource.trim()) return null;
    matched.add(row.sector); total += row.capacity * row.occupancy;
  }
  return Number.isSafeInteger(Math.round(total)) ? Math.round(total) : null;
}
