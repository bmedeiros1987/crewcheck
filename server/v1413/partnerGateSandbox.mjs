import crypto from 'node:crypto';
import { dbPool, env, flag, readBody, sendJson, sha256 } from '../v139/common.mjs';
import { normalizeAirport, normalizePartnerFlight, readPartnerGate } from './partnerGateApi.mjs';
import { createPartnerGateHttpHandler } from './partnerGateHttp.mjs';
import { createWebhookSender, normalizeWebhookUrl, openSecret, sealSecret, signWebhook } from './partnerGateDelivery.mjs';

// Homologation only: ck_test_ keys, fictional ZZ flights and gates typed by the
// partner. It never reads Radar, a provider or a roster, so no licensed data can leave.
// Events use the same projection (readPartnerGate) that a reviewed live source would use.
const SCOPES = ['gates:read', 'webhooks:manage', 'flights:watch'];
const PROVIDER = 'crewcheck-sandbox';
const EVENT = 'flight.gate.updated', TEST_EVENT = 'partner.webhook.test';
const RETRY_MS = [30_000, 120_000, 300_000, 900_000, 1_800_000];
const MAX_WATCHES = 200, MAX_HOOKS = 5, RATE_LIMIT = 60;
const LOCK = 'crewcheck_partner_gate_sandbox_v1';
const sqlTime = ms => new Date(ms).toISOString().slice(0, 23).replace('T', ' ');
const isoTime = value => value ? new Date(`${String(value).replace(' ', 'T')}Z`).toISOString() : null;
const fail = (status, code, message) => Object.assign(new Error(message), { status, code });
const newEventId = () => `evt_${crypto.randomUUID()}`;

function occurrenceOf(body) {
  const flight = normalizePartnerFlight(body?.flight), origin = normalizeAirport(body?.origin), destination = normalizeAirport(body?.destination);
  if (!/^ZZ\d{1,5}$/.test(flight)) throw fail(400, 'SANDBOX_FLIGHT_REQUIRED', 'Na homologação, use voos fictícios ZZ, por exemplo ZZ1001.');
  if (!origin || !destination || origin === destination) throw fail(400, 'ROUTE_REQUIRED', 'Informe origem e destino IATA.');
  const stamp = body?.scheduledDepartureUtc, departure = Date.parse(stamp);
  if (typeof stamp !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/.test(stamp) || !Number.isFinite(departure)
    || new Date(departure).toISOString().slice(0, 16) !== stamp.slice(0, 16)) throw fail(400, 'INVALID_DEPARTURE', 'scheduledDepartureUtc deve ser UTC, por exemplo 2026-12-23T15:30:00Z.');
  return { flight, origin, destination, departure, occurrenceKey: `${flight}|${origin}|${destination}|${new Date(departure).toISOString()}` };
}

export async function createPartnerKey(db, label, now = Date.now()) {
  const token = `ck_test_${crypto.randomBytes(32).toString('base64url')}`;
  const [row] = await db.query('INSERT INTO crewcheck_partner_gate_keys (label,key_hash,scopes,created_at) VALUES(?,?,?,?)',
    [String(label).slice(0, 120), sha256(token), SCOPES.join(' '), sqlTime(now)]);
  return { id: Number(row.insertId), token };
}

