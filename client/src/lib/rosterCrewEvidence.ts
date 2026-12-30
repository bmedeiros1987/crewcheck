import type { CrewRoster } from './pdfParser';
import type { CrewFleet, CrewFunctionChoice } from './crewProfile';

/** Function and aircraft as printed in the roster. `roster.rank` is not used: the import
 * fills CCM when the publication says nothing. No printed evidence means null. */
const CODES: Record<string, CrewFunctionChoice> = { CCM: 'ccm', CMS: 'cms', CM: 'cms', CC: 'cms', CP: 'captain', CMT: 'captain', CMD: 'captain', FO: 'copilot' };
const CODE = 'CCM|CMS|CMT|CMD|CM|CC|CP|FO';
// "NAME | 900001 | JJCC320 | BSB | CCM": person, qualification, base and function.
const HEADER = new RegExp(`\\|\\s*\\d{5,}\\s*\\|\\s*([A-Z0-9]+)\\s*\\|?\\s*[A-Z]{3}\\s*\\|?\\s*(${CODE})\\b`);
const FLEETS: ReadonlyArray<[CrewFleet, RegExp]> = [
  ['a320', /^(?:A?3(?:18|19|20|21)|A(?:19|20|21)N|32[SNQABF8]|3[19]R|31N)$/],
  ['embraer', /^(?:EMJ|E?(?:190|195|290|295)|E(?:90|95))$/],
  ['wide', /^(?:[AB]?(?:330|332|333|339|350|351|359|763|767|772|773|777|787|788|789)|76W|77W|78[79X])$/],
];
const fleetOf = (code: unknown): CrewFleet | null => FLEETS.find(([, pattern]) => pattern.test(String(code || '').trim().toUpperCase()))?.[0] || null;
const flightKey = (value: unknown) => String(value || '').match(/\d{3,4}/)?.[0] || '';
/** The value of more than half of the votes. */
function majority<T extends string>(votes: readonly T[]): T | null {
  const count = new Map<T, number>();
  votes.forEach(vote => count.set(vote, (count.get(vote) || 0) + 1));
  return [...count].find(([, total]) => total * 2 > votes.length)?.[0] || null;
}
const flightLegs = (roster: CrewRoster) => (roster.days || []).flatMap(day => day.legs || []);

export function printedCrewFunction(roster: CrewRoster): CrewFunctionChoice | null {
  const raw = String(roster.rawText || ''), lists = flightLegs(roster).map(leg => leg.crew || []).filter(crew => crew.length > 0);
  // Two CCM on one flight: that publication uses CCM for any cabin crew member, not for the chief.
  const generic = lists.some(crew => crew.filter(member => member.role === 'CCM').length > 1);
  const read = (code: string) => code === 'CCM' && generic ? null : CODES[code] || null;
  const header = read(raw.replace(/\s+/g, ' ').match(HEADER)?.[2] || '');
  if (header) return header;
  return majority(lists.flatMap(crew => {
    const own = crew.filter(member => member.isCurrentCrew);
    if (own.length !== 1) return [];
    // The import turns CM into CCM, so the code comes from the text beside the name.
    const name = own[0].name.trim().split(/\s+/).map(part => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
    const code = raw.match(new RegExp(`\\b(${CODE})\\b[\\s:–—-]*${name}`, 'i'))?.[1].toUpperCase() || String(own[0].role || '').toUpperCase();
    const value = read(code);
    return value ? [value] : [];
  }));
}

export function printedCrewFleet(roster: CrewRoster): CrewFleet | null {
  const raw = String(roster.rawText || ''), votes: CrewFleet[] = [], seen = new Set<string>();
  for (const leg of flightLegs(roster)) {
    const fleet = fleetOf(leg.aircraftType);
    if (!fleet) continue;
    seen.add(flightKey(leg.flightNumber));
    // Travelling as a passenger says nothing about the aircraft the person works on.
    if (!/^(?:PS|DH)$/i.test(String(leg.workType || ''))) votes.push(fleet);
  }
  // Aircraft codes the import does not keep yet: the last code of a printed flight line.
  for (const line of raw.split(/\r?\n/)) {
    const flight = line.match(/\bLA\s?(\d{3,4})\s+(?:[A-Z]{2,3}\s+)?OP\b/)?.[1], fleet = flight && !seen.has(flight) ? fleetOf(line.trim().split(/\s+/).at(-1)) : null;
    if (fleet) votes.push(fleet);
  }
  if (votes.length) return majority(votes);
  return fleetOf(raw.replace(/\s+/g, ' ').match(HEADER)?.[1].match(/(?:\d{3}|E\d{2,3})$/)?.[0]);
}
