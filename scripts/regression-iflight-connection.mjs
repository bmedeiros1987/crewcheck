// Conexão do iFlight por conta. Dados sintéticos; rode após scripts/v139/apply.mjs para conferir também o Home preparado.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test, beforeEach } from 'node:test';

const store = new Map();
globalThis.localStorage = { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => { store.set(key, String(value)); }, removeItem: (key) => { store.delete(key); } };
globalThis.window = new EventTarget();
const api = await import('../client/src/lib/iflightConnection.ts');

const HOUR = 3_600_000, NOW = Date.UTC(2032, 0, 10, 15);
const signIn = (id) => { store.set('crewcheck_auth_token', `t-${id}`); store.set('crewcheck_auth_user', JSON.stringify({ id })); };
const leg = (n, dep, extra = {}) => ({ flightNumber: `LA${9600 + n}`, origin: 'AAA', destination: 'BBB', departureTime: dep, arrivalTime: '23:00', ...extra });
const roster = (times = ['08:00', '09:00', '10:00', '11:00'], extra = {}) => ({
  crewId: '000123', crewName: 'SINTETICO', year: 2032, month: 1, rawText: 'Roster Report 01-Jan-2032 to 31-Jan-2032',
  days: times.map((time, index) => ({ date: `${String(index + 1).padStart(2, '0')}/01/2032`, type: 'VOO', legs: [leg(index, time)] })), ...extra,
});
const pdf = (stamp) => new Blob([`%PDF-1.4\n<< /CreationDate (D:${stamp}Z) >>`]);
beforeEach(() => { store.clear(); signIn('a'); });

test('estado e última atualização ficam na conta; a outra conta não vê nem altera', () => {
  api.startIFlightRun(NOW);
  assert.ok(api.recordIFlightRoster('a', roster(), NOW - HOUR, NOW));
  signIn('b');
  assert.equal(api.iflightStatus(api.readIFlightConnection(), NOW), 'disconnected');
  assert.equal(api.isIFlightRunActive(NOW), false, 'a troca de conta não herda a conexão aberta');
  assert.equal(api.recordIFlightRoster('a', roster(['12:00']), NOW, NOW), false, 'resposta atrasada de A não grava com B aberta');
  assert.equal(api.reviewIFlightRoster(roster(), roster(['12:00']), NOW - 9 * HOUR), 'import', 'B não herda a emissão de A');
  signIn('a');
  assert.equal(api.readIFlightConnection().updatedAt, NOW - HOUR);
  store.delete('crewcheck_auth_token');
  assert.equal(api.startIFlightRun(NOW), false);
});

test('a janela dura 30 minutos e só termina com um relatório válido', () => {
  api.startIFlightRun(NOW);
  assert.equal(api.isIFlightRunActive(NOW + HOUR), false);
  assert.equal(api.isIFlightRunActive(NOW + HOUR / 4), true);
  // Arquivo inválido ou cancelado nunca chega ao registro; outra origem chega e não conta.
  assert.equal(api.recordIFlightRoster('a', { ...roster(), rawText: 'AIMS' }, NOW, NOW), false);
  assert.equal(api.isIFlightRunActive(NOW + HOUR / 4), true, 'a próxima leitura continua protegida');
  assert.equal(api.recordIFlightRoster('a', roster(), NOW, NOW), true);
  assert.equal(api.isIFlightRunActive(NOW + HOUR / 4), false);
});

test('PDF antigo e idêntico não abre caminho para uma revisão intermediária', () => {
  const T1 = NOW - 3 * HOUR, T15 = NOW - 2 * HOUR, T2 = NOW - HOUR, changed = roster(['08:00', '09:00', '10:00', '11:40']);
  api.recordIFlightRoster('a', roster(), T2, NOW);
  assert.equal(api.reviewIFlightRoster(roster(), roster(), T1), 'older', 'idêntico, mas emitido antes');
  api.recordIFlightRoster('a', roster(), T1, NOW);
  assert.equal(api.readIFlightConnection().updatedAt, T2);
  assert.equal(api.reviewIFlightRoster(changed, roster(), T15), 'older');
  assert.equal(api.reviewIFlightRoster(changed, roster(), T2 + 1), 'import');
});

test('ativar à mão um PDF antigo ou sem emissão não simula atualização', () => {
  const T1 = NOW - 30 * HOUR, T2 = NOW - HOUR, changed = roster(['08:00', '09:00', '10:00', '11:40']);
  api.startIFlightRun(NOW);
  api.recordIFlightRoster('a', roster(), T2, NOW);
  api.recordIFlightRoster('a', changed, T1, NOW);
  assert.equal(api.iflightStatus(api.readIFlightConnection(), NOW), 'stale', 'a escala ativa é a antiga');
  assert.equal(api.reviewIFlightRoster(roster(), changed, T2 - 1), 'older', 'a maior emissão não regride');
  api.recordIFlightRoster('a', roster(['07:00']), 0, NOW);
  assert.equal(api.iflightStatus(api.readIFlightConnection(), NOW), 'stale');
  assert.equal(api.readIFlightConnection().updatedAt, 0);
});

