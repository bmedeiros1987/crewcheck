import { myCrewCareObservedStatus } from './myCrewCareObservedContract.mjs';

/**
 * Lê o texto que o tripulante copiou da página "Reservation" do MyCrewCare, aberta no navegador dele.
 * Não acessa o portal, não conhece sessão e não grava nada. Nome, telefone, endereço e Pairing ID são descartados.
 */
const SECTIONS = new Map([
  ['arriving flight', 'arrival'], ['transportation to hotel', 'toHotel'], ['hotel', 'hotel'],
  ['transportation to airport', 'toAirport'], ['departure flight', 'departure'],
]);
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const EMBEDDED_LABEL = /(phone|confirmation|check-in|check-out|pick-up time|transit time|pairing id)\s*:/i;
const LABEL = new RegExp('^' + EMBEDDED_LABEL.source, 'i');
const MAX_TEXT = 20_000;

function fail(code) { throw Object.assign(new Error(code), { code }); }

// Uma quebra de linha perdida na cópia pode juntar o telefone ou outro campo ao valor visível.
function displayValue(value) {
  if (EMBEDDED_LABEL.test(value)) fail('mycrewcare-text-ambiguous');
  return value;
}

function field(lines, label) {
  let value;
  for (const line of lines) {
    const match = LABEL.exec(line);
    if (!match || match[1].toLowerCase() !== label) continue;
    if (value !== undefined) fail('mycrewcare-text-ambiguous');
    value = line.slice(match[0].length).trim();
  }
  return value ?? '';
}

/** Data e hora impressas no portal. Sem fuso: a página não informa qual usa. */
function wall(value) {
  const match = /^(\d{1,2}) ([a-z]{3}) (\d{4}) ([01]\d|2[0-3]):([0-5]\d)$/i.exec(value);
  const month = match ? MONTHS.indexOf(match[2].toLowerCase()) + 1 : 0;
  if (!month) return '';
  const day = `${match[3]}-${String(month).padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  const date = new Date(`${day}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().startsWith(day) ? `${day}T${match[4]}:${match[5]}` : '';
}

function flight(lines) {
  const match = /^([A-Z]{3}) - Flight: ?(\w+) - (.+)$/.exec(lines?.[0] || '');
  const at = match ? wall(match[3]) : '';
  return at ? Object.freeze({ airport: match[1], number: match[2], wallDateTime: at }) : null;
}

function transport(lines) {
  if (!lines) return null;
  const pickupWallTime = field(lines, 'pick-up time');
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(pickupWallTime)) return null;
  const transit = /^(\d{1,3}) minutes?$/i.exec(field(lines, 'transit time'));
  const providerName = lines[0] && !LABEL.test(lines[0]) ? displayValue(lines[0]) : '';
  // O portal mostra só a hora do transfer; a data não é deduzida.
  return Object.freeze({ providerName, pickupWallTime, pickupDate: null, transitMinutes: transit ? Number(transit[1]) : null });
}

export function readMyCrewCareReservationText(text) {
  const source = String(text ?? '');
  if (source.length > MAX_TEXT) fail('mycrewcare-text-too-long');
  const lines = source.split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const sections = {};
  let reservation = false;
  let current = '';
  for (const line of lines) {
    if (line.toLowerCase() === 'reservation') {
      if (reservation) fail('mycrewcare-text-ambiguous');
      reservation = true;
      continue;
    }
    const section = SECTIONS.get(line.toLowerCase());
    if (section) {
      if (!reservation) fail('mycrewcare-text-not-reservation');
      // Duas reservas coladas juntas não são separadas por adivinhação.
      if (sections[section]) fail('mycrewcare-text-ambiguous');
      sections[section] = [];
      current = section;
    } else if (current) sections[current].push(line);
  }
  if (!sections.hotel) fail('mycrewcare-text-not-reservation');
  const hotelName = sections.hotel[0] && !LABEL.test(sections.hotel[0]) ? displayValue(sections.hotel[0]) : '';
  const confirmation = displayValue(field(sections.hotel, 'confirmation'));
  const checkIn = wall(field(sections.hotel, 'check-in')), checkOut = wall(field(sections.hotel, 'check-out'));
  if (!hotelName || !confirmation || !checkIn || !checkOut || checkOut <= checkIn) fail('mycrewcare-text-incomplete');
  const arrival = flight(sections.arrival), departure = flight(sections.departure);
  if (arrival && departure && arrival.airport !== departure.airport) fail('mycrewcare-text-ambiguous');
  // Use os IDs só para rejeitar blocos incompatíveis, sem devolvê-los ou inferir o titular.
  const arrivingPair = field(sections.arrival ?? [], 'pairing id');
  const departingPair = field(sections.departure ?? [], 'pairing id');
  if (arrivingPair && departingPair && arrivingPair !== departingPair) fail('mycrewcare-text-ambiguous');
  // O texto identifica a seção, mas não comprova o titular, a sessão ou a atualidade da reserva.
  return Object.freeze({
    operationalImportAllowed: false,
    airport: arrival?.airport || departure?.airport || '',
    hotelName, checkInWallDateTime: checkIn, checkOutWallDateTime: checkOut, timeZone: null,
    status: myCrewCareObservedStatus(confirmation),
    arrival, departure,
    transportToHotel: transport(sections.toHotel), transportToAirport: transport(sections.toAirport),
  });
}
