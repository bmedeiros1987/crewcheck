/** Gyms the crew member checked in to, one entry per gym and day, kept with the account on this device. */
import { readLifeAccountJson, writeLifeAccountJson } from './lifeAccountStorage';
import type { GymVisit } from './yearRecap';

const VISITS = 'crewcheck:life:gym-visits:v1';
/** Check-ins made before this list existed; that store forgets after 90 days. */
const LIFE_EVENTS = 'crewcheck:life:adaptive-events:v1';
const KEPT = 800;
const civilDay = (at: Date) => `${at.getFullYear()}-${String(at.getMonth() + 1).padStart(2, '0')}-${String(at.getDate()).padStart(2, '0')}`;
const valid = (item: any): item is GymVisit => /^\d{4}-\d{2}-\d{2}$/.test(item?.date) && typeof item?.gym === 'string' && Boolean(item.gym.trim());
const same = (a: GymVisit, b: GymVisit) => a.date === b.date && a.gym.toLocaleLowerCase('pt-BR') === b.gym.toLocaleLowerCase('pt-BR');

const stored = () => readLifeAccountJson<GymVisit[]>(VISITS, []).filter(valid);

export function rememberGymVisit(gymName: string, at = new Date()): void {
  const visit = { date: civilDay(at), gym: gymName.trim() };
  if (!valid(visit)) return;
  const visits = stored();
  if (!visits.some((item) => same(item, visit))) writeLifeAccountJson(VISITS, [visit, ...visits].slice(0, KEPT));
}

export function listGymVisits(): GymVisit[] {
  const earlier = readLifeAccountJson<any[]>(LIFE_EVENTS, [])
    .filter((event) => event?.type === 'gym_checkin' && Number.isFinite(Date.parse(event.occurredAt)) && event.note !== 'Academia')
    .map((event) => ({ date: civilDay(new Date(event.occurredAt)), gym: String(event.note || '').trim() })).filter(valid);
  return [...stored(), ...earlier].filter((visit, index, all) => all.findIndex((other) => same(other, visit)) === index);
}
