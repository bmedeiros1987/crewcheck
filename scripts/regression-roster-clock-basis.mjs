// Relógio dos horários impressos por fonte. Só dados sintéticos; roda na base e na fonte preparada.
import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { build } from 'esbuild';
import { loadClientModules } from './lib/ts-module-harness.mjs';

const lib = name => `client/src/lib/${name}.ts`;
const modules = loadClientModules({
  files: ['rosterClockBasis', 'canonicalRoster', 'canonicalDutyMeasurement', 'publishedNightJourneys', 'rosterIntegrityGuard', 'regulationAutomaticScenario', 'complianceEngine', 'crewWorkLimits', 'calendarExport', 'watchContext', 'rosterContinuity', 'rosterDutySummary'].map(lib),
  stubs: { blobDownload: 'exports.requestBlobDownload = () => {};' },
  prefix: 'synthetic-clock-basis-',
});
after(() => modules.cleanup());
const clock = modules.load('rosterClockBasis'), canonical = modules.load('canonicalRoster'), duty = modules.load('canonicalDutyMeasurement');
const nights = modules.load('publishedNightJourneys'), guard = modules.load('rosterIntegrityGuard'), regulation = modules.load('regulationAutomaticScenario'), engine = modules.load('complianceEngine');
const limits = modules.load('crewWorkLimits'), calendar = modules.load('calendarExport'), watch = modules.load('watchContext');

const AIMS = 'Escala SINTETICA Convertida para padrão AIMS\nTimezone -3: Brasília';
const REPORT = 'Roster Report SINTETICO 01-Oct-2032 to 31-Oct-2032';
const leg = (number, origin, departureTime, destination, arrivalTime, extra = {}) => ({ flightNumber: `LA${number}`, origin, destination, departureTime, arrivalTime, workType: 'OP', aircraftType: '320', ...extra });
const day = (date, dutyReport, legs, dutyDebrief, extra = {}) => ({ date, day: 0, year: 2032, month: Number(date.slice(3, 5)), type: 'VOO', pairingCode: 'SYN', base: 'BSB', hotel: null, isNextDay: false,
  dutyReport, dutyDebrief, dutyReportSource: 'published', dutyDebriefSource: 'published', dutyHours: null, flyingHours: null, rawText: 'SINTETICO', legs, ...extra });
const roster = (days, rawText = REPORT, base = 'BSB') => ({ crewName: 'SINTETICO', crewId: '0', base, rank: 'CC', airline: 'LA', year: 2032, month: 10, days, rawText });
const local = days => roster(days.map(item => ({ ...item, clockBasis: 'airport-local' })));
const flights = value => canonical.buildCanonicalRosterEvents(value).filter(event => event.kind === 'flight');
const measure = value => { const events = flights(value); return duty.measureCanonicalDuty(events, events[0].id); };
const span = event => (Date.parse(event.endDateTime) - Date.parse(event.startDateTime)) / 60_000;

// O mesmo voo de 2h55 (BSB-MAO) nos dois relógios. MAO está 1 h atrás de Brasília.
const oneWayLocal = day('10/10/2032', '08:00', [leg(9001, 'BSB', '09:00', 'MAO', '10:55')], '11:25');
const oneWayBrasilia = day('10/10/2032', '08:00', [leg(9001, 'BSB', '09:00', 'MAO', '11:55')], '12:25');
const roundTripLocal = day('10/10/2032', '08:00', [leg(9001, 'BSB', '09:00', 'MAO', '10:55'), leg(9002, 'MAO', '11:55', 'BSB', '15:50')], '16:20');

test('só a declaração impressa prova o relógio', () => {
  for (const text of [AIMS, 'Timezone -3 : Brasília', 'Timezone -3 horario de Brasilia', 'Timezone Brasília (-3)', 'Timezone −3:00', 'Timezone -3: Brasília\nTimezone -3: Brasília']) assert.equal(clock.publishedClockBasis(text), 'brasilia', text);
  for (const text of ['', undefined, REPORT, 'Convertida para padrão AIMS', 'Timezone', 'Timezone +0: UTC', 'Timezone -4: Manaus', 'Timezone -33', 'Timezone -3:30', 'Timezone -3: Brasília\nTimezone -4', 'Timezone -3: Brasília\nTimezone', `${AIMS}\n${REPORT}`]) assert.equal(clock.publishedClockBasis(text), 'unknown', String(text));
});

test('nenhum texto recebe hora local por dedução', () => {
  for (const text of [REPORT, `${REPORT} local time`, `${REPORT} hora local`, AIMS]) assert.notEqual(clock.publishedClockBasis(text), 'airport-local');
});

test('cada dia guarda o relógio da própria fonte ao juntar meses', () => {
  const [old] = canonical.normalizeRosterDays(roster([oneWayBrasilia], AIMS)).days;
  const merged = canonical.normalizeRosterDays({ ...roster([old, { ...oneWayLocal, date: '20/10/2032' }]), rawText: REPORT });
  assert.deepEqual(merged.days.filter(item => item.legs.length).map(item => item.clockBasis), ['brasilia', 'unknown']);
  const noText = roster([oneWayLocal], '');
  assert.equal(clock.withRosterClockBasis(noText), noText, 'sem texto não se grava uma conclusão');
});

