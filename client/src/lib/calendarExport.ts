import { requestBlobDownload } from './blobDownload';
import type { CrewRoster, RosterDay, FlightLeg } from './pdfParser';
import type { GymRecommendation } from './complianceEngine';
import type { RoutineSuggestion } from './routinePlanner';
import { radarAirportTimeZone } from '../../../shared/airport-timezones.mjs';
import { findRosterCodes, getRosterCodeDefinition, rosterCodeTitle } from './rosterCodes';

export type CalendarExportMode = 'all' | 'flights' | 'flights-rest' | 'duties' | 'rest' | 'gym' | 'routine';
export type CalendarTitleFormat = 'route-flight' | 'flight-route';

export interface CalendarExportOptions {
  mode?: CalendarExportMode;
  titleFormat?: CalendarTitleFormat;
  includeReminders?: boolean;
  flightReminderMinutes?: number[];
  dutyReminderMinutes?: number[];
  gymReminderMinutes?: number[];
  routineReminderMinutes?: number[];
  routineSuggestions?: RoutineSuggestion[];
  includeFinancialNotes?: boolean;
  /** v11.1.92: padrão limpo, sem criar compromissos separados para rotina/tripulação/check-in. */
  calendarStyle?: 'roster-cards' | 'legacy-detailed';
}


const DEFAULT_OPTIONS: Required<CalendarExportOptions> = {
  mode: 'all',
  titleFormat: 'route-flight',
  includeReminders: true,
  flightReminderMinutes: [120, 30],
  dutyReminderMinutes: [120, 30],
  gymReminderMinutes: [60],
  routineReminderMinutes: [60],
  routineSuggestions: [],
  includeFinancialNotes: false,
  calendarStyle: 'roster-cards',
};

const AIRPORT_META: Record<string, { city: string; airport?: string; timezone?: string }> = {
  BSB: { city: 'Brasília', airport: 'Brasília', timezone: 'America/Sao_Paulo' },
  GYN: { city: 'Goiânia', airport: 'Goiânia', timezone: 'America/Sao_Paulo' },
  GRU: { city: 'Guarulhos', airport: 'Guarulhos', timezone: 'America/Sao_Paulo' },
  CGH: { city: 'São Paulo', airport: 'Congonhas', timezone: 'America/Sao_Paulo' },
  VCP: { city: 'Campinas', airport: 'Viracopos', timezone: 'America/Sao_Paulo' },
  NAT: { city: 'Natal', airport: 'Natal', timezone: 'America/Fortaleza' },
  MCZ: { city: 'Maceió', airport: 'Maceió', timezone: 'America/Maceio' },
  FOR: { city: 'Fortaleza', airport: 'Fortaleza', timezone: 'America/Fortaleza' },
  CNF: { city: 'Belo Horizonte', airport: 'Confins', timezone: 'America/Sao_Paulo' },
  PMW: { city: 'Palmas', airport: 'Palmas', timezone: 'America/Araguaina' },
  FLN: { city: 'Florianópolis', airport: 'Florianópolis', timezone: 'America/Sao_Paulo' },
  MAB: { city: 'Marabá', airport: 'Marabá', timezone: 'America/Belem' },
  CPV: { city: 'Campina Grande', airport: 'Campina Grande', timezone: 'America/Fortaleza' },
  JPA: { city: 'João Pessoa', airport: 'João Pessoa', timezone: 'America/Fortaleza' },
  EZE: { city: 'Buenos Aires / Ezeiza', airport: 'Ezeiza', timezone: 'America/Argentina/Buenos_Aires' },
  VIX: { city: 'Vitória', airport: 'Vitória', timezone: 'America/Sao_Paulo' },
  SSA: { city: 'Salvador', airport: 'Salvador', timezone: 'America/Bahia' },
  GIG: { city: 'Rio de Janeiro', airport: 'Galeão', timezone: 'America/Sao_Paulo' },
  SDU: { city: 'Rio de Janeiro', airport: 'Santos Dumont', timezone: 'America/Sao_Paulo' },
  REC: { city: 'Recife', airport: 'Recife', timezone: 'America/Recife' },
  AJU: { city: 'Aracaju', airport: 'Aracaju', timezone: 'America/Maceio' },
  BEL: { city: 'Belém', airport: 'Belém', timezone: 'America/Belem' },
  SLZ: { city: 'São Luís', airport: 'São Luís', timezone: 'America/Fortaleza' },
  CGB: { city: 'Cuiabá', airport: 'Cuiabá', timezone: 'America/Cuiaba' },
  POA: { city: 'Porto Alegre', airport: 'Porto Alegre', timezone: 'America/Sao_Paulo' },
  CUR: { city: 'Curitiba', airport: 'Curitiba', timezone: 'America/Sao_Paulo' },
};

const CREWCONNECT_COLORS = {
  pairing: '#6f72c9',
  flight: '#9aa5df',
  positioning: '#858585',
  reserve: '#ea5038',
  standby: '#e74f37',
  training: '#ff7248',
  meeting: '#ff7a50',
  rest: '#67c58d',
  layover: '#52aaa0',
  routine: '#0e7490',
};

function pairingRoute(day: RosterDay): string {
  const legs = day.legs || [];
  if (!legs.length) return day.pairingCode || day.type || 'Programação';
  const points = [legs[0].origin];
  for (const leg of legs) {
    if (points[points.length - 1] !== leg.destination) points.push(leg.destination);
  }
  return points.join('-');
}

function buildPairingSummary(day: RosterDay): string {
  const report = pairingStartTime(day);
  const route = pairingRoute(day);
  return report ? `Apres. ${report} · ${route}` : route;
}

function buildDutyCalendarSummary(day: RosterDay): string {
  const start = day.dutyReport || '';
  const label = getDutySummary(day);
  return start ? `${start} · ${label}` : label;
}

function pairingStartTime(day: RosterDay): string {
  return day.dutyReport || day.legs?.[0]?.departureTime || '00:00';
}

