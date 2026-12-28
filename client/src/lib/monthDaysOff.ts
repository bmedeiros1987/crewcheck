import type { CrewRoster, RosterDay } from './pdfParser';
import { collectMissingEmbeddedFormalDoIntervals } from './embeddedFormalDaysOff';
import { crewDateUtcEpoch } from './rollingFlightHours';

const DAY_MS = 86_400_000;

function civilEpoch(value: unknown): number | null {
  const raw = String(value || '').trim();
  const iso = raw.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  return crewDateUtcEpoch(iso ? `${iso[3]}/${iso[2]}/${iso[1]}` : raw);
}

/** "01/01 a 03/01, 09/01": datas seguidas viram um intervalo. */
export function missingDaysText(dates: readonly string[]): string {
  const ranges: Array<{ from: string; to: string }> = [];
  for (const date of dates) {
    const last = ranges[ranges.length - 1];
    if (last && civilEpoch(date) === (civilEpoch(last.to) as number) + DAY_MS) last.to = date;
    else ranges.push({ from: date, to: date });
  }
  return ranges.map(({ from, to }) => from === to ? from.slice(0, 5) : `${from.slice(0, 5)} a ${to.slice(0, 5)}`).join(', ');
}

/** 'off': folga. 'year-end': DH, folga de fim de ano, cuja validade para o mínimo da ACT não está comprovada. */
export type DayOffKind = 'off' | 'year-end' | null;

export type MonthDaysOffCoverage = {
  /** Folgas do começo do mês lidas na escala anterior, uma por data (dd/mm/aaaa). */
  carried: string[];
  /** Parte de `carried` que é DH. */
  carriedYearEnd: string[];
  /** Dias do mês que nenhuma das escalas lidas mostra (dd/mm/aaaa). */
  missing: string[];
  /** Dias em que as leituras da escala anterior discordam: também não contam como folga. */
  conflicting: string[];
};

/** "10", ou "10 + 1 DH": a DH aparece à parte porque só a folga comum está comprovada para a ACT. */
export function daysOffText(total: number, yearEnd = 0): string {
  return yearEnd > 0 ? `${total - yearEnd} + ${yearEnd} DH` : String(total);
}

/** Por que a contagem ainda não está fechada; vazio quando nada está pendente. */
export function daysOffPendingNote(metrics: { daysOffMissingDates?: string[]; daysOffConflictingDates?: string[]; daysOffYearEnd?: number }): string {
  const missing = metrics.daysOffMissingDates || [], conflicting = metrics.daysOffConflictingDates || [];
  return [
    missing.length > 0 && `Contagem incompleta. A escala não mostra ${missing.length} ${missing.length === 1 ? 'dia' : 'dias'} do mês: ${missingDaysText(missing)}.`,
    conflicting.length > 0 && `Leituras diferentes na escala anterior em ${missingDaysText(conflicting)}: confira se é folga.`,
    metrics.daysOffYearEnd && 'Não está comprovado que a DH (folga de fim de ano) conta para o mínimo da ACT.',
  ].filter(Boolean).join(' ');
}

/**
 * O que falta para fechar a contagem de folgas do mês. Uma escala publicada a partir do dia 4 não diz nada
 * sobre os dias 1 a 3; eles costumam estar no fim da escala anterior. Só lê: não junta escalas, não muda a
 * ativa e não completa buracos depois do primeiro dia publicado. Dia sem registro, ou com leituras que não
 * concordam entre si, fica pendente e nunca vira folga.
 */
export function monthDaysOffCoverage(
  roster: Pick<CrewRoster, 'year' | 'month' | 'days'>,
  previousRosters: readonly CrewRoster[],
  dayOffKind: (day: RosterDay) => DayOffKind,
  isBlank: (day: RosterDay) => boolean,
): MonthDaysOffCoverage {
  const year = Number(roster.year), month = Number(roster.month);
  const result: MonthDaysOffCoverage = { carried: [], carriedYearEnd: [], missing: [], conflicting: [] };
  const start = crewDateUtcEpoch(`1/${month}/${year}`);
  if (start === null) return result;
  const end = Date.UTC(year, month, 1);
  const inMonth = (epoch: number | null): epoch is number => epoch !== null && epoch >= start && epoch < end;

  const published = new Set<number>();
  for (const day of roster.days || []) {
    const epoch = civilEpoch(day.date);
    if (inMonth(epoch) && !isBlank(day)) published.add(epoch);
  }
  const firstPublished = published.size ? Math.min(...published) : start;

  const readings = new Map<number, Set<DayOffKind>>();
  for (const previous of previousRosters || []) for (const day of previous?.days || []) {
    const epoch = civilEpoch(day.date);
    if (!inMonth(epoch) || epoch >= firstPublished || isBlank(day)) continue;
    const kind = dayOffKind(day) || (collectMissingEmbeddedFormalDoIntervals([day]).length ? 'off' : null);
    readings.set(epoch, (readings.get(epoch) || new Set<DayOffKind>()).add(kind));
  }

  for (let epoch = start; epoch < end; epoch += DAY_MS) {
    if (published.has(epoch)) continue;
    const date = new Date(epoch).toISOString().slice(0, 10).split('-').reverse().join('/');
    const kinds = [...(readings.get(epoch) || [])];
    if (!kinds.length) result.missing.push(date);
    else if (kinds.length > 1) result.conflicting.push(date);
    else if (kinds[0]) {
      result.carried.push(date);
      if (kinds[0] === 'year-end') result.carriedYearEnd.push(date);
    }
  }
  return result;
}
