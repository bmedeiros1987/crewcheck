// Homologation key admin. Needs the server's DATABASE_URL.
//   node scripts/partner-gate-key.mjs create "Partner name"
//   node scripts/partner-gate-key.mjs revoke <id>
import { dbPool } from '../server/v139/common.mjs';
import { createPartnerKey } from '../server/v1413/partnerGateSandbox.mjs';
const [action, value] = process.argv.slice(2);
if (!['create', 'revoke'].includes(action) || !value) { console.error('Use: create "Nome" | revoke <id>'); process.exit(2); }
const db = await dbPool();
if (!db) { console.error('Banco indisponível.'); process.exit(1); }
if (action === 'create') {
  const key = await createPartnerKey(db, value);
  console.log(`id ${key.id}\nchave (aparece só agora): ${key.token}`);
} else {
  const [row] = await db.query('UPDATE crewcheck_partner_gate_keys SET active=0 WHERE id=? AND active=1', [value]);
  console.log(row.affectedRows ? 'Chave revogada.' : 'Chave ativa não localizada.');
}
await db.end();
