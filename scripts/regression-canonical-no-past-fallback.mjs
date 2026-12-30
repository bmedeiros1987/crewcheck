import { loadClientModules } from './lib/ts-module-harness.mjs';

const modules = loadClientModules({ files: ['client/src/lib/canonicalRoster.ts'], prefix: 'crewcheck-canonical-' });
const { buildCanonicalRosterEvents, selectNextRosterEvent } = modules.load('canonicalRoster');
modules.cleanup();

const roster = {
  crewName: 'Teste', crewId: '1', base: 'GRU', rank: 'CCM', airline: 'LATAM', month: 7, year: 2026, rawText: '',
  days: [
    { date: '07/07/2026', dayOfWeek: 'TER', dayNumber: 7, month: 7, year: 2026, type: 'VOO', pairingCode: 'LA3455', dutyReport: '04:34', dutyDebrief: '07:58', dutyHours: null, flyingHours: null, isNextDay: false, hotel: null, base: 'FOR', legs: [{ flightNumber: 'LA3455', origin: 'FOR', destination: 'GRU', departureTime: '04:34', arrivalTime: '07:58', workType: 'OP' }] },
  ],
};

const events = buildCanonicalRosterEvents(roster);
const selected = selectNextRosterEvent(events, new Date('2026-07-08T07:10:00-03:00'));
if (selected) {
  console.error(`Expected no future event, got ${selected.flightNumber}`);
  process.exit(1);
}
console.log('canonical no-past-fallback regression OK');