function pairingEndTime(day: RosterDay): string {
  return day.dutyDebrief || day.legs?.[day.legs.length - 1]?.arrivalTime || pairingStartTime(day);
}

function pairingArrivesNextDay(day: RosterDay): boolean {
  return Boolean(day.isNextDay) || arrivesNextDay(pairingStartTime(day), pairingEndTime(day));
}

function dayHasPositioning(day: RosterDay): boolean {
  return Boolean(day.legs?.some((leg) => isPositioningLeg(leg)) || String(day.pairingCode || day.type || '').toUpperCase() === 'PS');
}

function calendarColorForFlightLeg(leg: FlightLeg): string {
  return isPositioningLeg(leg) ? CREWCONNECT_COLORS.positioning : CREWCONNECT_COLORS.flight;
}

function requiresScaleCheckin(day: RosterDay, base?: string): boolean {
  const text = `${day.type || ''} ${day.pairingCode || ''} ${day.rawText || ''}`.toUpperCase();
  const isReserve = /\b(ASB|RES|RESERVA|AIRPORT\s*STAND)\b/.test(text);
  if (isReserve) return true;
  const firstLeg = day.legs?.[0];
  const homeBase = String(base || day.base || '').toUpperCase();
  const startsAtBase = Boolean(firstLeg?.origin && homeBase && firstLeg.origin.toUpperCase() === homeBase);
  const hasPositioning = dayHasPositioning(day);
  const looksTraining = /\b(CBF|EMER|CRM|C\d{2,3}F|TREIN|TRAIN|CHECK|SIMULADOR|EAD)\b/.test(text);
  return Boolean(startsAtBase && hasPositioning && !looksTraining);
}


function financialCalendarNote(day: RosterDay, enabled?: boolean): string {
  if (!enabled) return '';
  const data: any = day as any;
  const pieces: string[] = [];
  const perDiem = Number(data.perDiemTotal ?? data.perDiemValue ?? data.perDiem ?? data.dailyTotal ?? data.dailyValue);
  const gains = Number(data.estimatedGains ?? data.gainsTotal ?? data.dayGains ?? data.salaryEstimate);
  if (Number.isFinite(perDiem) && perDiem > 0) pieces.push(`Diárias previstas: R$ ${perDiem.toFixed(2).replace('.', ',')}`);
  if (Number.isFinite(gains) && gains > 0) pieces.push(`Ganhos previstos: R$ ${gains.toFixed(2).replace('.', ',')}`);
  if (!pieces.length) return '';
  return ['','💰 Previsão CrewCheck', ...pieces, 'Valores estimados. Confirme sempre no demonstrativo oficial.'].join('\n');
}

function buildCheckinDescription(roster: CrewRoster, day: RosterDay): string {
  return [
    '✨ CrewCheck · lembrete premium',
    '',
    'Preencher o Formulário de Check-in da escala.',
    '',
    `Tripulante: ${titleCase(roster.crewName)}`,
    `Data: ${day.date}`,
    `Atividade: ${day.pairingCode || day.type || 'Programação'}`,
    day.dutyReport ? `Apresentação/Início: ${day.dutyReport}` : '',
    day.legs?.length ? `Rota: ${pairingRoute(day)}` : '',
    '',
    'Quando usar: reserva/ASB ou apresentação na base para voo extra/PS, exceto casos de treinamento.',
    '',
    '#CREWCHECK #CHECKIN_ESCALA',
  ].filter(Boolean).join('\n');
}

