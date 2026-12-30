import assert from 'node:assert/strict';
import fs from 'node:fs';
import { build } from 'esbuild';
import {repairHomeContinuity, repairHomeDestinations, repairRosterDeparture, repairStayWindow} from './roster-startup/home-continuity.mjs';

const fence = 'rosterWindowPrimaryRef.current === bundle.roster ? rosterWindow : bundle.roster';
const old = `${fence}
  const rosterEvents = useMemo(() => buildLegs(rosterWindowPrimaryRef.current === bundle.roster ? rosterWindow : bundle.roster), [rosterWindow, bundle.roster]);
function Cockpit({ events, compliance }: { events: ZeroLeg[]; compliance: unknown }) {
 if (one) return <PersonalizedCockpit events={events}/>;
 if (two) return <PersonalizedCockpit events={events}/>;
 return <PersonalizedCockpit events={events}/>;
}
function PersonalizedCockpit({ events, compliance }: { events: ZeroLeg[]; compliance: unknown }) {
 return <HomeRosterPreview events={events} legalProfile={compliance?.legalProfile} onNavigate={setView}/>;
}
<Cockpit events={events} compliance={reviewableCompliance(compliance, bundle.roster)}/>`;
const fixed = repairHomeContinuity(old);
assert.match(fixed, /<Cockpit events=\{homeOperationalEvents\} displayEvents=\{rosterEvents\}/, 'operational selection must not use the historical window directly');
assert.match(fixed, /homeOperationalRoster\(bundle.roster, rosterWindowPrimaryRef.current === bundle.roster \? rosterWindow : bundle.roster\)/, 'preserve the existing publication/session fence');
assert.match(fixed, /<HomeRosterPreview events=\{displayEvents\} operationalEvents=\{events\}/, 'historical navigation and automatic next flight have separate inputs');
assert.equal((fixed.match(/<PersonalizedCockpit events=\{events\} displayEvents=\{displayEvents\}/g)||[]).length,3,'all three layout branches preserve both contracts');
assert.equal(repairHomeContinuity(old.replace('<Cockpit events={events}', '<Cockpit events={rosterEvents}')),fixed,'repair an already historical-wired composition too');
assert.equal(repairHomeContinuity(fixed), fixed, 'prepared repair must be idempotent');
assert.throws(() => repairHomeContinuity(old.replaceAll(fence, 'rosterWindow')), /session-fenced/);
assert.throws(() => repairHomeContinuity(fence), /unique Cockpit/);
assert.throws(() => repairHomeContinuity(old + '\n<Cockpit events={events}'), /unique Cockpit/);
function assertOperationalConsumers(source, preview) {
  assert.match(source, /<Cockpit events=\{homeOperationalEvents\} displayEvents=\{rosterEvents\} conflictDates=\{homeOperationalProjection.conflictDates\} compliance=\{reviewableCompliance\(compliance, bundle\.roster\)\}/);
  assert.match(source, /homeOperationalRoster\(bundle\.roster, rosterWindowPrimaryRef\.current === bundle\.roster \? rosterWindow : bundle\.roster\)/);
  assert.match(source, /<HomeRosterPreview events=\{displayEvents\} operationalEvents=\{events\}/);
  assert.match(preview, /<NextFlightGateCard events=\{operationalEvents\}\/>/);
  assert.match(preview, /const signature = rosterMemoSignature\(events\)/);
}
const home = fs.readFileSync('client/src/pages/Home.tsx', 'utf8');
if (home.includes(fence)) assert.equal(repairHomeContinuity(home), home, 'actual prepared HOME must use the fenced history');
if (home.includes(fence)) {
  const preview = fs.readFileSync('client/src/components/v1391/HomeRosterPreview.tsx', 'utf8');
  assertOperationalConsumers(home, preview);
  for (const [source, consumer] of [
    [home.replace('<Cockpit events={homeOperationalEvents}', '<Cockpit events={rosterEvents}'), preview],
    [home.replace('displayEvents={rosterEvents}', 'displayEvents={homeOperationalEvents}'), preview],
    [home.replace('homeOperationalRoster(bundle.roster, rosterWindowPrimaryRef.current === bundle.roster ? rosterWindow : bundle.roster)', 'homeOperationalRoster(bundle.roster, rosterWindow)'), preview],
    [home.replace('compliance={reviewableCompliance(compliance, bundle.roster)}', 'compliance={reviewableCompliance(compliance, rosterWindow)}'), preview],
    [home.replace('<HomeRosterPreview events={displayEvents}', '<HomeRosterPreview events={events}'), preview],
    [home, preview.replace('<NextFlightGateCard events={operationalEvents}', '<NextFlightGateCard events={events}')],
  ]) assert.throws(() => assertOperationalConsumers(source, consumer), assert.AssertionError, 'reject swapped authority/history, missing publication fence and wrong compliance source');

  assert.equal(repairHomeDestinations(home), home, 'prepared contextual destinations must use the historical identity');
  assert.match(home, /flightSurfaceContext\?\.programId \? contextualFlightEvent : flightEvent/, 'missing explicit identity must not fall back to another flight');
  assert.match(home, /<strong>Alertas da escala ativa<\/strong>/, 'compliance counts must identify the active publication scope');
  const roster = fs.readFileSync('client/src/components/v1391/RosterLaunchView.tsx', 'utf8');
  assert.equal(repairRosterDeparture(roster), roster, 'roster action must carry its own program identity');
}
assert.throws(()=>repairHomeDestinations(''), /anchor missing/);
assert.throws(()=>repairRosterDeparture(''), /anchor missing/);
console.log('HOME continuity: narrow repair, fail-closed anchors and repeat stability PASS');