test('cada mês e cada tripulante tem sua própria emissão, mesmo com outro mês ativo', () => {
  const february = roster(undefined, { month: 2 });
  api.recordIFlightRoster('a', february, NOW, NOW);
  assert.equal(api.reviewIFlightRoster(roster(), february, NOW - HOUR), 'import', 'janeiro não herda a emissão de fevereiro');
  api.recordIFlightRoster('a', roster(), NOW, NOW);
  assert.equal(api.reviewIFlightRoster({ ...february, days: [] }, roster(), NOW - HOUR), 'older', 'fevereiro continua protegido');
  assert.equal(api.reviewIFlightRoster({ ...roster(), crewId: '456' }, { days: [] }, NOW - HOUR), 'import');
  api.recordIFlightRoster('a', roster(undefined, { year: 2031, month: 12 }), NOW, NOW);
  assert.equal(api.reviewIFlightRoster(roster(undefined, { year: 2031, month: 12 }), roster(), NOW - HOUR), 'older', 'mês passado também não regride');
});

test('na importação manual, o problema aparece na confirmação', () => {
  api.recordIFlightRoster('a', roster(), NOW, NOW);
  const old = roster(['07:00']), other = roster(undefined, { crewId: '456' }), fine = roster(['07:00']);
  api.reviewIFlightRoster(old, roster(), NOW - HOUR);
  api.reviewIFlightRoster(other, roster(), NOW + HOUR);
  api.reviewIFlightRoster(fine, roster(), NOW + HOUR);
  assert.match(api.iflightCaution(old), /mais antigo/);
  assert.match(api.iflightCaution(other), /outro tripulante/);
  assert.equal(api.iflightCaution(fine), '');
});

test('vencida: mantém o dado, avisa uma vez e volta ao normal com a nova leitura', () => {
  api.startIFlightRun(NOW);
  api.recordIFlightRoster('a', roster(), NOW, NOW);
  assert.equal(api.iflightStatus(api.readIFlightConnection(), NOW + 23 * HOUR), 'current');
  assert.equal(api.claimIFlightStaleNotice(NOW + 23 * HOUR), false);
  assert.equal(api.iflightStatus(api.readIFlightConnection(), NOW + 25 * HOUR), 'stale');
  assert.equal(api.claimIFlightStaleNotice(NOW + 25 * HOUR), true);
  assert.equal(api.claimIFlightStaleNotice(NOW + 26 * HOUR), false);
  assert.equal(api.readIFlightConnection().updatedAt, NOW, 'o último dado válido continua registrado');
  api.recordIFlightRoster('a', roster(), NOW + 26 * HOUR, NOW + 26 * HOUR);
  assert.equal(api.iflightStatus(api.readIFlightConnection(), NOW + 26 * HOUR), 'current');
  assert.equal(api.claimIFlightStaleNotice(NOW + 52 * HOUR), true, 'novo vencimento gera novo aviso');
});

test('mesma escala não vira registro novo; hotel ou horário alterado segue para confirmação', () => {
  api.recordIFlightRoster('a', roster(), NOW, NOW);
  assert.equal(api.reviewIFlightRoster(roster(), roster(), NOW + HOUR), 'unchanged');
  assert.equal(api.reviewIFlightRoster(roster(['08:00', '09:00', '10:00', '11:40']), roster(), NOW + HOUR), 'import');
  const hotel = roster(); hotel.days[0].hotel = 'Hotel sintético';
  assert.equal(api.reviewIFlightRoster(hotel, roster(), NOW + HOUR), 'import');
});

test('outros meses e outras origens seguem o fluxo normal; PDF antigo ou de outra pessoa não entra', () => {
  const changed = roster(['08:00', '09:00', '10:00', '11:40']);
  assert.equal(api.reviewIFlightRoster(changed, roster(), NOW), 'import', 'sem leitura anterior nesta conta');
  api.recordIFlightRoster('a', roster(), NOW, NOW);
  assert.equal(api.reviewIFlightRoster(changed, roster(), 0), 'import', 'sem data de emissão');
  assert.equal(api.reviewIFlightRoster(changed, roster(['07:10']), NOW + HOUR), 'import', 'a escala ativa não é a última leitura');
  assert.equal(api.reviewIFlightRoster({ ...changed, month: 2 }, roster(), NOW + HOUR), 'import');
  assert.equal(api.reviewIFlightRoster({ ...changed, rawText: 'AIMS' }, roster(), NOW + HOUR), 'import', 'outra origem segue o fluxo manual');
  assert.equal(api.reviewIFlightRoster(changed, roster(), NOW - HOUR), 'older');
  assert.equal(api.reviewIFlightRoster({ ...changed, crewId: '456' }, roster(), NOW + HOUR), 'crew-mismatch');
});

