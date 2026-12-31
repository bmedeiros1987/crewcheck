import assert from 'node:assert/strict';
import fs from 'node:fs';
import mysql from 'mysql2/promise';
import { bidTelegramLink } from '../server/v139/bidsNotify.mjs';
import { telegramLink } from '../server/v139/delivery.mjs';
import { mysqlAdapter } from '../server/mysql-platform-adapter.mjs';
import * as calls from '../server/telegram-call-confirmation.mjs';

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
  const source = fs.readFileSync(file, 'utf8').replaceAll('\nexport async function ', '\nasync function ');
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
await check('closing an SOS skips a colleague whose chat changed accounts and says the notice is missing', async () => {
  const sent = [], stored = [
    { name: OLD, source: 'connection', ok: true, uncertain: false, chatIdCipher: CHAT }, { name: NEW, source: 'connection', ok: true, uncertain: false, chatIdCipher: CHAT },
    { name: THIRD, source: 'same-hotel', ok: false, uncertain: false, chatIdCipher: '9000054321' }];
  const { notifyAlertClosed, closureNotice } = build('server/v1391/emergency.mjs', ['alertRecipients', 'recipientMoved', 'notifyAlertClosed', 'closureNotice'], { ...owners, parseJsonColumn: parsedJson,
    decryptPrivateText: value => value, cleanText: value => String(value || ''), sendTelegramRich: async (chat, text) => { sent.push([chat, text]); return { ok: true }; } });
  await seedLink(OLD, CHAT, 'cc_old'); await seedLink(NEW, CHAT, 'cc_new'); await put(`link-chat:${CHAT}`, { ...link(NEW, CHAT, 'cc_new'), linkedAt: '2026-10-02T00:00:00Z' });
  const alerts = { query: (sql, values) => sql.includes('crewcheck_platform_emergency_alerts') ? [[{ recipients: JSON.stringify(stored) }]] : db.query(sql, values) };
  const outcomes = await notifyAlertClosed(alerts, 'a1', 'closed');
  assert.deepEqual(outcomes, [{ name: OLD, ok: false }, { name: NEW, ok: true }]); assert.deepEqual(sent, [[CHAT, 'closed']]);
  const { notice, noticeText } = closureNotice(outcomes);
  assert.deepEqual(notice, { confirmed: false, notified: 1, pending: [OLD] }); assert.match(noticeText, /não consegui confirmar o aviso a: old@example\.invalid/);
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
// Lookups of the server version before this rule (main 4b732cc3), which may still be running during a deploy.
async function previousVersion(chatId = CHAT) {
  const reset = async email => { for (const kind of ['link-email', 'profile']) { const value = await get(`${kind}:${email}`); if (value?.chatId || value?.username) return value.chatId || value.username; } return null; };
  const [rows] = await db.query(`SELECT state_key,payload FROM crewcheck_telegram_state WHERE state_key=? OR JSON_UNQUOTE(JSON_EXTRACT(payload,'$.chatId'))=?
    ORDER BY updated_at DESC LIMIT 8`, [`link-chat:${chatId}`, chatId]);
  return { reset, sos: rows.map(row => parsedJson(row.payload).email).find(Boolean) || null, inbound: (await get(`link-chat:${chatId}`))?.email || null };
}
await check('previous server still running: no reset, SOS or notice address of the other account is left', async () => {
  const app = server();
  await mainLink(OLD, CHAT, 'cc_a', 1); await mainLink(NEW, CHAT, 'cc_b', 2);
  await put(`snapshot:${OLD}`, { key: OLD, email: OLD, chatId: CHAT, roster: { days: [1] } }); await put(`profile:${OLD}`, { email: OLD, chatId: CHAT, username: 'synthetic' });
  await put(`link-chat:${CHAT}`, link(OLD, CHAT, 'cc_a'));
  await seedLink(THIRD, NEXT, 'cc_third'); await seedLink('group@example.invalid', GROUP, 'cc_group');
  await db.query("UPDATE crewcheck_telegram_state SET updated_at='2099-01-01' WHERE state_key IN ('link-code:cc_a',?)", [`snapshot:${OLD}`]);
  const before = await previousVersion(); assert.equal(await before.reset(OLD), CHAT); assert.equal(before.sos, OLD);
  const others = async () => [await get(`link-email:${THIRD}`), await get(`snapshot:${THIRD}`), await get('link-email:group@example.invalid')], untouched = await others();
  for (let round = 0; round < 2; round++) assert.deepEqual(await owners.retireStaleTelegramAddresses(db), [OLD]);
  const after = await previousVersion();
  assert.equal(await after.reset(OLD), null); assert.equal(await after.reset(NEW), CHAT); assert.equal(after.sos, NEW); assert.equal(after.inbound, NEW);
  const snapshot = await get(`snapshot:${OLD}`); assert.equal(snapshot.chatId, ''); assert.deepEqual(snapshot.roster, { days: [1] });
  assert.deepEqual(await others(), untouched);
  assert.deepEqual(await destinations(app, OLD), all(null)); assert.deepEqual(await destinations(app, NEW), all(CHAT));
});
await check('previous server still running: a hidden record still proves who came last', async () => {
  const app = server();
  await mainLink(OLD, CHAT, 'cc_a', 1); await mainLink(NEW, CHAT, 'cc_b', 2); await mainLink(NEW, NEXT, 'cc_c', 3); await mainLink(THIRD, NEXT, 'cc_d', 4);
  for (let round = 0; round < 2; round++) await owners.retireStaleTelegramAddresses(db);
  for (const email of [OLD, NEW]) assert.deepEqual(await destinations(app, email), all(null));
  assert.equal((await inbound(app)).linked, false); assert.deepEqual(await destinations(app, THIRD), all(NEXT));
  const previous = await previousVersion(); assert.notEqual(previous.inbound, OLD); assert.notEqual(previous.sos, OLD); assert.equal(await previous.reset(OLD), null);
  await app.bind(OLD, CHAT, 'cc_e'); assert.deepEqual(await destinations(app, OLD), all(CHAT)); assert.equal((await inbound(app)).email, OLD);
});
await check('previous server still running: a link confirmed during the clean-up is kept', async () => {
  const app = server(); await mainLink(OLD, CHAT, 'cc_a', 1); await mainLink(NEW, CHAT, 'cc_b', 2);
  let raced = false;
  await owners.retireStaleTelegramAddresses({ query: async (sql, args) => { if (!raced && !sql.startsWith('SELECT')) { raced = true; await app.bind(OLD, CHAT, 'cc_c'); } return db.query(sql, args); } });
  assert(raced); await owners.retireStaleTelegramAddresses(db);
  assert.deepEqual(await destinations(app, OLD), all(CHAT)); assert.deepEqual(await destinations(app, NEW), all(null)); assert.equal((await previousVersion()).sos, OLD);
});
await check('previous server still running: a roster saved with its link during the clean-up keeps the chat', async () => {
  const app = server(); await mainLink(OLD, CHAT, 'cc_a', 1); await mainLink(NEW, CHAT, 'cc_b', 2);
  let reads = 0;
  await owners.retireStaleTelegramAddresses({ query: async (sql, args) => { if (sql.startsWith('SELECT') && ++reads === 2) { await app.bind(OLD, CHAT, 'cc_c'); await put(`snapshot:${OLD}`, { key: OLD, chatId: CHAT }); } return db.query(sql, args); } });
  assert.equal(reads, 2); assert.equal((await get(`snapshot:${OLD}`)).chatId, CHAT); assert.deepEqual(await destinations(app, OLD), all(CHAT));
});
await check('previous server still running: a flight or account that left the database stays held', async () => {
  const holds = [], stored = { roster: { flight: 'F1' } }, displaced = [[OLD], []];
  const { protectFromPreviousTelegramVersion } = build('server.mjs', ['protectFromPreviousTelegramVersion'], { conciergeDbPool: async () => db, conciergeDbGet: async () => stored,
    retireStaleTelegramAddresses: async () => displaced.shift(), holdPreviousVersionWeather: async (_pool, keys) => { holds.push([...keys]); },
    conciergeWeatherCandidates: snapshot => [snapshot.roster.flight], weatherAlertStateKey: (_snapshot, flight) => flight });
  const known = { accounts: new Set(), stateKeys: new Set() };
  await protectFromPreviousTelegramVersion(known); stored.roster.flight = 'F2'; await protectFromPreviousTelegramVersion(known);
  assert.deepEqual(holds, [['F1'], ['F1', 'F2']]);
});
await check('previous server still running: critical weather is held for it and unchanged for this version', async () => {
  const { evaluateCriticalWeatherDelivery } = await import('../server/weather/critical-observation.mjs');
  const now = Date.now(), at = new Date(Math.floor((now - 60_000) / 60_000) * 60_000), group = [at.getUTCDate(), at.getUTCHours(), at.getUTCMinutes()].map(value => String(value).padStart(2, '0')).join('');
  const report = { ok: true, official: true, provider: 'redemet', station: 'SBGR', observedAt: at.toISOString(), raw: `SBGR ${group}Z 09015KT 2000 TSRA BKN008 18/17 Q1013` };
  const decide = previous => evaluateCriticalWeatherDelivery({ report, station: 'SBGR', previous: previous || {}, change: { severity: 2, fingerprint: 'synthetic', critical: false }, now });
  const known = { raw: 'before', fingerprint: 'other', severity: 1, pendingDelivery: true, observedAt: new Date(now - 3_600_000).toISOString() };
  await put('weather-alert:known', known);
  assert.equal(decide(null).shouldSend, true); assert.equal(decide(known).shouldSend, true);
  for (let round = 0; round < 2; round++) await owners.holdPreviousVersionWeather(db, ['weather-alert:known', 'weather-alert:none'], now);
  for (const key of ['weather-alert:known', 'weather-alert:none']) assert.equal(decide(await get(key)).reason, 'older_observation');
  assert.deepEqual(owners.withoutWeatherHold(await get('weather-alert:known')), known); assert.equal(owners.withoutWeatherHold(await get('weather-alert:none')), null);
});
await check('a deleted account no longer answers in its chat, and an older account does not get it', async () => {
  const deleted = ['link-email', 'snapshot', 'profile', 'weather-consent'].map(kind => `${kind}:${NEW}`);
  for (const byPreviousVersion of [false, true]) for (const leftover of [false, true]) {
    await db.query('DELETE FROM crewcheck_telegram_state');
    const app = server(); await mainLink(OLD, CHAT, 'cc_a', 1); await mainLink(NEW, CHAT, 'cc_b', 2); await seedLink(THIRD, NEXT, 'cc_third');
    if (!leftover) await owners.retireStaleTelegramAddresses(db);
    await db.query('DELETE FROM crewcheck_telegram_state WHERE state_key IN (?,?,?,?)', deleted);
    if (!byPreviousVersion) { const [sql, args] = owners.telegramLinkErasureStatement(NEW); await db.query(sql.replace(/\$1/g, '?'), args); }
    assert.equal((await inbound(app)).linked, false); for (const email of [OLD, NEW]) assert.deepEqual(await destinations(app, email), all(null));
    await owners.retireStaleTelegramAddresses(db);
    assert.equal((await inbound(app)).linked, false); for (const email of [OLD, NEW]) assert.deepEqual(await destinations(app, email), all(null));
    assert.deepEqual(await destinations(app, THIRD), all(NEXT));
    const previous = await previousVersion(); assert.equal(await previous.reset(OLD), null); assert.notEqual(previous.sos, OLD); assert.notEqual(previous.inbound, OLD);
    if (!byPreviousVersion) {
      assert.equal(previous.sos, null); assert.equal(previous.inbound, null);
      const [[{ n }]] = await db.query("SELECT COUNT(*) n FROM crewcheck_telegram_state WHERE JSON_SEARCH(payload,'one',?) IS NOT NULL", [NEW]); assert.equal(n, 0);
    }
    await app.bind(NEW, CHAT, 'cc_again'); assert.deepEqual(await destinations(app, NEW), all(CHAT)); assert.equal((await inbound(app)).email, NEW);
  }
});
await check('account deletion releases the chat, and the server protects before it listens', async () => {
  assert.match(fs.readFileSync('server/platform.mjs', 'utf8'), /await client\.query\(\.\.\.telegramLinkErasureStatement\(context\.identity\.email\)\);/);
  const main = fs.readFileSync('server.mjs', 'utf8'), guard = main.indexOf('\nawait startPreviousTelegramVersionGuard();\n');
  assert(guard > 0 && guard < main.indexOf('.listen(port'));
});
await check('the alarm test ignores a chat remembered by the app',async () => {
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
const started = async (email, code, chat, date, id) => { await put(`pending:${code}`, { code, email }); return { chat: { id: Number(chat) }, from: { username: 'synthetic' }, date, message_id: id }; };
await check('a late /start does not take the chat back from the one sent after it', async () => {
  const app = server(), now = Math.floor(Date.now() / 1000);
  const say = async (email, code, chat, date, id) => { const message = await started(email, code, chat, date, id); app.sent.length = 0; await app.telegramTryBindFromWebhook(message, `/start ${code}`); return app.sent[0]?.[1] || ''; };
  await say(NEW, 'cc_new', CHAT, now - 100, 8);
  assert.match(await say(OLD, 'cc_late', CHAT, now - 200, 5), /mais antigo/); assert.equal(await get('pending:cc_late'), null);
  assert.deepEqual(await destinations(app, OLD), all(null)); assert.deepEqual(await destinations(app, NEW), all(CHAT));
  assert.match(await say(OLD, 'cc_same', CHAT, now - 100, 7), /mais antigo/, 'same second, lower message number');
  assert.match(await say(NEW, 'cc_other', '9000077777', now - 300, 1), /mais antigo/, 'the account already uses a newer chat');
  assert.doesNotMatch(await say(OLD, 'cc_back', CHAT, now - 50, 9), /mais antigo/);
  assert.deepEqual(await destinations(app, OLD), all(CHAT)); assert.deepEqual(await destinations(app, NEW), all(null));
});
await check('a late /start also loses to a link saved without the sending time, and without a database', async () => {
  const app = server(), linked = Date.parse(link().linkedAt) / 1000; await seedLink(NEW, CHAT, 'cc_new');
  await app.telegramTryBindFromWebhook(await started(OLD, 'cc_late', CHAT, linked - 60, 1), '/start cc_late'); assert.deepEqual(await destinations(app, NEW), all(CHAT));
  await app.telegramTryBindFromWebhook(await started(OLD, 'cc_next', CHAT, linked + 60, 2), '/start cc_next'); assert.deepEqual(await destinations(app, OLD), all(CHAT));
  const local = server({ pool: null, configured: false }), bind = async (email, code, date) => local.telegramTryBindFromWebhook(await started(email, code, CHAT, date, date), `/start ${code}`);
  await bind(NEW, 'cc_l1', 2000); await bind(OLD, 'cc_l2', 1000); assert.deepEqual(Object.keys(local.files.links.linked), [NEW]);
});
await check('two /start at the same time: the one sent later always wins', async () => {
  for (let round = 0; round < 12; round++) {
    await db.query('DELETE FROM crewcheck_telegram_state'); const app = server();
    const first = await started(OLD, 'cc_first', CHAT, 1000, 1), second = await started(NEW, 'cc_second', CHAT, 1001, 2);
    const run = [() => app.telegramTryBindFromWebhook(first, '/start cc_first'), () => app.telegramTryBindFromWebhook(second, '/start cc_second')];
    await Promise.all((round % 2 ? run.reverse() : run).map(go => go()));
    assert.deepEqual(await destinations(app, OLD), all(null)); assert.deepEqual(await destinations(app, NEW), all(CHAT));
  }
});
for (const level of ['REPEATABLE READ', 'READ COMMITTED']) await check(`four /start at the same time leave the chat with the last one, never with nobody (server default ${level})`, async () => {
  const held = await Promise.all([1, 2, 3, 4].map(() => db.getConnection()));
  for (const connection of held) { await connection.query(`SET SESSION TRANSACTION ISOLATION LEVEL ${level}`); connection.release(); }
  for (let round = 0; round < 30; round++) {
    await db.query('DELETE FROM crewcheck_telegram_state'); const app = server(), people = [1, 2, 3, 4].map(n => `p${n}@example.invalid`);
    const messages = await Promise.all(people.map((email, n) => started(email, `cc_p${n}`, CHAT, 1000 + n, n + 1)));
    await Promise.all(messages.map((message, n) => app.telegramTryBindFromWebhook(message, `/start cc_p${n}`)));
    const holder = await owners.telegramChatHolder(db, CHAT); assert.equal(holder.owner, people[3]); assert.equal(holder.link?.email, people[3]);
    await owners.retireStaleTelegramAddresses(db); assert.deepEqual(await destinations(app, people[3]), all(CHAT));
  }
});
await check('a late private /start does not replace a group linked later by the same account', async () => {
  const app = server(); await app.telegramTryBindFromWebhook(await started(OLD, 'cc_group', GROUP, 2000, 1), '/start cc_group');
  await app.telegramTryBindFromWebhook(await started(OLD, 'cc_late', CHAT, 1000, 1), '/start cc_late'); assert.deepEqual(await destinations(app, OLD), all(GROUP));
  await app.telegramTryBindFromWebhook(await started(NEW, 'cc_shared', GROUP, 1500, 2), '/start cc_shared'); assert.deepEqual(await destinations(app, NEW), all(GROUP)); assert.deepEqual(await destinations(app, OLD), all(GROUP));
});
await check('a /start does not cancel the notice of another account, which locks its link before its chat', async () => {
  for (let n = 0; n < 40; n++) await seedLink(`p${n}@example.invalid`, String(9000100000 + n), `cc_p${n}`);
  const app = server(); let busy = true, cancelled = 0, done = 0;
  const notices = (async () => { while (busy) { const n = done % 40, connection = await db.getConnection();
    try { await connection.beginTransaction(); for (const key of [`link-email:p${n}@example.invalid`, `link-chat:${9000100000 + n}`]) { await connection.query('SELECT payload FROM crewcheck_telegram_state WHERE state_key=? FOR UPDATE', [key]); await new Promise(resolve => setTimeout(resolve, 2)); } await connection.commit(); }
    catch { cancelled += 1; await connection.rollback(); } finally { connection.release(); } done += 1; } })();
  for (let n = 0; n < 60; n++) await app.telegramTryBindFromWebhook(await started(n % 2 ? OLD : NEW, `cc_s${n}`, CHAT, 1000 + n, n), `/start cc_s${n}`);
  busy = false; await notices; assert(done > 20); assert.equal(cancelled, 0); assert.deepEqual(await destinations(app, OLD), all(CHAT));
});

// The /ligacao button, with the real charge of server/platform.mjs.
await db.query('DROP TABLE IF EXISTS crewcheck_platform_usage');
await db.query(`CREATE TABLE crewcheck_platform_usage (email VARCHAR(190), month_key CHAR(7), usage_kind VARCHAR(40), used INT NOT NULL DEFAULT 0, limit_value INT,
  updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3), PRIMARY KEY (email,month_key,usage_kind)) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
const platform = build('server/platform.mjs', ['consumePlatformUsage'], { mainIdentity: () => null, pool: async () => mysqlAdapter(db), ensureProfile: async () => ({ timezone: 'UTC' }), subscriptionStatus: async () => ({ plan: 'synthetic' }), currentMonthKey: () => '2026-12', planLimit: () => 5 });
const used = async email => { const [rows] = await db.query('SELECT used FROM crewcheck_platform_usage WHERE email=?', [email]); return rows[0]?.used || 0; };
const waiting = async () => { const [rows] = await db.query("SELECT COUNT(*) AS n FROM crewcheck_telegram_state WHERE state_key LIKE 'call-confirm:%'"); return rows[0].n; };
const age = minutes => db.query("UPDATE crewcheck_telegram_state SET updated_at=NOW(3) - INTERVAL ? MINUTE WHERE state_key LIKE 'call-confirm:%'", [minutes]);
function phone({ answer = async () => ({ ok: true }), owner = () => OLD, admin = false } = {}) {
  const sent = [], made = [];
  const api = build('server.mjs', ['conciergeCallConfirmationKeyboard', 'requestConciergeCallConfirmation', 'handleTelegramCallCallback'], { ...calls, ...platform, conciergeKeyboard: {}, conciergeDbPool: async () => db,
    sendTelegramMessage: async (chat, text, extra) => { sent.push({ text, extra }); }, answerTelegramCallback: async () => {}, telegramProfileForChatAsync: async () => ({ email: owner() }), cc1371IsAdmin: () => admin,
    telegramLinkedUsernameForEmailAsync: async () => 'synthetic', sendTelegramVoiceCall: async user => { made.push(user); return answer(); } });
  const press = data => api.handleTelegramCallCallback({ callback_query: { id: '1', data, from: { username: 'synthetic' }, message: { chat: { id: Number(CHAT) } } } });
  const ask = async () => { await api.requestConciergeCallConfirmation(Number(CHAT), { email: owner() }); return sent.at(-1).extra.reply_markup.inline_keyboard[0][0].callback_data; };
  return { sent, made, press, ask };
}
const call = (name, run) => check(name, async () => { await db.query('DELETE FROM crewcheck_platform_usage'); await run(); });
await call('a call button works once, also when two processes get it at the same time', async () => {
  const one = phone(), two = phone(), button = await one.ask(); assert(Buffer.byteLength(button) <= 64);
  await Promise.all([one.press(button), two.press(button), one.press(button), two.press(button)]);
  assert.equal(one.made.length + two.made.length, 1); assert.equal(await used(OLD), 1); assert.equal(await waiting(), 0);
  await two.press(button); assert.equal(one.made.length + two.made.length, 1); assert.match(two.sent.at(-1).text, /Nada foi cobrado agora/);
});
await call('an expired, unmarked or made-up call button neither calls nor charges', async () => {
  const app = phone(), button = await app.ask(); await age(6);
  for (const data of [button, 'cc_call:confirm', 'cc_call:confirm:', 'cc_call:confirm:%']) await app.press(data);
  assert.equal(app.made.length, 0); assert.equal(await used(OLD), 0);
  await calls.settleInterruptedCalls(db); assert.equal(await waiting(), 0);
});
await call('a call button of the previous account does nothing after the chat changed accounts', async () => {
  let owner = OLD; const app = phone({ owner: () => owner }), button = await app.ask(); owner = NEW; await app.press(button);
  assert.equal(app.made.length, 0); assert.equal(await used(OLD), 0); assert.equal(await used(NEW), 0);
});
await call('a refused call gives the unit back', async () => {
  await db.query("INSERT INTO crewcheck_platform_usage(email,month_key,usage_kind,used) VALUES(?,'2026-12','wakeup_call',2)", [OLD]);
  const app = phone({ answer: async () => ({ ok: false }) }); await app.press(await app.ask()); assert.equal(app.made.length, 1); assert.equal(await used(OLD), 2); assert.equal(await waiting(), 0);
});
await call('a call cut by the end of the process is given back once and never repeated', async () => {
  const stopped = phone({ answer: () => new Promise(() => {}) }), other = phone(); await other.press(await other.ask());
  void stopped.press(await stopped.ask()); for (let i = 0; i < 100 && await used(OLD) < 2; i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(await used(OLD), 2); assert.equal(await calls.settleInterruptedCalls(db), 0, 'still inside the provider time');
  await age(4); const settled = await Promise.all([calls.settleInterruptedCalls(db), calls.settleInterruptedCalls(db)]);
  assert.equal(settled[0] + settled[1], 1); assert.equal(await used(OLD), 1); assert.equal(stopped.made.length, 1); assert.equal(await waiting(), 0);
});
await call('an administrator call also works once, with nothing charged or given back', async () => {
  const app = phone({ admin: true, answer: async () => ({ ok: false }) }), button = await app.ask(); await app.press(button); await app.press(button);
  assert.equal(app.made.length, 1); assert.equal(await used(OLD), 0); assert.equal(await waiting(), 0);
});
await db.query('DROP TABLE crewcheck_platform_usage');
await db.query('DELETE FROM crewcheck_telegram_state');
await db.end();
assert.deepEqual(failures, []);
console.log('PASS Telegram chat moved to another account: previous account unreachable in every reader; synthetic data, zero network.');
