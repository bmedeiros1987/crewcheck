/** Read-only Asaas check for the owner: only GET requests, never a customer, charge or subscription.
 *  Returns plain states, never the key, balances, addresses or provider payloads. */
const PATHS = Object.freeze(['/myAccount/status', '/webhooks?limit=100']);

export function asaasKeyState(key) {
  if (!key) return 'missing';
  // Render stopped turning "$$" into "$"; a key saved with two is refused by Asaas.
  if (/^\$\$/.test(key)) return 'double_dollar';
  return /^\$aact_/.test(key) ? 'ok' : 'unexpected';
}

const ownWebhook = hook => {
  try { const url = new URL(hook?.url); return /(^|\.)crewcheck\./.test(url.hostname) && /asaas/.test(url.pathname); }
  catch { return false; }
};

export async function checkAsaas({ key = '', base = 'https://api.asaas.com/v3', webhookToken = '', request = fetch, timeoutMs = 8000 } = {}) {
  const result = { ok: false, key: asaasKeyState(key), account: 'unknown', webhook: 'unknown', webhookToken: Boolean(webhookToken), charged: false };
  if (result.key === 'missing') return { ...result, message: 'Falta a chave do Asaas no Render.' };
  const get = async path => {
    const response = await request(base.replace(/\/+$/, '') + path, {
      method: 'GET', redirect: 'error', signal: AbortSignal.timeout(timeoutMs), headers: { access_token: key, accept: 'application/json' },
    });
    return { status: response.status, data: response.ok ? await response.json().catch(() => null) : null };
  };
  const [account, hooks] = await Promise.all(PATHS.map(path => get(path).catch(() => ({ status: 0, data: null }))));
  if (account.status === 401 || hooks.status === 401) {
    return { ...result, message: result.key === 'double_dollar'
      ? 'Chave recusada: ela foi salva com dois "$" no Render. Deixe só um.'
      : 'Chave recusada pelo Asaas. Gere outra e atualize no Render.' };
  }
  if (!account.data) return { ...result, message: 'O Asaas não respondeu agora. Tente de novo em alguns minutos.' };
  result.account = account.data.general === 'APPROVED' ? 'approved' : typeof account.data.general === 'string' ? 'pending' : 'unknown';
  if (Array.isArray(hooks.data?.data)) {
    const own = hooks.data.data.filter(ownWebhook);
    result.webhook = !own.length ? 'missing' : own.some(hook => hook.enabled === true && hook.interrupted !== true) ? 'active' : 'stopped';
  }
  result.ok = result.account === 'approved' && result.webhook === 'active' && result.webhookToken;
  const message = result.ok ? 'Asaas funcionando. Nada foi cobrado.'
    : result.account !== 'approved' ? 'A chave funciona, mas a aprovação da conta no Asaas não está confirmada.'
    : result.webhook === 'missing' ? 'A chave funciona, mas falta o webhook do CrewCheck no Asaas.'
    : result.webhook === 'stopped' ? 'A chave funciona, mas o webhook está pausado no Asaas.'
    : !result.webhookToken ? 'A chave funciona, mas falta o código do webhook no Render.'
    : 'A chave funciona. Não consegui confirmar o webhook.';
  return { ...result, message };
}