export function createPartnerGateSandbox({ enabled = false, pool, encryptionKey, now = Date.now, send = createWebhookSender() } = {}) {
  const authorize = async (db, token) => {
    if (!/^ck_test_[A-Za-z0-9_-]{20,}$/.test(token || '')) return null;
    const [rows] = await db.query('SELECT id,scopes FROM crewcheck_partner_gate_keys WHERE key_hash=? AND active=1', [sha256(token)]);
    return rows[0] ? { active: true, id: Number(rows[0].id), partnerId: `sandbox:${rows[0].id}`, scopes: rows[0].scopes.split(' ') } : null;
  };
  const consumeRate = async (db, id) => {
    const at = now(), cutoff = sqlTime(at - 60_000);
    // window_count is assigned first, so it still sees the previous window start.
    await db.query(`UPDATE crewcheck_partner_gate_keys SET
      window_count=IF(window_started_at IS NULL OR window_started_at<=?,1,window_count+1),
      window_started_at=IF(window_started_at IS NULL OR window_started_at<=?,?,window_started_at) WHERE id=?`, [cutoff, cutoff, sqlTime(at), id]);
    const [[row]] = await db.query('SELECT window_count AS used,window_started_at AS started FROM crewcheck_partner_gate_keys WHERE id=?', [id]);
    return { allowed: row.used <= RATE_LIMIT, limit: RATE_LIMIT, remaining: Math.max(0, RATE_LIMIT - row.used), reset: Math.ceil(Date.parse(isoTime(row.started)) / 1000) + 60 };
  };
  const sandboxRow = async (db, partnerId, occurrenceKey) => {
    const [rows] = await db.query('SELECT * FROM crewcheck_partner_gate_sandbox WHERE key_id=? AND occurrence_key=?', [partnerId.split(':')[1], occurrenceKey]);
    return rows[0] || null;
  };
  const gateDependencies = (db, partnerId) => ({ partnerId, now: () => new Date(now()),
    readRadar: async ({ occurrenceKey }) => {
      const row = await sandboxRow(db, partnerId, occurrenceKey);
      if (!row) return {};
      return { ok: true, flight: row.flight, origin: row.origin, destination: row.destination, gate: row.gate, quality: 100, occurrenceKey,
        provenance: { occurrenceKey, fields: { departureGate: { value: row.gate, provider: PROVIDER, observedAt: isoTime(row.observed_at), occurrenceKey } } } };
    },
    // The partner typed this value; nobody else's rights are involved.
    resolveRights: async ({ occurrenceKey }) => [{ partnerId, provider: PROVIDER, occurrenceKey, fields: ['departureGate'], sourceClass: 'user_reported',
      accessApproved: true, redistributionApproved: true, reviewId: 'sandbox-partner-typed', validUntil: new Date(now() + 60_000).toISOString() }] });

  const handleGet = async (db, req, res, url) => createPartnerGateHttpHandler({ enabled: true, now: () => new Date(now()),
    authorize: token => authorize(db, token), consumeRateLimit: identity => consumeRate(db, identity.id),
    resolveOccurrence: async ({ partnerId, flight, origin, destination }) => {
      const [rows] = await db.query(`SELECT occurrence_key AS occurrenceKey,flight,origin,destination FROM crewcheck_partner_gate_sandbox
        WHERE key_id=? AND flight=? AND (?='' OR origin=?) AND (?='' OR destination=?) ORDER BY observed_at DESC LIMIT 1`,
      [partnerId.split(':')[1], flight, origin, origin, destination, destination]);
      return rows[0] || null;
    },
    readRadar: input => gateDependencies(db, input.partnerId).readRadar(input),
    resolveRights: input => gateDependencies(db, input.partnerId).resolveRights(input) })(req, res, url);

  async function transaction(db, action) {
    const connection = await db.getConnection();
    try { await connection.beginTransaction(); const result = await action(connection); await connection.commit(); return result; }
    catch (error) { await connection.rollback().catch(() => {}); throw error; }
    finally { connection.release(); }
  }
  const enqueue = (client, { id, type, keyId, hookId, watchId = null, payload }) => client.query(`INSERT INTO crewcheck_partner_gate_outbox
    (event_id,event_type,key_id,hook_id,watch_id,payload,next_attempt_at,created_at) VALUES(?,?,?,?,?,?,?,?)`,
  [id, type, keyId, hookId, watchId, JSON.stringify(payload), sqlTime(now()), sqlTime(now())]);

  async function observe(db, watch) {
    const gate = await readPartnerGate({ flight: watch.flight, origin: watch.origin, destination: watch.destination, occurrenceKey: watch.occurrence_key },
      gateDependencies(db, `sandbox:${watch.key_id}`));
    if (gate.ok !== true) return; // Unproven or stale never becomes an event, nor erases the last known gate.
    const observedAt = gate.provenance.fields.departureGate.observedAt;
    await transaction(db, async client => {
      const [[current]] = await client.query('SELECT * FROM crewcheck_partner_gate_watch WHERE id=? FOR UPDATE', [watch.id]);
      if (!current?.active || (current.last_observed_at && observedAt <= isoTime(current.last_observed_at))) return;
      await client.query('UPDATE crewcheck_partner_gate_watch SET last_gate=?,last_observed_at=? WHERE id=?', [gate.gate, sqlTime(Date.parse(observedAt)), watch.id]);
      if (current.last_gate === gate.gate) return;
      // A gate that was replaced must not be announced by a late retry.
      await client.query("UPDATE crewcheck_partner_gate_outbox SET state='superseded' WHERE watch_id=? AND state='pending'", [watch.id]);
      const id = newEventId();
      const payload = { id, type: EVENT, apiVersion: 'v1', createdAt: new Date(now()).toISOString(), sandbox: true, data: { watchId: Number(watch.id),
        flight: gate.flight, origin: gate.origin, destination: gate.destination, scheduledDepartureUtc: isoTime(current.departure_at),
        previousGate: current.last_gate, gate: gate.gate, reason: current.last_gate ? 'changed' : 'assigned', observedAt, sourceClass: gate.sourceClass } };
      const [hooks] = await client.query('SELECT id FROM crewcheck_partner_gate_hooks WHERE key_id=? AND active=1', [watch.key_id]);
      for (const hook of hooks) await enqueue(client, { id, type: EVENT, keyId: watch.key_id, hookId: hook.id, watchId: watch.id, payload });
    });
  }
  async function deliver(db, row) {
    let result;
    try {
      const timestamp = String(Math.floor(now() / 1000));
      result = await send({ url: row.url, raw: row.payload, headers: { 'content-type': 'application/json; charset=utf-8', 'user-agent': 'CrewCheck-Webhooks/1.0',
        'x-crewcheck-event': row.event_type, 'x-crewcheck-event-id': row.event_id, 'x-crewcheck-timestamp': timestamp,
        'x-crewcheck-signature': signWebhook(openSecret(row.secret_ciphertext, encryptionKey), timestamp, row.payload) } });
    } catch (error) { result = { status: 0, error: String(error.code || 'DELIVERY_ERROR').slice(0, 48) }; }
    const attempts = row.attempts + 1, ok = result.status >= 200 && result.status < 300;
    const state = ok ? 'delivered' : attempts > RETRY_MS.length ? 'failed' : 'pending';
    await db.query("UPDATE crewcheck_partner_gate_outbox SET state=?,attempts=?,http_status=?,error_code=?,next_attempt_at=?,delivered_at=? WHERE id=? AND state='pending'",
      [state, attempts, result.status || null, ok ? null : result.error || `HTTP_${result.status}`, sqlTime(now() + (RETRY_MS[attempts - 1] || 0)), ok ? sqlTime(now()) : null, row.id]);
    await db.query('UPDATE crewcheck_partner_gate_hooks SET failures=IF(?,0,failures+1) WHERE id=?', [ok ? 1 : 0, row.hook_id]);
  }
  /** Observe watches, then deliver what is due. One process at a time, whoever holds the MySQL lock. */
  async function runOnce() {
    if (enabled !== true) return { skipped: 'disabled' };
    const db = await pool();
    if (!db) return { skipped: 'database' };
    const holder = await db.getConnection();
    let locked = false;
    try {
      const [[lock]] = await holder.query('SELECT GET_LOCK(?,0) AS ok', [LOCK]);
      locked = Number(lock.ok) === 1;
      if (!locked) return { skipped: 'busy' };
      const at = sqlTime(now());
      await db.query('UPDATE crewcheck_partner_gate_watch SET active=0 WHERE active=1 AND expires_at<=?', [at]);
      await db.query(`UPDATE crewcheck_partner_gate_outbox o LEFT JOIN crewcheck_partner_gate_watch w ON w.id=o.watch_id
        JOIN crewcheck_partner_gate_hooks h ON h.id=o.hook_id JOIN crewcheck_partner_gate_keys k ON k.id=o.key_id
        SET o.state='cancelled' WHERE o.state='pending' AND (h.active=0 OR k.active=0 OR (o.watch_id IS NOT NULL AND w.active=0))`);
      const [watches] = await db.query(`SELECT w.* FROM crewcheck_partner_gate_watch w JOIN crewcheck_partner_gate_keys k ON k.id=w.key_id
        WHERE w.active=1 AND k.active=1 ORDER BY w.id`);
      for (const watch of watches) await observe(db, watch);
      const [due] = await db.query(`SELECT o.*,h.url,h.secret_ciphertext FROM crewcheck_partner_gate_outbox o JOIN crewcheck_partner_gate_hooks h ON h.id=o.hook_id
        WHERE o.state='pending' AND o.next_attempt_at<=? ORDER BY o.next_attempt_at,o.id LIMIT 25`, [at]);
      await Promise.all(due.map(row => deliver(db, row)));
      return { watches: watches.length, attempted: due.length };
    } finally {
      if (locked) await holder.query('SELECT RELEASE_LOCK(?)', [LOCK]).catch(() => {});
      holder.release();
    }
  }
  const kick = () => { runOnce().catch(error => console.error('[crewcheck:partner-gate]', String(error?.code || 'MONITOR_ERROR'))); };

  async function handle(req, res, url) {
    const path = url.pathname;
    if (enabled !== true || !path.startsWith('/api/v1/')) return false;
    const gatePath = /^\/api\/v1\/flights\/[^/]+\/gate$/i.test(path);
    const match = path.match(/^\/api\/v1\/(webhooks|watches|webhook-deliveries|sandbox\/gates)(?:\/(\d{1,18}))?(\/test)?$/);
    if (!gatePath && !match) return false;
    try {
      const db = await pool();
      if (!db) throw fail(503, 'DATABASE_UNAVAILABLE', 'Banco indisponível.');
      if (gatePath) return await handleGet(db, req, res, url);
      const identity = await authorize(db, String(req.headers.authorization || '').match(/^Bearer (\S+)$/i)?.[1]);
      if (!identity) throw fail(401, 'INVALID_API_KEY', 'Chave ausente, inválida ou revogada.');
      const [, resource, id, test] = match, key = identity.id;
      if (!identity.scopes.includes(resource.startsWith('webhook') ? 'webhooks:manage' : 'flights:watch')) throw fail(403, 'INSUFFICIENT_SCOPE', 'Chave sem permissão para este recurso.');
      const rate = await consumeRate(db, key);
      for (const name of ['limit', 'remaining', 'reset']) res.setHeader(`x-ratelimit-${name}`, String(rate[name]));
      if (!rate.allowed) throw fail(429, 'RATE_LIMITED', 'Limite de requisições excedido.');
      const route = `${req.method} ${resource}${id ? '/id' : ''}${test || ''}`;
      const reply = (status, body) => { sendJson(res, status, { ok: true, ...body }); return true; };
      switch (route) {
        case 'POST webhooks': {
          const target = normalizeWebhookUrl((await readBody(req, 20_000))?.url);
          if (!target) throw fail(400, 'INVALID_WEBHOOK_URL', 'Use uma URL HTTPS pública, com domínio e na porta 443.');
          const secret = `whsec_${crypto.randomBytes(32).toString('base64url')}`, sealed = sealSecret(secret, encryptionKey);
          const hookId = await transaction(db, async client => {
            await client.query('SELECT id FROM crewcheck_partner_gate_keys WHERE id=? FOR UPDATE', [key]);
            const [hooks] = await client.query('SELECT url FROM crewcheck_partner_gate_hooks WHERE key_id=? AND active=1', [key]);
            if (hooks.some(x => x.url === target)) throw fail(409, 'WEBHOOK_ALREADY_EXISTS', 'Este endereço já está cadastrado.');
            if (hooks.length >= MAX_HOOKS) throw fail(409, 'WEBHOOK_LIMIT', `Limite de ${MAX_HOOKS} webhooks ativos.`);
            const [row] = await client.query('INSERT INTO crewcheck_partner_gate_hooks (key_id,url,secret_ciphertext,created_at) VALUES(?,?,?,?)', [key, target, sealed, sqlTime(now())]);
            return Number(row.insertId);
          });
          return reply(201, { webhook: { id: hookId, url: target, active: true }, signingSecret: secret });
        }
        case 'GET webhooks': {
          const [rows] = await db.query('SELECT id,url,failures FROM crewcheck_partner_gate_hooks WHERE key_id=? AND active=1 ORDER BY id', [key]);
          return reply(200, { webhooks: rows });
        }
        case 'POST webhooks/id/test': {
          const [hooks] = await db.query('SELECT id FROM crewcheck_partner_gate_hooks WHERE id=? AND key_id=? AND active=1', [id, key]);
          if (!hooks[0]) throw fail(404, 'WEBHOOK_NOT_FOUND', 'Webhook não localizado.');
          const eventId = newEventId();
          await enqueue(db, { id: eventId, type: TEST_EVENT, keyId: key, hookId: id, payload: { id: eventId, type: TEST_EVENT, apiVersion: 'v1',
            createdAt: new Date(now()).toISOString(), sandbox: true, data: { message: 'CrewCheck webhook test' } } });
          reply(202, { eventId }); kick(); return true;
        }
        case 'DELETE webhooks/id': case 'DELETE watches/id': {
          const table = resource === 'webhooks' ? 'crewcheck_partner_gate_hooks' : 'crewcheck_partner_gate_watch';
          const [row] = await db.query(`UPDATE ${table} SET active=0 WHERE id=? AND key_id=? AND active=1`, [id, key]);
          if (!row.affectedRows) throw fail(404, 'NOT_FOUND', 'Registro ativo não localizado.');
          return reply(200, {});
        }
        case 'POST watches': {
          const x = occurrenceOf(await readBody(req, 20_000)), expires = x.departure + 3_600_000;
          if (expires <= now() || x.departure > now() + 7 * 86_400_000) throw fail(400, 'INVALID_DEPARTURE', 'A partida deve estar entre agora e os próximos 7 dias.');
          const watchId = await transaction(db, async client => {
            await client.query('SELECT id FROM crewcheck_partner_gate_keys WHERE id=? FOR UPDATE', [key]);
            const [[{ total }]] = await client.query('SELECT COUNT(*) AS total FROM crewcheck_partner_gate_watch WHERE key_id=? AND active=1 AND occurrence_key<>?', [key, x.occurrenceKey]);
            if (total >= MAX_WATCHES) throw fail(409, 'WATCH_LIMIT', `Limite de ${MAX_WATCHES} voos acompanhados.`);
            // Re-watching a closed flight starts clean; repeating an active one is harmless.
            await client.query(`INSERT INTO crewcheck_partner_gate_watch (key_id,occurrence_key,flight,origin,destination,departure_at,expires_at,created_at) VALUES(?,?,?,?,?,?,?,?)
              ON DUPLICATE KEY UPDATE last_gate=IF(active=1,last_gate,NULL),last_observed_at=IF(active=1,last_observed_at,NULL),active=1`,
            [key, x.occurrenceKey, x.flight, x.origin, x.destination, sqlTime(x.departure), sqlTime(expires), sqlTime(now())]);
            const [[row]] = await client.query('SELECT id FROM crewcheck_partner_gate_watch WHERE key_id=? AND occurrence_key=?', [key, x.occurrenceKey]);
            return Number(row.id);
          });
          reply(201, { watch: { id: watchId, flight: x.flight, origin: x.origin, destination: x.destination, scheduledDepartureUtc: new Date(x.departure).toISOString(), expiresAt: new Date(expires).toISOString() } });
          kick(); return true;
        }
        case 'GET watches': {
          const [rows] = await db.query('SELECT * FROM crewcheck_partner_gate_watch WHERE key_id=? AND active=1 ORDER BY id', [key]);
          return reply(200, { watches: rows.map(x => ({ id: Number(x.id), flight: x.flight, origin: x.origin, destination: x.destination, scheduledDepartureUtc: isoTime(x.departure_at), lastGate: x.last_gate, lastObservedAt: isoTime(x.last_observed_at), expiresAt: isoTime(x.expires_at) })) });
        }
        case 'POST sandbox/gates': {
          const body = await readBody(req, 20_000), x = occurrenceOf(body), gate = String(body.gate || '').trim().toUpperCase();
          if (!/^[A-Z0-9]{1,5}$/.test(gate)) throw fail(400, 'INVALID_GATE', 'Portão deve ter de 1 a 5 letras ou números.');
          await db.query(`INSERT INTO crewcheck_partner_gate_sandbox (key_id,occurrence_key,flight,origin,destination,gate,observed_at) VALUES(?,?,?,?,?,?,?)
            ON DUPLICATE KEY UPDATE gate=VALUES(gate),observed_at=VALUES(observed_at)`, [key, x.occurrenceKey, x.flight, x.origin, x.destination, gate, sqlTime(now())]);
          reply(202, { flight: x.flight, gate }); kick(); return true;
        }
        case 'GET webhook-deliveries': {
          const [rows] = await db.query('SELECT * FROM crewcheck_partner_gate_outbox WHERE key_id=? ORDER BY id DESC LIMIT 100', [key]);
          return reply(200, { deliveries: rows.map(x => ({ eventId: x.event_id, type: x.event_type, webhookId: Number(x.hook_id), state: x.state, attempts: x.attempts, httpStatus: x.http_status, error: x.error_code,
            nextAttemptAt: x.state === 'pending' ? isoTime(x.next_attempt_at) : null, deliveredAt: isoTime(x.delivered_at), createdAt: isoTime(x.created_at) })) });
        }
        default: throw fail(405, 'METHOD_NOT_ALLOWED', 'Método não permitido.');
      }
    } catch (error) {
      const known = Number.isInteger(error.status) && error.status >= 400 && error.status < 600;
      if (!known) console.error('[crewcheck:partner-gate]', String(error?.code || 'ERROR'));
      if (!res.headersSent) sendJson(res, known ? error.status : 500, { ok: false, code: known && error.code || (known ? 'INVALID_REQUEST' : 'PARTNER_API_ERROR'), message: known ? error.message : 'Não foi possível concluir agora.' });
      return true;
    }
  }
  return { handle, runOnce };
}

let service, timer;
export async function handlePartnerGateSandbox(req, res, url) {
  if (!url.pathname.startsWith('/api/v1/') || !flag('CREWCHECK_PARTNER_GATE_SANDBOX_ENABLED')) return false;
  service ||= createPartnerGateSandbox({ enabled: true, pool: dbPool, encryptionKey: env('CREWCHECK_PARTNER_WEBHOOK_ENCRYPTION_KEY') });
  return service.handle(req, res, url);
}
/** Retries and pending events survive restarts, so the loop starts with the server, only when the flag is on. */
export function startPartnerGateSandbox() {
  if (timer || !flag('CREWCHECK_PARTNER_GATE_SANDBOX_ENABLED')) return;
  service ||= createPartnerGateSandbox({ enabled: true, pool: dbPool, encryptionKey: env('CREWCHECK_PARTNER_WEBHOOK_ENCRYPTION_KEY') });
  timer = setInterval(() => service.runOnce().catch(error => console.error('[crewcheck:partner-gate]', String(error?.code || 'MONITOR_ERROR'))), 15_000);
  timer.unref();
}
