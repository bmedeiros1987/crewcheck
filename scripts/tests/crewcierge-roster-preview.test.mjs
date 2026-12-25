import test from 'node:test';
import assert from 'node:assert/strict';
import { conciergeRosterPreview, reduceConciergeStatus } from '../../client/src/components/concierge/rosterPreview.ts';

const now = Date.parse('2032-10-10T03:05:00Z');
const today = '10/10/2032';
const read = (dates, updatedAt = '2032-10-10T03:00:00Z', hasRoster = true) =>
  conciergeRosterPreview({hasRoster, roster:{updatedAt, roster:{days:dates.map(date => ({date}))}}}, now);

test('unknown, missing and unavailable roster remain distinct', () => {
  assert.equal(conciergeRosterPreview(null, now).value, 'Verificando');
  assert.equal(conciergeRosterPreview({}, now).value, 'Indisponível');
  assert.equal(read([today], undefined, false).value, 'Aguardando');
  assert.equal(conciergeRosterPreview({hasRoster:true}, now).value, 'Não confirmada');
  for (const dates of [[], [null], ['2032-02-31'], [today, 'garbage']]) assert.equal(read(dates).value, 'Não confirmada');
});

test('new preference writes do not refresh a past roster, even when dates are unordered', () => {
  const old = read(['2001-02-14', '01/02/2001']);
  assert.equal(old.value, 'Escala antiga');
  assert.match(old.detail, /14\/02\/2001/);
  assert.equal(read(['2032-10-11']).value, 'Sem data de hoje');
  assert.equal(read(['09/10/2032','11/10/2032']).value, 'Sem data de hoje');
});

test('Brasília day boundaries and invalid timestamps never prove a sync', () => {
  const prior = read([today], '2032-10-10T02:59:59Z');
  assert.match(prior.detail, /09\/10\/2032.*desatualizado/);
  for (const stamp of [null, 'wrong', '2032-10-10', '2032-10-10T03:06:00Z']) {
    assert.equal(read([today], stamp).value, 'Não confirmada');
  }
  const current = read(['2032-10-10']);
  assert.equal(current.value, 'Cópia disponível');
  assert.match(current.detail, /não confirmada/);
});

test('queued updates cannot revive a cleared bot snapshot from a flag alone', () => {
  const snapshot = {updatedAt:'2032-10-10T03:00:00Z', roster:{days:[{date:today}]}};
  const confirmed = reduceConciergeStatus(null, {hasRoster:true, linked:true, roster:snapshot});
  for (const hasRoster of [false, undefined]) {
    const cleared = reduceConciergeStatus(confirmed, value => ({...value, hasRoster}));
    assert.equal(cleared.roster, null);
    assert.equal(cleared.linked, true);
    assert.equal(confirmed.roster, snapshot);
    const flag = reduceConciergeStatus(cleared, value => ({...value, hasRoster:true}));
    assert.equal(conciergeRosterPreview(flag, now).value, 'Não confirmada');
    assert.equal(reduceConciergeStatus(flag, null), null);
  }
});
