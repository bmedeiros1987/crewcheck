/** Recap of a year or a month: everything a published roster can rank, counted once. Pure; no storage, no network. */
import { rosterReason, type AbsenceReason } from './absenceImpact';
import { airportCity } from './airports';
import type { ArchivedMonth } from './archivedMonths';
import type { FlightLeg, RosterDay } from './pdfParser';
import { resolveRosterDays, rosterDayKey, type RosterPublication } from './rosterImportOrder';
import { buildOperationalRecap, operationalRecapDates, type OperationalRecap } from './recapOperationalActivities';

export type RankItem = { label: string; detail?: string; count: number };
export type Ranking = { id: string; title: string; unit: [string, string]; items: RankItem[] };
export type RecapPoint = { code: string; lat: number; lon: number };
/** What the crew member saved about a stay. `date` is its civil day. */
export type SavedStay = { date: string; airport: string; hotel: string; room: string };
export type GymVisit = { date: string; gym: string };
export type Absence = { reason: AbsenceReason; label: string; times: number; days: number };
export type YearRecap = {
  /** '2031' or '2031-12'. */
  period: string;
  title: string;
  /** Last civil day counted: the end of the period, or today while it is running. */
  until: string;
  complete: boolean;
  /** Months (1-12) with no published day up to `until`; always empty for a month. */
  missingMonths: number[];
  /** Coverage only: months with records do not prove every day of the period. */
  coverage: { monthsWithRecords: number; monthsExpected: number; distanceSectors: number };
  totals: { flights: number; hours: number; km: number; cities: number; stays: number; daysOff: number; extras: number };
  rankings: Ranking[];
  records: Array<{ title: string; value: string; detail: string }>;
  /** Health and attendance: shown on the screen only. */
  absences: Absence[];
  /** Private only; explicitly requested from an account-admitted snapshot. */
  operations?: OperationalRecap;
  /** Every airport and pair the crew member travelled, for the existing map. */
  airports: Array<{ code: string; count: number }>;
  segments: Array<{ from: string; to: string }>;
};

const MONTHS = ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'];
const WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
const DAY_KINDS: Record<string, string> = {
  VOO: 'Voo', DO: 'Folga', DOF: 'Folga', DR: 'Folga', OFF: 'Folga', HSB: 'Sobreaviso', HSBE: 'Sobreaviso', ASB: 'Reserva', RES: 'Reserva', CRM: 'Treinamento',
};
const DAY_MINUTES = 1440;
/** Shorter gaps between two duties away from base are not a stay; a wait inside one duty never is. */
const MIN_STAY_MINUTES = 8 * 60;
/** Longer gaps mean a missing roster in between, so where the person slept is unknown. */
const MAX_STAY_MINUTES = 6 * DAY_MINUTES;