function addDisplayMinutes(time: string, minutesToAdd: number): string {
  const [h, m] = String(time || '').split(':').map(Number);
  if (!Number.isFinite(h)) return time || '00:15';
  const total = (((h * 60 + (Number.isFinite(m) ? m : 0) + minutesToAdd) % 1440) + 1440) % 1440;
  return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

export function generateICalendar(roster: CrewRoster, gymRecommendations?: GymRecommendation[], options?: CalendarExportOptions): string {
  const cfg = { ...DEFAULT_OPTIONS, ...(options || {}) };
  const now = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const monthStr = String(roster.month).padStart(2, '0');
  const uidBase = `crewcheck-${roster.year}-${monthStr}-${cfg.mode}-${stableRosterCalendarSuffix(roster)}@crewcheck.local`;
  const crewName = titleCase(roster.crewName);
  const calendarLabel = calendarModeLabel(cfg.mode);

  let ical = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//CrewCheck Premium//Roster Calendar//PT-BR',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'X-WR-TIMEZONE:America/Sao_Paulo',
    `X-WR-CALNAME:${escapeIcal(`CrewCheck · ${calendarLabel} · ${crewName} · ${monthName(roster.month)}/${roster.year}`)}`,
    `X-WR-CALDESC:${escapeIcal('Escala premium exportada pelo CrewCheck com rotas, horários locais, cidades, atividades e lembretes.')}`,
  ].join('\n') + '\n';

  roster.days.forEach((day, dayIndex) => {
    if (shouldExportFlights(cfg.mode) && day.legs && day.legs.length > 0) {
      const pairingUid = `${uidBase}-pairing-${dayIndex}`;
      const pairingEndNextDay = pairingArrivesNextDay(day);
      ical += buildEvent({
        uid: pairingUid,
        now,
        start: formatDateTimeForIcal(day.date, pairingStartTime(day)),
        end: formatDateTimeForIcal(day.date, pairingEndTime(day), pairingEndNextDay ? 1 : 0),
        startAirport: day.legs[0].origin,
        endAirport: day.legs[day.legs.length - 1].destination,
        summary: buildPairingSummary(day),
        description: buildPairingDescription(roster, day, pairingEndNextDay) + financialCalendarNote(day, cfg.includeFinancialNotes),
        location: buildPairingLocation(day),
        categories: dayHasPositioning(day) ? 'CrewCheck,Pairing,Positioning' : 'CrewCheck,Pairing',
        transparency: 'OPAQUE',
        alarms: cfg.includeReminders ? cfg.flightReminderMinutes : [],
        color: dayHasPositioning(day) ? CREWCONNECT_COLORS.positioning : CREWCONNECT_COLORS.pairing,
      });

      if (shouldExportDetailedLegs(cfg.mode, cfg.calendarStyle)) day.legs.forEach((leg, legIndex) => {
        const uid = `${uidBase}-flight-${dayIndex}-${legIndex}`;
        const endNextDay = Boolean(leg.isNextDay) || arrivesNextDay(leg.departureTime, leg.arrivalTime);

        ical += buildEvent({
          uid,
          now,
          start: formatDateTimeForIcal(day.date, leg.departureTime),
          end: formatDateTimeForIcal(day.date, leg.arrivalTime, endNextDay ? 1 : 0),
          startAirport: leg.origin,
          endAirport: leg.destination,
          summary: buildFlightSummary(leg, cfg.titleFormat, legIndex === 0 ? pairingStartTime(day) : ''),
          description: buildFlightDescription(roster, day, leg, endNextDay) + financialCalendarNote(day, cfg.includeFinancialNotes),
          location: buildFlightLocation(leg),
          categories: isPositioningLeg(leg) ? 'CrewCheck,Flight,Positioning' : 'CrewCheck,Flight',
          transparency: 'OPAQUE',
          alarms: cfg.includeReminders ? cfg.flightReminderMinutes : [],
          color: calendarColorForFlightLeg(leg),
        });
      });

      if (shouldExportCheckin(cfg.mode, cfg.calendarStyle) && requiresScaleCheckin(day, roster.base)) {
        const checkinStart = pairingStartTime(day);
        ical += buildEvent({
          uid: `${uidBase}-checkin-flight-${dayIndex}`,
          now,
          start: formatDateTimeForIcal(day.date, checkinStart),
          end: formatDateTimeForIcal(day.date, addDisplayMinutes(checkinStart, 15)),
          startAirport: day.legs[0].origin,
          summary: 'Check-in escala',
          description: buildCheckinDescription(roster, day),
          location: `${roster.base || day.legs?.[0]?.origin || 'Base'} · Formulário de Check-in da escala`,
          categories: 'CrewCheck,Checkin,Form',
          transparency: 'TRANSPARENT',
          alarms: cfg.includeReminders ? [120, 30, 5] : [],
          color: '#facc15',
        });
      }
    }

    if (shouldExportDuties(cfg.mode) && day.dutyReport && day.dutyDebrief && !isUnreliableZeroDuty(day) && !isRestDay(day) && (!day.legs || day.legs.length === 0)) {
      const uid = `${uidBase}-duty-${dayIndex}`;
      const endNextDay = Boolean(day.isNextDay) || arrivesNextDay(day.dutyReport, day.dutyDebrief);
      ical += buildEvent({
        uid,
        now,
        start: formatDateTimeForIcal(day.date, day.dutyReport),
        end: formatDateTimeForIcal(day.date, day.dutyDebrief, endNextDay ? 1 : 0),
        startAirport: day.base,
        summary: buildDutyCalendarSummary(day),
        description: buildDutyDescription(roster, day, endNextDay) + financialCalendarNote(day, cfg.includeFinancialNotes),
        location: buildDutyLocation(day),
        categories: 'CrewCheck,Duty',
        transparency: 'OPAQUE',
        alarms: cfg.includeReminders ? cfg.dutyReminderMinutes : [],
        color: calendarColorForDay(day),
      });

      if (shouldExportCheckin(cfg.mode, cfg.calendarStyle) && requiresScaleCheckin(day, roster.base)) {
        ical += buildEvent({
          uid: `${uidBase}-checkin-duty-${dayIndex}`,
          now,
          start: formatDateTimeForIcal(day.date, day.dutyReport),
          end: formatDateTimeForIcal(day.date, addDisplayMinutes(day.dutyReport, 15)),
          startAirport: day.base,
          summary: 'Check-in escala',
          description: buildCheckinDescription(roster, day),
          location: `${roster.base || day.base || 'Base'} · Formulário de Check-in da escala`,
          categories: 'CrewCheck,Checkin,Form',
          transparency: 'TRANSPARENT',
          alarms: cfg.includeReminders ? [120, 30, 5] : [],
          color: '#facc15',
        });
      }
    }

    if (shouldExportRest(cfg.mode) && isRestDay(day)) {
      const uid = `${uidBase}-rest-${dayIndex}`;
      ical += buildAllDayEvent({
        uid,
        now,
        date: day.date,
        summary: getRestSummary(day),
        description: buildRestDescription(roster, day),
        categories: day.type === 'LAYOVER' ? 'CrewCheck,Layover' : 'CrewCheck,Rest',
        color: calendarColorForDay(day),
      });
    }

    // Published standby/reserve whose clocks could not be attributed (no station): kept as a tentative
    // day marker, never an invented start/end, a 24 h duty or blocked time. Same UID as the timed duty
    // event would have, so a later export with confirmed times updates it.
    if (shouldExportDuties(cfg.mode) && hasUnresolvedActivityWindow(day)) {
      ical += buildAllDayEvent({
        uid: `${uidBase}-duty-${dayIndex}`,
        now,
        date: day.date,
        summary: `${getDutySummary(day)} · horário pendente`,
        description: 'Marcador do dia, não jornada de 24 h nem horário confirmado: os horários publicados sem estação não permitem atribuir início e fim. Programação publicada no mesmo dia mantém seus horários. Confira a escala oficial.',
        categories: 'CrewCheck,Duty,Pending',
        color: calendarColorForDay(day),
        pending: true,
      });
    }
  });

  if (shouldExportGym(cfg.mode) && gymRecommendations?.length) {
    gymRecommendations.forEach((gym, index) => {
      ical += buildEvent({
        uid: `${uidBase}-gym-${index}`,
        now,
        start: formatDateTimeForIcal(gym.date, gym.startTime),
        end: formatDateTimeForIcal(gym.date, gym.endTime),
        summary: gym.priority === 'high' ? 'Academia · Treino recomendado' : gym.priority === 'medium' ? 'Academia · Treino moderado' : 'Academia · Recuperação ativa',
        description: [
          'Plano de condicionamento sugerido pelo CrewCheck.',
          '',
          `Prioridade: ${gym.priority === 'high' ? 'Alta' : gym.priority === 'medium' ? 'Média' : 'Leve'}`,
          `Janela sugerida: ${gym.suggestedTime}`,
          `Recomendação: ${gym.reason}`,
          '',
          'Sugestão: ajuste intensidade conforme sono, hidratação, alimentação e fadiga percebida.',
        ].join('\n'),
        location: 'Academia',
        categories: 'CrewCheck,Gym',
        transparency: 'TRANSPARENT',
        alarms: cfg.includeReminders ? cfg.gymReminderMinutes : [],
      });
    });
  }

  if (shouldExportRoutine(cfg.mode) && cfg.routineSuggestions?.length) {
    cfg.routineSuggestions.forEach((item, index) => {
      const recovery = item.category === 'recovery';
      const meal = item.category === 'meal';
      ical += buildEvent({
        uid: `${uidBase}-${meal ? 'meal' : recovery ? 'recovery' : 'routine'}-${index}`,
        now,
        start: formatDateTimeForIcal(item.date, item.startTime),
        end: formatDateTimeForIcal(item.date, item.endTime),
        summary: `${meal ? 'Alimentação' : recovery ? 'Recuperação' : 'Rotina'} · ${item.activityName}`,
        description: [
          meal ? 'Janela de alimentação/diária protegida pelo CrewCheck.' : recovery ? 'Janela de descanso/recuperação sugerida pelo CrewCheck.' : 'Rotina inteligente sugerida pelo CrewCheck.',
          '',
          `Tipo: ${recovery ? 'recuperação' : item.activityType}`,
          meal ? 'Tipo: alimentação/diária' : recovery ? 'Intensidade: baixa/protetiva' : `Intensidade: ${item.intensity}`,
          meal ? 'Adequação: janela protegida de alimentação' : recovery ? 'Adequação: proteção de sono e recuperação' : `Adequação: ${item.suitability} (${item.score}/100)`,
          `Motivo: ${item.reason}`,
          `${recovery ? 'Orientação' : 'Cuidado'}: ${item.caution}`,
        ].join('\n'),
        location: item.activityName,
        categories: meal ? 'CrewCheck,Meal' : recovery ? 'CrewCheck,Recovery' : 'CrewCheck,Routine',
        transparency: 'TRANSPARENT',
        alarms: cfg.includeReminders ? cfg.routineReminderMinutes : [],
        color: meal ? '#f59e0b' : recovery ? '#7c3aed' : ['musculacao','corrida','caminhada','crossfit'].includes(item.activityType) ? '#22c55e' : '#0f8d96',
      });
    });
  }

  return `${ical}END:VCALENDAR`;
}

