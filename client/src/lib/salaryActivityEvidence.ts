import { financialIntervalEvidenceIssue } from './financialIntervalEvidence';

type SalaryActivityEvent = { id: string; kind?: string; day?: any; canonical?: any; operationalTimeZone?: string | null };

/** Canonical fallback instants describe an activity; they do not prove the
 * published salary interval. Missing provenance is not a confirmed zero. */
export function assessSalaryActivities<T extends SalaryActivityEvent>(events: readonly T[], hoursForEvent: (event: T) => number, metric: number) {
  const groups = new Map<string, T[]>();
  for (const event of events) groups.set(event.id, [...(groups.get(event.id) || []), event]);
  const rows = [...groups].map(([id, duplicates]) => {
    const event = duplicates[0], day = event.day || event.canonical?.publishedDay || {}, publishedDay = day.publishedClockEvidence || day;
    let issue: string | null = null;
    for (const item of duplicates) {
      const source = item.day || item.canonical?.publishedDay || {};
      const published = source.publishedClockEvidence || source;
      try {
      issue = !id ? 'Identidade da atividade ausente.' : financialIntervalEvidenceIssue([item]);
      if (!issue && (published.records || [published]).some((record: any) => record.dutyReportSource !== 'published' || record.dutyDebriefSource !== 'published')) issue = 'Origem publicada do início/fim não comprovada.';
      if (!issue && duplicates.some(other => { const otherDay = other.day || other.canonical?.publishedDay || {}; return otherDay.dutyReport !== day.dutyReport || otherDay.dutyDebrief !== day.dutyDebrief; })) issue = 'Registros duplicados divergem no início/fim publicados.';
      } catch { issue = 'Evidência de horários inválida.'; }
      if (issue) break;
    }
    const hours = issue ? null : hoursForEvent(event);
    const value = hours === null ? null : hours * metric;
    if (!issue && (!Number.isFinite(hours) || Number(hours) < 0 || !Number.isFinite(value) || Number(value) < 0)) issue = 'Intervalo ou tarifa salarial inválidos.';
    return { id, date: String(day.date || event.canonical?.date || ''), code: String(day.pairingCode || day.type || ''),
      report: publishedDay.dutyReport ?? null, release: publishedDay.dutyDebrief ?? null,
      reportSource: publishedDay.dutyReportSource ?? 'unknown', releaseSource: publishedDay.dutyDebriefSource ?? 'unknown', timeZone: event.operationalTimeZone ?? null, currency: 'BRL' as const,
      timeKnown: !issue, hours: issue ? null : hours, value: issue ? null : value, issue };
  });
  const known = rows.filter(row => row.timeKnown);
  const knownHours = known.reduce((sum, row) => sum + row.hours!, 0);
  const knownAmount = known.reduce((sum, row) => sum + row.value!, 0);
  const pendingCount = rows.length - known.length, complete = pendingCount === 0;
  return { rows, knownHours, knownAmount, knownCount: known.length, pendingCount, complete,
    hours: complete ? knownHours : NaN, amount: complete ? knownAmount : NaN };
}

/** Elapsed time, not corporate payroll codes. "Special" is Sunday or a
 * configured holiday. PS/extra affects tariff grouping only, never distance. */
export type FlightTimeBands = { regularDay: number; regularNight: number; specialDay: number; specialNight: number };

/** Only an operational estimate. Rounding cumulative boundaries keeps the
 * existing premium rounding in a single band, and conserves every whole km. */
export function estimatedFlightKmBands(km: number, ms: FlightTimeBands): FlightTimeBands | null {
  if (!Number.isSafeInteger(km) || km <= 0 || Object.values(ms).some(value => !Number.isSafeInteger(value) || value < 0)) return null;
  const special = ms.specialDay + ms.specialNight;
  const premium = special + ms.regularNight;
  const duration = premium + ms.regularDay;
  if (!Number.isSafeInteger(duration) || !duration) return null;
  const boundary = (elapsed: number) => Math.round(km * elapsed / duration);
  const specialDay = boundary(ms.specialDay);
  const specialTotal = boundary(special);
  const premiumTotal = boundary(premium);
  return { regularDay: km - premiumTotal, regularNight: premiumTotal - specialTotal,
    specialDay, specialNight: specialTotal - specialDay };
}

// Each month was already reconciled separately. Only match a published
// departure across months inside the current account's selected range.
export function distinctSalaryDepartures<T extends {iso:string; departureKey?:string}>(input:readonly T[]) {
  const byDeparture = new Map<string,T[]>();
  for (const row of input) {
    if (!row.departureKey) continue;
    const group = byDeparture.get(row.departureKey) || [];
    group.push(row);
    byDeparture.set(row.departureKey,group);
  }
  const repeated = new Map<T,T[]>();
  const copies = new Set<T>();
  for (const group of byDeparture.values()) {
    if (new Set(group.map(row=>row.iso.slice(0,7))).size < 2) continue;
    group.sort((a,b)=>a.iso.localeCompare(b.iso));
    repeated.set(group[0],group);
    for (const copy of group.slice(1)) copies.add(copy);
  }
  return {rows:input.filter(row=>!copies.has(row)), repeated};
}
