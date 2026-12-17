export type FinancialRange = { start: string; end: string; valid: boolean; kind: 'week' | 'month' | 'year' | 'custom' };
export function validFinancialDay(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + 'T12:00:00Z');
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value && Number(value.slice(0, 4)) >= 2000 && Number(value.slice(0, 4)) <= 2200;
}
const civil = (d: Date) => d.toISOString().slice(0, 10);
// Adjacent sources can prove carry-in rows, but can publish daily coverage
// only for their own nominal competence. Never borrow an old foreign DO.
export function nominalFinancialDays(rosters: readonly ({ year?: number | null; month?: number | null; days?: readonly { date: string }[] } | null | undefined)[]): string[] {
  const dates = new Set<string>();
  for (const roster of rosters) {
    const month = `${roster?.year}-${String(roster?.month).padStart(2,'0')}`;
    if (!validFinancialDay(month+'-01')) continue;
    for (const day of roster?.days || []) {
      if (typeof day.date!=='string') continue;
      const iso = /^\d{2}\/\d{2}\/\d{4}$/.test(day.date) ? day.date.split('/').reverse().join('-') : day.date;
      if (validFinancialDay(iso) && iso.slice(0,7)===month) dates.add(iso);
    }
  }
  return [...dates].sort();
}
// Only published dates prove daily coverage. Rows (including an overnight
// meal/carry-in) cannot prove that an otherwise absent day was a day off.
export function financialDayCoverage(range: FinancialRange, coveredDays: readonly string[] = []): { valid: boolean; missingDays: string[] } {
  const valid = range.valid && validFinancialDay(range.start) && validFinancialDay(range.end) && range.start <= range.end;
  if (!valid) return { valid: false, missingDays: [] };
  const covered = new Set(coveredDays.filter(validFinancialDay)), missingDays: string[] = [];
  for (const day = new Date(range.start + 'T12:00:00Z'); civil(day) <= range.end; day.setUTCDate(day.getUTCDate() + 1)) {
    const iso = civil(day);
    if (!covered.has(iso)) missingDays.push(iso);
  }
  return { valid: true, missingDays };
}
// At a competence boundary the preceding source/day can contain the beginning
// of a journey that produces meals in this selection. This is a source scope,
// not an extension of payable dates or a change to the nominal competence.
export function allowanceSourceRange(range: FinancialRange): FinancialRange {
  if (!range.valid || !validFinancialDay(range.start) || !range.start.endsWith('-01')) return range;
  const previous = new Date(range.start + 'T12:00:00Z'); previous.setUTCDate(previous.getUTCDate() - 1);
  return { ...range, start:civil(previous) };
}
export function financialRange(kind: FinancialRange['kind'], month: string, day: string, start: string, end: string): FinancialRange {
  let a = start, b = end;
  if (kind === 'week' && !validFinancialDay(day)) return { start: '', end: '', valid: false, kind };
  if (kind === 'month' || kind === 'year') {
    a = kind === 'year' ? month.slice(0, 4) + '-01-01' : month + '-01';
    if (validFinancialDay(a)) {
      const d = new Date(a + 'T12:00:00Z');
      d.setUTCMonth(d.getUTCMonth() + (kind === 'year' ? 12 : 1), 0); b = civil(d);
    }
  } else if (kind === 'week' && validFinancialDay(day)) {
    const d = new Date(day + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() - 3 + 7) % 7);
    a = civil(d); d.setUTCDate(d.getUTCDate() + 6); b = civil(d);
  }
  return { start: a, end: b, valid: validFinancialDay(a) && validFinancialDay(b) && a <= b, kind };
}
export function financialMonths(range: FinancialRange): string[] {
  if (!range.valid) return [];
  const result: string[] = [], d = new Date(range.start.slice(0, 7) + '-01T12:00:00Z');
  while (civil(d).slice(0, 7) <= range.end.slice(0, 7)) { result.push(civil(d).slice(0, 7)); d.setUTCMonth(d.getUTCMonth() + 1); }
  return result;
}
export function financialWeeks(range: FinancialRange): FinancialRange[] {
  if (!range.valid) return [];
  const result: FinancialRange[] = []; let day = range.start;
  while (day <= range.end) {
    const week = financialRange('week', '', day, '', '');
    result.push({ ...week, start: day, end: week.end < range.end ? week.end : range.end });
    const d = new Date(week.end + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); day = civil(d);
  }
  return result;
}
export function financialRowsInRange<T extends { iso: string }>(rows: readonly T[], range: FinancialRange): T[] {
  return range.valid ? rows.filter(row => validFinancialDay(row.iso) && row.iso >= range.start && row.iso <= range.end) : [];
}
export function latestFinancialPeriods<T extends { id: string; year: number | null; month: number | null; createdAt: string; inventorySource?: 'server' | 'device'; checksum?: string | null; crewId?: string | null; crewName?: string | null; deletedAt?: string | null }>(items: readonly T[], identity: string, identityOf: (source: T) => string): { items: T[]; conflicts: string[] } {
  const groups = new Map<string, T[]>();
  if (!identity) return { items: [], conflicts: [] };
  for (const item of items) {
    if (item.deletedAt || identityOf(item) !== identity) continue;
    const period = String(item.year) + '-' + String(item.month).padStart(2, '0');
    if (!validFinancialDay(period + '-01') || !Number.isFinite(Date.parse(item.createdAt))) continue;
    groups.set(period, [...(groups.get(period) || []), item]);
  }
  const selected: T[] = [], conflicts: string[] = [];
  for (const [period, group] of groups) {
    // A server upsert keeps its original id and createdAt. A device copy
    // cannot supersede that slot merely because it was cached later.
    // Activation time is not a publication clock. Verify the selected digest
    // on detail read, and do not fall back to a stale copy on mismatch.
    const remote = group.filter(item => item.inventorySource === 'server');
    const authoritative = remote.some(item => /^[a-f0-9]{64}$/i.test(item.checksum || ''));
    const eligible = authoritative ? remote : group;
    eligible.sort((a,b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
    const newest = eligible.filter(item => Date.parse(item.createdAt) === Date.parse(eligible[0].createdAt));
    if (new Set(newest.map(item => JSON.stringify([item.id, item.checksum || '']))).size > 1) conflicts.push(period);
    else selected.push(eligible[0]);
  }
  return { items: selected, conflicts };
}
