import fs from 'node:fs';
import ts from 'typescript';

function read(path) {
  if (!fs.existsSync(path)) throw new Error(`[P0/#303/pernoite] Arquivo ausente: ${path}`);
  return fs.readFileSync(path, 'utf8');
}
function expect(condition, message) {
  if (!condition) throw new Error(`[P0/#303/pernoite] ${message}`);
}
async function loadClassification() {
  const source = read('client/src/lib/scheduleActivityClassification.ts');
  const output = ts.transpileModule(source, {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022, strict: true },
    fileName: 'scheduleActivityClassification.ts',
    reportDiagnostics: true,
  });
  expect((output.diagnostics || []).length === 0, 'Classificação não transpila.');
  return import(`data:text/javascript;base64,${Buffer.from(output.outputText, 'utf8').toString('base64')}`);
}

const classification = await loadClassification();
const realOvernights = Array.from({ length: 8 }, (_, index) => ({
  id: `overnight-${index + 1}`,
  kind: 'stay',
  title: 'Pernoite',
  day: { type: 'PERNOITE_CONTINUIDADE', pairingCode: 'PERNOITE ENTRE JORNADAS', legs: [] },
  canonical: { kind: 'stay', publishedDay: { type: 'PERNOITE_CONTINUIDADE', pairingCode: 'PERNOITE ENTRE JORNADAS', legs: [] } },
}));
const baseRests = Array.from({ length: 2 }, (_, index) => ({
  id: `base-rest-${index + 1}`,
  kind: 'stay',
  title: 'Descanso na base',
  day: {
    type: 'DESCANSO_BASE_CONTINUIDADE',
    pairingCode: 'DESCANSO BASE ENTRE JORNADAS',
    rawText: 'Descanso na base inferido por continuidade física em BSB. Não é folga publicada.',
    legs: [],
  },
  canonical: {
    kind: 'stay',
    publishedDay: {
      type: 'DESCANSO_BASE_CONTINUIDADE',
      pairingCode: 'DESCANSO BASE ENTRE JORNADAS',
      legs: [],
    },
  },
}));

const counts = classification.countScheduleCategories([...realOvernights, ...baseRests]);
expect(counts.overnights === 8, `Pernoites reais esperados: 8; recebido: ${counts.overnights}.`);
expect(counts.recoveryRest === 2, `Descansos na base esperados: 2; recebido: ${counts.recoveryRest}.`);
expect(counts.rest === 2, `Total de folga/repouso do fixture esperado: 2; recebido: ${counts.rest}.`);
for (const event of baseRests) {
  expect(classification.classifyScheduleActivity(event) === 'REPOUSO', 'DESCANSO_BASE_CONTINUIDADE deve ser REPOUSO mesmo quando canonical.kind=stay.');
}
for (const event of realOvernights) {
  expect(classification.classifyScheduleActivity(event) === 'PERNOITE', 'PERNOITE_CONTINUIDADE fora de base deve permanecer PERNOITE.');
}

// Proteções do modelo atual, independentes dos KPIs legados removidos do FlyDeck.
const asb = { kind: 'duty', title: 'ASB', presentation: '13:30', arrival: '18:25', day: { type: 'ASB', pairingCode: 'ASB', legs: [] }, canonical: { kind: 'duty', publishedDay: { type: 'ASB', pairingCode: 'ASB', legs: [] } } };
const hsb = { kind: 'duty', title: 'HSB', presentation: '08:00', arrival: '14:00', day: { type: 'HSB', pairingCode: 'HSB', legs: [] }, canonical: { kind: 'duty', publishedDay: { type: 'HSB', pairingCode: 'HSB', legs: [] } } };
const dayOff = { kind: 'rest', title: 'DO', day: { type: 'DO', pairingCode: 'DO', legs: [] }, canonical: { kind: 'rest', publishedDay: { type: 'DO', pairingCode: 'DO', legs: [] } } };
expect(classification.classifyScheduleActivity(asb) === 'PROGRAMACAO', 'ASB deve permanecer Programação.');
expect(classification.classifyScheduleActivity(hsb) === 'PROGRAMACAO', 'HSB deve permanecer Programação.');
expect(classification.classifyScheduleActivity(dayOff) === 'FOLGA', 'DO deve permanecer Folga.');
expect(classification.isSmartDepartureEligible(hsb) === false, 'HSB não acionado não pode ganhar Saída Inteligente.');

