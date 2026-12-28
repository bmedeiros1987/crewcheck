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

export type MonthDaysOffCoverage = {
  /** Folgas do começo do mês lidas na escala anterior, uma por data (dd/mm/aaaa). */
  carried: string[];
  /** Dias do mês que nenhuma das duas escalas mostra (dd/mm/aaaa). */
  missing: string[];
};

/**
 * O que falta para fechar a contagem de folgas do mês. Uma escala publicada a partir do dia 4 não diz nada
 * sobre os dias 1 a 3; eles costumam estar no fim da escala anterior. Só lê: não junta escalas, não muda a
 * ativa e não completa buracos depois do primeiro dia publicado. Dia sem registro fica como faltante, nunca
 * como folga.
 */
export function monthDaysOffCoverage(
  roster: Pick<CrewRoster, 'year' | 'month' | 'days'>,
  previousRosters: readonly CrewRoster[],
  isDayOff: (day: RosterDay) => boolean,
  isBlank: (day: RosterDay) => boolean,
): MonthDaysOffCoverage {
  const year = Number(roster.year), month = Number(roster.month);
  const start = crewDateUtcEpoch(`1/${month}/${year}`);
  if (start === null) return { carried: [], missing: [] };
  const end = Date.UTC(year, month, 1);
  const inMonth = (epoch: number | null): epoch is number => epoch !== null && epoch >= start && epoch < end;

  const published = new Set<number>();
  for (const day of roster.days || []) {
    const epoch = civilEpoch(day.date);
    if (inMonth(epoch) && !isBlank(day)) published.add(epoch);
  }
  const firstPublished = published.size ? Math.min(...published) : start;

  const known = new Set<number>(), daysOff = new Set<number>();
  for (const previous of previousRosters || []) {
    const days = (previous?.days || []).filter(day => {
      const epoch = civilEpoch(day.date);
      return inMonth(epoch) && epoch < firstPublished && !isBlank(day);
    });
    const embedded = new Set(collectMissingEmbeddedFormalDoIntervals(days).map(item => civilEpoch(item.date)));
    for (const day of days) {
      const epoch = civilEpoch(day.date) as number;
      known.add(epoch);
      if (isDayOff(day) || embedded.has(epoch)) daysOff.add(epoch);
    }
  }

  const text = (epoch: number) => new Date(epoch).toISOString().slice(0, 10).split('-').reverse().join('/');
  const missing: string[] = [];
  for (let epoch = start; epoch < end; epoch += DAY_MS) if (!published.has(epoch) && !known.has(epoch)) missing.push(text(epoch));
  return { carried: [...daysOff].sort((a, b) => a - b).map(text), missing };
}
