import fs from 'node:fs';

// Runs right after p1-visitor-outage-recovery: the same cookie identity that serves the
// request is the one compared with the access shown on the page.
const target = 'server/platform.mjs';
const before = fs.readFileSync(target, 'utf8');
const importLine = "import { announceVisitorAccess, refuseOtherVisitorAccess } from './visitor-access-key.mjs';\n";
const refuse = 'if (refuseOtherVisitorAccess(req, res, identity)) return;';
const steps = { Data: 'announceVisitorAccess(res, identity);', Emergency: refuse, Chat: refuse };

let next = before.includes(importLine) ? before : importLine + before;
for (const [name, step] of Object.entries(steps)) {
  const opening = `async function handleVisitor${name}(req, res) {
  const db = await pool();
  if (!db) return sendJson(res, 503, { ok: false, message: 'Banco indisponível.' });
  const identity = visitorIdentity(req);
  if (!identity) return sendJson(res, 401, { ok: false, message: 'Acesso de visitante expirado.' });
`;
  if (next.split(opening).length !== 2) throw new Error(`[visitor-access-key] Âncora ausente ou repetida: handleVisitor${name}`);
  if (!next.includes(`${opening}  ${step}\n`)) next = next.replace(opening, () => `${opening}  ${step}\n`);
}
if (next !== before) fs.writeFileSync(target, next, 'utf8');
console.log('[visitor-access-key] Chat e pedido de ajuda conferem o visitante e o titular no próprio pedido.');
