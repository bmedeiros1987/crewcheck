import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { notificationStateDeletionStatements } from '../../server/v139/notificationStateDeletion.mjs';
import { financialLedgerErasureStatements } from '../../server/financial-ledger-erasure.mjs';
import { rosterArchiveErasureStatements } from '../../server/roster-archive.mjs';
import { eraseWhatsAppAccountState } from '../../server/whatsapp-lifecycle.mjs';
import { matchesSessionProfile } from '../../server/v139/common.mjs';

const source = fs.readFileSync(new URL('../../server/platform.mjs', import.meta.url), 'utf8');
const start = source.indexOf('async function handleAccountDeletion(req, res) {');
const end = source.indexOf('\n}\n', start) + 2;
assert(start >= 0 && end > start);
const revokedStart=source.indexOf('function revokedPlatformSession() {');
const revokedEnd=source.indexOf('\n}',revokedStart)+2;
assert(revokedStart>=0&&revokedEnd>revokedStart);
const revokedPlatformSession=vm.runInNewContext('('+source.slice(revokedStart,revokedEnd)+')');

for(const state of ['same','missing','replacement']) test('existing account-deletion transaction preserves other account; profile '+state, async () => {
  const email = 'synthetic@example.test';
  const other = 'other@example.test';
  const profile={email,public_id:'CC-SYNTH-A'};
  const token={email,sub:profile.public_id,iss:'crewcheck',aud:'crewcheck-web',exp:Math.floor(Date.now()/1000)+3600};
  const financialTables = ['crewcheck_financial_channel_consents', 'crewcheck_financial_source_observations', 'crewcheck_financial_revisions', 'crewcheck_financial_heads'];
  const financialKey = (table, owner) => `${table}:${owner}`;
  const otherFinancial = financialTables.map(table => financialKey(table, other));
  const records = new Set([`link-email:${email}`, `snapshot:${email}`, `profile:${email}`, `weather-consent:${email}`, `weather-consent:${other}`, ...financialTables.map(table => financialKey(table, email)), ...otherFinancial]);
  const queries = [];
  let reply, lifecycleCalls = 0;
  const client = {
    async query(sql, values = []) {
      queries.push({ sql, values });
      if(sql==='SELECT * FROM crewcheck_platform_profiles WHERE email=$1 FOR UPDATE') {
        assert.deepEqual([...values],[email]);
        return {rows:state==='missing'?[]:[state==='replacement'?{...profile,public_id:'CC-NEW-A'}:profile]};
      }
      if (sql.startsWith('DELETE FROM crewcheck_telegram_state')) for (const key of values) records.delete(key);
      if (sql.startsWith('DELETE FROM crewcheck_financial_')) {
        const match = /^DELETE FROM (crewcheck_financial_[a-z_]+) WHERE owner_id=\$1$/.exec(sql);
        assert(match, 'financial erasure must use an exact owner-scoped predicate');
        assert(financialTables.includes(match[1]), 'unexpected financial table');
        assert.deepEqual(values, [email], 'cannot erase another owner');
        records.delete(financialKey(match[1], values[0]));
      }
      return { rows: [] };
    }, release() {},
  };
  const context = {
    readBody: async () => ({ confirmation: 'EXCLUIR' }),
    requireMain: async () => ({ identity: { email, token }, profile, db: { query: async () => ({ rows: [] }), connect: async () => client } }),
    matchesSessionProfile, revokedPlatformSession,
    normalizeText: value => String(value),
    platformTableReady: async () => false,
    accountHealthDeletionStatements: () => [],
    notificationStateDeletionStatements,
    financialLedgerErasureStatements,
    rosterArchiveErasureStatements,
    eraseWhatsAppAccountState: async (ownerEmail, {client: transaction}) => {
      assert.equal(ownerEmail, email); assert.equal(transaction, client);
      assert.equal(queries[0].sql, 'BEGIN'); lifecycleCalls++;
      await eraseWhatsAppAccountState(ownerEmail, {client: transaction});
    },
    deleteIfTableExists: async (connection, sql, values) => connection.query(sql, values),
    env: () => 'production',
    sendJson: (_res, status, data) => { reply = { status, data }; },
    Set,
  };
  const handler = vm.runInNewContext(`(${source.slice(start, end)})`, context);
  if(state!=='same') {
    const before=[...records];
    await assert.rejects(handler({method:'POST'},{setHeader(){}}),{status:401,code:'AUTH_REQUIRED'});
    assert.deepEqual([...records],before);assert.equal(lifecycleCalls,0);assert.equal(queries.at(-1).sql,'ROLLBACK');assert.equal(reply,undefined);
    return;
  }
  await handler({ method: 'POST' }, { setHeader() {} });
  assert.equal(reply.status, 200); assert.equal(reply.data.deleted, true);
  assert.equal(lifecycleCalls, 1);
  assert.deepEqual([...records], [`weather-consent:${other}`, ...otherFinancial]);
  const financialDeletes = queries.filter(query => /^DELETE FROM crewcheck_financial_/.test(query.sql));
  assert.deepEqual(financialDeletes.map(query => query.sql), financialTables.map(table => `DELETE FROM ${table} WHERE owner_id=$1`), 'all four prepared financial tables must be erased exactly once');
  for (const table of financialTables) {
    assert.equal(records.has(financialKey(table, email)), false, `${table}: target erased`);
    assert.equal(records.has(financialKey(table, other)), true, `${table}: other account preserved`);
  }
  for (const query of financialDeletes) assert.deepEqual(query.values, [email], 'financial erasure must remain owner-scoped inside account transaction');
  assert.deepEqual(queries.filter(query => query.sql.includes('crewcheck_roster_archive')).map(({ sql, values }) => [sql, [...values]]), [['DELETE FROM crewcheck_roster_archive WHERE owner_id=$1', [email]]], 'the old-roster archive is erased with its account only');
  const deletion = queries.find(query => query.sql.startsWith('DELETE FROM crewcheck_telegram_state') && query.sql.includes('state_key IN'));
  assert.match(deletion.sql, /IN \(\$1,\$2,\$3,\$4\)/);
  assert.equal(deletion.values[3], `weather-consent:${email}`);
  assert.equal(queries[0].sql, 'BEGIN'); assert.equal(queries.at(-1).sql, 'COMMIT');
});