test('relógio de Brasília declarado: duração exata, mesmo entre fusos', () => {
  const value = measure(roster([oneWayBrasilia], AIMS));
  assert.equal(value.minutes, 265);
  const [flight] = flights(roster([oneWayBrasilia], AIMS));
  assert.equal(span(flight), 175);
  assert.equal(flight.localReading, undefined);
});

test('fonte sem relógio: a jornada entre fusos diferentes fica pendente, com o motivo', () => {
  const value = measure(roster([oneWayLocal]));
  assert.equal(value.state, 'incomplete');
  assert.equal(value.minutes, null);
  assert.match(value.reasons.join(' '), /fusos diferentes/);
  const [flight] = flights(roster([oneWayLocal]));
  assert.equal(flight.endDateTime, '2032-10-10T13:55:00.000Z', 'a leitura anterior continua na linha do tempo');
  assert.equal(flight.localReading.endDateTime, '2032-10-10T14:55:00.000Z');
  const back = measure(roster([day('10/10/2032', '08:00', [leg(9002, 'MAO', '09:00', 'BSB', '12:55')], '13:25')]));
  assert.equal(back.state, 'incomplete');
});

test('fonte sem relógio: ida e volta tem a mesma duração nas duas leituras', () => {
  assert.equal(measure(roster([roundTripLocal])).minutes, 500);
  assert.equal(measure(local([roundTripLocal])).minutes, 500);
});

test('fonte sem relógio e sem troca de fuso: nada muda', () => {
  const same = day('10/10/2032', '08:00', [leg(9003, 'BSB', '09:00', 'GRU', '10:45')], '11:15');
  const events = flights(roster([same]));
  assert.equal(events[0].localReading, undefined);
  assert.equal(measure(roster([same])).minutes, 195);
  assert.deepEqual({ ...events[0], publishedDay: 0 }, { ...flights(roster([same], AIMS))[0], publishedDay: 0 });
});

test('hora do aeroporto declarada: cronologia igual à da mesma escala em Brasília', () => {
  const [a] = flights(local([oneWayLocal])), [b] = flights(roster([oneWayBrasilia], AIMS));
  assert.deepEqual([a.startDateTime, a.endDateTime], [b.startDateTime, b.endDateTime]);
  assert.equal(a.arrival, '10:55', 'o horário impresso continua como na escala');
  assert.equal(measure(local([oneWayLocal])).minutes, 265);
  // RBR está 2 h atrás.
  assert.equal(measure(local([day('10/10/2032', '08:00', [leg(9004, 'BSB', '09:00', 'RBR', '10:30')], '11:00')])).minutes, 300);
});

test('hora do aeroporto: chegar com o relógio atrás da decolagem não é outro dia', () => {
  const [event] = flights(local([day('10/10/2032', '09:00', [leg(9005, 'BSB', '10:00', 'RBR', '09:50')], '10:20')]));
  assert.equal(span(event), 110);
  assert.equal(measure(local([day('10/10/2032', '09:00', [leg(9005, 'BSB', '10:00', 'RBR', '09:50')], '10:20')])).minutes, 200);
});

test('hora do aeroporto: virada da noite e repouso fora da base', () => {
  const nightOut = day('10/10/2032', '21:30', [leg(9006, 'BSB', '22:30', 'MAO', '00:25', { isNextDay: true })], '00:55', { isNextDay: true });
  assert.equal(measure(local([nightOut])).minutes, 265);
  const next = local([nightOut, day('11/10/2032', '11:00', [leg(9007, 'MAO', '12:00', 'BSB', '15:55')], '16:25')]);
  const rest = canonical.buildCanonicalRosterEvents(next).find(event => event.kind === 'journey-rest');
  assert.equal(rest.restMinutes, 10 * 60 + 5, 'repouso de 00:55 a 11:00, no mesmo aeroporto');
  assert.equal(rest.startDateTime, '2032-10-11T04:55:00.000Z');
  assert.equal(guard.auditRosterIntegrity(next).ok, true);
  // Com um dia livre no meio, o pernoite inferido usa o relógio impresso do aeroporto.
  const value = local([nightOut, day('12/10/2032', '08:00', [leg(9007, 'MAO', '09:00', 'BSB', '12:55')], '13:25')]);
  const stays = canonical.buildCanonicalRosterEvents(value).filter(event => event.kind === 'stay');
  assert.equal(stays[0].startDateTime, '2032-10-11T04:55:00.000Z');
  assert.equal(stays[0].presentation, '00:55');
  assert.equal(stays.at(-1).endDateTime, '2032-10-12T12:00:00.000Z');
  assert.equal(guard.auditRosterIntegrity(value).ok, true);
});

