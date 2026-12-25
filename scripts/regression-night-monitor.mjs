// Madrugadas em Alertas: Lei 13.475/2017, art. 42, e ACT 3.3.14 (2 consecutivas, 4 em 168h contadas da
// apresentação, reinício após 48h livres). Motor real, dados sintéticos, fonte base ou preparada.
import assert from 'node:assert/strict';
import { loadClientModules, TYPE_ONLY_PDF_PARSER_STUB } from './lib/ts-module-harness.mjs';

const store = new Map();
globalThis.localStorage = { getItem: key => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)) };
const modules = loadClientModules({ prefix: 'crewcheck-night-monitor-', stubs: TYPE_ONLY_PDF_PARSER_STUB,
  files: ['client/src/lib/complianceEngine.ts', 'client/src/lib/nightMonitor.ts', 'client/src/lib/alertPhoneNotice.ts', 'client/src/lib/alertReviewStore.ts'] });
const { analyzeCompliance, analyzeNightMonitor } = modules.load('complianceEngine');
const { fullWindowAhead, consecutiveLevel, windowLevel } = modules.load('nightMonitor');
const { phoneNoticeDue, recordPhoneNotice } = modules.load('alertPhoneNotice');

const d = day => `${String(day).padStart(2, '0')}/10/2032`;
const at = (day, clock) => Date.parse(`2032-10-${String(day).padStart(2, '0')}T${clock}:00-03:00`);
const flight = (day, report, departure, arrival, release) => ({ date: d(day), dayNumber: day, month: 10, year: 2032, type: 'VOO', pairingCode: 'SYN', base: 'GRU',
  dutyReport: report, dutyDebrief: release, dutyReportSource: 'published', dutyDebriefSource: 'published', dutyHours: null, flyingHours: null, isNextDay: false, hotel: null,
  legs: [{ flightNumber: `LA99${String(day).padStart(2, '0')}`, origin: 'GRU', destination: 'REC', departureTime: departure, arrivalTime: arrival, presentationTime: report, workType: 'OP' }] });
const night = (day, report = '01:00', departure = '02:00') => flight(day, report, departure, '04:30', '05:00');
const daytime = day => flight(day, '12:00', '13:00', '16:00', '16:30');
const standby = (day, report, release) => ({ ...daytime(day), type: 'HSB', pairingCode: 'HSB', dutyReport: report, dutyDebrief: release, legs: [] });
const roster = days => ({ crewName: 'SYNTHETIC', crewId: 'qa', base: 'GRU', rank: 'CC', month: 10, year: 2032, rawText: '', days });
const nightAlerts = result => result.alerts.filter(alert => /madrugada/i.test(alert.title));

