import assert from 'node:assert/strict';

// Exercise only local planning. An import, edit or selection must never trigger a provider read.
const originalFetch = globalThis.fetch;
let requests = 0;
globalThis.fetch = () => { requests++; assert.fail('Unexpected network request'); };
try {
  const {
    PORTAL, blank, check, identity, group, merge, change, alternative, localMinute,
    storageKey, loadOptions, shortDate,
  } = await import('../client/src/components/radar/passeLivrePlan.ts');
  assert.equal(PORTAL, 'https://passelivre.appslatam.com/#/');
  const date = '2030-02-10';
  const base = { ...blank(), flight: 'LA1234', origin: 'BSB', destination: 'JPA', date, departure: '08:00' };
  const later = { ...base, flight: 'G32345', departure: '10:15' };
  const tomorrow = { ...base, date: '2030-02-11' };
  const other = { ...base, destination: 'REC', departure: '08:05' };
  const via = { ...base, origin: 'REC', departure: '08:06' };
  const selected = rows => rows.filter(x => x.selected).map(identity);
  const find = (rows, item) => rows.find(x => identity(x) === identity(item));

  // Only planning fields. No raw text, passenger details or reservation codes.
  assert.deepEqual(check({ ...base, flight:' la-1234 ', origin:' bsb ', destination:'jpa',
    passenger:'test', pnr:'XYZ', body:'untrusted', selected:true, full:true }), base);
  assert.equal(shortDate(date), '10/02/2030');
  assert.equal(check({ ...base, date: '2032-02-29', departure:'23:50', arrival:'00:30', gate:' b-2 ' }).gate, 'B-2');
  assert.equal(check(blank()), null);
  for (const bad of [
    { flight: '1234' }, { flight:'LA12345' }, { flight:'LA1/2' }, { flight:null },
    { origin:'BR' }, { destination:'BSB' }, { destination:'<X>' }, { date:'2030-02-29' },
    { date:'2030-13-01' }, { date:'10/02/2030' }, { departure:'24:00' }, { departure:'09:60' },
    { departure:'' }, { arrival:'9:30' }, { gate:'<img>' }, { gate:'1234567' },
    { seats:-1 }, { seats:1000 }, { seats:3.5 }, { seats:'7' }, { seats:null }, { seats:NaN },
    { seatsReadAt:Date.now() }, { seats:1, seatsReadAt:0 }, { seats:0, seatsReadAt:Infinity },
    { seats:1, seatsReadAt:Number.MAX_SAFE_INTEGER }, { seats:1, seatsReadAt:'2030-02-10' },
    { standby:-1 }, { standby:1000 }, { standby:3.5 }, { standby:'2' }, { standby:null }, { standby:NaN },
    { standbyReadAt:Date.now() }, { standby:1, standbyReadAt:0 }, { standby:0, standbyReadAt:Infinity },
    { standby:1, standbyReadAt:Number.MAX_SAFE_INTEGER }, { standby:1, standbyReadAt:'2030-02-10' },
  ]) assert.equal(check({ ...base, ...bad }), null, JSON.stringify(bad));

  const rows = merge([], [tomorrow, later, other, via, base], 'search');
  assert.deepEqual(rows.map(identity), [base, other, via, later, tomorrow].map(identity));
  assert.deepEqual(selected(rows), []);
  let plan = rows;
  for (const item of [base, tomorrow, other, via, later]) plan = change(plan, item, 'select');
  assert.deepEqual(selected(plan), [other, via, later, tomorrow].map(identity));
  assert.deepEqual(selected(rows), [], 'selection must not mutate the previous plan');
  const full = change(plan, later, 'full');
  assert.equal(find(full, later).full, true);
  assert.deepEqual(selected(full), [other, via, tomorrow].map(identity));
  assert.deepEqual(change(full, later, 'select'), full);
  assert.deepEqual(change(plan, { ...later, flight:'LA9999' }, 'select'), plan);
  assert.equal(find(change(full, later, 'undo'), later).full, false);
  assert.deepEqual(selected(change(full, later, 'undo')), selected(full));
  assert.deepEqual(change(full, base, 'remove').map(identity), [other, via, later, tomorrow].map(identity));

  // Reject the whole batch on errors; a re-import can upgrade the source without losing edits.
  assert.throws(() => merge(plan, [base, { ...base, flight:' la-1234 ' }], 'mine'));
  assert.throws(() => merge(plan, [later, { ...base, date:'invalid' }], 'mine'));
  assert.throws(() => merge(plan, [later], 'mine', find(plan, base)));
  assert.throws(() => merge(plan, [], "mine", find(plan, base)));
  assert.throws(() => merge(plan, [base, later], "mine", find(plan, base)));
  const mine = merge(plan, [{ ...later, gate:'C4', arrival:'12:20' }], 'mine');
  const again = merge(mine, [{ ...later, gate:'D1' }], 'search');
  assert.equal(again.length, rows.length);
  assert.deepEqual(find(again, later), { ...later, source:'mine', selected:true, full:false, gate:'C4', arrival:'12:20' });
  const revised = { ...later, departure:'10:25', gate:'D2' };
  const edited = merge(again, [revised], 'mine', find(again, later));
  assert.equal(find(edited, later), undefined);
  assert.equal(find(edited, revised).selected, true);
  assert.equal(find(edited, revised).gate, 'D2');
  assert.equal(group(later), group(revised));
  const moved = { ...revised, destination:'REC' };
  const movedPlan = merge(edited, [moved], 'mine', find(edited, revised));
  assert.equal(find(movedPlan, moved).selected, false);
  assert.equal(find(movedPlan, other).selected, true);
  assert.equal(find(merge(full, [later], 'mine'), later).full, true);
  assert.equal(find(merge(full, [revised], 'mine', find(full, later)), revised).full, false);

  // Same route and same local day only; skip earlier, equal-time, elapsed and full flights.
  const now = Date.parse('2030-02-10T12:00:25Z');
  const at = (flight, departure) => ({ ...base, flight, departure });
  const next = at('AD4321','09:15');
  const options = merge(full, [at('LA1001','08:59'), at('LA1002','09:00'), next, at('LA1003','11:00')], 'search');
  const unordered = [...options].reverse();
  assert.equal(identity(alternative(unordered, base, now)), identity(next));
  assert.equal(alternative(unordered, next, now).flight, 'LA1003');
  assert.equal(alternative(options, base, Date.parse('2030-02-10T14:00:00Z')), null);
  assert.equal(alternative(options, base, NaN), null);
  assert.equal(alternative(merge([], [base, at('LA1004','08:00'), other, via, tomorrow], 'mine'),
    base, Date.parse('2030-02-10T10:00:00Z')), null);

  // The UTC day already changed, while Rio Branco is still on the previous date.
  const midnight = Date.parse('2030-02-11T03:00:00Z');
  assert.equal(localMinute('BSB', midnight), '2030-02-11T00:00');
  assert.equal(localMinute('RBR', midnight), '2030-02-10T22:00');
  assert.equal(localMinute('ZZZ', midnight), '');
  for (const origin of ['BSB','RBR','ZZZ']) {
    const a = { ...base, origin, departure:'21:00' };
    const b = { ...later, origin, departure:'22:01' };
    const result = alternative(merge([], [b, a], 'mine'), a, midnight);
    assert.equal(result?.flight ?? null, origin === 'RBR' ? b.flight : null);
  }

  // Only the requested account key is read. Do not merge anonymous, roster or followed-flight data.
  const owner = 'test:user/a', second = 'test:user%2Fa';
  const data = new Map([[storageKey(owner), JSON.stringify([...plan].reverse())]]);
  const reads = [];
  const storage = { getItem(key) { reads.push(key); return data.get(key) ?? null; } };
  assert.match(storageKey(owner), /^crewcheck_passe_livre:v1:/);
  assert.notEqual(storageKey(owner), storageKey(second));
  assert.deepEqual(loadOptions(storage, second), []);
  assert.deepEqual(loadOptions(storage, owner), plan);
  for (const invalid of ['', 'local', null]) assert.throws(() => loadOptions(storage, invalid));
  assert.deepEqual(reads, [storageKey(second), storageKey(owner)]);
  const read = value => loadOptions({ getItem: () => JSON.stringify(value) }, owner);
  // A zero count excludes an automatic suggestion without marking the flight full or selecting another.
  const before = Date.now();
  const snapshots = merge([], [base, { ...next, seats:0 }, { ...later, seats:6 }], 'search');
  const captured = find(snapshots, next);
  assert(captured.seatsReadAt >= before && captured.seatsReadAt <= Date.now());
  assert.equal(captured.seatsReadAt, find(snapshots, later).seatsReadAt);
  assert.equal(captured.full, false);
  assert.deepEqual(selected(snapshots), []);
  assert.equal(alternative(snapshots, base, now).flight, later.flight);
  assert.equal(alternative(snapshots.slice(0,2), base, now), null);
  assert.equal(JSON.stringify(read(snapshots)), JSON.stringify(snapshots));
  assert.throws(() => read([{ ...captured, seatsReadAt:undefined }]));
  assert.throws(() => read([{ ...captured, seats:undefined }]));

  // A later import without a count or a gate-only edit must not make a count appear newer.
  const oldTime = before - 3600000;
  const original = merge([], [{ ...base, seats:5, seatsReadAt:oldTime }], 'search');
  const confirmed = merge(original, [base], 'mine');
  assert.deepEqual(confirmed, [{ ...original[0], source:'mine' }]);
  const edit = fields => merge(confirmed, [{ ...confirmed[0], ...fields }], 'mine', confirmed[0]);
  assert.equal(edit({gate:'C7'})[0].seatsReadAt, oldTime);
  assert.equal(edit({seats:0})[0].seats, 0);
  assert(edit({seats:0})[0].seatsReadAt >= before);
  const refreshed = merge(confirmed, [{ ...base, seats:5 }], 'search');
  assert(refreshed[0].seatsReadAt >= before);
  assert.equal(refreshed[0].source, 'mine');
  for (const edited of [edit({seats:undefined, seatsReadAt:undefined}), edit({flight:'LA5555'}), edit({departure:'09:55'})]) {
    assert(!('seats' in edited[0]) && !('seatsReadAt' in edited[0]));
    assert.equal(JSON.stringify(read(edited)), JSON.stringify(edited));
  }
  assert.equal(confirmed[0].seatsReadAt, oldTime);

  // Standby is informational. It cannot change selection, eligibility or the age of a seat count.
  const active = merge(confirmed, [{ ...base, standby:4, standbyReadAt:oldTime+1000 }], 'mine');
  assert.deepEqual(active, [{ ...confirmed[0], standby:4, standbyReadAt:oldTime+1000 }]);
  assert.equal(JSON.stringify(read(active)), JSON.stringify(active));
  assert.throws(() => read([{ ...active[0], standbyReadAt:undefined }]));
  assert.throws(() => read([{ ...active[0], standby:undefined }]));
  const reimport = merge(active,[{ ...base, seats:8 }],'search');
  assert.equal(reimport[0].standby,4);
  assert.equal(reimport[0].standbyReadAt,oldTime+1000);
  assert(reimport[0].seatsReadAt >= before);
  assert.deepEqual(merge(active,[base],'mine'),active);
  const both = merge([], [{ ...next, standby:9, seats:1 }, { ...later, standby:0 }], 'mine');
  assert.equal(both[0].standbyReadAt,both[0].seatsReadAt);
  assert.equal(both[1].standby,0);
  assert.equal(both[1].standbyReadAt,both[0].seatsReadAt);
  assert.equal(alternative(both,base,now).flight,next.flight);
  assert.deepEqual(selected(both),[]);
  const revise = changes => merge(active,[{ ...active[0], ...changes }],'mine',active[0]);
  assert.equal(revise({gate:'A2'})[0].standbyReadAt,oldTime+1000);
  assert.equal(revise({standby:0})[0].seatsReadAt,oldTime);
  assert(revise({standby:0})[0].standbyReadAt >= before);
  assert.deepEqual(revise({standby:undefined,standbyReadAt:undefined}),confirmed);
  const renamed = revise({flight:'LA1007'});
  assert(!('seats' in renamed[0]) && !('standby' in renamed[0]) && !('standbyReadAt' in renamed[0]));
  for (const options of [both,reimport,renamed,revise({standby:0})]) {
    assert.equal(JSON.stringify(read(options)),JSON.stringify(options));
  }
  const one = find(plan, later);
  assert.deepEqual(read([{ ...one, pnr:'test', email:'test', token:'ignored' }]), [one]);
  for (const corrupt of [
    {}, [null], [one, one], [one, { ...one, flight:'AD5555' }], [{ ...one, full:true }],
    [{ ...one, source:'unknown' }], [{ ...one, selected:1 }], [{ ...one, full:'false' }],
  ]) assert.throws(() => read(corrupt));
  assert.throws(() => loadOptions({ getItem: () => '[' }, owner));
  const max = merge([], Array.from({ length:40 }, (_, i) => at('LA'+(1000+i),'07:30')), 'search');
  assert.deepEqual(read(max), max);
  assert.throws(() => merge(max, [base], 'search'));
  assert.throws(() => read([...max, one]));
  assert.equal(requests, 0);
} finally {
  globalThis.fetch = originalFetch;
}
console.log('PASS Passe Livre plan: validation, seat and standby snapshots, per-route choices, alternatives, origin clocks, edits, limits, account isolation and no fetch');