test('hora do aeroporto sem fuso revisado ou em hora repetida não vira instante comprovado', () => {
  const [event] = flights(local([day('10/10/2032', '08:00', [leg(9008, 'BSB', '09:00', 'ZZZ', '10:55')], '11:25')]));
  assert.deepEqual(event.clockUnproven, ['end']);
  assert.equal(measure(local([day('10/10/2032', '08:00', [leg(9008, 'BSB', '09:00', 'ZZZ', '10:55')], '11:25')])).minutes, null);
  assert.equal(clock.airportWallInstant(Date.UTC(2032, 10, 7, 1, 30), 'JFK'), null, 'fim do horário de verão: 01:30 acontece duas vezes');
  assert.equal(clock.airportWallInstant(Date.UTC(2032, 2, 14, 2, 30), 'JFK'), null, 'início do horário de verão: 02:30 não existe');
  assert.equal(clock.airportWallInstant(Date.UTC(2032, 9, 10, 9), 'JFK'), Date.UTC(2032, 9, 10, 13));
});

test('madrugada só é comprovada quando as duas leituras concordam', () => {
  const sequence = value => { const events = canonical.buildCanonicalRosterEvents(value); return nights.publishedNightJourneySequence(events, () => true, 48, () => false); };
  // Pouso 23:40 impresso em MAO: 23:40 ou 00:40 de Brasília.
  const edge = day('10/10/2032', '20:45', [leg(9009, 'BSB', '21:45', 'MAO', '23:40')], '23:55');
  const unknown = sequence(roster([edge]));
  assert.equal(unknown.maxConsecutive, 0);
  assert.equal(unknown.maxPossibleConsecutive, 1);
  assert.equal(sequence(local([edge])).maxConsecutive, 1);
  assert.equal(sequence(roster([edge], AIMS)).maxPossibleConsecutive, 0);
  assert.equal(sequence(roster([oneWayLocal])).maxPossibleConsecutive, 0, 'voo diurno segue diurno nas duas leituras');
});

test('limite de tempo livre: a ponta sem relógio comprovado não serve de prova', () => {
  const events = flights(roster([oneWayLocal])), ends = duty.publishedDutyEndpoints(events, events[0].id);
  assert.equal(ends.start, Date.parse('2032-10-10T11:00:00Z'));
  assert.equal(ends.end, null);
  assert.deepEqual(duty.publishedFlightClockBounds(events), { latestStart: Date.parse('2032-10-10T12:00:00Z'), earliestEnd: Date.parse('2032-10-10T13:55:00Z') });
});

test('a margem da regulamentação não soma relógios diferentes', () => {
  const context = value => { const events = flights(value); return regulation.regulationAutomaticContext({ ...events[0].publishedDay, regulationJourney: events }, events[0]); };
  assert.equal(context(roster([oneWayLocal])).plannedEndSource, 'missing');
  assert.equal(context(local([oneWayLocal])).plannedEndSource, 'missing');
  assert.equal(context(roster([oneWayBrasilia], AIMS)).form.plannedEnd, '2032-10-10T12:25');
  assert.equal(context(roster([roundTripLocal])).form.plannedEnd, '2032-10-10T16:20');
});

test('o motor de alertas não afirma excesso nem margem com relógio desconhecido', () => {
  // MAO-BSB em hora local: 13h45 impressas, 12h45 reais. Em Brasília seriam 13h45.
  const long = day('10/10/2032', '08:00', [leg(9010, 'MAO', '09:00', 'BSB', '12:55'), leg(9011, 'BSB', '13:45', 'GRU', '15:30'), leg(9012, 'GRU', '19:30', 'BSB', '21:15')], '21:45');
  const excess = rawText => engine.analyzeCompliance(roster([long], rawText)).alerts.filter(alert => /^Jornada (?:acima|próxima)/.test(alert.title));
  assert.equal(excess(REPORT).length, 0);
  assert.equal(measure(roster([long])).minutes, null);
  assert.equal(measure(local([long])).minutes, 765);
  assert.equal(measure(roster([long], AIMS)).minutes, 825);
});

// Revisão da #1533: nada sem prova do relógio pode voltar à leitura de Brasília como se fosse comprovado.
const contextOf = value => { const events = flights(value); return regulation.regulationAutomaticContext({ ...events[0].publishedDay, regulationJourney: events }, events[0]); };
const alertsOf = value => engine.analyzeCompliance(value).alerts.map(alert => alert.title);
const restOf = days => canonical.buildCanonicalRosterEvents(days).find(event => event.kind === 'journey-rest');

test('sem relógio e sem fuso revisado: a ponta fica desconhecida, sem duração, fim ou margem', () => {
  const value = roster([day('10/10/2032', '08:00', [leg(9020, 'BSB', '09:00', 'ZZZ', '10:55')], '11:25')]);
  const [event] = flights(value), ends = duty.publishedDutyEndpoints([event], event.id);
  assert.deepEqual(event.clockUnproven, ['end']);
  assert.equal(measure(value).minutes, null);
  assert.match(measure(value).reasons.join(' '), /fuso de um dos aeroportos/);
  assert.deepEqual([ends.start, ends.end], [Date.parse('2032-10-10T11:00:00Z'), null], 'o início em BSB continua comprovado');
  assert.equal(duty.publishedFlightClockBounds([event]), null);
  assert.equal(contextOf(value).form.plannedEnd, '');
  // As duas pontas no mesmo aeroporto desconhecido também não provam a duração: pode haver troca de horário.
  assert.equal(measure(roster([day('10/10/2032', '08:00', [leg(9021, 'ZZZ', '09:00', 'GRU', '10:00'), leg(9022, 'GRU', '11:00', 'ZZZ', '12:00')], '12:30')])).minutes, null);
  assert.equal(measure(roster([day('10/10/2032', '08:00', [leg(9020, 'BSB', '09:00', 'ZZZ', '10:55')], '11:25')], AIMS)).minutes, 205, 'com o relógio declarado nada depende do fuso');
});