try {
  // Sequência e isoladas: a jornada diurna separa; 48h livres também.
  let days = [night(1), night(2), daytime(3), night(5)];
  let monitor = analyzeNightMonitor(roster(days));
  assert.deepEqual(monitor.runs.map(run => run.flatMap(item => item.nights)), [[d(1), d(2)], [d(5)]]);
  assert.equal(monitor.maxConsecutive, 2); assert.equal(consecutiveLevel(monitor), 'limit'); assert.equal(windowLevel(monitor), 'ok');
  assert.equal(nightAlerts(analyzeCompliance(roster(days))).length, 0, 'no limite não é alerta');
  assert.match(monitor.legalReference, /13\.475.*art\. 42.*3\.3\.14/);

  // Voo que cruza a meia-noite conta uma vez, na madrugada em que foi trabalhado.
  monitor = analyzeNightMonitor(roster([flight(6, '22:00', '23:00', '02:00', '02:30')]));
  assert.deepEqual(monitor.journeys.map(item => [item.date, item.nights]), [[d(6), [d(7)]]]);

  // Sem madrugadas o painel continua com dados.
  monitor = analyzeNightMonitor(roster([daytime(3)]));
  assert.equal(monitor.journeys.length, 0); assert.equal(monitor.busiest, null); assert.equal(windowLevel(monitor), 'ok');

  // Quatro madrugadas e outra programação na mesma janela: um aviso, com a causa.
  const four = [night(1), night(2), daytime(3), night(4), night(5)];
  monitor = analyzeNightMonitor(roster([...four, daytime(6)]));
  let ahead = fullWindowAhead(monitor, at(5, '10:00'));
  assert.equal(ahead.nights.length, 4); assert.equal(ahead.next.date, d(6)); assert.equal(ahead.next.start, at(6, '12:00')); assert.equal(ahead.next.availability, false);
  assert.equal(ahead.until, at(8, '01:00'), '168h contadas da primeira apresentação');
  assert.equal(windowLevel(monitor), 'limit');
  assert.equal(fullWindowAhead(monitor, at(8, '01:00')), null, 'janela encerrada');
  assert.equal(fullWindowAhead(monitor, at(6, '17:00')), null, 'sem outra programação pela frente');
  assert.equal(fullWindowAhead(analyzeNightMonitor(roster(four)), at(5, '10:00')), null, 'quatro sem próxima programação');
  assert.equal(fullWindowAhead(analyzeNightMonitor(roster([night(1), night(2), daytime(3), night(4), daytime(6)])), at(5, '10:00')), null, 'três madrugadas');
  assert.equal(fullWindowAhead(analyzeNightMonitor(roster([...four, daytime(7)])), at(5, '10:00')), null, '48h livres antes da próxima reiniciam a contagem');
  ahead = fullWindowAhead(analyzeNightMonitor(roster([...four, standby(6, '00:30', '08:00')])), at(5, '10:00'));
  assert.equal(ahead.next.availability, true, 'sobreaviso: só vira a quinta se acionado');
  assert.equal(ahead.nights.length, 4);

  // Quinta madrugada: um único alerta, com número, limite, datas e fonte.
  const five = [...four, daytime(6), night(7)];
  let result = analyzeCompliance(roster(five)), alerts = nightAlerts(result);
  assert.equal(result.metrics.maxNightOps168hCount, 5); assert.equal(alerts.length, 1); assert.equal(alerts[0].code, 'NIGHT_168H_LIMIT');
  assert.match(alerts[0].explain.fact, /^5 madrugadas em 168 h; o limite é 4\.$/);
  assert.match(alerts[0].explain.programming, /A que passa do limite é 07\/10\/2032 \(LA9907\)/);
  assert.match(alerts[0].explain.rule, /art\. 42.*3\.3\.14/);
  assert.equal(fullWindowAhead(analyzeNightMonitor(roster(five)), at(5, '10:00')), null, 'quinta já publicada é alerta, não aviso');

  // 168h contam da apresentação (01:00), não da decolagem (02:00): dia 8 às 01:30 já é outra janela.
  result = analyzeCompliance(roster([...four, daytime(6), night(8, '00:30', '01:30')]));
  assert.equal(result.metrics.maxNightOps168hCount, 4); assert.equal(nightAlerts(result).length, 0);
  result = analyzeCompliance(roster([...four, daytime(6), night(8, '00:05', '00:55')]));
  assert.equal(result.metrics.maxNightOps168hCount, 5, 'antes de completar 168h ainda conta');

  // Sequência e 168h ao mesmo tempo continuam sendo um alerta só.
  result = analyzeCompliance(roster([night(1), night(2), night(3), night(4), night(5)])); alerts = nightAlerts(result);
  assert.equal(alerts.length, 1); assert.equal(alerts[0].code, 'NIGHT_WORKED_SEQUENCE');
  assert.match(alerts[0].explain.fact, /5 jornadas seguidas de madrugada; o limite é 2\. 5 madrugadas em 168 h; o limite é 4\./);

  // Sobreaviso sem acionamento não conta e não gera alerta.
  result = analyzeCompliance(roster([...four, standby(6, '00:30', '08:00')]));
  assert.equal(result.metrics.maxNightOps168hCount, 4); assert.equal(nightAlerts(result).length, 0);

  // Celular: só limite ultrapassado, uma vez por fato, por conta, e nunca de mês encerrado.
  const identity = { occurrence: 'o', version: 'v1' }, now = at(5, '10:00'), month = { year: 2032, month: 10 }, over = { code: 'NIGHT_168H_LIMIT' };
  assert.equal(phoneNoticeDue(over, identity, month, now), false, 'sem conta não notifica');
  store.set('crewcheck_auth_token', 'synthetic'); store.set('crewcheck_auth_user', JSON.stringify({ id: 'A' }));
  assert.equal(phoneNoticeDue({ code: 'night-sequence-pending' }, identity, month, now), false);
  assert.equal(phoneNoticeDue({}, identity, month, now), false);
  assert.equal(phoneNoticeDue({ severity: 'warning', classification: 'atencao' }, identity, month, now), false, 'ponto de atenção não notifica');
  assert.equal(phoneNoticeDue({ severity: 'error', classification: 'dados_insuficientes' }, identity, month, now), false);
  assert.equal(phoneNoticeDue(over, identity, { year: 2032, month: 9 }, now), false);
  assert.equal(phoneNoticeDue(over, identity, month, now), true);
  for (const exceeded of [{ code: 'WEEKLY_WORK_LIMIT' }, { code: 'MONTHLY_WORK_LIMIT' }, { code: 'SINGLE_DAY_OFF_LIMIT' }, { severity: 'error', classification: 'confirmada' }]) {
    assert.equal(phoneNoticeDue(exceeded, identity, month, now), true, JSON.stringify(exceeded));
  }
  recordPhoneNotice(identity);
  assert.equal(phoneNoticeDue(over, identity, month, now), false);
  assert.equal(phoneNoticeDue(over, { ...identity, version: 'v2' }, month, now), true, 'escala alterada pode notificar de novo');
  store.set('crewcheck_auth_user', JSON.stringify({ id: 'B' }));
  assert.equal(phoneNoticeDue(over, identity, month, now), true, 'outra conta tem o próprio registro');
  console.log('PASS madrugadas: sequência, isoladas, aviso antes da quinta, alerta único com a causa, 168h da apresentação e notificação única', process.env.TZ || '');
} finally { modules.cleanup(); }