// December → January, no switching the active roster, no duplicate fetch.
const stayFixture = old + '\nfunction HotelsView({ events }: { events: ZeroLeg[] }) {\n  const stayDisplay = orderStayDisplay(events.filter((event) => event.kind === \'stay\' || event.hotel),stayNow);\n    const current = event ? savedFor(event) : null;\n    const current = selectedEvent ? savedFor(selectedEvent) : null;\n  function openStaySurface(event: ZeroLeg, targetView: \'wakeup\' | \'concierge\') {\n  async function loadCompanions(event: ZeroLeg) {\n<HotelsView events={events}/>\n<PresentationStayManagerView events={events} embedded/>';
const stayFixed = repairStayWindow(stayFixture);
assert.equal(repairStayWindow(stayFixed), stayFixed);
assert.equal(repairStayWindow(stayFixture.replace('events={events} embedded/>','events={events}/>')), stayFixed);
assert.throws(() => repairStayWindow(stayFixture.replace('<HotelsView events={events}/>', '')), /anchor missing/);
assert.throws(() => repairStayWindow(stayFixture + '\n<HotelsView events={events}/>'), /anchor missing/);
if (home.includes(fence)) {
  assert.equal(repairStayWindow(home), home);
  assert.match(home, /hotelPlanningEligible\(event, activeEvents\)/);
  assert.match(home, /if \(event.canonical\?\.kind === 'journey-rest'\) return null;/);
  assert.match(home, /Planejamento privado; não consulta colegas/);
  assert.match(home, /selectedEvent.kind === 'stay' \|\| !stayIdentityMatches\(selectedEvent, activeEvents\)/);
  assert.match(home, /<HotelsView events=\{stayWindow.events\} activeEvents=\{events\}\/>/);
  assert.match(home, /<PresentationStayManagerView events=\{stayWindow.events\} knownStayDates=\{stayWindow.knownDates\} alarmInventory=\{events\} embedded\/>/);
}
const compiled = await build({
  stdin: { contents: "export * from './client/src/lib/stayRosterWindow.ts'; export * from './client/src/lib/stayDisplayOrder.ts'; export { markReconciledRosterWindow, resolveRosterDays } from './client/src/lib/rosterImportOrder.ts';", resolveDir: process.cwd() },
  bundle: true, write: false, format: 'esm', platform: 'node',
});
const { stayRosterWindow, stayDateCovered, stayIdentityMatches, projectHotelPlanning, hotelPlanningEligible, orderStayDisplay, markReconciledRosterWindow, resolveRosterDays } =
  await import('data:text/javascript;base64,' + Buffer.from(compiled.outputFiles[0].text).toString('base64'));
