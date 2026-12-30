import { radarAirportTimeZone } from '../../../../shared/airport-timezones.mjs';

export const PORTAL = 'https://passelivre.appslatam.com/#/';
export type Source = 'search' | 'mine';
export type Draft = {
  flight: string; origin: string; destination: string;
  date: string; departure: string; arrival: string; gate: string;
  // Counts may come from different imports. Standby is the displayed total only.
  seats?: number; seatsReadAt?: number;
  standby?: number; standbyReadAt?: number;
};
export type Option = Draft & { source: Source; selected: boolean; full: boolean };
export const blank = (): Draft => ({ flight: '', origin: '', destination: '', date: '', departure: '', arrival: '', gate: '' });
const MAX = 40;
const counts = [['seats','seatsReadAt'], ['standby','standbyReadAt']] as const;
const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const normalize = (s: unknown) => typeof s === 'string' ? s.trim().toUpperCase() : '';
export const group = (f: Draft) => [f.origin, f.destination, f.date].join('/');
export const identity = (f: Draft) => [group(f), f.flight, f.departure].join('/');
export const byTime = (a: Draft, b: Draft) => (a.date+a.departure).localeCompare(b.date+b.departure);
export const shortDate = (d: string) => d.split('-').reverse().join('/');

export function check(raw: Draft): Draft | null {
  if (!raw || typeof raw !== 'object') return null;
  const flight = normalize(raw.flight).replace(/[ -]/g, '');
  const origin = normalize(raw.origin), destination = normalize(raw.destination);
  const date = normalize(raw.date), departure = normalize(raw.departure);
  const arrival = normalize(raw.arrival), gate = normalize(raw.gate);
  if (!/^(?:[A-Z]{2}|[A-Z]\d|\d[A-Z])\d{1,4}[A-Z]?$/.test(flight)
    || !/^[A-Z]{3}$/.test(origin) || !/^[A-Z]{3}$/.test(destination) || origin === destination
    || !/^20\d\d-\d\d-\d\d$/.test(date) || !Number.isFinite(Date.parse(date))
    || new Date(date).toISOString().slice(0,10) !== date || !time.test(departure)
    || (arrival && !time.test(arrival)) || (gate && !/^[A-Z0-9-]{1,6}$/.test(gate))) return null;
  const draft: Draft = { flight, origin, destination, date, departure, arrival, gate };
  for (const [count, stamp] of counts) {
    const value = raw[count], recorded = raw[stamp];
    if (value !== undefined) {
      if (!Number.isInteger(value) || value < 0 || value > 999) return null;
      draft[count] = value;
    }
    if (recorded !== undefined) {
      if (value === undefined || !Number.isSafeInteger(recorded) || recorded <= 0
          || !Number.isFinite(new Date(recorded).getTime())) return null;
      draft[stamp] = recorded;
    }
  }
  return draft;
}

// Compare only wall clocks at the same airport, never the device clock.
export function localMinute(origin: string, now = Date.now()) {
  const zone = radarAirportTimeZone(origin);
  if (!zone || !Number.isFinite(now)) return '';
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: zone, hourCycle: 'h23', year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit'
  }).formatToParts(now);
  const part = (name: string) => parts.find(p => p.type === name)?.value;
  return part('year')+'-'+part('month')+'-'+part('day')+'T'+part('hour')+':'+part('minute');
}
export function alternative(items: Option[], after: Option, now = Date.now()) {
  const local = localMinute(after.origin, now);
  if (!local) return null;
  return items.filter(x => !x.full && x.seats !== 0 && group(x) === group(after) && x.departure > after.departure
    && x.date+'T'+x.departure > local).sort(byTime)[0] || null;
}

export function merge(items: Option[], drafts: Draft[], source: Source, editing?: Option): Option[] {
  if (editing && drafts.length !== 1) throw Error('Edite um voo por vez.');
  const result = items.filter(f => !editing || identity(f) !== identity(editing));
  const seen = new Set<string>();
  const readAt = Date.now();
  for (const raw of drafts) {
    const d = check(raw);
    if (!d) throw Error('Confira o voo, os aeroportos, a data, os horários e as contagens de assentos e de stand by.');
    const id = identity(d);
    if (seen.has(id)) throw Error('O mesmo voo aparece duas vezes. Retire a linha repetida.');
    seen.add(id);
    const index = result.findIndex(f => identity(f) === id);
    if (editing && index >= 0) throw Error('Este voo já está salvo.');
    const old = editing || result[index];
    const same = old && identity(old) === id;
    const { flight, origin, destination, date, departure } = d;
    // Write the counts in the same order as check() for serialized comparisons.
    const snapshots: Partial<Draft> = {};
    for (const [count, stamp] of counts) {
      const value = d[count];
      if (editing && !same && value === editing[count]) continue;
      if (value !== undefined) {
        snapshots[count] = value;
        if (!editing) snapshots[stamp] = d[stamp] ?? readAt;
        else snapshots[stamp] = value === editing[count] ? editing[stamp] ?? readAt : readAt;
      } else if (!editing && old?.[count] !== undefined) {
        // A search or confirmation may omit one count. Keep its original age.
        snapshots[count] = old[count];
        snapshots[stamp] = old[stamp];
      }
    }
    const row: Option = {
      flight, origin, destination, date, departure,
      arrival: editing ? d.arrival : d.arrival || old?.arrival || '',
      gate: editing ? d.gate : old?.gate || d.gate,
      ...snapshots, source: old?.source === 'mine' ? 'mine' : source,
      selected: Boolean(old?.selected && group(old) === group(d)),
      full: Boolean(same && old.full)
    };
    if (index < 0) result.push(row); else result[index] = row;
  }
  if (result.length > MAX) throw Error('Limite de 40 opções neste aparelho. Remova voos antigos antes de salvar.');
  return result.sort(byTime);
}

export function change(items: Option[], item: Option, action: 'select' | 'full' | 'undo' | 'remove') {
  const matching = (x: Option) => identity(x) === identity(item);
  if (action === 'remove') return items.filter(x => !matching(x));
  if (action === 'select' && !items.some(x => matching(x) && !x.full)) return items;
  return items.map(x => {
    if (group(x) !== group(item)) return x;
    if (action === 'select') return { ...x, selected: matching(x) };
    if (!matching(x)) return x;
    return { ...x, selected:false, full:action === 'full' };
  });
}

export function storageKey(owner: string) {
  if (!owner || owner === 'local') throw Error('Acesse sua conta para salvar um passe.');
  return 'crewcheck_passe_livre:v1:' + encodeURIComponent(owner);
}
export function loadOptions(storage: Pick<Storage,'getItem'>, owner:string): Option[] {
  const data: unknown = JSON.parse(storage.getItem(storageKey(owner)) || '[]');
  if (!Array.isArray(data) || data.length > MAX) throw Error('Lista inválida.');
  const ids = new Set(), selected = new Set();
  return data.map(raw => {
    const f = check(raw);
    if (!f || counts.some(([count,stamp]) => f[count] !== undefined && f[stamp] === undefined)
      || !['mine','search'].includes(raw.source) || typeof raw.selected !== 'boolean'
      || typeof raw.full !== 'boolean' || (raw.selected && (raw.full || selected.has(group(f))))
      || ids.has(identity(f))) throw Error('Opção inválida.');
    ids.add(identity(f));
    if (raw.selected) selected.add(group(f));
    return { ...f, source:raw.source, selected:raw.selected, full:raw.full };
  }).sort(byTime);
}
