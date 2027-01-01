import assert from 'node:assert/strict';
import { loadClientModules } from './lib/ts-module-harness.mjs';

const modules = loadClientModules({
  files: ['canonicalRoster', 'shareCalendar', 'shareCalendarArt'].map(name => 'client/src/lib/' + name + '.ts'),
  stubs: { pdfParser: '' }, prefix: 'share-calendar-',
});
try {
  const { buildCanonicalRosterEvents } = modules.load('canonicalRoster');
  const { selectCalendar, calendarICS, labels } = modules.load('shareCalendar');
  const { calendarArt } = modules.load('shareCalendarArt');
  const roster = { year: 2028, month: 2, crewName: 'Private Person', crewId: 'private-id', base: 'BSB', days: [
    { date: '01/02/2028', type: 'DO', legs: [], pairingCode: 'DO', base: 'BSB' },
    { date: '02/02/2028', type: 'ASB', dutyReport: '15:00', dutyDebrief: '21:00', legs: [], base: 'BSB', clockBasis: 'brasilia' },
    { date: '28/02/2028', type: 'VOO', base:'BSB', dutyReport:'21:10', clockBasis:'brasilia', hotel:'Private Hotel', legs:[
      { origin:'BSB',destination:'GRU',departureTime:'22:10',arrivalTime:'23:45',flightNumber:'LA9876',workType:'OP',crew:[{name:'Private Crew'}] },
      { origin:'GRU',destination:'JPA',departureTime:'23:59',arrivalTime:'02:50',flightNumber:'LA9877',workType:'PS' },
    ] },
  ] };
  const before = JSON.stringify(roster);
  const events = buildCanonicalRosterEvents(roster);
  const filter = {from:'2028-02-01',until:'2028-02-29',kinds:Object.keys(labels),title:'both'};
  const data = selectCalendar([...events,...events],filter);
  assert.deepEqual(data.entries.map(e=>e.kind),['free','reserve','flight','extra']);
  assert.equal(data.entries[3].time,'23:59–02:50 +1');
  const ics = calendarICS(data.entries);
  assert.match(ics,/DTSTART;VALUE=DATE:20280201\r\nDTEND;VALUE=DATE:20280202/);
  assert.match(ics,/DTSTART:20280229T025900Z\r\nDTEND:20280229T055000Z/);
  assert.equal(new Set(ics.match(/^UID:.+/gm)).size,4);
  assert.ok(ics.split('\r\n').every(line=>Buffer.byteLength(line)<=75));
  const routes = selectCalendar(events,{...filter,kinds:['flight'],title:'route'}).entries;
  assert.equal(routes.length,1);
  assert.equal(routes[0].uid,data.entries[2].uid);
  assert.doesNotMatch(calendarICS(routes),/LA9876/);
  assert.doesNotMatch(calendarICS(selectCalendar(events,{...filter,title:'number'}).entries),/BSB|GRU|JPA/);
  assert.equal(selectCalendar(events,{...filter,from:'2028-02-29'}).entries.length,0);
  const event = events.find(e=>e.kind==='flight');
  assert.equal(selectCalendar([{...event,clockUnproven:['end']}],filter).omitted,1);
  assert.equal(selectCalendar([{...event,flightNumber:'LA12\r\nATTENDEE:abc'}],filter).entries.length,0);
  const svg = decodeURIComponent(calendarArt('2028-02',data.entries,filter.from,filter.until).src);
  assert.match(svg,/Fevereiro 2028/);
  assert.match(svg,/LA9877/);
  assert.doesNotMatch(ics+svg,/VALARM|ATTENDEE|ORGANIZER|Private|private-id|LOCATION|DESCRIPTION/);
  assert.equal(JSON.stringify(roster),before);
  console.log('PASS calendar selection, clock, overnight, privacy, idempotence and preview');
} finally { modules.cleanup(); }
