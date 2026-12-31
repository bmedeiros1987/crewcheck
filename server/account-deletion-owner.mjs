// Account deletion cannot be undone, and a shared cookie can change hands between the app's
// question ("whose session is this?") and its request. The request therefore names the account
// the person confirmed, and the server compares it with the session that arrived in that same
// request, before the deletion route sees it.
export const ACCOUNT_DELETION_PATH = '/api/platform/account/delete';
export const EXPECTED_GENERATION_HEADER = 'x-crewcheck-expected-generation';
export const EXPECTED_ACCOUNT_HEADER = 'x-crewcheck-expected-account';

const normalized = (value) => typeof value === 'string' ? value.trim().toLowerCase() : '';
function expectedAccount(req) {
  const value = req.headers[EXPECTED_ACCOUNT_HEADER];
  if (typeof value !== 'string' || value.length > 1024) return '';
  try { return normalized(decodeURIComponent(value)); } catch { return ''; }
}

function expectedGeneration(req) {
  const value = req.headers[EXPECTED_GENERATION_HEADER];
  if (typeof value !== 'string' || !value || value.length > 256) return '';
  try { const decoded = decodeURIComponent(value); return decoded.length <= 128 && decoded === decoded.trim() ? decoded : ''; } catch { return ''; }
}

/** Answers only to refuse. Sessions without an account stay with the route's own login check. */
export function createAccountDeletionOwnerGuard({ identityProvider }) {
  return async (req, res, url) => {
    if (url.pathname !== ACCOUNT_DELETION_PATH || req.method === 'OPTIONS') return false;
    const refuse = (status, code, message) => {
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff' });
      res.end(JSON.stringify({ ok: false, deleted: false, code, message }));
      return true;
    };
    let identity;
    try { identity = await identityProvider(req); }
    catch { return refuse(503, 'ACCOUNT_OWNER_UNAVAILABLE', 'Não foi possível confirmar de quem é este login. Nada foi excluído. Tente de novo em instantes.'); }
    if (identity?.authenticated !== true) return false;
    const owner = normalized(identity.ownerId), expected = expectedAccount(req);
    if (!expected) return refuse(409, 'ACCOUNT_OWNER_UNCONFIRMED', 'Atualize o CrewCheck e tente de novo. Nada foi excluído.');
    if (!owner || owner !== expected) return refuse(409, 'ACCOUNT_OWNER_MISMATCH', 'O login deste dispositivo mudou durante o pedido. Nada foi excluído. Saia, entre novamente e tente outra vez.');
    const generation = expectedGeneration(req);
    if (!generation || typeof identity.publicId !== 'string' || !identity.publicId) return refuse(409, 'ACCOUNT_OWNER_UNCONFIRMED', 'Atualize o CrewCheck e confirme novamente. Nada foi excluído.');
    if (identity.publicId !== generation) return refuse(409, 'ACCOUNT_OWNER_MISMATCH', 'A conta deste dispositivo mudou durante o pedido. Nada foi excluído. Confirme novamente.');
    return false;
  };
}
