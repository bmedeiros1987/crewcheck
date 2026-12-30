import assert from 'node:assert/strict';
import fs from 'node:fs';
import mysql from 'mysql2/promise';
import { bidTelegramLink } from '../server/v139/bidsNotify.mjs';
import { telegramLink } from '../server/v139/delivery.mjs';

// Real server.mjs and scheduler functions against a disposable MySQL. Fictional accounts, no network.
const socketPath = '/tmp/crewcheck-notification-qa-socket/mysqld.sock';
assert.equal(process.env.CREWCHECK_NOTIFICATION_QA, 'isolated-mysql', 'Requires isolated synthetic MySQL');
assert.equal(process.env.CREWCHECK_QA_MYSQL_SOCKET, socketPath, 'only the disposable QA socket is accepted');
const db = mysql.createPool({ socketPath, user: 'root', database: 'crewcheck_notification_qa', connectionLimit: 4 });
await db.query(`CREATE TABLE IF NOT EXISTS crewcheck_telegram_state (state_key VARCHAR(255) PRIMARY KEY, payload JSON NOT NULL,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
await db.query('DELETE FROM crewcheck_telegram_state');

const owners = await import('../server/telegram-chat-owner.mjs').catch(() => ({}));
const extract = (file, name) => {
  const source = fs.readFileSync(file, 'utf8');
  const start = source.indexOf(`async function ${name}(`), end = source.indexOf('\n}\n', start) + 3;
  assert(start >= 0 && end > start, name);
  return source.slice(start, end);
};
const build = (file, names, deps) => new Function(...Object.keys(deps), `${names.map(name => extract(file, name)).join('\n')};return {${names.join(',')}};`)(...Object.values(deps));
const parsedJson = value => typeof value === 'string' ? JSON.parse(value) : value || {};
const { linkedTelegramRecord } = build('server/telegram-fast-ack.mjs', ['linkedTelegramRecord'], { parsedJson, safeEmail: value => value, ...owners });

const OLD = 'old@example.invalid', NEW = 'new@example.invalid', THIRD = 'third@example.invalid', CHAT = '9000012345', GROUP = '-9000012345';
const put = (key, value) => db.query('INSERT INTO crewcheck_telegram_state(state_key,payload,updated_at) VALUES(?,?,NOW(3)) ON DUPLICATE KEY UPDATE payload=VALUES(payload)', [key, JSON.stringify(value)]);
const get = async key => { const [rows] = await db.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=?', [key]); return rows[0] ? parsedJson(rows[0].payload) : null; };
const link = (email, chatId, code) => ({ email, chatId, code, username: 'synthetic', linkedAt: '2026-10-01T00:00:00Z' });
async function seedLink(email, chatId, code) {
  for (const key of [`link-email:${email}`, `link-chat:${chatId}`, `link-code:${code}`]) await put(key, link(email, chatId, code));
  await put(`snapshot:${email}`, { key: email, email, chatId, roster: { days: [1] }, preferences: { locale: 'pt-BR' } });
}
function server({ pool = db } = {}) {
  const files = { links: { pending: {}, linked: {} }, rosters: { snapshots: {} } }, sent = [];
  const api = build('server.mjs', ['telegramTryBindFromWebhook', 'telegramLinkedRecordForEmail'], {
    ...owners, telegramLinksRead: () => files.links, telegramLinksWrite: value => { files.links = value; },
    telegramRostersRead: () => files.rosters, telegramRostersWrite: value => { files.rosters = value; },
    conciergeSafeKey: value => String(value || '').trim().toLowerCase(), conciergeDbPool: async () => pool, conciergeDbGet: get, conciergeDbPut: put,
    conciergeDbDelete: key => db.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?', [key]),
    conciergeMergeChatSnapshot: async () => {}, conciergeSaveSnapshotAsync: async () => {}, normalizeTelegramUsername: value => value,
    sendTelegramMessage: async (chat, text) => { sent.push([String(chat), text]); }, conciergeKeyboard: {}, callMeBotAuthorizationKeyboard: () => ({}), DEFAULT_CONCIERGE_NAME: 'Synthetic',
  });
  const bind = async (email, chat, code) => { await put(`pending:${code}`, { code, email }); return api.telegramTryBindFromWebhook({ chat: { id: Number(chat) }, from: { username: 'synthetic' } }, `/start ${code}`); };
  return { ...api, bind, files, sent };
}
// Every reader that turns an account into a Telegram destination.
const destinations = async (app, email) => [(await linkedTelegramRecord(db, email))?.chatId, (await telegramLink(db, email))?.chatId, (await bidTelegramLink(db, email))?.chatId, (await app.telegramLinkedRecordForEmail(email))?.chatId].map(value => value || null);
const all = value => [value, value, value, value];
const failures = [];
async function check(name, run) {
  await db.query('DELETE FROM crewcheck_telegram_state');
  try { await run(); console.log('PASS', name); } catch (error) { failures.push(name); console.log('FAIL', name, '-', String(error.message).split('\n')[0]); }
}

await check('the previous account stops reaching a chat linked to another account', async () => {
  const app = server();
  await seedLink(OLD, CHAT, 'cc_old'); await seedLink(THIRD, '9000099999', 'cc_third');
  app.files.links.linked[OLD] = link(OLD, CHAT, 'cc_old');
  app.files.rosters.snapshots[OLD] = { key: OLD, email: OLD, chatId: CHAT, roster: {} };
  assert.equal(await app.bind(NEW, CHAT, 'cc_new'), true);
  assert.deepEqual(await destinations(app, OLD), all(null));
  assert.deepEqual(await destinations(app, NEW), all(CHAT));
  assert.deepEqual(await destinations(app, THIRD), all('9000099999'));
  assert.equal(await get('link-code:cc_old'), null);
  const snapshot = await get(`snapshot:${OLD}`);
  assert.equal(snapshot.chatId, ''); assert.deepEqual(snapshot.roster, { days: [1] }); assert.deepEqual(snapshot.preferences, { locale: 'pt-BR' });
  assert.equal(app.files.rosters.snapshots[OLD].chatId, ''); assert.equal((await get(`link-chat:${CHAT}`)).email, NEW);
});
await check('a leftover from before this fix is refused by every reader', async () => {
  const app = server();
  await seedLink(OLD, CHAT, 'cc_old'); await seedLink(NEW, CHAT, 'cc_new');
  assert.deepEqual(await destinations(app, OLD), all(null));
  assert.deepEqual(await destinations(app, NEW), all(CHAT));
});
await check('linking the same account again and going back both work', async () => {
  const app = server();
  await app.bind(OLD, CHAT, 'cc_a'); await app.bind(OLD, CHAT, 'cc_b');
  assert.deepEqual(await destinations(app, OLD), all(CHAT));
  await app.bind(NEW, CHAT, 'cc_c'); await app.bind(OLD, CHAT, 'cc_d');
  assert.deepEqual(await destinations(app, OLD), all(CHAT));
  assert.deepEqual(await destinations(app, NEW), all(null));
});
await check('an older link without the reverse record keeps its notices', async () => {
  const app = server();
  await put(`link-email:${OLD}`, link(OLD, CHAT, 'cc_old'));
  assert.deepEqual(await destinations(app, OLD), all(CHAT));
});
await check('a group shared by two accounts is not changed', async () => {
  const app = server();
  await seedLink(OLD, GROUP, 'cc_old'); await app.bind(NEW, GROUP, 'cc_new');
  assert.deepEqual(await destinations(app, OLD), all(GROUP));
  assert.deepEqual(await destinations(app, NEW), all(GROUP));
});
await check('a database refusal rolls back, links nothing and keeps the code valid', async () => {
  await seedLink(OLD, CHAT, 'cc_old');
  const pool = { getConnection: async () => { const c = await db.getConnection(); return { beginTransaction: () => c.beginTransaction(), commit: () => c.commit(), rollback: () => c.rollback(), release: () => c.release(),
    query: (sql, args) => { if (sql.startsWith('UPDATE')) throw new Error('synthetic refusal'); return c.query(sql, args); } }; } };
  const app = server({ pool });
  assert.equal(await app.bind(NEW, CHAT, 'cc_new'), true);
  assert.deepEqual(await destinations(app, OLD), all(CHAT));
  assert.equal(await get(`link-email:${NEW}`), null); assert(await get('pending:cc_new'));
  assert.equal(app.sent.length, 1); assert.match(app.sent[0][1], /Nada foi alterado/);
});
await db.query('DELETE FROM crewcheck_telegram_state');
await db.end();
assert.deepEqual(failures, []);
console.log('PASS Telegram chat moved to another account: previous account unreachable in every reader; synthetic data, zero network.');