test('relatório em UTC é reconhecido pelo deslocamento conjunto, inclusive na virada do dia', () => {
  const local = roster(['08:00', '22:30', '10:00', '11:00']);
  const utc = roster(['11:00', '01:30(+1)', '13:00', '14:00']);
  assert.equal(api.iflightClockShift(utc, local), 180);
  assert.equal(api.reviewIFlightRoster(utc, local, NOW), 'clock-shift');
  assert.equal(api.reviewIFlightRoster(local, utc, NOW), 'import', 'a escala ativa em UTC pode ser corrigida');
  assert.equal(api.iflightClockShift(roster(['11:00', '22:30', '10:00', '11:00']), local), 0, 'um voo atrasado não é troca de fuso');
});

test('emissão vem do PDF; futuro, ausente ou mês passado não atualiza', async () => {
  assert.equal(await api.iflightReportIssuedAt(pdf('20320110140000'), NOW), NOW - HOUR);
  assert.equal(await api.iflightReportIssuedAt(pdf('20330110140000'), NOW), 0);
  assert.equal(await api.iflightReportIssuedAt(new Blob(['%PDF']), NOW), 0);
  assert.equal(api.recordIFlightRoster('a', roster(undefined, { year: 2031, month: 12 }), NOW, NOW), false);
});

test('avisa uma vez quando falta a escala do mês seguinte ou do mês que começou', () => {
  const at = (month, day) => new Date(2032, month - 1, day, 12).getTime();
  const missing = (now) => api.iflightMissingMonth(api.readIFlightConnection(), now);
  assert.equal(missing(at(1, 30)), '', 'sem conexão não cobra nada');
  api.startIFlightRun(at(1, 2));
  assert.equal(missing(at(1, 30)), '', 'conectou, mas ainda não trouxe nenhuma escala');
  api.recordIFlightRoster('a', roster(), at(1, 2), at(1, 2));
  assert.equal(missing(at(1, 26)), '');
  assert.equal(missing(at(1, 27)), '2032-02', 'cinco últimos dias do mês');
  assert.equal(api.claimIFlightMissingNotice(at(1, 27)), '2032-02');
  assert.equal(api.claimIFlightMissingNotice(at(1, 28)), '', 'não repete');
  assert.equal(missing(at(2, 3)), '2032-02', 'o mês começou e a escala não chegou');
  api.recordIFlightRoster('a', roster(undefined, { month: 2 }), at(2, 3), at(2, 3));
  assert.equal(missing(at(2, 3)), '');
  assert.equal(api.claimIFlightMissingNotice(at(2, 27)), '2032-03', 'próximo mês gera novo aviso');
  api.recordIFlightRoster('a', roster(undefined, { month: 12 }), at(12, 2), at(12, 2));
  assert.equal(missing(at(12, 31)), '2033-01', 'virada do ano');
  signIn('b');
  assert.equal(missing(at(12, 31)), '', 'a outra conta não herda o aviso');
  signIn('a');
  api.disconnectIFlight();
  assert.equal(missing(at(12, 31)), '');
});

test('o estado salvo não contém escala nem credencial', () => {
  api.startIFlightRun(NOW);
  api.recordIFlightRoster('a', roster(), NOW, NOW);
  const saved = JSON.parse([...store].find(([key]) => key.startsWith('crewcheck:iflight-connection'))[1]);
  assert.deepEqual(Object.keys(saved).sort(), ['connected', 'digest', 'issued', 'missingNotice', 'noticeFor', 'owner', 'period', 'runUntil', 'schema', 'updatedAt']);
  assert.doesNotMatch(JSON.stringify(saved), /000123|SINTETICO|LA96|AAA/);
});

test('Home preparado: compara antes de confirmar e só registra depois de gravar', { skip: !readFileSync('client/src/pages/Home.tsx', 'utf8').includes('iflightConnection') && 'rode scripts/v139/apply.mjs antes' }, () => {
  const home = readFileSync('client/src/pages/Home.tsx', 'utf8');
  const body = home.slice(home.lastIndexOf('async function handleFile(inputEvent'), home.indexOf('async function copyCurrentSummarySilently'));
  const order = ['isIFlightRunActive()', 'reviewIFlightRoster(', "iflightOutcome === 'unchanged'", 'confirmRosterImport(', 'saveRoster(', 'setBundle(', 'recordIFlightRoster('];
  let at = -1;
  for (const step of order) { const next = body.indexOf(step, at + 1); assert.ok(next > at, `fora de ordem: ${step}`); at = next; }
  assert.ok(home.indexOf('iflightCaution(roster)') < home.indexOf('const confirmed = await requestCrewCheckImportConfirmation'), 'aviso entra na confirmação');
  assert.match(home, /const confirmed = await requestCrewCheckImportConfirmation\(decision\)/, 'ativar continua sendo decisão do usuário');
});
