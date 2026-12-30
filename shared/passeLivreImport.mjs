// Local, editable flight details and optional counts from the screenshot.
// No passenger details, raw OCR, reservation identifiers or booking status.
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
    .replace(/\bVOO DIRETO *[·•.-]? *\d{1,2}H(?: *\d{1,2} *M(?:IN)?)?\b/g, ' ')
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
  const seats = Array.from(clean.replace(flightPattern, ' ').matchAll(/(?:^| )(\d{1,3}) +ASSENTOS?\b/g), m => +m[1]);
  return { flights, dates, times, airports, blocked, seats };
}

// The portal repeats the route on every card. The date belongs to the whole
// search. Only remove the connection switch inside the results header.
function resultsHeader(lines) {
  const index = lines.findIndex(line => /\b(?:ALTERAR BUSCA|VOOS COM CONEXAO)\b/.test(line));
  if (index < 0) return;
  const end = lines.findIndex((line, i) => i >= index && i <= index + 5 && /\bVOOS COM CONEXAO\b/.test(line));
  const last = end < 0 ? index : end;
  const top = lines.slice(0, last + 1);
  if (!top.some(line => /\b(?:ALTERAR BUSCA|\d+ *VOOS?)\b/.test(line))) return;
  if (end >= 0) top[end] = top[end].replace(/\bVOOS COM CONEXAO\b/, '');
  const parts = top.map(tokens);
  if (parts.some(line => line.flights.length || line.blocked)) return;
  // Sparse OCR can put the phone clock, signal and battery on different lines.
  const start = parts.findIndex(line => line.dates.length && line.airports.length === 2);
  const header = parts.slice(Math.max(0, start));
  const dates = header.flatMap(line => line.dates);
  const route = header.flatMap(line => line.airports);
  if (header.some(line => line.times.length) || dates.length !== 1 || route.length !== 2) return;
  return { last, dates, route };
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

// "Meus Voos" repeats the flight in the heading and in "Trecho 1". Only
// the latter has an unambiguous route. Use the dated rows, not the phone
// clock or the repeated clocks printed over the photograph.
function activePasses(text) {
  if (!/\b(?:ATIVO|CANCELADO|PARTIDA|CHEGADA|VOO DIRETO)\b/.test(text)) return;
  if (!/\bTRECHO *\d+\b/.test(text)) {
    if (/\bATIVO\b/.test(text) && /\bPARTIDA\b/.test(text) && /\bCHEGADA\b/.test(text))
      return {rows:[], skipped:1, active:true};
    return;
  }
  const rows = [], seen = new Set();
  let skipped = 0;
  const cards = text.split(/\bVOO DIRETO\b/).filter(card => /\bTRECHO *\d+\b/.test(card));
  for (const card of cards) {
    const segments = [...card.matchAll(/\bTRECHO *(\d+)\b/g)];
    if (rows.length >= 20 || segments.length !== 1 || segments[0][1] !== '1'
        || !/\bATIVO\b/.test(card) || /\b(?:CANCELAD[OA]|INATIV[OA]|CONEXAO|CONEXOES|ESCALAS?|PARADAS?)\b/.test(card)) {
      skipped++;
      continue;
    }
    const head = card.slice(0,segments[0].index);
    const details = card.slice(segments[0].index).split(/\b(?:WEB CHECK|CANCELAR RESERVA|MEUS VOOS|NOVA RESERVA)\b/)[0];
    const route = details.match(/\(\s*([A-Z]{3})\s*(?:[-–—]+>?|→|>)\s*([A-Z]{3})\s*\)/);
    const flights = tokens(details).flights;
    const title = tokens(head).flights;
    const times = [...head.matchAll(/\b(\d{2}\/\d{2}\/\d{4})\s*[·•.,–—-]?\s*(\d{1,2} *[:H] *\d{2})\b/g)];
    if (!route || route[1] === route[2] || flights.length !== 1 || title.some(f => f !== flights[0])
        || times.length !== 2 || head.indexOf('ATIVO') > times[0].index
        || (head.includes('CHEGADA') && head.indexOf('CHEGADA') < times[0].index)) {
      skipped++;
      continue;
    }
    const date = isoDate(times[0][1]), end = isoDate(times[1][1]);
    const [departure,arrival] = times.map(m => tokens(m[2]).times[0]?.clock);
    const flight = flights[0], origin = route[1], destination = route[2];
    const key = [flight,origin,destination,date,departure].join('/');
    if (!date || !end || !departure || !arrival || seen.has(key)) { skipped++; continue; }
    const row = {flight, origin, destination, date, departure, arrival};
    const seats = [...details.matchAll(/(?:^|\s)(\d{1,3}) *ASSENTOS?\b/g)];
    if (seats.length === 1) row.seats = +seats[0][1];
    // The people icon sometimes touches the number and OCR turns it into
    // an extra digit. Leave ambiguous runs blank for review, never subtract
    // standby from seats or interpret it as a queue position.
    const standby = [...details.matchAll(/(?:^|\s)(\d{1,3}|\(\d) *STAND[ -]*BY\b/g)];
    if (standby.length === 1) row.standby = Number(standby[0][1].replace('(', ''));
    rows.push(row);
    seen.add(key);
  }
  return { rows, skipped, active: true, suggested: rows.length === 1 && skipped === 0 };
}

export function parsePasseLivre(text) {
  const rows = [];
  if (typeof text !== 'string') return { rows, skipped: 0 };
  if (text.length > 20_000) return { rows, skipped: 1 };
  if (!text.trim()) return { rows, skipped: 0 };
  const normalized = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toUpperCase().replace(/[\u00a0\u202f\t]/g, ' ')
    .replace(/\b(?:LOCALIZADOR|PNR|BILHETE|TICKET|COD(?:IGO|\.)? *(?:DA |DE )?RESERVA)(?: *[:#-])? *(?:\r?\n *)?(?!TRECHO\b)[A-Z0-9-]+/g, ' ')
    .replace(/^ *(?:NOME|PASSAGEIRO|CPF|TELEFONE|E-MAIL) *:[^\r\n]*/gm, '');
  const passes = activePasses(normalized);
  if (passes) return passes;
  const lines = normalized.split(/[\r\n;]+/).map(line => line.trim().replace(/ +/g,' ')).filter(Boolean);
  if (/^\d{1,2}:\d{2} .*(?:%|\b[45]G\b|\bLTE\b)/.test(lines[0])) lines.shift();
  const confirmation = lines.findIndex(line => /\bCONFIRMACAO DO VOO\b/.test(line));
  if (confirmation >= 0 && !lines.slice(0,confirmation).some(line => tokens(line).flights.length)) {
    lines.splice(0,confirmation);
    const info = lines.findIndex(line => /\bINFORMACOES IMPORTANTES\b/.test(line));
    if (info > 0) lines.splice(info);
  }
  const header = resultsHeader(lines);
  const cards = [], gaps = [[]];
  let selectedFlight = '';
  for (const line of lines.slice(header ? header.last + 1 : 0)) {
    const part = tokens(line);
    // "IDA · LA…" is the summary of the selected card, not another leg.
    if (header && part.flights.length === 1 && !part.times.length && !part.dates.length
        && !part.airports.length && !part.blocked && /\bIDA\b/.test(line)
        && cards.some(card => card.flights.includes(part.flights[0]))) {
      selectedFlight = part.flights[0];
      continue;
    }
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
    let route = airports(i);
    if (header && !route.length) route = header.route;
    const days = new Set([...dates(i), ...(header?.dates || [])]);
    const clocks = times(i);
    if ((header && route.length && route.join() !== header.route.join())
        || route.length > 2 || (route.length === 2 && route[0] === route[1])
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
    const next = gaps[i+1][0];
    const counts = card.seats.length ? card.seats : next && !next.times.length && !next.airports.length && !next.dates.length ? next.seats : [];
    if (counts.length === 1) row.seats = counts[0];
    if (seen.has(key)) { skipped++; continue; }
    seen.add(key);
    rows.push(row);
  }
  // This is only a suggestion in the review form. The portal's confirmation
  // page precedes issuance and is never evidence of a reservation or boarding.
  const suggested = !skipped && rows.length === 1 && (
    (header && (selectedFlight === rows[0].flight || /\bSELECIONADO\b/.test(normalized)))
    || (/\bCONFIRMACAO DO VOO\b/.test(normalized) && /\bVOO DIRETO\b/.test(normalized)));
  return suggested ? { rows, skipped, suggested: true } : { rows, skipped };
}
