import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

// Run from the repository root. Execute the actual financial modules and replace
// only the authenticated storage boundary with a synthetic roster inventory.
function load(name, dependencies = {}) {
  const source = readFileSync(new URL('../client/src/lib/' + name + '.ts', import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const module = { exports: {} };
  Function('module', 'exports', 'require', outputText)(module, module.exports, id => {
    assert.ok(Object.hasOwn(dependencies, id), 'Unexpected dependency: ' + id);
    return dependencies[id];
  });
  return module.exports;
}

const history = load('financialHistoryPeriods');
const policy = load('compensationPolicy');
const evidence = load('financialForecastPeriods', {
  './financialHistoryPeriods': history,
  './compensationPolicy': policy,
});
const roster = (month, base, crewId = '900001') => ({ year: 2032, month, base, crewId, days: [] });
const jan = roster(1, 'BSB');
const feb = roster(2, 'CGH');
const outsider = roster(1, 'JPA', '900002');
const item = (id, data, createdAt) => ({ id, ...data, createdAt });
const saved = [
  item('jan', jan, '2032-01-31T12:00:00Z'),
  item('feb', feb, '2032-02-01T12:00:00Z'),
  item('unrelated', outsider, '2032-02-03T12:00:00Z'),
];
const byId = { jan, feb, unrelated: outsider };
const opened = [];
let rows = saved;
const { readAllowanceCycleRosters } = load('financialAllowanceCycleSources', {
  './financialHistoryPeriods': history,
  './databaseClient': {
    financialRosterCrewIdentity: data => 'id:' + data.crewId,
    listSavedRosters: async (_limit, _active, options) => {
      assert.equal(options.preserveRevisions, true);
      return rows;
    },
    openSavedRoster: async (id, expected) => {
      assert.equal(expected.id, id);
      opened.push(id);
      return { roster: byId[id] };
    },
  },
});
const periods = ['2032-01', '2032-02'];
const current = () => true;

// Selecting a later roster (or a different current base) must not rewrite saved evidence.
const first = await readAllowanceCycleRosters(jan, periods, current);
assert.deepEqual(first.map(x => x.base), ['BSB', 'CGH']);
assert.deepEqual(await readAllowanceCycleRosters(roster(2, 'GRU'), periods, current), first);
assert.ok(!opened.includes('unrelated'));

// Missing or ambiguous prior evidence must not borrow the current base.
rows = saved.filter(x => x.id !== 'jan');
assert.deepEqual(await readAllowanceCycleRosters(feb, periods, current), [feb]);
rows = [...saved, item('ambiguous-jan', roster(1, 'GRU'), saved[0].createdAt)];
assert.deepEqual(await readAllowanceCycleRosters(feb, periods, current), [feb]);
assert.equal(await readAllowanceCycleRosters(feb, periods, () => false), null);

// A synthetic rest at BSB is at base before the move and outside base after it.
// This exercises the meal window rule and aggregation, not payroll rates or UI.
const iso = '2032-01-31';
const carry = '2032-02-01';
const occurrence = (publication, date) =>
  policy.classifyAllowanceWindows({
    kind: publication.base === 'BSB' ? 'stay_base' : 'stay_external',
    start: policy.rosterOperationalDateAt(date, 10),
    end: policy.rosterOperationalDateAt(date, 21),
    clockBasis: 'roster_brt',
    mealsAtBaseAllowed: false,
  });
const oldOccurrences = occurrence(first[0], iso);
const newOccurrences = occurrence(first[1], carry);
assert.deepEqual(oldOccurrences.map(x => x.slot), []);
assert.ok(newOccurrences.some(x => x.slot === 'lunch'));
const allowance = { iso: carry, originIso: iso, eventId: 'jan-origin', label: 'Almoço', currency: 'BRL', value: 10, convertedBRL: 10, airport: 'BSB' };
const snap = (r, items) => ({ roster: r, perdiem: { monthlyRows: items, monthlyUnclassifiedItems: [] } });
const copiedOld = { ...allowance, iso, label: 'Jantar', value: 99 };
const output = evidence.aggregateAllowanceEvidence([snap(jan, [allowance]), snap(feb, [copiedOld])]);
assert.deepEqual(output.rows, [allowance], 'literal prior-month days do not take the later publication’s base');
assert.equal(output.unclassifiedItems.length, 0);
console.log('Historical roster bases: source ownership, missing and ambiguous history, session fence, rest classification and carry-over passed.');
