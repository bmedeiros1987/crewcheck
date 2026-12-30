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
  const start = Math.max(source.indexOf(`\nasync function ${name}(`), source.indexOf(`\nfunction ${name}(`)) + 1, end = source.indexOf('\n}\n', start) + 3;
  assert(start > 0 && end > start, name);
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
const prepared = fs.readFileSync('server.mjs', 'utf8').includes('async function persistTelegramLinkRecord(');
const clone = value => JSON.parse(JSON.stringify(value));
function server({ pool = db, configured = true, beforePool = async () => {} } = {}) {
  const files = { links: { pending: {}, linked: {} }, rosters: { snapshots: {} } }, sent = [];
  // Like the real files, every read returns a fresh copy.
  const api = build('server.mjs', ['telegramTryBindFromWebhook', 'telegramLinkedRecordForEmail', ...(owners.moveTelegramChat ? ['saveTelegramLinkDetails', 'conciergeDbConfigured', 'telegramLinkForChat', 'telegramChatBlocked'] : []), 'telegramProfileForChat', 'telegramProfileForChatAsync', 'handleAlarmTest', ...(prepared ? ['persistTelegramLinkRecord', 'refreshLinkedTelegramUsername'] : [])], {
    ...owners, telegramLinksRead: () => clone(files.links), telegramLinksWrite: value => { files.links = clone(value); },
    telegramRostersRead: () => clone(files.rosters), telegramRostersWrite: value => { files.rosters = clone(value); },
    conciergeSafeKey: value => String(value || '').trim().toLowerCase(), conciergeDbPool: async () => { await beforePool(); return pool; }, conciergeDbGet: get, conciergeDbPut: put,
    conciergeDbDelete: key => db.query('DELETE FROM crewcheck_telegram_state WHERE state_key=?', [key]),
    envAny: () => configured ? 'mysql://synthetic' : '', telegramUsernameFromChat: async () => { await api.whileWaiting?.(); return 'synthetic'; },
    conciergeMergeChatSnapshot: async () => {}, conciergeSaveSnapshotAsync: async () => {}, normalizeTelegramUsername: value => String(value || ''),
    sendTelegramMessage: async (chat, text) => { sent.push([String(chat), text]); }, conciergeKeyboard: {}, callMeBotAuthorizationKeyboard: () => ({}), DEFAULT_CONCIERGE_NAME: 'Synthetic',
    alarmRequestIdentity: req => req.identity, cc1371AuthRequired: () => true, readJsonBody: async req => req.body, crewcheckRateLimit: () => 0, crewcheckAlarmTestRateLimit: {},
    cleanVoiceCallText: value => value, telegramDefaultChatId: () => 'default-chat', telegramLinkedChatIdForEmailAsync: async email => (await api.telegramLinkedRecordForEmail(email))?.chatId || '', sendJson: () => {},
  });
  const bind = async (email, chat, code) => { await put(`pending:${code}`, { code, email }); return api.telegramTryBindFromWebhook({ chat: { id: Number(chat) }, from: { username: 'synthetic' } }, `/start ${code}`); };
  return Object.assign(api, { bind, files, sent });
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
  const pool = { query: (...args) => db.query(...args), getConnection: async () => { const c = await db.getConnection(); return { beginTransaction: () => c.beginTransaction(), commit: () => c.commit(), rollback: () => c.rollback(), release: () => c.release(),
    query: (sql, args) => { if (sql.startsWith('INSERT')) throw new Error('synthetic refusal'); return c.query(sql, args); } }; } };
  const app = server({ pool });
  assert.equal(await app.bind(NEW, CHAT, 'cc_new'), true);
  assert.deepEqual(await destinations(app, OLD), all(CHAT));
  assert.equal(await get(`link-email:${NEW}`), null); assert(await get('pending:cc_new'));
  assert.equal(app.sent.length, 1); assert.match(app.sent[0][1], /Nada foi alterado/);
});
await check('without the database the link is refused, not half made', async () => {
  const app = server({ pool: null });
  await app.bind(NEW, CHAT, 'cc_new');
  assert.equal(app.files.links.linked[NEW], undefined); assert.match(app.sent[0][1], /Nada foi alterado/);
  const local = server({ pool: null, configured: false });
  await local.bind(NEW, CHAT, 'cc_new'); assert.equal(local.files.links.linked[NEW].chatId, CHAT);
});
await check('an unrelated link saved at the same time does not bring the previous account back', async () => {
  let other = null;
  const app = server({ beforePool: async () => { const run = other; other = null; await run?.(); } });
  await seedLink(OLD, CHAT, 'cc_old'); app.files.links.linked[OLD] = link(OLD, CHAT, 'cc_old');
  other = () => app.bind(NEW, CHAT, 'cc_new');
  await app.bind(THIRD, '9000099999', 'cc_third');
  assert.deepEqual(Object.keys(app.files.links.linked).sort(), [NEW, THIRD]);
  assert.deepEqual(await destinations(app, OLD), all(null)); assert.deepEqual(await destinations(app, NEW), all(CHAT));
});
await check('a stale local copy is refused and dropped', async () => {
  const app = server();
  await seedLink(NEW, CHAT, 'cc_new'); app.files.links.linked[OLD] = link(OLD, CHAT, 'cc_old');
  assert.equal(await app.telegramLinkedRecordForEmail(OLD), null); assert.equal(app.files.links.linked[OLD], undefined);
});
await check('SOS commands use the account that holds the chat now', async () => {
  const { profileForChat } = build('server/v1391/emergency.mjs', ['profileForChat'], { ...owners, parseJsonColumn: parsedJson, safeEmail: value => String(value || '').toLowerCase() });
  await seedLink(OLD, CHAT, 'cc_old'); await seedLink(NEW, CHAT, 'cc_new');
  await db.query("UPDATE crewcheck_telegram_state SET updated_at='2099-01-01' WHERE state_key=?", [`snapshot:${OLD}`]);
  assert.equal((await profileForChat(db, CHAT)).email, NEW);
});
await check('links saved at the same instant all succeed and leave one owner per chat', async () => {
  const app = server(), people = Array.from({ length: 4 }, (_, i) => [`crew${i}@example.invalid`, `900001000${i}`]);
  for (let round = 0; round < 5; round++) {
    await Promise.all(people.map(([email, chat], i) => app.bind(email, chat, `cc_r${round}_${i}`)));
    for (const [email, chat] of people) assert.equal((await get(`link-email:${email}`))?.code, (await get(`link-chat:${chat}`))?.code);
  }
  assert.equal(app.sent.filter(([, text]) => /Nada foi alterado/.test(text)).length, 0);
});
await check('an outdated local copy of the same account is replaced by the database', async () => {
  const app = server();
  await seedLink(OLD, CHAT, 'cc_new'); app.files.links.linked[OLD] = link(OLD, CHAT, 'cc_outdated');
  assert.equal(await app.saveTelegramLinkDetails(link(OLD, CHAT, 'cc_outdated')), false);
  assert.equal((await app.telegramLinkedRecordForEmail(OLD)).code, 'cc_new');
});
// What the previous version of the server does when it answers late: it writes the old link back.
async function lateWriteByPreviousVersion(email, chatId, code) { await seedLink(email, chatId, code); }
const inbound = async app => (await app.telegramProfileForChatAsync({ chat: { id: Number(CHAT), type: 'private' }, from: { first_name: 'Synthetic' } }));
await check('two server versions at once: a late write of the previous one does not return the chat', async () => {
  const app = server();
  await seedLink(OLD, CHAT, 'cc_old'); await app.bind(NEW, CHAT, 'cc_new');
  await lateWriteByPreviousVersion(OLD, CHAT, 'cc_old');
  app.files.links.linked[OLD] = link(OLD, CHAT, 'cc_old');
  assert.deepEqual(await destinations(app, OLD), all(null)); assert.deepEqual(await destinations(app, NEW), all(CHAT));
  assert.equal((await inbound(app)).email, NEW); assert.equal(await app.telegramChatBlocked(OLD, CHAT), true); assert.equal(await app.telegramChatBlocked(NEW, CHAT), false);
  const { profileForChat } = build('server/v1391/emergency.mjs', ['profileForChat'], { ...owners, safeEmail: value => String(value || '').toLowerCase() });
  assert.equal((await profileForChat(db, CHAT)).email, NEW);
  assert.equal(await app.saveTelegramLinkDetails(link(OLD, CHAT, 'cc_old')), false);
});
await check('two server versions at once: a new link made by the previous one is respected', async () => {
  const app = server();
  await app.bind(OLD, CHAT, 'cc_old');
  const late = { ...link(NEW, CHAT, 'cc_new'), linkedAt: new Date(Date.now() + 1000).toISOString() };
  for (const key of [`link-email:${NEW}`, `link-chat:${CHAT}`, 'link-code:cc_new']) await put(key, late);
  assert.deepEqual(await destinations(app, OLD), all(null)); assert.deepEqual(await destinations(app, NEW), all(CHAT)); assert.equal((await inbound(app)).email, NEW);
});
await check('messages received use the database, not the outdated local copy', async () => {
  const app = server();
  await seedLink(NEW, CHAT, 'cc_new'); app.files.links.linked[OLD] = link(OLD, CHAT, 'cc_old');
  assert.equal((await inbound(app)).email, NEW);
  await db.query('DELETE FROM crewcheck_telegram_state');
  const none = await inbound(app); assert.equal(none.linked, false); assert.equal(none.email, `telegram:${CHAT}`); assert.equal(none.accessKeyHash, '');
  const offline = server({ pool: { query: async () => { throw new Error('synthetic outage'); } } });
  offline.files.links.linked[OLD] = link(OLD, CHAT, 'cc_old');
  assert.equal((await inbound(offline)).linked, false); assert.equal(await offline.telegramChatBlocked(OLD, CHAT), true);
});
await check('two old accounts with nothing to tell them apart are both refused', async () => {
  const app = server();
  await put(`link-email:${OLD}`, link(OLD, CHAT, 'cc_old')); await put(`link-email:${NEW}`, link(NEW, CHAT, 'cc_new'));
  assert.deepEqual(await destinations(app, OLD), all(null)); assert.deepEqual(await destinations(app, NEW), all(null)); assert.equal((await inbound(app)).linked, false);
});
await check('the previous private chat of the same account no longer opens it', async () => {
  const app = server();
  await app.bind(OLD, CHAT, 'cc_a'); await app.bind(OLD, '9000099999', 'cc_b');
  assert.equal((await inbound(app)).linked, false); assert.deepEqual(await destinations(app, OLD), all('9000099999'));
  await put(`link-chat:${CHAT}`, link(OLD, CHAT, 'cc_a'));
  assert.equal((await inbound(app)).linked, false);
});
// The current holder leaves for another chat. The account before it must not get the old chat back.
const mainLink = async (email, chatId, code, day) => { for (const key of [`link-email:${email}`, `link-chat:${chatId}`, `link-code:${code}`]) await put(key, { ...link(email, chatId, code), linkedAt: `2026-10-0${day}T00:00:00Z` }); };
const NEXT = '9000099999';
const nobodyHolds = async app => { assert.deepEqual(await destinations(app, OLD), all(null)); assert.deepEqual(await destinations(app, NEW), all(NEXT)); assert.equal((await inbound(app)).linked, false); };
await check('leaving a chat with a leftover of an older account: moved by the new version', async () => {
  const app = server(); await mainLink(OLD, CHAT, 'cc_a', 1); await mainLink(NEW, CHAT, 'cc_b', 2);
  await app.bind(NEW, NEXT, 'cc_c'); await nobodyHolds(app);
  await app.bind(OLD, CHAT, 'cc_d'); assert.deepEqual(await destinations(app, OLD), all(CHAT)); assert.equal((await inbound(app)).email, OLD);
});
await check('leaving a chat with a leftover of an older account: moved by the previous version', async () => {
  const app = server(); await mainLink(OLD, CHAT, 'cc_a', 1); await mainLink(NEW, CHAT, 'cc_b', 2); await mainLink(NEW, NEXT, 'cc_c', 3);
  await nobodyHolds(app);
});
await check('leaving a chat: older links written back before or after do not reopen it', async () => {
  for (const when of ['before', 'after', 'both']) {
    await db.query('DELETE FROM crewcheck_telegram_state');
    const app = server(); await mainLink(OLD, CHAT, 'cc_a', 1); await app.bind(NEW, CHAT, 'cc_b');
    if (when !== 'after') await mainLink(OLD, CHAT, 'cc_a', 1);
    await new Promise(resolve => setTimeout(resolve, 5)); await app.bind(NEW, NEXT, 'cc_c');
    if (when !== 'before') await mainLink(OLD, CHAT, 'cc_a', 1);
    await nobodyHolds(app);
  }
});
await check('an older link of the same account written back does not return it to the chat it left', async () => {
  const app = server(); await mainLink(OLD, CHAT, 'cc_a', 1); await mainLink(OLD, NEXT, 'cc_b', 2); await mainLink(OLD, CHAT, 'cc_a', 1);
  assert.deepEqual(await destinations(app, OLD), all(null)); assert.equal((await inbound(app)).linked, false);
});
await check('a chat its account left stays closed after a third account takes the next chat', async () => {
  for (const late of [false, true]) {
    await db.query('DELETE FROM crewcheck_telegram_state');
    const app = server(); await mainLink(OLD, CHAT, 'cc_a', 1); await mainLink(OLD, NEXT, 'cc_b', 2); await app.bind(NEW, NEXT, 'cc_c');
    if (late) await mainLink(OLD, CHAT, 'cc_a', 1);
    await nobodyHolds(app);
  }
});
await check('the alarm test ignores a chat remembered by the app', async () => {
  const app = server();
  const run = async (identity, chatId = CHAT) => { app.sent.length = 0; try { await app.handleAlarmTest({ method: 'POST', identity: { token: 'synthetic', ...identity }, body: { testType: 'telegram-message', chatId, message: 'Teste' } }, {}); } catch {} return app.sent.map(([chat]) => chat); };
  await seedLink(OLD, CHAT, 'cc_old'); await app.bind(NEW, CHAT, 'cc_new');
  assert.deepEqual(await run({ email: OLD }), []); assert.deepEqual(await run({ email: NEW }, '9000099999'), [CHAT]);
});
await check('the password code reads the link right before each Telegram send', async () => {
  const source = fs.readFileSync('server/v139/auth.mjs', 'utf8');
  assert.match(source, /sendTelegram\(\(await telegramLink\(db, email\)\)\?\.chatId, message\)/);
  assert.match(source, /callTelegram\(\(await telegramLink\(db, email\)\)\?\.username, spoken\)/);
});
if (prepared) await check('a late reply of the previous account does not take the chat back', async () => {
  const app = server();
  await seedLink(OLD, CHAT, 'cc_old'); const late = await app.telegramLinkedRecordForEmail(OLD), data = clone(app.files.links);
  await app.bind(NEW, CHAT, 'cc_new');
  assert.equal(await app.persistTelegramLinkRecord({ ...late, callMeBotVerifiedAt: '2026-10-02T00:00:00Z' }, data), false);
  assert.deepEqual(await destinations(app, OLD), all(null)); assert.deepEqual(await destinations(app, NEW), all(CHAT));
  const mine = await app.telegramLinkedRecordForEmail(NEW);
  assert.equal(await app.persistTelegramLinkRecord({ ...mine, callMeBotVerifiedAt: '2026-10-02T00:00:00Z' }, clone(app.files.links)), true);
  assert.equal((await get(`link-email:${NEW}`)).callMeBotVerifiedAt, '2026-10-02T00:00:00Z');
  app.whileWaiting = () => app.bind(THIRD, CHAT, 'cc_third');
  assert.equal(await app.refreshLinkedTelegramUsername({ ...mine, username: '' }, clone(app.files.links)), '');
  assert.deepEqual(await destinations(app, NEW), all(null)); assert.deepEqual(await destinations(app, THIRD), all(CHAT));
});
await db.query('DELETE FROM crewcheck_telegram_state');
await db.end();
assert.deepEqual(failures, []);
console.log('PASS Telegram chat moved to another account: previous account unreachable in every reader; synthetic data, zero network.');
