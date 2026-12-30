// Parsing is local. Only these six editable fields leave the parser; no PNR,
// passenger details, raw OCR, seat availability or booking status are imported.
import { radarAirportTimeZone } from './airport-timezones.mjs';

const flightPattern = /\b(LA|JJ|G3|AD|2Z|O6|M3|7M)[ \t-]{0,4}(\d{2,4})\b(?![:/])/g;
const datePattern = /\b(?:\d{2}\/\d{2}\/\d{4}|\d{4}-\d{2}-\d{2})\b/g;
const clockPattern = /\b(\d{1,2}) *[:H] *(\d{2})\b/g;

function isoDate(value) {
  const iso = value.includes('/') ? value.split('/').reverse().join('-') : value;
  const instant = Date.parse(iso + 'T12:00:00Z');
  return Number.isFinite(instant) && new Date(instant).toISOString().slice(0, 10) === iso ? iso : '';
}

function tokens(line) {
  // Strip common identifiers before looking for flight numbers, including
  // locators coincidentally shaped like flight numbers.
  const clean = line.split(/\s+/).filter(word =>
    !word.includes('@') && !/^(?:HTTPS?:\/\/|WWW\.)/.test(word)).join(' ')
    .replace(/\b(?:SEM|0) +(?:CONEX(?:AO|OES)|ESCALAS?|PARADAS?)\b/g, ' ')
    .replace(/\b(?:EMBARQUE|APRESENTACAO|CHECK[ -]?IN|DURACAO|ATUALIZADO) *[:=-]? *(?:AS )?\d{1,2}[:H]\d{2}\b/g, ' ');
  const flights = Array.from(clean.replace(datePattern, '#').matchAll(flightPattern), m => m[1] + m[2]);
  const dates = (clean.match(datePattern) || []).map(isoDate);
  const times = Array.from(clean.matchAll(clockPattern), match => ({
    clock: +match[1] < 24 && +match[2] < 60 ? match[1].padStart(2, '0') + ':' + match[2] : '',
    arrival: /\b(?:CHEGADA|CHEGA|ARRIVAL) *[:=-]? *$/.test(clean.slice(Math.max(0, match.index - 20), match.index))
  }));
  const airports = (clean.match(/\b[A-Z]{3}\b/g) || []).filter(code => radarAirportTimeZone(code));
  const blocked = /\b(?:CONEXAO|CONEXOES|ESCALAS?|PARADAS?|VIA [A-Z]{3}|CANCELAD[OA])\b/.test(clean);
  return { flights, dates, times, airports, blocked };
}

// A standalone header may describe every result. A departure time never does.
// Resolve each column separately because a card can have the route above its
// flight number and the clocks below. Unclear boundaries must remain editable.
function fieldReader(cards, gaps, field) {
  const values = gaps.map(lines => lines.flatMap(line => line[field]));
  const before = values[0], after = values[cards.length];
  const shared = field !== 'times' && before.length && !values.slice(1).some(v => v.length)
    && !gaps[0].some(line => line.times.length)
    && cards.every(card => !card[field].length ||
      (card[field].length === before.length && card[field].every((v, j) => v === before[j])));
  return i => {
    const own = cards[i][field];
    if (shared) return before;
    const pre = before.length && !after.length ? values[i] : [];
    const post = after.length && !before.length ? values[i + 1] : [];
    if (!own.length) return pre.length ? pre : post;
    if (field !== 'dates' && own.length === 1 && pre.length + post.length === 1)
      return [...pre, ...own, ...post];
    return own;
  };
}

export function parsePasseLivre(text) {
  const rows = [];
  if (typeof text !== 'string') return { rows, skipped: 0 };
  if (text.length > 20_000) return { rows, skipped: 1 };
  if (!text.trim()) return { rows, skipped: 0 };
  const normalized = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/[\u00a0\u202f\t]/g, ' ')
    .replace(/\b(?:LOCALIZADOR|PNR|BILHETE|CODIGO (?:DA |DE )?RESERVA)(?: *[:#-])? *(?:\r?\n *)?[A-Z0-9-]+/g, ' ')
    .replace(/^ *(?:NOME|PASSAGEIRO|CPF|TELEFONE|E-MAIL) *:[^\r\n]*/gm, '');
  const cards = [], gaps = [[]];
  for (const line of normalized.split(/[\r\n;]+/)) {
    if (!cards.length && /^ *\d{1,2}:\d{2} .*(?:%|\b[45]G\b|\bLTE\b)/.test(line)) continue;
    const part = tokens(line);
    if (!part.flights.length) gaps[gaps.length - 1].push(part);
    else {
      cards.push(part);
      gaps.push([]);
    }
  }
  const airports = fieldReader(cards, gaps, 'airports');
  const dates = fieldReader(cards, gaps, 'dates');
  const times = fieldReader(cards, gaps, 'times');
  const blocked = gaps.map(lines => lines.some(line => line.blocked));
  const seen = new Set();
  let skipped = 0;
  for (let i = 0; i < cards.length; i++) {
    const card = cards[i];
    if (rows.length >= 20 || card.flights.length !== 1 || card.blocked || blocked[i] || blocked[i + 1]) {
      skipped += card.flights.length;
      continue;
    }
    const flight = card.flights[0];
    const route = airports(i);
    const days = new Set(dates(i));
    const clocks = times(i);
    if (route.length > 2 || (route.length === 2 && route[0] === route[1])
        || days.has('') || days.size > 1 || clocks.some(t => !t.clock) || clocks.length > 2
        || (clocks.length === 2 && clocks[0].arrival)) {
      skipped++;
      continue;
    }
    const [origin = '', destination = ''] = route.length === 2 ? route : [];
    const [date = ''] = days;
    const departure = clocks[0]?.arrival ? '' : clocks[0]?.clock || '';
    const arrival = clocks[0]?.arrival ? clocks[0].clock : clocks[1]?.clock || '';
    const row = { flight, origin, destination, date, departure, arrival };
    const key = JSON.stringify(row);
    if (seen.has(key)) { skipped++; continue; }
    seen.add(key);
    rows.push(row);
  }
  return { rows, skipped };
}
