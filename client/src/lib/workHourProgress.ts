import { getActRulesForProfile } from './actRules';
import { buildCanonicalRosterEvents } from './canonicalRoster';
import { simpleCrewDutyLimit, type ComplianceResult } from './complianceEngine';
import { civilDate, civilMidnight, provenWork } from './crewWorkLimits';
import type { CrewRoster } from './pdfParser';

const HOUR = 3_600_000, DAY = 24 * HOUR;

export type HourProgress = {
  key: 'day' | 'week' | 'month' | 'flight28' | 'flight365';
  title: string;
  period: string;
  /** null when nothing in the period has proven hours. */
  hours: number | null;
  /** Part of `hours` still ahead of now. */
  scheduled: number;
  limit: number | null;
  rule: string;
  /** Says what the total leaves out, or why the limit is provisional. */
  notes: string[];
};

const shortDate = (instant: number) => civilDate(instant).slice(0, 5);
const clockBrt = (instant: number) => new Date(instant - 3 * HOUR).toISOString().slice(11, 16);
const duties = (count: number) => count === 1 ? '1 programação sem início e fim comprovados ficou' : `${count} programações sem início e fim comprovados ficaram`;

/** Same sums and limits as the compliance alerts, split at `now` into done and still scheduled. */
export function workHourProgress(roster: CrewRoster, compliance: Pick<ComplianceResult, 'legalProfile' | 'metrics' | 'alerts'>, now: number): HourProgress[] {
  const year = Number(roster.year), month = Number(roster.month);
  const rules = getActRulesForProfile(compliance.legalProfile);
  const work = provenWork(buildCanonicalRosterEvents(roster));
  const monthStart = civilMidnight(year, month, 1), monthEnd = civilMidnight(year, month + 1, 1);
  const published = new Set(roster.days.map(day => day.date));
  const today = civilMidnight(...(civilDate(now).split('/').reverse().map(Number) as [number, number, number]));

  const period = (key: 'week' | 'month', title: string, start: number, end: number, limit: number, rule: string): HourProgress => {
    const hours = work.minutesBetween(start, end) / 60, leftOut = work.leftOutBetween(start, end);
    let uncovered = 0;
    for (let day = start; day < end; day += DAY) if (!published.has(civilDate(day))) uncovered += 1;
    return { key, title, period: `${shortDate(start)} a ${shortDate(end - DAY)}`, limit, rule,
      hours: hours === 0 && (leftOut || uncovered) ? null : hours,
      scheduled: now < end ? work.minutesBetween(Math.max(start, now), end) / 60 : 0,
      notes: [
        ...(leftOut ? [`Total parcial: ${duties(leftOut)} fora.`] : []),
        ...(uncovered ? [`Total parcial: a escala não mostra ${uncovered === 1 ? '1 dia' : `${uncovered} dias`} deste período.`] : []),
      ] };
  };

  // Today, or else the next duty; in a closed month, the longest one.
  const inMonth = work.duties.filter(duty => duty.end > monthStart && duty.start < monthEnd);
  const duty = inMonth.find(item => item.end > today && item.start < today + DAY) || inMonth.find(item => item.start >= today)
    || inMonth.filter(item => item.proven).sort((a, b) => (b.end - b.start) - (a.end - a.start))[0];
  const dutyLimit = duty?.proven ? simpleCrewDutyLimit(clockBrt(duty.start), duty.sectors) : null;
  const day: HourProgress = {
    key: 'day', title: !duty ? 'Jornada do dia' : duty.start < today + DAY && duty.end > today ? 'Jornada de hoje' : duty.start >= today ? 'Próxima jornada' : 'Jornada mais longa do mês',
    period: duty ? [shortDate(duty.start), duty.label].filter(Boolean).join(' · ') : 'Nenhuma jornada na escala',
    hours: duty?.proven ? (duty.end - duty.start) / HOUR : null,
    scheduled: duty?.proven ? Math.max(0, duty.end - Math.max(duty.start, now)) / HOUR : 0,
    limit: dutyLimit?.hours ?? null, rule: dutyLimit?.legalReference || '',
    notes: !duty ? [] : !duty.proven ? ['A escala não comprova o início e o fim desta jornada.']
      : [dutyLimit ? 'Limite provisório, para tripulação simples. Com tripulação composta ou de revezamento, ele muda.' : 'Limite não calculado para este horário.'],
  };

  // The heaviest seven days that include today; in a closed or future month, the heaviest that start in it.
  const starts: number[] = [];
  if (today >= monthStart && today < monthEnd) for (let start = today - 6 * DAY; start <= today; start += DAY) starts.push(start);
  else for (let start = monthStart; start < monthEnd; start += DAY) starts.push(start);
  const weekStart = starts.reduce((best, start) => work.minutesBetween(start, start + 7 * DAY) > work.minutesBetween(best, best + 7 * DAY) ? start : best, starts.at(-1)!);

  const { metrics, legalProfile } = compliance;
  const gap = compliance.alerts?.find(alert => alert.code === 'ROLLING_28D_DATA_GAP')?.coverage?.missingDates.length;
  const covered = metrics.flightHoursRolling365CoveredDays;
  const flight = (key: 'flight28' | 'flight365', title: string, detail: string, hours: number | null | undefined, limit: number, notes: string[]): HourProgress =>
    ({ key, title, period: detail, hours: hours ?? null, scheduled: 0, limit, rule: rules.flightLimits.legalReference, notes });
  return [
    day,
    period('week', 'Semana', weekStart, weekStart + 7 * DAY, rules.workHours.weekHours, rules.workHours.legalReference),
    period('month', 'Mês', monthStart, monthEnd, rules.workHours.monthHours, rules.workHours.monthLegalReference),
    flight('flight28', 'Horas de voo em 28 dias', 'Maior soma em 28 dias seguidos, com o que está programado', metrics.maxFlightHoursRolling28Days, legalProfile.flightLimit28Days,
      gap ? [`Total parcial: ${gap === 1 ? 'falta 1 dia' : `faltam ${gap} dias`} do histórico. Importe a escala anterior para completar.`] : []),
    flight('flight365', 'Horas de voo no ano', '365 dias até o fim da escala, com o que está programado', metrics.maxFlightHoursRolling365Days, legalProfile.flightLimit365Days,
      metrics.flightHoursRolling365Complete ? [] : [typeof covered === 'number' ? `Total parcial: cobre ${covered} de 365 dias. Importe as escalas anteriores para completar.` : 'Total parcial: faltam escalas anteriores.']),
  ];
}
