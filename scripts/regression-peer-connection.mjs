import assert from 'node:assert/strict';
import fs from 'node:fs';
import { requestPeerConnection } from '../server/peer-connection.mjs';

// Synthetic people and an in-memory table; no database, account or message.
function table(rows = []) {
  return { rows, async query(sql, args) {
    if (sql.startsWith('SELECT')) {
      const [a, b] = args;
      return { rows: rows.filter(r => (r.requester_email === a && r.target_email === b) || (r.requester_email === b && r.target_email === a)).map(r => ({ ...r })) };
    }
    assert.match(sql, /^INSERT INTO crewcheck_platform_connections/);
    const [id, requester_email, target_email, permissions] = args;
    const same = rows.find(r => r.requester_email === requester_email && r.target_email === target_email);
    if (same) Object.assign(same, { status: 'pending', permissions }); else rows.push({ id, requester_email, target_email, status: 'pending', permissions });
    return { rows: [] };
  } };
}
const ask = (db, from, to) => requestPeerConnection(db, from, to, { compareRoster: true, chat: true });

const db = table();
assert.equal((await ask(db, 'a', 'b')).created, true);
assert.equal((await ask(db, 'a', 'b')).created, false, 'repeat keeps one pending invitation');
assert.match((await ask(db, 'b', 'a')).message, /já convidou você/);
assert.equal(db.rows.length, 1, 'a reversed request must not open a second invitation');

Object.assign(db.rows[0], { status: 'accepted', permissions: '{"chat":false}' });
const accepted = structuredClone(db.rows);
for (const [from, to] of [['a', 'b'], ['b', 'a']]) assert.match((await ask(db, from, to)).message, /já estão conectados/);
assert.deepEqual(db.rows, accepted, 'an accepted connection and its permissions stay intact');

db.rows.unshift({ id: 'legacy', requester_email: 'b', target_email: 'a', status: 'pending', permissions: '{}' });
assert.match((await ask(db, 'a', 'b')).message, /já estão conectados/, 'accepted wins over a legacy reversed row');

const declined = table([{ id: 'x', requester_email: 'a', target_email: 'b', status: 'declined', permissions: '{}' }]);
assert.equal((await ask(declined, 'a', 'b')).created, true, 'a declined invitation can still be renewed');
assert.equal(declined.rows.length, 1);

const server = fs.readFileSync('server/platform.mjs', 'utf8');
assert.match(server, /message = \(await requestPeerConnection\(/);
assert.equal(server.includes('INSERT INTO crewcheck_platform_connections'), false, 'the route must not bypass the guard');
assert.match(fs.readFileSync('client/src/components/platform/PlatformCenter.tsx', 'utf8'), /toast\.success\(result\.message \|\| 'Convite enviado/);
console.log('PASS peer invitations: repeat, reversed, accepted, legacy duplicate and declined');