function isPositioningLeg(leg: FlightLeg): boolean {
  return String(leg.workType || '').toUpperCase() === 'PS';
}

function calendarColorForDay(day: RosterDay): string {
  if (day.legs?.length) return dayHasPositioning(day) ? CREWCONNECT_COLORS.positioning : CREWCONNECT_COLORS.pairing;
  const code = getRosterCodeDefinition(day.pairingCode)?.code || findRosterCodes(`${day.pairingCode || ''} ${day.type || ''} ${day.rawText || ''}`)[0] || day.type;
  const category = getRosterCodeDefinition(code)?.category;
  if (category === 'DAY_OFF') return CREWCONNECT_COLORS.rest;
  if (category === 'SIMULATOR' || category === 'GROUND_DUTY') return CREWCONNECT_COLORS.training;
  if (category === 'TRANSPORT') return CREWCONNECT_COLORS.positioning;
  if (category === 'RESERVE') return CREWCONNECT_COLORS.reserve;
  if (category === 'STANDBY' || category === 'DAY_MARKER') return CREWCONNECT_COLORS.standby;
  if (category === 'MEETING' || category === 'MEDICAL') return CREWCONNECT_COLORS.meeting;
  if (day.type === 'LAYOVER') return CREWCONNECT_COLORS.layover;
  return CREWCONNECT_COLORS.routine;
}

const DEFAULT_TIME_ZONE = 'America/Sao_Paulo';

function publishedTimeZone(airport?: string): string {
  return radarAirportTimeZone(airport);
}

/** A calendar event needs some zone; an unreviewed airport is said in the description. */
function eventTimeZone(airport?: string): string {
  return publishedTimeZone(airport) || DEFAULT_TIME_ZONE;
}

function timeZoneLine(time: string, airport: string): string {
  const zone = publishedTimeZone(airport);
  return zone ? `  ${time} ${zone}` : `  ${time} hora local publicada · fuso de ${airport || 'aeroporto não informado'} não confirmado`;
}

function buildEvent(args: {
  uid: string;
  now: string;
  start: string;
  end: string;
  summary: string;
  description: string;
  location?: string;
  categories: string;
  transparency: 'OPAQUE' | 'TRANSPARENT';
  alarms?: number[];
  color?: string;
  /** Airports whose local clocks were published for the start and the end. */
  startAirport?: string;
  endAirport?: string;
}): string {
  const alarmBlock = (args.alarms || []).map((minutes) => buildAlarm(minutes)).join('');
  const colorLine = args.color ? `COLOR:${args.color}\nX-APPLE-CALENDAR-COLOR:${args.color}\n` : '';
  return `BEGIN:VEVENT\nUID:${args.uid}\nDTSTAMP:${args.now}\n${colorLine}DTSTART;TZID=${eventTimeZone(args.startAirport)}:${args.start}\nDTEND;TZID=${eventTimeZone(args.endAirport || args.startAirport)}:${args.end}\nSUMMARY:${escapeIcal(args.summary)}\nDESCRIPTION:${escapeIcal(args.description)}\nLOCATION:${escapeIcal(args.location || '')}\nCATEGORIES:${escapeIcal(args.categories)}\nSTATUS:CONFIRMED\nTRANSP:${args.transparency}\nX-MICROSOFT-CDO-BUSYSTATUS:${args.transparency === 'OPAQUE' ? 'BUSY' : 'FREE'}\n${alarmBlock}END:VEVENT\n`;
}