const code = (value?: string | null) => String(value || '').trim().toUpperCase();
const minutes = (clock?: string | null) => {
  const match = /^(\d{1,2}):(\d{2})/.exec(String(clock || '').trim());
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
const epochDay = (iso: string) => Date.parse(`${iso}T00:00:00Z`) / 86_400_000;
const brDate = (iso: string) => iso.split('-').reverse().join('/');
export const hoursLabel = (value: number) => {
  const total = Math.round(value * 60);
  return `${Math.floor(total / 60).toLocaleString('pt-BR')}h${String(total % 60).padStart(2, '0')}`;
};

type Sector = { iso: string; day: RosterDay; leg: FlightLeg; from: string; to: string; base: string; start: number; end: number; hours: number; extra: boolean };

/**
 * The account's own history owns its dates; the archive only fills the dates it does not have.
 * Around a month change the month the date belongs to wins, so no flight counts twice.
 */
export function recapDays(account: readonly RosterDay[], archive: readonly ArchivedMonth[]): RosterDay[] {
  const own = new Set(account.map(rosterDayKey).filter(Boolean));
  const publications: RosterPublication[] = archive.map(({ chosen }) => ({ roster: chosen.roster, importedAt: null }));
  const filled = resolveRosterDays(publications).days.filter((day) => !own.has(rosterDayKey(day)));
  return [...account.filter((day) => rosterDayKey(day)), ...filled].sort((a, b) => rosterDayKey(a)!.localeCompare(rosterDayKey(b)!));
}

const brasiliaMinute = (now: string) => epochDay(now.slice(0, 10)) * DAY_MINUTES + (minutes(now.slice(11)) || 0);

/** Months/years with a completed flight or, for an admitted private snapshot,
 * a published date (including non-flight duties), newest first. */
export function recapPeriods(days: readonly RosterDay[], now: string, includeOperations = false): { years: string[]; months: string[] } {
  const limit = brasiliaMinute(now);
  const dates = sectorsOf(days, '').filter((sector) => !sector.extra && sector.end <= limit).map((sector) => sector.iso);
  if (includeOperations) dates.push(...operationalRecapDates(days,now));
  const newest = (length: number) => [...new Set(dates.map((iso) => iso.slice(0, length)))].sort().reverse();
  return { years: newest(4), months: newest(7) };
}

/**
 * One recap at a time. December and January open the year, and January still opens the one that ended;
 * any other time opens the month, and its first week still opens the month that ended.
 */
export function recapOpening(periods: { years: string[]; months: string[] }, now: string): { monthly: boolean; year?: string; month?: string } {
  const month = now.slice(5, 7), ended = (options: string[], current: string) => options.find((value) => value < current) || options[0];
  return {
    monthly: month !== '12' && month !== '01',
    year: month === '01' ? ended(periods.years, now.slice(0, 4)) : periods.years[0],
    month: Number(now.slice(8, 10)) <= 7 ? ended(periods.months, now.slice(0, 7)) : periods.months[0],
  };
}

function sectorsOf(days: readonly RosterDay[], fallbackBase: string): Sector[] {
  const seen = new Set<string>();
  const sectors: Sector[] = [];
  for (const day of days) {
    const iso = rosterDayKey(day);
    if (!iso || /CANCEL/i.test(`${day.type} ${day.pairingCode}`)) continue;
    let previous = -Infinity;
    for (const leg of day.legs || []) {
      const from = code(leg.origin), to = code(leg.destination), departure = minutes(leg.departureTime), arrival = minutes(leg.arrivalTime);
      if (!from || !to || departure === null || arrival === null) continue;
      const key = [iso, leg.flightNumber, from, to, departure].join('|');
      if (seen.has(key)) continue;
      seen.add(key);
      let start = epochDay(iso) * DAY_MINUTES + departure;
      // A duty that crosses midnight keeps every leg on the day it began.
      if (start < previous) start += DAY_MINUTES;
      const duration = leg.duration && leg.duration > 0 ? leg.duration * 60 : (arrival - departure + DAY_MINUTES) % DAY_MINUTES;
      previous = start;
      sectors.push({ iso, day, leg, from, to, base: code(day.base) || fallbackBase, start, end: start + duration, hours: duration / 60, extra: ['PS', 'DH'].includes(code(leg.workType)) });
    }
  }
  return sectors.sort((a, b) => a.start - b.start);
}

function rank(entries: Iterable<{ label: string; detail?: string; weight?: number }>, byDetail = false): RankItem[] {
  const totals = new Map<string, RankItem>();
  for (const { label, detail, weight = 1 } of entries) {
    const key = `${label}|${byDetail ? detail || '' : ''}`;
    const item = totals.get(key) || { label, detail, count: 0 };
    item.count += weight;
    totals.set(key, item);
  }
  return [...totals.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label, 'pt-BR'));
}