test('jornada longa de BSB a estação sem fuso: nem duração, nem liberação, nem margem; com Brasília declarada, sim', () => {
  // O mesmo par nos dois casos. Impresso: apresentação 08:00, liberação 21:55, três etapas.
  const long = day('10/10/2032', '08:00', [leg(9041, 'BSB', '09:00', 'GRU', '10:45'), leg(9042, 'GRU', '12:00', 'BSB', '13:45'), leg(9043, 'BSB', '19:30', 'ZZZ', '21:25')], '21:55');
  const read = text => { const value = roster([long], text), events = flights(value), context = contextOf(value);
    return { minutes: measure(value).minutes, ...duty.publishedDutyEndpoints(events, events[0].id), presentation: context.form.presentation, release: context.form.plannedEnd,
      margin: regulation.regulationAutomaticAssessment(context, context.form, null).marginMinutes,
      summary: engine.getPublishedDutyLimitSummary(canonical.normalizeRosterDays(value).days.find(item => item.legs.length)),
      excess: alertsOf(value).filter(title => /^Jornada (?:acima|próxima)/.test(title)).length }; };
  const unknown = read(REPORT), declared = read(AIMS);
  assert.deepEqual([unknown.minutes, unknown.end, unknown.release, unknown.margin, unknown.summary, unknown.excess], [null, null, '', null, null, 0]);
  assert.deepEqual([unknown.start, unknown.presentation], [Date.parse('2032-10-10T11:00:00Z'), '2032-10-10T08:00'], 'a APZ em BSB é a mesma nos dois relógios');
  assert.deepEqual([declared.minutes, declared.end, declared.release], [835, Date.parse('2032-10-11T00:55:00Z'), '2032-10-10T21:55']);
  assert.notEqual(declared.margin, null);
  assert.notEqual(declared.summary, null);
});