function buildAlarm(minutesBefore: number): string {
  return `BEGIN:VALARM\nACTION:DISPLAY\nDESCRIPTION:${escapeIcal('Lembrete CrewCheck')}\nTRIGGER:-PT${Math.max(1, Math.round(minutesBefore))}M\nEND:VALARM\n`;
}

function buildAllDayEvent(args: {
  uid: string;
  now: string;
  date: string;
  summary: string;
  description: string;
  categories: string;
  color?: string;
  /** Unconfirmed availability: tentative, neither confirmed busy nor declared free. */
  pending?: boolean;
}): string {
  const start = formatDateForIcal(args.date);
  const end = formatDateForIcal(args.date, 1);
  const colorLine = args.color ? `COLOR:${args.color}\nX-APPLE-CALENDAR-COLOR:${args.color}\n` : '';
  const availability = args.pending ? 'STATUS:TENTATIVE\nTRANSP:TRANSPARENT\nX-MICROSOFT-CDO-BUSYSTATUS:TENTATIVE' : 'STATUS:CONFIRMED\nTRANSP:TRANSPARENT\nX-MICROSOFT-CDO-BUSYSTATUS:FREE';
  return `BEGIN:VEVENT\nUID:${args.uid}\nDTSTAMP:${args.now}\n${colorLine}DTSTART;VALUE=DATE:${start}\nDTEND;VALUE=DATE:${end}\nSUMMARY:${escapeIcal(args.summary)}\nDESCRIPTION:${escapeIcal(args.description)}\nCATEGORIES:${escapeIcal(args.categories)}\n${availability}\nEND:VEVENT\n`;
}

function buildPairingDescription(roster: CrewRoster, day: RosterDay, endNextDay: boolean): string {
  const route = pairingRoute(day);
  const legs = day.legs || [];
  const origin = legs[0]?.origin || '', destination = legs[legs.length - 1]?.destination || '';
  return [
    route,
    '',
    `Apresentação: ${pairingStartTime(day)} LOCAL`,
    '',
    'C/I:',
    `  ${toUtcLabel(day.date, pairingStartTime(day), origin)} (${pairingStartTime(day)} LOCAL)`,
    timeZoneLine(pairingStartTime(day), origin),
    'C/O:',
    `  ${toUtcLabel(day.date, pairingEndTime(day), destination, endNextDay ? 1 : 0)} (${pairingEndTime(day)} LOCAL${endNextDay ? ' +1' : ''})`,
    timeZoneLine(pairingEndTime(day), destination),
    '-----------',
    '',
    'Voos:',
    ...legs.map((leg) => `  ${leg.flightNumber}: ${leg.origin}-${leg.destination} ${leg.departureTime}–${leg.arrivalTime}${leg.isNextDay ? ' (+1)' : ''}${leg.aircraftType ? ` · Aircraft: ${leg.aircraftType}` : ''}${isPositioningLeg(leg) ? ' · PS/Extra' : ''}`),
    '',
    ...buildCrewDescriptionLines(roster, legs[0] || ({} as FlightLeg)),
    '',
    `Crew: (${roster.crewId || 'sem BP'}) ${titleCase(roster.crewName)}`,
    `Base: ${roster.base} · ${cityOnly(roster.base)}`,
    'Notes:',
    `  Aircraft: ${Array.from(new Set(legs.map((leg) => leg.aircraftType).filter(Boolean))).join(', ') || 'não informado'}`,
    '#CREWCHECK',
  ].filter(Boolean).join('\n');
}

function buildPairingLocation(day: RosterDay): string {
  const legs = day.legs || [];
  if (!legs.length) return buildDutyLocation(day);
  return `${airportLabel(legs[0].origin)} → ${airportLabel(legs[legs.length - 1].destination)}`;
}

function buildFlightSummary(leg: FlightLeg, format: CalendarTitleFormat, presentationTime = ''): string {
  const route = `${leg.origin}-${leg.destination}`;
  const prefix = isPositioningLeg(leg) ? '🧍 EXTRA · ' : '';
  const base = format === 'flight-route' ? `${leg.flightNumber} · ${route}` : `${route} · ${leg.flightNumber}`;
  return prefix + (presentationTime ? `Apres. ${presentationTime} · ${base}` : base);
}

function buildFlightDescription(roster: CrewRoster, day: RosterDay, leg: FlightLeg, endNextDay: boolean): string {
  const workType = translateWorkType(leg.workType || 'OP');
  return [
    `${leg.flightNumber}: ${leg.origin}-${leg.destination}`,
    day.dutyReport ? `Apresentação da jornada: ${day.dutyReport} LOCAL` : '',
    '',
    `${leg.origin}:`,
    `  ${toUtcLabel(day.date, leg.departureTime, leg.origin)} (${leg.departureTime} LOCAL)`,
    timeZoneLine(leg.departureTime, leg.origin),
    `${leg.destination}:`,
    `  ${toUtcLabel(day.date, leg.arrivalTime, leg.destination, endNextDay ? 1 : 0)} (${leg.arrivalTime} LOCAL${endNextDay ? ' +1' : ''})`,
    timeZoneLine(leg.arrivalTime, leg.destination),
    '',
    ...buildCrewDescriptionLines(roster, leg),
    '',
    'Notes:',
    leg.aircraftType ? `  Aircraft: ${leg.aircraftType}` : '',
    isPositioningLeg(leg) ? '  Work type: PS / Voo extra / passageiro' : `  Work type: ${workType}`,
    day.dutyReport ? `  Pairing C/I: ${day.dutyReport}` : '',
    day.dutyDebrief ? `  Pairing C/O: ${day.dutyDebrief}${day.isNextDay ? ' (+1)' : ''}` : '',
    '#CREWCHECK',
  ].filter(Boolean).join('\n');
}