function distanceKm(a: RecapPoint, b: RecapPoint): number {
  if (![a.lat, a.lon, b.lat, b.lon].every(Number.isFinite) || Math.abs(a.lat) > 90 || Math.abs(b.lat) > 90 || Math.abs(a.lon) > 180 || Math.abs(b.lon) > 180) return NaN;
  const rad = (value: number) => value * Math.PI / 180;
  const s = Math.sin(rad(b.lat - a.lat) / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(rad(b.lon - a.lon) / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(Math.max(0, Math.min(1, s))));
}

/** Consecutive days are one occurrence. The crew member's own answer about a day wins over the roster code. */
function absencesOf(days: readonly RosterDay[], inPeriod: (iso: string) => boolean, answers: Readonly<Record<string, AbsenceReason>>): Absence[] {
  const dates = new Map<AbsenceReason, Set<number>>([['medical', new Set()], ['missed', new Set()], ['justified', new Set()]]);
  for (const day of days) {
    const iso = rosterDayKey(day);
    if (!iso || !inPeriod(iso)) continue;
    const reason = answers[iso] || rosterReason(day);
    if (reason) dates.get(reason)?.add(epochDay(iso));
  }
  const labels: Partial<Record<AbsenceReason, string>> = { medical: 'Licença médica', missed: 'Falta', justified: 'Falta justificada' };
  return [...dates].map(([reason, set]) => ({ reason, label: labels[reason]!, days: set.size, times: [...set].filter((day) => !set.has(day - 1)).length }))
    .filter((item) => item.days || item.reason !== 'justified');
}

export type MoneyDelta = { currency: string; value: number };
/** One month of the executed roster against the published one. A null amount could not be estimated. */
export type MonthChange = { period: string; changes: number; days: number; daysOffLost: number; variable: number | null; allowances: MoneyDelta[] | null };
export type RosterChanges = Omit<MonthChange, 'period' | 'variable' | 'allowances'> & { months: string[]; lost: MoneyDelta[]; gained: MoneyDelta[]; unknownPay: string[]; unknownAllowances: string[] };

/** What is known counts; what could not be estimated is named by month. Months lost and months gained are added apart, so a good month never hides a bad one. Currencies are never mixed. */
export function recapChanges(changes: readonly MonthChange[], period: string): RosterChanges | null {
  const months = changes.filter((item) => item.period.startsWith(period)).sort((a, b) => a.period.localeCompare(b.period));
  if (!months.length) return null;
  const sum = (key: 'changes' | 'days' | 'daysOffLost') => months.reduce((total, item) => total + item[key], 0);
  const lost = new Map<string, number>(), gained = new Map<string, number>();
  for (const item of months) {
    const byCurrency = new Map<string, number>([['BRL', item.variable || 0]]);
    for (const { currency, value } of item.allowances || []) byCurrency.set(currency, (byCurrency.get(currency) || 0) + value);
    for (const [currency, value] of byCurrency) {
      if (Math.abs(value) < 0.005) continue;
      const side = value < 0 ? lost : gained;
      side.set(currency, (side.get(currency) || 0) + Math.abs(value));
    }
  }
  const list = (side: Map<string, number>) => [...side].map(([currency, value]) => ({ currency, value }));
  return { changes: sum('changes'), days: sum('days'), daysOffLost: sum('daysOffLost'), months: months.map((item) => item.period), lost: list(lost), gained: list(gained), unknownPay: months.filter((item) => item.variable === null).map((item) => item.period), unknownAllowances: months.filter((item) => item.allowances === null).map((item) => item.period) };
}

/** `now` is the wall clock in Brasília as YYYY-MM-DDTHH:MM: flights still ahead are never counted. */
export function buildYearRecap(days: readonly RosterDay[], options: { period: string; now: string; base?: string; pointOf?: (airport: string) => RecapPoint | null; stays?: readonly SavedStay[]; gyms?: readonly GymVisit[]; absenceAnswers?: Readonly<Record<string, AbsenceReason>>; includeOperations?: boolean }): YearRecap {
  const { period, now } = options;
  const monthly = period.length > 4, year = Number(period.slice(0, 4)), month = Number(period.slice(5, 7));
  const today = now.slice(0, 10), nowMinute = brasiliaMinute(now);
  const lastDay = monthly ? new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10) : `${year}-12-31`;
  const until = today < lastDay ? today : lastDay;
  const inPeriod = (iso: string) => iso.startsWith(`${period}-`) && iso <= until;
  const all = sectorsOf(days, code(options.base));
  const travelled = all.filter((sector) => inPeriod(sector.iso) && sector.end <= nowMinute);
  const flown = travelled.filter((sector) => !sector.extra);
  const place = (airport: string) => airportCity(airport);
  const away = (sector: Sector, airport: string) => !sector.base || place(airport) !== place(sector.base);

  const stays = all.flatMap((sector, index) => {
    const next = all[index + 1];
    const gap = next ? next.start - sector.end : 0;
    return next && next.day !== sector.day && inPeriod(sector.iso) && next.start <= nowMinute && place(next.from) === place(sector.to) && away(sector, sector.to)
      && gap >= MIN_STAY_MINUTES && gap <= MAX_STAY_MINUTES ? [{ label: place(sector.to), from: sector.iso, to: next.iso }] : [];
  });
  // A saved hotel counts only for a stay the roster confirms, and only once.
  const saved = new Set((options.stays || []).filter((item) => item.hotel.trim()));
  const hotels = stays.flatMap((stay) => {
    const match = [...saved].find((item) => item.date >= stay.from && item.date <= stay.to && (!item.airport || place(code(item.airport)) === stay.label));
    if (!match) return [];
    saved.delete(match);
    return [{ label: match.hotel.trim(), detail: stay.label, room: match.room.trim() }];
  });
  // The same gym typed with other capitals is one gym, and one day is one workout.
  const gymNames = new Map<string, string>(), gyms = new Map<string, { label: string }>();
  for (const visit of options.gyms || []) {
    const gym = visit.gym.trim(), key = gym.toLocaleLowerCase('pt-BR');
    if (!gym || !inPeriod(visit.date)) continue;
    if (!gymNames.has(key)) gymNames.set(key, gym);
    gyms.set(`${visit.date}|${key}`, { label: gymNames.get(key)! });
  }
  const dayKinds = new Map<string, Set<string>>();
  const published = new Set<number>();
  for (const day of days) {
    const iso = rosterDayKey(day);
    if (!iso || !inPeriod(iso)) continue;
    const kind = DAY_KINDS[day.type];
    if (kind || rosterReason(day)) published.add(Number(iso.slice(5, 7)));
    if (!kind) continue;
    dayKinds.set(kind, (dayKinds.get(kind) || new Set()).add(iso));
  }
  const operations=options.includeOperations?buildOperationalRecap(days,period,now):null;
  const lastMonth = !monthly && until.startsWith(period) ? Number(until.slice(5, 7)) : 0;
  const route = (sector: Sector) => [sector.from, sector.to].sort().join(' ⇄ ');
  const visits = rank(travelled.filter((sector) => away(sector, sector.to)).map((sector) => ({ label: place(sector.to) })));
  const colleagues = flown.flatMap((sector) => {
    const names = (sector.leg.crew || []).filter((member) => !member.isCurrentCrew && member.name?.trim()).map((member) => member.name.trim().replace(/\s+/g, ' ').toLocaleUpperCase('pt-BR'));
    return [...new Set(names)].map((label) => ({ label }));
  });
  const rankings: Ranking[] = [
    { id: 'stays', title: 'Onde mais pernoitei', unit: ['pernoite', 'pernoites'] as [string, string], items: rank(stays) },
    { id: 'hotels', title: 'Hotéis em que mais fiquei', unit: ['pernoite', 'pernoites'] as [string, string], items: rank(hotels, true) },
    { id: 'rooms', title: 'Quartos em que mais fiquei', unit: ['vez', 'vezes'] as [string, string], items: rank(hotels.filter((item) => item.room).map((item) => ({ label: `Quarto ${item.room}`, detail: item.label })), true) },
    { id: 'gyms', title: 'Academias em que mais treinei', unit: ['treino', 'treinos'] as [string, string], items: rank(gyms.values()) },
    { id: 'places', title: 'Lugares que mais visitei', unit: ['pouso', 'pousos'] as [string, string], items: visits },
    { id: 'flights', title: 'Voos mais frequentes', unit: ['vez', 'vezes'] as [string, string], items: rank(flown.map((sector) => ({ label: code(sector.leg.flightNumber).replace(/\s/g, ''), detail: `${sector.from} → ${sector.to}` }))) },
    { id: 'routes', title: 'Rotas mais voadas', unit: ['voo', 'voos'] as [string, string], items: rank(flown.map((sector) => ({ label: route(sector) }))) },
    { id: 'months', title: 'Meses em que mais voei', unit: ['voo', 'voos'] as [string, string], items: rank(flown.map((sector) => ({ label: MONTHS[Number(sector.iso.slice(5, 7)) - 1] }))) },
    { id: 'weekdays', title: 'Dias da semana com mais voos', unit: ['voo', 'voos'] as [string, string], items: rank(flown.map((sector) => ({ label: WEEKDAYS[(epochDay(sector.iso) + 4) % 7] }))) },
    { id: 'aircraft', title: 'Aeronaves', unit: ['voo', 'voos'] as [string, string], items: rank(flown.filter((sector) => sector.leg.aircraftType?.trim()).map((sector) => ({ label: code(sector.leg.aircraftType) }))) },
    { id: 'days', title: 'Como foram meus dias', unit: ['dia', 'dias'] as [string, string], items: rank([...dayKinds].map(([label, dates]) => ({ label, weight: dates.size }))) },
    { id: 'colleagues', title: 'Com quem mais voei', unit: ['voo', 'voos'] as [string, string], items: rank(colleagues) },
  ].filter((ranking) => ranking.items.length && !(monthly && ranking.id === 'months'));

  const point = options.pointOf || (() => null);
  let distanceSectors = 0;
  const km = flown.reduce((sum, sector) => {
    const a = point(sector.from), b = point(sector.to);
    if (!a || !b) return sum;
    const distance = distanceKm(a, b);
    if (!Number.isFinite(distance) || distance < 0) return sum;
    distanceSectors++;
    return sum + distance;
  }, 0);
  const longest = flown.reduce<Sector | null>((best, sector) => (!best || sector.hours > best.hours ? sector : best), null);
  const perDay = rank(flown.map((sector) => ({ label: sector.iso })))[0];
  const duty = days.reduce<RosterDay | null>((best, day) => {
    const iso = rosterDayKey(day);
    return iso && inPeriod(iso) && iso < today && day.type === 'VOO' && (day.dutyHours || 0) > (best?.dutyHours || 0) ? day : best;
  }, null);
  return {
    period, title: periodLabel(period), until, complete: until === lastDay,
    coverage: { monthsWithRecords: published.size, monthsExpected: monthly ? 1 : lastMonth, distanceSectors },
    missingMonths: Array.from({ length: lastMonth }, (_, index) => index + 1).filter((month) => !published.has(month)),
    totals: { flights: flown.length, hours: flown.reduce((sum, sector) => sum + sector.hours, 0), km: Math.round(km), cities: visits.length, stays: stays.length, daysOff: dayKinds.get('Folga')?.size || 0, extras: travelled.length - flown.length },
    rankings,
    records: [
      longest && { title: 'Voo mais longo', value: hoursLabel(longest.hours), detail: `${longest.from} → ${longest.to} · ${brDate(longest.iso)}` },
      duty && { title: 'Jornada mais longa', value: hoursLabel(duty.dutyHours!), detail: brDate(rosterDayKey(duty)!) },
      perDay && perDay.count > 1 && { title: 'Mais voos em um dia', value: String(perDay.count), detail: brDate(perDay.label) },
    ].filter((record): record is { title: string; value: string; detail: string } => Boolean(record)),
    absences: absencesOf(days, inPeriod, options.absenceAnswers || {}),
    ...(operations?{operations}:{}),
    airports: rank(travelled.flatMap((sector) => [{ label: sector.from }, { label: sector.to }])).map((item) => ({ code: item.label, count: item.count })),
    segments: travelled.map((sector) => ({ from: sector.from, to: sector.to })),
  };
}