const row = (date, pairingCode, extra = {}) => ({ date, type: 'LAYOVER', pairingCode, legs: [], ...extra });
const dec = row('27/12/2026', 'DEC');
const spill = row('01/01/2027', 'OLD');
const oldHistory = row('15/11/2026', 'HISTORY');
const janNew = row('01/01/2027', 'NEW');
const january = row('10/01/2027', 'JAN_NO_CLOCK');
const blank = row('11/01/2027', '', { type: 'OTHER', continuityPlaceholder: true });
const feb = row('01/02/2027', 'FEB');
const active = { year: 2026, month: 12, days: [dec, spill] };
const next = { year: 2027, month: 1, days: [janNew, january, blank] };
const { days } = resolveRosterDays([{ roster: active, importedAt: 1 }, { roster: next, importedAt: 2 }]);
const display = markReconciledRosterWindow({ ...active, days: [oldHistory, ...days, feb] });
const toEvents = days => days.map(day => ({ id: day.date + '|' + day.pairingCode, day }));
const activeEvents = toEvents(active.days), displayEvents = toEvents(display.days);
const result = stayRosterWindow(active, display, activeEvents, displayEvents);
assert.deepEqual(result.events.map(e => e.day.pairingCode), ['DEC','NEW','JAN_NO_CLOCK','']);
assert.equal(result.events[2], displayEvents.find(e => e.day === january), 'clockless stay remains the exact event');
assert.equal(stayDateCovered('10/01/2027|stay|A', result.knownDates), false, 'future history cannot authorize alarms');
assert.equal(stayDateCovered('27/12/2026|stay|A', result.knownDates), true);
assert.equal(stayDateCovered('01/01/2027|stay|A', result.knownDates), false, 'spillover may be superseded');
assert.equal(stayDateCovered('11/01/2027|stay|A', result.knownDates), false, 'spacer is not a removal');
assert.equal(stayDateCovered('01/02/2027|stay|A', result.knownDates), false);
const fallback = stayRosterWindow(active, active, activeEvents, displayEvents);
assert.equal(fallback.events, activeEvents);
assert.equal(stayDateCovered('10/01/2027|stay|A', fallback.knownDates), false, 'pending history never proves cancellation');
assert.equal(stayDateCovered('27/12/2026|stay|A', fallback.knownDates), false, 'pending window never revokes');
assert.deepEqual(active.days, [dec, spill]);
assert.equal(stayDateCovered('legacy-id'), true);
console.log('Hotel January window: rollover, latest publication, clockless date, bounded history and missing-date guard PASS');

const legacy = row('25/12/2026', '', { type: 'OTHER', rawText: 'CrewCheck: dia incluído automaticamente para manter continuidade visual da escala publicada.' });
const legacyActive = { ...active, days: [legacy, dec] };
assert.equal(stayRosterWindow(legacyActive,markReconciledRosterWindow(legacyActive),toEvents(legacyActive.days),toEvents(legacyActive.days)).knownDates.has('2026-12-25'),false);
const conflict = markReconciledRosterWindow({ ...active, days:[row('27/12/2026','DIFFERENT'),january] });
assert.equal(stayRosterWindow(active,conflict,activeEvents,toEvents(conflict.days)).knownDates.has('2026-12-27'),false,'conflicting window cannot revoke active proof');

// Canonical occurrence proof cannot be replaced by raw activity equality
// (hotel/airport evidence is intentionally omitted in rosterDayActivity).
const date = '27/12/2026';
const activeOther = row(date, 'X', { type: 'OTHER' });
const displayOther = { ...activeOther, hotel: 'Hotel sintético' };
const activeOtherRoster = { ...active, days:[activeOther] };
const displayOtherRoster = markReconciledRosterWindow({...activeOtherRoster,days:[displayOther]});
const asStay = (day, airport, hotel='Hotel sintético') => ({id:day.date+'|stay|X',day,kind:'stay',origin:airport,destination:airport,hotel,canonical:{startDateTime:'2026-12-27T12:00:00Z',endDateTime:'2026-12-28T12:00:00Z'}});
const asDuty = day => ({id:day.date+'|duty|X',day,kind:'duty'});
assert.equal(stayRosterWindow(activeOtherRoster,displayOtherRoster,[asDuty(activeOther)],[asStay(displayOther,'BSB')]).knownDates.has('2026-12-27'),false,'preferred stay cannot be removed by an active raw duty row');
assert.equal(stayRosterWindow(activeOtherRoster,displayOtherRoster,[asStay(activeOther,'BSB')],[asStay(displayOther,'GRU')]).knownDates.has('2026-12-27'),false,'airport change prevents authority');
assert.equal(stayRosterWindow(activeOtherRoster,displayOtherRoster,[asStay(activeOther,'BSB')],[asStay(displayOther,'BSB','Other hotel')]).knownDates.has('2026-12-27'),false,'hotel discrepancy prevents authority');
assert.equal(stayRosterWindow(activeOtherRoster,displayOtherRoster,[asStay(activeOther,'BSB'),asStay(activeOther,'BSB')],[asStay(displayOther,'BSB'),asStay(displayOther,'BSB')]).knownDates.has('2026-12-27'),false,'duplicate occurrence is ambiguous');
assert.equal(stayRosterWindow(activeOtherRoster,displayOtherRoster,[asDuty(activeOther)],[asDuty(displayOther)]).knownDates.has('2026-12-27'),true,'proved active removal is still detectable');
console.log('Canonical stay inventory proof: duty/stay, airport, hotel, duplicate and genuine removal PASS');