function buildCrewDescriptionLines(roster: CrewRoster, leg: FlightLeg): string[] {
  const crew = Array.isArray(leg.crew) ? leg.crew : [];
  if (!crew.length) return ['Tripulação: não informada no PDF/exportação.'];
  const lead = leg.ccmLead;
  const current = crew.find((member: any) => Boolean(member.isCurrentCrew));
  const ccmStatus = leg.ccmBonusStatus === 'confirmed'
    ? 'Gratificação CCM: aplicável ao tripulante da escala (primeiro CCM listado).'
    : leg.ccmBonusStatus === 'not_applicable'
      ? 'Gratificação CCM: não aplicável ao tripulante da escala (outro CCM aparece antes).'
      : 'Gratificação CCM: pendente de confirmação.';
  return [
    '',
    'Tripulação do voo:',
    ...crew.map((member: any) => `${member.role}: ${titleCase(String(member.name || ''))}${member.isCurrentCrew ? ' (você)' : ''}`),
    lead ? `Chefe efetivo: ${titleCase(lead.name)} (primeiro CCM listado)` : 'Chefe efetivo: não identificado',
    current ? `Seu registro na tripulação: ${current.role} · ${titleCase(current.name)}` : `Tripulante da escala: ${titleCase(roster.crewName)}`,
    ccmStatus,
  ];
}

function buildFlightLocation(leg: FlightLeg): string {
  return `${airportLabel(leg.origin)} → ${airportLabel(leg.destination)}`;
}

function buildDutyDescription(roster: CrewRoster, day: RosterDay, endNextDay: boolean): string {
  const activity = translateDutyType(day);
  return [
    activity,
    '',
    `Data: ${displayDate(day.date)}`,
    `Horário: ${day.dutyReport} → ${day.dutyDebrief}${endNextDay ? ' (+1)' : ''}`,
    `Local: ${buildDutyLocation(day)}`,
    day.dutyHours != null ? `Jornada estimada: ${formatDecimalHours(day.dutyHours)}` : '',
    day.pairingCode ? `Código/programação: ${day.pairingCode}` : '',
    '',
    `Crew: (${roster.crewId || 'sem BP'}) ${titleCase(roster.crewName)}`,
    `Base: ${roster.base} · ${cityOnly(roster.base)}`,
    `Função: ${roster.rank || 'Tripulante'}`,
    '#CREWCHECK',
  ].filter(Boolean).join('\n');
}

function buildDutyLocation(day: RosterDay): string {
  if (day.type === 'ASB') return `${day.base} · ${cityOnly(day.base)} · Airport Stand By`;
  if (day.type === 'HSB' || day.type === 'HSBE') return `${day.base} · ${cityOnly(day.base)} · Home Stand By`;
  if (/^C\d{2,3}F$/i.test(day.pairingCode || '') || /\bC\d{2,3}F\b/i.test(day.rawText || '')) return `${day.base} · ${cityOnly(day.base)} · Centro de treinamento / check`;
  const rosterCode = getRosterCode(day);
  if (rosterCode === 'NS' || rosterCode === 'NSJ' || (rosterCode.endsWith('J') && rosterCode !== 'IJ')) return `${day.base} · ${cityOnly(day.base)} · Justificativa / não comparecimento`;
  if (rosterCode === 'IJ') return `${day.base} · ${cityOnly(day.base)} · Interrupção de jornada`;
  if (rosterCode === 'DM') return `${day.base} · ${cityOnly(day.base)} · Dispensa médica`;
  return `${day.base} · ${cityOnly(day.base)}`;
}

function publishedRestCode(day: RosterDay): string {
  if (day.type !== 'DO') return '';
  const code = String(day.pairingCode || '').trim().toUpperCase();
  if (code === 'OFF' || code === 'VC') return code;
  return /^D[A-Z]+$/.test(code) && code !== 'DO' && getRosterCodeDefinition(code)?.category === 'DAY_OFF' ? code : '';
}

function getRestSummary(day: RosterDay): string {
  if (day.type === 'LAYOVER') return `Inativo / pernoite${day.hotel ? ` · ${day.hotel}` : ''}`;
  // The parser keeps the published code and uses DO as the generic type.
  const code = publishedRestCode(day);
  if (code === 'VC') return 'VC · Férias';
  if (day.type === 'OFF' || code === 'OFF') return 'OFF · Extensão do descanso';
  if (code) return `${code} · Folga`;
  if (day.type === 'DOF') return 'DOF · Folga';
  if (day.type === 'DR') return 'DR · Descanso regulamentar';
  return 'DO · Folga';
}

function buildRestDescription(roster: CrewRoster, day: RosterDay): string {
  return [
    day.type === 'LAYOVER'
      ? 'Dia tratado como inativo / pernoite entre programações, sem apontamento automático de irregularidade.'
      : publishedRestCode(day) === 'VC'
        ? 'Férias registradas na escala (VC).'
        : explainRestType((publishedRestCode(day) || day.type) as RosterDay['type']),
    '',
    `Data: ${displayDate(day.date)}`,
    day.type === 'LAYOVER' ? `Local: ${day.hotel || cityOnly(day.base)}` : `Base: ${roster.base} · ${cityOnly(roster.base)}`,
    `Crew: (${roster.crewId || 'sem BP'}) ${titleCase(roster.crewName)}`,
    '#CREWCHECK',
  ].filter(Boolean).join('\n');
}