const rosterView = read('client/src/components/v1391/RosterLaunchView.tsx');
expect(rosterView.includes("from '@/lib/rosterPresentation';") && rosterView.includes('return rosterProgramMode(event)'), 'Visão mensal deve delegar à apresentação compartilhada.');
const { loadClientModules } = await import('./lib/ts-module-harness.mjs');
const presentationHarness = loadClientModules({files:['client/src/lib/rosterPresentation.ts']});
const presentation = presentationHarness.load('rosterPresentation');
for (const event of baseRests) expect(presentation.rosterProgramMode(event) === 'journey-rest', 'Repouso na base deve estar na categoria Repouso, não Folga/Pernoite.');
for (const event of realOvernights) expect(presentation.rosterProgramMode(event) === 'stay', 'Pernoite real deve conservar sua categoria.');
expect(presentation.rosterProgramMode(dayOff) === 'rest', 'DO conserva categoria Folga.');
expect(presentation.rosterProgramMode(asb) === 'reserve', 'ASB conserva categoria Reserva.');
expect(presentation.rosterProgramMode(hsb) === 'standby', 'HSB conserva categoria Sobreaviso.');
presentationHarness.cleanup();
expect(!rosterView.includes('/PERNOITE|ESTADIA|DESCANSO_BASE_CONTINUIDADE/.test(code)'), 'Regex legado ainda mistura descanso base com pernoite.');

const continuity = read('client/src/lib/rosterContinuity.ts');
const continuityHarness = loadClientModules({files:['client/src/lib/rosterContinuity.ts']});
const { completeContinuityDays } = continuityHarness.load('rosterContinuity');
const inferredType = (base, station) => {
  const flight = (date, origin, destination, departureTime, arrivalTime) => ({ date, type: 'VOO', base, legs: [{ flightNumber: 'QA1', origin, destination, departureTime, arrivalTime }] });
  const days = [flight('10/03/2032', 'REC', station, '16:00', '18:00'), flight('11/03/2032', station, 'REC', '12:00', '14:00')];
  return completeContinuityDays(days, { base, month: 3, year: 2032, days }).filter(day => day.continuityInferred).map(day => day.type).join();
};
for (const [base, station, type] of [['BSB', 'BSB', 'DESCANSO_BASE_CONTINUIDADE'], ['BSB', 'GRU', 'PERNOITE_CONTINUIDADE'], ['SAO', 'CGH', 'DESCANSO']]) {
  expect(inferredType(base, station) === type, `Motor de continuidade deve distinguir base ${base} de ${station}: ${type}; recebido: ${inferredType(base, station)}.`);
}
continuityHarness.cleanup();
expect(continuity.includes('Não é folga publicada.'), 'Descanso de continuidade deve continuar explicitamente não sendo folga publicada.');

const patch = read('scripts/v14387a/apply.mjs');
for (const protectedPath of ['client/src/lib/rosterContinuity.ts','client/src/lib/canonicalRoster.ts','client/src/lib/pdfParser.ts','client/src/lib/aimsParser.ts','client/src/lib/complianceEngine.ts','client/src/lib/financialRules.ts']) {
  expect(!patch.includes(`'${protectedPath}'`), `Patch não deve alterar motor protegido: ${protectedPath}.`);
}

console.log('[P0/#303/pernoite] OK — 8 pernoites + 2 descansos na base permanecem 8 pernoites e 2 repousos; ASB/HSB/DO preservados.');