// A long away interval is available for local hotel planning, never canonical
// stay/alarms. Same-airport consecutive dates are distinct, base rest stays out.
const inferredDay = (date) => row(date,'JOURNEY-REST',{type:'OTHER'});
const interval = (date, station, away=true, proved=true) => {
  const startDateTime=date+'T11:00:00Z',endDateTime=date+'T23:30:00Z';
  return {id:`journey-rest|${startDateTime}|${station}`,day:inferredDay(date),kind:'journey-rest',origin:station,destination:station,hotel:'',presentation:'',canonical:{kind:'journey-rest',startDateTime,endDateTime,awayFromBase:away,...(proved?{restMinutes:750}:{})}};
};
const a=interval('2027-01-10','GRU'),b=interval('2027-01-11','GRU'),unknown=interval('2027-01-24','MAO',true,false),baseRest=interval('2027-01-12','BSB',false);
const explicitBase={...asStay(row('12/01/2027','PERNOITE'),'BSB'),canonical:{startDateTime:'2027-01-12T10:00:00Z',endDateTime:'2027-01-12T23:00:00Z'}};
const baseMarker={...explicitBase,id:'12/01/2027|stay|BASE',day:row('12/01/2027','DESCANSO BASE ENTRE JORNADAS',{type:'DESCANSO_BASE_CONTINUIDADE',continuityInferred:true,continuityAtBase:true}),hotel:''};
const original=[a,b,unknown,baseRest,baseMarker,explicitBase];
const snapshot=JSON.stringify(original),planning=projectHotelPlanning(original);
assert.equal(JSON.stringify(original),snapshot);
assert.equal(planning.filter(e=>e.kind==='stay').length,5);
for (const [index,source] of [[0,a],[1,b],[2,unknown]]) {
  assert.equal(planning[index].id,source.id);
  assert.equal(planning[index].canonical,source.canonical);
  assert.equal(planning[index].presentation,'');
  assert.equal(stayIdentityMatches(planning[index],original),false,'derived hotel card cannot authorize operational or native actions');
  assert.equal(stayDateCovered(planning[index].id,new Set(['2027-01-10','2027-01-11','2027-01-24'])),false);
  assert.equal(hotelPlanningEligible(planning[index],original),true);
}
assert.notEqual(planning[0].id,planning[1].id);
assert.equal(hotelPlanningEligible(baseMarker,original),false);
assert.equal(hotelPlanningEligible(explicitBase,original),true,'explicit hotel at the base is still a hotel');
assert.equal(planning[3],baseRest);
assert.equal(hotelPlanningEligible(baseRest,original),false);
const ordered=orderStayDisplay(planning.filter(e=>hotelPlanningEligible(e,original)),Date.parse('2027-01-01T09:00:00Z'));
assert.match(ordered.label(a.id),/Pernoite provável/);
assert.match(ordered.label(unknown.id),/intervalo a confirmar/);
const overlap={...explicitBase,id:'overlap',origin:'GRU',destination:'GRU',canonical:{startDateTime:a.canonical.startDateTime,endDateTime:a.canonical.endDateTime}};
assert.equal(projectHotelPlanning([a,overlap])[0],a,'explicit overlapping stay prevents a duplicate inferred hotel');
assert.equal(projectHotelPlanning([a,a])[0],a,'ambiguous occurrence ID cannot be projected');
const overlapDerived=(date, start, end, station='GRU', proved=true)=>{
  const result=interval(date,station,true,proved);
  return {...result,id:`journey-rest|${start}|${station}`,canonical:{...result.canonical,startDateTime:start,endDateTime:end}};
};
const conflicting=overlapDerived('2027-01-10','2027-01-10T12:00:00Z','2027-01-11T00:00:00Z','GRU',false);
assert.deepEqual(projectHotelPlanning([a,conflicting]),[a,conflicting],'two distinct, overlapping derived stays are both withheld even without restMinutes');
const crossStation=overlapDerived('2027-01-10','2027-01-10T12:00:00Z','2027-01-11T00:00:00Z','CNF');
assert.deepEqual(projectHotelPlanning([a,crossStation]),[a,crossStation],'two simultaneous airports are ambiguous');
const adjacent=overlapDerived('2027-01-10','2027-01-10T23:30:00Z','2027-01-11T03:00:00Z');
assert.equal(projectHotelPlanning([a,adjacent]).filter(e=>e.kind==='stay').length,2,'adjacent distinct intervals do not overlap');
assert.equal(projectHotelPlanning([{...a,id:a.id.replace('GRU','CNF')}])[0].kind,'journey-rest','identity must match the canonical station and start');
assert.equal(projectHotelPlanning([{...a,day:inferredDay('2027-01-11')}])[0].kind,'journey-rest','published day must agree with canonical UTC start');

assert.equal(projectHotelPlanning([{...a,canonical:{...a.canonical,awayFromBase:undefined}}])[0].kind,'journey-rest');
assert.equal(projectHotelPlanning([{...a,canonical:{...a.canonical,endDateTime:a.canonical.startDateTime}}])[0].kind,'journey-rest');
console.log('Hotel planning-only: away proof, distinct occurrences, base exclusion, bounded/ambiguous protection PASS');
