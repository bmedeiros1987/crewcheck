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
  assert.equal(api.takeIFlightRun(NOW), false, 'a troca de conta não herda a conexão aberta');
  assert.equal(api.recordIFlightRoster('a', roster(['12:00']), NOW, NOW), false, 'resposta atrasada de A não grava com B aberta');
  signIn('a');
  assert.equal(api.readIFlightConnection().updatedAt, NOW - HOUR);
  store.delete('crewcheck_auth_token');
  assert.equal(api.startIFlightRun(NOW), false);
});

test('a conexão vale para uma importação, por 30 minutos', () => {
  api.startIFlightRun(NOW);
  assert.equal(api.takeIFlightRun(NOW + HOUR / 4), true);
  assert.equal(api.takeIFlightRun(NOW + HOUR / 4), false);
  api.startIFlightRun(NOW);
  assert.equal(api.takeIFlightRun(NOW + HOUR), false);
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

test('o estado salvo não contém escala nem credencial', () => {
  api.startIFlightRun(NOW);
  api.recordIFlightRoster('a', roster(), NOW, NOW);
  const saved = JSON.parse([...store].find(([key]) => key.startsWith('crewcheck:iflight-connection'))[1]);
  assert.deepEqual(Object.keys(saved).sort(), ['connected', 'noticeFor', 'owner', 'period', 'runUntil', 'schema', 'updatedAt']);
});

test('Home preparado: compara antes de confirmar e só registra depois de gravar', { skip: !readFileSync('client/src/pages/Home.tsx', 'utf8').includes('iflightConnection') && 'rode scripts/v139/apply.mjs antes' }, () => {
  const home = readFileSync('client/src/pages/Home.tsx', 'utf8');
  const body = home.slice(home.lastIndexOf('async function handleFile(inputEvent'), home.indexOf('async function copyCurrentSummarySilently'));
  const order = ['takeIFlightRun()', 'reviewIFlightRoster(', "iflightOutcome === 'unchanged'", 'confirmRosterImport(', 'saveRoster(', 'setBundle(', 'recordIFlightRoster('];
  let at = -1;
  for (const step of order) { const next = body.indexOf(step, at + 1); assert.ok(next > at, `fora de ordem: ${step}`); at = next; }
  assert.match(home, /const confirmed = await requestCrewCheckImportConfirmation\(decision\)/, 'ativar continua sendo decisão do usuário');
});
