// The visitor cookie is shared by every tab and can change hands between two requests. The
// page therefore names, in each chat or help request, the access it is showing, and the server
// compares it with the cookie that arrived in that same request, before anything is read or saved.
import { createHash } from 'node:crypto';

export const VISITOR_ACCESS_HEADER = 'x-crewcheck-visitor-access';

const stable = (value) => typeof value === 'string' ? value.trim() : '';

/** One key per visitor and owner pair. Without both identifiers there is no key, never a guess from a name. */
export function visitorAccessKey(identity) {
  const visitor = stable(identity?.visitorId), owner = stable(identity?.ownerEmail).toLowerCase();
  return visitor && owner ? createHash('sha256').update(JSON.stringify([visitor, owner])).digest('base64url') : '';
}

export function announceVisitorAccess(res, identity) {
  const key = visitorAccessKey(identity);
  if (key) res.setHeader(VISITOR_ACCESS_HEADER, key);
}

/** Answers only to refuse. */
export function refuseOtherVisitorAccess(req, res, identity) {
  const key = visitorAccessKey(identity), expected = req.headers[VISITOR_ACCESS_HEADER];
  if (key && expected === key) return false;
  const [code, message] = key && !expected
    ? ['VISITOR_ACCESS_UNCONFIRMED', 'Atualize a página do CrewCheck e tente de novo. Nada foi enviado.']
    : ['VISITOR_ACCESS_CHANGED', 'O acesso de visitante mudou neste aparelho. Nada foi enviado.'];
  res.writeHead(409, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
  res.end(JSON.stringify({ ok: false, code, message }));
  return true;
}
