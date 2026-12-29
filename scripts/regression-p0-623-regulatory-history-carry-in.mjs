import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import ts from 'typescript';

const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crewcheck-623-history-'));

class MemoryStorage {
  #values = new Map();
  getItem(key) { return this.#values.has(key) ? this.#values.get(key) : null; }
  setItem(key, value) { this.#values.set(key, String(value)); }
  removeItem(key) { this.#values.delete(key); }
  clear() { this.#values.clear(); }
  key(index) { return [...this.#values.keys()][index] ?? null; }
  get length() { return this.#values.size; }
  entries() { return [...this.#values.entries()]; }
}

const pad2 = (value) => String(value).padStart(2, '0');
const civil = (year, month, day) => `${pad2(day)}/${pad2(month)}/${year}`;
const leg = (date, hours, aircraftType = 'A320') => ({
  date,
  type: 'FLIGHT',
  pairingCode: `PAIR-${date}`,
  dutyReport: '08:00',
  dutyDebrief: '10:00',
  legs: [{
    flightNumber: 'LA9000', origin: 'AAA', destination: 'BBB',
    departureTime: '08:00', arrivalTime: '10:00', duration: hours,
    aircraftType,
  }],
});
const off = (date) => ({ date, type: 'DO', pairingCode: 'DO', isDayOff: true, legs: [] });

function januaryRoster(hours = 50) {
  const days = [];
  for (let day = 1; day <= 31; day += 1) days.push(off(civil(2032, 1, day)));
  if (hours > 0) days[4] = leg(civil(2032, 1, 5), hours);
  return {
    crewName: 'TRIPULANTE TESTE', crewId: 'BP12345678', base: 'BSB', rank: 'CCM',
    airline: 'LATAM', year: 2032, month: 1, rawText: 'A320', days,
  };
}

function februaryRoster(hours = 50) {
  const days = [];
  for (let day = 1; day <= 29; day += 1) days.push(off(civil(2032, 2, day)));
  if (hours > 0) days[0] = leg(civil(2032, 2, 1), hours);
  return {
    crewName: 'TRIPULANTE TESTE', crewId: 'BP12345678', base: 'BSB', rank: 'CCM',
    airline: 'LATAM', year: 2032, month: 2, rawText: 'A320', days,
  };
}

const clone = (value) => JSON.parse(JSON.stringify(value));
const incomplete = (result) => result.alerts.some((alert) =>
  alert?.code === 'ROLLING_28D_DATA_GAP'
  && alert?.classification === 'dados_insuficientes'
  && alert?.actionable === false);
const violation = (result) => result.alerts.some((alert) => alert.title === 'Limite de 28 dias de horas de voo excedido' && alert.classification === 'confirmada');

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}
function snapshotEntry() {
  const found = localStorage.entries().find(([key]) => key.startsWith('crewcheck_regulatory_history_snapshot_'));
  assert.ok(found, '#623: snapshot regulatório versionado deve ser persistido após carry-in comprovado');
  return { key: found[0], value: JSON.parse(found[1]) };
}

try {
  await build({
    configFile: false,
    logLevel: 'silent',
    resolve: { alias: { '@shared': path.resolve('shared') } },
    build: {
      lib: { entry: path.resolve('client/src/lib/databaseClient.ts'), formats: ['es'], fileName: () => 'database-client.mjs' },
      outDir,
      emptyOutDir: true,
      minify: false,
    },
  });

  globalThis.localStorage = new MemoryStorage();
  globalThis.sessionStorage = new MemoryStorage();
  globalThis.window = Object.assign(new EventTarget(), { location: { origin: 'https://crewcheck.test' } });
  localStorage.setItem('crewcheck_auth_token', 'test-token');
  localStorage.setItem('crewcheck_auth_user', JSON.stringify({ id: 'crew-623', email: 'crew@example.test' }));

  const database = await import(`${pathToFileURL(path.join(outDir, 'database-client.mjs')).href}?v=${Date.now()}`);
  assert.equal(typeof database.recomputeComplianceWithRegulatoryHistory, 'function', '#623: recomputador regulatório histórico ainda não existe');

  const jan = januaryRoster();
  const feb = februaryRoster();
  const janSummary = {
    id: 'jan-id', checksum: 'jan-checksum', createdAt: '2032-01-31T12:00:00.000Z',
    crewName: jan.crewName, crewId: jan.crewId, base: jan.base, rank: jan.rank, airline: jan.airline,
    year: 2032, month: 1, sourceFileName: 'jan.pdf', score: 100, intensityScore: 0,
    alertsCount: 0, criticalAlertsCount: 0, isActive: false,
  };
  const febSummary = {
    id: 'feb-id', checksum: 'feb-checksum', createdAt: '2032-02-01T12:00:00.000Z',
    crewName: feb.crewName, crewId: feb.crewId, base: feb.base, rank: feb.rank, airline: feb.airline,
    year: 2032, month: 2, sourceFileName: 'feb.pdf', score: 100, intensityScore: 0,
    alertsCount: 0, criticalAlertsCount: 0, isActive: true,
  };

  let accountProbeCount = 0;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.startsWith('/api/rosters?')) { accountProbeCount += 1; return json({ ok: true, rosters: [febSummary, janSummary] }); }
    if (url.includes('/api/rosters/jan-id')) return json({ ok: true, data: { roster: jan, compliance: null, gym: [] } });
    return json({ ok: false }, 404);
  };
  const complete = await database.recomputeComplianceWithRegulatoryHistory(feb);
  assert.equal(complete.history.complete, true, 'competência anterior disponível e consulta de conta bem-sucedida deve completar a cobertura');
  assert.equal(complete.history.source, 'account', 'proveniência regulatória deve registrar consulta de conta');
  assert.equal(incomplete(complete.compliance), false, 'aviso de 28 dias incompleto deve desaparecer quando o carry-in está comprovado');
  assert.equal(violation(complete.compliance), true, '50h em janeiro + 50h em fevereiro deve confirmar 100h/28d no perfil NarrowBody');
  assert.equal(complete.compliance.metrics.totalFlightHours, 50, 'KPI da competência ativa deve continuar isolado em fevereiro');

  const firstSnapshot = snapshotEntry();
  assert.ok(String(firstSnapshot.value.snapshotVersion || ''), 'snapshot deve declarar versão de schema');
  assert.ok(String(firstSnapshot.value.kernelVersion || ''), 'snapshot deve declarar versão do kernel #605/#526');
  assert.ok(String(firstSnapshot.value.fingerprint || ''), 'snapshot deve declarar fingerprint integral dos inputs regulatórios');
  const baselineFingerprint = firstSnapshot.value.fingerprint;
  const baselineKernelVersion = firstSnapshot.value.kernelVersion;
  assert.equal(baselineKernelVersion, 'operated-extra-v3', 'upgrade changes the cache compatibility version');
  const oldSnapshot = clone(firstSnapshot.value);
  oldSnapshot.kernelVersion = '605.1';
  oldSnapshot.compliance.metrics.totalFlightHours = 777;
  delete oldSnapshot.compliance.metrics.maxFlightHoursRolling365Days;
  localStorage.setItem(firstSnapshot.key, JSON.stringify(oldSnapshot));
  const upgraded = await database.recomputeComplianceWithRegulatoryHistory(feb);
  assert.equal(upgraded.compliance.metrics.totalFlightHours, 50, 'old kernel snapshot cannot replace current counters');
  assert.equal(typeof upgraded.compliance.metrics.maxFlightHoursRolling365Days, 'number');
  assert.equal(snapshotEntry().value.kernelVersion, 'operated-extra-v3');
  const sameVersionIncomplete = clone(snapshotEntry().value);
  sameVersionIncomplete.compliance.metrics.totalFlightHours = 777;
  delete sameVersionIncomplete.compliance.metrics.flightHoursOriginPending;
  localStorage.setItem(firstSnapshot.key, JSON.stringify(sameVersionIncomplete));
  const guarded = await database.recomputeComplianceWithRegulatoryHistory(feb);
  assert.equal(guarded.compliance.metrics.totalFlightHours, 50, 'consumer rejects cached results without origin state even with matching version');
  assert.equal(guarded.compliance.metrics.flightHoursOriginPending, false);
  const previousPolicy = clone(snapshotEntry().value);
  previousPolicy.kernelVersion = 'operated-extra-v2';
  previousPolicy.compliance.metrics.totalFlightHours = 777;
  localStorage.setItem(firstSnapshot.key, JSON.stringify(previousPolicy));
  const upgradedPolicy = await database.recomputeComplianceWithRegulatoryHistory(feb);
  assert.equal(upgradedPolicy.compliance.metrics.totalFlightHours, 50, 'union policy invalidates previous v2 snapshots');
  assert.equal(snapshotEntry().value.kernelVersion, 'operated-extra-v3');




  localStorage.setItem(firstSnapshot.key, JSON.stringify({ ...firstSnapshot.value, kernelVersion: 'legacy-kernel' }));
  const probesBeforeKernelRefresh = accountProbeCount;
  await database.recomputeComplianceWithRegulatoryHistory(feb);
  const refreshedKernelSnapshot = snapshotEntry();
  assert.equal(refreshedKernelSnapshot.value.kernelVersion, baselineKernelVersion, 'snapshot obsoleto deve ser regravado com versão atual do kernel');
  assert.ok(accountProbeCount > probesBeforeKernelRefresh, 'snapshot nunca pode suprimir a nova prova de histórico da conta');

  const aircraftChanged = clone(feb);
  aircraftChanged.days[0].legs[0].aircraftType = 'A350';
  const probesBeforeAircraftChange = accountProbeCount;
  await database.recomputeComplianceWithRegulatoryHistory(aircraftChanged);
  const aircraftSnapshot = snapshotEntry();
  assert.notEqual(aircraftSnapshot.value.fingerprint, baselineFingerprint, 'aircraftType deve participar do fingerprint regulatório');
  assert.ok(accountProbeCount > probesBeforeAircraftChange, 'troca de escala no mesmo mês deve redisparar history probe');

  const rawChanged = clone(feb);
  rawChanged.rawText = 'A350 WIDEBODY EVIDENCE';
  const probesBeforeRawChange = accountProbeCount;
  await database.recomputeComplianceWithRegulatoryHistory(rawChanged);
  const rawSnapshot = snapshotEntry();
  assert.notEqual(rawSnapshot.value.fingerprint, baselineFingerprint, 'roster.rawText relevante à classificação de aeronave deve participar do fingerprint');
  assert.ok(accountProbeCount > probesBeforeRawChange, 'mudança de rawText no mesmo mês deve redisparar history probe');

  const janZero = januaryRoster(0);
  const febBoundary = februaryRoster(10);
  febBoundary.days.push(leg('01/03/2032', 200, 'A320'));
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.startsWith('/api/rosters?')) return json({ ok: true, rosters: [febSummary, janSummary] });
    if (url.includes('/api/rosters/jan-id')) return json({ ok: true, data: { roster: janZero, compliance: null, gym: [] } });
    return json({ ok: false }, 404);
  };
  const boundary = await database.recomputeComplianceWithRegulatoryHistory(febBoundary);
  assert.equal(boundary.history.complete, true, 'histórico anterior completo deve continuar completo mesmo com carry-out futuro');
  assert.equal(violation(boundary.compliance), false, 'dia exclusivamente da publicação seguinte não pode gerar violação atribuída à competência ativa');
  assert.equal(boundary.compliance.metrics.totalFlightHours, 10, 'KPI ativo deve ignorar horas do mês seguinte carregadas no PDF');

  // Folgas do começo do mês: a escala nova começa no dia 4 e os dias 1 a 3 estão no fim da anterior.
  const work = (day) => ({ date: civil(2032, 2, day), type: 'CRM', pairingCode: 'CRM', dutyReport: '08:00', dutyDebrief: '14:00', legs: [] });
  const lateFeb = februaryRoster(0);
  lateFeb.days = lateFeb.days.map((day, index) => [7, 8, 14, 15, 21, 22, 28, 29].includes(index + 1) ? day : work(index + 1)).slice(3);
  const janTail = januaryRoster(0);
  janTail.days.push({ ...off(civil(2032, 2, 1)), type: 'OTHER', pairingCode: 'DH' }, off(civil(2032, 2, 2)), off(civil(2032, 2, 3)));
  const serve = (rosters, roster) => async (input) => {
    const url = String(input);
    if (url.startsWith('/api/rosters?')) return json({ ok: true, rosters });
    if (url.includes('/api/rosters/jan-id')) return json({ ok: true, data: { roster, compliance: null, gym: [] } });
    return json({ ok: false }, 404);
  };
  const daysOff = async (roster) => (await database.recomputeComplianceWithRegulatoryHistory(roster)).compliance.metrics;
  const activeBefore = JSON.stringify(lateFeb);
  globalThis.fetch = serve([febSummary, janSummary], janTail);
  assert.equal((await daysOff(lateFeb)).totalDaysOff, 11, '8 folgas da escala nova + DH, DO e DO da anterior');
  assert.equal((await daysOff(lateFeb)).totalDaysOff, 11, 'reabrir pelo resultado salvo não soma de novo');
  assert.equal((await daysOff(clone(lateFeb))).totalDaysOff, 11, 'reimportar a mesma escala não duplica');
  assert.equal(JSON.stringify(lateFeb), activeBefore, 'a escala ativa não recebe os dias da anterior');
  const stale = clone(snapshotEntry().value);
  stale.snapshotVersion = '1';
  stale.compliance.metrics.totalDaysOff = 8;
  localStorage.setItem(snapshotEntry().key, JSON.stringify(stale));
  assert.equal((await daysOff(lateFeb)).totalDaysOff, 11, 'resultado salvo antes da correção é refeito');
  const wholeFeb = clone(lateFeb);
  wholeFeb.days = [...clone(janTail.days.slice(-3)), ...wholeFeb.days];
  assert.equal((await daysOff(wholeFeb)).totalDaysOff, 11, 'reimportação já com os dias 1 a 3 não soma a escala anterior');
  // Duas revisões da escala anterior: vale só a mais nova, em qualquer ordem da lista.
  const janWork = clone(janTail);
  janWork.days[janWork.days.length - 1] = work(3);
  const revision = { ...janSummary, id: 'jan-new', checksum: 'jan-new', createdAt: '2032-02-02T12:00:00.000Z' };
  for (const listed of [[febSummary, janSummary, revision], [revision, janSummary, febSummary]]) {
    const opened = [];
    globalThis.fetch = async (input) => {
      const url = String(input);
      if (url.startsWith('/api/rosters?')) return json({ ok: true, rosters: listed });
      const id = ['jan-new', 'jan-id'].find((value) => url.includes(`/api/rosters/${value}`));
      if (!id) return json({ ok: false }, 404);
      opened.push(id);
      return json({ ok: true, data: { roster: id === 'jan-new' ? janWork : janTail, compliance: null, gym: [] } });
    };
    const revised = await daysOff(lateFeb);
    assert.equal(revised.totalDaysOff, 10, 'a revisão mais nova diz trabalho no dia 3');
    assert.equal(revised.daysOffYearEnd, 1, 'a DH fica identificada à parte');
    assert.ok(!opened.includes('jan-id'), 'a revisão antiga nem é lida');
  }
  globalThis.fetch = serve([febSummary, { ...janSummary, crewId: 'BP87654321' }], { ...janTail, crewId: 'BP87654321' });
  const otherCrew = await daysOff(lateFeb);
  assert.equal(otherCrew.totalDaysOff, 8, 'escala de outra pessoa nunca completa a contagem');
  assert.equal(otherCrew.daysOffMissingDates.length, 3);
  globalThis.fetch = async () => json({ ok: false }, 503);
  assert.deepEqual((await daysOff(lateFeb)).daysOffMissingDates, ['01/02/2032', '02/02/2032', '03/02/2032'], 'sem conexão a contagem fica incompleta');

  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.startsWith('/api/rosters?')) return json({ ok: true, rosters: [febSummary] });
    return json({ ok: false }, 404);
  };
  const absent = await database.recomputeComplianceWithRegulatoryHistory(feb);
  assert.equal(absent.history.complete, false, 'ausência confirmada da competência anterior deve manter fail-closed');
  assert.equal(absent.history.source, 'account', 'consulta bem-sucedida sem histórico continua sendo account, não network_error');
  assert.equal(incomplete(absent.compliance), true, 'ausência confirmada deve preservar o alerta de avaliação incompleta');

  globalThis.fetch = async () => json({ ok: false, message: 'offline' }, 503);
  const offline = await database.recomputeComplianceWithRegulatoryHistory(feb);
  assert.equal(offline.history.complete, false, 'falha de rede nunca pode declarar cobertura completa');
  assert.equal(offline.history.source, 'network_error', 'falha de rede deve ser distinguível de ausência real');
  assert.equal(incomplete(offline.compliance), true, 'fallback/offline deve manter avaliação incompleta');

  localStorage.removeItem('crewcheck_auth_token');
  const noToken = await database.recomputeComplianceWithRegulatoryHistory(feb);
  assert.equal(noToken.history.complete, false, 'ausência de token deve ser fail-closed');
  assert.equal(noToken.history.source, 'unauthenticated');
  assert.equal(incomplete(noToken.compliance), true);

  const home = fs.readFileSync('client/src/pages/Home.tsx', 'utf8');
  assert.match(home, /recomputeComplianceWithRegulatoryHistory/,
    'Home deve importar o recomputador regulatório histórico');
  assert.match(home, /recomputeComplianceWithRegulatoryHistory\(primary\)/,
    'Home deve recomputar o bundle ativo quando a escala muda');
  assert.match(home, /setBundle\(\(current\) => current\.roster === primary \? \{ \.\.\.current, compliance: result\.compliance \} : current\)/,
    'Home deve atualizar somente compliance e preservar o roster operacional ativo');
  assert.match(home, /\}, \[bundle\.roster\]\);/,
    'recomputação deve reagir à troca de roster, não à troca de compliance');
  assert.match(home, /const compliance = \(await recomputeComplianceWithRegulatoryHistory\(data\.roster\)\)\.compliance;/,
    'reabertura de escala salva deve recomputar compliance antes de setBundle');
  assert.doesNotMatch(home, /const compliance = data\.compliance \|\| analyzeSafe\(data\.roster\);/,
    'compliance persistido antigo não pode entrar no bundle na reabertura');
  const homeAst = ts.createSourceFile('Home.tsx', home, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  function findVariable(node, name) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.name.text === name) return node;
    let found;
    ts.forEachChild(node, child => { if (!found) found = findVariable(child, name); });
    return found;
  }
  const reconciliation = findVariable(homeAst, 'reconcileActiveRoster');
  assert.ok(reconciliation, 'exact prepared Home must expose automatic reconciliation');
  const adopt = findVariable(reconciliation, 'adopt');
  assert.ok(adopt, 'inspect reconciliation adoption, not an unrelated openActive shortcut');
  const adoption = adopt.getText(homeAst);
  assert.match(adoption, /await recomputeComplianceWithRegulatoryHistory\(active\.roster\)/,
    'automatic adoption must recompute before publishing cached/server roster');
  assert.doesNotMatch(adoption, /active\.compliance/,
    'automatic adoption must not short-circuit recomputation on old persisted compliance');
  assert.ok(adoption.indexOf('await recomputeComplianceWithRegulatoryHistory') < adoption.indexOf('recordPublication('),
    'recomputation must precede the fenced publication/cache commit');

  console.log('[p0-623-regulatory-history] PASS — carry-in, fail-closed, snapshot/fingerprint, fronteira e recomputação pré-bundle estão protegidos.');
} finally {
  fs.rmSync(outDir, { recursive: true, force: true });
}