function getDutySummary(day: RosterDay): string {
  if (day.type === 'HSB') return 'HSB · Home Stand By';
  if (day.type === 'HSBE') return 'HSBE · Home Stand By Extra';
  if (day.type === 'ASB') return 'ASB · Airport Stand By';
  if (/^C\d{2,3}F$/i.test(day.pairingCode || '') || /\bC\d{2,3}F\b/i.test(day.rawText || '')) return `${day.pairingCode || 'C32F'} · Check de competência A32F`;
  if (day.pairingCode === 'CBF') return 'CBF · EAD - Combate ao Fogo';
  if (day.pairingCode === 'EMER') return 'EMER · EAD - Emergências Gerais';
  if (day.pairingCode === 'MT') return 'MT · Meeting / reunião operacional';
  const rosterCode = getRosterCode(day);
  if (rosterCode === 'NS') return 'NS · Não comparecimento';
  if (rosterCode === 'NSJ') return 'NSJ · Não comparecimento justificado';
  if (rosterCode.endsWith('J') && rosterCode !== 'IJ') return `${rosterCode} · Justificado`;
  if (rosterCode === 'IJ') return 'IJ · Interrupção de jornada';
  if (rosterCode === 'DM') return 'DM · Dispensa médica';
  if (day.type === 'CRM') return 'CRM · Corporate Resource Management';
  if (day.type === 'OTHER' && day.pairingCode) return `${day.pairingCode} · Atividade programada`;
  return `${day.type} · Atividade`;
}

function isUnreliableZeroDuty(day: RosterDay): boolean {
  const code = String(day.pairingCode || day.type || '').toUpperCase();
  return /^(HSB|HSBE|ASB|RES)$/.test(code) && Boolean(day.dutyReport) && day.dutyReport === day.dutyDebrief;
}

function isRestDay(day: RosterDay): boolean {
  return ['OFF', 'DO', 'DOF', 'DR', 'LAYOVER'].includes(day.type) || getRosterCodeDefinition(day.pairingCode || '')?.category === 'DAY_OFF';
}

function shouldExportFlights(mode: CalendarExportMode): boolean {
  return mode === 'all' || mode === 'flights' || mode === 'flights-rest';
}

function shouldExportDetailedLegs(mode: CalendarExportMode, style?: CalendarExportOptions['calendarStyle']): boolean {
  // v11.1.92: por padrão o Google/ICS fica igual à tela de Escala: um evento principal por programação.
  // Voos individuais, check-in, rotina e tripulação entram na descrição do card principal, sem poluir o calendário.
  if (style === 'legacy-detailed') return mode === 'all' || mode === 'flights';
  return mode === 'flights';
}

function shouldExportCheckin(mode: CalendarExportMode, style?: CalendarExportOptions['calendarStyle']): boolean {
  return style === 'legacy-detailed' && (mode === 'all' || mode === 'flights' || mode === 'duties');
}

function hasUnresolvedActivityWindow(day: RosterDay): boolean {
  return (!day.dutyReport || !day.dutyDebrief) && (day.dutyReportSource === 'unknown' || day.dutyDebriefSource === 'unknown') && !day.legs?.length;
}

function shouldExportDuties(mode: CalendarExportMode): boolean {
  return mode === 'all' || mode === 'duties';
}

function shouldExportRest(mode: CalendarExportMode): boolean {
  return mode === 'all' || mode === 'rest' || mode === 'flights-rest';
}

function shouldExportGym(mode: CalendarExportMode): boolean {
  return mode === 'gym';
}

function shouldExportRoutine(mode: CalendarExportMode): boolean {
  return mode === 'routine';
}

function calendarModeLabel(mode: CalendarExportMode): string {
  if (mode === 'flights') return 'Voos detalhados';
  if (mode === 'flights-rest') return 'Voos + folgas';
  if (mode === 'duties') return 'Atividades';
  if (mode === 'rest') return 'Folgas e repousos';
  if (mode === 'gym') return 'Academia';
  if (mode === 'routine') return 'Rotina inteligente';
  return 'Escala limpa';
}

function stableRosterCalendarSuffix(roster: CrewRoster): string {
  const days = Array.isArray(roster.days) ? roster.days : [];
  const first = days[0]?.date || 'sem-data';
  const last = days[days.length - 1]?.date || first;
  const seed = `${roster.crewId || roster.crewName || 'crew'}|${roster.base || ''}|${roster.year}-${roster.month}|${days.length}|${first}|${last}`;
  let hash = 0;
  for (let index = 0; index < seed.length; index += 1) hash = ((hash << 5) - hash + seed.charCodeAt(index)) | 0;
  return Math.abs(hash).toString(36);
}

function arrivesNextDay(start: string, end: string): boolean {
  return minutesOfDay(end) <= minutesOfDay(start);
}

function minutesOfDay(time: string): number {
  const [hour, minute] = time.replace('(+1)', '').split(':').map(Number);
  return hour * 60 + minute;
}

function isValidDate(value: Date): boolean {
  return value instanceof Date && Number.isFinite(value.getTime());
}

