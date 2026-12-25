import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { checkAsaas } from '../../server/asaas-check.mjs';

const KEY = '$aact_synthetic', approved = { general: 'APPROVED' };
const hook = (extra = {}) => ({ data: [{ url: 'https://crewcheck.online/api/webhooks/asaas', enabled: true, interrupted: false, ...extra }] });
function provider({ account = approved, hooks = hook(), status = 200, fail = false } = {}) {
  const calls = [];
  return { calls, request: async (url, init) => {
    calls.push({ url, method: init.method, body: init.body });
    if (fail) throw new Error('offline');
    return { ok: status === 200, status, json: async () => url.includes('/webhooks') ? hooks : account };
  } };
}
const run = (options, extra = {}) => { const p = provider(options); return checkAsaas({ key: KEY, webhookToken: 'synthetic', request: p.request, ...extra }).then(result => ({ result, calls: p.calls })); };

test('consulta aprovada só usa leituras e nunca devolve a chave', async () => {
  const { result, calls } = await run();
  assert.equal(result.ok, true); assert.equal(result.charged, false);
  assert.deepEqual(calls.map(c => c.method), ['GET', 'GET']);
  assert(calls.every(c => c.body === undefined && /\/(myAccount\/status|webhooks\?limit=100)$/.test(c.url)));
  assert(!JSON.stringify(result).includes('synthetic'));
});
test('sem chave, nenhuma chamada é feita', async () => {
  const { result, calls } = await run({}, { key: '' });
  assert.equal(result.key, 'missing'); assert.equal(calls.length, 0);
});
test('cada problema tem uma explicação própria e nenhum vira sucesso', async () => {
  const cases = [
    [{ status: 401 }, {}, /Gere outra/], [{ status: 401 }, { key: '$$aact_synthetic' }, /dois "\$"/],
    [{ fail: true }, {}, /não respondeu/], [{ status: 500 }, {}, /não respondeu/],
    [{ account: { general: 'PENDING' } }, {}, /aprovação da conta/], [{ account: {} }, {}, /aprovação da conta/],
    [{ hooks: { data: [] } }, {}, /falta o webhook/], [{ hooks: hook({ url: 'https://example.invalid/asaas' }) }, {}, /falta o webhook/],
    [{ hooks: hook({ enabled: false }) }, {}, /pausado/], [{ hooks: hook({ interrupted: true }) }, {}, /pausado/],
    [{ hooks: {} }, {}, /Não consegui confirmar/], [{}, { webhookToken: '' }, /código do webhook/],
  ];
  for (const [options, extra, message] of cases) {
    const { result } = await run(options, extra);
    assert.equal(result.ok, false, String(message)); assert.match(result.message, message);
  }
});
test('a rota exige administrador antes de consultar', () => {
  const source = fs.readFileSync('server/platform.mjs', 'utf8');
  const start = source.indexOf('async function handleAdminAsaasCheck('), body = source.slice(start, source.indexOf('\n}', start));
  assert(start > 0); assert(body.indexOf('!identity.admin') > 0 && body.indexOf('!identity.admin') < body.indexOf('checkAsaas('));
  assert(body.includes("identity.role === 'visitor'")); assert(!/POST|DELETE/.test(body));
  assert(source.includes("url.pathname === '/api/platform/admin/diagnostics/asaas'"));
});