export const monthName = (month: number) => MONTHS[month - 1];
export const countLabel = (count: number, [one, many]: [string, string]) => `${count.toLocaleString('pt-BR')} ${count === 1 ? one : many}`;

/** What leaves the app by Telegram, e-mail or PDF. Names, hotels, rooms, gyms, absences and financial details stay on the screen. */
export const sharedRankings = (recap: YearRecap) => recap.rankings.filter((ranking) => ['stays', 'places', 'flights', 'routes', 'months', 'weekdays', 'aircraft', 'days'].includes(ranking.id));
export const recapTitle = (recap: YearRecap) => `Meu ${recap.title.charAt(0).toLowerCase()}${recap.title.slice(1)}`;
export const periodLabel = (period: string) => (period.length > 4 ? `${MONTHS[Number(period.slice(5, 7)) - 1]} de ${period.slice(0, 4)}` : period);

export function yearRecapText(recap: YearRecap): string {
  const { totals } = recap;
  const lines = [
    `✈️ ${recapTitle(recap)} no CrewCheck`, recap.complete ? '' : `Até ${brDate(recap.until)}`,
    '', `${countLabel(totals.flights, ['voo', 'voos'])} · ${hoursLabel(totals.hours)} de voo`,
    `${countLabel(totals.stays, ['pernoite', 'pernoites'])} · ${countLabel(totals.cities, ['cidade', 'cidades'])}${totals.km ? ` · ${totals.km.toLocaleString('pt-BR')} km` : ''}`,
  ];
  for (const ranking of sharedRankings(recap)) {
    lines.push('', ranking.title, ...ranking.items.slice(0, 5).map((item, index) => `${index + 1}. ${item.label}${item.detail ? ` (${item.detail})` : ''}: ${countLabel(item.count, ranking.unit)}`));
  }
  if (recap.records.length) lines.push('', 'Recordes', ...recap.records.map((record) => `${record.title}: ${record.value} (${record.detail})`));
  return lines.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^(.*)\n\n(Até)/, '$1\n$2');
}
