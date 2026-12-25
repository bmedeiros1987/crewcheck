/** Saída de casa para pegar o voo que leva até a apresentação fora da base. */
export const FLIGHT_CHECK_IN_MINUTES = 60;

/** Sem consultar rota paga: distância em linha reta, ruas ~35% mais longas, 35 km/h e 10 min de folga. */
export function estimatedGroundMinutes(distanceKm: number | null | undefined): number {
  if (distanceKm == null || !Number.isFinite(distanceKm) || distanceKm < 0) return 45;
  return Math.max(15, Math.min(180, Math.ceil((distanceKm * 1.35 / 35 * 60 + 10) / 5) * 5));
}

export type PositioningLeave = { leaveAt: Date; clock: string; travelMinutes: number };
export function positioningLeave(departureAt: string | null | undefined, distanceKm: number | null | undefined): PositioningLeave | null {
  const departure = Date.parse(String(departureAt || ''));
  if (!Number.isFinite(departure)) return null;
  const travelMinutes = estimatedGroundMinutes(distanceKm);
  const leaveAt = new Date(departure - (travelMinutes + FLIGHT_CHECK_IN_MINUTES) * 60_000);
  return { leaveAt, travelMinutes, clock: new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', minute: '2-digit' }).format(leaveAt) };
}

export type HomeDepartureSummary = { state: 'ready' | 'flight' | 'unknown'; clock: string; day: string; detail: string };
type Input = {
  now: number; presentationAt: number; airport: string; originKnown: boolean; distanceKm: number | null; flightThresholdKm: number;
  ground: { leaveAt: Date | null; clock: string; travelLabel: string; live: boolean };
  flight: { label: string; leave: PositioningLeave | null } | null;
};
const SHOW_BEFORE_MS = 72 * 3_600_000;
const civil = (value: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(value);

export function homeDepartureSummary(input: Input): HomeDepartureSummary | null {
  if (!Number.isFinite(input.presentationAt) || input.presentationAt <= input.now || input.presentationAt - input.now > SHOW_BEFORE_MS) return null;
  const day = (at: Date) => civil(at.getTime()) === civil(input.now) ? 'Hoje' : civil(at.getTime()) === civil(input.now + 24 * 3_600_000) ? 'Amanhã'
    : new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', day: '2-digit', month: '2-digit' }).format(at);
  if (!input.originKnown) return { state: 'unknown', clock: '', day: '', detail: 'Toque para usar sua localização' };
  // Fora de base: o que define a saída é o voo até a apresentação, nunca a estrada.
  if (input.distanceKm != null && input.distanceKm > input.flightThresholdKm) {
    if (input.flight?.leave) return { state: 'flight', clock: input.flight.leave.clock, day: day(input.flight.leave.leaveAt), detail: input.flight.label };
    return { state: 'unknown', clock: '', day: '', detail: `Voo até ${input.airport} a confirmar. Toque para procurar` };
  }
  if (!input.ground.leaveAt || !Number.isFinite(input.ground.leaveAt.getTime())) return { state: 'unknown', clock: '', day: '', detail: 'Toque para calcular' };
  return { state: 'ready', clock: input.ground.clock, day: day(input.ground.leaveAt), detail: `${input.ground.travelLabel} até ${input.airport}${input.ground.live ? '' : ' · estimado'}` };
}
