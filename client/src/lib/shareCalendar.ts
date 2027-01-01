import type { CanonicalRosterEvent } from './canonicalRoster';
import { startClockProven, endClockProven } from './rosterClockBasis';
import { rosterDayKey } from './rosterImportOrder';

export const labels = {
  flight: 'Voos', extra: 'Extras', reserve: 'Reserva', standby: 'Sobreaviso',
  free: 'Folgas', stay: 'Pernoites', training: 'Treinamento', vacation: 'Férias',
};
export type Kind = keyof typeof labels;
export type FlightTitle = 'number' | 'route' | 'both';
export type Entry = {
  kind: Kind; day: string; title: string; time: string; uid: string;
  start?: string; end?: string;
};
export type Selection = { from: string; until: string; kinds: Kind[]; title: FlightTitle };

const civil = (instant: string) => new Date(Date.parse(instant) - 180 * 60000).toISOString();
const next = (day: string) => new Date(Date.parse(day + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
const stamp = (iso: string) => new Date(iso).toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
const validTime = (value?: string | null) => /^([01]?\d|2[0-3]):[0-5]\d$/.test(value || '');
const dayTitle: Partial<Record<Kind, string>> = {
  reserve: 'Reserva', standby: 'Sobreaviso', free: 'Folga', stay: 'Pernoite', training: 'Treinamento', vacation: 'Férias',
};

// An allowlist keeps free text, hotel, names, notes and the source PDF out of every format.
function category(e: CanonicalRosterEvent): Kind | null {
  const d = e.publishedDay;
  if (d.continuityPlaceholder || d.publishedWithoutClock && e.kind === 'flight'
      || /CANCEL/i.test(d.pairingCode) || e.kind === 'journey-rest') return null;
  if (e.kind === 'flight') return /^(PS|DH)$/i.test(e.leg?.workType?.trim() || '') ? 'extra' : 'flight';
  if ((e.kind === 'rest' || e.kind === 'duty') && (String(d.type) === 'VC' || d.pairingCode === 'VC')) return 'vacation';
  if (e.kind === 'rest' && /^(DO|DOF|DOP|DOPR|DR|OFF)$/.test(d.type)) return 'free';
  if (e.kind === 'stay' && d.type === 'LAYOVER' && !/CONTINUIDADE/i.test(d.pairingCode)) return 'stay';
  if (e.kind !== 'duty') return null;
  if (d.type === 'ASB' || d.type === 'RES') return 'reserve';
  if (d.type === 'HSB' || d.type === 'HSBE') return 'standby';
  return d.type === 'CRM' || /^(CRM|MCK|R320|C32F)$/.test(d.pairingCode) ? 'training' : null;
}

export function selectCalendar(events: CanonicalRosterEvent[], choice: Selection) {
  const items = new Map<string, Entry>();
  const ids = new Map<string, number>();
  let omitted = 0;
  for (const e of events) {
    const kind = category(e);
    if (!kind || !choice.kinds.includes(kind)) continue;
    const d = e.publishedDay;
    const marker = kind === 'free' || kind === 'stay' || kind === 'vacation';
    const flight = kind === 'flight' || kind === 'extra';
    const start = e.startDateTime, end = e.endDateTime;
    const day = marker ? rosterDayKey(d) : Number.isFinite(Date.parse(start)) ? civil(start).slice(0, 10) : null;
    if (!day || day < choice.from || day > choice.until) continue;
    const name = dayTitle[kind] || '';
    if (marker) {
      const uid = kind + '-' + day;
      const time = kind === 'free' ? d.type : '';
      items.set(uid, { uid, kind, day, title: name, time });
      continue;
    }
    const printed = flight ? [e.leg?.departureTime, e.leg?.arrivalTime] : [d.dutyReport, d.dutyDebrief];
    if (!printed.every(validTime) || !startClockProven(e) || !endClockProven(e)
        || !(Date.parse(end) > Date.parse(start)) || (!flight &&
        (d.publishedWithoutClock || d.dutyReportSource === 'estimated' || d.dutyDebriefSource === 'estimated'))) {
      omitted++;
      continue;
    }
    let title = name;
    const number = String(e.flightNumber || '').replace(/\s/g, '').toUpperCase();
    const origin = e.origin?.trim().toUpperCase(), destination = e.destination?.trim().toUpperCase();
    if (flight) {
      if (![origin,destination].every(v => /^[A-Z]{3}$/.test(v)) || !/^(?:[A-Z0-9]{2,3})?\d{1,5}[A-Z]?$/.test(number)) {
        omitted++;
        continue;
      }
      const route = origin + '–' + destination;
      title = choice.title === 'number' ? number : choice.title === 'route' ? route : number + ' ' + route;
      if (kind === 'extra') title = 'Extra · ' + title;
    }
    const key = flight ? [number,origin,destination,stamp(start)].join('-') : [kind,stamp(start),stamp(end)].join('-');
    // Export IDs contain no source identifiers or fields withheld by the selected header.
    if (items.has(key)) continue;
    const uid = [kind,stamp(start),stamp(end)].join('-');
    const time = civil(start).slice(11,16) + '–' + civil(end).slice(11,16) + (civil(end).slice(0,10) !== day ? ' +1' : '');
    const index = (ids.get(uid) || 0) + 1;
    ids.set(uid, index);
    items.set(key, { uid: uid + '-' + index, kind, day, title, time, start, end });
  }
  return { entries: [...items.values()], omitted };
}

// Every generated line is bounded by the fixed labels and validated airport/flight codes.
export function calendarICS(entries: Entry[], now = new Date()) {
  const lines = ['BEGIN:VCALENDAR','VERSION:2.0','PRODID:-//CrewCheck//Escala//PT','CALSCALE:GREGORIAN'];
  for (const item of entries) {
    const dates = item.start && item.end
      ? ['DTSTART:' + stamp(item.start), 'DTEND:' + stamp(item.end)]
      : ['DTSTART;VALUE=DATE:' + item.day.replace(/-/g,''), 'DTEND;VALUE=DATE:' + next(item.day).replace(/-/g,'')];
    lines.push('BEGIN:VEVENT','UID:' + item.uid + '@calendar.crewcheck','DTSTAMP:' + stamp(now.toISOString()),
      ...dates, 'SUMMARY:' + item.title, 'CLASS:PRIVATE','TRANSP:TRANSPARENT','END:VEVENT');
  }
  return [...lines,'END:VCALENDAR',''].join('\r\n');
}
