// Jornada longa que termina no mesmo dia: excesso comprovado vira alerta, leitura duvidosa não. Só dados sintéticos.
import assert from 'node:assert/strict';
import { test, after } from 'node:test';
import { loadClientModules } from './lib/ts-module-harness.mjs';

const modules = loadClientModules({ files: ['client/src/lib/complianceEngine.ts'], expose: { complianceEngine: ['getDayTimingConfidence'] }, prefix: 'synthetic-long-duty-' });
after(() => modules.cleanup());
const engine = modules.load('complianceEngine');

const AIMS = 'Escala SINTETICA Convertida para padrão AIMS\nTimezone -3: Brasília';
const leg = (number, origin, departureTime, destination, arrivalTime, extra = {}) => ({ flightNumber: `LA${number}`, origin, destination, departureTime, arrivalTime, workType: 'OP', aircraftType: '320', ...extra });
const day = (dutyReport, legs, dutyDebrief, extra = {}) => ({ date: '10/10/2032', year: 2032, month: 10, type: 'VOO', pairingCode: 'SYN', base: 'BSB', hotel: null, isNextDay: false,
  dutyReport, dutyDebrief, dutyReportSource: 'published', dutyDebriefSource: 'published', dutyHours: null, flyingHours: null, rawText: 'SINTETICO', legs, ...extra });
const analyze = (item, rawText = AIMS) => engine.analyzeCompliance({ crewName: 'SINTETICO', crewId: '0', base: 'BSB', rank: 'CC', airline: 'LA', year: 2032, month: 10, days: [item], rawText });
const excess = (item, rawText) => analyze(item, rawText).alerts.filter(alert => /Jornada acima do limite RBAC 117/.test(alert.title));
const check = item => analyze(item).checks.find(item => item.key === 'duty').state;

// 07:00 a 20:30 = 13h30, quatro etapas; a Tabela B.1 dá 12 h para início às 07 h com 3 ou 4 etapas.
const four = [leg(9101, 'BSB', '08:00', 'GRU', '09:45'), leg(9102, 'GRU', '11:00', 'CNF', '12:15'), leg(9103, 'CNF', '14:00', 'GRU', '15:20'), leg(9104, 'GRU', '18:15', 'BSB', '20:00')];
const proven = day('07:00', four, '20:30');

test('excesso comprovado no mesmo dia vira alerta confirmado, com o cálculo', () => {
  const [alert, ...others] = excess(proven);
  assert.equal(others.length, 0);
  assert.equal(alert.severity, 'error');
  assert.equal(alert.classification, 'confirmada');
  assert.doesNotMatch(alert.title, /Leitura incerta/);
  assert.match(alert.description, /13h30.*12h/);
  assert.equal(check(proven), 'above');
});

test('o limite da tabela não mudou: no limite exato não há excesso, um minuto acima há', () => {
  assert.equal(excess(day('07:00', [...four.slice(0, 3), leg(9104, 'GRU', '16:45', 'BSB', '18:30')], '19:00')).length, 0);
  assert.equal(excess(day('07:00', [...four.slice(0, 3), leg(9104, 'GRU', '16:45', 'BSB', '18:31')], '19:01')).length, 1);
});

test('a jornada que passa da meia-noite continua como antes', () => {
  const night = day('13:00', [leg(9105, 'BSB', '14:00', 'GRU', '15:45'), leg(9106, 'GRU', '17:00', 'CNF', '18:15'), leg(9107, 'CNF', '23:15', 'BSB', '00:40', { isNextDay: true })], '01:10', { isNextDay: true });
  assert.equal(engine.getDayTimingConfidence(night).status, 'ok');
  assert.equal(excess(night).length, 1);
});

const doubtful = {
  'liberação sem origem publicada': day('07:00', four, '20:30', { dutyDebriefSource: 'estimated' }),
  'apresentação sem origem': day('07:00', four, '20:30', { dutyReportSource: 'unknown' }),
  'liberação muito depois do pouso (coluna vizinha)': day('07:00', four.slice(0, 2), '20:30'),
  'etapas que não se ligam': day('07:00', [four[0], leg(9108, 'POA', '18:15', 'BSB', '20:00')], '20:30'),
  'duas jornadas no mesmo dia': day('01:00', [leg(9109, 'BSB', '02:00', 'GRU', '03:45'), leg(9110, 'GRU', '19:00', 'BSB', '20:45', { presentationTime: '18:00' })], '21:15'),
  'duas etapas com intervalo de pernoite': day('05:00', [leg(9111, 'BSB', '06:00', 'GRU', '07:45'), leg(9112, 'GRU', '19:00', 'BSB', '20:45')], '21:15'),
  'texto de continuação de outra coluna': day('07:00', four, '20:30', { rawText: 'SINTETICO (...)' }),
  'etapa sem horário de chegada': day('07:00', [...four.slice(0, 3), { ...four[3], arrivalTime: '' }], '20:30'),
};
for (const [name, item] of Object.entries(doubtful)) test(`continua sem alerta de excesso: ${name}`, () => {
  assert.equal(excess(item).length, 0);
  assert.notEqual(check(item), 'above');
});

test('relógio desconhecido entre fusos não vira excesso confirmado', () => {
  const zones = day('08:00', [leg(9113, 'MAO', '09:00', 'BSB', '12:55'), leg(9114, 'BSB', '13:45', 'GRU', '15:30'), leg(9115, 'GRU', '19:30', 'BSB', '21:15')], '21:45');
  assert.equal(excess(zones, 'Roster Report SINTETICO 01-Oct-2032 to 31-Oct-2032').length, 0);
  assert.equal(excess(zones).length, 1);
});

test('jornada longa até estação sem fuso revisado: sem alerta nem margem; com Brasília declarada, o mesmo par alerta', () => {
  const away = day('07:00', [...four.slice(0, 3), leg(9116, 'GRU', '18:15', 'ZZZ', '20:00')], '20:30');
  const REPORT = 'Roster Report SINTETICO 01-Oct-2032 to 31-Oct-2032';
  const about = rawText => analyze(away, rawText).alerts.filter(alert => /^Jornada (?:acima|próxima)/.test(alert.title));
  assert.equal(about(REPORT).length, 0);
  assert.notEqual(analyze(away, REPORT).checks.find(item => item.key === 'duty').state, 'above');
  const [declared, ...others] = about(AIMS);
  assert.equal(others.length, 0);
  assert.equal(declared.classification, 'confirmada');
  assert.equal(check(away), 'above');
});