// `eventClockDate` real da Home: é dela que saem a hora de sair, o monitor de trânsito e os avisos.
const homeClock = () => {
  const ast = ts.createSourceFile('Home.tsx', fs.readFileSync('client/src/pages/Home.tsx', 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX), names = ['eventClockDate', 'eventStartDateTime'];
  const found = ast.statements.filter(node => ts.isFunctionDeclaration(node) && names.includes(node.name?.text));
  assert.equal(found.length, names.length);
  const scope = { exports: {}, Date, startInBrasiliaClock: clock.startInBrasiliaClock };
  vm.runInNewContext(ts.transpileModule(found.map(node => `export ${node.getText(ast)}`).join('\n'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText, scope);
  return scope.exports.eventClockDate;
};

test('uma ponta sem fuso não esconde a dúvida da outra: MAO e estação sem revisão, nos dois sentidos', () => {
  // Decolagem em MAO (hora local mudaria 1 h) até ZZZ, e a volta. Cada ponta precisa da própria prova.
  const cases = [['MAO', 'ZZZ'], ['ZZZ', 'MAO']];
  const evidence = (origin, destination, text) => { const [event] = flights(roster([day('10/10/2032', '08:00', [leg(9050, origin, '09:00', destination, '10:55')], '11:25', { base: origin })], text, origin));
    return { event, sides: [clock.startClockProven(event), clock.endClockProven(event), clock.startInBrasiliaClock(event), clock.endInBrasiliaClock(event)] }; };
  for (const [origin, destination] of cases) {
    const { event, sides } = evidence(origin, destination, REPORT), name = `${origin}-${destination}`;
    assert.deepEqual(event.clockUnproven, [origin === 'ZZZ' ? 'start' : 'end'], name);
    assert.deepEqual(sides, [false, false, false, false], name);
    assert.deepEqual(evidence(origin, destination, AIMS).sides, [true, true, true, true], `${name} com Brasília declarada`);
    // BSB é a mesma hora nos dois relógios: a ponta dela continua comprovada.
    assert.deepEqual([evidence('BSB', 'ZZZ', REPORT).sides[2], evidence('ZZZ', 'BSB', REPORT).sides[3]], [true, true]);
    for (const [text, sure] of [[REPORT, false], [AIMS, true]]) {
      const value = roster([day('10/10/2032', '08:00', [leg(9050, origin, '09:00', destination, '10:55')], '11:25', { base: origin })], text, origin);
      const [item] = flights(value), ends = duty.publishedDutyEndpoints([item], item.id), context = contextOf(value);
      // Regra: apresentação, fim, chegada e margem.
      assert.deepEqual([Boolean(ends.start), Boolean(ends.end), Boolean(context.form.presentation), Boolean(context.form.plannedEnd), Boolean(context.scheduledArrival)], [sure, sure, sure, sure, sure], `${name} regra ${text}`);
      assert.equal(regulation.regulationAutomaticAssessment(context, context.form, null).marginMinutes === null, !sure, `${name} margem ${text}`);
      // Lembrete da agenda.
      const blocks = calendar.generateICalendar(value, [], { mode: 'flights' }).match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g).filter(block => !/^UID:.*-verify-scale-/m.test(block));
      for (const block of blocks) assert.deepEqual([/VALARM/.test(block), /STATUS:CONFIRMED/.test(block)], [sure, sure], `${name} lembrete ${text}`);
      // Relógio de pulso.
      const ui = { id: item.id, kind: 'flight', flightNumber: item.flightNumber, origin, destination, presentation: item.presentation, departure: item.departure, arrival: item.arrival, date: new Date(item.startDateTime), day: item.publishedDay, leg: item.leg, canonical: item };
      assert.equal(watch.buildCrewCheckWatchSnapshot([ui], ui, null, Date.parse('2032-10-10T10:30:00Z')).state === 'REPORTING', sure, `${name} relógio ${text}`);
      // Home: a função real que monta a hora do trânsito e da saída.
      assert.equal(Number.isFinite(homeClock()(ui, '08:00').getTime()), sure, `${name} Home ${text}`);
    }
  }
  // A dúvida fica por ponta: MAO→ZZZ→MAO continua com duração comprovada, sem instantes.
  const round = measure(roster([day('10/10/2032', '08:00', [leg(9051, 'MAO', '09:00', 'ZZZ', '10:00'), leg(9052, 'ZZZ', '11:00', 'MAO', '12:00')], '12:30', { base: 'MAO' })], REPORT, 'MAO'));
  assert.deepEqual([round.minutes, round.start, round.end], [270, null, null]);
});

test('base impressa como cidade usa o fuso dos aeroportos dela', () => {
  const reserve = base => { const value = roster([day('10/10/2032', '08:00', [], '14:00', { type: 'ASB', pairingCode: 'ASB', base })], REPORT, base);
    const events = canonical.buildCanonicalRosterEvents(value); return duty.measureCanonicalDuty(events, events[0].id).minutes; };
  for (const base of ['SAO', 'RIO', 'CGH/GRU', 'BSB']) assert.equal(reserve(base), 360, base);
  for (const base of ['ZZZ', 'GRU/MAO', '', undefined]) assert.equal(reserve(base), null, base);
});

test('destinos domésticos revisados para o relógio: medem a jornada e não ampliam o Radar', async () => {
  const zones = await import('../shared/airport-timezones.mjs'), added = Object.entries(zones.reviewedRosterClockTimeZones);
  assert.equal(added.length, 46);
  // Estados com um só fuso IANA. AM e PA têm dois e ficam de fora.
  const byState = { BA: 'Bahia', CE: 'Fortaleza', GO: 'Sao_Paulo', MA: 'Fortaleza', MG: 'Sao_Paulo', MS: 'Campo_Grande', MT: 'Cuiaba', PE: 'Recife', PR: 'Sao_Paulo', RJ: 'Sao_Paulo', RO: 'Porto_Velho', RS: 'Sao_Paulo', SC: 'Sao_Paulo', SP: 'Sao_Paulo' };
  for (const [code, item] of added) {
    assert.equal(item.zone, `America/${byState[item.region.slice(3)]}`, code);
    assert.equal(zones.rosterClockTimeZone(code), item.zone);
    assert.equal(zones.radarAirportTimeZone(code), '', `${code} não entra no Radar`);
  }
  const out = station => measure(roster([day('10/10/2032', '08:00', [leg(9040, 'BSB', '09:00', station, '10:25')], '10:55')])).minutes;
  for (const station of ['UDI', 'NVT', 'JOI', 'IOS', 'LDB', 'PNZ', 'JDO']) assert.equal(out(station), 175, station);
  for (const station of ['CMG', 'AFL', 'BVH', 'TBT', 'ATM', 'DOU']) assert.equal(out(station), null, `${station}: outro fuso ou sem revisão`);
});

test('as duas pontas em outro fuso: duração comprovada, horário não', () => {
  const both = day('10/10/2032', '08:00', [leg(9023, 'MAO', '09:00', 'BSB', '12:55'), leg(9024, 'BSB', '14:00', 'MAO', '15:55')], '16:25', { base: 'MAO' });
  const value = roster([both], REPORT, 'MAO'), measured = measure(value), events = flights(value);
  assert.deepEqual([measured.state, measured.minutes, measured.start, measured.end], ['available', 505, null, null]);
  assert.deepEqual(duty.publishedDutyEndpoints(events, events[0].id), { start: null, end: null });
  const context = contextOf(value), assessment = regulation.regulationAutomaticAssessment(context, context.form, null);
  assert.deepEqual([context.form.presentation, context.form.plannedEnd, context.scheduledArrival, context.plannedEndSource], ['', '', null, 'missing']);
  assert.deepEqual([assessment.marginMinutes, assessment.normalDutyEnd, assessment.projectedDutyEnd], [null, null, null]);
  assert.equal(limits.provenWork(events).duties[0].proven, false);
  assert.equal(limits.provenWork(events).leftOutBetween(Date.parse('2032-10-01T03:00:00Z'), Date.parse('2032-11-01T03:00:00Z')), 1);
  const declared = contextOf(roster([both], AIMS, 'MAO'));
  assert.deepEqual([declared.form.presentation, declared.form.plannedEnd], ['2032-10-10T08:00', '2032-10-10T16:25']);
});

test('as duas pontas em outro fuso: o excesso só é afirmado com o relógio declarado', () => {
  const long = day('10/10/2032', '08:00', [leg(9025, 'MAO', '09:00', 'BSB', '12:55'), leg(9026, 'BSB', '19:30', 'MAO', '21:25')], '21:55', { base: 'MAO' });
  const excess = text => alertsOf(roster([long], text, 'MAO')).filter(title => /^Jornada (?:acima|próxima)/.test(title));
  assert.equal(measure(roster([long], REPORT, 'MAO')).minutes, 835);
  assert.deepEqual(excess(REPORT), []);
  assert.equal(engine.getPublishedDutyLimitSummary(canonical.normalizeRosterDays(roster([long], REPORT, 'MAO')).days.find(item => item.legs.length)), null);
  assert.notEqual(engine.getPublishedDutyLimitSummary(canonical.normalizeRosterDays(roster([long], AIMS, 'MAO')).days.find(item => item.legs.length)), null);
});

test('horário de verão: hora repetida ou troca dentro da jornada não prova duração', () => {
  const arrival = day('06/11/2032', '20:00', [leg(9027, 'BSB', '21:00', 'JFK', '01:30', { isNextDay: true })], '01:50', { isNextDay: true });
  const [event] = flights(roster([arrival]));
  assert.deepEqual(event.clockUnproven, ['end']);
  assert.equal(measure(roster([arrival])).minutes, null);
  assert.equal(measure(local([arrival])).minutes, null);
  // Sai antes e volta depois da troca, no mesmo aeroporto.
  const around = day('06/11/2032', '20:00', [leg(9028, 'JFK', '21:00', 'MIA', '23:59'), leg(9029, 'MIA', '03:30', 'JFK', '06:30', { isNextDay: true })], '07:00', { isNextDay: true, base: 'JFK' });
  assert.equal(measure(roster([around], REPORT, 'JFK')).minutes, null);
  // A apresentação cai na hora repetida, ainda que a decolagem não.
  const report = day('07/11/2032', '01:30', [leg(9030, 'JFK', '03:00', 'BSB', '14:30')], '15:00', { base: 'JFK' });
  assert.equal(measure(local([report])).minutes, null);
  assert.equal(duty.publishedDutyEndpoints(flights(local([report])), flights(local([report]))[0].id).start, null);
});

test('madrugada: 00:20 BSB → 00:05 MAO são 45 min, não um dia a mais', () => {
  const short = extra => day('10/10/2032', null, [leg(9031, 'BSB', '00:20', 'MAO', '00:05', extra)], null, { dutyReportSource: 'absent', dutyDebriefSource: 'absent', isNextDay: Boolean(extra?.isNextDay) });
  const back = day('11/10/2032', '08:00', [leg(9032, 'MAO', '09:00', 'BSB', '12:55')], '13:25');
  for (const extra of [undefined, { isNextDay: true }]) {
    const events = canonical.buildCanonicalRosterEvents(local([short(extra), back]));
    assert.equal(span(events[0]), 45);
    assert.equal(events[0].clockUnproven, undefined);
    assert.equal(events.find(event => event.kind === 'stay').startDateTime, '2032-10-10T04:05:00.000Z', 'o pernoite começa no mesmo dia');
  }
  // (+1) impresso contradiz a leitura local: nada é corrigido nem comprovado.
  const [marked] = flights(local([short({ arrivalTime: '00:05(+1)', isNextDay: true })]));
  assert.deepEqual(marked.clockUnproven, ['end']);
  // Sem relógio declarado, a própria virada de dia é ambígua.
  const [unknown] = flights(roster([short()]));
  assert.deepEqual(unknown.clockUnproven, ['end']);
  const timed = day('10/10/2032', '23:20', [leg(9031, 'BSB', '00:20', 'MAO', '00:05')], '00:35');
  assert.equal(measure(roster([timed])).minutes, null);
});

test('repouso fora da base: só é comprovado no mesmo arquivo importado ou com o relógio declarado', () => {
  const out = (date = '10/10/2032') => day(date, '17:00', [leg(9033, 'BSB', '18:00', 'MAO', '19:55')], '20:25');
  const back = (date = '11/10/2032') => day(date, '05:00', [leg(9034, 'MAO', '06:00', 'BSB', '09:55')], '10:25');
  const file = (days, text) => clock.withImportedDocument(roster(days, text)).days;
  const OTHER = `${REPORT} segunda via`;
  const joined = days => ({ ...roster(days, ''), month: 11 });
  const minutes = days => restOf(joined(days)).restMinutes;
  const stay = days => canonical.normalizeRosterDays(joined(days)).days.find(item => item.continuityInferred);
  const short = days => alertsOf({ ...joined(days), month: 10 }).filter(title => title === 'Repouso mínimo entre jornadas não atingido').length;
  assert.equal(minutes(file([out(), back()], REPORT)), 515, 'um arquivo só');
  assert.equal(minutes(file([out('31/10/2032'), back('01/11/2032')], REPORT)), 515, 'um arquivo que cobre a virada do mês');
  // Dois arquivos com dias do mesmo mês: a data não prova que vieram da mesma fonte.
  const mixed = [...file([out()], REPORT), ...file([back()], OTHER)];
  assert.equal(minutes(mixed), undefined);
  assert.equal(short(mixed), 0);
  assert.equal(minutes([...file([out()], AIMS), ...file([back()], REPORT)]), undefined);
  assert.equal(minutes([...file([out()], AIMS), ...file([back()], `${AIMS}\nsegunda via`)]), 515, 'dois arquivos, os dois com Brasília declarada');
  assert.equal(short([...file([out()], AIMS), ...file([back()], AIMS)]), 1);
  // Escala guardada sem a marca do arquivo: desconhecido, mesmo no mesmo mês e com o texto salvo.
  assert.equal(minutes([out(), back()]), undefined);
  assert.equal(restOf(roster([out(), back()], REPORT)).restMinutes, undefined);
  // Mais de 12 h de intervalo: o pernoite aparece, sem duração afirmada.
  const late = () => day('11/10/2032', '20:00', [leg(9034, 'MAO', '21:00', 'BSB', '23:59')], '23:59');
  assert.equal(stay(file([out(), late()], REPORT)).continuityHours > 12, true);
  assert.equal(stay([...file([out()], REPORT), ...file([late()], OTHER)]).continuityHours, null);
  // Na hora de Brasília dos dois lados, a origem não muda o resultado.
  const near = [day('10/10/2032', '17:00', [leg(9037, 'BSB', '18:00', 'GRU', '19:45')], '20:15'), day('11/10/2032', '05:00', [leg(9038, 'GRU', '06:00', 'BSB', '07:45')], '08:15')];
  assert.equal(minutes([...file([near[0]], REPORT), ...file([near[1]], OTHER)]), 525);
});

test('a marca do arquivo entra uma vez na importação e acompanha o dia', () => {
  const [first] = clock.withImportedDocument(roster([oneWayLocal])).days, [again] = clock.withImportedDocument(roster([oneWayLocal])).days;
  assert.ok(first.clockDocument); assert.equal(first.clockDocument, again.clockDocument, 'o mesmo arquivo tem a mesma marca');
  assert.equal(first.clockBasis, 'unknown');
  assert.doesNotMatch(first.clockDocument, /SINTETICO|Roster/);
  const kept = canonical.normalizeRosterDays({ ...roster([JSON.parse(JSON.stringify(first))]), rawText: AIMS }).days.find(item => item.legs.length);
  assert.deepEqual([kept.clockDocument, kept.clockBasis], [first.clockDocument, 'unknown']);
  assert.equal(clock.withImportedDocument(roster([oneWayLocal], '')).days[0].clockDocument, undefined, 'sem texto não há marca');
});

// Função interna real de um módulo que lê import.meta, sem rede nem gravação.
const internal = async (name, binding) => {
  const { outputFiles: [bundle] } = await build({ entryPoints: [lib(name)], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent', define: { 'import.meta.env': '{}' }, alias: { '@': './client/src', '@shared': './shared' },
    plugins: [{ name: 'expose', setup: b => b.onLoad({ filter: new RegExp(`${name}\\.ts$`) }, args => ({ loader: 'ts', contents: `${fs.readFileSync(args.path, 'utf8')}\nexport { ${binding} as syntheticInternal };` })) }] });
  return (await import(`data:text/javascript;base64,${Buffer.from(bundle.text).toString('base64')}`)).syntheticInternal;
};

test('a cópia salva perde o texto: o relógio e o horário da folga já estão em cada dia', async () => {
  const trim = await internal('databaseClient', 'trimHeavyRosterBackupPayload'), withoutRawText = await internal('rosterArchive', 'withoutRawText');
  const REST = '12-Oct-2032 DO 22:00 BSB 22:00 BSB 21:59(+1) 21:59(+1) 0:00';
  const off = day('12/10/2032', null, [], null, { type: 'DO', pairingCode: 'DO', dutyReportSource: 'absent', dutyDebriefSource: 'absent', rawText: REST });
  const bare = value => JSON.parse(JSON.stringify({ ...value, rawText: '', days: value.days.map(item => ({ ...item, rawText: '' })) }));
  const account = value => bare(trim({ roster: value }).roster);
  const archive = value => JSON.parse(JSON.stringify(withoutRawText(value)));
  for (const [name, save] of [['conta', account], ['arquivo', archive]]) {
    const declared = save(roster([oneWayBrasilia, off], AIMS)), unknown = save(roster([oneWayLocal, off], REPORT));
    assert.equal(declared.rawText, '', name);
    assert.equal(measure(declared).minutes, 265, `${name}: Brasília declarada continua valendo sem o texto`);
    assert.equal(measure(unknown).minutes, null, `${name}: sem declaração continua desconhecido`);
    for (const saved of [declared, unknown]) assert.deepEqual(saved.days[1].publishedRestWindow, { start: '22:00', end: '21:59(+1)' }, name);
  }
  // Importada nesta versão: a marca do arquivo e o horário da folga atravessam juntos a normalização.
  const kept = canonical.normalizeRosterDays(account(clock.withImportedDocument(roster([oneWayLocal, off])))).days;
  assert.ok(kept.find(item => item.legs.length).clockDocument);
  assert.equal(kept.find(item => item.date === off.date && item.pairingCode === 'DO').publishedRestWindow.start, '22:00');
  assert.equal(measure(bare(roster([oneWayBrasilia], AIMS))).minutes, null, 'cópia antiga, já sem texto e sem marca: desconhecido');
});

test('agenda: nota, estado e lembrete por etapa, no ICS e no evento do Google', async () => {
  const back = day('10/10/2032', '08:00', [leg(9035, 'MAO', '09:00', 'BSB', '12:55')], '13:25');
  const google = await internal('googleCalendarSync', 'parseIcalEvents');
  const prepared = fs.readFileSync(lib('calendarExport'), 'utf8').includes('verify-scale-'), sure = [true, false, true];
  const read = (item, text, endProven, mode = 'flights') => {
    const ical = calendar.generateICalendar(roster([item], text), [], { mode }), blocks = ical.match(/BEGIN:VEVENT[\s\S]*?END:VEVENT/g), events = google(ical, 'SINTETICO');
    assert.equal(events.length, blocks.length);
    const states = blocks.map((block, index) => {
      const event = events[index], state = { confirmed: /STATUS:CONFIRMED/.test(block), note: /Horário a conferir/.test(block), reminder: /VALARM/.test(block) };
      assert.equal(event.status, state.confirmed ? undefined : 'tentative');
      assert.equal(/Horário a conferir/.test(event.description), state.note);
      assert.equal(event.reminders.useDefault, false); assert.equal(event.reminders.overrides.length > 0, state.reminder);
      return [state.confirmed, state.note, state.reminder];
    });
    // Só na fonte preparada: o aviso "Verificar escala oficial" começa no fim da jornada e depende só dele.
    const isCheck = blocks.map(block => /^UID:.*-verify-scale-/m.test(block)), checks = states.filter((_, index) => isCheck[index]);
    if (prepared) assert.deepEqual(checks, [endProven ? sure : [false, true, false]]); else assert.equal(checks.length, 0);
    return states.filter((_, index) => !isCheck[index]);
  };
  // Ida e volta: jornada com as pontas em BSB; cada etapa tem uma ponta em MAO.
  assert.deepEqual(read(roundTripLocal, REPORT, true), [
    [true, true, true],    // a jornada: pontas comprovadas, mas a descrição lista horários em MAO
    [false, true, true],   // BSB-MAO: a decolagem é certa, a chegada não
    [false, true, false],  // MAO-BSB: a decolagem não é certa
  ]);
  assert.deepEqual(read(roundTripLocal, AIMS, true), [sure, sure, sure]);
  assert.deepEqual(read(day('10/10/2032', '08:00', [leg(9003, 'BSB', '09:00', 'GRU', '10:45')], '11:15'), REPORT, true), [sure, sure]);
  assert.deepEqual(read(oneWayLocal, REPORT, false), [[false, true, true], [false, true, true]]);
  assert.deepEqual(read(back, REPORT, true), [[false, true, false], [false, true, false]]);
  assert.deepEqual(read(back, AIMS, true), [sure, sure]);
  assert.deepEqual(read(day('10/10/2032', '08:00', [], '14:00', { type: 'ASB', pairingCode: 'ASB', base: 'MAO' }), REPORT, false, 'duties'), [[false, true, false]]);
  // Identificador e horários publicados não mudam com o relógio.
  const fixed = text => calendar.generateICalendar(roster([roundTripLocal], text), [], { mode: 'flights' }).match(/^(?:UID|DTSTART|DTEND|SUMMARY).*$/gm);
  assert.deepEqual(fixed(REPORT), fixed(AIMS));
});

test('relógio de pulso: não há contagem para uma apresentação sem relógio comprovado', () => {
  const back = day('10/10/2032', '08:00', [leg(9036, 'MAO', '09:00', 'BSB', '12:55')], '13:25');
  const snapshot = text => { const [event] = flights(roster([back], text));
    const ui = { id: event.id, kind: 'flight', flightNumber: event.flightNumber, origin: event.origin, destination: event.destination, presentation: event.presentation, departure: event.departure, arrival: event.arrival, date: new Date(event.startDateTime), day: event.publishedDay, leg: event.leg, canonical: event };
    return watch.buildCrewCheckWatchSnapshot([ui], ui, null, Date.parse('2032-10-10T10:30:00Z')); };
  assert.equal(snapshot(AIMS).state, 'REPORTING');
  assert.notEqual(snapshot(REPORT).state, 'REPORTING');
});