function parseDate(dateStr: string, fallback = new Date()): Date {
  const raw = String(dateStr || '').trim();
  const safeFallback = isValidDate(fallback) ? fallback : new Date();
  if (!raw) return safeFallback;
  const iso = raw.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) {
    const date = new Date(Number(iso[1]), Number(iso[2]) - 1, Number(iso[3]), 12, 0, 0, 0);
    return isValidDate(date) ? date : safeFallback;
  }
  const br = raw.match(/^(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2,4}))?/);
  if (br) {
    const yearRaw = br[3] ? Number(br[3]) : safeFallback.getFullYear();
    const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
    const date = new Date(year, Number(br[2]) - 1, Number(br[1]), 12, 0, 0, 0);
    return isValidDate(date) ? date : safeFallback;
  }
  const monthMap: Record<string, number> = { JAN: 1, JANEIRO: 1, FEV: 2, FEVEREIRO: 2, MAR: 3, MARCO: 3, MARÇO: 3, ABR: 4, ABRIL: 4, MAI: 5, MAIO: 5, JUN: 6, JUNHO: 6, JUL: 7, JULHO: 7, AGO: 8, AGOSTO: 8, SET: 9, SETEMBRO: 9, OUT: 10, OUTUBRO: 10, NOV: 11, NOVEMBRO: 11, DEZ: 12, DEZEMBRO: 12 };
  const normalized = raw.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
  const textual = normalized.match(/(?:DOM|SEG|TER|QUA|QUI|SEX|SAB)?\s*(\d{1,2})\s+([A-Z]{3,9})(?:\s+(\d{4}))?/);
  if (textual) {
    const month = monthMap[textual[2]];
    const year = textual[3] ? Number(textual[3]) : safeFallback.getFullYear();
    if (month) {
      const date = new Date(year, month - 1, Number(textual[1]), 12, 0, 0, 0);
      return isValidDate(date) ? date : safeFallback;
    }
  }
  const parsed = new Date(raw);
  return isValidDate(parsed) ? parsed : safeFallback;
}

function formatDateForIcal(dateStr: string, addDays = 0): string {
  const date = parseDate(dateStr);
  date.setDate(date.getDate() + addDays);
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}`;
}

function formatDateTimeForIcal(dateStr: string, timeStr: string, addDays = 0): string {
  const date = parseDate(dateStr);
  date.setDate(date.getDate() + addDays);
  const [hours, minutes] = timeStr.replace('(+1)', '').split(':').map(Number);
  date.setHours(Number.isFinite(hours) ? hours : 0, Number.isFinite(minutes) ? minutes : 0, 0, 0);
  return `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}T${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}00`;
}

function escapeIcal(value: string): string {
  return value
    .replace(/\\/g, '\\\\')
    .replace(/\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function airportLabel(code: string): string {
  const meta = AIRPORT_META[code];
  if (!meta) return code;
  return `${code} · ${meta.city}`;
}

function cityOnly(code: string): string {
  return AIRPORT_META[code]?.city || code;
}

function monthName(month: number): string {
  return ['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'][month - 1] || String(month);
}

function displayDate(dateStr: string): string {
  const date = parseDate(dateStr);
  return date.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' });
}

function toUtcLabel(dateStr: string, timeStr: string, airport: string, addDays = 0): string {
  const zone = publishedTimeZone(airport);
  const match = String(timeStr || '').match(/^(\d{1,2}):(\d{2})/);
  if (!zone || !match) return 'UTC não confirmado';
  // The published clock belongs to the airport, never to the device's zone.
  const date = parseDate(dateStr);
  const wall = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate() + addDays, Number(match[1]), Number(match[2]));
  const offset = (instant: number) => {
    const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' }).formatToParts(instant).map((part) => [part.type, Number(part.value)]));
    return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - instant;
  };
  const instant = wall - offset(wall - offset(wall));
  return `${new Date(instant).toISOString().slice(11, 16)} UTC`;
}

function formatDecimalHours(value: number): string {
  const totalMinutes = Math.round(value * 60);
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
}

function translateWorkType(type: string): string {
  const normalized = (type || '').toUpperCase();
  if (normalized === 'OP') return 'Operacional';
  if (normalized === 'PS') return 'Posicionamento';
  if (normalized === 'DH') return 'Deadhead / deslocamento';
  return normalized || 'Operacional';
}

function getRosterCode(day: RosterDay): string {
  const source = `${day.pairingCode || ''} ${day.type || ''} ${day.rawText || ''}`.toUpperCase();
  return source.match(/\b(NSJ|IJ|NS|DM|[A-Z]{1,4}J)\b/)?.[1] || '';
}

function translateDutyType(day: RosterDay): string {
  if (day.type === 'ASB') return 'ASB · Airport Stand By';
  if (day.type === 'HSB') return 'HSB · Home Stand By';
  if (day.type === 'HSBE') return 'HSBE · Home Stand By Extra';
  if (/^C\d{2,3}F$/i.test(day.pairingCode || '') || /\bC\d{2,3}F\b/i.test(day.rawText || '')) return 'C32F · Check de competência A32F';
  if (day.pairingCode === 'CBF') return 'CBF · EAD - Combate ao Fogo';
  if (day.pairingCode === 'EMER') return 'EMER · EAD - Emergências Gerais';
  if (day.pairingCode === 'MT') return 'MT · Meeting / reunião operacional';
  const rosterCode = getRosterCode(day);
  if (rosterCode === 'NS') return 'NS · Não comparecimento';
  if (rosterCode === 'NSJ') return 'NSJ · Não comparecimento justificado';
  if (rosterCode.endsWith('J') && rosterCode !== 'IJ') return `${rosterCode} · Justificado`;
  if (rosterCode === 'IJ') return 'IJ · Interrupção de jornada';
  if (rosterCode === 'DM') return 'DM · Dispensa médica';
  if (day.type === 'CRM') return 'CRM · Corporate Resource Management';
  return day.pairingCode || day.type;
}

function explainRestType(type: RosterDay['type']): string {
  if (type === 'DO') return 'Folga formal registrada na escala (DO).';
  if (type === 'DOF') return 'Folga formal registrada na escala (DOF).';
  if (type === 'DR') return 'Descanso regulamentar registrado na escala (DR).';
  if (type === 'OFF') return 'Extensão do descanso registrada na escala (OFF).';
  return `Dia de descanso registrado como ${type}.`;
}

function titleCase(value: string): string {
  return value
    .toLowerCase()
    .split(' ')
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

export function downloadCalendarFile(ical: string, filename: string = 'crew-roster.ics'): void {
  requestBlobDownload(new Blob([ical], { type: 'text/calendar;charset=utf-8' }), filename);
}
