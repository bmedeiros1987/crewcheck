import assert from 'node:assert/strict';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { syntheticTabularPayroll } from './fixtures/synthetic-tabular-payroll.mjs';
import { loadClientModules } from './lib/ts-module-harness.mjs';

// Exercise the actual PDF reader and the positioned-table import path first.
// A monthly statement has no reliable key for joining a line to a roster leg.
const modules = loadClientModules({files: [
  'client/src/lib/financialPdfText.ts', 'client/src/lib/financialStatementLearning.ts',
]});
const task = getDocument({
  data: new Uint8Array(syntheticTabularPayroll({splitKm:true, multiplePages:true})),
  useSystemFonts: true, isEvalSupported: false,
});
try {
  const {extractFinancialPdfPages, financialPdfPagesText} = modules.load('financialPdfText');
  const {learnPayrollStatement} = modules.load('financialStatementLearning');
  const pages = await extractFinancialPdfPages(await task.promise);
  assert.equal(pages.length, 2);
  const original = JSON.stringify(pages);
  const text = financialPdfPagesText(pages);
  const learned = learnPayrollStatement(text, 'synthetic.pdf', pages);
  const statement = learned.payrollExtraction;
  assert.equal(statement.layout, 'positioned-table');
  assert.equal(statement.incomplete, false);
  assert.equal(statement.itemReconciliation, 'balanced');
  assert.equal(statement.reconciliation, 'balanced');
  const lines = statement.items.filter(item => ['200','400'].includes(item.code));
  function printed(field) {
    assert.equal(field.state,'candidate');
    assert.equal(field.candidates.length, 1);
    return field.candidates[0].value;
  }
  assert.deepEqual(lines.map(item => [item.label, printed(item.quantity), printed(item.printedRate), printed(item.amount)]), [
    ['KM V CMS - D', 1000, 0.1, 100], ['KM V CMS - N', 750, 0.2, 150],
  ]);
  assert.equal(printed(statement.totals.gross), 2100);
  assert.equal(printed(statement.totals.net), 1950);
  assert.equal(statement.requiresReview, true);
  assert.ok(!learned.rates.some(r => r.key.endsWith('Km')));
  assert.deepEqual(learnPayrollStatement(text, 'synthetic.pdf', pages).payrollExtraction, statement);
  assert.equal(JSON.stringify(pages), original);
  console.log('PASS real synthetic PDF import: two printed KM lines retained, no inferred KM tariff');
} finally {
  await task.destroy();
  modules.cleanup();
}

// Prospective fixture contract only. No production source, persistence or rate
// calculation. The number of flights here describes this sample, not a threshold.
// A trusted source would have to supply revision, unique flight occurrence,
// complete split inventory, validity and direction independently of payroll.
const scope = {
  account:'test-a', employment:'first', period:'2032-10', source:'simulated-complete',
  revision:2, basis:'distance-only-v1', equipment:'type-a',
};
function observed(rows, origin, destination) {
  const flights = new Map();
  for (const row of rows) {
    if (!Object.keys(scope).every(k => row[k] === scope[k])) continue;
    if (!row.occurrence || !row.verified || !row.date?.startsWith(scope.period + '-')) continue;
    if (!flights.has(row.occurrence)) flights.set(row.occurrence, new Map());
    const pieces = flights.get(row.occurrence);
    if (pieces.has(row.part)) assert.deepEqual(pieces.get(row.part), row, 'conflicting replay');
    pieces.set(row.part, row);
  }
  const distances = [];
  for (const pieces of flights.values()) {
    const [flight] = pieces.values();
    for (const piece of pieces.values()) {
      for (const k of ['date','origin','destination','count']) assert.equal(piece[k], flight[k], 'mixed flight');
    }
    if (flight.origin !== origin || flight.destination !== destination) continue;
    if (!Number.isInteger(flight.count) || flight.count < 1 || pieces.size !== flight.count) return null;
    let km = 0;
    for (let n = 1; n <= flight.count; n++) {
      const value = pieces.get(n)?.km;
      if (!Number.isFinite(value) || value <= 0) return null;
      km += value;
    }
    distances.push(km);
  }
  return distances.length ? {flights:distances.length, mean:distances.reduce((a,b)=>a+b,0)/distances.length} : null;
}
const a = {...scope, occurrence:'one', date:'2032-10-02', origin:'AAA', destination:'BBB',
  count:2, part:1, km:300, verified:true};
const b = {...a, part:2, km:500};
const c = {...a, occurrence:'two', date:'2032-10-03', count:1, km:840};
const reverse = {...c, origin:'BBB', destination:'AAA', occurrence:'three', km:910};
const rows = [a,b,a,c,reverse,{...reverse, occurrence:'four', km:970}];
for (const [key,value] of Object.entries({
  account:'test-b', employment:'second', period:'2032-09', date:'2032-11-01',
  equipment:'other', source:'statement', basis:'monetary', revision:1, verified:false, occurrence:'',
})) rows.push({...c, occurrence:'excluded-'+key, km:2000, [key]:value});
const copy = structuredClone(rows);
assert.deepEqual(observed(rows,'AAA','BBB'), {flights:2, mean:820});
assert.deepEqual(observed(rows.toReversed(),'BBB','AAA'), {flights:2, mean:940});
assert.equal(observed(rows,'AAA','CCC'), null);
assert.equal(observed([a,c],'AAA','BBB'), null, 'incomplete occurrence');
assert.equal(observed([a,{...b,km:null},c],'AAA','BBB'), null);
assert.throws(() => observed([...rows,{...b,km:123}],'AAA','BBB'), /conflicting replay/);
assert.throws(() => observed([a,{...b,origin:'CCC'}],'AAA','BBB'), /mixed flight/);
assert.deepEqual(rows, copy);
console.log('PASS synthetic contract only: 820 outbound, 940 reverse, scoped full flights, replay and conflicts');
